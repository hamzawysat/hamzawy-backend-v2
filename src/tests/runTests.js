'use strict';

// Isolated integration/security suite. Never points at production MongoDB.
process.env.NODE_ENV = 'test';
process.env.ALLOWED_ORIGINS = 'https://www.hamzawy-sat.dynv6.net,http://localhost:3000';
process.env.JWT_SECRET = 'sonaa-test-only-secret-change-me';
process.env.ADMIN_PHONE = '01012345678';
process.env.CARD_LEDGER_SECRET = 'test-only-card-ledger-secret-at-least-32-chars';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const errorHandler = require('../middleware/error');
const { canAccessAdmin, isRootAdmin, defaultAdminPermissions, ADMIN_PERMISSION_KEYS } = require('../middleware/auth');

async function run() {
  let mongo;
  let mongoose;
  let app;
  let passed = 0;
  const failures = [];
  let clientToken;
  let secondClientToken;
  let clientId;
  let supportCaseId;
  let orderSN;
  let orderClientToken;
  let adminToken;

  async function test(name, fn) {
    try {
      await fn();
      passed += 1;
      console.log('✓ ' + name);
    } catch (error) {
      failures.push({ name, error });
      console.error('✗ ' + name + ': ' + (error?.message || error));
    }
  }

  try {
    await test('admin granular permissions expose archive, client wallet, store orders, page visits and technician card ledger', async () => {
      const expected = ['archive','clientWallet','storeOrders','pageVisits','fanniCardLedger'];
      for (const key of expected) assert.ok(ADMIN_PERMISSION_KEYS.includes(key), key + ' must be part of the backend permission registry');
      const user = {
        role: 'fanni', adminRole: 'مشرف', phone: '01099990000',
        adminPermissions: { __customOverrides: true,
          archive: { read: true, write: true },
          clientWallet: { read: true, write: true },
          storeOrders: { read: true, write: true },
          pageVisits: { read: true, write: true },
          fanniCardLedger: { read: true, write: true }
        }
      };
      const routes = [
        ['/clients/archive','archive'],
        ['/client-wallet/accounts','clientWallet'],
        ['/store/orders','storeOrders'],
        ['/page-visits','pageVisits'],
        ['/fanni-card-ledger','fanniCardLedger']
      ];
      for (const [path, key] of routes) {
        assert.equal(canAccessAdmin(user, { method: 'GET', path }), true, key + ' read permission must authorize its endpoint');
      }
      assert.equal(canAccessAdmin(user, { method: 'POST', path: '/client-wallet/topup-requests/123/approve' }), true,
        'client wallet execution permission must authorize customer wallet approvals');
      const denied = { ...user, adminPermissions: { __customOverrides: true, pageVisits: { read: false, write: false } } };
      assert.equal(canAccessAdmin(denied, { method: 'GET', path: '/page-visits' }), false,
        'ungranted page visits access must remain denied');
      const core = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-core.js'), 'utf8');
      const people = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-people.js'), 'utf8');
      for (const key of expected) {
        assert.ok(core.includes("'" + key + "'"), key + ' must be mapped in the admin UI');
        assert.ok(people.includes("'" + key + "'"), key + ' must be selectable in the admin permissions panel');
      }
      assert.ok(core.includes("if(tab==='pageVisits')return 'pageVisits'"), 'page visit tab must use its dedicated permission key');
      const seniorDefaults = defaultAdminPermissions('مشرف أول');
      for (const key of ['archive','clientWallet','fanniCardLedger','subscriptions']) assert.equal(seniorDefaults[key].write, true, key + ' must preserve senior-manager write access');
      assert.equal(seniorDefaults.storeOrders.read, true);
      assert.equal(seniorDefaults.storeOrders.write, false, 'store orders must not gain write access beyond the existing store role default');
    });

    mongo = await MongoMemoryReplSet.create({
      binary: { version: '7.0.14' },
      replSet: { count: 1, name: 'rs0', storageEngine: 'wiredTiger' }
    });
    process.env.MONGO_URI = mongo.getUri('sonaa_test');
    app = require('../server');
    mongoose = require('mongoose');
    await mongoose.connect(process.env.MONGO_URI);
    const topology = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName, 'integration tests must connect to a MongoDB replica-set member so transactions are supported');
    // Keep integration tests deterministic even when the model default enables maintenance.
    const AdminConfigForTests = require('../models/AdminConfig');
    const { resetMaintenanceCache } = require('../utils/maintenanceCache');
    await AdminConfigForTests.findOneAndUpdate(
      { key: 'main' },
      { $set: { 'settings.maintenance': false } },
      { upsert: true, setDefaultsOnInsert: true }
    );
    resetMaintenanceCache();

    await test('subscription types use separate MongoDB collections and legacy migration is lossless and repeatable', async () => {
      const LegacySubscription = require('../models/UnifiedSubscription');
      const Maintenance = require('../models/MaintenanceSubscription');
      const Local = require('../models/LocalSubscription');
      const Entertainment = require('../models/EntertainmentSubscription');
      const repository = require('../models/subscriptionRepository');
      const { migrateAll } = require('../../scripts/migrate-subscription-models');
      assert.notEqual(Maintenance.collection.collectionName, Local.collection.collectionName);
      assert.notEqual(Maintenance.collection.collectionName, Entertainment.collection.collectionName);
      assert.notEqual(Local.collection.collectionName, Entertainment.collection.collectionName);

      const client = new mongoose.Types.ObjectId();
      const now = new Date();
      const common = {
        client, clientName: 'عميل ترحيل اختباري', clientPhone: '01000000000',
        amount: 120, durationDays: 30, startsAt: now, endsAt: new Date(now.getTime() + 30 * 86400000),
        status: 'active'
      };
      const legacy = await LegacySubscription.create([
        { ...common, type: 'maintenance', code: 'MIG-M-' + Date.now(), dishSize: '100', receiverType: 'HD', visitsIncluded: 2 },
        { ...common, type: 'air_network', code: 'MIG-L-' + Date.now(), networkName: 'LocalNet', activationCode: 'LOCAL-123', deviceType: 'router' },
        { ...common, type: 'iptv', code: 'MIG-E-' + Date.now(), deviceType: 'TV', portalUrl: 'https://example.test', iptvUsernameEncrypted: 'encrypted-user', iptvPasswordEncrypted: 'encrypted-pass', allowedDevices: 3 }
      ]);
      const migrationResult = await migrateAll();
      assert.equal(migrationResult.skipped, false);
      for (const source of legacy) {
        const Target = repository.modelForType(source.type);
        const moved = await Target.collection.findOne({ _id: source._id });
        assert.ok(moved, source.type + ' record must exist in its dedicated collection');
        assert.equal(moved.code, source.code);
        assert.equal(String(moved.client), String(client));
        assert.equal(moved.amount, source.amount);
        assert.equal(moved.status, source.status);
        assert.ok(moved.__legacyMigrationHash, 'target record must carry a verified source fingerprint');
      }
      const maintenance = await Maintenance.collection.findOne({ _id: legacy[0]._id });
      const local = await Local.collection.findOne({ _id: legacy[1]._id });
      const entertainment = await Entertainment.collection.findOne({ _id: legacy[2]._id });
      assert.equal(maintenance.maintenanceDetails.dishSize, '100');
      assert.equal(local.localDetails.activationCode, 'LOCAL-123');
      assert.equal(entertainment.entertainmentDetails.usernameEncrypted, 'encrypted-user');
      assert.equal(entertainment.iptvPasswordEncrypted, 'encrypted-pass');
      const repeatedMigration = await migrateAll();
      assert.equal(repeatedMigration.skipped, true, 'completed migration must be skipped safely on restart');
      assert.equal(await Maintenance.countDocuments({ _id: legacy[0]._id }), 1, 'rerunning migration must not duplicate records');
      assert.equal(await LegacySubscription.countDocuments({ _id: { $in: legacy.map(item => item._id) } }), 3, 'legacy records must remain intact after migration');
      const all = await repository.findSubscriptions({ client }, { sort: { createdAt: 1 } });
      assert.equal(all.length, 3, 'repository must read across all dedicated collections');
      assert.ok(await repository.findSubscriptionById(legacy[1]._id));
    });

    await test('subscription credential encryption uses HKDF v2 and preserves legacy ciphertext reads', async () => {
      const crypto = require('node:crypto');
      const { encrypt, decrypt } = require('../utils/subscriptionCrypto');
      const originalSecret = process.env.JWT_SECRET;
      try {
        process.env.JWT_SECRET = 'subscription-crypto-fake-secret-for-tests-only';
        const plaintext = 'fake-user-name|fake-password';
        const encrypted = encrypt(plaintext);
        assert.equal(encrypted.split('.')[0], 'v2');
        assert.equal(decrypt(encrypted), plaintext);
        process.env.JWT_SECRET = 'different-fake-secret-for-tests-only';
        assert.throws(() => decrypt(encrypted));
        process.env.JWT_SECRET = 'subscription-crypto-fake-secret-for-tests-only';
        const legacyKey = crypto.createHash('sha256').update('hamzawy-sat:subscription-credentials:v1:' + process.env.JWT_SECRET, 'utf8').digest();
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv);
        const legacyBody = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
        const legacy = [iv.toString('base64'), cipher.getAuthTag().toString('base64'), legacyBody.toString('base64')].join('.');
        assert.equal(decrypt(legacy), plaintext);
      } finally {
        process.env.JWT_SECRET = originalSecret;
      }
    });

    await test('global phone identity blocks duplicate and cross-role concurrent account reservations', async () => {
      const PhoneIdentity = require('../models/PhoneIdentity');
      await PhoneIdentity.init();
      const phone = '01077776666';
      const attempts = await Promise.allSettled([
        PhoneIdentity.create({ phone, ownerRole: 'client', ownerId: new mongoose.Types.ObjectId() }),
        PhoneIdentity.create({ phone, ownerRole: 'fanni', ownerId: new mongoose.Types.ObjectId() })
      ]);
      assert.equal(attempts.filter(item => item.status === 'fulfilled').length, 1);
      assert.equal(attempts.filter(item => item.status === 'rejected' && item.reason?.code === 11000).length, 1);
      assert.equal(await PhoneIdentity.countDocuments({ phone }), 1);
      const clientRoute = fs.readFileSync(path.join(__dirname, '../routes/client.js'), 'utf8');
      const fanniRoute = fs.readFileSync(path.join(__dirname, '../routes/fanni.js'), 'utf8');
      assert.match(clientRoute, /PhoneIdentity\.create\(\[\{ phone, ownerRole: 'client', ownerId: clientId \}\], \{ session \}\)/);
      assert.match(fanniRoute, /PhoneIdentity\.create\(\[\{ phone, ownerRole: 'fanni', ownerId: fanniId \}\], \{ session \}\)/);
      assert.match(clientRoute, /Fanni\.findOne\(\{ phone, role: 'fanni' \}\)[\s\S]*?\.session\(session\)/);
      assert.match(fanniRoute, /Client\.findOne\(\{ phone \}\)[\s\S]*?\.session\(session\)/);
    });

    await test('technician inbox returns every unread notification for login replay', async () => {
      const notificationsRoute = fs.readFileSync(path.join(__dirname, '../routes/notifications.js'), 'utf8');
      assert.match(notificationsRoute, /readAt: null/);
      assert.match(notificationsRoute, /unreadNotifications/);
      assert.match(notificationsRoute, /recentReadNotifications/);
      assert.match(notificationsRoute, /unreadCount = unreadNotifications\.length/);
    });

    await test('technician image resubmission is scoped to the requested private image and re-enters review', async () => {
      const fanniRoute = fs.readFileSync(path.join(__dirname, '../routes/fanni.js'), 'utf8');
      const adminProfiles = fs.readFileSync(path.join(__dirname, '../routes/admin/fanniProfiles.js'), 'utf8');
      const model = fs.readFileSync(path.join(__dirname, '../models/Fanni.js'), 'utf8');
      const adminUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/technicians-actions.js'), 'utf8');
      assert.ok(model.includes("identityReviewImage:"));
      assert.ok(model.includes("identityReviewFields:"));
      assert.ok(model.includes("identityReviewImages:"));
      assert.ok(adminProfiles.includes("fanni.identityReviewFields = fields"));
      assert.ok(adminProfiles.includes("fanni.identityReviewImages = images"));
      assert.ok(adminUi.includes("data-review-image"));
      assert.ok(adminUi.includes("data-review-field"));
      assert.ok(adminUi.includes("fanni-review-reason"));
      assert.ok(adminProfiles.includes("identityReviewFields: item.identityReviewFields || []"));
      assert.ok(adminProfiles.includes("identityReviewImages: item.identityReviewImages || []"));
      assert.ok(fanniRoute.includes("router.patch('/me/review-resubmission'"));
      assert.ok(fanniRoute.includes("requiredFields = Array.isArray(fanni.identityReviewFields)"));
      assert.ok(fanniRoute.includes("requestedImages = Array.isArray(fanni.identityReviewImages)"));
      assert.ok(fanniRoute.includes("fanni.identityReviewStatus = 'pending'"));
      assert.ok(fanniRoute.includes("fanni.identityReviewFields = []"));
      assert.ok(fanniRoute.includes("fanni.identityReviewImages = []"));
      assert.ok(fanniRoute.includes("notifyAdmins({"));
    });

    await test('admin direct notifications use the durable push delivery pipeline for individual and group audiences', async () => {
      const operations = fs.readFileSync(path.join(__dirname, '../routes/admin/operations.js'), 'utf8');
      const notificationUtils = fs.readFileSync(path.join(__dirname, '../utils/notifications.js'), 'utf8');
      assert.ok(operations.includes("const { createNotification } = require('../../utils/notifications')"));
      assert.ok(operations.includes("createNotification({ campaignId, recipientRole: value.recipientRole"));
      assert.ok(operations.includes("for (let start = 0; start < recipients.length; start += 20)"));
      assert.ok(operations.includes("deliveryResults.filter(Boolean).length"));
      assert.ok(!operations.includes("Notification.insertMany(docs"));
      assert.ok(notificationUtils.includes("campaignId = null"));
      assert.ok(notificationUtils.includes("...(campaignId ? { campaignId: String(campaignId).slice(0, 100) } : {})"));
      assert.ok(notificationUtils.includes("sendPushNotification({ recipientRole, recipientId, title, message, type, link: payload.link"));
    });

    await test('one-reply notifications are wired across admin and browser client/technician surfaces', async () => {
      const notificationModel = fs.readFileSync(path.join(__dirname, '../models/Notification.js'), 'utf8');
      const notificationRoute = fs.readFileSync(path.join(__dirname, '../routes/notifications.js'), 'utf8');
      const operations = fs.readFileSync(path.join(__dirname, '../routes/admin/operations.js'), 'utf8');
      const notificationUtils = fs.readFileSync(path.join(__dirname, '../utils/notifications.js'), 'utf8');
      const adminUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/support-notifications.js'), 'utf8');
      const adminActions = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/support-actions.js'), 'utf8');
      const clientWeb = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-account.js'), 'utf8');
      const fanniWeb = fs.readFileSync(path.join(__dirname, '../../frontend/js/fanni-notifications.js'), 'utf8');
      assert.match(notificationModel, /replyEnabled: \{ type: Boolean, default: false/);
      assert.match(notificationRoute, /recipientRole: role, recipientId: owner\(req, role\)[\s\S]*?replyEnabled: true[\s\S]*?'reply\.message': \{ \$exists: false \}/);
      assert.match(notificationRoute, /notifyAdmins\(\{[\s\S]*?type: 'admin_message_reply'/);
      assert.ok(notificationRoute.includes("const senderModel = role === 'client' ? Client : Fanni;"));
      assert.ok(notificationRoute.includes("senderModel.findById(owner(req, role)).select('name phone')"));
      assert.ok(notificationRoute.includes("' — الاسم: ' + senderName"));
      assert.ok(notificationRoute.includes("' — الهاتف: ' + senderPhone"));
      assert.match(operations, /notifications\/recipients/);
      assert.ok(operations.includes('const escaped = term.replace('));
      assert.match(operations, /filter\.role = 'fanni'/);
      assert.match(operations, /recipientRole: value\.recipientRole[\s\S]*?replyEnabled: value\.replyEnabled === true/);
      assert.match(notificationUtils, /replyEnabled === true && type === 'admin_message'/);
      assert.match(adminUi, /notification-reply-mode[\s\S]*?searchNotificationRecipients[\s\S]*?ردود المستلمين/);
      assert.match(adminActions, /recipientMode,replyEnabled/);
      assert.match(clientWeb, /sendClientNotificationReply/);
      assert.match(clientWeb, /state\.notifications\.find\(function\(n\)\{return n\.replyEnabled&&!n\.reply;\}\)/);
      assert.match(fanniWeb, /state\.notifications\.find\(n=>n\.replyEnabled&&!n\.reply\)/);
      assert.ok(!clientWeb.includes('يسمح برد واحد للإدارة'));
      assert.ok(!fanniWeb.includes('يسمح برد واحد للإدارة'));
      assert.match(fanniWeb, /sendFanniNotificationReply/);
    });

    await test('admin notification categories cover the real admin event types and default to enabled', async () => {
      const {
        ADMIN_NOTIFICATION_CATEGORIES,
        adminNotificationCategoryForType,
        isAdminNotificationEnabled
      } = require('../utils/adminNotificationPreferences');
      const expectedTypes = [
        'admin_new_client','admin_client_login','admin_client_logout',
        'admin_new_technician','admin_fanni_login','admin_fanni_logout','admin_fanni_profile_edit',
        'admin_new_order','admin_order_offer_accepted','admin_order_cancelled','admin_order_completed',
        'admin_fanni_offer','admin_price_change_requested','admin_client_rating','admin_store_order',
        'admin_subscription_request','admin_subscription_renewed','admin_subscription_expiry','admin_password_recovery',
        'admin_password_recovery_message','admin_support_request','admin_support_followup',
        'admin_new_complaint','admin_new_topup','admin_client_topup','admin_service_payment_held'
      ];
      assert.ok(ADMIN_NOTIFICATION_CATEGORIES.length > 6, 'all missing categories must be visible beyond the original six');
      for (const type of expectedTypes) {
        assert.ok(adminNotificationCategoryForType(type), 'missing category mapping for ' + type);
        assert.equal(isAdminNotificationEnabled(type, {}), true, 'legacy preferences must preserve ' + type);
      }
      assert.equal(isAdminNotificationEnabled('admin_new_client', { client_registration: false }), false);
      assert.equal(isAdminNotificationEnabled('admin_client_login', { client_registration: false }), true, 'client activity must remain independent');
      assert.equal(isAdminNotificationEnabled('admin_fanni_login', { technician_registration: false }), true, 'technician activity must remain independent');
      assert.equal(isAdminNotificationEnabled('future_admin_event', {}), true, 'unknown future events must default to enabled');
    });

    await test('store bulk advertisements reuse the full individual audience, duration, priority and image validation settings', async () => {
      const source = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-store.js'), 'utf8');
      assert.match(source, /async function bulkStoreAdvertise\(\)[\s\S]*?openStoreAdvertisementSettings\(ids\)/);
      assert.match(source, /function openStoreAdvertisementSettings\(productId\)[\s\S]*?العميل فقط[\s\S]*?الفني فقط[\s\S]*?value="365"[\s\S]*?الأولوية القصوى/);
      assert.match(source, /const invalid=products\.filter/);
      assert.match(source, /adAudience:selectedAudience,adPriority:selectedPriority,adExpiresAt:expiresAt/);
    });

    await test('store CSV category aliases and import create each new category once while preserving existing category settings', async () => {
      const source = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-store.js'), 'utf8');
      const route = fs.readFileSync(path.join(__dirname, '../routes/admin/store.js'), 'utf8');
      assert.match(source, /اسم القسم/);
      assert.match(source, /اسم الكسب/);
      assert.match(source, /const category=String\(column\(row,'category'\)\|\|'غير مصنف'\)/);
      assert.match(route, /const configuredCategories = Array\.isArray\(config\.storeCategories\) \? config\.storeCategories : \[\]/);
      assert.match(route, /if \(!categoryNames\.has\(categoryKey\)\)/);
      assert.match(route, /configuredCategories\.push\(\{ name: categoryName, imageUrl: '', imageFileId: null/);
      assert.match(route, /config\.storeCategories = configuredCategories;[\s\S]*?await config\.save\(\)/);
    });

    await test('admin store order polling suppresses old unread notifications and duplicate count toasts', async () => {
      const source = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-store.js'), 'utf8');
      const deployed = fs.readFileSync(path.join(__dirname, '../../frontend-dist/js/admin-store.js'), 'utf8');
      const countMatch = source.match(/async function loadStoreOrderCount\([^)]*\)\s*\{([\s\S]*?)\n\}/);
      assert.ok(countMatch, 'pending-count refresh function must exist');
      const countFn = countMatch[1];
      assert.doesNotMatch(countFn, /showToast/ , 'pending-count refresh must never create a second order toast');
      assert.match(source, /storeAdminNotificationsPollInFlight/, 'overlapping notification polls must be serialized');
      assert.match(source, /sonaa\.admin\.storeOrderNotificationSeen\.v1/, 'seen notification IDs must survive browser reloads');
      assert.match(source, /storeAdminNotificationsInitialized===true/, 'the first inbox response must establish a silent baseline');
      assert.match(deployed, /sonaa\.admin\.storeOrderNotificationSeen\.v1/, 'the deployed admin bundle must include the notification dedupe fix');
      const navigation = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-navigation.js'), 'utf8');
      const deployedNavigation = fs.readFileSync(path.join(__dirname, '../../frontend-dist/js/admin-navigation.js'), 'utf8');
      const refreshStart = navigation.indexOf('function handleGlobalRefresh');
      const refreshEnd = navigation.indexOf("\ndocument.getElementById('global-refresh')", refreshStart);
      const refreshHandler = navigation.slice(refreshStart, refreshEnd === -1 ? undefined : refreshEnd);
      assert.match(refreshHandler, /window\.location\.reload\(\)/, 'the floating admin refresh button must reload the whole WebView document');
      assert.doesNotMatch(refreshHandler, /refreshAllAdminData/, 'the floating refresh button must not perform only a partial data refresh');
      assert.match(deployedNavigation, /window\.location\.reload\(\)/, 'the deployed navigation bundle must include full reload behavior');

      const storeRoute = fs.readFileSync(path.join(__dirname, '../routes/admin/store.js'), 'utf8');
      const notificationUtils = fs.readFileSync(path.join(__dirname, '../utils/notifications.js'), 'utf8');
      assert.match(storeRoute, /StoreOrder\.countDocuments\(\{ status: 'جديد' \}\)/, 'cancelled and completed orders must not count as pending');
      assert.match(storeRoute, /if \(\['مكتمل', 'مرفوض', 'ملغي'\]\.includes\(order\.status\)\)/, 'admin order alerts are retired only for terminal states');
      assert.match(storeRoute, /dismissStoreOrderNotifications\(order\._id, order\)/, 'terminal store states must retire the exact admin order notification');
      assert.match(notificationUtils, /return Notification\.updateMany\(filter, \{ \$set: \{ isActive: false, readAt: new Date\(\) \} \}\)/, 'notification cleanup helper must retire matched admin alerts');
      assert.match(notificationUtils, /relatedEntityType: 'store_order'/, 'notification cleanup must target store-order entities');
      assert.match(notificationUtils, /dedupeKey: \{ \$regex:/, 'notification cleanup must support legacy order dedupe keys');
    });

    await test('admin FCM channel routing is isolated from Expo client and technician notifications', async () => {
      const { adminChannelFor } = require('../utils/notifications');
      const expected = {
        admin_new_client: 'admin_client_registration_v4',
        admin_client_login: 'admin_client_activity_v4',
        admin_client_logout: 'admin_client_activity_v4',
        admin_new_technician: 'admin_technician_registration_v4',
        admin_fanni_login: 'admin_technician_activity_v4',
        admin_fanni_logout: 'admin_technician_activity_v4',
        admin_fanni_profile_edit: 'admin_technician_profile_v4',
        admin_new_order: 'admin_orders_v4',
        admin_order_offer_accepted: 'admin_orders_v4',
        admin_order_cancelled: 'admin_orders_v4',
        admin_order_completed: 'admin_orders_v4',
        admin_fanni_offer: 'admin_orders_v4',
        admin_price_change_requested: 'admin_orders_v4',
        admin_client_rating: 'admin_orders_v4',
        admin_store_order: 'admin_store_orders_v4',
        admin_subscription_request: 'admin_subscriptions_v4',
        admin_subscription_renewed: 'admin_subscriptions_v4',
        admin_password_recovery: 'admin_password_recovery_v4',
        admin_password_recovery_message: 'admin_password_recovery_v4',
        admin_support_request: 'admin_support_complaints_v4',
        admin_support_followup: 'admin_support_complaints_v4',
        admin_new_complaint: 'admin_support_complaints_v4',
        admin_new_topup: 'admin_wallet_topups_v4',
        admin_client_topup: 'admin_wallet_topups_v4',
        admin_service_payment_held: 'admin_service_payments_v4'
      };
      for (const [type, channel] of Object.entries(expected)) {
        assert.equal(adminChannelFor(type), channel, 'wrong admin channel for ' + type);
      }
      assert.equal(adminChannelFor('future_admin_event'), 'admin_support_complaints_v4');
      const source = fs.readFileSync(path.join(__dirname, '../utils/notifications.js'), 'utf8');
      assert.ok(source.includes("payload.recipientRole === 'admin' ? adminChannelFor(type) : 'hamzawy_official'"), 'only admin FCM should use admin-specific channels');
      assert.ok(source.includes("channel_id: fcmChannelId"), 'FCM must receive the selected role-specific channel');
      assert.ok(source.includes("sendFirebasePushNotifications(fcm, { recipientRole, title, message, type, link, notificationId })"), 'recipient role must reach the FCM-only sender');
      assert.ok(source.includes("sound: 'default'"), 'Expo notification sound must remain unchanged');
      assert.ok(source.includes("channelId: 'hamzawy_official'"), 'Expo channel for client and technician app must remain unchanged');
    });

    await test('notifyAdmins blocks only the disabled category before writing admin notifications', async () => {
      const AdminConfig = require('../models/AdminConfig');
      const Notification = require('../models/Notification');
      const { notifyAdmins } = require('../utils/notifications');
      await AdminConfig.findOneAndUpdate(
        { key: 'main' },
        { $set: { 'settings.adminNotificationPreferences.client_registration': false } },
        { upsert: true, setDefaultsOnInsert: true }
      );
      const before = await Notification.countDocuments({ recipientRole: 'admin', type: 'admin_new_client' });
      const result = await notifyAdmins({ type: 'admin_new_client', title: 'اختبار', message: 'اختبار' });
      const after = await Notification.countDocuments({ recipientRole: 'admin', type: 'admin_new_client' });
      assert.equal(result.disabled, true);
      assert.equal(after, before, 'disabled event must not create an admin inbox record');
      assert.equal(require('../utils/adminNotificationPreferences').isAdminNotificationEnabled('admin_client_login', { client_registration: false }), true);
      await AdminConfig.updateOne({ key: 'main' }, { $unset: { 'settings.adminNotificationPreferences.client_registration': 1 } });
    });

    await test('admin notification preference settings are rendered, submitted, validated, and persisted', async () => {
      const renderer = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/system-render.js'), 'utf8');
      const actions = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/system-actions.js'), 'utf8');
      const platform = fs.readFileSync(path.join(__dirname, '../routes/admin/platform.js'), 'utf8');
      const model = fs.readFileSync(path.join(__dirname, '../models/AdminConfig.js'), 'utf8');
      assert.match(renderer, /data-admin-notification-pref=/);
      assert.match(actions, /adminNotificationPreferences/);
      assert.match(platform, /ADMIN_NOTIFICATION_CATEGORY_KEYS/);
      assert.match(platform, /valueToSave/);
      assert.match(model, /adminNotificationPreferences: \{ type: mongoose\.Schema\.Types\.Mixed/);
    });

    await test('Arabic store search normalizes spelling variants and tolerates simple typos', async () => {
      const search = require('../../frontend/js/store-search');
      assert.equal(search.normalizeArabicStoreSearch('إشــتراك مُميّز'), 'اشتراك مميز');
      assert.equal(search.normalizeArabicStoreSearch('أجهزة آيفون ١٢'), 'اجهزه ايفون 12');
      const product = { name: 'اشتراك مميز', category: 'الباقات', description: 'تجديد اشتراك القنوات', details: 'رسيفر HD' };
      assert.equal(search.matchesArabicStoreSearch(product, 'اشتراك'), true);
      assert.equal(search.matchesArabicStoreSearch(product, 'اشترك مميز'), true, 'minor spelling differences should still match');
      assert.equal(search.matchesArabicStoreSearch(product, 'تجديد قنوات'), true, 'all query terms may match across product fields');
      assert.equal(search.matchesArabicStoreSearch(product, 'رسيفر'), true, 'product details should be searchable');
      assert.equal(search.matchesArabicStoreSearch(product, 'منتج غير موجود'), false);
      assert.equal(search.matchesArabicStoreSearch(product, '   '), true, 'an empty query should not filter products');
    });

    await test('browser area search matches the native app Arabic normalization and typo tolerance', async () => {
      const search = require('../../frontend/js/area-search');
      assert.equal(search.normalizeAreaSearchText('إشــتراك مُميّز'), 'اشتراك مميز');
      assert.equal(search.normalizeAreaSearchText('أجهزة آيفون ١٢'), 'اجهزه ايفون 12');
      assert.equal(search.matchesAreaSearch('الإسكندرية', 'اسكندريه'), true);
      assert.equal(search.matchesAreaSearch('القاهرة', 'المنصورة'), false);
      assert.deepEqual(
        search.filterAreaOptions(['القاهرة', 'الجيزة', 'جميع المناطق'], 'الجيزه'),
        ['الجيزة'],
        'matching areas should be ranked and the reserved all-areas label excluded'
      );
    });

    await test('client dashboard uses the approved-area dropdown while technician dashboard retains shared area search', async () => {
      const clientPage = fs.readFileSync(path.join(__dirname, '../../frontend/client.html'), 'utf8');
      const technicianPage = fs.readFileSync(path.join(__dirname, '../../frontend/fanni.html'), 'utf8');
      const clientRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-render.js'), 'utf8');
      const technicianCore = fs.readFileSync(path.join(__dirname, '../../frontend/js/fanni-core.js'), 'utf8');
      assert.ok(clientPage.indexOf('/js/area-search.js') !== -1);
      assert.ok(clientPage.indexOf('/js/area-search.js') < clientPage.indexOf('/js/client-render.js'));
      assert.ok(technicianPage.indexOf('/js/area-search.js') !== -1);
      assert.ok(technicianPage.indexOf('/js/area-search.js') < technicianPage.indexOf('/js/fanni-core.js'));
      assert.ok(clientRender.includes('filterAreaOptions(AREA_OPTIONS,\'\')'));
      assert.ok(clientRender.includes('id="areaSelect"'));
      assert.ok(clientRender.includes('اختر المنطقة'));
      assert.ok(technicianCore.includes('matchesAreaSearch(value, normalizedQuery)'));
    });

    await test('client and technician home dashboards preserve native-app section order and key tiles', async () => {
      const clientRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-render.js'), 'utf8');
      const clientAccount = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-account.js'), 'utf8');
      const technicianRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/fanni-render.js'), 'utf8');
      const technicianOffers = fs.readFileSync(path.join(__dirname, '../../frontend/js/fanni-offers.js'), 'utf8');
      const clientHomeStart = clientRender.indexOf('<section class="client-home-dashboard');
      assert.notEqual(clientHomeStart, -1, 'client home dashboard must render');
      const clientProfilePosition = clientRender.indexOf('class="client-home-profile-shell"');
      const clientHeroPosition = clientRender.indexOf('class="client-home-hero"', clientHomeStart);
      assert.ok(
        clientProfilePosition !== -1 && clientProfilePosition < clientHeroPosition,
        'client profile and wallet strip must appear above public banners and the main request banner'
      );
      assert.ok(
        clientRender.includes("عميل • ${Number(state.walletBalance||0).toLocaleString('ar-EG')} جنيه"),
        'client profile must show role and wallet balance'
      );
      for (const status of ['مكتمل', 'مكتملة', 'completed', 'complete', 'finished']) {
        assert.ok(clientRender.includes("'" + status + "'"), 'client dashboard must classify ' + status + ' as a previous order');
      }
      assert.ok(clientRender.includes("o?.status||o?.orderStatus||''"), 'client dashboard counts must support both status fields like the native app');
      assert.ok(
        clientAccount.includes("new Set(['تم الانتهاء','منتهي','مكتمل','مكتملة','ملغي','مؤرشف','منتهي - اعتذار','completed','complete','finished'])") &&
        clientAccount.includes("o?.status||o?.orderStatus||'"),
        'client order-history filters must classify the same completed statuses and status fields as the native dashboard'
      );
      assert.ok(
        (clientRender.match(/onclick="state\.accountOrdersTab='current';setTab\('orders'\)"/g) || []).length >= 3,
        'client active-orders statistic, total-orders statistic, and order-history shortcut must always open current orders like the native app'
      );
      for (const key of ['wallet', 'available', 'completed', 'offers']) {
        assert.ok(technicianRender.includes('data-home-stat="' + key + '"'), 'technician home is missing the ' + key + ' statistic');
      }
      assert.ok(!technicianRender.includes('fanni-summary-card'), 'legacy duplicate technician summary must not appear above the native profile row');
      assert.ok(technicianRender.includes('fanni-home-availability-toggle'), 'technician profile row must include the ON/OFF availability control');
      assert.ok(technicianRender.includes('fanni-home-offline-note'), 'technician offline state must show the native-app warning');
      assert.ok(
        technicianOffers.includes("['تم الانتهاء','مكتمل','مكتملة','completed','finished']") &&
        technicianOffers.includes("o?.orderStatus||o?.status||'") &&
        !technicianOffers.includes("o?.completed===true"),
        'technician offer lists and dashboard counts must classify all native-app completed statuses consistently'
      );
      assert.ok(
        technicianRender.indexOf('class="fanni-home-actions"') < technicianRender.indexOf('class="fanni-home-review-note"'),
        'technician approval note must follow the quick actions like the native app'
      );
      assert.ok(technicianRender.includes('شارك رابط الدعوة واكسب رصيد لكل صديق ينضم'), 'technician referral copy must match the native app');
      assert.ok(
        (technicianRender.match(/onclick="setTab\('myOffers'\)"/g) || []).length >= 2,
        'technician reports and offers shortcuts must always open active submitted offers, even after viewing completed tasks'
      );
      assert.ok(technicianRender.includes('استكشف الفرص ←'), 'technician jobs banner must expose the native-app action');
      for (const label of ['سجل المهام', 'التقارير', 'الإعدادات', 'طلب دعم فني']) {
        assert.ok(technicianRender.includes(label), 'technician quick actions are missing ' + label);
      }
      assert.ok(clientRender.includes('حسابي'), 'customer dashboard heading should use the account label');
      assert.ok(clientRender.includes('<strong>طلباتي السابقة</strong>'), 'previous-order shortcut should describe its destination');
      assert.ok(clientRender.includes('<strong>تواصل مع الدعم</strong>'), 'support shortcut should use a clear action label');
      assert.ok(!clientRender.includes('<strong>التقارير</strong>'));
      assert.ok(!clientRender.includes('<strong>طلب دعم فني</strong>'));
      assert.ok(clientRender.includes("renderPublicContent('quick')"), 'client FAQ must be the final quick action');
      assert.ok(clientAccount.includes("if(section==='quick')"), 'client FAQ quick action must render from the shared FAQ data');
      assert.ok(!clientRender.includes("renderPublicContent('faq')"), 'client FAQ must not remain below the dashboard where floating store ads can cover it');
      assert.ok(technicianRender.includes("renderFanniPublicContent('quick')"), 'technician FAQ must be the final quick action');
      assert.ok(technicianRender.includes("${authenticated?'':renderFanniPublicContent('faq')}"), 'technician login may retain its standalone FAQ while authenticated dashboard FAQ stays in quick actions');
    });

    await test('client store wording clarifies quantity, totals, wallet shortfall, and price changes', async () => {
      const storeUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/store-ui.js'), 'utf8');
      assert.ok(storeUi.includes('عدد القطع المطلوبة'));
      assert.ok(storeUi.includes('سعر القطعة:'));
      assert.ok(storeUi.includes('إجمالي عدد القطع:'));
      assert.ok(storeUi.includes('إجمالي السلة'));
      assert.ok(storeUi.includes('المبلغ المطلوب شحنه:'));
      assert.ok(storeUi.includes('لم يتم إرسال الطلب ولم يتم خصم أي مبلغ'));
    });

    await test('client and technician store pages load the shared Arabic search before the catalog UI', async () => {
      const clientPage = fs.readFileSync(path.join(__dirname, '../../frontend/client.html'), 'utf8');
      const technicianPage = fs.readFileSync(path.join(__dirname, '../../frontend/fanni.html'), 'utf8');
      const storeUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/store-ui.js'), 'utf8');
      for (const page of [clientPage, technicianPage]) {
        assert.ok(page.indexOf('/js/store-search.js') !== -1);
        assert.ok(page.indexOf('/js/store-search.js') < page.indexOf('/js/store-ui.js'));
      }
      assert.ok(storeUi.includes('matchesArabicStoreSearch'));
      assert.ok(storeUi.includes('storeSearchQueryByRole'));
      assert.ok(storeUi.includes('ملقيناش منتجات مطابقة للبحث'));
    });

    await test('manual national-ID validation normalizes Arabic digits and protects the card ledger', async () => {
      const identity = require('../services/fanniCardIdentity');
      const nationalId = '٢٩٠٠١٠١٢٣٤٥٦٧٨';
      assert.equal(identity.normalizeNationalId(nationalId), '29001012345678');
      assert.equal(identity.isValidNationalId(nationalId), true);
      const encrypted = identity.encryptNationalId(nationalId);
      assert.notEqual(encrypted, '29001012345678');
      assert.equal(identity.decryptNationalId(encrypted), '29001012345678');
      assert.equal(identity.cardHash(nationalId), identity.cardHash('29001012345678'));
    });

    await test('technician card ledger normalizes Egyptian national-ID digits and encrypts the stored number', async () => {
      const identityLedger = require('../services/fanniCardIdentity');
      const nationalId = '٢٩٠٠١٠١٢٣٤٥٦٧٨';
      assert.equal(identityLedger.normalizeNationalId(nationalId), '29001012345678');
      const encrypted = identityLedger.encryptNationalId(nationalId);
      assert.notEqual(encrypted, '29001012345678');
      assert.equal(identityLedger.decryptNationalId(encrypted), '29001012345678');
      assert.equal(identityLedger.cardHash(nationalId), identityLedger.cardHash('29001012345678'));
    });

    await test('technician card ledger is a separate unique national-ID collection and cross-role referrals are skipped', async () => {
      const FanniCardLedger = require('../models/FanniCardLedger');
      const technicianRoutes = fs.readFileSync(path.join(__dirname, '../routes/fanni.js'), 'utf8');
      const clientRoutes = fs.readFileSync(path.join(__dirname, '../routes/client.js'), 'utf8');
      assert.equal(FanniCardLedger.schema.path('nationalIdHash').options.unique, true);
      assert.ok(FanniCardLedger.schema.path('duplicateAttempts').schema.path('consumedAt'));
      assert.ok(technicianRoutes.includes('CARD_APPROVAL_ALREADY_USED'));
      assert.ok(technicianRoutes.includes("FanniCardLedger.create(["));
      assert.ok(technicianRoutes.includes("existingClient = await Client.findOne({ phone })"));
      assert.ok(clientRoutes.includes("existingFanni = await Fanni.findOne({ phone })"));
      assert.ok(technicianRoutes.includes('DUPLICATE_FANNI_CARD_REVIEW'));
    });

    await test('client and technician logout audit notifications are idempotent and never enter push retry loop', async () => {
      const clientRoutes = fs.readFileSync(path.join(__dirname, '../routes/client.js'), 'utf8');
      const technicianRoutes = fs.readFileSync(path.join(__dirname, '../routes/fanni.js'), 'utf8');
      const notificationUtils = fs.readFileSync(path.join(__dirname, '../utils/notifications.js'), 'utf8');
      const clientLogoutStart = clientRoutes.indexOf("router.post('/logout', clientAuth");
      const clientLogoutEnd = clientRoutes.indexOf("\nrouter.get('/me'", clientLogoutStart);
      const clientLogoutRoute = clientRoutes.slice(clientLogoutStart, clientLogoutEnd);
      assert.notEqual(clientLogoutStart, -1, 'client logout route must exist');
      assert.ok(clientLogoutRoute.includes("dedupeKey: 'client-logout:'") && clientLogoutRoute.includes("crypto.createHash('sha256').update(String(req.headers.authorization || '')).digest('hex')"), 'client logout route must deduplicate repeated requests for the same session token');
      const clientLoginStart = clientRoutes.indexOf("router.post('/login'");
      const clientLoginEnd = clientRoutes.indexOf("\nrouter.post('/logout'", clientLoginStart);
      assert.doesNotMatch(clientRoutes.slice(clientLoginStart, clientLoginEnd), /client-logout:/, 'logout dedupe key must not be attached to client login');
      assert.ok(technicianRoutes.includes("dedupeKey: 'fanni-logout:'"), 'technician logout should deduplicate repeated requests for the same session token');
      assert.ok(notificationUtils.includes("type: { $nin: ['admin_client_logout', 'admin_fanni_logout'] }"), 'one-shot logout alerts must not be resent by the background push retry worker');
    });

    await test('admin shows technician availability and restores the main menu after refresh', async () => {
      const adminPeople = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-people.js'), 'utf8');
      const adminNavigation = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-navigation.js'), 'utf8');
      const adminAuth = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-auth.js'), 'utf8');
      const adminShell = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-shell.js'), 'utf8');
      const adminRoutes = fs.readFileSync(path.join(__dirname, '../routes/admin.js'), 'utf8');
      const adminManagement = fs.readFileSync(path.join(__dirname, '../routes/admin/fanniManagement.js'), 'utf8');
      const fanniModel = fs.readFileSync(path.join(__dirname, '../models/Fanni.js'), 'utf8');
      const Fanni = require('../models/Fanni');
      const fanniProfile = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/fanni-profile.js'), 'utf8');
      const fanniProfileDist = fs.readFileSync(path.join(__dirname, '../../frontend-dist/js/admin/fanni-profile.js'), 'utf8');
      const adminPeopleDist = fs.readFileSync(path.join(__dirname, '../../frontend-dist/js/admin-people.js'), 'utf8');
      assert.ok(adminPeople.includes("setFanniAvailability('${id}'"), 'admin technician actions should expose online/offline control');
      assert.ok(adminPeopleDist.includes("setFanniAvailability"), 'deployed admin bundle should expose online/offline control');
      assert.ok(adminPeopleDist.includes("openFanniUnifiedProfile"), 'deployed admin bundle should expose the unified technician profile button');
      assert.ok(adminManagement.includes("router.patch('/fannis/:id/availability'"), 'admin availability endpoint should exist');
      assert.ok(fanniModel.includes("'توصيل فني'") && fanniModel.includes("'فصل فني'"), 'technician availability decision actions must be allowed by the Fanni schema');
      const decisionActionEnum = Fanni.schema.path('decisions').schema.path('action').enumValues;
      assert.ok(decisionActionEnum.includes('توصيل فني') && decisionActionEnum.includes('فصل فني'), 'Mongoose must accept the technician availability decision actions');
      assert.ok(adminManagement.includes("action: after ? 'توصيل فني' : 'فصل فني'"), 'availability updates must persist schema-approved decision actions');
      assert.ok(fanniProfile.includes('const fanniId = escHtml(String(f._id || id));') && !fanniProfile.includes('const id = escHtml(String(f._id || id));'), 'unified technician profile must not shadow its id parameter during initialization');
      assert.ok(fanniProfileDist.includes('openFanniUnifiedProfile') && !fanniProfileDist.includes('const id = escHtml(String(f._id || id));'), 'deployed unified technician profile bundle must expose the profile without the self-referencing id declaration');
      assert.ok(adminManagement.includes("recipientRole: 'fanni'") && adminManagement.includes("admin_availability_changed"), 'technicians should receive an in-app notification when admin changes availability');
      assert.ok(adminPeople.includes('f.acceptingOrders===false'), 'admin technician cards should reflect the persisted receiving-orders state');
      assert.ok(adminPeople.includes('موقف استقبال الطلبات'), 'paused technicians should be visibly marked in the admin');
      assert.ok(adminPeople.includes('يستقبل طلبات جديدة'), 'available technicians should be visibly marked in the admin');
      assert.ok(adminRoutes.includes('...item'), 'admin technician serialization should retain acceptingOrders from the technician record');
      assert.ok(adminNavigation.includes("sonaaAdminLastView"), 'selected admin section should be saved for refresh restoration');
      assert.ok(adminNavigation.includes("sessionStorage.setItem"), 'tab navigation should persist the last selected section in the current browser session');
      assert.doesNotMatch(adminAuth, /sessionStorage\?\.getItem\('sonaaAdminLastView'\)/, 'normal refresh should not restore a stale section such as Store Management');
      assert.ok(adminAuth.includes("state.pageMode='home'"), 'admin startup without a notification deep link should open the main menu');
      assert.ok(adminAuth.includes('Notification links open their target once'), 'notification deep links should still open their requested section once');
      assert.ok(adminAuth.includes('return refreshCurrentTab()'), 'notification deep-linked sections should reload their own data after startup');
      assert.ok(adminShell.includes('goAdminHome()'), 'admin header should expose a main-menu action');
      assert.ok(adminShell.includes('goBack()'), 'admin header should expose an in-panel back action');
      assert.ok(adminShell.includes('القائمة الرئيسية'), 'main-menu action should be accessible beside the notification bell');
      assert.ok(adminShell.includes('رجوع داخل لوحة الإدارة'), 'back action should be labeled as internal admin navigation');
      assert.ok(adminNavigation.includes("ADMIN_HISTORY_STATE_KEY='sonaaAdminView'"), 'admin browser history should store a complete view snapshot');
      assert.ok(adminNavigation.includes('rememberAdminView();'), 'entering an admin section should preserve the previous view in browser history');
      assert.ok(adminNavigation.includes('restoreAdminView(target)'), 'browser Back should restore the exact prior admin view');
      assert.ok(adminNavigation.includes("if(state.pageMode!=='home')rememberAdminView();"), 'opening the admin main menu should also be reversible with browser Back');
      assert.doesNotMatch(adminNavigation, /ADMIN_TAB_HISTORY\.length=0/, 'opening the main menu must not erase the browser Back stack');
    });
    await test('client and technician browser Back follows tab history without trapping the browser at dashboard home', async () => {
      const vm = require('node:vm');
      const behaviors = fs.readFileSync(path.join(__dirname, '../../frontend/js/page-behaviors.js'), 'utf8');
      let popstateHandler = null;
      let rootPushes = 0;
      let receivedState = null;
      const browserContext = vm.createContext({
        document: { currentScript: { dataset: { sonaaFeatures: 'browser-back' } } },
        location: { href: 'https://example.test/client' },
        window: {
          history: { pushState() { rootPushes += 1; } },
          addEventListener(name, handler) { if (name === 'popstate') popstateHandler = handler; },
          goBack(fromPopState, targetState) { receivedState = { fromPopState, targetState }; return false; }
        }
      });
      vm.runInContext(behaviors, browserContext);
      assert.equal(rootPushes, 0, 'browser Back must not be trapped by a synthetic root history entry');
      assert.equal(typeof popstateHandler, 'function', 'browser Back listener should be installed');
      const targetState = { sonaaClientTab: 'orders' };
      popstateHandler({ state: targetState });
      assert.equal(receivedState.fromPopState, true);
      assert.equal(receivedState.targetState.sonaaClientTab, 'orders');

      const clientNavigation = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-actions.js'), 'utf8');
      const clientPrefix = clientNavigation.slice(0, clientNavigation.indexOf('function toggleService()'));
      const clientState = { tab: 'store' };
      const clientContext = vm.createContext({
        state: clientState, window: { history: { back() {}, replaceState() {} }, location: { href: '/' } },
        render() {}
      });
      vm.runInContext(clientPrefix, clientContext);
      vm.runInContext("CLIENT_TAB_HISTORY.push('home')", clientContext);
      clientContext.goBack(true, { sonaaClientTab: 'home' });
      assert.equal(clientState.tab, 'home', 'client Back should restore the previous tab');
      assert.equal(vm.runInContext('CLIENT_TAB_HISTORY.length', clientContext), 0);
      clientContext.goBack(true, { sonaaBackRoot: true });
      assert.equal(clientState.tab, 'home', 'an external/root history entry must not force a dashboard redirect');
      clientContext.goBack(true, { sonaaClientTab: 'store' });
      assert.equal(clientState.tab, 'store', 'Forward should restore the next client tab');
      assert.equal(vm.runInContext('CLIENT_TAB_HISTORY.length', clientContext), 1, 'Forward should restore the tab needed by the next Back');

      const technicianNavigation = fs.readFileSync(path.join(__dirname, '../../frontend/js/fanni-navigation.js'), 'utf8');
      const technicianState = { tab: 'store', error: '', success: '', pendingMsg: '' };
      const technicianContext = vm.createContext({
        state: technicianState, window: { history: { back() {} }, location: { href: '/' } },
        render() {}, loadOrders() {}, loadMyOffers() {}, loadWalletHistory() {},
        loadWalletTransferNumbers() {}, loadProfile() {}, getToken() { return ''; }
      });
      vm.runInContext(technicianNavigation, technicianContext);
      vm.runInContext("TECHNICIAN_TAB_HISTORY.push('home')", technicianContext);
      technicianContext.goBack(true, { sonaaFanniTab: 'home' });
      assert.equal(technicianState.tab, 'home', 'technician Back should restore the previous tab');
      assert.equal(vm.runInContext('TECHNICIAN_TAB_HISTORY.length', technicianContext), 0);
      technicianContext.goBack(true, { sonaaBackRoot: true });
      assert.equal(technicianState.tab, 'home', 'an external/root history entry must not force a technician redirect');
      technicianContext.goBack(true, { sonaaFanniTab: 'store' });
      assert.equal(technicianState.tab, 'store', 'Forward should restore the next technician tab');
      assert.equal(vm.runInContext('TECHNICIAN_TAB_HISTORY.length', technicianContext), 1, 'Forward should restore the tab needed by the next Back');
    });

    await test('store admin reuses saved product categories and browser catalogs open image-backed category cards', async () => {
      const adminStore = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-store.js'), 'utf8');
      const browserStore = fs.readFileSync(path.join(__dirname, '../../frontend/js/store-ui.js'), 'utf8');
      assert.ok(adminStore.includes('id="store-category"'), 'admin form should offer an existing-category dropdown');
      assert.ok(adminStore.includes('id="store-category-new"'), 'admin form should accept a new category beside the dropdown');
      assert.ok(adminStore.includes("document.getElementById('store-category-new')"), 'new category text should be saved with the product');
      assert.ok(adminStore.includes('function renderStoreCategoryManager(products)'), 'admin should render a dedicated category manager');
      assert.ok(adminStore.includes('saveStoreCategoryFromButton(this)'), 'admin should save category name and image edits');
      assert.ok(adminStore.includes('deleteStoreCategoryFromButton(this)'), 'admin should provide category deletion');
      assert.ok(adminStore.includes('ستظل الطلبات وسجلاتها محفوظة'), 'product deletion confirmation must warn that historical orders remain');
      assert.ok(adminStore.includes('/api/admin/store/media?purpose=category'), 'admin should upload a custom category image');
      assert.ok(browserStore.includes('function setStoreCategory(role,category)'), 'browser store should support entering and leaving a category');
      assert.ok(browserStore.includes('data-store-category'), 'category cards should have an actionable selection');
      assert.ok(browserStore.includes('categoryInfo?.imageUrl||cover?.imageUrl'), 'custom category artwork should override the product-image fallback');
      assert.ok(browserStore.includes('const cover=items.find(p=>String(p.imageUrl||\'\').trim())||items[0]'), 'category artwork should come from a product in that category');
      assert.ok(browserStore.includes('selectedItems.forEach(product=>{h+=renderStoreProductCard(product,role);})'), 'opening a category should show only its products');
    });

    await test('store admin renders separate product and settings views with collapsible category and ad controls', async () => {
      const adminStore = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-store.js'), 'utf8');
      const categoryStart = adminStore.indexOf('function renderStoreCategoryManager(products)');
      const categoryEnd = adminStore.indexOf('async function uploadStoreCategoryImage', categoryStart);
      const categoryRenderer = adminStore.slice(categoryStart, categoryEnd);
      const renderStart = adminStore.indexOf('function renderStore(){');
      const renderEnd = adminStore.indexOf('function renderStoreOrders(){', renderStart);
      const storeRenderer = adminStore.slice(renderStart, renderEnd);
      assert.ok(adminStore.includes('function storeAdminMenu(){'), 'store navigation must expose its top-level views');
      assert.ok(adminStore.includes('function setStoreAdminView(v){'), 'top-level store navigation must switch views');
      assert.ok(adminStore.includes('function toggleStoreCategoryManager(){'));
      assert.ok(categoryRenderer.includes('state.storeCategoryManagerOpen=false'));
      assert.ok(categoryRenderer.includes('onclick="toggleStoreCategoryManager()"'));
      assert.ok(categoryRenderer.includes('aria-expanded='));
      assert.ok(categoryRenderer.includes("isOpen?'<div class="), 'category rows should stay hidden until the manager is expanded');
      assert.ok(storeRenderer.includes('const subMenu='), 'product view must provide product-list, add, and CSV-import navigation');
      assert.ok(storeRenderer.includes("const productManagement=(state.storeProductSub==='add'?form:(state.storeProductSub==='import'?csvImporter:productsList))"), 'product subview must select the requested product tool');
      assert.ok(storeRenderer.includes('const settingsMenu='), 'settings view must provide category and ad-duration navigation');
      assert.ok(storeRenderer.includes("const storeManagement=(state.storeSettingsSub==='ad'?rotationSettings:renderStoreCategoryManager(products))"), 'settings subview must render either categories or ad rotation');
      assert.ok(storeRenderer.includes("if(state.storeAdminView==='settings')return"), 'settings must render as a distinct top-level view');
      assert.ok(storeRenderer.includes("'+menu+subMenu+productManagement+'</section>'"), 'products must remain the default top-level view');
      assert.ok(adminStore.includes('function toggleStoreAdRotationSettings(){'), 'ad rotation settings should have a dedicated collapse toggle');
      assert.ok(storeRenderer.includes('state.storeAdRotationSettingsOpen=false'), 'ad rotation settings should be collapsed by default');
      assert.ok(storeRenderer.includes("rotationOpen?'<div class="), 'ad rotation controls should stay hidden until expanded');
    });

    await test('only the configured root administrator bypasses the permission matrix', async () => {
      assert.equal(isRootAdmin({ role: 'admin', phone: '01012345678' }), true);
      assert.equal(isRootAdmin({ role: 'admin', phone: '01012345679' }), false);
      assert.equal(canAccessAdmin({ role: 'admin', phone: '01012345679', adminPermissions: { orders: { read: false, write: false } } }, { path: '/orders', method: 'GET' }), true, 'legacy full matrices must not override role defaults');
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مشرف', adminPermissions: { orders: { read: true, write: false } } }, { path: '/api/admin/orders', method: 'GET' }), true);
      assert.equal(canAccessAdmin({ role: 'admin', phone: '01012345679' }, { path: '/settings', method: 'GET' }), false);
      const manager = { role: 'fanni', adminRole: 'مدير' };
      const readOnlySupport = { role: 'fanni', adminRole: 'قراءة فقط' };
      assert.equal(canAccessAdmin(manager, { path: '/password-recovery/admin/support-passwords', method: 'GET' }), true);
      assert.equal(canAccessAdmin(manager, { path: '/password-recovery/admin/support-passwords', method: 'POST' }), true);
      assert.equal(canAccessAdmin(readOnlySupport, { path: '/password-recovery/admin/support-passwords', method: 'GET' }), true);
      assert.equal(canAccessAdmin(readOnlySupport, { path: '/password-recovery/admin/support-passwords', method: 'POST' }), false);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مدير', adminPermissions: { __customOverrides: true, passwordRecovery: { read: true, write: false } } }, { path: '/password-recovery/admin/support-passwords', method: 'POST' }), false);
    });

    await test('database service catalog supports owner-added services and respects hidden state', async () => {
      const { getActiveServiceNames, isActiveService } = require('../services/serviceCatalog');
      const records = [
        { name: 'تركيب دش', category: 'دش وكاميرات وشاشات', isActive: true },
        { name: 'كهرباء', category: 'خدمات منزلية', isActive: true, isPublic: true },
        { name: 'سباكة', category: 'خدمات منزلية', isActive: false, isPublic: false },
        { name: 'سباك منازل', category: 'السباكة', isActive: true }
      ];
      const fakeService = {
        find: () => ({ select: () => ({ lean: async () => records }) })
      };
      const active = await getActiveServiceNames(fakeService);
      assert.ok(active.includes('كهرباء'), 'new active database services must be accepted without code changes');
      assert.ok(!active.includes('سباكة'), 'hidden services must not be available to clients or technicians');
      assert.ok(!active.includes('سباك منازل'), 'legacy Sonaa services remain hidden until explicitly enabled');
      assert.equal(await isActiveService(fakeService, 'كهرباء'), true);
      assert.equal(await isActiveService(fakeService, 'سباكة'), false);
    });

    await test('technician order matching accepts only explicit current services', async () => {
      const { createFanniCanHandleService } = require('../utils/orderPresentation');
      const { CATEGORIES, normalizeServiceName } = require('../config/professions');
      const canHandle = createFanniCanHandleService({ CATEGORIES, normalizeServiceName });
      assert.equal(canHandle(['صيانة دش'], 'صيانة دش'), true);
      assert.equal(canHandle(['صيانة تكييف'], 'صيانة دش'), false);
      assert.equal(canHandle(['دش وكاميرات وشاشات'], 'صيانة دش'), false, 'a historical category label must not grant every service');
    });

    await test('admin store CSV importer supports Arabic headers, quoted fields and manual column mapping', async () => {
      const adminStore = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-store.js'), 'utf8');
      assert.ok(adminStore.includes('function parseStoreCsvText(sourceText)'), 'admin should parse CSV rows and quoted fields');
      assert.ok(adminStore.includes('function autoMapStoreCsvHeaders(headers)'), 'admin should recognize common Arabic and English column names');
      assert.ok(adminStore.includes('function updateStoreCsvMapping(select)'), 'admin should allow manual column mapping');
      assert.ok(adminStore.includes('function prepareStoreCsvImportRows()'), 'admin should validate rows before import');
      assert.ok(adminStore.includes('/api/admin/store/products/import'), 'admin should submit products through the bulk import endpoint');
      assert.ok(adminStore.includes('استيراد CSV'), 'store management should expose a CSV import action');
      assert.ok(adminStore.includes("TextDecoder('windows-1256')"), 'admin should support Arabic Excel CSV files saved with Windows-1256 encoding');
      assert.ok(adminStore.includes('resultDetails'), 'admin should show row-level import errors and duplicate reasons after submission');
      assert.ok(adminStore.includes('اسم المنتج *') && adminStore.includes('السعر *'), 'product name and price must remain required for imports');
      assert.ok(adminStore.includes("'sellprice'"), 'sell_price must auto-map to product price');
      assert.ok(adminStore.includes('accept=".csv,.xlsx,text/csv'), 'CSV text files named with .xlsx must be selectable');
      assert.ok(adminStore.includes("'sourceId'"), 'source id must be retained as sourceId');
      assert.ok(adminStore.includes("'imageStatus'"), 'image_status must be retained as imageStatus');
      assert.ok(adminStore.includes('const quantity=item?.product.stock'), 'preview must show imported quantity');
      assert.ok(adminStore.includes('const imageUrl=item?.product.imageUrl'), 'preview must show image URL');
      assert.ok(adminStore.includes('const imageStatus=item?.product.imageStatus'), 'preview must show image status');
      assert.ok(adminStore.includes('const sourceId=item?.product.sourceId'), 'preview must show original source id');
      assert.ok(adminStore.includes("price:price??0,sourceId:column(row,'sourceId')"), 'source metadata must be sent with imported products');
    });

    await test('role defaults are restored and manager can publish orders and moderate offers', async () => {
      const readOnly = { role: 'fanni', adminRole: 'قراءة فقط' };
      assert.equal(canAccessAdmin(readOnly, { path: '/orders', method: 'GET' }), true);
      assert.equal(canAccessAdmin(readOnly, { path: '/orders/SN123456/publish', method: 'POST' }), false);
      const manager = { role: 'fanni', adminRole: 'مدير' };
      assert.equal(canAccessAdmin(manager, { path: '/admin/SN123456/publish', method: 'POST' }), true, 'manager must have the dedicated publish permission on the actual mounted route');
      assert.equal(canAccessAdmin(manager, { path: '/admin/SN123456/voice-reviewed', method: 'POST' }), true, 'manager must be able to record the required voice review');
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مشرف' }, { path: '/admin/SN123456/voice-reviewed', method: 'POST' }), false, 'supervisors without publish permission must not mark voice review complete');
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مشرف' }, { path: '/admin/SN123456/publish', method: 'POST' }), false, 'supervisor must not publish by default');
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مدير', adminPermissions: { __customOverrides: true, publishOrders: { read: true, write: false } } }, { path: '/admin/SN123456/publish', method: 'POST' }), false, 'a custom override must revoke publishing without changing order permissions');
      assert.equal(canAccessAdmin(manager, { path: '/offers/SN123456/0/reject', method: 'POST' }), true);
      assert.equal(defaultAdminPermissions('مشرف').orders.write, true);
      assert.equal(defaultAdminPermissions('مشرف').store.read, true);
      assert.equal(defaultAdminPermissions('مشرف').store.write, false);
      assert.equal(defaultAdminPermissions('مدير').store.write, true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مدير' }, { path: '/store/products', method: 'POST' }), true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'قراءة فقط' }, { path: '/store/products', method: 'GET' }), true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'قراءة فقط' }, { path: '/store/products', method: 'POST' }), false);
      assert.equal(defaultAdminPermissions('مشرف').settings.write, false);
      assert.equal(defaultAdminPermissions('مشرف أول').services.write, true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مدير' }, { path: '/fanni-profile-edits', method: 'GET' }), true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مدير' }, { path: '/fanni-profile-edits/507f1f77bcf86cd799439011/approve', method: 'POST' }), true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مشرف' }, { path: '/fanni-profile-edits', method: 'GET' }), true);
      assert.equal(canAccessAdmin({ role: 'fanni', adminRole: 'مشرف' }, { path: '/fanni-profile-edits/507f1f77bcf86cd799439011/approve', method: 'POST' }), false);
    });

    await test('client wallet admin routes use wallet permissions on the server', async () => {
      const { canAccessAdmin } = require('../middleware/auth');
      const readOnlyWalletAdmin = { role: 'admin', adminRole: 'مشرف', phone: '01000000001' };
      const walletManager = { role: 'admin', adminRole: 'مشرف أول', phone: '01000000002' };
      const topupRead = { method: 'GET', path: '/client-wallet/topup-requests' };
      const topupApprove = { method: 'POST', path: '/client-wallet/topup-requests/abc/approve' };
      const manualCredit = { method: 'POST', path: '/clients/abc/wallet/add-balance' };
      const manualDebit = { method: 'POST', path: '/clients/abc/wallet/deduct-balance' };
      const manualSettlement = { method: 'POST', path: '/clients/abc/wallet/set-balance' };
      assert.equal(canAccessAdmin(readOnlyWalletAdmin, topupRead), true);
      assert.equal(canAccessAdmin(readOnlyWalletAdmin, topupApprove), false);
      assert.equal(canAccessAdmin(readOnlyWalletAdmin, manualCredit), false);
      assert.equal(canAccessAdmin(readOnlyWalletAdmin, manualDebit), false);
      assert.equal(canAccessAdmin(readOnlyWalletAdmin, manualSettlement), false);
      assert.equal(canAccessAdmin(walletManager, topupApprove), true);
      assert.equal(canAccessAdmin(walletManager, manualCredit), true);
      assert.equal(canAccessAdmin(walletManager, manualDebit), true);
      assert.equal(canAccessAdmin(walletManager, manualSettlement), true);
    });

    await test('custom admin permissions separate reading from execution and protect permission management', async () => {
      const user = { role: 'fanni', adminRole: 'مشرف', adminPermissions: { __customOverrides: true, orders: { read: true, write: false }, settings: { read: false, write: false } } };
      assert.equal(canAccessAdmin(user, { path: '/orders', method: 'GET' }), true);
      assert.equal(canAccessAdmin(user, { path: '/orders', method: 'POST' }), false);
      assert.equal(canAccessAdmin(user, { path: '/settings', method: 'GET' }), false);
      assert.equal(canAccessAdmin(user, { path: '/reports', method: 'POST' }), true, 'report generation is read-only even though it uses POST');
      const noDashboardRead = { role: 'fanni', adminRole: 'مشرف', adminPermissions: { __customOverrides: true, dashboard: { read: false, write: false } } };
      assert.equal(canAccessAdmin(noDashboardRead, { path: '/reports', method: 'POST' }), false, 'report generation still respects dashboard read permission');
      assert.equal(canAccessAdmin(user, { path: '/admin-users/123/permissions', method: 'PATCH' }), false);
      assert.equal(canAccessAdmin(user, { path: '/notifications/admin', method: 'GET' }), true);
      const adminSource = fs.readFileSync(path.join(__dirname, '../routes/admin/orders.js'), 'utf8');
      const assignStart = adminSource.indexOf("router.post('/orders/:sn/assign'");
      const assignEnd = adminSource.indexOf("router.get('/wallet/transactions", assignStart);
      assert.match(adminSource.slice(assignStart, assignEnd), /requireRootAdmin\(req, res\)/);
      const walletSource = fs.readFileSync(path.join(__dirname, '../routes/admin/wallet.js'), 'utf8');
      const freezeStart = walletSource.indexOf("router.post('/wallet/freeze/:id'");
      const freezeEnd = walletSource.indexOf("\n  return router;", freezeStart);
      assert.notEqual(freezeStart, -1);
      assert.match(walletSource.slice(freezeStart, freezeEnd), /valid\('freeze', 'unfreeze'\)/);
      assert.equal(canAccessAdmin(user, { path: '/notifications/admin/read-all', method: 'PATCH' }), false);
      const noNotificationRead = { role: 'fanni', adminRole: 'مشرف', adminPermissions: { __customOverrides: true, notifications: { read: false, write: false } } };
      assert.equal(canAccessAdmin(noNotificationRead, { path: '/notifications/admin', method: 'GET' }), false);
    });

    await test('wallet balance mutations are governed by wallet permissions, not technician-list permissions', async () => {
      const user = { role: 'fanni', adminRole: 'مدير', adminPermissions: { __customOverrides: true, fannis: { read: false, write: false }, wallet: { read: true, write: true } } };
      assert.equal(canAccessAdmin(user, { path: '/fannis/507f1f77bcf86cd799439011/set-balance', method: 'POST' }), true);
      assert.equal(canAccessAdmin(user, { path: '/fannis/507f1f77bcf86cd799439011/deduct-balance', method: 'POST' }), true, 'technician deductions must use wallet permission');
      user.adminPermissions.wallet.write = false;
      assert.equal(canAccessAdmin(user, { path: '/fannis/507f1f77bcf86cd799439011/set-balance', method: 'POST' }), false);
      const identityReader = { role: 'fanni', adminRole: 'مدير', adminPermissions: { __customOverrides: true, fannis: { read: true, write: false }, wallet: { read: false, write: false } } };
      assert.equal(canAccessAdmin(identityReader, { path: '/admin/507f1f77bcf86cd799439011/identity/front', method: 'GET' }), true, 'identity images must use fanni read permission');
      assert.equal(canAccessAdmin({ ...identityReader, adminPermissions: { __customOverrides: true, fannis: { read: false, write: false } } }, { path: '/admin/507f1f77bcf86cd799439011/identity/front', method: 'GET' }), false);
    });

    await test('admin permission editor saves every current section and phone numbers are tappable', async () => {
      const adminUsers = fs.readFileSync(path.join(__dirname, '../routes/admin/users.js'), 'utf8');
      const adminPeople = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-people.js'), 'utf8');
      const adminCore = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-core.js'), 'utf8');
      const clientsRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/clients-render.js'), 'utf8');
      const techniciansRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/technicians-render.js'), 'utf8');
      assert.match(adminUsers, /const allowedSections = ADMIN_PERMISSION_KEYS;/);
      for (const key of ['commerce', 'store', 'referrals', 'subscriptions']) {
        assert.ok(ADMIN_PERMISSION_KEYS.includes(key), 'backend permission key missing: ' + key);
        assert.ok(defaultAdminPermissions('مدير')[key]?.read && defaultAdminPermissions('مدير')[key]?.write, 'manager defaults missing: ' + key);
        assert.ok(adminPeople.includes("['" + key + "'"), 'permission editor does not expose: ' + key);
      }
      assert.match(adminCore, /function renderPhoneCallLink\(phone\)/);
      assert.match(adminCore, /href="tel:\+'/);
      assert.match(adminPeople, /renderPhoneCallLink\(f\.phone\)/);
      assert.match(clientsRender, /renderPhoneCallLink\(c\.phone\)/);
      assert.match(techniciansRender, /renderPhoneCallLink\(f\.phone\)/);
    });

    await test('browser push assets are wired without removing Expo notifications', async () => {
      const webPush = fs.readFileSync(path.join(__dirname, '../utils/webPush.js'), 'utf8');
      const route = fs.readFileSync(path.join(__dirname, '../routes/notifications.js'), 'utf8');
      const browser = fs.readFileSync(path.join(__dirname, '../../frontend/web-push.js'), 'utf8');
      const worker = fs.readFileSync(path.join(__dirname, '../../frontend/service-worker.js'), 'utf8');
      const delivery = fs.readFileSync(path.join(__dirname, '../utils/notifications.js'), 'utf8');
      assert.match(webPush, /aes-128-gcm/); assert.match(webPush, /VAPID_PUBLIC_KEY/);
      const { isAllowedPushEndpoint, normalizeNotificationPath } = require('../utils/webPush');
      assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/example'), true);
      assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/example'), true);
      assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/example'), true);
      assert.equal(isAllowedPushEndpoint('https://wns2-example.notify.windows.com/w/?token=example'), true);
      assert.equal(isAllowedPushEndpoint('https://127.0.0.1/admin'), false);
      assert.equal(isAllowedPushEndpoint('https://example.com/push'), false);
      assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.test/push'), false);
      assert.equal(isAllowedPushEndpoint('http://fcm.googleapis.com/push'), false);
      assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com:8443/push'), false);
      assert.equal(normalizeNotificationPath('https://hamzawy-backend-v2-production.up.railway.app/admin?tab=fannis'), '/admin?tab=fannis');
      assert.equal(normalizeNotificationPath('https://attacker.invalid/admin'), '/');
      assert.match(webPush, /PUSH_TTL_SECONDS = 86400/);
      assert.match(webPush, /\.lean\(\)\.cursor\(\)/, 'web push must stream all matching subscriptions');
      assert.doesNotMatch(webPush, /\.limit\(200\)/, 'web push must not truncate recipients at 200');
      assert.match(delivery, /for \(let start = 0; start < devices\.length; start \+= 50\)/, 'FCM delivery must use bounded batches');
      assert.doesNotMatch(delivery, /Promise\.all\(devices\.map/, 'FCM delivery must not fan out all device requests at once');
      assert.match(webPush, /TTL: String\(PUSH_TTL_SECONDS\)/);
      assert.match(delivery, /ttl: 86400/); assert.match(delivery, /ttl: '86400s'/); assert.match(delivery, /TTL: '86400'/);
      assert.match(worker, /www\.hamzawy-sat\.dynv6\.net/);
      assert.match(route, /isAllowedPushEndpoint\(endpoint\)/);
      assert.match(route, /web-subscription/); assert.match(browser, /PushManager/);
      assert.match(browser, /const apiUrl=path=>path/);
      assert.match(browser, /pushManager\.subscribe/);
      const previewBootstrap = fs.readFileSync(path.join(__dirname, '../../frontend/js/preview-bootstrap.js'), 'utf8');
      assert.match(previewBootstrap, /window\.__SONAA_PAGE_ROLE__ = 'admin'/);
      assert.doesNotMatch(browser, /vercel\.app/);
      assert.match(worker, /addEventListener\('push'/); assert.match(worker, /notificationTarget/);
      assert.match(worker, /addEventListener\('pushsubscriptionchange'/);
      assert.match(worker, /WEB_PUSH_SUBSCRIPTION_CHANGED/);
      assert.match(browser, /WEB_PUSH_SUBSCRIPTION_CHANGED/);
      assert.doesNotMatch(worker, /LOGO_UPLOAD_HERE/);
      assert.match(route, /normalizeNotificationLink\(item\.link/);
      assert.match(delivery, /sendPushNotification/);
      assert.match(delivery, /sendWebPushNotification/);
      assert.match(delivery, /admin_new_topup: 'topups'/);
      assert.match(delivery, /admin_client_topup: 'clientWallet'/);
      assert.match(delivery, /admin_password_recovery: 'recovery'/);
      assert.match(delivery, /admin_support_request: 'support'/);
      assert.match(delivery, /admin_new_complaint: 'complaints'/);
      assert.match(delivery, /wallet_charge: 'topups'/);
      assert.match(webPush, /function removeSubscriptionRecipient\(subscription, notification\)/);
      assert.match(webPush, /\$pull: \{ recipients:/);
      assert.match(webPush, /removeSubscriptionRecipient\(subscription, notification\)/);
      const deliveryModel = fs.readFileSync(path.join(__dirname, '../models/NotificationDelivery.js'), 'utf8');
      assert.match(route, /admin\/delivery-log/);
      assert.match(delivery, /NotificationDelivery\.findOneAndUpdate/);
      assert.match(delivery, /channels, overallStatus, lastAttemptAt/);
      assert.match(delivery, /retryPendingNotificationDeliveries/);
      assert.match(delivery, /collapseId: 'hamzawy-'/);
      assert.match(delivery, /notificationId: String\(notification\._id\)/);
      assert.match(webPush, /notificationId: String\(notification\.notificationId/);
      assert.match(worker, /tag: data\.notificationId/);
      const serverSource = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
      assert.match(serverSource, /retryPendingNotificationDeliveries\(25\)/);

      assert.match(deliveryModel, /notificationId/);
      assert.match(deliveryModel, /lastError/);
      assert.doesNotMatch(deliveryModel, /token\s*:/i, 'delivery diagnostics must never store push tokens');
      const clientNotificationUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-account.js'), 'utf8');
      const fanniNotificationUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/fanni-notifications.js'), 'utf8');
      assert.match(clientNotificationUi, /subscription_activated/);
      assert.match(clientNotificationUi, /loadClientCommerce\(\)/);
      assert.match(clientNotificationUi, /loadStoreForRole\('client'\)/);
      assert.match(fanniNotificationUi, /client_service_refunded/);
      assert.match(fanniNotificationUi, /loadStoreForRole\('fanni'\)/);
      const adminNotificationUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/support-notifications.js'), 'utf8');
      assert.match(adminNotificationUi, /renderDeliveryAudit/);
      assert.match(adminNotificationUi, /admin\/delivery-log\?limit=30/);
      assert.match(adminNotificationUi, /function renderNotificationHistory/);
      assert.match(adminNotificationUi, /function renderAdminInbox/);
      assert.match(adminNotificationUi, /function renderNotifications[\s\S]*?renderAdminInbox\(\)/);
      assert.match(adminNotificationUi, /function renderNotifications[\s\S]*?admin-delivery-log-list/);
      assert.match(adminNotificationUi, /new URL\(String\(item\.link\|\|''\),window\.location\.origin\)/);
      assert.match(adminNotificationUi, /target\.searchParams\.get\('tab'\)/);
      assert.doesNotMatch(adminNotificationUi, /data-admin-inbox-dismiss/, 'admin inbox cards must not include the oversized dismiss button');
      assert.match(adminNotificationUi, /id="admin-inbox-list" class="space-y-2">\$\{renderAdminInbox\(\)\}/, 'admin inbox must render a stable list container');
      assert.doesNotMatch(adminNotificationUi, /admin-inbox-list'\);if\(root\)root\.outerHTML/, 'admin inbox refresh must not replace its container with another full inbox header');
      assert.match(adminNotificationUi, /onclick="markAllAdminInboxRead\(\)"/, 'admin inbox must retain a single read-all action');



      const walletRoutes = fs.readFileSync(path.join(__dirname, '../routes/admin/wallet.js'), 'utf8');
      assert.match(walletRoutes, /fanni_wallet_settlement/);
      assert.match(walletRoutes, /admin-fanni-wallet-settlement:/);
      assert.match(walletRoutes, /الرصيد بعد العملية/);
    });
    await test('web push public key endpoint fails safely until VAPID keys are configured', async () => {
      delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
      const r = await request(app).get('/api/notifications/web-push-public-key');
      assert.equal(r.status, 503); assert.match(r.body.message, /غير مهيأة/);
    });

    await test('legacy Hamzawy page URLs redirect to the new public domain', async () => {
      const r = await request(app).get('/download.html')
        .set('Host', 'hamzawy-sat.vercel.app');
      assert.equal(r.status, 307);
      assert.equal(r.headers.location, 'https://www.hamzawy-sat.dynv6.net/download.html');
    });

    await test('download.html serves the current local SATVIEW page and logo without external redirects', async () => {
      const r = await request(app).get('/download.html')
        .set('Host', 'www.hamzawy-sat.dynv6.net');
      assert.equal(r.status, 200);
      assert.match(r.text, /تحميل تطبيق SATVIEW/);
      assert.match(r.text, /src=["']\/images\/LOGO_UPLOAD_HERE\/logo\.png["']/);
      assert.doesNotMatch(r.headers.location || '', /github\.io\/hamzawy-download/);
    });

    await test('download page is served on the main domain without leaving it', async () => {
      const r = await request(app).get('/download')
        .set('Host', 'www.hamzawy-sat.dynv6.net');
      assert.equal(r.status, 200);
      assert.match(r.text, /تحميل تطبيق SATVIEW/);
    });

    await test('official links page uses the unified local SATVIEW logo without external image dependencies', async () => {
      const r = await request(app).get('/links')
        .set('Host', 'www.hamzawy-sat.dynv6.net');
      assert.equal(r.status, 200);
      assert.match(r.text, /روابطنا الرسمية/);
      assert.ok(r.text.includes('src="/images/LOGO_UPLOAD_HERE/logo.png"'));
      assert.ok(!r.text.includes('raw.githubusercontent.com/hamzawysat/sonaa-app/'));
    });

    await test('homepage responds without exposing Express signature', async () => {
      const r = await request(app).get('/');
      assert.equal(r.status, 200);
      assert.equal(r.headers['x-powered-by'], undefined);
    });

    await test('authentication fails safely when JWT_SECRET is missing and missing technician records are checked before guidelines', async () => {
      const originalSecret = process.env.JWT_SECRET;
      try {
        delete process.env.JWT_SECRET;
        const r = await request(app).get('/api/fanni/me')
          .set('Authorization', 'Bearer invalid-token');
        assert.equal(r.status, 503);
      } finally {
        process.env.JWT_SECRET = originalSecret;
      }

      const availableSource = fs.readFileSync(path.join(__dirname, '../routes/order/available.js'), 'utf8');
      assert.ok(
        availableSource.indexOf('if (!fanni)') < availableSource.indexOf('if (!fanni.technicianGuidelinesAcceptedAt'),
        'missing technician record must return 403 before guideline validation'
      );
    });

    await test('security headers include CSP and disable object embedding', async () => {
      const r = await request(app).get('/');
      const csp = r.headers['content-security-policy'] || '';
      assert.ok(csp.includes("object-src 'none'"));
      assert.ok(csp.includes("frame-ancestors 'self'"));
      assert.ok(!csp.includes("https://*.vercel.app"));
      assert.equal(r.headers['x-frame-options'], 'SAMEORIGIN');
    });

    await test('CSP report-only audits inline scripts without weakening the enforced CSP', async () => {
      const r = await request(app).get('/');
      const enforced = r.headers['content-security-policy'] || '';
      const reportOnly = r.headers['content-security-policy-report-only'] || '';
      assert.ok(enforced.includes("script-src 'self' 'unsafe-inline'"));
      assert.ok(enforced.includes('https://www.hamzawy-sat.dynv6.net'));
      assert.ok(reportOnly.includes("script-src 'self' 'unsafe-inline'"));
      assert.ok(!reportOnly.includes("https://cdn.tailwindcss.com"));
      assert.ok(reportOnly.includes('https://www.hamzawy-sat.dynv6.net'));
      assert.ok(reportOnly.includes("script-src-attr 'none'"));
      assert.ok(!reportOnly.includes("script-src 'self' 'unsafe-inline'"));
      const report = await request(app).post('/api/csp-report')
        .set('Content-Type', 'application/csp-report')
        .send(JSON.stringify({ 'csp-report': { 'violated-directive': 'script-src-elem', 'document-uri': 'https://sonaa-backend-v2.vercel.app/client.html' } }));
      assert.equal(report.status, 204);
    });

    await test('CORS allows configured production origin', async () => {
      const r = await request(app).options('/api/test')
        .set('Origin', 'https://www.hamzawy-sat.dynv6.net')
        .set('Access-Control-Request-Method', 'GET');
      assert.equal(r.headers['access-control-allow-origin'], 'https://www.hamzawy-sat.dynv6.net');
    });

    await test('CORS rejects the retired Vercel frontend origin', async () => {
      const r = await request(app).options('/api/test')
        .set('Origin', 'https://hamzawy-sat.vercel.app')
        .set('Access-Control-Request-Method', 'GET');
      assert.equal(r.headers['access-control-allow-origin'], undefined);
    });

    await test('CORS allows the new public site domain to call its same-origin API', async () => {
      const r = await request(app).options('/api/test')
        .set('Origin', 'https://www.hamzawy-sat.dynv6.net')
        .set('Access-Control-Request-Method', 'GET');
      assert.equal(r.headers['access-control-allow-origin'], 'https://www.hamzawy-sat.dynv6.net');
    });

    await test('CORS does not reflect an arbitrary origin', async () => {
      const r = await request(app).options('/api/test')
        .set('Origin', 'https://attacker.invalid')
        .set('Access-Control-Request-Method', 'GET');
      assert.equal(r.headers['access-control-allow-origin'], undefined);
    });

    await test('health endpoint confirms isolated database connectivity', async () => {
      const r = await request(app).get('/health');
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.equal(r.body.database, 'connected');
    });

    await test('public services endpoint returns service and category arrays', async () => {
      const r = await request(app).get('/api/services');
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.ok(Array.isArray(r.body.services));
      assert.ok(Array.isArray(r.body.categories));
    });

    await test('public areas endpoint returns an array', async () => {
      const r = await request(app).get('/api/areas');
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.ok(Array.isArray(r.body.areas));
    });

    await test('client registration rejects invalid input', async () => {
      const r = await request(app).post('/api/client/register').send({
        name: 'A', phone: 'not-a-phone', password: '123', confirmPassword: 'different'
      });
      assert.equal(r.status, 400);
    });

    await test('client registration creates a session without exposing password hash', async () => {
      const r = await request(app).post('/api/client/register').send({
        name: 'عميل اختبار', phone: '01012345678',
        password: 'TestPass123', confirmPassword: 'TestPass123'
      });
      assert.equal(r.status, 201);
      assert.ok(r.body.token);
      assert.ok(r.body.client.id);
      assert.equal(r.body.client.passwordHash, undefined);
      clientToken = r.body.token;
      clientId = r.body.client.id;
    });

    await test('notification replies are owner-scoped, reply-enabled only, and atomic under concurrent submissions', async () => {
      const Notification = require('../models/Notification');
      const replyable = await Notification.create({
        recipientRole: 'client', recipientId: clientId, type: 'admin_message',
        title: 'اختبار رد واحد', message: 'يرجى الرد مرة واحدة', replyEnabled: true
      });
      const ordinary = await Notification.create({
        recipientRole: 'client', recipientId: clientId, type: 'admin_message',
        title: 'اختبار عادي', message: 'لا يسمح بالرد', replyEnabled: false
      });
      const submit = message => request(app).post('/api/notifications/client/' + replyable._id + '/reply')
        .set('Authorization', 'Bearer ' + clientToken).send({ message });
      const results = await Promise.all([submit('الرد الأول'), submit('محاولة ثانية')]);
      assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
      const stored = await Notification.findById(replyable._id).lean();
      assert.ok(stored.reply?.message);
      assert.equal(stored.reply.senderRole, 'client');
      assert.equal(String(stored.reply.senderId), String(clientId));
      const rejected = await request(app).post('/api/notifications/client/' + ordinary._id + '/reply')
        .set('Authorization', 'Bearer ' + clientToken).send({ message: 'رد على إشعار عادي' });
      assert.equal(rejected.status, 409);
      const foreign = await request(app).post('/api/notifications/client/' + new mongoose.Types.ObjectId() + '/reply')
        .set('Authorization', 'Bearer ' + clientToken).send({ message: 'محاولة على إشعار غير مملوك' });
      assert.equal(foreign.status, 404);
      await Notification.deleteMany({ _id: { $in: [replyable._id, ordinary._id] } });
    });

    await test('disabling referrals blocks new invited registrations but allows ordinary registration', async () => {
      const AdminConfig = require('../models/AdminConfig');
      const { makeReferralCode } = require('../utils/referralCodes');
      await AdminConfig.findOneAndUpdate({ key: 'main' }, { $set: { 'settings.referralsEnabled': false } }, { upsert: true, setDefaultsOnInsert: true });
      try {
        const blocked = await request(app).post('/api/client/register').send({
          name: 'عميل دعوة متوقفة', phone: '01012345679',
          password: 'TestPass123', confirmPassword: 'TestPass123',
          referralCode: makeReferralCode('client', clientId)
        });
        assert.equal(blocked.status, 403);
        const ordinary = await request(app).post('/api/client/register').send({
          name: 'عميل بدون دعوة', phone: '01012345680',
          password: 'TestPass123', confirmPassword: 'TestPass123'
        });
        assert.equal(ordinary.status, 201, 'stopping invitations must not stop ordinary registrations');
      } finally {
        await AdminConfig.findOneAndUpdate({ key: 'main' }, { $set: { 'settings.referralsEnabled': true } }, { upsert: true, setDefaultsOnInsert: true });
      }
    });

    await test('duplicate client phone is rejected', async () => {
      const r = await request(app).post('/api/client/register').send({
        name: 'عميل مكرر', phone: '01012345678',
        password: 'TestPass123', confirmPassword: 'TestPass123'
      });
      assert.equal(r.status, 409);
    });

    await test('client login rejects an incorrect password', async () => {
      const r = await request(app).post('/api/client/login').send({
        phone: '01012345678', password: 'WrongPass123'
      });
      assert.equal(r.status, 401);
    });

    await test('client login returns an authenticated session', async () => {
      const r = await request(app).post('/api/client/login').send({
        phone: '01012345678', password: 'TestPass123'
      });
      assert.equal(r.status, 200);
      assert.ok(r.body.token);
      clientToken = r.body.token;
    });

    await test('suspended clients cannot open or continue password-recovery or support conversations', async () => {
      const Client = require('../models/Client');
      const PasswordRecovery = require('../models/PasswordRecovery');
      const recovery = await request(app).post('/api/password-recovery/request').send({ role: 'client', phone: '01012345678' });
      assert.equal(recovery.status, 201, JSON.stringify(recovery.body));
      const account = await Client.findById(clientId);
      account.status = 'معلق';
      await account.save();
      try {
        const blockedRecovery = await request(app).post('/api/password-recovery/request').send({ role: 'client', phone: '01012345678' });
        assert.equal(blockedRecovery.status, 403);
        const blockedRead = await request(app).get('/api/password-recovery/request/' + recovery.body.requestId)
          .set('X-Recovery-Token', recovery.body.recoveryToken);
        assert.equal(blockedRead.status, 403);
        const blockedSupportList = await request(app).get('/api/support/client').set('Authorization', 'Bearer ' + clientToken);
        assert.equal(blockedSupportList.status, 403);
        const blockedSupportCreate = await request(app).post('/api/support/client')
          .set('Authorization', 'Bearer ' + clientToken).send({ text: 'اختبار دعم لحساب موقوف' });
        assert.equal(blockedSupportCreate.status, 403);
      } finally {
        account.status = 'نشط';
        await account.save();
      }
      const existing = await request(app).post('/api/password-recovery/request').send({ role: 'client', phone: '01012345678' });
      assert.equal(existing.status, 409, 'an active recovery request must not create a duplicate');
      const restoredConversation = await request(app).get('/api/password-recovery/request/' + recovery.body.requestId)
        .set('X-Recovery-Token', recovery.body.recoveryToken);
      assert.equal(restoredConversation.status, 200, 'the original ticket must remain accessible with its original device token');
      await PasswordRecovery.deleteOne({ _id: recovery.body.requestId });
    });

    await test('suspended technicians cannot open or continue password-recovery or support conversations', async () => {
      const Fanni = require('../models/Fanni');
      const PasswordRecovery = require('../models/PasswordRecovery');
      const jwt = require('jsonwebtoken');
      const technician = await Fanni.create({
        name: 'فني اختبار دعم', phone: '01012345684', passwordHash: 'test-password-hash',
        specialties: ['صيانة دش'], areas: ['المعادي'], status: 'معتمد', role: 'fanni'
      });
      const token = jwt.sign({ id: String(technician._id), role: 'fanni', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const recovery = await request(app).post('/api/password-recovery/request').send({ role: 'fanni', phone: technician.phone });
      assert.equal(recovery.status, 201, JSON.stringify(recovery.body));
      technician.status = 'معلق';
      await technician.save();
      try {
        const blockedRecovery = await request(app).post('/api/password-recovery/request').send({ role: 'fanni', phone: technician.phone });
        assert.equal(blockedRecovery.status, 403);
        const blockedRead = await request(app).get('/api/password-recovery/request/' + recovery.body.requestId)
          .set('X-Recovery-Token', recovery.body.recoveryToken);
        assert.equal(blockedRead.status, 403);
        const blockedSupportList = await request(app).get('/api/support/fanni').set('Authorization', 'Bearer ' + token);
        assert.equal(blockedSupportList.status, 403);
        const blockedSupportCreate = await request(app).post('/api/support/fanni')
          .set('Authorization', 'Bearer ' + token).send({ text: 'اختبار دعم لفني موقوف' });
        assert.equal(blockedSupportCreate.status, 403);
      } finally {
        await PasswordRecovery.deleteOne({ _id: recovery.body.requestId });
        await Fanni.deleteOne({ _id: technician._id });
      }
    });

    await test('web push subscription endpoint validates providers and persists/removes only the client subscription', async () => {
      const WebPushSubscription = require('../models/WebPushSubscription');
      const invalid = await request(app).post('/api/notifications/client/web-subscription')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ subscription: { endpoint: 'https://example.com/push', keys: { p256dh: 'test-p256dh', auth: 'test-auth' } } });
      assert.equal(invalid.status, 400, 'untrusted push endpoints must be rejected');

      const endpoint = 'https://fcm.googleapis.com/fcm/send/sonaa-test-subscription';
      const saved = await request(app).post('/api/notifications/client/web-subscription')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ subscription: { endpoint, keys: { p256dh: 'test-p256dh', auth: 'test-auth' } } });
      assert.equal(saved.status, 200);
      const stored = await WebPushSubscription.findOne({ endpoint }).lean();
      assert.ok(stored);
      assert.equal(String(stored.recipientId), String(clientId));
      assert.equal(stored.recipientRole, 'client');

      const removed = await request(app).delete('/api/notifications/client/web-subscription')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ endpoint });
      assert.equal(removed.status, 200);
      assert.equal(removed.body.deleted, 1);
      assert.equal(await WebPushSubscription.countDocuments({ endpoint }), 0);
    });

    await test('technician registration and login preserve pending-review rules and Expo push-token lifecycle', async () => {
      const phone = '01012345681';
      const legacyServiceRegistration = await request(app).post('/api/fanni/register').send({
        name: 'فني تخصص قديم',
        phone: '01012345682',
        password: 'FanniTestPass123',
        specialties: ['صيانة تكييف'],
        areas: ['المعادي']
      });
      assert.equal(legacyServiceRegistration.status, 400, 'legacy professions must not be accepted for new registrations');

      const missingIdentity = await request(app).post('/api/fanni/register').send({
        name: 'فني بدون بطاقة', phone: '01012345683', password: 'FanniTestPass123',
        specialties: ['صيانة دش'], areas: ['المعادي']
      });
      assert.equal(missingIdentity.status, 400, 'registration must reject missing identity card images');

      // Use the same valid image fixture for the private card sides and the technician's selfie.
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64');
      const frontUpload = await request(app).post('/api/fanni/registration-media?side=front')
        .set('Content-Type', 'image/png').send(png);
      assert.equal(frontUpload.status, 201, JSON.stringify(frontUpload.body));
      const backUpload = await request(app).post('/api/fanni/registration-media?side=back')
        .set('Content-Type', 'image/png').send(png);
      assert.equal(backUpload.status, 201, JSON.stringify(backUpload.body));
      const profileUpload = await request(app).post('/api/fanni/registration-media?side=profile')
        .set('Content-Type', 'image/png').send(png);
      assert.equal(profileUpload.status, 201, JSON.stringify(profileUpload.body));
      const publicImage = await request(app).get('/api/store/media/' + frontUpload.body.fileId);
      assert.equal(publicImage.status, 404, 'technician identity images must not be publicly served');
      const Fanni = require('../models/Fanni');
      const Referral = require('../models/Referral');
      const ReferralClaim = require('../models/ReferralClaim');
      const { makeReferralCode } = require('../utils/referralCodes');
      const { referralFingerprint } = require('../utils/referralFingerprint');
      const sameSignupDevice = referralFingerprint({
        ip: '::ffff:127.0.0.1',
        headers: { 'user-agent': 'SATVIEW-referral-self-invite-test' }
      });
      const inviter = await Fanni.create({
        name: 'فني صاحب الدعوة', phone: '01012345684', passwordHash: 'test-hash',
        specialties: ['صيانة دش'], areas: ['المعادي'], status: 'معتمد', role: 'fanni',
        ...sameSignupDevice
      });
      const preparedInvite = await request(app).post('/api/referrals/prepare-fanni')
        .send({ referralCode: makeReferralCode('fanni', String(inviter._id)) });
      assert.equal(preparedInvite.status, 201, JSON.stringify(preparedInvite.body));
      assert.match(preparedInvite.body.claimToken, /^[A-Za-z0-9_-]{40,64}$/);
      const savedClaim = await ReferralClaim.findOne({
        tokenHash: require('crypto').createHash('sha256').update(preparedInvite.body.claimToken).digest('hex')
      }).lean();
      assert.ok(savedClaim, 'the invitation must be persisted server-side before the app download');
      assert.equal(savedClaim.claimedAt, null);
      assert.ok(new Date(savedClaim.expiresAt).getTime() - Date.now() <= 24 * 60 * 60 * 1000 + 5000, 'technician handoff claims must expire within 24 hours');
      assert.ok(new Date(savedClaim.expiresAt).getTime() - Date.now() > 23 * 60 * 60 * 1000, 'fresh technician handoff claims must retain a usable 24-hour window');
      const registration = await request(app).post('/api/fanni/register')
        .set('User-Agent', 'SATVIEW-referral-self-invite-test')
        .send({
        name: 'فني اختبار التسجيل',
        phone,
        password: 'FanniTestPass123',
        specialties: ['صيانة دش'],
        areas: ['المعادي'],
        nationalId: '29001012345678',
        identityCardFrontFileId: frontUpload.body.fileId,
        identityCardBackFileId: backUpload.body.fileId,
        profilePhotoFileId: profileUpload.body.fileId,
        referralClaimToken: preparedInvite.body.claimToken
      });
      assert.equal(registration.status, 201);
      const redeemedClaim = await ReferralClaim.findById(savedClaim._id).lean();
      assert.ok(redeemedClaim.claimedAt, 'the saved invite must be consumed only when technician registration succeeds');
      assert.equal(String(redeemedClaim.invitee), registration.body.id);
      const linkedReferral = await Referral.findOne({ kind: 'fanni', inviter: inviter._id, invitee: registration.body.id }).lean();
      assert.ok(linkedReferral, 'the original inviter must receive the referral record');
      assert.equal(linkedReferral.status, 'held_for_review', 'same signup network/device must immediately hold the referral for security review before any completed job');
      assert.ok(linkedReferral.riskFlags.includes('same_registration_ip'), 'same-device signup must be detected at registration');
      assert.ok(linkedReferral.riskFlags.includes('same_registration_device_signature'), 'same browser signature on the same network must be recorded');
      assert.ok(linkedReferral.riskDetectedAt, 'registration-time suspicion must have a timestamp');
      assert.equal(linkedReferral.completedCount, 0, 'risk review must not require any completed jobs');
      assert.equal(registration.body.status, 'قيد المراجعة');
      assert.equal(registration.body.token, undefined, 'registration must not bypass admin approval');

      const login = await request(app).post('/api/fanni/login').send({
        phone,
        password: 'FanniTestPass123'
      });
      assert.equal(login.status, 200);
      assert.ok(login.body.token);
      assert.equal(login.body.user.status, 'قيد المراجعة');
      assert.equal(login.body.user.passwordHash, undefined);
      const fanniToken = login.body.token;

      const duplicate = await request(app).post('/api/fanni/register').send({
        name: 'فني مكرر', phone, password: 'FanniTestPass123', specialties: ['صيانة دش'], areas: ['المعادي'],
        identityCardFrontFileId: frontUpload.body.fileId, identityCardBackFileId: backUpload.body.fileId, profilePhotoFileId: profileUpload.body.fileId, nationalId: '29001012345678'
      });
      assert.equal(duplicate.status, 409);

      const wrongPassword = await request(app).post('/api/fanni/login').send({
        phone,
        password: 'WrongFanniPass123'
      });
      assert.equal(wrongPassword.status, 401);

      const PushToken = require('../models/PushToken');
      const expoToken = 'ExponentPushToken[sonaa-phase-two-test-token]';
      const registeredToken = await request(app).post('/api/notifications/fanni/push-token')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ token: expoToken, platform: 'android' });
      assert.equal(registeredToken.status, 200);
      const storedToken = await PushToken.findOne({ token: expoToken }).lean();
      assert.ok(storedToken);
      assert.equal(storedToken.recipientRole, 'fanni');

      const removedToken = await request(app).delete('/api/notifications/fanni/push-token')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ token: expoToken });
      assert.equal(removedToken.status, 200);
      assert.equal(removedToken.body.deleted, 1);
      assert.equal(await PushToken.countDocuments({ token: expoToken }), 0);

      const approvedFanni = await Fanni.findOne({ phone });
      approvedFanni.status = 'معتمد';
      approvedFanni.technicianGuidelinesAcceptedAt = new Date();
      approvedFanni.technicianGuidelinesVersion = '2026-10-20-v1';
      await approvedFanni.save();

      const defaultProfile = await request(app).get('/api/fanni/me').set('Authorization', 'Bearer ' + fanniToken);
      assert.equal(defaultProfile.status, 200);
      assert.equal(defaultProfile.body.acceptingOrders, true, 'existing technicians should default to accepting orders');

      const paused = await request(app).patch('/api/fanni/availability')
        .set('Authorization', 'Bearer ' + fanniToken).send({ acceptingOrders: false });
      assert.equal(paused.status, 200);
      assert.equal(paused.body.acceptingOrders, false);
      const persisted = await Fanni.findById(approvedFanni._id).lean();
      assert.equal(persisted.acceptingOrders, false, 'availability must persist in MongoDB');

      const hiddenOpportunities = await request(app).get('/api/orders/available')
        .set('Authorization', 'Bearer ' + fanniToken);
      assert.equal(hiddenOpportunities.status, 200);
      assert.equal(hiddenOpportunities.body.code, 'TECHNICIAN_NOT_ACCEPTING_ORDERS');
      assert.deepEqual(hiddenOpportunities.body.orders, []);

      const resumed = await request(app).patch('/api/fanni/availability')
        .set('Authorization', 'Bearer ' + fanniToken).send({ acceptingOrders: true });
      assert.equal(resumed.status, 200);
      assert.equal(resumed.body.acceptingOrders, true);
      approvedFanni.status = 'قيد المراجعة';
      approvedFanni.technicianGuidelinesAcceptedAt = null;
      approvedFanni.technicianGuidelinesVersion = '';
      await approvedFanni.save();
    });

    await test('client referral self-invite risk is detected immediately at registration', async () => {
      const Client = require('../models/Client');
      const Referral = require('../models/Referral');
      const AdminAuditLog = require('../models/AdminAuditLog');
      const { makeReferralCode } = require('../utils/referralCodes');
      const { referralFingerprint } = require('../utils/referralFingerprint');
      const userAgent = 'SATVIEW-client-referral-self-invite-test';
      const inviterFingerprint = referralFingerprint({
        ip: '::ffff:127.0.0.1',
        headers: { 'user-agent': userAgent }
      });
      const inviter = await Client.create({
        name: 'عميل صاحب الدعوة',
        phone: '01077776661',
        passwordHash: 'test-hash',
        ...inviterFingerprint
      });
      const registration = await request(app).post('/api/client/register')
        .set('User-Agent', userAgent)
        .send({
          name: 'عميل اختبار الدعوة',
          phone: '01077776662',
          password: 'ClientTestPass123',
          confirmPassword: 'ClientTestPass123',
          referralCode: makeReferralCode('client', String(inviter._id))
        });
      assert.equal(registration.status, 201, JSON.stringify(registration.body));
      const linkedReferral = await Referral.findOne({
        kind: 'client', inviter: inviter._id, invitee: registration.body.client.id
      }).lean();
      assert.ok(linkedReferral, 'the client inviter must receive a referral record');
      assert.equal(linkedReferral.status, 'held_for_review', 'client self-invite signal must hold reward review immediately');
      assert.ok(linkedReferral.riskFlags.includes('same_registration_ip'));
      assert.ok(linkedReferral.riskFlags.includes('same_registration_device_signature'));
      assert.ok(linkedReferral.riskDetectedAt);
      assert.equal(linkedReferral.completedCount, 0, 'client risk review must not wait for a completed order');
      assert.ok(await AdminAuditLog.exists({
        target: String(linkedReferral._id),
        category: 'referrals'
      }), 'client registration-time risk must be recorded in the admin audit log');
    });

    await test('wallet top-up requests remain pending and never credit balance before admin review', async () => {
      const Fanni = require('../models/Fanni');
      const TopupRequest = require('../models/TopupRequest');
      const jwt = require('jsonwebtoken');
      const fanni = await Fanni.findOne({ phone: '01012345681', role: 'fanni' });
      assert.ok(fanni, 'technician registration fixture must exist');
      const token = jwt.sign({
        id: String(fanni._id), role: 'fanni', tokenVersion: Number(fanni.tokenVersion || 0)
      }, process.env.JWT_SECRET, { expiresIn: '30d' });

      const pending = await request(app).post('/api/fanni/wallet/topup')
        .set('Authorization', 'Bearer ' + token)
        .send({ fromPhone: '01012345682', amount: 100, method: 'vodafone_cash' });
      assert.equal(pending.status, 403, 'pending technicians must not use the wallet');

      fanni.status = 'معتمد';
      await fanni.save();
      const beforeBalance = Number(fanni.walletBalance || 0);
      const invalidSender = await request(app).post('/api/fanni/wallet/topup')
        .set('Authorization', 'Bearer ' + token)
        .send({ fromPhone: 'not-a-phone', amount: 100, method: 'vodafone_cash' });
      assert.equal(invalidSender.status, 400);

      const submitted = await request(app).post('/api/fanni/wallet/topup')
        .set('Authorization', 'Bearer ' + token)
        .send({ fromPhone: '01012345682', amount: 100, method: 'vodafone_cash', reference: 'PHASE2-TEST', idempotencyKey: 'fanni-topup-test-key-001' });
      assert.equal(submitted.status, 201);
      assert.equal(submitted.body.request.status, 'قيد المراجعة');
      assert.equal(submitted.body.request.isCredited, undefined);
      assert.equal(submitted.body.walletBalance, beforeBalance);
      const duplicateTopup = await request(app).post('/api/fanni/wallet/topup')
        .set('Authorization', 'Bearer ' + token)
        .send({ fromPhone: '01012345682', amount: 100, method: 'vodafone_cash', reference: 'PHASE2-TEST', idempotencyKey: 'fanni-topup-test-key-001' });
      assert.equal(duplicateTopup.status, 200, JSON.stringify(duplicateTopup.body));
      assert.equal(duplicateTopup.body.duplicate, true);
      assert.equal(duplicateTopup.body.request.id, submitted.body.request.id, 'retries must reuse the original technician top-up request');


      const storedRequest = await TopupRequest.findById(submitted.body.request.id).lean();
      assert.ok(storedRequest);
      assert.equal(storedRequest.status, 'قيد المراجعة');
      assert.equal(storedRequest.isCredited, false);
      const afterFanni = await Fanni.findById(fanni._id).lean();
      assert.equal(afterFanni.walletBalance, beforeBalance, 'creating a top-up request must not change the wallet balance');

      const history = await request(app).get('/api/fanni/wallet/history')
        .set('Authorization', 'Bearer ' + token);
      assert.equal(history.status, 200);
      assert.ok(history.body.requests.some(item => item.id === String(storedRequest._id)));
    });

    await test('client wallet top-up requests remain pending until verified by admin', async () => {
      const Client = require('../models/Client');
      const ClientTopupRequest = require('../models/ClientTopupRequest');
      const client = await Client.findById(clientId);
      assert.ok(client);
      const beforeBalance = Number(client.walletBalance || 0);

      const wallet = await request(app).get('/api/client/wallet')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(wallet.status, 200);
      assert.equal(wallet.body.balance, beforeBalance);
      assert.deepEqual(wallet.body.transactions, []);

      const invalid = await request(app).post('/api/client/wallet/topup')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ fromPhone: 'not-a-phone', amount: 100, method: 'vodafone_cash' });
      assert.equal(invalid.status, 400);

      const submitted = await request(app).post('/api/client/wallet/topup')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ fromPhone: '01012345682', amount: 125, method: 'vodafone_cash', reference: 'CLIENT-WALLET-TEST', idempotencyKey: 'client-wallet-test-key-001' });
      assert.equal(submitted.status, 201, JSON.stringify(submitted.body));
      assert.equal(submitted.body.request.status, 'قيد المراجعة');
      const duplicateSubmit = await request(app).post('/api/client/wallet/topup')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ fromPhone: '01012345682', amount: 125, method: 'vodafone_cash', reference: 'CLIENT-WALLET-TEST', idempotencyKey: 'client-wallet-test-key-001' });
      assert.equal(duplicateSubmit.status, 200);
      assert.equal(duplicateSubmit.body.request.id, submitted.body.request.id, 'retries with the same idempotency key must reuse the original request');
      const stored = await ClientTopupRequest.findById(submitted.body.request.id).lean();
      assert.ok(stored);
      assert.equal(stored.isCredited, false);
      assert.equal(stored.status, 'قيد المراجعة');
      const after = await Client.findById(clientId).lean();
      assert.equal(Number(after.walletBalance || 0), beforeBalance, 'a pending top-up must never change the client balance');

      const history = await request(app).get('/api/client/wallet')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(history.status, 200);
      assert.ok(history.body.topupRequests.some(item => item.id === String(stored._id)));
    });

    await test('client notifications support unread counts, single-read, read-all, and role isolation', async () => {
      const Notification = require('../models/Notification');
      const own = await Notification.create({
        recipientRole: 'client', recipientId: clientId, type: 'test', title: 'إشعار اختبار',
        message: 'رسالة اختبار', link: '/?tab=orders', readAt: null
      });
      await Notification.create({
        recipientRole: 'fanni', recipientId: clientId, type: 'test', title: 'إشعار فني',
        message: 'يجب ألا يظهر للعميل', link: '/fanni', readAt: null
      });
      const initial = await request(app).get('/api/notifications/client')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(initial.status, 200);
      assert.equal(initial.body.unreadCount, 1);
      assert.ok(initial.body.notifications.some(item => item.id === String(own._id)));
      assert.equal(initial.body.notifications.some(item => item.title === 'إشعار فني'), false);

      const readOne = await request(app).patch('/api/notifications/client/' + own._id + '/read')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(readOne.status, 200);
      const afterSingle = await request(app).get('/api/notifications/client')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(afterSingle.body.unreadCount, 0);

      await Notification.create([
        { recipientRole: 'client', recipientId: clientId, type: 'test', title: 'إشعار 2', message: 'رسالة 2' },
        { recipientRole: 'client', recipientId: clientId, type: 'test', title: 'إشعار 3', message: 'رسالة 3' }
      ]);
      const readAll = await request(app).patch('/api/notifications/client/read-all')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(readAll.status, 200);
      assert.equal(readAll.body.modified, 2);
      const afterAll = await request(app).get('/api/notifications/client')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(afterAll.body.unreadCount, 0);
    });

    await test('inactive notifications stay out of the inbox and refreshed store-order status replaces the old item', async () => {
      const Notification = require('../models/Notification');
      const { createNotification } = require('../utils/notifications');
      const relatedEntityId = new mongoose.Types.ObjectId();
      const dedupeKey = 'test-store-order-status:' + String(relatedEntityId);
      const first = await createNotification({
        recipientRole: 'client', recipientId: clientId, type: 'store_order_update',
        title: 'طلب جديد', message: 'طلب جهاز: تم التواصل', link: '/client?tab=store',
        dedupeKey, refreshExisting: true, relatedEntityType: 'store_order', relatedEntityId
      });
      assert.ok(first?._id);
      await Notification.updateOne({ _id: first._id }, { $set: { readAt: new Date() } });
      const refreshed = await createNotification({
        recipientRole: 'client', recipientId: clientId, type: 'store_order_update',
        title: 'تم اكتمال طلب المتجر', message: 'طلب جهاز: مكتمل',
        link: '/client?tab=store', dedupeKey, refreshExisting: true,
        relatedEntityType: 'store_order', relatedEntityId
      });
      assert.equal(String(refreshed._id), String(first._id), 'one notification record should be refreshed for this order');
      assert.equal(refreshed.message, 'طلب جهاز: مكتمل');
      assert.equal(refreshed.readAt, null, 'a status update should reset the current notification to unread');

      await Notification.updateOne({ _id: refreshed._id }, { $set: { isActive: false } });
      const inbox = await request(app).get('/api/notifications/client')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(inbox.status, 200);
      assert.equal(inbox.body.notifications.some(item => item.id === String(refreshed._id)), false);
      const readInactive = await request(app).patch('/api/notifications/client/' + refreshed._id + '/read')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(readInactive.status, 404, 'inactive notification cannot be marked read through the API');
    });

    await test('second client receives a distinct account', async () => {
      const r = await request(app).post('/api/client/register').send({
        name: 'عميل اختبار ثان', phone: '01012345679',
        password: 'TestPass456', confirmPassword: 'TestPass456'
      });
      assert.equal(r.status, 201);
      assert.notEqual(r.body.client.id, clientId);
      secondClientToken = r.body.token;
    });

    await test('client can change their own password only with the current password', async () => {
      const denied = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ currentPassword: 'WrongPass123', newPassword: 'NewPass12345', confirmPassword: 'NewPass12345' });
      assert.equal(denied.status, 400);
      const changed = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ currentPassword: 'TestPass123', newPassword: 'NewPass12345', confirmPassword: 'NewPass12345' });
      assert.equal(changed.status, 200);
      assert.ok(changed.body.token);
      const oldSession = await request(app).get('/api/client/me').set('Authorization', 'Bearer ' + clientToken);
      assert.equal(oldSession.status, 401, 'changing a password must revoke the previous client session');
      const returnedSession = await request(app).get('/api/client/me').set('Authorization', 'Bearer ' + changed.body.token);
      assert.equal(returnedSession.status, 200, 'the active device receives a replacement session');
      const login = await request(app).post('/api/client/login').send({ phone: '01012345678', password: 'NewPass12345' });
      assert.equal(login.status, 200);
      clientToken = login.body.token;
    });

    await test('support-managed recovery issues a one-time code and resets the client password', async () => {
      const bcrypt = require('bcryptjs');
      const jwt = require('jsonwebtoken');
      const Fanni = require('../models/Fanni');
      const admin = await Fanni.create({
        name: 'مدير الاختبار', phone: '01012345678', passwordHash: await bcrypt.hash('AdminTestPass123', 12),
        specialties: ['إدارة'], areas: ['الإدارة'], status: 'معتمد', role: 'admin'
      });
      adminToken = jwt.sign({ id: String(admin._id), role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h' });

      await test('admin imports store products from CSV in one validated batch and skips duplicates', async () => {
      const StoreProduct = require('../models/StoreProduct');
        const rows = [
          { rowNumber: 2, product: { name: 'CSV import unique product A', category: 'CSV import category', price: 125 } },
          { rowNumber: 3, product: { name: 'CSV import unique product B', category: 'CSV import category', price: 0 } },
          { rowNumber: 4, product: { name: 'CSV import unique product A', category: 'CSV import category', price: 125 } },
          { rowNumber: 5, product: { name: 'CSV row missing price', category: 'CSV import category' } }
        ];
        const denied = await request(app).post('/api/admin/store/products/import').send({ products: rows });
        assert.equal(denied.status, 401, 'bulk import must require an administrator session');

        const imported = await request(app).post('/api/admin/store/products/import')
          .set('Authorization', 'Bearer ' + adminToken).send({ products: rows });
        assert.equal(imported.status, 201, JSON.stringify(imported.body));
        assert.equal(imported.body.importedCount, 2);
        assert.equal(imported.body.duplicateCount, 1);
        assert.equal(imported.body.errorCount, 1);
        assert.equal(await StoreProduct.countDocuments({ category: 'CSV import category' }), 2);

        const repeated = await request(app).post('/api/admin/store/products/import')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ products: [{ rowNumber: 2, product: { name: 'CSV import unique product A', category: 'CSV import category', price: 125 } }] });
        assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
        assert.equal(repeated.body.importedCount, 0);
        assert.equal(repeated.body.duplicateCount, 1);
      });

      await test('store product images are uploaded to MongoDB GridFS and served through the API', async () => {
        const StoreProduct = require('../models/StoreProduct');
        const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
        const denied = await request(app).post('/api/admin/store/media')
          .set('Content-Type', 'image/png').send(pngSignature);
        assert.equal(denied.status, 401, 'media upload must require an administrator session');

        const uploaded = await request(app).post('/api/admin/store/media')
          .set('Authorization', 'Bearer ' + adminToken)
          .set('Content-Type', 'image/png').send(pngSignature);
        assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
        assert.match(uploaded.body.imageFileId, /^[a-f0-9]{24}$/i);
        assert.equal(uploaded.body.imageUrl, '/api/store/media/' + uploaded.body.imageFileId);

        const mismatched = await request(app).post('/api/admin/store/products')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ name: 'منتج صورة غير صالحة', price: 1, imageUrl: uploaded.body.imageUrl, imageFileId: '000000000000000000000000' });
        assert.equal(mismatched.status, 400, 'product records must not point at an unrelated GridFS file');

        const product = await request(app).post('/api/admin/store/products')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ name: 'منتج اختبار صورة MongoDB', category: 'أجهزة الاستقبال', price: 1, imageUrl: uploaded.body.imageUrl, imageFileId: uploaded.body.imageFileId });
        assert.equal(product.status, 201, JSON.stringify(product.body));
        assert.equal(product.body.product.category, 'أجهزة الاستقبال', 'admin product creation must persist its selected store category');

      const StoreOrder = require('../models/StoreOrder');
      const linkedProduct = await request(app).post('/api/admin/store/products')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ name: 'منتج مرتبط بطلب ملغي', category: 'اختبار الحذف', price: 25, type: 'subscription' });
      assert.equal(linkedProduct.status, 201, JSON.stringify(linkedProduct.body));
      const historicalOrder = await StoreOrder.create({
        product: linkedProduct.body.product._id,
        items: [{ product: linkedProduct.body.product._id, productName: linkedProduct.body.product.name, productType: 'subscription', unitPrice: 25, quantity: 1, total: 25 }],
        productName: linkedProduct.body.product.name, productType: 'subscription',
        unitPrice: 25, quantity: 1, total: 25, buyerRole: 'client', buyerId: clientId,
        buyerName: 'عميل اختبار الحذف', buyerPhone: '01000000000', status: 'ملغي'
      });
      const deletedLinkedProduct = await request(app).delete('/api/admin/store/products/' + linkedProduct.body.product._id)
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(deletedLinkedProduct.status, 200, JSON.stringify(deletedLinkedProduct.body));
      assert.equal(await StoreProduct.exists({ _id: linkedProduct.body.product._id }), null, 'linked product should be deleted after the admin confirms');
      const preservedHistoricalOrder = await StoreOrder.findById(historicalOrder._id).lean();
      assert.ok(preservedHistoricalOrder, 'deleting a product must not delete its historical order');
      assert.equal(preservedHistoricalOrder.productName, 'منتج مرتبط بطلب ملغي', 'historical order snapshot must remain intact');
        const publicCatalog = await request(app).get('/api/store/products');
        assert.equal(publicCatalog.status, 200, JSON.stringify(publicCatalog.body));
        const publicProduct = publicCatalog.body.products.find(item => String(item._id) === String(product.body.product._id));
        assert.equal(publicProduct?.category, 'أجهزة الاستقبال', 'the public catalog must expose product categories to browser and mobile clients');
        const fallbackCategory = publicCatalog.body.categories.find(item => item.name === 'أجهزة الاستقبال');
        assert.equal(fallbackCategory?.imageUrl, uploaded.body.imageUrl, 'without a custom category image, the category card must use a product image');
        assert.equal(fallbackCategory?.hasCustomImage, false);

        const deniedCategoryEdit = await request(app).put('/api/admin/store/categories/' + encodeURIComponent('أجهزة الاستقبال')).send({ name: 'قسم غير مصرح', imageUrl: '', imageFileId: null });
        assert.equal(deniedCategoryEdit.status, 401, 'category edits must require administrator authentication');
        // Legacy product rows can contain irregular whitespace although the admin displays a normalized category name.
        const legacyWhitespaceProduct = await StoreProduct.create({ name: 'منتج قسم بمسافات قديمة', category: '  أجهزة   الاستقبال  ', price: 2 });
        const categoryImage = await request(app).post('/api/admin/store/media?purpose=category')
          .set('Authorization', 'Bearer ' + adminToken)
          .set('Content-Type', 'image/png').send(pngSignature);
        assert.equal(categoryImage.status, 201, JSON.stringify(categoryImage.body));
        const renamedCategory = await request(app).put('/api/admin/store/categories/' + encodeURIComponent('أجهزة الاستقبال'))
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ name: 'أجهزة الاستقبال الرقمية', imageUrl: categoryImage.body.imageUrl, imageFileId: categoryImage.body.imageFileId });
        assert.equal(renamedCategory.status, 200, JSON.stringify(renamedCategory.body));
        assert.equal((await StoreProduct.findById(product.body.product._id).lean()).category, 'أجهزة الاستقبال الرقمية', 'renaming a category must update the products without deleting them');
        assert.equal((await StoreProduct.findById(legacyWhitespaceProduct._id).lean()).category, 'أجهزة الاستقبال الرقمية', 'renaming must also find legacy category values with extra whitespace');
        const renamedCatalog = await request(app).get('/api/store/products');
        const renamedCategoryCard = renamedCatalog.body.categories.find(item => item.name === 'أجهزة الاستقبال الرقمية');
        assert.equal(renamedCategoryCard?.imageUrl, categoryImage.body.imageUrl, 'the custom category image must be exposed to both app and browser clients');
        assert.equal(renamedCategoryCard?.hasCustomImage, true);
        const servedCategoryImage = await request(app).get(categoryImage.body.imageUrl);
        assert.equal(servedCategoryImage.status, 200, 'custom category images must be served even though they are not product images');
        const adminCatalog = await request(app).get('/api/admin/store/products').set('Authorization', 'Bearer ' + adminToken);
        assert.equal(adminCatalog.status, 200);
        assert.ok(adminCatalog.body.categories.some(item => item.name === 'أجهزة الاستقبال الرقمية'));

        const deletedCategory = await request(app).delete('/api/admin/store/categories/' + encodeURIComponent('أجهزة الاستقبال الرقمية'))
          .set('Authorization', 'Bearer ' + adminToken);
        assert.equal(deletedCategory.status, 200, JSON.stringify(deletedCategory.body));
        assert.equal(deletedCategory.body.movedProducts, 2, 'deleting a populated category must safely move all normalized products to the default category');
        assert.equal((await StoreProduct.findById(product.body.product._id).lean()).category, 'غير مصنف');
        assert.equal((await StoreProduct.findById(legacyWhitespaceProduct._id).lean()).category, 'غير مصنف', 'all products in the renamed category must remain safe when the category is deleted');
        assert.equal((await request(app).get(categoryImage.body.imageUrl)).status, 404, 'deleted category artwork must no longer be publicly served');
        const image = await request(app).get(uploaded.body.imageUrl);
        assert.equal(image.status, 200);
        assert.equal(image.headers['content-type'], 'image/png');
        assert.equal(Number(image.headers['content-length']), pngSignature.length);
        const Fanni = require('../models/Fanni');
        const registeredFanni = await Fanni.findOne({ phone: '01012345681', role: 'fanni' });
        assert.ok(registeredFanni, 'technician registration fixture must exist before private image access is tested');
        const privateIdentity = await request(app).get('/api/fanni/admin/' + registeredFanni._id + '/identity/front').set('Authorization', 'Bearer ' + adminToken);
        assert.equal(privateIdentity.status, 200, 'administrator can review the uploaded front image');
        assert.equal(privateIdentity.headers['content-type'], 'image/png');
        const deniedIdentity = await request(app).get('/api/fanni/admin/' + registeredFanni._id + '/identity/back');
        assert.equal(deniedIdentity.status, 401, 'identity images require administrator authentication');

        const invalid = await request(app).post('/api/admin/store/media')
          .set('Authorization', 'Bearer ' + adminToken)
          .set('Content-Type', 'image/png').send(Buffer.from('not-an-image'));
        assert.equal(invalid.status, 400);
      });


      await test('admin approves a client top-up once and writes a client wallet ledger entry', async () => {
        const Client = require('../models/Client');
        const ClientTopupRequest = require('../models/ClientTopupRequest');
        const WalletTransaction = require('../models/WalletTransaction');
        const pending = await ClientTopupRequest.findOne({ client: clientId, status: 'قيد المراجعة', isCredited: false });
        assert.ok(pending, 'client top-up fixture must be pending');
        const before = await Client.findById(clientId).lean();
        const beforeBalance = Number(before.walletBalance || 0);

        const accounts = await request(app).get('/api/admin/client-wallet/accounts')
          .set('Authorization', 'Bearer ' + adminToken);
        assert.equal(accounts.status, 200, JSON.stringify(accounts.body));
        assert.ok(accounts.body.accounts.some(item => String(item._id) === String(clientId)));
        assert.ok(accounts.body.accounts.every(item => item.name && item.phone && item.walletBalance !== undefined));

        const queue = await request(app).get('/api/admin/client-wallet/topup-requests')
          .set('Authorization', 'Bearer ' + adminToken);
        assert.equal(queue.status, 200);
        assert.ok(queue.body.requests.some(item => String(item._id) === String(pending._id)));

        const approved = await request(app).post('/api/admin/client-wallet/topup-requests/' + pending._id + '/approve')
          .set('Authorization', 'Bearer ' + adminToken).send({});
        assert.equal(approved.status, 200, JSON.stringify(approved.body));
        assert.equal(approved.body.balance, beforeBalance + Number(pending.amount));

        const after = await Client.findById(clientId).lean();
        assert.equal(Number(after.walletBalance), beforeBalance + Number(pending.amount));
        const ledger = await WalletTransaction.findOne({ client: clientId, type: 'client_topup', idempotencyKey: 'client-topup:' + String(pending._id) }).lean();
        assert.ok(ledger);
        assert.equal(Number(ledger.amount), Number(pending.amount));
        assert.equal(Number(ledger.balanceAfter), Number(after.walletBalance));

        const duplicate = await request(app).post('/api/admin/client-wallet/topup-requests/' + pending._id + '/approve')
          .set('Authorization', 'Bearer ' + adminToken).send({});
        assert.equal(duplicate.status, 409, 'a second approval must not credit the same request twice');
        const finalClient = await Client.findById(clientId).lean();
        assert.equal(Number(finalClient.walletBalance), Number(after.walletBalance));
        assert.equal(await WalletTransaction.countDocuments({ client: clientId, idempotencyKey: 'client-topup:' + String(pending._id) }), 1);
      });



      await test('admin credit endpoint records the adjustment and rejects the same operation key twice', async () => {
        const Client = require('../models/Client');
        const WalletTransaction = require('../models/WalletTransaction');
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 100 } });
        const payload = { amount: 50, reason: 'إضافة اختبار موثقة', idempotencyKey: 'wallet-credit-test-unique-key' };
        const credit = await request(app).post('/api/admin/clients/' + clientId + '/wallet/add-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(payload);
        assert.equal(credit.status, 200, JSON.stringify(credit.body));
        assert.equal(Number(credit.body.balance), 150);
        assert.match(credit.body.transactionNumber, /^HZW-[0-9A-F]{24}$/);
        const creditLedger = await WalletTransaction.findOne({ client: clientId, idempotencyKey: 'client-admin-credit:' + String(clientId) + ':wallet-credit-test-unique-key' }).lean();
        assert.equal(creditLedger.transactionNumber, credit.body.transactionNumber);
        const repeated = await request(app).post('/api/admin/clients/' + clientId + '/wallet/add-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(payload);
        assert.equal(repeated.status, 409);
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 150);
        assert.equal(await WalletTransaction.countDocuments({ client: clientId, idempotencyKey: 'client-admin-credit:' + String(clientId) + ':wallet-credit-test-unique-key' }), 1);
      });

      await test('admin can deduct client wallet without allowing a negative balance and settle the exact final balance', async () => {
        const Client = require('../models/Client');
        const WalletTransaction = require('../models/WalletTransaction');
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 500 } });
        const debit = await request(app).post('/api/admin/clients/' + clientId + '/wallet/deduct-balance')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ amount: 150, reason: 'خصم اختبار موثق', idempotencyKey: 'wallet-debit-test-unique-key' });
        assert.equal(debit.status, 200, JSON.stringify(debit.body));
        assert.equal(Number(debit.body.balance), 350);
        const debitLedger = await WalletTransaction.findOne({ client: clientId, type: 'client_admin_deduction' }).sort({ createdAt: -1 }).lean();
        assert.ok(debitLedger);
        assert.equal(Number(debitLedger.amount), -150);
        assert.equal(Number(debitLedger.balanceBefore), 500);
        assert.equal(Number(debitLedger.balanceAfter), 350);
        assert.match(debit.body.transactionNumber, /^HZW-[0-9A-F]{24}$/);
        assert.equal(debit.body.transactionNumber, debitLedger.transactionNumber);
        const repeatedDebit = await request(app).post('/api/admin/clients/' + clientId + '/wallet/deduct-balance')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ amount: 150, reason: 'خصم اختبار موثق', idempotencyKey: 'wallet-debit-test-unique-key' });
        assert.equal(repeatedDebit.status, 409, 'retrying the same operation key must not debit twice');
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 350);


        const excessiveDebit = await request(app).post('/api/admin/clients/' + clientId + '/wallet/deduct-balance')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ amount: 351, reason: 'اختبار منع الرصيد السالب', idempotencyKey: 'wallet-debit-insufficient-test-key' });
        assert.equal(excessiveDebit.status, 409);
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 350);

        const settlement = await request(app).post('/api/admin/clients/' + clientId + '/wallet/set-balance')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ balance: 200, reason: 'تسوية اختبار موثقة', idempotencyKey: 'wallet-settlement-test-unique-key' });
        assert.equal(settlement.status, 200, JSON.stringify(settlement.body));
        assert.equal(Number(settlement.body.balance), 200);
        assert.equal(Number(settlement.body.delta), -150);
        const settlementLedger = await WalletTransaction.findOne({ client: clientId, type: 'client_admin_settlement' }).sort({ createdAt: -1 }).lean();
        assert.ok(settlementLedger);
        assert.equal(Number(settlementLedger.amount), -150);
        assert.equal(Number(settlementLedger.balanceBefore), 350);
        assert.equal(Number(settlementLedger.balanceAfter), 200);
        assert.match(settlement.body.transactionNumber, /^HZW-[0-9A-F]{24}$/);
        assert.equal(settlement.body.transactionNumber, settlementLedger.transactionNumber);

        const invalidNegativeSettlement = await request(app).post('/api/admin/clients/' + clientId + '/wallet/set-balance')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ balance: -1, reason: 'اختبار رفض الرصيد السالب' });
        assert.equal(invalidNegativeSettlement.status, 400);
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 200);
      });

      await test('admin refunds held service payment to client wallet exactly once', async () => {
        const Client = require('../models/Client');
        const Order = require('../models/Order');
        const WalletTransaction = require('../models/WalletTransaction');
        const client = await Client.findByIdAndUpdate(clientId, { $set: { walletBalance: 10 } }, { new: true });
        const order = await Order.create({
          sn: 'SN998877', clientAccount: clientId, service: 'اختبار استرداد', area: 'المعادي',
          clientName: client.name, clientPhone: client.phone, status: 'تم اختيار فني',
          assignedFanni: admin._id, assignedFanniName: admin.name, acceptedOfferPrice: 250,
          clientPaymentStatus: 'held', clientPaymentAmount: 250, clientPaymentAt: new Date()
        });
        const refund = await request(app).post('/api/admin/client-wallet/orders/' + order.sn + '/refund')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ reason: 'إلغاء الخدمة بناءً على مراجعة الإدارة' });
        assert.equal(refund.status, 200, JSON.stringify(refund.body));
        assert.equal(refund.body.amount, 250);
        assert.equal(refund.body.balance, 260);
        const refundedOrder = await Order.findById(order._id).lean();
        assert.equal(refundedOrder.status, 'ملغي');
        assert.equal(refundedOrder.clientPaymentStatus, 'refunded');
        const ledger = await WalletTransaction.findOne({ order: order._id, type: 'client_refund' }).lean();
        assert.ok(ledger);
        assert.equal(ledger.amount, 250);
        assert.equal(ledger.balanceAfter, 260);
        const duplicate = await request(app).post('/api/admin/client-wallet/orders/' + order.sn + '/refund')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ reason: 'محاولة استرداد مكرر' });
        assert.equal(duplicate.status, 409);
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 260);
        assert.equal(await WalletTransaction.countDocuments({ order: order._id, type: 'client_refund' }), 1);
      });

      const adminPasswordChange = await request(app).post('/api/password-recovery/change/admin')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ currentPassword: 'AdminTestPass123', newPassword: 'AdminChangedPass123', confirmPassword: 'AdminChangedPass123' });
      assert.equal(adminPasswordChange.status, 200);
      assert.ok(adminPasswordChange.body.token);
      const oldAdminSession = await request(app).get('/api/admin/me').set('Authorization', 'Bearer ' + adminToken);
      assert.equal(oldAdminSession.status, 401);
      adminToken = adminPasswordChange.body.token;

      const browserLogin = await request(app).post('/api/admin/login')
        .send({ phone: '01012345678', password: 'AdminChangedPass123' });
      assert.equal(browserLogin.status, 200);
      const browserClaims = jwt.decode(browserLogin.body.token);
      assert.equal(browserClaims.client, undefined, 'browser token must not carry the CON client marker');
      assert.equal(browserClaims.exp - browserClaims.iat, 24 * 60 * 60, 'browser session remains at 24 hours');

      const conLogin = await request(app).post('/api/admin/con-login')
        .send({ phone: '01012345678', password: 'AdminChangedPass123' });
      assert.equal(conLogin.status, 200, 'CON login must accept the same active admin account');
      const conClaims = jwt.decode(conLogin.body.token);
      assert.equal(conClaims.client, 'sonaa-con');
      assert.equal(conClaims.aud, 'sonaa-con');
      assert.equal(conClaims.scope, 'admin');
      assert.equal(conClaims.exp - conClaims.iat, 30 * 24 * 60 * 60, 'CON session must last 30 days');

      const conMe = await request(app).get('/api/admin/me')
        .set('Authorization', 'Bearer ' + conLogin.body.token);
      assert.equal(conMe.status, 200, 'CON session must access admin APIs');
      const conPanel = await request(app).get('/api/admin/mobile-panel')
        .set('Authorization', 'Bearer ' + conLogin.body.token);
      assert.equal(conPanel.status, 200);
      assert.ok(conPanel.text.includes('window.__SONAA_CON_APP__ = true'));

      const conPushToken = await request(app).post('/api/notifications/admin/push-token')
        .set('Authorization', 'Bearer ' + conLogin.body.token)
        .send({ token: 'ExponentPushToken[sonaa-con-session-test]', platform: 'android' });
      assert.equal(conPushToken.status, 200, 'CON session must register native admin push tokens');

      const conCrossRole = await request(app).get('/api/fanni/me')
        .set('Authorization', 'Bearer ' + conLogin.body.token);
      assert.equal(conCrossRole.status, 401, 'CON token must not authenticate non-admin routes');

      const malformedConToken = jwt.sign({
        id: String(admin._id), role: 'admin', client: 'sonaa-con', scope: 'admin'
      }, process.env.JWT_SECRET, { expiresIn: '30d', audience: 'wrong-audience' });
      const rejectedConToken = await request(app).get('/api/admin/me')
        .set('Authorization', 'Bearer ' + malformedConToken);
      assert.equal(rejectedConToken.status, 401, 'CON marker with wrong audience must be rejected');

      const areaCountBeforeLegacyTechnician = await request(app).get('/api/areas');
      assert.equal(areaCountBeforeLegacyTechnician.status, 200);
      const previousMaadiCount = areaCountBeforeLegacyTechnician.body.technicianCountByArea?.['المعادي'] || 0;
      const fanni = await Fanni.create({
        name: 'فني اختبار', phone: '01012345680', passwordHash: await bcrypt.hash('FanniOldPass123', 12),
        specialties: ['خدمة تاريخية غير منشورة للاختبار'], areas: ['المعادي'], status: 'معتمد', role: 'fanni'
      });
      const legacyOnlyAreas = await request(app).get('/api/areas');
      assert.equal(legacyOnlyAreas.status, 200);
      assert.equal(legacyOnlyAreas.body.technicianCountByArea?.['المعادي'] || 0, previousMaadiCount,
        'approved technicians with only historical services must not increase the available technician count');
      await test('admin technician wallet deduction is atomic, audited, and visible in transaction history', async () => {
        const WalletTransaction = require('../models/WalletTransaction');
        await Fanni.updateOne({ _id: fanni._id }, { $set: { walletBalance: 300 } });
        const debitPayload = { amount: 75, reason: 'اختبار خصم إداري موثق', idempotencyKey: 'fanni-admin-debit-repeat-key-01' };
        const deduction = await request(app).post('/api/admin/fannis/' + fanni._id + '/deduct-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(debitPayload);
        assert.equal(deduction.status, 200, JSON.stringify(deduction.body));
        assert.equal(deduction.body.balance, 225);
        const repeatedDeduction = await request(app).post('/api/admin/fannis/' + fanni._id + '/deduct-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(debitPayload);
        assert.equal(repeatedDeduction.status, 200, JSON.stringify(repeatedDeduction.body));
        assert.equal(repeatedDeduction.body.duplicate, true);
        assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 225, 'retrying the same technician debit must not debit twice');
        const persisted = await Fanni.findById(fanni._id).lean();
        assert.ok(persisted.decisions.some(item => item.action === 'خصم إداري' && String(item.reason || '').includes('اختبار خصم إداري موثق')));
        const ledger = await WalletTransaction.findOne({ fanni: fanni._id, idempotencyKey: 'admin-fanni-debit:' + String(fanni._id) + ':' + debitPayload.idempotencyKey }).lean();
        assert.ok(ledger);
        assert.equal(ledger.balanceBefore, 300);
        assert.equal(ledger.balanceAfter, 225);
        assert.match(deduction.body.transactionNumber, /^HZW-[0-9A-F]{24}$/);
        assert.equal(deduction.body.transactionNumber, ledger.transactionNumber);
        assert.equal(repeatedDeduction.body.transactionNumber, ledger.transactionNumber);

        const insufficient = await request(app).post('/api/admin/fannis/' + fanni._id + '/deduct-balance')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ amount: 226, reason: 'اختبار منع الرصيد غير الكافي', idempotencyKey: 'fanni-admin-insufficient-key-01' });
        assert.equal(insufficient.status, 409);
        assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 225, 'insufficient balance must not change the wallet');

        const creditPayload = { amount: 40, reason: 'اختبار إضافة إدارية موثقة', idempotencyKey: 'fanni-admin-credit-repeat-key-01' };
        const credit = await request(app).post('/api/admin/fannis/' + fanni._id + '/add-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(creditPayload);
        assert.equal(credit.status, 200, JSON.stringify(credit.body));
        assert.equal(credit.body.balance, 265);
        const creditLedger = await WalletTransaction.findOne({ fanni: fanni._id, idempotencyKey: 'admin-fanni-credit:' + String(fanni._id) + ':' + creditPayload.idempotencyKey }).lean();
        assert.ok(creditLedger);
        assert.equal(credit.body.transactionNumber, creditLedger.transactionNumber);
        const repeatedCredit = await request(app).post('/api/admin/fannis/' + fanni._id + '/add-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(creditPayload);
        assert.equal(repeatedCredit.status, 200, JSON.stringify(repeatedCredit.body));
        assert.equal(repeatedCredit.body.duplicate, true);
        assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 265, 'retrying the same technician credit must not credit twice');

        const settlementPayload = { amount: 200, reason: 'اختبار تسوية إدارية موثقة', idempotencyKey: 'fanni-admin-set-repeat-key-01' };
        const settlement = await request(app).post('/api/admin/fannis/' + fanni._id + '/set-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(settlementPayload);
        assert.equal(settlement.status, 200, JSON.stringify(settlement.body));
        assert.equal(settlement.body.balance, 200);
        const settlementLedger = await WalletTransaction.findOne({ fanni: fanni._id, idempotencyKey: 'admin-fanni-set:' + String(fanni._id) + ':' + settlementPayload.idempotencyKey }).lean();
        assert.ok(settlementLedger);
        assert.equal(settlement.body.transactionNumber, settlementLedger.transactionNumber);
        const repeatedSettlement = await request(app).post('/api/admin/fannis/' + fanni._id + '/set-balance')
          .set('Authorization', 'Bearer ' + adminToken).send(settlementPayload);
        assert.equal(repeatedSettlement.status, 200, JSON.stringify(repeatedSettlement.body));
        assert.equal(repeatedSettlement.body.duplicate, true);
        assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 200, 'retrying the same technician settlement must not repeat it');

        const history = await request(app).get('/api/admin/wallet/transactions/' + fanni._id)
          .set('Authorization', 'Bearer ' + adminToken);
        assert.equal(history.status, 200, JSON.stringify(history.body));
        assert.ok(history.body.transactions.some(item => String(item._id) === String(ledger._id)), 'technician ledger endpoint must return the new deduction');
      });

      const oldFanniToken = jwt.sign({ id: String(fanni._id), role: 'fanni' }, process.env.JWT_SECRET, { expiresIn: '30d' });
      const fanniPasswordReset = await request(app).patch('/api/admin/fannis/' + fanni._id + '/password')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ newPassword: 'FanniNewPass123', confirmPassword: 'FanniNewPass123' });
      assert.equal(fanniPasswordReset.status, 200);
      const revokedFanniSession = await request(app).get('/api/fanni/me').set('Authorization', 'Bearer ' + oldFanniToken);
      assert.equal(revokedFanniSession.status, 401);
      const fanniNewLogin = await request(app).post('/api/fanni/login').send({ phone: '01012345680', password: 'FanniNewPass123' });
      assert.equal(fanniNewLogin.status, 200);
      assert.deepEqual(fanniNewLogin.body.user.specialties, [], 'login payload must not expose retired specialties');
      const activeFanniSession = await request(app).get('/api/fanni/me').set('Authorization', 'Bearer ' + fanniNewLogin.body.token);
      assert.equal(activeFanniSession.status, 200);
      assert.deepEqual(activeFanniSession.body.specialties, [], 'historical specialties stay in storage but are hidden from the technician self-service payload');
      const adminFanniProfile = await request(app).get('/api/admin/fannis/' + fanni._id + '/profile').set('Authorization', 'Bearer ' + adminToken);
      assert.equal(adminFanniProfile.status, 200);
      assert.deepEqual(adminFanniProfile.body.fanni.specialties, [], 'admin profile editor must receive only active services');
      assert.deepEqual((await Fanni.findById(fanni._id).lean()).specialties, ['خدمة تاريخية غير منشورة للاختبار'], 'historical specialties must remain preserved in the database');

      await test('admin technician trust and visibility controls save their decision history', async () => {
        const response = await request(app).patch('/api/admin/fannis/' + fanni._id + '/profile-controls')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({
            trustScore: 77,
            isVerified: true,
            isFeatured: true,
            featuredUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
          });
        assert.equal(response.status, 200, JSON.stringify(response.body));
        const Fanni = require('../models/Fanni');
        const persisted = await Fanni.findById(fanni._id).lean();
        assert.equal(persisted.trustScore, 77);
        assert.equal(persisted.isVerified, true);
        assert.equal(persisted.isFeatured, true);
        assert.ok(persisted.decisions.some(item => item.action === 'تعديل الثقة والظهور'));
      });

      await test('technician profile edit request persists and appears in the admin review queue', async () => {
        const edit = await request(app).patch('/api/fanni/me')
          .set('Authorization', 'Bearer ' + fanniNewLogin.body.token)
          .send({ phone: '01012345680', specialties: ['صيانة دش'], areas: ['مدينة نصر'] });
        assert.equal(edit.status, 200, JSON.stringify(edit.body));
        assert.ok(edit.body.pendingProfileChange?.requestedAt);
        const Fanni = require('../models/Fanni');
        const persisted = await Fanni.findById(fanni._id).lean();
        assert.equal(persisted.pendingProfileChange.phone, '01012345680');
        assert.deepEqual(persisted.pendingProfileChange.areas, ['مدينة نصر']);
        assert.deepEqual(persisted.pendingProfileChange.specialties, ['خدمة تاريخية غير منشورة للاختبار', 'صيانة دش'], 'legacy specialties must remain stored while the new service is requested');
        const queue = await request(app).get('/api/admin/fanni-profile-edits')
          .set('Authorization', 'Bearer ' + adminToken);
        assert.equal(queue.status, 200, JSON.stringify(queue.body));
        assert.ok(queue.body.requests.some(item => String(item._id) === String(fanni._id)));
      });

      const issuedFanniSupport = await request(app).post('/api/password-recovery/admin/support-passwords')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ role: 'fanni', accountId: String(fanni._id) });
      assert.equal(issuedFanniSupport.status, 201);
      assert.ok(issuedFanniSupport.body.supportPassword);
      const fanniSupportLogin = await request(app).post('/api/fanni/login')
        .send({ phone: '01012345680', password: issuedFanniSupport.body.supportPassword });
      assert.equal(fanniSupportLogin.status, 200);
      assert.equal(fanniSupportLogin.body.mustChangePassword, true);
      const blockedFanniSession = await request(app).get('/api/fanni/me')
        .set('Authorization', 'Bearer ' + fanniSupportLogin.body.token);
      assert.equal(blockedFanniSession.status, 403);
      const changedFanniSupportPassword = await request(app).post('/api/password-recovery/change/fanni')
        .set('Authorization', 'Bearer ' + fanniSupportLogin.body.token)
        .send({ newPassword: 'FanniAfterSupport123', confirmPassword: 'FanniAfterSupport123' });
      assert.equal(changedFanniSupportPassword.status, 200);
      const reusedFanniSupport = await request(app).post('/api/fanni/login')
        .send({ phone: '01012345680', password: issuedFanniSupport.body.supportPassword });
      assert.equal(reusedFanniSupport.status, 401);
      const activeFanniAfterSupport = await request(app).get('/api/fanni/me')
        .set('Authorization', 'Bearer ' + changedFanniSupportPassword.body.token);
      assert.equal(activeFanniAfterSupport.status, 200);

      const oldClientSessionBeforeAdminReset = clientToken;
      const clientAdminReset = await request(app).patch('/api/admin/clients/01012345678/password')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ newPassword: 'AdminResetPass123', confirmPassword: 'AdminResetPass123' });
      assert.equal(clientAdminReset.status, 200);
      const clientSessionAfterAdminReset = await request(app).get('/api/client/me').set('Authorization', 'Bearer ' + oldClientSessionBeforeAdminReset);
      assert.equal(clientSessionAfterAdminReset.status, 401);
      const clientLoginAfterAdminReset = await request(app).post('/api/client/login').send({ phone: '01012345678', password: 'AdminResetPass123' });
      assert.equal(clientLoginAfterAdminReset.status, 200);
      clientToken = clientLoginAfterAdminReset.body.token;

      const issuedClientSupport = await request(app).post('/api/password-recovery/admin/support-passwords')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ role: 'client', accountId: String(clientId) });
      assert.equal(issuedClientSupport.status, 201);
      assert.ok(issuedClientSupport.body.supportPassword);
      const issuedAdminAsFanni = await request(app).post('/api/password-recovery/admin/support-passwords')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ role: 'fanni', accountId: String(admin._id) });
      assert.equal(issuedAdminAsFanni.status, 404, 'admin accounts must never receive technician support passwords');
      const reissuedClientSupport = await request(app).post('/api/password-recovery/admin/support-passwords')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ role: 'client', accountId: String(clientId) });
      assert.equal(reissuedClientSupport.status, 201);
      const staleSupportLogin = await request(app).post('/api/client/login')
        .send({ phone: '01012345678', password: issuedClientSupport.body.supportPassword });
      assert.equal(staleSupportLogin.status, 401, 'issuing a replacement must revoke the previous unused password');
      const revealedClientSupport = await request(app).get('/api/password-recovery/admin/support-passwords?role=client&accountId=' + clientId)
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(revealedClientSupport.status, 200);
      const revealedSecret = await request(app).get('/api/password-recovery/admin/support-passwords/' + revealedClientSupport.body.id + '/reveal')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(revealedSecret.status, 200);
      assert.equal(revealedSecret.body.supportPassword, reissuedClientSupport.body.supportPassword);
      const clientSupportLogin = await request(app).post('/api/client/login')
        .send({ phone: '01012345678', password: reissuedClientSupport.body.supportPassword });
      assert.equal(clientSupportLogin.status, 200);
      assert.equal(clientSupportLogin.body.mustChangePassword, true);
      const blockedClientSession = await request(app).get('/api/client/me')
        .set('Authorization', 'Bearer ' + clientSupportLogin.body.token);
      assert.equal(blockedClientSession.status, 403);
      const changedClientSupportPassword = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + clientSupportLogin.body.token)
        .send({ newPassword: 'ClientAfterSupport123', confirmPassword: 'ClientAfterSupport123' });
      assert.equal(changedClientSupportPassword.status, 200);
      const reusedClientSupport = await request(app).post('/api/client/login')
        .send({ phone: '01012345678', password: issuedClientSupport.body.supportPassword });
      assert.equal(reusedClientSupport.status, 401);
      const activeClientAfterSupport = await request(app).get('/api/client/me')
        .set('Authorization', 'Bearer ' + changedClientSupportPassword.body.token);
      assert.equal(activeClientAfterSupport.status, 200);
      clientToken = changedClientSupportPassword.body.token;

      const forceClient = await request(app).post('/api/admin/clients/01012345678/force-password-change')
        .set('Authorization', 'Bearer ' + adminToken).send({});
      assert.equal(forceClient.status, 200, JSON.stringify(forceClient.body));
      const revokedClientSession = await request(app).get('/api/client/me')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(revokedClientSession.status, 401);
      const forcedClientLogin = await request(app).post('/api/client/login')
        .send({ phone: '01012345678', password: 'ClientAfterSupport123' });
      assert.equal(forcedClientLogin.status, 200);
      assert.equal(forcedClientLogin.body.mustChangePassword, true);
      const forcedClientBlocked = await request(app).get('/api/client/me')
        .set('Authorization', 'Bearer ' + forcedClientLogin.body.token);
      assert.equal(forcedClientBlocked.status, 403);
      const forcedClientSamePassword = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + forcedClientLogin.body.token)
        .send({ newPassword: 'ClientAfterSupport123', confirmPassword: 'ClientAfterSupport123' });
      assert.equal(forcedClientSamePassword.status, 400, 'forced client password change must reject the existing password');
      const forcedClientChanged = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + forcedClientLogin.body.token)
        .send({ newPassword: 'ClientForcedChange123', confirmPassword: 'ClientForcedChange123' });
      assert.equal(forcedClientChanged.status, 200, 'admin-forced client change must not require current password');
      const clientSelfChangeWithoutOld = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + forcedClientChanged.body.token)
        .send({ newPassword: 'ClientSelfChange123', confirmPassword: 'ClientSelfChange123' });
      assert.equal(clientSelfChangeWithoutOld.status, 400, 'self-initiated client password change must still require current password');
      const clientSelfChangeWithOld = await request(app).post('/api/password-recovery/change/client')
        .set('Authorization', 'Bearer ' + forcedClientChanged.body.token)
        .send({ currentPassword: 'ClientForcedChange123', newPassword: 'ClientSelfChange123', confirmPassword: 'ClientSelfChange123' });
      assert.equal(clientSelfChangeWithOld.status, 200);

      const targetFanni = await Fanni.findOne({ phone: '01012345680', role: 'fanni' });
      assert.ok(targetFanni);
      const forceFanni = await request(app).post('/api/admin/fannis/' + targetFanni._id + '/force-password-change')
        .set('Authorization', 'Bearer ' + adminToken).send({});
      assert.equal(forceFanni.status, 200, JSON.stringify(forceFanni.body));
      const fanniForcedLogin = await request(app).post('/api/fanni/login')
        .send({ phone: '01012345680', password: 'FanniAfterSupport123' });
      assert.equal(fanniForcedLogin.status, 200);
      assert.equal(fanniForcedLogin.body.mustChangePassword, true);
      const fanniForcedBlocked = await request(app).get('/api/fanni/me')
        .set('Authorization', 'Bearer ' + fanniForcedLogin.body.token);
      assert.equal(fanniForcedBlocked.status, 403);
      const fanniForcedSamePassword = await request(app).post('/api/password-recovery/change/fanni')
        .set('Authorization', 'Bearer ' + fanniForcedLogin.body.token)
        .send({ newPassword: 'FanniAfterSupport123', confirmPassword: 'FanniAfterSupport123' });
      assert.equal(fanniForcedSamePassword.status, 400, 'forced technician password change must reject the existing password');
      const fanniForcedChanged = await request(app).post('/api/password-recovery/change/fanni')
        .set('Authorization', 'Bearer ' + fanniForcedLogin.body.token)
        .send({ newPassword: 'FanniForcedChange123', confirmPassword: 'FanniForcedChange123' });
      assert.equal(fanniForcedChanged.status, 200, 'admin-forced technician change must not require current password');
      const fanniSelfChangeWithoutOld = await request(app).post('/api/password-recovery/change/fanni')
        .set('Authorization', 'Bearer ' + fanniForcedChanged.body.token)
        .send({ newPassword: 'FanniSelfChange123', confirmPassword: 'FanniSelfChange123' });
      assert.equal(fanniSelfChangeWithoutOld.status, 400, 'self-initiated technician password change must still require current password');
      const fanniSelfChangeWithOld = await request(app).post('/api/password-recovery/change/fanni')
        .set('Authorization', 'Bearer ' + fanniForcedChanged.body.token)
        .send({ currentPassword: 'FanniForcedChange123', newPassword: 'FanniSelfChange123', confirmPassword: 'FanniSelfChange123' });
      assert.equal(fanniSelfChangeWithOld.status, 200);

      const cancelClientForce = await request(app).delete('/api/admin/clients/01012345678/force-password-change')
        .set('Authorization', 'Bearer ' + adminToken).send({});
      assert.equal(cancelClientForce.status, 200);
      const cancelFanniForce = await request(app).delete('/api/admin/fannis/' + targetFanni._id + '/force-password-change')
        .set('Authorization', 'Bearer ' + adminToken).send({});
      assert.equal(cancelFanniForce.status, 200);

      const opened = await request(app).post('/api/password-recovery/request')
        .send({ role: 'client', phone: '01012345678' });
      assert.equal(opened.status, 201);
      assert.ok(opened.body.recoveryToken);
      assert.ok(opened.body.requestId);

      const duplicateRequest = await request(app).post('/api/password-recovery/request')
        .send({ role: 'client', phone: '01012345678' });
      assert.equal(duplicateRequest.status, 409);
      assert.equal(duplicateRequest.body.recoveryToken, undefined, 'a phone-number-only retry must never reveal the existing ticket bearer token');

      const queue = await request(app).get('/api/password-recovery/admin/requests')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(queue.status, 200);
      const item = queue.body.recoveries.find(x => x.id === opened.body.requestId);
      assert.ok(item);

      const adminQuestion = await request(app).post('/api/password-recovery/admin/requests/' + opened.body.requestId + '/reply')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ text: 'من فضلك اذكر تفاصيل تساعدنا على التحقق من ملكية الحساب.' });
      assert.equal(adminQuestion.status, 200);
      assert.equal(adminQuestion.body.recovery.status, 'بانتظار رد المستخدم');
      assert.ok(adminQuestion.body.recovery.messages.some(m => m.text === 'من فضلك اذكر تفاصيل تساعدنا على التحقق من ملكية الحساب.'));

      const userReply = await request(app).post('/api/password-recovery/request/' + opened.body.requestId + '/messages')
        .set('X-Recovery-Token', opened.body.recoveryToken)
        .send({ text: 'هذه بيانات إضافية للتحقق من ملكية الحساب.' });
      assert.equal(userReply.status, 200);
      assert.equal(userReply.body.recovery.status, 'قيد التحقق');
      assert.ok(userReply.body.recovery.messages.some(m => m.text === 'هذه بيانات إضافية للتحقق من ملكية الحساب.'));

      const issued = await request(app).post('/api/password-recovery/admin/requests/' + opened.body.requestId + '/issue-code')
        .set('Authorization', 'Bearer ' + adminToken).send({});
      assert.equal(issued.status, 200);
      assert.match(issued.body.code, /^\d{6}$/);

      const sent = await request(app).post('/api/password-recovery/admin/requests/' + opened.body.requestId + '/reply')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ text: 'رمز استعادة كلمة المرور: ' + issued.body.code });
      assert.equal(sent.status, 200);
      assert.equal(sent.body.recovery.status, 'تم التحقق');
      assert.ok(sent.body.recovery.messages.some(m => String(m.text).includes(issued.body.code)), 'the user-facing support transcript should show the issued code');
      const PasswordRecovery = require('../models/PasswordRecovery');
      const storedRecovery = await PasswordRecovery.findById(opened.body.requestId).lean();
      const storedCodeMessage = storedRecovery.messages.find(m => String(m.text).startsWith('__SONAA_RECOVERY_SECRET_V1__:'));
      assert.ok(storedCodeMessage, 'the code message must be encrypted at rest');
      assert.equal(storedCodeMessage.text.includes(issued.body.code), false);

      const verified = await request(app).post('/api/password-recovery/request/' + opened.body.requestId + '/verify-code')
        .set('X-Recovery-Token', opened.body.recoveryToken).send({ code: issued.body.code });
      assert.equal(verified.status, 200);

      const reset = await request(app).post('/api/password-recovery/request/' + opened.body.requestId + '/reset-password')
        .set('X-Recovery-Token', opened.body.recoveryToken)
        .send({ newPassword: 'RecoveredPass123', confirmPassword: 'RecoveredPass123' });
      assert.equal(reset.status, 200);
      const staleSessionAfterRecovery = await request(app).get('/api/client/me').set('Authorization', 'Bearer ' + clientToken);
      assert.equal(staleSessionAfterRecovery.status, 401, 'support recovery must revoke every previous client session');

      const oldLogin = await request(app).post('/api/client/login').send({ phone: '01012345678', password: 'AdminResetPass123' });
      assert.equal(oldLogin.status, 401);
      const newLogin = await request(app).post('/api/client/login').send({ phone: '01012345678', password: 'RecoveredPass123' });
      assert.equal(newLogin.status, 200);
      clientToken = newLogin.body.token;
    });

    await test('support endpoints reject unauthenticated users', async () => {
      const r = await request(app).get('/api/support/client');
      assert.equal(r.status, 401);
    });

    await test('client can create a support case and persist its first message', async () => {
      const r = await request(app).post('/api/support/client')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ subject: 'اختبار الدعم', text: 'أحتاج مساعدة في طلب الخدمة' });
      assert.equal(r.status, 201);
      assert.ok(r.body.supportCase._id);
      assert.equal(r.body.supportCase.messages.length, 1);
      assert.equal(r.body.supportCase.messages[0].text, 'أحتاج مساعدة في طلب الخدمة');
      supportCaseId = r.body.supportCase._id;
    });

    await test('client can retrieve their own support case', async () => {
      const r = await request(app).get('/api/support/client/' + supportCaseId)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(r.status, 200);
      assert.equal(String(r.body.supportCase._id), String(supportCaseId));
    });

    await test('another client cannot read a support case they do not own', async () => {
      const r = await request(app).get('/api/support/client/' + supportCaseId)
        .set('Authorization', 'Bearer ' + secondClientToken);
      assert.equal(r.status, 404);
    });

    await test('empty support message is rejected', async () => {
      const r = await request(app).post('/api/support/client/' + supportCaseId + '/messages')
        .set('Authorization', 'Bearer ' + clientToken).send({ text: '   ' });
      assert.equal(r.status, 400);
    });

    await test('support follow-up message is saved in the same conversation', async () => {
      const r = await request(app).post('/api/support/client/' + supportCaseId + '/messages')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ text: 'هذه رسالة متابعة للاختبار' });
      assert.equal(r.status, 200);
      assert.ok(r.body.supportCase.messages.some(m => m.text === 'هذه رسالة متابعة للاختبار'));
      assert.equal(r.body.supportCase.needsHuman, true, 'owner follow-up should return the case to the human-support queue');
    });

    await test('support admin replies return the case to the user and duplicate opens reuse the same case', async () => {
      const reply = await request(app).post('/api/support/admin/' + supportCaseId + '/reply')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ text: 'تم استلام طلبك وجارٍ متابعة المشكلة.' });
      assert.equal(reply.status, 200);
      assert.equal(reply.body.supportCase.status, 'بانتظار رد المستخدم');
      assert.equal(reply.body.supportCase.needsHuman, false);

      const ownerView = await request(app).get('/api/support/client/' + supportCaseId)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(ownerView.status, 200);
      assert.ok(ownerView.body.supportCase.messages.some(item => item.text === 'تم استلام طلبك وجارٍ متابعة المشكلة.'));

      const duplicate = await request(app).post('/api/support/client')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ subject: 'طلب دعم مكرر', text: 'رسالة جديدة على المحادثة المفتوحة' });
      assert.equal(duplicate.status, 200);
      assert.equal(duplicate.body.existing, true);
      assert.equal(String(duplicate.body.supportCase._id), String(supportCaseId));
    });

    await test('visual editor and all editor-only APIs are completely removed', async () => {
      const AdminConfig = require('../models/AdminConfig');
      const adminRoutes = fs.readFileSync(path.join(__dirname, '../routes/admin.js'), 'utf8');
      const adminPage = fs.readFileSync(path.join(__dirname, '../../frontend/admin.html'), 'utf8');
      const bootstrap = fs.readFileSync(path.join(__dirname, '../../frontend/js/preview-bootstrap.js'), 'utf8');
      for (const page of ['admin', 'client', 'fanni', 'password', 'support']) {
        assert.equal(AdminConfig.schema.paths[page + 'UiLayout'], undefined, page + ' must not retain an editor layout schema field');
      }
      assert.doesNotMatch(adminRoutes, /createAdminUiLayoutRouter|ui-layout/);
      assert.doesNotMatch(adminPage, /editor\.html|editor\.js|palette-preview/);
      assert.match(adminPage, /preview-bootstrap\.js.*data-sonaa-page=\"admin\"/);
      for (const file of [
        '../../frontend/editor.html', '../../frontend/editor.backup.html',
        '../../frontend/js/editor.js', '../../frontend/palette-preview.html',
        '../../frontend/js/ui-layout-loader.js', '../../frontend/js/shared-editor-bridge.js',
        '../../frontend/js/shared-preview-links.js'
      ]) {
        assert.equal(fs.existsSync(path.join(__dirname, file)), false, file + ' must be deleted');
      }
      assert.match(bootstrap, /window\.__SONAA_PAGE_ROLE__ = 'admin'/);
      assert.doesNotMatch(bootstrap, /IS_EDITOR_PREVIEW|PREVIEW_REQUESTED_TAB|SONAA_SKIP_AUTH_REDIRECT|SONAA_FORCE_PREVIEW_TAB/);
    });

    await test('admin API rejects requests without a token', async () => {
      const r = await request(app).get('/api/admin/settings');
      assert.equal(r.status, 401);
    });

    await test('invalid JWT is rejected', async () => {
      const r = await request(app).get('/api/support/client')
        .set('Authorization', 'Bearer definitely-not-a-jwt');
      assert.equal(r.status, 401);
    });

    await test('client token cannot authenticate as a technician', async () => {
      const r = await request(app).get('/api/orders/available')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(r.status, 401);
    });

    await test('admin settings save reports the actual maintenance state and persists the toggle', async () => {
      const AdminConfig = require('../models/AdminConfig');
      const { resetMaintenanceCache } = require('../utils/maintenanceCache');
      let config = await AdminConfig.findOne({ key: 'main' });
      if (!config) config = await AdminConfig.create({ key: 'main' });
      const previous = config.settings.toObject ? config.settings.toObject() : { ...config.settings };
      const payload = {
        siteName: previous.siteName || 'ساتڤيو',
        maintenanceMessage: previous.maintenanceMessage || '',
        maxFanniSignupAttempts: previous.maxFanniSignupAttempts || 5,
        walletPhone1: previous.walletPhone1 || '',
        walletPhone2: previous.walletPhone2 || ''
      };
      try {
        const disabled = await request(app).put('/api/admin/settings')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ ...payload, maintenance: false });
        assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
        assert.match(disabled.body.message, /وضع الصيانة غير مفعّل/);
        assert.equal(disabled.body.settings.maintenance, false);

        const enabled = await request(app).put('/api/admin/settings')
          .set('Authorization', 'Bearer ' + adminToken)
          .send({ ...payload, maintenance: true });
        assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
        assert.match(enabled.body.message, /وضع الصيانة مفعّل/);
        assert.equal(enabled.body.settings.maintenance, true);

        const persisted = await AdminConfig.findOne({ key: 'main' }).lean();
        assert.equal(persisted.settings.maintenance, true, 'maintenance toggle must persist to MongoDB');
      } finally {
        config.settings = previous;
        await config.save();
        resetMaintenanceCache();
      }
    });

    await test('legacy site name is presented as SATVIEW without mutating stored settings', async () => {
      const AdminConfig = require('../models/AdminConfig');
      let config = await AdminConfig.findOne({ key: 'main' });
      if (!config) config = await AdminConfig.create({ key: 'main' });
      const previousSiteName = config.settings.siteName;
      try {
        config.settings.siteName = 'صُنّاع';
        await config.save();
        const response = await request(app).get('/api/admin/settings').set('Authorization', 'Bearer ' + adminToken);
        assert.equal(response.status, 200);
        assert.equal(response.body.settings.siteName, 'ساتڤيو');
        const persisted = await AdminConfig.findOne({ key: 'main' }).lean();
        assert.equal(persisted.settings.siteName, 'صُنّاع', 'GET must not rewrite persisted settings');
      } finally {
        config.settings.siteName = previousSiteName || 'ساتڤيو';
        await config.save();
      }
    });

    await test('client account screens use SATVIEW branding', async () => {
      const clientAccount = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-account.js'), 'utf8');
      assert.ok(clientAccount.includes('ساتڤيو'));
      assert.equal(clientAccount.includes('صُنّاع'), false);
    });

    // The maintenance-toggle test intentionally exercises the enabled state.
    // Explicitly restore the public API baseline before order-flow integration tests.
    {
      const AdminConfig = require('../models/AdminConfig');
      const { resetMaintenanceCache } = require('../utils/maintenanceCache');
      const config = await AdminConfig.findOne({ key: 'main' });
      config.settings.maintenance = false;
      await config.save();
      resetMaintenanceCache();
    }

    await test('owner service catalog shows hidden and custom services while public catalog exposes active services only', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      assert.equal(ALL_SERVICES.length, 8);
      const hiddenBuiltIn = await Service.create({ name: ALL_SERVICES[0], category: 'دش وكاميرات وشاشات', isActive: false });
      const customActive = await Service.create({ name: 'كهرباء', category: 'خدمات منزلية', isActive: true, isPublic: true });
      const customHidden = await Service.create({ name: 'سباكة', category: 'خدمات منزلية', isActive: false, isPublic: false });
      const legacyUnpublished = await Service.create({ name: 'سباك منازل', category: 'السباكة', isActive: true, createdAt: new Date('2026-10-21T00:00:00.000Z') });
      try {
        const publicCatalog = await request(app).get('/api/services');
        assert.equal(publicCatalog.status, 200);
        assert.ok(publicCatalog.body.services.includes('كهرباء'), 'new active services must appear without code changes');
        assert.ok(!publicCatalog.body.services.includes('سباكة'), 'hidden services must stay unavailable publicly');
        assert.ok(!publicCatalog.body.services.includes('سباك منازل'), 'old Sonaa services must not become public by default');
        assert.ok(!publicCatalog.body.services.includes(ALL_SERVICES[0]), 'a hidden built-in service must stay hidden publicly');
        const adminCatalog = await request(app).get('/api/admin/services').set('Authorization', 'Bearer ' + adminToken);
        assert.equal(adminCatalog.status, 200);
        const adminServices = adminCatalog.body.services;
        assert.ok(adminServices.some(service => service.name === 'كهرباء' && service.isActive === true));
        assert.ok(adminServices.some(service => service.name === 'سباكة' && service.isActive === false));
        assert.ok(adminServices.some(service => service.name === 'سباك منازل' && service.isActive === false), 'old Sonaa services must appear as hidden in the owner console');
        assert.ok(adminServices.some(service => service.name === ALL_SERVICES[0] && service.isActive === false), 'hidden built-in services must remain visible to the owner');
      } finally {
        await Service.deleteMany({ _id: { $in: [hiddenBuiltIn._id, customActive._id, customHidden._id, legacyUnpublished._id] } });
      }
    });

    await test('order creation rejects an unknown service', async () => {
      const r = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service: 'خدمة غير موجودة للاختبار', area: 'المعادي',
          address: 'شارع التحرير 10', description: 'أحتاج فني لصيانة الخدمة في المنزل'
        });
      assert.equal(r.status, 400);
    });

    await test('order creation blocks phone numbers embedded in description', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const r = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service: ALL_SERVICES[0], area: 'المعادي', address: 'شارع التحرير 10',
          description: 'اتصل بي على 01012345678 من فضلك'
        });
      assert.equal(r.status, 400);
    });

    await test('legacy orders remain stored but cannot be published to technicians', async () => {
      const Order = require('../models/Order');
      const legacyOrder = await Order.create({ sn: 'SN999991', service: 'صيانة تكييف', area: 'المعادي', clientPhone: '01012345678', status: 'قيد المراجعة' });
      const response = await request(app).post('/api/orders/admin/' + legacyOrder.sn + '/publish').set('Authorization', 'Bearer ' + adminToken);
      assert.equal(response.status, 409, JSON.stringify(response.body));
      const persisted = await Order.findById(legacyOrder._id).lean();
      assert.equal(persisted.status, 'قيد المراجعة');
      assert.equal(persisted.service, 'صيانة تكييف');
    });

    await test('admin order correction rejects historical services', async () => {
      const response = await request(app).patch('/api/admin/orders/SN999991/correct')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ clientPhone: '01012345678', service: 'صيانة تكييف', area: 'المعادي' });
      assert.equal(response.status, 400, JSON.stringify(response.body));
    });

    await test('order creation rejects historical services', async () => {
      const r = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service: 'صيانة تكييف', area: 'المعادي', address: 'شارع التحرير 10',
          description: 'أحتاج فني لصيانة الخدمة في المنزل'
        });
      assert.equal(r.status, 400, 'historical services must not be accepted for new orders');
    });

    await test('valid order returns tracking code and omits customer phone from public payload', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const r = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service: ALL_SERVICES[0], area: 'المعادي', address: 'شارع التحرير 10',
          description: 'أحتاج فني لصيانة الخدمة في المنزل', paymentMethod: 'cash'
        });
      assert.equal(r.status, 201);
      assert.match(r.body.sn, /^SN\d{6}$/);
      assert.ok(r.body.clientToken);
      assert.equal(r.body.order.clientPhone, undefined);
      assert.equal(r.body.order.phone, undefined);
      assert.equal(r.body.order.status, 'قيد المراجعة');
      orderSN = r.body.sn;
      orderClientToken = r.body.clientToken;
    });

    await test('order creation reuses the original order for repeated idempotency keys', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Order = require('../models/Order');
      const idempotencyKey = 'order-create-retry-test-0001';
      const payload = {
        service: ALL_SERVICES[0], area: 'المعادي', address: 'شارع اختبار التكرار 15',
        description: 'اختبار منع إنشاء طلبين عند إعادة إرسال نفس الطلب', idempotencyKey, paymentMethod: 'cash'
      };
      const before = await Order.countDocuments({ clientAccount: clientId });
      const first = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken).send(payload);
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const second = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken).send(payload);
      assert.equal(second.status, 200, JSON.stringify(second.body));
      assert.equal(second.body.duplicate, true);
      assert.equal(second.body.sn, first.body.sn);
      assert.ok(second.body.clientToken);
      assert.equal(await Order.countDocuments({ clientAccount: clientId }), before + 1);
      const stored = await Order.findOne({ clientAccount: clientId, requestKey: idempotencyKey }).lean();
      assert.ok(stored);
      assert.equal(stored.sn, first.body.sn);
    });

    await test('unified order payment choice, per-offer chat, wallet/cash split, and completion settlement work end to end', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Fanni = require('../models/Fanni');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      const fanni = await Fanni.findOne({ phone: '01012345680', role: 'fanni' });
      assert.ok(fanni, 'approved technician fixture must exist');
      fanni.status = 'معتمد';
      fanni.specialties = [service];
      fanni.areas = ['المعادي'];
      fanni.walletBalance = 1000;
      fanni.technicianGuidelinesAcceptedAt = new Date();
      fanni.technicianGuidelinesVersion = '2026-10-20-v1';
      await fanni.save();
      const fanniToken = jwt.sign({
        id: String(fanni._id),
        role: 'fanni',
        tokenVersion: Number(fanni.tokenVersion || 0)
      }, process.env.JWT_SECRET, { expiresIn: '30d' });

      const created = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service, area: 'المعادي', address: 'شارع الاختبار 12',
          description: 'طلب مستقل لاختبار العرض والقبول والمحادثة', paymentMethod: 'wallet'
        });
      assert.equal(created.status, 201);
      const order = await Order.findOne({ sn: created.body.sn });
      assert.ok(order);
      order.status = 'تم النشر';
      order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
      await order.save();

      const offer = await request(app).post('/api/fanni/orders/' + order.sn + '/offer')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ price: 500, message: 'أستطيع تنفيذ الخدمة في الموعد المناسب.' });
      assert.equal(offer.status, 201);
      assert.equal(offer.body.orderSn, order.sn);
      assert.equal(offer.body.walletBalance, 1000, 'submitting an offer must not deduct commission');
      const secondFanni = await Fanni.create({
        name: 'فني اختبار ثانٍ', phone: '01019999991', passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
        specialties: [service], areas: ['المعادي'], walletBalance: 1000,
        acceptingOrders: true, technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
      });
      const secondFanniToken = jwt.sign({ id: String(secondFanni._id), role: 'fanni', tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '30d' });
      const secondOffer = await request(app).post('/api/fanni/orders/' + order.sn + '/offer')
        .set('Authorization', 'Bearer ' + secondFanniToken)
        .send({ price: 550, message: 'أستطيع تنفيذ الخدمة أيضًا.' });
      assert.equal(secondOffer.status, 201, JSON.stringify(secondOffer.body));
      const savedOrder = await Order.findOne({ sn: order.sn });
      assert.equal(savedOrder.status, 'وصلتك عروض');
      assert.equal(savedOrder.offers.length, 2);
      const offerId = String(savedOrder.offers[0]._id);
      const secondOfferId = String(savedOrder.offers[1]._id);
      assert.equal(offer.body.offers[0].fanniPhone, undefined, 'technician offer responses must omit the phone field');
      const clientOrders = await request(app).get('/api/client/orders')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(clientOrders.status, 200);
      const clientView = clientOrders.body.orders.find(item => item.sn === order.sn);
      assert.ok(clientView);
      assert.equal(clientView.offers.length, 2, 'customer order history must retain every distinct technician offer');
      assert.ok(clientView.offers.every(item => item.offerId && item._id), 'each offer must expose a stable id for its own conversation');
      assert.equal(clientView.offers[0].fanniPhone, undefined, 'client dashboards must not receive technician phone numbers before acceptance');

      const Client = require('../models/Client');
      await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 1000 } });
      assert.equal(savedOrder.paymentMethod, 'wallet', 'the customer payment choice must already be stored when the order is created');
      assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 1000, 'creating an order must not deduct technician commission');
      const preAcceptMessage = await request(app).post('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ text: 'هل السعر شامل؟', offerId });
      assert.equal(preAcceptMessage.status, 201, JSON.stringify(preAcceptMessage.body));
      const secondPreAcceptMessage = await request(app).post('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ text: 'متى تقدر تيجي؟', offerId: secondOfferId });
      assert.equal(secondPreAcceptMessage.status, 201, JSON.stringify(secondPreAcceptMessage.body));
      const preAcceptChat = await request(app).get('/api/orders/' + order.sn + '/chat?offerId=' + offerId)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(preAcceptChat.status, 200);
      assert.equal(preAcceptChat.body.messages.length, 1, 'first offer chat must not contain messages from the second technician');
      assert.ok(preAcceptChat.body.messages.some(message => message.text === 'هل السعر شامل؟'));
      const secondPreAcceptChat = await request(app).get('/api/orders/' + order.sn + '/chat?offerId=' + secondOfferId)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(secondPreAcceptChat.status, 200);
      assert.equal(secondPreAcceptChat.body.messages.length, 1, 'second offer chat must remain isolated from the first technician');
      assert.ok(secondPreAcceptChat.body.messages.some(message => message.text === 'متى تقدر تيجي؟'));
      const missingOfferChat = await request(app).get('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(missingOfferChat.status, 400, 'pre-acceptance client chat must always be scoped to one offer');
      const accepted = await request(app).post('/api/orders/' + order.sn + '/accept')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ offerId, paymentMethod: 'wallet' });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      assert.equal(accepted.body.order.status, 'تم اختيار فني');

      const assignedTechnicianOffers = await request(app).get('/api/fanni/orders/my-offers')
        .set('Authorization', 'Bearer ' + fanniToken);
      assert.equal(assignedTechnicianOffers.status, 200, JSON.stringify(assignedTechnicianOffers.body));
      assert.ok(assignedTechnicianOffers.body.offers.some(item => item.orderSn === order.sn && item.accepted),
        'the selected technician must retain the accepted job');
      const otherTechnicianOffers = await request(app).get('/api/fanni/orders/my-offers')
        .set('Authorization', 'Bearer ' + secondFanniToken);
      assert.equal(otherTechnicianOffers.status, 200, JSON.stringify(otherTechnicianOffers.body));
      assert.equal(otherTechnicianOffers.body.offers.some(item => item.orderSn === order.sn), false,
        'the non-selected technician must no longer see the job in technician offer lists');
      assert.equal(accepted.body.paymentSummary.paymentMethod, 'wallet');
      assert.equal(accepted.body.paymentSummary.baseWalletAmount, 500);
      assert.equal(accepted.body.paymentSummary.cashDueAmount, 0);
      assert.equal(accepted.body.order.commissionAmount, undefined, 'commission internals must not leak in the client response');
      assert.equal((await Client.findById(clientId).lean()).walletBalance, 500, 'wallet acceptance must reserve the base offer price immediately');
      const blockedManualWalletPayment = await request(app).post('/api/client/orders/' + order.sn + '/pay').set('Authorization', 'Bearer ' + clientToken).send({});
      assert.equal(blockedManualWalletPayment.status, 409, 'new wallet orders must not allow a second manual wallet payment');
      assert.equal(blockedManualWalletPayment.body.code, 'ORDER_PAYMENT_METHOD_LOCKED');
      const baseHold = await WalletTransaction.findOne({ order: order._id, type: 'client_escrow_hold', idempotencyKey: 'client-order-base-hold:' + String(order._id) }).lean();
      assert.ok(baseHold, 'base wallet reservation must have an idempotent ledger entry');
      assert.equal(baseHold.amount, -500);
      assert.equal((await Order.findById(order._id).lean()).clientPaymentAmount, 500);

      const updatedFanni = await Fanni.findById(fanni._id).lean();
      assert.equal(updatedFanni.walletBalance, 950, 'acceptance must atomically deduct the 10% commission');
      const transaction = await WalletTransaction.findOne({ order: order._id, type: 'commission' }).lean();
      assert.ok(transaction);
      assert.equal(transaction.amount, -50);
      assert.equal(transaction.balanceBefore, 1000);
      assert.equal(transaction.balanceAfter, 950);

      const clientChat = await request(app).get('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(clientChat.status, 200);
      const fanniChat = await request(app).get('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + fanniToken);
      assert.equal(fanniChat.status, 200);

      const sentByFanni = await request(app).post('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ text: 'تم تحديد موعد الزيارة.' });
      assert.equal(sentByFanni.status, 201);
      const sentByClient = await request(app).post('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ text: 'شكرًا، في انتظارك.' });
      assert.equal(sentByClient.status, 201);
      const finalChat = await request(app).get('/api/orders/' + order.sn + '/chat')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.ok(finalChat.body.messages.some(message => message.text === 'تم تحديد موعد الزيارة.'));
      assert.ok(finalChat.body.messages.some(message => message.text === 'شكرًا، في انتظارك.'));

      const rejectedPriceChange = await request(app).post('/api/orders/' + order.sn + '/price-change')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ newPrice: 600, reason: 'تم اكتشاف قطع إضافية مطلوبة أثناء الفحص' });
      assert.equal(rejectedPriceChange.status, 201, JSON.stringify(rejectedPriceChange.body));
      const rejectedRequestId = String(rejectedPriceChange.body.request._id);
      assert.equal(rejectedPriceChange.body.request.status, 'قيد الموافقة');
      const rejectedDecision = await request(app).post('/api/orders/' + order.sn + '/price-change/' + rejectedRequestId + '/decision')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ approved: false });
      assert.equal(rejectedDecision.status, 200, JSON.stringify(rejectedDecision.body));
      assert.equal(rejectedDecision.body.acceptedOfferPrice, 500);
      assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 950, 'rejecting a price increase must not alter technician wallet');

      const approvedPriceChange = await request(app).post('/api/orders/' + order.sn + '/price-change')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ newPrice: 650, reason: 'تم اكتشاف قطع إضافية مطلوبة أثناء الفحص' });
      assert.equal(approvedPriceChange.status, 201, JSON.stringify(approvedPriceChange.body));
      const approvedRequestId = String(approvedPriceChange.body.request._id);
      await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 1000 } });
      const approvedDecision = await request(app).post('/api/orders/' + order.sn + '/price-change/' + approvedRequestId + '/decision')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ approved: true });
      assert.equal(approvedDecision.status, 200, JSON.stringify(approvedDecision.body));
      assert.equal(approvedDecision.body.acceptedOfferPrice, 650);
      const adjustedFanni = await Fanni.findById(fanni._id).lean();
      assert.equal(adjustedFanni.walletBalance, 935, 'the 10% commission adjustment on the extra 150 EGP must be 15 EGP');
      const adjustmentLedger = await WalletTransaction.findOne({
        order: order._id,
        type: 'commission',
        idempotencyKey: 'commission-adjustment:' + String(order._id) + ':' + approvedRequestId
      }).lean();
      assert.ok(adjustmentLedger);
      assert.equal(adjustmentLedger.amount, -15);
      assert.ok((await Order.findById(order._id).lean()).commissionAdjustmentTransactionNumbers.includes(adjustmentLedger.transactionNumber), 'each price-change commission adjustment must be linked to the order');
      const walletIncreaseHold = await WalletTransaction.findOne({ order: order._id, type: 'client_escrow_hold', idempotencyKey: 'client-price-increase-hold:' + String(order._id) + ':' + approvedRequestId }).lean();
      assert.ok(walletIncreaseHold, 'an approved increase with sufficient client balance must be held from the client wallet');
      assert.equal(walletIncreaseHold.amount, -150);
      assert.equal((await Client.findById(clientId).lean()).walletBalance, 850, 'the increase amount must be debited from the client wallet exactly once');

      const cashPriceChange = await request(app).post('/api/orders/' + order.sn + '/price-change')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ newPrice: 700, reason: 'زيادة إضافية بعد اكتشاف مستلزمات أخرى' });
      assert.equal(cashPriceChange.status, 201, JSON.stringify(cashPriceChange.body));
      const cashRequestId = String(cashPriceChange.body.request._id);
      await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 20 } });
      const cashIncreaseDecision = await request(app).post('/api/orders/' + order.sn + '/price-change/' + cashRequestId + '/decision')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ approved: true });
      assert.equal(cashIncreaseDecision.status, 200, JSON.stringify(cashIncreaseDecision.body));
      assert.equal(cashIncreaseDecision.body.paymentMethod, 'wallet', 'the accepted order payment method remains wallet even when the increase has a cash shortfall');
      assert.equal(Number(cashIncreaseDecision.body.request.walletAmount), 20, 'the available wallet balance must be used first');
      assert.equal(Number(cashIncreaseDecision.body.request.cashAmount), 30, 'only the uncovered increase must be payable in cash after service');
      assert.equal(Number(cashIncreaseDecision.body.paymentSummary.cashDueAmount), 30);
      assert.equal((await Client.findById(clientId).lean()).walletBalance, 0, 'insufficient wallet increase must not create a negative balance');
      assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 930, 'commission adjustment behavior remains unchanged');
      const duplicateDecision = await request(app).post('/api/orders/' + order.sn + '/price-change/' + approvedRequestId + '/decision')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ approved: true });
      assert.equal(duplicateDecision.status, 409, 'a price change decision must be applied only once');

      const heldOrder = await Order.findById(order._id).lean();
      assert.equal(heldOrder.paymentMethod, 'wallet');
      assert.equal(heldOrder.baseWalletAmount, 500);
      assert.equal(heldOrder.clientPaymentStatus, 'held');
      assert.equal(heldOrder.clientPaymentAmount, 670, 'base price and all wallet-covered increase portions must remain held until customer confirmation');
      assert.equal(heldOrder.cashDueAmount, 30, 'only the increase shortfall must be tracked as cash due');
      assert.equal((await Client.findById(clientId).lean()).walletBalance, 0);
      const holdLedger = baseHold;
      assert.ok(holdLedger);
      assert.equal(holdLedger.amount, -500);
      assert.equal((await Order.findById(order._id).lean()).clientPaymentTransactionNumber, holdLedger.transactionNumber, 'service order must retain the exact escrow transaction reference');
      assert.match(holdLedger.transactionNumber, /^HZW-[0-9A-F]{24}$/);
      const clientWalletHistory = await request(app).get('/api/client/wallet')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(clientWalletHistory.status, 200, JSON.stringify(clientWalletHistory.body));
      const clientLedgerEntry = clientWalletHistory.body.transactions.find(item => item.id === String(holdLedger._id));
      assert.equal(clientLedgerEntry.transactionNumber, holdLedger.transactionNumber, 'client wallet must display the exact stored transaction reference');
      const adminClientLedger = await request(app).get('/api/admin/client-wallet/transactions/' + String(clientId))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(adminClientLedger.status, 200, JSON.stringify(adminClientLedger.body));
      const adminClientLedgerEntry = adminClientLedger.body.transactions.find(item => String(item._id) === String(holdLedger._id));
      assert.equal(adminClientLedgerEntry.transactionNumber, holdLedger.transactionNumber, 'admin client ledger must show the same transaction reference');

      const completed = await request(app).post('/api/orders/' + order.sn + '/complete')
        .set('Authorization', 'Bearer ' + fanniToken).send({});
      assert.equal(completed.status, 200, JSON.stringify(completed.body));
      assert.equal(completed.body.settlement, undefined, 'technician completion must never release held customer funds');
      assert.match(completed.body.message, /أكد على العميل ينهي الخدمة عشان فلوس الشغلانة توصلك/);
      const pendingConfirmationOrder = await Order.findById(order._id).lean();
      assert.equal(pendingConfirmationOrder.status, 'بانتظار تأكيد العميل');
      assert.equal(pendingConfirmationOrder.clientPaymentStatus, 'held', 'customer funds must remain held after technician completion');
      assert.equal(pendingConfirmationOrder.technicianSettledAt, null);
      assert.ok(pendingConfirmationOrder.completionDeclaredAt, 'technician completion must be timestamped for the customer confirmation flow');
      assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 930, 'technician wallet must not be credited before customer confirmation');
      const completedJobsBeforeConfirmation = Number((await Fanni.findById(fanni._id).lean()).stats?.completedJobs || 0);
      const unavailableSecondOffer = await request(app).post('/api/orders/SN999999/offer')
        .set('Authorization', 'Bearer ' + fanniToken).send({ price: 700, message: 'عرض أثناء انتظار تأكيد العميل' });
      assert.equal(unavailableSecondOffer.status, 404, 'unknown order must remain unavailable; pending confirmation is now an active same-area assignment, not a blanket ban');
      const duplicateCompletion = await request(app).post('/api/orders/' + order.sn + '/complete')
        .set('Authorization', 'Bearer ' + fanniToken).send({});
      assert.equal(duplicateCompletion.status, 409, 'technician cannot complete a pending-confirmation order twice');
      assert.equal(await WalletTransaction.countDocuments({ order: order._id, type: 'technician_settlement' }), 0, 'no settlement ledger entry may exist before customer confirmation');
      const deniedConfirmation = await request(app).post('/api/orders/' + order.sn + '/confirm-completion')
        .set('Authorization', 'Bearer ' + secondClientToken).send({});
      assert.equal(deniedConfirmation.status, 403, 'another client must not confirm this order');
      const confirmedAtResponse = await request(app).post('/api/orders/' + order.sn + '/confirm-completion')
        .set('Authorization', 'Bearer ' + clientToken).send({});
      assert.equal(confirmedAtResponse.status, 200, JSON.stringify(confirmedAtResponse.body));
      assert.equal(confirmedAtResponse.body.settlement.amount, 670);
      assert.match(confirmedAtResponse.body.settlement.transactionNumber, /^HZW-[0-9A-F]{24}$/);
      const confirmedOrder = await Order.findById(order._id).lean();
      assert.ok(confirmedOrder.clientConfirmedAt);
      assert.equal(confirmedOrder.status, 'تم الانتهاء', 'the order becomes completed only after customer confirmation');

      const assignedCompletedJobs = await request(app).get('/api/fanni/orders/my-offers')
        .set('Authorization', 'Bearer ' + fanniToken);
      assert.equal(assignedCompletedJobs.status, 200, JSON.stringify(assignedCompletedJobs.body));
      assert.ok(assignedCompletedJobs.body.offers.some(item => item.orderSn === order.sn && item.completed),
        'the selected technician must retain the completed job');
      const otherCompletedJobs = await request(app).get('/api/fanni/orders/my-offers')
        .set('Authorization', 'Bearer ' + secondFanniToken);
      assert.equal(otherCompletedJobs.status, 200, JSON.stringify(otherCompletedJobs.body));
      assert.equal(otherCompletedJobs.body.offers.some(item => item.orderSn === order.sn), false,
        'a completed job must never appear in another technician completed operations');
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).stats?.completedJobs || 0), completedJobsBeforeConfirmation + 1, 'completed job stats update only after customer confirmation');
      assert.equal(confirmedOrder.clientPaymentStatus, 'settled');
      assert.ok(confirmedOrder.technicianSettledAt);
      assert.equal(confirmedOrder.warrantyStatus, 'active');
      assert.equal(confirmedOrder.warrantyStartsAt.getTime(), confirmedOrder.clientConfirmedAt.getTime());
      assert.equal(confirmedOrder.warrantyExpiresAt.getTime() - confirmedOrder.warrantyStartsAt.getTime(), 14 * 24 * 60 * 60 * 1000);
      const originalWarrantyExpiry = confirmedOrder.warrantyExpiresAt.getTime();
      const repeatedConfirmation = await request(app).post('/api/orders/' + order.sn + '/confirm-completion')
        .set('Authorization', 'Bearer ' + clientToken).send({});
      assert.equal(repeatedConfirmation.status, 200);
      assert.equal(new Date(repeatedConfirmation.body.order.warrantyExpiresAt).getTime(), originalWarrantyExpiry, 'repeated confirmation must not extend the warranty');
      assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 1600, 'customer confirmation must release only wallet-held amounts exactly once; cash shortfalls remain paid directly to the technician');
      const settlementLedger = await WalletTransaction.findOne({ order: order._id, type: 'technician_settlement' }).lean();
      assert.ok(settlementLedger);
      assert.equal(settlementLedger.amount, 670);
      assert.match(settlementLedger.transactionNumber, /^HZW-[0-9A-F]{24}$/);
      assert.equal(confirmedOrder.technicianSettlementTransactionNumber, settlementLedger.transactionNumber);
      const fanniWalletHistory = await request(app).get('/api/fanni/wallet/history')
        .set('Authorization', 'Bearer ' + fanniToken);
      assert.equal(fanniWalletHistory.status, 200, JSON.stringify(fanniWalletHistory.body));
      const fanniLedgerEntry = fanniWalletHistory.body.transactions.find(item => item.id === String(settlementLedger._id));
      assert.equal(fanniLedgerEntry.transactionNumber, settlementLedger.transactionNumber, 'technician wallet must display the exact stored transaction reference');
      const adminFanniLedger = await request(app).get('/api/admin/wallet/transactions/' + String(fanni._id))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(adminFanniLedger.status, 200, JSON.stringify(adminFanniLedger.body));
      const adminFanniLedgerEntry = adminFanniLedger.body.transactions.find(item => String(item._id) === String(settlementLedger._id));
      assert.equal(adminFanniLedgerEntry.transactionNumber, settlementLedger.transactionNumber, 'admin technician ledger must show the same transaction reference');
      const duplicateCompletionAfterConfirmation = await request(app).post('/api/orders/' + order.sn + '/complete')
        .set('Authorization', 'Bearer ' + fanniToken).send({});
      assert.equal(duplicateCompletionAfterConfirmation.status, 409, 'completed orders must not be completed twice');
      assert.equal((await Fanni.findById(fanni._id).lean()).walletBalance, 1600);

      // Legacy commerce subscription APIs are intentionally retired; order payment above remains active.
      const legacyClientCatalog = await request(app).get('/api/client/commerce/catalog')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(legacyClientCatalog.status, 404);
      const legacyClientSubscriptions = await request(app).get('/api/client/commerce/subscriptions')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(legacyClientSubscriptions.status, 404);
      const legacyClientPurchase = await request(app).post('/api/client/commerce/subscriptions/purchase')
        .set('Authorization', 'Bearer ' + clientToken).send({});
      assert.equal(legacyClientPurchase.status, 404);
      const legacyAdminCatalog = await request(app).get('/api/admin/commerce/catalog')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(legacyAdminCatalog.status, 404);
      const legacyAdminSubscriptions = await request(app).get('/api/admin/commerce/subscriptions')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(legacyAdminSubscriptions.status, 404);

        // Verify the unified satellite subscription purchase and admin approval lifecycle.
      {
        const SubscriptionPlan = require('../models/SubscriptionPlan');
        const { modelForType } = require('../models/subscriptionRepository');
        const originalClientBalance = Number((await Client.findById(clientId).lean()).walletBalance || 0);
        const maintenancePlan = await SubscriptionPlan.create({
          type: 'maintenance', name: 'اختبار باقة الصيانة', price: 25,
          durationDays: 365, visitCount: 2, active: true
        });
        const entertainmentPlan = await SubscriptionPlan.create({
          type: 'iptv', name: 'اختبار الباقة الترفيهية', price: 30,
          durationDays: 30, allowedDevices: 2, active: true
        });
        const localPlan = await SubscriptionPlan.create({
          type: 'air_network', name: 'اختبار الباقة المحلية', price: 15,
          durationDays: 30, allowedDevices: 3, active: true
        });
        let walletSubscriptionId = '';
        let transferSubscriptionId = '';
        let localSubscriptionId = '';
        try {
          await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 5000 } });
          const publicPlans = await request(app).get('/api/subscriptions/plans');
          assert.equal(publicPlans.status, 200, JSON.stringify(publicPlans.body));
          assert.ok(publicPlans.body.plans.some(item => String(item._id) === String(maintenancePlan._id)));
          assert.ok(publicPlans.body.plans.some(item => String(item._id) === String(entertainmentPlan._id)));

          const walletRequest = await request(app).post('/api/subscriptions/client/request')
            .set('Authorization', 'Bearer ' + clientToken)
            .send({ planId: String(maintenancePlan._id), paymentMethod: 'wallet' });
          assert.equal(walletRequest.status, 202, JSON.stringify(walletRequest.body));
          assert.equal(walletRequest.body.subscription.status, 'pending');
          assert.equal(walletRequest.body.subscription.paymentStatus, 'pending');
          walletSubscriptionId = String(walletRequest.body.subscription._id);
          assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 5000,
            'unified wallet request must not debit before admin approval');

          const transferRequest = await request(app).post('/api/subscriptions/client/request')
            .set('Authorization', 'Bearer ' + clientToken)
            .send({ planId: String(entertainmentPlan._id), paymentMethod: 'transfer' });
          assert.equal(transferRequest.status, 202, JSON.stringify(transferRequest.body));
          assert.equal(transferRequest.body.subscription.paymentMethod, 'transfer');
          transferSubscriptionId = String(transferRequest.body.subscription._id);

          const localRequest = await request(app).post('/api/subscriptions/client/request')
            .set('Authorization', 'Bearer ' + clientToken)
            .send({ planId: String(localPlan._id), paymentMethod: 'transfer' });
          assert.equal(localRequest.status, 202, JSON.stringify(localRequest.body));
          localSubscriptionId = String(localRequest.body.subscription._id);

          const adminList = await request(app).get('/api/subscriptions/admin/list')
            .set('Authorization', 'Bearer ' + adminToken);
          assert.equal(adminList.status, 200, JSON.stringify(adminList.body));

          // A cached ETag must not turn any admin subscription read into HTTP 304.
          const assertAdminSubscriptionReadIgnoresValidators = async (url, label) => {
            const first = await request(app).get(url)
              .set('Authorization', 'Bearer ' + adminToken);
            assert.equal(first.status, 200, label + ' initial read: ' + JSON.stringify(first.body));
            assert.ok(first.headers.etag, label + ' should expose an ETag so the conditional request is exercised');
            const conditional = await request(app).get(url)
              .set('Authorization', 'Bearer ' + adminToken)
              .set('If-None-Match', first.headers.etag);
            assert.equal(conditional.status, 200,
              label + ' must ignore stale If-None-Match validators instead of returning 304');
            assert.match(conditional.headers['cache-control'] || '', /no-store/,
              label + ' must remain non-cacheable');
          };
          await assertAdminSubscriptionReadIgnoresValidators('/api/subscriptions/admin/plans', 'admin plans');
          await assertAdminSubscriptionReadIgnoresValidators('/api/subscriptions/admin/list', 'admin customer subscriptions');
          await assertAdminSubscriptionReadIgnoresValidators('/api/subscriptions/admin/visits', 'admin maintenance visits');
          assert.ok(adminList.body.subscriptions.some(item => String(item._id) === walletSubscriptionId),
            'admin list must contain the customer wallet request');
          assert.ok(adminList.body.subscriptions.some(item => String(item._id) === transferSubscriptionId),
            'admin list must contain the customer transfer request');

          const walletApproval = await request(app).patch('/api/subscriptions/admin/' + walletSubscriptionId + '/status')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ status: 'active', note: 'اعتماد طلب المحفظة للاختبار' });
          assert.equal(walletApproval.status, 200, JSON.stringify(walletApproval.body));
          assert.equal(walletApproval.body.subscription.status, 'active');
          assert.equal(walletApproval.body.subscription.paymentStatus, 'paid');
          assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 4975,
            'wallet approval must debit the exact plan price once');

          const transferApproval = await request(app).patch('/api/subscriptions/admin/' + transferSubscriptionId + '/status')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ status: 'active', note: 'تأكيد التحويل للاختبار' });
          assert.equal(transferApproval.status, 200, JSON.stringify(transferApproval.body));
          assert.equal(transferApproval.body.subscription.paymentStatus, 'paid');
          assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 4975,
            'transfer approval must never debit the wallet');

          const localApproval = await request(app).patch('/api/subscriptions/admin/' + localSubscriptionId + '/status')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ status: 'active', note: 'تأكيد الاشتراك المحلي للاختبار' });
          assert.equal(localApproval.status, 200, JSON.stringify(localApproval.body));

          const maintenanceDetails = await request(app).patch('/api/subscriptions/admin/' + walletSubscriptionId + '/details')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ address: 'عنوان اختبار الصيانة', dishSize: '100 سم', receiverType: '4K', visitsIncluded: 3 });
          assert.equal(maintenanceDetails.status, 200, JSON.stringify(maintenanceDetails.body));
          const storedMaintenance = await modelForType('maintenance').findById(walletSubscriptionId).lean();
          assert.equal(storedMaintenance.dishSize, '100 سم');
          assert.equal(storedMaintenance.maintenanceDetails.receiverType, '4K');
          assert.equal(storedMaintenance.visitsIncluded, 3);

          const localDetails = await request(app).patch('/api/subscriptions/admin/' + localSubscriptionId + '/details')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ networkName: 'شبكة الاختبار', activationCode: 'LOCAL-123', deviceType: 'راوتر' });
          assert.equal(localDetails.status, 200, JSON.stringify(localDetails.body));
          const storedLocal = await modelForType('air_network').findById(localSubscriptionId).lean();
          assert.equal(storedLocal.networkName, 'شبكة الاختبار');
          assert.equal(storedLocal.localDetails.activationCode, 'LOCAL-123');

          const entertainmentDetails = await request(app).patch('/api/subscriptions/admin/' + transferSubscriptionId + '/details')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ deviceType: 'تلفزيون ذكي', portalUrl: 'https://iptv.example.test', iptvUsername: 'test-user', iptvPassword: 'test-pass', allowedDevices: 4 });
          assert.equal(entertainmentDetails.status, 200, JSON.stringify(entertainmentDetails.body));
          const storedEntertainment = await modelForType('iptv').findById(transferSubscriptionId).select('+iptvUsernameEncrypted +iptvPasswordEncrypted').lean();
          assert.notEqual(storedEntertainment.iptvUsernameEncrypted, 'test-user');
          assert.notEqual(storedEntertainment.iptvPasswordEncrypted, 'test-pass');
          const { decrypt: decryptSubscriptionSecret } = require('../utils/subscriptionCrypto');
          assert.equal(decryptSubscriptionSecret(storedEntertainment.iptvUsernameEncrypted), 'test-user');
          assert.equal(decryptSubscriptionSecret(storedEntertainment.iptvPasswordEncrypted), 'test-pass');
          assert.equal(storedEntertainment.entertainmentDetails.deviceType, 'تلفزيون ذكي');
          assert.equal(storedEntertainment.allowedDevices, 4);

          const clientMine = await request(app).get('/api/subscriptions/client/mine')
            .set('Authorization', 'Bearer ' + clientToken);
          assert.equal(clientMine.status, 200, JSON.stringify(clientMine.body));
          assert.ok(clientMine.body.subscriptions.some(item => String(item._id) === walletSubscriptionId && item.status === 'active'));
          assert.ok(clientMine.body.subscriptions.some(item => String(item._id) === transferSubscriptionId && item.status === 'active'));
          const clientEntertainment = clientMine.body.subscriptions.find(item => String(item._id) === transferSubscriptionId);
          assert.equal(clientEntertainment.iptvUsername, 'test-user');
          assert.equal(clientEntertainment.iptvPassword, 'test-pass');
          assert.ok(clientMine.body.subscriptions.some(item => String(item._id) === localSubscriptionId && item.status === 'active'));
        } finally {
          if (walletSubscriptionId) await modelForType('maintenance').deleteOne({ _id: walletSubscriptionId });
          if (transferSubscriptionId) await modelForType('iptv').deleteOne({ _id: transferSubscriptionId });
          if (localSubscriptionId) await modelForType('air_network').deleteOne({ _id: localSubscriptionId });
          await SubscriptionPlan.deleteMany({ _id: { $in: [maintenancePlan._id, entertainmentPlan._id, localPlan._id] } });
          await WalletTransaction.deleteMany({ client: clientId, idempotencyKey: 'unified-subscription-initial:' + walletSubscriptionId });
          await Client.updateOne({ _id: clientId }, { $set: { walletBalance: originalClientBalance } });
        }
      }

      const StoreProduct = require('../models/StoreProduct');
      const StoreOrder = require('../models/StoreOrder');
      const storeProduct = await StoreProduct.create({
        name: 'منتج اختبار الفني', description: 'اختبار طلب شراء من متجر الفني',
        price: 75, type: 'product', isActive: true, stock: 5
      });
      const fanniBalanceBeforeStore = Number((await Fanni.findById(fanni._id).lean()).walletBalance);
      const storeKey = 'fanni-store-product-purchase-0001';
      const storePurchase = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(storeProduct._id), quantity: 2, paymentMethod: 'wallet', idempotencyKey: storeKey });
      assert.equal(storePurchase.status, 201, JSON.stringify(storePurchase.body));
      assert.equal(storePurchase.body.balance, fanniBalanceBeforeStore - 150);
      assert.equal(storePurchase.body.order.paymentStatus, 'مدفوع');
      assert.equal((await StoreProduct.findById(storeProduct._id).lean()).stock, 3);
      const storedOrder = await StoreOrder.findById(storePurchase.body.order.id).lean();
      assert.equal(storedOrder.buyerRole, 'fanni');
      assert.equal(storedOrder.total, 150);
      assert.match(storedOrder.transactionNumber, /^HZW-[0-9A-F]{24}$/);
      assert.equal(storePurchase.body.order.transactionNumber, storedOrder.transactionNumber);
      const storeLedger = await WalletTransaction.findOne({ fanni: fanni._id, type: 'fanni_store_payment', idempotencyKey: 'store-order:' + String(storedOrder._id) }).lean();
      assert.ok(storeLedger);
      assert.equal(storeLedger.amount, -150);
      assert.equal(storeLedger.balanceBefore, fanniBalanceBeforeStore);
      assert.equal(storeLedger.balanceAfter, fanniBalanceBeforeStore - 150);
      assert.equal(storeLedger.transactionNumber, storedOrder.transactionNumber);

      const staleSinglePrice = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(storeProduct._id), quantity: 1, paymentMethod: 'wallet', expectedPrice: 70, idempotencyKey: 'fanni-store-stale-price-test-0001' });
      assert.equal(staleSinglePrice.status, 409);
      assert.equal(staleSinglePrice.body.priceChanged, true);
      assert.equal((await StoreProduct.findById(storeProduct._id).lean()).stock, 3, 'stale-price rejection must not reserve stock');
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), fanniBalanceBeforeStore - 150, 'stale-price rejection must not charge the wallet');

      const duplicateStorePurchase = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(storeProduct._id), quantity: 2, paymentMethod: 'wallet', idempotencyKey: storeKey });
      assert.equal(duplicateStorePurchase.status, 200);
      assert.equal(duplicateStorePurchase.body.duplicate, true);
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), fanniBalanceBeforeStore - 150);
      assert.equal((await StoreProduct.findById(storeProduct._id).lean()).stock, 3);

      const codProduct = await StoreProduct.create({ name: 'منتج دفع عند الاستلام للفني', price: 40, type: 'product', isActive: true, stock: 4 });
      const originalFanniStatus = fanni.status;
      await Fanni.updateOne({ _id: fanni._id }, { $set: { status: 'قيد المراجعة' } });
      const pendingFanniPurchase = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(codProduct._id), quantity: 1, paymentMethod: 'cash_on_delivery', expectedPrice: 40, idempotencyKey: 'pending-fanni-store-cod-test-0001' });
      assert.equal(pendingFanniPurchase.status, 403, 'unapproved technicians must not place store orders with cash on delivery');
      assert.equal((await StoreProduct.findById(codProduct._id).lean()).stock, 4, 'unapproved technician rejection must not reserve stock');
      await Fanni.updateOne({ _id: fanni._id }, { $set: { status: originalFanniStatus } });
      const balanceBeforeCod = Number((await Fanni.findById(fanni._id).lean()).walletBalance);
      const codPurchase = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(codProduct._id), quantity: 2, paymentMethod: 'cash_on_delivery', expectedPrice: 40, idempotencyKey: 'fanni-store-cod-order-test-0001' });
      assert.equal(codPurchase.status, 201, JSON.stringify(codPurchase.body));
      assert.equal(codPurchase.body.order.paymentStatus, 'غير مدفوع');
      assert.equal(codPurchase.body.order.paymentMethod, 'عند الاستلام');
      assert.equal((await StoreProduct.findById(codProduct._id).lean()).stock, 2);
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), balanceBeforeCod, 'cash-on-delivery must not debit the wallet');
      const duplicateCodPurchase = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(codProduct._id), quantity: 2, paymentMethod: 'cash_on_delivery', expectedPrice: 40, idempotencyKey: 'fanni-store-cod-order-test-0001' });
      assert.equal(duplicateCodPurchase.status, 200);
      assert.equal(duplicateCodPurchase.body.duplicate, true);
      assert.equal((await StoreProduct.findById(codProduct._id).lean()).stock, 2, 'duplicate COD request must not reserve stock twice');

      const clientStoreProduct = await StoreProduct.create({ name: 'منتج اختبار شراء العميل', price: 35, type: 'product', isActive: true, stock: 3 });
      const clientBalanceBeforeStore = Number((await Client.findById(clientId).lean()).walletBalance);
      const clientStorePurchase = await request(app).post('/api/store/client/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ productId: String(clientStoreProduct._id), quantity: 1, paymentMethod: 'cash_on_delivery', expectedPrice: 35, idempotencyKey: 'client-store-cod-order-test-0001' });
      assert.equal(clientStorePurchase.status, 201, JSON.stringify(clientStorePurchase.body));
      assert.equal(clientStorePurchase.body.order.paymentStatus, 'غير مدفوع');
      assert.equal((await StoreProduct.findById(clientStoreProduct._id).lean()).stock, 2);
      assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), clientBalanceBeforeStore, 'client COD order must not debit the wallet');

      const staleClientProduct = await StoreProduct.create({ name: 'منتج سعره اتغير للعميل', price: 50, type: 'product', isActive: true, stock: 3 });
      const staleClientPrice = await request(app).post('/api/store/client/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ productId: String(staleClientProduct._id), quantity: 1, paymentMethod: 'cash_on_delivery', expectedPrice: 45, idempotencyKey: 'client-store-stale-price-test-0001' });
      assert.equal(staleClientPrice.status, 409);
      assert.equal(staleClientPrice.body.priceChanged, true);
      assert.equal((await StoreProduct.findById(staleClientProduct._id).lean()).stock, 3, 'client stale-price rejection must leave stock untouched');

      const paymentMethodPreservation = await request(app).patch('/api/admin/store/orders/' + storedOrder._id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'تم التواصل', adminNote: 'اختبار الحفاظ على طريقة الدفع عند عدم إرسالها' });
      assert.equal(paymentMethodPreservation.status, 200, JSON.stringify(paymentMethodPreservation.body));
      assert.equal(paymentMethodPreservation.body.order.paymentMethod, 'محفظة الفني', 'omitting paymentMethod must not erase the original wallet payment method');
      const rejectedPaidOrderPaymentMethodChange = await request(app).patch('/api/admin/store/orders/' + storedOrder._id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'تم التواصل', paymentMethod: 'تحويل', adminNote: 'اختبار منع تغيير طريقة الدفع بعد السداد' });
      assert.equal(rejectedPaidOrderPaymentMethodChange.status, 409, JSON.stringify(rejectedPaidOrderPaymentMethodChange.body));
      assert.match(rejectedPaidOrderPaymentMethodChange.body.message, /طريقة الدفع لا تتغير بعد الدفع/);
      const unchangedPaidOrder = await require('../models/StoreOrder').findById(storedOrder._id).lean();
      assert.equal(unchangedPaidOrder.paymentMethod, 'محفظة الفني', 'rejected payment-method changes must preserve the original paid method');
      const singleCancelAfterMethodChange = await request(app).patch('/api/admin/store/orders/' + storedOrder._id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'ملغي', adminNote: 'اختبار إلغاء الطلب المدفوع دون تغيير طريقة الدفع' });
      assert.equal(singleCancelAfterMethodChange.status, 200, JSON.stringify(singleCancelAfterMethodChange.body));
      assert.equal(singleCancelAfterMethodChange.body.refundedAmount, 150, 'cancelling a paid wallet order must refund the original wallet payment');
      assert.equal(singleCancelAfterMethodChange.body.order.paymentStatus, 'مسترد');
      assert.equal(singleCancelAfterMethodChange.body.order.paymentMethod, 'محفظة الفني', 'cancellation must preserve the original payment method');
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), fanniBalanceBeforeStore);
      assert.equal((await StoreProduct.findById(storeProduct._id).lean()).stock, 5, 'cancelling a single wallet order must restore reserved stock');
      const fanniBalanceBeforeCodCancel = Number((await Fanni.findById(fanni._id).lean()).walletBalance);
      const codCancel = await request(app).patch('/api/admin/store/orders/' + codPurchase.body.order.id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'ملغي', paymentMethod: 'محفظة الفني', adminNote: 'اختبار منع استرداد طلب عند الاستلام بعد تغيير طريقة الدفع إداريًا' });
      assert.equal(codCancel.status, 200, JSON.stringify(codCancel.body));
      assert.equal(codCancel.body.refundedAmount, 0, 'changing an unpaid COD order payment label to wallet must not create a wallet refund');
      assert.equal(codCancel.body.order.paymentStatus, 'غير مدفوع');
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), fanniBalanceBeforeCodCancel, 'COD cancellation must not credit the wallet even if its payment label is changed');
      assert.equal((await StoreProduct.findById(codProduct._id).lean()).stock, 4, 'cancelling a single COD order must restore stock');

      const bulkProductA = await StoreProduct.create({ name: 'منتج سلة متعدد أ', price: 20, type: 'product', isActive: true, stock: 5 });
      const bulkProductB = await StoreProduct.create({ name: 'منتج سلة متعدد ب', price: 30, type: 'product', isActive: true, stock: 10 });
      const limitedBulkProduct = await StoreProduct.create({ name: 'منتج مخزون محدود لاختبار السلة', price: 40, type: 'product', isActive: true, stock: 1 });
      const balanceBeforeInsufficientBulk = Number((await Fanni.findById(fanni._id).lean()).walletBalance);
      const insufficientBulk = await request(app).post('/api/store/fanni/orders/bulk')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ items: [
          { productId: String(bulkProductA._id), quantity: 2, expectedPrice: 20 },
          { productId: String(limitedBulkProduct._id), quantity: 2, expectedPrice: 40 }
        ], paymentMethod: 'wallet', idempotencyKey: 'fanni-store-bulk-insufficient-stock-0001' });
      assert.equal(insufficientBulk.status, 409);
      assert.equal((await StoreProduct.findById(bulkProductA._id).lean()).stock, 5, 'failed bulk reservation must roll back stock reserved for earlier items');
      assert.equal((await StoreProduct.findById(limitedBulkProduct._id).lean()).stock, 1);
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), balanceBeforeInsufficientBulk, 'insufficient bulk stock must not debit the wallet');

      const conflictingBulkPrices = await request(app).post('/api/store/fanni/orders/bulk')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ items: [
          { productId: String(bulkProductA._id), quantity: 1, expectedPrice: 20 },
          { productId: String(bulkProductA._id), quantity: 1, expectedPrice: 21 }
        ], paymentMethod: 'wallet', idempotencyKey: 'fanni-store-bulk-conflicting-prices-0001' });
      assert.equal(conflictingBulkPrices.status, 400);
      assert.equal((await StoreProduct.findById(bulkProductA._id).lean()).stock, 5, 'conflicting expected prices must not reserve stock');

      const staleBulkPrice = await request(app).post('/api/store/fanni/orders/bulk')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ items: [{ productId: String(bulkProductA._id), quantity: 1, expectedPrice: 19 }], paymentMethod: 'wallet', idempotencyKey: 'fanni-store-bulk-stale-price-0001' });
      assert.equal(staleBulkPrice.status, 409);
      assert.equal(staleBulkPrice.body.priceChanged, true);
      assert.equal((await StoreProduct.findById(bulkProductA._id).lean()).stock, 5, 'stale bulk price must not reserve stock');
      const balanceBeforeBulk = Number((await Fanni.findById(fanni._id).lean()).walletBalance);
      const bulkKey = 'fanni-store-bulk-order-test-0001';
      const bulkPurchase = await request(app).post('/api/store/fanni/orders/bulk')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ items: [
          { productId: String(bulkProductA._id), quantity: 1, expectedPrice: 20 },
          { productId: String(bulkProductA._id), quantity: 1, expectedPrice: 20 },
          { productId: String(bulkProductB._id), quantity: 3, expectedPrice: 30 }
        ], paymentMethod: 'wallet', idempotencyKey: bulkKey });
      assert.equal(bulkPurchase.status, 201, JSON.stringify(bulkPurchase.body));
      assert.equal(bulkPurchase.body.order.items.length, 2);
      assert.equal(bulkPurchase.body.order.total, 130);
      assert.equal(bulkPurchase.body.order.quantity, 5);
      assert.equal(bulkPurchase.body.balance, balanceBeforeBulk - 130);
      assert.equal((await StoreProduct.findById(bulkProductA._id).lean()).stock, 3);
      assert.equal((await StoreProduct.findById(bulkProductB._id).lean()).stock, 7);
      const bulkStoredOrder = await StoreOrder.findById(bulkPurchase.body.order.id).lean();
      assert.equal(bulkStoredOrder.items.length, 2);
      assert.equal(bulkStoredOrder.total, 130);
      assert.match(bulkStoredOrder.transactionNumber, /^HZW-[0-9A-F]{24}$/);
      assert.equal(bulkPurchase.body.order.transactionNumber, bulkStoredOrder.transactionNumber);
      const bulkLedger = await WalletTransaction.findOne({ fanni: fanni._id, type: 'fanni_store_payment', idempotencyKey: 'store-order:' + String(bulkStoredOrder._id) }).lean();
      assert.ok(bulkLedger);
      assert.equal(bulkLedger.amount, -130);
      assert.equal(bulkLedger.transactionNumber, bulkStoredOrder.transactionNumber);
      const duplicateBulk = await request(app).post('/api/store/fanni/orders/bulk')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ items: [
          { productId: String(bulkProductA._id), quantity: 2 },
          { productId: String(bulkProductB._id), quantity: 3 }
        ], paymentMethod: 'wallet', idempotencyKey: bulkKey });
      assert.equal(duplicateBulk.status, 200);
      assert.equal(duplicateBulk.body.duplicate, true);
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), balanceBeforeBulk - 130);
      assert.equal((await StoreProduct.findById(bulkProductA._id).lean()).stock, 3);
      assert.equal((await StoreProduct.findById(bulkProductB._id).lean()).stock, 7);
      const rejectedBulkPaymentMethodChange = await request(app).patch('/api/admin/store/orders/' + bulkStoredOrder._id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'ملغي', paymentMethod: 'تحويل', adminNote: 'اختبار منع تغيير طريقة دفع الطلب المجمع بعد السداد' });
      assert.equal(rejectedBulkPaymentMethodChange.status, 409, JSON.stringify(rejectedBulkPaymentMethodChange.body));
      const cancelBulk = await request(app).patch('/api/admin/store/orders/' + bulkStoredOrder._id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'ملغي', adminNote: 'إلغاء الطلب المجمع مع الحفاظ على طريقة الدفع الأصلية' });
      assert.equal(cancelBulk.status, 200, JSON.stringify(cancelBulk.body));
      assert.equal(cancelBulk.body.refundedAmount, 130);
      assert.equal(cancelBulk.body.order.paymentStatus, 'مسترد');
      assert.equal(cancelBulk.body.order.paymentMethod, 'محفظة الفني');
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), balanceBeforeBulk);
      const bulkRefundLedger = await WalletTransaction.findOne({ fanni: fanni._id, type: 'refund', idempotencyKey: 'store-order-refund:' + String(bulkStoredOrder._id) }).lean();
      assert.ok(bulkRefundLedger);
      assert.equal(bulkRefundLedger.amount, 130);
      assert.match(bulkRefundLedger.transactionNumber, /^HZW-[0-9A-F]{24}$/);
      assert.equal((await StoreOrder.findById(bulkStoredOrder._id).lean()).refundTransactionNumber, bulkRefundLedger.transactionNumber);
      const duplicateCancelBulk = await request(app).patch('/api/admin/store/orders/' + bulkStoredOrder._id)
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ status: 'ملغي', adminNote: 'تكرار الإلغاء لا يكرر الاسترداد ولا يغير طريقة الدفع' });
      assert.equal(duplicateCancelBulk.status, 200, JSON.stringify(duplicateCancelBulk.body));
      assert.equal(duplicateCancelBulk.body.refundedAmount, 0);
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), balanceBeforeBulk);
      assert.equal(await WalletTransaction.countDocuments({ fanni: fanni._id, type: 'refund', idempotencyKey: 'store-order-refund:' + String(bulkStoredOrder._id) }), 1);
      assert.equal((await StoreProduct.findById(bulkProductA._id).lean()).stock, 5);
      assert.equal((await StoreProduct.findById(bulkProductB._id).lean()).stock, 10);

      const storeSubscription = await StoreProduct.create({
        name: 'اشتراك اختبار الفني', price: 120, type: 'subscription',
        subscriptionDuration: '30 يوم', isActive: true
      });
      const subscriptionRequest = await request(app).post('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ productId: String(storeSubscription._id), quantity: 1, idempotencyKey: 'fanni-store-subscription-request-0001' });
      assert.equal(subscriptionRequest.status, 201, JSON.stringify(subscriptionRequest.body));
      assert.equal(subscriptionRequest.body.order.paymentStatus, 'غير مدفوع');
      assert.equal(subscriptionRequest.body.order.paymentMethod, 'غير محدد');
      assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), fanniBalanceBeforeStore, 'an unpaid subscription request must not debit the technician wallet');
    });

    await test('fixed-price direct acceptance holds customer funds, charges commission once, supports chat and settles on confirmation', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      let serviceDoc = await Service.findOne({ name: service });
      const originalService = serviceDoc ? {
        pricingType: serviceDoc.pricingType, priceMin: serviceDoc.priceMin, priceMax: serviceDoc.priceMax,
        category: serviceDoc.category, isActive: serviceDoc.isActive
      } : null;
      const clientBefore = await Client.findById(clientId).lean();
      let fanni = null;
      let secondFanni = null;
      const testOrderIds = [];
      const tokenFor = user => jwt.sign({
        id: String(user._id), role: 'fanni', tokenVersion: Number(user.tokenVersion || 0)
      }, process.env.JWT_SECRET, { expiresIn: '30d' });
      const publish = async sn => {
        const order = await Order.findOne({ sn });
        assert.ok(order);
        order.status = 'تم النشر';
        order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
        await order.save();
        testOrderIds.push(order._id);
        return order;
      };
      const createFixed = async (paymentMethod, idempotencyKey, suffix) => request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service, area: 'المعادي', address: 'شارع اختبار السعر الثابت 20',
          description: 'اختبار طلب ثابت السعر وقبول الفني المباشر ' + suffix,
          paymentMethod, idempotencyKey
        });
      try {
        if (!serviceDoc) {
          serviceDoc = await Service.create({
            name: service, category: 'اختبار السعر الثابت', isActive: true,
            pricingType: 'fixed', priceMin: 300, priceMax: 300
          });
        } else {
          serviceDoc.pricingType = 'fixed';
          serviceDoc.priceMin = 300;
          serviceDoc.priceMax = 300;
          await serviceDoc.save();
        }

        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 100, walletFrozen: false } });
        const insufficient = await createFixed('wallet', 'fixed-wallet-insufficient-test-20261205', 'رصيد غير كاف');
        assert.equal(insufficient.status, 409, JSON.stringify(insufficient.body));
        assert.equal(insufficient.body.code, 'CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER');
        assert.equal(await Order.countDocuments({ clientAccount: clientId, requestKey: 'fixed-wallet-insufficient-test-20261205' }), 0);

        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 1000 } });
        const created = await createFixed('wallet', 'fixed-wallet-create-test-20261205', 'محفظة');
        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.order.paymentMethod, 'wallet');
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 1000, 'wallet funds must not be held at order creation');
        const walletOrder = await publish(created.body.sn);
        fanni = await Fanni.create({
          name: 'فني اختبار السعر الثابت', phone: '01019999993', passwordHash: 'test-hash',
          role: 'fanni', status: 'معتمد', specialties: [service], areas: ['المعادي'],
          walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        const fanniToken = tokenFor(fanni);

        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 200 } });
        const duplicateCreate = await createFixed('wallet', 'fixed-wallet-create-test-20261205', 'إعادة المحاولة');
        assert.equal(duplicateCreate.status, 200, JSON.stringify(duplicateCreate.body));
        assert.equal(duplicateCreate.body.duplicate, true, 'idempotent retry must return the existing order even if the wallet balance later changes');
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 1000 } });

        const rejectedOffer = await request(app).post('/api/fanni/orders/' + walletOrder.sn + '/offer')
          .set('Authorization', 'Bearer ' + fanniToken)
          .send({ price: 300, message: 'عرض غير مسموح على السعر الثابت' });
        assert.equal(rejectedOffer.status, 409);
        assert.equal(rejectedOffer.body.code, 'FIXED_PRICE_DIRECT_ACCEPT_ONLY');
        const legacyOfferAcceptance = await request(app).post('/api/orders/' + walletOrder.sn + '/accept')
          .set('Authorization', 'Bearer ' + clientToken)
          .send({ offerId: new mongoose.Types.ObjectId().toString(), paymentMethod: 'wallet' });
        assert.equal(legacyOfferAcceptance.status, 409);
        assert.equal(legacyOfferAcceptance.body.code, 'FIXED_PRICE_DIRECT_ACCEPT_ONLY');

        const accepted = await request(app).post('/api/orders/' + walletOrder.sn + '/direct-accept')
          .set('Authorization', 'Bearer ' + fanniToken).send({});
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const heldOrder = await Order.findById(walletOrder._id).lean();
        assert.equal(String(heldOrder.assignedFanni), String(fanni._id));
        assert.equal(heldOrder.acceptedOfferPrice, 300);
        assert.equal(heldOrder.paymentMethod, 'wallet');
        assert.equal(heldOrder.baseWalletAmount, 300);
        assert.equal(heldOrder.clientPaymentAmount, 300);
        assert.equal(heldOrder.clientPaymentStatus, 'held');
        assert.equal(heldOrder.commissionCharged, true);
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 700);
        assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), 970);
        assert.equal(await WalletTransaction.countDocuments({ order: walletOrder._id, type: 'client_escrow_hold' }), 1);
        assert.equal(await WalletTransaction.countDocuments({ order: walletOrder._id, type: 'commission' }), 1);

        const technicianJobs = await request(app).get('/api/fanni/orders/my-offers').set('Authorization', 'Bearer ' + fanniToken);
        assert.equal(technicianJobs.status, 200, JSON.stringify(technicianJobs.body));
        const directJob = technicianJobs.body.offers.find(item => item.orderSn === walletOrder.sn);
        assert.ok(directJob, 'directly accepted job must appear in the technician work feed');
        assert.equal(directJob.client.paymentMethod, 'wallet');
        assert.equal(directJob.client.walletHeldAmount, 300);
        const clientOrders = await request(app).get('/api/client/orders').set('Authorization', 'Bearer ' + clientToken);
        assert.equal(clientOrders.status, 200, JSON.stringify(clientOrders.body));
        const clientDirectOrder = clientOrders.body.orders.find(item => item.sn === walletOrder.sn);
        assert.ok(clientDirectOrder);
        assert.equal(clientDirectOrder.assignedFanniPhone, fanni.phone, 'customer must retain technician contact details after direct acceptance');
        assert.deepEqual(clientDirectOrder.offers, [], 'fixed-price orders must not expose legacy price offers');

        const assignedDetails = await request(app).get('/api/orders/' + walletOrder.sn + '/assigned-details')
          .set('Authorization', 'Bearer ' + fanniToken);
        assert.equal(assignedDetails.status, 200, JSON.stringify(assignedDetails.body));
        assert.equal(assignedDetails.body.order.paymentMethod, 'wallet');
        const clientChat = await request(app).post('/api/orders/' + walletOrder.sn + '/chat')
          .set('Authorization', 'Bearer ' + clientToken).send({ text: 'هل يمكن تحديد موعد الزيارة؟' });
        assert.equal(clientChat.status, 201, JSON.stringify(clientChat.body));
        const technicianChat = await request(app).post('/api/orders/' + walletOrder.sn + '/chat')
          .set('Authorization', 'Bearer ' + fanniToken).send({ text: 'نعم، يمكنني الحضور اليوم.' });
        assert.equal(technicianChat.status, 201, JSON.stringify(technicianChat.body));
        const visibleChat = await request(app).get('/api/orders/' + walletOrder.sn + '/chat')
          .set('Authorization', 'Bearer ' + clientToken);
        assert.equal(visibleChat.status, 200);
        assert.equal(visibleChat.body.messages.length, 2, 'direct-accept chat must be visible to both participants');

        const completed = await request(app).post('/api/orders/' + walletOrder.sn + '/complete')
          .set('Authorization', 'Bearer ' + fanniToken).send({});
        assert.equal(completed.status, 200, JSON.stringify(completed.body));
        const confirmed = await request(app).post('/api/orders/' + walletOrder.sn + '/confirm-completion')
          .set('Authorization', 'Bearer ' + clientToken).send({});
        assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
        assert.equal(confirmed.body.settlement.amount, 300);
        const settledOrder = await Order.findById(walletOrder._id).lean();
        assert.equal(settledOrder.clientPaymentStatus, 'settled');
        assert.equal(settledOrder.warrantyExpiresAt.getTime() - settledOrder.warrantyStartsAt.getTime(), 14 * 24 * 60 * 60 * 1000);
        assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), 1270, 'held service funds must be credited after the earlier commission deduction');
        assert.equal(await WalletTransaction.countDocuments({ order: walletOrder._id, type: 'technician_settlement' }), 1);

        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 1000 } });
        await Fanni.updateOne({ _id: fanni._id }, { $set: { walletBalance: 1000 } });
        const cashCreated = await createFixed('cash', 'fixed-cash-create-test-20261205', 'كاش');
        assert.equal(cashCreated.status, 201, JSON.stringify(cashCreated.body));
        const legacyCashOrder = await Order.findOne({ sn: cashCreated.body.sn });
        legacyCashOrder.paymentMethod = '';
        await legacyCashOrder.save();
        const legacyCashChoice = await request(app).post('/api/orders/' + legacyCashOrder.sn + '/payment-method')
          .set('Authorization', 'Bearer ' + clientToken).send({ paymentMethod: 'cash' });
        assert.equal(legacyCashChoice.status, 200, JSON.stringify(legacyCashChoice.body));
        assert.equal(legacyCashChoice.body.order.paymentMethod, 'cash');
        const cashOrder = await publish(cashCreated.body.sn);
        const cashAccepted = await request(app).post('/api/orders/' + cashOrder.sn + '/direct-accept')
          .set('Authorization', 'Bearer ' + fanniToken).send({});
        assert.equal(cashAccepted.status, 200, JSON.stringify(cashAccepted.body));
        const cashAcceptedOrder = await Order.findById(cashOrder._id).lean();
        assert.equal(cashAcceptedOrder.paymentMethod, 'cash');
        assert.equal(cashAcceptedOrder.cashDueAmount, 300);
        assert.equal(cashAcceptedOrder.clientPaymentStatus, 'unpaid');
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 1000, 'cash selection must not debit or hold customer wallet funds');
        assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), 970, 'cash acceptance must still deduct the technician commission');
        assert.equal(await WalletTransaction.countDocuments({ order: cashOrder._id, type: 'client_escrow_hold' }), 0);
        await request(app).post('/api/orders/' + cashOrder.sn + '/complete').set('Authorization', 'Bearer ' + fanniToken).send({});
        const cashConfirmed = await request(app).post('/api/orders/' + cashOrder.sn + '/confirm-completion')
          .set('Authorization', 'Bearer ' + clientToken).send({});
        assert.equal(cashConfirmed.status, 200, JSON.stringify(cashConfirmed.body));
        assert.equal(await WalletTransaction.countDocuments({ order: cashOrder._id, type: 'technician_settlement' }), 0);
        assert.equal(Number((await Fanni.findById(fanni._id).lean()).walletBalance), 970, 'cash proceeds are collected directly and must not be credited a second time to the technician wallet');

        secondFanni = await Fanni.create({
          name: 'فني اختبار قبول مباشر ثانٍ', phone: '01019999992', passwordHash: 'test-hash',
          role: 'fanni', status: 'معتمد', specialties: [service], areas: ['المعادي'],
          walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        await Fanni.updateOne({ _id: fanni._id }, { $set: { walletBalance: 1000 } });
        const raceCreated = await createFixed('cash', 'fixed-race-create-test-20261205', 'سباق قبول');
        assert.equal(raceCreated.status, 201, JSON.stringify(raceCreated.body));
        const raceOrder = await publish(raceCreated.body.sn);
        const [firstAccept, secondAccept] = await Promise.all([
          request(app).post('/api/orders/' + raceOrder.sn + '/direct-accept').set('Authorization', 'Bearer ' + fanniToken).send({}),
          request(app).post('/api/orders/' + raceOrder.sn + '/direct-accept').set('Authorization', 'Bearer ' + tokenFor(secondFanni)).send({})
        ]);
        assert.equal([firstAccept, secondAccept].filter(response => response.status === 200).length, 1, 'only one technician may win a simultaneous acceptance');
        assert.equal([firstAccept, secondAccept].filter(response => response.status === 409).length, 1, 'the losing technician must receive a conflict response');
        assert.equal(await WalletTransaction.countDocuments({ order: raceOrder._id, type: 'commission' }), 1, 'simultaneous acceptance must never deduct commission twice');
      } finally {
        if (originalService) await Service.updateOne({ _id: serviceDoc._id }, { $set: originalService });
        else if (serviceDoc) await Service.deleteOne({ _id: serviceDoc._id });
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: Number(clientBefore.walletBalance || 0), walletFrozen: Boolean(clientBefore.walletFrozen) } });
        if (fanni) await Fanni.deleteOne({ _id: fanni._id });
        if (testOrderIds.length) {
          await WalletTransaction.deleteMany({ order: { $in: testOrderIds } });
          await Order.deleteMany({ _id: { $in: testOrderIds } });
        }
        if (secondFanni) await Fanni.deleteOne({ _id: secondFanni._id });
      }
    });

    await test('concurrent wallet acceptance across two orders cannot overspend the customer balance', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      let serviceDoc = await Service.findOne({ name: service });
      const originalService = serviceDoc ? {
        pricingType: serviceDoc.pricingType, priceMin: serviceDoc.priceMin, priceMax: serviceDoc.priceMax,
        category: serviceDoc.category, isActive: serviceDoc.isActive
      } : null;
      const clientBefore = await Client.findById(clientId).lean();
      const technicians = [];
      const orderIds = [];
      const suffix = String(Date.now());
      const tokenFor = user => jwt.sign({
        id: String(user._id), role: 'fanni', tokenVersion: Number(user.tokenVersion || 0)
      }, process.env.JWT_SECRET, { expiresIn: '30d' });
      try {
        if (!serviceDoc) {
          serviceDoc = await Service.create({
            name: service, category: 'اختبار سباق المحفظة', isActive: true,
            pricingType: 'fixed', priceMin: 300, priceMax: 300
          });
        } else {
          serviceDoc.pricingType = 'fixed';
          serviceDoc.priceMin = 300;
          serviceDoc.priceMax = 300;
          await serviceDoc.save();
        }
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 300, walletFrozen: false } });
        for (let i = 0; i < 2; i++) {
          const created = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + clientToken)
            .send({
              service, area: 'المعادي', address: 'عنوان اختبار سباق المحفظة ' + i,
              description: 'اختبار تنافس طلبين على رصيد يكفي طلبًا واحدًا فقط.',
              paymentMethod: 'wallet', idempotencyKey: 'wallet-last-balance-' + suffix + '-' + i
            });
          assert.equal(created.status, 201, JSON.stringify(created.body));
          const order = await Order.findOne({ sn: created.body.sn });
          assert.ok(order);
          order.status = 'تم النشر';
          order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
          await order.save();
          orderIds.push(order._id);
        }
        for (let i = 0; i < 2; i++) {
          technicians.push(await Fanni.create({
            name: 'فني سباق المحفظة ' + i, phone: '0101' + suffix.slice(-6) + i,
            passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
            specialties: [service], areas: ['المعادي'], walletBalance: 1000, acceptingOrders: true,
            technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
          }));
        }
        const orders = await Order.find({ _id: { $in: orderIds } }).sort({ createdAt: 1 }).lean();
        assert.equal(orders.length, 2);
        const attempts = await Promise.all(orders.map((order, index) =>
          request(app).post('/api/orders/' + order.sn + '/direct-accept')
            .set('Authorization', 'Bearer ' + tokenFor(technicians[index])).send({})
        ));
        assert.equal(attempts.filter(item => item.status === 200).length, 1,
          'exactly one order may reserve the only available 300 EGP');
        assert.equal(attempts.filter(item => item.status === 409).length, 1,
          'the other acceptance must fail as a conflict/insufficient-balance response');
        const persisted = await Order.find({ _id: { $in: orderIds } }).lean();
        const winners = persisted.filter(item => item.clientPaymentStatus === 'held');
        const losers = persisted.filter(item => item.clientPaymentStatus !== 'held');
        assert.equal(winners.length, 1);
        assert.equal(losers.length, 1);
        assert.ok(!losers[0].assignedFanni);
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 0,
          'the wallet must not become negative');
        assert.equal(await WalletTransaction.countDocuments({ order: { $in: orderIds }, type: 'client_escrow_hold' }), 1);
        assert.equal(await WalletTransaction.countDocuments({ order: { $in: orderIds }, type: 'commission' }), 1);
        assert.equal(await WalletTransaction.countDocuments({ order: losers[0]._id }), 0,
          'the losing order must have no financial ledger entries');
        const commission = await WalletTransaction.findOne({ order: winners[0]._id, type: 'commission' }).lean();
        const winner = technicians.find(item => String(item._id) === String(winners[0].assignedFanni));
        const loser = technicians.find(item => String(item._id) !== String(winners[0].assignedFanni));
        assert.ok(commission);
        assert.equal(Number((await Fanni.findById(winner._id).lean()).walletBalance), 1000 + Number(commission.amount));
        assert.equal(Number((await Fanni.findById(loser._id).lean()).walletBalance), 1000,
          'the technician whose order lost must not be charged commission');
      } finally {
        if (orderIds.length) {
          await WalletTransaction.deleteMany({ order: { $in: orderIds } });
          await Order.deleteMany({ _id: { $in: orderIds } });
        }
        for (const technician of technicians) await Fanni.deleteOne({ _id: technician._id });
        await Client.updateOne({ _id: clientId }, {
          $set: { walletBalance: Number(clientBefore.walletBalance || 0), walletFrozen: Boolean(clientBefore.walletFrozen) }
        });
        if (originalService) await Service.updateOne({ _id: serviceDoc._id }, { $set: originalService });
        else if (serviceDoc) await Service.deleteOne({ _id: serviceDoc._id });
      }
    });

    await test('simultaneous customer completion confirmations settle once and preserve the original warranty', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      let serviceDoc = await Service.findOne({ name: service });
      const originalService = serviceDoc ? {
        pricingType: serviceDoc.pricingType, priceMin: serviceDoc.priceMin, priceMax: serviceDoc.priceMax,
        category: serviceDoc.category, isActive: serviceDoc.isActive
      } : null;
      const clientBefore = await Client.findById(clientId).lean();
      let technician = null;
      let orderId = null;
      const suffix = String(Date.now());
      try {
        if (!serviceDoc) {
          serviceDoc = await Service.create({
            name: service, category: 'اختبار تأكيد الاستلام', isActive: true,
            pricingType: 'fixed', priceMin: 300, priceMax: 300
          });
        } else {
          serviceDoc.pricingType = 'fixed';
          serviceDoc.priceMin = 300;
          serviceDoc.priceMax = 300;
          await serviceDoc.save();
        }
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 300, walletFrozen: false } });
        technician = await Fanni.create({
          name: 'فني اختبار تأكيد متزامن', phone: '0101777' + suffix.slice(-4),
          passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
          specialties: [service], areas: ['المعادي'], walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        const technicianToken = jwt.sign({
          id: String(technician._id), role: 'fanni', tokenVersion: Number(technician.tokenVersion || 0)
        }, process.env.JWT_SECRET, { expiresIn: '30d' });
        const created = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + clientToken)
          .send({
            service, area: 'المعادي', address: 'عنوان اختبار تأكيد الاستلام',
            description: 'اختبار تأكيد العميل مرتين بالتزامن ومنع تكرار التسوية.',
            paymentMethod: 'wallet', idempotencyKey: 'concurrent-confirm-' + suffix
          });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const order = await Order.findOne({ sn: created.body.sn });
        assert.ok(order);
        orderId = order._id;
        order.status = 'تم النشر';
        order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
        await order.save();
        const accepted = await request(app).post('/api/orders/' + order.sn + '/direct-accept')
          .set('Authorization', 'Bearer ' + technicianToken).send({});
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const completed = await request(app).post('/api/orders/' + order.sn + '/complete')
          .set('Authorization', 'Bearer ' + technicianToken).send({});
        assert.equal(completed.status, 200, JSON.stringify(completed.body));
        const [first, second] = await Promise.all([
          request(app).post('/api/orders/' + order.sn + '/confirm-completion').set('Authorization', 'Bearer ' + clientToken).send({}),
          request(app).post('/api/orders/' + order.sn + '/confirm-completion').set('Authorization', 'Bearer ' + clientToken).send({})
        ]);
        assert.ok([200, 409].includes(first.status), JSON.stringify(first.body));
        assert.ok([200, 409].includes(second.status), JSON.stringify(second.body));
        assert.ok([first, second].some(item => item.status === 200),
          'at least one concurrent confirmation must complete successfully');
        const persisted = await Order.findById(orderId).lean();
        assert.equal(persisted.clientPaymentStatus, 'settled');
        assert.ok(persisted.clientConfirmedAt);
        assert.equal(persisted.warrantyExpiresAt.getTime() - persisted.warrantyStartsAt.getTime(), 14 * 24 * 60 * 60 * 1000);
        assert.equal(await WalletTransaction.countDocuments({ order: orderId, type: 'client_escrow_hold' }), 1);
        assert.equal(await WalletTransaction.countDocuments({ order: orderId, type: 'commission' }), 1);
        assert.equal(await WalletTransaction.countDocuments({ order: orderId, type: 'technician_settlement' }), 1,
          'two simultaneous confirmations must produce only one settlement ledger entry');
        const settlement = await WalletTransaction.findOne({ order: orderId, type: 'technician_settlement' }).lean();
        const commission = await WalletTransaction.findOne({ order: orderId, type: 'commission' }).lean();
        assert.equal(Number(settlement.amount), 300);
        assert.equal(Number((await Fanni.findById(technician._id).lean()).walletBalance),
          1000 + Number(commission.amount) + 300,
          'technician must receive the held amount once, after one commission deduction');
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 0);
      } finally {
        if (orderId) {
          await WalletTransaction.deleteMany({ order: orderId });
          await Order.deleteOne({ _id: orderId });
        }
        if (technician) await Fanni.deleteOne({ _id: technician._id });
        await Client.updateOne({ _id: clientId }, {
          $set: { walletBalance: Number(clientBefore.walletBalance || 0), walletFrozen: Boolean(clientBefore.walletFrozen) }
        });
        if (originalService) await Service.updateOne({ _id: serviceDoc._id }, { $set: originalService });
        else if (serviceDoc) await Service.deleteOne({ _id: serviceDoc._id });
      }
    });

    await test('admin refund and technician completion racing cannot both close or pay the same held order', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      let serviceDoc = await Service.findOne({ name: service });
      const originalService = serviceDoc ? {
        pricingType: serviceDoc.pricingType, priceMin: serviceDoc.priceMin, priceMax: serviceDoc.priceMax,
        category: serviceDoc.category, isActive: serviceDoc.isActive
      } : null;
      const clientBefore = await Client.findById(clientId).lean();
      let technician = null;
      let orderId = null;
      const suffix = String(Date.now());
      try {
        if (!serviceDoc) {
          serviceDoc = await Service.create({
            name: service, category: 'اختبار سباق الاسترداد', isActive: true,
            pricingType: 'fixed', priceMin: 300, priceMax: 300
          });
        } else {
          serviceDoc.pricingType = 'fixed';
          serviceDoc.priceMin = 300;
          serviceDoc.priceMax = 300;
          await serviceDoc.save();
        }
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 300, walletFrozen: false } });
        technician = await Fanni.create({
          name: 'فني اختبار سباق الاسترداد', phone: '0101666' + suffix.slice(-4),
          passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
          specialties: [service], areas: ['المعادي'], walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        const technicianToken = jwt.sign({
          id: String(technician._id), role: 'fanni', tokenVersion: Number(technician.tokenVersion || 0)
        }, process.env.JWT_SECRET, { expiresIn: '30d' });
        const created = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + clientToken)
          .send({
            service, area: 'المعادي', address: 'عنوان اختبار سباق الاسترداد',
            description: 'اختبار تعارض استرداد الإدارة مع إعلان الفني إنهاء الخدمة.',
            paymentMethod: 'wallet', idempotencyKey: 'refund-complete-race-' + suffix
          });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const order = await Order.findOne({ sn: created.body.sn });
        assert.ok(order);
        orderId = order._id;
        order.status = 'تم النشر';
        order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
        await order.save();
        const accepted = await request(app).post('/api/orders/' + order.sn + '/direct-accept')
          .set('Authorization', 'Bearer ' + technicianToken).send({});
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const [refund, completion] = await Promise.all([
          request(app).post('/api/admin/client-wallet/orders/' + order.sn + '/refund')
            .set('Authorization', 'Bearer ' + adminToken)
            .send({ reason: 'اختبار سباق الاسترداد مع إنهاء الفني' }),
          request(app).post('/api/orders/' + order.sn + '/complete')
            .set('Authorization', 'Bearer ' + technicianToken).send({})
        ]);
        assert.ok([200, 409].includes(refund.status), JSON.stringify(refund.body));
        assert.ok([200, 409].includes(completion.status), JSON.stringify(completion.body));
        assert.equal([refund, completion].filter(item => item.status === 200).length, 1,
          'exactly one of refund or completion declaration may win the order-state race');
        const persisted = await Order.findById(orderId).lean();
        const refundCount = await WalletTransaction.countDocuments({ order: orderId, type: 'client_refund' });
        const settlementCount = await WalletTransaction.countDocuments({ order: orderId, type: 'technician_settlement' });
        if (refund.status === 200) {
          assert.equal(persisted.status, 'ملغي');
          assert.equal(persisted.clientPaymentStatus, 'refunded');
          assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 300);
          assert.equal(refundCount, 1);
          assert.equal(settlementCount, 0, 'a refunded order must never also settle to the technician');
        } else {
          assert.equal(persisted.status, 'بانتظار تأكيد العميل');
          assert.equal(persisted.clientPaymentStatus, 'held');
          assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 0);
          assert.equal(refundCount, 0, 'a completion-winning order must not also refund the customer');
          const confirmed = await request(app).post('/api/orders/' + order.sn + '/confirm-completion')
            .set('Authorization', 'Bearer ' + clientToken).send({});
          assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
          assert.equal(await WalletTransaction.countDocuments({ order: orderId, type: 'technician_settlement' }), 1,
            'only customer confirmation may settle the held amount after technician completion');
          assert.equal(await WalletTransaction.countDocuments({ order: orderId, type: 'client_refund' }), 0);
          assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 0);
        }
      } finally {
        if (orderId) {
          await WalletTransaction.deleteMany({ order: orderId });
          await Order.deleteOne({ _id: orderId });
        }
        if (technician) await Fanni.deleteOne({ _id: technician._id });
        await Client.updateOne({ _id: clientId }, {
          $set: { walletBalance: Number(clientBefore.walletBalance || 0), walletFrozen: Boolean(clientBefore.walletFrozen) }
        });
        if (originalService) await Service.updateOne({ _id: serviceDoc._id }, { $set: originalService });
        else if (serviceDoc) await Service.deleteOne({ _id: serviceDoc._id });
      }
    });

    await test('technician concurrent acceptances allow same-area jobs and reject cross-area jobs', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      const { AREA_OPTIONS } = require('../config/areas');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      let serviceDoc = await Service.findOne({ name: service });
      const originalService = serviceDoc ? {
        pricingType: serviceDoc.pricingType, priceMin: serviceDoc.priceMin, priceMax: serviceDoc.priceMax,
        category: serviceDoc.category, isActive: serviceDoc.isActive
      } : null;
      const clientBefore = await Client.findById(clientId).lean();
      const technicians = [];
      const orderIds = [];
      const suffix = String(Date.now());
      const tokenFor = user => jwt.sign({
        id: String(user._id), role: 'fanni', tokenVersion: Number(user.tokenVersion || 0)
      }, process.env.JWT_SECRET, { expiresIn: '30d' });
      try {
        if (!serviceDoc) {
          serviceDoc = await Service.create({
            name: service, category: 'اختبار مناطق الفني', isActive: true,
            pricingType: 'fixed', priceMin: 300, priceMax: 300
          });
        } else {
          serviceDoc.pricingType = 'fixed';
          serviceDoc.priceMin = 300;
          serviceDoc.priceMax = 300;
          await serviceDoc.save();
        }
        const areas = AREA_OPTIONS.map(item => String(item || '').trim()).filter(Boolean);
        const areaA = areas.find(item => item === 'المعادي') || 'المعادي';
        const areaB = areas.find(item => item === 'مدينة نصر') || areas.find(item => item !== areaA);
        assert.ok(areaB && areaB !== areaA, 'the configured approved-area catalog must provide two distinct areas');
        const createCashOrder = async (area, key) => {
          const created = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + clientToken)
            .send({
              service, area, address: 'عنوان اختبار المناطق ' + key,
              description: 'اختبار قبول طلبات الفني داخل نفس المنطقة ومنع الانتقال المتزامن لمنطقة أخرى.',
              paymentMethod: 'cash', idempotencyKey: key
            });
          assert.equal(created.status, 201, JSON.stringify(created.body));
          const order = await Order.findOne({ sn: created.body.sn });
          assert.ok(order);
          order.status = 'تم النشر';
          order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
          await order.save();
          orderIds.push(order._id);
          return order;
        };
        await Client.updateOne({ _id: clientId }, { $set: { walletFrozen: false } });
        const sameAreaOrders = [
          await createCashOrder(areaA, 'same-area-race-' + suffix + '-a'),
          await createCashOrder(areaA, 'same-area-race-' + suffix + '-b')
        ];
        const sameAreaTechnician = await Fanni.create({
          name: 'فني اختبار نفس المنطقة', phone: '0102' + suffix.slice(-6) + '1',
          passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
          specialties: [service], areas: [areaA, areaB], walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        technicians.push(sameAreaTechnician);
        const sameAreaToken = tokenFor(sameAreaTechnician);
        const sameAreaResults = await Promise.all(sameAreaOrders.map(order =>
          request(app).post('/api/orders/' + order.sn + '/direct-accept')
            .set('Authorization', 'Bearer ' + sameAreaToken).send({})
        ));
        assert.ok(sameAreaResults.some(item => item.status === 200),
          'at least one same-area acceptance must commit');
        for (let i = 0; i < sameAreaResults.length; i++) {
          if (sameAreaResults[i].status === 200) continue;
          assert.equal(sameAreaResults[i].status, 409, JSON.stringify(sameAreaResults[i].body));
          const retry = await request(app).post('/api/orders/' + sameAreaOrders[i].sn + '/direct-accept')
            .set('Authorization', 'Bearer ' + sameAreaToken).send({});
          assert.equal(retry.status, 200, JSON.stringify(retry.body));
        }
        const sameAreaPersisted = await Order.find({ _id: { $in: sameAreaOrders.map(item => item._id) } }).lean();
        assert.equal(sameAreaPersisted.filter(item => String(item.assignedFanni) === String(sameAreaTechnician._id)).length, 2,
          'the same technician must be able to accept both jobs in the same area after a transient collision is retried');

        const differentAreaOrders = [
          await createCashOrder(areaA, 'different-area-race-' + suffix + '-a'),
          await createCashOrder(areaB, 'different-area-race-' + suffix + '-b')
        ];
        const differentAreaTechnician = await Fanni.create({
          name: 'فني اختبار منطقتين', phone: '0102' + suffix.slice(-6) + '2',
          passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
          specialties: [service], areas: [areaA, areaB], walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        technicians.push(differentAreaTechnician);
        const differentAreaToken = tokenFor(differentAreaTechnician);
        const differentAreaResults = await Promise.all(differentAreaOrders.map(order =>
          request(app).post('/api/orders/' + order.sn + '/direct-accept')
            .set('Authorization', 'Bearer ' + differentAreaToken).send({})
        ));
        assert.equal(differentAreaResults.filter(item => item.status === 200).length, 1,
          'a technician must not concurrently accept orders in two different areas');
        assert.equal(differentAreaResults.filter(item => item.status === 409).length, 1);
        const differentAreaPersisted = await Order.find({ _id: { $in: differentAreaOrders.map(item => item._id) } }).lean();
        assert.equal(differentAreaPersisted.filter(item => String(item.assignedFanni) === String(differentAreaTechnician._id)).length, 1);
      } finally {
        if (orderIds.length) {
          await WalletTransaction.deleteMany({ order: { $in: orderIds } });
          await Order.deleteMany({ _id: { $in: orderIds } });
        }
        for (const technician of technicians) await Fanni.deleteOne({ _id: technician._id });
        await Client.updateOne({ _id: clientId }, {
          $set: { walletBalance: Number(clientBefore.walletBalance || 0), walletFrozen: Boolean(clientBefore.walletFrozen) }
        });
        if (originalService) await Service.updateOne({ _id: serviceDoc._id }, { $set: originalService });
        else if (serviceDoc) await Service.deleteOne({ _id: serviceDoc._id });
      }
    });

    await test('wallet order balances reconcile exactly with escrow, commission and settlement ledger entries', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Service = require('../models/Service');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      let serviceDoc = await Service.findOne({ name: service });
      const originalService = serviceDoc ? {
        pricingType: serviceDoc.pricingType, priceMin: serviceDoc.priceMin, priceMax: serviceDoc.priceMax,
        category: serviceDoc.category, isActive: serviceDoc.isActive
      } : null;
      const clientBefore = await Client.findById(clientId).lean();
      let technician = null;
      let orderId = null;
      const suffix = String(Date.now());
      try {
        if (!serviceDoc) {
          serviceDoc = await Service.create({
            name: service, category: 'اختبار مطابقة كشف الحساب', isActive: true,
            pricingType: 'fixed', priceMin: 300, priceMax: 300
          });
        } else {
          serviceDoc.pricingType = 'fixed';
          serviceDoc.priceMin = 300;
          serviceDoc.priceMax = 300;
          await serviceDoc.save();
        }
        await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 500, walletFrozen: false } });
        technician = await Fanni.create({
          name: 'فني اختبار مطابقة كشف الحساب', phone: '0101555' + suffix.slice(-4),
          passwordHash: 'test-hash', role: 'fanni', status: 'معتمد',
          specialties: [service], areas: ['المعادي'], walletBalance: 1000, acceptingOrders: true,
          technicianGuidelinesAcceptedAt: new Date(), technicianGuidelinesVersion: '2026-10-20-v1'
        });
        const technicianToken = jwt.sign({
          id: String(technician._id), role: 'fanni', tokenVersion: Number(technician.tokenVersion || 0)
        }, process.env.JWT_SECRET, { expiresIn: '30d' });
        const created = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + clientToken)
          .send({
            service, area: 'المعادي', address: 'عنوان اختبار مطابقة كشف الحساب',
            description: 'مطابقة رصيد العميل والفني مع حركات الحجز والعمولة والتسوية.',
            paymentMethod: 'wallet', idempotencyKey: 'wallet-ledger-reconcile-' + suffix
          });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const order = await Order.findOne({ sn: created.body.sn });
        assert.ok(order);
        orderId = order._id;
        order.status = 'تم النشر';
        order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
        await order.save();
        const accepted = await request(app).post('/api/orders/' + order.sn + '/direct-accept')
          .set('Authorization', 'Bearer ' + technicianToken).send({});
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const completed = await request(app).post('/api/orders/' + order.sn + '/complete')
          .set('Authorization', 'Bearer ' + technicianToken).send({});
        assert.equal(completed.status, 200, JSON.stringify(completed.body));
        const confirmed = await request(app).post('/api/orders/' + order.sn + '/confirm-completion')
          .set('Authorization', 'Bearer ' + clientToken).send({});
        assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));

        const persisted = await Order.findById(orderId).lean();
        const entries = await WalletTransaction.find({ order: orderId }).sort({ createdAt: 1 }).lean();
        assert.equal(entries.length, 3, 'the wallet order must have exactly one hold, commission and settlement entry');
        const hold = entries.find(item => item.type === 'client_escrow_hold');
        const commission = entries.find(item => item.type === 'commission');
        const settlement = entries.find(item => item.type === 'technician_settlement');
        assert.ok(hold && commission && settlement);
        assert.equal(Number(hold.amount), -300);
        assert.equal(Number(hold.balanceBefore), 500);
        assert.equal(Number(hold.balanceAfter), 200);
        assert.equal(Number(hold.balanceAfter), Number(hold.balanceBefore) + Number(hold.amount),
          'customer escrow movement must reconcile arithmetically');
        assert.equal(Number(commission.balanceAfter), Number(commission.balanceBefore) + Number(commission.amount),
          'technician commission movement must reconcile arithmetically');
        assert.equal(Number(settlement.amount), 300);
        assert.equal(Number(settlement.balanceAfter), Number(settlement.balanceBefore) + Number(settlement.amount),
          'technician settlement movement must reconcile arithmetically');
        assert.equal(Number(settlement.balanceBefore), Number(commission.balanceAfter),
          'technician settlement must begin from the post-commission balance');
        assert.equal(persisted.clientPaymentTransactionNumber, hold.transactionNumber);
        assert.equal(persisted.commissionTransactionNumber, commission.transactionNumber);
        assert.equal(persisted.technicianSettlementTransactionNumber, settlement.transactionNumber);
        assert.equal(persisted.clientPaymentStatus, 'settled');
        assert.equal(Number((await Client.findById(clientId).lean()).walletBalance), 200,
          'customer ending balance must equal starting balance less the escrow hold');
        assert.equal(Number((await Fanni.findById(technician._id).lean()).walletBalance), Number(settlement.balanceAfter),
          'technician ending balance must equal the final ledger balance');
        assert.equal(Number((await Fanni.findById(technician._id).lean()).walletBalance),
          1000 + Number(commission.amount) + Number(settlement.amount));
      } finally {
        if (orderId) {
          await WalletTransaction.deleteMany({ order: orderId });
          await Order.deleteOne({ _id: orderId });
        }
        if (technician) await Fanni.deleteOne({ _id: technician._id });
        await Client.updateOne({ _id: clientId }, {
          $set: { walletBalance: Number(clientBefore.walletBalance || 0), walletFrozen: Boolean(clientBefore.walletFrozen) }
        });
        if (originalService) await Service.updateOne({ _id: serviceDoc._id }, { $set: originalService });
        else if (serviceDoc) await Service.deleteOne({ _id: serviceDoc._id });
      }
    });

    await test('cash-selected orders stay wallet-neutral for base price and every price increase', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const Fanni = require('../models/Fanni');
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const jwt = require('jsonwebtoken');
      const service = ALL_SERVICES[0];
      const fanni = await Fanni.findOne({ phone: '01012345680', role: 'fanni' });
      assert.ok(fanni);
      const fanniToken = jwt.sign({
        id: String(fanni._id), role: 'fanni', tokenVersion: Number(fanni.tokenVersion || 0)
      }, process.env.JWT_SECRET, { expiresIn: '30d' });
      await Client.updateOne({ _id: clientId }, { $set: { walletBalance: 321 } });
      const created = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + clientToken)
        .send({ service, area: 'المعادي', address: 'شارع اختبار الدفع النقدي', description: 'اختبار الدفع النقدي بالكامل', paymentMethod: 'cash' });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const order = await Order.findOne({ sn: created.body.sn });
      order.status = 'تم النشر';
      order.expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
      await order.save();
      const offer = await request(app).post('/api/fanni/orders/' + order.sn + '/offer')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ price: 500, message: 'عرض نقدي للاختبار' });
      assert.equal(offer.status, 201, JSON.stringify(offer.body));
      const offerId = String((await Order.findById(order._id).lean()).offers[0]._id);
      const accepted = await request(app).post('/api/orders/' + order.sn + '/accept')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ offerId, paymentMethod: 'cash' });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      assert.equal(accepted.body.paymentSummary.paymentMethod, 'cash');
      assert.equal(accepted.body.paymentSummary.baseWalletAmount, 0);
      assert.equal(accepted.body.paymentSummary.cashDueAmount, 500);
      assert.equal((await Client.findById(clientId).lean()).walletBalance, 321, 'cash acceptance must not debit or hold client wallet funds');
      const blockedManualCashPayment = await request(app).post('/api/client/orders/' + order.sn + '/pay').set('Authorization', 'Bearer ' + clientToken).send({});
      assert.equal(blockedManualCashPayment.status, 409, 'cash orders must reject manual wallet payment');
      assert.equal(blockedManualCashPayment.body.code, 'ORDER_PAYMENT_METHOD_LOCKED');
      const acceptedOrder = await Order.findById(order._id).lean();
      assert.equal(acceptedOrder.clientPaymentAmount, 0);
      assert.equal(acceptedOrder.clientPaymentStatus, 'unpaid');
      assert.equal(await WalletTransaction.countDocuments({ order: order._id, type: 'client_escrow_hold' }), 0);
      const increase = await request(app).post('/api/orders/' + order.sn + '/price-change')
        .set('Authorization', 'Bearer ' + fanniToken)
        .send({ newPrice: 600, reason: 'تم اكتشاف مستلزمات إضافية مطلوبة' });
      assert.equal(increase.status, 201, JSON.stringify(increase.body));
      const decision = await request(app).post('/api/orders/' + order.sn + '/price-change/' + String(increase.body.request._id) + '/decision')
        .set('Authorization', 'Bearer ' + clientToken).send({ approved: true });
      assert.equal(decision.status, 200, JSON.stringify(decision.body));
      assert.equal(decision.body.request.walletAmount, 0);
      assert.equal(decision.body.request.cashAmount, 100);
      assert.equal(decision.body.paymentSummary.cashDueAmount, 600);
      assert.equal((await Client.findById(clientId).lean()).walletBalance, 321, 'cash price increases must never debit the client wallet');
      const finalOrder = await Order.findById(order._id).lean();
      assert.equal(finalOrder.paymentMethod, 'cash');
      assert.equal(finalOrder.cashDueAmount, 600);
      assert.equal(finalOrder.clientPaymentAmount, 0);
      assert.equal(await WalletTransaction.countDocuments({ order: order._id, type: 'client_escrow_hold' }), 0);
    });

    await test('browser customer order cards show a separate pre-acceptance chat for every offer', async () => {
      const clientAccountUi = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-account.js'), 'utf8');
      const clientActions = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-actions.js'), 'utf8');
      const clientCore = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-core.js'), 'utf8');
      const clientRoute = fs.readFileSync(path.join(__dirname, '../routes/client.js'), 'utf8');
      const clientCommerce = fs.readFileSync(path.join(__dirname, '../routes/clientCommerce.js'), 'utf8');
      const lifecycle = fs.readFileSync(path.join(__dirname, '../routes/order/lifecycle.js'), 'utf8');
      const priceChanges = fs.readFileSync(path.join(__dirname, '../routes/order/chat.js'), 'utf8');
      assert.ok(clientAccountUi.includes('client-account-prechat-'));
      assert.ok(clientAccountUi.includes('sendAccountOfferQuestion'));
      assert.ok(clientAccountUi.includes('offerId=String(v._id||v.offerId||v.id||'));
      assert.ok(clientActions.includes('API.chat(input,offerId)'));
      assert.ok(clientCore.includes('async chat(sn,offerId)'));
      assert.ok(clientRoute.includes('chatMessages: (data.chatMessages || [])'));
      assert.ok(clientRoute.includes('offerId: String(offer._id || \'\')'));
      assert.ok(clientCommerce.includes('ORDER_PAYMENT_METHOD_LOCKED'), 'new cash and wallet orders must not be manually charged again');
      assert.ok(lifecycle.includes('client-order-base-hold:'), 'wallet acceptance must create an idempotent base-price hold');
      assert.ok(priceChanges.includes('Math.min(increaseAmount, balanceBefore)'), 'wallet-backed increases must use available balance and track the cash shortfall');
    });

    await test('order chat rejects revoked technician sessions after password changes', async () => {
      const Fanni = require('../models/Fanni');
      const Order = require('../models/Order');
      const jwt = require('jsonwebtoken');
      const fanni = await Fanni.findOne({ phone: '01012345680', role: 'fanni' });
      assert.ok(fanni, 'technician fixture must exist');
      fanni.technicianGuidelinesAcceptedAt = new Date();
      fanni.technicianGuidelinesVersion = 'test-v1';
      await fanni.save();

      const order = await Order.findOne({ sn: orderSN });
      assert.ok(order);
      const originalStatus = order.status;
      const originalAssignedFanni = order.assignedFanni;
      const originalOffers = order.offers.map(item => item.toObject());
      const originalMessages = order.chatMessages.map(item => item.toObject());
      try {
        order.status = 'وصلتك عروض';
        order.offers.push({ fanni: fanni._id, fanniName: fanni.name, price: '500', priceNum: 500 });
        await order.save();
        const offerId = String(order.offers[order.offers.length - 1]._id);
        const oldTokenVersion = Number(fanni.tokenVersion || 0);
        const oldToken = jwt.sign({ id: String(fanni._id), role: 'fanni', tokenVersion: oldTokenVersion }, process.env.JWT_SECRET, { expiresIn: '30d' });

        const beforeRevocation = await request(app).get('/api/orders/' + orderSN + '/chat')
          .set('Authorization', 'Bearer ' + oldToken);
        assert.equal(beforeRevocation.status, 200);
        const sentBeforeRevocation = await request(app).post('/api/orders/' + orderSN + '/chat')
          .set('Authorization', 'Bearer ' + oldToken).send({ offerId, text: 'نعم' });
        assert.equal(sentBeforeRevocation.status, 201);

        fanni.tokenVersion = oldTokenVersion + 1;
        await fanni.save();
        const staleRead = await request(app).get('/api/orders/' + orderSN + '/chat')
          .set('Authorization', 'Bearer ' + oldToken);
        assert.equal(staleRead.status, 403, 'revoked technician token must not read chat history');
        const staleWrite = await request(app).post('/api/orders/' + orderSN + '/chat')
          .set('Authorization', 'Bearer ' + oldToken).send({ offerId, text: 'نعم' });
        assert.equal(staleWrite.status, 403, 'revoked technician token must not send chat messages');

        const currentToken = jwt.sign({ id: String(fanni._id), role: 'fanni', tokenVersion: Number(fanni.tokenVersion || 0) }, process.env.JWT_SECRET, { expiresIn: '30d' });
        const currentRead = await request(app).get('/api/orders/' + orderSN + '/chat')
          .set('Authorization', 'Bearer ' + currentToken);
        assert.equal(currentRead.status, 200, 'a current technician session must retain chat access');

        order.status = 'تم الانتهاء';
        order.assignedFanni = fanni._id;
        await order.save();
        const revokedRating = await request(app).post('/api/orders/' + orderSN + '/rating')
          .set('Authorization', 'Bearer ' + oldToken)
          .send({ stars: 1, comment: 'تقييم بجلسة ملغاة' });
        assert.equal(revokedRating.status, 401, 'revoked technician sessions must not submit ratings');

        const currentRating = await request(app).post('/api/orders/' + orderSN + '/rating')
          .set('Authorization', 'Bearer ' + currentToken)
          .send({ stars: 5, comment: 'تقييم بجلسة سارية' });
        assert.equal(currentRating.status, 201, 'the assigned technician with a current session can still rate');
      } finally {
        const orderToRestore = await Order.findOne({ sn: orderSN });
        if (orderToRestore) {
          orderToRestore.status = originalStatus;
          orderToRestore.assignedFanni = originalAssignedFanni;
          orderToRestore.offers = originalOffers;
          orderToRestore.chatMessages = originalMessages;
          await orderToRestore.save();
        }
      }
    });

    await test('client order responses collapse historical duplicate offers from the same technician', async () => {
      const { ALL_SERVICES } = require('../config/professions');
      const created = await request(app).post('/api/orders')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({
          service: ALL_SERVICES[0], area: 'المعادي', address: 'شارع التحرير 10',
          description: 'أحتاج فني لاختبار منع تكرار العروض', paymentMethod: 'cash'
        });
      assert.equal(created.status, 201);
      const Order = require('../models/Order');
      const order = await Order.findOne({ sn: created.body.sn });
      assert.ok(order);
      const technicianId = new mongoose.Types.ObjectId();
      const duplicateOffer = {
        fanni: technicianId,
        fanniId: String(technicianId),
        fanniName: 'فني اختبار',
        price: '250',
        priceNum: 250,
        message: 'عرض تجريبي'
      };
      order.offers.push({ ...duplicateOffer }, { ...duplicateOffer });
      await order.save();

      const response = await request(app).get('/api/client/orders')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(response.status, 200);
      const visibleOrder = response.body.orders.find(item => item.sn === created.body.sn);
      assert.ok(visibleOrder);
      assert.equal(visibleOrder.offers.length, 1);
      assert.equal(visibleOrder.offers[0].fanniName, 'فني اختبار');
    });

    await test('offer submission uses an atomic guard against concurrent duplicate offers', async () => {
      const source = fs.readFileSync(path.join(__dirname, '../routes/order/offers.js'), 'utf8');
      const offerStart = source.indexOf("router.post('/:sn/offer'");
      const offerEnd = source.indexOf("\n  return router;", offerStart);
      assert.notEqual(offerStart, -1);
      assert.notEqual(offerEnd, -1);
      const offerRoute = source.slice(offerStart, offerEnd);
      assert.match(offerRoute, /Order\.findOneAndUpdate\(/);
      assert.match(offerRoute, /'offers\.fanni': \{ \$ne: req\.userId \}/);
      assert.match(offerRoute, /\$push: \{ offers: offerPayload \}/);
      assert.match(offerRoute, /سبق أن أرسلت عرضًا لهذا الطلب/);
    });

    await test('account owner can retrieve linked orders without exposing platform commission', async () => {
      const r = await request(app).get('/api/orders/' + orderSN)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(r.status, 200);
      const staleStandaloneToken = await request(app).get('/api/orders/' + orderSN)
        .query({ clientToken: orderClientToken });
      assert.equal(staleStandaloneToken.status, 200, 'a token issued for this account-bound order remains compatible with the client UI');
      assert.equal(r.body.order.sn, orderSN);
      assert.equal(Object.prototype.hasOwnProperty.call(r.body.order, 'commissionRate'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(r.body.order, 'commissionAmount'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(r.body.order, 'commissionCharged'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(r.body.order, 'commissionChargedAt'), false);
      const source = fs.readFileSync(path.join(__dirname, '../routes/order/lifecycle.js'), 'utf8');
      const acceptStart = source.indexOf("router.post('/:sn/accept'");
      const acceptEnd = source.indexOf("router.post('/:sn/cancel'", acceptStart);
      assert.notEqual(acceptStart, -1);
      assert.notEqual(acceptEnd, -1);
      const acceptRoute = source.slice(acceptStart, acceptEnd);
      assert.doesNotMatch(acceptRoute, /responsePayload\s*=\s*\{[\s\S]{0,250}commission\s*:/);
      assert.match(acceptRoute, /code: 'ORDER_PAYMENT_METHOD_REQUIRED'/);
      assert.match(acceptRoute, /paymentMethod === 'wallet'/);
      assert.match(acceptRoute, /paymentSummary: \{ paymentMethod, baseWalletAmount, cashDueAmount/);
      assert.match(acceptRoute, /notificationCommissionAmount = commissionAmount/);
      assert.match(acceptRoute, /notificationCommissionRate = commissionRate/);
      assert.doesNotMatch(acceptRoute, /responsePayload\.commission\?\./);
      const chatSource = fs.readFileSync(path.join(__dirname, '../routes/order/chat.js'), 'utf8');
      assert.match(chatSource, /تمت الموافقة على السعر الجديد\./);
      assert.match(chatSource, /typeof req\.body\?\.approved !== 'boolean'/);
      assert.match(chatSource, /const chatMessageLimiter = rateLimit/);
      assert.match(chatSource, /router\.post\('\/:sn\/chat', chatMessageLimiter,/);
    });

    await test('suspended clients lose access through old JWTs and order-bound tokens', async () => {
      const Client = require('../models/Client');
      const client = await Client.findById(clientId);
      assert.ok(client);
      client.status = 'معلق';
      await client.save();

      const trackedWithOldSession = await request(app).get('/api/orders/' + orderSN)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(trackedWithOldSession.status, 403);

      const chatWithOldSession = await request(app).get('/api/orders/' + orderSN + '/chat')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(chatWithOldSession.status, 403);

      const claimedOrderToken = await request(app).get('/api/orders/' + orderSN)
        .query({ clientToken: orderClientToken });
      assert.equal(claimedOrderToken.status, 403, 'a standalone tracking token must stop working after the order is linked to an account');

      client.status = 'نشط';
      await client.save();
    });

    await test('claiming a legacy order revokes its standalone tracking token', async () => {
      const Order = require('../models/Order');
      const jwt = require('jsonwebtoken');
      const legacy = await Order.create({
        sn: 'SN999998',
        service: 'صيانة تكييف',
        area: 'مدينة نصر',
        clientName: 'عميل اختبار قديم',
        clientPhone: '01012345678',
        description: 'طلب قديم لاختبار ربطه بحساب العميل',
        status: 'قيد المراجعة'
      });
      const legacyToken = jwt.sign({
        purpose: 'client-order',
        orderId: String(legacy._id),
        sn: legacy.sn
      }, process.env.JWT_SECRET, { expiresIn: '30d' });

      const beforeClaim = await request(app).get('/api/orders/' + legacy.sn)
        .query({ clientToken: legacyToken });
      assert.equal(beforeClaim.status, 200, 'legacy standalone token remains usable before account claim');

      const claimed = await request(app).post('/api/client/orders/claim')
        .set('Authorization', 'Bearer ' + clientToken)
        .send({ sn: legacy.sn, clientToken: legacyToken });
      assert.equal(claimed.status, 200);

      const oldTokenAccess = await request(app).get('/api/orders/' + legacy.sn)
        .query({ clientToken: legacyToken });
      assert.equal(oldTokenAccess.status, 403);

      const accountAccess = await request(app).get('/api/orders/' + legacy.sn)
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(accountAccess.status, 200);
    });

    await test('only the order owner can cancel a pending order', async () => {
      const denied = await request(app).post('/api/orders/' + orderSN + '/cancel')
        .set('Authorization', 'Bearer ' + secondClientToken);
      assert.equal(denied.status, 403);

      const cancelled = await request(app).post('/api/orders/' + orderSN + '/cancel')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(cancelled.status, 200);
      assert.equal(cancelled.body.order.status, 'ملغي');

      const repeated = await request(app).post('/api/orders/' + orderSN + '/cancel')
        .set('Authorization', 'Bearer ' + clientToken);
      assert.equal(repeated.status, 409);

      const lifecycleSource = fs.readFileSync(path.join(__dirname, '../routes/order/lifecycle.js'), 'utf8');
      const cancelStart = lifecycleSource.indexOf("router.post('/:sn/cancel'");
      const cancelEnd = lifecycleSource.indexOf("router.post('/:sn/complete'", cancelStart);
      assert.notEqual(cancelStart, -1);
      assert.notEqual(cancelEnd, -1);
      const cancelRoute = lifecycleSource.slice(cancelStart, cancelEnd);
      assert.match(cancelRoute, /Order\.findOneAndUpdate\(/, 'cancellation must use an atomic conditional update');
      assert.match(cancelRoute, /assignedFanni:\s*null/, 'cancellation must lose the race if a technician was assigned');
      assert.doesNotMatch(cancelRoute, /order\.save\(\)/, 'a stale document save must not overwrite an accepted offer');
    });

    await test('tracking code alone does not expose order details', async () => {
      const r = await request(app).get('/api/orders/' + orderSN);
      assert.equal(r.status, 403);
    });

    await test('CORS preflight permits the recovery-ticket header for configured frontend origins', async () => {
      const r = await request(app).options('/api/password-recovery/request/test/messages')
        .set('Origin', 'https://www.hamzawy-sat.dynv6.net')
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type,x-recovery-token');
      assert.equal(r.status, 204);
      assert.match(String(r.headers['access-control-allow-headers'] || ''), /x-recovery-token/i);
    });

    await test('new technician referral records initialize both rewards to 150 EGP without changing client rewards', async () => {
      const registrationRisk = fs.readFileSync(path.join(__dirname, '../services/referralRegistrationRisk.js'), 'utf8');
      const rewardService = fs.readFileSync(path.join(__dirname, '../services/referralRewards.js'), 'utf8');
      assert.match(registrationRisk, /kind === 'fanni' \? \{ inviterReward: \{ amount: 150 \}, inviteeReward: \{ amount: 150 \} \} : \{\}/);
      assert.match(rewardService, /kind === 'fanni' \? 150 : 50/);
    });

    await test('referral rewards honor completion thresholds, exclude cancellations and credit both parties once', async () => {
      const Referral = require('../models/Referral');
      const Client = require('../models/Client');
      const Fanni = require('../models/Fanni');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const { refreshReferralProgress } = require('../services/referralRewards');
      const { makeReferralCode, readReferralCode } = require('../utils/referralCodes');

      const clients = await Client.create([
        { name: 'داعي اختبار', phone: '01000000001', passwordHash: 'test-hash' },
        { name: 'مدعو اختبار', phone: '01000000002', passwordHash: 'test-hash' }
      ]);
      const clientCode = makeReferralCode('client', String(clients[0]._id));
      assert.match(clientCode, /^[CT]-[a-f0-9]{24}-[A-Z0-9_-]{22}$/);
      assert.ok(clientCode.length <= 50, 'new referral signatures must fit the existing storage and API limit');
      assert.equal(readReferralCode(clientCode)?.inviterId, String(clients[0]._id));
      const legacySignature = require('crypto').createHmac('sha256', process.env.JWT_SECRET)
        .update('C:' + String(clients[0]._id).toLowerCase()).digest('hex').slice(0, 12).toUpperCase();
      const legacyClientCode = 'C-' + String(clients[0]._id).toLowerCase() + '-' + legacySignature;
      assert.equal(readReferralCode(legacyClientCode)?.inviterId, String(clients[0]._id), 'existing 48-bit invitation links must remain valid');
      assert.equal(readReferralCode(clientCode.slice(0, -1) + (clientCode.endsWith('A') ? 'B' : 'A')), null, 'tampered referral signatures must be rejected');
      await Referral.create({
        number: 'RFTESTCLIENT01', code: 'RFTESTCLIENT01', inviteCodeUsed: clientCode,
        kind: 'client', inviter: clients[0]._id, invitee: clients[1]._id, requiredCount: 1
      });
      await Order.create([
        { sn: 'SN990000', service: 'خدمة اختبار', area: 'القاهرة', clientName: 'مدعو اختبار', clientPhone: clients[1].phone, clientAccount: clients[1]._id, status: 'ملغي' },
        { sn: 'SN990001', service: 'خدمة اختبار', area: 'القاهرة', clientName: 'مدعو اختبار', clientPhone: clients[1].phone, clientAccount: clients[1]._id, status: 'تم الانتهاء', completionDeclaredAt: new Date() }
      ]);
      const AdminConfig = require('../models/AdminConfig');
      await AdminConfig.findOneAndUpdate({ key: 'main' }, { $set: { 'settings.referralsEnabled': false } }, { upsert: true, setDefaultsOnInsert: true });
      const clientOutcome = await refreshReferralProgress({ kind: 'client', inviteeId: clients[1]._id, mongoose });
      assert.equal(clientOutcome.status, 'completed');
      const clientBalances = await Client.find({ _id: { $in: clients.map(x => x._id) } }).sort({ phone: 1 }).lean();
      assert.deepEqual(clientBalances.map(x => x.walletBalance), [50, 50]);
      const clientTransactions = await WalletTransaction.find({ referralNumber: 'RFTESTCLIENT01', type: 'referral_reward' }).lean();
      assert.equal(clientTransactions.length, 2);
      assert.ok(clientTransactions.every(x => String(x.referral) === String(clientOutcome.referralId)));
      assert.equal(await refreshReferralProgress({ kind: 'client', inviteeId: clients[1]._id, mongoose }), null);
      const clientBalancesAfterRetry = await Client.find({ _id: { $in: clients.map(x => x._id) } }).sort({ phone: 1 }).lean();
      assert.deepEqual(clientBalancesAfterRetry.map(x => x.walletBalance), [50, 50]);

      const technicians = await Fanni.create([
        { name: 'فني داعي اختبار', phone: '01000000003', passwordHash: 'test-hash', specialties: ['تجربة'], areas: ['القاهرة'], status: 'معتمد', role: 'fanni' },
        { name: 'فني مدعو اختبار', phone: '01000000004', passwordHash: 'test-hash', specialties: ['تجربة'], areas: ['القاهرة'], status: 'معتمد', role: 'fanni' }
      ]);
      const technicianCode = makeReferralCode('fanni', String(technicians[0]._id));
      assert.equal(readReferralCode(technicianCode)?.kind, 'fanni');
      await Referral.create({
        number: 'RFTESTFANNI001', code: 'RFTESTFANNI001', inviteCodeUsed: technicianCode,
        kind: 'fanni', inviter: technicians[0]._id, invitee: technicians[1]._id, requiredCount: 3
      });
      await Order.create([
        { sn: 'SN990002', service: 'خدمة اختبار', area: 'القاهرة', clientName: 'عميل اختبار', clientPhone: '01000000005', assignedFanni: technicians[1]._id, status: 'تم الانتهاء', completionDeclaredAt: new Date(Date.now() + 1) },
        { sn: 'SN990003', service: 'خدمة اختبار', area: 'القاهرة', clientName: 'عميل اختبار', clientPhone: '01000000005', assignedFanni: technicians[1]._id, status: 'تم الانتهاء', completionDeclaredAt: new Date(Date.now() + 2) },
        { sn: 'SN990004', service: 'خدمة اختبار', area: 'القاهرة', clientName: 'عميل اختبار', clientPhone: '01000000005', assignedFanni: technicians[1]._id, status: 'ملغي' }
      ]);
      const beforeThird = await refreshReferralProgress({ kind: 'fanni', inviteeId: technicians[1]._id, mongoose });
      assert.equal(beforeThird.status, 'in_progress');
      const beforeThirdBalances = await Fanni.find({ _id: { $in: technicians.map(x => x._id) } }).sort({ phone: 1 }).lean();
      assert.deepEqual(beforeThirdBalances.map(x => x.walletBalance), [0, 0]);
      await Order.create({
        sn: 'SN990005', service: 'خدمة اختبار', area: 'القاهرة', clientName: 'عميل اختبار',
        clientPhone: '01000000005', assignedFanni: technicians[1]._id, status: 'تم الانتهاء',
        completionDeclaredAt: new Date(Date.now() + 3)
      });
      const technicianOutcome = await refreshReferralProgress({ kind: 'fanni', inviteeId: technicians[1]._id, mongoose });
      assert.equal(technicianOutcome.status, 'completed');
      const technicianBalances = await Fanni.find({ _id: { $in: technicians.map(x => x._id) } }).sort({ phone: 1 }).lean();
      assert.deepEqual(technicianBalances.map(x => x.walletBalance), [150, 150]);
      const technicianTransactions = await WalletTransaction.find({ referralNumber: 'RFTESTFANNI001', type: 'referral_reward' }).lean();
      assert.equal(technicianTransactions.length, 2);
      assert.ok(technicianTransactions.every(x => x.amount === 150));
      assert.equal(await refreshReferralProgress({ kind: 'fanni', inviteeId: technicians[1]._id, mongoose }), null);
      const referralRows = await Referral.find({ number: { $in: ['RFTESTCLIENT01', 'RFTESTFANNI001'] } }).lean();
      assert.ok(referralRows.every(x => x.status === 'completed' && x.achievementLog.length === x.requiredCount));

      // A shared national-ID ledger must hold the payout for manual review, never auto-ban.
      const FanniCardLedger = require('../models/FanniCardLedger');
      const fraudTechnicians = await Fanni.create([
        { name: 'فني هوية مشتركة 1', phone: '01000000006', passwordHash: 'test-hash', specialties: ['تجربة'], areas: ['القاهرة'], status: 'معتمد', role: 'fanni' },
        { name: 'فني هوية مشتركة 2', phone: '01000000007', passwordHash: 'test-hash', specialties: ['تجربة'], areas: ['القاهرة'], status: 'معتمد', role: 'fanni' }
      ]);
      await FanniCardLedger.create({
        nationalIdHash: 'test-shared-national-id-hash',
        fanniId: fraudTechnicians[0]._id,
        fanniName: fraudTechnicians[0].name,
        linkedTechnicians: fraudTechnicians.map(x => ({ fanniId: x._id, name: x.name, phone: x.phone }))
      });
      await Referral.create({
        number: 'RFTESTFRAUD001', code: 'RFTESTFRAUD001', inviteCodeUsed: technicianCode,
        kind: 'fanni', inviter: fraudTechnicians[0]._id, invitee: fraudTechnicians[1]._id, requiredCount: 3
      });
      await Order.create([1, 2, 3].map((n, i) => ({
        sn: 'SN99100' + n, service: 'خدمة اختبار', area: 'القاهرة', clientName: 'عميل اختبار',
        clientPhone: '01000000008', assignedFanni: fraudTechnicians[1]._id, status: 'تم الانتهاء',
        completionDeclaredAt: new Date(Date.now() + 10 + i)
      })));
      const heldOutcome = await refreshReferralProgress({ kind: 'fanni', inviteeId: fraudTechnicians[1]._id, mongoose });
      assert.equal(heldOutcome.status, 'held_for_review');
      assert.equal(heldOutcome.reviewRequired, true);
      assert.ok(heldOutcome.riskFlags.includes('shared_technician_national_id'));
      const heldBalances = await Fanni.find({ _id: { $in: fraudTechnicians.map(x => x._id) } }).sort({ phone: 1 }).lean();
      assert.deepEqual(heldBalances.map(x => x.walletBalance), [0, 0]);
      const heldReferral = await Referral.findOne({ number: 'RFTESTFRAUD001' }).lean();
      assert.equal(heldReferral.status, 'held_for_review');
      assert.ok(heldReferral.riskDetectedAt);
      assert.ok(heldReferral.riskFlags.includes('shared_technician_national_id'));
      assert.equal(await WalletTransaction.countDocuments({ referralNumber: 'RFTESTFRAUD001' }), 0);

      const reviewApproval = await request(app)
        .post('/api/referrals/admin/' + String(heldReferral._id) + '/approve-risk')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'تمت مراجعة الهوية والمستندات يدويًا في الاختبار.' });
      assert.equal(reviewApproval.status, 200, JSON.stringify(reviewApproval.body));
      const reviewedReferral = await Referral.findById(heldReferral._id).lean();
      assert.equal(reviewedReferral.status, 'completed');
      assert.deepEqual(reviewedReferral.riskFlags, []);
      assert.ok(reviewedReferral.riskReviewedFlags.includes('shared_technician_national_id'));
      assert.ok(reviewedReferral.riskReviewedAt);
      assert.equal(await WalletTransaction.countDocuments({ referralNumber: 'RFTESTFRAUD001' }), 2);

      // Matching signup network/device fingerprints are review signals, not proof of fraud.
      const fingerprintClients = await Client.create([
        { name: 'عميل بصمة 1', phone: '01000000009', passwordHash: 'test-hash', registrationIpHash: 'inviter-hmac-ip', registrationUserAgentHash: 'same-hmac-ua' },
        { name: 'عميل بصمة 2', phone: '01000000010', passwordHash: 'test-hash', registrationIpHash: 'invitee-hmac-ip', registrationUserAgentHash: 'same-hmac-ua' }
      ]);
      const orderCounterparty = await Fanni.create({
        name: 'فني طرف الطلب', phone: '01000000011', passwordHash: 'test-hash',
        specialties: ['تجربة'], areas: ['القاهرة'], status: 'معتمد', role: 'fanni',
        registrationIpHash: 'invitee-hmac-ip', registrationUserAgentHash: 'same-hmac-ua'
      });
      const fingerprintCode = makeReferralCode('client', String(fingerprintClients[0]._id));
      await Referral.create({
        number: 'RFTESTFINGERPRINT', code: 'RFTESTFINGERPRINT', inviteCodeUsed: fingerprintCode,
        kind: 'client', inviter: fingerprintClients[0]._id, invitee: fingerprintClients[1]._id, requiredCount: 1
      });
      await Order.create({
        sn: 'SN991010', service: 'خدمة اختبار', area: 'القاهرة', clientName: fingerprintClients[1].name,
        clientPhone: fingerprintClients[1].phone, clientAccount: fingerprintClients[1]._id,
        assignedFanni: orderCounterparty._id, status: 'تم الانتهاء', completionDeclaredAt: new Date(Date.now() + 20)
      });
      const fingerprintOutcome = await refreshReferralProgress({ kind: 'client', inviteeId: fingerprintClients[1]._id, mongoose });
      assert.equal(fingerprintOutcome.reviewRequired, true);
      assert.ok(fingerprintOutcome.riskFlags.includes('same_order_counterparty_ip'));
      assert.ok(fingerprintOutcome.riskFlags.includes('same_order_counterparty_device_signature'));
      assert.ok(!fingerprintOutcome.riskFlags.includes('same_registration_ip'), 'different inviter and invitee networks must not be flagged as the same signup network');
      assert.deepEqual((await Client.find({ _id: { $in: fingerprintClients.map(x => x._id) } }).sort({ phone: 1 }).lean()).map(x => x.walletBalance), [0, 0]);
      assert.equal(await WalletTransaction.countDocuments({ referralNumber: 'RFTESTFINGERPRINT' }), 0);
      const heldFingerprintReferral = await Referral.findOne({ number: 'RFTESTFINGERPRINT' }).lean();
      const directReject = await request(app)
        .post('/api/referrals/admin/' + String(heldFingerprintReferral._id) + '/reject')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'رفض قبل مراجعة الأمان' });
      assert.equal(directReject.status, 409, 'a flagged referral must not use the ordinary rejection action');
      const reviewedReject = await request(app)
        .post('/api/referrals/admin/' + String(heldFingerprintReferral._id) + '/reject-risk')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'تمت مراجعة علاقة الطلب والأجهزة يدويًا.' });
      assert.equal(reviewedReject.status, 200, JSON.stringify(reviewedReject.body));
      const rejectedFingerprintReferral = await Referral.findById(heldFingerprintReferral._id).lean();
      assert.equal(rejectedFingerprintReferral.status, 'rejected');
      assert.deepEqual(rejectedFingerprintReferral.riskFlags, []);
      assert.ok(rejectedFingerprintReferral.riskReviewedFlags.includes('same_order_counterparty_ip'));
      assert.equal(await WalletTransaction.countDocuments({ referralNumber: 'RFTESTFINGERPRINT' }), 0);

      const cancellationClients = await Client.create([
        { name: 'داعي دعوة ملغاة', phone: '01000000012', passwordHash: 'test-hash' },
        { name: 'مدعو دعوة ملغاة', phone: '01000000013', passwordHash: 'test-hash' }
      ]);
      const cancellationCode = makeReferralCode('client', String(cancellationClients[0]._id));
      const cancellableReferral = await Referral.create({
        number: 'RFTESTCANCEL01', code: 'RFTESTCANCEL01', inviteCodeUsed: cancellationCode,
        kind: 'client', inviter: cancellationClients[0]._id, invitee: cancellationClients[1]._id,
        requiredCount: 1, status: 'in_progress', completedCount: 0
      });
      await Order.create({
        sn: 'SN991020', service: 'خدمة اختبار', area: 'القاهرة',
        clientName: cancellationClients[1].name, clientPhone: cancellationClients[1].phone,
        clientAccount: cancellationClients[1]._id, status: 'تم الانتهاء', completionDeclaredAt: new Date()
      });
      const cancelledResponse = await request(app)
        .post('/api/referrals/admin/' + String(cancellableReferral._id) + '/cancel')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'تم الاشتباه في أن الدعوة غير حقيقية.' });
      assert.equal(cancelledResponse.status, 200, JSON.stringify(cancelledResponse.body));
      assert.equal(cancelledResponse.body.referral.status, 'cancelled');
      assert.ok(cancelledResponse.body.referral.cancelledAt);
      assert.equal(cancelledResponse.body.referral.cancellationReason, 'تم الاشتباه في أن الدعوة غير حقيقية.');
      assert.equal(await refreshReferralProgress({ kind: 'client', inviteeId: cancellationClients[1]._id, mongoose }), null,
        'cancelled referrals must not resume progress or payout');
      assert.equal(await WalletTransaction.countDocuments({ referralNumber: 'RFTESTCANCEL01' }), 0);
      const cancellationAudit = await require('../models/AdminAuditLog').findOne({ category: 'referrals', target: String(cancellableReferral._id), action: 'إلغاء دعوة' }).lean();
      assert.ok(cancellationAudit, 'cancellation must be recorded in the admin audit log');
      const duplicateCancellation = await request(app)
        .post('/api/referrals/admin/' + String(cancellableReferral._id) + '/cancel')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'محاولة إلغاء مكررة.' });
      assert.equal(duplicateCancellation.status, 409, 'a cancelled referral cannot be cancelled again');

      await AdminConfig.findOneAndUpdate({ key: 'main' }, { $set: { 'settings.referralsEnabled': true } }, { upsert: true, setDefaultsOnInsert: true });
    });

    await test('legacy technician delete endpoint is closed and never releases identity records', async () => {
      const Fanni = require('../models/Fanni');
      const FanniCardLedger = require('../models/FanniCardLedger');
      const rejected = await Fanni.create({
        name: 'فني يجب الاحتفاظ به', phone: '01000000031', passwordHash: 'test-hash',
        specialties: ['تجربة'], areas: ['القاهرة'], status: 'مرفوض', role: 'fanni'
      });
      const nationalIdHash = 'test-no-delete-card-ledger-archive';
      const ledger = await FanniCardLedger.create({
        nationalIdHash, nationalIdEncrypted: 'encrypted-test-value',
        fanniId: rejected._id, fanniName: rejected.name,
        linkedTechnicians: [{ fanniId: rejected._id, name: rejected.name, phone: rejected.phone }]
      });
      const response = await request(app).delete('/api/admin/fannis/' + rejected._id)
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(response.status, 410, JSON.stringify(response.body));
      assert.ok(await Fanni.exists({ _id: rejected._id }), 'the technician account must remain');
      const preservedLedger = await FanniCardLedger.findById(ledger._id).lean();
      assert.ok(preservedLedger, 'the identity ledger must remain');
      assert.equal(preservedLedger.nationalIdHash, nationalIdHash);
      assert.equal(String(preservedLedger.fanniId), String(rejected._id));
    });

    await test('client and technician archives preserve account identity, reject destructive routes, and restore safely', async () => {
      const Client = require('../models/Client');
      const Fanni = require('../models/Fanni');
      const archiveTestPassword = 'archive-test-password';
      const archiveTestHash = require('bcryptjs').hashSync(archiveTestPassword, 4);
      const client = await Client.create({
        name: 'عميل اختبار الأرشيف', phone: '01055550101', passwordHash: archiveTestHash,
        walletBalance: 125, status: 'نشط'
      });
      const archiveOrderSn = 'SN' + String((Date.now() + 2) % 1000000).padStart(6, '0');
      const archiveOrder = await require('../models/Order').create({
        sn: archiveOrderSn, clientAccount: client._id, clientAccountLinkedAt: new Date(),
        service: 'اختبار الأرشيف', area: 'القاهرة', clientName: client.name,
        clientPhone: client.phone, status: 'تم النشر'
      });
      const archiveOrderToken = require('jsonwebtoken').sign({
        purpose: 'client-order', accountId: String(client._id),
        orderId: String(archiveOrder._id), sn: archiveOrder.sn
      }, process.env.JWT_SECRET, { expiresIn: '30d' });
      const frontId = new mongoose.Types.ObjectId();
      const backId = new mongoose.Types.ObjectId();
      const photoId = new mongoose.Types.ObjectId();
      const fanni = await Fanni.create({
        name: 'فني اختبار الأرشيف', phone: '01055550102', passwordHash: archiveTestHash,
        specialties: ['اختبار'], areas: ['القاهرة'], status: 'معتمد', role: 'fanni',
        walletBalance: 75, identityCardFrontFileId: frontId,
        identityCardBackFileId: backId, profilePhotoFileId: photoId
      });

      const missingReason = await request(app)
        .post('/api/admin/clients/' + client._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken).send({});
      assert.equal(missingReason.status, 400, 'archive reason must be mandatory');

      const archivedClient = await request(app)
        .post('/api/admin/clients/' + client._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'طلب الإدارة إيقاف الحساب مؤقتًا للاختبار.' });
      assert.equal(archivedClient.status, 200, JSON.stringify(archivedClient.body));
      const clientAfterArchive = await Client.findById(client._id).lean();
      assert.ok(clientAfterArchive.archivedAt);
      assert.equal(clientAfterArchive.archiveReason, 'طلب الإدارة إيقاف الحساب مؤقتًا للاختبار.');
      assert.ok(clientAfterArchive.archivedBy);
      assert.ok(clientAfterArchive.archivedByName);
      assert.equal(clientAfterArchive.walletBalance, 125);
      assert.equal(clientAfterArchive.tokenVersion, 1);

      const duplicateClientArchive = await request(app)
        .post('/api/admin/clients/' + client._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'محاولة أرشفة مكررة.' });
      assert.equal(duplicateClientArchive.status, 409);
      const archivedClientLogin = await request(app).post('/api/client/login')
        .send({ phone: client.phone, password: archiveTestPassword });
      assert.equal(archivedClientLogin.status, 403);
      assert.equal(archivedClientLogin.body.code, 'ACCOUNT_ARCHIVED');
      const archivedClientToken = require('jsonwebtoken').sign({
        id: String(client._id), role: 'client', tokenVersion: 0
      }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const archivedClientOperation = await request(app).get('/api/store/client/orders')
        .set('Authorization', 'Bearer ' + archivedClientToken);
      assert.equal(archivedClientOperation.status, 403);
      assert.equal(archivedClientOperation.body.code, 'ACCOUNT_ARCHIVED');
      const archivedOrderTokenAccess = await request(app).get('/api/orders/' + archiveOrderSn)
        .query({ clientToken: archiveOrderToken });
      assert.equal(archivedOrderTokenAccess.status, 403, 'archived clients must also lose legacy order-token access');

      const oldClientDelete = await request(app).delete('/api/admin/clients/' + client.phone + '/account')
        .set('Authorization', 'Bearer ' + adminToken);
      const oldClientDeleteByPhone = await request(app).delete('/api/admin/clients/' + client.phone)
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(oldClientDelete.status, 410);
      assert.equal(oldClientDeleteByPhone.status, 410);
      assert.ok(await Client.exists({ _id: client._id }), 'legacy delete endpoints must not delete client accounts');

      const archivedClientList = await request(app).get('/api/admin/clients/archive?search=' + encodeURIComponent(client.phone))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(archivedClientList.status, 200, JSON.stringify(archivedClientList.body));
      assert.equal(archivedClientList.body.total, 1);
      assert.equal(String(archivedClientList.body.items[0]._id), String(client._id));
      const hiddenActiveClient = await request(app).get('/api/admin/clients?search=' + encodeURIComponent(client.phone))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(hiddenActiveClient.status, 200);
      assert.equal(hiddenActiveClient.body.total, 0, 'archived client must disappear from the active client list');

      const nonArchivedClientId = new mongoose.Types.ObjectId().toString();
      const notArchivedRestore = await request(app)
        .post('/api/admin/clients/' + nonArchivedClientId + '/restore')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.ok([400, 404, 409].includes(notArchivedRestore.status), 'restore must reject a non-archived/invalid account reference');

      const restoredClient = await request(app)
        .post('/api/admin/clients/' + client._id + '/restore')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(restoredClient.status, 200, JSON.stringify(restoredClient.body));
      const clientAfterRestore = await Client.findById(client._id).lean();
      assert.equal(String(clientAfterRestore._id), String(client._id));
      assert.equal(clientAfterRestore.archivedAt, null);
      assert.equal(clientAfterRestore.archiveReason, '');
      assert.equal(clientAfterRestore.walletBalance, 125);
      assert.equal(clientAfterRestore.tokenVersion, 2);
      const clientProfile = await request(app).get('/api/admin/clients/' + client._id + '/profile')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(clientProfile.status, 200, JSON.stringify(clientProfile.body));
      for (const key of ['client', 'orders', 'walletTransactions', 'subscriptions', 'topups', 'storeOrders', 'complaints', 'supportCases', 'auditLogs']) {
        assert.ok(Object.prototype.hasOwnProperty.call(clientProfile.body, key), 'client profile should include ' + key);
      }
      const clientNote = await request(app).post('/api/admin/clients/' + client.phone + '/note')
        .set('Authorization', 'Bearer ' + adminToken).send({ note: 'ملاحظة تدقيق للاختبار' });
      assert.equal(clientNote.status, 200, JSON.stringify(clientNote.body));
      const AdminAuditLog = require('../models/AdminAuditLog');
      const clientNoteAudit = await AdminAuditLog.findOne({
        category: 'clients', target: String(client._id), action: 'إضافة ملاحظة داخلية على عميل'
      }).lean();
      assert.ok(clientNoteAudit, 'every internal client note must have an audit entry');
      assert.ok(clientNoteAudit.details.includes('ملاحظة تدقيق للاختبار'), 'the audit entry must retain the note content');

      const duplicateClientRestore = await request(app)
        .post('/api/admin/clients/' + client._id + '/restore')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(duplicateClientRestore.status, 409);

      const archivedFanni = await request(app)
        .post('/api/admin/fannis/' + fanni._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken)
        .send({ reason: 'إيقاف ملف الفني مؤقتًا للاختبار.' });
      assert.equal(archivedFanni.status, 200, JSON.stringify(archivedFanni.body));
      const fanniAfterArchive = await Fanni.findById(fanni._id)
        .select('+identityCardFrontFileId +identityCardBackFileId +profilePhotoFileId').lean();
      assert.ok(fanniAfterArchive.archivedAt);
      assert.equal(fanniAfterArchive.archiveReason, 'إيقاف ملف الفني مؤقتًا للاختبار.');
      assert.ok(fanniAfterArchive.archivedBy);
      assert.ok(fanniAfterArchive.archivedByName);
      assert.equal(fanniAfterArchive.walletBalance, 75);
      assert.equal(String(fanniAfterArchive.identityCardFrontFileId), String(frontId));
      assert.equal(String(fanniAfterArchive.identityCardBackFileId), String(backId));
      assert.equal(String(fanniAfterArchive.profilePhotoFileId), String(photoId));

      const oldFanniDelete = await request(app).delete('/api/admin/fannis/' + fanni._id)
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(oldFanniDelete.status, 410);
      assert.ok(await Fanni.exists({ _id: fanni._id }), 'legacy delete endpoint must not delete technician accounts');
      const duplicateFanniArchive = await request(app)
        .post('/api/admin/fannis/' + fanni._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken).send({ reason: 'محاولة أرشفة مكررة.' });
      assert.equal(duplicateFanniArchive.status, 409);

      const archivedFanniList = await request(app).get('/api/admin/fannis/archive?search=' + encodeURIComponent(fanni.phone))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(archivedFanniList.status, 200, JSON.stringify(archivedFanniList.body));
      assert.equal(archivedFanniList.body.total, 1);
      const activeFanniList = await request(app).get('/api/admin/fannis')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(activeFanniList.status, 200);
      const activeFanniRows = activeFanniList.body.fannis || activeFanniList.body.items || [];
      assert.equal(activeFanniRows.some(item => String(item._id) === String(fanni._id)), false, 'archived technician must disappear from active technician list');

      const archivedFanniLogin = await request(app).post('/api/fanni/login')
        .send({ phone: fanni.phone, password: archiveTestPassword });
      assert.equal(archivedFanniLogin.status, 403);
      assert.equal(archivedFanniLogin.body.code, 'ACCOUNT_ARCHIVED');
      const archivedFanniToken = require('jsonwebtoken').sign({
        id: String(fanni._id), role: 'fanni', tokenVersion: 0
      }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const archivedFanniOperation = await request(app).get('/api/store/fanni/orders')
        .set('Authorization', 'Bearer ' + archivedFanniToken);
      assert.equal(archivedFanniOperation.status, 403);
      assert.equal(archivedFanniOperation.body.code, 'ACCOUNT_ARCHIVED');

      const restoredFanni = await request(app)
        .post('/api/admin/fannis/' + fanni._id + '/restore')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(restoredFanni.status, 200, JSON.stringify(restoredFanni.body));
      const fanniAfterRestore = await Fanni.findById(fanni._id)
        .select('+identityCardFrontFileId +identityCardBackFileId +profilePhotoFileId').lean();
      assert.equal(String(fanniAfterRestore._id), String(fanni._id));
      assert.equal(fanniAfterRestore.archivedAt, null);
      assert.equal(fanniAfterRestore.walletBalance, 75);
      assert.equal(String(fanniAfterRestore.identityCardFrontFileId), String(frontId));
      assert.equal(String(fanniAfterRestore.identityCardBackFileId), String(backId));
      assert.equal(String(fanniAfterRestore.profilePhotoFileId), String(photoId));
      const technicianProfile = await request(app).get('/api/admin/fannis/' + fanni._id + '/profile')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(technicianProfile.status, 200, JSON.stringify(technicianProfile.body));
      assert.equal(technicianProfile.body.fanni.identityImages.front, '/api/fanni/admin/' + String(fanni._id) + '/identity/front');
      for (const key of ['orders', 'offers', 'walletTransactions', 'topups', 'decisions', 'cardLedger', 'auditLogs']) {
        assert.ok(Object.prototype.hasOwnProperty.call(technicianProfile.body, key), 'technician profile should include ' + key);
      }
    });

    await test('permanent archive deletion keeps history or removes client-related records by selected mode', async () => {
      const Client = require('../models/Client');
      const Order = require('../models/Order');
      const WalletTransaction = require('../models/WalletTransaction');
      const keepClient = await Client.create({ name: 'عميل حذف مع الاحتفاظ', phone: '01055550881', passwordHash: 'test-hash', walletBalance: 10 });
      const keepOrder = await Order.create({ sn: 'SN' + String(Date.now() % 1000000).padStart(6, '0'), clientAccount: keepClient._id, service: 'اختبار', area: 'القاهرة', clientName: keepClient.name, clientPhone: keepClient.phone, status: 'تم النشر' });
      const keepTransaction = await WalletTransaction.create({ client: keepClient._id, type: 'client_topup', amount: 10, balanceBefore: 0, balanceAfter: 10, description: 'اختبار الاحتفاظ بالسجل', idempotencyKey: 'archive-keep-' + keepClient._id });
      const keepArchive = await request(app).post('/api/admin/clients/' + keepClient._id + '/archive').set('Authorization', 'Bearer ' + adminToken).send({ reason: 'اختبار الحذف مع الاحتفاظ' });
      assert.equal(keepArchive.status, 200, JSON.stringify(keepArchive.body));
      const invalidMode = await request(app).delete('/api/admin/clients/' + keepClient._id + '/permanent-delete').set('Authorization', 'Bearer ' + adminToken).send({ mode: 'unknown' });
      assert.equal(invalidMode.status, 400);
      assert.ok(await Client.exists({ _id: keepClient._id }), 'invalid deletion mode must not remove the account');
      const keepResult = await request(app).delete('/api/admin/clients/' + keepClient._id + '/permanent-delete').set('Authorization', 'Bearer ' + adminToken).send({ mode: 'keep' });
      assert.equal(keepResult.status, 200, JSON.stringify(keepResult.body));
      assert.equal(await Client.exists({ _id: keepClient._id }), null, 'keep mode must permanently remove the account');
      assert.ok(await Order.exists({ _id: keepOrder._id }), 'keep mode must preserve the customer order');
      const retainedClientOrder = await Order.findById(keepOrder._id).lean();
      assert.equal(retainedClientOrder.clientAccount, null, 'kept orders must not retain a dangling deleted-client reference');
      assert.equal(retainedClientOrder.clientPhone, keepClient.phone, 'kept orders must retain the customer phone snapshot');
      assert.ok(await WalletTransaction.exists({ _id: keepTransaction._id }), 'keep mode must preserve the wallet transaction');

      const allClient = await Client.create({ name: 'عميل حذف شامل', phone: '01055550882', passwordHash: 'test-hash', walletBalance: 10 });
      const allOrder = await Order.create({ sn: 'SN' + String((Date.now() + 1) % 1000000).padStart(6, '0'), clientAccount: allClient._id, service: 'اختبار', area: 'القاهرة', clientName: allClient.name, clientPhone: allClient.phone, status: 'تم النشر' });
      const allTransaction = await WalletTransaction.create({ client: allClient._id, order: allOrder._id, orderSN: allOrder.sn, type: 'client_topup', amount: 10, balanceBefore: 0, balanceAfter: 10, description: 'اختبار الحذف الشامل', idempotencyKey: 'archive-all-' + allClient._id });
      const Notification = require('../models/Notification');
      const NotificationDelivery = require('../models/NotificationDelivery');
      const allClientNotification = await Notification.create({
        recipientRole: 'client', recipientId: allClient._id, type: 'archive_test',
        title: 'اختبار حذف الإشعار', message: 'اختبار حذف سجل التسليم'
      });
      const allClientDelivery = await NotificationDelivery.create({
        notificationId: allClientNotification._id, recipientRole: 'client',
        recipientId: allClient._id, type: 'archive_test'
      });
      const otherClient = await Client.create({ name: 'عميل آخر محفوظ', phone: '01055550883', passwordHash: 'test-hash' });
      const otherClientTransaction = await WalletTransaction.create({
        client: otherClient._id, order: allOrder._id, orderSN: allOrder.sn,
        type: 'client_topup', amount: 5, balanceBefore: 0, balanceAfter: 5,
        description: 'حركة مالية تخص عميلاً آخر', idempotencyKey: 'archive-other-' + otherClient._id
      });
      const allArchive = await request(app).post('/api/admin/clients/' + allClient._id + '/archive').set('Authorization', 'Bearer ' + adminToken).send({ reason: 'اختبار الحذف الشامل' });
      assert.equal(allArchive.status, 200, JSON.stringify(allArchive.body));
      const allResult = await request(app).delete('/api/admin/clients/' + allClient._id + '/permanent-delete').set('Authorization', 'Bearer ' + adminToken).send({ mode: 'all' });
      assert.equal(allResult.status, 200, JSON.stringify(allResult.body));
      assert.equal(await Client.exists({ _id: allClient._id }), null, 'all mode must permanently remove the account');
      assert.equal(await Order.exists({ _id: allOrder._id }), null, 'all mode must remove the customer orders');
      assert.equal(await WalletTransaction.exists({ _id: allTransaction._id }), null, 'all mode must remove related wallet transactions');
      assert.equal(await Notification.exists({ _id: allClientNotification._id }), null, 'all mode must remove notifications owned by the deleted account');
      assert.equal(await NotificationDelivery.exists({ _id: allClientDelivery._id }), null, 'all mode must remove delivery records for deleted notifications');
      const retainedOtherTransaction = await WalletTransaction.findById(otherClientTransaction._id).lean();
      assert.ok(retainedOtherTransaction, 'another client wallet transaction must survive the deleted order');
      assert.equal(retainedOtherTransaction.order, null, 'the retained wallet transaction must no longer reference the deleted order');

      const Fanni = require('../models/Fanni');
      const fanni = await Fanni.create({
        name: 'فني حذف نهائي اختبار', phone: '01055550884',
        passwordHash: 'test-hash', specialties: ['اختبار']
      });
      const keepFanni = await Fanni.create({
        name: 'فني حذف مع الاحتفاظ', phone: '01055550885',
        passwordHash: 'test-hash', specialties: ['اختبار']
      });
      const keepFanniOrder = await Order.create({
        sn: 'SN' + String((Date.now() + 2) % 1000000).padStart(6, '0'),
        service: 'اختبار فني محفوظ', area: 'القاهرة', clientName: 'عميل محفوظ',
        clientPhone: '01055550887', status: 'بانتظار تأكيد العميل',
        assignedFanni: keepFanni._id, assignedFanniName: keepFanni.name
      });
      const ReferralClaim = require('../models/ReferralClaim');
      const keepFanniClaim = await ReferralClaim.create({
        tokenHash: 'archive-keep-fanni-' + keepFanni._id,
        kind: 'fanni', inviter: keepFanni._id, inviteCodeUsed: 'TEST-KEEP',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000)
      });
      const PushToken = require('../models/PushToken');
      const WebPushSubscription = require('../models/WebPushSubscription');
      const sharedRecipient = await Client.create({
        name: 'عميل اشتراك مشترك', phone: '01055550886', passwordHash: 'test-hash'
      });
      const keepFanniPushToken = await PushToken.create({
        recipientRole: 'fanni', recipientId: keepFanni._id,
        token: 'archive-push-token-' + keepFanni._id, platform: 'android'
      });
      const sharedSubscription = await WebPushSubscription.create({
        recipientRole: 'fanni', recipientId: keepFanni._id,
        endpoint: 'https://fcm.googleapis.com/fcm/send/archive-' + keepFanni._id,
        keys: { p256dh: 'test-public-key', auth: 'test-auth-key' },
        recipients: [
          { recipientRole: 'fanni', recipientId: keepFanni._id },
          { recipientRole: 'client', recipientId: sharedRecipient._id }
        ]
      });
      const keepFanniArchive = await request(app).post('/api/admin/fannis/' + keepFanni._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken).send({ reason: 'اختبار حذف الفني مع الاحتفاظ' });
      assert.equal(keepFanniArchive.status, 200, JSON.stringify(keepFanniArchive.body));
      const keepFanniDelete = await request(app).delete('/api/admin/fannis/' + keepFanni._id + '/permanent-delete')
        .set('Authorization', 'Bearer ' + adminToken).send({ mode: 'keep' });
      assert.equal(keepFanniDelete.status, 200, JSON.stringify(keepFanniDelete.body));
      assert.equal(await Fanni.exists({ _id: keepFanni._id }), null, 'keep mode must remove the technician account');
      const retainedFanniOrder = await Order.findById(keepFanniOrder._id).lean();
      assert.ok(retainedFanniOrder, 'keep mode must preserve the order history');
      assert.equal(retainedFanniOrder.assignedFanni, null, 'kept orders must not retain a dangling deleted-technician assignment');
      assert.equal(retainedFanniOrder.assignedFanniName, keepFanni.name, 'kept orders must retain the technician display snapshot');
      assert.equal(retainedFanniOrder.status, 'قيد المراجعة', 'an order awaiting a deleted technician confirmation must return to review');
      assert.equal(await ReferralClaim.exists({ _id: keepFanniClaim._id }), null, 'keep mode must invalidate temporary claims tied to a deleted technician');
      assert.equal(await PushToken.exists({ _id: keepFanniPushToken._id }), null, 'deleted technician native push credentials must be revoked');
      const retainedSharedSubscription = await WebPushSubscription.findById(sharedSubscription._id).lean();
      assert.ok(retainedSharedSubscription, 'a browser subscription shared with another account must survive');
      assert.equal(retainedSharedSubscription.recipientRole, 'client', 'shared browser subscription ownership must move to the remaining account');
      assert.equal(String(retainedSharedSubscription.recipientId), String(sharedRecipient._id));
      assert.equal(retainedSharedSubscription.recipients.length, 1);
      assert.equal(String(retainedSharedSubscription.recipients[0].recipientId), String(sharedRecipient._id));

      const fanniTransaction = await WalletTransaction.create({
        fanni: fanni._id, type: 'commission', amount: 5, balanceBefore: 10,
        balanceAfter: 5, description: 'حركة مالية للفني', idempotencyKey: 'archive-fanni-' + fanni._id
      });
      const fanniArchive = await request(app).post('/api/admin/fannis/' + fanni._id + '/archive')
        .set('Authorization', 'Bearer ' + adminToken).send({ reason: 'اختبار حذف الفني نهائيًا' });
      assert.equal(fanniArchive.status, 200, JSON.stringify(fanniArchive.body));
      const fanniDelete = await request(app).delete('/api/admin/fannis/' + fanni._id + '/permanent-delete')
        .set('Authorization', 'Bearer ' + adminToken).send({ mode: 'all' });
      assert.equal(fanniDelete.status, 200, JSON.stringify(fanniDelete.body));
      assert.equal(await Fanni.exists({ _id: fanni._id }), null, 'all mode must permanently remove the archived technician');
      assert.equal(await WalletTransaction.exists({ _id: fanniTransaction._id }), null, 'all mode must remove the deleted technician wallet entries');
    });
    await test('active client list is paginated and contains registered Client accounts only', async () => {
      const Client = require('../models/Client');
      await Client.create([
        { name: 'عميل صفحة أولى', phone: '01055550201', passwordHash: 'test-hash' },
        { name: 'عميل صفحة ثانية', phone: '01055550202', passwordHash: 'test-hash' }
      ]);
      const orderOnlySn = 'SN' + String(Date.now() % 1000000).padStart(6, '0');
      const orphanOrder = await require('../models/Order').create({
        sn: orderOnlySn, service: 'اختبار', area: 'القاهرة',
        clientName: 'سجل طلب بلا صف عميل', clientPhone: '01055550299',
        status: 'تم النشر'
      });
      const orphanToken = require('jsonwebtoken').sign({
        purpose: 'client-order', orderId: String(orphanOrder._id), sn: orphanOrder.sn
      }, process.env.JWT_SECRET, { expiresIn: '30d' });
      const orphanTracking = await request(app).get('/api/orders/' + orderOnlySn)
        .query({ clientToken: orphanToken });
      assert.equal(orphanTracking.status, 403, 'an order token without a matching registered Client account must not grant customer access');
      const pageOne = await request(app).get('/api/admin/clients?page=1&limit=1')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(pageOne.status, 200, JSON.stringify(pageOne.body));
      assert.equal(pageOne.body.limit, 1);
      assert.ok(pageOne.body.total >= 2);
      assert.equal(pageOne.body.items.length, 1);
      assert.ok(pageOne.body.items[0]._id, 'every client row must be a real registered account');
      const orderOnly = await request(app).get('/api/admin/clients?search=01055550299')
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(orderOnly.status, 200, JSON.stringify(orderOnly.body));
      assert.equal(orderOnly.body.total, 0, 'an order phone must not create a synthetic client account');
      const orderCodeSearch = await request(app).get('/api/admin/clients?search=' + encodeURIComponent(orderOnlySn))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(orderCodeSearch.status, 200);
      assert.equal(orderCodeSearch.body.total, 0, 'an order number without a registered Client account must not create a synthetic row');

      const linkedClient = await Client.create({
        name: 'عميل مرتبط بطلب', phone: '01055550301', passwordHash: 'test-hash'
      });
      const linkedOrderSn = 'SN' + String((Date.now() + 1) % 1000000).padStart(6, '0');
      await require('../models/Order').create({
        sn: linkedOrderSn, clientAccount: linkedClient._id, service: 'اختبار', area: 'القاهرة',
        clientName: linkedClient.name, clientPhone: linkedClient.phone, status: 'تم النشر'
      });
      const linkedOrderSearch = await request(app).get('/api/admin/clients?search=' + encodeURIComponent(linkedOrderSn))
        .set('Authorization', 'Bearer ' + adminToken);
      assert.equal(linkedOrderSearch.status, 200);
      assert.equal(linkedOrderSearch.body.total, 1, 'order numbers should resolve to the existing Client account');
      assert.equal(String(linkedOrderSearch.body.items[0]._id), String(linkedClient._id));
    });


  await test('client completion modal and admin completion action are wired to the guarded settlement flow', async () => {
    const account = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-account.js'), 'utf8');
    const clientActions = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-actions.js'), 'utf8');
    const adminOrdersRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin/orders-render.js'), 'utf8');
    const adminActions = fs.readFileSync(path.join(__dirname, '../../frontend/js/admin-entity-actions.js'), 'utf8');
    const adminRoute = fs.readFileSync(path.join(__dirname, '../routes/admin/orders.js'), 'utf8');
    assert.ok(account.includes('showPendingCompletionModal()'), 'customer order loading must trigger the pending-completion modal');
    assert.ok(account.includes('role="dialog"') && account.includes('الفني أعلن انتهاء الخدمة'), 'customer modal must be accessible and explain the completion request');
    assert.ok(account.includes("order.status==='بانتظار تأكيد العميل'&&order.completionDeclaredAt&&!order.clientConfirmedAt"), 'modal must only target unconfirmed technician completion declarations');
    assert.ok(clientActions.includes('confirmClientCompletion(sn,fromModal=false)'), 'modal confirmation must reuse the existing customer confirmation API flow');
    assert.ok(adminOrdersRender.includes("setPendingAction('${menuKey}','complete','تأكيد إنهاء الخدمة بواسطة الإدارة')"), 'admin order actions must expose completion confirmation');
    assert.ok(adminActions.includes('/confirm-completion'), 'admin action must call the dedicated completion endpoint');
    assert.ok(adminRoute.includes("router.post('/orders/:sn/confirm-completion', auth('admin')"), 'admin completion endpoint must require admin authentication');
    assert.ok(adminRoute.includes("idempotencyKey: 'technician-settlement:' + String(order._id)"), 'admin settlement must reuse the unique transaction key to prevent duplicate payouts');
    assert.ok(adminRoute.includes("order.warrantyExpiresAt = new Date(confirmedAt.getTime() + 14 * 24 * 60 * 60 * 1000)"), 'admin confirmation must start the 14-day warranty');
  });
  await test('client service request shows clear prices, live quantity calculator, and visibly selected short payment options', async () => {
    const clientRender = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-render.js'), 'utf8');
    assert.ok(clientRender.includes('تكلفة الخدمة:'), 'service request cards must label the amount as service cost');
    assert.ok(!clientRender.includes('سعر الوحدة:'), 'service request cards must not use product unit-price terminology');
    assert.ok(clientRender.includes('حاسبة تكلفة الخدمات'), 'client request must show a live total calculator');
    assert.ok(clientRender.includes('aria-live="polite"'), 'calculator changes must be announced accessibly');
    assert.ok(clientRender.includes('aria-pressed'), 'payment buttons must expose their selected state');
    assert.ok(clientRender.includes('محفظة سات فيو'), 'wallet choice must use the short label');
    assert.ok(clientRender.includes('الدفع للفني'), 'cash choice must use the short label');
    assert.ok(!clientRender.includes('كاش للفني بعد انتهاء الخدمة — بدون خصم من المحفظة'), 'payment choice must not contain long explanatory copy');
    assert.ok(clientRender.includes("عدد الخدمات المختارة: ${Object.values(state.serviceQuantities||{}).filter(q=>Number(q||0)>0).length}"), 'selected service count must count services, not quantities');
    assert.ok(!clientRender.includes('رجوع لاختيار نوع الطلب'), 'obsolete request-type back button must not appear');
    assert.ok(!clientRender.includes('وحدة مختارة — سيتم إرسالها في طلب واحد'), 'do not describe selected services as units');
  });

    await test('unknown API route returns JSON 404', async () => {
      const r = await request(app).get('/api/route-that-does-not-exist');
      assert.equal(r.status, 404);
      assert.equal(r.body.message, 'مسار API غير موجود');
    });

    await test('error handler hides internal server details', async () => {
      let statusCode = 200;
      let payload;
      const res = {
        headersSent: false,
        status(code) { statusCode = code; return this; },
        json(body) { payload = body; return this; }
      };
      errorHandler(
        new Error('mongodb://private-host/secret or JWT_SECRET leaked'),
        { method: 'GET', originalUrl: '/api/test' }, res, () => {}
      );
      assert.equal(statusCode, 500);
      assert.equal(payload.message, 'حدث خطأ داخلي. حاول مرة أخرى لاحقًا.');
      assert.equal(JSON.stringify(payload).includes('private-host'), false);
      assert.equal(JSON.stringify(payload).includes('JWT_SECRET'), false);
    });
  } finally {
    if (mongoose) {
      try { await mongoose.disconnect(); } catch (_) {}
    }
    if (mongo) {
      try { await mongo.stop(); } catch (_) {}
    }
  }

  console.log('\nIntegration/security tests: ' + passed + ' passed, ' + failures.length + ' failed.');
  if (failures.length) {
    for (const failure of failures) {
      console.error('\nFAILED: ' + failure.name);
      console.error(failure.error?.stack || failure.error);
    }
  }

  // All tests and MongoDB cleanup have completed. Do not let unrelated
  // background handles keep the CI process alive.
  const exitCode = failures.length ? 1 : 0;
  process.exitCode = exitCode;
  await new Promise(resolve => process.stdout.write('', resolve));
  process.exit(exitCode);
}

run().catch(error => {
  console.error('Test runner failed before completing:', error);
  process.stdout.write('', () => process.exit(1));
});
