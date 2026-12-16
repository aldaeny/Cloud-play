# Cloud Play — Final Production Acceptance (Release Gate)

**Repository:** `github.com/aldaeny/Cloud-play` · **Branch:** `main`
**Application baseline:** `61e1774` · **HEAD at this report:** `998e74f` · **Production:** https://cloud-play-iraq.vercel.app

**القرار: NO-GO** — CI لم يكتمل أخضر بعد، وP1‑a وP1‑b مفتوحة. ثغرتا الإنتاج (bullmq + semver) أُصلحتا في الكود والـ lock (بانتظار تأكيد التشغيل). لا يُعلن GO بلا أدلة.

---

## 1. شجرة الإصلاحات (SHA قبل → بعد)

| SHA | الملف | نوع | الغرض |
|---|---|---|---|
| `cfedb59` | `apps/web/app/live/[id]/page.tsx` | تطبيق (أمن) | جلب `/api/iptv/public` بدل استيراد `PUBLIC_CHANNELS` في bundle المتصفح |
| `6613f59` | `scripts/install-ci-ffmpeg.sh` | أداة CI | أصل 8.1 الثابت + التحقق من `checksums.sha256` (الوسم المحذوف 404) |
| `da1772d` / `ebdabf9` | `.github/workflows/regression.yml` | CI | طباعة ملخّص audit؛ تقرير الإنتاج آخراً |
| `cabe30f` | `live-layout.mjs`, `browser-smoke.mjs`, `design-system.mjs` | اختبارات (الخيار A) | تصميم سطح المكتب الفعلي: شريط مخفي + هيدر بستة روابط؛ 960/1280/1440/1920 |
| `cedce63` | `browser-smoke.mjs` | اختبار | تسمية «إعدادات المشغّل»، نص «لا توجد قائمة قنوات مرخّصة…»، زر تشغيل واحد |
| `b690017` | `browser-smoke.mjs` | اختبار | انتظار «القناة غير موجودة» |
| `a14cd7c` | `apps/worker-media/package.json`, `tests/bullmq-contract.mjs`, `.github/workflows/lockfile-sync.yml`, `regression.yml` | **اعتماديات + CI** | `bullmq ^5.7.0 → ^6.7.15`، اختبار عقد للحزمتين، workflow لمزامنة الـ lock |
| `4c98785` | `package-lock.json` | lock (بوت) | `apps/worker-media/node_modules/bullmq@6.7.15` + `semver 7.8.6` |
| `d9e7999` (داخل `dc59a4c`) | `apps/web/tests/browser-smoke.mjs` | اختبار | تركيز المشغّل قبل النقر (الشريط يختفي بـ pointer-events:none)، ونقر `.cp-player-center` |
| `998e74f` | `apps/worker-media/tests/bullmq-contract.mjs` | اختبار | حلّ مسار bullmq المُثبّت تحت `apps/worker-media/node_modules` |

لا تغيير تصميم. لا migrations. لا أسرار في أي ملف.

---

## 2. CI — الأدلة بالـ SHA

| التشغيل | SHA | النتيجة |
|---|---|---|
| 49862061146 | `16c3d39` | contract (private-player) — `6183577` |
| 49863877479 | `6183577` | contract (playlist-import ×3) — `9053e77` |
| 49865607810 | `9053e77` | contract (live-router) — `cc14813` |
| 49866348870 | `cc14813` | contract (private-media-session) — `1d985ae` |
| 49867121707 | `1d985ae` | contract (design: لا Chromium) — `f3354bd` |
| 49867790922 | `f3354bd` | **assets check** (تسريب عناوين بثّ) — `cfedb59` |
| 49872454377 | `da1772d` | ffmpeg install 404 — `6613f59` |
| 49873610996 | `6613f59` | `test:browser` 16 PASS / 7 FAIL |
| 49873931021 | `ebdabf9` | `test:browser` 16 PASS / 7 FAIL |
| 49877502173 | `b690017` | `test:browser` **21 PASS / 2 FAIL** |
| — | `dc59a4c` / `998e74f` | application قيد التشغيل (مع bullmq 6.7.15) |

**خطوات ثبت نجاحها (على `ebdabf9`/`b690017`):** العقود (19 حزمة)، tsc ×3، lint ×3، البناء لكل workspaces، فحص الأصول (0 تسريب)، TLS، browser_install (Chromium 145.0.7632.6)، ffmpeg_install (8.1 + SHA‑256)، media_generate، نقل HTTP/HLS/DASH/M3U، عامل الوسائط.

