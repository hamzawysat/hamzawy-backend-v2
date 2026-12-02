'use strict';

const jwt = require('jsonwebtoken');
const Fanni = require('../models/Fanni');
const { normalizePhone } = require('../utils/phone');
const { recordAccountEvent } = require('../services/accountActivity');

const ADMIN_ROLES = ['مشرف', 'مشرف أول', 'مدير', 'قراءة فقط'];

const ADMIN_PERMISSION_KEYS = ['dashboard','fannis','orders','publishOrders','voiceReview','passwordRecovery','complaints','services','clients','topups','wallet','pricing','settings','content','support','regions','offers','notifications','clientsData','commerce','store','referrals','subscriptions','archive','clientWallet','storeOrders','pageVisits','fanniCardLedger'];
const ROLE_WRITE_SECTIONS = {
  'قراءة فقط': [],
  'مشرف': ['orders','complaints','support','offers'],
  'مشرف أول': ['fannis','orders','complaints','services','clients','topups','wallet','support','regions','offers','notifications','clientsData','commerce','subscriptions','archive','clientWallet','fanniCardLedger'],
  'مدير': ADMIN_PERMISSION_KEYS
};
function defaultAdminPermissions(role) {
  const writes = new Set(ROLE_WRITE_SECTIONS[role] || []);
  const reads = role === 'قراءة فقط'
    ? new Set(ADMIN_PERMISSION_KEYS)
    : new Set(role === 'مدير' || role === 'مشرف أول'
      ? ADMIN_PERMISSION_KEYS
      : ['dashboard','fannis','orders','voiceReview','passwordRecovery','complaints','services','clients','topups','wallet','pricing','content','support','regions','offers','notifications','clientsData','store','subscriptions']);
  const permissions = Object.fromEntries(ADMIN_PERMISSION_KEYS.map(key => [key, {
    read: reads.has(key) || writes.has(key),
    write: writes.has(key)
  }]));
  permissions.archive = { read: permissions.clients.read || permissions.fannis.read, write: permissions.clients.write || permissions.fannis.write };
  permissions.clientWallet = { ...permissions.wallet };
  permissions.storeOrders = { ...permissions.store };
  permissions.pageVisits = { ...permissions.dashboard };
  permissions.fanniCardLedger = { ...permissions.fannis };
  return permissions;
}

const PERMISSION_SECTIONS = {
  dashboard: [/^\/me$/, /^\/counts$/, /^\/mobile-panel$/, /^\/reports?(\/|$)/, /^\/stats?(\/|$)/],
  wallet: [/^\/wallet(\/|$)/, /^\/fannis\/[^/]+\/(set-balance|add-balance|deduct-balance)$/],
  clientWallet: [/^\/client-wallet(\/|$)/, /^\/clients\/[^/]+\/wallet\/(add-balance|deduct-balance|set-balance)$/],
  pageVisits: [/^\/page-visits(\/|$)/],
  storeOrders: [/^\/store\/orders(\/|$)/],
  fanniCardLedger: [/^\/fanni-card-ledger(\/|$)/],
  archive: [/^\/(?:clients|fannis)\/(?:archive|[^/]+\/(?:archive|restore|permanent-delete))(?:\/|$)/],
  fannis: [/^\/fannis(\/|$)/, /^\/fanni-profile-edits(\/|$)/, /^\/admin\/[^/]+\/(?:photo|identity\/(?:front|back))$/],
  publishOrders: [/^\/admin\/[^/]+\/publish$/],
  voiceReview: [/^\/[^/]+\/voice$/, /^\/admin\/[^/]+\/voice-reviewed$/],
  passwordRecovery: [/^\/password-recovery\/admin\/requests(\/|$)/, /^\/password-recovery\/admin\/support-passwords(\/|$)/, /^\/password-recovery\/admin\/force-password-change(\/|$)/],
  orders: [/^\/orders(\/|$)/],
  complaints: [/^\/complaints(\/|$)/],
  services: [/^\/services(\/|$)/],
  clients: [/^\/clients(\/|$)/, /^\/account-activity\/summary$/],
  topups: [/^\/topup-requests(\/|$)/],
  pricing: [/^\/pricing(\/|$)/],
  settings: [/^\/settings(\/|$)/, /^\/work-leads(\/|$)/, /^\/acquisition-comments(\/|$)/],
  content: [/^\/content(\/|$)/],
  support: [/^\/support(\/|$)/],
  regions: [/^\/regions(\/|$)/],
  offers: [/^\/offers(\/|$)/],
  notifications: [/^\/notifications(\/|$)/],
  clientsData: [/^\/client-accounts(\/|$)/],
  store: [/^\/store(\/|$)/],
  commerce: [/^\/commerce(\/|$)/],
  referrals: [/^\/admin\/(summary|list|settings|[^/]+)(\/|$)/],
  subscriptions: [/^\/(?:admin\/)?(?:plans|list|create|visits|[^/]+)(?:\/|$)/]
};

function isRootAdmin(user) {
  const configuredPhone = normalizePhone(String(process.env.ADMIN_PHONE || ''));
  return Boolean(user && user.role === 'admin' && configuredPhone &&
    normalizePhone(String(user.phone || '')) === configuredPhone);
}

