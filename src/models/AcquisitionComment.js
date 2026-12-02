'use strict';

const mongoose = require('mongoose');

const acquisitionCommentSchema = new mongoose.Schema({
  clientName: { type: String, required: true, trim: true, maxlength: 80 },
  phone: { type: String, required: true, trim: true, maxlength: 20 },
  category: { type: String, enum: ['كاميرات','دش','شاشات','نجار'], required: true, index: true },
  service: { type: String, required: true, trim: true, maxlength: 100 },
  area: { type: String, required: true, trim: true, maxlength: 150 },
  commentText: { type: String, trim: true, maxlength: 1000, default: '' },
  postText: { type: String, trim: true, maxlength: 2000, default: '' },
  createdBy: { type: String, trim: true, maxlength: 120, default: 'الإدارة' },
  convertedOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  convertedOrderSN: { type: String, trim: true, maxlength: 20, default: '' },
  convertedAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false });

acquisitionCommentSchema.index({ createdAt: -1 });
module.exports = mongoose.models.AcquisitionComment || mongoose.model('AcquisitionComment', acquisitionCommentSchema);
