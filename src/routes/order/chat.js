'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');

function createOrderChatRouter({
  jwt,
  hasContactDetails,
  Order,
  Fanni,
  Client,
  WalletTransaction,
  mongoose,
  normalizePhone,
  createNotification,
  notifyAdmins,
  auth,
  ACTIVE_STATUSES,
  validSN,
  verifyClientToken,
  fanniCanHandleService,
  hasAcceptedGuidelines,
  money,
  DEFAULT_COMMISSION_RATE
}) {
  const router = express.Router();
  // Prevent authenticated chat endpoints from being abused to flood notifications.
  const chatMessageLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: 'تم تجاوز عدد رسائل المحادثة المسموح به مؤقتًا. حاول بعد قليل.' }
  });

  // Chat routes accept both client account tokens and technician sessions.
  // Verify technician role, current account status, and tokenVersion explicitly;
  // unlike auth(), these routes also support the client order-token flow.
  async function verifiedFanniId(req) {
    const header = String(req.headers.authorization || '');
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token || !process.env.JWT_SECRET) return null;
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      if (payload.role !== 'fanni' || !payload.id) return null;
      const fanni = await Fanni.findOne({ _id: payload.id, role: 'fanni', archivedAt: null, status: 'معتمد' })
        .select('_id tokenVersion').lean();
      if (!fanni || Number(payload.tokenVersion || 0) !== Number(fanni.tokenVersion || 0)) return null;
      return String(fanni._id);
    } catch (_) {
      return null;
    }
  }

  router.get('/:sn/chat', async (req, res, next) => {
    try {
      const sn = String(req.params.sn || '').toUpperCase();
      if (!validSN(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح' });
      const order = await Order.findOne({ sn });
      if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
      const isClient = await verifyClientToken(req, order);
      const fanniId = await verifiedFanniId(req);
      const technicianOffer = fanniId && (order.offers || []).find(o => String(o.fanni) === String(fanniId));
      const directAssignedTechnician = Boolean(fanniId && order.servicePricingType === 'fixed' && !order.acceptedOfferId && String(order.assignedFanni || '') === String(fanniId));
      if (!isClient && !technicianOffer && !directAssignedTechnician) return res.status(403).json({ message: 'غير مسموح بعرض محادثة هذا الطلب.' });
      if (!isClient && !(await hasAcceptedGuidelines(fanniId))) return res.status(428).json({ code: 'TECHNICIAN_GUIDELINES_REQUIRED', message: 'يجب الموافقة على ميثاق التعامل المهني أولًا.' });
      const accepted = ['تم اختيار فني', 'بانتظار تأكيد العميل', 'تم الانتهاء'].includes(order.status);
      if (!isClient && accepted && String(order.assignedFanni || '') !== String(fanniId)) return res.status(403).json({ message: 'المحادثة بعد القبول متاحة للفني المعيّن فقط.' });
      const requestedOfferId = String(req.query?.offerId || '').trim();
      if (isClient && !accepted && !requestedOfferId) return res.status(400).json({ code: 'CHAT_OFFER_ID_REQUIRED', message: 'حدد العرض المطلوب لفتح محادثة الفني.' });
      if (isClient && !accepted && !mongoose.isValidObjectId(requestedOfferId)) return res.status(400).json({ message: 'معرّف العرض غير صحيح.' });
      if (isClient && !accepted && !(order.offers || []).some(offer => String(offer._id) === requestedOfferId)) return res.status(404).json({ message: 'العرض المطلوب غير موجود.' });
      const visibleMessages = (order.chatMessages || []).filter(m => {
        if (accepted) return isClient ? (!m.targetOfferId || String(m.targetOfferId) === String(order.acceptedOfferId || '')) : String(m.targetOfferId || '') === String(order.acceptedOfferId || '');
        if (isClient) return Boolean(m.targetOfferId) && (!requestedOfferId || String(m.targetOfferId) === requestedOfferId);
        return String(m.targetOfferId || '') === String(technicianOffer._id);
      }).map(m => ({ senderRole: m.senderRole, text: m.text, targetOfferId: m.targetOfferId || '', createdAt: m.createdAt }));
      return res.json({ messages: visibleMessages, priceChangeRequests: accepted ? (order.priceChangeRequests || []) : [] });
    } catch (err) { next(err); }
  });
  router.post('/:sn/chat', chatMessageLimiter, async (req, res, next) => {
    try {
      const sn = String(req.params.sn || '').toUpperCase();
      if (!validSN(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح' });
      const text = String(req.body?.text || req.body?.reply || '').trim().slice(0, 1000);
      if (!text) return res.status(400).json({ message: 'اكتب الرسالة أولًا.' });
      if (hasContactDetails(text)) return res.status(400).json({ message: 'ممنوع تبادل أرقام الهاتف أو الروابط داخل المحادثة.' });
      const order = await Order.findOne({ sn });
      if (!order) return res.status(404).json({ message: 'الطلب غير موجود' });
      const isClient = await verifyClientToken(req, order);
      const fanniId = await verifiedFanniId(req);
      const ownOffer = fanniId && (order.offers || []).find(o => String(o.fanni) === String(fanniId));
      const directAssignedTechnician = Boolean(fanniId && order.servicePricingType === 'fixed' && !order.acceptedOfferId && String(order.assignedFanni || '') === String(fanniId));
      if (!isClient && !ownOffer && !directAssignedTechnician) return res.status(403).json({ message: 'غير مسموح بإرسال رسالة لهذا الطلب.' });
      if (!isClient && !(await hasAcceptedGuidelines(fanniId))) return res.status(428).json({ code: 'TECHNICIAN_GUIDELINES_REQUIRED', message: 'يجب الموافقة على ميثاق التعامل المهني أولًا.' });
      if (order.status === 'تم الانتهاء') return res.status(409).json({ message: 'المهمة مكتملة؛ المحادثة للقراءة فقط.' });
      const accepted = ['تم اختيار فني', 'بانتظار تأكيد العميل'].includes(order.status);
      const directFixedAcceptance = accepted && order.servicePricingType === 'fixed' && !order.acceptedOfferId && Boolean(order.assignedFanni);
      const targetOfferId = directFixedAcceptance ? '' : String(req.body?.offerId || (accepted ? order.acceptedOfferId || '' : '')).trim();
      if (accepted) {
        if (directFixedAcceptance) {
          if (!isClient && String(order.assignedFanni || '') !== String(fanniId || '')) return res.status(403).json({ message: 'المحادثة بعد القبول متاحة للفني المعيّن فقط.' });
        } else {
          if (!order.acceptedOfferId || targetOfferId !== String(order.acceptedOfferId)) return res.status(409).json({ message: 'المحادثة متاحة للعرض المقبول فقط.' });
          if (!isClient && String(order.assignedFanni || '') !== String(fanniId || '')) return res.status(403).json({ message: 'المحادثة بعد القبول متاحة للفني المعيّن فقط.' });
        }
      } else {
        if (!ACTIVE_STATUSES.includes(order.status)) return res.status(409).json({ message: 'المحادثة غير متاحة في حالة الطلب الحالية.' });
        if (!mongoose.isValidObjectId(targetOfferId)) return res.status(400).json({ message: 'حدد العرض الذي تخصه المحادثة.' });
        const targetOffer = (order.offers || []).find(o => String(o._id) === targetOfferId);
        if (!targetOffer) return res.status(404).json({ message: 'العرض غير موجود في هذا الطلب.' });
        if (!isClient && String(targetOffer.fanni) !== String(fanniId)) return res.status(403).json({ message: 'لا يمكنك الرد إلا على استفسارات العرض الخاص بك.' });
        if (isClient && !['هل السعر شامل؟', 'متى تقدر تيجي؟', 'هل في تكلفة إضافية؟'].includes(text)) return res.status(400).json({ message: 'قبل قبول العرض، استخدم أحد أزرار الاستفسارات السريعة.' });
        if (!isClient && !['نعم', 'لا', 'حسب الاتفاق', 'النهاردة بإذن الله', 'بكرة بإذن الله', 'دلوقتي لو حبيت'].includes(text)) return res.status(400).json({ message: 'قبل قبول العرض، ردود الفني المسموحة فقط: نعم، لا، حسب الاتفاق، النهاردة بإذن الله، بكرة بإذن الله، دلوقتي لو حبيت.' });
      }
      order.chatMessages.push({ senderRole: isClient ? 'client' : 'fanni', senderId: isClient ? String(order.clientAccount || order._id) : String(fanniId), targetOfferId, text, createdAt: new Date() });
      await order.save();
  
      // Notify the other participant for every newly sent order-chat message.
      // Before acceptance, a client message is routed only to the technician who owns that offer.
      const targetOffer = (order.offers || []).find(o => String(o._id) === targetOfferId);
      const recipientRole = isClient ? 'fanni' : 'client';
      const recipientId = isClient
        ? (accepted ? order.assignedFanni : targetOffer?.fanni)
        : order.clientAccount;
      if (recipientId) {
        await createNotification({
          recipientRole,
          recipientId,
          type: 'order_message',
          title: isClient ? 'رسالة جديدة من العميل' : 'رسالة جديدة من الفني',
          message: 'طلب ' + order.sn + ': ' + text.slice(0, 140),
          link: '/?tab=orders'
        });
      }
  
      return res.status(201).json({ message: 'تم إرسال الرسالة.', messages: order.chatMessages.filter(m => accepted ? (!m.targetOfferId || String(m.targetOfferId) === targetOfferId) : String(m.targetOfferId || '') === targetOfferId) });
    } catch (err) { next(err); }
  });
  router.post('/:sn/price-change', auth(), async (req, res, next) => {
    try {
      if (req.user.role !== 'fanni') return res.status(403).json({ message: 'طلب تعديل السعر متاح للفني المعيّن فقط.' });
      if (!(await hasAcceptedGuidelines(req.userId))) return res.status(428).json({ code: 'TECHNICIAN_GUIDELINES_REQUIRED', message: 'يجب الموافقة على ميثاق التعامل المهني أولًا.' });
      const sn = String(req.params.sn || '').toUpperCase(), newPrice = money(req.body?.newPrice), reason = String(req.body?.reason || '').trim().slice(0, 500);
      if (!validSN(sn) || !Number.isFinite(newPrice) || newPrice <= 0 || reason.length < 5) return res.status(400).json({ message: 'اكتب سعرًا جديدًا صحيحًا وسببًا واضحًا للتعديل.' });
      const order = await Order.findOne({ sn }); if (!order) return res.status(404).json({ message: 'الطلب غير موجود.' });
      if (order.status !== 'تم اختيار فني' || String(order.assignedFanni) !== String(req.userId) || !order.acceptedOfferPrice) return res.status(409).json({ message: 'لا يمكن طلب تعديل السعر إلا للطلب المسند إليك قبل إنهائه.' });
      const currentPrice = money(order.acceptedOfferPrice);
      if (newPrice <= currentPrice) return res.status(400).json({ message: 'السعر الجديد لازم يكون أعلى من السعر الحالي (' + currentPrice + ' جنيه). لا يمكن تخفيض السعر بعد قبول العرض.' });
      if (['fixed', 'range'].includes(order.servicePricingType || 'none') && Number.isFinite(Number(order.servicePriceMax)) && newPrice > Number(order.servicePriceMax)) {
        return res.status(400).json({ message: 'لا يمكن تجاوز الحد الأقصى المعتمد لأجرة هذه الخدمة (' + Number(order.servicePriceMax) + ' جنيه). أي خامات إضافية تُعرض على العميل منفصلة.' });
      }
      if ((order.priceChangeRequests || []).some(r => r.status === 'قيد الموافقة')) return res.status(409).json({ message: 'يوجد طلب تعديل سعر ينتظر موافقة العميل بالفعل.' });
      order.priceChangeRequests.push({ fanniId: req.userId, oldPrice: order.acceptedOfferPrice, newPrice, reason, status: 'قيد الموافقة', requestedAt: new Date() }); await order.save();
      await createNotification({
        recipientRole: 'client',
        recipientId: order.clientAccount,
        type: 'price_change_requested',
        title: 'الفني طلب زيادة السعر',
        message: 'طلب الفني تعديل سعر الطلب ' + order.sn + ' من ' + currentPrice + ' إلى ' + newPrice + ' جنيه. راجع السبب ووافق أو ارفض من المحادثة.',
        link: '/?tab=orders',
        dedupeKey: 'price-change-request:' + String(order._id) + ':' + String(order.priceChangeRequests[order.priceChangeRequests.length - 1]._id)
      });
            const priceRequest = order.priceChangeRequests[order.priceChangeRequests.length - 1];
      await notifyAdmins({
        type: 'admin_price_change_requested', title: 'الفني طلب زيادة سعر خدمة',
        message: 'طلب الفني ' + (req.user.name || 'فني') + ' رفع سعر الطلب ' + order.sn + ' من ' + currentPrice + ' إلى ' + newPrice + ' جنيه. السبب: ' + reason,
        link: '/admin?tab=orders',
        dedupeKey: 'admin-price-change:' + String(order._id) + ':' + String(priceRequest._id)
      });

      return res.status(201).json({ message: 'تم إرسال طلب تعديل السعر للعميل؛ لا تنفذ الزيادة قبل موافقته.', request: order.priceChangeRequests[order.priceChangeRequests.length - 1] });
    } catch (err) { next(err); }
  });
  router.post('/:sn/price-change/:requestId/decision', async (req, res, next) => {
    let session;
    try {
      const sn = String(req.params.sn || '').toUpperCase();
      if (!validSN(sn)) return res.status(400).json({ message: 'كود الطلب غير صحيح.' });
      session = await mongoose.startSession();
      await session.startTransaction();
      const order = await Order.findOne({ sn }).session(session);
      if (!order) { await session.abortTransaction(); return res.status(404).json({ message: 'الطلب غير موجود.' }); }
      if (!(await verifyClientToken(req, order))) { await session.abortTransaction(); return res.status(403).json({ message: 'غير مسموح بتعديل سعر هذا الطلب.' }); }
      if (['بانتظار تأكيد العميل', 'تم الانتهاء'].includes(order.status)) { await session.abortTransaction(); return res.status(409).json({ message: 'الفني أعلن إنهاء الخدمة؛ لا يمكن اتخاذ قرار جديد بشأن تعديل السعر.' }); }
      const request = order.priceChangeRequests.id(req.params.requestId);
      if (!request || request.status !== 'قيد الموافقة') { await session.abortTransaction(); return res.status(409).json({ message: 'طلب تعديل السعر غير متاح أو تم اتخاذ قرار بشأنه.' }); }
      if (typeof req.body?.approved !== 'boolean') { await session.abortTransaction(); return res.status(400).json({ message: 'حدد الموافقة أو الرفض بشكل صريح.' }); }
      const approved = req.body.approved;
      // New orders inherit the immutable payment method chosen at offer acceptance.
      // Legacy in-progress orders keep the previous per-increase choice for compatibility.
      const isLegacyPayment = !['wallet', 'cash'].includes(order.paymentMethod);
      const paymentMethod = isLegacyPayment ? String(req.body?.paymentMethod || 'wallet') : order.paymentMethod;
      if (approved && !['wallet', 'cash'].includes(paymentMethod)) { await session.abortTransaction(); return res.status(400).json({ message: 'طريقة الدفع المسجلة للطلب غير صحيحة.' }); }
      if (approved) {
        if (['fixed', 'range'].includes(order.servicePricingType || 'none') && Number.isFinite(Number(order.servicePriceMax)) && Number(request.newPrice) > Number(order.servicePriceMax)) {
          await session.abortTransaction();
          return res.status(409).json({ message: 'لا يمكن اعتماد زيادة تتجاوز الحد الأقصى المعتمد لأجرة هذه الخدمة.' });
        }
        if (!order.commissionCharged || !order.acceptedOfferPrice || !request.fanniId) { await session.abortTransaction(); return res.status(409).json({ message: 'تعذر اعتماد تعديل السعر قبل تثبيت العرض والعمولة.' }); }
        const rate = Number.isFinite(Number(order.commissionRate)) ? Number(order.commissionRate) : DEFAULT_COMMISSION_RATE;
        const oldCommission = money(Number(order.commissionAmount || 0));
        const newCommission = money(Number(request.newPrice) * rate / 100);
        const delta = money(newCommission - oldCommission);
        const fanni = await Fanni.findOne({ _id: request.fanniId, role: 'fanni', archivedAt: null }).session(session);
        if (!fanni) { await session.abortTransaction(); return res.status(409).json({ message: 'تعذر العثور على محفظة الفني لتنفيذ تسوية العمولة.' }); }
        const balanceBefore = Number(fanni.walletBalance || 0);
        if (!Number.isFinite(balanceBefore) || balanceBefore < 0 || (delta > 0 && balanceBefore < delta)) { await session.abortTransaction(); return res.status(409).json({ message: 'رصيد الفني لا يكفي لتسوية عمولة السعر الجديد؛ لم يتم اعتماد التعديل.' }); }
        let balanceAfter = balanceBefore;
        if (delta !== 0) {
          const updatedFanni = await Fanni.findOneAndUpdate(
            { _id: fanni._id, role: 'fanni', ...(delta > 0 ? { walletBalance: { $gte: delta } } : {}) },
            { $inc: { walletBalance: -delta } },
            { new: true, session, runValidators: true }
          );
          if (!updatedFanni) { await session.abortTransaction(); return res.status(409).json({ message: 'تغير رصيد الفني؛ لم يتم اعتماد تعديل السعر.' }); }
          balanceAfter = Number(updatedFanni.walletBalance);
          const transaction = new WalletTransaction({
            fanni: fanni._id, order: order._id, orderSN: order.sn, type: 'commission',
            amount: -delta, balanceBefore, balanceAfter,
            description: 'تسوية عمولة بعد موافقة العميل على تعديل سعر الطلب ' + order.sn,
            idempotencyKey: 'commission-adjustment:' + String(order._id) + ':' + String(request._id)
          });
          await transaction.save({ session });
          if (!Array.isArray(order.commissionAdjustmentTransactionNumbers)) order.commissionAdjustmentTransactionNumbers = [];
          order.commissionAdjustmentTransactionNumbers.push(transaction.transactionNumber);
        }
        order.acceptedOfferPrice = Number(request.newPrice);
        order.commissionAmount = newCommission;
        order.commissionRate = rate;
      }
      let clientWalletBalance = null;
      if (approved) {
        const increaseAmount = money(Number(request.newPrice) - Number(request.oldPrice));
        if (!Number.isFinite(increaseAmount) || increaseAmount <= 0) { await session.abortTransaction(); return res.status(409).json({ message: 'قيمة الزيادة غير صالحة؛ لم يتم اعتماد التعديل.' }); }
        if (paymentMethod === 'cash') {
          // Cash orders are wallet-neutral for the base price and every later increase.
          request.paymentMethod = 'cash';
          request.cashAmount = increaseAmount;
          request.walletAmount = 0;
          request.walletTransactionNumber = '';
          order.cashDueAmount = money(Number(order.cashDueAmount || 0) + increaseAmount);
        } else {
          const clientQuery = order.clientAccount
            ? { _id: order.clientAccount }
            : { phone: normalizePhone(order.clientPhone || '') };
          const client = await Client.findOne({ ...clientQuery, status: 'نشط', archivedAt: null }).session(session);
          if (!client) { await session.abortTransaction(); return res.status(409).json({ message: 'تعذر الوصول إلى محفظة العميل؛ لم يتم اعتماد الزيادة.' }); }
          const balanceBefore = client.walletFrozen === true ? 0 : Number(client.walletBalance || 0);
          if (!Number.isFinite(balanceBefore) || balanceBefore < 0) { await session.abortTransaction(); return res.status(409).json({ message: 'رصيد محفظة العميل غير صالح؛ لم يتم اعتماد الزيادة.' }); }
          if (isLegacyPayment && balanceBefore < increaseAmount) {
            await session.abortTransaction();
            return res.status(409).json({ code: 'CLIENT_WALLET_INSUFFICIENT_FOR_PRICE_INCREASE', message: 'رصيد محفظتك غير كافٍ لطلب الزيادة.', required: increaseAmount, balance: balanceBefore });
          }
          const walletAmount = isLegacyPayment ? increaseAmount : money(Math.min(increaseAmount, balanceBefore));
          const cashAmount = money(increaseAmount - walletAmount);
          let updatedClient = client;
          if (walletAmount > 0) {
            updatedClient = await Client.findOneAndUpdate(
              { _id: client._id, status: 'نشط', archivedAt: null, walletFrozen: { $ne: true }, walletBalance: { $gte: walletAmount } },
              { $inc: { walletBalance: -walletAmount } },
              { new: true, session, runValidators: true }
            );
            if (!updatedClient) {
              await session.abortTransaction();
              return res.status(409).json({ code: 'CLIENT_WALLET_BALANCE_CHANGED', message: 'تغير رصيد محفظتك أثناء العملية؛ لم يتم اعتماد الزيادة. أعد المحاولة.' });
            }
            const holdTransaction = new WalletTransaction({
              client: client._id,
              order: order._id,
              orderSN: order.sn,
              type: 'client_escrow_hold',
              amount: -walletAmount,
              balanceBefore,
              balanceAfter: Number(updatedClient.walletBalance),
              description: 'حجز الجزء المتاح من زيادة سعر الطلب ' + order.sn + ' لحين تأكيد العميل استلام الخدمة',
              idempotencyKey: 'client-price-increase-hold:' + String(order._id) + ':' + String(request._id)
            });
            await holdTransaction.save({ session });
            request.walletTransactionNumber = holdTransaction.transactionNumber;
            order.clientPaymentAmount = money(Number(order.clientPaymentAmount || 0) + walletAmount);
            order.clientPaymentStatus = 'held';
            if (!order.clientPaymentAt) order.clientPaymentAt = new Date();
          } else {
            request.walletTransactionNumber = '';
          }
          request.paymentMethod = 'wallet';
          request.walletAmount = walletAmount;
          request.cashAmount = cashAmount;
          order.cashDueAmount = money(Number(order.cashDueAmount || 0) + cashAmount);
          clientWalletBalance = Number(updatedClient.walletBalance);
        }
      }
      request.status = approved ? 'مقبول' : 'مرفوض';
      request.decidedAt = new Date();
      request.decidedByRole = 'client';
      order.chatMessages.push({
        senderRole: 'client',
        senderId: String(order.clientAccount || order._id),
        targetOfferId: String(order.acceptedOfferId || ''),
        text: approved
          ? 'وافقت على زيادة العرض إلى ' + Number(request.newPrice) + ' جنيه. ' + (Number(request.walletAmount || 0) > 0 ? 'تم حجز ' + Number(request.walletAmount || 0) + ' جنيه من المحفظة.' : '') + (Number(request.cashAmount || 0) > 0 ? ' والمتبقي ' + Number(request.cashAmount || 0) + ' جنيه كاش للفني بعد انتهاء الخدمة.' : '')
          : 'رفضت زيادة العرض؛ السعر السابق ' + Number(request.oldPrice) + ' جنيه ما زال ساريًا.',
        createdAt: new Date()
      });
      await order.save({ session });
      await session.commitTransaction();
      await createNotification({
        recipientRole: 'fanni',
        recipientId: request.fanniId,
        type: approved ? 'price_change_approved' : 'price_change_rejected',
        title: approved ? 'وافق العميل على زيادة السعر' : 'رفض العميل زيادة السعر',
        message: approved
          ? (paymentMethod === 'cash'
              ? 'وافق العميل على زيادة سعر الطلب ' + order.sn + '. الطلب كاش بالكامل: إجمالي ما ستحصّله من العميل بعد انتهاء الخدمة ' + Number(order.cashDueAmount || 0) + ' جنيه. لا توجد مبالغ محجوزة في المحفظة.'
              : 'وافق العميل على زيادة سعر الطلب ' + order.sn + '. السعر الأساسي المحجوز بالمحفظة: ' + Number(order.baseWalletAmount || Number(request.oldPrice || 0)) + ' جنيه. الزيادة المحجوزة من المحفظة: ' + Number(request.walletAmount || 0) + ' جنيه. الزيادة المطلوب تحصيلها كاش: ' + Number(request.cashAmount || 0) + ' جنيه. إجمالي الكاش المستحق من العميل: ' + Number(order.cashDueAmount || 0) + ' جنيه. المبلغ المحجوز سيُحوّل إلى محفظتك بعد تأكيد الاستلام.')
          : 'رفض العميل تعديل سعر الطلب ' + order.sn + '. يظل السعر السابق ساريًا.',
        link: '/fanni',
        dedupeKey: 'price-change-decision:' + String(order._id) + ':' + String(request._id)
      });
      if (approved && order.clientAccount) {
        await createNotification({ recipientRole: 'client', recipientId: order.clientAccount, type: 'price_change_approved', title: 'تم اعتماد زيادة السعر', message: 'تم تحديث سعر الطلب ' + order.sn + '. المبلغ المحجوز من المحفظة حتى الآن: ' + Number(order.clientPaymentAmount || 0) + ' جنيه. المبلغ المطلوب كاش بعد انتهاء الخدمة: ' + Number(order.cashDueAmount || 0) + ' جنيه.', link: '/?tab=orders', dedupeKey: 'client-price-change-decision:' + String(order._id) + ':' + String(request._id) });
      }
      return res.json({ message: approved ? ('تمت الموافقة على السعر الجديد. ' + (Number(request.walletAmount || 0) > 0 ? 'تم حجز ' + Number(request.walletAmount || 0) + ' جنيه من المحفظة. ' : '') + (Number(request.cashAmount || 0) > 0 ? 'المتبقي كاش للفني بعد انتهاء الخدمة: ' + Number(request.cashAmount || 0) + ' جنيه.' : 'لا يوجد مبلغ إضافي مطلوب كاش.')) : 'تم رفض تعديل السعر؛ يظل السعر السابق ساريًا.', acceptedOfferPrice: order.acceptedOfferPrice, request, paymentMethod: approved ? paymentMethod : '', paymentSummary: { paymentMethod: order.paymentMethod || paymentMethod, walletHeldAmount: Number(order.clientPaymentAmount || 0), cashDueAmount: Number(order.cashDueAmount || 0), baseWalletAmount: Number(order.baseWalletAmount || 0) }, clientWalletBalance });
    } catch (err) {
      if (session && session.inTransaction()) { try { await session.abortTransaction(); } catch (_) {} }
      if (err && err.code === 11000) return res.status(409).json({ message: 'تمت معالجة تسوية العمولة بالفعل.' });
      next(err);
    } finally {
      if (session) await session.endSession();
    }
  });

  return router;
}

module.exports = createOrderChatRouter;
