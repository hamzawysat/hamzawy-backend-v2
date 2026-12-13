'use strict';

async function assignOrder(sn){
  const order=state.orders.find(o=>String(o.sn||'').toUpperCase()===String(sn||'').toUpperCase());
  const offers=Array.isArray(order?.offers)?order.offers:[];
  if(!order||!offers.length)return showToast('لا توجد عروض فنيين على الطلب لتعيين أحدهم','error');
  const choices=offers.map((o,i)=>(i+1)+') '+String(o.fanniName||'فني')+' — '+String(o.price||'')+' جنيه').join('\n');
  const raw=prompt('اختار رقم العرض لتعيين الفني. سيتم خصم عمولة المنصة من محفظته بعد التأكيد:\n'+choices,'1');
  if(raw===null)return;
  const choice=Number(raw);
  if(!Number.isInteger(choice)||choice<1||choice>offers.length)return showToast('رقم العرض غير صحيح','error');
  const offer=offers[choice-1];
  if(!offer._id)return showToast('معرّف العرض غير متاح؛ حدّث الطلب وحاول مرة أخرى','error');
  const reason=prompt('سبب التعيين الإداري (مطلوب):','تعيين إداري بعد مراجعة العروض');
  if(reason===null)return;
  if(reason.trim().length<3)return showToast('اكتب سببًا واضحًا للتعيين','error');
  if(!confirm('تأكيد تعيين '+String(offer.fanniName||'الفني')+' على الطلب '+sn+'؟ سيتم تسجيل عمولة المنصة من محفظة الفني.'))return;
  try{
    const data=await tryApi(['/api/admin/orders/'+encodeURIComponent(sn)+'/assign'],{method:'POST',body:JSON.stringify({offerId:String(offer._id),reason:reason.trim()})});
    showToast(data.message||'تم تعيين الفني');
    await loadOrders();await loadAll();
  }catch(e){showToast(e.message||'تعذر تعيين الفني','error');}
}
async function saveOrderCorrection(sn){
  sn=String(sn||'').trim().toUpperCase();
  const getValue=(field)=>{const el=document.getElementById('edit-order-'+field+'-'+sn);return el?String(el.value||'').trim():'';};
  const payload={clientName:getValue('name'),clientPhone:getValue('phone'),service:getValue('service'),area:getValue('area'),address:getValue('address'),description:getValue('description'),budget:getValue('budget')};
  if(!payload.clientPhone||!payload.service||!payload.area){showToast('رقم العميل والخدمة والمنطقة حقول مطلوبة','error');return;}
  if(!/^01[0-9]{9}$/.test(normalizePhoneInput(payload.clientPhone))){showToast('رقم الموبايل غير صحيح؛ اكتب رقمًا مصريًا من 11 رقمًا','error');return;}
  try{
    const result=await tryApi([`/api/admin/orders/${encodeURIComponent(sn)}/correct`],{method:'PATCH',body:JSON.stringify(payload)});
    showToast(result.message||'تم حفظ تصحيح البيانات');
    delete state.pendingActions['order:'+sn];
    await loadOrders();
  }catch(e){showToast(e.message||'تعذر حفظ التصحيح','error');}
}
async function publishOrder(sn){sn=String(sn||'').trim().toUpperCase(); if(!/^SN\d{6}$/.test(sn)){showToast('كود الطلب غير صحيح','error');return;} if(state.publishingOrders.includes(sn))return; const order=state.orders.find(o=>String(o.sn||'').toUpperCase()===sn); if(!order){showToast('لم يتم العثور على الطلب','error');return;} if(order.status!=='قيد المراجعة'){showToast('الطلب ليس قيد المراجعة','warning');return;} if(!confirm(`هل تريد نشر الطلب ${sn} للفنيين؟`))return; state.publishingOrders.push(sn); render(); try{const result=await tryApi([`/api/orders/admin/${encodeURIComponent(sn)}/publish`],{method:'POST',body:JSON.stringify({})}); showToast(result.message||'تم نشر الطلب'); await loadOrders();}catch(e){showToast(e.message||'تعذر نشر الطلب','error');}finally{state.publishingOrders=state.publishingOrders.filter(item=>item!==sn); if(state.tab==='orders')render();}}
async function approveFanni(id){try{await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/approve`],{method:'POST',body:JSON.stringify({})}); showToast('تم قبول الفني'); await loadAll();}catch(e){showToast(e.message,'error')}}
async function rejectFanni(id){if(!confirm('هل تريد رفض هذا الفني؟'))return; try{await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/reject`],{method:'POST',body:JSON.stringify({})}); showToast('تم رفض الفني'); await loadAll();}catch(e){showToast(e.message,'error')}}
async function disableFanni(id){if(!confirm('هل تريد تعطيل هذا الفني؟'))return; try{await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/disable`],{method:'POST',body:JSON.stringify({})}); showToast('تم تعطيل الفني'); await loadAll();}catch(e){showToast(e.message,'error')}}
async function enableFanni(id){if(!confirm('هل تريد استعادة هذا الفني؟'))return; try{await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/enable`],{method:'POST',body:JSON.stringify({})}); showToast('تمت استعادة الفني'); await loadAll();}catch(e){showToast(e.message,'error')}}
async function deleteFanni(){return showToast('الحذف النهائي للفنيين متوقف. استخدم أرشفة الحساب مع كتابة السبب.','error');}
async function refundClientService(sn){
  sn=String(sn||'').trim().toUpperCase();
  if(!/^SN\d{6}$/.test(sn)){showToast('كود الطلب غير صحيح','error');return;}
  const order=(state.orders||[]).find(item=>String(item.sn||'').toUpperCase()===sn);
  if(!order||order.clientPaymentStatus!=='held'){showToast('لا يوجد مبلغ محجوز قابل للاسترداد لهذا الطلب','error');return;}
  state.orderRefunding=state.orderRefunding||{};
  if(state.orderRefunding[sn])return;
  const amount=Number(order.clientPaymentAmount||0);
  const reason=prompt('سبب استرداد قيمة الخدمة للعميل (مطلوب):','إلغاء الخدمة بعد حجز المبلغ');
  if(reason===null)return;
  if(reason.trim().length<3){showToast('سبب الاسترداد يجب ألا يقل عن 3 أحرف','error');return;}
  if(!confirm('تأكيد استرداد '+amount.toLocaleString('ar-EG')+' جنيه إلى محفظة العميل وإلغاء الطلب '+sn+'؟'))return;
  state.orderRefunding[sn]=true;
  try{
    const result=await tryApi([`/api/admin/client-wallet/orders/${encodeURIComponent(sn)}/refund`],{method:'POST',body:JSON.stringify({reason:reason.trim()})});
    showToast(result.message||'تم استرداد المبلغ إلى محفظة العميل','success');
    await loadOrders();
  }catch(e){showToast(e.message||'تعذر استرداد المبلغ','error');}
  finally{state.orderRefunding[sn]=false;}
}
async function confirmAdminOrderCompletion(sn){
  sn=String(sn||'').trim().toUpperCase();
  if(!/^SN\\d{6}$/.test(sn)){showToast('كود الطلب غير صحيح','error');return;}
  const order=(state.orders||[]).find(item=>String(item.sn||'').toUpperCase()===sn);
  if(!order||order.status!=='بانتظار تأكيد العميل'||!order.completionDeclaredAt||order.clientConfirmedAt){showToast('الطلب ليس بانتظار تأكيد إنهاء الخدمة','warning');return;}
  if(!confirm('تأكيد إنهاء الخدمة للطلب '+sn+' بواسطة الإدارة؟ سيتم إتاحة الفني لشغلانات جديدة، وتسوية المبلغ المحجوز إن وجد، وبدء ضمان 14 يومًا.'))return;
  try{
    const result=await tryApi([`/api/admin/orders/${encodeURIComponent(sn)}/confirm-completion`],{method:'POST',body:JSON.stringify({})});
    showToast(result.message||'تم تأكيد إنهاء الخدمة إداريًا','success');
    await loadOrders();
  }catch(e){showToast(e.message||'تعذر تأكيد إنهاء الخدمة','error');}
}
async function cancelOrder(sn){
  sn=String(sn||'').trim().toUpperCase();
  if(!/^SN\d{6}$/.test(sn)){showToast('كود الطلب غير صحيح','error');return;}
  const reason=prompt('سبب إلغاء الطلب (اختياري):','إلغاء إداري');
  if(reason===null)return;
  if(!confirm(`تأكيد إلغاء الطلب ${sn}؟`))return;
  try{
    const result=await tryApi([`/api/admin/orders/${encodeURIComponent(sn)}/cancel`],{method:'POST',body:JSON.stringify({reason:reason.trim()})});
    showToast(result.message||'تم إلغاء الطلب');
    await loadOrders();
  }catch(e){showToast(e.message||'تعذر إلغاء الطلب','error');}
}
async function archiveOrder(sn){
  sn=String(sn||'').trim().toUpperCase();
  if(!/^SN\d{6}$/.test(sn)){showToast('كود الطلب غير صحيح','error');return;}
  const reason=prompt('ملاحظة الأرشفة (اختياري):','أرشفة إدارية');
  if(reason===null)return;
  if(!confirm(`تأكيد أرشفة الطلب ${sn}؟`))return;
  try{
    const result=await tryApi([`/api/admin/orders/${encodeURIComponent(sn)}/archive`],{method:'POST',body:JSON.stringify({reason:reason.trim()})});
    showToast(result.message||'تمت أرشفة الطلب');
    await loadOrders();
  }catch(e){showToast(e.message||'تعذرت أرشفة الطلب','error');}
}
async function deleteOrder(sn){sn=String(sn||'').trim().toUpperCase(); if(!/^SN\d{6}$/.test(sn)){showToast('كود الطلب غير صحيح','error');return;} if(state.deletingItems.includes('order:'+sn))return; const order=state.orders.find(item=>String(item.sn||'').trim().toUpperCase()===sn); if(!order){showToast('لم يتم العثور على الطلب','error');return;} if(!confirm(`تأكيد حذف الطلب ${sn} نهائي؟`))return; state.deletingItems.push('order:'+sn); render(); try{const result=await tryApi([`/api/admin/orders/${encodeURIComponent(sn)}`],{method:'DELETE'}); showToast(result.message||'تم حذف الطلب'); await loadOrders();}catch(e){showToast(e.message||'تعذر حذف الطلب','error');}finally{state.deletingItems=state.deletingItems.filter(item=>item!=='order:'+sn); if(state.tab==='orders')render();}}
async function deleteClient(){const input=document.getElementById('delete-client-phone'); if(!input){showToast('خانة رقم الهاتف غير موجودة','error');return;} const rawPhone=String(input.value||'').trim(); const phone=normalizePhoneInput(rawPhone); if(!phone){showToast('اكتب رقم الموبايل','error');return;} if(!/^01[0-9]{9}$/.test(phone)){showToast('رقم الموبايل غير صحيح','error');return;} const deleteKey='client:'+phone; if(state.deletingItems.includes(deleteKey))return; if(!confirm(`حذف طلبات الرقم ${phone}؟`))return; state.deletingItems.push(deleteKey); try{const result=await tryApi([`/api/admin/clients/${encodeURIComponent(phone)}`],{method:'DELETE'}); showToast(result.message||'تم تنفيذ الحذف'); if(document.getElementById('delete-client-phone'))document.getElementById('delete-client-phone').value=''; await loadOrders();}catch(e){showToast(e.message||'تعذر الحذف','error');}finally{state.deletingItems=state.deletingItems.filter(item=>item!==deleteKey); if(state.tab==='orders')render();}}
async function setBalance(id){const input=document.getElementById('bal-'+id); if(!input)return showToast('خانة الرصيد غير موجودة','error'); const amount=input.value; if(amount===''||!Number.isFinite(Number(amount))||Number(amount)<0){return showToast('اكتب مبلغًا صحيحًا','error');} if(!confirm(`تعيين رصيد الفني إلى ${amount} جنيه؟`))return; try{const res=await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/set-balance`],{method:'POST',body:JSON.stringify({amount:Number(amount)})}); showToast(res.message||`تم تعيين الرصيد`); await loadAll();}catch(e){showToast(e.message,'error')}}
async function addBalance(id){const input=document.getElementById('bal-'+id); if(!input)return showToast('خانة الرصيد غير موجودة','error'); const amount=input.value; if(amount===''||!Number.isFinite(Number(amount))||Number(amount)<=0){return showToast('اكتب مبلغًا صحيحًا','error');} if(!confirm(`إضافة ${amount} جنيه؟`))return; try{const res=await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/add-balance`],{method:'POST',body:JSON.stringify({amount:Number(amount)})}); showToast(res.message||'تمت الإضافة'); await loadAll();}catch(e){showToast(e.message,'error')}}
async function approveTopup(id){if(!confirm('تأكيد قبول طلب الشحن؟'))return; try{const res=await tryApi([`/api/admin/topup-requests/${encodeURIComponent(id)}/approve`],{method:'POST',body:JSON.stringify({})}); showToast(res.message||'تم قبول الشحن'); await loadAll();}catch(e){showToast(e.message,'error')}}
async function rejectTopup(id){if(!confirm('هل تريد رفض طلب الشحن؟'))return; try{await tryApi([`/api/admin/topup-requests/${encodeURIComponent(id)}/reject`],{method:'POST',body:JSON.stringify({})}); showToast('تم رفض الشحن'); await loadAll();}catch(e){showToast(e.message,'error');}}
function goBack(){if(state.pageMode==='section'){state.pageMode='home';state.dropdowns={};state.pendingActions={};render();return;}window.location.href='/';}
function goFanni(){window.location.href='/fanni';}
function logout(){clearToken(); state.pageMode='home'; state.fannis=[]; state.filtered=[]; state.topups=[]; state.filteredTopups=[]; state.orders=[]; state.filteredOrders=[]; state.complaints=[]; state.filteredComplaints=[]; state.services=[]; state.filteredServices=[]; state.clients=[]; state.filteredClients=[]; state.servicesLoading=false; state.servicesError=''; state.openServices={}; state.dropdowns={}; state.pendingActions={}; state.errors={fannis:'',topups:'',orders:'',complaints:'',services:'',clients:''}; state.error=''; state.loading=false; state.loadingOrders=false; state.publishingOrders=[]; state.deletingItems=[]; state.adminEmail=''; state.adminPass=''; state.search=''; state.tab='dashboard'; render();}
async function loadComplaints(){if(!getToken())return; state.loadingComplaints=true; state.errors.complaints=''; render(); try{const data=await tryApi(['/api/admin/complaints'],{method:'GET'}); state.complaints=extractList(data,['complaints','items']); applyComplaintFilter();}catch(e){state.complaints=[]; state.filteredComplaints=[]; state.errors.complaints=e.message||'تعذر تحميل الشكاوى'; render();}finally{state.loadingComplaints=false; if(state.tab==='complaints')render();}}
async function saveComplaint(id){id=String(id||'').trim(); if(!/^[a-f0-9]{24}$/i.test(id)){showToast('معرّف الشكوى غير صالح','error');return;} const statusEl=document.getElementById('complaint-status-'+id); const noteEl=document.getElementById('complaint-note-'+id); const responseEl=document.getElementById('complaint-response-'+id); if(!statusEl||!noteEl||!responseEl){showToast('تعذر قراءة بيانات الشكوى','error');return;} const status=statusEl.value; if(state.deletingItems.includes('complaint:'+id))return; state.deletingItems.push('complaint:'+id); render(); try{const result=await tryApi(['/api/admin/complaints/'+encodeURIComponent(id)],{method:'PATCH',body:JSON.stringify({status:status,adminNote:noteEl.value.trim(),adminResponse:responseEl.value.trim()})}); const updated=result.complaint||result.data||result; const index=state.complaints.findIndex(c=>String(c._id||c.id||'')===id); if(index>=0)state.complaints[index]={...state.complaints[index],...updated}; showToast(result.message||'تم تحديث الشكوى'); applyComplaintFilter();}catch(e){showToast(e.message||'تعذر تحديث الشكوى','error');}finally{state.deletingItems=state.deletingItems.filter(x=>x!=='complaint:'+id); if(state.tab==='complaints')render();}}

