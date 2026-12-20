
'use strict';

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

const connectDB = require('./config/db');
const AdminConfig = require('./models/AdminConfig');
const { getMaintenanceStatus, resetMaintenanceCache } = require('./utils/maintenanceCache');
const jwt = require('jsonwebtoken');
const Fanni = require('./models/Fanni');
const { normalizePhone } = require('./utils/phone');

const MAINTENANCE_BYPASS_PHONES = ['01152822262', '01152822263'];
// A changed allowlist is deployed with a fresh process; explicitly invalidate
// the maintenance cache so the process never carries a stale maintenance state.
resetMaintenanceCache();
const orderRouter = require('./routes/order');
const fanniRouter = require('./routes/fanni');
const adminRouter = require('./routes/admin');
const storeRouter = require('./routes/store');
const subscriptionsRouter = require('./routes/subscriptions');
const publicRouter = require('./routes/public');
const clientRouter = require('./routes/client');
const referralsRouter = require('./routes/referrals');
const complaintRouter = require('./routes/Complaint');
const notificationsRouter = require('./routes/notifications');
const supportRouter = require('./routes/support');
const passwordRecoveryRouter = require('./routes/passwordRecovery');
const pageVisitsRouter = require('./routes/pageVisits');
const { auth } = require('./middleware/auth');
const errorHandler = require('./middleware/error');
const { retryPendingNotificationDeliveries } = require('./utils/notifications');
const { runSubscriptionReminders } = require('./services/subscriptionReminders');
const { migrateAll: migrateSubscriptionCollections } = require('../scripts/migrate-subscription-models');

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Redirect retired Hamzawy page hosts to the current public domain.
// Preserve paths and query strings so old shared and notification links remain useful.
const LEGACY_HAMZAWY_HOSTS = new Set([
  'hamzawy-sat.vercel.app',
  'hamzawy-backend-v2-production.up.railway.app'
]);
const HAMZAWY_NEW_ORIGIN = 'https://hamzawy-backend-v2.vercel.app';
app.use((req, res, next) => {
  const requestHost = String(req.headers.host || '').split(':')[0].toLowerCase();
  const isPageRequest = req.method === 'GET' || req.method === 'HEAD';
  const isApiRequest = req.path === '/api' || req.path.startsWith('/api/');
  const isHealthCheck = req.path === '/health';

  if (LEGACY_HAMZAWY_HOSTS.has(requestHost) && isPageRequest && !isApiRequest && !isHealthCheck) {
    return res.redirect(307, `${HAMZAWY_NEW_ORIGIN}${req.originalUrl}`);
  }
  return next();
});

