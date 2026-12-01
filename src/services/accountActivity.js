'use strict';

const crypto = require('crypto');

function requestMetadata(req) {
  const sourceHeader = String(req.headers['x-satview-client'] || '').trim().toLowerCase();
  const deviceId = String(req.headers['x-device-id'] || '').trim().slice(0, 160);
  const userAgent = String(req.headers['user-agent'] || '');
  const legacyNativeRequest = !req.headers.origin && /okhttp|react.?native|expo/i.test(userAgent);
  const source = sourceHeader === 'app' || legacyNativeRequest ? 'app' : 'browser';
  const deviceIdHash = deviceId ? crypto.createHash('sha256').update(deviceId).digest('hex') : '';
  const clean = (value, max) => String(value || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, max);
  return {
    source,
    platform: source === 'app' ? clean(req.headers['x-app-platform'] || 'android', 24) : 'browser',
    appVersion: source === 'app' ? clean(req.headers['x-app-version'], 40) : '',
    appBuild: source === 'app' ? clean(req.headers['x-app-build'], 40) : '',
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
  if (event === 'login') activity.lastLoginAt = now;
  if (event === 'logout') activity.lastLogoutAt = now;
  if (event !== 'register') activity.lastActivityAt = now;
  activity.lastSource = meta.source;
  if (meta.source === 'app') {
    if (meta.appVersion) activity.lastAppVersion = meta.appVersion;
    if (meta.platform) activity.lastPlatform = meta.platform;
    if (meta.appBuild) activity.lastAppBuild = meta.appBuild;
  }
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
    if (meta.appVersion) device.appVersion = meta.appVersion;
    if (meta.appBuild) device.appBuild = meta.appBuild;
    device.lastSeenAt = now;
    if (event === 'login') device.lastLoginAt = now;
    if (event === 'logout') device.lastLogoutAt = now;
    device.userAgent = meta.userAgent;
    if (devices.length > 20) devices.splice(0, devices.length - 20);
  }
  await Model.findByIdAndUpdate(account._id, { $set: { accountActivity: activity, devices: account.devices || [], ...(meta.deviceIdHash ? { lastDeviceIdHash: meta.deviceIdHash } : {}) } });
}

module.exports = { requestMetadata, recordAccountEvent };
