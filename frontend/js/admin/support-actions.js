'use strict';

const ADMIN_CONTENT_DRAFT_KEY='hamzawyAdminContentDraftV1';
function readAdminContentDraft(){
 try{
  const raw=localStorage.getItem(ADMIN_CONTENT_DRAFT_KEY);
  if(!raw)return null;
  const draft=JSON.parse(raw);
  if(!draft||!draft.content||Date.now()-Number(draft.savedAt||0)>7*24*60*60*1000){localStorage.removeItem(ADMIN_CONTENT_DRAFT_KEY);return null;}
  return draft.content;
 }catch(_){return null;}
}
function writeAdminContentDraft(){
 const c=state.content||{announcement:'',announcementAudience:'client',faqs:[]};
 try{localStorage.setItem(ADMIN_CONTENT_DRAFT_KEY,JSON.stringify({savedAt:Date.now(),content:{announcement:String(c.announcement||''),announcementAudience:String(c.announcementAudience||'client'),faqs:Array.isArray(c.faqs)?c.faqs:[],draftQuestion:String(c.draftQuestion||''),draftAnswer:String(c.draftAnswer||''),draftAudience:String(c.draftAudience||'client')}}));}catch(_){}
}
function persistContentDraft(){
 state.content=state.content||{announcement:'',announcementAudience:'client',faqs:[]};
 const announcement=document.getElementById('content-announcement');
 const announcementAudience=document.getElementById('content-announcement-audience');
 const question=document.getElementById('faq-question');
 const answer=document.getElementById('faq-answer');
 const audience=document.getElementById('faq-audience');
 if(announcement)state.content.announcement=announcement.value;
 if(announcementAudience)state.content.announcementAudience=announcementAudience.value;
 if(question)state.content.draftQuestion=question.value;
 if(answer)state.content.draftAnswer=answer.value;
 if(audience)state.content.draftAudience=audience.value;
 writeAdminContentDraft();
}
function clearAdminContentDraft(){try{localStorage.removeItem(ADMIN_CONTENT_DRAFT_KEY);}catch(_){}}
async function loadContent(){
 try{
  const data=await tryApi(['/api/admin/content'],{method:'GET'});
  const serverContent=data.content||{announcement:'',announcementAudience:'client',faqs:[]};
  const draft=readAdminContentDraft();
  state.content=draft?{...serverContent,...draft,faqs:Array.isArray(draft.faqs)?draft.faqs:(serverContent.faqs||[])}:serverContent;
  if(state.tab==='content')render();
 }catch(e){showToast(e.message||'تعذر تحميل المحتوى','error');}
}


function parseFaqCsv(source){
 const input=String(source||'').replace(/^\uFEFF/,'');
 const rows=[];let row=[];let field='';let quoted=false;
 for(let i=0;i<input.length;i++){
  const ch=input[i];
  if(quoted){if(ch==='"'&&input[i+1]==='"'){field+='"';i++;}else if(ch==='"')quoted=false;else field+=ch;}
  else if(ch==='"'&&field==='')quoted=true;
  else if(ch===','){row.push(field);field='';}
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&input[i+1]==='\n')i++;row.push(field);field='';if(row.some(v=>String(v).trim()!==''))rows.push(row);row=[];}
  else field+=ch;
 }
 if(quoted)throw new Error('علامة اقتباس غير مكتملة في ملف CSV.');
 row.push(field);if(row.some(v=>String(v).trim()!==''))rows.push(row);
 if(rows.length<2)throw new Error('الملف فارغ أو لا يحتوي على أسئلة.');
 const headers=rows.shift().map(v=>String(v||'').trim().toLowerCase());
 const idx=names=>headers.findIndex(v=>names.includes(v));
 const ai=idx(['audience','الجمهور']),qi=idx(['question','السؤال']),ei=idx(['answer','الإجابة','الاجابة']);
 if(ai<0||qi<0||ei<0)throw new Error('الأعمدة المطلوبة: audience, question, answer.');
 const map={client:'client',customer:'client','العميل':'client','العملاء':'client',fanni:'fanni',technician:'fanni','الفني':'fanni','الفنيين':'fanni',both:'both','الكل':'both','كلاهما':'both','العميل والفني':'both'};
 return rows.map((values,i)=>{
  const audience=map[String(values[ai]||'').trim().toLowerCase()],question=String(values[qi]||'').trim(),answer=String(values[ei]||'').trim();
  if(!audience)throw new Error('الجمهور غير صحيح في الصف '+(i+2)+'.');
  if(question.length<2||question.length>250||answer.length<2||answer.length>1000)throw new Error('السؤال أو الإجابة غير صالحين في الصف '+(i+2)+'.');
  return {audience,question,answer,active:true};
 });
}
function faqImportKey(item){return String(item?.question||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ـ/g,'').replace(/\s+/g,' ').trim().toLocaleLowerCase('ar');}
async function importFaqsFromCsv(input){
 const file=input?.files?.[0];if(!file)return;
 try{
  if(file.size>1048576)throw new Error('حجم ملف CSV يجب ألا يتجاوز 1 ميجابايت.');
  const imported=parseFaqCsv(await file.text()),current=Array.isArray(state.content?.faqs)?state.content.faqs:[],merged=current.slice();
  const seen=new Set(merged.map(item=>faqImportKey(item)+'|'+String(item?.audience||'client')));let added=0,skipped=0;
  for(const item of imported){const key=faqImportKey(item),audience=String(item.audience);if(seen.has(key+'|both')||seen.has(key+'|'+audience)){skipped++;continue;}merged.push(item);seen.add(key+'|'+audience);added++;}
  if(merged.length>100)throw new Error('تجاوز الاستيراد الحد الأقصى وهو 100 سؤال؛ لم يتم تغيير القائمة.');
  state.content=state.content||{announcement:'',faqs:[]};state.content.faqs=merged;writeAdminContentDraft();
  showToast('تم استيراد CSV — أضيف: '+added+'، المكرر: '+skipped);render();
 }catch(error){showToast(error.message||'تعذر استيراد ملف CSV؛ لم يتم تغيير الأسئلة','error');}
 finally{input.value='';}
}


