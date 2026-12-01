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
      const [clientTotal, fanniTotal, clientApp, clientBrowser, fanniApp, fanniBrowser, clientUnknown, fanniUnknown, clientAppInstalled, fanniAppInstalled, activeClients, activeFannis, clientVersions, fanniVersions] = await Promise.all([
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
        Client.countDocuments({ archivedAt: null, 'accountActivity.lastActivityAt': { $gte: since } }),
        Fanni.countDocuments({ role: 'fanni', archivedAt: null, 'accountActivity.lastActivityAt': { $gte: since } }),
        Client.aggregate([{ $match: { archivedAt: null, 'accountActivity.lastAppVersion': { $exists: true, $nin: ['', null] } } }, { $group: { _id: '$accountActivity.lastAppVersion', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        Fanni.aggregate([{ $match: { role: 'fanni', archivedAt: null, 'accountActivity.lastAppVersion': { $exists: true, $nin: ['', null] } } }, { $group: { _id: '$accountActivity.lastAppVersion', count: { $sum: 1 } } }, { $sort: { count: -1 } }])
      ]);
      const versions = new Map();
      for (const item of [...clientVersions, ...fanniVersions]) {
        const version = String(item._id || 'غير معروف');
        versions.set(version, (versions.get(version) || 0) + Number(item.count || 0));
      }
      return res.set('Cache-Control', 'no-store').json({
        totals: { clients: clientTotal, technicians: fanniTotal, accounts: clientTotal + fanniTotal },
        registrationSources: { app: clientApp + fanniApp, browser: clientBrowser + fanniBrowser, unknown: clientUnknown + fanniUnknown, clients: { app: clientApp, browser: clientBrowser, unknown: clientUnknown }, technicians: { app: fanniApp, browser: fanniBrowser, unknown: fanniUnknown } },
        appInstalled: { clients: clientAppInstalled, technicians: fanniAppInstalled, total: clientAppInstalled + fanniAppInstalled },
        activeLast30Days: { clients: activeClients, technicians: activeFannis, total: activeClients + activeFannis },
        appVersions: [...versions.entries()].map(([version, count]) => ({ version, count })).sort((a, b) => b.count - a.count)
      });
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
