'use strict';

const assert = require('assert');
const { remapCatalogArray } = require('../services/technicianCatalogMigration');

function normalize(value) {
  return String(value || '').normalize('NFC').trim()
    .replace(/^القاهرة\s*[-–—]\s*/u, '')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('ar-EG');
}

const service = remapCatalogArray(
  ['تركيب كاميرات مراقبة', ' صيانة دش ', 'تركيب كاميرات مراقبة'],
  'تركيب كاميرات مراقبة',
  'تركيب كاميرات مراقبة مفردة',
  normalize
);
assert.deepStrictEqual(service.values, ['تركيب كاميرات مراقبة مفردة', ' صيانة دش ', 'تركيب كاميرات مراقبة مفردة']);
assert.strictEqual(service.changed, true);
assert.strictEqual(service.replacements, 2);

const area = remapCatalogArray(
  ['مدينة نصر', 'القاهرة - مدينة نصر', 'المعادي'],
  'مدينة نصر',
  'مدينة نصر الجديدة',
  normalize
);
assert.deepStrictEqual(area.values, ['مدينة نصر الجديدة', 'مدينة نصر الجديدة', 'المعادي']);
assert.strictEqual(area.replacements, 2);

const unchanged = remapCatalogArray(['المعادي'], 'مدينة نصر', 'مدينة نصر الجديدة', normalize);
assert.deepStrictEqual(unchanged.values, ['المعادي']);
assert.strictEqual(unchanged.changed, false);

console.log('technicianCatalogMigration tests passed');
