# Cloud Play — Final Production Acceptance (Release Gate)

**Repository:** `github.com/aldaeny/Cloud-play` · **Branch:** `main`
**Application baseline:** `61e1774` (since then only `apps/web/tests/*`, `apps/web/app/live/[id]/page.tsx`, `scripts/*` and `.github/workflows/regression.yml` changed)
**HEAD at this report:** `b690017` · **Production:** https://cloud-play-iraq.vercel.app

**القرار: NO-GO** — CI لم يكتمل أخضر بعد (مرحلة المتصفح)، وP1‑a وP1‑b مفتوحة، وثغرتان إنتاجيتان (moderate) في `npm audit --omit=dev` تحتاجان موافقة على الترقية. لا تُغلق أي خطوة لم تُنفَّذ.

---

## 1. التغييرات في هذه الجولة (SHA قبل → بعد)

| SHA | الملف | نوع | السبب |
|---|---|---|---|
| `cfedb59` | `apps/web/app/live/[id]/page.tsx` | **تطبيق (أمن)** | صفحة القناة (client) كانت تستورد `PUBLIC_CHANNELS` → عناوين بثّ في حزمة المتصفح. الآن جلب `/api/iptv/public` + استيراد نوعي |
| `6613f59` | `scripts/install-ci-ffmpeg.sh` | أداة CI | وسم `autobuild-2026-11-07-12-47` محذوف (404) → أصل 8.1 الثابت + التحقق من `checksums.sha256` المنشور |
| `da1772d` | `.github/workflows/regression.yml` | CI | طباعة ملخّص `npm audit` في السجل (البوابة كما هي) |
| `ebdabf9` | `.github/workflows/regression.yml` | CI | طباعة تقرير الإنتاج آخراً ليكون هو الظاهر في السجل |
| `cabe30f` | `live-layout.mjs`, `browser-smoke.mjs`, `design-system.mjs` | اختبارات (الخيار A) | التحقق من تصميم سطح المكتب الفعلي: الشريط مخفي، هيدر التنقل هو الظاهر؛ مصفوفة 960/1280/1440/1920 مع نقر حقيقي |
| `cedce63` | `browser-smoke.mjs` | اختبار | تسميات المشغّل الحالية (`إعدادات المشغّل`) ونص «لا توجد قائمة قنوات مرخّصة…»، وتحديد زر التشغيل الأول |
| `b690017` | `browser-smoke.mjs` | اختبار | انتظار حالة «القناة غير موجودة» بعد جلب القائمة المنتقاة من الخادم |

No dependency changes. No migrations. No design changes. No secrets in any file. No local test execution possible (no shell on this device) — the only runner is CI.

---

## 2. سجل تشغيلات CI (كل الأدلة بالـ SHA)

