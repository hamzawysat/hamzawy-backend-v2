'use strict';

const CLIENT_TAB_HISTORY=[];
if(window.history&&window.history.replaceState)window.history.replaceState({...window.history.state,sonaaClientTab:state.tab},'',window.location.href);
function rememberClientTab(nextTab,fromBack=false){if(!fromBack&&state.tab!==nextTab){CLIENT_TAB_HISTORY.push(state.tab);if(CLIENT_TAB_HISTORY.length>50)CLIENT_TAB_HISTORY.shift();if(window.history&&window.history.pushState)window.history.pushState({sonaaClientTab:nextTab},'','#'+encodeURIComponent(nextTab));}}
function setTab(tab,fromBack=false,subscriptionView='current'){if(!['home','new','orders','track','wallet','subscriptions','store','complaint','profile'].includes(tab))return;rememberClientTab(tab,fromBack);if(tab==='new')state.clientNewRequestChoice='technician';state.tab=tab;if(tab==='subscriptions')state.commerceView=subscriptionView==='available'?'available':'current';render();if((tab==='home'||tab==='orders')&&state.accountToken&&typeof loadMyOrders==='function')loadMyOrders(false);if(tab==='wallet'&&state.accountToken&&typeof loadClientWallet==='function')loadClientWallet();if(tab==='subscriptions'&&state.accountToken&&typeof loadClientCommerce==='function')loadClientCommerce();if(tab==='store'&&state.accountToken&&typeof loadStoreForRole==='function')loadStoreForRole('client');}
function chooseClientNewRequest(choice){if(choice==='store'){setTab('store');return;}if(choice==='technician'){state.clientNewRequestChoice='technician';render();}}
function backToClientNewRequestChooser(){state.clientNewRequestChoice='';render();}
function goBack(fromPopState=false,targetState=null){
 if(fromPopState){
  const target=String(targetState?.sonaaClientTab||'');
  if(!['home','new','orders','track','wallet','subscriptions','store','complaint','profile'].includes(target))return false;
  if(CLIENT_TAB_HISTORY[CLIENT_TAB_HISTORY.length-1]===target)CLIENT_TAB_HISTORY.pop();
  else if(state.tab!==target){CLIENT_TAB_HISTORY.push(state.tab);if(CLIENT_TAB_HISTORY.length>50)CLIENT_TAB_HISTORY.shift();}
  setTab(target,true);
  return true;
 }
 if(CLIENT_TAB_HISTORY.length){window.history.back();return true;}
 window.location.href='/';
 return true;
}
function toggleService(){
  if(state.servicesLoading){if(state.servicesError)loadServices();return;}
  if(state.servicesError){loadServices();return;}
  state.showService=!state.showService;
  if(state.showService){state.searchService='';state.openCategory=getCat(state.service)?.label||'';}
  render();
}
function handleOutsideServiceClick(event){
  if(!state.showService)return;
  const target=event.target;
  if(!(target instanceof Element))return;
  if(target.closest('button[onclick="toggleService()"]'))return;
  if(target.closest('#servicePanel'))return;
  const pageY=window.scrollY||window.pageYOffset||0;
  state.showService=false;state.openCategory='';state.searchService='';
  render();
  window.scrollTo({top:pageY,left:0,behavior:'instant'});
}
function toggleCategory(label){
  const opening=Boolean(label)&&state.openCategory!==label;
  state.openCategory=opening?label:'';
  render();
  if(!opening)return;
  requestAnimationFrame(()=>{
    const panel=document.getElementById('servicePanel');
    const list=document.getElementById('serviceList');
    const details=document.getElementById('selectedCategoryDetails');
    if(!panel||!list||!details)return;
    // Show the first row of detailed choices, not the bottom of the page.
    panel.scrollTop=0;
    list.scrollTop=0;
    const firstChoice=details.querySelector('.service-choice');
    if(firstChoice){
      const listRect=list.getBoundingClientRect();
      const choiceRect=firstChoice.getBoundingClientRect();
      list.scrollTo({top:Math.max(0,list.scrollTop+choiceRect.top-listRect.top-8),behavior:'smooth'});
    }
  });
}
function searchService(value){
  const input=document.getElementById('svcSearch');
  const pos=input?input.selectionStart:null;
  const position=captureScrollPosition();
  state.searchService=sanitizeInput(value,80);
  render();
  const nextInput=document.getElementById('svcSearch');
  const nextList=document.getElementById('serviceList');
  if(nextInput){
    try{nextInput.focus({preventScroll:true});}catch(error){nextInput.focus();}
    if(pos!==null){
      try{const cursor=Math.min(pos,nextInput.value.length);nextInput.setSelectionRange(cursor,cursor);}catch(error){}
    }
  }
  if(nextList)nextList.scrollTop=position.listTop;
  window.scrollTo({top:position.pageY,left:0,behavior:'instant'});
}
function selectService(serviceName){
  const clean=String(serviceName||'').trim();
  if(!clean||!ALL_SERVICES.includes(clean)){showToast('الخدمة غير موجودة في القائمة الرسمية.');return;}
  state.service=clean;state.showService=false;state.searchService='';state.openCategory='';render();
  requestAnimationFrame(()=>{
    const pickerButton=document.querySelector('button[onclick="toggleService()"]');
    if(pickerButton){
      const rect=pickerButton.getBoundingClientRect();
      const desiredTop=window.scrollY+rect.top-(window.innerHeight*0.32);
      window.scrollTo({top:Math.max(0,desiredTop),left:0,behavior:'smooth'});
      setTimeout(()=>{try{pickerButton.focus({preventScroll:true});}catch(error){}},180);
    }
  });
}
function selectServiceByIndex(index){
  const service=ALL_SERVICES[index];
  if(!service)return selectService(service);
  return selectService(service);
}
function changeServiceQuantity(service,delta){
  if(!ALL_SERVICES.includes(service))return;
  const current=Number(state.serviceQuantities?.[service]||0),next=Math.max(0,Math.min(100,current+Number(delta||0)));
  state.serviceQuantities={...(state.serviceQuantities||{})};if(next)state.serviceQuantities[service]=next;else delete state.serviceQuantities[service];
  state.service=Object.keys(state.serviceQuantities)[0]||'';render();
}
function rejectPhoneInField(value,label){
  if(!containsPhoneNumber(value))return false;
  showToast('ممنوع كتابة رقم تليفون داخل خانة '+label+'؛ استخدم خانة رقم التليفون المخصصة.');
  return true;
}
function onClientNameInput(value){
  const clean=sanitizeInput(value,50);
  if(rejectPhoneInField(clean,'اسم العميل')){state.clientName='';const input=document.getElementById('clientNameInput');if(input)input.value='';return;}
  state.clientName=clean;
}
function onAreaSearch(value){
  state.areaSearch=sanitizeInput(value,60);
  const cursor=state.areaSearch.length;
  render();
  const input=document.getElementById('areaSearchInput');
  if(input){input.focus();try{input.setSelectionRange(cursor,cursor);}catch(_){}}
}
function onAreaInput(value){
  const area=sanitizeInput(value,100);
  if(rejectPhoneInField(area,'المنطقة')){state.area='';return;}
  state.area=area;
  state.areaSearch='';
  render();
}
function onAddressInput(value){
  const clean=sanitizeInput(value,250);
  if(rejectPhoneInField(clean,'العنوان التفصيلي')){state.address='';const input=document.getElementById('addrInput');if(input)input.value='';const counter=document.getElementById('addrCounter');if(counter)counter.textContent='0/250';return;}
  state.address=clean;
  const el=document.getElementById('addrCounter');if(el)el.textContent=state.address.length+'/250';
}
function onPhoneInput(value){
  state.phone=normalizeDigits(String(value)).replace(/\D/g,'').slice(0,11);
  const input=document.getElementById('phoneInput');if(input&&input.value!==state.phone)input.value=state.phone;
  const status=document.getElementById('phoneStatus');
  if(status){const valid=VALIDATORS.phone(state.phone);status.textContent=valid?'✓ صحيح':'11 رقم يبدأ بـ 01';status.className='text-[10px] font-bold '+(valid?'text-emerald-600':'text-slate-400');}
}
function onBudgetInput(value){
  const clean=sanitizeInput(value,50);
  if(rejectPhoneInField(clean,'الميزانية')){state.budget='';const input=document.getElementById('budgetInput');if(input)input.value='';return;}
  state.budget=clean;
}
function onDescInput(value){
  const clean=sanitizeInput(value,1000);
  if(rejectPhoneInField(clean,'وصف المشكلة')){state.desc='';const input=document.getElementById('descInput');if(input)input.value='';const counter=document.getElementById('descCounter');if(counter)counter.textContent='0/1000';return;}
  state.desc=clean;
  const el=document.getElementById('descCounter');if(el)el.textContent=state.desc.length+'/1000';
}
function onTrackInput(value){state.trackInput=sanitizeInput(value,20).toUpperCase();}
function onComplaintName(value){
  const clean=sanitizeInput(value,50);
  if(rejectPhoneInField(clean,'اسم العميل')){state.complaintName='';const input=document.getElementById('complaintNameInput');if(input)input.value='';return;}
  state.complaintName=clean;
}
function onComplaintSn(value){state.complaintSn=sanitizeInput(value,20).toUpperCase();}
function onComplaintTrackSn(value){state.complaintTrackSn=sanitizeInput(value,20).toUpperCase();}
function onComplaintTrackName(value){
  const clean=sanitizeInput(value,50);
  if(containsPhoneNumber(clean)){showToast('ممنوع كتابة رقم تليفون داخل اسم العميل.');state.complaintTrackName='';const input=document.getElementById('complaintTrackNameInput');if(input)input.value='';return;}
  state.complaintTrackName=clean;
}
async function trackComplaints(){
  if(state.complaintTrackLoading)return;
  const sn=String(state.complaintTrackSn||'').trim().toUpperCase();
  const name=String(state.complaintTrackName||'').trim();
  if(!sn||!name){state.complaintTrackError='من فضلك اكتب كود الطلب واسم العميل.';state.complaintTrackResults=null;render();return;}
  if(!VALIDATORS.sn(sn)){state.complaintTrackError='كود الطلب غير صحيح. تأكد أن الكود يبدأ بـ SN ويتكون من 6 أرقام.';state.complaintTrackResults=null;render();return;}
  if(!VALIDATORS.name(name)){state.complaintTrackError='اكتب اسم العميل بشكل صحيح.';state.complaintTrackResults=null;render();return;}
  state.complaintTrackLoading=true;state.complaintTrackError='';state.complaintTrackResults=null;render();
  try{
    const data=await API.trackComplaints({sn:sn,clientName:name});
    const list=Array.isArray(data.complaints)?data.complaints:Array.isArray(data.items)?data.items:Array.isArray(data.data)?data.data:[STRIPPED]
    if(!list.length){state.complaintTrackError='';state.complaintTrackResults=[];}
    else{state.complaintTrackResults=list;state.complaintTrackError='';}
  }catch(error){
    const msg=String(error.message||'');
    if(msg==='EMPTY_FIELDS'){state.complaintTrackError='من فضلك اكتب كود الطلب واسم العميل.';}
    else if(msg==='INVALID_SN'){state.complaintTrackError='كود الطلب غير صحيح. تأكد أن الكود يبدأ بـ SN ويتكون من 6 أرقام.';}
    else if(error.status===404){state.complaintTrackError='لا توجد شكوى مرتبطة بهذا الطلب.';state.complaintTrackResults=null;state.complaintTrackLoading=false;render();return;}
    else if(error.status===403||(error.status===400&&/اسم/i.test(msg))){state.complaintTrackError='الاسم غير مطابق للاسم المسجل مع هذا الطلب';}
    else if(error.status===400){state.complaintTrackError='البيانات غير صحيحة. تأكد من كود الطلب والاسم.';}
    else{state.complaintTrackError='تعذر الاتصال. تأكد من الإنترنت وحاول مرة أخرى.';}
    state.complaintTrackResults=null;
  }finally{state.complaintTrackLoading=false;render();}
}
function onComplaintText(value){
  const clean=sanitizeInput(value,1000);
  if(rejectPhoneInField(clean,'تفاصيل الشكوى')){
    state.complaintText='';
    const input=document.getElementById('complaintTextInput');
    if(input)input.value='';
    const counter=document.getElementById('complaintTextCounter');
    if(counter)counter.textContent='0/1000';
    const status=document.getElementById('complaintTextStatus');
    if(status)status.textContent='';
    return;
  }
  state.complaintText=clean;
  const counter=document.getElementById('complaintTextCounter');
  if(counter)counter.textContent=state.complaintText.length+'/1000';
  const status=document.getElementById('complaintTextStatus');
  if(status)status.textContent=VALIDATORS.text(state.complaintText,10,1000)?'✓ تفاصيل الشكوى مكتملة':'';
}
function resetForm(){
  state.pendingOrderKey='';state.pendingOrderFingerprint='';
  try{sessionStorage.removeItem('sonaa_pending_order_request');}catch(_){}
  state.sn=null;state.clientName='';state.area='';state.address='';state.phone='';state.budget='';state.paymentMethod='cash';state.desc='';state.service='';state.showService=false;state.openCategory='';state.searchService='';state.tab='new';state.loading=false;render();
}
function trackNow(){setTab('orders');loadMyOrders();}
function copySn(){
  if(!state.sn)return;
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(state.sn).then(()=>showToast('تم نسخ الكود: '+state.sn,'success')).catch(()=>showToast('تعذر النسخ التلقائي. الكود: '+state.sn));
  }else{showToast('انسخ الكود يدويًا: '+state.sn,'success');}
}
async function loadServices(){
  if(state.servicesLoading&&state.servicesLoaded)return;
  state.servicesLoading=true;state.servicesError='';render();
  try{
    const data=await API.getServices();
    try{const areas=await API.getAreas();AREA_OPTIONS=Array.isArray(areas)?areas:[];}catch(error){AREA_OPTIONS=[];log('تعذر تحميل المناطق:',error);}
    const detailed=Array.isArray(data.servicesDetailed)?data.servicesDetailed:[];CATEGORIES=data.categories.map(category=>({...category,servicePricingByName:Object.fromEntries(detailed.filter(item=>String(item.category||'')===String(category.label||'')).map(item=>[String(item.name||''),item]))}));ALL_SERVICES=data.services;SERVICE_PRICING=Object.fromEntries(detailed.map(item=>[String(item.name||''),item]));
    TECHNICIAN_COUNTS=Object.fromEntries(CATEGORIES.flatMap(category=>Object.entries(category.serviceTechnicianCounts||{})));
    const flat=[...new Set(CATEGORIES.flatMap(c=>c.services))];
    if(flat.length!==ALL_SERVICES.length){ALL_SERVICES=[...new Set(ALL_SERVICES)];}
    state.servicesLoading=false;state.servicesError='';state.servicesLoaded=true;
    if(state.service&&!ALL_SERVICES.includes(state.service)){state.service='';}
    render();
    log('تم تحميل الخدمات من API:',CATEGORIES.length+' قسم, '+ALL_SERVICES.length+' خدمة');
  }catch(error){
    state.servicesLoading=false;state.servicesError=error.message||'تعذر تحميل الخدمات';state.servicesLoaded=false;CATEGORIES=[];ALL_SERVICES=[];
    render();showToast(state.servicesError);log('فشل تحميل الخدمات:',error);
  }
}
let voiceStream=null,voiceRecordingTimer=null,voiceRecordingStartedAt=0;
function formatVoiceTime(seconds){const value=Math.max(0,Math.min(30,Math.floor(seconds)));return String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0')}
function stopVoiceTimer(){if(voiceRecordingTimer!==null){clearInterval(voiceRecordingTimer);voiceRecordingTimer=null}}
function updateVoiceTimer(){const elapsed=Math.floor((Date.now()-voiceRecordingStartedAt)/1000);const timer=document.getElementById('voiceRecordingTimer');if(timer)timer.textContent=formatVoiceTime(elapsed)+' / 00:30';if(elapsed>=30)stopVoiceRecording()}
async function startVoiceRecording(){if(state.voiceRecording)return;if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined')return showToast('تسجيل الصوت غير مدعوم؛ اكتب وصف المشكلة.');try{voiceStream=await navigator.mediaDevices.getUserMedia({audio:true});const mimeType=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(type=>MediaRecorder.isTypeSupported?.(type));const recorder=new MediaRecorder(voiceStream,mimeType?{mimeType}:undefined);state.voiceChunks=[];state.voiceRecording=true;state.voiceBlob=null;state.voiceRecordingData='';if(state.voiceUrl.startsWith('blob:'))URL.revokeObjectURL(state.voiceUrl);state.voiceUrl='';state.voiceRecorder=recorder;voiceRecordingStartedAt=Date.now();render();updateVoiceTimer();stopVoiceTimer();voiceRecordingTimer=setInterval(updateVoiceTimer,250);recorder.ondataavailable=e=>{if(e.data?.size)state.voiceChunks.push(e.data)};recorder.onerror=()=>{stopVoiceTimer();showToast('حصلت مشكلة أثناء التسجيل؛ حاول مرة أخرى.');stopVoiceRecording()};recorder.onstop=async()=>{stopVoiceTimer();try{const type=recorder.mimeType||state.voiceChunks.find(chunk=>chunk.type)?.type||'audio/webm';const blob=new Blob(state.voiceChunks,{type});if(!blob.size||blob.size>360000)throw Error('التسجيل فارغ أو حجمه كبير؛ سجّل فويس أقصر.');state.voiceBlob=blob;state.voiceRecordingData=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(blob)});state.voiceUrl=state.voiceRecordingData}catch(e){state.voiceBlob=null;state.voiceRecordingData='';showToast(e.message||'تعذر تجهيز التسجيل؛ حاول مرة أخرى.')}finally{state.voiceRecording=false;state.voiceRecorder=null;voiceStream?.getTracks().forEach(t=>t.stop());voiceStream=null;state.voiceChunks=[];render()}};recorder.start(250)}catch(e){stopVoiceTimer();voiceStream?.getTracks().forEach(t=>t.stop());voiceStream=null;state.voiceRecording=false;state.voiceRecorder=null;showToast('اسمح باستخدام الميكروفون أو اكتب وصف المشكلة.');render()}}
function stopVoiceRecording(){stopVoiceTimer();if(state.voiceRecorder&&state.voiceRecorder.state!=='inactive')state.voiceRecorder.stop()}
function clearVoiceRecording(){if(state.voiceRecording)stopVoiceRecording();stopVoiceTimer();if(state.voiceUrl.startsWith('blob:'))URL.revokeObjectURL(state.voiceUrl);state.voiceBlob=null;state.voiceUrl='';state.voiceRecordingData='';state.voiceChunks=[];render()}
function preparePendingOrderRequest(submission,forceNew=false){
  const fingerprint=JSON.stringify(submission);
  if(!forceNew&&state.pendingOrderFingerprint===fingerprint&&state.pendingOrderKey)return state.pendingOrderKey;
  let saved=null;
  if(!forceNew){
    try{saved=JSON.parse(sessionStorage.getItem('sonaa_pending_order_request')||'null');}catch(_){}
  }
  if(saved&&saved.fingerprint===fingerprint&&typeof saved.key==='string'&&saved.key){
    state.pendingOrderKey=saved.key;
  }else{
    state.pendingOrderKey=(window.crypto&&typeof window.crypto.randomUUID==='function')?window.crypto.randomUUID():'order-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  }
  state.pendingOrderFingerprint=fingerprint;
  try{sessionStorage.setItem('sonaa_pending_order_request',JSON.stringify({fingerprint,key:state.pendingOrderKey}));}catch(_){}
  return state.pendingOrderKey;
}
async function createOrder(){
  if(!state.account||!state.accountToken){showToast('سجّل دخولك بحساب العميل قبل إرسال الطلب.');render();return;}
  if(state.loading)return;
  if(state.servicesLoading){showToast('جاري تحميل قائمة الخدمات، انتظر لحظة.');return;}
  if(state.servicesError||!ALL_SERVICES.length){showToast('قائمة الخدمات غير متاحة حاليًا. اضغط على زر إعادة المحاولة في قائمة الخدمات.');state.showService=true;render();return;}
  const accountName=String(state.account.name||'').trim();
  const accountPhone=normalizeDigits(String(state.account.phone||'')).replace(/\D/g,'').slice(0,11);
  if(!VALIDATORS.name(accountName)){showToast('اسم الحساب المسجل غير صالح. حدّث بيانات حسابك أو تواصل مع الدعم.');return;}
  if(containsPhoneNumber(accountName)){showToast('اسم الحساب المسجل غير صالح. تواصل مع الدعم.');return;}
  if(!Object.entries(state.serviceQuantities||{}).some(([service,quantity])=>ALL_SERVICES.includes(service)&&Number(quantity)>0)){showToast('اختار خدمة واحدة على الأقل وحدد كميتها.');return;}
  if(!VALIDATORS.text(state.area,2,100)){showToast('اكتب المنطقة أو الحي من حرفين على الأقل.');document.getElementById('areaInput')?.focus();return;}
  if(!VALIDATORS.text(state.address,5,250)){showToast('اكتب العنوان بالتفصيل، من فضلك.');document.getElementById('addrInput')?.focus();return;}
  if(!accountPhone){showToast('رقم الهاتف غير موجود في بيانات حسابك. حدّث بيانات حسابك أو تواصل مع الدعم.');return;}
  if(!VALIDATORS.phone(accountPhone)){showToast('رقم الهاتف المسجل في حسابك غير صحيح. حدّث بيانات حسابك أو تواصل مع الدعم.');return;}
  if(String(state.desc||'').trim().length<10&&!state.voiceRecordingData){showToast('اكتب وصف المشكلة أو سجّل فويس قبل إرسال الطلب.');document.getElementById('descInput')?.focus();return;}if(state.voiceRecording){showToast('استنى لحد ما التسجيل يخلص.');return;}
  try{
    validateNoPhoneInCustomerFields({clientName:accountName,area:state.area,address:state.address,description:state.desc,budget:state.budget,complaintText:state.complaintText});
  }catch(error){showToast(error.message);return;}
  state.loading=true;render();
  try{
    const services=Object.entries(state.serviceQuantities||{}).filter(([,quantity])=>Number(quantity)>0).map(([service,quantity])=>({service,quantity:Number(quantity)}));
    if(!services.length){showToast('اختار خدمة واحدة على الأقل وحدد كميتها.');state.loading=false;render();return;}
    const isFixedPrice=services.every(item=>CATEGORIES.find(category=>category.services.includes(item.service))?.servicePricingByName?.[item.service]?.pricingType==='fixed');
    const paymentMethod=state.paymentMethod||'cash';
    const submission={clientName:accountName,service:services[0].service,services,area:state.area,address:state.address,phone:accountPhone,budget:state.budget,description:state.desc,voiceRecordingData:state.voiceRecordingData,paymentMethod};
    let requestKey=preparePendingOrderRequest(submission);
    let data;
    try{
      data=await API.createOrder({...submission,budget:'',idempotencyKey:requestKey});
    }catch(error){
      if(!isFixedPrice||paymentMethod!=='wallet'||error.code!=='CLIENT_WALLET_INSUFFICIENT_FOR_FIXED_ORDER')throw error;
      if(!confirm('رصيد محفظتك غير كافٍ لسعر الخدمة الثابت. هل تريد تغيير طريقة الدفع إلى كاش؟'))throw error;
      state.paymentMethod='cash';
      const cashSubmission={...submission,paymentMethod:'cash'};
      requestKey=preparePendingOrderRequest(cashSubmission,true);
      data=await API.createOrder({...cashSubmission,budget:'',idempotencyKey:requestKey});
    }
    state.pendingOrderKey='';state.pendingOrderFingerprint='';
    try{sessionStorage.removeItem('sonaa_pending_order_request');}catch(_){}
    state.sn=data.sn;state.serviceQuantities={};state.service='';state.loading=false;showToast('تم إنشاء الطلب: '+state.sn,'success');render();
  }catch(error){state.loading=false;showToast(error.message||'تعذر إنشاء الطلب حاليًا.');render();}
}
async function sendClientChat(sn){const el=document.getElementById('clientChatText');const text=String(el?.value||'').trim();if(!text)return showToast('اكتب الرسالة أولًا.');if(state.tracked?.status==='تم الانتهاء')return showToast('المهمة مكتملة؛ المحادثة للقراءة فقط.');try{await API.sendChat(sn,text,state.tracked?.acceptedOfferId||undefined);if(el)el.value='';state.trackInput=sn;await refreshTrackedSilently();showToast('تم إرسال الرسالة.','success');}catch(e){showToast(e.message||'تعذر إرسال الرسالة.');}}
async function sendClientOfferQuestion(sn,offerId,question){if(state.tracked?.status==='تم الانتهاء')return showToast('المهمة مكتملة؛ لا يمكن إرسال رسائل جديدة.');try{await API.sendChat(sn,question,offerId);state.trackInput=sn;await refreshTrackedSilently();showToast('تم إرسال استفسارك للفني.','success');}catch(e){showToast(e.message||'تعذر إرسال الاستفسار.');}}
function renderClientChatMessages(messages,mode){return (Array.isArray(messages)?messages:[]).map(function(m){const isClient=m.senderRole==='client';const color=mode==='accepted'?(isClient?'bg-blue-50':'bg-emerald-50'):(isClient?'bg-white':'bg-emerald-50');return '<div class="mt-2 rounded-lg p-2 '+color+'"><p class="text-[10px] font-bold">'+(isClient?'أنت':'الفني')+'</p><p class="text-[12px] '+(mode==='accepted'?'whitespace-pre-wrap break-words':'')+'">'+escHtml(m.text||'')+'</p></div>';}).join('');}
let clientChatPollInFlight=false,clientLiveRenderPending=false;
function updateClientChatDom(messages){if(!state.tracked)return;const sn=String(state.tracked.sn||state.trackInput||'').toUpperCase();const all=Array.isArray(messages)?messages:[];(state.tracked.offers||[]).forEach(function(offer){const offerId=String(offer._id||offer.offerId||offer.id||'');const box=document.getElementById('client-prechat-'+sn+'-'+offerId);if(box)box.innerHTML=renderClientChatMessages(all.filter(function(m){return String(m.targetOfferId||'')===offerId;}),'pre');});const accepted=document.getElementById('client-accepted-chat-'+sn);if(accepted)accepted.innerHTML=renderClientChatMessages(all,'accepted');}
function chooseClientPriceIncreasePayment(sn,request){
 return new Promise(resolve=>{
  const modalId='client-price-increase-payment-choice';
  document.getElementById(modalId)?.remove();
  const amount=Math.max(0,Number(request?.newPrice||0)-Number(request?.oldPrice||0));
  const overlay=document.createElement('div');
  overlay.id=modalId;
  overlay.className='fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/60 p-4';
  overlay.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="client-price-increase-title" class="w-full max-w-sm rounded-2xl bg-white p-5 text-right shadow-2xl">'+
   '<h3 id="client-price-increase-title" class="text-[15px] font-black text-slate-900">محفظتك غير كافية لطلب الزيادة</h3>'+
   '<p class="mt-2 text-[12px] leading-6 text-slate-600">مبلغ الزيادة '+escHtml(amount.toLocaleString('ar-EG'))+' جنيه. هل توافق على دفع مبلغ الزيادة نقدًا للفني بعد استلام الخدمة؟</p>'+
   '<div class="mt-4 grid gap-2">'+
    '<button type="button" data-choice="cash" class="w-full rounded-xl bg-emerald-600 p-3 text-[12px] font-extrabold text-white">نعم، سأدفع الزيادة كاش بعد استلام الخدمة</button>'+
    '<button type="button" data-choice="reject" class="w-full rounded-xl bg-red-600 p-3 text-[12px] font-extrabold text-white">لا، ارفض طلب الزيادة</button>'+
    '<button type="button" data-choice="back" class="w-full rounded-xl border border-slate-300 bg-white p-3 text-[12px] font-extrabold text-slate-700">رجوع</button>'+
   '</div></div>';
  const finish=choice=>{document.removeEventListener('keydown',onKey);overlay.remove();resolve(choice);};
  const onKey=event=>{if(event.key==='Escape')finish('back');};
  overlay.addEventListener('click',event=>{const button=event.target.closest('[data-choice]');if(button)finish(button.dataset.choice);});
  document.addEventListener('keydown',onKey);
  document.body.appendChild(overlay);
 });
}
async function applyClientPriceDecision(sn,id,approved,paymentMethod){
 await API.decidePrice(sn,id,approved,paymentMethod);
 if(state.trackInput===sn&&state.tracked)await doTrack();
 if(state.accountToken&&state.account)await loadMyOrders(false);
 if(state.accountToken&&state.account&&typeof loadClientWallet==='function')await loadClientWallet();
 render();
 showToast(approved?(paymentMethod==='cash'?'تمت الموافقة. ستدفع الزيادة كاش بعد انتهاء الخدمة.':'تمت الموافقة. حُجز المتاح من المحفظة، وأي عجز سيُدفع كاش بعد انتهاء الخدمة.'):'تم رفض طلب الزيادة.','success');
}
async function decideClientPrice(sn,id,approved){
 try{
  if(!approved){await applyClientPriceDecision(sn,id,false);return;}
  const cleanSN=String(sn||'').toUpperCase();
  const order=(state.tracked&&String(state.tracked.sn||'').toUpperCase()===cleanSN?state.tracked:null)||(state.myOrders||[]).find(item=>String(item.sn||'').toUpperCase()===cleanSN);
  if(order?.paymentMethod){await applyClientPriceDecision(sn,id,true);return;}
  try{await applyClientPriceDecision(sn,id,true,'wallet');}
  catch(error){
   const code=error.code||error.data?.code;
   if(code!=='CLIENT_WALLET_INSUFFICIENT_FOR_PRICE_INCREASE')throw error;
   const request=(order?.priceChangeRequests||state.tracked?.priceChangeRequests||[]).find(item=>String(item._id)===String(id));
   const choice=await chooseClientPriceIncreasePayment(sn,request);
   if(choice==='cash')await applyClientPriceDecision(sn,id,true,'cash');
   else if(choice==='reject')await applyClientPriceDecision(sn,id,false);
  }
 }catch(error){showToast(error.message||'تعذر تسجيل القرار.');}
}
async function submitClientRating(sn){
  if(state.ratingSubmitting)return;
  const stars=Number(state.ratingStars);
  if(!Number.isInteger(stars)||stars<1||stars>5){showToast('اختار عدد النجوم.');return;}
  const blockFuture=stars===1&&Boolean(document.getElementById('clientRatingBlock')?.checked);
  const comment=String(state.ratingComment||'').trim().slice(0,500);
  state.ratingSubmitting=true;render();
  try{
    await API.rateOrder(sn,{stars,comment,blockFuture});
    state.ratingComment='';showToast('تم حفظ تقييمك بنجاح','success');state.trackInput=sn;await doTrack();
  }catch(error){showToast(error.message||'تعذر حفظ التقييم.');}
  finally{state.ratingSubmitting=false;render();}
}
async function refreshClientPage(){try{if(state.trackInput){const order=await API.getOrder(state.trackInput);state.tracked=order;render();}if(state.accountToken&&state.account)await Promise.allSettled([loadMyOrders(),loadNotifications()]);showToast('تم تحديث بيانات العميل.','success');}catch(error){showToast(error.message||'تعذر تحديث بيانات العميل.');}}
async function refreshTrackedSilently(){
 const input=String(state.trackInput||'').trim().toUpperCase();
 if(!VALIDATORS.sn(input)||clientChatPollInFlight||document.hidden)return;
 clientChatPollInFlight=true;
 try{
  const next=await API.getOrder(input);
  if(!state.tracked||String(state.tracked.sn||'').toUpperCase()!==input)return;
  const previous=state.tracked;
  const signature=o=>JSON.stringify({status:o?.status,acceptedOfferId:String(o?.acceptedOfferId||''),offers:(o?.offers||[]).map(x=>({id:String(x._id||''),status:x.offerStatus||x.status||'',accepted:!!x.accepted,price:x.priceNum??x.price??null})),priceChangeRequests:(o?.priceChangeRequests||[]).map(r=>({id:String(r._id||''),status:r.status||'',newPrice:r.newPrice??null,requestedAt:r.requestedAt||''})),canRate:o?.canRate,myRating:o?.myRating?String(o.myRating._id||o.myRating.createdAt||''):null});
  const orderChanged=signature(previous)!==signature(next);
  const messages=Array.isArray(next.chatMessages)?next.chatMessages:[];
  state.tracked=Object.assign({},next,{chatMessages:messages});
  if(Array.isArray(next.priceChangeRequests))state.tracked.priceChangeRequests=next.priceChangeRequests;
  updateClientChatDom(messages);
  if(orderChanged&&state.tab==='track'){
   if(!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)){
    const scrollY=window.scrollY||window.pageYOffset||0;render();window.scrollTo({top:scrollY,left:0,behavior:'instant'});focusClientPostAction();clientLiveRenderPending=false;
   }else clientLiveRenderPending=true;
  }
 }catch(_){/* Keep the last successful order and conversation visible during temporary network failures. */}
 finally{clientChatPollInFlight=false;}
}
let clientMessagesPollInFlight=false;
async function refreshTrackedChatSilently(){
 const input=String(state.trackInput||'').trim().toUpperCase();
 if(!VALIDATORS.sn(input)||!state.tracked||document.hidden||clientMessagesPollInFlight)return;
 clientMessagesPollInFlight=true;
 try{
  if(!state.tracked||String(state.tracked.sn||'').toUpperCase()!==input)return;
  const accepted=['تم اختيار فني','بانتظار تأكيد العميل','تم الانتهاء'].includes(state.tracked.status);
  let nextMessages=[];
  let nextRequests=state.tracked.priceChangeRequests||[];
  if(accepted){
   const data=await API.chat(input);
   nextMessages=Array.isArray(data.messages)?data.messages:[];
   nextRequests=Array.isArray(data.priceChangeRequests)?data.priceChangeRequests:nextRequests;
  }else{
   const offerIds=(state.tracked.offers||[]).map(offer=>String(offer._id||offer.offerId||offer.id||'')).filter(Boolean);
   const conversations=await Promise.all(offerIds.map(offerId=>API.chat(input,offerId)));
   nextMessages=conversations.flatMap(data=>Array.isArray(data.messages)?data.messages:[]);
  }
  const previousRequests=JSON.stringify((state.tracked.priceChangeRequests||[]).map(r=>({id:String(r._id||''),status:r.status||'',newPrice:r.newPrice??null,requestedAt:r.requestedAt||''})));
  state.tracked.chatMessages=nextMessages;
  state.tracked.priceChangeRequests=nextRequests;
  updateClientChatDom(nextMessages);
  const nextRequestSignature=JSON.stringify(nextRequests.map(r=>({id:String(r._id||''),status:r.status||'',newPrice:r.newPrice??null,requestedAt:r.requestedAt||''})));
  if(previousRequests!==nextRequestSignature&&['track','orders'].includes(state.tab)){
   if(!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)){
    const scrollY=window.scrollY||window.pageYOffset||0;render();window.scrollTo({top:scrollY,left:0,behavior:'instant'});focusClientPostAction();
   }else clientLiveRenderPending=true;
  }
 }catch(_){/* Keep the last successful conversation visible during temporary network failures. */}
 finally{clientMessagesPollInFlight=false;}
}
async function doTrack(){
  if(state.trackLoading)return;
  const input=state.trackInput.trim().toUpperCase();
  if(!input){state.trackError='اكتب كود التتبع.';render();return;}
  if(!VALIDATORS.sn(input)){state.trackError='كود التتبع غير صحيح. راجع الكود وحاول مرة أخرى.';render();return;}
  state.trackLoading=true;state.trackError='';state.tracked=null;render();
  try{const order=await API.getOrder(input);state.tracked=order;}catch(error){state.trackError=error.message||'تعذر عرض الطلب حاليًا. حاول مرة أخرى.';}finally{state.trackLoading=false;render();focusClientPostAction();}
}
async function changeFixedOrderToCash(sn){
 const code=String(sn||'').trim().toUpperCase();
 if(!VALIDATORS.sn(code))return showToast('كود الطلب غير صحيح.');
 if(!confirm('هل تريد تغيير طريقة الدفع إلى كاش للفني بعد انتهاء الخدمة؟'))return;
 try{
  const result=await API.changePaymentMethod(code,'cash');
  state.trackInput=code;
  await doTrack();
  if(state.accountToken&&state.account)await loadMyOrders(false);
  showToast(result?.message||'تم تغيير طريقة الدفع إلى كاش.','success');
 }catch(error){showToast(error?.message||'تعذر تغيير طريقة الدفع.','error');}
}
async function confirmClientCompletion(sn,fromModal=false){
  const code=String(sn||'').trim().toUpperCase();
  if(!VALIDATORS.sn(code))return showToast('كود الطلب غير صحيح.');
  if(!fromModal&&!confirm('هل تؤكد استلام الخدمة؟ بعد التأكيد يبدأ ضمان الإصلاح لمدة 14 يومًا.'))return;
  try{
    await API.confirmCompletion(code);
    state.trackInput=code;
    await doTrack();
    if(state.accountToken&&state.account)await loadMyOrders(false);
    document.getElementById('client-completion-confirm-modal')?.remove();
    showToast('تم تأكيد استلام الخدمة وبدأ ضمان الـ14 يومًا.','success');
  }catch(error){
    showToast(error.message||'تعذر تأكيد استلام الخدمة حاليًا.');
    if(fromModal)showPendingCompletionModal();
  }
}
function chooseClientOrderPayment(sn,offerId){
 return new Promise(resolve=>{
  const modalId='client-order-payment-choice';
  document.getElementById(modalId)?.remove();
  const offer=[...(state.tracked?.offers||[]),...(state.myOrders||[]).flatMap(order=>order.offers||[])].find(item=>String(item._id||item.offerId||item.id||'')===String(offerId));
  const amount=Number(offer?.priceNum??offer?.price??0);
  const overlay=document.createElement('div');
  overlay.id=modalId;
  overlay.className='fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/60 p-4';
  overlay.innerHTML='<div role="dialog" aria-modal="true" aria-labelledby="client-order-payment-title" class="w-full max-w-sm rounded-2xl bg-white p-5 text-right shadow-2xl">'+
   '<h3 id="client-order-payment-title" class="text-[15px] font-black text-slate-900">اختيار طريقة الدفع</h3>'+
   '<p class="mt-2 text-[12px] leading-6 text-slate-600">بعد قبول العرض بسعر '+escHtml(amount.toLocaleString('ar-EG'))+' جنيه، اختر طريقة الدفع للطلب بالكامل. هذا الاختيار سيُطبق على أي زيادة لاحقة.</p>'+
   '<div class="mt-4 grid gap-2">'+
    '<button type="button" data-choice="wallet" class="w-full rounded-xl bg-blue-700 p-3 text-[12px] font-extrabold text-white">محفظة ساتڤيو — حجز السعر الأساسي</button>'+
    '<button type="button" data-choice="cash" class="w-full rounded-xl bg-emerald-600 p-3 text-[12px] font-extrabold text-white">كاش بعد انتهاء الخدمة — بدون خصم من المحفظة</button>'+
    '<button type="button" data-choice="back" class="w-full rounded-xl border border-slate-300 bg-white p-3 text-[12px] font-extrabold text-slate-700">رجوع</button>'+
   '</div></div>';
  const finish=choice=>{document.removeEventListener('keydown',onKey);overlay.remove();resolve(choice==='back'?'':choice);};
  const onKey=event=>{if(event.key==='Escape')finish('back');};
  overlay.addEventListener('click',event=>{const button=event.target.closest('[data-choice]');if(button)finish(button.dataset.choice);});
  document.addEventListener('keydown',onKey);
  document.body.appendChild(overlay);
 });
}
async function acceptOffer(sn,offerId){
  if(!confirm('تأكيد اختيار هذا الفني؟ ستختار طريقة الدفع في الخطوة التالية.'))return;
  if(state.acceptingOffer)return;
  state.acceptingOffer=offerId;render();
  try{
    const savedOrder=(state.myOrders||[]).find(order=>String(order.sn||'').toUpperCase()===String(sn||'').toUpperCase());
    const paymentMethod=String(savedOrder?.paymentMethod||state.tracked?.paymentMethod||'').trim()||await chooseClientOrderPayment(sn,offerId);
    if(!paymentMethod)return;
    try{
      await API.acceptOffer(sn,offerId,paymentMethod);
    }catch(error){
      if(paymentMethod!=='wallet'||error.code!=='CLIENT_WALLET_INSUFFICIENT_FOR_BASE_PRICE'&&error.data?.code!=='CLIENT_WALLET_INSUFFICIENT_FOR_BASE_PRICE')throw error;
      if(!confirm('رصيد محفظتك غير كافٍ لحجز السعر الأساسي. هل تريد اختيار الدفع كاش لهذا الطلب بالكامل؟'))throw error;
      await API.acceptOffer(sn,offerId,'cash');
    }
    showToast(paymentMethod==='wallet'?'تم قبول العرض وحجز السعر الأساسي من محفظتك. أي زيادة ستُغطّى من المتاح بالمحفظة والباقي كاش.':'تم قبول العرض. السعر الأساسي وأي زيادة لاحقة كاش، ولن يتم الخصم من محفظتك.','success');
    state.trackInput=sn;await doTrack();focusClientPostAction();
  }catch(error){showToast(error.message||'تعذر قبول العرض حاليًا.');}
  finally{state.acceptingOffer='';render();focusClientPostAction();}
}
async function sendComplaint(){
  if(state.complaintLoading)return;
  if(!VALIDATORS.name(state.complaintName)){showToast('اكتب اسم العميل المسجل مع الطلب بشكل صحيح.');document.getElementById('complaintNameInput')?.focus();return;}
  if(!VALIDATORS.sn(state.complaintSn)){showToast('اكتب كود الطلب بشكل صحيح.');document.getElementById('complaintSnInput')?.focus();return;}
  if(!VALIDATORS.text(state.complaintText,10,1000)){showToast('اكتب تفاصيل الشكوى في 10 حروف على الأقل.');document.getElementById('complaintTextInput')?.focus();return;}
  state.complaintLoading=true;render();
  try{
    await API.sendComplaint({sn:state.complaintSn,clientName:state.complaintName,text:state.complaintText});
    showToast('تم إرسال الشكوى بنجاح، وستتم مراجعتها من الإدارة.','success');
    state.complaintSn='';state.complaintName='';state.complaintText='';
  }catch(error){showToast(error.message||'تعذر إرسال الشكوى حاليًا.');}finally{state.complaintLoading=false;render();}
}
document.addEventListener('DOMContentLoaded',()=>{
  const startupTasks=Promise.allSettled([loadServices(),loadPublicContent(),initializeClientAccount()]);
  render();
  startupTasks.finally(()=>{const overlay=document.getElementById('clientLoadingOverlay');if(overlay)overlay.classList.add('is-hidden');});
  document.addEventListener('click',handleOutsideServiceClick);
  let clientLivePollInFlight=false,clientNotificationPollInFlight=false;
  setInterval(async function(){
    if(document.hidden||clientLivePollInFlight)return;
    if(state.accountToken&&state.account&&!clientNotificationPollInFlight){
      clientNotificationPollInFlight=true;
      loadNotifications().catch(()=>{}).finally(()=>{clientNotificationPollInFlight=false;});
    }
    if(!state.accountToken||!state.account)return;
    clientLivePollInFlight=true;
    try{
      const before=JSON.stringify((state.myOrders||[]).map(o=>({id:String(o._id||''),status:o.status,acceptedOfferId:String(o.acceptedOfferId||''),updatedAt:o.updatedAt||'',offers:(o.offers||[]).map(x=>({id:String(x._id||''),price:x.priceNum??x.price??null,status:x.offerStatus||''})),priceChangeRequests:(o.priceChangeRequests||[]).map(r=>({id:String(r._id||''),status:r.status||'',newPrice:r.newPrice??null,requestedAt:r.requestedAt||''}))})));
      const data=await API.getMyOrders();state.myOrders=Array.isArray(data.orders)?data.orders:[];
      const after=JSON.stringify(state.myOrders.map(o=>({id:String(o._id||''),status:o.status,acceptedOfferId:String(o.acceptedOfferId||''),updatedAt:o.updatedAt||'',offers:(o.offers||[]).map(x=>({id:String(x._id||''),price:x.priceNum??x.price??null,status:x.offerStatus||''})),priceChangeRequests:(o.priceChangeRequests||[]).map(r=>({id:String(r._id||''),status:r.status||'',newPrice:r.newPrice??null,requestedAt:r.requestedAt||''}))})));
      if(before!==after&&state.tab==='orders')clientLiveRenderPending=true;
      if(clientLiveRenderPending&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)){
        clientLiveRenderPending=false;const scrollY=window.scrollY||window.pageYOffset||0;render();window.scrollTo({top:scrollY,left:0,behavior:'instant'});focusClientPostAction();
      }
    }catch(_){/* Keep the last successful orders during temporary network failures. */}
    finally{clientLivePollInFlight=false;}
  },25000);
  setInterval(async function(){
    if(document.hidden||!state.tracked||!state.trackInput)return;
    await refreshTrackedSilently();
  },25000);
  setInterval(refreshTrackedChatSilently,10000);
});
render();

window.addEventListener('message',event=>{if(event.origin!==location.origin||event.data?.type!=='satview-client-profile-logout')return;if(typeof performClientLogout==='function')void performClientLogout();});
window.addEventListener('message',event=>{if(event.origin!==location.origin||event.data?.type!=='satview-account-frame-height')return;const frame=document.getElementById('clientAccountFrame');const height=Number(event.data.height);if(frame&&Number.isFinite(height))frame.style.height=Math.max(700,Math.min(6000,height))+'px';});
