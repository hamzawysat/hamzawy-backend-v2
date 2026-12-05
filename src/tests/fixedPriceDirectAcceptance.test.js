'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '..', '..', relative), 'utf8');
const orderRoutes = read('src/routes/order.js');
const createRoute = read('src/routes/order/create.js');
const lifecycle = read('src/routes/order/lifecycle.js');
const offers = read('src/routes/order/offers.js');
const chat = read('src/routes/order/chat.js');
const clientRoutes = read('src/routes/client.js');
const orderModel = read('src/models/Order.js');
const presentation = read('src/utils/orderPresentation.js');
const fanniCore = read('frontend/js/fanni-core.js');
const fanniOffers = read('frontend/js/fanni-offers.js');
const fanniRender = read('frontend/js/fanni-render.js');
const clientCore = read('frontend/js/client-core.js');
const clientActions = read('frontend/js/client-actions.js');
const clientRender = read('frontend/js/client-render.js');

assert.match(orderRoutes, /paymentMethod:\s*Joi\.string\(\)\.valid\('wallet', 'cash'\)/);
assert.match(orderRoutes, /createOrderCreationRouter\(\{[\s\S]*?Client,/);
assert.match(orderRoutes, /createOrderLifecycleRouter\(\{[\s\S]*?Rating,[\s\S]*?fanniCanHandleService, fanniWorksInArea, hasRatingBlock/);

assert.match(createRoute, /servicePricingType === 'fixed'/);
assert.match(createRoute, /const paymentMethod = String\(value\.paymentMethod/);
assert.match(lifecycle, /order\.paymentMethod \|\| req\.body\?\.paymentMethod/);
assert.match(clientActions, /voiceRecordingData,paymentMethod/);
assert.match(clientRender, /\$\{true\?/);
assert.match(createRoute, /ORDER_PAYMENT_METHOD_REQUIRED/);
assert.match(createRoute, /CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER/);
assert.match(createRoute, /balance < servicePriceMin/);
assert.match(createRoute, /paymentMethod,/);

assert.match(clientRoutes, /assignedFanniPhones/);
assert.match(clientRoutes, /data\.servicePricingType === 'fixed' \? \[\] :/);
assert.match(presentation, /data\.servicePricingType === 'fixed'/);
assert.match(clientRoutes, /servicePricingType: data/);

assert.match(offers, /FIXED_PRICE_DIRECT_ACCEPT_ONLY/);
assert.match(lifecycle, /router\.post\('\/:sn\/direct-accept', auth\(\)/);
assert.match(lifecycle, /servicePricingType !== 'fixed'/);
assert.match(lifecycle, /assignedFanni: null/);
assert.match(lifecycle, /commissionCharged: \{ \$ne: true \}/);
assert.match(lifecycle, /client_escrow_hold/);
assert.match(lifecycle, /technician_wallet_insufficient/i.test(lifecycle) ? /TECHNICIAN_WALLET_INSUFFICIENT_FOR_COMMISSION/ : /TECHNICIAN_WALLET_INSUFFICIENT_FOR_COMMISSION/);
assert.match(lifecycle, /type: 'commission'/);
assert.match(lifecycle, /type: 'technician_settlement'/);
assert.match(lifecycle, /warrantyExpiresAt = new Date\(confirmedAt\.getTime\(\) \+ 14 \* 24 \* 60 \* 60 \* 1000\)/);
assert.match(lifecycle, /router\.post\('\/:sn\/payment-method'/);

assert.match(lifecycle, /TransientTransactionError/);
assert.match(chat, /directAssignedTechnician/);
assert.match(chat, /directFixedAcceptance/);

assert.match(orderModel, /paymentMethod: \{ type: String, enum: \['', 'wallet', 'cash'\]/);
assert.match(presentation, /delete data\.commissionAmount/);

assert.match(offers, /\{ assignedFanni: req\.userId \}/);
assert.match(offers, /Fixed-price jobs are accepted directly/);
assert.match(offers, /paymentMethod: order\.paymentMethod/);
assert.match(fanniCore, /directAccept:sn=>apiPost\('\/api\/orders\/'\+encodeURIComponent\(sn\)\+'\/direct-accept'/);
assert.match(fanniOffers, /async function acceptFixedOrder\(sn\)/);
assert.match(fanniRender, /onclick="acceptFixedOrder\(this\.dataset\.sn\)"/);

assert.match(clientCore, /payload\.paymentMethod/);
assert.match(clientCore, /async changePaymentMethod\(sn,paymentMethod\)/);
assert.match(clientActions, /CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER/);
assert.match(clientRender, /طريقة الدفع \*/);
assert.match(clientRender, /محفظة ساتڤيو/);

const adminOrdersRender = read('frontend/js/admin/orders-render.js');
const available = read('src/routes/order/available.js');
const adminPublication = read('src/routes/order/adminPublication.js');
assert.match(orderRoutes, /services: Joi\.array\(\)/);
assert.match(createRoute, /requestedItems/);
assert.match(createRoute, /serviceItems/);
assert.match(createRoute, /linePriceMin/);
assert.match(orderModel, /serviceItems:/);
assert.match(clientRoutes, /serviceItems: Array\.isArray\(data\.serviceItems\)/);
assert.match(available, /serviceItems\.every\(item => fanniCanHandleService/);
assert.match(adminPublication, /allRequestedServices\.every\(name => fanniCanHandleService/);
assert.match(lifecycle, /requiredServices\.every\(name => fanniCanHandleService/);
assert.match(clientCore, /services:services\.map/);
assert.match(clientActions, /changeServiceQuantity/);
assert.match(clientRender, /اختار خدمة أو أكثر/);
assert.match(adminOrdersRender, /الخدمات والكميات في الطلب المجمّع/);
assert.match(adminOrdersRender, /serviceItems\.map/);
assert.match(adminOrdersRender, /!serviceItems\.length/);
console.log('Fixed-price direct acceptance source checks passed.');
