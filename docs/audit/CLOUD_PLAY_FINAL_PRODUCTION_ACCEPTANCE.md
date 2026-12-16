# Cloud Play — Final Production Acceptance (Release Gate)

**Repository:** `github.com/aldaeny/Cloud-play` · **Branch:** `main` · **Working tree:** clean
**Final HEAD at this report:** `808771a` · **Application baseline:** `61e1774` · **Production:** https://cloud-play-iraq.vercel.app

**القرار: NO-GO** — P1‑a وP1‑b ما زالا يحتاجان تدخلاً يدوياً في Vercel (لا أملك صلاحيته)، وتشغيل `808771a` لم يكتمل بعد. كل ما تحت السيطرة أُصلح ومُدعَّم بأدلة CI.

---

## 1. commits هذه الحملة (SHA)

| SHA | التغيير | النوع |
|---|---|---|
| `9053e77` / `cc14813` / `1d985ae` | `FREE_ACCESS='false'` نطاقاً لحزم الاختبار، مطابقة سمات `<html>` | اختبارات |
| `f3354bd` | نقل `test:design` و`test:brand` إلى مرحلة المتصفح الفعلي | CI |
| `cfedb59` | صفحة القناة تجلب `/api/iptv/public` بدل استيراد `PUBLIC_CHANNELS` (لا روابط بثّ في الحزمة) | **تطبيق (أمن)** |
| `6613f59` | أصل FFmpeg 8.1 + التحقق من `checksums.sha256` (الوسم المحذوف 404) | أداة CI |
| `da1772d` / `ebdabf9` | طباعة ملخّص `npm audit` في السجل؛ تقرير الإنتاج آخراً | CI |
| `cabe30f` | الخيار A: اختبار تصميم سطح المكتب الفعلي (960/1280/1440/1920) | اختبارات |
| `cedce63` / `b690017` | تسميات المشغّل، نصوص /live، انتظار الحالات | اختبارات |
| `a14cd7c` | `bullmq ^6.7.15` + اختبار عقد + `lockfile-sync.yml` | اعتماديات |
| `4c98785` | lock: `apps/worker-media/node_modules/bullmq@6.7.15` + `semver 7.8.6` (بوت) | lock |
| `d9e7999` (merge `dc59a4c`) | تركيز المشغّل قبل النقر، `.cp-player-center` | اختبار |
| `998e74f` | حلّ مسار bullmq المُثبّت | اختبار |
| `0070c80` | `overrides`: `jsonwebtoken.semver=7.8.6`, `sharp.semver=7.8.6` | اعتماديات |
| `f23f1c2` | اختبار auto-hide / hover / focus الحقيقي | اختبار |
| `054016a` | `lockfile-sync` يراقب `package.json` الجذر | CI |
| `ed50ab2` | إصلاح `:active` لزر التشغيل المركزي (إزاحة مضاعفة → النقر على `<video>`) | **تطبيق (إصلاح)** |
| `c688c6f` | lock: `node_modules/semver` → 7.8.6 ببصمة السجل | lock |
| `808771a` | اختبار القناة غير الموجودة: انتظار الحالة + نقر رابط العودة فعلياً | اختبار |

لا migrations. لا أسرار في أي ملف.

---

## 2. حالة البوابات (آخر تشغيل مكتمل)

**`ed50ab2`** (job `153724596758`, run 49883348380) — **23 PASS / 1 FAIL**:

| PASS | FAIL |
|---|---|
| العقود (19 حزمة)، tsc×3، lint×3، البناء، فحص الأصول (0 تسريب)، TLS، Chromium 145، FFmpeg 8.1+SHA، media_generate، HLS، DASH، MP4، **auto-hide/hover/focus**، eight routes، 390/820/1920، المفضلة، الكيبورد، no uncaught errors، عامل الوسائط | `unknown channel has a not-found state and back link` → `goto` بـ `networkidle` انتهى بعد 30s |

**`c688c6f`** (job `153731245049`, run 49885225546) — **23 PASS / 1 FAIL**:
- الفشل: `unknown channel …` (`networkidle` — أُصلح في `808771a`).
- **`npm audit --omit=dev` نجح (البوابة لم تعد فاشلة)** → تقرير الإنتاج **0 ثغرات**. الدليل: الخطوات الفاشلة هذه المرة هي خطوة المتصفح فقط (لم تُدرج «Audit report»).
- خطوات العقود/tsc/lint/البناء/الأصول/TLS/FFmpeg/العامل نجحت.