function addFaq(){persistContentDraft();const question=String(state.content?.draftQuestion||'').trim();const answer=String(state.content?.draftAnswer||'').trim();if(question.length<2||question.length>250||answer.length<2||answer.length>1000)return showToast('اكتب سؤالًا وإجابة صالحين','error');state.content=state.content||{announcement:'',faqs:[]};state.content.faqs=Array.isArray(state.content.faqs)?state.content.faqs:[];if(state.content.faqs.length>=100)return showToast('الحد الأقصى 100 سؤال','error');const audience=String(state.content.draftAudience||'client');if(!['client','fanni','both'].includes(audience))return showToast('اختيار الجمهور غير صحيح','error');state.content.faqs.push({question,answer,audience,active:true});state.content.draftQuestion='';state.content.draftAnswer='';writeAdminContentDraft();render();}


async function removeFaq(index){
 if(!state.content||!Array.isArray(state.content.faqs)||index<0||index>=state.content.faqs.length)return;
 const faq=state.content.faqs[index];
 if(!confirm('حذف السؤال «'+String(faq?.question||'').slice(0,120)+'» نهائيًا من واجهة الجمهور المحدد؟'))return;
 const btn=document.getElementById('save-content-btn');
 if(btn)btn.disabled=true;
 try{
  const data=await tryApi(['/api/admin/content/faqs/'+index],{method:'DELETE'});
  state.content=data.content||{announcement:state.content.announcement||'',faqs:state.content.faqs.filter((_,i)=>i!==index)};
  writeAdminContentDraft();
  showToast(data.message||'تم حذف السؤال ونشر التغيير للجمهور المحدد');
  render();
 }catch(e){
  showToast(e.message||'تعذر حذف السؤال من واجهة العميل؛ لم يتم اعتماد الحذف','error');
  await loadContent();
  render();
 }finally{const currentBtn=document.getElementById('save-content-btn');if(currentBtn)currentBtn.disabled=false;}
}


function previewContent(){persistContentDraft();const announcement=String(state.content?.announcement||'').trim();const faqs=Array.isArray(state.content?.faqs)?state.content.faqs:[];const sample=faqs.slice(0,10).map((f,i)=>(i+1)+'. '+f.question+'\n'+f.answer).join('\n\n');alert('معاينة محتوى صُنّاع\n\nالإعلان:\n'+(announcement||'لا يوجد إعلان')+'\n\nالأسئلة الشائعة ('+faqs.length+'):\n'+(sample||'لا توجد أسئلة'));}


async function saveAnnouncement(){persistContentDraft();const announcement=String(state.content?.announcement||'').trim();const announcementAudience=String(state.content?.announcementAudience||'client');try{const data=await tryApi(['/api/admin/content/announcement'],{method:'PATCH',body:JSON.stringify({announcement,announcementAudience})});const draft=state.content||{};state.content={...(data.content||{}),...draft,announcement,announcementAudience,faqs:Array.isArray(draft.faqs)?draft.faqs:[]};writeAdminContentDraft();showToast(data.message||'تم حفظ الإعلان');render();}catch(e){showToast(e.message||'تعذر حفظ الإعلان','error');}}