// --- إدارة الفنيين: المستويات والشارات والملاحظات وحدود الاستقبال ---
async function updateFanniLevel(id,level){try{const res=await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/level`],{method:'PATCH',body:JSON.stringify({level})}); showToast(res.message||'تم تحديث المستوى'); await loadAll();}catch(e){showToast(e.message||'تعذر تحديث المستوى','error');}}
async function toggleTrustBadge(id){try{const res=await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/badge`],{method:'PATCH',body:JSON.stringify({badge:'trusted'})}); showToast(res.message||'تم تحديث الشارة'); await loadAll();}catch(e){showToast(e.message||'تعذر تحديث الشارة','error');}}
async function saveFanniNote(id){const el=document.getElementById('note-'+id); if(!el)return; const note=String(el.value||'').trim(); if(!note)return showToast('اكتب الملاحظة قبل الحفظ','error'); try{const result=await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/note`],{method:'PATCH',body:JSON.stringify({note})}); showToast(result.message||'تم حفظ الملاحظة'); await loadAll();}catch(e){showToast(e.message||'تعذر حفظ الملاحظة','error');}}
async function saveFanniLimit(id){const el=document.getElementById('limit-'+id);const dailyEl=document.getElementById('daily-limit-'+id);const blockEl=document.getElementById('limit-block-'+id);if(!el||!dailyEl||!blockEl)return showToast('حقول حدود الفني غير مكتملة','error');const raw=String(el.value||'').trim(),dailyRaw=String(dailyEl.value||'').trim();const maxOffers=Number(raw),dailyLimit=Number(dailyRaw),isLimited=blockEl.checked;if(raw===''||!Number.isInteger(maxOffers)||maxOffers<0||maxOffers>1000)return showToast('حد العروض النشطة لازم يكون رقمًا من 0 إلى 1000','error');if(dailyRaw===''||!Number.isInteger(dailyLimit)||dailyLimit<0||dailyLimit>100)return showToast('حد العروض خلال آخر 24 ساعة لازم يكون رقمًا من 0 إلى 100','error');const reason=prompt('سبب تحديث حدود استقبال العروض:','تعديل من لوحة الإدارة');if(reason===null)return;if(reason.trim().length<2)return showToast('اكتب سببًا واضحًا للتعديل','error');if(!confirm('حفظ حدود الفني؟ الحد النشط: '+maxOffers+' عرض، وحد آخر 24 ساعة: '+dailyLimit+' عرض، '+(isLimited?'مع إيقاف استقبال العروض بالكامل.':'مع السماح باستقبال العروض ضمن الحدود.')))return;try{const result=await tryApi([`/api/admin/fannis/${encodeURIComponent(id)}/limit`],{method:'PATCH',body:JSON.stringify({maxOffers,dailyLimit,isLimited,reason:reason.trim()})});showToast(result.message||'تم حفظ حدود الاستقبال');await loadAll();}catch(e){showToast(e.message||'تعذر حفظ حدود الاستقبال','error');}}
async function saveFanniProfileControls(id){const scoreEl=document.getElementById('trust-score-'+id),verifiedEl=document.getElementById('verified-'+id),featuredEl=document.getElementById('featured-'+id),untilEl=document.getElementById('featured-until-'+id);if(!scoreEl||!verifiedEl||!featuredEl||!untilEl)return showToast('حقول الثقة والظهور غير مكتملة','error');const raw=String(scoreEl.value||'').trim(),trustScore=Number(raw);if(raw===''||!Number.isInteger(trustScore)||trustScore<0||trustScore>100)return showToast('درجة الثقة لازم تكون رقمًا صحيحًا من 0 إلى 100','error');const isVerified=verifiedEl.checked,isFeatured=featuredEl.checked,featuredUntil=String(untilEl.value||'').trim()||null;if(!confirm('حفظ درجة الثقة وحالة التحقق والظهور لهذا الفني؟'))return;try{const result=await tryApi(['/api/admin/fannis/'+encodeURIComponent(id)+'/profile-controls'],{method:'PATCH',body:JSON.stringify({trustScore,isVerified,isFeatured,featuredUntil})});showToast(result.message||'تم حفظ إعدادات الثقة والظهور');await loadAll();}catch(e){showToast(e.message||'تعذر حفظ إعدادات الثقة والظهور','error');}}
async function loadAdminUsers(){state.adminUsersLoading=true;if(state.tab==='roles')render();try{const data=await tryApi(['/api/admin/admin-users'],{method:'GET'});state.adminUsers=extractList(data,['users','items']);}catch(e){state.adminUsers=[];showToast(e.message||'تعذر تحميل المناصب','error');}finally{state.adminUsersLoading=false;if(state.tab==='roles')render();}}

// Admin-only profile editor: use the same official catalogs as technician registration.
window.openFanniProfileEditor=async function(id){
 id=String(id||'').trim();if(!id)return showToast('معرّف الفني غير موجود','error');
 if(typeof canWriteTab==='function'&&!canWriteTab('fannis'))return showToast('لا تملك صلاحية تعديل بيانات الفنيين','error');
 const old=document.getElementById('admin-fanni-profile-modal');if(old)old.remove();
 const modal=document.createElement('div');modal.id='admin-fanni-profile-modal';modal.className='fixed inset-0 z-[190] flex items-center justify-center bg-slate-950/60 p-3';
 modal.innerHTML='<section dir="rtl" class="w-full max-w-2xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl"><div class="flex items-center justify-between border-b pb-3"><div><h2 class="font-black">تعديل بيانات الفني من الإدارة</h2><p class="mt-1 text-xs text-slate-500">اختار من قوائم المناطق والخدمات المعتمدة</p></div><button type="button" data-close class="rounded-lg bg-slate-100 px-3 py-2">✕</button></div><div id="admin-fanni-editor-body" class="py-4 text-sm text-slate-500">جاري تحميل البيانات والقوائم...</div></section>';
 document.body.appendChild(modal);const close=()=>modal.remove();modal.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',close));modal.addEventListener('click',e=>{if(e.target===modal)close();});
 const body=modal.querySelector('#admin-fanni-editor-body');
 try{
  const results=await Promise.all([tryApi(['/api/admin/fannis/'+encodeURIComponent(id)+'/profile']),tryApi(['/api/areas']),tryApi(['/api/services'])]);
  const f=results[0].fanni||results[0],areas=Array.isArray(results[1].areas)?results[1].areas:[],cats=Array.isArray(results[2].categories)?results[2].categories:[];
  if(!f||!f._id||!areas.length||!cats.length)throw new Error('تعذر تحميل بيانات الفني أو القوائم المعتمدة.');
  const normalizeService=value=>String(value||'').normalize('NFC').trim().replace(/\s+/g,' ');
  const activeServiceKeys=new Set(cats.flatMap(cat=>Array.isArray(cat.services)?cat.services:[]).map(normalizeService));
  const historicalSpecialties=[...new Set((Array.isArray(f.specialties)?f.specialties:[]).filter(value=>!activeServiceKeys.has(normalizeService(value))))];
  const esc=escHtml,chosenAreas=new Set(f.areas||[]),chosenServices=new Set(f.specialties||[]);
  const areaOptions=areas.map(a=>'<label class="flex items-center gap-2 rounded-lg border p-2 text-[11px]"><input type="checkbox" name="admin-fanni-area" value="'+esc(a)+'" '+(chosenAreas.has(a)?'checked':'')+'><span>'+esc(a)+'</span></label>').join('');
  const serviceOptions=cats.map(cat=>'<details class="mb-2 rounded-xl border overflow-hidden"><summary class="cursor-pointer bg-slate-50 p-3 text-xs font-black">'+esc(cat.emoji||'')+' '+esc(cat.label)+' <span class="text-slate-500">('+cat.services.filter(s=>chosenServices.has(s)).length+' مختار)</span></summary><div class="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3">'+cat.services.map(s=>'<label class="flex items-center gap-2 rounded-lg border p-2 text-[11px]"><input type="checkbox" name="admin-fanni-service" value="'+esc(s)+'" '+(chosenServices.has(s)?'checked':'')+'><span>'+esc(s)+'</span></label>').join('')+'</div></details>').join('');
  body.innerHTML='<form id="admin-fanni-edit-form" class="space-y-4"><label class="block text-xs font-black">رقم الهاتف<input id="admin-fanni-edit-phone" class="field mt-1" inputmode="numeric" maxlength="11" required value="'+esc(f.phone||'')+'"></label><section class="rounded-xl border p-3"><div class="mb-2 text-xs font-black">مناطق العمل * — اختر حتى 30 منطقة</div><input id="admin-fanni-area-search" class="field mb-2" placeholder="ابحث عن منطقة..."><div id="admin-fanni-area-options" class="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto">'+areaOptions+'</div></section><section class="rounded-xl border p-3"><div class="mb-2 text-xs font-black">الخدمات والتخصصات * — اختر حتى 20 خدمة</div>'+serviceOptions+'</section><div class="flex flex-wrap gap-2"><button id="admin-fanni-edit-save" type="submit" class="primary-pill pill-btn flex-1">حفظ كل البيانات</button><button id="admin-fanni-service-areas-save" type="button" class="soft-btn pill-btn flex-1">حفظ الخدمات والمناطق فقط</button><button type="button" data-close class="soft-btn pill-btn">إلغاء</button></div></form>';
  const serviceAreasSave=body.querySelector('#admin-fanni-service-areas-save');
  serviceAreasSave.addEventListener('click',async()=>{
   const selectedAreas=[...body.querySelectorAll('input[name="admin-fanni-area"]:checked')].map(x=>x.value);
   const specialties=[...body.querySelectorAll('input[name="admin-fanni-service"]:checked')].map(x=>x.value);
   if(!selectedAreas.length||selectedAreas.length>30)return showToast('اختار من منطقة إلى 30 منطقة من القائمة','error');
   if(!specialties.length||specialties.length>20)return showToast('اختار من خدمة إلى 20 خدمة من القائمة','error');
   serviceAreasSave.disabled=true;serviceAreasSave.textContent='جاري حفظ المناطق والخدمات...';
   try{
    const result=await tryApi(['/api/admin/fannis/'+encodeURIComponent(id)+'/service-areas'],{method:'PATCH',body:JSON.stringify({specialties,areas:selectedAreas})});
    const verify=await tryApi(['/api/admin/fannis/'+encodeURIComponent(id)+'/profile']),saved=verify.fanni||verify;
    const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
    const expectedSpecialties=[...new Set([...historicalSpecialties,...specialties])];
    if(!same(saved.specialties||[],expectedSpecialties)||!same(saved.areas||[],selectedAreas))throw new Error('الحفظ لم يتأكد: الخدمات أو المناطق المسترجعة لا تطابق التعديلات.');
    close();showToast(result.message||'تم تحديث خدمات ومناطق الفني');if(typeof loadAll==='function')await loadAll();
   }catch(error){showToast(error.message||'تعذر حفظ الخدمات والمناطق','error');}
   finally{if(serviceAreasSave.isConnected){serviceAreasSave.disabled=false;serviceAreasSave.textContent='حفظ الخدمات والمناطق فقط';}}
  });
  const search=body.querySelector('#admin-fanni-area-search');search.addEventListener('input',()=>{const q=search.value.trim().toLocaleLowerCase('ar');body.querySelectorAll('#admin-fanni-area-options label').forEach(label=>{label.hidden=!label.textContent.toLocaleLowerCase('ar').includes(q);});});
  body.querySelector('#admin-fanni-edit-form').addEventListener('submit',async e=>{
   e.preventDefault();const phone=normalizePhoneInput(body.querySelector('#admin-fanni-edit-phone').value);
   const selectedAreas=[...body.querySelectorAll('input[name="admin-fanni-area"]:checked')].map(x=>x.value);
   const specialties=[...body.querySelectorAll('input[name="admin-fanni-service"]:checked')].map(x=>x.value);
   if(!/^01[0-9]{9}$/.test(phone))return showToast('رقم الهاتف لازم يكون 11 رقمًا ويبدأ بـ 01','error');
   if(!selectedAreas.length||selectedAreas.length>30)return showToast('اختار من منطقة إلى 30 منطقة من القائمة','error');
   if(!specialties.length||specialties.length>20)return showToast('اختار من خدمة إلى 20 خدمة من القائمة','error');
   const save=body.querySelector('#admin-fanni-edit-save');save.disabled=true;save.textContent='جاري الحفظ...';
   try{
    const result=await tryApi(['/api/admin/fannis/'+encodeURIComponent(id)+'/profile'],{method:'PATCH',body:JSON.stringify({phone,specialties,areas:selectedAreas})});
    const expectedSpecialties=[...new Set([...historicalSpecialties,...specialties])];
    const verify=await tryApi(['/api/admin/fannis/'+encodeURIComponent(id)+'/profile']),saved=verify.fanni||verify;
    const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
    if(String(saved.phone)!==phone||!same(saved.specialties||[],expectedSpecialties)||!same(saved.areas||[],selectedAreas))throw new Error('الحفظ لم يتأكد: البيانات المسترجعة لا تطابق التعديلات.');
    close();showToast(result.message||'تم حفظ بيانات الفني مباشرة من الإدارة');if(typeof loadAll==='function')await loadAll();
   }catch(error){showToast(error.message||'تعذر حفظ بيانات الفني','error');}
   finally{if(save.isConnected){save.disabled=false;save.textContent='حفظ التعديلات';}}
  });
 }catch(error){body.className='py-4 text-sm font-bold text-red-700';body.textContent=error.message||'تعذر تحميل بيانات الفني والقوائم.';}
};



// Display sensitive technician identity images only after an authenticated admin request.
window.viewFanniIdentityCard=async function(id){
 id=String(id||'').trim();if(!/^[a-f0-9]{24}$/i.test(id))return showToast('معرّف الفني غير صحيح','error');
 const old=document.getElementById('admin-fanni-identity-modal');if(old)old.remove();
 const modal=document.createElement('div');modal.id='admin-fanni-identity-modal';modal.className='fixed inset-0 z-[210] flex items-center justify-center bg-slate-950/70 p-3';
 modal.innerHTML='<section dir="rtl" class="w-full max-w-3xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl"><div class="flex items-center justify-between border-b pb-3"><div><h2 class="font-black">صور الفني</h2><p class="mt-1 text-xs text-slate-500">الصورة الشخصية وصورتا البطاقة — صور سرية متاحة للإدارة للمراجعة فقط.</p></div><button type="button" data-close class="rounded-lg bg-slate-100 px-3 py-2">إغلاق ✕</button></div><div class="grid grid-cols-1 sm:grid-cols-3 gap-4 py-4"><div><p class="mb-2 text-xs font-black">الصورة الشخصية</p><div id="fanni-id-profile" class="rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500">جاري تحميل الصورة...</div></div><div><p class="mb-2 text-xs font-black">البطاقة — الوجه الأمامي</p><div id="fanni-id-front" class="rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500">جاري تحميل الصورة...</div></div><div><p class="mb-2 text-xs font-black">البطاقة — الوجه الخلفي</p><div id="fanni-id-back" class="rounded-xl bg-slate-50 p-3 text-center text-xs text-slate-500">جاري تحميل الصورة...</div></div></div></section>';
 document.body.appendChild(modal);const urls=[];const close=()=>{urls.forEach(url=>URL.revokeObjectURL(url));modal.remove();};modal.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',close));modal.addEventListener('click',event=>{if(event.target===modal)close();});
 try{
  for(const side of ['profile','front','back']){
   const imagePath=side==='profile'?'/api/fanni/admin/'+encodeURIComponent(id)+'/photo':'/api/fanni/admin/'+encodeURIComponent(id)+'/identity/'+side;
   const response=await fetch(BASE_URL+imagePath,{headers:{Authorization:'Bearer '+getToken()},credentials:'omit'});
   if(!response.ok){
    const target=modal.querySelector('#fanni-id-'+side);
    target.textContent=response.status===404?'الصورة غير متاحة لهذا الحساب.':'تعذر تحميل الصورة.';
    continue;
   }
   const blob=await response.blob();const url=URL.createObjectURL(blob);urls.push(url);
   const target=modal.querySelector('#fanni-id-'+side);target.innerHTML='';const image=document.createElement('img');image.src=url;image.alt=side==='profile'?'الصورة الشخصية للفني':side==='front'?'الوجه الأمامي للبطاقة':'الوجه الخلفي للبطاقة';image.className=side==='profile'?'mx-auto h-44 w-44 rounded-full object-cover':'mx-auto max-h-[55vh] w-full rounded-lg object-contain';target.appendChild(image);
  }
 }catch(error){showToast(error.message||'تعذر تحميل صور البطاقة','error');close();}
};
