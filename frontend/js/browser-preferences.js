/* SATVIEW browser preferences: language + appearance. Shared translation source from the app. */
(() => {
'use strict';
const translations = {
  'الرئيسية':'Home','حسابي':'Account','الطلبات':'Orders','الطلبات المتاحة':'Available jobs','المتاحة':'Available','المحفظة':'Wallet','المتجر':'Store','اشتراكاتي':'My subscriptions',
  'تسجيل الخروج':'Log out','تغيير كلمة المرور':'Change password','تعديل بياناتي':'Edit my profile','إعدادات التطبيق':'App settings','إرسال':'Send','إلغاء':'Cancel','تأكيد':'Confirm','رجوع':'Back','حفظ':'Save','تحديث':'Refresh','بحث':'Search','اختيار':'Select','إغلاق':'Close','تحميل':'Loading','جاري التحميل...':'Loading...','جاري التحديث...':'Refreshing...','حاول مرة أخرى.':'Please try again.',
  'لا توجد طلبات':'No jobs found','لا توجد طلبات متاحة حاليًا.':'No jobs are available right now.','لا توجد محادثات':'No conversations','لا توجد رسائل':'No messages','لا توجد إشعارات':'No notifications','لا توجد بيانات':'No data available','غير محددة':'Not specified','غير متاح':'Unavailable','غير معروف':'Unknown','—':'—',
  'تفاصيل الطلب':'Job details','تفاصيل الشغلانة':'Job details','رقم الطلب':'Order number','رقم الشغلانة':'Job number','العميل':'Customer','الفني':'Technician','الهاتف':'Phone','العنوان':'Address','المنطقة':'Area','الخدمة':'Service','التخصص':'Specialty','الوصف':'Description','وصف الطلب':'Job description','الميزانية':'Budget','السعر':'Price','التكلفة':'Cost','الموعد':'Schedule','تاريخ الطلب':'Request date','الحالة':'Status','التقييم':'Rating','العروض':'Offers','عرض السعر':'Price offer','السعر المقترح':'Proposed price','مدة التنفيذ':'Completion time','ملاحظات':'Notes',
  'تقديم عرض':'Submit offer','إرسال العرض':'Send offer','قبول العرض':'Accept offer','رفض العرض':'Reject offer','إلغاء الطلب':'Cancel order','تأكيد الإنهاء':'Confirm completion','إنهاء الخدمة':'Complete service','تم قبول العرض':'Offer accepted','تم رفض العرض':'Offer rejected','بانتظار تأكيد العميل على الإنهاء':'Waiting for customer completion confirmation','في انتظار تأكيد العميل':'Waiting for customer confirmation','مكتمل':'Completed','مكتملة':'Completed','قيد التنفيذ':'In progress','قيد الانتظار':'Pending','ملغي':'Cancelled','مرفوض':'Rejected','مقبول':'Accepted','جديد':'New',
  'المحادثة':'Chat','المحادثات':'Chats','اكتب رسالتك':'Write your message','اكتب رسالة':'Write a message','إرسال رسالة':'Send message','إرسال صورة':'Send image','إرفاق صورة':'Attach image','إرفاق ملف':'Attach file','الرد':'Reply','عرض المحادثة':'View chat','فتح المحادثة':'Open chat','آخر رسالة':'Last message','تم إرسال الرسالة':'Message sent','تعذر إرسال الرسالة':'Could not send message',
  'تأكيد استلام الخدمة':'Confirm service receipt','تأكيد الاستلام':'Confirm receipt','في انتظار تأكيد العميل لإغلاق الخدمة.':'Waiting for the customer to confirm before closing the service.','تم إرسال طلب إنهاء الخدمة':'Completion request sent','تعذر تحميل الزيارات':'Could not load visits','تحديث الزيارات':'Refresh visits','زيارات الصيانة المسندة إليّ':'Maintenance visits assigned to me','وصف العمل المنفذ':'Work performed description',
  'الرصيد الحالي':'Current balance','رصيد المحفظة':'Wallet balance','شحن المحفظة':'Add funds','سجل الحركات':'Transaction history','طلب شحن':'Top-up request','إرسال طلب الشحن':'Submit top-up request','قيمة الشحن':'Top-up amount','طريقة الدفع':'Payment method','الدفع عند الاستلام':'Cash on delivery','الدفع بالمحفظة':'Pay with wallet',
  'الأسئلة الشائعة':'Frequently asked questions','الدعم الفني':'Support','تواصل معنا':'Contact us','الإعدادات':'Settings','اللغة':'Language','المظهر':'Appearance','الوضع الداكن':'Dark mode','العربية':'Arabic','الإنجليزية':'English',
  'ادعُ صديقك واكسب 50 جنيهًا':'Invite a friend and earn EGP 50','ادعُ فنيًا واكسب 150 جنيهًا':'Invite a technician and earn EGP 150','عرض تفاصيل الدعوة':'Show referral details','إخفاء تفاصيل الدعوة':'Hide referral details','تحديث بيانات الدعوة':'Refresh referral details'
,
  'مرحباً ':'Hello ','بك':'you','عميل • ':'Customer • ','جنيه':'EGP','مطلوب تأكيد استلام زيارة الصيانة':'Maintenance visit receipt confirmation required','الفني أنهى الزيارة السنوية. راجع الخدمة واضغط تأكيد الاستلام لإغلاقها.':'The technician completed the annual visit. Review the service and confirm receipt to close it.','موعد الزيارة: ':'Visit date: ','جاري التأكيد...':'Confirming...','تأكيد استلام الخدمة':'Confirm service receipt',
  'اطلب خدمتك بسهولة':'Request a service easily','اختار الخدمة المناسبة وهنوصلك بالفني':'Choose the service you need and we will connect you with a technician','اطلب الآن':'Request now','الإحصائيات':'Statistics','عرض جديد':'New offer','عروض جديدة':'New offers','ادعُ صديقك واربح 50 جنيه':'Invite a friend and earn EGP 50','ادعُ صديقك واربح 150 جنيه':'Invite a friend and earn EGP 150','شارك رابط الدعوة واكسب رصيد عند انضمام صديقك':'Share your invite link and earn wallet credit when a friend joins','شارك رابط الدعوة واكسب رصيد لكل صديق ينضم':'Share your invite link and earn credit for every friend who joins','دعوة الآن':'Invite now','إجراءات سريعة':'Quick actions','طلب جديد':'New request','تحب تطلب خدمة ولا تشتري منتج من المتجر؟':'Would you like to request a service or buy a product from the store?','اطلب خدمتك الآن':'Request a service now','اختار المهنة والخدمة والفني المناسب هيجيلك':'Choose a trade and service; a suitable technician will contact you','اختار المهنة الرئيسية':'Choose a main trade','اختار الخدمة التفصيلية':'Choose a specific service','في المنطقة':'in this area','مسجلين':'registered','لا توجد طلبات جارية لديك حاليًا.':'You have no active requests right now.','لا توجد طلبات سابقة حتى الآن.':'You have no previous requests yet.','لا توجد تفاصيل إضافية.':'No additional details.','تم اختيار فني':'Technician selected','طريقة الدفع: كاش. إجمالي المطلوب من العميل ':'Payment method: cash. Total due from customer: ','جنيه بعد انتهاء الخدمة. لن يتم الخصم من محفظتك.':' EGP after service completion. Nothing will be deducted from your wallet.','طريقة الدفع: محفظة حمزاوي سات. السعر الأساسي المحجوز ':'Payment method: SATVIEW wallet. Base amount held: ','إجمالي المحجوز حاليًا ':'Total currently held: ','والمطلوب كاش بعد انتهاء الخدمة ':'Cash due after service: ','سيتم تحويل المحجوز للفني بعد تأكيد الاستلام.':'The held amount will be transferred to the technician after receipt is confirmed.','تم حجز ':'Held ','من محفظتك. وسيتم تحويل المبلغ المحجوز للفني بعد تأكيد الاستلام.':' from your wallet. The held amount will be transferred to the technician after receipt is confirmed.','تم سداد قيمة الخدمة وتحويل مستحقات الفني.':'The service has been paid for and the technician has been paid.','تم تأكيد الاستلام':'Receipt confirmed','ضمان الإصلاح حتى ':'Repair warranty until ','عروض الفنيين':'Technician offers','المستوى: ':'Level: ','غير محدد':'Not specified','تقييم':'reviews','مهمة مكتملة':'completed jobs','مهمة مكتملة':'completed jobs','مكتملة':'Completed','تم رفض عرضك':'Your offer was rejected','جاري تحميل المحادثة...':'Loading chat...','لا توجد رسائل في هذه المحادثة حتى الآن.':'There are no messages in this chat yet.','أنت':'You','طلب تعديل السعر':'Price change request','السعر السابق: ':'Previous price: ','السعر المطلوب: ':'Requested price: ','السبب: ':'Reason: ','الحالة: ':'Status: ','قيد الموافقة':'Awaiting approval','تتبع طلبك':'Track your request','تقديم شكوى للإدارة':'Submit a complaint to administration','متابعة الشكاوى':'Track complaints','تابع حالة شكواك ورد الإدارة عليها باستخدام كود الطلب والاسم المسجل.':'Track your complaint and the administration response using your order code and registered name.','رد الإدارة: ':'Admin response: ','لم ترد الإدارة بعد.':'The administration has not replied yet.','لا توجد شكوى مرتبطة بهذا الطلب.':'There is no complaint linked to this request.','الإشعارات':'Notifications','إشعار':'Notification','مسموح بالرد':'Replies are enabled','تم إرسال ردك':'Your reply was sent','إخفاء':'Hide','جاري الإرسال...':'Sending...','إرسال الرد':'Send reply','لا توجد إشعارات حاليًا.':'There are no notifications right now.','تأكيد تسجيل الخروج':'Confirm log out','متأكد إنك عايز تسجّل خروج من حسابك؟':'Are you sure you want to log out?','لا، خليك معايا':'No, stay signed in','أيوه، خروج':'Yes, log out',
  'مطلوب استكمال بيانات حسابك':'Complete your account details','يرجى تنفيذ المطلوب لاستكمال مراجعة حسابك.':'Please complete the requested items so your account review can continue.','عدّل البيانات المطلوبة هنا':'Update the requested details here','رقم الهاتف':'Phone number','التخصصات والخدمات المعتمدة':'Approved specialties and services','مناطق العمل المعتمدة':'Approved work areas','مختار':'selected','ارفع الصور التي طلبتها الإدارة فقط':'Upload only the images requested by the administration','الصورة الشخصية':'Profile photo','البطاقة – الوجه الأمامي':'ID card – front','البطاقة – الوجه الخلفي':'ID card – back','لم يتم رفع الصورة المطلوبة بعد.':'The requested image has not been uploaded yet.','سيظل حسابك قيد المراجعة حتى تراجع الإدارة ما أرسلته.':'Your account will remain under review until the administration reviews your submission.','تقديم عرض على ':'Submit an offer for ','جاري تحميل بيانات الفني...':'Loading technician details...','مبتدئ':'Beginner','معتمد':'Verified','متصل الآن':'Online now','غير متصل الآن':'Offline now','اضغط للإيقاف':'Tap to go offline','اضغط للتفعيل':'Tap to go online','أنت غير متصل ولن تستقبل طلبات جديدة. فعّل ON لاستقبال الطلبات.':'You are offline and will not receive new requests. Turn ON to receive jobs.','فرص عمل متاحة':'Available jobs','استكشف الطلبات المتاحة، واختَر المناسب لك وقدّم عرضك':'Browse available jobs, choose one and submit your offer','استكشف الفرص':'Browse jobs','شارك رابط الدعوة واكسب رصيد لكل صديق ينضم':'Share your invite link and earn credit for each friend who joins','حسابك ':'Your account ','إرسال العروض وشحن المحفظة متاحان بعد اعتماد الإدارة.':'Offers and wallet top-ups become available after admin approval.','استقبال الطلبات الجديدة متوقف':'Receiving new requests is paused','فعّل استلام الطلبات عشان تقدر تشوف الطلبات الجديدة وتقدم عروضك. طلباتك الحالية ورسائل العملاء ما زالت تعمل بشكل طبيعي.':'Enable job requests to see new jobs and submit offers. Your current jobs and customer messages will continue to work.','لا توجد فرص متاحة حاليًا.':'There are no available jobs right now.','ميزانية العميل: ':'Customer budget: ','حوالي ':'About ','يمكنك تقديم عرضك بالسعر المناسب لك.':'You can submit an offer at a price that works for you.','تقييم العميل: ':'Customer rating: ','تفاصيل الخدمة من العميل':'Service details from customer','لم يضف العميل تفاصيل مكتوبة.':'The customer did not add a written description.','مفيش طلبات جارية حاليًا.':'No active jobs right now.','لسه مفيش خدمات مكتملة.':'No completed services yet.','لسه ماقدمتش عروض جديدة.':'You have not submitted any new offers yet.','تسوية الطلب: كاش بالكامل. ستحصل من العميل على ':'Job settlement: cash. You will receive ','جنيه بعد انتهاء الخدمة.':' EGP from the customer after service completion.','تسوية الطلب: السعر الأساسي المحجوز بالمحفظة ':'Job settlement: base amount held in wallet: ','إجمالي المحجوز حاليًا ':'Total currently held: ','المبلغ الذي ستحصّله كاش من العميل بعد انتهاء الخدمة: ':'Cash to collect from the customer after service: ','تفاصيل العميل':'Customer details','جاري تحميل تفاصيل العميل...':'Loading customer details...','الخدمة التفصيلية: ':'Specific service: ','العنوان بالتفصيل: ':'Full address: ','تفاصيل الشغل من العميل':'Job details from customer','السعر المقبول: ':'Accepted price: ','رقم العميل غير متاح حاليًا.':'Customer phone number is currently unavailable.','بانتظار تأكيد العميل — ستظل المهمة جارية حتى يؤكد العميل':'Awaiting customer confirmation — the job remains active until the customer confirms','وافق العميل على زيادة السعر.':'The customer approved the price increase.','رفض العميل الزيادة؛ السعر السابق ما زال ساريًا.':'The customer rejected the increase; the previous price remains in effect.','تم تقديم طلبك، في انتظار رد العميل.':'Your request was submitted; waiting for the customer.','حالة الطلب: ':'Request status: ','غير معروفة':'Unknown','الشارات والإنجازات':'Badges and achievements','شاهد ←':'View ←','منتج مميز':'Featured product','بانتظار تأكيد العميل':'Awaiting customer confirmation','تم الانتهاء':'Completed','منتهي':'Expired','منتهي - اعتذار':'Ended - technician apology','مؤرشف':'Archived','قيد المراجعة':'Under review','قيد الموافقة':'Awaiting approval','تم اختيار فني':'Technician selected','معلق':'Pending','نشط':'Active','موقوف مؤقتًا':'Temporarily paused','مستحق':'Due','مستحقة':'Eligible','معلقة':'Pending','قيد التقدم':'In progress','مكتمل':'Completed','مكتملة':'Completed','ملغي':'Cancelled','مرفوض':'Rejected','مقبول':'Accepted','جديدة':'New','شارة':'Badge',
  'دعم ساتڤيو':'SATVIEW Support','إحنا هنا لمساعدتك':'We are here to help','محادثة جديدة':'New conversation','عنوان المشكلة':'Issue subject','رسالتك':'Your message','إرسال وفتح محادثة الدعم':'Send and open support chat','استفسار عام':'General inquiry','محادثة الدعم':'Support conversation','اكتب ردك':'Write your reply',
  'خدماتك وشغلك… في مكان واحد':'Your services and work… all in one place','حساب عميل':'Customer account','حساب فني':'Technician account','أهلًا بيك في ساتڤيو':'Welcome to SATVIEW','أهلًا بيك يا فني ساتڤيو':'Welcome to SATVIEW, technician','سجّل دخولك وخلّي طلباتك أسهل.':'Sign in and make your requests easier.','سجّل دخولك وتابع فرص الشغل المتاحة ليك.':'Sign in and explore available jobs.','اكتب رقم الهاتف':'Enter your phone number','كلمة السر':'Password','اكتب كلمة السر':'Enter your password','نسيت كلمة السر؟ استعادة':'Forgot your password? Recover it','جارٍ تسجيل الدخول...':'Signing in...','تسجيل الدخول':'Sign in','إنشاء حساب عميل جديد':'Create a new customer account','إنشاء حساب فني جديد':'Create a new technician account','بياناتك وحسابك في أمان':'Your data and account are secure',
  'لازم تغيّر كلمة المرور الحالية قبل ما تكمل استخدام التطبيق.':'You must change your current password before continuing to use the app.','تغيير كلمة المرور':'Change password','كلمة المرور الحالية':'Current password','كلمة المرور الجديدة':'New password','تأكيد كلمة المرور الجديدة':'Confirm new password','جاري الحفظ...':'Saving...','حفظ كلمة المرور':'Save password','‹ رجوع إلى حسابي':'‹ Back to account','‹ رجوع لتسجيل الدخول':'‹ Back to sign in','استعادة كلمة المرور':'Password recovery','رقم الهاتف المسجل':'Registered phone number','جاري إرسال الطلب...':'Sending request...','فتح طلب دعم':'Open a support request','محادثة استعادة الحساب':'Account recovery conversation','رسالة للدعم':'Message to support','إرسال رسالة للدعم':'Send message to support','رمز الاستعادة الذي أرسله الدعم':'Recovery code sent by support','التحقق من الرمز':'Verify code','حفظ كلمة المرور الجديدة':'Save new password','تحديث المحادثة':'Refresh conversation',
  'إعلان من متجر ساتڤيو':'SATVIEW Store advertisement','شاهد':'View','طلبات المتجر السابقة':'Previous store orders','الكمية: ':'Quantity: ','الحالة: ':'Status: ','سلة المشتريات':'Shopping cart','الإجمالي: ':'Total: ','نتائج البحث: ':'Search results: ','منتج':'products','تفاصيل المنتج':'Product details','النوع: ':'Type: ','اشتراك / تجديد اشتراك':'Subscription / renewal','منتج وبضاعة':'Product / item','الوصف: ':'Description: ','لا يوجد وصف':'No description','المواصفات: ':'Specifications: ','السعر السابق: ':'Previous price: ','السعر: ':'Price: ',
  'عدد زيارات الصيانة: ':'Maintenance visits: ','عدد الأجهزة المسموح بها: ':'Allowed devices: ','رصيد المحفظة: ':'Wallet balance: ','اشتراكاتي الحالية':'My subscriptions','ينتهي: ':'Expires: ','متبقي ':'Remaining ','يوم':'days','القيمة: ':'Amount: ','طريقة الدفع: ':'Payment method: ','محفظة التطبيق':'App wallet','تحويل أموال':'Money transfer','قيد مراجعة الإدارة':'Pending admin review','الطبق: ':'Dish size: ','الرسيفر: ':'Receiver: ','اسم الباقة: ':'Package name: ','بيانات التفعيل: ':'Activation details: ','اسم المستخدم: ':'Username: ','كلمة المرور: ':'Password: ','رابط الخدمة: ':'Service URL: ','الأجهزة: ':'Devices: ','طلب التجديد: ':'Renewal request: ','تحويل محفظة':'Wallet transfer','الكود المرجعي: ':'Reference code: ','رقم الدعوة: ':'Referral number: ','إعلان':'Advertisement','تابع متجر ساتڤيو':'Explore the SATVIEW store',' جنيه':' EGP',' جنيهًا':' EGP',' ج':' EGP'
,
  'فني موثوق':'Trusted technician','الأعلى تقييمًا':'Top rated','تم التحقق':'Verified','سريع الاستجابة':'Fast responder','فني مميز':'Featured technician','الشارة الذهبية':'Gold badge',
  'العميل: ':'Customer: ','الفني: ':'Technician: ','الهاتف: ':'Phone: ','العنوان: ':'Address: ','المنطقة: ':'Area: ','الخدمة: ':'Service: ','السعر: ':'Price: ','الموعد: ':'Schedule: ','تاريخ الطلب: ':'Request date: ','كود الطلب: ':'Order code: ','كود المتابعة: ':'Tracking code: ','اسم الفني: ':'Technician name: ','رقم العميل: ':'Customer phone: ','اسم العميل: ':'Customer name: ','مستوى الفني: ':'Technician level: ',
  'حالة الحساب':'Account status','الحساب غير معتمد':'Account not approved','قيد المراجعة':'Under review','معتمد':'Approved','غير متصل':'Offline','متصل':'Online','استقبال الطلبات':'Job requests','إيقاف استقبال الطلبات':'Stop receiving jobs','تفعيل استقبال الطلبات':'Enable job requests',
  'الرقم القومي':'National ID','الرقم القومي المصري (14 رقمًا) *':'Egyptian national ID (14 digits) *','اكتب الرقم القومي كما هو بالبطاقة':'Enter your national ID exactly as shown on the card','الاسم بالكامل':'Full name','رقم الهاتف':'Phone number','مناطق العمل *':'Work areas *','التخصصات والخدمات (اختياري)':'Specialties and services (optional)',
  'اكتب كود طلب صحيح يبدأ بـ SN.':'Enter a valid order code starting with SN.','تعذر العثور على الطلب أو التحقق من ملكيته.':'Could not find the order or verify its ownership.','الخدمة التفصيلية مطلوبة':'Specific service required','اختار الخدمة التفصيلية لإكمال الطلب.':'Choose a specific service to complete the request.','المنطقة مطلوبة':'Area required','اختار منطقة العمل من القائمة لإكمال الطلب.':'Choose a work area from the list to complete the request.','عنوان العميل مطلوب':'Customer address required','اكتب العنوان بالتفصيل لإكمال الطلب.':'Enter the full address to complete the request.','بيانات المهمة غير مكتملة. حدّث الطلبات وحاول مرة أخرى.':'Job details are incomplete. Refresh jobs and try again.','لا يمكنك تقديم عرض جديد قبل إنهاء المهمة الحالية.':'You cannot submit a new offer before completing your current job.','مناطق العمل مطلوبة':'Work areas required','اختار منطقة واحدة على الأقل من قائمة المناطق المعتمدة.':'Choose at least one area from the approved list.','الخدمات مطلوبة':'Services required','اختار خدمة واحدة على الأقل من قائمة الخدمات المعتمدة.':'Choose at least one service from the approved list.','صورة مطلوبة':'Image required','ارفع ':'Upload ','الوجه الأمامي للبطاقة':'front of the ID card','الوجه الخلفي للبطاقة':'back of the ID card','تم إرسال التسجيل':'Registration submitted','حسابك قيد مراجعة الإدارة.':'Your account is under administration review.','تعذر تسجيل الفني':'Could not register technician','راجع البيانات وحاول مرة أخرى.':'Review your details and try again.','الخدمة التفصيلية مطلوبة':'Specific service required','الطلب غير متاح':'Job unavailable','تعذر العثور على الطلب المطلوب. افتح الطلبات المتاحة وحاول مرة أخرى.':'Could not find the requested job. Open available jobs and try again.'
,
  'جاري استعادة حسابك...':'Restoring your account...','إنشاء حساب عميل':'Create customer account','تسجيل فني جديد':'Register as a technician','✓ تم حفظ كود الدعوة تلقائيًا، وسيتم ربطه بصاحب الدعوة عند إرسال التسجيل.':'✓ Referral code saved automatically and will be linked when you submit registration.','صورة بطاقة الرقم القومي *':'National ID card photos *','ارفع صورة واضحة للوجه الأمامي والخلفي. الصورتان مطلوبتان ولن يتم إنشاء الحساب بدونهما، وسيتم حفظهما بشكل خاص لمراجعة الإدارة.':'Upload clear photos of the front and back. Both are required to create the account and will be stored privately for administration review.','تم الرفع':'Uploaded','جاري الرفع...':'Uploading...','مطلوب':'Required','اختيار من المعرض مرة أخرى':'Choose from gallery again','اختيار من المعرض':'Choose from gallery','📷 التقاط بالكاميرا':'📷 Take a photo','معاينة الصورة':'Preview image','إزالة':'Remove','تم رفع الصورة بنجاح.':'Image uploaded successfully.','لم يتم رفع الصورة بعد.':'Image has not been uploaded yet.','الصورة الشخصية للفني *':'Technician profile photo *','مطلوبة':'Required','التقط صورة واضحة لوجهك بالكاميرا. ستظهر صورتك للعملاء بجوار عروضك بدل الحرف الأول من اسمك.':'Take a clear photo of your face with the camera. Customers will see it beside your offers instead of your initials.','التقاط صورة شخصية جديدة':'Take a new profile photo','التقاط صورة بالكاميرا':'Take a photo with camera','لم يتم التقاط الصورة الشخصية بعد.':'Profile photo has not been taken yet.','الصيغ المقبولة: JPG وPNG وWebP — الحد الأقصى 15 ميجابايت لكل صورة.':'Accepted formats: JPG, PNG and WebP — maximum 15 MB per image.','اختار الخدمات اللي بتقدمها':'Choose the services you provide','جاري تحميل الخدمات...':'Loading services...','تعذر تحميل الخدمات. تحقق من اتصال الإنترنت ثم أعد المحاولة.':'Could not load services. Check your internet connection and try again.','إعادة تحميل الخدمات':'Reload services','اختار المناطق التي تستطيع العمل فيها من القائمة المعتمدة. يمكنك اختيار حتى 30 منطقة.':'Choose the approved areas where you can work. You can select up to 30 areas.','ميثاق ساتڤيو – التعامل المهني مع العملاء':'SATVIEW Code of Conduct – Professional customer service','اقرأ الميثاق كاملًا. لن تتمكن من الموافقة أو إرسال طلب التسجيل قبل الوصول إلى نهاية النص.':'Read the full code. You cannot accept or submit registration until you reach the end.','١. التزم بسعر العرض الذي وافق عليه العميل. أي زيادة تحتاج موافقة صريحة مسجلة داخل المنصة قبل التنفيذ.':'1. Follow the offer price accepted by the customer. Any increase requires explicit approval recorded on the platform before work begins.','٢. تعامل باحترام وصدق، دون ضغط أو تهديد أو تضليل.':'2. Be respectful and honest; do not pressure, threaten or mislead customers.','٣. قبل قبول العرض، الردود المسموحة «نعم»، «لا»، «حسب الاتفاق»، «النهاردة بإذن الله»، «بكرة بإذن الله»، «دلوقتي لو حبيت». ممنوع تبادل بيانات الاتصال أو التحايل على المنصة قبل القبول.':'3. Before accepting an offer, only the approved short replies are allowed. Do not exchange contact details or bypass the platform before acceptance.','٤. لا تضغط إنهاء المهمة إلا بعد إنجازها فعلًا.':'4. Do not mark a job complete until it is actually finished.','٥. احمِ بيانات العميل ولا تستخدمها خارج الطلب.':'5. Protect customer data and never use it outside the request.','٦. يحق للطرفين التقييم بعد الإكمال؛ ممنوع الإكراه على تقييم إيجابي أو التلاعب بالتقييمات.':'6. Both parties may rate after completion. Coercing positive ratings or manipulating reviews is prohibited.','٧. المخالفات قد تؤدي إلى مراجعة الطلب أو تعليق الحساب أو إيقافه.':'7. Violations may lead to a job review, account suspension or termination.','بالضغط على الموافقة، تؤكد أنك قرأت التعليمات وفهمتها وتتعهد بالالتزام بها أثناء استخدام منصة ساتڤيو.':'By accepting, you confirm that you have read and understood these rules and agree to follow them while using SATVIEW.','قرأت ميثاق ساتڤيو كاملًا وأوافق على الالتزام به.':'I have read the full SATVIEW code and agree to follow it.','مرّر الميثاق حتى نهايته لتفعيل الموافقة.':'Scroll to the end of the code to enable acceptance.','إغلاق المعاينة':'Close preview','كُلُّ خِدْمَةٍ تَبْدَأُ بِخُطْوَةٍ':'Every service starts with one step.','تركيب وصيانة وضبط الدش وكاميرات المراقبة والشاشات، بخطوات بسيطة وخدمة موثوقة.':'Satellite dish, CCTV and screen installation, maintenance and setup — made simple and reliable.','الدخول كعميل':'Continue as customer','اطلب تركيب أو صيانة الدش أو الكاميرات أو الشاشات، وتابع عروض الفنيين بسهولة.':'Request satellite dish, camera or screen installation and maintenance, and compare technician offers.','الدخول كفني':'Continue as technician','استقبل طلبات الدش والكاميرات والشاشات، وقدّم عروضك وتابع شغلك.':'Receive satellite dish, camera and screen jobs, submit offers and manage your work.','شوف فرص الشغل':'Browse available jobs','اختار طريقة الدخول وابدأ مع ساتڤيو':'Choose how to continue and get started with SATVIEW',
  'مطلوب تأكيد استلام زيارة الصيانة':'Maintenance visit receipt confirmation required','الفني أنهى الزيارة السنوية. راجع الخدمة واضغط تأكيد الاستلام لإغلاقها.':'The technician completed the annual visit. Review the service and confirm receipt to close it.','اختار الخدمة المناسبة وهنوصلك بالفني':'Choose the service you need and we will connect you with a technician','اطلب الآن ←':'Request now ←','الإحصائيات':'Statistics','ادعُ صديقك واربح 50 جنيه':'Invite a friend and earn EGP 50','ادعُ صديقك واربح 150 جنيه':'Invite a friend and earn EGP 150','شارك رابط الدعوة واكسب رصيد عند انضمام صديقك':'Share your invite link and earn wallet credit when a friend joins','دعوة الآن ←':'Invite now ←','إجراءات سريعة':'Quick actions','طلب جديد':'New request','تحب تطلب خدمة ولا تشتري منتج من المتجر؟':'Would you like to request a service or buy a product from the store?','اطلب خدمتك الآن 🚀':'Request a service now 🚀','اختار المهنة والخدمة والفني المناسب هيجيلك':'Choose a trade and service; a suitable technician will contact you','① اختار المهنة الرئيسية':'① Choose a main trade','② اختار الخدمة التفصيلية':'② Choose a specific service','لا توجد طلبات جارية لديك حاليًا.':'You have no active requests right now.','لا توجد طلبات سابقة حتى الآن.':'You have no previous requests yet.','تم سداد قيمة الخدمة وتحويل مستحقات الفني.':'The service has been paid for and the technician has been paid.','لا توجد عروض حتى الآن.':'No offers yet.','جاري تحميل المحادثة...':'Loading chat...','لا توجد رسائل في هذه المحادثة حتى الآن.':'There are no messages in this chat yet.','طلب تعديل السعر':'Price change request','تتبع طلبك 🔍':'Track your request 🔍','تقديم شكوى للإدارة':'Submit a complaint to administration','متابعة الشكاوى':'Track complaints','تابع حالة شكواك ورد الإدارة عليها باستخدام كود الطلب والاسم المسجل.':'Track your complaint and the administration response using your order code and registered name.','لا توجد شكوى مرتبطة بهذا الطلب.':'There is no complaint linked to this request.','مسموح بالرد':'Replies are enabled','إخفاء':'Hide','لا توجد إشعارات حاليًا.':'There are no notifications right now.','تأكيد تسجيل الخروج':'Confirm log out','متأكد إنك عايز تسجّل خروج من حسابك؟':'Are you sure you want to log out?','لا، خليك معايا':'No, stay signed in','أيوه، خروج':'Yes, log out',
  'عدّل البيانات المطلوبة هنا':'Update the requested details here','ارفع الصور التي طلبتها الإدارة فقط':'Upload only the images requested by the administration','سيظل حسابك قيد المراجعة حتى تراجع الإدارة ما أرسلته.':'Your account will remain under review until the administration reviews your submission.','جاري تحميل بيانات الفني...':'Loading technician details...','أنت غير متصل ولن تستقبل طلبات جديدة. فعّل ON لاستقبال الطلبات.':'You are offline and will not receive new requests. Turn ON to receive jobs.','فرص عمل متاحة':'Available jobs','استكشف الطلبات المتاحة، واختَر المناسب لك وقدّم عرضك':'Browse available jobs, choose one and submit your offer','استكشف الفرص ←':'Browse jobs ←','استقبال الطلبات الجديدة متوقف':'Receiving new requests is paused','لا توجد فرص متاحة حاليًا.':'There are no available jobs right now.','يمكنك تقديم عرضك بالسعر المناسب لك.':'You can submit an offer at a price that works for you.','تفاصيل الخدمة من العميل':'Service details from customer','تم رفض عرضك':'Your offer was rejected','تفاصيل العميل':'Customer details','جاري تحميل تفاصيل العميل...':'Loading customer details...','تفاصيل الشغل من العميل':'Job details from customer','رقم العميل غير متاح حاليًا.':'Customer phone number is currently unavailable.','طلب زيادة السعر':'Price increase request','بانتظار تأكيد العميل — ستظل المهمة جارية حتى يؤكد العميل':'Awaiting customer confirmation — the job remains active until the customer confirms','الشارات والإنجازات':'Badges and achievements',
{
  "القائمة الرئيسية": "Main menu",
  "تحميل التطبيق": "Download app",
  "لوحة العميل": "Customer dashboard",
  "لوحة الفني": "Technician dashboard",
  "طلبات جارية": "Active requests",
  "طلبات سابقة": "Previous requests",
  "إجمالي الطلبات": "Total requests",
  "سجل الطلبات": "Request history",
  "التقارير": "Reports",
  "الاشتراكات": "Subscriptions",
  "طلب دعم فني": "Technical support",
  "عايز صنايعي": "I need a technician",
  "اطلب تركيب أو صيانة من خدمات ساتڤيو": "Request installation or maintenance through SATVIEW",
  "عايز أشتري من المتجر": "I want to shop",
  "تصفح المنتجات واطلب اللي محتاجه": "Browse products and order what you need",
  "كل خدمة تبدأ بخطوة": "Every service starts with one step",
  "← رجوع للرئيسية": "← Back to home",
  "دعوة صديقك واكسب 50 جنيه مكافأة": "Invite a friend and earn an EGP 50 reward",
  "جاري تحميل بيانات الدعوة...": "Loading referral details...",
  "→ رجوع لاختيار نوع الطلب": "→ Back to request type",
  "بيانات الطلب": "Request details",
  "اختار الخدمة واكتب تفاصيلها": "Choose a service and enter its details",
  "👤 اسم العميل": "👤 Customer name",
  "من حرفين إلى 50 حرفًا. ممنوع كتابة رقم تليفون في هذه الخانة.": "2 to 50 characters. Do not enter a phone number in this field.",
  "(جاري التحميل...)": "(Loading...)",
  "(فشل التحميل)": "(Failed to load)",
  "إعادة المحاولة": "Try again",
  "إذا لم تظهر الخدمات، اضغط على إعادة المحاولة.": "If services do not appear, tap Try again.",
  "اختار القسم اللي يناسبك، وبعدها افتحه واختار خدمة واحدة من جواه.": "Choose a category, open it, then select one service within it.",
  "مفيش نتائج مطابقة.": "No matching results.",
  "المنطقة أو الحي *": "Area or district *",
  "🏠 العنوان بالتفصيل": "🏠 Full address",
  "اكتب عنوان المكان فقط، من غير أرقام تليفونات.": "Enter the location address only. Do not include phone numbers.",
  "📞 رقم تليفونك": "📞 Your phone number",
  "دي الخانة الوحيدة المخصصة لرقم تليفونك.": "This is the only field for your phone number.",
  "💰 الميزانية المتوقعة (اختياري)": "💰 Estimated budget (optional)",
  "اكتب ميزانيتك التقريبية أو اترك الخانة فارغة، من غير أرقام تليفونات.": "Enter your estimated budget or leave it blank. Do not include phone numbers.",
  "📝 وضّح المشكلة بالطريقة اللي تريحك": "📝 Describe the issue in the way that suits you",
  "اكتب وصف المشكلة أو سجّلها بصوتك، وممكن تستخدم الطريقتين مع بعض.": "Describe the issue in writing or record it. You can use both.",
  "🎙️ سجّل المشكلة بصوتك": "🎙️ Record the issue",
  "تنبيه مهم: ممنوع ذكر رقم التليفون أو العنوان التفصيلي في التسجيل الصوتي.": "Important: Do not mention phone numbers or the full address in the audio recording.",
  "🔴 جاري التسجيل": "🔴 Recording...",
  "⏹ إيقاف التسجيل": "⏹ Stop recording",
  "🎙️ ابدأ التسجيل الصوتي": "🎙️ Start voice recording",
  "حذف التسجيل وإعادة المحاولة": "Delete recording and try again",
  "▶️ استمع للتسجيل قبل الإرسال": "▶️ Listen to the recording before sending",
  "أو اكتب وصف المشكلة": "Or describe the issue in writing",
  "✍️ وصف المشكلة وتفاصيل الشغل": "✍️ Issue description and job details",
  "ممكن تكتب وتسجّل مع بعض. ما تكتبش رقم تليفونك هنا؛ رقمك موجود في الخانة المخصصة.": "You can write and record. Do not enter your phone number here; use the dedicated phone field.",
  "لسه ما اخترتش الخدمة المطلوبة!": "You have not selected the required service yet!",
  "اختار قسم الخدمة من الأيقونات اللي فوق، علشان تظهر لك الخدمات التفصيلية وتقدر تحدد الخدمة المناسبة لطلبك.": "Choose a service category from the icons above to view the detailed services and select the right one.",
  "اختيار الخدمة المطلوبة": "Select the required service",
  "تُستخدم بياناتك للتواصل معك بخصوص الطلب.": "Your details will be used to contact you about this request.",
  "تم إنشاء طلبك بنجاح!": "Your request was created successfully!",
  "تقدر تتابع طلبك من حسابك في قسم «طلباتي» من غير ما تدخل الرقم كل مرة": "You can track your request in My Requests without entering the number each time.",
  "نسخ الكود": "Copy code",
  "متابعة الطلبات وقبول العروض متاحان من حسابك في قسم «طلباتي».": "Track requests and accept offers from the My Requests section of your account.",
  "عرض طلباتي": "View my requests",
  "اكتب كود التتبع اللي استلمته": "Enter the tracking code you received",
  "الخدمة المطلوبة": "Requested service",
  "تفاصيل الشغل": "Job details",
  "سعر التنفيذ المتفق عليه:": "Agreed service price:",
  "اسم الفني:": "Technician name:",
  "تم اختيار الفني، وبيانات التواصل غير متاحة حاليًا. يمكنك متابعة حالة الطلب من هنا.": "A technician has been selected. Contact details are not available yet. You can track the request status here.",
  "✓ تم تأكيد استلام الخدمة": "✓ Service receipt confirmed",
  "ضمان الإصلاح ساري حتى:": "Repair warranty valid until:",
  "مدة الضمان 14 يومًا من تاريخ تأكيدك.": "The warranty lasts 14 days from your confirmation date.",
  "الفني أعلن انتهاء الخدمة": "The technician marked the service as finished",
  "راجع الخدمة، ثم أكد الاستلام لبدء ضمان الإصلاح لمدة 14 يومًا.": "Review the service, then confirm receipt to start the 14-day repair warranty.",
  "تأكيد استلام الخدمة وبدء الضمان": "Confirm service receipt and start warranty",
  "لسه مفيش عروض على طلبك.": "There are no offers for your request yet.",
  "راجع الطلب لاحقًا لمتابعة العروض الجديدة.": "Check back later for new offers.",
  "هذه المحادثة تخص هذا العرض فقط، ويمكنك الاستفسار من كل فني قبل اختيار العرض المناسب.": "This chat is for this offer only. You can ask each technician questions before choosing an offer.",
  "اختار استفسارك؛ الفني يرد بزرار من غير تبادل أرقام تليفونات.": "Choose a question; the technician can reply with a button without exchanging phone numbers.",
  "هل السعر شامل؟": "Is the price all-inclusive?",
  "متى تقدر تيجي؟": "When can you come?",
  "هل في تكلفة إضافية؟": "Is there any additional cost?",
  "قيّم الفني بعد انتهاء المهمة": "Rate the technician after the job is complete",
  "تقييمك يظهر لك وللفني، والتعليق اختياري.": "Your rating is visible to you and the technician. A comment is optional.",
  "عدد النجوم": "Number of stars",
  "تعليق (اختياري)": "Comment (optional)",
  "عدم عرض طلباتي المستقبلية على هذا الفني": "Do not show my future requests to this technician",
  "إرسال التقييم": "Submit rating",
  "تخطي التقييم": "Skip rating",
  "التقييمات المتبادلة": "Mutual ratings",
  "تقديم شكوى": "Submit a complaint",
  "ابعت شكواك للإدارة باستخدام كود الطلب والاسم المسجل": "Send your complaint to the administration using the request code and registered name",
  "👤 اسم العميل المسجل مع الطلب": "👤 Customer name registered with the request",
  "لازم الاسم يكون مطابقًا للاسم اللي كتبته وقت إنشاء الطلب.": "The name must match the one you entered when creating the request.",
  "كود الطلب": "Request code",
  "تفاصيل الشكوى": "Complaint details",
  "ما تكتبش رقم تليفون داخل الاسم أو الشكوى؛ استخدم بيانات الطلب للتواصل.": "Do not include a phone number in the name or complaint; use the request details for contact.",
  "تابع حالة شكواك ورد الإدارة عليها": "Track your complaint status and the administration's response",
  "رد الإدارة": "Administration response",
  "ميثاق ساتڤيو للتعامل المهني مع العملاء": "SATVIEW Professional Customer Service Code",
  "اقرأ التعليمات التالية ووافق عليها قبل استخدام لوحة الفني.": "Read and accept the following rules before using the technician dashboard.",
  "قرأت ميثاق ساتڤيو للتعامل المهني وفهمته وأوافق على الالتزام به.": "I have read and understood the SATVIEW professional code and agree to follow it.",
  "برجاء الانتظار": "Please wait",
  "جاري مراجعة بيانات البطاقة والتحقق منها، لا تغلق الصفحة ولا تضغط مرة أخرى.": "Your ID details are being reviewed and verified. Do not close the page or tap again.",
  "⬇ تحميل التطبيق لتسجيل حساب فني جديد": "⬇ Download the app to register a new technician account",
  "⬇ تحميل التطبيق": "⬇ Download the app",
  "🔗 منصات التواصل": "🔗 Social platforms",
  "فرص متاحة": "Available opportunities",
  "مهام مكتملة": "Completed jobs",
  "عروضي": "My offers",
  "سجل المهام": "Job history",
  "تفعيل استلام الطلبات": "Enable job requests",
  "الكل": "All",
  "تعذر تحميل الخدمات": "Could not load services",
  "جاري تحميل الطلبات...": "Loading requests...",
  "لا توجد طلبات متاحة حاليًا": "No requests are available right now",
  "سيتم إشعارك عند وجود طلبات جديدة.": "You will be notified when new requests are available.",
  "تحديث الطلبات": "Refresh requests",
  "منطقة الخدمة": "Service area",
  "بيانات التواصل والعنوان التفصيلي غير متاحة قبل قبول العميل للعرض.": "Contact details and the full address are unavailable until the customer accepts your offer.",
  "تقييم العميل وسجل أعماله": "Customer rating and work history",
  "🎙️ تشغيل التسجيل الصوتي": "🎙️ Play voice recording",
  "✓ تم تقديم عرضك على هذا الطلب — في انتظار رد العميل": "✓ Your offer was submitted — waiting for the customer",
  "لا توجد طلبات جارية حاليا": "There are no active requests right now",
  "ستظهر هنا الطلبات التي قدمت عليها عروضًا أو تم قبولها.": "Requests you bid on or that were accepted will appear here.",
  "تحديث الطلبات الجارية": "Refresh active requests",
  "سعر عرضك": "Your offer price",
  "رسالة العرض": "Offer message",
  "الدخول إلى المحادثة": "Open chat",
  "محادثة الطلب": "Request chat",
  "طلب زيادة السعر: اكتب السعر الإجمالي الجديد وسبب الزيادة. لن يتغير السعر إلا بعد موافقة العميل داخل المنصة.": "Price increase request: enter the new total price and the reason. The price changes only after the customer approves it on the platform.",
  "إرسال طلب زيادة السعر للعميل": "Send price increase request to customer",
  "استفسارات العميل قبل قبول العرض": "Customer questions before accepting the offer",
  "حسب الاتفاق": "As agreed",
  "النهاردة بإذن الله": "Today, God willing",
  "بكرة بإذن الله": "Tomorrow, God willing",
  "دلوقتي لو حبيت": "Now, if you like",
  "أعلنت إنهاء الخدمة — في انتظار تأكيد العميل، ولن تُحسب المهمة مكتملة قبل تأكيده.": "You marked the service as finished — waiting for customer confirmation. The job will not count as complete until confirmed.",
  "لا توجد مهام مكتملة": "No completed jobs",
  "المهام التي تنهيها ستظهر هنا.": "Jobs you complete will appear here.",
  "تم إنهاء المهمة": "Job completed",
  "قيّم العميل": "Rate the customer",
  "التقييم يظهر لك وللعميل. التعليق اختياري.": "Your rating is visible to you and the customer. A comment is optional.",
  "★★★★★ — 5 نجوم": "★★★★★ — 5 stars",
  "★★★★ — 4 نجوم": "★★★★ — 4 stars",
  "★★★ — 3 نجوم": "★★★ — 3 stars",
  "★★ — نجمتان": "★★ — 2 stars",
  "★ — نجمة واحدة": "★ — 1 star",
  "عدم استقبال طلبات مستقبلية من هذا العميل": "Do not receive future requests from this customer",
  "محفظتي": "My wallet",
  "رصيدك ومتابعة معاملات المحفظة": "Your balance and wallet transactions",
  "أرقام التحويل المعتمدة": "Approved transfer numbers",
  "أرقام التحويل غير متاحة حاليًا. تواصل مع خدمة العملاء قبل التحويل.": "Transfer numbers are currently unavailable. Contact customer service before transferring.",
  "راجع الرقم وبيانات التحويل قبل إرسال أي مبلغ. طلب الشحن يحتاج مراجعة الإدارة.": "Check the number and transfer details before sending money. Top-up requests require administration review.",
  "لا يمكن تقديم طلب شحن قبل اعتماد حسابك.": "You cannot submit a top-up request before your account is approved.",
  "رقم الهاتف المحوّل منه *": "Sender phone number *",
  "المبلغ بالجنيه *": "Amount in EGP *",
  "نوع المحفظة المحوَّل منها": "Wallet type used for transfer",
  "فودافون كاش": "Vodafone Cash",
  "أورنج كاش": "Orange Cash",
  "اتصالات كاش": "Etisalat Cash",
  "⚠️ الشحن للمحفظة فقط. لا نقبل التحويلات عبر إنستاباي (InstaPay).": "⚠️ Wallet top-ups only. InstaPay transfers are not accepted.",
  "الكود المرجعي للتحويل (اختياري)": "Transfer reference code (optional)",
  "سجل الشحن": "Top-up history",
  "حالة طلبات الشحن السابقة": "Previous top-up request status",
  "لا توجد طلبات شحن سابقة.": "There are no previous top-up requests.",
  "سجل الحركات المالية": "Financial transactions",
  "كل الإضافات والخصومات ومستحقات الطلبات التي تم تحويلها لمحفظتك.": "All credits, deductions and job payments transferred to your wallet.",
  "لا توجد حركات مالية مسجلة حتى الآن.": "No financial transactions have been recorded yet.",
  "بيانات حسابي": "My account details",
  "راجع بياناتك وعدّل رقم التليفون والتخصصات ومناطق العمل": "Review and update your phone number, specialties and work areas",
  "رقم مصري من 11 رقمًا وغير مسجل لحساب آخر.": "An 11-digit Egyptian number not registered to another account.",
  "ابحث واختار كل المناطق اللي تقدر تشتغل فيها.": "Search and select all areas where you can work.",
  "التخصصات *": "Specialties *",
  "بيانات الحساب": "Account details",
  "بيانات العمل": "Work details",
  "شاراتي": "My badges",
  "لا توجد شارات ممنوحة حاليًا": "No badges have been awarded yet",
  "✏️ تعديل البيانات": "✏️ Edit details",
  "🔒 تغيير كلمة المرور": "🔒 Change password",
  "السعر بالجنيه *": "Price in EGP *",
  "رسالتك للعميل *": "Your message to the customer *",
  "من 5 إلى 500 حرف.": "5 to 500 characters.",
  "لا يمكن إرسال عرض قبل اعتماد الحساب.": "You cannot submit an offer before your account is approved.",
  "تعذر عرض بيانات الصفحة حاليًا.": "Page data could not be displayed right now.",
  "حاول إعادة تحميل الصفحة.": "Try reloading the page."
}
};
const KEY_LANG='satview-browser-language';
const KEY_THEME='satview-browser-theme';
const get=(key,fallback)=>{try{return localStorage.getItem(key)||fallback}catch(_){return fallback}};
let language=get(KEY_LANG,'ar')==='en'?'en':'ar';
let dark=get(KEY_THEME,'light')==='dark';
const ordered=Object.entries(translations).sort((a,b)=>b[0].length-a[0].length);
function localize(value){
 if(language!=='en'||!value)return value;
 if(Object.prototype.hasOwnProperty.call(translations,value))return translations[value];
 let output=String(value);
 // Translate every dictionary phrase, not only long sentences. Keep word
 // boundaries so short labels do not corrupt longer Arabic words.
 for(const [ar,en] of ordered){
  if(ar.length<3)continue;
  const escaped=ar.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const beginsArabic=/^[\u0600-\u06FF]/.test(ar);
  const endsArabic=/[\u0600-\u06FF]$/.test(ar);
  const pattern=(beginsArabic?'(^|[^\u0600-\u06FF])':'')+escaped+(endsArabic?'(?=$|[^\u0600-\u06FF])':'');
  try{output=output.replace(new RegExp(pattern,'g'),beginsArabic?'$1'+en:en);}catch(_){}
 }
 return output;
}
const originalText=new WeakMap();
const originalAttrs=new WeakMap();
function translateTextNode(node){
 if(!node||!node.parentElement)return;
 const p=node.parentElement;
 if(p.closest('#satviewBrowserPreferences,script,style,noscript,textarea,input,select,option,[contenteditable="true"],[data-no-translate]'))return;
 let saved=originalText.get(node);
 const current=node.nodeValue||'';
 // App renderers reuse text nodes. When the app changes a translated node,
 // refresh its source instead of restoring stale text from an earlier render.
 if(!saved){saved={source:current,rendered:current};originalText.set(node,saved);}
 else if(current!==saved.rendered){saved.source=current;}
 const next=language==='en'?localize(saved.source):saved.source;
 if(current!==next){node.nodeValue=next;saved.rendered=next;}else saved.rendered=current;
}
function translateOneElement(el){
 if(!el||el.id==='satviewBrowserPreferences'||el.closest?.('#satviewBrowserPreferences,[data-no-translate]'))return;
 const attrs=['placeholder','title','aria-label','alt','value','data-tooltip'];
 let saved=originalAttrs.get(el);
 if(!saved){saved={};originalAttrs.set(el,saved);}
 for(const attr of attrs){
  if(!el.hasAttribute?.(attr))continue;
  const current=el.getAttribute(attr);
  if(!(attr in saved))saved[attr]={source:current,rendered:current};
  else if(current!==saved[attr].rendered)saved[attr].source=current;
  const next=language==='en'?localize(saved[attr].source):saved[attr].source;
  if(current!==next)el.setAttribute(attr,next);
  saved[attr].rendered=next;
 }
}
function translateElementAttrs(root){
 if(!root)return;
 if(root.nodeType===Node.ELEMENT_NODE)translateOneElement(root);
 root.querySelectorAll?.('input[placeholder],input[aria-label],input[title],input[type="button"],input[type="submit"],textarea[placeholder],button[title],button[aria-label],[title],[aria-label],[alt],[data-tooltip]').forEach(translateOneElement);
}
function translateTree(root){
 if(!root||root.id==='satviewBrowserPreferences'||root.closest?.('#satviewBrowserPreferences,[data-no-translate]'))return;
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 const nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
 nodes.forEach(translateTextNode);
 translateElementAttrs(root);
}
function applyTheme(){
 document.documentElement.dataset.satviewMode=dark?'dark':'light';
 document.documentElement.style.colorScheme=dark?'dark':'light';
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.content=dark?'#10131B':'#2E7CF6';
}
function applyLanguage(){
 document.documentElement.lang=language;
 document.documentElement.dir=language==='en'?'ltr':'rtl';
 document.body?.classList.toggle('satview-browser-en',language==='en');
 translateTree(document.body);
}
function buildControl(){
 if(document.getElementById('satviewBrowserPreferences'))return;
 const host=document.createElement('div');host.id='satviewBrowserPreferences';
 host.innerHTML='<button type="button" class="sv-pref-trigger" aria-label="Language and appearance" aria-expanded="false"><span class="sv-pref-icon">⚙</span><span class="sv-pref-label"></span></button><div class="sv-pref-menu" hidden><div class="sv-pref-heading" data-sv-heading>إعدادات العرض</div><button type="button" class="sv-pref-option" data-sv-theme></button><div class="sv-pref-heading" data-sv-language>اللغة</div><button type="button" class="sv-pref-option" data-sv-ar>العربية</button><button type="button" class="sv-pref-option" data-sv-en>English</button></div>';
 document.body.appendChild(host);
 const trigger=host.querySelector('.sv-pref-trigger'),menu=host.querySelector('.sv-pref-menu');
 const refresh=()=>{
  host.querySelector('.sv-pref-label').textContent=language==='en'?'Settings':'الإعدادات';
  host.querySelector('[data-sv-heading]').textContent=language==='en'?'Display settings':'إعدادات العرض';
  host.querySelector('[data-sv-language]').textContent=language==='en'?'Language':'اللغة';
  host.querySelector('[data-sv-theme]').textContent=dark?(language==='en'?'☀️ Light mode · On':'☀️ الوضع الفاتح · تشغيل'):(language==='en'?'🌙 Dark mode · Off':'🌙 الوضع الداكن · إيقاف');
  host.querySelector('[data-sv-ar]').textContent=(language==='ar'?'✓ ':'')+'العربية';
  host.querySelector('[data-sv-en]').textContent=(language==='en'?'✓ ':'')+'English';
  host.querySelector('[data-sv-ar]').setAttribute('aria-pressed',String(language==='ar'));
  host.querySelector('[data-sv-en]').setAttribute('aria-pressed',String(language==='en'));
 };
 trigger.addEventListener('click',()=>{menu.hidden=!menu.hidden;trigger.setAttribute('aria-expanded',String(!menu.hidden))});
 host.querySelector('[data-sv-theme]').addEventListener('click',()=>{dark=!dark;try{localStorage.setItem(KEY_THEME,dark?'dark':'light')}catch(_){}applyTheme();refresh()});
 const setLang=next=>{if(language===next)return;language=next;try{localStorage.setItem(KEY_LANG,next)}catch(_){}applyLanguage();refresh();};
 host.querySelector('[data-sv-ar]').addEventListener('click',()=>setLang('ar'));
 host.querySelector('[data-sv-en]').addEventListener('click',()=>setLang('en'));
 document.addEventListener('click',e=>{if(!host.contains(e.target)){menu.hidden=true;trigger.setAttribute('aria-expanded','false')}});
 refresh();
}
function start(){
 applyTheme();applyLanguage();buildControl();
 const observer=new MutationObserver(records=>{for(const record of records){if(record.type==='childList')record.addedNodes.forEach(n=>{if(n.nodeType===Node.TEXT_NODE)translateTextNode(n);else if(n.nodeType===Node.ELEMENT_NODE)translateTree(n)});else if(record.type==='characterData')translateTextNode(record.target);else if(record.type==='attributes')translateOneElement(record.target);}});
 observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['placeholder','title','aria-label','alt','value','data-tooltip']});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();