'use strict';

const mongoose = require('mongoose');

const subscriptionRequestLockSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, trim: true, maxlength: 250 },
  token: { type: String, required: true, trim: true, maxlength: 100 },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { timestamps: true, collection: 'subscription_request_locks' });

module.exports = mongoose.models.SubscriptionRequestLock ||
  mongoose.model('SubscriptionRequestLock', subscriptionRequestLockSchema);
