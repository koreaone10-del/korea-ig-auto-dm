# الدليل العربي الكامل — Korea IG Auto-DM (تثبيت في 15 دقيقة)

> لا تحتاج حاسوباً — كل الخطوات تتم من الهاتف. ولن يُطلب منك أبداً إدخال كلمة مرور إنستغرام في أي مكان.

## 0) ما الذي تحتاجه قبل البدء

- حساب إنستغرام **تجاري (Business) أو منشئ محتوى (Creator)** — وليس حساباً شخصياً. التحويل مجاني: إنستغرام ← الإعدادات ← نوع الحساب ← التبديل إلى حساب احترافي.
- صفحة فيسبوك مرتبطة بحساب الإنستغرام نفسه (إلزامي من ميتا للـ API).
- حساب Cloudflare مجاني (بدون بطاقة).
- حساب Google (لجدول القواعد — اختياري إن استعملت اللوحة فقط).

## 1) إعداد تطبيق Meta (5 دقائق)

1. افتح [developers.facebook.com](https://developers.facebook.com) وسجّل دخولك بحساب فيسبوك المرتبط بالصفحة.
2. **My Apps ← Create App** ← اختر Use Case: **Manage messaging & content on Instagram**.
3. ادخل إلى **API setup with Unified login** واربط الـ Business Portfolio (حساب الأعمال) الذي فيه الصفحة.
4. أضف منتج **Instagram** للتطبيق.
5. أنشئ **System User** (من Business Settings ← Users ← System Users ← Add) بصلاحية Manage، ثم امنحه الوصول للتطبيق، ثم أنشئ له **Token** بصلاحيات:
   - `instagram_business_basic`
   - `instagram_business_manage_comments`
   - `instagram_business_manage_messages`
   - `instagram_business_content_publish` (اختياري)
   واحفظ التوكن في مكان آمن — هذا هو `IG_ACCESS_TOKEN`. **لا ترسله لأحد ولا تضعه في أي ملف عام.**
6. احتفظ برقم حسابك `IG_USER_ID`: من Graph API Explorer أو من `https://graph.facebook.com/v21.0/me/accounts` — أو من صفحة «Instagram» في لوحة التطبيق. واسم المستخدم `OWN_USERNAME` بدون @.

> ⚠️ إن طلب ميتا «App Review» لبعض الصلاحيات: في وضع Development يعمل التطبيق مع حسابك أنت فقط، وهذا يكفي للبدء. لخدمة متابعين آخرين تحتاج إكمال المراجعة لاحقاً — الدليل يشرح ذلك في قسم الأسئلة الشائعة.

## 2) جدول القواعد في Google Sheets (3 دقائق)

1. افتح Google Sheets وأنشئ جدولاً جديداً.
2. استورد الملف `ig_rules_template.csv` من هذا المستودع (File ← Import ← Upload) أو اكتب الأعمدة يدوياً: `keywords, dm_message, active, media_id, button_title, public_reply`.
3. عدّل صفوف القواعد: كلمة في `keywords`، ورسالة DM في `dm_message` (السطر الأول عنوان، والرابط يتحول لزر تلقائياً).
4. **File → Share → Publish to web** ← اختر الورقة ← الصيغة **Comma-separated values (.csv)** ← انسخ الرابط — هذا هو `SHEET_CSV_URL`.
5. أي تعديل في الجدول يسري خلال دقيقة دون لمس الكود.

**بديل بدون Sheets:** اترك `SHEET_CSV_URL` فارغاً، وبعد النشر افتح اللوحة `/dashboard` واحفظ قواعدك من المتصفح مباشرة (تُحفظ في KV).

## 3-أ) النشر بـ GitHub Actions (الأسهل — لا يحتاج Cloudflare)

1. في هذا المستودع على GitHub افتح **Settings → Secrets and variables → Actions**:
   - اضغط **New repository secret** وأضف `IG_ACCESS_TOKEN` = التوكن الدائم من الخطوة 1.
   - أضف `IG_USER_ID` = رقم حساب إنستغرام التجاري.
   - اضغط تبويب **Variables** وأضف `OWN_USERNAME` = اسم مستخدمك بدون @، و`SHEET_CSV_URL` = رابط CSV (اختياري).
2. افتح تبويب **Actions** ← اختر `Korea IG Auto-DM` ← **Run workflow** ← اترك `dry_run` مفعّلاً ← **Run workflow**. افتح التشغيل واقرأ السجل: يجب أن ترى `sentThisRun` والقواعد النشطة دون أي إرسال فعلي.
3. أعد التشغيل مع إلغاء `dry_run` للاختبار الحقيقي (أو علّق بكلمة مفتاحية من حساب آخر وانتظر 5 دقائق).
4. من الآن يعمل تلقائياً كل 5 دقائق، وتُحفظ الحالة في `state/state.json` داخل المستودع.

## 3) النشر على Cloudflare (5 دقائق)

1. افتح [dash.cloudflare.com](https://dash.cloudflare.com) ← **Workers & Pages ← Create ← Create Worker** وسمّه `korea-ig-auto-dm`.
2. احذف الكود الافتراضي والصق محتوى `worker.js` كاملاً ← **Deploy**.
3. **Storage & databases → KV ← Create namespace** باسم `ig_auto_dm_state` وانسخ الـ ID.
4. في صفحة الـ Worker ← **Settings → Bindings → Add → KV Namespace**: المتغير `STATE_KV` ← اختر الـ namespace.
5. **Settings → Variables and Secrets → Add**:
   - `IG_ACCESS_TOKEN` ← Secret ← التوكن من الخطوة 1.
   - `ADMIN_SECRET` ← Secret ← كلمة سر قوية من اختيارك (ستفتح بها اللوحة).
   - `VERIFY_TOKEN` ← Secret ← كلمة سر أخرى للويبهوك (اختياري — إن تركتها يُستخدم ADMIN_SECRET).
   - `IG_USER_ID` ← Text.
   - `OWN_USERNAME` ← Text.
   - `SHEET_CSV_URL` ← Text (أو اتركه فارغاً).
   - `ENABLE_DM_KEYWORDS` ← Text ← اكتب `false` أولاً، وفعّلها لاحقاً إن أردت.
6. **Settings → Triggers → Cron Triggers → Add**: `*/5 * * * *` (كل 5 دقائق).
7. اضغط **Deploy** مجدداً.

## 4) تفعيل Webhook الفوري (اختياري لكنه الأقوى — 2 دقيقة)

1. في لوحة تطبيق Meta ← منتج **Instagram** ← **Webhooks** ← أضف Callback URL: `https://korea-ig-auto-dm.<نطاقك>.workers.dev/webhook`
2. Verify Token: ضع قيمة `VERIFY_TOKEN` نفسها.
3. اشترك في الحقول: `comments` و`messages` (و`mentions` إن أردت).
4. سيتحقق ميتا فوراً (يرد الـ Worker على التحدي تلقائياً). من الآن الرد يصلك خلال ثوانٍ من التعليق، والـ Cron يبقى احتياطاً.

## 5) الفحص والاختبار الآمن (قبل الإطلاق)

افتح في المتصفح (استبدل النطاق وكلمة السر):

1. فحص الصحة: `https://korea-ig-auto-dm.<نطاقك>.workers.dev/health` — يجب أن يرد `{"ok":true}`.
2. لوحة التحكم: `https://.../dashboard?secret=كلمة_السر` — يجب أن ترى القواعد والإحصائيات.
3. محاكاة جافة: `https://.../run?dry=1&secret=...` — يعرض ما **كان** سيرسله دون إرسال فعلي.
4. اختبار حقيقي برسالة واحدة: علّق أنت من حساب آخر بكلمة مفتاحية، ثم افتح `https://.../run?max=1&secret=...` — يجب أن يصلك DM + رد عام.

## 6) الإطلاق والصيانة

- راقب اللوحة أول يوم: عمود «أُرسل اليوم» والسجل يوضح كل رسالة.
- إن رأيت `cooldown` في الحالة: هذا طبيعي — ميتا طلب تهدئة 15 دقيقة وسيعود وحده.
- لإيقاف قاعدة مؤقتاً: ضع `NO` في عمود `active` في الجدول (أو احذفها من اللوحة).
- لا ترسل روابط مختصرة مشبوهة في DM — ميتا قد يصنفها سبام. استعمل رابط موقعك المباشر.

## ❓ أسئلة شائعة

**هل يعمل مع حساب شخصي؟** لا — ميتا يشترط Business أو Creator + صفحة فيسبوك مرتبطة.

**هل أحتاج بطاقة بنكية؟** لا إطلاقاً — Cloudflare مجاني (100 ألف طلب/يوم)، وحدود المشروع ~200 طلب/ساعة فقط.

**لماذا لم يرد على تعليق قديم؟** نافذة ميتا الرسمية للرد الخاص 7 أيام فقط من تاريخ التعليق — تعليق أقدم من ذلك يُتجاهل عمداً.

**رد على شخص واحد فقط في المنشور؟** نعم عمداً — شخص واحد = رسالة واحدة لكل منشور، حتى لا يعتبر ميتا ذلك سبام.

**هل يرد على تعليقي أنا؟** لا — يتعرف على اسم مستخدمك ويتجاهل تعليقاتك وردودك اليدوية.

**الرسائل لا تصل رغم عمل الفحص؟** تأكد أن التوكن دائم (System User) وليس توكن مؤقتاً، وأن الصلاحيات الثلاث موجودة، وأن الحساب تجاري.
