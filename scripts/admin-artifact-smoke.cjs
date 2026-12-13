'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..', 'admin-dist');
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff'
};

async function main() {
  if (!fs.existsSync(path.join(root, 'admin.html'))) throw new Error('admin-dist/admin.html is missing; build the artifact first');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ notifications: [], unreadCount: 0, permissions: {}, isAdmin: false }));
      return;
    }
    const relative = decodeURIComponent(url.pathname === '/' ? '/admin.html' : url.pathname).replace(/^\/+/, '');
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) && file !== path.join(root, 'admin.html')) {
      res.writeHead(403); res.end(); return;
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); res.end('Not found'); return;
    }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(4174, '127.0.0.1', resolve);
  });

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const failedAssets = [];
    const pageErrors = [];
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === 'http://127.0.0.1:4174' && !url.pathname.startsWith('/api/') && response.status() >= 400) {
        failedAssets.push(response.status() + ' ' + url.pathname);
      }
    });
    page.on('pageerror', error => pageErrors.push(error.message));
    const response = await page.goto('http://127.0.0.1:4174/admin.html', { waitUntil: 'domcontentloaded', timeout: 20000 });
    if (!response || response.status() !== 200) throw new Error('Independent admin entrypoint did not return HTTP 200');
    await page.locator('body').waitFor();
    await page.waitForTimeout(1000);
    const accountPage = await browser.newPage();
    accountPage.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === 'http://127.0.0.1:4174' && !url.pathname.startsWith('/api/') && response.status() >= 400) {
        failedAssets.push(response.status() + ' ' + url.pathname);
      }
    });
    accountPage.on('pageerror', error => pageErrors.push('password.html: ' + error.message));
    const accountResponse = await accountPage.goto('http://127.0.0.1:4174/password.html?role=admin&mode=admin-edit', { waitUntil: 'domcontentloaded', timeout: 20000 });
    if (!accountResponse || accountResponse.status() !== 200) throw new Error('Admin account editor entrypoint did not return HTTP 200');
    await accountPage.locator('body').waitFor();
    await accountPage.waitForTimeout(500);
    await accountPage.close();
    if (failedAssets.length) throw new Error('Independent admin artifact has missing assets: ' + failedAssets.join('; '));
    if (pageErrors.length) throw new Error('Independent admin page runtime errors: ' + pageErrors.join('; '));
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'admin-ui-manifest.json'), 'utf8'));
    if (manifest.entrypoint !== '/admin.html' || manifest.apiMode !== 'same-origin' ||
        !manifest.validatedEntrypoints.includes('password.html')) throw new Error('Admin artifact manifest contract is invalid or account editor is not included');
    for (const forbidden of ['editor.backup.html', 'admin-setup.html', 'js/admin-setup.js']) {
      if (manifest.files.includes(forbidden)) throw new Error('Unexpected non-release file included: ' + forbidden);
    }

    // Exercise the actual work-leads UI module in Chromium: search must open a new tab,
    // WhatsApp actions must carry a prepared message, and pasted post text must fill known fields.
    const leadsPage = await browser.newPage();
    await leadsPage.context().route('https://www.facebook.com/**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Facebook search test</title>' }));
    await leadsPage.setContent('<!doctype html><html><body></body></html>');
    await leadsPage.addScriptTag({ path: path.join(__dirname, '../frontend/js/admin/work-leads.js') });
    await leadsPage.evaluate(() => {
      window.state = {
        workLeadSearchTerms: ['تركيب كاميرات مراقبة'],
        workLeads: [{ _id: 'lead-smoke', description: 'تركيب كاميرات', category: 'كاميرات', area: 'المعادي', createdAt: new Date().toISOString(), source: 'facebook', sourceUrl: 'https://www.facebook.com/groups/demo/posts/1', phone: '01012345678', clientName: 'عميل تجريبي', service: 'تركيب كاميرات', convertedOrderSN: '' }],
        workLeadCategory: 'all',
        acquisitionComments: [{ _id: 'comment-smoke', clientName: 'صاحب تعليق', phone: '01012345679', category: 'كاميرات', service: 'تركيب كاميرات', area: 'المعادي', createdAt: new Date().toISOString(), convertedOrderSN: '' }]
      };
      window.escHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
      document.body.innerHTML = renderWorkLeadsPanel();
    });
    const searchLink = leadsPage.locator('a[data-lead-search]');
    if (await searchLink.getAttribute('target') !== '_blank') throw new Error('Facebook search link must open in a new tab');
    const searchHref = await searchLink.getAttribute('href');
    if (!searchHref || !searchHref.includes('facebook.com/search/posts/?q=')) throw new Error('Facebook search URL is invalid');
    const [facebookTab] = await Promise.all([leadsPage.context().waitForEvent('page'), searchLink.click()]);
    await facebookTab.waitForLoadState('domcontentloaded');
    if (!facebookTab.url().includes('facebook.com/search/posts/')) throw new Error('Facebook search did not open in a separate tab');
    await facebookTab.close();

    const leadWhatsApp = leadsPage.locator('a[href^="https://wa.me/"]').first();
    const leadWhatsAppHref = await leadWhatsApp.getAttribute('href');
    if (!leadWhatsAppHref || !leadWhatsAppHref.includes('wa.me/201012345678?text=')) throw new Error('Lead WhatsApp action does not normalize the Egyptian number or include a prepared message');
    await leadsPage.evaluate(() => { document.body.innerHTML = renderAcquisitionPostsPanel(); });
    const commentWhatsApp = leadsPage.locator('a[href^="https://wa.me/"]').first();
    if (!(await commentWhatsApp.getAttribute('href'))?.includes('wa.me/201012345679?text=')) throw new Error('Commenter WhatsApp action is missing');

    await leadsPage.evaluate(() => {
      document.body.innerHTML = '<input id="work-lead-url"><select id="work-lead-source"><option value="facebook">Facebook</option><option value="other">Other</option></select><input id="work-lead-source-label"><textarea id="work-lead-description"></textarea><input id="work-lead-phone"><select id="work-lead-category"><option value="كاميرات">كاميرات</option><option value="دش">دش</option></select><input id="work-lead-service"><input id="work-lead-area">';
      let prevented = false;
      handleWorkLeadUrlPaste({ clipboardData: { getData: () => 'محتاج تركيب كاميرات مراقبة في المنطقة: المعادي رقم 01012345678 https://www.facebook.com/groups/demo/posts/456' }, preventDefault: () => { prevented = true; } });
      if (!prevented || !document.getElementById('work-lead-url').value.includes('/posts/456') ||
          document.getElementById('work-lead-source').value !== 'facebook' ||
          document.getElementById('work-lead-category').value !== 'كاميرات' ||
          document.getElementById('work-lead-phone').value !== '01012345678' ||
          document.getElementById('work-lead-area').value !== 'المعادي' ||
          !document.getElementById('work-lead-description').value.includes('تركيب كاميرات')) {
        throw new Error('Pasting a Facebook post did not populate the available lead fields');
      }
    });
    await leadsPage.close();
    console.log('Independent admin artifact browser smoke passed:', manifest.files.length, 'files; admin pages loaded; work-lead search opened a new tab; WhatsApp links and post-paste autofill passed; no missing assets or page errors.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error('Independent admin artifact smoke failed:', error);
  process.exitCode = 1;
});
