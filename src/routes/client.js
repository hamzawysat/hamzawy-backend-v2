'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Joi = require('joi');
const mongoose = require('mongoose');
const crypto = require('crypto');

const Client = require('../models/Client');
const Fanni = require('../models/Fanni');
const PhoneIdentity = require('../models/PhoneIdentity');
const AdminConfig = require('../models/AdminConfig');
const { createReferralWithRegistrationRisk } = require('../services/referralRegistrationRisk');
const { readReferralCode } = require('../utils/referralCodes');
const Order = require('../models/Order');
const Rating = require('../models/Rating');
const WalletTransaction = require('../models/WalletTransaction');
const ClientTopupRequest = require('../models/ClientTopupRequest');
const createClientCommerceRouter = require('./clientCommerce');
const { clientAuth } = require('../middleware/clientAuth');
const { normalizePhone } = require('../utils/phone');

const { notifyAdmins, createNotification } = require('../utils/notifications');
const { referralFingerprint } = require('../utils/referralFingerprint');
const { recordAccountEvent } = require('../services/accountActivity');

const router = express.Router();

// Retain the client order-payment endpoint; legacy subscription routes stay disabled.
router.use(createClientCommerceRouter({ clientAuth, Client, Order, WalletTransaction, mongoose, createNotification, notifyAdmins, subscriptionsEnabled: false }));


const registerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(50).required(),
  phone: Joi.string().trim().required(),
  password: Joi.string().min(8).max(128).required(),
  confirmPassword: Joi.string().valid(Joi.ref('password')).required(),
  referralCode: Joi.string().trim().max(50).allow('').optional()
}).unknown(false);

const loginSchema = Joi.object({
  phone: Joi.string().trim().required(),
  password: Joi.string().min(1).max(128).required()
}).unknown(false);

function issueToken(client) {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET_MISSING');
  return jwt.sign(
    { id: String(client._id), role: 'client', tokenVersion: Number(client.tokenVersion || 0) },
    process.env.JWT_SECRET,
    { expiresIn: '7d', issuer: 'sonaa-backend-v2', audience: 'sonaa-client' }
  );
}

