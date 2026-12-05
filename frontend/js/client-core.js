
'use strict';
let globalRefreshInProgress=false;
const IS_DEV=location.hostname==='localhost'||location.hostname==='127.0.0.1';
const log=(...args)=>{if(IS_DEV)console.log(...args)};
function escHtml(value){
  if(value==null)return '';
  return String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function escAttr(value){return escHtml(value).replace(/`/g,'&#96;')}

// أيقونات متنوعة ومخصصة حسب نوع الخدمة لتقليل تكرار الرموز.
function serviceIconFor(name){
  const s=String(name||'');
  const rules=[
    [/كاميرات|مراقبة/,'📹'],
    [/دش|رسيفر|استقبال|شاشة تلفزيون|شاشات/,'📡'],
    [/تنظيف سجاد|موكيت|كنب|انتريهات|مراتب/,'🧽'],
    [/مكافحة حشرات/,'🪲'],
    [/تنظيف خزانات|خزانات مياه/,'🛢️'],
    [/تنظيف زجاج|واجهات زجاج|زجاج/,'🪟'],
    [/تنظيف|تطهير/,'🧹'],
    [/كهربائي سيارات/,'🚗'],
    [/كهرباء|كهربائي|قواطع|مفاتيح|برايز|إضاءة|نجف|لوحة الكهرباء/,'⚡'],
    [/مراوح|مروحة/,'🌀'],
    [/تسريب|مياه|سباك|صرف صحي|سيفون|خلاطات|حوض|حمامات|مواسير|قاعدة حمام/,'🚿'],
    [/تكييف|فريون|تبريد/,'❄️'],
    [/ثلاجات|فريزر|مبرد مياه/,'🧊'],
    [/غسالات|أطباق/,'🧺'],
    [/بوتاجاز|أفران|ميكروويف|غاز/,'🔥'],
    [/سخانات/,'♨️'],
    [/نجار|أثاث|موبيليا|دواليب|أبواب|شبابيك|مفصلات/,'🪚'],
    [/أقفال|كالون|قفل/,'🔐'],
    [/نقاش|دهانات|طلاء/,'🖌️'],
    [/ديكور|ورق حائط|جبس بورد/,'🎨'],
    [/شروخ|ترميم|محارة|بياض/,'🧱'],
    [/ألوميتال/,'🪟'],
    [/سيراميك|رخام|بناء|أرضيات|عزل|حجر|وزر|تشطيب|طوب/,'🧱'],
    [/كمبيوتر|لابتوب|طابعات/,'💻'],
    [/راوتر|إنترنت|شبكات/,'📶'],
    [/موبايلات/,'📱'],
    [/نقل أثاث|نقل أجهزة|نقل/,'🚚'],
    [/ستائر/,'🪟'],
    [/تركيب رفوف|تركيب مرايات/,'🪛'],
    [/لحام|معدن/,'🛠️'],
    [/مضخات|مواتير/,'⚙️'],
    [/تركيب|فك|تثبيت|صيانة|إصلاح|تصليح/,'🔧']
  ];
  for(const [pattern,icon] of rules) if(pattern.test(s)) return icon;
  const variety=['🔩','🪜','🧲','🪠','🧯','🏠','📐','🧰','🪛','🧱','⚙️','🔨'];
  let hash=0;
  for(let i=0;i<s.length;i++) hash=(hash*31+s.charCodeAt(i))>>>0;
  return variety[hash%variety.length];
}

function sanitizeInput(value,max=500){
  return String(value||'').trim().slice(0,max)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'');
}
function normalizeDigits(value){
  return String(value??'').replace(/[٠-٩۰-۹]/g,d=>{
    const code=d.charCodeAt(0);
    return String(code>=0x0660&&code<=0x0669?code-0x0660:code-0x06F0);
  });
}
function containsPhoneNumber(value){
  const text=normalizeDigits(value);
  const chunks=text.match(/\d(?:\D{0,6}\d){9,14}/g)||[];
  for(const chunk of chunks){
    const digits=chunk.replace(/\D/g,'');
    for(let i=0;i<=digits.length-11;i++){
      if(/^01[0125]\d{8}$/.test(digits.slice(i,i+11)))return true;
    }
    if(/^201[0125]\d{8}$/.test(digits))return true;
    if(/^00201[0125]\d{8}$/.test(digits))return true;
  }
  return false;
}
function maskPhoneNumbers(value){
  const text=String(value??'');
  const chunks=text.match(/\d(?:\D{0,6}\d){9,14}/g)||[];
  let result=text;
  for(const chunk of chunks){
    const digits=normalizeDigits(chunk).replace(/\D/g,'');
    let shouldMask=false;
    for(let i=0;i<=digits.length-11;i++){
      if(/^01[0125]\d{8}$/.test(digits.slice(i,i+11))){
        shouldMask=true;
        break;
      }
    }
    if(/^201[0125]\d{8}$/.test(digits)||/^00201[0125]\d{8}$/.test(digits)){
      shouldMask=true;
    }
    if(shouldMask)result=result.replace(chunk,'[رقم تواصل مخفي]');
  }
  return result;
}
function validateNoPhoneInCustomerFields(payload){
  const fields=[
    ['اسم العميل',payload.clientName],
    ['المنطقة',payload.area],
    ['العنوان التفصيلي',payload.address],
    ['وصف المشكلة',payload.description],
    ['الميزانية',payload.budget],
    ['تفاصيل الشكوى',payload.complaintText],
    ['رسالة إضافية',payload.message]
  ];
  for(const [label,value] of fields){
    if(value!=null&&String(value).trim()&&containsPhoneNumber(value)){
      throw new Error('ممنوع كتابة أرقام التليفونات داخل خانة '+label+'؛ استخدم خانة رقم التليفون المخصصة.');
    }
  }
  return true;
}
let AREA_OPTIONS=[];
const VALIDATORS={
  phone:value=>/^01[0125]\d{8}$/.test(normalizeDigits(String(value||'')).replace(/\D/g,'')),
  name:value=>String(value||'').trim().length>=2&&String(value||'').trim().length<=50,
  text:(value,min,max)=>String(value||'').trim().length>=min&&String(value||'').trim().length<=max,
  sn:value=>/^SN\d{6}$/i.test(String(value||'').trim())
};
let CATEGORIES=[];
let ALL_SERVICES=[];
let TECHNICIAN_COUNTS={};
let SERVICE_PRICING={};
const API={
  tokenKey(sn){return 'sonaa_client_token_'+String(sn||'').toUpperCase()},
  saveClientToken(sn,token){
    if(!VALIDATORS.sn(sn)||typeof token!=='string'||!token)return false;
    try{localStorage.setItem(this.tokenKey(sn),token);return true;}catch(error){log('تعذر حفظ بيانات المتابعة:',error);return false;}
  },
  getClientToken(sn){
    if(!VALIDATORS.sn(sn))return '';
    try{return localStorage.getItem(this.tokenKey(sn))||'';}catch(error){log('تعذر قراءة بيانات المتابعة:',error);return '';}
  },
  async request(url,options={}){
    try{let dv='';try{dv=localStorage.getItem('satview.device-id.v1')||'';}catch(e){}if(!dv){dv='dv-'+Math.random().toString(16).slice(2)+Date.now().toString(16);try{localStorage.setItem('satview.device-id.v1',dv);}catch(e){}}options.headers={...(options.headers||{}),'X-Device-Id':dv};}catch(e){}
    let response;
    let raw;
    const timeoutMs=Number(options.timeoutMs)||20000;
    const requestOptions={...options};
    delete requestOptions.timeoutMs;
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    let timeoutId=null;
    if(controller)timeoutId=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      response=await fetch(url,{...requestOptions,cache:requestOptions.cache||'no-store',credentials:'same-origin',headers:{...(options.headers||{})},...(controller?{signal:controller.signal}:{})});
      raw=await response.text();
    }catch(error){
      log('تعذر إتمام الطلب:',error);
      if(controller&&controller.signal.aborted)throw new Error('انتهت مهلة الاتصال بالخادم. تأكد من حالة العملية قبل إعادة المحاولة.');
      throw new Error('تعذر الاتصال. تأكد من اتصال الإنترنت وحاول مرة أخرى.');
    }finally{
      if(timeoutId!==null)clearTimeout(timeoutId);
    }
    let data={};
    try{data=raw?JSON.parse(raw):{};}catch{data={};}
    log('استجابة الطلب:',response.status,data);
    if(!response.ok){
      const isMaintenance=response.status===503&&data.code==='MAINTENANCE_MODE';
      const serverMessage=isMaintenance?(typeof data.message==='string'&&data.message.trim()?data.message.trim():'الموقع تحت الصيانة مؤقتًا. سنعود للعمل قريبًا.'):(response.status===404||response.status>=500?'تعذر تنفيذ طلبك حاليًا. حاول مرة أخرى.':(typeof data.message==='string'&&data.message.trim()?data.message.trim():''));
      const error=new Error(serverMessage||(response.status===404?'لم نتمكن من العثور على البيانات المطلوبة.':'حصلت مشكلة أثناء تنفيذ الطلب. حاول مرة أخرى.'));
      error.status=response.status;
      error.code=data.code||'';
      error.data=data;
      error.details=Array.isArray(data.details)?data.details:[];
      throw error;
    }
    return data;
  },
  async registerClient(payload){return this.request('/api/client/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});},
  async loginClient(payload){return this.request('/api/client/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});},
  async getClientMe(token){return this.request('/api/client/me',{method:'GET',headers:{Authorization:'Bearer '+token}});},
  async getMyOrders(){return this.request('/api/client/orders',{method:'GET',headers:{Authorization:'Bearer '+state.accountToken}});},
  async markClientOffersViewed(){return this.request('/api/client/orders/offers/mark-viewed',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify({})});},
  async getClientWallet(){return this.request('/api/client/wallet',{method:'GET',headers:{Authorization:'Bearer '+state.accountToken}});},
  async payForClientOrder(sn){return this.request('/api/client/orders/'+encodeURIComponent(sn)+'/pay',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify({})});},
  async getUnifiedSubscriptionPlans(){return this.request('/api/subscriptions/plans',{method:'GET'});},
  async getUnifiedClientSubscriptions(){return this.request('/api/subscriptions/client/mine',{method:'GET',headers:{Authorization:'Bearer '+state.accountToken}});},
  async requestUnifiedSubscription(payload){return this.request('/api/subscriptions/client/request',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify(payload)});},
  async requestUnifiedSubscriptionRenewal(payload){return this.request('/api/subscriptions/client/request-renewal',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify(payload)});},
  async requestUnifiedMaintenanceVisit(payload){return this.request('/api/subscriptions/client/request-visit',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify(payload)});},
  async confirmUnifiedMaintenanceVisit(id){return this.request('/api/subscriptions/client/visits/'+encodeURIComponent(id)+'/confirm-completion',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify({})});},
  async createClientWalletTopup(payload){return this.request('/api/client/wallet/topup',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify(payload)});},
  async getWalletSettings(){return this.request('/api/wallet-settings',{method:'GET'});},
  async getNotifications(){return this.request('/api/notifications/client',{method:'GET',headers:{Authorization:'Bearer '+state.accountToken}});},
  async readNotification(id){return this.request('/api/notifications/client/'+encodeURIComponent(id)+'/read',{method:'PATCH',headers:{Authorization:'Bearer '+state.accountToken}});},
  async readAllNotifications(){return this.request('/api/notifications/client/read-all',{method:'PATCH',headers:{Authorization:'Bearer '+state.accountToken}});},
  async replyToNotification(id,message){return this.request('/api/notifications/client/'+encodeURIComponent(id)+'/reply',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify({message})});},
  async claimOldOrder(sn){
    const oldToken=this.getClientToken(sn);
    if(!oldToken)throw new Error('لم نعثر على رمز الملكية القديم لهذا الطلب على هذا الجهاز. لو فقدته، تواصل مع الإدارة.');
    return this.request('/api/client/orders/claim',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify({sn,clientToken:oldToken})});
  },
  async getAreas(){
    const data=await this.request('/api/areas',{method:'GET'});
    return Array.isArray(data?.areas)?data.areas:[];
  },
  async getServices(){
    const data=await this.request('/api/services',{method:'GET'});
    if(!data||typeof data!=='object')throw new Error('استجابة الخدمات غير سليمة.');
    const categories=Array.isArray(data.categories)?data.categories:[];
    const services=Array.isArray(data.services)?data.services:[];
    if(!categories.length||!services.length)throw new Error('قائمة الخدمات غير متاحة حاليًا. حاول مرة أخرى بعد قليل.');
    for(const cat of categories){
      if(!cat||typeof cat.label!=='string'||!Array.isArray(cat.services))throw new Error('بيانات الأقسام غير سليمة.');
    }
    return data;
  },
  async createOrder(payload){
    if(state.servicesLoading)throw new Error('جاري تحميل قائمة الخدمات، انتظر لحظة وحاول مرة أخرى.');
    if(state.servicesError)throw new Error('تعذر تحميل قائمة الخدمات. حدّث الصفحة وحاول مرة أخرى: '+state.servicesError);
    if(!ALL_SERVICES.length)throw new Error('قائمة الخدمات غير متاحة حاليًا. حدّث الصفحة وحاول مرة أخرى.');
    if(!VALIDATORS.name(payload.clientName))throw new Error('اكتب اسمك بشكل صحيح، من حرفين إلى 50 حرفًا.');
    const services=Array.isArray(payload.services)?payload.services:[];
    if(!services.length||services.some(item=>!ALL_SERVICES.includes(item.service)||!Number.isInteger(Number(item.quantity))||Number(item.quantity)<1||Number(item.quantity)>100))throw new Error('اختار خدمة واحدة على الأقل وحدد كمية صحيحة لكل خدمة.');
    if(!AREA_OPTIONS.includes(String(payload.area||'').trim()))throw new Error('اختار المنطقة أو الحي من قائمة المناطق المعتمدة.');
    if(!VALIDATORS.text(payload.address,5,250))throw new Error('اكتب العنوان التفصيلي بشكل صحيح.');
    if(!VALIDATORS.phone(payload.phone))throw new Error('رقم التليفون غير صحيح؛ لازم يكون 11 رقم ويبدأ بـ 01.');
    const description=String(payload.description||'').trim(),voiceRecordingData=String(payload.voiceRecordingData||'');if(description.length<10&&!voiceRecordingData)throw new Error('اكتب وصف المشكلة أو سجّل فويس يوضح المشكلة قبل إرسال الطلب.');
    validateNoPhoneInCustomerFields({...payload,description});
    const data=await this.request('/api/orders',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+state.accountToken},body:JSON.stringify({clientName:sanitizeInput(payload.clientName,50),service:services[0].service,services:services.map(item=>({service:sanitizeInput(item.service,100),quantity:Number(item.quantity)})),area:sanitizeInput(payload.area,100),address:sanitizeInput(payload.address,250),phone:normalizeDigits(String(payload.phone)).replace(/\\D/g,''),description:sanitizeInput(payload.description||'',1000),...(voiceRecordingData?{voiceRecordingData}:{}),budget:sanitizeInput(payload.budget||'',50),...(payload.paymentMethod?{paymentMethod:String(payload.paymentMethod)}:{}),...(payload.idempotencyKey?{idempotencyKey:String(payload.idempotencyKey)}:{})})});
    const order=data.order||data.data||{},sn=String(data.sn||order.sn||'').toUpperCase(),token=data.clientToken||order.clientToken||'';
    if(!VALIDATORS.sn(sn))throw new Error('تعذر إنشاء الطلب بشكل صحيح. حاول مرة أخرى، وإذا تكررت المشكلة تواصل مع خدمة العملاء.');
    if(token)this.saveClientToken(sn,token);return {...data,sn,clientToken:token};
  },
  async getOrder(sn){
    const cleanSN=sanitizeInput(sn,20).toUpperCase();
    if(!VALIDATORS.sn(cleanSN))throw new Error('كود التتبع غير صحيح. راجع الكود وحاول مرة أخرى.');
    const token=this.getClientToken(cleanSN)||state.accountToken;
    const headers={};
    if(token)headers.Authorization='Bearer '+token;
    const data=await this.request('/api/orders/'+encodeURIComponent(cleanSN),{method:'GET',headers});
    return data.order||data.data||data;
  },
  async acceptOffer(sn,offerId,paymentMethod){
    const cleanSN=sanitizeInput(sn,20).toUpperCase();
    if(!VALIDATORS.sn(cleanSN))throw new Error('كود الطلب غير صحيح.');
    if(!offerId)throw new Error('تعذر تحديد العرض المطلوب.');
    const token=this.getClientToken(cleanSN)||state.accountToken;
    if(!token)throw new Error('لم نتمكن من تأكيد ملكية الطلب على هذا الجهاز. استخدم الجهاز الذي أنشأت الطلب منه، أو الجهاز الذي حُفظت عليه بيانات المتابعة.');
    return this.request('/api/orders/'+encodeURIComponent(cleanSN)+'/accept',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({offerId,paymentMethod,clientToken:token})
    });
  },
  async changePaymentMethod(sn,paymentMethod){
    const cleanSN=sanitizeInput(sn,20).toUpperCase();
    if(!VALIDATORS.sn(cleanSN))throw new Error('كود الطلب غير صحيح.');
    const token=this.getClientToken(cleanSN)||state.accountToken;
    if(!token)throw new Error('سجّل الدخول أو افتح الطلب من الجهاز الذي حُفظت عليه بيانات المتابعة.');
    return this.request('/api/orders/'+encodeURIComponent(cleanSN)+'/payment-method',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({paymentMethod,clientToken:token})
    });
  },
  async confirmCompletion(sn){
    const cleanSN=sanitizeInput(sn,20).toUpperCase();
    if(!VALIDATORS.sn(cleanSN))throw new Error('كود الطلب غير صحيح.');
    const token=this.getClientToken(cleanSN)||state.accountToken;
    if(!token)throw new Error('سجّل الدخول أو افتح الطلب من الجهاز الذي حُفظت عليه بيانات المتابعة.');
    return this.request('/api/orders/'+encodeURIComponent(cleanSN)+'/confirm-completion',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({clientToken:token})
    });
  },
  async cancelOrder(sn){
    const cleanSN=sanitizeInput(sn,20).toUpperCase();
    if(!VALIDATORS.sn(cleanSN))throw new Error('كود الطلب غير صحيح.');
    const token=this.getClientToken(cleanSN)||state.accountToken;
    if(!token)throw new Error('سجّل الدخول أو افتح الطلب من الجهاز الذي حُفظت عليه بيانات المتابعة.');
    return this.request('/api/orders/'+encodeURIComponent(cleanSN)+'/cancel',{
      method:'POST',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({clientToken:token})
    });
  },
  async chat(sn,offerId){const token=this.getClientToken(sn)||state.accountToken;if(!token)throw new Error('سجّل الدخول لمتابعة المحادثة.');const query=offerId?'?offerId='+encodeURIComponent(offerId):'';return this.request('/api/orders/'+encodeURIComponent(sn)+'/chat'+query,{method:'GET',headers:{Authorization:'Bearer '+token}});},
  async sendChat(sn,text,offerId){const token=this.getClientToken(sn)||state.accountToken;if(!token)throw new Error('سجّل الدخول لمتابعة المحادثة.');return this.request('/api/orders/'+encodeURIComponent(sn)+'/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({text,...(offerId?{offerId}:{})})});},
  async decidePrice(sn,id,approved,paymentMethod){const token=this.getClientToken(sn)||state.accountToken;if(!token)throw new Error('سجّل الدخول لمتابعة الطلب.');return this.request('/api/orders/'+encodeURIComponent(sn)+'/price-change/'+encodeURIComponent(id)+'/decision',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({approved,...(paymentMethod?{paymentMethod}:{})})});},
  async rateOrder(sn,payload){
    const cleanSN=sanitizeInput(sn,20).toUpperCase();
    if(!VALIDATORS.sn(cleanSN))throw new Error('كود الطلب غير صحيح.');
    const token=this.getClientToken(cleanSN)||state.accountToken;
    if(!token)throw new Error('لازم تسجّل الدخول بحسابك لمتابعة الطلب حتى نتحقق من ملكيتك.');
    return this.request('/api/orders/'+encodeURIComponent(cleanSN)+'/rating',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({...payload,clientToken:token})});
  },
  async sendComplaint(payload){
    const sn=sanitizeInput(payload?.sn,20).toUpperCase();
    const clientName=sanitizeInput(payload?.clientName,50);
    const text=sanitizeInput(payload?.text,1000);
    if(!VALIDATORS.sn(sn)){throw new Error('كود الطلب غير صحيح.');}
    if(!VALIDATORS.name(clientName)){throw new Error('اكتب اسم العميل المسجل مع الطلب، من حرفين إلى 50 حرفًا.');}
    if(containsPhoneNumber(clientName)){throw new Error('ممنوع كتابة رقم تليفون داخل اسم العميل.');}
    if(!VALIDATORS.text(text,10,1000)){throw new Error('اكتب تفاصيل الشكوى في 10 حروف على الأقل.');}
    if(containsPhoneNumber(text)){throw new Error('ممنوع كتابة رقم تليفون داخل تفاصيل الشكوى.');}
    return this.request('/api/complaints',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sn,clientName,text})});
  },
  async trackComplaints(payload){
    const sn=sanitizeInput(payload?.sn,20).toUpperCase();
    const clientName=sanitizeInput(payload?.clientName,50);
    if(!sn||!clientName){throw new Error('EMPTY_FIELDS');}
    if(!VALIDATORS.sn(sn)){throw new Error('INVALID_SN');}
    if(!VALIDATORS.name(clientName)){throw new Error('INVALID_NAME');}
    const url='/api/complaints/track?sn='+encodeURIComponent(sn)+'&clientName='+encodeURIComponent(clientName);
    return this.request(url,{method:'GET'});
  }
};
const forceClientRegistration=(new URLSearchParams(window.location.search).get('tab')||'').replace(/[\u200B-\u200D\u2060\uFEFF]/g,'').trim().toLowerCase()==='register'||!!new URLSearchParams(window.location.search).get('ref');
function loadStoreCartState(){
  try{
    const raw=localStorage.getItem('sonaa_store_cart_v1');
    const parsed=raw?JSON.parse(raw):{};
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return {};
    const restored={};
    for(const [role,items] of Object.entries(parsed)){
      if(!/^[a-z][a-z0-9_-]{0,30}$/i.test(role)||!Array.isArray(items))continue;
      restored[role]=items.slice(0,100).map(item=>{
        const productId=String(item?.productId||'').trim();
        const quantity=Number(item?.quantity);
        const price=Number(item?.price);
        if(!productId||productId.length>120||!Number.isInteger(quantity)||quantity<1||quantity>1000||!Number.isFinite(price)||price<0)return null;
        return {productId,name:String(item?.name||'').slice(0,200),price,type:String(item?.type||'product').slice(0,40),quantity};
      }).filter(Boolean);
    }
    return restored;
  }catch(error){
    console.warn('تعذر استعادة سلة المتجر المحفوظة:',error);
    return {};
  }
}
let state={
  storeCartByRole:loadStoreCartState(),storeProducts:[],myStoreOrders:[],
  unifiedSubscriptionPlans:[],unifiedSubscriptions:[],unifiedSubscriptionVisits:[],commerceView:'current',unifiedPlanDetailsOpen:{},unifiedPaymentMethods:{},commerceLoading:false,commerceError:'',walletBalance:0,walletFrozen:false,walletTransactions:[],walletTopupRequests:[],walletTransferNumbers:[],walletLoading:false,walletSubmitting:false,walletFromPhone:'',walletAmount:'',walletMethod:'vodafone_cash',walletReference:'',walletIdempotencyKey:'',walletError:'',walletSuccess:'',
  account:null,accountInitializing:false,accountToken:(()=>{try{return localStorage.getItem('sonaa_client_account_token')||'';}catch{return '';}})(),accountAuthMode:forceClientRegistration?'register':'login',accountLoading:false,accountError:'',myOrders:[],accountOrdersLoading:false,accountOrdersTab:'current',notifications:[],notificationsUnread:0,notificationsOpen:false,pendingSubscriptionVisits:[],pendingSubscriptionVisitsLoading:false,pendingSubscriptionVisitsCheckedAt:0,
  tab:'home',clientNewRequestChoice:'technician',service:'',serviceQuantities:{},clientName:'',area:'',areaSearch:'',address:'',phone:'',budget:'',paymentMethod:'cash',desc:'',voiceBlob:null,voiceUrl:'',voiceRecordingData:'',voiceRecorder:null,voiceChunks:[],voiceRecording:false,loading:false,sn:null,
  trackInput:'',tracked:null,trackError:'',trackLoading:false,acceptingOffer:'',
  ratingStars:5,ratingComment:'',ratingSubmitting:false,
  complaintSn:'',complaintName:'',complaintText:'',complaintLoading:false,
  complaintTrackSn:'',complaintTrackName:'',complaintTrackLoading:false,complaintTrackError:'',complaintTrackResults:null,
  showService:false,openCategory:'',searchService:'',
  servicesLoading:true,servicesError:'',servicesLoaded:false,publicContent:{siteName:'ساتڤيو',maintenance:false,maintenanceMessage:'',announcement:'',faqs:[]},
  
};
const CLIENT_TAB_DEFINITIONS=[{id:'new',label:'طلب جديد'},{id:'orders',label:'طلباتي'},{id:'wallet',label:'محفظتي'},{id:'subscriptions',label:'الاشتراكات'},{id:'store',label:'المتجر'},{id:'complaint',label:'شكوى'}];
