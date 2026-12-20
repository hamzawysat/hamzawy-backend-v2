'use strict';

const crypto = require('crypto');
const Notification = require('../models/Notification');
const NotificationDelivery = require('../models/NotificationDelivery');
const PushToken = require('../models/PushToken');
const Fanni = require('../models/Fanni');
const AdminConfig = require('../models/AdminConfig');
const { isAdminNotificationEnabled } = require('./adminNotificationPreferences');
const { sendWebPushNotification } = require('./webPush');

const CURRENT_PUBLIC_ORIGIN = 'https://hamzawy-backend-v2.vercel.app';
const LEGACY_PUBLIC_HOSTS = new Set(['hamzawy-backend-v2-production.up.railway.app', 'hamzawy-sat.vercel.app']);
function adminPanelNotificationLink(tab = 'support') {
  const panelPath = String(process.env.ADMIN_PANEL_PATH || '').trim();
  const safeTab = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(String(tab || '')) ? String(tab) : 'support';
  if (!/^\/[A-Za-z0-9_-]{24,120}$/.test(panelPath)) return '/';
  return panelPath + '#' + safeTab;
}

function normalizeNotificationLink(value, type = '') {
  const raw = String(value || '').trim();
  if (['admin_password_recovery', 'admin_password_recovery_message'].includes(String(type))) {
    return '/password.html?role=admin&mode=support';
  }
  if (!raw) return '/';
  // Admin pages are intentionally hidden behind ADMIN_PANEL_PATH. Rewrite old
  // public /admin notification links to the configured private panel route.
  try {
    const parsed = new URL(raw, CURRENT_PUBLIC_ORIGIN);
    const isCurrentHost = parsed.origin === CURRENT_PUBLIC_ORIGIN || LEGACY_PUBLIC_HOSTS.has(parsed.hostname.toLowerCase());
    if (isCurrentHost && /^\/admin(?:\.html)?\/?$/i.test(parsed.pathname)) {
      return adminPanelNotificationLink(parsed.searchParams.get('tab') || 'support');
    }
  } catch (_) {}
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw.slice(0, 200);
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && (url.origin === CURRENT_PUBLIC_ORIGIN || LEGACY_PUBLIC_HOSTS.has(url.hostname.toLowerCase()))) {
      return ((url.pathname || '/') + url.search + url.hash).slice(0, 200);
    }
  } catch (_) {}
  return '/';
}

// Bound all external notification-provider requests so a slow provider cannot
// stall an API action or keep a serverless invocation open indefinitely.
function notificationFetch(url, options = {}) {
  const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(4000) : undefined;
  return globalThis.fetch(url, { ...options, ...(signal ? { signal } : {}) });
}

