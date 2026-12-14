'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const invite = read('frontend/js/fanni-app-only-actions.js');
assert.match(invite, /fetch\('\/api\/referrals\/prepare-fanni'/);
assert.match(invite, /openButton\.addEventListener\('click'/);
assert.match(invite, /downloadButton\.href=DOWNLOAD_URL\+'\?claim='/);
assert.doesNotMatch(invite, /window\.location\.replace/);
const inviteFlow = invite.slice(invite.indexOf('function preserveTechnicianInvite()'));
assert.match(inviteFlow, /openButton\.addEventListener\('click',function\(\)\{/);
const inviteBeforeExplicitClick = inviteFlow.split("openButton.addEventListener('click'")[0];
assert.doesNotMatch(inviteBeforeExplicitClick, /location\s*\.\s*(?:replace|assign|href)\s*=|window\s*\.\s*open\s*\(/);
assert.doesNotMatch(inviteFlow, /location\s*\.\s*(?:replace|assign)\s*=|window\s*\.\s*open\s*\(/);

const download = read('frontend/download.html');
assert.match(download, /HSsat\.apk/);
assert.match(download, /23,022,822/);
assert.match(download, /abbbf52892c842055c30f74cbccefa72fdf01bcc5c39dd61f481018102106c56/);
assert.match(download, /GitHub Releases الرسمي/);
assert.match(download, /التطبيق من خارج Google Play/);
assert.match(download, /ولو ظهر تحذير إنه ضار متكملش التثبيت/);
assert.doesNotMatch(download, /getInstalledRelatedApps|location\.assign|location\.replace/);

const info = read('frontend/info.html');
assert.doesNotMatch(info, /lucide@latest|unpkg\.com\/lucide/);
assert.doesNotMatch(info, /cdn\.tailwindcss\.com/);
assert.match(info, /renderSatviewIconFallback/);
assert.ok(info.includes('/js/vendor/lucide.min.js'));

for (const file of ['frontend/client.html', 'frontend/fanni.html', 'frontend/admin.html', 'frontend/info.html']) {
  const html = read(file);
  assert.match(html, /\/css\/tailwind\.generated\.css/, file + ' must load locally generated Tailwind CSS');
  assert.doesNotMatch(html, /cdn\.tailwindcss\.com/, file + ' must not load Tailwind from a CDN');
}
for (const file of ['frontend/client.html', 'frontend/fanni.html']) {
  const html = read(file);
  assert.match(html, /\/js\/vendor\/bcrypt\.min\.js/);
  assert.doesNotMatch(html, /cdn\.jsdelivr\.net\/npm\/bcryptjs/);
}

const packageJson = JSON.parse(read('package.json'));
const packageLock = JSON.parse(read('package-lock.json'));
assert.equal(packageJson.dependencies.bcryptjs, '2.4.3');
assert.equal(packageLock.packages[''].dependencies.bcryptjs, '2.4.3');

const build = read('scripts/build-frontend.js');
assert.match(build, /tailwindcss@3\.4\.17/);
assert.ok(build.includes('lucide@0.468.0'));
assert.ok(build.includes('lucide.min.js'));
assert.match(build, /bcryptjs\/dist\/bcrypt\.min\.js/);
assert.match(build, /tailwind\.generated\.css/);

const store = read('src/routes/store.js');
assert.match(store, /function isTrustedStoreImageUrl/);
assert.match(store, /normalizeTrustedStoreImageUrl/);
assert.doesNotMatch(store, /imageUrl\.startsWith\('http:\/\/'\)|imageUrl\.startsWith\('https:\/\/'\)/);
const storeImageUrl = read('src/utils/storeImageUrl.js');
assert.match(storeImageUrl, /STORE_ORIGIN = 'https:\/\/www\.hamzawy-sat\.dynv6\.net'/);
assert.match(storeImageUrl, /parsed\.origin !== STORE_ORIGIN/);
assert.match(storeImageUrl, /STORE_MEDIA_PATH/);
assert.match(storeImageUrl, /pathname\.startsWith\('\/images\/'\)/);

const admin = read('src/routes/admin.js');
assert.match(admin, /const adminBootstrapLimiter = rateLimit\(/);
assert.match(admin, /router\.post\('\/bootstrap', adminBootstrapLimiter,/);

const server = read('src/server.js');
assert.doesNotMatch(server, /cdn\.tailwindcss\.com/);
const robots = read('frontend/robots.txt');
for (const stale of ['/editor.html', '/editor.backup.html', '/palette-preview.html', '/admin-audio-review.js']) {
  assert.ok(!robots.includes(stale), 'robots.txt must not reference missing path ' + stale);
}

const htmlFiles = fs.readdirSync(path.join(root, 'frontend')).filter((file) => file.endsWith('.html'));
for (const file of htmlFiles) {
  assert.ok(!read('frontend/' + file).includes('new_gate.js'), file + ' must not load the legacy gate helper');
}

for (const file of [
  'frontend-dist/css/tailwind.generated.css',
  'frontend-dist/js/vendor/bcrypt.min.js',
  'frontend-dist/js/vendor/lucide.min.js',
  'frontend-dist/download.html',
  'frontend-dist/js/fanni-app-only-actions.js'
]) {
  assert.ok(fs.existsSync(path.join(root, file)), 'built frontend artifact is missing: ' + file);
  assert.ok(fs.statSync(path.join(root, file)).size > 0, 'built frontend artifact is empty: ' + file);
}
assert.match(read('frontend-dist/download.html'), /abbbf52892c842055c30f74cbccefa72fdf01bcc5c39dd61f481018102106c56/);
assert.match(read('frontend-dist/client.html'), /\/css\/tailwind\.generated\.css/);
assert.match(read('frontend-dist/fanni.html'), /\/js\/vendor\/bcrypt\.min\.js/);

console.log('Google deceptive-pages security checks passed.');
