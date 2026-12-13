'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const limiter = server.indexOf("const registrationMediaUploadLimiter = rateLimit({");
const mount = server.indexOf("app.use('/api/fanni/registration-media', registrationMediaUploadLimiter);");
const parser = server.indexOf("app.use('/api/fanni/registration-media', express.raw(");

assert.notEqual(limiter, -1, 'registration media must have a dedicated upload limiter');
assert.notEqual(mount, -1, 'registration upload limiter must be mounted');
assert.notEqual(parser, -1, 'registration media raw parser must remain enabled');
assert.ok(limiter < mount && mount < parser, 'limiter must execute before raw body parsing');
assert.match(server.slice(limiter, mount), /windowMs:\s*15\s*\*\s*60\s*\*\s*1000/);
assert.match(server.slice(limiter, mount), /limit:\s*15/);
assert.match(server.slice(limiter, mount), /standardHeaders:\s*true/);
assert.match(server.slice(limiter, mount), /legacyHeaders:\s*false/);

const limiterMounts = [...server.matchAll(/app\.use\('\/api\/fanni\/registration-media',\s*\w+\);/g)];
assert.equal(limiterMounts.length, 1, 'registration uploads must have exactly one rate limiter');
assert.match(server, /registrationMediaUploadLimiter[\s\S]*?express\.raw\(\{ type: \['image\/jpeg', 'image\/png', 'image\/webp'\], limit: '15mb' \}\)/);

const adminStoreLimiter = server.indexOf("const adminStoreMediaUploadLimiter = rateLimit({");
const adminStoreMount = server.indexOf("app.use('/api/admin/store/media', adminStoreMediaUploadLimiter);");
const adminStoreParser = server.indexOf("app.use('/api/admin/store/media', express.raw(");
assert.notEqual(adminStoreLimiter, -1, 'admin store media must have a dedicated upload limiter');
assert.notEqual(adminStoreMount, -1, 'admin store upload limiter must be mounted');
assert.notEqual(adminStoreParser, -1, 'admin store raw parser must remain enabled');
assert.ok(adminStoreLimiter < adminStoreMount && adminStoreMount < adminStoreParser, 'admin store limiter must run before raw body parsing');
assert.match(server.slice(adminStoreLimiter, adminStoreMount), /windowMs:\\s*15\\s*\\*\\s*60\\s*\\*\\s*1000/);
assert.match(server.slice(adminStoreLimiter, adminStoreMount), /limit:\\s*20/);
assert.match(server.slice(adminStoreLimiter, adminStoreMount), /standardHeaders:\\s*true/);
assert.match(server.slice(adminStoreLimiter, adminStoreMount), /legacyHeaders:\\s*false/);

console.log('Registration and admin store upload rate-limit tests passed.');
