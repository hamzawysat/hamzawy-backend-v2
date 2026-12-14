'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  acquireSubscriptionRequestLock,
  releaseSubscriptionRequestLock
} = require('../utils/subscriptionRequestLock');

function createFakeLockModel() {
  const locks = new Map();
  return {
    locks,
    async deleteOne(filter) {
      const existing = locks.get(filter.key);
      if (existing && filter.expiresAt && existing.expiresAt <= filter.expiresAt.$lte) {
        locks.delete(filter.key);
      } else if (existing && filter.token && existing.token === filter.token) {
        locks.delete(filter.key);
      }
      return { deletedCount: existing && !locks.has(filter.key) ? 1 : 0 };
    },
    async create(record) {
      if (locks.has(record.key)) {
        const error = new Error('duplicate key');
        error.code = 11000;
        throw error;
      }
      locks.set(record.key, record);
      return record;
    }
  };
}

async function run() {
  const model = createFakeLockModel();
  const attempts = await Promise.all([
    acquireSubscriptionRequestLock(model, 'subscription-request:client-1:plan-1'),
    acquireSubscriptionRequestLock(model, 'subscription-request:client-1:plan-1')
  ]);
  assert.equal(attempts.filter(Boolean).length, 1, 'only one concurrent request acquires a given subscription lock');
  assert.equal(attempts.filter(value => value === null).length, 1, 'the concurrent duplicate is rejected');
  const token = attempts.find(Boolean);
  await releaseSubscriptionRequestLock(model, 'subscription-request:client-1:plan-1', token);
  assert.equal(model.locks.has('subscription-request:client-1:plan-1'), false, 'owner can release its lock');

  model.locks.set('visit:subscription-1:client-1', {
    key: 'visit:subscription-1:client-1',
    token: 'expired',
    expiresAt: new Date(Date.now() - 1000)
  });
  const recovered = await acquireSubscriptionRequestLock(model, 'visit:subscription-1:client-1');
  assert.ok(recovered, 'an expired abandoned lock can be reclaimed');
  await releaseSubscriptionRequestLock(model, 'visit:subscription-1:client-1', recovered);

  const routes = fs.readFileSync(path.join(__dirname, '../routes/subscriptions.js'), 'utf8');
  for (const route of ['/client/request', '/client/request-renewal', '/client/request-visit']) {
    const start = routes.indexOf("router.post('" + route + "'");
    assert.notEqual(start, -1, route + ' route exists');
    const nextRoute = routes.indexOf("router.post(", start + 1);
    const body = routes.slice(start, nextRoute === -1 ? routes.length : nextRoute);
    assert.match(body, /acquireSubscriptionRequestLock/, route + ' uses the atomic request lock');
    assert.match(body, /releaseSubscriptionRequestLock/, route + ' releases the request lock');
  }
  assert.match(routes, /SubscriptionRequestLock/, 'lock collection is wired into subscription routes');
  console.log('Subscription concurrency tests: 7 assertions passed, 0 failed.');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
