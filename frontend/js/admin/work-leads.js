'use strict';

function renderWorkLeadsPanel(){
  var terms=Array.isArray(state.workLeadSearchTerms)?state.workLeadSearchTerms:[];
  var leads=Array.isArray(state.workLeads)?state.workLeads:[];
  var category=state.workLeadCategory||'all';
  var visible=category==='all'?leads:leads.filter(function(item){return item.category===category;});
  var dateLabel=function(value){try{return new Date(value).toLocaleString('ar-EG-u-ca-gregory',{calendar:'gregory',timeZone:'Africa/Cairo'});}catch(_){return '—';}};
  var termHtml=terms.map(function(term,index){return '<span class="inline-flex items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-bold">'+escHtml(term)+'<button type="button" onclick="removeWorkLeadTerm('+index+')" aria-label="حذف كلمة البحث" class="font-black text-red-600">×</button></span>';}).join('');
  var searchHtml=terms.map(function(term){return '<button type="button" data-lead-term="'+escHtml(term)+'" onclick="openFacebookLeadSearch(this.dataset.leadTerm)" class="rounded-xl border px-3 py-2 text-[10px] font-black">افتح البحث: '+escHtml(term)+'</button>';}).join('');
  var cards=visible.map(function(lead){
    var source=lead.sourceLabel||({facebook:'فيسبوك',manual:'إدخال يدوي',other:'مصدر آخر'}[lead.source]||'غير محدد');
    var phone=String(lead.phone||'');
    var url=String(lead.sourceUrl||'');
    return '<article class="rounded-xl border p-3 space-y-2"><p class="text-[12px] font-black">'+escHtml(lead.description)+'</p><div class="grid grid-cols-2 gap-2 text-[10px] text-slate-600"><p>المنطقة: <b>'+escHtml(lead.area)+'</b></p><p>من إمتى: <b>'+escHtml(dateLabel(lead.createdAt))+'</b></p><p>المصدر: <b>'+escHtml(source)+'</b></p><p>التصنيف: <b>'+escHtml(lead.category)+'</b></p></div>'+(lead.convertedOrderSN?'<p class="text-[10px] font-black text-emerald-700">تم تحويله إلى الطلب '+escHtml(lead.convertedOrderSN)+'</p>':'')+'<div class="grid grid-cols-3 gap-2"><button type="button" '+(url?'data-url="'+escHtml(url)+'"':'disabled')+' onclick="openWorkLeadSource(this.dataset.url)" class="rounded-lg border px-2 py-2 text-[10px] font-black disabled:opacity-40">افتح البوست</button><a '+(phone?'href="tel:'+escHtml(phone)+'"':'aria-disabled="true"')+' class="rounded-lg border px-2 py-2 text-center text-[10px] font-black '+(phone?'':'opacity-40 pointer-events-none')+'">اتصل</a><button type="button" '+(lead.convertedOrderSN?'disabled':'data-id="'+escHtml(lead._id)+'"')+' onclick="convertWorkLead(this.dataset.id)" class="rounded-lg bg-slate-900 px-2 py-2 text-[10px] font-black text-white disabled:opacity-40">حوله لطلب شغل</button></div></article>';
  }).join('');
  return '<div class="border-t pt-4 space-y-4" id="work-leads-admin"><div><p class="text-[13px] font-black">تنبيهات الشغل / ليدات جديدة</p><p class="text-[10px] text-slate-500 mt-1">بحث يدوي وتسجيل فرص الشغل التي يعثر عليها الأدمن. لا يتم جمع أي بيانات تلقائيًا من فيسبوك.</p></div><div class="rounded-xl border p-3 space-y-3"><p class="text-[11px] font-black">كلمات البحث</p><div class="flex flex-wrap gap-2">'+(termHtml||'<span class="text-[10px] text-slate-500">لا توجد كلمات بحث.</span>')+'</div><div class="flex gap-2"><input id="new-work-lead-term" maxlength="100" class="field min-w-0 flex-1" placeholder="أضف كلمة بحث جديدة"><button type="button" onclick="addWorkLeadTerm()" class="rounded-xl bg-slate-900 px-4 text-white text-[10px] font-black">إضافة</button></div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2">'+searchHtml+'</div></div><div class="rounded-xl border p-3 space-y-3"><p class="text-[11px] font-black">تسجيل ليد يدويًا</p><label class="block text-[10px] font-bold">هو طالب إيه؟<textarea id="work-lead-description" rows="2" maxlength="1000" class="field mt-1" placeholder="وصف طلب العميل أو نص البوست"></textarea></label><div class="grid grid-cols-1 sm:grid-cols-2 gap-2"><label class="block text-[10px] font-bold">نوع الشغل<select id="work-lead-category" class="field mt-1"><option value="كاميرات">كاميرات</option><option value="دش">دش</option><option value="شاشات">شاشات</option><option value="نجار">نجار</option></select></label><label class="block text-[10px] font-bold">الخدمة المطلوبة<input id="work-lead-service" maxlength="100" class="field mt-1" placeholder="مثال: تركيب كاميرات مراقبة"></label><label class="block text-[10px] font-bold">المنطقة<input id="work-lead-area" maxlength="150" class="field mt-1" placeholder="الحي أو المنطقة"></label><label class="block text-[10px] font-bold">اسم صاحب الطلب (اختياري)<input id="work-lead-name" maxlength="80" class="field mt-1"></label><label class="block text-[10px] font-bold">رقم الهاتف (مطلوب للتحويل)<input id="work-lead-phone" maxlength="20" inputmode="tel" class="field mt-1" placeholder="01xxxxxxxxx"></label><label class="block text-[10px] font-bold">رابط البوست أو المصدر<input id="work-lead-url" maxlength="1000" type="url" class="field mt-1" placeholder="https://www.facebook.com/..."></label></div><div class="flex gap-2"><select id="work-lead-source" class="field flex-1"><option value="facebook">فيسبوك</option><option value="manual">إدخال يدوي</option><option value="other">مصدر آخر</option></select><input id="work-lead-source-label" maxlength="100" class="field flex-1" placeholder="اسم المجموعة أو المصدر"></div><button type="button" onclick="addWorkLead()" class="w-full h-11 rounded-full bg-slate-900 text-white text-[11px] font-black">حفظ الليد</button></div><div class="flex items-center justify-between gap-2"><p class="text-[12px] font-black">الليدات المسجلة ('+visible.length+')</p><button type="button" onclick="loadWorkLeads()" class="rounded-xl border px-3 py-2 text-[10px] font-black">تحديث</button></div><select class="field" onchange="filterWorkLeadCategory(this.value)"><option value="all" '+(category==='all'?'selected':'')+'>الكل</option><option value="كاميرات" '+(category==='كاميرات'?'selected':'')+'>كاميرات</option><option value="دش" '+(category==='دش'?'selected':'')+'>دش</option><option value="شاشات" '+(category==='شاشات'?'selected':'')+'>شاشات</option><option value="نجار" '+(category==='نجار'?'selected':'')+'>نجار</option></select><div class="space-y-3">'+(cards||'<p class="rounded-xl border p-4 text-center text-[10px] text-slate-500">لا توجد ليدات في هذا التصنيف.</p>')+'</div></div>';
}

