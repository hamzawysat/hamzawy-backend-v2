'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '../../frontend/js', relative), 'utf8');
const shell = read('admin-shell.js');
const navigation = read('admin-navigation.js');
const clientProfile = read('admin/client-profile.js');
const fanniProfile = read('admin/fanni-profile.js');

const clientRender = read('client-render.js');
assert.match(clientRender, /acc\.min\+=min\*q;acc\.max\+=max\*q/, 'web range totals must accumulate both bounds');
assert.match(clientRender, /summary\.max\.toLocaleString\('ar-EG'\)/, 'web total display must include the maximum');
assert.match(clientRender, /summary\.min===summary\.max\?summary\.min\.toLocaleString/, 'fixed web totals must remain a single amount');
assert.match(clientRender, /'من '\+summary\.min\.toLocaleString\('ar-EG'\)\+' إلى '\+summary\.max\.toLocaleString\('ar-EG'\)/, 'ranged web totals must display from minimum to maximum');


assert.match(shell, /adminScrollResetPending/, 'admin full renders must support a one-shot scroll reset');
assert.match(shell, /resetScroll\?0:\(window\.scrollY\|\|0\)/, 'navigation renders must start at the top while same-page rerenders preserve scroll');
assert.match(navigation, /function rememberAdminModal\(modal\)/, 'opening admin modals must create a history entry');
assert.match(navigation, /function closeTopAdminModal\(\)/, 'admin navigation must identify the topmost open modal');
assert.match(navigation, /if\(closeTopAdminModal\(\)\)return true;/, 'Android Back must close an open modal before changing admin sections');
assert.match(navigation, /event\.stopImmediatePropagation\?\.\(\)/, 'browser Back must not also navigate the underlying admin section after closing a modal');
assert.match(clientProfile, /unified-client-profile[\s\S]{0,250}z-\[140\]/, 'client unified profile must stack above the activity report');
assert.match(clientProfile, /account-activity-report[\s\S]{0,250}z-\[130\]/, 'activity report must remain beneath unified profiles');
assert.ok((clientProfile.match(/rememberAdminModal\(modal\)/g) || []).length >= 2, 'both the activity report and client profile must participate in modal history');
assert.match(fanniProfile, /z-\[140\]/, 'technician unified profile must stack above the activity report');
assert.match(fanniProfile, /rememberAdminModal\(modal\)/, 'technician profile must participate in modal history');

process.stdout.write('admin modal, Back navigation, and scroll regression checks passed\\n');
