'use strict';

const express = require('express');
const mongoose = require('mongoose');
const { normalizeStoreCategoryName, buildStoreCategories } = require('../../utils/storeCategories');
const { dismissStoreOrderNotifications } = require('../../utils/notifications');
const { downloadTrustedGoogleThumbnail } = require('../../utils/storeExternalImageMigration');

function createAdminStoreRouter({ auth, Joi, mongoose, Client, Fanni, WalletTransaction, StoreProduct, StoreOrder, AdminConfig, notifyAdmins, createNotification, writeAdminAudit }) {
  const router = express.Router();
  const categorySchema = Joi.object({
    name: Joi.string().trim().min(2).max(80).required(),
    imageUrl: Joi.string().max(1000).allow('').custom((value, helpers) => {
      if (!value || value.startsWith('http://') || value.startsWith('https://')) return value;
      const prefix = '/api/store/media/';
      if (value.startsWith(prefix) && /^[a-f0-9]{24}$/i.test(value.slice(prefix.length))) return value;
      return helpers.error('string.uri');
    }).default(''),
    imageFileId: Joi.string().hex().length(24).allow(null).default(null)
  }).unknown(false);
  const productSchema = Joi.object({
    name: Joi.string().trim().min(2).max(120).required(),
    sourceId: Joi.string().trim().max(120).allow('').default(''),
    imageStatus: Joi.string().trim().max(200).allow('').default(''),
    category: Joi.string().trim().max(80).allow('').default('غير مصنف'),
    description: Joi.string().trim().max(2000).allow('').default(''),
    details: Joi.string().trim().max(5000).allow('').default(''),
    price: Joi.number().min(0).max(100000000).required(),
    originalPrice: Joi.number().min(0).max(100000000).allow(null).default(null),
    offerText: Joi.string().trim().max(200).allow('').default(''),
    type: Joi.string().valid('product', 'subscription').default('product'),
    subscriptionDuration: Joi.string().trim().max(60).allow('').default(''),
    imageUrl: Joi.string().max(1000).allow('').custom((value, helpers) => { if (!value || /^https?:\/\//i.test(value) || /^\/api\/store\/media\/[a-f0-9]{24}$/i.test(value)) return value; return helpers.error('string.uri'); }).default(''),
    imageFileId: Joi.string().hex().length(24).allow(null).default(null),
    isActive: Joi.boolean().default(true),
    isAdvertised: Joi.boolean().default(false),
    adAudience: Joi.string().valid('both', 'client', 'fanni').default('both'),
    adPriority: Joi.number().integer().min(0).max(100).default(0),
    adExpiresAt: Joi.date().iso().allow(null).default(null),
    stock: Joi.number().integer().min(0).allow(null).default(null)
  }).unknown(false);
  async function hasValidImageReference(value) {
    const imageUrl = String(value.imageUrl || '');
    const mediaPrefix = '/api/store/media/';
    const pathId = imageUrl.startsWith(mediaPrefix) ? imageUrl.slice(mediaPrefix.length) : '';
    const internalPath = /^[a-f0-9]{24}$/i.test(pathId) ? pathId : null;
    if (!value.imageFileId) return !imageUrl.startsWith(mediaPrefix);
    if (!internalPath || internalPath.toLowerCase() !== String(value.imageFileId).toLowerCase()) return false;
    if (!mongoose.connection.db) return false;
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
    const files = await bucket.find({
      _id: new mongoose.Types.ObjectId(value.imageFileId),
      'metadata.purpose': 'store-product'
    }).limit(1).toArray();
    return files.length === 1;
  }


  async function hasValidCategoryImageReference(value) {
    const imageUrl = String(value.imageUrl || '');
    const mediaPrefix = '/api/store/media/';
    const pathId = imageUrl.startsWith(mediaPrefix) ? imageUrl.slice(mediaPrefix.length) : '';
    const internalPath = /^[a-f0-9]{24}$/i.test(pathId) ? pathId : null;
    if (!value.imageFileId) return !imageUrl.startsWith(mediaPrefix);
    if (!internalPath || internalPath.toLowerCase() !== String(value.imageFileId).toLowerCase()) return false;
    if (!mongoose.connection.db) return false;
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
    const files = await bucket.find({
      _id: new mongoose.Types.ObjectId(value.imageFileId),
      'metadata.purpose': 'store-category'
    }).limit(1).toArray();
    return files.length === 1;
  }

  const statusSchema = Joi.object({
    status: Joi.string().valid('تم التواصل', 'قيد التجهيز', 'مكتمل', 'مرفوض', 'ملغي').required(),
    adminNote: Joi.string().trim().max(1000).allow('').default(''),
    paymentMethod: Joi.string().valid('غير محدد', 'محفظة العميل', 'محفظة الفني', 'عند الاستلام', 'تحويل').optional()
  }).unknown(false);

  // Dry-run inventory: reads saved URLs only; performs no network requests or writes.
  router.get('/store/migrate-external-images/dry-run', auth('admin'), async (req, res, next) => {
    try {
      const [products, config] = await Promise.all([
        StoreProduct.find({ imageUrl: { $regex: /^https?:\/\//i }, $or: [{ imageFileId: null }, { imageFileId: { $exists: false } }] }).select('_id name imageUrl isAdvertised').lean(),
        AdminConfig.findOne({ key: 'main' }).select('storeCategories').lean()
      ]);
      const migrationUtils = require('../../utils/storeExternalImageMigration');
      const externalProducts = products.filter(product => migrationUtils.getExternalImageHost(product.imageUrl));
      const domains = new Map();
      const add = (url, kind) => {
        const host = migrationUtils.getExternalImageHost(url);
        if (!host) return;
        if (!domains.has(host)) domains.set(host, { host, products: 0, advertisements: 0, categories: 0, total: 0 });
        const row = domains.get(host);
        row[kind] += 1;
        row.total += 1;
      };
      externalProducts.forEach(product => {
        add(product.imageUrl, 'products');
        if (product.isAdvertised) add(product.imageUrl, 'advertisements');
      });
      (Array.isArray(config?.storeCategories) ? config.storeCategories : []).forEach(category => {
        if (!category?.imageFileId) add(category?.imageUrl, 'categories');
      });
      const sorted = Array.from(domains.values()).sort((a, b) => b.total - a.total || a.host.localeCompare(b.host));
      return res.set('Cache-Control', 'no-store').json({
        dryRun: true,
        message: 'فحص فقط؛ لم يتم تنزيل أو تعديل أي صورة.',
        totals: {
          products: externalProducts.length,
          advertisements: externalProducts.filter(product => product.isAdvertised).length,
          categories: (Array.isArray(config?.storeCategories) ? config.storeCategories : []).filter(category => !category?.imageFileId && migrationUtils.getExternalImageHost(category?.imageUrl)).length
        },
        domains: sorted
      });
    } catch (error) { return next(error); }
  });

  // Manual migration. Only explicitly approved hosts can be downloaded; allowlist remains empty until reviewed.
  router.post('/store/migrate-external-images', auth('admin'), async (req, res, next) => {
    const runToken = new mongoose.Types.ObjectId().toString();
    const approvedHosts = [];
    const migrationUtils = require('../../utils/storeExternalImageMigration');
    try {
      if (!mongoose.connection.db) return res.status(503).json({ message: 'قاعدة البيانات غير متاحة حاليًا.' });
      if (!approvedHosts.length) return res.status(409).json({ message: 'لم يتم اعتماد أي نطاق بعد. نفّذ Dry Run وراجع قائمة النطاقات أولًا.' });
      await AdminConfig.updateOne({ key: 'main' }, { $setOnInsert: { key: 'main' } }, { upsert: true });
      const previous = await AdminConfig.findOne({ key: 'main' }).select('storeExternalImageMigration storeCategories').lean();
      if (previous?.storeExternalImageMigration?.status === 'running') {
        return res.status(409).json({ message: 'عملية ترحيل صور المتجر قيد التنفيذ بالفعل.', migration: previous.storeExternalImageMigration });
      }
      const lock = await AdminConfig.findOneAndUpdate(
        { key: 'main', 'storeExternalImageMigration.status': { $ne: 'running' } },
        { $set: { storeExternalImageMigration: { status: 'running', runToken, startedAt: new Date(), startedBy: String(req.user?._id || '') } } },
        { new: true }
      );
      if (!lock || lock.storeExternalImageMigration?.runToken !== runToken) return res.status(409).json({ message: 'تعذر حجز عملية الترحيل؛ حاول مرة أخرى.' });

      const priorReport = previous?.storeExternalImageMigration?.report || null;
      const retryIds = priorReport && Array.isArray(priorReport.failed) ? priorReport.failed : null;
      const productQuery = {
        imageUrl: { $regex: /^https?:\/\//i },
        $or: [{ imageFileId: null }, { imageFileId: { $exists: false } }]
      };
      if (retryIds) {
        const productIds = retryIds.filter(item => item.kind === 'product' || item.kind === 'advertisement').map(item => item.id).filter(Boolean);
        productQuery._id = { $in: productIds.map(id => new mongoose.Types.ObjectId(id)) };
      }
      const rawProducts = await StoreProduct.find(productQuery).select('_id name imageUrl isAdvertised').lean();
      const products = rawProducts.filter(product => approvedHosts.includes(migrationUtils.getExternalImageHost(product.imageUrl)));
      const unapprovedProductCount = rawProducts.length - products.length;
      const config = await AdminConfig.findOne({ key: 'main' });
      const categories = Array.isArray(config?.storeCategories) ? config.storeCategories : [];
      const categoryFailures = retryIds ? retryIds.filter(item => item.kind === 'category').map(item => item.name) : null;
      const externalCategories = categories.filter(category => !category.imageFileId && migrationUtils.getExternalImageHost(category.imageUrl));
      const categoryCandidates = externalCategories.filter(category =>
        approvedHosts.includes(migrationUtils.getExternalImageHost(category.imageUrl)) &&
        (!categoryFailures || categoryFailures.includes(String(category.name)))
      );
      const report = {
        retryOnlyFailed: Boolean(retryIds),
        productsFound: products.length,
        advertisementsFound: products.filter(product => product.isAdvertised).length,
        categoriesFound: categoryCandidates.length,
        unapprovedImagesSkipped: unapprovedProductCount + externalCategories.length - categoryCandidates.length,
        productsTransferred: 0,
        advertisementsCovered: 0,
        categoriesTransferred: 0,
        failed: [],
        skipped: []
      };
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
      const saveImage = async (url, filename, purpose) => {
        const host = migrationUtils.getExternalImageHost(url);
        if (!host || !approvedHosts.includes(host)) throw new Error('النطاق غير معتمد: ' + (host || 'رابط غير صالح'));
        const downloaded = await migrationUtils.downloadAllowedStoreImage(url, approvedHosts);
        const extension = downloaded.contentType === 'image/jpeg' ? '.jpg' : downloaded.contentType === 'image/png' ? '.png' : '.webp';
        const upload = bucket.openUploadStream(filename + extension, {
          contentType: downloaded.contentType,
          metadata: { purpose, contentType: downloaded.contentType, uploadedBy: String(req.user?._id || ''), migration: 'manual-external-store-images', sourceHost: host, createdAt: new Date() }
        });
        await new Promise((resolve, reject) => {
          upload.once('finish', resolve);
          upload.once('error', reject);
          upload.end(downloaded.buffer);
        });
        return upload.id;
      };

      for (const product of products) {
        let uploadedId = null;
        try {
          uploadedId = await saveImage(product.imageUrl, 'store-product-migrated-' + String(product._id), 'store-product');
          const updated = await StoreProduct.updateOne(
            { _id: product._id, imageUrl: product.imageUrl, $or: [{ imageFileId: null }, { imageFileId: { $exists: false } }] },
            { $set: { imageFileId: uploadedId, imageUrl: '/api/store/media/' + String(uploadedId) } }
          );
          if (updated.modifiedCount !== 1) {
            await bucket.delete(uploadedId).catch(() => {});
            report.skipped.push({ kind: 'product', id: String(product._id), name: product.name, reason: 'تغير سجل المنتج أثناء الترحيل؛ لم يتم استبدال صورته.' });
            continue;
          }
          report.productsTransferred += 1;
          if (product.isAdvertised) report.advertisementsCovered += 1;
        } catch (error) {
          if (uploadedId) await bucket.delete(uploadedId).catch(() => {});
          report.failed.push({ kind: product.isAdvertised ? 'advertisement' : 'product', id: String(product._id), name: product.name, reason: String(error.message || 'فشل غير معروف').slice(0, 300) });
        }
      }

      for (const category of categoryCandidates) {
        let uploadedId = null;
        try {
          uploadedId = await saveImage(category.imageUrl, 'store-category-migrated-' + Buffer.from(String(category.name)).toString('hex').slice(0, 48), 'store-category');
          const currentConfig = await AdminConfig.findOne({ key: 'main' });
          const currentCategories = Array.isArray(currentConfig?.storeCategories) ? currentConfig.storeCategories : [];
          const target = currentCategories.find(item => normalizeStoreCategoryName(item?.name) === normalizeStoreCategoryName(category.name));
          if (!target || String(target.imageUrl || '') !== String(category.imageUrl || '') || target.imageFileId) {
            await bucket.delete(uploadedId).catch(() => {});
            report.skipped.push({ kind: 'category', name: category.name, reason: 'تغير سجل القسم أثناء الترحيل؛ لم يتم استبدال صورته.' });
            continue;
          }
          target.imageFileId = uploadedId;
          target.imageUrl = '/api/store/media/' + String(uploadedId);
          target.updatedAt = new Date();
          currentConfig.markModified('storeCategories');
          await currentConfig.save();
          report.categoriesTransferred += 1;
        } catch (error) {
          if (uploadedId) await bucket.delete(uploadedId).catch(() => {});
          report.failed.push({ kind: 'category', name: category.name, reason: String(error.message || 'فشل غير معروف').slice(0, 300) });
        }
      }

      const completedAt = new Date();
      const migration = {
        status: 'completed', runToken, startedAt: lock.storeExternalImageMigration.startedAt,
        completedAt, startedBy: String(req.user?._id || ''), approvedHosts, report
      };
      await AdminConfig.updateOne({ key: 'main', 'storeExternalImageMigration.runToken': runToken }, { $set: { storeExternalImageMigration: migration } });
      await writeAdminAudit(req, 'ترحيل يدوي لصور منتجات وإعلانات وأقسام المتجر', 'store', 'external-image-migration', JSON.stringify(report));
      return res.set('Cache-Control', 'no-store').json({ message: 'انتهى ترحيل الصور.', migration });
    } catch (error) {
      await AdminConfig.updateOne(
        { key: 'main', 'storeExternalImageMigration.runToken': runToken },
        { $set: { 'storeExternalImageMigration.status': 'interrupted', 'storeExternalImageMigration.error': String(error.message || 'فشل غير معروف').slice(0, 500), 'storeExternalImageMigration.interruptedAt': new Date() } }
      ).catch(() => {});
      return next(error);
    }
  });

  router.get('/store/migrate-external-images/report', auth('admin'), async (req, res, next) => {
    try {
      const config = await AdminConfig.findOne({ key: 'main' }).select('storeExternalImageMigration').lean();
      return res.set('Cache-Control', 'no-store').json({ migration: config?.storeExternalImageMigration || null });
    } catch (error) { return next(error); }
  });

  router.post('/store/media', auth('admin'), async (req, res, next) => {
    try {
      const buffer = Buffer.isBuffer(req.body) ? req.body : null;
      const contentType = String(req.headers['content-type'] || '').split(';')[0].toLowerCase();
      const signatures = {
        'image/jpeg': value => value.length >= 3 && value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff,
        'image/png': value => value.length >= 8 && value.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
        'image/webp': value => value.length >= 12 && value.toString('ascii', 0, 4) === 'RIFF' && value.toString('ascii', 8, 12) === 'WEBP'
      };
      if (!buffer || !buffer.length || buffer.length > 5 * 1024 * 1024 || !signatures[contentType] || !signatures[contentType](buffer)) {
        return res.status(400).json({ message: 'ارفع صورة JPG أو PNG أو WebP سليمة، وبحجم لا يتجاوز 5 ميجابايت.' });
      }
      if (!mongoose.connection.db) return res.status(503).json({ message: 'قاعدة البيانات غير متاحة حاليًا.' });
      const isCategoryImage = String(req.query.purpose || '') === 'category';
      const purpose = isCategoryImage ? 'store-category' : 'store-product';
      if (req.query.purpose && !['category', 'product'].includes(String(req.query.purpose))) {
        return res.status(400).json({ message: 'نوع الصورة غير صالح.' });
      }
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
      const extension = contentType === 'image/jpeg' ? '.jpg' : contentType === 'image/png' ? '.png' : '.webp';
      const upload = bucket.openUploadStream((isCategoryImage ? 'store-category-' : 'store-product-') + Date.now() + extension, {
        contentType,
        metadata: { purpose, contentType, uploadedBy: String(req.user?._id || ''), createdAt: new Date() }
      });
      const completed = new Promise((resolve, reject) => {
        upload.once('finish', resolve);
        upload.once('error', reject);
      });
      upload.end(buffer);
      await completed;
      const imageFileId = String(upload.id);
      await writeAdminAudit(req, isCategoryImage ? 'رفع صورة قسم متجر إلى MongoDB' : 'رفع صورة منتج إلى MongoDB', isCategoryImage ? 'store-category-media' : 'store-media', imageFileId, contentType + ' ' + buffer.length + ' bytes');
      return res.status(201).json({ imageFileId, imageUrl: '/api/store/media/' + imageFileId, size: buffer.length, contentType });
    } catch (error) { return next(error); }
  });


  router.get('/store/ad-settings', auth('admin'), async (req, res, next) => {
    try {
      const config = await AdminConfig.findOne({ key: 'main' }).select('storeAdRotationSeconds').lean();
      const configuredSeconds = Number(config?.storeAdRotationSeconds);
      const rotationSeconds = Number.isInteger(configuredSeconds) && configuredSeconds >= 5 && configuredSeconds <= 60 ? configuredSeconds : 5;
      return res.set('Cache-Control', 'no-store').json({ rotationSeconds });
    } catch (error) { return next(error); }
  });
  router.put('/store/ad-settings', auth('admin'), async (req, res, next) => {
    try {
      const checked = Joi.object({ rotationSeconds: Joi.number().integer().valid(5, 10, 15, 20, 30, 45, 60).required() }).required().validate(req.body || {}, { abortEarly: false, stripUnknown: true });
      if (checked.error) return res.status(400).json({ message: 'اختار مدة عرض من 5 إلى 60 ثانية.' });
      const config = await AdminConfig.findOneAndUpdate({ key: 'main' }, { $set: { storeAdRotationSeconds: checked.value.rotationSeconds } }, { new: true, upsert: true, setDefaultsOnInsert: true });
      await writeAdminAudit(req, 'تعديل مدة عرض إعلان المتجر', 'store', 'ad-rotation', String(checked.value.rotationSeconds) + ' ثانية');
      return res.set('Cache-Control', 'no-store').json({ message: 'تم حفظ مدة عرض الإعلان.', rotationSeconds: Number(config.storeAdRotationSeconds) || checked.value.rotationSeconds });
    } catch (error) { return next(error); }
  });

  router.put('/store/categories/:name', auth('admin'), async (req, res, next) => {
    try {
      const oldName = normalizeStoreCategoryName(req.params.name);
      const checked = categorySchema.validate(req.body || {}, { abortEarly: false });
      if (!oldName || checked.error) return res.status(400).json({ message: 'راجع اسم القسم والصورة.' });
      if (!await hasValidCategoryImageReference(checked.value)) return res.status(400).json({ message: 'مرجع صورة القسم غير صالح أو الصورة غير موجودة في MongoDB.' });
      const newName = normalizeStoreCategoryName(checked.value.name);
      const config = await AdminConfig.findOne({ key: 'main' });
      const configured = Array.isArray(config?.storeCategories) ? config.storeCategories : [];
      const existingIndex = configured.findIndex(item => normalizeStoreCategoryName(item?.name) === oldName);
      // Product category values created by older versions may contain repeated or surrounding
      // whitespace. Match the normalized display name instead of requiring a byte-for-byte DB match.
      const categoryPattern = value => {
        const escapedName = normalizeStoreCategoryName(value).split('').map(char => '.^$*+?()[]{}|\\'.includes(char) ? '\\' + char : char).join('');
        return new RegExp('^' + escapedName.replace(/\s+/g, '\\s+') + '$');
      };
      const matchingProducts = await StoreProduct.find({ category: categoryPattern(oldName) }).select('_id').lean();
      if (!matchingProducts.length && existingIndex < 0) return res.status(404).json({ message: 'القسم غير موجود.' });
      if (newName !== oldName) {
        const productCollision = await StoreProduct.exists({ category: categoryPattern(newName) });
        const categoryCollision = configured.some((item, index) => index !== existingIndex && normalizeStoreCategoryName(item?.name) === newName);
        if (productCollision || categoryCollision) return res.status(409).json({ message: 'يوجد قسم آخر بهذا الاسم بالفعل.' });
        if (matchingProducts.length) {
          await StoreProduct.updateMany({ _id: { $in: matchingProducts.map(product => product._id) } }, { $set: { category: newName } });
        }
      }
      const nextCategories = configured.map(item => typeof item?.toObject === 'function' ? item.toObject() : { ...item });
      const previousImageFileId = existingIndex >= 0 ? nextCategories[existingIndex].imageFileId : null;
      const entry = {
        name: newName,
        imageUrl: checked.value.imageUrl || '',
        imageFileId: checked.value.imageFileId ? new mongoose.Types.ObjectId(checked.value.imageFileId) : null,
        createdAt: existingIndex >= 0 ? nextCategories[existingIndex].createdAt || new Date() : new Date(),
        updatedAt: new Date()
      };
      if (existingIndex >= 0) nextCategories[existingIndex] = entry;
      else nextCategories.push(entry);
      const savedConfig = config || new AdminConfig({ key: 'main' });
      savedConfig.storeCategories = nextCategories;
      await savedConfig.save();
      if (previousImageFileId && String(previousImageFileId) !== String(entry.imageFileId || '') && mongoose.connection.db) {
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
        await bucket.delete(new mongoose.Types.ObjectId(previousImageFileId)).catch(() => {});
      }
      await writeAdminAudit(req, newName === oldName ? 'تعديل إعدادات قسم المتجر' : 'إعادة تسمية قسم المتجر', 'store-categories', oldName, newName + (entry.imageUrl ? '؛ صورة مخصصة' : '؛ صورة تلقائية من المنتجات'));
      return res.set('Cache-Control', 'no-store').json({ message: 'تم حفظ إعدادات القسم.', category: { name: newName, imageUrl: entry.imageUrl, imageFileId: entry.imageFileId ? String(entry.imageFileId) : null } });
    } catch (error) { return next(error); }
  });

  router.delete('/store/categories/:name', auth('admin'), async (req, res, next) => {
    try {
      const name = normalizeStoreCategoryName(req.params.name);
      if (!name) return res.status(400).json({ message: 'اسم القسم غير صالح.' });
      if (name === 'غير مصنف') return res.status(400).json({ message: 'لا يمكن حذف القسم الافتراضي الافتراضي.' });
      const config = await AdminConfig.findOne({ key: 'main' });
      const configured = Array.isArray(config?.storeCategories) ? config.storeCategories : [];
      const existing = configured.find(item => normalizeStoreCategoryName(item?.name) === name);
      const productCount = await StoreProduct.countDocuments({ category: name });
      if (!existing && !productCount) return res.status(404).json({ message: 'القسم غير موجود.' });
      if (productCount) await StoreProduct.updateMany({ category: name }, { $set: { category: 'غير مصنف' } });
      if (config) {
        config.storeCategories = configured.filter(item => normalizeStoreCategoryName(item?.name) !== name);
        await config.save();
      }
      if (existing?.imageFileId && mongoose.connection.db) {
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
        await bucket.delete(new mongoose.Types.ObjectId(existing.imageFileId)).catch(() => {});
      }
      await writeAdminAudit(req, 'حذف قسم من المتجر', 'store-categories', name, 'productsMovedTo=عام; productCount=' + productCount);
      return res.set('Cache-Control', 'no-store').json({ message: productCount ? 'تم حذف القسم ونقل منتجاته إلى القسم الافتراضي.' : 'تم حذف القسم.' , movedProducts: productCount });
    } catch (error) { return next(error); }
  });

  router.get('/store/products', auth('admin'), async (req, res, next) => {
    try {
      const [products, config] = await Promise.all([
        StoreProduct.find({}).sort({ createdAt: -1 }).limit(500).lean(),
        AdminConfig.findOne({ key: 'main' }).select('storeCategories').lean()
      ]);
      const categories = buildStoreCategories(products, config?.storeCategories, { includeEmpty: true });
      return res.set('Cache-Control', 'no-store').json({ products, categories });
    } catch (error) { return next(error); }
  });
  router.post('/store/products/import', auth('admin'), async (req, res, next) => {
    try {
      const rows = Array.isArray(req.body?.products) ? req.body.products : [];
      if (!rows.length || rows.length > 500) {
        return res.status(400).json({ message: 'ارفع من 1 إلى 500 منتج في الدفعة الواحدة.' });
      }
      const validRows = [];
      const errors = [];
      const duplicates = [];
      const seen = new Set();
      const normalizeKey = value => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ar');
      const productKey = value => normalizeKey(value.name) + '::' + normalizeKey(value.category || 'غير مصنف');

      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index] || {};
        const rowNumber = Number.isInteger(Number(row.rowNumber)) && Number(row.rowNumber) > 0 ? Number(row.rowNumber) : index + 2;
        const source = row.product && typeof row.product === 'object' && !Array.isArray(row.product) ? row.product : row;
        const checked = productSchema.validate(source, { abortEarly: false, convert: true });
        if (checked.error) {
          errors.push({ rowNumber, name: String(source.name || '').slice(0, 120), message: checked.error.details.map(detail => detail.message).join('؛ ') });
          continue;
        }
        if (!await hasValidImageReference(checked.value)) {
          errors.push({ rowNumber, name: checked.value.name, message: 'رابط صورة المنتج أو مرجع الصورة غير صالح.' });
          continue;
        }
        const key = productKey(checked.value);
        if (seen.has(key)) {
          duplicates.push({ rowNumber, name: checked.value.name, message: 'المنتج مكرر داخل ملف الاستيراد بنفس الاسم والقسم.' });
          continue;
        }
        seen.add(key);
        validRows.push({ rowNumber, product: checked.value, key });
      }

      if (validRows.length) {
        const existing = await StoreProduct.find({
          $or: validRows.map(item => ({ name: item.product.name, category: item.product.category || 'غير مصنف' }))
        }).select('name category').lean();
        const existingKeys = new Set(existing.map(productKey));
        const toInsert = [];
        for (const item of validRows) {
          if (existingKeys.has(item.key)) {
            duplicates.push({ rowNumber: item.rowNumber, name: item.product.name, message: 'المنتج موجود بالفعل بنفس الاسم والقسم؛ تم تخطيه لمنع التكرار.' });
          } else {
            toInsert.push(item.product);
            existingKeys.add(item.key);
          }
        }
        const inserted = toInsert.length ? await StoreProduct.insertMany(toInsert, { ordered: false }) : [];
        if (inserted.length) {
          const config = await AdminConfig.findOne({ key: 'main' }) || new AdminConfig({ key: 'main' });
          const configuredCategories = Array.isArray(config.storeCategories) ? config.storeCategories : [];
          const categoryNames = new Map(configuredCategories
            .map(item => [normalizeStoreCategoryName(item?.name).toLocaleLowerCase('ar'), normalizeStoreCategoryName(item?.name)])
            .filter(([key, name]) => key && name));
          const createdAt = new Date();
          for (const product of inserted) {
            const categoryName = normalizeStoreCategoryName(product.category) || 'غير مصنف';
            const categoryKey = categoryName.toLocaleLowerCase('ar');
            if (!categoryNames.has(categoryKey)) {
              configuredCategories.push({ name: categoryName, imageUrl: '', imageFileId: null, createdAt, updatedAt: createdAt });
              categoryNames.set(categoryKey, categoryName);
            }
          }
          config.storeCategories = configuredCategories;
          await config.save();
          await writeAdminAudit(req, 'استيراد منتجات المتجر من ملف CSV', 'store-import', 'bulk', 'imported=' + inserted.length + '; categories=' + categoryNames.size + '; duplicates=' + duplicates.length + '; errors=' + errors.length);
        }
        return res.set('Cache-Control', 'no-store').status(inserted.length ? 201 : 200).json({
          message: 'انتهى استيراد ملف المنتجات.',
          importedCount: inserted.length,
          duplicateCount: duplicates.length,
          errorCount: errors.length,
          errors,
          duplicates
        });
      }

      return res.set('Cache-Control', 'no-store').json({
        message: 'لم تتم إضافة منتجات. راجع الصفوف المكررة أو التي تحتوي على أخطاء.',
        importedCount: 0,
        duplicateCount: duplicates.length,
        errorCount: errors.length,
        errors,
        duplicates
      });
    } catch (error) { return next(error); }
  });

  router.post('/store/products', auth('admin'), async (req, res, next) => {
    try {
      const checked = productSchema.validate(req.body || {}, { abortEarly: false });
      if (checked.error) return res.status(400).json({ message: 'راجع اسم المنتج والسعر وباقي البيانات.' });
      if (!await hasValidImageReference(checked.value)) return res.status(400).json({ message: 'مرجع صورة المنتج غير صالح أو الصورة غير موجودة في MongoDB.' });
      const product = await StoreProduct.create(checked.value);
      await writeAdminAudit(req, 'إضافة منتج للمتجر', 'store', String(product._id), product.name);
      return res.status(201).json({ message: 'تمت إضافة المنتج للمتجر.', product });
    } catch (error) { return next(error); }
  });
  router.put('/store/products/:id', auth('admin'), async (req, res, next) => {
    try {
      if (!/^[a-f0-9]{24}$/i.test(String(req.params.id))) return res.status(400).json({ message: 'معرّف المنتج غير صالح.' });
      const checked = productSchema.validate(req.body || {}, { abortEarly: false });
      if (checked.error) return res.status(400).json({ message: 'راجع بيانات المنتج.' });
      if (!await hasValidImageReference(checked.value)) return res.status(400).json({ message: 'مرجع صورة المنتج غير صالح أو الصورة غير موجودة في MongoDB.' });
      const product = await StoreProduct.findByIdAndUpdate(req.params.id, { $set: checked.value }, { new: true, runValidators: true });
      if (!product) return res.status(404).json({ message: 'المنتج غير موجود.' });
      await writeAdminAudit(req, 'تعديل منتج المتجر', 'store', String(product._id), product.name);
      return res.json({ message: 'تم تحديث المنتج.', product });
    } catch (error) { return next(error); }
  });
  router.delete('/store/products/:id', auth('admin'), async (req, res, next) => {
    try {
      if (!/^[a-f0-9]{24}$/i.test(String(req.params.id))) return res.status(400).json({ message: 'معرّف المنتج غير صالح.' });
      const product = await StoreProduct.findById(req.params.id);
      if (!product) return res.status(404).json({ message: 'المنتج غير موجود.' });
      await StoreProduct.deleteOne({ _id: product._id });
      // Remove the product's private GridFS image only when no other product references it.
      // External image URLs are owned by their remote host and cannot be deleted here.
      if (product.imageFileId && mongoose.connection.db) {
        const sharedImage = await StoreProduct.exists({ _id: { $ne: product._id }, imageFileId: product.imageFileId });
        if (!sharedImage) {
          const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
          const fileId = product.imageFileId instanceof mongoose.Types.ObjectId ? product.imageFileId : new mongoose.Types.ObjectId(String(product.imageFileId));
          const file = await bucket.find({ _id: fileId, 'metadata.purpose': 'store-product' }).limit(1).toArray();
          if (file.length) await bucket.delete(fileId);
        }
      }
      await writeAdminAudit(req, 'حذف منتج من المتجر نهائيًا', 'store', String(product._id), product.name);
      return res.json({ message: 'تم حذف المنتج نهائيًا.' });
    } catch (error) { return next(error); }
  });
  router.get('/store/orders/count', auth('admin'), async (req, res, next) => {
    try {
      const pendingCount = await StoreOrder.countDocuments({ status: 'جديد' });
      return res.set('Cache-Control', 'no-store').json({ pendingCount });
    } catch (error) { return next(error); }
  });
  router.get('/store/orders', auth('admin'), async (req, res, next) => {
    try {
      const orders = await StoreOrder.find({}).sort({ createdAt: -1 }).limit(500).lean();
      return res.set('Cache-Control', 'no-store').json({ orders });
    } catch (error) { return next(error); }
  });
  router.patch('/store/orders/:id', auth('admin'), async (req, res, next) => {
    let session = null;
    try {
      if (!/^[a-f0-9]{24}$/i.test(String(req.params.id))) return res.status(400).json({ message: 'معرّف المعاملة غير صالح.' });
      const checked = statusSchema.validate(req.body || {}, { abortEarly: false });
      if (checked.error) return res.status(400).json({ message: 'حالة المعاملة أو طريقة الدفع غير صالحة.' });
      session = await mongoose.startSession();
      session.startTransaction();
      const order = await StoreOrder.findById(req.params.id).session(session);
      if (!order) {
        await session.abortTransaction();
        return res.status(404).json({ message: 'المعاملة غير موجودة.' });
      }
      var allowedNext={ 'جديد':['تم التواصل','قيد التجهيز','مرفوض','ملغي'], 'تم التواصل':['قيد التجهيز','مرفوض','ملغي'], 'قيد التجهيز':['مكتمل','مرفوض','ملغي'], 'مكتمل':[], 'مرفوض':[], 'ملغي':[] };
      if(!(allowedNext[order.status]||[]).includes(checked.value.status) && checked.value.status!==order.status){await session.abortTransaction();return res.status(409).json({message:'الانتقال من '+order.status+' إلى '+checked.value.status+' غير مسموح.'});}
      if(order.paymentStatus==='مدفوع' && checked.value.paymentMethod!==undefined && checked.value.paymentMethod!==order.paymentMethod){await session.abortTransaction();return res.status(409).json({message:'طريقة الدفع لا تتغير بعد الدفع، لازم مراجعة قبل التغيير.'});}
      if (['ملغي', 'مرفوض'].includes(order.status) && !['ملغي', 'مرفوض'].includes(checked.value.status)) {
        await session.abortTransaction();
        return res.status(409).json({ message: 'الطلب الملغي لا يمكن إعادة فتحه؛ سجّل طلبًا جديدًا عند الحاجة.' });
      }
      const isFirstCancellation = ['ملغي', 'مرفوض'].includes(checked.value.status) && !['ملغي', 'مرفوض'].includes(order.status);
      let refundAmount = 0;
      if (isFirstCancellation) {
        if (order.stockReserved) {
          if (Array.isArray(order.items) && order.items.length) {
            for (const item of order.items) {
              if (item.stockReserved) {
                await StoreProduct.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } }, { session });
                item.stockReserved = false;
              }
            }
          } else if (order.product) {
            await StoreProduct.updateOne({ _id: order.product }, { $inc: { stock: order.quantity } }, { session });
          }
          order.stockReserved = false;
        }
        const walletPayment = order.paymentStatus === 'مدفوع' && (
          order.walletCharged === true ||
          (order.walletCharged === undefined && (
            (order.buyerRole === 'client' && order.paymentMethod === 'محفظة العميل') ||
            (order.buyerRole === 'fanni' && order.paymentMethod === 'محفظة الفني')
          ))
        );
        if (walletPayment) {
          refundAmount = Math.max(0, Number(order.total) || 0);
          if (refundAmount > 0) {
            const BuyerModel = order.buyerRole === 'client' ? Client : Fanni;
            const buyer = await BuyerModel.findById(order.buyerId).session(session);
            if (!buyer) throw new Error('تعذر العثور على صاحب المحفظة لاسترداد المبلغ.');
            const balanceBefore = Number(buyer.walletBalance || 0);
            buyer.walletBalance = balanceBefore + refundAmount;
            await buyer.save({ session });
            const refundTransaction = new WalletTransaction({
              ...(order.buyerRole === 'client'
                ? { client: order.buyerId, type: 'client_refund' }
                : { fanni: order.buyerId, type: 'refund' }),
              amount: refundAmount,
              balanceBefore,
              balanceAfter: Number(buyer.walletBalance),
              description: 'استرداد قيمة طلب متجر ملغي رقم ' + String(order._id),
              idempotencyKey: 'store-order-refund:' + String(order._id)
            });
            await refundTransaction.save({ session });
            order.refundTransactionNumber = refundTransaction.transactionNumber;
            order.paymentStatus = 'مسترد';
          }
        }
      }
      var oldStatus=order.status;var oldPayment=order.paymentMethod;
      order.status = checked.value.status;
      order.adminNote = checked.value.adminNote;
      if (checked.value.paymentMethod !== undefined) order.paymentMethod = checked.value.paymentMethod;
      order.statusHistory.push({ status: order.status, note: order.adminNote, by: req.user?.name || 'الإدارة', at: new Date() });
      await order.save({ session });
      await session.commitTransaction();
      await writeAdminAudit(req, 'تحديث حالة طلب متجر: '+oldStatus+' -> '+order.status+' | الدفع: '+oldPayment+' -> '+order.paymentMethod, 'store-orders', String(order._id), order.status);
      if (['مكتمل', 'مرفوض', 'ملغي'].includes(order.status)) {
        // The original admin alert is keyed by order ID. Retire it only when
        // that exact order reaches a terminal state; other orders stay visible.
        await dismissStoreOrderNotifications(order._id, order)
          .catch(error => console.error('Could not retire terminal store-order notification:', error.message));
      }
      const refundMessage = refundAmount > 0
        ? ' وتم استرداد مبلغ ' + refundAmount.toLocaleString('ar-EG') + ' جنيه إلى محفظتك.'
        : '';
      await createNotification({
        recipientRole: order.buyerRole, recipientId: order.buyerId,
        type: refundAmount > 0 ? (order.buyerRole === 'client' ? 'client_wallet_credit' : 'wallet_credit') : 'store_order_update',
        title: refundAmount > 0 ? (order.status === 'مرفوض' ? 'تم رفض الطلب واسترداد المبلغ' : 'تم إلغاء الطلب واسترداد المبلغ') : 'تحديث طلب المتجر',
        message: 'طلب ' + order.productName + ': ' + order.status + '، الدفع: ' + order.paymentMethod + refundMessage + (order.adminNote ? ' — ' + order.adminNote : ''),
        link: order.buyerRole === 'client' ? '/client?tab=store' : '/fanni?tab=store',
        dedupeKey: 'store-order-status:' + String(order._id),
        refreshExisting: true,
        relatedEntityType: 'store_order',
        relatedEntityId: order._id
      });
      return res.json({ message: refundAmount > 0 ? 'تم إلغاء الطلب واسترداد المبلغ إلى المحفظة وإرسال الإشعار.' : 'تم تحديث حالة الطلب وإرسال إشعار لصاحبه.', order, refundedAmount: refundAmount });
    } catch (error) {
      if (session?.inTransaction()) await session.abortTransaction().catch(() => {});
      return next(error);
    } finally {
      if (session) await session.endSession().catch(() => {});
    }
  });
  return router;
}

module.exports = createAdminStoreRouter;