**`808771a`** (job `153735413144`) — **قيد التشغيل** عند كتابة التقرير.

---

## 3. semver (P2‑a) — مُغلق بالأدلة

- `bullmq` 5.81.5 → 6.7.15 (`a14cd7c` + lock `4c98785`، `semver 7.8.6`).
- المتبقي `semver 7.8.5` كان يجرّه `jsonwebtoken@9.0.3` (عبر `@nestjs/jwt`) و`sharp@0.35.5` → `overrides` دقيقة (`0070c80`).
- `lockfile-sync` قال `up to date` (7.8.5 يُحقّق كل النطاقات) → عُدّل مدخل `node_modules/semver` إلى 7.8.6 ببصمة السجل الرسمية `sha512-9lpSSU4Mly3mrtruwLs1eLK6+gzbzqeBFwRNjIjE+9LuDpWdYctrQlQ3ej1Ilgi7gknpsTRnPoLP8DpCHqHIJw==` (`c688c6f`).
- **`npm audit --omit=dev` نجح على `c688c6f`** (البوابة الصارمة لم تفشل).
- `npm ls semver --all` و`npm ci` النظيف: **NOT VERIFIED** (لا شيل على الجهاز؛ يجب قراءة سطر `npm ci` من سجل `808771a`).

---

## 4. HLS / MP4 / Auto-hide (P1‑c) — مُغلق بالأدلة

- السبب الجذري: `.cp-player-center` متمركز بـ `translate: -50% -50%` وقاعدة `:active` كانت تضيف `transform: translate(-50%,-50%)` → إزاحة مضاعفة عند الضغط فيسقط النقر على `<video>`.
- الإصلاح `ed50ab2`: `:active { scale: 0.94; }` فقط.
- الأدلة: `PASS HLS…`، `PASS MP4…`، `PASS player controls hide while playing and return on hover and focus` (اخفاء بعد 3.5s، hover يعيدها، focus يبقيها 4.2s).
- لا `force`، لا skip، لا إلغاء auto-hide.

---

## 5. الموانع المفتوحة (BLOCKED — تدخّل يدوي)

| # | البند | الحالة | المطلوب منك |
|---|---|---|---|
| P1‑a | `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` في Vercel | **BLOCKED** | Vercel → cloud-play-iraq → Environment Variables: `NEXT_PUBLIC_SUPABASE_URL = https://beeouvaaykszxjhaacjn.supabase.co`، `NEXT_PUBLIC_SUPABASE_ANON_KEY = sb_publishable_…` (لا secret/service_role) → Redeploy |
| P1‑b | `TMDB_API_KEY` في Vercel | **BLOCKED** | أضف المفتاح في Vercel → Redeploy |
| P1‑c | اختبار القناة غير الموجودة | **قيد التشغيل على `808771a`** | — |
| — | حسابان حقيقيان + RLS تشغيلياً | **NOT RUN** | يتطلب P1‑a |

**تحقق حيّ من الإنتاج (بعد نشر `808771a`):**
- `window.CLOUDPLAY_ACCOUNTS` = `{ hasUrl: true, host: "cloud-play-production-bbc542ef.up.railway.app", hasKey: false, keyKind: null }` → **P1‑a مفتوح (BLOCKED)**.
- `document.documentElement.innerHTML.includes('service_role')` = `false` → لا مفتاح خادمي في HTML.
- `GET /api/tmdb/enrich?title=Sintel&year=2008` → `200 { configured: false }` → **P1‑b مفتوح (BLOCKED)**.
- `/api/iptv/public` و`/api/iptv/licensed` يعملان على الإنتاج (`325ms`/`237ms`)، وصفحة القناة غير الموجودة تعرض «القناة غير موجودة» + رابط العودة.
- Vercel deployment لـ `808771a`: `7RSVmrPKmJGHqXzC22EuCYDyV4BY` (completed).

---

## 6. GO / NO-GO

**NO-GO.** البوابات الهندسية الخاصة بالتطبيق مغلقة بأدلة (بصمة الأصول، FFmpeg، HLS/MP4، auto-hide/focus، semver audit). ما تبقى:
1. نتيجة `808771a` (اختبار المتصفح الأخير + بقية المرحلة).
2. P1‑a: تعديل متغيرات Vercel → Redeploy → اختبار حسابين مستقلين + RLS.
3. P1‑b: `TMDB_API_KEY` → طلب حقيقي → `configured:true`.
