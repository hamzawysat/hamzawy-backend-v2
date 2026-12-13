'use strict';

const express = require('express');
const { refreshReferralProgress } = require('../../services/referralRewards');

function createOrderLifecycleRouter({
  mongoose,
  Order,
  Rating,
  WalletTransaction,
  Fanni,
  Client,
  normalizePhone,
  auth,
  validSN,
  verifyClientToken,
  ACTIVE_STATUSES,
  currentPricing,
  DEFAULT_COMMISSION_RATE,
  money,
  getAcceptedOffer,
  publicOrder,
  createNotification,
  notifyAdmins,
  dismissOrderNotifications,
  hasAcceptedGuidelines,
  autoPromoteFanni,
  sanitizeText,
  fanniCanHandleService,
  fanniWorksInArea,
  hasRatingBlock
}) {
  const router = express.Router();

  // Serialize technician acceptances through the technician document so two
  // concurrent transactions cannot reserve jobs in different areas.
  function normalizeWorkArea(value) {
    return String(value || '').normalize('NFKC').trim().toLocaleLowerCase('ar-EG').replace(/\s+/g, ' ');
  }

  async function ensureSameAreaForActiveOrders(fanniId, requestedArea, session) {
    const lockedFanni = await Fanni.findOneAndUpdate(
      { _id: fanniId, role: 'fanni', archivedAt: null, status: 'معتمد' },
      { $inc: { orderAcceptanceLockVersion: 1 } },
      { new: true, session }
    );
    if (!lockedFanni) return { ok: false, message: 'حساب الفني غير متاح لقبول الطلب حاليًا.' };

    const activeOrders = await Order.find({
      assignedFanni: fanniId,
      status: { $in: ['تم اختيار فني', 'بانتظار تأكيد العميل'] }
    }).select('area').session(session).lean();

    const targetArea = normalizeWorkArea(requestedArea);
    if (!targetArea || activeOrders.some(item => normalizeWorkArea(item.area) !== targetArea)) {
      return { ok: false, message: 'لديك طلب قائم في منطقة أخرى. يمكنك قبول طلبات إضافية داخل نفس المنطقة فقط، وبعد تأكيد إتمام جميع طلباتك يمكنك العمل في منطقة أخرى.' };
    }
    return { ok: true };
  }

router.post('/:sn/accept', async (req, res, next) => {
  let session;
  let responsePayload = null;
  let responseStatus = 200;
  let notificationFanniId = null;
  let notificationClientId = null;
  let notificationOrderId = null;
  let notificationCommissionAmount = 0;
  let notificationCommissionRate = 0;
  let rejectedFanniIds = [];

  try {
    session = await mongoose.startSession();

    const sn = String(req.params.sn || '').toUpperCase();
    const offerId = String(req.body.offerId || '');

    if (!validSN(sn) || !mongoose.isValidObjectId(offerId)) {
      return res.status(400).json({
        message: 'كود الطلب أو العرض غير صحيح'
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({
        message: 'الخدمة غير متاحة بسبب إعدادات الخادم'
      });
    }

    await session.startTransaction();

    const order = await Order.findOne({ sn }).session(session);

    if (!order) {
      await session.abortTransaction();
      return res.status(404).json({
        message: 'الطلب غير موجود'
      });
    }

    if (!(await verifyClientToken(req, order))) {
      await session.abortTransaction();
      return res.status(403).json({
        message: 'لازم تستخدم رابط أو جلسة العميل صاحب الطلب لقبول العرض'
      });
    }

    // New orders carry the customer's payment choice from creation; request-body
    // fallback is retained only for legacy orders created before this requirement.
    const paymentMethod = String(order.paymentMethod || req.body?.paymentMethod || '').trim();
    if (!['wallet', 'cash'].includes(paymentMethod)) {
      await session.abortTransaction();
      return res.status(428).json({ code: 'ORDER_PAYMENT_METHOD_REQUIRED', message: 'طريقة الدفع غير محددة لهذا الطلب. حدّث الطلب أو تواصل مع الدعم.' });
    }

    if (order.servicePricingType === 'fixed') {
      await session.abortTransaction();
      return res.status(409).json({ code: 'FIXED_PRICE_DIRECT_ACCEPT_ONLY', message: 'هذا الطلب بسعر ثابت ولا يقبل عروضًا. ينتظر قبول فني مباشر.' });
    }

    if (!ACTIVE_STATUSES.includes(order.status)) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'تم اختيار فني بالفعل أو لم يعد الطلب متاحًا'
      });
    }

    if (order.expiresAt && order.expiresAt <= new Date()) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'انتهت مدة استقبال العروض لهذا الطلب'
      });
    }

    if (order.commissionCharged === true) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'تم تسجيل عمولة هذا الطلب بالفعل'
      });
    }

    const offer = getAcceptedOffer(order, offerId);

    if (!offer) {
      await session.abortTransaction();
      return res.status(404).json({
        message: 'العرض غير موجود'
      });
    }

    const price = Number(offer.priceNum);

    if (!Number.isFinite(price) || price <= 0) {
      await session.abortTransaction();
      return res.status(400).json({
        message: 'سعر العرض غير صالح، اطلب من الفني إرسال عرض صحيح'
      });
    }

    let baseWalletAmount = 0;
    const cashDueAmount = paymentMethod === 'cash' ? price : 0;
    let baseHoldTransaction = null;
    if (paymentMethod === 'wallet') {
      const clientQuery = order.clientAccount
        ? { _id: order.clientAccount }
        : { phone: normalizePhone(order.clientPhone || '') };
      const client = await Client.findOne({ ...clientQuery, status: 'نشط', archivedAt: null, walletFrozen: { $ne: true } }).session(session);
      const walletBalance = Number(client?.walletBalance || 0);
      if (!client || !Number.isFinite(walletBalance) || walletBalance < price) {
        await session.abortTransaction();
        return res.status(409).json({ code: 'CLIENT_WALLET_INSUFFICIENT_FOR_BASE_PRICE', message: 'رصيد محفظتك لا يكفي لحجز السعر الأساسي. اختر الدفع كاش أو اشحن محفظتك ثم أعد المحاولة.', required: price, balance: Number.isFinite(walletBalance) ? walletBalance : 0 });
      }
      const updatedClient = await Client.findOneAndUpdate(
        { _id: client._id, status: 'نشط', archivedAt: null, walletFrozen: { $ne: true }, walletBalance: { $gte: price } },
        { $inc: { walletBalance: -price } },
        { new: true, session, runValidators: true }
      );
      if (!updatedClient) {
        await session.abortTransaction();
        return res.status(409).json({ code: 'CLIENT_WALLET_INSUFFICIENT_FOR_BASE_PRICE', message: 'تغير رصيد محفظتك ولم يعد كافيًا لحجز السعر الأساسي. اختر الدفع كاش أو أعد المحاولة.', required: price, balance: Number(client.walletBalance || 0) });
      }
      baseWalletAmount = price;
      baseHoldTransaction = new WalletTransaction({
        client: client._id, order: order._id, orderSN: order.sn,
        type: 'client_escrow_hold', amount: -price,
        balanceBefore: walletBalance, balanceAfter: Number(updatedClient.walletBalance),
        description: 'حجز السعر الأساسي للطلب ' + order.sn + ' لحين تأكيد العميل استلام الخدمة',
        idempotencyKey: 'client-order-base-hold:' + String(order._id)
      });
      await baseHoldTransaction.save({ session });
    }

    const pricing = await currentPricing();
    const commissionRate = Number.isFinite(Number(pricing.commission)) ? Number(pricing.commission) : DEFAULT_COMMISSION_RATE;
    const commissionAmount = money(price * commissionRate / 100);

    if (
      !Number.isFinite(commissionAmount) ||
      commissionAmount < 0
    ) {
      await session.abortTransaction();
      return res.status(400).json({
        message: 'تعذر حساب عمولة الطلب بشكل صحيح'
      });
    }

    const fanniId = offer.fanni;
    rejectedFanniIds = [...new Set((order.offers || [])
      .filter(item => String(item.fanni || '') !== String(fanniId))
      .map(item => String(item.fanni || ''))
      .filter(Boolean))];

    const fanniBefore = await Fanni.findOne({
      _id: fanniId,
      role: 'fanni',
      archivedAt: null,
      status: 'معتمد',
      isFrozen: { $ne: true }
    }).session(session);

    if (!fanniBefore) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'الفني صاحب العرض لم يعد حسابه معتمدًا'
      });
    }

    const areaCheck = await ensureSameAreaForActiveOrders(fanniId, order.area, session);
    if (!areaCheck.ok) {
      await session.abortTransaction();
      return res.status(409).json({ code: 'TECHNICIAN_ACTIVE_ORDERS_DIFFERENT_AREA', message: areaCheck.message });
    }

    const balanceBefore = Number(fanniBefore.walletBalance || 0);

    if (
      !Number.isFinite(balanceBefore) ||
      balanceBefore < commissionAmount
    ) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'رصيد محفظة الفني غير كافٍ لسداد عمولة المنصة',
        requiredCommission: commissionAmount,
        walletBalance: Number.isFinite(balanceBefore)
          ? balanceBefore
          : 0
      });
    }

    const fanniAfter = await Fanni.findOneAndUpdate(
      {
        _id: fanniId,
        role: 'fanni',
        archivedAt: null,
        status: 'معتمد',
        isFrozen: { $ne: true },
        walletBalance: { $gte: commissionAmount }
      },
      {
        $inc: { walletBalance: -commissionAmount }
      },
      {
        new: true,
        session,
        runValidators: true
      }
    );

    if (!fanniAfter) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'الرصيد تغيّر أو أصبح غير كافٍ؛ لم يتم قبول العرض أو خصم العمولة'
      });
    }

    const balanceAfter = Number(fanniAfter.walletBalance);

    const updateResult = await Order.updateOne(
      {
        _id: order._id,
        status: { $in: ACTIVE_STATUSES },
        commissionCharged: { $ne: true },
        expiresAt: { $gt: new Date() },
        'offers._id': offerId
      },
      {
        $set: {
          assignedFanni: fanniId,
          assignedFanniName: offer.fanniName,
          acceptedOfferId: offer._id,
          acceptedOfferPrice: price,
          paymentMethod,
          baseWalletAmount,
          cashDueAmount,
          clientPaymentAmount: baseWalletAmount,
          clientPaymentStatus: paymentMethod === 'wallet' ? 'held' : 'unpaid',
          clientPaymentAt: paymentMethod === 'wallet' ? new Date() : null,
          commissionRate,
          commissionAmount,
          commissionCharged: true,
          commissionChargedAt: new Date(),
          status: 'تم اختيار فني'
        }
      },
      {
        session,
        runValidators: true
      }
    );

    if (updateResult.modifiedCount !== 1) {
      await session.abortTransaction();
      return res.status(409).json({
        message: 'الطلب لم يعد متاحًا؛ لم يتم تثبيت الخصم'
      });
    }

    const transaction = new WalletTransaction({
      fanni: fanniId,
      order: order._id,
      orderSN: order.sn,
      type: 'commission',
      amount: -commissionAmount,
      balanceBefore,
      balanceAfter,
      description: `عمولة منصة صُنّاع بنسبة ${commissionRate}% للطلب ${order.sn}`,
      idempotencyKey: `commission:${String(order._id)}`
    });

    await transaction.save({ session });

    const updatedOrder = await Order.findById(order._id).session(session);

    if (!updatedOrder) {
      throw new Error('ORDER_NOT_FOUND_AFTER_UPDATE');
    }
    updatedOrder.commissionTransactionNumber = transaction.transactionNumber;
    if (baseHoldTransaction) updatedOrder.clientPaymentTransactionNumber = baseHoldTransaction.transactionNumber;
    await updatedOrder.save({ session });

    notificationFanniId = fanniId;
    notificationClientId = updatedOrder.clientAccount || null;
    notificationOrderId = updatedOrder._id;
    notificationCommissionAmount = commissionAmount;
    notificationCommissionRate = commissionRate;

    responsePayload = {
      message: paymentMethod === 'wallet' ? 'تم قبول العرض وحجز السعر الأساسي من محفظتك. أي زيادة لاحقة ستُغطّى من المتاح بالمحفظة والباقي كاش.' : 'تم قبول العرض. السعر الأساسي وأي زيادة لاحقة ستكون كاش بعد انتهاء الخدمة، ولن يتم الخصم من محفظتك.',
      paymentSummary: { paymentMethod, baseWalletAmount, cashDueAmount, walletHeldAmount: baseWalletAmount },
      order: publicOrder(updatedOrder, {
        includeAddress: true,
        includeAssignedFanniPhone: true
      })
    };

    await session.commitTransaction();
  } catch (err) {
    if (session && session.inTransaction()) {
      try {
        await session.abortTransaction();
      } catch (abortError) {}
    }

    if (err && err.code === 11000) {
      responseStatus = 409;
      responsePayload = {
        message: 'توجد حركة مالية مسجلة لهذا الطلب بالفعل؛ لم يتم تكرار الخصم'
      };
    } else {
      return next(err);
    }
  } finally {
    if (session) await session.endSession();
  }

  if (responsePayload && responseStatus === 200 && responsePayload.order) {
    const acceptedOrder = responsePayload.order;
    const paymentSummary = responsePayload.paymentSummary || {};
    await createNotification({
      recipientRole: 'fanni',
      recipientId: notificationFanniId,
      type: 'commission_deducted',
      title: 'تم خصم عمولة المنصة',
      message: 'تم خصم عمولة قدرها ' + notificationCommissionAmount + ' جنيه (' + notificationCommissionRate + '%) من محفظتك عند قبول الطلب ' + acceptedOrder.sn + '.',
      link: '/fanni',
      dedupeKey: 'commission-deducted:' + String(notificationOrderId || acceptedOrder.sn)
    });
    // Notify every technician whose competing offer lost, without exposing
    // the accepted job in their technician task/offer lists.
    for (const rejectedFanniId of rejectedFanniIds) {
      await createNotification({
        recipientRole: 'fanni',
        recipientId: rejectedFanniId,
        type: 'offer_rejected',
        title: 'لم يتم اختيار عرضك',
        message: 'اختار العميل فنيًا آخر لتنفيذ الطلب ' + acceptedOrder.sn + '. لن تظهر الشغلانة ضمن مهماتك أو عروضك الجارية.',
        link: '/fanni',
        dedupeKey: 'offer-rejected:' + String(notificationOrderId || acceptedOrder.sn) + ':' + rejectedFanniId
      });
    }
    await createNotification({
      recipientRole: 'fanni', recipientId: notificationFanniId, type: 'offer_accepted',
      title: 'تم قبول عرضك', message: 'العميل قبل عرضك على الطلب ' + acceptedOrder.sn + '. ' + (paymentSummary.paymentMethod === 'wallet' ? 'السعر الأساسي ' + paymentSummary.baseWalletAmount + ' جنيه محجوز لك في محفظة العميل وسيُحوّل بعد تأكيد الاستلام. أي زيادة ستُغطّى من المتاح بالمحفظة والباقي كاش.' : 'السعر الأساسي ' + paymentSummary.cashDueAmount + ' جنيه كاش بعد انتهاء الخدمة، وأي زيادة لاحقة كاش أيضًا؛ لا يوجد مبلغ محجوز بالمحفظة.') ,
      link: '/fanni', dedupeKey: 'offer-accepted:' + String(notificationOrderId || acceptedOrder.sn)
    });
    const clientAccountId = notificationClientId;
    if (clientAccountId) {
      await createNotification({
        recipientRole: 'client', recipientId: clientAccountId, type: 'offer_accepted',
        title: 'تم اختيار الفني', message: 'تم قبول العرض على طلبك ' + acceptedOrder.sn + '. ' + (paymentSummary.paymentMethod === 'wallet' ? 'تم حجز ' + paymentSummary.baseWalletAmount + ' جنيه من محفظتك للسعر الأساسي، وأي زيادة ستُغطّى من رصيد المحفظة المتاح والباقي كاش.' : 'ستدفع ' + paymentSummary.cashDueAmount + ' جنيه كاش بعد انتهاء الخدمة، ولن تُستخدم محفظتك لهذا الطلب.'),
        link: '/?tab=orders', dedupeKey: 'client-offer-accepted:' + String(notificationOrderId || acceptedOrder.sn)
      });
    }
      await notifyAdmins({
      type: 'admin_order_offer_accepted', title: 'العميل قبل عرض فني',
      message: 'اختار العميل الفني ' + (acceptedOrder.assignedFanniName || 'فني') + ' لتنفيذ الطلب ' + acceptedOrder.sn + ' لخدمة ' + (acceptedOrder.service || '') + '.',
      link: '/admin?tab=orders',
      dedupeKey: 'admin-order-accepted:' + String(notificationOrderId || acceptedOrder.sn)
    });
  }

  if (responsePayload) {
    return res.status(responseStatus).json(responsePayload);
  }

  return res.status(500).json({
    message: 'تعذر إكمال عملية قبول العرض'
  });
});