function channelFor(type) {
  if ([
    'order_new', 'new_order', 'admin_new_order', 'admin_store_order',
    'admin_order_offer_accepted', 'admin_order_cancelled', 'admin_order_completed',
    'admin_fanni_offer', 'admin_price_change_requested', 'admin_client_rating'
  ].includes(type)) return 'order_new';
  if ([
    'fanni_register', 'new_fanni', 'admin_new_technician', 'admin_fanni_profile_edit',
    'admin_fanni_login', 'admin_fanni_logout'
  ].includes(type)) return 'fanni_register';
  if ([
    'client_register', 'new_client', 'admin_new_client', 'admin_client_login', 'admin_client_logout'
  ].includes(type)) return 'client_register';
  if (['password_reset', 'admin_password_recovery', 'admin_password_recovery_message'].includes(type)) return 'password_reset';
  if (['support', 'new_complaint', 'admin_support_request', 'admin_new_complaint', 'admin_support_followup'].includes(type)) return 'support';
  if ([
    'wallet_charge', 'topup_request', 'admin_new_topup', 'admin_client_topup',
    'admin_service_payment_held', 'admin_subscription_request', 'admin_subscription_renewed', 'admin_subscription_expiry', 'admin_subscription_renewal_request', 'admin_subscription_visit_request',
    'wallet_credit', 'fanni_wallet_settlement', 'technician_settlement', 'topup_approved', 'topup_rejected',
    'wallet_debit', 'commission_deducted', 'client_wallet_topup_approved', 'client_wallet_topup_rejected',
    'client_wallet_credit', 'client_wallet_debit', 'client_wallet_settlement', 'client_service_refunded'
  ].includes(type)) return 'wallet_charge';
  return 'support';
}
// Admin FCM devices use the native admin app's twelve dedicated channels.
// Keep channelFor() unchanged: it is also used by legacy Expo/client/technician flows.
function adminChannelFor(type) {
  const value = String(type || '');
  if ([
    'order_new', 'new_order', 'admin_new_order', 'admin_order_offer_accepted',
    'admin_order_cancelled', 'admin_order_completed', 'admin_fanni_offer',
    'admin_price_change_requested', 'admin_client_rating'
  ].includes(value)) return 'admin_orders_v4';
  if (value === 'admin_store_order') return 'admin_store_orders_v4';
  if (['fanni_register', 'new_fanni', 'admin_new_technician'].includes(value)) return 'admin_technician_registration_v4';
  if (['admin_fanni_login', 'admin_fanni_logout'].includes(value)) return 'admin_technician_activity_v4';
  if (value === 'admin_fanni_profile_edit') return 'admin_technician_profile_v4';
  if (['client_register', 'new_client', 'admin_new_client'].includes(value)) return 'admin_client_registration_v4';
  if (['admin_client_login', 'admin_client_logout'].includes(value)) return 'admin_client_activity_v4';
  if (['admin_subscription_request', 'admin_subscription_renewed', 'admin_subscription_expiry', 'admin_subscription_renewal_request', 'admin_subscription_visit_request'].includes(value)) return 'admin_subscriptions_v4';
  if (['password_reset', 'admin_password_recovery', 'admin_password_recovery_message'].includes(value)) return 'admin_password_recovery_v4';
  if (['support', 'new_complaint', 'admin_support_request', 'admin_new_complaint', 'admin_support_followup'].includes(value)) return 'admin_support_complaints_v4';
  if (['wallet_charge', 'topup_request', 'admin_new_topup', 'admin_client_topup'].includes(value)) return 'admin_wallet_topups_v4';
  if (value === 'admin_service_payment_held') return 'admin_service_payments_v4';
  return 'admin_support_complaints_v4';
}

