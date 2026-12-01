'use strict';

const jwt = require('jsonwebtoken');
const Client = require('../models/Client');
const { recordAccountEvent } = require('../services/accountActivity');

async function clientAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'سجّل دخولك بحساب العميل أولًا' });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({ message: 'تسجيل الدخول غير متاح بسبب إعدادات الخادم' });
    }

    const token = header.slice(7).trim();
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== 'client' || !payload.id) {
      return res.status(401).json({ message: 'جلسة العميل غير صالحة' });
    }

    const client = await Client.findById(payload.id);
    if (!client) {
      return res.status(401).json({ message: 'حساب العميل غير موجود' });
    }
    if (client.archivedAt) {
      return res.status(403).json({ message: 'حساب العميل مؤرشف ولا يمكن استخدامه. تواصل مع الإدارة إذا كنت تعتقد أن ذلك حدث بالخطأ.', code: 'ACCOUNT_ARCHIVED' });
    }
    if (Number(payload.tokenVersion || 0) !== Number(client.tokenVersion || 0)) {
      return res.status(401).json({ message: 'انتهت صلاحية الجلسة بعد تغيير كلمة المرور. سجّل الدخول مرة أخرى.' });
    }
    if ((payload.mustChangePassword === true || client.mustChangePassword === true) && !/^\/api\/password-recovery\/change\/client(?:\?|$)/.test(String(req.originalUrl || ''))) {
      return res.status(403).json({ message: 'يجب تغيير كلمة المرور أولًا قبل استخدام الحساب.', mustChangePassword: true });
    }
    req.mustChangePassword = payload.mustChangePassword === true || client.mustChangePassword === true;
    if (client.status !== 'نشط') {
      return res.status(403).json({ message: 'حساب العميل موقوف مؤقتًا' });
    }

    const lastActivity = client.accountActivity?.lastActivityAt ? new Date(client.accountActivity.lastActivityAt).getTime() : 0;
    if (Date.now() - lastActivity > 5 * 60 * 1000) await recordAccountEvent(Client, client, req, 'activity').catch(() => {});
    req.client = client;
    req.clientId = client._id;
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: error.name === 'TokenExpiredError' ? 'انتهت جلسة الدخول، سجّل الدخول مرة أخرى' : 'جلسة الدخول غير صالحة' });
    }
    return next(error);
  }
}

module.exports = { clientAuth };
