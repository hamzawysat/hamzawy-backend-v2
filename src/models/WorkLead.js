'use strict';

const mongoose = require('mongoose');

const workLeadSchema = new mongoose.Schema({
  description: { type: String, required: true, trim: true, maxlength: 1000 },
  service: { type: String, required: true, trim: true, maxlength: 100 },
  category: { type: String, enum: ['كاميرات','دش','شاشات','نجار'], required: true, index: true },
  area: { type: String, required: true, trim: true, maxlength: 150 },
  clientName: { type: String, trim: true, maxlength: 80, default: '' },
  phone: { type: String, trim: true, maxlength: 20, default: '' },
  source: { type: String, enum: ['facebook','manual','other'], default: 'manual', index: true },
  sourceUrl: { type: String, trim: true, maxlength: 1000, default: '' },
  sourceLabel: { type: String, trim: true, maxlength: 100, default: '' },
  createdBy: { type: String, trim: true, maxlength: 120, default: 'الإدارة' },
  convertedOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  convertedOrderSN: { type: String, trim: true, maxlength: 20, default: '' },
  convertedAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false });

workLeadSchema.index({ createdAt: -1 });
module.exports = mongoose.models.WorkLead || mongoose.model('WorkLead', workLeadSchema);