async function clearAnnouncement(){const field=document.getElementById('content-announcement');if(field)field.value='';if(state.content)state.content.announcement='';await saveAnnouncement();}


async function saveContent(){persistContentDraft();const announcement=String(state.content?.announcement||'').trim();const announcementAudience=String(state.content?.announcementAudience||'client');const faqs=Array.isArray(state.content?.faqs)?state.content.faqs:[];if(String(state.content?.draftQuestion||'').trim()||String(state.content?.draftAnswer||'').trim())return showToast('اضغط «إضافة سؤال» أولًا لإدراج السؤال الحالي قبل الحفظ','warning');const btn=document.getElementById('save-content-btn');if(btn)btn.disabled=true;try{const data=await tryApi(['/api/admin/content'],{method:'PUT',body:JSON.stringify({announcement,announcementAudience,faqs})});state.content=data.content||{announcement,announcementAudience,faqs};clearAdminContentDraft();showToast(data.message||'تم حفظ المحتوى');render();}catch(e){showToast(e.message||'تعذر حفظ المحتوى','error');}finally{const currentBtn=document.getElementById('save-content-btn');if(currentBtn)currentBtn.disabled=false;}}


async function searchSupport(){const q=String(document.getElementById('support-query')?.value||'').trim();if(q.length<2)return showToast('اكتب كود طلب أو رقم هاتف للبحث','error');state.supportQuery=q;try{state.supportResults=await tryApi(['/api/admin/support/search?q='+encodeURIComponent(q)],{method:'GET'});state.supportViolations=[];render();}catch(e){showToast(e.message||'تعذر البحث في الدعم','error');}}


async function markSupportReview(sn){if(!confirm('وضع علامة مراجعة على الطلب أو الشكوى '+sn+'؟'))return;try{const data=await tryApi(['/api/admin/support/'+encodeURIComponent(sn)+'/review'],{method:'POST',body:JSON.stringify({})});showToast(data.message||'تم وضع علامة المراجعة');await Promise.all([searchSupport(),loadSupportViolations()]);}catch(e){showToast(e.message||'تعذر وضع علامة المراجعة','error');}}


async function loadSupportViolations(){try{const data=await tryApi(['/api/admin/support/violations'],{method:'GET'});state.supportViolations=extractList(data,['violations','items']);if(state.tab==='support')render();}catch(e){showToast(e.message||'تعذر تحميل سجل الدعم','error');}}


async function sendNotification(){const title=String(document.getElementById('notification-title')?.value||'').trim();const message=String(document.getElementById('notification-message')?.value||'').trim();const recipientRole=String(document.getElementById('notification-recipient-role')?.value||'');const recipientMode=String(document.getElementById('notification-mode')?.value||'single');const phone=String(document.getElementById('notification-recipient-phone')?.value||'').trim();const recipientId=String(document.getElementById('notification-recipient-id')?.value||'').trim();const audience=String(document.getElementById('notification-audience')?.value||'all');const replyEnabled=document.getElementById('notification-reply-mode')?.value==='one_reply';if(title.length<2||title.length>100)return showToast('اكتب عنوانًا من 2 إلى 100 حرف','error');if(message.length<2||message.length>300)return showToast('اكتب نص الرسالة من 2 إلى 300 حرف','error');if(!['fanni','client'].includes(recipientRole))return showToast('اختار نوع الحساب','error');if(recipientMode==='single'&&!recipientId)return showToast('اختار مستلمًا محددًا من نتائج البحث أولًا','error');const labels={all:recipientRole==='fanni'?'جميع الفنيين':'جميع العملاء',approved:'الفنيين المعتمدين',active:'العملاء النشطون',disabled:recipientRole==='fanni'?'الفنيين المعطلين':'العملاء المعطلين'};const typeLabel=replyEnabled?'إشعار يسمح برد واحد':'إشعار عادي';if(!confirm(recipientMode==='single'?'إرسال '+typeLabel+' إلى الحساب المحدد برقم '+phone+'؟':'إرسال '+typeLabel+' جماعيًا إلى '+(labels[audience]||'الفئة المحددة')+'؟'))return;const btn=document.getElementById('send-notification-btn');if(btn)btn.disabled=true;try{const body={title,message,recipientRole,recipientMode,replyEnabled};if(recipientMode==='single'){body.phone=phone;body.recipientId=recipientId;}else body.audience=audience;const data=await tryApi(['/api/admin/notifications/direct'],{method:'POST',body:JSON.stringify(body)});showToast((data.message||'تم إرسال الإشعار')+' — العدد: '+Number(data.sent||0));await loadNotificationHistory();}catch(e){showToast(e.message||'تعذر إرسال الإشعار','error');}finally{if(btn)btn.disabled=false;}}
