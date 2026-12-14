'use strict';

const assert = require('assert');
const { downloadTrustedGoogleThumbnail, validateImageBuffer, ALLOWED_HOST } = require('../utils/storeExternalImageMigration');

async function run() {
  assert.strictEqual(ALLOWED_HOST, 'encrypted-tbn0.gstatic.com');
  assert.strictEqual(validateImageBuffer(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg'), true);
  assert.strictEqual(validateImageBuffer(Buffer.from('not-an-image'), 'image/jpeg'), false);
  await assert.rejects(
    downloadTrustedGoogleThumbnail('https://example.com/image.jpg'),
    /مصدر الصورة غير مسموح/
  );
  await assert.rejects(
    downloadTrustedGoogleThumbnail('http://encrypted-tbn0.gstatic.com/image.jpg'),
    /مصدر الصورة غير مسموح/
  );
  await assert.rejects(
    downloadTrustedGoogleThumbnail('https://encrypted-tbn0.gstatic.com.evil.example/image.jpg'),
    /مصدر الصورة غير مسموح/
  );
  console.log('Manual store image migration safety tests passed.');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
