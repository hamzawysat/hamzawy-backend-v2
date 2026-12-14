(function(){
'use strict';
const DOWNLOAD_URL='https://www.hamzawy-sat.dynv6.net/download';
const SCHEME='hamzawy';
let fallbackTimer=null;
let leftPage=false;
function isBrowserDashboard(){
 return !window.ReactNativeWebView&&!navigator.standalone&&!(window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches)&&!/;\s*wv\)/i.test(navigator.userAgent||'');
}
function showDownloadNotice(kind){
 let box=document.getElementById('fanni-app-action-notice');
 if(!box){
  box=document.createElement('div');box.id='fanni-app-action-notice';
  box.setAttribute('role','status');box.dir='rtl';
  box.style.cssText='position:fixed;z-index:99999;left:12px;right:12px;bottom:18px;max-width:620px;margin:auto;padding:14px;border:1px solid #bfdbfe;border-radius:16px;background:#eff6ff;box-shadow:0 8px 28px rgba(15,23,42,.2);color:#1e3a8a;text-align:center;font-weight:800;font-size:13px;line-height:1.8';
  document.body.appendChild(box);
 }
 const message=kind==='offer'?'حمّل تطبيق ساتڤيو عشان تقدر تقدم عرضك على الطلب ده.':'حمّل تطبيق ساتڤيو عشان تقدر تبعت طلب شحن المحفظة.';
 box.innerHTML='<div>'+message+'</div><a href="'+DOWNLOAD_URL+'" style="display:inline-flex;margin-top:8px;padding:9px 16px;border-radius:10px;background:#2E7CF6;color:#fff;text-decoration:none;font-weight:900">اضغط هنا لتحميل التطبيق</a><button type="button" aria-label="إغلاق" style="margin-right:12px;color:#475569;font-weight:900" onclick="this.parentNode.remove()">إغلاق</button>';
}
function openInApp(kind,sn){
 if(!isBrowserDashboard())return false;
 if(fallbackTimer)clearTimeout(fallbackTimer);
 leftPage=false;
 const query=kind==='offer'?'action=offer&sn='+encodeURIComponent(String(sn||'')):'action=topup';
 const deepLink=SCHEME+'://technician?'+query;
 const markLeft=()=>{leftPage=true;if(fallbackTimer){clearTimeout(fallbackTimer);fallbackTimer=null;}};
 document.addEventListener('visibilitychange',function onVisibility(){
  if(document.visibilityState==='hidden'){markLeft();document.removeEventListener('visibilitychange',onVisibility);}
 });
 window.addEventListener('pagehide',markLeft,{once:true});
 try{window.location.href=deepLink;}catch(_){}
 fallbackTimer=setTimeout(()=>{if(!leftPage&&document.visibilityState==='visible')showDownloadNotice(kind);},1100);
 return true;
}
const originalOpenOffer=window.openOffer;
if(typeof originalOpenOffer==='function')window.openOffer=function(sn){if(openInApp('offer',sn))return;return originalOpenOffer.apply(this,arguments);};
const originalSubmitOffer=window.submitOffer;
if(typeof originalSubmitOffer==='function')window.submitOffer=function(){if(openInApp('offer',(typeof state!=='undefined'&&state.offerModal?state.offerModal.sn:'')))return;return originalSubmitOffer.apply(this,arguments);};
const originalSubmitWallet=window.submitWallet;
if(typeof originalSubmitWallet==='function')window.submitWallet=function(){if(openInApp('topup'))return;return originalSubmitWallet.apply(this,arguments);};

function preserveTechnicianInvite(){
 if(!isBrowserDashboard())return;
 const referralCode=new URLSearchParams(window.location.search).get('ref');
 if(!referralCode)return;
 const code=String(referralCode).trim().slice(0,50);
 if(!code)return;
 const box=document.createElement('section');
 box.id='fanni-invite-notice';
 box.setAttribute('role','status');
 box.setAttribute('aria-live','polite');
 box.dir='rtl';
 box.style.cssText='position:relative;z-index:10;margin:16px auto;max-width:680px;padding:18px;border:1px solid #bfdbfe;border-radius:16px;background:#eff6ff;color:#1e3a8a;text-align:center;font-weight:800;font-size:14px;line-height:1.9;box-shadow:0 8px 24px rgba(15,23,42,.08)';
 box.textContent='جارٍ التحقق من كود الدعوة…';
 const host=document.getElementById('app')||document.body;
 host.prepend(box);
 fetch('/api/referrals/prepare-fanni',{
  method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},
  body:JSON.stringify({referralCode:code}),cache:'no-store',credentials:'same-origin'
 }).then(async response=>{
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.claimToken)throw new Error(data.message||'تعذر التحقق من الدعوة');
  return String(data.claimToken);
 }).then(claimToken=>{
  box.replaceChildren();
  const message=document.createElement('p');
  message.textContent='لديك دعوة للانضمام إلى SATVIEW كفني. احتفظ بكود الدعوة واختَر بنفسك طريقة المتابعة.';
  const codeLabel=document.createElement('strong');
  codeLabel.textContent='كود الدعوة: '+code;
  codeLabel.style.cssText='display:block;margin:10px 0;padding:10px;border-radius:10px;background:#fff;border:1px solid #bfdbfe;direction:ltr;overflow-wrap:anywhere';
  const actions=document.createElement('div');
  actions.style.cssText='display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:12px';
  const openButton=document.createElement('button');
  openButton.type='button';
  openButton.textContent='فتح التطبيق';
  openButton.style.cssText='padding:11px 20px;border:0;border-radius:10px;background:#1d4ed8;color:#fff;font:inherit;font-weight:900;cursor:pointer';
  openButton.addEventListener('click',function(){
   window.location.href=SCHEME+'://technician?action=register&claim='+encodeURIComponent(claimToken);
  });
  const downloadButton=document.createElement('a');
  downloadButton.href=DOWNLOAD_URL+'?claim='+encodeURIComponent(claimToken);
  downloadButton.textContent='تحميل التطبيق';
  downloadButton.style.cssText='display:inline-flex;align-items:center;padding:11px 20px;border-radius:10px;background:#fff;border:1px solid #1d4ed8;color:#1d4ed8;text-decoration:none;font:inherit;font-weight:900';
  actions.append(openButton,downloadButton);
  box.append(message,codeLabel,actions);
 }).catch(error=>{
  box.textContent='تعذر التحقق من كود الدعوة. راجع الرابط أو تواصل مع الدعم. '+String(error.message||'');
 });
}
preserveTechnicianInvite();
})();