function destinationFor(type) {
  const destinations = {
    admin_store_order: 'storeOrders',
    admin_subscription_request: 'commerceSubscriptions',
    admin_subscription_renewed: 'commerceSubscriptions',
    admin_subscription_expiry: 'commerceSubscriptions',
    admin_subscription_renewal_request: 'commerceSubscriptions',
    admin_subscription_visit_request: 'commerceSubscriptions',
    admin_password_recovery: 'recovery',
    admin_password_recovery_message: 'recovery',
    admin_support_request: 'support',
    admin_support_followup: 'support',
    admin_new_complaint: 'complaints',
    admin_new_topup: 'topups',
    admin_client_topup: 'clientWallet',
    admin_new_technician: 'technicians',
    admin_fanni_profile_edit: 'technicians',
    admin_fanni_login: 'technicians',
    admin_fanni_logout: 'technicians',
    admin_new_client: 'clients',
    admin_client_login: 'clients',
    admin_client_logout: 'clients',
    admin_service_payment_held: 'orders',
    admin_order_offer_accepted: 'orders',
    wallet_credit: 'wallets',
    fanni_wallet_settlement: 'wallets',
    technician_settlement: 'wallets',
    topup_approved: 'wallets',
    topup_rejected: 'wallets',
    wallet_debit: 'wallets',
    commission_deducted: 'wallets',
    client_wallet_topup_approved: 'wallet',
    client_wallet_topup_rejected: 'wallet',
    client_wallet_credit: 'wallet',
    client_wallet_debit: 'wallet',
    client_wallet_settlement: 'wallet',
    client_service_refunded: 'wallet',
    admin_order_cancelled: 'orders',
    admin_order_completed: 'orders',
    admin_fanni_offer: 'orders',
    admin_price_change_requested: 'orders',
    admin_client_rating: 'orders'
  };
  if (destinations[type]) return destinations[type];
  return ({
    order_new: 'orders',
    fanni_register: 'technicians',
    client_register: 'clients',
    password_reset: 'clients',
    support: 'complaints',
    wallet_charge: 'topups'
  })[channelFor(type)];
}
async function firebaseAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({
    iss: serviceAccount.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  });
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = unsigned + '.' + signer.sign(serviceAccount.private_key, 'base64url');
  const response = await notificationFetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.access_token) throw new Error('Firebase OAuth token request failed: ' + response.status);
  return result.access_token;
}
async function sendFirebasePushNotifications(devices, payload) {
  const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
  if (!raw || typeof fetch !== 'function') {
    console.error('FCM push skipped: FIREBASE_SERVICE_ACCOUNT_JSON is not configured; registered devices:', devices.length);
    return { status: 'not_configured', accepted: 0, failed: devices.length, lastError: 'FIREBASE_SERVICE_ACCOUNT_JSON_NOT_CONFIGURED' };
  }
  const account = JSON.parse(raw);
  if (!account.project_id || !account.client_email || !account.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is incomplete');
  const accessToken = await firebaseAccessToken(account);
  const endpoint = 'https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(account.project_id) + '/messages:send';
  const type = String(payload.type || '');
  const fcmChannelId = payload.recipientRole === 'admin' ? adminChannelFor(type) : 'hamzawy_official';
  const data = {
    type: type.slice(0, 50),
    link: normalizeNotificationLink(payload.link),
    destination: destinationFor(type),
    notificationId: String(payload.notificationId || '')
  };
  let accepted = 0, failed = 0, lastError = '';
  // Bound concurrent FCM requests so large recipient groups do not create an unbounded burst.
  for (let start = 0; start < devices.length; start += 50) {
    const batch = devices.slice(start, start + 50);
    const results = await Promise.all(batch.map(async device => {
      try {
        const response = await notificationFetch(endpoint, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: {
            token: device.token,
            notification: {
              title: String(payload.title || 'إشعار من صُنّاع').slice(0, 100),
              body: String(payload.message || '').slice(0, 300)
            },
            data,
            android: {
              priority: 'HIGH',
              collapse_key: payload.notificationId ? 'hamzawy-' + String(payload.notificationId) : undefined,
              ttl: '86400s',
              notification: { channel_id: fcmChannelId, click_action: 'com.sonaa.nativeadmin.OPEN_NOTIFICATION', ...(payload.notificationId ? { tag: 'hamzawy-' + String(payload.notificationId) } : {}) }
            },
            webpush: { headers: { TTL: '86400', Urgency: 'high' } },
            apns: { headers: { 'apns-expiration': String(Math.floor(Date.now() / 1000) + 86400), 'apns-priority': '10' } }
          } })
        });
        if (response.status === 404 || response.status === 410) {
          await PushToken.deleteOne({ token: device.token }).catch(() => {});
        }
        if (!response.ok) {
          const detail = (await response.text().catch(() => '')).slice(0, 240);
          const error = 'FCM_HTTP_' + response.status + ': ' + detail;
          console.error('FCM delivery failed:', response.status, detail);
          return { ok: false, error };
        }
        return { ok: true };
      } catch (error) {
        const detail = String(error?.message || error || 'unknown error').slice(0, 240);
        console.error('FCM delivery request failed:', detail);
        return { ok: false, error: 'FCM_REQUEST_FAILED: ' + detail };
      }
    }));
    const batchAccepted = results.filter(result => result?.ok).length;
    accepted += batchAccepted;
    failed += results.length - batchAccepted;
    lastError = results.find(result => !result?.ok)?.error || lastError;
  }
  return { status: failed === 0 ? 'accepted' : accepted > 0 ? 'partial' : 'failed', accepted, failed, lastError };
}
async function sendPushNotification({ recipientRole, recipientId, title, message, type, link = '', notificationId = '', channels = ['expo', 'fcm'] }) {
  const report = { expo: { status: 'no_devices', attempted: 0, accepted: 0, failed: 0, lastError: '' }, fcm: { status: 'no_devices', attempted: 0, accepted: 0, failed: 0, lastError: '' } };
  try {
    const devices = await PushToken.find({ recipientRole, recipientId }).select('token platform').lean();
    const expo = recipientRole !== 'admin' && channels.includes('expo') ? devices.filter(d => d.platform !== 'fcm-android' && /^(Exponent|Expo)PushToken\[[^\]]+\]$/.test(d.token)) : [];
    const fcm = channels.includes('fcm') ? devices.filter(d => d.platform === 'fcm-android') : [];
    report.expo.attempted = expo.length;
    report.fcm.attempted = fcm.length;

    if (expo.length && typeof fetch === 'function') {
      const messages = expo.map(d => ({
        to: d.token,
        title: String(title || 'إشعار من صُنّاع').slice(0, 100),
        body: String(message || '').slice(0, 300),
        sound: 'default',
        priority: 'high',
        channelId: 'hamzawy_official',
        ttl: 86400,
        ...(notificationId ? { collapseId: 'hamzawy-' + String(notificationId) } : {}),
        data: { type: String(type || 'general').slice(0, 50), link: normalizeNotificationLink(link), destination: destinationFor(String(type || '')), notificationId: String(notificationId || '') }
      }));
      for (let start = 0; start < messages.length; start += 100) {
        const batch = messages.slice(start, start + 100);
        const response = await notificationFetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(batch)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          report.expo.failed += batch.length;
          report.expo.lastError = 'EXPO_HTTP_' + response.status + ': ' + JSON.stringify(result).slice(0, 180);
          console.error('Expo push request failed:', response.status, JSON.stringify(result).slice(0, 240));
          continue;
        }
        const tickets = Array.isArray(result.data) ? result.data : result.data ? [result.data] : [];
        for (let i = 0; i < batch.length; i++) {
          const ticket = tickets[i];
          if (ticket?.status === 'ok') report.expo.accepted += 1;
          else {
            report.expo.failed += 1;
            const ticketError = ticket?.details?.error || ticket?.message || ticket?.status || 'missing ticket';
            report.expo.lastError = String(ticketError).slice(0, 240);
            console.error('Expo push ticket rejected:', ticketError);
            if (ticket?.details?.error === 'DeviceNotRegistered') {
              const token = batch[i]?.to;
              if (token) await PushToken.deleteOne({ token }).catch(() => {});
            }
          }
        }
      }
    } else if (expo.length) {
      report.expo.failed = expo.length;
      console.error('Expo push skipped: fetch is unavailable.');
    }

    if (fcm.length) {
      try {
        const result = await sendFirebasePushNotifications(fcm, { recipientRole, title, message, type, link, notificationId });
        if (result && Number.isFinite(result.accepted)) {
          report.fcm.accepted = result.accepted;
          report.fcm.failed = Math.max(0, fcm.length - result.accepted);
          report.fcm.status = result.status || (report.fcm.failed === 0 ? 'accepted' : report.fcm.accepted > 0 ? 'partial' : 'failed');
          report.fcm.lastError = String(result.lastError || '').slice(0, 240);
        } else {
          report.fcm.failed = fcm.length;
        }
      } catch (error) {
        report.fcm.failed = fcm.length;
        report.fcm.lastError = String(error.message || 'FCM_DELIVERY_UNAVAILABLE').slice(0, 240);
        console.error('FCM delivery unavailable:', error.message);
      }
    }

    for (const channel of ['expo', 'fcm']) {
      const item = report[channel];
      if (!item.status || item.status === 'no_devices') item.status = item.attempted === 0 ? 'no_devices' : item.failed === 0 ? 'accepted' : item.accepted > 0 ? 'partial' : 'failed';
    }
    if (devices.length) console.info('Native push delivery summary:', JSON.stringify({ role: recipientRole, ...report }));
    return report;
  } catch (error) {
    console.error('Push notification delivery failed:', error.message);
    report.expo.failed += report.expo.attempted - report.expo.accepted;
    report.fcm.failed += report.fcm.attempted - report.fcm.accepted;
    return report;
  }
}
async function createNotification({
  recipientRole, recipientId, type, title, message, link = '', dedupeKey = null, campaignId = null,
  refreshExisting = false, relatedEntityType = '', relatedEntityId = null, replyEnabled = false
}) {
  if (!recipientId || !['client', 'fanni', 'admin'].includes(recipientRole)) return null;
  try {
    const payload = {
      recipientRole, recipientId, type, title, message,
      link: normalizeNotificationLink(link, type),
      isActive: true,
      ...(replyEnabled === true && type === 'admin_message' ? { replyEnabled: true } : {}),
      ...(campaignId ? { campaignId: String(campaignId).slice(0, 100) } : {}),
      ...(relatedEntityType ? { relatedEntityType: String(relatedEntityType).slice(0, 50) } : {}),
      ...(relatedEntityId && /^[a-f0-9]{24}$/i.test(String(relatedEntityId)) ? { relatedEntityId } : {})
    };
    let notification, isNew = true;
    if (dedupeKey) {
      const update = refreshExisting
        ? { $set: { ...payload, readAt: null }, $setOnInsert: { dedupeKey } }
        : { $setOnInsert: { ...payload, dedupeKey } };
      const result = await Notification.findOneAndUpdate(
        { dedupeKey }, update,
        { upsert: true, new: true, setDefaultsOnInsert: true, includeResultMetadata: true }
      );
      notification = result?.value || result;
      isNew = !result?.lastErrorObject?.updatedExisting;
    } else notification = await Notification.create(payload);
    const shouldDeliver = isNew || refreshExisting;
    // The database notification is the source of truth. External push providers
    // are best-effort and must never hold the user's primary action indefinitely.
    if (shouldDeliver) {
      const deliveryLog = await NotificationDelivery.findOneAndUpdate(
        { notificationId: notification._id },
        { $setOnInsert: {
          notificationId: notification._id, recipientRole, recipientId, type,
          channels: { expo: {}, fcm: {}, webPush: {} }, overallStatus: 'no_devices'
        } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      ).catch(error => { console.error('Notification delivery audit create failed:', error.message); return null; });
      const attemptedAt = new Date();
      const delivery = await Promise.allSettled([
        sendPushNotification({ recipientRole, recipientId, title, message, type, link: payload.link, notificationId: String(notification._id) }),
        sendWebPushNotification({ recipientRole, recipientId, title, message, type, link: payload.link, notificationId: String(notification._id) })
      ]);
      const native = delivery[0].status === 'fulfilled' ? delivery[0].value : null;
      const web = delivery[1].status === 'fulfilled' ? delivery[1].value : null;
      const channelState = (result, attempted, accepted, failed, errorText = '') => ({
        status: result?.status === 'not_configured' ? 'not_configured' : errorText ? 'error' : attempted === 0 ? 'no_devices' : failed === 0 ? 'accepted' : accepted > 0 ? 'partial' : 'failed',
        attempted, accepted, failed, attempts: 1, lastAttemptAt: attemptedAt,
        lastError: String(errorText || result?.lastError || '').slice(0, 240)
      });
      const expo = channelState(native?.expo, Number(native?.expo?.attempted || 0), Number(native?.expo?.accepted || 0), Number(native?.expo?.failed || 0), delivery[0].status === 'rejected' ? delivery[0].reason?.message : native?.expo?.lastError || '');
      const fcm = channelState(native?.fcm, Number(native?.fcm?.attempted || 0), Number(native?.fcm?.accepted || 0), Number(native?.fcm?.failed || 0), delivery[0].status === 'rejected' ? delivery[0].reason?.message : native?.fcm?.lastError || '');
      const webPush = channelState(web, Number(web?.attempted || 0), Number(web?.accepted || 0), Number(web?.failed || 0), delivery[1].status === 'rejected' ? delivery[1].reason?.message : (web?.status === 'not_configured' ? 'VAPID_NOT_CONFIGURED' : (web?.results || []).find(item => item.status !== 'accepted')?.status || ''));
      const channels = { expo, fcm, webPush };
      const totalAttempted = expo.attempted + fcm.attempted + webPush.attempted;
      const totalAccepted = expo.accepted + fcm.accepted + webPush.accepted;
      const totalFailed = expo.failed + fcm.failed + webPush.failed;
      const overallStatus = totalAttempted === 0 ? 'no_devices' : totalFailed === 0 ? 'accepted' : totalAccepted > 0 ? 'partial' : 'failed';
      const retryable = [expo, fcm, webPush].some(channel => channel.failed > 0 && channel.attempts < 8);
      if (deliveryLog) await NotificationDelivery.updateOne(
        { _id: deliveryLog._id },
        { $set: { channels, overallStatus, lastAttemptAt: attemptedAt, nextAttemptAt: retryable ? new Date(attemptedAt.getTime() + 60000) : null } }
      ).catch(error => console.error('Notification delivery audit update failed:', error.message));
      delivery.forEach((result, index) => {
        if (result.status === 'rejected') console.error('Notification channel failed:', index === 0 ? 'native' : 'web', result.reason?.message || 'unknown error');
      });
    }
    return notification;
  } catch (error) { console.error('Notification create failed:', error.message); return null; }
}
async function retryPendingNotificationDeliveries(limit = 25) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const pending = await NotificationDelivery.find({
    // Login/logout audit alerts are one-shot events. Retrying an ambiguous provider
    // response can create a fresh visible alert every couple of minutes.
    type: { $nin: ['admin_client_logout', 'admin_fanni_logout'] },
    overallStatus: { $in: ['partial', 'failed'] },
    nextAttemptAt: { $lte: now },
    createdAt: { $gte: cutoff }
  }).sort({ nextAttemptAt: 1 }).limit(Math.min(100, Math.max(1, Number(limit) || 25))).lean();

  for (const item of pending) {
    const locked = await NotificationDelivery.findOneAndUpdate(
      { _id: item._id, nextAttemptAt: { $lte: now }, $or: [{ retryLockUntil: null }, { retryLockUntil: { $lte: now } }] },
      { $set: { retryLockUntil: new Date(now.getTime() + 120000) } },
      { new: true }
    ).lean();
    if (!locked) continue;
    try {
      const notification = await Notification.findById(item.notificationId).lean();
      if (!notification || notification.isActive === false) {
        await NotificationDelivery.updateOne({ _id: item._id }, { $set: {
          overallStatus: 'error', nextAttemptAt: null, retryLockUntil: null
        } });
        continue;
      }
      const previous = locked.channels || {};
      const retryExpo = Number(previous.expo?.failed || 0) > 0 && Number(previous.expo?.attempts || 0) < 8;
      const retryFcm = Number(previous.fcm?.failed || 0) > 0 && Number(previous.fcm?.attempts || 0) < 8;
      const retryWeb = Number(previous.webPush?.failed || 0) > 0 && Number(previous.webPush?.attempts || 0) < 8;
      const retryNative = retryExpo || retryFcm;
      const attemptedAt = new Date();
      const [nativeResult, webResult] = await Promise.all([
        retryNative ? sendPushNotification({
          recipientRole: notification.recipientRole, recipientId: notification.recipientId,
          title: notification.title, message: notification.message, type: notification.type,
          link: notification.link, notificationId: String(notification._id),
          channels: [ ...(retryExpo ? ['expo'] : []), ...(retryFcm ? ['fcm'] : []) ]
        }) : Promise.resolve(null),
        retryWeb ? sendWebPushNotification({
          recipientRole: notification.recipientRole, recipientId: notification.recipientId,
          title: notification.title, message: notification.message, type: notification.type,
          link: notification.link, notificationId: String(notification._id)
        }) : Promise.resolve(null)
      ]);
      const merge = (old = {}, fresh = null, providerError = '') => {
        if (!fresh) return old;
        const attempted = Number(fresh.attempted || 0);
        const accepted = Number(old.accepted || 0) + Number(fresh.accepted || 0);
        const failed = Number(fresh.failed || 0);
        const attempts = Number(old.attempts || 0) + 1;
        const status = fresh.status === 'not_configured' ? 'not_configured' :
          failed === 0 ? (accepted > 0 ? 'accepted' : 'no_devices') :
          accepted > 0 ? 'partial' : 'failed';
        return {
          status, attempted: Number(old.attempted || 0) + attempted, accepted, failed, attempts,
          lastAttemptAt: attemptedAt,
          lastError: String(providerError || fresh.lastError || '').slice(0, 240)
        };
      };
      const channels = {
        expo: retryNative ? merge(previous.expo, nativeResult?.expo) : previous.expo,
        fcm: retryNative ? merge(previous.fcm, nativeResult?.fcm) : previous.fcm,
        webPush: retryWeb ? merge(previous.webPush, webResult, webResult?.status === 'not_configured' ? 'VAPID_NOT_CONFIGURED' : (webResult?.results || []).find(result => result.status !== 'accepted')?.status || '') : previous.webPush
      };
      const retryable = Object.values(channels).some(channel => Number(channel?.failed || 0) > 0 && Number(channel?.attempts || 0) < 8);
      const maxAttempts = Math.max(1, ...Object.values(channels).map(channel => Number(channel?.attempts || 0)));
      const delayMs = Math.min(60 * 60 * 1000, 30000 * Math.pow(2, maxAttempts));
      const totalAttempted = Object.values(channels).reduce((sum, channel) => sum + Number(channel?.attempted || 0), 0);
      const totalAccepted = Object.values(channels).reduce((sum, channel) => sum + Number(channel?.accepted || 0), 0);
      const totalFailed = Object.values(channels).reduce((sum, channel) => sum + Number(channel?.failed || 0), 0);
      const overallStatus = totalAttempted === 0 ? 'no_devices' : totalFailed === 0 ? 'accepted' : totalAccepted > 0 ? 'partial' : 'failed';
      await NotificationDelivery.updateOne({ _id: item._id }, { $set: {
        channels, overallStatus, lastAttemptAt: attemptedAt,
        nextAttemptAt: retryable ? new Date(attemptedAt.getTime() + delayMs) : null,
        retryLockUntil: null
      } });
    } catch (error) {
      console.error('Notification delivery retry failed:', error.message);
      await NotificationDelivery.updateOne({ _id: item._id }, {
        $set: { retryLockUntil: null, nextAttemptAt: new Date(Date.now() + 5 * 60 * 1000), overallStatus: 'partial' }
      }).catch(() => {});
    }
  }
  return { scanned: pending.length };
}

