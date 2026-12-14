'use strict';

const assert = require('node:assert/strict');
const { normalizeTrustedStoreImageUrl } = require('../utils/storeImageUrl');

const localMedia = '/api/store/media/0123456789abcdef01234567';
const localImage = '/images/store/item-1.webp';

assert.equal(normalizeTrustedStoreImageUrl(localMedia), localMedia);
assert.equal(normalizeTrustedStoreImageUrl(localImage), localImage);
assert.equal(
  normalizeTrustedStoreImageUrl('https://www.hamzawy-sat.dynv6.net' + localImage),
  localImage,
  'canonical absolute SATVIEW image URLs should be normalized to same-origin paths'
);
assert.equal(
  normalizeTrustedStoreImageUrl('https://www.hamzawy-sat.dynv6.net' + localMedia),
  localMedia,
  'canonical absolute SATVIEW media URLs should be normalized to same-origin paths'
);
for (const untrusted of [
  'https://images.example.com/product.jpg',
  'http://www.hamzawy-sat.dynv6.net/images/product.jpg',
  'https://evil.example@www.hamzawy-sat.dynv6.net/images/product.jpg',
  '//evil.example/images/product.jpg',
  'https://www.hamzawy-sat.dynv6.net.evil.example/images/product.jpg',
  'https://www.hamzawy-sat.dynv6.net/api/store/media/not-an-object-id',
  '/images/../secret.jpg',
  '/images/%2e%2e/secret.jpg'
]) {
  assert.equal(normalizeTrustedStoreImageUrl(untrusted), '', 'must reject ' + untrusted);
}

console.log('storeImageUrl: all assertions passed');
