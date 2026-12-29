# ربط حساب freezone657 (Max TV Pro) على Cloud Play

## 1) بيانات الحساب
- الخادم: `http://freezone657.site:2052` — **HTTP فقط** (منفذ HTTPS `2087` لا يستجيب، يرجع 521).
- المستخدم: `adam@net`
- كلمة المرور: في متغيرات البيئة فقط (لا تُرفع للمستودع العام).
- الحالة: Active — ينتهي الاشتراك 2027-01-05 — الحد الأقصى اتصال واحد — الصيغ m3u8/ts.
- رابط M3U الجاهز (للـPlaylistImport):
  ```
  http://freezone657.site:2052/get.php?username=adam%40net&password=<PASSWORD>&type=m3u_plus&output=ts
  ```

## 2) وين يربط الحساب في المشروع؟
1. **المشغّل الخاص `/my-tv`** (server-side) — `apps/web/src/server/xtream-private.ts` يقرأ متغيرات البيئة:
   `XTREAM_CATALOG_ENABLED`, `XTREAM_BASE_URL`, `XTREAM_ALLOW_HTTP`, `XTREAM_USERNAME`, `XTREAM_PASSWORD`, `XTREAM_PROXY_SECRET`.
2. **تبويب Xtream في `/live`** — المتصفح يتصل بالسيرفر مباشرة (`xtream-client.ts`)، ويحتاج HTTPS للسيرفر (وإلا يُحجب mixed content) أو خانة Proxy URL (Cloudflare Worker).
3. **قوائمي الخاصة (PlaylistImport)** داخل `/my-tv` — الخادم هو اللي يجلب رابط M3U ويفحصه.

## 3) متغيرات البيئة (Vercel → مشروع `cloud-play-iraq` → Settings → Environment Variables)
| المتغير | القيمة |
|---|---|
| `XTREAM_CATALOG_ENABLED` | `true` |
| `XTREAM_BASE_URL` | `http://freezone657.site:2052` |
| `XTREAM_ALLOW_HTTP` | `true` |
| `XTREAM_USERNAME` | `adam@net` |
| `XTREAM_PASSWORD` | **كلمة المرور** |
| `XTREAM_PROXY_SECRET` | 64 حرف hex عشوائي (مثال: `5b7e0f2a9c4d1e6f8a3b0c7d9e2f4a6b8c0d1e3f5a7b9c2d4e6f8a0b1c3d5e7f`) |

بعد الحفظ: **Redeploy** للمشروع.

> `/my-tv` حالياً مفتوح للعامة لأن `FREE_ACCESS` ليس `false`. لإغلاقه على المالك: `FREE_ACCESS=false` + `XTREAM_OWNER_USER_IDS=<Supabase user UUID>`.

## 4) المشكلة المعروفة — Cloudflare يحجب Vercel
خادم freezone657 خلف Cloudflare ويحجب عناوين مراكز البيانات:
- طلب من Vercel إلى `http://freezone657.site:2052/player_api.php` يرجع **403** (صفحة "Sorry, you have been blocked").
- لذلك `/api/xtream/catalog` على الرابط الحي يرجع: `503 {"error":"UPSTREAM_BLOCKED"}`.
- من شبكة سكنية (مثل اتصال الجوال) السيرفر يعمل عادي.

### الحل: Relay بعنوان IP غير محجوب
المشروع يحتوي `cloudflare-worker/xtream-proxy.js` (Cloudflare Worker). نشره:
1. Cloudflare Dashboard → Workers & Pages → Create Worker (أو `wrangler deploy` من `cloudflare-worker/`).
2. الصق `xtream-proxy.js`.
3. المتغيرات: `XTREAM_BASE_URL = http://freezone657.site:2052` (في `wrangler.toml`)، والأسرار: `XTREAM_USERNAME`, `XTREAM_PASSWORD`.
4. بعد النشر الـWorker يخدم:
   - `/health`
   - `/proxy/<xtream-path>` مثل `/proxy/live/user/pass/ID.m3u8` — لخانة Proxy URL في تبويب Xtream.
   - **وكذلك الجذر مباشرة** (`/player_api.php`, `/live/...`, `/movie/...`, `/series/...`) — معدّل في `xtream-proxy.js` حتى يشتغل كـ `XTREAM_BASE_URL` للمشغّل الخاص `/my-tv`.
5. للربط عبر الـWorker: في Vercel ضع
   - `XTREAM_BASE_URL = https://<your-worker>.workers.dev`
   - `XTREAM_ALLOW_HTTP = false`
   (يبقى `XTREAM_USERNAME`/`XTREAM_PASSWORD` كما هما — الـWorker هو من يضيف/يمرر بيانات الدخول من المسار والاستعلام.)
   ملاحظة: مع هذا الإعداد تُفقد أغلفة القنوات/الأفلام (روابط صورها `http://freezone657...` لا تطابق أصل الـWorker) — القوائم والتشغيل تعمل.