function escapeNotificationRegex(value) {
  return String(value || '').replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
}

function notificationCreatedAtWindow(orderMeta = {}) {
  const createdAt = orderMeta.createdAt ? new Date(orderMeta.createdAt) : null;
  if (!createdAt || !Number.isFinite(createdAt.getTime())) return null;
  const radiusMs = 60 * 60 * 1000;
  return {
    $gte: new Date(createdAt.getTime() - radiusMs),
    $lte: new Date(createdAt.getTime() + radiusMs)
  };
}

function buildOrderNotificationFilter(orderId, orderSN = '', orderMeta = {}) {
  const id = String(orderId || '').trim();
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const matches = [
    { relatedEntityType: 'order', relatedEntityId: id },
    { dedupeKey: { $regex: '(^|:)' + id + '(:|$)' } }
  ];
  const sn = String(orderSN || orderMeta.sn || '').trim().toUpperCase();
  if (/^SN\d{6}$/.test(sn)) {
    const snRegex = new RegExp('(^|[^A-Z0-9])' + escapeNotificationRegex(sn) + '($|[^A-Z0-9])', 'i');
    matches.push({ $or: [{ title: snRegex }, { message: snRegex }, { link: snRegex }] });
  }
  const clientName = String(orderMeta.clientName || '').trim();
  const budgetNumber = String(orderMeta.budget || '').match(/\d+(?:[.,]\d+)?/);
  const createdAtWindow = notificationCreatedAtWindow(orderMeta);
  if (clientName.length >= 3 && budgetNumber && createdAtWindow) {
    const nameRegex = new RegExp(escapeNotificationRegex(clientName), 'i');
    const amount = escapeNotificationRegex(budgetNumber[0].replace(',', '.'));
    const amountRegex = new RegExp('(^|[^0-9])' + amount + '($|[^0-9])');
    matches.push({
      type: 'admin_new_order',
      $and: [
        { $or: [{ title: nameRegex }, { message: nameRegex }] },
        { $or: [{ title: amountRegex }, { message: amountRegex }] },
        { createdAt: createdAtWindow }
      ]
    });
  }
  return {
    recipientRole: 'admin',
    $and: [
      { $or: matches },
      { $or: [{ isActive: { $ne: false } }, { readAt: null }, { readAt: { $exists: false } }] }
    ]
  };
}

