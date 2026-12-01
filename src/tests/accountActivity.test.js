'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { requestMetadata } = require('../services/accountActivity');

const native = requestMetadata({ headers: {
  'x-satview-client': 'app', 'x-device-id': 'device-secret-value',
  'x-app-platform': 'android', 'x-app-version': '1.0.16',
  'x-app-build': '116', 'user-agent': 'okhttp/4.12'
} });
assert.equal(native.source, 'app');
assert.equal(native.platform, 'android');
assert.equal(native.appVersion, '1.0.16');
assert.equal(native.appBuild, '116');
assert.equal(native.deviceIdHash, crypto.createHash('sha256').update('device-secret-value').digest('hex'));
assert.equal(JSON.stringify(native).includes('device-secret-value'), false);

const browser = requestMetadata({ headers: {
  origin: 'https://www.hamzawy-sat.dynv6.net',
  'x-device-id': 'browser-local-device',
  'user-agent': 'Mozilla/5.0 Chrome/120'
} });
assert.equal(browser.source, 'browser');
assert.equal(browser.platform, 'browser');
assert.equal(browser.appVersion, '');
assert.ok(browser.deviceIdHash);

const legacyNative = requestMetadata({ headers: {
  'x-device-id': 'legacy-native-device', 'user-agent': 'okhttp/4.9.2'
} });
assert.equal(legacyNative.source, 'app');

const sanitized = requestMetadata({ headers: {
  'x-satview-client': 'app', 'x-device-id': 'dv-1',
  'x-app-platform': ['android', String.fromCharCode(13, 10), 'spoofed'].join(''),
  'x-app-version': 'v'.repeat(100), 'x-app-build': 'b'.repeat(100),
  'user-agent': 'ua'.repeat(200)
} });
assert.equal(sanitized.platform.includes('spoofed'), false);
assert.equal(sanitized.appVersion.length, 40);
assert.equal(sanitized.appBuild.length, 40);
assert.equal(sanitized.userAgent.length, 240);

process.stdout.write('accountActivity tests passed\\n');