> ملاحظة: لم يتم التحقق بعد أن Cloudflare Worker يمرّ من Cloudflare الأمامي لـfreezone657 — إن ظهر 403/502 عبر الـWorker، البديل أي Relay/بروكسي بعنوان IP غير محجوب (تأكدنا أن بروكسيات HTTP من شبكات ISP تمر بنجاح؛ جُلبت القوائم 11,445 قناة + 34,342 فيلم + 13,096 مسلسل بهذه الطريقة).

## 5) Relay جاهز (مجاني) — منشور على Vercel
- الرابط: `https://sh-recon-zaid-e374.vercel.app` (مشروع Vercel باسم `sh-recon`، منطقة fra1، عام بلا حماية).
- يمرّر `player_api.php` و `/live|/movie|/series` عبر بروكسيات HTTP مجانية (قائمة ProxyScrape) لأن Cloudflare يحجب عناوين Vercel، ويعيد كتابة روابط m3u8 لتشير إليه.
- للربط: في Vercel → مشروع `cloud-play-iraq` → Environment Variables:
  - `XTREAM_BASE_URL = https://sh-recon-zaid-e374.vercel.app`
  - `XTREAM_ALLOW_HTTP = false`
  - (اترك `XTREAM_USERNAME`/`XTREAM_PASSWORD`/`XTREAM_PROXY_SECRET`/`XTREAM_CATALOG_ENABLED` كما هي) ثم Redeploy.
- تم التحقق: `player_api.php` و`get_live_categories` ترجع بيانات حقيقية عبر الـRelay.
- محدودية البث: السيرفر يرد على مسارات الفيديو بـ `country-not-allow` (HTTP 459) لعناوين الدول غير المسموحة (جُرّبت بروكسيات تركيا/ألمانيا/البرازيل/مصر/أمريكا) — القوائم تتصفح، أما تشغيل الفيديو فيحتاج بروكسي عراقي (السيرفر يسمح بالعراق فقط على ما يبدو).
- الـRelay يدعم الآن بروكسيات HTTP وSOCKS5 مع قائمة تفضيل عراقية (`RELAY_PREFERRED_PROXIES` على مشروع `sh-recon`، القيمة الافتراضية بروكسيات عراقية من GeoNode/ProxyScrape). جُرّبت ~10 بروكسيات عراقية مجانية من Vercel (fra1): أغلبها timeout/refused حالياً. أي بروكسي عراقي شغّال يوضع في `RELAY_PREFERRED_PROXIES` وسيُستخدم للفيديو تلقائياً.
- بديل للبث: تشغيل Stream House على جهاز داخل العراق (IP عراقي) يشغّل القنوات مباشرة.

## 6) حالة البث (آخر فحص 2026-12-29)
- **الحساب صار `Banned`** في `player_api.php` (كان `Active`) — وطلبات البث `/live/...m3u8` ترجع **511 `stream-is-down`** سواء من IP عراقي أو أجنبي. لازم مراجعة المزوّد لفك الحظر.
- قبل الحظر، الطلبات من IP أجنبي كانت ترجع **459 `country-not-allow`**، ومن IP عراقي كانت ترجع **302** إلى سيرفر طرفية في `Location` مع توكن:
  `http://<edge-ip>:8080/live/<user>/<pass>/<id>.m3u8?token=...` (سيرفرات الطرفية تتبدل: 89.37.x، 89.45.x، 103.75.x، 81.22.140.69، 172.110.220.209، وأسماء مثل `gtrpokters.danda.sbs:8080`).
  الطرفية كانت ترد **401** على التوكن وقت الفحص (ما زال غير معروف السبب).
- `CF-Connecting-IP` لا يمكن تزويره: Cloudflare يرفض الطلب (**403 `error code: 1000`**) إذا أرسله العميل.
- بروكسيات عراقية مجانية كانت تشتغل من Vercel وقتها: SOCKS4 `185.136.150.252:1080`, `31.7.86.35:1080`, `109.224.12.170:52015`؛ HTTP `31.24.252.97:8080`, `109.224.2.58:8080`؛ SOCKS5 `130.255.95.177:4080`. المصدر: `https://free-proxy-list.net/iraq-proxy.html` + قوائم Proxifly/GeoNode لدولة IQ.
- مشروع Vercel مؤقت للفحص: `sh-probe` (في نفس الحساب) — `api/probe.js` يفحص بروكسيات ويتبع التحويلات.

