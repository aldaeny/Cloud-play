# Cloud Play — Final Production Acceptance (Release Gate)

**Repository:** `github.com/aldaeny/Cloud-play` · **Branch:** `main`
**Application baseline:** `61e1774` (only `apps/web/tests`, `scripts/test-web-contracts.mjs`, `.github/workflows/regression.yml` and `apps/web/app/live/[id]/page.tsx` changed since)
**Production:** https://cloud-play-iraq.vercel.app
**Access date:** this session.

**القرار: NO-GO** — CI لم يكتمل أخضر بعد، وP1-a وP1-b وP1-d ما زالت مفتوحة، وبوابة `npm audit` الإنتاجية حمراء (سببها قبل تعديلات هذه الجلسة — بلا ترقية اعتماديات). لا حكم على أي خطوة لم تُنفَّذ.

---

## 1. التغييرات في هذه الجلسة (كلها مربوطة بالـ SHA)

| SHA | الملف | نوع | السبب |
|---|---|---|---|
| `6183577` (سابق) | `apps/web/tests/private-player.test.mjs` | اختبار | نطاق `FREE_ACCESS='false'` للحزمة |
| `90ff4e0` (سابق) | إسناد TMDB + اختباره | تطبيق/اختبار | P1-c |
| `9053e77` | `apps/web/tests/playlist-import.test.mjs` | اختبار | 3 اختبارات مسار الاستيراد تفترض الوضع المُقيَّد بالمشغّل |
| `cc14813` | `apps/web/tests/live-router.test.mjs` | اختبار | مطابقة سمتَي `<html lang="ar" dir="rtl">` بدل الوسم الحرفي |
| `1d985ae` | `apps/web/tests/private-media-session.test.mjs` | اختبار | الحزمة تتوقع اختياراً مربوطاً بالجلسة (`&session=1`) |
| `f3354bd` | `scripts/test-web-contracts.mjs` + `.github/workflows/regression.yml` | ترتيب CI | `test:design`/`test:brand` إلى مرحلة المتصفح الفعلي (تُنفَّذ هناك) |
| `cfedb59` | `apps/web/app/live/[id]/page.tsx` | **تطبيق** | صفحة القناة كانت تستورد `PUBLIC_CHANNELS` في bundle المتصفح (روابط بثّ خادمية) → الآن تجلب `/api/iptv/public` بمسارات محمية |
| `da1772d` | `.github/workflows/regression.yml` | CI فقط | طباعة ملخّص نتائج `npm audit` في سجل الـ job (البوابة كما هي) |

لا ترقيات اعتماديات. لا migrations. لا تغيير تصميم. لا مفاتيح/أسرار في أي ملف.

---

## 2. سجل تشغيلات CI (كل الأدلة بالـ SHA)

