'use strict';

const STORE_ORIGIN = 'https://hamzawy-backend-v2.vercel.app';
const STORE_MEDIA_PATH = /^\/api\/store\/media\/[a-f0-9]{24}$/i;

function isSafeSiteImagePath(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//')) return false;
  if (pathname.startsWith('/api/store/media/')) return STORE_MEDIA_PATH.test(pathname);
  if (!pathname.startsWith('/images/')) return false;
  return pathname.slice(1).split('/').every(part =>
    part && part !== '.' && part !== '..' && /^[A-Za-z0-9._-]+$/.test(part)
  );
}

// Accept only local relative paths or absolute URLs on SATVIEW's canonical HTTPS
// origin. Return a relative path so clients never need to load a remote host.
function normalizeTrustedStoreImageUrl(value) {
  const imageUrl = String(value || '').trim();
  if (!imageUrl) return '';

  if (imageUrl.startsWith('/')) {
    return isSafeSiteImagePath(imageUrl) ? imageUrl : '';
  }

  let parsed;
  try { parsed = new URL(imageUrl); } catch (_) { return ''; }
  if (parsed.protocol !== 'https:' || parsed.origin !== STORE_ORIGIN) return '';
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return '';
  return isSafeSiteImagePath(parsed.pathname) ? parsed.pathname : '';
}

module.exports = { normalizeTrustedStoreImageUrl };
