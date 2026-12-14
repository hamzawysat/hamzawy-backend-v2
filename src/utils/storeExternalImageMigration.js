'use strict';

const https = require('https');
const { URL } = require('url');

const ALLOWED_HOST = 'encrypted-tbn0.gstatic.com';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15000;

function validateImageBuffer(buffer, contentType) {
  const signatures = {
    'image/jpeg': value => value.length >= 3 && value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff,
    'image/png': value => value.length >= 8 && value.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': value => value.length >= 12 && value.toString('ascii', 0, 4) === 'RIFF' && value.toString('ascii', 8, 12) === 'WEBP'
  };
  return Boolean(signatures[contentType] && signatures[contentType](buffer));
}

function downloadTrustedGoogleThumbnail(rawUrl) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(String(rawUrl || '')); } catch (_) { return reject(new Error('رابط الصورة غير صالح')); }
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== ALLOWED_HOST ||
        parsed.username || parsed.password || parsed.port) {
      return reject(new Error('مصدر الصورة غير مسموح؛ الترحيل اليدوي يقبل نطاق صور Google المحدد فقط'));
    }

    const request = https.get({
      protocol: 'https:',
      hostname: ALLOWED_HOST,
      port: 443,
      path: parsed.pathname + parsed.search,
      method: 'GET',
      headers: { 'Accept': 'image/jpeg,image/png,image/webp', 'User-Agent': 'SATVIEW-StoreImageMigration/1.0' },
      timeout: TIMEOUT_MS
    }, response => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(new Error('خادم الصورة أعاد HTTP ' + response.statusCode + '؛ لم يتم اتباع التحويلات'));
      }
      const contentType = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(contentType)) {
        response.resume();
        return reject(new Error('نوع الملف غير مدعوم: ' + (contentType || 'غير معروف')));
      }
      const declaredLength = Number(response.headers['content-length'] || 0);
      if (declaredLength > MAX_IMAGE_BYTES) {
        response.destroy();
        return reject(new Error('حجم الصورة أكبر من 5 ميجابايت'));
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) {
          response.destroy(new Error('حجم الصورة تجاوز 5 ميجابايت'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        const buffer = Buffer.concat(chunks);
        if (!validateImageBuffer(buffer, contentType)) return reject(new Error('محتوى الملف لا يطابق نوع الصورة المعلن'));
        resolve({ buffer, contentType });
      });
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error('انتهت مهلة تنزيل الصورة')));
    request.on('error', reject);
  });
}

module.exports = { downloadTrustedGoogleThumbnail, validateImageBuffer, ALLOWED_HOST, MAX_IMAGE_BYTES };
