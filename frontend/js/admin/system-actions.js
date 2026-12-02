'use strict';

async function createAdminUser(){const fanniId=document.getElementById('new-admin-fanni')?.value;const role=document.getElementById('new-admin-role')?.value;if(!fanniId){showToast('اختار الفني الأول','error');return;}try{const data=await tryApi(['/api/admin/admin-users'],{method:'POST',body:JSON.stringify({fanniId,role})});showToast(data.message||'تمت ترقية الفني');await Promise.all([loadAdminUsers(),loadAll()]);}catch(e){showToast(e.message||'تعذرت الترقية','error');}}


async function saveAdminPermissions(id){const permissions={};for(const [key] of ADMIN_PERMISSION_SECTIONS){const read=document.querySelector(`input[data-user="${id}"][data-admin-permission="${key}"][data-mode="read"]`)?.checked===true;const write=document.querySelector(`input[data-user="${id}"][data-admin-permission="${key}"][data-mode="write"]`)?.checked===true;permissions[key]={read:read||write,write};}try{const data=await tryApi([`/api/admin/admin-users/${encodeURIComponent(id)}/permissions`],{method:'PATCH',body:JSON.stringify({permissions})});showToast(data.message||'تم حفظ الصلاحيات');await loadAdminUsers();}catch(e){showToast(e.message||'تعذر حفظ الصلاحيات','error');}}


async function changeAdminRole(id){const role=document.getElementById('admin-role-'+id)?.value;if(!role)return;try{const data=await tryApi([`/api/admin/admin-users/${encodeURIComponent(id)}/role`],{method:'PATCH',body:JSON.stringify({role})});showToast(data.message||'تم تغيير المنصب');await loadAdminUsers();}catch(e){showToast(e.message||'تعذر تغيير المنصب','error');}}


async function revokeAdminRole(id){if(!confirm('سحب الصلاحية الإدارية؟ حساب الفني سيظل موجودًا ويعمل كالمعتاد.'))return;try{const data=await tryApi([`/api/admin/admin-users/${encodeURIComponent(id)}`],{method:'DELETE'});showToast(data.message||'تم سحب الصلاحية');await Promise.all([loadAdminUsers(),loadAll()]);}catch(e){showToast(e.message||'تعذر سحب الصلاحية','error');}}


async function loadAuditLogs(){const btn=document.getElementById('audit-filter-btn');if(btn)btn.disabled=true;try{const date=String(document.getElementById('audit-date')?.value||state.auditDate||'');state.auditDate=date;const data=await tryApi(['/api/admin/audit-logs'+(date?'?date='+encodeURIComponent(date):'')],{method:'GET'});state.auditLogs=extractList(data,['logs','items']);if(state.tab==='security')render();}catch(e){state.auditLogs=[];showToast(e.message||'تعذر تحميل سجل التدقيق','error');if(state.tab==='security')render();}finally{if(btn)btn.disabled=false;}}


async function loadPricing(){try{const data=await tryApi(['/api/admin/pricing'],{method:'GET'});state.pricing=data.pricing||{};state.pricingHistory=Array.isArray(data.history)?data.history:[];if(state.tab==='pricing')render();}catch(e){showToast(e.message||'تعذر تحميل الأسعار','error');}}


async function savePricing(){const raw={check:document.getElementById('price-check')?.value,commission:document.getElementById('price-commission')?.value,minOffer:document.getElementById('price-min')?.value,maxOffer:document.getElementById('price-max')?.value};const values={check:Number(raw.check),commission:Number(raw.commission),minOffer:Number(raw.minOffer),maxOffer:Number(raw.maxOffer)};if(Object.values(values).some(v=>!Number.isFinite(v))||values.check<0||values.commission<0||values.commission>100||values.minOffer<1||values.maxOffer<values.minOffer)return showToast('راجع القيم: العمولة 0–100 والحدود السعرية صحيحة','error');const btn=document.getElementById('save-pricing-btn');if(btn)btn.disabled=true;try{const data=await tryApi(['/api/admin/pricing'],{method:'PUT',body:JSON.stringify(values)});state.pricing=data.pricing||values;state.pricingHistory=Array.isArray(data.history)?data.history:state.pricingHistory;showToast(data.message||'تم حفظ الأسعار');render();}catch(e){showToast(e.message||'تعذر حفظ الأسعار','error');}finally{if(btn)btn.disabled=false;}}


async function loadSettings(){try{const data=await tryApi(['/api/admin/settings'],{method:'GET'});state.settings=data.settings||state.settings;await loadWorkLeads(false);await loadAcquisitionComments(false);if(state.tab==='settings')render();}catch(e){showToast(e.message||'تعذر تحميل الإعدادات','error');}}


