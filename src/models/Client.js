'use strict';

const mongoose = require('mongoose');

const clientSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 2,
    maxlength: 50
  },
  phone: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    match: /^01[0-9]{9}$/
  },
  // HMAC-only signup signals used for referral fraud review; raw IP/UA are never persisted.
  registrationIpHash: { type: String, default: '', select: false },
  registrationUserAgentHash: { type: String, default: '', select: false },
  registrationDeviceIdHash: { type: String, default: '', select: false },
  lastDeviceIdHash: { type: String, default: '', select: false },
  lastLoginIpHash: { type: String, default: '', select: false },
  accountActivity: {
    registrationSource: { type: String, enum: ['app', 'browser', 'unknown'], default: 'unknown' },
    registeredAt: { type: Date, default: null },
    firstSeenAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLoginSource: { type: String, enum: ['app', 'browser', 'unknown', ''], default: '' },
    lastLoginAppVersion: { type: String, trim: true, maxlength: 40, default: '' },
    lastLoginAppBuild: { type: String, trim: true, maxlength: 40, default: '' },
    lastLoginPlatform: { type: String, trim: true, maxlength: 24, default: '' },
    lastLogoutAt: { type: Date, default: null },
    lastLogoutSource: { type: String, enum: ['app', 'browser', 'unknown', ''], default: '' },
    lastLogoutAppVersion: { type: String, trim: true, maxlength: 40, default: '' },
    lastLogoutAppBuild: { type: String, trim: true, maxlength: 40, default: '' },
    lastLogoutPlatform: { type: String, trim: true, maxlength: 24, default: '' },
    lastActivityAt: { type: Date, default: null },
    lastSource: { type: String, enum: ['app', 'browser', 'unknown', ''], default: '' },
    lastAppVersion: { type: String, trim: true, maxlength: 40, default: '' },
    lastAppBuild: { type: String, trim: true, maxlength: 40, default: '' },
    lastPlatform: { type: String, trim: true, maxlength: 24, default: '' }
  },
  devices: [{
    deviceIdHash: { type: String, select: false },
    platform: { type: String, trim: true, maxlength: 24, default: '' },
    source: { type: String, enum: ['app', 'browser', 'unknown'], default: 'unknown' },
    appVersion: { type: String, trim: true, maxlength: 40, default: '' },
    appBuild: { type: String, trim: true, maxlength: 40, default: '' },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: null },
    lastLoginAt: { type: Date, default: null },
    lastLogoutAt: { type: Date, default: null },
    userAgent: { type: String, trim: true, maxlength: 240, default: '' }
  }],
  passwordHash: {
    type: String,
    required: true,
    select: false
  },
  tokenVersion: { type: Number, default: 0, min: 0 },
  mustChangePassword: { type: Boolean, default: false, index: true },
  walletBalance: { type: Number, default: 0, min: 0 },
  walletFrozen: { type: Boolean, default: false, index: true },
  walletFrozenAt: { type: Date, default: null },
  walletFrozenReason: { type: String, trim: true, maxlength: 500, default: '' },
  status: {
    type: String,
    enum: ['نشط', 'معلق'],
    default: 'نشط',
    index: true
  },

  // Soft archive metadata. The Client document and all related records remain intact.
  // archivedAt is the single source of truth; null means the account is active.
  archivedAt: { type: Date, default: null, index: true },
  archivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Fanni', default: null },
  archivedByName: { type: String, trim: true, maxlength: 120, default: '' },
  archiveReason: { type: String, trim: true, maxlength: 1000, default: '' },

  adminNote: { type: String, trim: true, maxlength: 2000, default: '' },
  adminNotesHistory: [{
    note: { type: String, trim: true, maxlength: 2000, required: true },
    date: { type: Date, default: Date.now },
    by: { type: String, trim: true, maxlength: 50, default: 'الإدارة' },
    byId: { type: mongoose.Schema.Types.ObjectId, ref: 'Fanni' }
  }]
}, {
  timestamps: true
});

clientSchema.index({ archivedAt: 1, createdAt: -1 });

clientSchema.methods.toSafeJSON = function () {
  const data = this.toObject();
  delete data.passwordHash;
  delete data.tokenVersion;
  delete data.__v;
  return data;
};

module.exports = mongoose.model('Client', clientSchema);