// Retire the legacy Sonaa website hostname without interrupting the API
// consumed by the SATVIEW website and apps. This runs before static files
// and page routes, so every non-API URL on the retired hostname returns 404.
const RETIRED_SONAA_HOST = 'sonaa-backend-v2.vercel.app';
app.use((req, res, next) => {
  const requestHost = String(req.headers.host || '').split(':')[0].toLowerCase();
  const isApiRequest = req.path === '/api' || req.path.startsWith('/api/');
  const isHealthCheck = req.path === '/health';

  if (requestHost === RETIRED_SONAA_HOST && !isApiRequest && !isHealthCheck) {
    return res.status(404).type('html')
      .send(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#ffffff">
  <title>موقع ساتڤيو القديم</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f5f7fb;color:#172033;font-family:Tahoma,Arial,sans-serif;text-align:center}
    main{width:min(100%,520px);padding:36px 24px;background:#fff;border:1px solid #e5eaf2;border-radius:20px;box-shadow:0 12px 36px #17203312}
    h1{margin:0 0 14px;font-size:24px;line-height:1.7}
    p{margin:0 0 24px;color:#536176;font-size:16px;line-height:2}
    a{display:inline-block;padding:13px 22px;border-radius:12px;background:#087fbd;color:#fff;text-decoration:none;font-weight:700}
    a:focus-visible{outline:3px solid #172033;outline-offset:3px}
  </style>
</head>
<body>
  <main>
    <h1>هذا الموقع القديم لم يعد يعمل.</h1>
    <p>برجاء زيارة موقع ساتڤيو من خلال الرابط التالي:</p>
    <a href="https://hamzawy-backend-v2.vercel.app/">زيارة موقع ساتڤيو</a>
  </main>
</body>
</html>`);
  }

  return next();
});

// Validate configured browser origins once, then use the same allowlist for CORS and CSP.
const configuredOrigins = String(process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(origin => {
    try {
      const parsed = new URL(origin);
      return ['http:', 'https:'].includes(parsed.protocol) && parsed.origin === origin;
    } catch (_) {
      return false;
    }
  });

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      mediaSrc: ["'self'", 'blob:', 'data:'],
      connectSrc: ["'self'", 'https://hamzawy-backend-v2.vercel.app', ...configuredOrigins],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

// Stage a stricter CSP in report-only mode first. Keep the enforced policy
// unchanged while real traffic identifies inline scripts and event handlers.
const cspReportLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false
});
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy-Report-Only', [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: data:",
    "connect-src 'self' https://hamzawy-backend-v2.vercel.app " + configuredOrigins.join(' '),
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    "report-uri /api/csp-report"
  ].join('; '));
  next();
});

// Receive CSP reports before the database middleware; log only the directive
// and page path, never the full report URL or potentially sensitive data.
app.post('/api/csp-report', cspReportLimiter,
  express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '32kb' }),
  (req, res) => {
    const body = req.body && (req.body['csp-report'] || req.body);
    if (body && typeof body === 'object') {
      const directive = String(body['violated-directive'] || body.effectiveDirective || '').slice(0, 120);
      let page = '/';
      try { page = new URL(String(body['document-uri'] || body.documentURL || '')).pathname.slice(0, 200) || '/'; } catch (_) {}
      if (directive) console.warn('[CSP report-only]', directive, page);
    }
    return res.status(204).end();
  });

// Restrict browser access to explicitly configured origins. Requests without
// an Origin header (for example native apps/server-to-server calls) remain valid.
const allowedOrigins = new Set([
  ...configuredOrigins,
  'https://hamzawy-backend-v2.vercel.app',
  ...(process.env.NODE_ENV === 'production'
    ? []
    : ['http://localhost:3000', 'http://localhost:5173'])
]);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Recovery-Token'],
  optionsSuccessStatus: 204
}));

// Apply the registration upload limit before express.raw reads up to 15 MB
// into memory. Keep enough attempts for the three required images and retries.
const registrationMediaUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'تم تجاوز عدد محاولات رفع الصور. انتظر قليلًا ثم حاول مرة أخرى.' }
});
app.use('/api/fanni/registration-media', registrationMediaUploadLimiter);

// Limit admin store image uploads before express.raw allocates up to 5 MB per request.
const adminStoreMediaUploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'تم تجاوز عدد محاولات رفع صور المتجر. حاول مرة أخرى بعد 15 دقيقة.' }
});
app.use('/api/admin/store/media', adminStoreMediaUploadLimiter);

// Parse image uploads as raw bytes before the JSON parser; both endpoints validate signatures.
app.use('/api/admin/store/media', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }));
app.use('/api/fanni/registration-media', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '15mb' }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Production must serve only the frontend artifact generated by the explicit
// Railway build step. Never silently fall back to stale source or repository files.
const frontendPath = path.resolve(__dirname, '..', 'frontend-dist');
if (!fs.existsSync(frontendPath) || !fs.statSync(frontendPath).isDirectory()) {
  throw new Error('Built frontend artifact not found: frontend-dist. Run "npm run build" before starting the server.');
}
if (!fs.existsSync(path.join(frontendPath, 'index.html'))) {
  throw new Error('Built frontend artifact is incomplete: frontend-dist/index.html is missing.');
}

// Express static intentionally ignores dotfiles; serve the verified Android association explicitly.
app.get('/.well-known/assetlinks.json', (req, res) => {
  const assetLinksPath = path.join(frontendPath, '.well-known', 'assetlinks.json');
  if (!fs.existsSync(assetLinksPath) || !fs.statSync(assetLinksPath).isFile()) {
    return res.sendStatus(404);
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.type('application/json').sendFile(assetLinksPath);
});

// Serve repository frontend files from an explicit absolute path.
// Keep the admin HTML page out of all public static paths.
// The private route is enabled only when a valid path is configured.
const adminPanelPath = String(process.env.ADMIN_PANEL_PATH || '').trim();
const isValidAdminPanelPath = /^\/[A-Za-z0-9_-]{24,120}$/.test(adminPanelPath);
app.use((req, res, next) => {
  const normalizedPath = req.path.toLowerCase().replace(/\/+$/, '') || '/';
  const isPublicAdminPage = ['/admin', '/admin.html', '/frontend/admin.html'].includes(normalizedPath);
  if (isPublicAdminPage) return res.sendStatus(404);
  if (isValidAdminPanelPath && req.path === adminPanelPath) return sendHtml(res, 'admin.html');
  return next();
});

// اختبار قاعدة البيانات فعليًا، وليس الاكتفاء بحالة الاتصال.
async function checkDatabase(req, res) {
  try {
    await connectDB();

    if (!mongoose.connection.db) {
      throw new Error('MongoDB connection is not ready');
    }

    await mongoose.connection.db.admin().ping();

    return res.status(200).json({
      ok: true,
      service: 'sonaa-backend-v2',
      database: 'connected',
      time: new Date().toISOString()
    });
  } catch (err) {
    console.error('Database health check failed:', err.message);

    if (!res.headersSent) {
      return res.status(503).json({
        ok: false,
        service: 'sonaa-backend-v2',
        database: 'disconnected',
        message: 'قاعدة البيانات غير متاحة حاليًا',
        code: 'DATABASE_UNAVAILABLE',
        time: new Date().toISOString()
      });
    }
  }
}

app.get('/health', checkDatabase);
app.get('/api/health', checkDatabase);

let subscriptionCollectionsMigrationPromise = null;
async function ensureSubscriptionCollectionsMigrated() {
  if (!subscriptionCollectionsMigrationPromise) {
    subscriptionCollectionsMigrationPromise = migrateSubscriptionCollections().catch(error => {
      subscriptionCollectionsMigrationPromise = null;
      throw error;
    });
  }
  return subscriptionCollectionsMigrationPromise;
}

// Vercel Cron sends Authorization: Bearer <CRON_SECRET>. Keep these routes
// before the general /api database/maintenance middleware and compare secrets
// in constant time. Without a configured secret, cron execution is disabled.
function isAuthorizedCronRequest(req) {
  const expected = String(process.env.CRON_SECRET || '');
  const authorization = String(req.headers.authorization || '');
  const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!expected || !supplied) return false;
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length &&
    require('crypto').timingSafeEqual(expectedBuffer, suppliedBuffer);
}

let notificationCronInFlight = null;
let subscriptionCronInFlight = null;

async function executeNotificationRetryJob() {
  if (notificationCronInFlight) return notificationCronInFlight;
  notificationCronInFlight = (async () => {
    await connectDB();
    return retryPendingNotificationDeliveries(25);
  })();
  try { return await notificationCronInFlight; }
  finally { notificationCronInFlight = null; }
}

async function executeSubscriptionReminderJob() {
  if (subscriptionCronInFlight) return subscriptionCronInFlight;
  subscriptionCronInFlight = (async () => {
    await connectDB();
    await ensureSubscriptionCollectionsMigrated();
    return runSubscriptionReminders();
  })();
  try { return await subscriptionCronInFlight; }
  finally { subscriptionCronInFlight = null; }
}

function registerProtectedCronEndpoint(pathname, jobName, executeJob) {
  app.get(pathname, async (req, res) => {
    if (!process.env.CRON_SECRET) {
      return res.status(503).json({ ok: false, code: 'CRON_SECRET_NOT_CONFIGURED' });
    }
    if (!isAuthorizedCronRequest(req)) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED' });
    }
    try {
      const result = await executeJob();
      return res.status(200).json({ ok: true, job: jobName, result: result ?? null });
    } catch (error) {
      console.error(jobName + ' cron failed:', error.message);
      return res.status(500).json({ ok: false, job: jobName, code: 'CRON_JOB_FAILED' });
    }
  });
}

registerProtectedCronEndpoint('/api/internal/cron/notifications', 'notification-retries', executeNotificationRetryJob);
registerProtectedCronEndpoint('/api/internal/cron/subscription-reminders', 'subscription-reminders', executeSubscriptionReminderJob);

// تأمين المسارات التي تعتمد على قاعدة البيانات.
async function ensureDatabase(req, res, next) {
  try {
    // فحص الصحة له معالج مستقل.
    // قائمة الخدمات ثابتة ولا تحتاج اتصال MongoDB.
    
if (req.path === '/health') {

      return next();
    }

    await connectDB();

    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB is not connected');
    }

    // Copy legacy subscription records before any API route reads the new collections.
    // The migration is idempotent and leaves the original collection untouched.
    await ensureSubscriptionCollectionsMigrated();

    // Maintenance mode blocks customer/technician APIs while keeping admin access
    // and public configuration/service lists available to display the notice.
    const maintenanceExempt = ['/health', '/content', '/services', '/areas'];
    const isAdminPath = req.path.startsWith('/admin') ||
      req.path.startsWith('/admins') || req.path.startsWith('/auth/admin');

    if (!isAdminPath && !maintenanceExempt.includes(req.path)) {
      const maintenance = await getMaintenanceStatus(AdminConfig);
      if (maintenance.isOn) {
        // Keep the requested phone lookup order, but never trust a caller-supplied
        // query/header/body phone for an already authenticated API request.
        const phone = req.user?.phone || req.body?.phone || req.query?.phone || req.headers['x-test-phone'];
        const claimedPhone = normalizePhone(String(phone || ''));
        const loginPaths = [
          '/fanni/login', '/fannis/login', '/technician/login', '/technicians/login',
          '/client/login', '/clients/login'
        ];
        const isLoginRequest = loginPaths.includes(req.path);

        // Auth middleware is mounted inside the routers, after this global gate.
        // Verify the Bearer token here only while maintenance is active, so an
        // authenticated allowlisted account can continue without trusting a spoofed phone.
        let authenticatedPhone = req.user?.phone || null;
        const authorization = String(req.headers.authorization || '');
        if (!authenticatedPhone && authorization.startsWith('Bearer ') && process.env.JWT_SECRET) {
          try {
            const decoded = jwt.verify(authorization.slice(7), process.env.JWT_SECRET);
            const account = await Fanni.findById(decoded.id)
              .select('phone tokenVersion status')
              .lean();
            if (account &&
                Number(decoded.tokenVersion || 0) === Number(account.tokenVersion || 0) &&
                !['معلق', 'مرفوض'].includes(account.status)) {
              authenticatedPhone = account.phone;
            }
          } catch (_) {
            // Invalid/expired tokens do not grant a maintenance bypass.
          }
        }

        const isAllowlistedLogin = isLoginRequest &&
          MAINTENANCE_BYPASS_PHONES.includes(claimedPhone);
        const isAllowlistedSession = MAINTENANCE_BYPASS_PHONES.includes(
          normalizePhone(String(authenticatedPhone || ''))
        );

        if (!isAllowlistedLogin && !isAllowlistedSession) {
          return res.status(503).json({
            message: maintenance.message,
            code: 'MAINTENANCE_MODE',
            maintenance: true
          });
        }
      }
    }

    return next();
  } catch (err) {
    console.error('MongoDB connection failed:', err.message);

    if (!res.headersSent) {
      return res.status(503).json({
        ok: false,
        service: 'sonaa-backend-v2',
        database: 'disconnected',
        message: 'قاعدة البيانات غير متاحة حاليًا',
        code: 'DATABASE_UNAVAILABLE',
        time: new Date().toISOString()
      });
    }
  }
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'test' ? 100 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: 'محاولات تسجيل الدخول كثيرة، حاول مرة أخرى بعد قليل'
  }
});

const fanniRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: async () => {
    try {
      const config = await AdminConfig.findOne({ key: 'main' })
        .select('settings.maxFanniSignupAttempts')
        .lean();
      const configured = Number(config?.settings?.maxFanniSignupAttempts);
      return Number.isInteger(configured) && configured >= 1 && configured <= 100 ? configured : 5;
    } catch (_) { return 5; }
  },
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'تم تجاوز الحد المسموح لمحاولات تسجيل الفني. حاول مرة أخرى بعد 15 دقيقة.' }
});

const loginPaths = [
  '/api/fanni/login',
  '/api/fannis/login',
  '/api/technician/login',
  '/api/technicians/login',
  '/api/client/login',
  '/api/client/register',
  '/api/admin/login',
  '/api/admins/login',
  '/api/auth/admin/login'
];

app.use(loginPaths, loginLimiter);


// جميع مسارات API التي تعتمد على قاعدة البيانات تمر عبر هذا الوسيط.
app.use('/api', ensureDatabase);

app.use('/api/page-visits', pageVisitsRouter);

app.use(['/api/fanni/register', '/api/fannis/register', '/api/technician/register', '/api/technicians/register'], fanniRegistrationLimiter);

app.use('/api', publicRouter);
app.use('/api/client', clientRouter);
app.use('/api/referrals', referralsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/support', supportRouter);
app.use('/api/password-recovery', passwordRecoveryRouter);

// Public complaint submission/tracking uses order code + name, so limit attempts
// to reduce guessing and spam. This is defense-in-depth, not identity proof.
const complaintLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'محاولات كثيرة. حاول مرة أخرى بعد قليل.' }
});
app.use('/api/complaints', complaintLimiter, complaintRouter);
app.use('/api/orders', orderRouter);

// التوافق مع المسارات القديمة لواجهة العميل.
app.use('/api/client/orders', orderRouter);
app.use('/api/client/order', orderRouter);
app.use('/api/order', orderRouter);
app.use('/api/orders/client', orderRouter);
app.use('/api/orders/sn', orderRouter);

app.use('/api/fanni', fanniRouter);
app.use('/api/fannis', fanniRouter);
app.use('/api/technician', fanniRouter);
app.use('/api/technicians', fanniRouter);

// مسار عروض الفني.
app.use('/api/fanni/orders', orderRouter);

app.use('/api/store', storeRouter);
app.use('/api/subscriptions', subscriptionsRouter);

app.use('/api/admin', adminRouter);
app.use('/api/admins', adminRouter);
app.use('/api/auth/admin', adminRouter);


app.use('/api', (req, res) => {
  return res.status(404).json({
    message: 'مسار API غير موجود',
    path: req.originalUrl
  });
});

// Keep the old customer URL working while consolidating the public URL without .html.
// Register before express.static so the physical customers.html file cannot bypass the redirect.
app.get('/customers.html', (req, res) => {
  const query = req.url.slice('/customers.html'.length);
  return res.redirect(301, '/customers' + query);
});

// All API routers and the API 404 handler are registered above.
// Keep every static-file middleware below them so /api/* can never be
// answered by a frontend file with the same path.
app.use('/frontend', (req, res, next) => {
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
}, express.static(frontendPath, {
  index: false,
  dotfiles: 'ignore'
}));

// Serve the current local SATVIEW download page for both public URL variants.
// Keep /download.html on this domain; never send visitors to the retired GitHub Pages copy.
app.get('/download.html', (req, res) => {
  return res.sendFile(path.join(frontendPath, 'download.html'));
});

app.use(express.static(frontendPath, {
  index: false,
  dotfiles: 'ignore'
}));

// Serve official Sonaa brand assets from the repository public folder.
app.use('/images', express.static(path.join(__dirname, '..', 'public', 'images'), {
  dotfiles: 'ignore',
  fallthrough: false,
  immutable: true,
  maxAge: '7d'
}));

function sendHtml(res, filename) {
  const candidates = [
    path.join(frontendPath, filename)
  ];

  const file = candidates.find(
    p => fs.existsSync(p) && fs.statSync(p).isFile()
  );

  if (!file) {
    return res.status(404).send(`الصفحة ${filename} غير موجودة`);
  }

  return res.sendFile(file);
}

// Serve download and official social links on the same public domain.
app.get(['/download', '/download.html'], (req, res) => sendHtml(res, 'download.html'));
app.get(['/links', '/links/'], (req, res) => sendHtml(res, 'links.html'));
app.get('/links.html', (req, res) => res.redirect(301, '/links'));

app.get('/', (req, res) => sendHtml(res, 'index.html'));
app.get('/client', (req, res) => sendHtml(res, 'client.html'));
app.get('/customers', (req, res) => sendHtml(res, 'customers.html'));
app.get(['/support', '/support/'], (req, res) => sendHtml(res, 'support.html'));
app.get('/fanni', (req, res) => sendHtml(res, 'fanni.html'));
app.get('/technicians', (req, res) => sendHtml(res, 'technicians.html'));
app.get('/admin', (req, res) => sendHtml(res, 'admin.html'));

app.use(errorHandler);

module.exports = app;

// Keep the original long-running Railway worker cadence. The same job
// functions are also invoked on-demand by the protected Vercel Cron endpoints.
async function runNotificationRetries() {
  try {
    await executeNotificationRetryJob();
  } catch (error) {
    console.error('Notification retry worker failed:', error.message);
  }
}

async function runSubscriptionReminderJob() {
  try {
    await executeSubscriptionReminderJob();
  } catch (error) {
    console.error('Subscription reminder worker failed:', error.message);
  }
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;

  app.listen(PORT, () => {
    console.log(`Sunaa server listening on port ${PORT}`);
    void runNotificationRetries();
    const notificationRetryTimer = setInterval(() => { void runNotificationRetries(); }, 30000);
    if (typeof notificationRetryTimer.unref === 'function') notificationRetryTimer.unref();
    void runSubscriptionReminderJob();
    const subscriptionReminderTimer = setInterval(() => { void runSubscriptionReminderJob(); }, 6 * 60 * 60 * 1000);
    if (typeof subscriptionReminderTimer.unref === 'function') subscriptionReminderTimer.unref();
  });
}
