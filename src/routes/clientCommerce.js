'use strict';

const express = require('express');

function createClientCommerceRouter({ clientAuth, Client, Order, CommerceItem, ClientSubscription, WalletTransaction, mongoose, createNotification, notifyAdmins, subscriptionsEnabled = true }) {
  const router = express.Router();


  router.post('/orders/:sn/pay', clientAuth, async (req, res, next) => {
    let session;
    let notice = null;
    try {
      const sn = String(req.params.sn || '').trim().toUpperCase();
      if (!/^SN\d{6}$/.test(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح.' });
      if (req.client.status !== 'نشط') return res.status(403).json({ message: 'حساب العميل غير نشط.' });
      if (req.client.walletFrozen) return res.status(403).json({ message: 'محفظتك مجمدة حاليًا.' });
      session = await mongoose.startSession();
      session.startTransaction();
      const order = await Order.findOne({ sn, clientAccount: req.clientId, status: 'تم اختيار فني', assignedFanni: { $ne: null } }).session(session);
      if (!order) { await session.abortTransaction(); return res.status(404).json({ message: 'الطلب غير موجود بحسابك أو لم يتم تعيين فني عليه بعد.' }); }
      if (order.clientPaymentStatus === 'settled') {
        await session.abortTransaction();
        return res.status(200).json({ message: 'تم سداد الطلب وتسوية مستحقات الفني بالفعل.', paymentStatus: 'settled', balance: Number(req.client.walletBalance || 0), transactionNumber: order.clientPaymentTransactionNumber || '', totalHeldAmount: Number(order.clientPaymentAmount || 0), remainingWalletAmount: 0 });
      }
      if (['wallet', 'cash'].includes(order.paymentMethod)) {
        await session.abortTransaction();
        return res.status(409).json({ code: 'ORDER_PAYMENT_METHOD_LOCKED', message: order.paymentMethod === 'cash' ? 'هذا الطلب محدد للدفع كاش بالكامل؛ لا يمكن خصم أي مبلغ من المحفظة.' : 'تمت إدارة حجز المحفظة والجزء النقدي تلقائيًا عند قبول العرض والموافقة على الزيادات؛ لا يلزم دفع يدوي.' });
      }
      const totalPrice = Number(order.acceptedOfferPrice);
      if (!Number.isFinite(totalPrice) || totalPrice <= 0) { await session.abortTransaction(); return res.status(409).json({ message: 'سعر الخدمة غير صالح؛ تواصل مع خدمة العملاء.' }); }
      const cashIncreaseAmount = Math.round(((order.priceChangeRequests || []).filter(item => item.status === 'مقبول' && item.paymentMethod === 'cash').reduce((sum, item) => sum + Number(item.cashAmount || 0), 0) + Number.EPSILON) * 100) / 100;
      const alreadyHeld = Math.round((Number(order.clientPaymentAmount || 0) + Number.EPSILON) * 100) / 100;
      const amount = Math.round((totalPrice - cashIncreaseAmount - alreadyHeld + Number.EPSILON) * 100) / 100;
      if (amount <= 0) {
        await session.abortTransaction();
        return res.status(200).json({ message: 'تم حجز الجزء المستحق من محفظتك بالفعل.', paymentStatus: 'held', balance: Number(req.client.walletBalance || 0), transactionNumber: order.clientPaymentTransactionNumber || '', amount: 0, totalHeldAmount: alreadyHeld, remainingWalletAmount: 0 });
      }
      const client = await Client.findOne({ _id: req.clientId, status: 'نشط', walletFrozen: { $ne: true }, walletBalance: { $gte: amount } }).session(session);
      if (!client) { await session.abortTransaction(); return res.status(409).json({ message: 'رصيد محفظتك غير كافٍ أو المحفظة غير متاحة.', required: amount, balance: Number(req.client.walletBalance || 0) }); }
      const before = Number(client.walletBalance || 0);
      const updatedClient = await Client.findOneAndUpdate(
        { _id: client._id, status: 'نشط', walletFrozen: { $ne: true }, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } }, { new: true, session, runValidators: true }
      );
      if (!updatedClient) { await session.abortTransaction(); return res.status(409).json({ message: 'تغير رصيد المحفظة أثناء الدفع. حدّث الصفحة وحاول مرة أخرى.' }); }
      order.clientPaymentStatus = 'held';
      order.clientPaymentAmount = Math.round((alreadyHeld + amount + Number.EPSILON) * 100) / 100;
      if (!order.clientPaymentAt) order.clientPaymentAt = new Date();
      await order.save({ session });
      const paymentTransaction = new WalletTransaction({
        client: client._id, order: order._id, orderSN: order.sn,
        type: 'client_escrow_hold', amount: -amount, balanceBefore: before,
        balanceAfter: Number(updatedClient.walletBalance),
        description: 'حجز قيمة الخدمة للطلب ' + order.sn + ' لحين إتمام الفني للمهمة',
        idempotencyKey: alreadyHeld > 0
          ? 'client-service-balance-hold:' + String(order._id) + ':' + String(alreadyHeld) + ':' + String(totalPrice) + ':' + String(cashIncreaseAmount)
          : 'client-service-hold:' + String(order._id)
      });
      await paymentTransaction.save({ session });
      if (!order.clientPaymentTransactionNumber) order.clientPaymentTransactionNumber = paymentTransaction.transactionNumber;
      await order.save({ session });
      await session.commitTransaction();
      notice = { fanniId: order.assignedFanni, sn: order.sn, orderId: order._id, amount, transactionNumber: paymentTransaction.transactionNumber };
      return res.json({ message: 'تم حجز المبلغ المتبقي من قيمة الخدمة من محفظتك بأمان. سيحصل الفني على مستحقاته بعد تأكيد استلام الخدمة.', balance: Number(updatedClient.walletBalance), paymentStatus: 'held', amount, totalHeldAmount: Number(order.clientPaymentAmount), remainingWalletAmount: 0, transactionNumber: paymentTransaction.transactionNumber });
    } catch (error) {
      if (session && session.inTransaction()) await session.abortTransaction().catch(() => {});
      if (error && error.code === 11000) return res.status(409).json({ message: 'عملية دفع هذا الطلب مسجلة بالفعل.' });
      return next(error);
    } finally {
      if (session) await session.endSession();
      if (notice) {
        try {
          await createNotification({ recipientRole: 'fanni', recipientId: notice.fanniId, type: 'client_service_payment_held', title: 'تم تأمين قيمة الخدمة', message: 'قام العميل بحجز قيمة الخدمة للطلب ' + notice.sn + ' من محفظته. تُضاف مستحقاتك بعد إتمام المهمة.', link: '/fanni', dedupeKey: 'client-service-payment-held:' + notice.sn });
          await notifyAdmins({
            type: 'admin_service_payment_held', title: 'العميل حجز قيمة الخدمة',
            message: 'حجز العميل قيمة الخدمة للطلب ' + notice.sn + ' بمبلغ ' + notice.amount + ' جنيه من محفظته.',
            link: '/admin?tab=orders',
            dedupeKey: 'admin-service-payment-held:' + String(notice.orderId)
          });
        } catch (_) {}
      }
    }
  });

  // Keep order payment available while the legacy subscription endpoints are retired.
  if (!subscriptionsEnabled) return router;

  router.get('/commerce/catalog', clientAuth, async (req, res, next) => {
    try {
      const items = await CommerceItem.find({ kind: 'subscription', active: true })
        .select('name description price currency durationDays features')
        .sort({ price: 1, createdAt: -1 }).limit(100).lean();
      return res.set('Cache-Control', 'no-store').json({ items });
    } catch (error) { return next(error); }
  });

  router.get('/commerce/subscriptions', clientAuth, async (req, res, next) => {
    try {
      const subscriptions = await ClientSubscription.find({ client: req.clientId })
        .sort({ createdAt: -1 }).limit(100).lean();
      return res.set('Cache-Control', 'no-store').json({ subscriptions });
    } catch (error) { return next(error); }
  });

  async function payForSubscription(req, res, next, mode) {
    let session;
    let notification = null;
    try {
      const itemId = String(req.body?.itemId || '').trim();
      const subscriptionId = String(req.params?.id || '').trim();
      const idempotencyKey = String(req.body?.idempotencyKey || '').trim();
      const requestedPaymentMethod = String(req.body?.paymentMethod || '');
      if (!['wallet', 'transfer'].includes(requestedPaymentMethod)) return res.status(400).json({ message: 'اختار طريقة الدفع: المحفظة أو التحويل.' });
      const paymentMethodLabel = requestedPaymentMethod === 'transfer' ? 'تحويل أموال' : 'محفظة العميل';
      if (!/^[a-f0-9]{24}$/i.test(itemId) && mode === 'purchase') return res.status(400).json({ message: 'الباقة غير صالحة.' });
      if (mode === 'renew' && !mongoose.isValidObjectId(subscriptionId)) return res.status(400).json({ message: 'الاشتراك غير صالح.' });
      if (!/^[a-zA-Z0-9:_-]{16,150}$/.test(idempotencyKey)) return res.status(400).json({ message: 'معرّف عملية الدفع غير صالح. حدّث الصفحة وحاول مرة أخرى.' });
      if (req.client.status !== 'نشط') return res.status(403).json({ message: 'حساب العميل غير نشط.' });
      if (requestedPaymentMethod === 'wallet' && req.client.walletFrozen) return res.status(403).json({ message: 'المحفظة مجمدة حاليًا. تواصل مع خدمة العملاء.' });
      if (mode === 'purchase' && requestedPaymentMethod === 'wallet' && req.client.walletFrozen) return res.status(403).json({ message: 'المحفظة مجمدة حاليًا. اختار التحويل أو تواصل مع خدمة العملاء.' });

      const pendingRequest = mode === 'purchase' ? await ClientSubscription.findOne({ client: req.clientId, requestKey: idempotencyKey }).lean() : null;
      if (pendingRequest) return res.status(200).json({ message: 'طلب الاشتراك مسجل بالفعل وبانتظار مراجعة الإدارة.', balance: Number(req.client.walletBalance || 0), subscription: pendingRequest, duplicate: true });

      const existingTransaction = await WalletTransaction.findOne({ client: req.clientId, idempotencyKey }).lean();
      if (existingTransaction) {
        const existingSubscription = existingTransaction.order
          ? null
          : await ClientSubscription.findOne({ client: req.clientId, 'history.paymentKey': idempotencyKey }).lean();
        return res.json({ message: 'عملية الدفع مسجلة بالفعل.', balance: Number(req.client.walletBalance || 0), subscription: existingSubscription || null, transactionNumber: existingTransaction.transactionNumber || '', duplicate: true });
      }

      session = await mongoose.startSession();
      session.startTransaction();
      const clientFilter = { _id: req.clientId, status: 'نشط' };
      if (requestedPaymentMethod === 'wallet') clientFilter.walletFrozen = { $ne: true };
      const client = await Client.findOne(clientFilter).session(session);
      if (!client) { await session.abortTransaction(); return res.status(403).json({ message: 'حسابك أو محفظتك غير متاحين للدفع حاليًا.' }); }

      let subscription;
      let item;
      let startsAt;
      let endsAt;
      let amount;
      if (mode === 'purchase') {
        item = await CommerceItem.findOne({ _id: itemId, kind: 'subscription', active: true }).session(session);
        if (!item) { await session.abortTransaction(); return res.status(404).json({ message: 'الباقة غير موجودة أو غير متاحة حاليًا.' }); }
        amount = Number(item.price);
        startsAt = new Date();
        endsAt = new Date(startsAt.getTime() + Number(item.durationDays || 30) * 86400000);
      } else {
        subscription = await ClientSubscription.findOne({ _id: subscriptionId, client: req.clientId, status: { $in: ['active', 'expired'] } }).session(session);
        if (!subscription) { await session.abortTransaction(); return res.status(404).json({ message: 'الاشتراك غير موجود أو لا يمكن تجديده.' }); }
        if (subscription.renewalRequest?.requestedAt && subscription.renewalRequest.paymentStatus === 'pending' && subscription.renewalRequest.requestKey !== idempotencyKey) {
          await session.abortTransaction();
          return res.status(409).json({ message: 'يوجد طلب تجديد آخر قيد مراجعة الإدارة بالفعل.' });
        }
        item = subscription.item ? await CommerceItem.findById(subscription.item).session(session) : null;
        amount = Number(subscription.amount || item?.price || 0);
        const durationDays = Number(subscription.durationDays || item?.durationDays || 30);
        startsAt = subscription.endsAt && new Date(subscription.endsAt) > new Date() ? new Date(subscription.endsAt) : new Date();
        endsAt = new Date(startsAt.getTime() + durationDays * 86400000);
      }
      if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) {
        await session.abortTransaction(); return res.status(409).json({ message: 'تعذر حساب قيمة أو مدة الاشتراك. تواصل مع خدمة العملاء.' });
      }

      // Require sufficient available balance when the request is submitted, but do not debit until admin approval.
      if (mode === 'purchase' && requestedPaymentMethod === 'wallet') {
        const availableBalance = Number(client.walletBalance || 0);
        if (availableBalance < amount) {
          await session.abortTransaction();
          return res.status(409).json({
            message: 'رصيد محفظتك غير كافٍ لطلب هذا الاشتراك. اشحن المحفظة أولًا ثم حاول مرة أخرى.',
            required: amount,
            balance: availableBalance
          });
        }
      }

      // A new subscription is only a request. Wallet debit happens after explicit admin approval.
      if (mode === 'purchase') {
        subscription = new ClientSubscription({
          client: client._id, item: item._id, itemName: item.name, amount,
          durationDays: Number(item.durationDays || 30), status: 'pending', paymentStatus: 'pending',
          paymentMethod: paymentMethodLabel, requestKey: idempotencyKey,
          startsAt: null, endsAt: null, createdBy: 'العميل', updatedBy: 'العميل', history: []
        });
        await subscription.save({ session });
        await session.commitTransaction();
        notification = { clientId: client._id, subscriptionId: subscription._id, itemName: subscription.itemName, paymentMethod: paymentMethodLabel, request: true };
        return res.status(201).json({
          message: requestedPaymentMethod === 'transfer'
            ? 'تم تسجيل طلب الاشتراك بطريقة التحويل. أرسل إثبات التحويل للإدارة لمراجعته، ولن يتم خصم أي مبلغ من المحفظة.'
            : 'تم إرسال طلب الاشتراك بطريقة المحفظة. لن يتم الخصم إلا بعد موافقة الإدارة والتفعيل.',
          balance: Number(client.walletBalance || 0), subscription
        });
      }

      if (mode === 'renew' && requestedPaymentMethod === 'transfer') {
        if (subscription.renewalRequest?.requestKey === idempotencyKey) {
          await session.abortTransaction();
          return res.status(200).json({ message: 'طلب التجديد مسجل بالفعل وبانتظار مراجعة الإدارة.', balance: Number(client.walletBalance || 0), duplicate: true });
        }
        subscription.renewalRequest = { paymentMethod: 'تحويل أموال', paymentStatus: 'pending', requestKey: idempotencyKey, amount, requestedAt: new Date() };
        await subscription.save({ session });
        await session.commitTransaction();
        await notifyAdmins({ type: 'admin_subscription_renewal_request', title: 'طلب تجديد اشتراك بتحويل أموال', message: 'طلب العميل تجديد ' + subscription.itemName + ' بمبلغ ' + amount + ' جنيه عن طريق تحويل أموال. راجع إثبات السداد قبل التفعيل.', link: '/admin?tab=commerceSubscriptions', dedupeKey: 'subscription-renewal-transfer:' + String(subscription._id) + ':' + idempotencyKey });
        return res.status(202).json({ message: 'تم إرسال طلب التجديد بتحويل الأموال. لن يتم خصم أي مبلغ من المحفظة، وسيتم التجديد بعد مراجعة الإدارة.', balance: Number(client.walletBalance || 0), subscription });
      }

      const before = Number(client.walletBalance || 0);
      if (before < amount) { await session.abortTransaction(); return res.status(409).json({ message: 'رصيد محفظتك غير كافٍ. اختار التحويل أو اشحن المحفظة.', required: amount, balance: before }); }
      const updatedClient = await Client.findOneAndUpdate(
        { _id: client._id, status: 'نشط', walletFrozen: { $ne: true }, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } },
        { new: true, session, runValidators: true }
      );
      if (!updatedClient) { await session.abortTransaction(); return res.status(409).json({ message: 'تغير رصيد المحفظة أثناء الدفع. حدّث الصفحة وحاول مرة أخرى.' }); }

      if (mode === 'purchase') {
        subscription = new ClientSubscription({
          client: client._id, item: item._id, itemName: item.name, amount,
          durationDays: Number(item.durationDays || 30),
          status: 'active', paymentStatus: 'paid', paymentMethod: 'محفظة العميل',
          startsAt, endsAt, createdBy: 'العميل', updatedBy: 'العميل',
          history: [{ amount, startsAt, endsAt, renewedBy: 'العميل', note: 'شراء من محفظة العميل', paymentKey: idempotencyKey }]
        });
      } else {
        subscription.status = 'active';
        subscription.paymentStatus = 'paid';
        subscription.paymentMethod = 'محفظة العميل';
        subscription.startsAt = subscription.startsAt || startsAt;
        subscription.endsAt = endsAt;
        subscription.updatedBy = 'العميل';
        subscription.history.push({ amount, startsAt, endsAt, renewedBy: 'العميل', note: 'تجديد من محفظة العميل', paymentKey: idempotencyKey });
      }
      await subscription.save({ session });
      const paymentTransaction = new WalletTransaction({
        client: client._id, type: 'client_subscription_payment', amount: -amount,
        balanceBefore: before, balanceAfter: Number(updatedClient.walletBalance),
        description: (mode === 'purchase' ? 'شراء اشتراك ' : 'تجديد اشتراك ') + subscription.itemName,
        idempotencyKey
      });
      await paymentTransaction.save({ session });
      subscription.transactionNumber = paymentTransaction.transactionNumber;
      const latestPayment = subscription.history[subscription.history.length - 1];
      if (latestPayment) latestPayment.transactionNumber = paymentTransaction.transactionNumber;
      await subscription.save({ session });
      await session.commitTransaction();
      notification = { clientId: client._id, subscriptionId: subscription._id, itemName: subscription.itemName, mode, endsAt: subscription.endsAt };
      return res.status(mode === 'purchase' ? 201 : 200).json({
        message: mode === 'purchase' ? 'تم شراء الاشتراك وتفعيله بنجاح.' : 'تم تجديد الاشتراك بنجاح.',
        balance: Number(updatedClient.walletBalance), subscription, transactionNumber: paymentTransaction.transactionNumber
      });
    } catch (error) {
      if (session?.inTransaction()) await session.abortTransaction().catch(() => {});
      if (error?.code === 11000) return res.status(409).json({ message: 'تم تسجيل عملية الدفع بالفعل أو يوجد طلب مكرر. حدّث بياناتك.' });
      return next(error);
    } finally {
      if (session) await session.endSession();
      if (notification) {
        try {
          if (notification.request) {
            await notifyAdmins({
              type: 'admin_subscription_request', title: 'طلب اشتراك جديد',
              message: 'طلب العميل اشتراك ' + notification.itemName + ' بطريقة الدفع: ' + notification.paymentMethod + '. راجع الطلب وأكد الدفع قبل التفعيل.',
              link: '/admin.html?tab=commerceSubscriptions',
              dedupeKey: 'admin-subscription-request:' + String(notification.subscriptionId)
            });
          } else {
            if (notification.mode === 'renew') {
              await notifyAdmins({
                type: 'admin_subscription_renewed', title: 'العميل جدد اشتراكه',
                message: 'جدّد العميل اشتراك ' + notification.itemName + ' بنجاح من محفظته.',
                link: '/admin?tab=commerceSubscriptions',
                dedupeKey: 'admin-subscription-renewed:' + String(notification.subscriptionId) + ':' + String(notification.endsAt || notification.subscriptionId)
              });
            }
            await createNotification({
              recipientRole: 'client', recipientId: notification.clientId,
              type: 'subscription_activated', title: 'تم تفعيل اشتراكك',
              message: 'تم تفعيل اشتراك ' + notification.itemName + ' بعد الدفع من محفظتك.',
              link: '/client.html?tab=subscriptions',
              dedupeKey: 'client-subscription-paid:' + String(notification.subscriptionId)
            });
          }
        } catch (_) {}
      }
    }
  }

  router.post('/commerce/subscriptions/purchase', clientAuth, (req, res, next) => payForSubscription(req, res, next, 'purchase'));
  router.post('/commerce/subscriptions/:id/renew', clientAuth, (req, res, next) => payForSubscription(req, res, next, 'renew'));

  return router;
}

module.exports = createClientCommerceRouter;
