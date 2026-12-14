'use strict';

const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const createOrderTrackingRouter = require('../routes/order/tracking');

const ORDER_SN = 'SN123456';
const AUDIO_DATA = 'data:audio/webm;base64,YXVkaW8=';

function makeQuery(value) {
  return {
    select() { return this; },
    lean: async () => value
  };
}

async function requestVoice({
  fanniStatus = 'معتمد',
  fanniAreas = ['المعادي'],
  specialties = ['طبق دش', 'كاميرات'],
  serviceItems = [{ name: 'طبق دش' }, { name: 'كاميرات' }],
  orderStatus = 'تم اختيار فني',
  assignedFanni = 'technician-1'
} = {}) {
  const order = {
    sn: ORDER_SN,
    voiceRecordingData: AUDIO_DATA,
    status: orderStatus,
    service: 'طبق دش',
    serviceItems,
    area: 'المعادي',
    assignedFanni,
    expiresAt: new Date(Date.now() + 60_000)
  };

  const app = express();
  app.use('/orders', createOrderTrackingRouter({
    Order: { findOne: () => makeQuery(order) },
    Rating: {},
    Fanni: {
      findOne: () => makeQuery(fanniStatus === 'معتمد' ? {
        specialties,
        areas: fanniAreas,
        technicianGuidelinesAcceptedAt: new Date(),
        technicianGuidelinesVersion: '1'
      } : null)
    },
    mongoose: {},
    ACTIVE_STATUSES: ['تم النشر', 'وصلتك عروض'],
    validSN: value => /^SN\\d{6}$/.test(value),
    verifyClientToken: async () => false,
    publicOrder: value => ({ ...value }),
    publicRatings: value => value,
    auth: () => (req, res, next) => {
      req.user = { role: 'fanni', status: 'معتمد' };
      req.userId = 'technician-1';
      next();
    },
    isRootAdmin: () => false,
    canAccessAdmin: () => false,
    fanniCanHandleService: (values, service) => values.includes(service),
    fanniWorksInArea: (areas, area) => areas.includes(area)
  }));
  return request(app).get('/orders/' + ORDER_SN + '/voice');
}

async function run() {
  const allowed = await requestVoice();
  assert.equal(allowed.status, 200, 'approved technician in the same area and qualified for every service can access the recording');
  assert.equal(allowed.headers['content-type'], 'audio/webm');
  assert.equal(allowed.headers['cache-control'], 'private, no-store');

  const differentArea = await requestVoice({ fanniAreas: ['مدينة نصر'] });
  assert.equal(differentArea.status, 403, 'technician from another area must be denied');

  const unapproved = await requestVoice({ fanniStatus: 'قيد المراجعة' });
  assert.equal(unapproved.status, 403, 'technician not approved in the database must be denied');

  const oneServiceOnly = await requestVoice({ specialties: ['طبق دش'] });
  assert.equal(oneServiceOnly.status, 403, 'technician qualified for only one requested service must be denied');

  const assignedDifferentArea = await requestVoice({
    fanniAreas: ['مدينة نصر'],
    orderStatus: 'تم اختيار فني'
  });
  assert.equal(assignedDifferentArea.status, 403, 'assignment must not bypass the same-area requirement');

  const availableSameArea = await requestVoice({
    orderStatus: 'تم النشر',
    assignedFanni: null
  });
  assert.equal(availableSameArea.status, 200, 'eligible technician can access a currently available order recording');

  console.log('Voice recording access tests: 6 passed, 0 failed.');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
