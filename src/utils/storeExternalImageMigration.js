'use strict';

const https = require('https');
const { URL } = require('url');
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

function getExternalImageHost(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/\\.$/, '');
    if (!host || host === 'www.hamzawy-sat.dynv6.net' || host === 'hamzawy-sat.dynv6.net') return null;
    return host;
  } catch (_) { return null; }
}

function downloadAllowedStoreImage(rawUrl, allowedHosts = []) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(String(rawUrl || '')); } catch (_) { return reject(new Error('رابط الصورة غير صالح')); }
    const host = parsed.hostname.toLowerCase().replace(/\\.$/, '');
    const allowed = new Set((Array.isArray(allowedHosts) ? allowedHosts : []).map(value => String(value).toLowerCase().trim()));
    if (parsed.protocol !== 'https:' || !allowed.has(host) || parsed.username || parsed.password || parsed.port) {
      return reject(new Error('مصدر الصورة غير موجود ضمن النطاقات المعتمدة أو لا يستخدم HTTPS'));
    }
    const request = https.get({
      protocol: 'https:', hostname: host, port: 443,
      path: parsed.pathname + parsed.search, method: 'GET',
      headers: { Accept: 'image/jpeg,image/png,image/webp', 'User-Agent': 'SATVIEW-StoreImageMigration/1.0' },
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
      if (Number(response.headers['content-length'] || 0) > MAX_IMAGE_BYTES) {
        response.destroy();
        return reject(new Error('حجم الصورة أكبر من 5 ميجابايت'));
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_IMAGE_BYTES) return response.destroy(new Error('حجم الصورة تجاوز 5 ميجابايت'));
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

module.exports = { downloadAllowedStoreImage, validateImageBuffer, getExternalImageHost, MAX_IMAGE_BYTES };
