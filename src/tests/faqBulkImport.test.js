'use strict';

const assert = require('node:assert/strict');
const { DEFAULT_SATVIEW_FAQS, mergeDefaultSatviewFaqs } = require('../utils/defaultSatviewFaqs');

assert.equal(DEFAULT_SATVIEW_FAQS.filter(item => item.audience === 'client').length, 14);
assert.equal(DEFAULT_SATVIEW_FAQS.filter(item => item.audience === 'fanni').length, 18);
assert.ok(DEFAULT_SATVIEW_FAQS.every(item => item.question.length >= 2 && item.answer.length >= 2));
assert.ok(DEFAULT_SATVIEW_FAQS.every(item => item.question.length <= 250 && item.answer.length <= 1000));

const existing = [
  { question: 'ما هي منصة سات ڤيو؟', answer: 'سؤال الجميع الحالي', audience: 'both', active: true },
  { question: 'كيف أطلب فني من خلال سات ڤيو؟', answer: 'السؤال الأول الذي أدخله المدير', audience: 'client', active: true }
];
const firstPass = mergeDefaultSatviewFaqs(existing);
assert.equal(firstPass.addedCount, 32);
assert.equal(firstPass.skippedCount, 0);
assert.equal(firstPass.faqs.length, 34);
assert.equal(firstPass.faqs[0].answer, 'سؤال الجميع الحالي');
assert.equal(firstPass.faqs[1].answer, 'السؤال الأول الذي أدخله المدير');
assert.equal(firstPass.faqs.filter(item => item.audience === 'client').length, 15);
assert.equal(firstPass.faqs.filter(item => item.audience === 'fanni').length, 18);

const secondPass = mergeDefaultSatviewFaqs(firstPass.faqs);
assert.equal(secondPass.addedCount, 0);
assert.equal(secondPass.skippedCount, 32);
assert.equal(secondPass.faqs.length, 34);

const alreadyShared = mergeDefaultSatviewFaqs([
  { question: DEFAULT_SATVIEW_FAQS[0].question, answer: 'موجود للجميع', audience: 'both' }
]);
assert.equal(alreadyShared.addedCount, 31);

assert.throws(
  () => mergeDefaultSatviewFaqs(Array.from({ length: 69 }, (_, index) => ({
    question: 'سؤال موجود ' + index, answer: 'إجابة', audience: 'both'
  }))),
  error => error && error.code === 'FAQ_LIMIT_EXCEEDED'
);

console.log('✓ bulk SATVIEW FAQ import: 14 client + 18 technician, duplicate safety, preservation, idempotence, and 100-item limit');
