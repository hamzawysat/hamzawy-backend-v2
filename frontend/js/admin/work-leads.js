'use strict';

function renderWorkLeadsPanel(){
  var terms=Array.isArray(state.workLeadSearchTerms)?state.workLeadSearchTerms:[];
  var leads=Array.isArray(state.workLeads)?state.workLeads:[];
  var category=state.workLeadCategory||'all';
  var visible=category==='all'?leads:leads.filter(function(item){return item.category===category;});
  var dateLabel=function(value){try{return new Date(value).toLocaleString('ar-EG-u-ca-gregory',{calendar:'gregory',timeZone:'Africa/Cairo'});}catch(_){return '—';}};
  var termHtml=terms.map(function(term,index){return '<span class="inline-flex items-center gap-2 rounded-full border px-3 py-2 text-[10px] font-bold">'+escHtml(term)+'<button type="button" onclick="removeWorkLeadTerm('+index+')" aria-label="حذف كلمة البحث" class="font-black text-red-600">×</button></span>';}).join('');
  var searchHtml=terms.map(function(term){var href='https://www.facebook.com/search/posts/?q='+encodeURIComponent(term);return '<a data-lead-search href="'+escHtml(href)+'" target="_blank" rel="noopener noreferrer" class="rounded-xl border px-3 py-2 text-[10px] font-black inline-flex items-center justify-center">افتح البحث: '+escHtml(term)+'</a>';}).join('');
  var cards=visible.map(function(lead){
    var source=lead.sourceLabel||({facebook:'فيسبوك',manual:'إدخال يدوي',other:'مصدر آخر'}[lead.source]||'غير محدد');
    var phone=String(lead.phone||'');
    var url=String(lead.sourceUrl||'');
    return '<article class="rounded-xl border p-3 space-y-2"><p class="text-[12px] font-black">'+escHtml(lead.description)+'</p><div class="grid grid-cols-2 gap-2 text-[10px] text-slate-600"><p>المنطقة: <b>'+escHtml(lead.area)+'</b></p><p>من إمتى: <b>'+escHtml(dateLabel(lead.createdAt))+'</b></p><p>المصدر: <b>'+escHtml(source)+'</b></p><p>التصنيف: <b>'+escHtml(lead.category)+'</b></p></div>'+(lead.convertedOrderSN?'<p class="text-[10px] font-black text-emerald-700">تم تحويله إلى الطلب '+escHtml(lead.convertedOrderSN)+'</p>':'')+'<div class="grid grid-cols-2 sm:grid-cols-4 gap-2"><button type="button" '+(url?'data-url="'+escHtml(url)+'"':'disabled')+' onclick="openWorkLeadSource(this.dataset.url)" class="rounded-lg border px-2 py-2 text-[10px] font-black disabled:opacity-40">افتح البوست</button><a '+(phone?'href="tel:'+escHtml(phone)+'"':'aria-disabled="true"')+' class="rounded-lg border px-2 py-2 text-center text-[10px] font-black '+(phone?'':'opacity-40 pointer-events-none')+'">اتصل</a>'+(phone?'<a href="'+escHtml(workLeadWhatsAppUrl(phone,lead.clientName,lead.service,lead.area))+'" target="_blank" rel="noopener noreferrer" class="rounded-lg border border-green-600 px-2 py-2 text-center text-[10px] font-black text-green-700">ابعت واتساب</a>':'<span class="rounded-lg border px-2 py-2 text-center text-[10px] text-slate-400">واتساب —</span>')+'<button type="button" '+(lead.convertedOrderSN?'disabled':'data-id="'+escHtml(lead._id)+'"')+' onclick="convertWorkLead(this.dataset.id)" class="rounded-lg bg-slate-900 px-2 py-2 text-[10px] font-black text-white disabled:opacity-40">حوله لطلب شغل</button></div></article>';
  }).join('');
  return '<div class="border-t pt-4 space-y-4" id="work-leads-admin"><div><p class="text-[13px] font-black">تنبيهات الشغل / ليدات جديدة</p><p class="text-[10px] text-slate-500 mt-1">بحث يدوي وتسجيل فرص الشغل التي يعثر عليها الأدمن. لا يتم جمع أي بيانات تلقائيًا من فيسبوك.</p></div><div class="rounded-xl border p-3 space-y-3"><p class="text-[11px] font-black">كلمات البحث</p><div class="flex flex-wrap gap-2">'+(termHtml||'<span class="text-[10px] text-slate-500">لا توجد كلمات بحث.</span>')+'</div><div class="flex gap-2"><input id="new-work-lead-term" maxlength="100" class="field min-w-0 flex-1" placeholder="أضف كلمة بحث جديدة"><button type="button" onclick="addWorkLeadTerm()" class="rounded-xl bg-slate-900 px-4 text-white text-[10px] font-black">إضافة</button></div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2">'+searchHtml+'</div></div><div class="rounded-xl border p-3 space-y-3"><p class="text-[11px] font-black">تسجيل ليد يدويًا</p><label class="block text-[10px] font-bold">هو طالب إيه؟<textarea id="work-lead-description" rows="2" maxlength="1000" class="field mt-1" placeholder="وصف طلب العميل أو نص البوست"></textarea></label><div class="grid grid-cols-1 sm:grid-cols-2 gap-2"><label class="block text-[10px] font-bold">نوع الشغل<select id="work-lead-category" class="field mt-1"><option value="كاميرات">كاميرات</option><option value="دش">دش</option><option value="شاشات">شاشات</option><option value="نجار">نجار</option></select></label><label class="block text-[10px] font-bold">الخدمة المطلوبة<input id="work-lead-service" maxlength="100" class="field mt-1" placeholder="مثال: تركيب كاميرات مراقبة"></label><label class="block text-[10px] font-bold">المنطقة<input id="work-lead-area" maxlength="150" class="field mt-1" placeholder="الحي أو المنطقة"></label><label class="block text-[10px] font-bold">اسم صاحب الطلب (اختياري)<input id="work-lead-name" maxlength="80" class="field mt-1"></label><label class="block text-[10px] font-bold">رقم الهاتف (مطلوب للتحويل)<input id="work-lead-phone" maxlength="20" inputmode="tel" class="field mt-1" placeholder="01xxxxxxxxx"></label><label class="block text-[10px] font-bold">رابط البوست أو المصدر<input id="work-lead-url" maxlength="1000" type="url" class="field mt-1" placeholder="الصق رابط البوست هنا" onpaste="handleWorkLeadUrlPaste(event)" onchange="handleWorkLeadUrlChange(this)"></label></div><div class="flex gap-2"><select id="work-lead-source" class="field flex-1"><option value="facebook">فيسبوك</option><option value="manual">إدخال يدوي</option><option value="other">مصدر آخر</option></select><input id="work-lead-source-label" maxlength="100" class="field flex-1" placeholder="اسم المجموعة أو المصدر"></div><button type="button" onclick="addWorkLead()" class="w-full h-11 rounded-full bg-slate-900 text-white text-[11px] font-black">حفظ الليد</button></div><div class="flex items-center justify-between gap-2"><p class="text-[12px] font-black">الليدات المسجلة ('+visible.length+')</p><button type="button" onclick="loadWorkLeads()" class="rounded-xl border px-3 py-2 text-[10px] font-black">تحديث</button></div><select class="field" onchange="filterWorkLeadCategory(this.value)"><option value="all" '+(category==='all'?'selected':'')+'>الكل</option><option value="كاميرات" '+(category==='كاميرات'?'selected':'')+'>كاميرات</option><option value="دش" '+(category==='دش'?'selected':'')+'>دش</option><option value="شاشات" '+(category==='شاشات'?'selected':'')+'>شاشات</option><option value="نجار" '+(category==='نجار'?'selected':'')+'>نجار</option></select><div class="space-y-3">'+(cards||'<p class="rounded-xl border p-4 text-center text-[10px] text-slate-500">لا توجد ليدات في هذا التصنيف.</p>')+'</div></div>';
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
function openFacebookLeadSearch(term){var url='https://www.facebook.com/search/posts/?q='+encodeURIComponent(String(term||''));window.open(url,'_blank','noopener,noreferrer');}

function workLeadWhatsAppUrl(phone,name,service,area){
  var digits=String(phone||'').replace(/[^0-9]/g,'');
  if(digits.startsWith('0020'))digits=digits.slice(2);
  if(digits.startsWith('0'))digits='20'+digits.slice(1);
  if(!digits.startsWith('20'))digits='20'+digits;
  var greeting=String(name||'').trim();
  var message='أهلاً'+(greeting?' '+greeting:'')+'، معاك فريق ساتڤيو. وصلنا طلبك بخصوص '+String(service||'الخدمة المطلوبة')+' في '+String(area||'منطقتك')+'. هل ما زلت محتاج الخدمة؟';
  return 'https://wa.me/'+digits+'?text='+encodeURIComponent(message);
}

function fillWorkLeadFieldsFromPastedText(raw){
  var pasted=String(raw||'').trim();if(!pasted)return;
  var urls=pasted.match(/https?:\/\/[^\s<>"']+/ig)||[];
  var urlInput=document.getElementById('work-lead-url');
  var url=urls.length?urls[0].replace(/[),.،؛]+$/,''):pasted;
  try{var parsed=new URL(url);if(!['http:','https:'].includes(parsed.protocol))return;
    if(urlInput)urlInput.value=parsed.href;
    var isFacebook=/(^|\.)facebook\.com$|(^|\.)fb\.watch$/i.test(parsed.hostname);
    if(isFacebook){var source=document.getElementById('work-lead-source');if(source)source.value='facebook';var label=document.getElementById('work-lead-source-label');if(label&&!label.value.trim())label.value='فيسبوك';}
    else{var sourceOther=document.getElementById('work-lead-source');if(sourceOther&&sourceOther.value==='facebook')sourceOther.value='other';}
  }catch(_){return;}
  var description=pasted.replace(urls[0]||url,'').trim().replace(/^[-–—|:：]+|[-–—|:：]+$/g,'').trim();
  if(description.length>=3){var desc=document.getElementById('work-lead-description');if(desc&&!desc.value.trim())desc.value=description.slice(0,1000);
    var phoneMatch=description.match(/(?:\+?20|0020|0)?1[0125][0-9]{8}/);var phone=document.getElementById('work-lead-phone');if(phone&&phoneMatch&&!phone.value)phone.value=phoneMatch[0];
    var serviceMap=[['كاميرات','تركيب كاميرات مراقبة','تركيب كاميرات مراقبة|كاميرات مراقبة|كاميرات'],['دش','تركيب طبق دش','طبق دش|ريسيفر|دش'],['شاشات','تصليح شاشة','شاشة|شاشات|ليدات'],['نجار','نجارة','نجار|نجارة']];
    var match=serviceMap.find(function(item){return new RegExp(item[2],'i').test(description);});
    if(match){var category=document.getElementById('work-lead-category');if(category)category.value=match[0];var service=document.getElementById('work-lead-service');if(service&&!service.value)service.value=match[1];}
    var areaMatch=description.match(/(?:المنطقة|في منطقة)\s*[:：]?\s*([\u0600-\u06FF ]{2,40})/);
    var area=document.getElementById('work-lead-area');if(area&&areaMatch&&!area.value)area.value=areaMatch[1].trim().split(/(?:رقم|للتواصل|اتصل)/)[0].trim();
  }
}

function handleWorkLeadUrlPaste(event){
  var raw=event.clipboardData&&event.clipboardData.getData('text');if(!raw)return;
  event.preventDefault();fillWorkLeadFieldsFromPastedText(raw);
}
function handleWorkLeadUrlChange(input){fillWorkLeadFieldsFromPastedText(input&&input.value||'');}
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
  try{var data=await tryApi(['/api/admin/work-leads/'+encodeURIComponent(id)+'/convert'],{method:'POST',body:JSON.stringify({})});showToast('تم تحويل الليد بنجاح ونشر الطلب للفنيين. رقم الطلب: '+(data.order&&data.order.sn||'تم الإنشاء'),'success');await loadWorkLeads();}
  catch(error){showToast(error.message||'تعذر تحويل الليد إلى طلب','error');}
}


function acquisitionPostText(){
  var area=String(document.getElementById('acquisition-post-area')?.value||'').trim()||'[المنطقة]';
  var template=String(document.getElementById('acquisition-post-template')?.value||'فني كاميرات ودش وشاشات - متاح النهاردة في [المنطقة]');
  return template.replace(/\[المنطقة\]/g,area);
}

function updateAcquisitionPostPreview(){
  var preview=document.getElementById('acquisition-post-preview');
  if(preview)preview.textContent=acquisitionPostText();
}

async function copyAcquisitionPost(){
  var text=acquisitionPostText();
  try{
    if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(text);
    else{
      var area=document.createElement('textarea');area.value=text;area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();
      var copied=document.execCommand('copy');area.remove();if(!copied)throw new Error('copy unavailable');
    }
    showToast('تم نسخ البوست. انشره يدويًا على الصفحة أو المجموعة.');
  }catch(_){showToast('تعذر النسخ تلقائيًا؛ حدد نص المعاينة وانسخه يدويًا','error');}
}

function renderAcquisitionPostsPanel(){
  var comments=Array.isArray(state.acquisitionComments)?state.acquisitionComments:[];
  var defaultPost='فني كاميرات ودش وشاشات - متاح النهاردة في [المنطقة]';
  var rows=comments.map(function(item){
    return '<article class="rounded-xl border p-3 space-y-2"><div class="flex items-start justify-between gap-2"><p class="text-[12px] font-black">'+escHtml(item.clientName)+'</p><span class="text-[10px] text-slate-500">'+escHtml(item.category)+'</span></div><div class="grid grid-cols-2 gap-2 text-[10px] text-slate-600"><p>الهاتف: <b>'+escHtml(item.phone)+'</b></p><p>المنطقة: <b>'+escHtml(item.area)+'</b></p><p>الخدمة: <b>'+escHtml(item.service)+'</b></p><p>من إمتى: <b>'+escHtml(item.createdAt?new Date(item.createdAt).toLocaleString('ar-EG-u-ca-gregory',{calendar:'gregory',timeZone:'Africa/Cairo'}):'—')+'</b></p></div>'+(item.commentText?'<p class="rounded-lg bg-slate-50 p-2 text-[10px]">'+escHtml(item.commentText)+'</p>':'')+(item.convertedOrderSN?'<p class="text-[10px] font-black text-emerald-700">تم تحويله إلى الطلب '+escHtml(item.convertedOrderSN)+'</p>':'')+'<div class="grid grid-cols-2 gap-2">'+(item.phone?'<a href="'+escHtml(workLeadWhatsAppUrl(item.phone,item.clientName,item.service,item.area))+'" target="_blank" rel="noopener noreferrer" class="rounded-lg border border-green-600 px-3 py-2 text-center text-[10px] font-black text-green-700">ابعت واتساب</a>':'')+'<button type="button" '+(item.convertedOrderSN?'disabled':'data-id="'+escHtml(item._id)+'"')+' onclick="convertAcquisitionComment(this.dataset.id)" class="rounded-lg bg-slate-900 px-3 py-2 text-[10px] font-black text-white disabled:opacity-40">حوله لطلب شغل</button></div></article>';
  }).join('');
  return '<section id="acquisition-posts-admin" class="border-t pt-4 space-y-4"><div><p class="text-[13px] font-black">بوستات جلب العملاء</p><p class="text-[10px] text-slate-500 mt-1">جهّز النص وانسخه ثم انشره بنفسك. أدخل بيانات من علقوا يدويًا؛ لا يوجد نشر أو جمع تلقائي.</p></div><div class="rounded-xl border p-3 space-y-3"><p class="text-[11px] font-black">نص البوست الجاهز</p><label class="block text-[10px] font-bold">المنطقة<input id="acquisition-post-area" maxlength="150" class="field mt-1" placeholder="اكتب المنطقة" oninput="updateAcquisitionPostPreview()"></label><label class="block text-[10px] font-bold">نص البوست (اترك [المنطقة] في المكان الذي تريد إدراج المنطقة فيه)<textarea id="acquisition-post-template" rows="3" maxlength="2000" class="field mt-1" oninput="updateAcquisitionPostPreview()">'+escHtml(defaultPost)+'</textarea></label><div class="rounded-xl bg-slate-50 border p-3"><p class="text-[10px] font-black text-slate-500 mb-2">معاينة النص النهائي</p><p id="acquisition-post-preview" class="text-[12px] leading-6 whitespace-pre-wrap">'+escHtml(defaultPost.replace('[المنطقة]','[المنطقة]'))+'</p></div><button type="button" onclick="copyAcquisitionPost()" class="w-full h-11 rounded-full bg-slate-900 text-white text-[11px] font-black">انسخ البوست</button></div><div class="rounded-xl border p-3 space-y-3"><p class="text-[11px] font-black">إضافة شخص علّق على البوست</p><div class="grid grid-cols-1 sm:grid-cols-2 gap-2"><label class="block text-[10px] font-bold">اسم صاحب التعليق<input id="acquisition-client-name" maxlength="80" class="field mt-1"></label><label class="block text-[10px] font-bold">رقم الهاتف<input id="acquisition-client-phone" maxlength="20" inputmode="tel" class="field mt-1" placeholder="01xxxxxxxxx"></label><label class="block text-[10px] font-bold">نوع الشغل<select id="acquisition-category" class="field mt-1"><option value="كاميرات">كاميرات</option><option value="دش">دش</option><option value="شاشات">شاشات</option><option value="نجار">نجار</option></select></label><label class="block text-[10px] font-bold">الخدمة المطلوبة<input id="acquisition-service" maxlength="100" class="field mt-1" placeholder="اسم خدمة مفعّلة في المنصة"></label><label class="block text-[10px] font-bold">المنطقة<input id="acquisition-area" maxlength="150" class="field mt-1"></label><label class="block text-[10px] font-bold">نص التعليق (اختياري)<input id="acquisition-comment-text" maxlength="1000" class="field mt-1"></label></div><button type="button" onclick="addAcquisitionComment()" class="w-full h-11 rounded-full bg-slate-900 text-white text-[11px] font-black">حفظ صاحب التعليق</button></div><div class="flex items-center justify-between gap-2"><p class="text-[12px] font-black">قائمة اللي علقوا ('+comments.length+')</p><button type="button" onclick="loadAcquisitionComments()" class="rounded-xl border px-3 py-2 text-[10px] font-black">تحديث</button></div><div class="space-y-3">'+(rows||'<p class="rounded-xl border p-4 text-center text-[10px] text-slate-500">لسه مفيش أشخاص اتسجلوا. أضفهم يدويًا بعد متابعة التعليقات.</p>')+'</div></section>';
}

async function loadAcquisitionComments(shouldRender){
  try{var data=await tryApi(['/api/admin/acquisition-comments'],{method:'GET'});state.acquisitionComments=Array.isArray(data.comments)?data.comments:[];}
  catch(error){showToast(error.message||'تعذر تحميل قائمة أصحاب التعليقات','error');}
  if(shouldRender!==false&&state.tab==='settings')render();
}

async function addAcquisitionComment(){
  var postText=acquisitionPostText();
  var value={
    clientName:String(document.getElementById('acquisition-client-name')?.value||'').trim(),
    phone:String(document.getElementById('acquisition-client-phone')?.value||'').trim(),
    category:String(document.getElementById('acquisition-category')?.value||'كاميرات'),
    service:String(document.getElementById('acquisition-service')?.value||'').trim(),
    area:String(document.getElementById('acquisition-area')?.value||'').trim(),
    commentText:String(document.getElementById('acquisition-comment-text')?.value||'').trim(),
    postText:postText
  };
  if(value.clientName.length<2||value.phone.length<7||value.service.length<2||value.area.length<2)return showToast('اكتب الاسم ورقم الهاتف والخدمة والمنطقة بشكل صحيح','error');
  try{var data=await tryApi(['/api/admin/acquisition-comments'],{method:'POST',body:JSON.stringify(value)});showToast(data.message||'تم تسجيل صاحب التعليق');await loadAcquisitionComments();}
  catch(error){showToast(error.message||'تعذر تسجيل صاحب التعليق','error');}
}

async function convertAcquisitionComment(id){
  if(!id)return;
  if(!confirm('تحويل صاحب التعليق إلى طلب شغل جديد بحالة قيد المراجعة؟'))return;
  try{var data=await tryApi(['/api/admin/acquisition-comments/'+encodeURIComponent(id)+'/convert'],{method:'POST',body:JSON.stringify({})});showToast('تم تحويل صاحب التعليق بنجاح ونشر الطلب للفنيين. رقم الطلب: '+(data.order&&data.order.sn||'تم الإنشاء'),'success');await loadAcquisitionComments();}
  catch(error){showToast(error.message||'تعذر تحويل صاحب التعليق إلى طلب','error');}
}