async function loadWorkLeads(shouldRender){
  try{
    var result=await Promise.all([tryApi(['/api/admin/work-leads'],{method:'GET'}),tryApi(['/api/admin/work-leads/search-terms'],{method:'GET'})]);
    state.workLeads=Array.isArray(result[0].leads)?result[0].leads:[];
    state.workLeadSearchTerms=Array.isArray(result[1].terms)?result[1].terms:[];
  }catch(error){showToast(error.message||'تعذر تحميل ليدات الشغل','error');}
  if(shouldRender!==false&&state.tab==='settings')render();
}
async function saveWorkLeadTerms(){
  try{var data=await tryApi(['/api/admin/work-leads/search-terms'],{method:'PUT',body:JSON.stringify({terms:state.workLeadSearchTerms||[]})});state.workLeadSearchTerms=Array.isArray(data.terms)?data.terms:[];showToast(data.message||'تم حفظ كلمات البحث');}
  catch(error){showToast(error.message||'تعذر حفظ كلمات البحث','error');}
}
async function addWorkLeadTerm(){
  var input=document.getElementById('new-work-lead-term'),term=String(input&&input.value||'').trim(),terms=state.workLeadSearchTerms||[];
  if(term.length<2)return showToast('اكتب كلمة بحث من حرفين على الأقل','error');
  if(terms.some(function(item){return item.toLocaleLowerCase('ar')===term.toLocaleLowerCase('ar');}))return showToast('كلمة البحث موجودة بالفعل','warning');
  if(terms.length>=50)return showToast('الحد الأقصى 50 كلمة بحث','error');
  state.workLeadSearchTerms=terms.concat(term);await saveWorkLeadTerms();render();
}
async function removeWorkLeadTerm(index){
  if(!confirm('حذف كلمة البحث المحددة؟'))return;
  state.workLeadSearchTerms=(state.workLeadSearchTerms||[]).filter(function(_,i){return i!==Number(index);});
  await saveWorkLeadTerms();render();
}
function openFacebookLeadSearch(term){window.open('https://www.facebook.com/search/posts/?q='+encodeURIComponent(String(term||'')),'_blank','noopener,noreferrer');}
function openWorkLeadSource(url){
  try{var parsed=new URL(String(url||''),location.origin);if(!['http:','https:'].includes(parsed.protocol))throw new Error('invalid');window.open(parsed.href,'_blank','noopener,noreferrer');}
  catch(_){showToast('رابط البوست غير صالح','error');}
}
function filterWorkLeadCategory(value){state.workLeadCategory=['all','كاميرات','دش','شاشات','نجار'].includes(value)?value:'all';render();}
async function addWorkLead(){
  var value={description:String(document.getElementById('work-lead-description')?.value||'').trim(),category:String(document.getElementById('work-lead-category')?.value||'كاميرات'),service:String(document.getElementById('work-lead-service')?.value||'').trim(),area:String(document.getElementById('work-lead-area')?.value||'').trim(),clientName:String(document.getElementById('work-lead-name')?.value||'').trim(),phone:String(document.getElementById('work-lead-phone')?.value||'').trim(),source:String(document.getElementById('work-lead-source')?.value||'manual'),sourceUrl:String(document.getElementById('work-lead-url')?.value||'').trim(),sourceLabel:String(document.getElementById('work-lead-source-label')?.value||'').trim()};
  if(value.description.length<3||value.service.length<2||value.area.length<2)return showToast('اكتب وصف الشغل والخدمة والمنطقة','error');
  try{var data=await tryApi(['/api/admin/work-leads'],{method:'POST',body:JSON.stringify(value)});showToast(data.message||'تم تسجيل الليد');await loadWorkLeads();}
  catch(error){showToast(error.message||'تعذر تسجيل الليد','error');}
}
async function convertWorkLead(id){
  if(!id)return;
  if(!confirm('تحويل الليد إلى طلب شغل جديد بحالة قيد المراجعة؟'))return;
  try{var data=await tryApi(['/api/admin/work-leads/'+encodeURIComponent(id)+'/convert'],{method:'POST',body:JSON.stringify({})});showToast(data.message||'تم تحويل الليد إلى طلب');await loadWorkLeads();}
  catch(error){showToast(error.message||'تعذر تحويل الليد إلى طلب','error');}
}
