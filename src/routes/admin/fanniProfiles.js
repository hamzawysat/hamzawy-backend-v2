'use strict';

const express = require('express');
const Service = require('../../models/Service');
const { getActiveServiceNames } = require('../../services/serviceCatalog');
const { normalizeArea, getEffectiveAreaOptions } = require('../../config/areas');
const { normalizePhone } = require('../../utils/phone');
const FanniCardLedger = require('../../models/FanniCardLedger');
const { normalizeNationalId, isValidNationalId, cardHash, encryptNationalId, decryptNationalId } = require('../../services/fanniCardIdentity');

function createAdminFanniProfilesRouter({
  Region,
  AREA_OPTIONS,
  ALL_SERVICES,
  auth,
  validate,
  Joi,
  Fanni,
  Rating,
  Order,
  WalletTransaction,
  TopupRequest,
  AdminAuditLog,
  bcrypt,
  createNotification,
  writeAdminAudit,
  publicFanni,
  validId,
  sendBadId,
  decision,
  adminName,
  MAX_LIST_LIMIT,
  reasonSchema
}) {
  const router = express.Router();

  function normalizeServiceKey(value) {
    return String(value || '').normalize('NFC').trim().replace(/\s+/g, ' ');
  }

  function preserveHistoricalSpecialties(current, requested, allServices) {
    const activeKeys = new Set((allServices || []).map(normalizeServiceKey));
    const historical = (Array.isArray(current) ? current : []).filter(value => !activeKeys.has(normalizeServiceKey(value)));
    return [...new Set([...historical, ...requested])];
  }


  router.get('/fanni-registration-requests', auth('admin'), async (req, res, next) => {
    try {
      const rows = await Fanni.find({ role: 'fanni', archivedAt: null, status: 'قيد المراجعة', identityReviewStatus: { $in: ['pending', 'needs_resubmission'] } })
        .select('+identityCardFrontFileId +identityCardBackFileId +profilePhotoFileId').sort({ createdAt: 1 }).limit(MAX_LIST_LIMIT).lean();
      const ids = rows.map(item => item._id);
      const ledgers = ids.length ? await FanniCardLedger.find({ $or: [{ fanniId: { $in: ids } }, { 'linkedTechnicians.fanniId': { $in: ids } }] }).select('+nationalIdEncrypted').lean() : [];
      const byFanni = new Map();
      for (const ledger of ledgers) {
        if (ledger.fanniId) byFanni.set(String(ledger.fanniId), ledger);
        for (const linked of ledger.linkedTechnicians || []) if (linked.fanniId) byFanni.set(String(linked.fanniId), ledger);
      }
      const requests = rows.map(item => {
        const ledger = byFanni.get(String(item._id));
        let nationalId = '';
        try { nationalId = ledger?.nationalIdEncrypted ? decryptNationalId(ledger.nationalIdEncrypted) : ''; } catch (_) {}
        return { _id: String(item._id), name: item.name, phone: item.phone, nationalId,
          identityReviewStatus: item.identityReviewStatus || 'pending', identityReviewReason: item.identityReviewReason || '', identityReviewImage: item.identityReviewImage || '', identityReviewFields: item.identityReviewFields || [], identityReviewImages: item.identityReviewImages || [], areas: item.areas || [], specialties: item.specialties || [],
          createdAt: item.createdAt, frontUrl: '/api/fanni/admin/' + String(item._id) + '/identity/front',
          backUrl: '/api/fanni/admin/' + String(item._id) + '/identity/back',
          photoUrl: '/api/fanni/admin/' + String(item._id) + '/photo' };
      });
      return res.set('Cache-Control', 'no-store').json({ requests, data: requests });
    } catch (err) { next(err); }
  });

  router.post('/fanni-registration-requests/:id/approve', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const schema = Joi.object({ name: Joi.string().trim().min(2).max(50).required(), nationalId: Joi.string().trim().required() }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'راجع الاسم والرقم القومي قبل الموافقة.' });
      const nationalId = normalizeNationalId(value.nationalId);
      if (!isValidNationalId(nationalId)) return res.status(400).json({ message: 'الرقم القومي يجب أن يكون صحيحًا ومكوّنًا من 14 رقمًا.' });
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null, status: 'قيد المراجعة' });
      if (!fanni) return res.status(404).json({ message: 'طلب التسجيل غير موجود أو تمت مراجعته.' });
      let ledger = await FanniCardLedger.findOne({ $or: [{ fanniId: fanni._id }, { 'linkedTechnicians.fanniId': fanni._id }] }).select('+nationalIdEncrypted');
      const nationalIdHash = cardHash(nationalId);
      const duplicate = await FanniCardLedger.findOne({ nationalIdHash }).select('_id fanniId linkedTechnicians');
      if (duplicate && (!ledger || String(duplicate._id) !== String(ledger._id))) {
        return res.status(409).json({ code: 'DUPLICATE_FANNI_CARD_REVIEW', message: 'الرقم القومي مرتبط بسجل فني آخر. يلزم فحص سجل التكرار قبل الموافقة.' });
      }
      if (!ledger) {
        // Repair legacy/incomplete registrations only after manual comparison with both card sides.
        ledger = new FanniCardLedger({ nationalIdHash, nationalIdEncrypted: encryptNationalId(nationalId), fanniId: fanni._id,
          fanniName: value.name, extractedName: value.name,
          linkedTechnicians: [{ fanniId: fanni._id, name: value.name, phone: fanni.phone }], status: 'مسجلة' });
      } else {
        const alreadyLinked = (ledger.linkedTechnicians || []).some(item => String(item.fanniId || '') === String(fanni._id));
        if (!ledger.fanniId && !alreadyLinked) {
          ledger.fanniId = fanni._id;
          ledger.fanniName = value.name;
          ledger.extractedName = value.name;
        } else if (alreadyLinked && ledger.nationalIdHash !== nationalIdHash) {
          return res.status(409).json({ code: 'FANNI_CARD_LEDGER_MISMATCH', message: 'الرقم القومي المدخل لا يطابق سجل البطاقة المرتبط بهذا الفني. راجع الرقم أو أعد إرسال صور البطاقة.' });
        } else if (String(ledger.fanniId || '') === String(fanni._id)) {
          ledger.fanniName = value.name;
          ledger.extractedName = value.name;
        }
        ledger.nationalIdHash = nationalIdHash;
        ledger.nationalIdEncrypted = encryptNationalId(nationalId);
        ledger.status = 'مسجلة';
        if (!alreadyLinked) ledger.linkedTechnicians.push({ fanniId: fanni._id, name: value.name, phone: fanni.phone });
      }
      await ledger.save();
      fanni.name = value.name;
      fanni.status = 'معتمد';
      fanni.identityReviewStatus = 'approved';
      fanni.identityReviewReason = '';
      fanni.identityReviewImage = '';
      fanni.rejectionReason = undefined;
      fanni.decisions.push(decision(req, 'موافقة', 'مطابقة الاسم والرقم القومي يدويًا مع صور البطاقة'));
      await fanni.save();
      await writeAdminAudit(req, 'مراجعة واعتماد هوية فني', 'fannis', String(fanni._id), 'تمت مطابقة الاسم والرقم القومي مع صور البطاقة');
      await createNotification({ recipientRole: 'fanni', recipientId: fanni._id, type: 'account_approved', title: 'تم اعتماد حسابك', message: 'راجعت الإدارة بيانات بطاقتك وتم اعتماد حسابك. يمكنك الآن استخدام خدمات الفنيين.', link: '/fanni', dedupeKey: 'fanni-manual-id-approved:' + String(fanni._id) });
      return res.json({ message: 'تمت مطابقة البيانات واعتماد حساب الفني بنجاح.' });
    } catch (err) {
      if (err?.code === 'CARD_LEDGER_SECRET_MISSING') return res.status(503).json({ message: 'إعداد حماية سجل البطاقات غير مكتمل على الخادم.' });
      if (err?.code === 11000) return res.status(409).json({ message: 'هذا الرقم القومي مسجل بالفعل في سجل آخر.' });
      next(err);
    }
  });

  router.post('/fanni-registration-requests/:id/reject', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const reason = String(req.body?.reason || '').trim().slice(0, 500);
      const fieldsAllowed = ['name', 'phone', 'specialties', 'areas'];
      const imagesAllowed = ['profile', 'front', 'back'];
      const fields = [...new Set((Array.isArray(req.body?.fields) ? req.body.fields : []).filter(value => fieldsAllowed.includes(value)))];
      const images = [...new Set((Array.isArray(req.body?.images) ? req.body.images : []).filter(value => imagesAllowed.includes(value)))];
      // Backward compatibility for older admin clients.
      if (!fields.length && !images.length) {
        const legacy = String(req.body?.imageType || '');
        if (['front', 'back', 'profile'].includes(legacy)) images.push(legacy);
        else if (legacy === 'both' || !legacy) images.push('front', 'back');
      }
      if (!reason) return res.status(400).json({ message: 'اكتب رسالة واضحة للفني توضح المطلوب منه.' });
      if (!fields.length && !images.length) return res.status(400).json({ message: 'حدد بند بيانات أو صورة واحدة على الأقل.' });
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null, status: 'قيد المراجعة' });
      if (!fanni) return res.status(404).json({ message: 'طلب التسجيل غير موجود أو تمت مراجعته.' });
      fanni.identityReviewStatus = 'needs_resubmission';
      fanni.identityReviewReason = reason;
      fanni.identityReviewFields = fields;
      fanni.identityReviewImages = images;
      const imageType = images.length === 1 ? images[0] : images.length === 2 && images.includes('front') && images.includes('back') ? 'both' : '';
      fanni.identityReviewImage = imageType;
      fanni.rejectionReason = reason;
      fanni.decisions.push(decision(req, 'إعادة للمراجعة', reason));
      await fanni.save();
      await writeAdminAudit(req, 'طلب استكمال بيانات أو صور فني', 'fannis', String(fanni._id), reason);
      await createNotification({ recipientRole: 'fanni', recipientId: fanni._id, type: 'identity_resubmission_required', title: 'مطلوب استكمال بيانات حسابك', message: reason, link: '/fanni', dedupeKey: 'fanni-review-resubmit:' + String(fanni._id) + ':' + Date.now() });
      return res.json({ message: 'تم إرسال المطلوب للفني وسيظل الحساب قيد المراجعة حتى استكماله.' });
    } catch (err) { next(err); }
  });

  // Return an already-approved technician to the same gated review state used for new registrations.
  router.post('/fannis/:id/reopen-review', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null, status: 'معتمد' });
      if (!fanni) return res.status(404).json({ message: 'الفني المعتمد غير موجود أو ليس في حالة اعتماد.' });
      if (fanni.pendingProfileChange?.requestedAt) return res.status(409).json({ message: 'لدى الفني طلب تعديل بيانات آخر قيد المراجعة. راجعه أولًا.' });
      fanni.status = 'قيد المراجعة';
      fanni.identityReviewStatus = 'pending';
      fanni.identityReviewReason = '';
      fanni.identityReviewImage = '';
      fanni.identityReviewFields = [];
      fanni.identityReviewImages = [];
      fanni.rejectionReason = undefined;
      fanni.decisions.push(decision(req, 'إعادة للمراجعة', 'إعادة فني معتمد إلى مراجعة الإدارة'));
      await fanni.save();
      await writeAdminAudit(req, 'إعادة فني معتمد إلى المراجعة', 'fannis', String(fanni._id), 'status=قيد المراجعة');
      await createNotification({ recipientRole: 'fanni', recipientId: fanni._id, type: 'identity_review_reopened', title: 'حسابك قيد المراجعة مرة أخرى', message: 'أعادت الإدارة حسابك إلى المراجعة. لن تتمكن من استخدام خدمات الفني المعتمد حتى تنتهي المراجعة وتتم الموافقة.', link: '/fanni', dedupeKey: 'fanni-review-reopened:' + String(fanni._id) + ':' + Date.now() });
      return res.json({ message: 'تمت إعادة الفني إلى قيد المراجعة، وأصبحت خدمات الفني المعتمد متوقفة حتى موافقة الإدارة.' });
    } catch (err) { next(err); }
  });

  // Ask an approved technician to correct selected fields or resubmit selected images.
  router.post('/fannis/:id/request-changes', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const reason = String(req.body?.reason || '').trim().slice(0, 500);
      const allowedFields = ['name', 'phone', 'specialties', 'areas'];
      const allowedImages = ['profile', 'front', 'back'];
      const fields = [...new Set((Array.isArray(req.body?.fields) ? req.body.fields : []).filter(value => allowedFields.includes(value)))];
      const images = [...new Set((Array.isArray(req.body?.images) ? req.body.images : []).filter(value => allowedImages.includes(value)))];
      if (!reason) return res.status(400).json({ message: 'اكتب رسالة واضحة للفني توضح المطلوب منه.' });
      if (!fields.length && !images.length) return res.status(400).json({ message: 'حدد بند بيانات أو صورة واحدة على الأقل.' });
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null, status: 'معتمد' });
      if (!fanni) return res.status(404).json({ message: 'الفني المعتمد غير موجود أو تمت مراجعته بالفعل.' });
      if (fanni.pendingProfileChange?.requestedAt) return res.status(409).json({ message: 'لدى الفني طلب تعديل بيانات آخر قيد المراجعة. راجعه أولًا.' });
      fanni.status = 'قيد المراجعة';
      fanni.identityReviewStatus = 'needs_resubmission';
      fanni.identityReviewReason = reason;
      fanni.identityReviewFields = fields;
      fanni.identityReviewImages = images;
      fanni.identityReviewImage = images.length === 1 ? images[0] : images.length === 2 && images.includes('front') && images.includes('back') ? 'both' : '';
      fanni.rejectionReason = reason;
      fanni.decisions.push(decision(req, 'إعادة للمراجعة', reason));
      await fanni.save();
      await writeAdminAudit(req, 'طلب تعديل بيانات أو صور فني معتمد', 'fannis', String(fanni._id), JSON.stringify({ reason, fields, images }));
      await createNotification({ recipientRole: 'fanni', recipientId: fanni._id, type: 'identity_resubmission_required', title: 'مطلوب تعديل بيانات حسابك', message: reason, link: '/fanni', dedupeKey: 'fanni-approved-changes:' + String(fanni._id) + ':' + Date.now() });
      return res.json({ message: 'تم إرسال المطلوب للفني وإعادته إلى قيد المراجعة. ستظل خدمات الفني المعتمد متوقفة حتى استكمال المطلوب وموافقة الإدارة.' });
    } catch (err) { next(err); }
  });

  router.get('/fannis/account-activity', auth('admin'), async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 80);
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const filter = { role: 'fanni', archivedAt: null };
      if (escaped) filter.$and = [{ $or: [{ name: { $regex: escaped, $options: 'i' } }, { phone: { $regex: escaped, $options: 'i' } }] }];
      if (['app', 'browser', 'unknown'].includes(String(req.query.source || ''))) filter['accountActivity.lastSource'] = String(req.query.source);
      if (String(req.query.version || '').trim()) filter['accountActivity.lastAppVersion'] = String(req.query.version).trim().slice(0, 40);
      if (req.query.activity === 'active') { const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); filter.$and = [...(filter.$and || []), { $or: [{ 'accountActivity.lastActivityAt': { $gte: since } }, { 'stats.lastActiveAt': { $gte: since } }] }]; }
      if (req.query.activity === 'inactive') { const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000); filter.$and = [...(filter.$and || []), { $and: [{ $or: [{ 'accountActivity.lastActivityAt': null }, { 'accountActivity.lastActivityAt': { $lt: since } }] }, { $or: [{ 'stats.lastActiveAt': null }, { 'stats.lastActiveAt': { $lt: since } }] }] }]; }
      const rows = await Fanni.find(filter).select('name phone createdAt accountActivity devices status stats.lastActiveAt').sort({ 'accountActivity.lastActivityAt': -1, 'stats.lastActiveAt': -1, createdAt: -1 }).limit(200).lean();
      const accounts = rows.map(item => {
        const activity = item.accountActivity || {};
        const legacyLastActiveAt = item.stats?.lastActiveAt || null;
        return { ...item, accountActivity: { ...activity, lastActivityAt: activity.lastActivityAt || legacyLastActiveAt },
          activityDataSource: activity.lastActivityAt ? 'account-activity' : legacyLastActiveAt ? 'legacy-technician-stats' : 'unavailable',
          _id: String(item._id), role: 'fanni' };
      });
      return res.set('Cache-Control', 'no-store').json({ accounts, total: accounts.length });
    } catch (error) { return next(error); }
  });

  router.get('/fannis/:id/profile', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null })
        .select('-passwordHash +identityCardFrontFileId +identityCardBackFileId +profilePhotoFileId').lean();
      if (!fanni) return res.status(404).json({ message: 'حساب الفني غير موجود.' });
      const activeServices = (await getActiveServiceNames(Service)).map(normalizeServiceKey);
      const specialties = (Array.isArray(fanni.specialties) ? fanni.specialties : []).filter(value => activeServices.includes(normalizeServiceKey(value)));
      const [orders, walletTransactions, topups, cardLedger, auditLogs] = await Promise.all([
        Order.find({ $or: [{ assignedFanni: fanni._id }, { 'offers.fanni': fanni._id }] })
          .sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        WalletTransaction.find({ fanni: fanni._id }).sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        TopupRequest.find({ fanni: fanni._id }).sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        FanniCardLedger.findOne({
          $or: [{ fanniId: fanni._id }, { 'linkedTechnicians.fanniId': fanni._id }]
        }).select('+nationalIdEncrypted').lean(),
        AdminAuditLog.find({ category: 'fannis', target: String(fanni._id) }).sort({ createdAt: -1, _id: -1 }).limit(100).lean()
      ]);
      let nationalId = '';
      try { nationalId = cardLedger?.nationalIdEncrypted ? decryptNationalId(cardLedger.nationalIdEncrypted) : ''; } catch (_) {}
      const offers = orders.flatMap(order => (order.offers || [])
        .filter(offer => String(offer.fanni || '') === String(fanni._id))
        .map(offer => ({ orderSn: order.sn, service: order.service, status: order.status, createdAt: order.createdAt, ...offer })));
      const {
        identityCardFrontFileId, identityCardBackFileId, profilePhotoFileId, ...safeFanni
      } = fanni;
      return res.set('Cache-Control', 'no-store').json({
        fanni: {
          ...safeFanni,
          _id: String(fanni._id),
          specialties,
          nationalId,
          identityImages: {
            profile: profilePhotoFileId ? '/api/fanni/admin/' + String(fanni._id) + '/photo' : '',
            front: identityCardFrontFileId ? '/api/fanni/admin/' + String(fanni._id) + '/identity/front' : '',
            back: identityCardBackFileId ? '/api/fanni/admin/' + String(fanni._id) + '/identity/back' : ''
          }
        },
        orders, offers, walletTransactions, topups, decisions: fanni.decisions || [],
        cardLedger: cardLedger ? {
          fanniName: cardLedger.fanniName, status: cardLedger.status,
          firstRegisteredAt: cardLedger.firstRegisteredAt,
          linkedTechnicians: cardLedger.linkedTechnicians || [],
          duplicateAttempts: cardLedger.duplicateAttempts || [],
          lastReviewedAt: cardLedger.lastReviewedAt, lastReviewedBy: cardLedger.lastReviewedBy,
          lastReviewNote: cardLedger.lastReviewNote
        } : null,
        auditLogs,
        totals: { orders: orders.length, offers: offers.length, walletTransactions: walletTransactions.length, topups: topups.length, decisions: (fanni.decisions || []).length, auditLogs: auditLogs.length }
      });
    } catch (err) { next(err); }
  });

  router.patch('/fannis/:id/profile', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const schema = Joi.object({
        phone: Joi.string().trim().required(),
        specialties: Joi.array().items(Joi.string().trim().min(1).max(100)).min(1).max(20).required(),
        areas: Joi.array().items(Joi.string().trim().min(2).max(60)).min(1).max(30).required()
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'راجع رقم الهاتف والتخصصات ومناطق العمل.' });
      const phone = normalizePhone(value.phone);
      if (!phone || !/^01[0-9]{9}$/.test(phone)) return res.status(400).json({ message: 'رقم الهاتف غير صحيح.' });
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null });
      if (!fanni) return res.status(404).json({ message: 'حساب الفني غير موجود.' });
      if (fanni.pendingProfileChange?.requestedAt) return res.status(409).json({ message: 'لدى الفني طلب تعديل بيانات قيد المراجعة. راجع الطلب أولًا.' });
      const duplicate = await Fanni.findOne({ phone, _id: { $ne: fanni._id } }).select('_id');
      if (duplicate) return res.status(409).json({ message: 'رقم الهاتف مسجل بالفعل في حساب آخر.' });
      const allRegions=await Region.find({}).select('name isActive isDeleted isBase').lean();
      const allowedAreas=new Set(getEffectiveAreaOptions(allRegions).map(normalizeArea));
      const areas = [...new Map(value.areas.map(item => [normalizeArea(item), String(item).normalize('NFC').trim().replace(/\s+/g, ' ')])).values()];
      if (areas.some(item => !allowedAreas.has(normalizeArea(item)))) return res.status(400).json({ message: 'اختار مناطق العمل من القائمة المعتمدة فقط.' });
      const normalizedAreas = areas;
      const requestedSpecialties = [...new Set(value.specialties.map(item => item.normalize('NFC').trim()))];
      const activeServices = (await getActiveServiceNames(Service)).map(normalizeServiceKey);
      if (requestedSpecialties.some(item => !activeServices.includes(normalizeServiceKey(item)))) return res.status(400).json({ message: 'توجد خدمة غير ظاهرة في قائمة الخدمات الحالية.' });
      const specialties = preserveHistoricalSpecialties(fanni.specialties, requestedSpecialties, activeServices);
      const before = { phone: fanni.phone, specialties: [...(fanni.specialties || [])], areas: [...(fanni.areas || [])] };
      const auditDetails = JSON.stringify({ before, after: { phone, specialties, areas: normalizedAreas } });
      const profileDecision = decision(req, 'تعديل بيانات فني', 'تعديل مباشر من لوحة الإدارة');
      profileDecision.meta = { before, after: { phone, specialties, areas: normalizedAreas }, source: 'admin-profile-editor' };

      // Atomic update avoids re-validating unrelated legacy fields on the whole document.
      const updatedFanni = await Fanni.findOneAndUpdate(
        { _id: fanni._id, role: 'fanni' },
        { $set: { phone, specialties, areas: normalizedAreas }, $push: { decisions: profileDecision } },
        { new: true, runValidators: true, context: 'query' }
      ).select('-passwordHash');
      if (!updatedFanni) return res.status(404).json({ message: 'حساب الفني غير موجود.' });

      // Audit logging must not keep the profile-save response pending.
      writeAdminAudit(req, 'تعديل بيانات فني', 'fannis', String(updatedFanni._id), auditDetails)
        .catch(err => console.error('Could not write technician profile audit:', err.message));
      return res.set('Cache-Control', 'no-store').json({
        message: 'تم حفظ بيانات الفني بنجاح.',
        fanni: publicFanni(updatedFanni)
      });
    } catch (err) {
      if (err && err.code === 11000) return res.status(409).json({ message: 'رقم الهاتف مسجل بالفعل في حساب آخر.' });
      next(err);
    }
  });

  router.patch('/fannis/:id/password', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const schema = Joi.object({ newPassword: Joi.string().min(8).max(128).required(), confirmPassword: Joi.string().required() }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error || value.newPassword !== value.confirmPassword) return res.status(400).json({ message: 'كلمة السر يجب ألا تقل عن 8 أحرف، والتأكيد يجب أن يطابقها.' });
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null }).select('+passwordHash');
      if (!fanni) return res.status(404).json({ message: 'حساب الفني غير موجود.' });
      fanni.passwordHash = await bcrypt.hash(value.newPassword, 12);
      fanni.tokenVersion = Number(fanni.tokenVersion || 0) + 1;
      await fanni.save();
      const SupportPassword = require('../../models/SupportPassword');
      await SupportPassword.updateMany({ ownerRole: 'fanni', accountId: fanni._id, usedAt: null, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: req.user._id } });
      await writeAdminAudit(req, 'تغيير كلمة سر فني', 'fannis', String(fanni._id), 'تغيير كلمة سر الحساب من لوحة الإدارة دون تسجيل كلمة السر');
      return res.json({ message: 'تم تغيير كلمة سر الفني بنجاح.' });
    } catch (err) { next(err); }
  });
  
  router.get('/fannis', auth('admin'), async (req, res, next) => {
    try {
      const list = await Fanni.find({
        archivedAt: null,
        $or: [
          { role: 'fanni' },
          { role: { $ne: 'admin' }, specialties: { $exists: true, $ne: [] }, adminRole: null }
        ]
      }).select('-passwordHash').sort({ createdAt: -1 }).limit(MAX_LIST_LIMIT).lean();
      const ids = list.map(item => item._id);
      const [ratingStats, completedStats] = ids.length ? await Promise.all([
        Rating.aggregate([
          { $match: { fanniId: { $in: ids }, reviewerRole: 'client' } },
          { $group: { _id: '$fanniId', average: { $avg: '$stars' }, count: { $sum: 1 } } }
        ]),
        Order.aggregate([
          { $match: { assignedFanni: { $in: ids }, status: 'تم الانتهاء' } },
          { $group: { _id: '$assignedFanni', count: { $sum: 1 } } }
        ])
      ]) : [[], []];
      const ratingsById = new Map(ratingStats.map(item => [String(item._id), item]));
      const completedById = new Map(completedStats.map(item => [String(item._id), item.count]));
      const fannis = list.map(item => {
        const result = publicFanni(item);
        const rating = ratingsById.get(String(item._id));
        result.ratingAverage = rating ? Math.round(rating.average * 100) / 100 : 0;
        result.ratingCount = rating?.count || 0;
        result.completedJobs = completedById.get(String(item._id)) || 0;
        return result;
      });
      return res.set('Cache-Control', 'no-store').json({ fannis, data: fannis });
    } catch (err) { next(err); }
  });
  
  router.patch('/fannis/:id/service-areas', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const schema = Joi.object({
        specialties: Joi.array().items(Joi.string().trim().min(1).max(100)).min(1).max(20).required(),
        areas: Joi.array().items(Joi.string().trim().min(2).max(100)).min(1).max(30).required()
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'اختار خدمة واحدة على الأقل ومنطقة عمل واحدة على الأقل.' });

      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null });
      if (!fanni) return res.status(404).json({ message: 'حساب الفني غير موجود.' });
      if (fanni.pendingProfileChange?.requestedAt) return res.status(409).json({ message: 'لدى الفني طلب تعديل بيانات قيد المراجعة. راجع الطلب أولًا قبل التعديل المباشر.' });

      const activeRegions = await Region.find({ isActive: true }).select('name').lean();
      const allowedAreas = new Set([...getEffectiveAreaOptions(activeRegions), ...(AREA_OPTIONS || [])].map(normalizeArea));
      const areas = [...new Map(value.areas.map(item => [normalizeArea(item), String(item).normalize('NFC').trim().replace(/\s+/g, ' ')])).values()];
      const invalidAreas = areas.filter(item => !allowedAreas.has(normalizeArea(item)));
      if (invalidAreas.length) return res.status(400).json({ message: 'توجد منطقة غير معتمدة في القائمة. حدّث قائمة المناطق ثم حاول مرة أخرى.', invalidAreas });

      const normalizedAreas = areas;
      const requestedSpecialties = [...new Set(value.specialties.map(item => item.normalize('NFC').trim()).filter(Boolean))];
      const activeServices = (await getActiveServiceNames(Service)).map(normalizeServiceKey);
      const invalidSpecialties = requestedSpecialties.filter(item => !activeServices.includes(normalizeServiceKey(item)));
      if (invalidSpecialties.length) return res.status(400).json({ message: 'توجد خدمة غير ظاهرة في قائمة الخدمات الحالية.', invalidSpecialties });
      const specialties = preserveHistoricalSpecialties(fanni.specialties, requestedSpecialties, activeServices);
      const before = { specialties: [...(fanni.specialties || [])], areas: [...(fanni.areas || [])] };
      fanni.specialties = specialties;
      fanni.areas = normalizedAreas;
      fanni.decisions.push(decision(req, 'تعديل تخصصات ومناطق فني', 'تعديل مباشر من لوحة الإدارة'));
      fanni.decisions[fanni.decisions.length - 1].meta = {
        before,
        after: { specialties, areas: normalizedAreas },
        source: 'admin-direct-edit'
      };
      await fanni.save();
      const after = { specialties, areas: normalizedAreas };
      await writeAdminAudit(req, 'تعديل تخصصات ومناطق فني', 'fannis', String(fanni._id), JSON.stringify({ before, after }));
      return res.json({ message: 'تم تحديث خدمات ومناطق عمل الفني بنجاح.', fanni: publicFanni(fanni), changes: { before, after } });
    } catch (err) { next(err); }
  });

  router.get('/fanni-profile-edits', auth('admin'), async (req, res, next) => {
    try {
      const fannis = await Fanni.find({ role: 'fanni', archivedAt: null, 'pendingProfileChange.requestedAt': { $exists: true, $ne: null } }).select('-passwordHash').sort({ 'pendingProfileChange.requestedAt': 1 }).limit(MAX_LIST_LIMIT).lean();
      const activeServices = (await getActiveServiceNames(Service)).map(normalizeServiceKey);
      return res.set('Cache-Control', 'no-store').json({ requests: fannis.map(item => {
        const pending = item.pendingProfileChange || {};
        const current = { phone: item.phone, specialties: item.specialties || [], areas: item.areas || [] };
        const activeServiceKeys = new Set(activeServices);
        const activeSpecialties = values => (Array.isArray(values) ? values : [])
          .filter(value => activeServiceKeys.has(normalizeServiceKey(value)));
        const sameArray = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
        const changedFields = Array.isArray(pending.changedFields) && pending.changedFields.length ? pending.changedFields : [
          ...(String(pending.phone || current.phone) !== String(current.phone) ? ['phone'] : []),
          ...(!sameArray(pending.specialties, current.specialties) ? ['specialties'] : []),
          ...(!sameArray(pending.areas, current.areas) ? ['areas'] : [])
        ];
        const before = pending.before || current;
        const currentServices = activeSpecialties(current.specialties);
        const requestedServices = activeSpecialties(pending.specialties);
        const beforeServices = activeSpecialties(before.specialties);
        return {
          _id: item._id, name: item.name, phone: item.phone,
          specialties: currentServices, activeSpecialties: currentServices, areas: current.areas,
          pendingProfileChange: {
            ...pending,
            specialties: requestedServices,
            activeSpecialties: requestedServices,
            before: { ...before, specialties: beforeServices, activeSpecialties: beforeServices },
            changedFields
          },
          status: item.status, createdAt: item.createdAt
        };
      }) });
    } catch (err) { next(err); }
  });
  
  router.post('/fanni-profile-edits/:id/approve', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null });
      if (!fanni || !fanni.pendingProfileChange?.requestedAt) return res.status(404).json({ message: 'طلب تعديل البيانات غير موجود أو تمت مراجعته بالفعل' });
      const pending = fanni.pendingProfileChange;
      const before = { phone: String(fanni.phone || ''), specialties: [...(fanni.specialties || [])], areas: [...(fanni.areas || [])] };
      const sameArray = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);
      const changedFields = Array.isArray(pending.changedFields) && pending.changedFields.length ? pending.changedFields : [
        ...(String(pending.phone || before.phone) !== before.phone ? ['phone'] : []),
        ...(!sameArray(pending.specialties, before.specialties) ? ['specialties'] : []),
        ...(!sameArray(pending.areas, before.areas) ? ['areas'] : [])
      ];
      if (!changedFields.length) return res.status(409).json({ message: 'الطلب لا يحتوي على تغييرات فعلية. ارفضه واطلب من الفني إرسال التعديلات من جديد.' });
      if (changedFields.includes('phone')) {
        const duplicate = await Fanni.findOne({ phone: pending.phone, _id: { $ne: fanni._id } }).select('_id');
        if (duplicate) return res.status(409).json({ message: 'رقم الهاتف المطلوب أصبح مسجلًا في حساب آخر. ارفض الطلب واطلب من الفني رقمًا آخر.' });
        fanni.phone = pending.phone;
      }
      if (changedFields.includes('specialties')) {
        const activeServices = (await getActiveServiceNames(Service)).map(normalizeServiceKey);
        const requestedSpecialties = [...new Set((Array.isArray(pending.specialties) ? pending.specialties : [])
          .map(value => String(value || '').normalize('NFC').trim())
          .filter(value => value && activeServices.includes(normalizeServiceKey(value))))];
        if (!requestedSpecialties.length) {
          return res.status(409).json({ message: 'طلب التعديل لا يحتوي على خدمة معتمدة حاليًا. ارفض الطلب واطلب من الفني اختيار خدمة من القائمة الجديدة.' });
        }
        // Preserve legacy specialties in history; only approved SATVIEW services can be newly activated.
        fanni.specialties = preserveHistoricalSpecialties(fanni.specialties, requestedSpecialties, activeServices);
      }
      if (changedFields.includes('areas')) fanni.areas = pending.areas;
      fanni.pendingProfileChange = undefined;
      fanni.decisions.push(decision(req, 'اعتماد تعديل بيانات', 'اعتماد طلب تعديل بيانات الفني'));
      fanni.decisions[fanni.decisions.length - 1].meta = { before, after: { phone: fanni.phone, specialties: fanni.specialties, areas: fanni.areas }, changedFields };
      await fanni.save();
      await writeAdminAudit(req, 'اعتماد تعديل بيانات فني', 'fannis', String(fanni._id), JSON.stringify({ before, after: { phone: fanni.phone, specialties: fanni.specialties, areas: fanni.areas }, changedFields }));
      await createNotification({ recipientRole: 'fanni', recipientId: fanni._id, type: 'profile_change_approved', title: 'تمت الموافقة على تعديل بياناتك', message: 'وافقت الإدارة على طلب تعديل بيانات حسابك وتم تحديث البيانات.', link: '/fanni', dedupeKey: 'profile-change-approved:' + String(fanni._id) + ':' + Date.now() });
      return res.json({ message: 'تم اعتماد تعديل بيانات الفني بنجاح', fanni: publicFanni(fanni) });
    } catch (err) { next(err); }
  });
  
  router.post('/fanni-profile-edits/:id/reject', auth('admin'), validate(Joi.object({ reason: reasonSchema.optional() })), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const fanni = await Fanni.findOne({ _id: req.params.id, role: 'fanni', archivedAt: null });
      if (!fanni || !fanni.pendingProfileChange?.requestedAt) return res.status(404).json({ message: 'طلب تعديل البيانات غير موجود أو تمت مراجعته بالفعل' });
      const reason = String(req.body.reason || 'لم تتم الموافقة على الطلب').trim().slice(0, 500);
      fanni.pendingProfileChange = undefined;
      fanni.decisions.push(decision(req, 'رفض تعديل بيانات', reason));
      await fanni.save();
      await writeAdminAudit(req, 'رفض تعديل بيانات فني', 'fannis', String(fanni._id), `reason=${reason}`);
      await createNotification({ recipientRole: 'fanni', recipientId: fanni._id, type: 'profile_change_rejected', title: 'لم تتم الموافقة على تعديل بياناتك', message: 'رفضت الإدارة طلب تعديل البيانات. السبب: ' + reason, link: '/fanni', dedupeKey: 'profile-change-rejected:' + String(fanni._id) + ':' + Date.now() });
      return res.json({ message: 'تم رفض طلب تعديل البيانات وإبقاء البيانات الأصلية كما هي' });
    } catch (err) { next(err); }
  });

  return router;
}

module.exports = createAdminFanniProfilesRouter;
