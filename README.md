# 📩 Korea IG Auto-DM — بديل ManyChat مجاني 100%

**رد تلقائي على تعليقات إنستغرام + رسائل DM — يعمل 24/7 حتى وجهازك مغلق — $0 شهرياً للأبد.**

مبني على **Meta Official Instagram Graph API v21.0**. يعمل 24/7 بطريقتين مجانيتين — **Cloudflare Workers** أو **GitHub Actions** (كل 5 دقائق) — اختر ما يناسبك. لا يطلب كلمة مرور حسابك أبداً، ولا يستخدم أي أداة أتمتة مخالفة.

> تطوير وتحسين لمشروع [Sysy IG Auto-DM](https://github.com/ahmed-sysy/sysy-ig-auto-dm) (شكراً لصاحبه) — أُضيفت له في v2.0: الويبهوك الفوري، لوحة تحكم عربية، الرد على DM الواردة، والعمل على المنشورات والريلز معاً.

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Cost: $0/month](https://img.shields.io/badge/Cost-%240%2Fmonth-brightgreen.svg)
![API: Meta Graph v21.0](https://img.shields.io/badge/API-Meta%20Graph%20v21.0-1877F2.svg)

---

## ✨ ما الذي يفعله؟

يكتب متابع كلمة مثل **«رابط»** في تعليق على ريلز أو منشور لك ← خلال ثوانٍ (Webhook) أو 5 دقائق كحد أقصى (Cron) يصله **رسالة خاصة DM على هيئة بطاقة بزر رسمي** فيها الرابط، ويظهر رد عام تلقائي تحت تعليقه مثل «تم، بعتلك التفاصيل في الخاص 👌».

## 🚀 المزايا (v2.0)

| الميزة | التفاصيل |
|---|---|
| **مجاني 100%** | Cloudflare Workers مجاني (100,000 طلب/يوم) + KV مجاني + Google Sheets مجاني |
| **⚡ Webhook فوري** | رد خلال ثوانٍ عبر Webhook ميتا، مع Cron كل 5 دقائق كاحتياط يلتقط أي تعليق فاته |
| **📊 لوحة تحكم عربية** | `/dashboard` — إحصائيات، سجل آخر 100 عملية، فحص القواعد، تشغيل تجريبي، وحفظ قواعد من المتصفح |
| **💬 رد على DM الواردة** | يرد تلقائياً على رسالة خاصة واردة حسب الكلمة (اختياري `ENABLE_DM_KEYWORDS=true`) |
| **🎬 ريلز + منشورات** | يفحص آخر 5 وسائط (ريلز ومنشورات) بدل 3 ريلز فقط — قابل للتبديل بـ `MEDIA_TYPES` |
| **🗂️ مصدرا قواعد** | Google Sheets CSV **أو** قواعد محفوظة في KV من اللوحة — إن تعطل أحدهما يعمل الآخر |
| **🔘 زر مخصص لكل قاعدة** | عنوان زر مختلف لكل قاعدة + رد عام مختلف لكل قاعدة |
| **🛡️ حماية من التكرار والحظر** | لا يرد مرتين على نفس التعليق أو نفس الشخص في نفس المنشور، يتجاهل تعليقاتك وردودك اليدوية، سقف 60 DM/ساعة و5/تشغيل، تهدئة تلقائية 15 دقيقة عند أي Rate Limit من ميتا (#4/#17/#32/#613)، ونافذة 7 أيام الرسمية |
| **🔤 عربي ذكي** | تطبيع الهمزات والتاء المربوطة والألف المقصورة والتشكيل — «الرابط» = «رابط» = «ألرابط» |

## 🆚 مقارنة سريعة

| | ManyChat | Sysy (الأصل) | **Korea IG Auto-DM v2** |
|---|---|---|---|
| السعر | من $15/شهر | $0 | **$0** |
| الرد الفوري | ✅ | كل 5 دقائق | **✅ ثوانٍ (Webhook) + احتياط 5 دقائق** |
| لوحة تحكم | ✅ | Google Sheets فقط | **✅ لوحة عربية + Sheets** |
| الرد على DM الواردة | ✅ | ❌ | **✅** |
| ريلز + منشورات | ✅ | ريلز فقط | **✅** |
| سجل عمليات | ✅ | ❌ | **✅ آخر 100 عملية** |

## 🗂️ هيكل المستودع

```
├── worker.js               # كود الـ Worker الكامل (602 سطر) — طريقة Cloudflare
├── sweep.mjs       # نفس المحرك لـ GitHub Actions (يعمل كل 5 دقائق)
├── .github/workflows/ig-auto-dm.yml  # التشغيل المجدول المجاني على GitHub
├── wrangler.jsonc          # إعدادات Cloudflare + Cron كل 5 دقائق + KV
├── ig_rules_template.csv   # قالب قواعد جاهز (3 قواعد عربية)
├── SETUP_AR.md        # الدليل العربي الكامل خطوة بخطوة
├── package.json
└── README.md
```

## 📊 أعمدة القواعد (Google Sheets)

| العمود | الوظيفة | مثال |
|---|---|---|
| `keywords` | الكلمات المفتاحية مفصولة بفاصلة | `رابط, link, الرابط` |
| `dm_message` | نص الرسالة + الرابط (السطر الأول عنوان البطاقة، الثاني الوصف، والرابط يتحول لزر) | `الدليل جاهز 👇` + `https://example.com` |
| `active` | `YES` / `NO` | `YES` |
| `media_id` | اختياري — فارغ = كل الوسائط | *(فارغ)* |
| `button_title` | عنوان الزر (20 حرفاً كحد أقصى) | `افتح الدليل الآن` |
| `public_reply` | الرد العام تحت التعليق (فارغ = عشوائي) | `تم، بعتلك التفاصيل في الخاص 👌` |

## 🚀 التثبيت السريع (15 دقيقة)

الدليل الكامل خطوة بخطوة مع الصور: **[SETUP_AR.md](SETUP_AR.md)**

### الطريقة الأولى: GitHub Actions (الأسهل — بدون Cloudflare)

1. **تطبيق Meta:** أنشئ تطبيقاً في [Meta for Developers](https://developers.facebook.com) — Use Case: `Manage messaging & content on Instagram` — وأنشئ **Permanent System-User Access Token** بصلاحيات `instagram_business_basic` + `instagram_business_manage_comments` + `instagram_business_manage_messages`. احتفظ بـ `IG_USER_ID` واسم المستخدم.
2. **الأسرار:** في هذا المستودع ← **Settings → Secrets and variables → Actions** ← أضف: `IG_ACCESS_TOKEN` (Secret) + `IG_USER_ID` (Secret) + `OWN_USERNAME` (Variable) + `SHEET_CSV_URL` (Variable — اختياري).
3. **التشغيل:** افتح تبويب **Actions** ← اختر `Korea IG Auto-DM` ← **Run workflow** ← فعّل `dry_run` أولاً للتجربة. بعدها يعمل تلقائياً كل 5 دقائق، والحالة تُحفظ في `state/state.json`.

### الطريقة الثانية: Cloudflare Workers (مع لوحة تحكم + Webhook فوري)

1. **تطبيق Meta:** كما في الطريقة الأولى.
2. **القواعد:** استورد `ig_rules_template.csv` في Google Sheets ← File → Share → Publish to web ← CSV ← انسخ `SHEET_CSV_URL` (أو اتركه فارغاً واستعمل لوحة التحكم).
3. **Cloudflare:** أنشئ KV باسم `ig_auto_dm_state`، وWorker باسم `korea-ig-auto-dm` والصق `worker.js`، واربط `STATE_KV`، وأضف المتغيرات والأسرار، وأضف Cron `*/5 * * * *`.
4. **الاختبار:** افتح `/status?secret=...` ثم `/run?dry=1&secret=...` ثم `/run?max=1&secret=...`.

### النشر بـ Wrangler (للمتقدمين)

```bash
npx wrangler kv namespace create STATE_KV   # ضع الـ ID في wrangler.jsonc
npx wrangler secret put IG_ACCESS_TOKEN
npx wrangler secret put ADMIN_SECRET
npx wrangler secret put VERIFY_TOKEN        # اختياري — نفس قيمة Webhook في Meta
npx wrangler deploy
```

## 🔗 أهم الروابط بعد النشر

| الرابط | الوظيفة |
|---|---|
| `/health` | فحص أن الـ Worker يعمل (عام) |
| `/dashboard?secret=...` | **لوحة التحكم العربية** |
| `/status?secret=...` | القواعد + الإحصائيات + السجل (JSON) |
| `/run?dry=1&secret=...` | محاكاة جافة — بدون إرسال فعلي |
| `/run?max=1&secret=...` | اختبار حقيقي لرسالة واحدة |
| `/webhook` | نقطة Webhook الخاصة بميتا (GET للتحقق، POST للأحداث) |

## ⚙️ المتغيرات

| الاسم | النوع | الوظيفة |
|---|---|---|
| `IG_ACCESS_TOKEN` | Secret | توكن Meta الدائم |
| `ADMIN_SECRET` | Secret | كلمة سر لوحتك وروابط الفحص |
| `VERIFY_TOKEN` | Secret | توكن التحقق من Webhook (اختياري — الافتراضي = ADMIN_SECRET) |
| `IG_USER_ID` | Text | رقم حساب إنستغرام التجاري |
| `OWN_USERNAME` | Text | اسم مستخدمك بدون @ |
| `SHEET_CSV_URL` | Text | رابط CSV المنشور (اختياري) |
| `ENABLE_DM_KEYWORDS` | Text | `true` لتفعيل الرد على DM الواردة |
| `MEDIA_TYPES` | Text | `ALL` (افتراضي) أو `REELS` |
| `MAX_SENDS_PER_RUN` | Text | الافتراضي 5 |
| `MAX_DMS_PER_HOUR` | Text | الافتراضي 60 |
| `MAX_MEDIA_TO_SCAN` | Text | الافتراضي 5 |

## 🔒 تنبيه أمان مهم

**لا ترفع أبداً** `IG_ACCESS_TOKEN` أو `ADMIN_SECRET` إلى أي مستودع عام. استخدم دائماً Cloudflare Secrets. هذا المشروع لا يطلب كلمة مرور إنستغرام أبداً — أي أداة تطلبها فهي غير رسمية.

## 🧪 الاختبارات

الكود فُحص بـ `node --check` واختُبر محلياً (8 اختبارات: health، حماية المسارات، حفظ القواعد في KV، الحالة، رفض التشغيل بدون توكن، اللوحة، التحقق من Webhook، استقبال حدث Webhook) — كلها ناجحة.

## 📄 الرخصة

MIT — استخدمه وعدّله بحرية. المشروع الأصلي [Sysy IG Auto-DM](https://github.com/ahmed-sysy/sysy-ig-auto-dm) برخصة MIT أيضاً.