**آخر فشلين في `test:browser` على `b690017` وسببهما:** الشريط السفلي للمشغّل يختفي بعد 3.5 ثانية من التشغيل مع `pointer-events: none` (`player.css:136`)، فالنقر يقع على `<video>` ويعيد Playwright المحاولة. الإصلاح `d9e7999`: تركيز `.cp-player` أولاً (التركيز داخل المشغّل يمنع الإخفاء — سلوك لوحة المفاتيح نفسه) ثم النقر على «إعدادات المشغّل» ونقر `.cp-player-center` للتشغيل بعد الإيقاف. لم يُغيَّر أي CSS.

---

## 3. حماية روابط البث

- `check-protected-media-assets.mjs` يفحص كل `apps/web/.next/static/**/*.js` → **0** من عناوين `public-tv.ts` (نجح على `da1772d` وما بعده).
- `/api/iptv/public` يمرّر كل `streamUrl` عبر `protectLiveRows` → `/api/external/<id>/manifest`، و`/api/external/...` يبنيه الخادم من `EXTERNAL_CHANNEL_BINDINGS`.
- لم يُفحص بعد HTML/source maps حياً؛ الفحص الحالي يغطي JS المبني فقط.

---

## 4. npm audit — ما تم

**قبل:** `audit-production.json: modifying 2 moderate` — `bullmq 5.81.5` (5.66.1–6.7.0، إنتاج مباشر في `apps/worker-media`) و`semver 7.8.5` عبره (GHSA-rfgr-cjwv-66j6).
**الإصلاح:** `a14cd7c` رفع `bullmq` إلى `^6.7.15`؛ بوت `lockfile-sync` حدّث الـ lock إلى `bullmq@6.7.15` + `semver@7.8.6` (`4c98785`). التوافق: `connection`/`concurrency`/`add`/`close`/`on` كلها باقية في أنواع v6.7.15 (فُحصت في `queue-options.ts`، `worker-options.ts`، `redis-options.ts`). `ioredis` مثبّتة صراحة في العامل (peer اختياري في v6).
**حارس regression:** `apps/worker-media/tests/bullmq-contract.mjs` يتحقق من الإصدار المُثبّت ومن `semver` الذي يعتمده ومن وجود `Queue/Worker`؛ يُشغَّل في خطوة العامل.

**الأدوات (dev فقط، `audit-full.json`):** `cross-spawn` critical + عاليتان، و`eslint`/`glob`/`minimatch`/`jest`/`ts-jest`/`tslint`/`typescript-eslint`/`rimraf`/`@nestjs/cli` — لا تظهر في تقرير الإنتاج.

---

## 5. سطح المكتب — الخيار A (`cabe30f`)

الشريط مخفي ≥960px (`fixes.css:142`) والهيدر يحمل 6 روابط؛ الاختبارات تتحقق من ذلك عند 960/1280/1440/1920 مع نقر حقيقي وتركيز بالكيبورد وRTL ولا overflow ولا مساحة محجوزة. القياس الحي (1280): `.cp-global-nav` display none، `.app-header-nav` flex (6 روابط)، `body padding-bottom: 0`.

---

## 6. Supabase / TMDB

| البند | الحالة |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` إنتاج | **P1‑a مفتوح** (`cloud-play-production-bbc542ef.up.railway.app`) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` إنتاج | غائب |
| مشروع `beeouvaaykszxjhaacjn` | حيّ (جداول 200، RLS، رفض دخول خاطئ 400) |
| `TMDB_API_KEY` | **P1‑b مفتوح** (`configured:false`) |
| إسناد TMDB | يظهر (عربي/إنجليزي) — `90ff4e0` |

---

## 7. الموانع والقرار

| # | البند | من يغلقه |
|---|---|---|
| P1‑a | قيم Supabase في Vercel (الرابط + مفتاح publishable) ثم Redeploy | **أنت** |
| P1‑b | `TMDB_API_KEY` في Vercel | **أنت** |
| P1‑c | CI أخضر كامل بما فيه مرحلة المتصفح | أنا |
| P2‑a | bullmq/semver | مُعالج في `a14cd7c` + `4c98785` — بانتظار تأكيد تشغيل CI |
| P2‑b | cross-spawn (dev فقط) | لاحقاً بموافقتك |

**NO-GO حتى:** CI أخضر كامل، اختبار حسابين حقيقيين (تسجيل/دخول/خروج/جلسة/مفضلة/تقدم/عزل/RLS) على الإنتاج بقيم Supabase الصحيحة، وTMDB إن كان داخل النطاق.
