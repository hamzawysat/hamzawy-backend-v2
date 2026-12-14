'use strict';

const assert = require('node:assert/strict');

function makeRouterHarness(Model, Order) {
  const routes = new Map();
  const fakeRouter = {};
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    fakeRouter[method] = (path, ...handlers) => {
      routes.set(method.toUpperCase() + ' ' + path, handlers);
      return fakeRouter;
    };
  }
  const fakeExpress = { Router: () => fakeRouter };
  const fakeRequire = name => {
    if (name === 'express') return fakeExpress;
    if (name === 'crypto') return { randomUUID: () => 'token-' + Math.random().toString(36).slice(2) };
    if (name === 'mongoose') return { isValidObjectId: () => true };
    if (name.includes('maintenanceCache')) return { resetMaintenanceCache() {} };
    if (name.includes('adminNotificationPreferences')) return { ADMIN_NOTIFICATION_CATEGORY_KEYS: [] };
    if (name.includes('serviceCatalog')) return { isActiveService: async () => true };
    if (name.includes('defaultSatviewFaqs')) return { mergeDefaultSatviewFaqs: rows => ({ faqs: rows, addedCount: 0, skippedCount: 0 }) };
    throw new Error('Unexpected module dependency: ' + name);
  };
  const module = { exports: {} };
  const source = require('node:fs').readFileSync(require.resolve('../routes/admin/platform'), 'utf8');
  new Function('require', 'module', 'exports', source)(fakeRequire, module, module.exports);

  const router = module.exports({
    auth: () => (req, res, next) => next(),
    Joi: {},
    getAdminConfig: async () => ({}),
    writeAdminAudit: async () => {},
    adminName: () => 'test',
    Order,
    Service: {},
    Complaint: {},
    Client: {},
    Rating: {},
    Fanni: {},
    AdminAuditLog: {},
    PageVisit: {},
    normalizePhone: value => String(value || '').replace(/\\D/g, '') || null,
    bcrypt: {},
    WorkLead: Model,
    AcquisitionComment: Model
  });
  return { router, routes };
}

function makeModel(initial) {
  const doc = { ...initial };
  return {
    doc,
    findById: async () => ({ ...doc }),
    async findOneAndUpdate(filter, update) {
      if (update.$set?.conversionToken) {
        if (doc.convertedOrderId || (doc.conversionToken && doc.conversionStartedAt > new Date(Date.now() - 10 * 60 * 1000))) return null;
        Object.assign(doc, update.$set);
        return { ...doc };
      }
      if (update.$set?.convertedOrderId) {
        if (doc.conversionToken !== filter.conversionToken || doc.convertedOrderId) return null;
        Object.assign(doc, update.$set);
        delete doc.conversionToken;
        delete doc.conversionStartedAt;
        return { ...doc };
      }
      return null;
    },
    async updateOne(filter) {
      if (doc.conversionToken === filter.conversionToken) {
        delete doc.conversionToken;
        delete doc.conversionStartedAt;
      }
      return { acknowledged: true };
    }
  };
}

async function invoke(routes, path) {
  const handlers = routes.get('POST ' + path);
  assert.ok(handlers, 'conversion route is registered: ' + path);
  const [authenticate, handler] = handlers;
  const req = { params: { id: 'lead-1' }, user: { name: 'Test Admin' }, userId: 'admin-1' };
  let status = 200;
  let payload;
  const res = {
    status(value) { status = value; return this; },
    json(value) { payload = value; return this; }
  };
  await new Promise((resolve, reject) => {
    authenticate(req, res, () => Promise.resolve(handler(req, res, reject)).then(resolve, reject));
  });
  return { status, payload };
}

async function testConversion(path, modelName, sourceData) {
  const Model = makeModel(sourceData);
  let created = 0;
  const createdOrders = [];
  const Order = {
    async create(data) {
      created++;
      const order = { ...data, _id: 'order-' + created, sn: 'SN123456' };
      createdOrders.push(order);
      return order;
    },
    async deleteOne() { return { deletedCount: 0 }; }
  };
  const { routes } = makeRouterHarness(Model, Order);
  const first = await invoke(routes, path);
  assert.equal(first.status, 201, modelName + ' first conversion succeeds');
  assert.equal(created, 1, modelName + ' creates one order');
  assert.equal(createdOrders[0].areaMatchingEnabled, true, modelName + ' order uses area matching');
  assert.equal(createdOrders[0].status, 'قيد المراجعة', modelName + ' remains in review for normal admin publication');

  const second = await invoke(routes, path);
  assert.equal(second.status, 409, modelName + ' repeated conversion is rejected');
  assert.equal(created, 1, modelName + ' repeated conversion creates no second order');
}

async function testConcurrentConversion() {
  const Model = makeModel({
    _id: 'lead-1', phone: '01111111111', service: 'طبق دش', area: 'المعادي',
    clientName: 'عميل', description: 'طلب خدمة', convertedOrderId: null
  });
  let created = 0;
  const Order = {
    async create(data) { created++; return { ...data, _id: 'order-' + created, sn: 'SN123456' }; },
    async deleteOne() { return { deletedCount: 0 }; }
  };
  const { routes } = makeRouterHarness(Model, Order);
  const results = await Promise.all([
    invoke(routes, '/work-leads/:id/convert'),
    invoke(routes, '/work-leads/:id/convert')
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409], 'only one concurrent conversion succeeds');
  assert.equal(created, 1, 'concurrent conversion creates exactly one order');
}

async function run() {
  await testConversion('/work-leads/:id/convert', 'work lead', {
    _id: 'lead-1', phone: '01111111111', service: 'طبق دش', area: 'المعادي',
    clientName: 'عميل', description: 'طلب خدمة', convertedOrderId: null
  });
  await testConversion('/acquisition-comments/:id/convert', 'acquisition comment', {
    _id: 'lead-1', phone: '01111111111', service: 'طبق دش', area: 'المعادي',
    clientName: 'عميل', commentText: 'طلب خدمة', postText: '', convertedOrderId: null
  });
  await testConcurrentConversion();
  console.log('Lead conversion tests: 5 assertions groups passed, 0 failed.');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