function safeOrder(order, clientRating = null, ratingsByFanni = new Map(), completedByFanni = new Map(), assignedFanniPhones = new Map()) {
  const data = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  const acceptedOffer = Array.isArray(data.offers)
    ? data.offers.find(offer => String(offer._id) === String(data.acceptedOfferId))
    : null;

  return {
    _id: data._id,
    sn: data.sn,
    service: data.service,
    serviceItems: Array.isArray(data.serviceItems) ? data.serviceItems.map(item => ({ name: item.name, quantity: Number(item.quantity || 1), pricingType: item.pricingType || 'none', priceMin: item.priceMin ?? null, priceMax: item.priceMax ?? null, linePriceMin: item.linePriceMin ?? null, linePriceMax: item.linePriceMax ?? null, pricingNote: item.pricingNote || '' })) : [],
    serviceFixedTotal: data.serviceFixedTotal ?? null,
    servicePricingType: data.servicePricingType || 'none',
    servicePriceMin: data.servicePriceMin ?? null,
    servicePriceMax: data.servicePriceMax ?? null,
    servicePricingNote: data.servicePricingNote || '',
    area: data.area,
    description: data.description || '',
    budget: data.budget || '',
    status: data.status,
    createdAt: data.createdAt,
    expiresAt: data.expiresAt,
    assignedFanniName: data.status === 'تم اختيار فني' ? (data.assignedFanniName || '') : '',
    assignedFanniPhone: data.status === 'تم اختيار فني' ? (acceptedOffer?.fanniPhone || assignedFanniPhones.get(String(data.assignedFanni || '')) || '') : '',
    acceptedOfferId: data.acceptedOfferId || null,
    acceptedOfferPrice: data.acceptedOfferPrice ?? null,
    paymentMethod: data.paymentMethod || '',
    baseWalletAmount: Number(data.baseWalletAmount || 0),
    cashDueAmount: Number(data.cashDueAmount || 0),
    clientPaymentStatus: data.clientPaymentStatus || 'unpaid',
    clientPaymentAmount: Number(data.clientPaymentAmount || 0),
    chatMessages: (data.chatMessages || []).map(message => ({ senderRole: message.senderRole, text: message.text, targetOfferId: message.targetOfferId || '', createdAt: message.createdAt })),
    priceChangeRequests: (data.priceChangeRequests || []).map(item => ({ _id: String(item._id), oldPrice: item.oldPrice, newPrice: item.newPrice, reason: item.reason, status: item.status, requestedAt: item.requestedAt, decidedAt: item.decidedAt, paymentMethod: item.paymentMethod || '', walletAmount: Number(item.walletAmount || 0), cashAmount: Number(item.cashAmount || 0) })),
    completionDeclaredAt: data.completionDeclaredAt || null,
    clientConfirmedAt: data.clientConfirmedAt || null,
    warrantyStartsAt: data.warrantyStartsAt || null,
    warrantyExpiresAt: data.warrantyExpiresAt || null,
    warrantyStatus: data.warrantyStatus || 'pending',
    unreadOffersCount: (() => {
      const seenAt = data.clientOffersSeenAt ? new Date(data.clientOffersSeenAt).getTime() : 0;
      return (Array.isArray(data.offers) ? data.offers : []).filter(offer => {
        const offeredAt = offer?.date ? new Date(offer.date).getTime() : 0;
        return Number.isFinite(offeredAt) && offeredAt > seenAt;
      }).length;
    })(),
    offers: data.servicePricingType === 'fixed' ? [] : (() => {
      const seenTechnicians = new Set();
      const uniqueOffers = (Array.isArray(data.offers) ? data.offers : []).filter(offer => {
        const id = String(offer?.fanni?._id || offer?.fanni || offer?.fanniId || '').trim();
        if (!id) return true;
        if (seenTechnicians.has(id)) return false;
        seenTechnicians.add(id);
        return true;
      });
      return uniqueOffers.map(offer => {
        const id = String(offer.fanni?._id || offer.fanni || offer.fanniId || '');
        const rating = ratingsByFanni.get(id);
        return {
          _id: offer._id,
          offerId: String(offer._id || ''),
          fanniName: offer.fanniName || 'فني',
          fanniPhotoUrl: offer.fanniPhotoUrl || (id ? '/api/fanni/' + id + '/photo' : ''),
          fanniLevel: offer.fanniLevel || 'مبتدئ',
          fanniBadges: Array.isArray(offer.fanniBadges) ? offer.fanniBadges : [],
          price: offer.price,
          priceNum: offer.priceNum,
          message: offer.message || '',
          date: offer.date,
          fanniRatingAverage: rating ? Math.round(Number(rating.average || 0) * 100) / 100 : 0,
          fanniRatingCount: rating?.count || 0,
          fanniCompletedJobs: completedByFanni.get(id) || 0
        };
      });
    })(),
    priceChangeRequests: (Array.isArray(data.priceChangeRequests) ? data.priceChangeRequests : []).map(request => ({
      _id: String(request._id),
      oldPrice: request.oldPrice,
      newPrice: request.newPrice,
      reason: request.reason,
      status: request.status,
      requestedAt: request.requestedAt,
      decidedAt: request.decidedAt
    })),
    myRating: clientRating ? {
      reviewerRole: clientRating.reviewerRole,
      stars: clientRating.stars,
      comment: clientRating.comment || '',
      createdAt: clientRating.createdAt
    } : null,
    canRate: !clientRating
  };
}