router.post('/:sn/direct-accept', auth(), async (req, res, next) => {
  let session;
  let acceptedOrder = null;
  let commissionAmount = 0;
  let commissionRate = 0;
  let holdAmount = 0;
  try {
    if (req.user?.role !== 'fanni' || req.user?.status !== 'معتمد') return res.status(403).json({ message: 'قبول الطلبات متاح للفنيين المعتمدين فقط.' });
    if (!(await hasAcceptedGuidelines(req.userId))) return res.status(428).json({ code: 'TECHNICIAN_GUIDELINES_REQUIRED', message: 'يجب الموافقة على ميثاق التعامل المهني أولًا.' });
    const sn = String(req.params.sn || '').toUpperCase();
    if (!validSN(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح.' });

    session = await mongoose.startSession();
    await session.startTransaction();
    const now = new Date();
    const order = await Order.findOne({ sn }).session(session);
    if (!order) { await session.abortTransaction(); return res.status(404).json({ message: 'الطلب غير موجود.' }); }
    if (order.servicePricingType !== 'fixed') { await session.abortTransaction(); return res.status(409).json({ code: 'FIXED_PRICE_ONLY', message: 'القبول المباشر متاح للطلبات ذات السعر الثابت فقط.' }); }
    if (!ACTIVE_STATUSES.includes(order.status) || order.assignedFanni || order.commissionCharged === true || (order.expiresAt && order.expiresAt <= now)) {
      await session.abortTransaction(); return res.status(409).json({ message: 'الطلب لم يعد متاحًا؛ ربما قبله فني آخر أو انتهت صلاحيته.' });
    }
    const price = Number(order.servicePriceMin);
    if (!Number.isFinite(price) || price <= 0 || Number(order.servicePriceMax) !== price) {
      await session.abortTransaction(); return res.status(409).json({ message: 'السعر الثابت لهذا الطلب غير صالح. راجع الإدارة.' });
    }
    const paymentMethod = String(order.paymentMethod || '');
    if (!['wallet', 'cash'].includes(paymentMethod)) {
      await session.abortTransaction(); return res.status(409).json({ code: 'ORDER_PAYMENT_METHOD_REQUIRED', message: 'طريقة الدفع غير محددة في الطلب. اطلب من العميل تحديث الطلب.' });
    }

    const fanni = await Fanni.findOne({
      _id: req.userId, role: 'fanni', archivedAt: null, status: 'معتمد',
      isFrozen: { $ne: true }, acceptingOrders: { $ne: false }
    }).session(session);
    if (!fanni) { await session.abortTransaction(); return res.status(403).json({ message: 'حساب الفني غير متاح لاستقبال الطلبات حاليًا.' }); }
    const areaCheck = await ensureSameAreaForActiveOrders(req.userId, order.area, session);
    if (!areaCheck.ok) { await session.abortTransaction(); return res.status(409).json({ code: 'TECHNICIAN_ACTIVE_ORDERS_DIFFERENT_AREA', message: areaCheck.message }); }
    if (fanni.limits?.isLimited === true) { await session.abortTransaction(); return res.status(403).json({ message: 'حسابك عليه حدود تمنع قبول طلبات جديدة حاليًا.' }); }
    const requiredServices = Array.isArray(order.serviceItems) && order.serviceItems.length ? order.serviceItems.map(item => item.name) : [order.service];
    if (!requiredServices.every(name => fanniCanHandleService(fanni.specialties, name))) { await session.abortTransaction(); return res.status(403).json({ message: 'هذا الطلب يحتوي على خدمات خارج تخصصات حسابك المعتمدة.' }); }
    if (order.areaMatchingEnabled === true && !fanniWorksInArea(fanni.areas, order.area)) { await session.abortTransaction(); return res.status(403).json({ message: 'هذا الطلب خارج مناطق العمل المسجلة في حسابك.' }); }
    if (await hasRatingBlock({ clientPhone: order.clientPhone, fanniId: req.userId })) {
      await session.abortTransaction(); return res.status(403).json({ message: 'لا يمكنك قبول هذا الطلب بناءً على إعدادات التقييم السابقة.' });
    }
    if (Rating && await Rating.exists({
      reviewerRole: 'client', fanniId: req.userId,
      clientPhone: normalizePhone(order.clientPhone || ''), blockFuture: true
    }).session(session)) {
      await session.abortTransaction(); return res.status(403).json({ message: 'هذا العميل طلب عدم إظهار طلباته لك.' });
    }

    if (paymentMethod === 'wallet') {
      const clientQuery = order.clientAccount ? { _id: order.clientAccount } : { phone: normalizePhone(order.clientPhone || '') };
      const client = await Client.findOne({ ...clientQuery, status: 'نشط', archivedAt: null, walletFrozen: { $ne: true } }).session(session);
      const balance = Number(client?.walletBalance || 0);
      if (!client || !Number.isFinite(balance) || balance < price) {
        await session.abortTransaction();
        return res.status(409).json({ code: 'CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER', message: 'رصيد محفظة العميل لم يعد كافيًا لحجز السعر الثابت. اطلب منه تغيير طريقة الدفع إلى كاش.', required: price, balance: Number.isFinite(balance) ? balance : 0 });
      }
      const updatedClient = await Client.findOneAndUpdate(
        { _id: client._id, status: 'نشط', archivedAt: null, walletFrozen: { $ne: true }, walletBalance: { $gte: price } },
        { $inc: { walletBalance: -price } }, { new: true, session, runValidators: true }
      );
      if (!updatedClient) {
        await session.abortTransaction();
        return res.status(409).json({ code: 'CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER', message: 'رصيد محفظة العميل تغير ولم يعد كافيًا. اطلب منه تغيير طريقة الدفع إلى كاش.', required: price, balance });
      }
      holdAmount = price;
      const hold = new WalletTransaction({
        client: client._id, order: order._id, orderSN: order.sn, type: 'client_escrow_hold', amount: -price,
        balanceBefore: balance, balanceAfter: Number(updatedClient.walletBalance),
        description: 'حجز قيمة الخدمة الثابتة للطلب ' + order.sn + ' لحين تأكيد العميل استلام الخدمة',
        idempotencyKey: 'client-order-base-hold:' + String(order._id)
      });
      await hold.save({ session });
      order.clientPaymentTransactionNumber = hold.transactionNumber;
    }

    const pricing = await currentPricing();
    commissionRate = Number.isFinite(Number(pricing.commission)) ? Number(pricing.commission) : DEFAULT_COMMISSION_RATE;
    commissionAmount = money(price * commissionRate / 100);
    if (!Number.isFinite(commissionAmount) || commissionAmount < 0) { await session.abortTransaction(); return res.status(400).json({ message: 'تعذر حساب عمولة الطلب.' }); }
    const fanniBalance = Number(fanni.walletBalance || 0);
    if (!Number.isFinite(fanniBalance) || fanniBalance < commissionAmount) {
      await session.abortTransaction();
      return res.status(409).json({ code: 'TECHNICIAN_WALLET_INSUFFICIENT_FOR_COMMISSION', message: 'رصيد محفظتك غير كافٍ لسداد عمولة المنصة لقبول هذا الطلب.', requiredCommission: commissionAmount, walletBalance: Number.isFinite(fanniBalance) ? fanniBalance : 0 });
    }
    const updatedFanni = await Fanni.findOneAndUpdate(
      { _id: fanni._id, role: 'fanni', status: 'معتمد', archivedAt: null, isFrozen: { $ne: true }, walletBalance: { $gte: commissionAmount } },
      { $inc: { walletBalance: -commissionAmount } }, { new: true, session, runValidators: true }
    );
    if (!updatedFanni) { await session.abortTransaction(); return res.status(409).json({ message: 'رصيد محفظتك تغير ولم يعد كافيًا؛ لم يتم قبول الطلب.' }); }

    const update = await Order.updateOne({
      _id: order._id, status: { $in: ACTIVE_STATUSES }, assignedFanni: null, paymentMethod, commissionCharged: { $ne: true },
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: now } }]
    }, { $set: {
      assignedFanni: fanni._id,
      assignedFanniName: String(req.user.name || fanni.name || 'فني').slice(0, 50),
      acceptedOfferId: null, acceptedOfferPrice: price,
      baseWalletAmount: holdAmount, cashDueAmount: paymentMethod === 'cash' ? price : 0,
      clientPaymentAmount: holdAmount, clientPaymentStatus: paymentMethod === 'wallet' ? 'held' : 'unpaid',
      clientPaymentAt: paymentMethod === 'wallet' ? now : null,
      commissionRate, commissionAmount, commissionCharged: true, commissionChargedAt: now,
      status: 'تم اختيار فني'
    } }, { session, runValidators: true });
    if (update.modifiedCount !== 1) { await session.abortTransaction(); return res.status(409).json({ message: 'سبق فني آخر إلى قبول الطلب؛ لم يتم تثبيت أي خصم.' }); }

    const commission = new WalletTransaction({
      fanni: fanni._id, order: order._id, orderSN: order.sn, type: 'commission', amount: -commissionAmount,
      balanceBefore: fanniBalance, balanceAfter: Number(updatedFanni.walletBalance),
      description: 'عمولة منصة ساتڤيو بنسبة ' + commissionRate + '% للطلب ' + order.sn,
      idempotencyKey: 'commission:' + String(order._id)
    });
    await commission.save({ session });
    acceptedOrder = await Order.findById(order._id).session(session);
    acceptedOrder.clientPaymentTransactionNumber = order.clientPaymentTransactionNumber || '';
    acceptedOrder.commissionTransactionNumber = commission.transactionNumber;
    await acceptedOrder.save({ session });
    await session.commitTransaction();

    try {
      await createNotification({
      recipientRole: 'fanni', recipientId: fanni._id, type: 'fixed_order_accepted', title: 'تم قبول الطلب بنجاح',
      message: 'تم إسناد الطلب ' + order.sn + ' إليك وخصم عمولة المنصة ' + commissionAmount + ' جنيه. طريقة الدفع: ' + (paymentMethod === 'wallet' ? 'محفظة ساتڤيو — المبلغ محجوز' : 'كاش — التحصيل من العميل بعد الخدمة') + '.',
      link: '/fanni', dedupeKey: 'fixed-order-accepted:' + String(order._id)
    });
    if (acceptedOrder.clientAccount) await createNotification({
      recipientRole: 'client', recipientId: acceptedOrder.clientAccount, type: 'fixed_order_accepted', title: 'تم قبول طلبك',
      message: 'قبل الفني طلبك ' + order.sn + '. ' + (paymentMethod === 'wallet' ? 'تم حجز ' + price + ' جنيه من محفظتك وسيتم تحويلها للفني بعد تأكيد الاستلام.' : 'ستدفع ' + price + ' جنيه كاش للفني بعد انتهاء الخدمة.'),
      link: '/?tab=orders', dedupeKey: 'client-fixed-order-accepted:' + String(order._id)
    });
    await notifyAdmins({
      type: 'admin_fixed_order_accepted', title: 'تم قبول طلب بسعر ثابت',
      message: 'قبل الفني ' + acceptedOrder.assignedFanniName + ' الطلب ' + order.sn + ' بسعر ' + price + ' جنيه.',
      link: '/admin?tab=orders', dedupeKey: 'admin-fixed-order-accepted:' + String(order._id)
      });
    } catch (notificationError) {
      console.error('Could not send fixed-order acceptance notifications:', notificationError.message);
    }
    return res.json({ message: 'تم قبول الطلب وإسناده إليك. ' + (paymentMethod === 'wallet' ? 'قيمة الخدمة محجوزة في محفظة العميل.' : 'طريقة الدفع كاش بعد انتهاء الخدمة.'), order: publicOrder(acceptedOrder, { includeAddress: true }) });
  } catch (err) {
    if (session && session.inTransaction()) await session.abortTransaction().catch(() => {});
    if (err?.code === 11000) return res.status(409).json({ message: 'تم تسجيل حركة مالية لهذا الطلب بالفعل؛ لم يتم تكرار الخصم.' });
    if (err?.code === 112 || err?.hasErrorLabel?.('TransientTransactionError')) return res.status(409).json({ message: 'سبق فني آخر إلى قبول الطلب؛ لم يتم تثبيت أي خصم.' });
    return next(err);
  } finally {
    if (session) await session.endSession();
  }
});