function canAccessAdmin(user, req) {
  if (isRootAdmin(user)) return true;
  const role = user.adminRole || (user.role === 'admin' ? 'مشرف' : null);
  if (!ADMIN_ROLES.includes(role)) return false;

  const method = String(req.method || 'GET').toUpperCase();
  // Direct app-level admin endpoints may expose the full /api/admin prefix,
  // while router-mounted endpoints expose only their local path. Normalize both.
  const path = (String(req.path || '/').replace(/^\/api\/(?:admin|admins|auth\/admin)(?=\/|$)/, '') || '/');
  // لا يمكن تفويض إدارة الحسابات الإدارية أو سجل التدقيق لأي منصب فرعي.
  if (path.startsWith('/admin-users') || path === '/bootstrap' || path.startsWith('/audit-logs')) return false;

  let section = null;
  for (const [key, patterns] of Object.entries(PERMISSION_SECTIONS)) {
    if (patterns.some(pattern => pattern.test(path))) { section = key; break; }
  }
  // أي endpoint غير مصنّف يظل مغلقًا للمناصب الفرعية إلى أن تتم مراجعته.
  if (!section) return false;

  const defaults = defaultAdminPermissions(role);
  const stored = user.adminPermissions && typeof user.adminPermissions === 'object'
    ? user.adminPermissions : {};
  // Old releases saved a full permission matrix that accidentally replaced role defaults.
  // Only the new sparse override format may customize the defaults.
  const overrides = stored.__customOverrides === true ? stored : {};
  const grant = { ...defaults[section], ...(overrides[section] || {}) };
  const isRead = method === 'GET' || method === 'HEAD' || (method === 'POST' && /^\/reports?(\/|$)/.test(path));
  return isRead ? grant.read === true : grant.write === true;
}
function auth(requiredRole = null) {
  return async (req, res, next) => {
    try {
      const header = req.headers.authorization;
      if (!header || !header.startsWith('Bearer ')) return res.status(401).json({ message: 'غير مصرح - Token مفقود' });
      if (!process.env.JWT_SECRET) return res.status(503).json({ message: 'تسجيل الدخول غير متاح بسبب إعدادات الخادم' });
      const token = header.split(' ')[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const hasConMarker = decoded.client === 'sonaa-con' || decoded.aud === 'sonaa-con';
      const isConToken = hasConMarker && decoded.client === 'sonaa-con' &&
        decoded.aud === 'sonaa-con' && decoded.scope === 'admin';
      if (hasConMarker && !isConToken) return res.status(401).json({ message: 'Token غير صالح' });
      const requestPath = String(req.originalUrl || (String(req.baseUrl || '') + String(req.path || '')));
      const isConNotificationRoute = /^\/api\/notifications\/admin(?:\/|$)/.test(requestPath);
      // CON tokens are limited to admin APIs and the admin notification endpoints only.
      if (isConToken && requiredRole !== 'admin' && !isConNotificationRoute) {
        return res.status(401).json({ message: 'هذا الرمز مخصص لتطبيق الإدارة فقط' });
      }
      const user = await Fanni.findById(decoded.id);
      if (!user) return res.status(401).json({ message: 'المستخدم غير موجود' });
      if (user.archivedAt) {
        return res.status(403).json({ message: 'الحساب مؤرشف ولا يمكن استخدامه. تواصل مع الإدارة إذا كنت تعتقد أن ذلك حدث بالخطأ.', code: 'ACCOUNT_ARCHIVED' });
      }
      if (Number(decoded.tokenVersion || 0) !== Number(user.tokenVersion || 0)) return res.status(401).json({ message: 'انتهت صلاحية الجلسة بعد تغيير كلمة المرور. سجّل الدخول مرة أخرى.' });
      if ((decoded.mustChangePassword === true || user.mustChangePassword === true) && !/^\/api\/password-recovery\/change\/fanni(?:\?|$)/.test(String(req.originalUrl || ''))) {
        return res.status(403).json({ message: 'يجب تغيير كلمة المرور أولًا قبل استخدام الحساب.', mustChangePassword: true });
      }
      req.mustChangePassword = decoded.mustChangePassword === true || user.mustChangePassword === true;
      if (user.status === 'معلق' || user.status === 'مرفوض') return res.status(403).json({ message: 'حسابك معلق أو مرفوض' });

      if (requiredRole === 'admin') {
        if (user.role !== 'admin' && !ADMIN_ROLES.includes(user.adminRole)) {
          return res.status(403).json({ message: 'ليس لديك صلاحية دخول لوحة الإدارة' });
        }
        if (!canAccessAdmin(user, req)) return res.status(403).json({ message: 'هذا الإجراء خارج صلاحيات منصبك الإداري' });
      } else if (requiredRole && user.role !== requiredRole && !isRootAdmin(user)) {
        return res.status(403).json({ message: 'ليس لديك صلاحية' });
      }

      if (user.role === 'fanni') {
        const lastActivity = user.accountActivity?.lastActivityAt ? new Date(user.accountActivity.lastActivityAt).getTime() : 0;
        if (Date.now() - lastActivity > 5 * 60 * 1000) await recordAccountEvent(Fanni, user, req, 'activity').catch(() => {});
      }
      req.user = user;
      req.userId = user._id;
      next();
    } catch (e) {
      if (e.name === 'JsonWebTokenError') return res.status(401).json({ message: 'Token غير صالح' });
      if (e.name === 'TokenExpiredError') return res.status(401).json({ message: 'انتهت صلاحية الجلسة' });
      next(e);
    }
  };
}

module.exports = { auth, canAccessAdmin, isRootAdmin, PERMISSION_SECTIONS, defaultAdminPermissions, ADMIN_PERMISSION_KEYS };