| التشغيل | SHA | الخطوة الفاشلة | الحكم/السبب |
|---|---|---|---|
| [49862061146](https://github.com/aldaeny/Cloud-play/actions/runs/49862061146/job/153649241085) | `16c3d39` | contract (private-player) + audit | اختبار: `FREE_ACCESS` غير مضبوط — `6183577` |
| [49863877479](https://github.com/aldaeny/Cloud-play/actions/runs/49863877479/job/153655693656) | `6183577` | contract (playlist-import ×3) + audit | اختبار — `9053e77` |
| [49865607810](https://github.com/aldaeny/Cloud-play/actions/runs/49865607810/job/153661827234) | `9053e77` | contract (live-router) + audit | اختبار: مطابقة الوسم حرفياً — `cc14813` |
| [49866348870](https://github.com/aldaeny/Cloud-play/actions/runs/49866348870/job/153664459131) | `cc14813` | contract (private-media-session) + audit | اختبار — `1d985ae` |
| [49867121707](https://github.com/aldaeny/Cloud-play/actions/runs/49867121707/job/153667197676) | `1d985ae` | contract (design: لا Chromium) + audit | ترتيب CI — `f3354bd` |
| [49867790922](https://github.com/aldaeny/Cloud-play/actions/runs/49867790922/job/153669564387) | `f3354bd` | **Inspect built browser assets** + audit | **تطبيق**: 33 عنوان بثّ في حزمة المتصفح — `cfedb59` |
| [49872454377](https://github.com/aldaeny/Cloud-play/actions/runs/49872454377/job/153686061851) | `da1772d` | Install browser/media tooling: `ffmpeg_install` 404 | أداة CI: الوسم محذوف — `6613f59` |
| [49873610996](https://github.com/aldaeny/Cloud-play/actions/runs/49873610996/job/153690127332) | `6613f59` | Actual browser regression: `test:browser` 16 PASS / 7 FAIL | اختبارات قديمة (شريط سطح المكتب، تسميات المشغّل، نصوص /live) — `cabe30f`, `cedce63`, `b690017` |
| [49873931021](https://github.com/aldaeny/Cloud-play/actions/runs/49873931021/job/153691274968) | `ebdabf9` | نفسها | نفس السبب |
| — | `cedce63` / `b690017` | — | application job قيد التشغيل عند كتابة هذا التقرير |

**خطوات ثبت نجاحها على `ebdabf9` (قبل مرحلة المتصفح):** Offline ops/evidence، mTLS ingress، Viewer white-label، API behavioral suites، **Web/Admin contract/socket (19 حزمة)**، **tsc ×3 + lint ×3** (تحذيرات `<img>`/hooks فقط)، **Production builds**، **Inspect protected media assets**، TLS health، **browser_install PASS (Chromium 145.0.7632.6، DOM حقيقي)**، **ffmpeg_install PASS (8.1 + SHA‑256 من `checksums.sha256`)**، media_generate PASS، HTTP/HLS/DASH/M3U transport، worker rejects network playlists.

---

## 3. حماية روابط البث (مغلقة بالدليل)

- `check-protected-media-assets.mjs` يفحص **كل** ملفات `apps/web/.next/static/**/*.js`: نجح على `da1772d` وما بعده (0 من عناوين `public-tv.ts`).
- السبب الجذري كان `apps/web/app/live/[id]/page.tsx` (`'use client'`) يستورد `PUBLIC_CHANNELS`؛ الإصلاح `cfedb59` يجلب `/api/iptv/public` (يمرّر كل `streamUrl` عبر `protectLiveRows` → `/api/external/<id>/manifest`).
- `/api/iptv/public` بيانات ثابتة مع `s-maxage=3600`، و`/api/external/<id>/…` لا يعيد عنوان المصدر (يبنيه الخادم من `EXTERNAL_CHANNEL_BINDINGS`).
- `pages/[section].tsx` و`pages/index.tsx` يمرّران `getPublicChannels()` كـ props → القيمة المحفوظة في `__NEXT_DATA__` هي `/api/external/<id>/manifest` وليس العنوان الأصلي (فحص شيفرة؛ الفحص الحي للـ HTML عبر المتصفح لم يُنفَّذ بعد).
- لم أفحص source maps: البناء لا يولّدها في مجلد static (لم يظهر أي `.map` في الفحص) — يُستحسن فحصها صراحة في الجولة التالية.

---

## 5. `npm audit` — نتائج الإنتاج (تُطبع الآن في السجل)

`audit-production.json: total=2 low=0 moderate=2 high=0 critical=0`

| الحزمة | الإصدار | المدى المتأثر | المسار | المعرّف | القرار |
|---|---|---|---|---|---|
| `bullmq` | `5.81.5` (`^5.7.0` في `apps/worker-media` dependencies) | `5.66.1 - 6.7.0` | **إنتاج مباشر** (`apps/worker-media/src/worker.ts`) | moderate (fix=true: 6.7.15) | **FIX REQUIRED** — الترقية إلى `bullmq@6.7.15` (قفزة major 5→6) تحتاج موافقتك |
| `semver` | `7.8.5` (يثبّتها `bullmq` بدقة) | `7.0.0 - 7.8.5` | إنتاج، غير مباشر عبر `bullmq` | GHSA-rfgr-cjwv-66j6 (ReDoS) — moderate | **FIX REQUIRED** عبر نفس ترقية `bullmq` (6.7.15 يعتمد `semver@7.8.6`) |

**تقرير الأدوات الكامل (`audit-full.json`) يحتوي أيضاً:** `cross-spawn` **critical** (GHSA-ghv9-86vm-4v8m + عاليتان GHSA-m6qr-m48x-3xhh / GHSA-w3gc-668g-rf8f، المدى `7.0.0 - 7.1.0`) + `eslint`/`glob`/`minimatch`/`jest`/`ts-jest`/`tslint`/`typescript-eslint`/`rimraf`/`@nestjs/cli` (moderate). كلها في شجرة الأدوات (ليست في تقرير الإنتاج) — **DEV-ONLY WITH EVIDENCE** (تقرير `--omit=dev` لا يحتويها).

**الخطة الدنيا المقترحة (بانتظار موافقتك):** ترقية `bullmq` وحدها في `apps/worker-media/package.json` من `^5.7.0` إلى `6.7.15` (وتحديث `package-lock.json`)، ثم إعادة `test:worker` + `worker-smoke` و`npm audit --omit=dev`؛ المخاطر: تغيّر major في واجهة العامل (Queue/Worker) يحتاج مراجعة `worker.ts` وإعادة تشغيل اختبار العامل الحقيقي. لا ترقية جماعية مقترحة.

---

## 6. سطح المكتب — الخيار A مُعتمد ومُنفذ (`cabe30f`)

- التصميم الفعلي: `.cp-global-nav { display: none }` عند `min-width: 960px` (`fixes.css:142`)، و`.app-header-nav { display: flex }` مع **6 روابط** (`/`, `/movies`, `/series`, `/live`, `/favorites`, `/settings`)، ولا مساحة سفلية محجوزة (`padding-bottom: 0`).
- الاختبارات المحدّثة تتحقق عند 960/1280/1440/1920: الشريط مخفي، الهيدر مرئي بالروابط الستة، النقر ينقل فعلاً، التركيز بالكيبورد يصل لكل رابط، لا تغطية للمحتوى ولا overflow، RTL سليم.
- لم يُغيَّر أي CSS ولا أُعيد إظهار الشريط.

---

## 7. Supabase وVercel وTMDB

| البند | الحالة | الدليل |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` في الإنتاج | **P1‑a مفتوح** | `window.CLOUDPLAY_ACCOUNTS.url` حيّاً = `cloud-play-production-bbc542ef.up.railway.app` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` في الإنتاج | **غائب** | نفس الفحص: لا مفتاح (طول 0) |
| مشروع `beeouvaaykszxjhaacjn` | حيّ | الجدولان 200، قراءة مجهولة `[]`، دخول خاطئ 400 |
| `TMDB_API_KEY` | **P1‑b مفتوح** | `/api/tmdb/enrich` → `configured:false` |
| إسناد TMDB | مغلق | النص الرسمي يظهر في بطاقة الفيلم (عربي/إنجليزي) — `90ff4e0` |

---

## 8. الموانع المفتوحة والقرار

| # | البند | النوع | من يغلقه |
|---|---|---|---|
| P1‑a | قيم Supabase في Vercel (الرابط + المفتاح) | بيئة إنتاج | **أنت** (تعديل المتغيرين + Redeploy) |
| P1‑b | `TMDB_API_KEY` | بيئة إنتاج | **أنت** |
| P1‑d | CI أخضر | CI | أنا (إصلاح الاختبارات) |
| P2‑a | `bullmq` + `semver` إنتاج (moderate) | اعتماديات | **موافقتك** على ترقية `bullmq` إلى 6.7.15 |
| P2‑b | `cross-spawn` critical في الأدوات (dev فقط) | اعتماديات أدوات | موافقتك على معالجة dev |

**GO مطلوب له:** CI أخضر كامل (بما فيه مرحلة المتصفح)، إغلاق P1‑a وP1‑b باختبار حسابين حقيقيين وعزل RLS، ومعالجة/قبول الثغرتين الإنتاجيتين بموافقة موثقة. أي P1 مفتوح يعني NO-GO.