async function saveSettings(){
  const adminNotificationPreferences={};
  document.querySelectorAll('[data-admin-notification-pref]').forEach(input=>{
    const key=String(input.dataset.adminNotificationPref||'');
    if(key)adminNotificationPreferences[key]=input.checked===true;
  });
  const value={
    siteName:String(document.getElementById('setting-site-name')?.value||'').trim(),
    maintenance:!!document.getElementById('setting-maintenance')?.checked,
    maintenanceMessage:String(document.getElementById('setting-maintenance-message')?.value||'').trim(),
    maxFanniSignupAttempts:Number(document.getElementById('setting-signup-attempts')?.value),
    walletPhone1:String(document.getElementById('setting-wallet-phone-1')?.value||'').trim(),
    walletPhone2:String(document.getElementById('setting-wallet-phone-2')?.value||'').trim(),
    adminNotificationPreferences
  };
  if(value.siteName.length<2||value.maxFanniSignupAttempts<1||value.maxFanniSignupAttempts>100||!Number.isInteger(value.maxFanniSignupAttempts))return showToast('راجع اسم المنصة وحد محاولات التسجيل من 1 إلى 100','error');
  if(value.walletPhone1.length>20||value.walletPhone2.length>20)return showToast('رقم المحفظة لا يمكن أن يزيد عن 20 حرفًا','error');
  const btn=document.getElementById('save-settings-btn');if(btn)btn.disabled=true;
  try{
    const data=await tryApi(['/api/admin/settings'],{method:'PUT',body:JSON.stringify(value)});
    state.settings=data.settings||value;
    showToast(data.message||'تم حفظ الإعدادات');
    render();
  }catch(e){showToast(e.message||'تعذر حفظ الإعدادات','error');}
  finally{if(btn)btn.disabled=false;}
}


function renderReportResults(report){const root=document.getElementById('report-results');if(!root)return;const s=report?.summary;if(!s){root.innerHTML='<div class="premium-panel p-4 col-span-2 text-[11px] text-slate-500">لا توجد بيانات تقرير معروضة.</div>';return;}const cards=[['إجمالي الطلبات',s.totalOrders],['طلبات مكتملة',s.completedOrders],['طلبات ملغاة',s.cancelledOrders],['قيد المراجعة',s.pendingOrders],['منشورة / تستقبل عروضًا',s.publishedOrders],['الفنيون المعتمدون',s.approvedTechnicians],['العملاء النشطون',s.activeClients]];root.innerHTML=cards.map(([label,value])=>'<div class="stat-card"><p class="text-[22px] font-black">'+Number(value||0)+'</p><p class="text-[10px] font-bold text-slate-500">'+escHtml(label)+'</p></div>').join('')+'<div class="premium-panel p-4 col-span-2"><p class="text-[12px] font-black mb-3">أكثر الخدمات طلبًا</p>'+((report.topServices||[]).length?(report.topServices||[]).map(x=>'<div class="flex justify-between gap-3 py-2 border-b last:border-0 text-[11px]"><span>'+escHtml(x.service)+'</span><strong>'+Number(x.count||0)+'</strong></div>').join(''):'<p class="text-[11px] text-slate-500">لا توجد طلبات ضمن الفلاتر المحددة.</p>')+'</div>';}


async function generateReport(){const startDate=String(document.getElementById('report-start-date')?.value||'');const endDate=String(document.getElementById('report-end-date')?.value||'');const service=String(document.getElementById('report-service')?.value||'').trim();const area=String(document.getElementById('report-area')?.value||'').trim();if(startDate&&endDate&&startDate>endDate)return showToast('تاريخ البداية لا يمكن أن يكون بعد تاريخ النهاية','error');const btn=document.getElementById('generate-report-btn');if(btn)btn.disabled=true;const status=document.getElementById('report-status');if(status)status.textContent='جاري جلب التقرير من قاعدة البيانات...';try{const data=await tryApi(['/api/admin/reports'],{method:'POST',body:JSON.stringify({startDate,endDate,service,area})});state.reports=data;renderReportResults(data);if(status)status.textContent='تم إنشاء التقرير: '+new Date(data.generatedAt||Date.now()).toLocaleString('ar-EG-u-ca-gregory',{calendar:'gregory',timeZone:'Africa/Cairo'});showToast(data.message||'تم إنشاء التقرير');}catch(e){if(status)status.textContent=e.message||'تعذر إنشاء التقرير';showToast(e.message||'تعذر إنشاء التقرير','error');}finally{if(btn)btn.disabled=false;}}


async function exportReport(){const report=state.reports;if(!report?.summary)return showToast('أنشئ التقرير أولًا قبل التصدير','error');const rows=[['المؤشر','القيمة'],['إجمالي الطلبات',report.summary.totalOrders],['طلبات مكتملة',report.summary.completedOrders],['طلبات ملغاة',report.summary.cancelledOrders],['قيد المراجعة',report.summary.pendingOrders],['منشورة / تستقبل عروضًا',report.summary.publishedOrders],['الفنيون المعتمدون',report.summary.approvedTechnicians],['العملاء النشطون',report.summary.activeClients],[],['الخدمة','عدد الطلبات'],...(report.topServices||[]).map(x=>[x.service,x.count])];const csv='\\uFEFF'+rows.map(row=>row.map(cell=>'"'+String(cell??'').replace(/"/g,'""')+'"').join(',')).join('\\r\\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download='sonaa-report-'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);showToast('تم تجهيز ملف CSV لفتحه في Excel');}
