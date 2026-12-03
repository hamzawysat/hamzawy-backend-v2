'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_SATVIEW_FAQS, mergeDefaultSatviewFaqs } = require('../utils/defaultSatviewFaqs');

assert.equal(DEFAULT_SATVIEW_FAQS.filter(item => item.audience === 'client').length, 15);
assert.equal(DEFAULT_SATVIEW_FAQS.filter(item => item.audience === 'fanni').length, 18);
assert.ok(DEFAULT_SATVIEW_FAQS.every(item => item.question.length >= 2 && item.answer.length >= 2));
assert.ok(DEFAULT_SATVIEW_FAQS.every(item => item.question.length <= 250 && item.answer.length <= 1000));

const existing = [
  { question: 'ما هي منصة سات ڤيو؟', answer: 'سؤال الجميع الحالي', audience: 'both', active: true },
  { question: 'كيف أطلب فني من خلال سات ڤيو؟', answer: 'السؤال الأول الذي أدخله المدير', audience: 'client', active: true }
];
const firstPass = mergeDefaultSatviewFaqs(existing);
assert.equal(firstPass.addedCount, 32);
assert.equal(firstPass.skippedCount, 1);
assert.equal(firstPass.faqs.length, 34);
assert.equal(firstPass.faqs[0].answer, 'سؤال الجميع الحالي');
assert.equal(firstPass.faqs[1].answer, 'السؤال الأول الذي أدخله المدير');
assert.equal(firstPass.faqs.filter(item => item.audience === 'client').length, 15);
assert.equal(firstPass.faqs.filter(item => item.audience === 'fanni').length, 18);

const secondPass = mergeDefaultSatviewFaqs(firstPass.faqs);
assert.equal(secondPass.addedCount, 0);
assert.equal(secondPass.skippedCount, 33);
assert.equal(secondPass.faqs.length, 34);

const alreadyShared = mergeDefaultSatviewFaqs([
  { question: DEFAULT_SATVIEW_FAQS[0].question, answer: 'موجود للجميع', audience: 'both' }
]);
assert.equal(alreadyShared.addedCount, 32);

assert.throws(
  () => mergeDefaultSatviewFaqs(Array.from({ length: 69 }, (_, index) => ({
    question: 'سؤال موجود ' + index, answer: 'إجابة', audience: 'both'
  }))),
  error => error && error.code === 'FAQ_LIMIT_EXCEEDED'
);

const read = relative => fs.readFileSync(path.join(__dirname, '../../', relative), 'utf8');
const adminFaqUi = read('frontend/js/admin/support-render.js');
const adminFaqActions = read('frontend/js/admin/support-actions.js');
const adminFaqRoute = read('src/routes/admin/platform.js');
assert.ok(adminFaqUi.includes('import-faq-csv-btn'), 'admin content editor must expose a generic CSV import button');
assert.ok(adminFaqUi.includes('accept=".csv,text/csv"'), 'FAQ import must accept CSV files');
assert.ok(adminFaqActions.includes('function parseFaqCsv(source)'), 'CSV parser must be available');
assert.ok(adminFaqActions.includes('function importFaqsFromCsv(input)'), 'CSV import action must be wired');
assert.ok(adminFaqActions.includes('writeAdminContentDraft()'), 'CSV import must preserve the imported draft locally');
assert.ok(!adminFaqUi.includes('import-default-faqs-btn'), 'old one-time default import button must be removed');
assert.ok(!adminFaqActions.includes('function importDefaultSatviewFaqs()'), 'old one-time default import action must be removed');
const vm = require('node:vm');
const parserContext = {};
vm.runInNewContext(adminFaqActions + '\nglobalThis.__parseFaqCsv = parseFaqCsv;', parserContext);
const parsedCsv = parserContext.__parseFaqCsv('audience,question,answer\r\nclient,"سؤال، بفاصلة","إجابة فيها, فاصلة"\r\nfanni,"سؤال ""مهم""","إجابة\nعلى سطرين"');
assert.equal(parsedCsv.length, 2);
assert.equal(parsedCsv[0].audience, 'client');
assert.equal(parsedCsv[0].answer, 'إجابة فيها, فاصلة');
assert.equal(parsedCsv[1].question, 'سؤال "مهم"');
assert.equal(parsedCsv[1].answer, 'إجابة\nعلى سطرين');
assert.throws(() => parserContext.__parseFaqCsv('audience,question,answer\nunknown,سؤال,إجابة'), /الصف 2/);
assert.throws(() => parserContext.__parseFaqCsv('audience,question,answer\nclient,"سؤال,إجابة'), /اقتباس/);

console.log('✓ bulk SATVIEW FAQ import: 15 client + 18 technician, duplicate safety, preservation, idempotence, and 100-item limit');
