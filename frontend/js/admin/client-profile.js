'use strict';

function clientProfileValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return escHtml(JSON.stringify(value));
  return escHtml(String(value));
}

function clientProfileDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : escHtml(date.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }));
}

async function openClientProfile(clientId) {
  if (!clientId) return showToast('معرّف حساب العميل غير متاح', 'error');
  if (!canReadTab('clients')) return showToast('ليس لديك صلاحية عرض ملف العميل', 'error');
  let modal = document.getElementById('unified-client-profile');
  if (modal) modal.remove();
  modal = document.createElement('div');
  modal.id = 'unified-client-profile';
  modal.className = 'fixed inset-0 z-[140] bg-slate-950/70 p-2 sm:p-6 overflow-y-auto overflow-x-hidden';
  modal.innerHTML = '<div dir="rtl" class="w-full min-w-0 max-w-5xl mx-auto premium-panel box-border overflow-x-hidden p-3 sm:p-5 mt-2 sm:mt-4"><div class="flex justify-between gap-3"><div><h2 class="font-black text-lg">ملف العميل الموحد</h2><p class="text-xs text-slate-500 mt-1">جاري تحميل بيانات الحساب وسجلاته...</p></div><button type="button" data-close class="pill-btn soft-btn">إغلاق</button></div><div class="py-10 text-center text-sm">جاري التحميل...</div></div>';
  document.body.appendChild(modal);
  rememberAdminModal(modal);
  const close = () => closeAdminModal(modal);
  modal.__adminClose = close;
  modal.querySelector('[data-close]').addEventListener('click', close);
  modal.addEventListener('click', event => { if (event.target === modal) close(); });
  try {
    const data = await tryApi(['/api/admin/clients/' + encodeURIComponent(clientId) + '/profile'], { method: 'GET' });
    if (!modal.isConnected) return;
    const c = data.client || {};
    const unifiedResult = await tryApi(['/api/subscriptions/admin/list?q=' + encodeURIComponent(c.phone || '')], { method: 'GET' });
    const unifiedRows = Array.isArray(unifiedResult.subscriptions) ? unifiedResult.subscriptions : [];
    data.subscriptions = unifiedRows.filter(item => String(item.clientPhone || '') === String(c.phone || ''));
    const section = (title, rows) => '<section class="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 p-3 space-y-2"><h3 class="font-black text-sm break-words">' + title + '</h3>' + rows + '</section>';
    const row = (label, value) => '<div class="min-w-0 flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-xs border-b border-slate-100 pb-2"><span class="shrink-0 text-slate-500">' + label + '</span><strong class="min-w-0 max-w-full text-right break-words whitespace-normal">' + value + '</strong></div>';
    const sourceLabel = source => source === 'app' ? 'تطبيق Android' : source === 'browser' ? 'متصفح' : source === 'unknown' ? 'غير محدد' : 'غير متاح';
    const eventSource = (source, version, build, platform) => sourceLabel(source) + (source === 'app' ? ' • إصدار ' + clientProfileValue(version || 'غير متاح') + ' • Build ' + clientProfileValue(build || 'غير متاح') + ' • ' + clientProfileValue(platform || 'Android') : '');
    const entries = (items, renderItem, empty) => Array.isArray(items) && items.length ? items.map(renderItem).join('') : '<p class="text-xs text-slate-400">' + empty + '</p>';
    const wallet = entries(data.walletTransactions, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><div class="flex justify-between gap-2"><strong>' + clientProfileValue(x.type) + '</strong><strong>' + clientProfileValue(x.amount) + ' ج</strong></div><p>' + clientProfileValue(x.description) + '</p><p class="text-slate-500">' + clientProfileDate(x.createdAt) + ' • الرصيد بعد الحركة: ' + clientProfileValue(x.balanceAfter) + '</p></article>', 'لا توجد حركات محفظة');
    const orders = entries(data.orders, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><div class="flex justify-between gap-2"><strong>' + clientProfileValue(x.sn) + '</strong><strong>' + clientProfileValue(x.status) + '</strong></div><p>' + clientProfileValue(x.service) + ' • ' + clientProfileValue(x.area) + '</p><p class="text-slate-500">' + clientProfileDate(x.createdAt) + '</p></article>', 'لا توجد طلبات مرتبطة');
    const subscriptions = entries(data.subscriptions, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><strong>' + clientProfileValue(({maintenance:'صيانة سنوية',air_network:'اشتراك محلي',iptv:'اشتراك ترفيهي'})[x.type] || x.code) + ' • ' + clientProfileValue(x.code) + '</strong><p>' + clientProfileValue(x.status) + ' • ' + clientProfileValue(x.amount) + ' ج</p><p class="text-slate-500">' + clientProfileDate(x.startsAt) + ' إلى ' + clientProfileDate(x.endsAt) + '</p></article>', 'لا توجد اشتراكات');
    const topups = entries(data.topups, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><strong>' + clientProfileValue(x.amount) + ' ج • ' + clientProfileValue(x.status) + '</strong><p>' + clientProfileValue(x.method) + ' • ' + clientProfileValue(x.senderNumber) + '</p><p class="text-slate-500">' + clientProfileDate(x.createdAt) + '</p></article>', 'لا توجد طلبات شحن');
    const storeOrders = entries(data.storeOrders, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><strong>' + clientProfileValue(x.productName) + '</strong><p>' + clientProfileValue(x.status) + ' • ' + clientProfileValue(x.total) + ' ج</p><p class="text-slate-500">' + clientProfileDate(x.createdAt) + '</p></article>', 'لا توجد طلبات متجر');
    const complaints = entries(data.complaints, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><strong>' + clientProfileValue(x.sn) + ' • ' + clientProfileValue(x.status) + '</strong><p>' + clientProfileValue(x.text) + '</p><p class="text-slate-500">' + clientProfileDate(x.createdAt) + '</p></article>', 'لا توجد شكاوى');
    const support = entries(data.supportCases, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><strong>' + clientProfileValue(x.subject) + '</strong><p>' + clientProfileValue(x.status) + ' • ' + clientProfileValue((x.messages || []).length) + ' رسالة</p><p class="text-slate-500">' + clientProfileDate(x.lastMessageAt) + '</p></article>', 'لا توجد محادثات دعم');
    const notes = entries(c.adminNotesHistory, x => '<article class="rounded-lg bg-amber-50 p-2 text-xs"><p>' + clientProfileValue(x.note) + '</p><p class="text-slate-500 mt-1">' + clientProfileValue(x.by) + ' • ' + clientProfileDate(x.date) + '</p></article>', 'لا توجد ملاحظات داخلية');
    const audits = entries(data.auditLogs, x => '<article class="rounded-lg bg-slate-50 p-2 text-xs"><strong>' + clientProfileValue(x.action) + '</strong><p>' + clientProfileValue(x.details) + '</p><p class="text-slate-500">' + clientProfileValue(x.adminName) + ' • ' + clientProfileDate(x.createdAt) + '</p></article>', 'لا توجد سجلات تدقيق');
    const activity = c.accountActivity || {};
    const deviceRows = entries(c.devices, x => '<article class="min-w-0 rounded-lg bg-slate-50 p-2 text-xs break-words"><strong>' + clientProfileValue(sourceLabel(x.source)) + ' • ' + clientProfileValue(x.platform || 'غير متاح') + '</strong><p>نسخة التطبيق: ' + clientProfileValue(x.source === 'app' ? x.appVersion || 'غير متاح' : '—') + ' • Build: ' + clientProfileValue(x.source === 'app' ? x.appBuild || 'غير متاح' : '—') + '</p><p class="text-slate-500">أول ظهور: ' + clientProfileDate(x.firstSeenAt) + ' • آخر نشاط: ' + clientProfileDate(x.lastSeenAt) + ' • الحالة: ' + (x.lastSeenAt && Date.now() - new Date(x.lastSeenAt).getTime() < 10 * 60 * 1000 ? 'نشط مؤخرًا' : 'غير نشط') + '</p><p class="text-slate-500">آخر دخول: ' + clientProfileDate(x.lastLoginAt) + ' • آخر خروج: ' + clientProfileDate(x.lastLogoutAt) + '</p></article>', 'لا توجد أجهزة مسجلة حتى الآن');
    const activitySection = section('مصدر التسجيل والأجهزة ونشاط الحساب',
      row('مصدر التسجيل',clientProfileValue(sourceLabel(activity.registrationSource)))+
      row('تاريخ التسجيل',clientProfileDate(activity.registeredAt || c.createdAt))+
      row('آخر مصدر استخدام',eventSource(activity.lastSource, activity.lastAppVersion, activity.lastAppBuild, activity.lastPlatform))+
      row('آخر تسجيل دخول',clientProfileDate(activity.lastLoginAt) + ' • ' + eventSource(activity.lastLoginSource, activity.lastLoginAppVersion, activity.lastLoginAppBuild, activity.lastLoginPlatform))+
      row('آخر تسجيل خروج',clientProfileDate(activity.lastLogoutAt) + ' • ' + eventSource(activity.lastLogoutSource, activity.lastLogoutAppVersion, activity.lastLogoutAppBuild, activity.lastLogoutPlatform))+
      row(activity.lastActivityAt ? 'آخر نشاط مسجل' : 'آخر طلب مسجل كمؤشر نشاط',clientProfileDate(activity.lastActivityAt || data.orders?.[0]?.createdAt))+
      '<div class="border-t pt-2 space-y-2">' + deviceRows + '</div>');

    modal.querySelector('.premium-panel').innerHTML = `
      <div class="flex items-start justify-between gap-3"><div><h2 class="font-black text-lg">${clientProfileValue(c.name)}</h2><p dir="ltr" class="text-sm text-slate-600 mt-1">${clientProfileValue(c.phone)}</p><p class="text-xs mt-2">${c.archivedAt ? 'مؤرشف' : c.status === 'معلق' ? 'موقوف' : 'نشط'} • الرصيد ${clientProfileValue(c.walletBalance)} ج</p></div><button type="button" data-close class="pill-btn soft-btn">إغلاق</button></div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 my-4 text-center">${[['الطلبات',data.totals?.orders],['الحركات',data.totals?.walletTransactions],['الاشتراكات',data.totals?.subscriptions],['الشكاوى',data.totals?.complaints]].map(([k,v])=>'<div class="rounded-xl bg-slate-50 p-2"><strong class="block text-lg">'+Number(v||0)+'</strong><span class="text-[10px] text-slate-500">'+k+'</span></div>').join('')}</div>
      <details class="mb-4 rounded-xl border border-blue-100 bg-blue-50/50 p-3">
        <summary class="cursor-pointer text-xs font-black text-blue-900">تعديل اسم العميل ورقم الهاتف من لوحة الإدارة</summary>
        <div class="mt-3 grid gap-2 sm:grid-cols-2">
          <label class="text-[11px] font-bold">اسم العميل<input id="client-edit-name-${clientProfileValue(c._id)}" class="field mt-1" maxlength="50" value="${clientProfileValue(c.name||'')}"></label>
          <label class="text-[11px] font-bold">رقم الهاتف<input id="client-edit-phone-${clientProfileValue(c._id)}" class="field mt-1" inputmode="numeric" maxlength="11" value="${clientProfileValue(c.phone||'')}"></label>
          <button type="button" onclick="saveAdminClientProfile('${clientProfileValue(c._id)}')" class="pill-btn primary-pill sm:col-span-2" ${canWriteClientData()?'':'disabled title="لا تملك صلاحية clientsData"'}>حفظ بيانات العميل</button>
        </div>
        <p class="mt-2 text-[10px] text-slate-500">يتم التحقق من الاسم ورقم الهاتف وعدم تكرار الرقم قبل الحفظ.</p>
      </details>
      <div class="flex flex-wrap gap-2 mb-4">
        <a href="/password.html?role=admin&amp;mode=admin-edit&amp;targetRole=client&amp;targetId=${encodeURIComponent(c._id)}" class="pill-btn soft-btn">تعديل البيانات</a>
        <button onclick="blockClient('${clientProfileValue(c.phone)}')" class="pill-btn soft-btn" ${c.status==='معلق'||c.archivedAt?'disabled':''}>تعليق</button>
        <button onclick="unblockClient('${clientProfileValue(c.phone)}')" class="pill-btn soft-btn" ${c.status!=='معلق'||c.archivedAt?'disabled':''}>إعادة تفعيل</button>
        <button onclick="noteClient('${clientProfileValue(c.phone)}').then(()=>openClientProfile('${clientProfileValue(c._id)}'))" class="pill-btn soft-btn">ملاحظة داخلية</button>
        <button onclick="changeAccountPassword('client','${clientProfileValue(c.phone)}')" class="pill-btn soft-btn">تغيير كلمة المرور</button>
        <button onclick="setForcedPasswordChange('client','${clientProfileValue(c.phone)}',true)" class="pill-btn soft-btn">إلزام تغيير كلمة المرور</button>
        <button onclick="setForcedPasswordChange('client','${clientProfileValue(c.phone)}',false)" class="pill-btn soft-btn">إلغاء الإلزام</button>
        <button onclick="issueSupportPassword('client','${clientProfileValue(c._id)}')" class="pill-btn soft-btn">إصدار كلمة دعم</button>
        <button onclick="revealSupportPassword('client','${clientProfileValue(c._id)}')" class="pill-btn soft-btn">عرض كلمة الدعم</button>
         <button onclick="revokeSupportPassword('client','${clientProfileValue(c._id)}')" class="pill-btn danger-pill">إلغاء كلمة الدعم</button>
        <button onclick="createAdminClientSubscription('${clientProfileValue(c.phone)}')" class="pill-btn soft-btn">إدارة الاشتراك</button>
        <button onclick="addClientWalletBalance('${clientProfileValue(c._id)}')" class="pill-btn soft-btn">إضافة رصيد</button>
        <button onclick="deductClientWalletBalance('${clientProfileValue(c._id)}')" class="pill-btn soft-btn">خصم رصيد</button>
        <button onclick="settleClientWalletBalance('${clientProfileValue(c._id)}',${Number(c.walletBalance||0)})" class="pill-btn soft-btn">تسوية المحفظة</button>
        ${c.archivedAt ? '' : '<button onclick="archiveAccount(\'client\',\''+clientProfileValue(c._id)+'\',\''+clientProfileValue(c.name)+'\')" class="pill-btn danger-pill">أرشفة الحساب</button>'}
      </div>
      <div dir="rtl" class="grid min-w-0 md:grid-cols-2 gap-3">
        ${section('بيانات الحساب',row('الحالة',clientProfileValue(c.status))+row('تاريخ التسجيل',clientProfileDate(c.createdAt))+row('إلزام تغيير كلمة المرور',c.mustChangePassword?'نعم':'لا')+row('الملاحظة الحالية',clientProfileValue(c.adminNote)))}
        ${section('الملاحظات الداخلية',notes)}
        ${section('الطلبات',orders)}
        ${section('المحفظة وكشف الحركات',wallet)}
        ${section('الاشتراكات',subscriptions)}
        ${section('طلبات الشحن',topups)}
        ${section('طلبات المتجر',storeOrders)}
        ${section('الشكاوى',complaints)}
        ${section('الدعم',support)}
        ${activitySection}
        ${section('سجل التدقيق',audits)}
      </div>`;
    modal.querySelector('[data-close]').addEventListener('click', close);
  } catch (error) {
    if (modal.isConnected) modal.querySelector('.premium-panel').innerHTML = '<div class="flex justify-between"><strong>تعذر تحميل ملف العميل</strong><button data-close class="pill-btn soft-btn">إغلاق</button></div><p class="text-sm mt-3">' + escHtml(error.message || 'حدث خطأ') + '</p>';
    modal.querySelector('[data-close]')?.addEventListener('click', close);
  }
}

async function openAccountActivityReport() {
  if (!canReadTab('clients')) return showToast('ليس لديك صلاحية عرض تقرير نشاط الحسابات', 'error');
  let modal = document.getElementById('account-activity-report');
  if (modal) modal.remove();
  modal = document.createElement('div');
  modal.id = 'account-activity-report';
  modal.className = 'fixed inset-0 z-[130] bg-slate-950/75 p-3 sm:p-6 overflow-y-auto';
  modal.innerHTML = '<div class="max-w-6xl mx-auto premium-panel p-4 sm:p-5 mt-3"><div class="flex items-center justify-between gap-3"><div><h2 class="font-black text-lg">تقرير الأجهزة ونشاط الحسابات</h2><p class="text-xs text-slate-500 mt-1">ابحث وفلتر العملاء والفنيين حسب مصدر التسجيل ونسخة التطبيق وآخر نشاط.</p></div><button type="button" data-close class="pill-btn soft-btn">إغلاق</button></div><form id="account-activity-filter" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 my-4"><input id="activity-q" class="field" placeholder="الاسم أو رقم الهاتف"><select id="activity-role" class="field"><option value="all">العملاء والفنيون</option><option value="client">العملاء فقط</option><option value="fanni">الفنيون فقط</option></select><select id="activity-source" class="field"><option value="">كل مصادر الاستخدام</option><option value="app">التطبيق</option><option value="browser">المتصفح</option><option value="unknown">غير معروف / حساب قديم</option></select><input id="activity-version" class="field" placeholder="نسخة التطبيق مثل 1.0.16"><select id="activity-status" class="field"><option value="">كل حالات النشاط</option><option value="active">نشط خلال 30 يومًا</option><option value="inactive">غير نشط منذ 30 يومًا</option></select><button type="submit" class="pill-btn primary-pill sm:col-span-2 lg:col-span-5">بحث وتطبيق الفلاتر</button></form><div id="account-activity-results" class="space-y-2"><p class="py-8 text-center text-sm text-slate-500">حدد الفلاتر ثم اضغط بحث.</p></div></div>';
  document.body.appendChild(modal);
  rememberAdminModal(modal);
  const close = () => closeAdminModal(modal);
  modal.__adminClose = close;
  modal.querySelector('[data-close]').addEventListener('click', close);
  modal.addEventListener('click', event => { if (event.target === modal) close(); });
  const form = modal.querySelector('#account-activity-filter');
  const results = modal.querySelector('#account-activity-results');
  const canSeeFannis = canReadTab('fannis');
  if (!canSeeFannis) modal.querySelector('#activity-role option[value="fanni"]').remove();
  if (!canSeeFannis) modal.querySelector('#activity-role option[value="all"]').textContent = 'العملاء فقط';
  const load = async () => {
    const q = encodeURIComponent(modal.querySelector('#activity-q').value.trim());
    const source = encodeURIComponent(modal.querySelector('#activity-source').value);
    const version = encodeURIComponent(modal.querySelector('#activity-version').value.trim());
    const activity = encodeURIComponent(modal.querySelector('#activity-status').value);
    const role = modal.querySelector('#activity-role').value;
    const suffix = '?q=' + q + '&source=' + source + '&version=' + version + '&activity=' + activity;
    results.innerHTML = '<p class="py-8 text-center text-sm">جاري تحميل النتائج...</p>';
    try {
      const requests = [];
      if (role !== 'fanni') requests.push(tryApi(['/api/admin/clients/account-activity' + suffix], { method: 'GET' }));
      if (role !== 'client' && canSeeFannis) requests.push(tryApi(['/api/admin/fannis/account-activity' + suffix], { method: 'GET' }));
      const responses = await Promise.all(requests);
      const rows = responses.flatMap(response => response.accounts || []).sort((a, b) => new Date(b.accountActivity?.lastActivityAt || b.createdAt || 0) - new Date(a.accountActivity?.lastActivityAt || a.createdAt || 0));
      if (!rows.length) { results.innerHTML = '<p class="py-8 text-center text-sm text-slate-500">لا توجد حسابات مطابقة للفلاتر.</p>'; return; }
      results.innerHTML = '<div class="text-xs text-slate-500 mb-2">عدد النتائج: ' + rows.length + '</div>' + rows.map(item => {
        const roleName = item.role === 'fanni' ? 'فني' : 'عميل';
        const latest = item.accountActivity || {};
        const sourceName = latest.lastSource === 'app' ? 'تطبيق Android' : latest.lastSource === 'browser' ? 'متصفح' : latest.lastSource === 'unknown' ? 'مصدر غير محدد' : 'مصدر غير متاح';
        const registrationName = latest.registrationSource === 'app' ? 'تسجيل من التطبيق' : latest.registrationSource === 'browser' ? 'تسجيل من المتصفح' : 'مصدر التسجيل غير معروف';
        const versionName = latest.lastSource === 'app' ? (latest.lastAppVersion || 'غير متاح') : '—';
        const buildName = latest.lastSource === 'app' ? (latest.lastAppBuild || 'غير متاح') : '—';
        const lastLogin = clientProfileDate(latest.lastLoginAt) + ' • ' + (latest.lastLoginSource === 'app' ? 'تطبيق Android • إصدار ' + (latest.lastLoginAppVersion || 'غير متاح') + ' • Build ' + (latest.lastLoginAppBuild || 'غير متاح') : latest.lastLoginSource === 'browser' ? 'متصفح' : 'مصدر غير متاح');
        const lastLogout = clientProfileDate(latest.lastLogoutAt) + ' • ' + (latest.lastLogoutSource === 'app' ? 'تطبيق Android • إصدار ' + (latest.lastLogoutAppVersion || 'غير متاح') + ' • Build ' + (latest.lastLogoutAppBuild || 'غير متاح') : latest.lastLogoutSource === 'browser' ? 'متصفح' : 'مصدر غير متاح');
        const lastActivity = clientProfileDate(item.accountActivity?.lastActivityAt);
        const activitySource = item.activityDataSource === 'legacy-technician-stats' ? 'من سجل النشاط القديم للفني' : item.activityDataSource === 'historical-order' ? 'مستنتج من آخر طلب مسجل' : item.activityDataSource === 'account-activity' ? 'سجل نشاط مباشر' : 'لا يوجد تاريخ نشاط محفوظ';
        const id = String(item._id || '');
        const open = item.role === 'fanni' ? 'openFanniUnifiedProfile' : 'openClientProfile';
        return '<article class="rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"><div class="min-w-0"><div class="flex flex-wrap gap-2 items-center"><strong>' + clientProfileValue(item.name) + '</strong><span class="text-[10px] rounded-full bg-slate-100 px-2 py-1">' + roleName + '</span><span class="text-[10px] rounded-full bg-blue-50 px-2 py-1">' + sourceName + '</span></div><p dir="ltr" class="text-xs text-slate-500 mt-1">' + clientProfileValue(item.phone) + '</p><p class="text-[11px] text-slate-600 mt-1">المصدر الحالي: ' + clientProfileValue(sourceName) + ' • ' + clientProfileValue(registrationName) + '</p><p class="text-[11px] text-slate-600 mt-1">نسخة التطبيق: ' + clientProfileValue(versionName) + ' • Build: ' + clientProfileValue(buildName) + ' • آخر نشاط: ' + lastActivity + ' (' + activitySource + ')</p><p class="text-[11px] text-slate-500">آخر دخول: ' + lastLogin + ' • آخر خروج: ' + lastLogout + '</p></div><button type="button" class="pill-btn soft-btn shrink-0" onclick="' + open + '(\'' + encodeURIComponent(id) + '\')">فتح الملف الموحد</button></article>';
      }).join('');
    } catch (error) { results.innerHTML = '<p class="py-8 text-center text-sm text-red-600">' + escHtml(error.message || 'تعذر تحميل التقرير') + '</p>'; }
  };
  form.addEventListener('submit', event => { event.preventDefault(); load(); });
  load();
}