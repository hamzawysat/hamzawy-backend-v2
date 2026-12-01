'use strict';

const crypto = require('crypto');

function requestMetadata(req) {
  const sourceHeader = String(req.headers['x-satview-client'] || '').trim().toLowerCase();
  const deviceId = String(req.headers['x-device-id'] || '').trim().slice(0, 160);
  const userAgent = String(req.headers['user-agent'] || '');
  const legacyNativeRequest = !req.headers.origin && /okhttp|react.?native|expo/i.test(userAgent);
  const browserRequest = Boolean(req.headers.origin) || /mozilla|chrome|safari|firefox|edg|opr/i.test(userAgent);
  const source = sourceHeader === 'app' ? 'app' : sourceHeader === 'browser' ? 'browser' : legacyNativeRequest ? 'app' : browserRequest ? 'browser' : 'unknown';
  const deviceIdHash = deviceId ? crypto.createHash('sha256').update(deviceId).digest('hex') : '';
  const clean = (value, max) => String(value || '').split(/[\r\n\0]/, 1)[0].trim().slice(0, max);
  const cleanVersion = value => {
    const result = clean(value, 40);
    return ['0', 'unknown', 'null', 'undefined', 'n/a'].includes(result.toLowerCase()) ? '' : result;
  };
  return {
    source,
    platform: source === 'app' ? clean(req.headers['x-app-platform'] || 'android', 24) : source,
    appVersion: source === 'app' ? cleanVersion(req.headers['x-app-version']) : '',
    appBuild: source === 'app' ? cleanVersion(req.headers['x-app-build']) : '',
    deviceIdHash,
    userAgent: clean(req.headers['user-agent'], 240)
  };
}

async function recordAccountEvent(Model, account, req, event) {
  if (!account) return;
  account = await Model.findById(account._id).select('+devices.deviceIdHash');
  if (!account) return;
  const meta = requestMetadata(req);
  const now = new Date();
  const activity = account.accountActivity || (account.accountActivity = {});
  if (event === 'register') {
    activity.registrationSource = meta.source;
    activity.registeredAt = account.createdAt || now;
    activity.firstSeenAt = now;
  }
  if (event === 'login') {
    activity.lastLoginAt = now;
    activity.lastLoginSource = meta.source;
    activity.lastLoginAppVersion = meta.appVersion;
    activity.lastLoginAppBuild = meta.appBuild;
    activity.lastLoginPlatform = meta.platform;
  }
  if (event === 'logout') {
    activity.lastLogoutAt = now;
    activity.lastLogoutSource = meta.source;
    activity.lastLogoutAppVersion = meta.appVersion;
    activity.lastLogoutAppBuild = meta.appBuild;
    activity.lastLogoutPlatform = meta.platform;
  }
  if (event !== 'register') activity.lastActivityAt = now;
  activity.lastSource = meta.source;
  activity.lastAppVersion = meta.source === 'app' ? meta.appVersion : '';
  activity.lastAppBuild = meta.source === 'app' ? meta.appBuild : '';
  activity.lastPlatform = meta.platform;
  if (meta.deviceIdHash) {
    account.lastDeviceIdHash = meta.deviceIdHash;
    const devices = Array.isArray(account.devices) ? account.devices : (account.devices = []);
    let device = devices.find(item => item.deviceIdHash === meta.deviceIdHash);
    if (!device) {
      device = { deviceIdHash: meta.deviceIdHash, firstSeenAt: now };
      devices.push(device);
    }
    device.platform = meta.platform;
    device.source = meta.source;
    device.appVersion = meta.source === 'app' ? meta.appVersion : '';
    device.appBuild = meta.source === 'app' ? meta.appBuild : '';
    device.lastSeenAt = now;
    if (event === 'login') device.lastLoginAt = now;
    if (event === 'logout') device.lastLogoutAt = now;
    device.userAgent = meta.userAgent;
    if (devices.length > 20) devices.splice(0, devices.length - 20);
  }
  await Model.findByIdAndUpdate(account._id, { $set: { accountActivity: activity, devices: account.devices || [], ...(meta.deviceIdHash ? { lastDeviceIdHash: meta.deviceIdHash } : {}) } });
}

module.exports = { requestMetadata, recordAccountEvent };
