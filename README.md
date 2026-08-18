# 🚂 Railway TCP Proxy Rotator — Cloudflare Worker (v2)

نسخهٔ ۲ ربات چرخش TCP پروکسی — **روی Cloudflare Workers** (به‌جای Railway). کاملاً به **TypeScript**، با **webhook** و **دکمه‌گذاری inline**.

ربات همان فلو گام‌به‌گام نسخهٔ قبل را دارد ولی بدون نیاز به سرور دائمی:

```
/start → /token (توکن Railway) → 🚀 شروع Setup
  → لیست Workspace → انتخاب
  → لیست پروژه      → انتخاب
  → لیست سرویس      → انتخاب
  → حالت چرخش (🎲 رندم / 🔀 دامنه‌های تأیید)
  → اجرای چرخش با پیشرفت زنده
```

---

## ✨ تفاوت با نسخهٔ Railway

| جنبه | v1 (Railway) | v2 (Cloudflare Worker) |
|---|---|---|
| زبان | Python | **TypeScript** |
| اجرا | سرویس همیشگی | **بدون سرور (serverless)** — فقط در مواقع Webhook |
| State | فایل روی volume | **Cloudflare KV** |
| دریافت پیام | Long-polling | **Webhook** |
| محدودیت | — | سقف wall-clock برای چرخش‌های خیلی طولانی |

---

## 🚀 دیپلوی (گام به گام)

### پیش‌نیاز
- اکانت [Cloudflare](https://dash.cloudflare.com/) با Workers
- [Node.js ≥ 18](https://nodejs.org/)
- توکن ربات تلگرام (از [@BotFather](https://t.me/BotFather))

### ۱) نصب وابستگی‌ها
```bash
cd railway-tcp-rotator-worker
npm install
```

### ۲) ساخت KV Namespace
```bash
npx wrangler kv namespace create STATE_KV
```
خروجی یک `id` می‌دهد. آن را در `wrangler.toml` داخل `[[kv_namespaces]]` قرار بده.

### ۳) تنظیم متغیرهای مخفی (Secrets)
```bash
# توکن ربات تلگرام (الزامی)
echo "BOT_TOKEN=توکن_ربات" | npx wrangler secret put BOT_TOKEN

# وایتدلیست کاربر مجاز (توصیه اکید — فقط خودت)
echo "ALLOWED_UID=شناسه_تلگرام_ت" | npx wrangler secret put ALLOWED_UID

# رمزنگاری توکن‌های Railway در KV (توصیه)
echo "STATE_SECRET=یک_رشته_تصادفی" | npx wrangler secret put STATE_SECRET
```

> متغیرهای `ALLOWED_UID` و `STATE_SECRET` را می‌توانی در `wrangler.toml` تحت `[vars]` هم بگذاری،
> ولی برای امنیت بهتر از `wrangler secret` استفاده کن.

### ۴) دیپلوی
```bash
npx wrangler deploy
```
آدرس Worker را می‌گیری (مثل `https://railway-tcp-rotator-worker.<account>.workers.dev`).

### ۵) تنظیم Webhook ربات
آدرس خودت + `/webhook` را روی ربات ست کن:
```bash
curl "https://railway-tcp-rotator-worker.<account>.workers.dev/setup?url=https://railway-tcp-rotator-worker.<account>.workers.dev"
```
یا دستی با Telegram API:
```bash
curl -F "url=https://railway-tcp-rotator-worker.<account>.workers.dev/webhook" \
     "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook"
```

---

## ✅ استفاده
1. ربات را در تلگرام **Start** کن
2. `/token` را بزن و **توکن Railway** را بفرست (Railway → Settings → Tokens)
3. `🚀 شروع Setup` را بزن
4. workspace → پروژه → سرویس → حالت چرخش → اجرا

---

## 📁 ساختار
```
src/
├── index.ts     ورودی Worker (webhook + setup + health) + wiring KV
├── bot.ts        فلو گام‌به‌گام + هندلرهای پیام/دکمه + چرخش
├── railway.ts    کلاینت Railway GraphQL (discovery + proxy + rotate)
├── store.ts      ذخیرهٔ state/توکن روی KV (رمزنگاری‌شدهٔ اختیاری)
└── telegram.ts   هلپر REST تلگرام (send/edit/answer, inline keyboard)
wrangler.toml     کانفیگ Worker
```

---

## ⚠️ محدودیت‌های Workers و راه‌حل‌ها
- **No raw TCP socket** — تست اتصال «رندم» با `fetch` به دامنه تقریب زده می‌شود (نه Socket خام). برای دقت بیشتر منطق `/test` را می‌توان به راه‌حل واقعی‌تر منتقل کرد.
- **سقف زمان اجرا** — چرخش‌های خیلی طولانی ممکن است از وال‌کلاک Worker بگذرند (Free plans محدود). برای کارهای طولانی‌مدت، پلن Workers با حداکثر Wall Time بالاتر، یا معماری job-queue بی‌رابطه پیشنهاد می‌شود.
- **KV eventual-consistency** — بعد از چند عملیات سریع ممکن است کمی تأخیر در خواندن داشته باشد (برای کاربرد شخصی کم‌اهمیت).

## 🧪 تست
```bash
npx tsc --noEmit          # بررسی نوع (نوعاً باید ۰ خطا باشد)
npx wrangler deploy --dry-run --outdir dist   # بررسی bundle
```