router.post('/:sn/payment-method', async (req, res, next) => {
  try {
    const sn = String(req.params.sn || '').toUpperCase();
    const paymentMethod = String(req.body?.paymentMethod || '').trim();
    if (!validSN(sn) || paymentMethod !== 'cash') return res.status(400).json({ message: 'طريقة الدفع المطلوبة غير صحيحة.' });
    const order = await Order.findOne({ sn });
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود.' });
    if (!(await verifyClientToken(req, order))) return res.status(403).json({ message: 'لا يمكن تعديل طريقة دفع طلب لا يخص حسابك.' });
    if (order.servicePricingType !== 'fixed' || order.assignedFanni || ![...ACTIVE_STATUSES, 'قيد المراجعة'].includes(order.status)) return res.status(409).json({ message: 'لا يمكن تغيير طريقة الدفع بعد قبول الفني أو إغلاق الطلب.' });
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, servicePricingType: 'fixed', assignedFanni: null, status: { $in: [...ACTIVE_STATUSES, 'قيد المراجعة'] }, paymentMethod: { $in: ['', 'wallet', 'cash', null] } },
      { $set: { paymentMethod: 'cash' } }, { new: true, runValidators: true }
    );
    if (!updated) return res.status(409).json({ message: 'الطلب لم يعد متاحًا لتغيير طريقة الدفع.' });
    return res.json({ message: 'تم تغيير طريقة الدفع إلى كاش.', order: publicOrder(updated) });
  } catch (err) { next(err); }
});