| التشغيل | SHA | الخطوة الفاشلة | الحكم/السبب |
|---|---|---|---|
| [49862061146](https://github.com/aldaeny/Cloud-play/actions/runs/49862061146/job/153649241085) | `16c3d39` | Web and Admin contract/socket (private-player) + Audit | اختبار: `FREE_ACCESS` غير مضبوط — أُصلح في `6183577` |
| [49863877479](https://github.com/aldaeny/Cloud-play/actions/runs/49863877479/job/153655693656) | `6183577` | Web and Admin contract/socket (playlist-import ×3) + Audit | اختبار: نفس السبب — أُصلح في `9053e77` |
| [49865607810](https://github.com/aldaeny/Cloud-play/actions/runs/49865607810/job/153661827234) | `9053e77` | Web and Admin contract/socket (live-router) + Audit | اختبار: مطابقة الوسم حرفياً — أُصلح في `cc14813` |
| [49866348870](https://github.com/aldaeny/Cloud-play/actions/runs/49866348870/job/153664459131) | `cc14813` | Web and Admin contract/socket (private-media-session) + Audit | اختبار: `&session=1` مربوط بالجلسة — أُصلح في `1d985ae` |
| [49867121707](https://github.com/aldaeny/Cloud-play/actions/runs/49867121707/job/153667197676) | `1d985ae` | Web and Admin contract/socket (design: لا Chromium) + Audit | ترتيب CI: نقل design/brand لمرحلة المتصفح — `f3354bd` |
| [49867790922](https://github.com/aldaeny/Cloud-play/actions/runs/49867790922/job/153669564387) | `f3354bd` | **Inspect built browser assets** (`check-protected-media-assets.mjs`) + Audit | **تطبيق**: صفحة القناة (client) استوردت `PUBLIC_CHANNELS` → روابط بثّ في bundle المتصفح — أُصلح في `cfedb59` |
| [49872454377](https://github.com/aldaeny/Cloud-play/actions/runs/49872454377/job/153686061851) | `da1772d` | **Install isolated browser and original media fixture tooling**: `ffmpeg_install` → `curl: (22) … 404` | **أداة CI**: وسم `autobuild-2026-11-07-12-47` حُذف من FFmpeg-Builds (API يرجع 404) — أُصلح في `6613f59` (أصل 8.1 من `latest` + التحقق من `checksums.sha256` المنشور مع الإصدار). **فحص الأصول نجح هنا**: Chromium 145.0.7632.6 نُزّل وأُطلق فعلياً (`browser_install PASS`) |
| قيد التشغيل | `6613f59` | — | application job `153690127332` — **لم يكتمل بعد** |

**ما نجح ومُثبت في 49867790922 (f3354bd) قبل نقطة الفشل:** Offline ops/evidence tests، mTLS ingress (35 PASS في pinned-fetch لاحقاً)، Viewer white label، API behavioral suites، **Web and Admin contract/socket (19 حزمة متصلة)**، **TypeScript and lint ×3** (تحذيرات `<img>`/hooks فقط، لا أخطاء)، **Production builds لكل الـ workspaces** (web + admin + api + worker). ثم فشل فحص الأصول المنشورة.

---

## 3. فحص أصول المتصفح (`scripts/check-protected-media-assets.mjs`)

- الفحص يقرأ عناوين البثّ من `apps/web/src/server/public-tv.ts` ويفحص ملفات `.next/static/**/*.js`.
- الفشل: `leaks=1` على `f3354bd`.
- السبب: `apps/web/app/live/[id]/page.tsx` ملف **'use client'** كان يستورد `PUBLIC_CHANNELS` (قيمة) ويبني منه القناة والقنوات المشابهة → 33 عنوان بثّ أصلي في الحزمة.
- الإصلاح `cfedb59`: استيراد **نوعي** فقط + جلب `/api/iptv/public` (نفس ما تفعله `PublicTv`)، وهو مسار الخادم الذي يحوّل كل `streamUrl` إلى `/api/external/<id>/manifest` عبر `protectLiveRows`. السلوك الوظيفي (روابط القنوات العميقة من البحث) محفوظ.
- **لم يُتحقق بعد** نجاح الفحص على `da1772d` حتى اكتمال التشغيل.

---

## 4. اختلاف سطح المكتب (بانتظار قرارك — لم أغيّر شيئاً)

**الواقع على الإنتاج (1280px، مُقاس حيّاً الآن):**

| العنصر | القيمة |
|---|---|
| `.cp-global-nav` | `display: none` (الشريط السفلي مخفي) |
| `.cp-nav-bar` | `display: flex` لكن صندوقه صفر (أبوه مخفي) |
| `.app-header-nav` | `display: flex`، مرئي (13→59px)، **6 روابط** (بينها «الإعدادات») |
| `body.padding-bottom` / `scroll-padding-bottom` | `0px` / `auto` (لا مساحة محجوزة) |

**المصدر في الشيفرة:** `apps/web/src/styles/fixes.css:142` — `@media (min-width: 960px) { .cp-global-nav { display: none; } … padding-bottom: 0 }` (إصلاح «الشريط يغطي المحتوى على سطح المكتب» من الجولة السابقة).

**التعارض مع الاختبارات الحالية:**

| الاختبار | ما يتوقعه عند 1440/1920 | النتيجة على التصميم الحالي |
|---|---|---|
| `apps/web/tests/live-layout.mjs` | `waitForSelector('.cp-nav-bar')` مرئي، ثم `position: fixed` وبقاء الموضع بعد التمرير، ومساحة سفلية ≥ ارتفاع الشريط، وعدم تغطية أي عنصر تفاعلي | **سيفشل** (العنصر مخفي → مهلة انتظار) |
| `apps/web/tests/browser-smoke.mjs` | `boundingBox()` للشريط داخل 1920px | **سيفشل** (الصندوق `null`) |
| `apps/web/tests/design-system.mjs` | يطلب الشريط فقط عند `width < 900` (يسمح بإخفائه على سطح المكتب) | متوافق مع الحالي |

**الخلاصة:** الاختباران الأولان يفترضان تصميماً قديماً (الشريط في كل المقاسات)، و`design-system` يعكس التصميم الحالي. القرار قرار تصميم لا إصلاح خطأ: إما (أ) إبقاء الشريط مخفياً ≥960 وتحديث اختباري `live-layout`/`browser-smoke` ليتحققا من شريط الهيدر على سطح المكتب، أو (ب) إعادة إظهار الشريط ≥960 مع إبقاء المساحة المحجوزة (104/120px) وفتح تعارض التكرار مع روابط الهيدر. **لم أنفّذ أياً منهما — بانتظار موافقتك.**

---

## 5. بوابة `npm audit`

- الفشل موجود **قبل** تعديلات هذه الجلسة: `Audit report (tooling findings remain visible)` فشل في 49862061146 (`16c3d39`) وكل التشغيلات اللاحقة؛ الأمر الفاشل هو `npm audit --omit=dev --json > audit-production.json` (رمز خروج 1).
- التقرير `audit-production.json` يُرفع كـ artifact يتطلب تسجيل دخول GitHub — لذا أضفت في `da1772d` طباعة ملخّص (اسم الحزمة، الخطورة، المدى، `fixAvailable`، عنوان/رابط كل `via`) في سجل الـ job لتكون النتيجة قابلة للمراجعة، **والgate بقي كما هو** (يخرج برمز الحالة نفسه).
- دليل المستودع `docs/evidence/certification-dependency-audit.json` (وقت التقاطه) يقول 0 ثغرات runtime — **قديم ولا يُعتمد عليه** الآن.
- **لم أرقِّ أي اعتمادية** (لا تعديل في `package.json`/`package-lock.json`). المطلوب قرارك بعد ظهور الملخّص في سجل التشغيل.

---

## 6. Supabase / Vercel (فحص حيّ، بلا طباعة أسرار)

| الفحص | النتيجة | الدليل |
|---|---|---|
| `window.CLOUDPLAY_ACCOUNTS.url` على الإنتاج | **لا يزال Railway** | فحص حيّ الآن: `cloud-play-production-bbc542ef.up.railway.app` (والقيمة مضمّنة بالـ HTML من متغير Vercel) |
| `window.CLOUDPLAY_ACCOUNTS.key` | **غائب** (طول 0) | نفس الفحص — لا مفتاح publishable في بيئة الإنتاج |
| المشروع `beeouvaaykszxjhaacjn` | **حي وجاهز** | فُحص سابقاً في هذه الجلسة: الجدولان `cloudplay_favorites` و`cloudplay_progress` يردان 200، قراءة مجهولة ترجع `[]` (RLS)، دخول ببيانات خاطئة يرجع 400 |
| لا Secret في الواجهة | **ناجح** | المتاح للمتصفح `url` + مفتاح publishable فقط؛ المفتاح المشارك سابقاً كان `sb_publishable_…` (عام بالتصميم) |
| نجاح Auth الحقيقي | **غير مُثبت** | يحتاج قيم الإنتاج الصحيحة + اختبار حسابين — لم يُنفَّذ |

---

## 7. الموانع المفتوحة

| # | البند | الحالة | ما يلزم |
|---|---|---|---|
| P1-a | إعدادات Supabase في Vercel (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) لا تزال Railway/فارغة | **OPEN** | تعديل المتغيرين على Vercel إلى `https://beeouvaaykszxjhaacjn.supabase.co` + مفتاح `sb_publishable_…` ثم Redeploy — **منك** |
| P1-b | `TMDB_API_KEY` غير موجود | **OPEN** | إدخال المفتاح في Vercel + بطاقة التطبيق — **منك** |
| P1-d | regression لم يكتمل أخضر | **OPEN** | إكمال تشغيل `da1772d` ثم (إن لزم) مرحلة المتصفح |
| P2-a | `npm audit --omit=dev` يخرج 1 | **OPEN** | قراءة الملخّص من سجل `da1772d` ثم قرارك بترقية/معالجة الاعتماديات |
| P2-b | تعارض تصميم سطح المكتب (الشريط) | **OPEN — قرار تصميم** | موافقتك على (أ) تحديث الاختبارين أو (ب) إعادة إظهار الشريط |

---

## 8. قرار الإصدار

**NO-GO.** لا يُعلن GO إلا بعد: CI أخضر كامل على SHA واحد (بما فيه مرحلة المتصفح)، و`npm audit` إنتاجي بلا ثغرات أو بقرار موثّق، وقيم Supabase الصحيحة في الإنتاج مع اختبار حسابين حقيقيين وعزل بياناتهما وRLS تشغيلياً. أي P1 مفتوح يعني NO-GO.
