'use strict';

const express = require('express');

function createAdminClientProfilesRouter({
  auth, Client, Fanni, Order, Complaint, WalletTransaction, findSubscriptions,
  ClientTopupRequest, StoreOrder, SupportCase, AdminAuditLog, validId, sendBadId
}) {
  const router = express.Router();

  router.get('/account-activity/summary', auth('admin'), async (req, res, next) => {
    try {
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const [clientTotal, fanniTotal, clientApp, clientBrowser, fanniApp, fanniBrowser, clientUnknown, fanniUnknown, clientAppInstalled, fanniAppInstalled, activeFannis, recentClientEvents, clientVersions, fanniVersions] = await Promise.all([
        Client.countDocuments({ archivedAt: null }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null }),
        Client.countDocuments({ archivedAt: null, 'accountActivity.registrationSource': 'app' }),
        Client.countDocuments({ archivedAt: null, 'accountActivity.registrationSource': 'browser' }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null, 'accountActivity.registrationSource': 'app' }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null, 'accountActivity.registrationSource': 'browser' }),
        Client.countDocuments({ archivedAt: null, $or: [{ 'accountActivity.registrationSource': 'unknown' }, { 'accountActivity.registrationSource': { $exists: false } }] }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null, $or: [{ 'accountActivity.registrationSource': 'unknown' }, { 'accountActivity.registrationSource': { $exists: false } }] }),
        Client.countDocuments({ archivedAt: null, 'accountActivity.lastAppVersion': { $exists: true, $nin: ['', null] } }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null, 'accountActivity.lastAppVersion': { $exists: true, $nin: ['', null] } }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null, $or: [{ 'accountActivity.lastActivityAt': { $gte: since } }, { 'stats.lastActiveAt': { $gte: since } }] }),
        Order.find({ createdAt: { $gte: since } }).select('clientAccount clientPhone').lean(),
        Client.aggregate([{ $match: { archivedAt: null, 'accountActivity.lastAppVersion': { $exists: true, $nin: ['', null] } } }, { $group: { _id: '$accountActivity.lastAppVersion', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        Fanni.aggregate([{ $match: { role: 'fanni', archivedAt: null, 'accountActivity.lastAppVersion': { $exists: true, $nin: ['', null] } } }, { $group: { _id: '$accountActivity.lastAppVersion', count: { $sum: 1 } } }, { $sort: { count: -1 } }])
      ]);
      const recentClientIds = recentClientEvents.map(item => String(item.clientAccount || '')).filter(Boolean);
      const recentClientPhones = recentClientEvents.map(item => String(item.clientPhone || '')).filter(Boolean);
      const activeClients = await Client.countDocuments({ archivedAt: null, $or: [
        ...(recentClientIds.length ? [{ _id: { $in: recentClientIds } }] : []),
        ...(recentClientPhones.length ? [{ phone: { $in: recentClientPhones } }] : [])
      ] });
      const versions = new Map();
      for (const item of [...clientVersions, ...fanniVersions]) {
        const version = String(item._id || 'غير معروف');
        versions.set(version, (versions.get(version) || 0) + Number(item.count || 0));
      }
      return res.set('Cache-Control', 'no-store').json({
        totals: { clients: clientTotal, technicians: fanniTotal, accounts: clientTotal + fanniTotal },
        registrationSources: { app: clientApp + fanniApp, browser: clientBrowser + fanniBrowser, unknown: clientUnknown + fanniUnknown, clients: { app: clientApp, browser: clientBrowser, unknown: clientUnknown }, technicians: { app: fanniApp, browser: fanniBrowser, unknown: fanniUnknown } },
        appUsers: { clients: clientAppInstalled, technicians: fanniAppInstalled, total: clientAppInstalled + fanniAppInstalled },
        activeLast30Days: { clients: activeClients, technicians: activeFannis, total: activeClients + activeFannis },
        appVersions: [...versions.entries()].map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count)
      });
    } catch (error) { return next(error); }
  });

  router.get('/clients/account-activity', auth('admin'), async (req, res, next) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 80);
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const filter = { archivedAt: null };
      if (escaped) filter.$and = [{ $or: [{ name: { $regex: escaped, $options: 'i' } }, { phone: { $regex: escaped, $options: 'i' } }] }];
      if (['app', 'browser', 'unknown'].includes(String(req.query.source || ''))) filter['accountActivity.registrationSource'] = String(req.query.source);
      if (String(req.query.version || '').trim()) filter['accountActivity.lastAppVersion'] = String(req.query.version).trim().slice(0, 40);
      if (req.query.activity === 'active') filter['accountActivity.lastActivityAt'] = { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
      if (req.query.activity === 'inactive') filter.$and = [...(filter.$and || []), { $or: [{ 'accountActivity.lastActivityAt': null }, { 'accountActivity.lastActivityAt': { $lt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } }] }];
      const rows = await Client.find(filter).select('name phone createdAt accountActivity devices').lean();
      const ids = rows.map(item => item._id);
      const phones = rows.map(item => item.phone).filter(Boolean);
      const recentOrders = rows.length ? await Order.find({ $or: [
        { clientAccount: { $in: ids } },
        { clientPhone: { $in: phones } }
      ] }).select('clientAccount clientPhone createdAt').sort({ createdAt: -1 }).lean() : [];
      const lastOrderByAccount = new Map();
      for (const order of recentOrders) {
        const key = String(order.clientAccount || order.clientPhone || '');
        if (key && !lastOrderByAccount.has(key)) lastOrderByAccount.set(key, order.createdAt);
      }
      const enriched = rows.map(item => {
        const historicalActivity = item.accountActivity || {};
        const lastKnownActivityAt = historicalActivity.lastActivityAt ||
          lastOrderByAccount.get(String(item._id)) ||
          lastOrderByAccount.get(String(item.phone || '')) || null;
        return { ...item, accountActivity: { ...historicalActivity, lastActivityAt: lastKnownActivityAt },
          activityDataSource: historicalActivity.lastActivityAt ? 'account-activity' : lastKnownActivityAt ? 'historical-order' : 'unavailable' };
      }).sort((a, b) => new Date(b.accountActivity?.lastActivityAt || b.createdAt || 0) - new Date(a.accountActivity?.lastActivityAt || a.createdAt || 0));
      return res.set('Cache-Control', 'no-store').json({ accounts: enriched.map(item => ({ ...item, _id: String(item._id), role: 'client' })), total: enriched.length });
    } catch (error) { return next(error); }
  });

  router.get('/clients/:id/profile', auth('admin'), async (req, res, next) => {
    try {
      if (!validId(req.params.id)) return sendBadId(res);
      const client = await Client.findById(req.params.id)
        .select('-passwordHash -tokenVersion').lean();
      if (!client) return res.status(404).json({ message: 'حساب العميل غير موجود.' });

      const [orders, walletTransactions, subscriptions, topups, storeOrders, supportCases] = await Promise.all([
        Order.find({ $or: [{ clientAccount: client._id }, { clientPhone: client.phone }] })
          .sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        WalletTransaction.find({ client: client._id })
          .sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        findSubscriptions({ client: client._id }, { sort: { createdAt: -1, _id: -1 }, limit: 100 }),
        ClientTopupRequest.find({ client: client._id })
          .sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        StoreOrder.find({ buyerRole: 'client', buyerId: client._id })
          .sort({ createdAt: -1, _id: -1 }).limit(100).lean(),
        SupportCase.find({ ownerRole: 'client', ownerId: client._id })
          .sort({ lastMessageAt: -1, _id: -1 }).limit(100).lean()
      ]);

      const orderNumbers = orders.map(order => order.sn).filter(Boolean);
      const complaints = orderNumbers.length
        ? await Complaint.find({ sn: { $in: orderNumbers } }).sort({ createdAt: -1, _id: -1 }).limit(100).lean()
        : [];
      const auditLogs = await AdminAuditLog.find({
        category: 'clients', target: String(client._id)
      }).sort({ createdAt: -1, _id: -1 }).limit(100).lean();

      return res.set('Cache-Control', 'no-store').json({
        client,
        orders,
        walletTransactions,
        subscriptions,
        topups,
        storeOrders,
        complaints,
        supportCases,
        auditLogs,
        totals: {
          orders: orders.length,
          walletTransactions: walletTransactions.length,
          subscriptions: subscriptions.length,
          topups: topups.length,
          storeOrders: storeOrders.length,
          complaints: complaints.length,
          supportCases: supportCases.length,
          auditLogs: auditLogs.length
        }
      });
    } catch (error) { return next(error); }
  });

  return router;
}

module.exports = createAdminClientProfilesRouter;
