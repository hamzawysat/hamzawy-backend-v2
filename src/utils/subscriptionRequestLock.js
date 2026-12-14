'use strict';

const crypto = require('crypto');

const DEFAULT_LOCK_TTL_MS = 10 * 60 * 1000;

async function acquireSubscriptionRequestLock(Model, key, ttlMs = DEFAULT_LOCK_TTL_MS) {
  const normalizedKey = String(key || '').trim();
  if (!normalizedKey) throw new TypeError('A non-empty subscription request lock key is required.');

  const now = new Date();
  // Remove an abandoned lock before claiming it. The unique key makes the
  // subsequent insert atomic even when two requests arrive simultaneously.
  await Model.deleteOne({ key: normalizedKey, expiresAt: { $lte: now } });
  const token = crypto.randomUUID();
  try {
    await Model.create({
      key: normalizedKey,
      token,
      expiresAt: new Date(now.getTime() + ttlMs)
    });
    return token;
  } catch (error) {
    if (error && error.code === 11000) return null;
    throw error;
  }
}

async function releaseSubscriptionRequestLock(Model, key, token) {
  if (!key || !token) return;
  await Model.deleteOne({ key: String(key), token: String(token) });
}

module.exports = {
  acquireSubscriptionRequestLock,
  releaseSubscriptionRequestLock,
  DEFAULT_LOCK_TTL_MS
};
