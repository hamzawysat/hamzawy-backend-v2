'use strict';

async function loadMyOffers(){
 if(!getToken())return false;

 try{
  const [offersResult,visitsResult]=await Promise.allSettled([API.myOffers(),API.subscriptionVisits()]);
  if(offersResult.status!=='fulfilled')throw offersResult.reason;
  const data=offersResult.value;
  state.subscriptionVisits=visitsResult.status==='fulfilled'?extractList(visitsResult.value,['visits']):[];
  const allOffers=extractList(data,['offers','items','requests']);
   const isCompletedOffer=o=>['تم الانتهاء','مكتمل','مكتملة','completed','finished'].includes(String(o?.orderStatus||o?.status||'').trim().toLowerCase());
   state.completedOffers=allOffers.filter(isCompletedOffer);
   state.myOffers=allOffers.filter(o=>!isCompletedOffer(o));
  applyFilter();
  render();
  return true;
 }catch(e){
  log('my offers',e);

  if(e.status===401){
   toast('انتهت جلسة الدخول. سجل دخولك مرة أخرى.','error');
  }
  return false;
 }
}
 
async function acceptFixedOrder(sn){
 if(!isApproved()){toast('لا يمكن قبول الطلب قبل اعتماد الحساب','error');return;}
 const code=String(sn||'').trim().toUpperCase();
 const order=(state.orders||[]).find(item=>String(item.sn||item.orderSn||'').toUpperCase()===code);
 if(!V.sn(code)||!order||order.servicePricingType!=='fixed'){toast('بيانات الطلب الثابت غير متاحة. حدّث قائمة الطلبات.','error');return;}
 if(state.acceptingFixedOrder)return;
 const price=Number(order.servicePriceMin);
 if(!Number.isFinite(price)||price<=0||Number(order.servicePriceMax)!==price){toast('السعر الثابت لهذا الطلب غير صالح.','error');return;}
 if(!confirm('تأكيد قبول الطلب '+code+' بسعر ثابت '+price+' جنيه؟ سيتم خصم عمولة المنصة من محفظتك عند القبول.'))return;
 state.acceptingFixedOrder=code;render();
 try{
  const result=await API.directAccept(code);
  toast(result?.message||'تم قبول الطلب وإسناده إليك.');
  state.tab='myOrders';state.myOrdersView='active';
  await Promise.allSettled([loadMyOffers(),loadOrders()]);
 }catch(error){
  toast(error?.message||'تعذر قبول الطلب. ربما قبله فني آخر.','error');
  await loadOrders();
 }finally{state.acceptingFixedOrder='';render();}
}

function openOffer(sn){
 if(!isApproved()){toast('لا يمكن إرسال عرض قبل اعتماد الحساب','error');return}
 if(!V.sn(sn)){toast('كود الطلب غير صحيح','error');return}

 const order=(state.orders||[]).find(item=>String(item.sn||item.orderSn||'').toUpperCase()===String(sn).toUpperCase())||null;
 state.offerModal={sn,order};
 state.offerPrice=order?.servicePricingType==='fixed'?String(order.servicePriceMin):'';
 state.offerMessage='';
 state.offerError='';
 state.error='';
 render();
}

function closeOffer(){
 if(state.offerSubmitting)return;

 state.offerModal=null;
 state.offerError='';
 render();
}

async function submitOffer(){
 if(!state.offerModal||state.offerSubmitting)return;

 if(!isApproved()){
  state.offerError='لا يمكن إرسال عرض قبل اعتماد الحساب.';
  render();
  return;
 }

 const sn=state.offerModal.sn;
 const price=Number(state.offerPrice);
 const message=clean(state.offerMessage,500);

 const normalizeArea=value=>String(value||'').normalize('NFKC').trim().toLocaleLowerCase('ar-EG').replace(/\s+/g,' ');
 const requestedArea=normalizeArea(state.offerModal.order?.area);
 const activeAssignedOffers=state.myOffers.filter(item=>item?.accepted===true&&['تم اختيار فني','بانتظار تأكيد العميل'].includes(item?.orderStatus||item?.status));
 if(activeAssignedOffers.some(item=>normalizeArea(item?.area||item?.order?.area||item?.client?.area||item?.clientArea)!==requestedArea)){toast('لديك طلب قائم في منطقة أخرى. يمكنك التقدم لطلبات من نفس منطقتك الحالية فقط حتى تأكيد إتمام الطلبات القائمة.','error');return;}

 const rule=state.offerModal.order||{};
 const min=Number(rule.servicePriceMin),max=Number(rule.servicePriceMax);
 const limited=['fixed','range'].includes(rule.servicePricingType||'none');
 if(!V.money(price,1,1000000)||(limited&&(!Number.isFinite(min)||!Number.isFinite(max)||price<min||price>max))){
  state.offerError=limited?(min===max?'السعر المحدد لهذه الخدمة هو '+min+' جنيه.':'السعر يجب أن يكون بين '+min+' و'+max+' جنيه.'):'السعر يجب أن يكون عددًا صحيحًا من 1 إلى مليون جنيه.';
  render();
  return;
 }

 if(!V.text(message,5,500)){
  state.offerError='اكتب رسالة من 5 إلى 500 حرف.';
  render();
  return;
 }

 state.offerSubmitting=true;
 state.offerError='';
 render();

 try{
  const result=await API.offer(sn,{price,message});

  state.offerSubmitting=false;
  state.offerModal=null;
  state.offerPrice='';
  state.offerMessage='';
  state.offerError='';

  render();
  toast(result?.message||'تم إرسال العرض بنجاح');

  await Promise.allSettled([loadMyOffers(),loadOrders()]);
 }catch(e){
  state.offerSubmitting=false;
  state.offerError=e?.message||'تعذر إرسال العرض. حاول مرة أخرى.';
  render();
  toast(state.offerError,'error');
 }
}

async function requestFanniPriceChange(sn){const price=Number(document.getElementById('price-change-'+sn)?.value);const reason=String(document.getElementById('price-reason-'+sn)?.value||'').trim();const offer=[...state.myOffers,...state.completedOffers].find(o=>String(o.orderSn||o.sn||o.order?.sn||'').toUpperCase()===String(sn||'').toUpperCase());const currentPrice=Number(offer?.client?.acceptedOfferPrice??offer?.acceptedOfferPrice??offer?.priceNum??offer?.price);if(!Number.isFinite(currentPrice))return toast('تعذر تحديد السعر الحالي؛ حدّث البيانات وحاول مرة أخرى.','error');if(!Number.isFinite(price)||price<=currentPrice||price<=0)return toast('السعر الجديد لازم يكون أعلى من السعر الحالي ('+currentPrice+' جنيه).','error');if(['fixed','range'].includes(offer?.servicePricingType||'none')&&Number.isFinite(Number(offer?.servicePriceMax))&&price>Number(offer.servicePriceMax))return toast('لا يمكن تجاوز الحد الأقصى المعتمد لأجرة الخدمة ('+offer.servicePriceMax+' جنيه).','error');if(reason.length<5)return toast('اكتب سببًا واضحًا للتعديل.','error');try{const r=await API.requestPriceChange(sn,price,reason);toast(r.message||'تم إرسال طلب تعديل السعر.');await loadMyOffers();}catch(e){toast(e.message||'تعذر طلب تعديل السعر.','error');}}