router.post('/:sn/cancel', async (req, res, next) => {
  try {
    const sn = String(req.params.sn || '').toUpperCase();
    if (!validSN(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح.' });

    const order = await Order.findOne({ sn });
    if (!order) return res.status(404).json({ message: 'الطلب غير موجود.' });
    if (!(await verifyClientToken(req, order))) {
      return res.status(403).json({ message: 'لا يمكن إلغاء طلب لا يخص حسابك.' });
    }
    if (order.assignedFanni || ['تم اختيار فني', 'تم الانتهاء'].includes(order.status)) {
      return res.status(409).json({ message: 'لا يمكن إلغاء الطلب بعد اختيار الفني. تواصل مع الإدارة للمساعدة.' });
    }
    if (['ملغي', 'مؤرشف', 'منتهي', 'منتهي - اعتذار'].includes(order.status)) {
      return res.status(409).json({ message: 'الطلب ملغي أو مغلق بالفعل.' });
    }

    const cancelledOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        assignedFanni: null,
        status: { $nin: ['تم اختيار فني', 'تم الانتهاء', 'ملغي', 'مؤرشف', 'منتهي', 'منتهي - اعتذار'] }
      },
      { $set: { status: 'ملغي' } },
      { new: true, runValidators: true }
    );
    if (!cancelledOrder) {
      return res.status(409).json({ message: 'الطلب لم يعد متاحًا للإلغاء؛ ربما تم اختيار فني أو إغلاق الطلب.' });
    }

    if (cancelledOrder.clientAccount) {
      await createNotification({
        recipientRole: 'client',
        recipientId: cancelledOrder.clientAccount,
        type: 'order_cancelled',
        title: 'تم إلغاء الطلب',
        message: 'تم إلغاء طلبك ' + order.sn + ' بناءً على طلبك.',
        link: '/?tab=orders',
        dedupeKey: 'client-order-cancelled:' + String(cancelledOrder._id)
      });
    }

    // Terminal orders must not create or push a fresh admin alert.
    if (typeof dismissOrderNotifications === 'function') await dismissOrderNotifications(cancelledOrder._id, cancelledOrder.sn, cancelledOrder);

    return res.json({ message: 'تم إلغاء الطلب بنجاح.', order: publicOrder(cancelledOrder) });
  } catch (err) {
    next(err);
  }
});


