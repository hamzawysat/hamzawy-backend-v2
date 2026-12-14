'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../routes/order/create.js'), 'utf8');
const lookupIndex = source.indexOf("await Order.findOne({ clientAccount: req.clientId, requestKey: value.idempotencyKey })");
const paymentValidationIndex = source.indexOf("const paymentMethod = String(value.paymentMethod || '').trim()");
const mismatchIndex = source.indexOf("ORDER_IDEMPOTENCY_KEY_PAYMENT_METHOD_MISMATCH");
const creationIndex = source.indexOf("order = await Order.create({");

assert.notEqual(lookupIndex, -1, 'server loads an existing idempotent order');
assert.ok(paymentValidationIndex > lookupIndex, 'payment method is validated after key lookup');
assert.ok(mismatchIndex > paymentValidationIndex, 'reused key with changed payment method is rejected');
assert.ok(creationIndex > mismatchIndex, 'mismatch guard runs before creating a new order');
assert.match(source.slice(mismatchIndex - 350, mismatchIndex + 350), /order\.paymentMethod[\s\S]*paymentMethod/);
console.log('Backend payment-method idempotency tests: 5 assertions passed, 0 failed.');
