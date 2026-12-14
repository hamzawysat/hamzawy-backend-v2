'use strict';

const assert = require('assert');
const {
  downloadAllowedStoreImage,
  validateImageBuffer,
  getExternalImageHost
} = require('../utils/storeExternalImageMigration');

async function run() {
  assert.strictEqual(getExternalImageHost('https://encrypted-tbn0.gstatic.com/a.jpg'), 'encrypted-tbn0.gstatic.com');
  assert.strictEqual(getExternalImageHost('https://cdn.example.org/picture.webp'), 'cdn.example.org');
  assert.strictEqual(getExternalImageHost('https://www.hamzawy-sat.dynv6.net/images/a.jpg'), null);
  assert.strictEqual(getExternalImageHost('/api/store/media/0123456789abcdef01234567'), null);
  assert.strictEqual(getExternalImageHost('javascript:alert(1)'), null);
  assert.strictEqual(validateImageBuffer(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg'), true);
  assert.strictEqual(validateImageBuffer(Buffer.from('not-an-image'), 'image/jpeg'), false);
  await assert.rejects(downloadAllowedStoreImage('https://cdn.example.org/a.jpg', []), /النطاقات المعتمدة/);
  await assert.rejects(downloadAllowedStoreImage('http://cdn.example.org/a.jpg', ['cdn.example.org']), /النطاقات المعتمدة/);
  await assert.rejects(downloadAllowedStoreImage('https://cdn.example.org.evil.test/a.jpg', ['cdn.example.org']), /النطاقات المعتمدة/);
  console.log('Manual store image migration safety tests passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