async function dismissOrderNotifications(orderId, orderSN = '', orderMeta = {}) {
  const filter = buildOrderNotificationFilter(orderId, orderSN, orderMeta);
  if (!filter) return { modifiedCount: 0 };
  return Notification.updateMany(filter, { $set: { isActive: false, readAt: new Date() } });
}

function buildStoreOrderNotificationFilter(storeOrderId, orderMeta = {}) {
  const id = String(storeOrderId || '').trim();
  if (!/^[a-f0-9]{24}$/i.test(id)) return null;
  const matches = [
    { relatedEntityType: 'store_order', relatedEntityId: id },
    { dedupeKey: { $regex: '(^|:)' + id + '(:|$)' } }
  ];
  const buyerName = String(orderMeta.buyerName || '').trim();
  const totalNumber = String(orderMeta.total || '').match(/\d+(?:[.,]\d+)?/);
  const createdAtWindow = notificationCreatedAtWindow(orderMeta);
  if (buyerName.length >= 3 && totalNumber && createdAtWindow) {
    const nameRegex = new RegExp(escapeNotificationRegex(buyerName), 'i');
    const amount = escapeNotificationRegex(totalNumber[0].replace(',', '.'));
    const amountRegex = new RegExp('(^|[^0-9])' + amount + '($|[^0-9])');
    matches.push({
      type: 'admin_store_order',
      $and: [
        { $or: [{ title: nameRegex }, { message: nameRegex }] },
        { $or: [{ title: amountRegex }, { message: amountRegex }] },
        { createdAt: createdAtWindow }
      ]
    });
  }
  return {
    recipientRole: 'admin',
    $and: [
      { $or: matches },
      { $or: [{ isActive: { $ne: false } }, { readAt: null }, { readAt: { $exists: false } }] }
    ]
  };
}

