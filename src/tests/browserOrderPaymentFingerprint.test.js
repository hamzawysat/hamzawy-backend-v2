'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../../frontend/js/client-actions.js'), 'utf8');
const helperStart = source.indexOf('function preparePendingOrderRequest(submission,forceNew=false)');
const createStart = source.indexOf('async function createOrder()');
const createEnd = source.indexOf('async function sendClientChat', createStart);
const createOrder = source.slice(createStart, createEnd);
const helper = source.slice(helperStart, createStart);

assert.notEqual(helperStart, -1, 'browser has a shared pending-order fingerprint helper');
assert.match(helper, /JSON\.stringify\(submission\)/, 'fingerprint includes the complete submission including paymentMethod');
assert.match(helper, /if\(!forceNew\)[\s\S]*sessionStorage\.getItem/, 'normal retries may reuse the key for the same fingerprint');
assert.match(helper, /if\(saved&&saved\.fingerprint===fingerprint[\s\S]*state\.pendingOrderKey=saved\.key/, 'saved key is reused only for an identical fingerprint');
assert.match(helper, /state\.pendingOrderFingerprint=fingerprint[\s\S]*sessionStorage\.setItem/, 'fingerprint and key are persisted together');
assert.match(createOrder, /const paymentMethod=state\.paymentMethod\|\|'cash'/, 'initial submission reads the selected payment method');
assert.match(createOrder, /const cashSubmission=\{\.\.\.submission,paymentMethod:'cash'\}/, 'wallet fallback builds a cash-specific submission');
assert.match(createOrder, /preparePendingOrderRequest\(cashSubmission,true\)/, 'wallet-to-cash fallback forces a fresh idempotency key');
assert.match(createOrder, /API\.createOrder\(\{\.\.\.cashSubmission,budget:'',idempotencyKey:requestKey\}\)/, 'cash retry sends the new key with the cash submission');

console.log('Browser order payment fingerprint tests: 9 assertions passed, 0 failed.');
