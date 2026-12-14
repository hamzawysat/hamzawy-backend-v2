'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const sourcePath = path.join(root, 'frontend/download.html');
const builtPath = path.join(root, 'frontend-dist/download.html');
const source = fs.readFileSync(sourcePath, 'utf8');
const built = fs.readFileSync(builtPath, 'utf8');

assert.match(source, /id="referralNotice"/, 'download page must render the referral handoff notice');
assert.match(source, /params\.get\('claim'\)/, 'download page must read the saved claim token from its URL');
assert.match(source, /params\.get\('ref'\)/, 'download page must read the client referral code from its URL');
const clientAccount = fs.readFileSync(path.join(root, 'frontend/js/client-account.js'), 'utf8');
const clientPage = fs.readFileSync(path.join(root, 'frontend/client.html'), 'utf8');
assert.match(clientAccount, /function clientDownloadUrl\(\)[\s\S]*?searchParams\.set\('ref',code\)/, 'client page download URL must preserve a valid referral code from the current page URL');
assert.match(clientAccount, /href=\"'\+escAttr\(clientDownloadUrl\(\)\)\+'/,'client download button must use the referral-aware URL');
assert.match(clientPage, /client-account\.js\?v=[^\"'\s]+/, 'client account script must use an explicit versioned cache key');
assert.match(source, /HAMZAWY_CLIENT_REFERRAL:/, 'download page must copy the client referral marker understood by the Android app');
assert.match(source, /clientCode/);
assert.match(built, /HAMZAWY_CLIENT_REFERRAL:/, 'built production download page must include client referral handoff');
assert.match(source, /HAMZAWY_FANNI_CLAIM:/, 'download page must copy the exact marker understood by the Android app');
assert.match(source, /navigator\.clipboard\.writeText\(clipboardValue\)/, 'claim copying must remain an explicit user action');
assert.doesNotMatch(source, /data-continue-download|location\.assign|location\.replace|getInstalledRelatedApps/, 'copying a referral must never navigate or trigger a download');
assert.match(source, /حجم الملف/);
assert.match(source, /23,022,822/);
assert.match(source, /abbbf52892c842055c30f74cbccefa72fdf01bcc5c39dd61f481018102106c56/);
assert.match(source, /التطبيق من خارج Google Play/);
assert.match(source, /ولو ظهر تحذير إنه ضار متكملش التثبيت/);
assert.match(built, /HAMZAWY_FANNI_CLAIM:/, 'built production download page must include referral handoff');
assert.doesNotMatch(source, /\\\\n<div class="referral-notice"/, 'HTML must not contain literal escaped newline sequences');


const clientRender = fs.readFileSync(path.join(root, 'frontend/js/client-render.js'), 'utf8');
const fanniDashboard = fs.readFileSync(path.join(root, 'frontend/js/fanni-dashboard.js'), 'utf8');
const adminReferrals = fs.readFileSync(path.join(root, 'frontend/js/admin-referrals.js'), 'utf8');
const referralRoutes = fs.readFileSync(path.join(root, 'src/routes/referrals.js'), 'utf8');
const referralModel = fs.readFileSync(path.join(root, 'src/models/Referral.js'), 'utf8');
assert.match(clientAccount, /if\(!clientReferralInfo\?\.enabled\)return '';/, 'client referral card must disappear when the service is disabled');
assert.match(clientRender, /clientReferralInfo\?\.enabled \?/, 'client home card must be conditional on the live referral setting');
assert.match(fanniDashboard, /if\(!fanniReferralInfo\?\.enabled\)return '';/, 'technician referral card must disappear when the service is disabled');
assert.match(adminReferrals, /cancelReferral\(this\.dataset\.id\)/, 'admin referral list must expose individual cancellation');
assert.match(referralRoutes, /router\.post\('\/admin\/:id\/cancel'/, 'backend must expose the admin cancellation endpoint');
assert.match(referralModel, /'rejected', 'cancelled'/, 'referral schema must persist the cancelled state');

const technicianActions = fs.readFileSync(path.join(root, 'frontend/js/fanni-app-only-actions.js'), 'utf8');
const technicianPage = fs.readFileSync(path.join(root, 'frontend/fanni.html'), 'utf8');
assert.ok(technicianPage.includes('fanni-app-only-actions.js'), 'technician dashboard must load the referral handoff script');
assert.ok(technicianActions.includes("fetch('/api/referrals/prepare-fanni'"), 'technician invite must be converted into a server-side single-use claim');
assert.ok(technicianActions.includes('action=register&claim='), 'technician app deep link must carry the claim token');
assert.ok(technicianActions.includes("openButton.addEventListener('click'"), 'opening the app must require an explicit button click');
assert.ok(technicianActions.includes("downloadButton.href=DOWNLOAD_URL+'?claim='"), 'download button must preserve the claim token');
const inviteFunctionMatch = technicianActions.match(/function preserveTechnicianInvite\(\)\{([\s\S]*?)\n\}\npreserveTechnicianInvite\(\);/);
assert.ok(inviteFunctionMatch, 'technician invite startup function must be identifiable for automatic-navigation checks');
const inviteFunction = inviteFunctionMatch[1];
const explicitClickHandler = inviteFunction.match(/openButton\.addEventListener\('click',function\(\)\{([\s\S]*?)\}\);/);
assert.ok(explicitClickHandler, 'opening the app must remain inside the explicit open-button click handler');
assert.match(explicitClickHandler[1], /window\.location\.href\s*=/, 'the open-app deep link must be initiated by the user click');
const inviteStartup = inviteFunction.replace(/openButton\.addEventListener\('click',function\(\)\{[\s\S]*?\}\);/, '');
assert.doesNotMatch(inviteStartup, /(?:window\s*\.\s*)?location\s*\.\s*(?:replace|assign|href)\s*=|window\s*\.\s*open\s*\(/, 'technician invite page initialization must not navigate before a user action');
assert.doesNotMatch(inviteFunction, /location\s*\.\s*replace\s*=|location\s*\.\s*assign\s*=|window\s*\.\s*open\s*\(/, 'technician invite must not use automatic navigation APIs');
assert.ok(technicianActions.includes("DOWNLOAD_URL+'?claim='"), 'APK fallback must preserve the claim token');
assert.ok(source.includes('/1.0.18/HSsat.apk'), 'download page must serve the exact current HSsat APK release');
assert.ok(source.includes('/tag/1.0.18'), 'download page release label must match the APK version');
assert.ok(built.includes('/1.0.18/HSsat.apk'), 'built production download page must serve the exact current HSsat APK');
assert.match(built, /HAMZAWY_FANNI_CLAIM:/, 'built production page must hand off technician claim tokens');


const appDownloadActions = fs.readFileSync(path.join(root, 'frontend/js/app-download-actions.js'), 'utf8');
const builtAppDownloadActions = fs.readFileSync(path.join(root, 'frontend-dist/js/app-download-actions.js'), 'utf8');
assert.match(appDownloadActions, /LATEST_VERSION = '1\.0\.18'/, 'shared browser app action must use the latest Android release');
assert.match(appDownloadActions, /getInstalledRelatedApps/, 'shared browser app action must detect installed Android apps');
assert.match(appDownloadActions, /تحديث التطبيق/);
assert.match(appDownloadActions, /فتح التطبيق/);
assert.match(appDownloadActions, /تحميل التطبيق/);
assert.ok(builtAppDownloadActions.includes('getInstalledRelatedApps'), 'built shared app action script must include installed-app detection');
for (const page of ['index.html', 'client.html', 'fanni.html']) {
  const sourcePage = fs.readFileSync(path.join(root, 'frontend', page), 'utf8');
  const builtPage = fs.readFileSync(path.join(root, 'frontend-dist', page), 'utf8');
  assert.ok(sourcePage.includes('app-download-actions.js'), page + ' must load the shared app action logic');
  assert.ok(builtPage.includes('app-download-actions.js'), 'built ' + page + ' must load the shared app action logic');
}
const homePage = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
assert.ok(homePage.includes('manifest.webmanifest'), 'home page must expose the related-app manifest for installed-app detection');
assert.ok(source.includes('تحميل التطبيق'), 'download page must use the shared no-install action label');

console.log('Client and technician referral APK download handoff checks passed.');

assert.doesNotMatch(source, /getInstalledRelatedApps|location\.assign|location\.replace/, 'download page must not detect installed apps or redirect automatically');
assert.ok(source.includes('GitHub Releases الرسمي'), 'download page must identify the official release source');
assert.ok(source.includes('HSsat.apk'), 'download page must show the exact APK filename');
assert.ok(built.includes('/1.0.18/HSsat.apk'), 'built production page must use the exact HSsat release asset');
const appManifest = JSON.parse(fs.readFileSync(path.join(root, 'frontend/manifest.webmanifest'), 'utf8'));
assert.ok(appManifest.related_applications.some((app) => app.platform === 'play' && app.id === 'com.sonaa.app'), 'web manifest must identify the Android package');
const assetLinks = JSON.parse(fs.readFileSync(path.join(root, 'frontend/.well-known/assetlinks.json'), 'utf8'));
assert.ok(assetLinks.some((item) => item.target?.package_name === 'com.sonaa.app'), 'asset links must associate the Android package');

const serverSource = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');
assert.ok(serverSource.includes("app.get('/.well-known/assetlinks.json'"), 'server must explicitly serve assetlinks because express.static ignores dotfiles');