router.post('/register', async (req, res, next) => {
  try {
    const { error, value } = registerSchema.validate(req.body || {}, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        message: 'راجع بيانات التسجيل. الاسم ورقم الموبايل وكلمة السر وتأكيدها مطلوبة، وكلمة السر 8 أحرف على الأقل.',
        details: error.details.map(item => item.message)
      });
    }

    const phone = normalizePhone(value.phone);
    if (!phone) return res.status(400).json({ message: 'رقم الموبايل غير صحيح؛ اكتب رقمًا مصريًا يبدأ بـ 01 ويتكون من 11 رقمًا' });

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({ message: 'التسجيل غير متاح بسبب إعدادات الخادم' });
    }

    const [existing, existingFanni] = await Promise.all([
      Client.findOne({ phone }).select('_id'),
      Fanni.findOne({ phone, role: 'fanni' }).select('_id')
    ]);
    if (existing || existingFanni) return res.status(409).json({ message: 'رقم الموبايل مسجل بالفعل. سجّل الدخول بدل إنشاء حساب جديد.' });

    const passwordHash = await bcrypt.hash(value.password, 12);
    const _fp = referralFingerprint(req);
    const signupFingerprint = { registrationIpHash: _fp.registrationIpHash, registrationUserAgentHash: _fp.registrationUserAgentHash, registrationDeviceIdHash: _fp.registrationDeviceIdHash };
    let client;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        // Shared unique reservation prevents cross-role and concurrent signup races.
        const [existingClient, existingFanni] = await Promise.all([
          Client.findOne({ phone }).select('_id').session(session),
          Fanni.findOne({ phone, role: 'fanni' }).select('_id').session(session)
        ]);
        if (existingClient || existingFanni) throw new Error('PHONE_ALREADY_REGISTERED');
        const clientId = new mongoose.Types.ObjectId();
        await PhoneIdentity.create([{ phone, ownerRole: 'client', ownerId: clientId }], { session });
        let inviterId = null;
        let usedCode = '';
        if (value.referralCode) {
          const config = await AdminConfig.findOne({ key: 'main' }).select('settings').session(session).lean();
          if (config?.settings?.referralsEnabled === false) throw new Error('REFERRALS_DISABLED');
          const decoded = readReferralCode(value.referralCode);
          if (!decoded || decoded.kind !== 'client') throw new Error('INVALID_REFERRAL_CODE');
          // Cross-role accounts may register normally, but cannot earn a referral reward through the same phone.
          const existingFanni = await Fanni.findOne({ phone }).select('_id').session(session);
          if (!existingFanni) {
            if (decoded.inviterId === String(client?._id || '')) throw new Error('SELF_REFERRAL');
            const inviter = await Client.findById(decoded.inviterId).select('_id phone').session(session);
            if (!inviter) throw new Error('REFERRER_NOT_FOUND');
            if (normalizePhone(inviter.phone) === phone) throw new Error('SELF_REFERRAL');
            inviterId = inviter._id;
            usedCode = decoded.code;
          }
        }
        const created = await Client.create([{ _id: clientId, name: value.name, phone, passwordHash, ...signupFingerprint }], { session });
        client = created[0];
        if (inviterId) {
          const number = 'RF' + crypto.randomBytes(6).toString('hex').toUpperCase();
          await createReferralWithRegistrationRisk({
            kind: 'client', inviterId, inviteeId: client._id, number,
            usedCode, requiredCount: 1, session
          });
        }
      });
    } finally {
      await session.endSession();
    }
    await recordAccountEvent(Client, client, req, 'register').catch(() => {});
    await notifyAdmins({
      type: 'admin_new_client',
      title: 'عميل جديد',
      message: 'تم تسجيل عميل جديد باسم ' + client.name + ' ورقم ' + client.phone + '.',
      link: '/admin?tab=clients',
      dedupeKey: 'admin-new-client:' + String(client._id)
    });
    const token = issueToken(client);

    return res.status(201).json({
      message: 'تم إنشاء حسابك بنجاح',
      token,
      client: { id: String(client._id), name: client.name, phone: client.phone, status: client.status }
    });
  } catch (error) {
    if (error?.message === 'PHONE_ALREADY_REGISTERED') return res.status(409).json({ message: 'رقم الموبايل مسجل بالفعل كعميل أو فني. سجّل الدخول إلى حسابك الحالي.' });
    if (error?.message === 'REFERRALS_DISABLED') return res.status(403).json({ message: 'نظام الدعوات متوقف حاليًا ولا يمكن التسجيل من خلال دعوة جديدة.' });
    if (error?.message === 'INVALID_REFERRAL_CODE') return res.status(400).json({ message: 'كود الدعوة غير صحيح أو غير مخصص للعملاء.' });
    if (error?.message === 'SELF_REFERRAL') return res.status(400).json({ message: 'لا يمكنك استخدام كود دعوتك على حسابك.' });
    if (error?.message === 'REFERRER_NOT_FOUND') return res.status(400).json({ message: 'صاحب كود الدعوة غير موجود.' });
    if (error && error.code === 11000) return res.status(409).json({ message: 'رقم الموبايل مسجل بالفعل. سجّل الدخول.' });
    return next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { error, value } = loginSchema.validate(req.body || {}, { abortEarly: false });
    if (error) return res.status(400).json({ message: 'اكتب رقم الموبايل وكلمة السر بشكل صحيح' });
    if (!process.env.JWT_SECRET) return res.status(503).json({ message: 'تسجيل الدخول غير متاح بسبب إعدادات الخادم' });

    const phone = normalizePhone(value.phone);
    const client = phone ? await Client.findOne({ phone }).select('+passwordHash') : null;
    let supportLogin = false;
    const normalPasswordOk = Boolean(client && client.passwordHash && await bcrypt.compare(value.password, client.passwordHash));
    if (!client) return res.status(401).json({ message: 'رقم الموبايل أو كلمة السر غير صحيحة' });
    if (client.archivedAt) return res.status(403).json({ message: 'حساب العميل مؤرشف ولا يمكن تسجيل الدخول به. تواصل مع الإدارة إذا كنت تعتقد أن ذلك حدث بالخطأ.', code: 'ACCOUNT_ARCHIVED' });
    if (client.status !== 'نشط') return res.status(403).json({ message: 'حساب العميل موقوف مؤقتًا' });
    if (!normalPasswordOk) {
      const SupportPassword = require('../models/SupportPassword');
      const support = await SupportPassword.findOne({ ownerRole: 'client', accountId: client._id, usedAt: null, revokedAt: null }).select('+passwordHash');
      if (!support || !(await bcrypt.compare(value.password, support.passwordHash))) {
        return res.status(401).json({ message: 'رقم الموبايل أو كلمة السر غير صحيحة' });
      }
      const consumed = await SupportPassword.findOneAndUpdate(
        { _id: support._id, ownerRole: 'client', accountId: client._id, usedAt: null, revokedAt: null },
        { $set: { usedAt: new Date(), usedIp: String(req.ip || '').slice(0, 64), usedUserAgent: String(req.headers['user-agent'] || '').slice(0, 300) } },
        { new: true }
      );
      if (!consumed) return res.status(401).json({ message: 'كلمة دعم الحساب استُخدمت بالفعل. اطلب إصدار كلمة جديدة من الإدارة.' });
      supportLogin = true;
    }
    await recordAccountEvent(Client, client, req, 'login').catch(() => {});
    const mustChangePassword = supportLogin || client.mustChangePassword === true;
    const token = mustChangePassword
      ? jwt.sign({ id: String(client._id), role: 'client', tokenVersion: Number(client.tokenVersion || 0), mustChangePassword: true }, process.env.JWT_SECRET, { expiresIn: '15m', issuer: 'sonaa-backend-v2', audience: 'sonaa-client' })
      : issueToken(client);
    await notifyAdmins({
      type: 'admin_client_login', title: 'تسجيل دخول عميل',
      message: 'سجّل العميل ' + client.name + ' (' + client.phone + ') الدخول إلى حسابه.',
      link: '/admin?tab=clients'
    });
    return res.json({
      message: mustChangePassword ? 'يجب تغيير كلمة المرور الآن للمتابعة.' : 'تم تسجيل الدخول بنجاح',
      token,
      mustChangePassword,
      client: { id: String(client._id), name: client.name, phone: client.phone, status: client.status }
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', clientAuth, async (req, res, next) => {
  try {
    const invalidated = await Client.findByIdAndUpdate(
      req.client._id,
      { $inc: { tokenVersion: 1 } },
      { new: true, projection: { _id: 1 } }
    );
    if (!invalidated) return res.status(401).json({ message: 'انتهت صلاحية الجلسة. سجّل الدخول مرة أخرى.' });
    await recordAccountEvent(Client, req.client, req, 'logout').catch(() => {});
    await notifyAdmins({
      type: 'admin_client_logout', title: 'تسجيل خروج عميل',
      message: 'سجّل العميل ' + req.client.name + ' (' + req.client.phone + ') الخروج من حسابه.',
      link: '/admin?tab=clients',
      dedupeKey: 'client-logout:' + crypto.createHash('sha256').update(String(req.headers.authorization || '')).digest('hex')
    });
    return res.json({ message: 'تم تسجيل الخروج بنجاح.' });
  } catch (error) { return next(error); }
});

router.get('/me', clientAuth, (req, res) => {
  return res.set('Cache-Control', 'no-store').json({
    client: { id: String(req.client._id), name: req.client.name, phone: req.client.phone, status: req.client.status }
  });
});

const profileUpdateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(50).required(),
  phone: Joi.string().trim().required()
}).unknown(false);