async function dismissStoreOrderNotifications(storeOrderId, orderMeta = {}) {
  const filter = buildStoreOrderNotificationFilter(storeOrderId, orderMeta);
  if (!filter) return { modifiedCount: 0 };
  return Notification.updateMany(filter, { $set: { isActive: false, readAt: new Date() } });
}

async function notifyAdmins({ type, title, message, link = '', dedupeKey = null, relatedEntityType = '', relatedEntityId = null }) {
  try {
    // Missing legacy preferences and config read failures default to enabled.
    const config = await AdminConfig.findOne({ key: 'main' }).select('settings.adminNotificationPreferences').lean().catch(() => null);
    const preferences = config?.settings?.adminNotificationPreferences || {};
    if (!isAdminNotificationEnabled(type, preferences)) {
      return { targeted: 0, created: 0, failed: 0, disabled: true };
    }
    const admins = await Fanni.find({
      $or: [
        { role: 'admin' },
        { adminRole: { $in: ['مشرف', 'مشرف أول', 'مدير', 'قراءة فقط'] } }
      ]
    }).select('_id').lean();

    if (!admins.length) {
      console.error('Admin notification has no eligible recipients:', type);
      return { targeted: 0, created: 0, failed: 0 };
    }

    const results = await Promise.all(admins.map(async admin => {
      const notification = await createNotification({
        recipientRole: 'admin',
        recipientId: admin._id,
        type,
        title,
        message,
        link,
        dedupeKey: dedupeKey ? dedupeKey + ':' + String(admin._id) : null,
        relatedEntityType, relatedEntityId
      });
      return Boolean(notification);
    }));
    const created = results.filter(Boolean).length;
    const failed = results.length - created;
    if (failed) console.error('Admin notification persistence incomplete:', JSON.stringify({ type, targeted: admins.length, created, failed }));
    else console.info('Admin notifications persisted:', JSON.stringify({ type, targeted: admins.length, created }));
    return { targeted: admins.length, created, failed };
  } catch (error) {
    console.error('Admin notification creation failed:', error.message);
    return { targeted: 0, created: 0, failed: 1 };
  }
}
module.exports = { createNotification, sendPushNotification, notifyAdmins, dismissOrderNotifications, buildOrderNotificationFilter, dismissStoreOrderNotifications, buildStoreOrderNotificationFilter, normalizeNotificationLink, retryPendingNotificationDeliveries, adminChannelFor };
