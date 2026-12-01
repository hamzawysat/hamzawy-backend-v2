'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { requestMetadata } = require('../services/accountActivity');

test('explicit SATVIEW app headers identify native app and report version', () => {
  const meta = requestMetadata({ headers: {
    'x-satview-client': 'app',
    'x-device-id': 'device-secret-value',
    'x-app-platform': 'android',
    'x-app-version': '1.0.16',
    'x-app-build': '116',
    'user-agent': 'okhttp/4.12'
  } });
  assert.equal(meta.source, 'app');
  assert.equal(meta.platform, 'android');
  assert.equal(meta.appVersion, '1.0.16');
  assert.equal(meta.appBuild, '116');
  assert.equal(meta.deviceIdHash, crypto.createHash('sha256').update('device-secret-value').digest('hex'));
  assert.equal(JSON.stringify(meta).includes('device-secret-value'), false);
});

test('browser local device identifiers do not misclassify website visits as app usage', () => {
  const meta = requestMetadata({ headers: {
    origin: 'https://www.hamzawy-sat.dynv6.net',
    'x-device-id': 'browser-local-device',
    'user-agent': 'Mozilla/5.0 Chrome/120'
  } });
  assert.equal(meta.source, 'browser');
  assert.equal(meta.platform, 'browser');
  assert.equal(meta.appVersion, '');
  assert.ok(meta.deviceIdHash);
});

test('legacy native requests can be identified without the new app marker', () => {
  const meta = requestMetadata({ headers: {
    'x-device-id': 'legacy-native-device',
    'user-agent': 'okhttp/4.9.2'
  } });
  assert.equal(meta.source, 'app');
});

test('request metadata bounds and sanitizes client supplied values', () => {
  const meta = requestMetadata({ headers: {
    'x-satview-client': 'app',
    'x-device-id': 'dv-1',
    'x-app-platform': ['android', String.fromCharCode(13, 10), 'spoofed'].join(''),
    'x-app-version': 'v'.repeat(100),
    'x-app-build': 'b'.repeat(100),
    'user-agent': 'ua'.repeat(200)
  } });
  assert.equal(meta.platform.includes('spoofed'), false);
  assert.equal(meta.appVersion.length, 40);
  assert.equal(meta.appBuild.length, 40);
  assert.equal(meta.userAgent.length, 240);
});
