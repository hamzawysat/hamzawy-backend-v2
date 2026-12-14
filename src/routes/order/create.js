'use strict';

const express = require('express');
const { isActiveService } = require('../../services/serviceCatalog');

function createOrderCreationRouter({
  Region,
  Service,
  AREA_OPTIONS,
  normalizeArea,
  getEffectiveAreaOptions,
  clientAuth,
  Client,
  createSchema,
  findPhoneContainingField,
  normalizePhone,
  Order,
  generateSN,
  sanitizeText,
  notifyAdmins,
  createNotification,
  jwt,
  publicOrder
}) {
  const router = express.Router();

  router.post('/', clientAuth, async (req, res, next) => {
    try {
      const body = {
        ...req.body,
        // الاسم ورقم الهاتف مصدرهما الحساب الموثّق، وليس حقولًا يرسلها المتصفح.
        clientName: req.client.name,
        phone: req.client.phone,
        description: req.body.description || req.body.desc
      };
  
      const { error, value } = createSchema.validate(body, {
        abortEarly: false,
        stripUnknown: false
      });
  
      const requestedItems = Array.isArray(value.services) && value.services.length
        ? value.services
        : (value.service ? [{ service: value.service, quantity: 1 }] : []);
      if (!error && !requestedItems.length) {
        return res.status(400).json({ message: 'اختار خدمة واحدة على الأقل.' });
      }
      if (!error) {
        const uniqueNames = new Set();
        for (const item of requestedItems) {
          if (uniqueNames.has(item.service) || !(await isActiveService(Service, item.service))) {
            return res.status(400).json({ message: 'إحدى الخدمات المختارة غير متاحة أو مكررة. حدّث قائمة الخدمات.' });
          }
          uniqueNames.add(item.service);
        }
        value.services = requestedItems;
        value.service = requestedItems[0].service;
      }

      if (error) {
        return res.status(400).json({
          message: 'بيانات الطلب غير مكتملة أو غير صحيحة',
          details: error.details.map(item => item.message)
        });
      }
  
      const phoneInField = findPhoneContainingField({
        service: requestedItems.map(item => item.service).join('، '),
        area: value.area,
        address: value.address || '',
        clientName: value.clientName || '',
        budget: value.budget || '',
        description: value.description || '',
        desc: value.desc || ''
      });
  
      if (phoneInField) {
        return res.status(400).json({
          message:
            'ممنوع كتابة رقم موبايل داخل الاسم أو المنطقة أو العنوان أو وصف الطلب أو الميزانية. استخدم خانة رقم الهاتف المخصصة.'
        });
      }
  
      const clientPhone = normalizePhone(value.phone);
  
      if (!clientPhone) {
        return res.status(400).json({
          message: 'رقم هاتف العميل غير صحيح'
        });
      }
  
      const address = String(value.address || '').trim();
      // المنطقة حقل مستقل يظهر للفني قبل قبول الطلب؛ العنوان التفصيلي يظل محميًا حتى القبول.
      const area = String(value.area || '').trim();
  
      if (area.length < 2 || area.length > 100) {
        return res.status(400).json({
          message: 'اكتب المنطقة أو الحي بشكل صحيح'
        });
      }

      const allRegions=await Region.find({}).select('name isActive isDeleted isBase').lean();
      const allowedAreas=new Set(getEffectiveAreaOptions(allRegions).map(normalizeArea));
      if (!allowedAreas.has(normalizeArea(area))) {
        return res.status(400).json({
          message: 'اختار المنطقة من قائمة المناطق المعتمدة، ولا تكتب اسمًا غير موجود بالقائمة.'
        });
      }
  
      if (address.length < 2) {
        return res.status(400).json({
          message: 'العنوان التفصيلي مطلوب'
        });
      }
  
      if (!process.env.JWT_SECRET) {
        return res.status(503).json({
          message: 'إنشاء الطلب غير متاح بسبب إعدادات الخادم'
        });
      }
  
      const textDescription = String(value.description || value.desc || '').trim();
      const voiceRecordingData = String(value.voiceRecordingData || '').trim();
      if (textDescription.length < 10 && !voiceRecordingData) return res.status(400).json({ message: 'اكتب وصف المشكلة أو سجّل فويس يوضح المشكلة قبل إرسال الطلب.' });
      const safeDescription = sanitizeText(textDescription);
  
      const safeClientName = sanitizeText(
        String(value.clientName || 'عميل').trim()
      );
  
      const configuredServices = await Promise.all(requestedItems.map(item => Service.findOne({ name: item.service }).lean()));
      const serviceByName = new Map(configuredServices.filter(Boolean).map(item => [String(item.name), item]));
      const serviceItems = requestedItems.map(item => {
        const configured = serviceByName.get(item.service) || null;
        const pricingType = ['fixed', 'range'].includes(configured?.pricingType) ? configured.pricingType : 'none';
        const priceMin = pricingType !== 'none' && Number.isFinite(Number(configured?.priceMin)) ? Number(configured.priceMin) : null;
        const priceMax = pricingType !== 'none' && Number.isFinite(Number(configured?.priceMax)) ? Number(configured.priceMax) : null;
        const quantity = Number(item.quantity || 1);
        return { name: item.service, quantity, pricingType, priceMin, priceMax, pricingNote: String(configured?.pricingNote || '').trim(),
          linePriceMin: priceMin === null ? null : priceMin * quantity,
          linePriceMax: priceMax === null ? null : priceMax * quantity };
      });
      const allFixed = serviceItems.every(item => item.pricingType === 'fixed' && Number.isFinite(item.priceMin) && item.priceMin > 0);
      const anyRange = serviceItems.some(item => item.pricingType === 'range');
      const servicePricingType = allFixed ? 'fixed' : (anyRange ? 'range' : 'none');
      const servicePriceMin = allFixed ? serviceItems.reduce((sum, item) => sum + item.linePriceMin, 0) : serviceItems.every(item => item.linePriceMin !== null) ? serviceItems.reduce((sum, item) => sum + item.linePriceMin, 0) : null;
      const servicePriceMax = allFixed ? servicePriceMin : serviceItems.every(item => item.linePriceMax !== null) ? serviceItems.reduce((sum, item) => sum + item.linePriceMax, 0) : null;
      const servicePricingNote = serviceItems.filter(item => item.pricingNote).map(item => item.name + ': ' + item.pricingNote).join(' | ').slice(0, 300);
      let order = value.idempotencyKey
        ? await Order.findOne({ clientAccount: req.clientId, requestKey: value.idempotencyKey })
        : null;
      let duplicateRequest = Boolean(order);
      const paymentMethod = String(value.paymentMethod || '').trim();
      if (!['wallet', 'cash'].includes(paymentMethod)) {
        return res.status(428).json({ code: 'ORDER_PAYMENT_METHOD_REQUIRED', message: 'اختار طريقة الدفع: محفظة ساتڤيو أو كاش بعد انتهاء الخدمة.' });
      }
      if (order && String(order.paymentMethod || '').trim() !== paymentMethod) {
        return res.status(409).json({
          code: 'ORDER_IDEMPOTENCY_KEY_PAYMENT_METHOD_MISMATCH',
          message: 'مفتاح منع التكرار مستخدم بالفعل مع طريقة دفع مختلفة. أعد إرسال الطلب بمفتاح جديد.'
        });
      }
      if (servicePricingType === 'fixed') {
        if (!Number.isFinite(servicePriceMin) || servicePriceMin <= 0) {
          return res.status(409).json({ message: 'السعر الثابت للخدمة غير مضبوط. تواصل مع الإدارة قبل إنشاء الطلب.' });
        }
        if (paymentMethod === 'wallet' && !duplicateRequest) {
          const client = await Client.findOne({
            _id: req.clientId, status: 'نشط', archivedAt: null, walletFrozen: { $ne: true }
          }).select('walletBalance').lean();
          const balance = Number(client?.walletBalance || 0);
          if (!client || !Number.isFinite(balance) || balance < servicePriceMin) {
            return res.status(409).json({
              code: 'CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER',
              message: 'عذرًا، رصيد محفظتك غير كافٍ لسعر الخدمة الثابت. اختار الدفع كاش أو اشحن محفظتك.',
              required: servicePriceMin,
              balance: Number.isFinite(balance) ? balance : 0
            });
          }
        }
      }

      for (let attempt = 0; !order && attempt < 3; attempt++) {
        try {
          order = await Order.create({
            sn: generateSN(),
            clientAccount: req.clientId,
            ...(value.idempotencyKey ? { requestKey: value.idempotencyKey } : {}),
            clientAccountLinkedAt: new Date(),
            service: value.service,
            serviceItems,
            serviceFixedTotal: allFixed ? servicePriceMin : null,
            servicePricingType,
            servicePriceMin,
            servicePriceMax,
            servicePricingNote,
            paymentMethod,
            area,
            areaMatchingEnabled: true,
            address,
            clientName: safeClientName || 'عميل',
            clientPhone,
            budget: value.budget || '',
            description: safeDescription,
            ...(voiceRecordingData ? { voiceRecordingData } : {}),
            status: 'قيد المراجعة'
          });
  
          break;
        } catch (err) {
          if (err.code !== 11000) throw err;
          // A concurrent retry may have won the unique per-client request key.
          if (value.idempotencyKey) {
            order = await Order.findOne({ clientAccount: req.clientId, requestKey: value.idempotencyKey });
            if (order) { duplicateRequest = true; break; }
          }
          // Otherwise this was a generated serial-number collision; retry safely.
          if (attempt === 2) throw err;
        }
      }
  
      if (!order) {
        return res.status(500).json({
          message: 'تعذر إنشاء الطلب'
        });
      }
  
      await notifyAdmins({ type: 'admin_new_order', title: 'طلب جديد يحتاج مراجعة', message: `وصل طلب جديد ${order.sn} للخدمات ${order.service}.`, link: '/admin?tab=orders', dedupeKey: 'admin-new-order:' + String(order._id), relatedEntityType: 'order', relatedEntityId: order._id });
      await createNotification({
        recipientRole: 'client', recipientId: order.clientAccount, type: 'order_created',
        title: 'تم استلام طلبك', message: 'استلمنا طلبك ' + order.sn + ' وسيتم مراجعته من الإدارة.',
        link: '/?tab=orders', dedupeKey: 'order-created:' + String(order._id)
      });
  
      const clientToken = jwt.sign(
        {
          purpose: 'client-order',
          accountId: String(order.clientAccount),
          orderId: String(order._id),
          sn: order.sn
        },
        process.env.JWT_SECRET,
        { expiresIn: '30d' }
      );
  
      const safeOrder = publicOrder(order);
  
      return res.status(duplicateRequest ? 200 : 201).json({
        message: duplicateRequest ? 'طلبك مسجل بالفعل، ولم يتم إنشاء طلب مكرر.' : 'تم إنشاء الطلب بنجاح، وسيتم مراجعته من الإدارة',
        sn: order.sn,
        id: order._id,
        clientToken,
        duplicate: duplicateRequest,
        order: safeOrder,
        data: safeOrder
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = createOrderCreationRouter;
