'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
async function heldReferralRegression() {
  const names = ['Referral','Client','Fanni','Order','WalletTransaction','FanniCardLedger','AdminAuditLog'];
  const oldCache = new Map();
  const referral = { status: 'held_for_review', riskFlags: ['same_registration_ip'] };
  const fake = {
    Referral: { findOne: () => ({ session: async () => referral }) },
    Client: {}, Fanni: {},
    Order: { find: () => ({ select() { return this; }, sort() { return this; }, lean: async () => [
      { _id: 'completed-order-test', sn: 'TEST-1', completionDeclaredAt: new Date() }
    ] }) },
    WalletTransaction: {}, FanniCardLedger: {}, AdminAuditLog: {}
  };
  for (const name of names) {
    const filename = require.resolve('../models/' + name);
    oldCache.set(filename, require.cache[filename]);
    require.cache[filename] = { id: filename, filename, loaded: true, exports: fake[name] };
  }
  const servicePath = require.resolve('../services/referralRewards');
  const oldService = require.cache[servicePath]; delete require.cache[servicePath];
  try {
    const { refreshReferralProgress } = require('../services/referralRewards');
    const session = { withTransaction: async fn => fn(), endSession: async () => {} };
    const result = await refreshReferralProgress({ kind: 'client', inviteeId: 'test-invitee', mongoose: { startSession: async () => session } });
    assert.equal(result.status, 'held_for_review');
    assert.equal(result.completedCount, 1);
    assert.equal(result.requiredCount, 1);
    assert.equal(result.reviewRequired, true);
    assert.deepEqual(result.riskFlags, ['same_registration_ip']);
  } finally {
    delete require.cache[servicePath];
    if (oldService) require.cache[servicePath] = oldService;
    for (const [filename,cached] of oldCache) { if (cached) require.cache[filename] = cached; else delete require.cache[filename]; }
  }
}
async function main() {
  await heldReferralRegression();
  const root=path.resolve(__dirname,'../..');
  const client=fs.readFileSync(path.join(root,'src/routes/client.js'),'utf8');
  const fanni=fs.readFileSync(path.join(root,'src/routes/fanni.js'),'utf8');
  const auth=fs.readFileSync(path.join(root,'src/middleware/auth.js'),'utf8');
  const clientAuth=fs.readFileSync(path.join(root,'src/middleware/clientAuth.js'),'utf8');
  const server=fs.readFileSync(path.join(root,'src/server.js'),'utf8');
  const {getRealIp}=require('../utils/referralFingerprint');
  assert.match(client,/Client\.findByIdAndUpdate\([\s\S]*?\$inc:\s*\{\s*tokenVersion:\s*1/);
  assert.match(fanni,/Fanni\.findByIdAndUpdate\([\s\S]*?\$inc:\s*\{\s*tokenVersion:\s*1/);
  assert.match(auth,/decoded\.tokenVersion[\s\S]*?user\.tokenVersion/);
  assert.match(clientAuth,/payload\.tokenVersion[\s\S]*?client\.tokenVersion/);
  assert.ok(server.includes("app.set('trust proxy', 1)"));
  assert.equal(getRealIp({ip:'198.51.100.25',headers:{'x-forwarded-for':'203.0.113.99'}}),'198.51.100.25');
  console.log('Backend security regression checks passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
