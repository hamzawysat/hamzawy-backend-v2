'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '../../frontend/js', relative), 'utf8');
const render = read('client-render.js');
const actions = read('client-actions.js');

const formStart = render.indexOf('client-new-order');
assert.notEqual(formStart, -1, 'the browser new-order form must exist');
const formEnd = render.indexOf('تم إنشاء طلبك بنجاح!', formStart);
assert.notEqual(formEnd, -1, 'the order form must end before the success confirmation');
const form = render.slice(formStart, formEnd);

assert.doesNotMatch(form, /id="clientNameInput"|id="phoneInput"/, 'the browser service request must not render redundant name or phone fields');
assert.ok(actions.includes("const accountName=String(state.account.name||'').trim();"), 'order submission must take the customer name from the authenticated account');
assert.ok(actions.includes("const accountPhone=normalizeDigits(String(state.account.phone||'')).replace(/\\D/g,'').slice(0,11);"), 'order submission must take the phone from the authenticated account');
assert.match(actions, /clientName:accountName[\s\S]{0,180}phone:accountPhone/, 'the request payload must retain the account identity');
assert.doesNotMatch(actions.slice(actions.indexOf('async function createOrder'), actions.indexOf('function resetForm')), /clientNameInput|phoneInput/, 'submission validation must not depend on hidden inputs');

process.stdout.write('browser client order account identity regression checks passed\\n');