router.patch('/me', clientAuth, async (req, res, next) => {
  try {
    const { error, value } = profileUpdateSchema.validate(req.body || {}, { abortEarly: false });
    if (error) return res.status(400).json({ message: 'اكتب الاسم ورقم الهاتف بشكل صحيح.' });
    const name = String(value.name || '').trim();
    const phone = normalizePhone(value.phone);
    if (!/^[\p{L}\p{M} .'-]{2,50}$/u.test(name)) {
      return res.status(400).json({ message: 'الاسم غير صحيح؛ اكتب اسمًا من حرفين على الأقل.' });
    }
    if (!phone || !/^01[0-9]{9}$/.test(phone)) {
      return res.status(400).json({ message: 'رقم الهاتف غير صحيح؛ اكتب 11 رقمًا يبدأ بـ 01.' });
    }
    const duplicate = await Client.findOne({ phone, _id: { $ne: req.client._id } }).select('_id');
    if (duplicate) return res.status(409).json({ message: 'رقم الهاتف مسجل بالفعل في حساب آخر.' });
    req.client.name = name;
    req.client.phone = phone;
    await req.client.save();
    return res.set('Cache-Control', 'no-store').json({
      message: 'تم تحديث بيانات حسابك بنجاح.',
      client: { id: String(req.client._id), name: req.client.name, phone: req.client.phone, status: req.client.status }
    });
  } catch (error) {
    if (error && error.code === 11000) return res.status(409).json({ message: 'رقم الهاتف مسجل بالفعل في حساب آخر.' });
    return next(error);
  }
});

router.post('/orders/claim', clientAuth, async (req, res, next) => {
  try {
    const sn = String(req.body?.sn || '').trim().toUpperCase();
    const oldToken = String(req.body?.clientToken || '').trim();
    if (!/^SN\d{6}$/.test(sn) || !oldToken) {
      return res.status(400).json({ message: 'اكتب رقم الطلب القديم بشكل صحيح من الجهاز الذي أنشأته منه' });
    }

    let payload;
    try {
      payload = jwt.verify(oldToken, process.env.JWT_SECRET);
    } catch {
      return res.status(403).json({ message: 'تعذر إثبات ملكية الطلب القديم من هذا الجهاز' });
    }
    if (payload.purpose !== 'client-order' || String(payload.sn || '').toUpperCase() !== sn) {
      return res.status(403).json({ message: 'بيانات ملكية الطلب القديم غير صحيحة' });
    }

    const order = await Order.findOne({ _id: payload.orderId, sn });
    if (!order) return res.status(404).json({ message: 'الطلب القديم غير موجود أو بياناته غير مطابقة' });
    if (normalizePhone(order.clientPhone) !== req.client.phone) {
      return res.status(403).json({ message: 'رقم الموبايل في الطلب القديم لا يطابق حسابك. تواصل مع الإدارة لربطه بأمان.' });
    }
    if (order.clientAccount && String(order.clientAccount) !== String(req.clientId)) {
      return res.status(409).json({ message: 'الطلب مرتبط بالفعل بحساب عميل آخر' });
    }
    if (String(order.clientAccount || '') === String(req.clientId)) {
      if (!order.clientAccountLinkedAt) {
        order.clientAccountLinkedAt = new Date();
        await order.save();
      }
      return res.json({ message: 'الطلب مرتبط بحسابك بالفعل', order: safeOrder(order) });
    }

    const linked = await Order.findOneAndUpdate(
      { _id: order._id, $or: [{ clientAccount: null }, { clientAccount: { $exists: false } }] },
      { $set: { clientAccount: req.clientId, clientAccountLinkedAt: new Date() } },
      { new: true, runValidators: true }
    );
    if (!linked) return res.status(409).json({ message: 'تعذر ربط الطلب؛ قد يكون مرتبطًا بحساب آخر بالفعل' });

    return res.json({ message: 'تم ربط الطلب القديم بحسابك بنجاح', order: safeOrder(linked) });
  } catch (error) {
    return next(error);
  }
});

router.post('/orders/offers/mark-viewed', clientAuth, async (req, res, next) => {
  try {
    const now = new Date();
    const closedStatuses = ['تم الانتهاء', 'منتهي', 'مكتمل', 'مكتملة', 'ملغي', 'مؤرشف', 'منتهي - اعتذار', 'completed', 'complete', 'finished'];
    const result = await Order.updateMany(
      { clientAccount: req.clientId, status: { $nin: closedStatuses }, 'offers.0': { $exists: true } },
      { $set: { clientOffersSeenAt: now } }
    );
    return res.set('Cache-Control', 'no-store').json({ success: true, viewedAt: now, modifiedCount: result.modifiedCount ?? result.nModified ?? 0 });
  } catch (error) {
    return next(error);
  }
});

router.get('/orders', clientAuth, async (req, res, next) => {
  try {
    const orders = await Order.find({ clientAccount: req.clientId })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const ratings = orders.length
      ? await Rating.find({
          orderId: { $in: orders.map(order => order._id) },
          reviewerRole: 'client'
        }).select('orderId reviewerRole stars comment createdAt').lean()
      : [];
    const ratingsByOrderId = new Map(ratings.map(rating => [String(rating.orderId), rating]));
    const fanniIds = [...new Set([...orders.flatMap(order => (order.offers || []).map(offer => String(offer.fanni || '')).filter(Boolean)), ...orders.filter(order => order.assignedFanni && !order.acceptedOfferId).map(order => String(order.assignedFanni))])];
    const objectIds = fanniIds.filter(id => /^[a-f0-9]{24}$/i.test(id));
    const [fanniRatingStats, fanniCompletedStats, assignedFannis] = objectIds.length ? await Promise.all([
      Rating.aggregate([
        { $match: { fanniId: { $in: objectIds.map(id => new mongoose.Types.ObjectId(id)) }, reviewerRole: 'client' } },
        { $group: { _id: '$fanniId', average: { $avg: '$stars' }, count: { $sum: 1 } } }
      ]),
      Order.aggregate([
        { $match: { assignedFanni: { $in: objectIds.map(id => new mongoose.Types.ObjectId(id)) }, status: 'تم الانتهاء' } },
        { $group: { _id: '$assignedFanni', count: { $sum: 1 } } }
      ]),
      Fanni.find({ _id: { $in: objectIds.map(id => new mongoose.Types.ObjectId(id)) } }).select('_id phone').lean()
    ]) : [[], [], []];
    const ratingsByFanni = new Map(fanniRatingStats.map(item => [String(item._id), item]));
    const completedByFanni = new Map(fanniCompletedStats.map(item => [String(item._id), item.count]));
    const assignedFanniPhones = new Map(assignedFannis.map(item => [String(item._id), item.phone || '']));
    return res.set('Cache-Control', 'no-store').json({
      orders: orders.map(order => safeOrder(order, ratingsByOrderId.get(String(order._id)) || null, ratingsByFanni, completedByFanni, assignedFanniPhones)),
      count: orders.length
    });
  } catch (error) {
    return next(error);
  }
});

const clientWalletTopupSchema=Joi.object({
 fromPhone:Joi.string().trim().required(),
 amount:Joi.number().strict().integer().min(10).max(10000).required(),
 method:Joi.string().valid('vodafone_cash','orange_cash','etisalat_cash','we_cash').required(),
 reference:Joi.string().trim().max(50).allow('').optional(),
 idempotencyKey:Joi.string().trim().min(16).max(100).required()
}).unknown(false);

router.get('/wallet',clientAuth,async(req,res,next)=>{
 try{
  const [transactions,topups]=await Promise.all([
   WalletTransaction.find({client:req.clientId}).sort({createdAt:-1}).limit(100).lean(),
   ClientTopupRequest.find({client:req.clientId}).select('amount senderNumber method referenceNumber status isCredited reviewReason reviewedAt transactionNumber createdAt updatedAt').sort({createdAt:-1}).limit(50).lean()
  ]);
  return res.set('Cache-Control','no-store').json({
   balance:Number(req.client.walletBalance||0),walletBalance:Number(req.client.walletBalance||0),frozen:Boolean(req.client.walletFrozen),
   transactions:transactions.map(x=>({id:String(x._id),transactionNumber:x.transactionNumber||('HZW-'+String(x._id).toUpperCase()),type:x.type,amount:x.amount,balanceBefore:x.balanceBefore,balanceAfter:x.balanceAfter,description:x.description,orderSN:x.orderSN||'',createdAt:x.createdAt})),
   topupRequests:topups.map(x=>({id:String(x._id),amount:x.amount,senderNumber:x.senderNumber,method:x.method,referenceNumber:x.referenceNumber||'',status:x.status,isCredited:Boolean(x.isCredited),reviewReason:x.reviewReason||'',reviewedAt:x.reviewedAt||null,transactionNumber:x.transactionNumber||'',createdAt:x.createdAt,updatedAt:x.updatedAt}))
  });
 }catch(error){return next(error);}
});

router.post('/wallet/topup',clientAuth,async(req,res,next)=>{
 let idempotencyKey='';
 try{
  const {error,value}=clientWalletTopupSchema.validate(req.body||{},{abortEarly:false});
  if(error)return res.status(400).json({message:'راجع مبلغ الشحن ورقم التحويل وطريقة الدفع.'});
  idempotencyKey=String(value.idempotencyKey||'').trim();
  if(req.client.status!=='نشط')return res.status(403).json({message:'حساب العميل غير نشط.'});
  if(req.client.walletFrozen)return res.status(403).json({message:'المحفظة مجمدة حاليًا. تواصل مع خدمة العملاء.'});
  const senderNumber=normalizePhone(value.fromPhone);
  if(!senderNumber||!/^01[0-9]{9}$/.test(senderNumber))return res.status(400).json({message:'رقم الهاتف المحوّل منه غير صحيح.'});
  const existing=await ClientTopupRequest.findOne({client:req.clientId,idempotencyKey}).lean();
  if(existing){
   if(Number(existing.amount)!==Number(value.amount)||existing.method!==value.method||existing.senderNumber!==senderNumber)return res.status(409).json({message:'مفتاح العملية مستخدم لطلب شحن ببيانات مختلفة.'});
   return res.status(200).json({message:'طلب الشحن مسجل بالفعل.',request:{id:String(existing._id),amount:existing.amount,senderNumber:existing.senderNumber,method:existing.method,referenceNumber:existing.referenceNumber,status:existing.status,createdAt:existing.createdAt},balance:Number(req.client.walletBalance||0)});
  }
  const request=await ClientTopupRequest.create({
   client:req.clientId,clientName:req.client.name,clientPhone:req.client.phone,amount:Number(value.amount),
   senderNumber,method:value.method,referenceNumber:String(value.reference||'').trim().slice(0,50),
   status:'قيد المراجعة',isCredited:false,idempotencyKey
  });
  await notifyAdmins({type:'admin_client_topup',title:'طلب شحن محفظة عميل',message:'أرسل العميل '+req.client.name+' طلب شحن بقيمة '+request.amount+' جنيه ويحتاج مراجعة الإدارة.',link:'/admin?tab=clientWallet',dedupeKey:'admin-client-topup:'+String(request._id)});
  return res.status(201).json({message:'تم إرسال طلب الشحن للمراجعة. سيُضاف الرصيد بعد اعتماد التحويل.',request:{id:String(request._id),amount:request.amount,senderNumber:request.senderNumber,method:request.method,referenceNumber:request.referenceNumber,status:request.status,createdAt:request.createdAt},balance:Number(req.client.walletBalance||0)});
 }catch(error){
  if(error&&error.code===11000&&idempotencyKey){
   const existing=await ClientTopupRequest.findOne({client:req.clientId,idempotencyKey}).lean();
   if(existing)return res.status(200).json({message:'طلب الشحن مسجل بالفعل.',request:{id:String(existing._id),amount:existing.amount,senderNumber:existing.senderNumber,method:existing.method,referenceNumber:existing.referenceNumber,status:existing.status,createdAt:existing.createdAt},balance:Number(req.client.walletBalance||0)});
  }
  return next(error);
 }
});

module.exports = router;
