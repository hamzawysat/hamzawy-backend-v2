'use strict';

const express = require('express');
const { resetMaintenanceCache } = require('../../utils/maintenanceCache');
const { ADMIN_NOTIFICATION_CATEGORY_KEYS } = require('../../utils/adminNotificationPreferences');
const { isActiveService } = require('../../services/serviceCatalog');
const { mergeDefaultSatviewFaqs } = require('../../utils/defaultSatviewFaqs');

function createAdminPlatformRouter({
  auth,
  Joi,
  getAdminConfig,
  writeAdminAudit,
  adminName,
  Order,
  Service,
  Complaint,
  Client,
  Rating,
  Fanni,
  AdminAuditLog,
  PageVisit,
  normalizePhone,
  bcrypt,
  WorkLead,
  AcquisitionComment
}) {
  const router = express.Router();
  const requireValidLeadId = value => require('mongoose').isValidObjectId(value);
  const CONVERSION_LOCK_TIMEOUT_MS = 10 * 60 * 1000;

  async function claimLeadConversion(Model, id) {
    const token = require('crypto').randomUUID();
    const staleBefore = new Date(Date.now() - CONVERSION_LOCK_TIMEOUT_MS);
    const claimed = await Model.findOneAndUpdate({
      _id: id,
      convertedOrderId: null,
      $or: [
        { conversionToken: { $exists: false } },
        { conversionToken: null },
        { conversionStartedAt: { $lte: staleBefore } }
      ]
    }, {
      $set: { conversionToken: token, conversionStartedAt: new Date() }
    }, { new: true, strict: false });
    return claimed ? token : null;
  }

  async function finishLeadConversion(Model, id, token, order) {
    const updated = await Model.findOneAndUpdate({
      _id: id, convertedOrderId: null, conversionToken: token
    }, {
      $set: { convertedOrderId: order._id, convertedOrderSN: order.sn, convertedAt: new Date() },
      $unset: { conversionToken: 1, conversionStartedAt: 1 }
    }, { new: true, strict: false });
    if (!updated) throw new Error('Could not finalize the lead conversion claim.');
  }

  async function releaseLeadConversion(Model, id, token) {
    await Model.updateOne(
      { _id: id, conversionToken: token },
      { $unset: { conversionToken: 1, conversionStartedAt: 1 } },
      { strict: false }
    );
  }


  const DEFAULT_WORK_LEAD_TERMS = ['عايز فني كاميرات','تركيب كاميرات مراقبة','تركيب طبق دش','تغيير ليدات شاشة','تصليح شاشة','فني نجار','تركيب ريسيفر'];

  router.get('/work-leads/search-terms', auth('admin'), async (req, res, next) => {
    try {
      const config = await getAdminConfig();
      const stored = config.settings?.workLeadSearchTerms;
      const terms = Array.isArray(stored) ? stored : DEFAULT_WORK_LEAD_TERMS;
      return res.set('Cache-Control', 'no-store').json({ terms });
    } catch (err) { next(err); }
  });

  router.put('/work-leads/search-terms', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({ terms: Joi.array().max(50).items(Joi.string().trim().min(2).max(100)).required() }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'قائمة كلمات البحث غير صحيحة (حتى 50 كلمة)' });
      const terms = Array.from(new Set(value.terms.map(x => x.trim()).filter(Boolean)));
      const config = await getAdminConfig();
      config.set('settings.workLeadSearchTerms', terms);
      await config.save();
      await writeAdminAudit(req, 'تعديل كلمات البحث عن الليدات', 'work_leads', 'search_terms', JSON.stringify({ count: terms.length }));
      return res.json({ message: 'تم حفظ كلمات البحث', terms });
    } catch (err) { next(err); }
  });

  router.get('/work-leads', auth('admin'), async (req, res, next) => {
    try {
      const category = String(req.query.category || '').trim();
      const filter = {};
      if (['كاميرات','دش','شاشات','نجار'].includes(category)) filter.category = category;
      const leads = await WorkLead.find(filter).sort({ createdAt: -1 }).limit(300).lean();
      return res.set('Cache-Control', 'no-store').json({ leads });
    } catch (err) { next(err); }
  });

  router.post('/work-leads', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({
        description: Joi.string().trim().min(3).max(1000).required(),
        service: Joi.string().trim().min(2).max(100).required(),
        category: Joi.string().valid('كاميرات','دش','شاشات','نجار').required(),
        area: Joi.string().trim().min(2).max(150).required(),
        clientName: Joi.string().trim().max(80).allow('').default(''),
        phone: Joi.string().trim().max(20).allow('').default(''),
        source: Joi.string().valid('facebook','manual','other').default('manual'),
        sourceUrl: Joi.string().uri({ scheme: ['http','https'] }).max(1000).allow('').default(''),
        sourceLabel: Joi.string().trim().max(100).allow('').default('')
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'راجع وصف الشغل والخدمة والتصنيف والمنطقة ورابط المصدر' });
      if (!(await isActiveService(Service, value.service))) return res.status(400).json({ message: 'الخدمة غير مفعلة في كتالوج المنصة؛ اختر اسم خدمة معتمدًا قبل تسجيل الليد' });
      const lead = await WorkLead.create({ ...value, createdBy: String(req.user?.name || 'الإدارة').slice(0,120) });
      await writeAdminAudit(req, 'إضافة ليد شغل', 'work_leads', String(lead._id), 'تم تسجيل ليد يدويًا');
      return res.status(201).json({ message: 'تم تسجيل الليد', lead });
    } catch (err) { next(err); }
  });

  router.post('/work-leads/:id/convert', auth('admin'), async (req, res, next) => {
    try {
      if (!requireValidLeadId(req.params.id)) return res.status(400).json({ message: 'معرّف الليد غير صالح' });
      const lead = await WorkLead.findById(req.params.id);
      if (!lead) return res.status(404).json({ message: 'الليد غير موجود' });
      if (lead.convertedOrderId) return res.status(409).json({ message: 'تم تحويل الليد إلى طلب بالفعل: ' + lead.convertedOrderSN });
      const phone = normalizePhone(lead.phone || '');
      if (!phone) return res.status(400).json({ message: 'أضف رقم هاتف صحيحًا لليد قبل تحويله إلى طلب' });
      if (!(await isActiveService(Service, lead.service))) return res.status(400).json({ message: 'الخدمة لم تعد مفعلة في كتالوج المنصة؛ حدّث بيانات الليد قبل التحويل' });

      const conversionToken = await claimLeadConversion(WorkLead, lead._id);
      if (!conversionToken) {
        const current = await WorkLead.findById(lead._id);
        if (current?.convertedOrderId) return res.status(409).json({ message: 'تم تحويل الليد إلى طلب بالفعل: ' + current.convertedOrderSN });
        return res.status(409).json({ message: 'جاري تحويل الليد بالفعل. انتظر انتهاء العملية قبل إعادة المحاولة.' });
      }

      let order = null;
      try {
        const makeSN = () => 'SN' + String(Math.floor(100000 + Math.random() * 900000));
        for (let attempt = 0; attempt < 8 && !order; attempt++) {
          try {
            order = await Order.create({
              sn: makeSN(),
              service: lead.service,
              area: lead.area,
              clientName: lead.clientName || 'عميل من ليدات الشغل',
              clientPhone: phone,
              description: lead.description,
              status: 'قيد المراجعة',
              areaMatchingEnabled: true
            });
          } catch (err) {
            if (err.code !== 11000 || attempt === 7) throw err;
          }
        }
        if (!order) throw new Error('تعذر إنشاء الطلب من الليد.');
        await finishLeadConversion(WorkLead, lead._id, conversionToken, order);
      } catch (err) {
        if (order) await Order.deleteOne({ _id: order._id }).catch(() => {});
        await releaseLeadConversion(WorkLead, lead._id, conversionToken);
        throw err;
      }

      // Keep the converted order in review. The existing admin publication endpoint
      // performs the normal publish transition and sends matching-area opportunities.
      await writeAdminAudit(req, 'تحويل ليد إلى طلب شغل', 'work_leads', String(lead._id), 'تم إنشاء الطلب ' + order.sn + ' للمراجعة قبل النشر');
      return res.status(201).json({ message: 'تم تحويل الليد إلى طلب شغل قيد المراجعة: ' + order.sn, order: { id: order._id, sn: order.sn } });
    } catch (err) { next(err); }
  });


  router.get('/acquisition-comments', auth('admin'), async (req, res, next) => {
    try {
      const comments = await AcquisitionComment.find({}).sort({ createdAt: -1 }).limit(300).lean();
      return res.set('Cache-Control', 'no-store').json({ comments });
    } catch (err) { next(err); }
  });

  router.post('/acquisition-comments', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({
        clientName: Joi.string().trim().min(2).max(80).required(),
        phone: Joi.string().trim().min(7).max(20).required(),
        category: Joi.string().valid('كاميرات','دش','شاشات','نجار').required(),
        service: Joi.string().trim().min(2).max(100).required(),
        area: Joi.string().trim().min(2).max(150).required(),
        commentText: Joi.string().trim().max(1000).allow('').default(''),
        postText: Joi.string().trim().max(2000).allow('').default('')
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'راجع اسم صاحب التعليق ورقم الهاتف والخدمة والمنطقة' });
      if (!normalizePhone(value.phone)) return res.status(400).json({ message: 'رقم الهاتف غير صالح' });
      if (!(await isActiveService(Service, value.service))) return res.status(400).json({ message: 'الخدمة غير مفعلة في كتالوج المنصة؛ اختر خدمة معتمدة' });
      const comment = await AcquisitionComment.create({ ...value, createdBy: String(req.user?.name || 'الإدارة').slice(0,120) });
      await writeAdminAudit(req, 'إضافة صاحب تعليق من بوست جلب العملاء', 'acquisition_comments', String(comment._id), 'تم إدخاله يدويًا بواسطة الأدمن');
      return res.status(201).json({ message: 'تم تسجيل صاحب التعليق', comment });
    } catch (err) { next(err); }
  });

  router.post('/acquisition-comments/:id/convert', auth('admin'), async (req, res, next) => {
    try {
      if (!requireValidLeadId(req.params.id)) return res.status(400).json({ message: 'معرّف صاحب التعليق غير صالح' });
      const comment = await AcquisitionComment.findById(req.params.id);
      if (!comment) return res.status(404).json({ message: 'صاحب التعليق غير موجود' });
      if (comment.convertedOrderId) return res.status(409).json({ message: 'تم تحويله إلى طلب بالفعل: ' + comment.convertedOrderSN });
      const phone = normalizePhone(comment.phone || '');
      if (!phone) return res.status(400).json({ message: 'رقم الهاتف غير صالح؛ حدّث بيانات صاحب التعليق' });
      if (!(await isActiveService(Service, comment.service))) return res.status(400).json({ message: 'الخدمة لم تعد مفعلة في كتالوج المنصة؛ حدّث بيانات صاحب التعليق' });

      const conversionToken = await claimLeadConversion(AcquisitionComment, comment._id);
      if (!conversionToken) {
        const current = await AcquisitionComment.findById(comment._id);
        if (current?.convertedOrderId) return res.status(409).json({ message: 'تم تحويله إلى طلب بالفعل: ' + current.convertedOrderSN });
        return res.status(409).json({ message: 'جاري تحويل صاحب التعليق بالفعل. انتظر انتهاء العملية قبل إعادة المحاولة.' });
      }

      let order = null;
      try {
        const makeSN = () => 'SN' + String(Math.floor(100000 + Math.random() * 900000));
        const description = comment.commentText || ('عميل تواصل من بوست جلب العملاء: ' + comment.postText).slice(0, 1000);
        for (let attempt = 0; attempt < 8 && !order; attempt++) {
          try {
            order = await Order.create({
              sn: makeSN(),
              service: comment.service,
              area: comment.area,
              clientName: comment.clientName,
              clientPhone: phone,
              description,
              status: 'قيد المراجعة',
              areaMatchingEnabled: true
            });
          } catch (err) {
            if (err.code !== 11000 || attempt === 7) throw err;
          }
        }
        if (!order) throw new Error('تعذر إنشاء الطلب من صاحب التعليق.');
        await finishLeadConversion(AcquisitionComment, comment._id, conversionToken, order);
      } catch (err) {
        if (order) await Order.deleteOne({ _id: order._id }).catch(() => {});
        await releaseLeadConversion(AcquisitionComment, comment._id, conversionToken);
        throw err;
      }

      // Keep the converted order in review so the normal admin publication path
      // can review it and notify only technicians matching its service and area.
      await writeAdminAudit(req, 'تحويل صاحب تعليق إلى طلب شغل', 'acquisition_comments', String(comment._id), 'تم إنشاء الطلب ' + order.sn + ' للمراجعة قبل النشر');
      return res.status(201).json({ message: 'تم تحويل صاحب التعليق إلى طلب شغل قيد المراجعة: ' + order.sn, order: { id: order._id, sn: order.sn } });
    } catch (err) { next(err); }
  });

  router.get('/settings', auth('admin'), async (req, res, next) => {
    try {
      const config = await getAdminConfig();
      const settings = config.settings.toObject ? config.settings.toObject() : { ...config.settings };
      if (!settings.siteName || settings.siteName === 'صُنّاع') settings.siteName = 'ساتڤيو';
      return res.set('Cache-Control', 'no-store').json({ settings });
    }
    catch (err) { next(err); }
  });
  router.put('/settings', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({
        siteName: Joi.string().trim().min(2).max(100).required(),
        maintenance: Joi.boolean().required(),
        maintenanceMessage: Joi.string().trim().max(500).allow('').required(),
        maxFanniSignupAttempts: Joi.number().integer().min(1).max(100).required(),
        walletPhone1: Joi.string().trim().max(20).allow('').default(''),
        walletPhone2: Joi.string().trim().max(20).allow('').default(''),
        adminNotificationPreferences: Joi.object()
          .pattern(Joi.string().valid(...ADMIN_NOTIFICATION_CATEGORY_KEYS), Joi.boolean())
          .max(ADMIN_NOTIFICATION_CATEGORY_KEYS.length)
          .optional()
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'بيانات الإعدادات غير صحيحة' });
      const config = await getAdminConfig();
      const before = config.settings.toObject ? config.settings.toObject() : { ...config.settings };
      const valueToSave = { ...before, ...value, adminNotificationPreferences: value.adminNotificationPreferences || before.adminNotificationPreferences || {} };
      config.settings = valueToSave;
      config.history.push({ key: 'settings', before, after: valueToSave, by: adminName(req), byId: String(req.user?._id || ''), reason: 'تعديل إعدادات النظام', createdAt: new Date() });
      if (config.history.length > 200) config.history = config.history.slice(-200);
      await config.save();
      if (Boolean(before.maintenance) !== Boolean(value.maintenance) || String(before.maintenanceMessage || '') !== String(value.maintenanceMessage || '')) resetMaintenanceCache();
      await writeAdminAudit(req, 'حفظ إعدادات النظام', 'settings', 'settings', JSON.stringify({ before, after: valueToSave }));
      const maintenanceStatus = valueToSave.maintenance ? 'مفعّل' : 'غير مفعّل';
      return res.json({ message: `تم حفظ الإعدادات. وضع الصيانة ${maintenanceStatus} على طلبات العملاء والفنيين؛ حد محاولات تسجيل الفني لكل IP خلال 15 دقيقة مطبق.`, settings: config.settings });
    } catch (err) { next(err); }
  });
  router.delete('/content/faqs/:index', auth('admin'), async (req, res, next) => {
    try {
      const index = Number(req.params.index);
      if (!Number.isInteger(index) || index < 0) {
        return res.status(400).json({ message: 'رقم السؤال غير صالح' });
      }
      const config = await getAdminConfig();
      const content = config.content || { announcement: '', faqs: [] };
      const faqs = Array.isArray(content.faqs) ? content.faqs : [];
      if (index >= faqs.length) {
        return res.status(404).json({ message: 'السؤال غير موجود أو تم حذفه بالفعل' });
      }
      const beforeCount = faqs.length;
      const removed = faqs[index];
      faqs.splice(index, 1);
      content.faqs = faqs;
      config.content = content;
      config.history.push({
        key: 'content',
        before: { announcementLength: String(content.announcement || '').length, faqCount: beforeCount },
        after: { announcementLength: String(content.announcement || '').length, faqCount: faqs.length },
        by: adminName(req),
        byId: String(req.user?._id || ''),
        reason: 'حذف سؤال شائع: ' + String(removed.question || '').slice(0, 200),
        createdAt: new Date()
      });
      if (config.history.length > 200) config.history = config.history.slice(-200);
      await config.save();
      await writeAdminAudit(req, 'حذف سؤال شائع', 'content', 'faq', 'تم حذف سؤال من الأسئلة الشائعة');
      return res.json({ message: 'تم حذف السؤال ونشر التغيير لواجهة العميل.', content: config.content });
    } catch (err) { next(err); }
  });
  router.post('/content/faqs/import-defaults', auth('admin'), async (req, res, next) => {
    try {
      const config = await getAdminConfig();
      const existingFaqs = Array.isArray(config.content?.faqs) ? config.content.faqs : [];
      const beforeCount = existingFaqs.length;
      const result = mergeDefaultSatviewFaqs(existingFaqs);
      if (result.addedCount === 0) {
        return res.json({
          message: 'كل الأسئلة الافتراضية موجودة بالفعل؛ لم تتم إضافة أي تكرارات.',
          addedCount: 0,
          skippedCount: result.skippedCount,
          content: config.content
        });
      }
      config.set('content.faqs', result.faqs);
      config.history.push({
        key: 'content',
        before: { faqCount: beforeCount },
        after: { faqCount: result.faqs.length },
        by: adminName(req),
        byId: String(req.user?._id || ''),
        reason: 'استيراد أسئلة سات ڤيو الافتراضية: ' + result.addedCount + ' سؤالًا',
        createdAt: new Date()
      });
      if (config.history.length > 200) config.history = config.history.slice(-200);
      await config.save();
      await writeAdminAudit(req, 'استيراد الأسئلة الشائعة الافتراضية', 'content', 'faq', JSON.stringify({
        addedCount: result.addedCount,
        skippedCount: result.skippedCount,
        beforeCount,
        afterCount: result.faqs.length
      }));
      return res.json({
        message: 'تم استيراد أسئلة سات ڤيو بنجاح دون المساس بالأسئلة الموجودة.',
        addedCount: result.addedCount,
        skippedCount: result.skippedCount,
        content: config.content
      });
    } catch (err) {
      if (err?.code === 'FAQ_LIMIT_EXCEEDED') return res.status(409).json({ message: err.message });
      next(err);
    }
  });
  router.get('/content', auth('admin'), async (req, res, next) => {
    try { const config = await getAdminConfig(); return res.json({ content: config.content }); }
    catch (err) { next(err); }
  });
  router.patch('/content/announcement', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({ announcement: Joi.string().trim().max(1000).allow('').required(), announcementAudience: Joi.string().valid('client','fanni','both').default('client') }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'نص الإعلان غير صالح؛ الحد الأقصى 1000 حرف' });
      const config = await getAdminConfig();
      const audienceLabel = value.announcementAudience === 'both' ? 'العميل والفني' : value.announcementAudience === 'fanni' ? 'الفني' : 'العميل';
      const previousLength = String(config.content?.announcement || '').length;
      const faqCount = Array.isArray(config.content?.faqs) ? config.content.faqs.length : 0;
      // Update only the announcement path so unrelated legacy FAQ records are not revalidated.
      config.set('content.announcement', value.announcement);
      config.set('content.announcementAudience', value.announcementAudience);
      config.history.push({
        key: 'content',
        before: { announcementLength: previousLength, faqCount },
        after: { announcementLength: value.announcement.length, faqCount },
        by: adminName(req), byId: String(req.user?._id || ''),
        reason: value.announcement ? 'تعديل الإعلان فقط' : 'مسح الإعلان',
        createdAt: new Date()
      });
      if (config.history.length > 200) config.history = config.history.slice(-200);
      await config.save();
      await writeAdminAudit(req, value.announcement ? 'تعديل الإعلان' : 'مسح الإعلان', 'content', 'announcement', 'تم تحديث الإعلان دون تغيير الأسئلة الشائعة');
      return res.json({ message: value.announcement ? `تم حفظ الإعلان ونشره لواجهة ${audienceLabel}.` : 'تم مسح الإعلان من واجهتي العميل والفني.', content: config.content });
    } catch (err) { next(err); }
  });
  
  router.put('/content', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({
        announcement: Joi.string().trim().max(1000).allow('').required(),
        announcementAudience: Joi.string().valid('client','fanni','both').default('client'),
        faqs: Joi.array().max(100).items(Joi.object({
          question: Joi.string().trim().min(2).max(250).required(),
          answer: Joi.string().trim().min(2).max(1000).required(),
          active: Joi.boolean().default(true),
          audience: Joi.string().valid('client','fanni','both').default('client')
        }).required()).required()
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'نص الإعلان أو الأسئلة الشائعة غير صالح' });
      const audienceLabel = value.announcementAudience === 'both' ? 'العميل والفني' : value.announcementAudience === 'fanni' ? 'الفني' : 'العميل';
      const config = await getAdminConfig();
      const before = config.content.toObject ? config.content.toObject() : { ...config.content };
      config.content = value;
      config.history.push({ key: 'content', before: { announcementLength: String(before.announcement || '').length, faqCount: Array.isArray(before.faqs) ? before.faqs.length : 0 }, after: { announcementLength: String(value.announcement || '').length, faqCount: value.faqs.length }, by: adminName(req), byId: String(req.user?._id || ''), reason: 'تعديل محتوى الواجهة', createdAt: new Date() });
      if (config.history.length > 200) config.history = config.history.slice(-200);
      await config.save();
      await writeAdminAudit(req, 'تعديل محتوى الواجهة', 'content', 'content', 'تم حفظ الإعلان والأسئلة الشائعة');
      return res.json({ message: `تم حفظ المحتوى، والإعلان موجّه إلى ${audienceLabel}.`, content: config.content });
    } catch (err) { next(err); }
  });
  router.get('/support/search', auth('admin'), async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 100);
      if (q.length < 2) return res.status(400).json({ message: 'اكتب رقم طلب أو هاتفًا أو كود تتبع من حرفين على الأقل' });
      const literal = q.replace(/[^a-zA-Z0-9\u0600-\u06FF ]/g, '').replace(/\s+/g, ' ');
      if (literal.length < 2) return res.status(400).json({ message: 'نص البحث غير صالح' });
      const rx = new RegExp(literal, 'i');
      const [orders, complaints] = await Promise.all([
        Order.find({ $or: [{ sn: rx }, { clientPhone: rx }, { clientName: rx }] }).select('sn service status clientName clientPhone area adminActionNote createdAt').sort({ createdAt: -1 }).limit(30).lean(),
        Complaint.find({ $or: [{ sn: rx }, { clientName: rx }, { text: rx }] }).sort({ createdAt: -1 }).limit(30).lean()
      ]);
      return res.json({ orders, complaints });
    } catch (err) { next(err); }
  });
  router.post('/support/:sn/review', auth('admin'), async (req, res, next) => {
    try {
      const sn = String(req.params.sn || '').trim().toUpperCase();
      if (!/^SN\d{6}$/.test(sn)) return res.status(400).json({ message: 'كود الطلب غير صالح؛ استخدم SN متبوعًا بستة أرقام' });
      const complaint = await Complaint.findOne({ sn }).sort({ createdAt: -1 });
      if (complaint) { complaint.status = 'قيد المراجعة'; complaint.reviewedAt = new Date(); complaint.reviewedBy = adminName(req); await complaint.save(); }
      else { const order = await Order.findOne({ sn }); if (!order) return res.status(404).json({ message: 'لا يوجد طلب أو شكوى بهذا الكود' }); order.adminActionNote = 'تم وضع علامة مراجعة من أدوات الدعم'; order.adminActionAt = new Date(); order.adminActionBy = adminName(req); await order.save(); }
      await writeAdminAudit(req, 'وضع علامة مراجعة', 'support', sn, 'مراجعة من أدوات الدعم');
      return res.json({ message: 'تم وضع علامة المراجعة', sn });
    } catch (err) { next(err); }
  });
  router.get('/support/violations', auth('admin'), async (req, res, next) => {
    try { const logs = await AdminAuditLog.find({ category: 'support' }).sort({ createdAt: -1 }).limit(200).lean(); return res.json({ violations: logs, items: logs }); }
    catch (err) { next(err); }
  });
  router.get('/client-accounts/:id/profile', auth('admin'), async (req, res, next) => {
    try {
      if (!/^[a-f0-9]{24}$/i.test(String(req.params.id || ''))) return res.status(400).json({ message: 'معرّف العميل غير صالح.' });
      const client = await Client.findById(req.params.id).select('name phone status').lean();
      if (!client) return res.status(404).json({ message: 'حساب العميل غير موجود.' });
      return res.set('Cache-Control', 'no-store').json({ client: { _id: String(client._id), name: client.name, phone: client.phone, status: client.status } });
    } catch (err) { next(err); }
  });
  router.patch('/client-accounts/:id/profile', auth('admin'), async (req, res, next) => {
    try {
      if (!/^[a-f0-9]{24}$/i.test(String(req.params.id || ''))) return res.status(400).json({ message: 'معرّف العميل غير صالح.' });
      const schema = Joi.object({ name: Joi.string().trim().min(2).max(50).required(), phone: Joi.string().trim().required() }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'اكتب اسم العميل ورقم الهاتف بشكل صحيح.' });
      const name = String(value.name || '').trim();
      const phone = normalizePhone(value.phone);
      if (!/^[\p{L}\p{M} .'-]{2,50}$/u.test(name)) return res.status(400).json({ message: 'اسم العميل غير صحيح.' });
      if (!phone || !/^01[0-9]{9}$/.test(phone)) return res.status(400).json({ message: 'رقم الهاتف غير صحيح.' });
      const client = await Client.findById(req.params.id);
      if (!client) return res.status(404).json({ message: 'حساب العميل غير موجود.' });
      const duplicate = await Client.findOne({ phone, _id: { $ne: client._id } }).select('_id');
      if (duplicate) return res.status(409).json({ message: 'رقم الهاتف مسجل بالفعل في حساب آخر.' });
      const before = { name: client.name, phone: client.phone };
      client.name = name; client.phone = phone;
      await client.save();
      writeAdminAudit(req, 'تعديل بيانات عميل', 'clients', String(client._id), JSON.stringify({ before, after: { name, phone } }))
        .catch(err => console.error('Could not write client profile audit:', err.message));
      return res.set('Cache-Control', 'no-store').json({
        message: 'تم حفظ بيانات العميل بنجاح.',
        client: { _id: String(client._id), name: client.name, phone: client.phone, status: client.status }
      });
    } catch (err) {
      if (err && err.code === 11000) return res.status(409).json({ message: 'رقم الهاتف مسجل بالفعل في حساب آخر.' });
      next(err);
    }
  });

  router.patch('/clients/:phone/password', auth('admin'), async (req, res, next) => {
    try {
      const phone = normalizePhone(String(req.params.phone || '').trim());
      if (!phone || !/^01[0-9]{9}$/.test(phone)) return res.status(400).json({ message: 'رقم هاتف العميل غير صالح.' });
      const schema = Joi.object({ newPassword: Joi.string().min(8).max(128).required(), confirmPassword: Joi.string().required() }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error || value.newPassword !== value.confirmPassword) return res.status(400).json({ message: 'كلمة السر يجب ألا تقل عن 8 أحرف، والتأكيد يجب أن يطابقها.' });
      const client = await Client.findOne({ phone }).select('+passwordHash');
      if (!client) return res.status(404).json({ message: 'حساب العميل المسجل غير موجود.' });
      client.passwordHash = await bcrypt.hash(value.newPassword, 12);
      client.tokenVersion = Number(client.tokenVersion || 0) + 1;
      await client.save();
      const SupportPassword = require('../../models/SupportPassword');
      await SupportPassword.updateMany({ ownerRole: 'client', accountId: client._id, usedAt: null, revokedAt: null }, { $set: { revokedAt: new Date(), revokedBy: req.user._id } });
      await writeAdminAudit(req, 'تغيير كلمة سر عميل', 'clients', phone, 'تغيير كلمة سر الحساب من لوحة الإدارة دون تسجيل كلمة السر');
      return res.json({ message: 'تم تغيير كلمة سر العميل بنجاح.' });
    } catch (err) { next(err); }
  });
  
  router.get('/clients', auth('admin'), async (req, res, next) => {
    try {
      const search = String(req.query.search || '').trim().slice(0, 100);
      const page = Math.max(1, Math.min(1000000, Number.parseInt(req.query.page, 10) || 1));
      const limitValue = Number.parseInt(req.query.limit, 10);
      const limit = Number.isInteger(limitValue) && limitValue > 0 ? Math.min(limitValue, 100) : 25;
      const filter = { archivedAt: null };
      if (search.length >= 2) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const rx = new RegExp(escaped, 'i');
        const accountMatches = [{ name: rx }, { phone: rx }];
        // Order numbers are lookup keys only: resolve them to a real Client account
        // and never create or return a synthetic customer row.
        if (/^SN\d{6}$/i.test(search)) {
          const matchedOrder = await Order.findOne({ sn: search.toUpperCase() })
            .select('clientAccount clientPhone').lean();
          if (matchedOrder?.clientAccount) accountMatches.push({ _id: matchedOrder.clientAccount });
          const linkedPhone = normalizePhone(matchedOrder?.clientPhone || '');
          if (linkedPhone) accountMatches.push({ phone: linkedPhone });
        }
        filter.$or = accountMatches;
      }
      const requestedStatus = String(req.query.status || '').trim();
      if (['نشط', 'معلق'].includes(requestedStatus)) filter.status = requestedStatus;

      const [registered, total] = await Promise.all([
        Client.find(filter)
          .select('name phone status adminNote walletBalance walletFrozen createdAt archivedAt')
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Client.countDocuments(filter)
      ]);

      // The client list is account-based. An order phone is only a lookup key
      // for an existing Client document; order records never create client rows.
      const clients = registered.map(client => ({
        id: String(client._id),
        _id: String(client._id),
        name: client.name,
        phone: client.phone,
        status: client.status,
        adminNote: client.adminNote || '',
        walletBalance: Number(client.walletBalance || 0),
        walletFrozen: Boolean(client.walletFrozen),
        createdAt: client.createdAt,
        orderCount: 0,
        lastOrder: ''
      }));
      const phones = clients.map(client => normalizePhone(client.phone || '')).filter(Boolean);
      const [ratingStats, completedStats, orderStats] = phones.length ? await Promise.all([
        Rating.aggregate([
          { $match: { clientPhone: { $in: phones }, reviewerRole: 'fanni' } },
          { $group: { _id: '$clientPhone', average: { $avg: '$stars' }, count: { $sum: 1 } } }
        ]),
        Order.aggregate([
          { $match: { clientPhone: { $in: phones }, status: 'تم الانتهاء' } },
          { $group: { _id: '$clientPhone', count: { $sum: 1 } } }
        ]),
        Order.aggregate([
          { $match: { clientPhone: { $in: phones } } },
          { $sort: { createdAt: 1 } },
          { $group: { _id: '$clientPhone', count: { $sum: 1 }, lastOrderAt: { $max: '$createdAt' }, lastOrder: { $last: '$sn' } } }
        ])
      ]) : [[], [], []];
      const ratingsByPhone = new Map(ratingStats.map(item => [normalizePhone(item._id || ''), item]));
      const completedByPhone = new Map(completedStats.map(item => [normalizePhone(item._id || ''), item.count]));
      const ordersByPhone = new Map(orderStats.map(item => [normalizePhone(item._id || ''), item]));
      for (const client of clients) {
        const phone = normalizePhone(client.phone || '');
        const rating = ratingsByPhone.get(phone);
        const order = ordersByPhone.get(phone);
        client.ratingAverage = rating ? Math.round(rating.average * 100) / 100 : 0;
        client.ratingCount = rating?.count || 0;
        client.completedJobs = completedByPhone.get(phone) || 0;
        client.orderCount = order?.count || 0;
        client.lastOrder = order?.lastOrder || '';
        client.lastOrderAt = order?.lastOrderAt || null;
      }
      return res.set('Cache-Control', 'no-store').json({
        clients, items: clients, page, limit, total, pages: Math.ceil(total / limit),
        hasPreviousPage: page > 1, hasNextPage: page * limit < total
      });
    } catch (err) { next(err); }
  });
    router.post('/reports', auth('admin'), async (req, res, next) => {
    try {
      const schema = Joi.object({
        startDate: Joi.string().isoDate().allow('').optional(),
        endDate: Joi.string().isoDate().allow('').optional(),
        service: Joi.string().trim().max(100).allow('').optional(),
        area: Joi.string().trim().max(250).allow('').optional()
      }).required();
      const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (error) return res.status(400).json({ message: 'فلاتر التقرير غير صحيحة', details: error.details.map(item => item.message) });
      const filter = {};
      if (value.startDate || value.endDate) {
        filter.createdAt = {};
        if (value.startDate) filter.createdAt.$gte = new Date(value.startDate + 'T00:00:00.000Z');
        if (value.endDate) {
          const end = new Date(value.endDate + 'T00:00:00.000Z');
          end.setUTCDate(end.getUTCDate() + 1);
          filter.createdAt.$lt = end;
        }
        if (filter.createdAt.$gte && filter.createdAt.$lt && filter.createdAt.$gte >= filter.createdAt.$lt) {
          return res.status(400).json({ message: 'تاريخ البداية يجب أن يكون قبل تاريخ النهاية أو مساويًا له' });
        }
      }
      if (value.service) filter.service = value.service;
      if (value.area) filter.area = value.area;
  
      const [totalOrders, completedOrders, cancelledOrders, pendingOrders, publishedOrders, topServices, approvedTechnicians, activeClients] = await Promise.all([
        Order.countDocuments(filter),
        Order.countDocuments({ ...filter, status: { $in: ['تم الانتهاء', 'منتهي'] } }),
        Order.countDocuments({ ...filter, status: { $in: ['ملغي', 'منتهي - اعتذار', 'اعتذار'] } }),
        Order.countDocuments({ ...filter, status: 'قيد المراجعة' }),
        Order.countDocuments({ ...filter, status: { $in: ['تم النشر', 'وصلتك عروض'] } }),
        Order.aggregate([
          { $match: filter },
          { $group: { _id: '$service', count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $limit: 10 }
        ]),
        Fanni.countDocuments({ role: 'fanni', status: 'معتمد' }),
        Client.countDocuments({ status: 'نشط' })
      ]);
      return res.set('Cache-Control', 'no-store').json({
        message: 'تم إنشاء التقرير من بيانات قاعدة البيانات',
        generatedAt: new Date(),
        filters: { startDate: value.startDate || '', endDate: value.endDate || '', service: value.service || '', area: value.area || '' },
        summary: { totalOrders, completedOrders, cancelledOrders, pendingOrders, publishedOrders, approvedTechnicians, activeClients },
        topServices: topServices.map(item => ({ service: item._id || 'غير محدد', count: item.count }))
      });
    } catch (error) { return next(error); }
  });

  router.get('/page-visits', auth('admin'), async (req,res,next)=>{try{const parsedLimit=Number.parseInt(req.query.limit,10),limit=Number.isInteger(parsedLimit)&&parsedLimit>0?Math.min(parsedLimit,200):100,pageKey=String(req.query.pageKey||'').trim().slice(0,80),range=String(req.query.range||'all'),rangeMs=range==='24h'?24*60*60*1000:range==='7d'?7*24*60*60*1000:0,match={};if(pageKey)match.pageKey=pageKey;if(rangeMs)match.visitedAt={$gte:new Date(Date.now()-rangeMs)};const [summary,recent,total]=await Promise.all([PageVisit.aggregate([{$match:match},{$group:{_id:{pageKey:'$pageKey',pageName:'$pageName'},visits:{$sum:1},lastVisit:{$max:'$visitedAt'}}},{$sort:{visits:-1,lastVisit:-1}},{$limit:100}]),PageVisit.find(match).sort({visitedAt:-1}).limit(limit).select('pageKey pageName path referrer visitedAt').lean(),PageVisit.countDocuments(match)]);return res.set('Cache-Control','no-store').json({summary:summary.map(item=>({pageKey:item._id.pageKey,pageName:item._id.pageName,visits:item.visits,lastVisit:item.lastVisit})),recent,total,range:rangeMs?range:'all'});}catch(err){next(err);}});

router.get('/audit-logs', auth('admin'), async (req, res, next) => {
  try {
    const query = {};
    if (req.query.date) {
      const date = new Date(String(req.query.date) + 'T00:00:00.000Z');
      if (Number.isNaN(date.getTime())) return res.status(400).json({ message: 'التاريخ غير صالح' });
      const end = new Date(date); end.setUTCDate(end.getUTCDate() + 1);
      query.createdAt = { $gte: date, $lt: end };
    }
    const logs = await AdminAuditLog.find(query).sort({ createdAt: -1 }).limit(200).lean();
    return res.set('Cache-Control', 'no-store').json({ logs, items: logs });
  } catch (err) { next(err); }
});
router.get('/pricing', auth('admin'), async (req, res, next) => {
  try {
    const config = await getAdminConfig();
    return res.set('Cache-Control', 'no-store').json({ pricing: config.pricing, history: config.history.filter(x => x.key === 'pricing').slice(-100).reverse() });
  } catch (err) { next(err); }
});
router.put('/pricing', auth('admin'), async (req, res, next) => {
  try {
    const schema = Joi.object({
      check: Joi.number().min(0).max(100000).required(),
      commission: Joi.number().min(0).max(100).required(),
      minOffer: Joi.number().integer().min(1).max(1000000).required(),
      maxOffer: Joi.number().integer().min(1).max(1000000).required()
    }).required();
    const { error, value } = schema.validate(req.body || {}, { abortEarly: false, stripUnknown: true });
    if (error) return res.status(400).json({ message: 'تحقق من رسوم الفرصة والعمولة والحدود السعرية' });
    if (value.minOffer > value.maxOffer) return res.status(400).json({ message: 'الحد الأدنى لا يمكن أن يكون أكبر من الحد الأقصى' });
    const config = await getAdminConfig();
    const before = config.pricing.toObject ? config.pricing.toObject() : { ...config.pricing };
    config.pricing = value;
    config.history.push({ key: 'pricing', before, after: value, by: adminName(req), byId: String(req.user?._id || ''), reason: 'تعديل الأسعار من لوحة الإدارة', createdAt: new Date() });
    if (config.history.length > 200) config.history = config.history.slice(-200);
    await config.save();
    await writeAdminAudit(req, 'تعديل الأسعار والعمولات', 'pricing', 'pricing', JSON.stringify({ before, after: value }));
    return res.json({ message: 'تم حفظ الأسعار وسجل التغيير', pricing: config.pricing, history: config.history.filter(x => x.key === 'pricing').slice(-100).reverse() });
  } catch (err) { next(err); }
});

  return router;
}

module.exports = createAdminPlatformRouter;