router.post('/:sn/confirm-completion', async (req, res, next) => {
  let session;
  let settlement = null;
  let confirmedOrder = null;
  try {
    const sn = String(req.params.sn || '').toUpperCase();
    if (!validSN(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح.' });

    session = await mongoose.startSession();
    session.startTransaction();

    const order = await Order.findOne({ sn }).session(session);
    if (!order) {
      await session.abortTransaction();
      return res.status(404).json({ message: 'الطلب غير موجود.' });
    }
    if (!(await verifyClientToken(req, order))) {
      await session.abortTransaction();
      return res.status(403).json({ message: 'لا يمكن تأكيد استلام طلب لا يخص حسابك.' });
    }
    if (!['بانتظار تأكيد العميل', 'تم الانتهاء'].includes(order.status) || !order.completionDeclaredAt) {
      await session.abortTransaction();
      return res.status(409).json({ message: 'لا يمكن تأكيد الاستلام إلا بعد أن يسجل الفني إنهاء الخدمة.' });
    }

    // Idempotent: repeated confirmation must never pay the technician twice
    // or extend the original warranty.
    if (order.clientConfirmedAt) {
      await session.abortTransaction();
      return res.json({
        message: 'تم تأكيد استلام الخدمة بالفعل.',
        order: {
          sn: order.sn,
          clientPaymentTransactionNumber: order.clientPaymentTransactionNumber || '',
          technicianSettlementTransactionNumber: order.technicianSettlementTransactionNumber || '',
          clientConfirmedAt: order.clientConfirmedAt,
          warrantyStartsAt: order.warrantyStartsAt,
          warrantyExpiresAt: order.warrantyExpiresAt,
          warrantyStatus: order.warrantyStatus,
          clientPaymentStatus: order.clientPaymentStatus
        }
      });
    }

    // Customer-wallet funds stay held until this explicit customer action.
    // Credit and ledger entry are committed atomically with the confirmation.
    if (order.clientPaymentStatus === 'held') {
      const amount = Number(order.clientPaymentAmount || 0);
      if (!Number.isFinite(amount) || amount <= 0 || !order.assignedFanni) {
        await session.abortTransaction();
        return res.status(409).json({ message: 'بيانات المبلغ المحجوز أو الفني غير سليمة؛ لم يتم تأكيد الطلب أو صرف أي رصيد.' });
      }

      const fanni = await Fanni.findOne({ _id: order.assignedFanni, role: 'fanni' }).session(session);
      if (!fanni) {
        await session.abortTransaction();
        return res.status(409).json({ message: 'تعذر العثور على الفني المعيّن؛ لم يتم صرف المبلغ.' });
      }

      const balanceBefore = Number(fanni.walletBalance || 0);
      const updatedFanni = await Fanni.findOneAndUpdate(
        { _id: fanni._id, role: 'fanni' },
        { $inc: { walletBalance: amount } },
        { new: true, session, runValidators: true }
      );
      if (!updatedFanni) {
        await session.abortTransaction();
        return res.status(409).json({ message: 'تعذر تحديث محفظة الفني؛ لم يتم تأكيد الاستلام أو صرف المبلغ.' });
      }

      const settlementTransaction = new WalletTransaction({
        fanni: fanni._id,
        order: order._id,
        orderSN: order.sn,
        type: 'technician_settlement',
        amount,
        balanceBefore,
        balanceAfter: Number(updatedFanni.walletBalance),
        description: 'صرف مستحقات تنفيذ الطلب ' + order.sn + ' بعد تأكيد العميل استلام الخدمة',
        idempotencyKey: 'technician-settlement:' + String(order._id)
      });
      await settlementTransaction.save({ session });
      order.technicianSettlementTransactionNumber = settlementTransaction.transactionNumber;

      order.clientPaymentStatus = 'settled';
      order.technicianSettledAt = new Date();
      settlement = { amount, balance: Number(updatedFanni.walletBalance), fanniId: fanni._id };
    }

    const confirmedAt = new Date();
    const newlyPendingCompletion = order.status === 'بانتظار تأكيد العميل';
    order.status = 'تم الانتهاء';
    order.clientConfirmedAt = confirmedAt;
    order.warrantyStartsAt = confirmedAt;
    order.warrantyExpiresAt = new Date(confirmedAt.getTime() + 14 * 24 * 60 * 60 * 1000);
    order.warrantyStatus = 'active';
    await order.save({ session });

    if (newlyPendingCompletion && order.assignedFanni) {
      const completedFanni = await Fanni.findOneAndUpdate(
        { _id: order.assignedFanni, role: 'fanni' },
        { $inc: { 'stats.completedJobs': 1 } },
        { new: true, session, runValidators: true }
      );
      if (!completedFanni) {
        await session.abortTransaction();
        return res.status(409).json({ message: 'تعذر تثبيت إكمال المهمة للفني المعيّن.' });
      }
      await refreshReferralProgress({ kind: 'fanni', inviteeId: completedFanni._id, mongoose, session });
    }
    if (newlyPendingCompletion && order.clientAccount) {
      await refreshReferralProgress({ kind: 'client', inviteeId: order.clientAccount, mongoose, session });
    }

    confirmedOrder = order;
    await session.commitTransaction();
  } catch (err) {
    if (session && session.inTransaction()) await session.abortTransaction().catch(() => {});
    if (err && err.code === 11000) {
      return res.status(409).json({ message: 'تم تسجيل تسوية هذا الطلب بالفعل؛ لم يتم تكرار صرف المستحقات.' });
    }
    if (err?.code === 112 || err?.hasErrorLabel?.('TransientTransactionError')) {
      const latestOrder = await Order.findOne({ sn: String(req.params.sn || '').toUpperCase() }).lean();
      if (latestOrder && latestOrder.clientConfirmedAt && await verifyClientToken(req, latestOrder)) {
        return res.json({
          message: 'تم تأكيد استلام الخدمة بالفعل.',
          order: {
            sn: latestOrder.sn,
            clientPaymentTransactionNumber: latestOrder.clientPaymentTransactionNumber || '',
            technicianSettlementTransactionNumber: latestOrder.technicianSettlementTransactionNumber || '',
            clientConfirmedAt: latestOrder.clientConfirmedAt,
            warrantyStartsAt: latestOrder.warrantyStartsAt,
            warrantyExpiresAt: latestOrder.warrantyExpiresAt,
            warrantyStatus: latestOrder.warrantyStatus,
            clientPaymentStatus: latestOrder.clientPaymentStatus
          }
        });
      }
      return res.status(409).json({
        message: 'تأكيد استلام الخدمة جارٍ بالفعل أو تعذر تثبيته بسبب محاولة متزامنة. حدّث الطلب ثم أعد المحاولة.'
      });
    }
    return next(err);
  } finally {
    if (session) await session.endSession();
  }

  if (confirmedOrder.assignedFanni) {
    await autoPromoteFanni(confirmedOrder.assignedFanni, 'تأكيد العميل إكمال المهمة ' + confirmedOrder.sn);
  }

  if (typeof dismissOrderNotifications === 'function') {
    await dismissOrderNotifications(confirmedOrder._id, confirmedOrder.sn, confirmedOrder);
  }

  if (confirmedOrder.assignedFanni) {
    try {
      await createNotification({
        recipientRole: 'fanni',
        recipientId: confirmedOrder.assignedFanni,
        type: 'client_completion_confirmed',
        title: 'العميل أكد استلام الخدمة',
        message: settlement
          ? 'أكد العميل استلام الخدمة للطلب ' + confirmedOrder.sn + ' وتم تحويل مستحقاتك إلى محفظتك. بدأ ضمان الإصلاح لمدة 14 يومًا.'
          : 'أكد العميل استلام الخدمة للطلب ' + confirmedOrder.sn + '. بدأ ضمان الإصلاح لمدة 14 يومًا.',
        link: '/fanni',
        dedupeKey: 'client-completion-confirmed:' + String(confirmedOrder._id)
      });
    } catch (notificationError) {
      console.error('Could not notify technician about client confirmation:', notificationError.message);
    }
  }

  return res.json({
    message: settlement
      ? 'تم تأكيد استلام الخدمة وتحويل مستحقات الفني وبدء ضمان الإصلاح لمدة 14 يومًا.'
      : 'تم تأكيد استلام الخدمة وبدأ ضمان الإصلاح لمدة 14 يومًا.',
    order: {
      sn: confirmedOrder.sn,
      clientPaymentTransactionNumber: confirmedOrder.clientPaymentTransactionNumber || '',
      technicianSettlementTransactionNumber: confirmedOrder.technicianSettlementTransactionNumber || '',
      clientConfirmedAt: confirmedOrder.clientConfirmedAt,
      warrantyStartsAt: confirmedOrder.warrantyStartsAt,
      warrantyExpiresAt: confirmedOrder.warrantyExpiresAt,
      warrantyStatus: confirmedOrder.warrantyStatus,
      clientPaymentStatus: confirmedOrder.clientPaymentStatus
    },
    settlement: settlement ? { amount: settlement.amount, transactionNumber: confirmedOrder.technicianSettlementTransactionNumber || '' } : null
  });
});

router.post('/:sn/complete', auth(), async (req, res, next) => {
  let session;
  try {
    if (req.user.role !== 'fanni') return res.status(403).json({ message: 'إكمال المهمة متاح للفني المعيّن فقط' });
    if (!(await hasAcceptedGuidelines(req.userId))) return res.status(428).json({ code: 'TECHNICIAN_GUIDELINES_REQUIRED', message: 'يجب الموافقة على ميثاق التعامل المهني أولًا.' });
    const sn = String(req.params.sn || '').toUpperCase();
    if (!/^SN\d{6}$/.test(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح' });

    session = await mongoose.startSession();
    session.startTransaction();
    const order = await Order.findOne({ sn, status: 'تم اختيار فني', assignedFanni: req.userId }).session(session);
    if (!order) {
      await session.abortTransaction();
      const existing = await Order.findOne({ sn }).select('sn status assignedFanni').lean();
      if (!existing) return res.status(404).json({ message: 'الطلب غير موجود' });
      if (String(existing.assignedFanni || '') !== String(req.userId)) return res.status(403).json({ message: 'هذا الطلب غير مسند إليك' });
      return res.status(409).json({ message: existing.status === 'تم الانتهاء' ? 'المهمة مكتملة بالفعل' : existing.status === 'بانتظار تأكيد العميل' ? 'المهمة في انتظار تأكيد العميل بالفعل' : 'حالة الطلب لا تسمح بإكمال المهمة' });
    }

    const fanni = await Fanni.findOne({ _id: req.userId, role: 'fanni', archivedAt: null }).session(session);
    if (!fanni) { await session.abortTransaction(); return res.status(404).json({ message: 'حساب الفني غير موجود.' }); }

    // The technician's action is only a completion declaration.
    // Keep the order active until the customer explicitly confirms it.
    order.status = 'بانتظار تأكيد العميل';
    order.completionDeclaredAt = new Date();
    await order.save({ session });

    await session.commitTransaction();
    if (order.clientAccount) {
      await createNotification({
        recipientRole: 'client', recipientId: order.clientAccount,
        type: 'order_completion_pending', title: 'الفني يطلب تأكيد إنهاء الخدمة',
        message: order.clientPaymentStatus === 'held'
          ? 'أعلن الفني إنهاء الطلب ' + order.sn + '. المبلغ ما زال محجوزًا ولن يُحوّل إلا بعد تأكيدك استلام الخدمة.'
          : 'أعلن الفني إنهاء الطلب ' + order.sn + '. أكد استلام الخدمة حتى يتمكن الفني من استقبال شغلانات جديدة.',
        link: '/client.html?tab=orders', dedupeKey: 'order-completed:' + String(order._id)
      });
    }
    return res.json({
      message: order.clientPaymentStatus === 'held'
        ? 'أكد على العميل ينهي الخدمة عشان فلوس الشغلانة توصلك.'
        : 'أكد على العميل ينهي الخدمة عشان تقدر تستقبل شغلانات تانية.',
      order: { sn: order.sn, status: order.status, clientPaymentStatus: order.clientPaymentStatus }
    });
  } catch (err) {
    if (session && session.inTransaction()) await session.abortTransaction().catch(() => {});
    if (err?.code === 112 || err?.hasErrorLabel?.('TransientTransactionError')) {
      const existing = await Order.findOne({ sn: String(req.params.sn || '').toUpperCase() })
        .select('sn status assignedFanni clientPaymentStatus').lean();
      if (existing && String(existing.assignedFanni || '') === String(req.userId) && existing.status === 'بانتظار تأكيد العميل') {
        return res.json({
          message: 'المهمة في انتظار تأكيد العميل بالفعل.',
          order: { sn: existing.sn, status: existing.status, clientPaymentStatus: existing.clientPaymentStatus }
        });
      }
      return res.status(409).json({ message: 'تغيرت حالة الطلب أثناء محاولة إنهاء الخدمة. حدّث الطلب قبل إعادة المحاولة.' });
    }
    next(err);
  } finally {
    if (session) await session.endSession();
  }
});

router.get('/:sn/assigned-details', auth(), async (req, res, next) => {
  try {
    const sn = String(req.params.sn || '').toUpperCase();

    if (!validSN(sn)) {
      return res.status(400).json({
        message: 'كود الطلب غير صحيح'
      });
    }

    const order = await Order.findOne({ sn }).select('+voiceRecordingData').lean();

    if (!order) {
      return res.status(404).json({
        message: 'الطلب غير موجود'
      });
    }

    if (
      !['تم اختيار فني', 'بانتظار تأكيد العميل'].includes(order.status) ||
      !order.assignedFanni ||
      String(order.assignedFanni) !== String(req.userId) ||
      req.user.role !== 'fanni'
    ) {
      return res.status(403).json({
        message: 'تفاصيل العميل متاحة للفني المعيّن لهذا الطلب بعد إسناده إليه'
      });
    }

    return res.json({
      message: 'تم جلب تفاصيل الطلب المعيّن لك',
      order: {
        sn: order.sn,
        service: order.service,
        area: order.area,
        address: order.address,
        clientName: sanitizeText(order.clientName || ''),
        clientPhone: order.clientPhone,
        description: sanitizeText(order.description || ''),
        hasVoiceRecording: Boolean(order.voiceRecordingData),
        budget: order.budget || '',
        status: order.status,
        acceptedOfferPrice: order.acceptedOfferPrice,
        paymentMethod: order.paymentMethod || '',
        baseWalletAmount: Number(order.baseWalletAmount || 0),
        clientPaymentAmount: Number(order.clientPaymentAmount || 0),
        cashDueAmount: Number(order.cashDueAmount || 0),
        clientPaymentStatus: order.clientPaymentStatus || 'unpaid',
        commissionAmount: order.commissionAmount,
        commissionCharged: order.commissionCharged
      }
    });
  } catch (err) {
    next(err);
  }
});



  return router;
}

module.exports = createOrderLifecycleRouter;
