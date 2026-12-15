# SAMIRA_DMS-Vibe- (samira-server)

Samira Traders DMS-এর জন্য **সম্পূর্ণ স্বয়ংসম্পূর্ণ নতুন ব্যাকএন্ড সার্ভার** — মূল ওয়েব অ্যাপের রিপোজিটরি থেকে সম্পূর্ণ আলাদা এই রিপোজিটরিতে রাখা হয়েছে, তাই মূল অ্যাপে কোনো প্রভাব নেই।

Firebase-এর বদলে ব্যবহৃত হয়েছে **Express REST API + PostgreSQL + JWT অথেনটিকেশন** — SQL ডাটাবেস (Supabase/Neon-এর ফ্রি টিয়ারসহ যেকোনো Postgres-এ চলে), ব্যবহারে সহজ, খরচে সাশ্রয়ী, এবং ফায়ারবেসের vendor lock-in নেই।

## ফিচার (মূল `server.ts` থেকে নতুনভাবে পোর্ট করা)

| বিভাগ | এন্ডপয়েন্ট |
| --- | --- |
| Health | `GET /api/health` (ডাটাবেস স্ট্যাটাসসহ) |
| Auth (Firebase Auth-এর বিকল্প) | `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me` |
| ডাটা CRUD (Firestore-এর বিকল্প) | `GET/POST/PUT/DELETE /api/:collection[/:id]` |
| AI Forecast | `POST /api/ai/forecast` |
| AI Business Insights (বাংলা) | `POST /api/ai/insights` |
| AI OCR (ইনভয়েস/চালান) | `POST /api/ai/ocr` |
| Enterprise ডকুমেন্ট ডাউনলোড | `GET /api/downloads/<doc>.<docx|pdf|zip>` |
| Client error logging | `POST /api/log-error` |

সমর্থিত কালেকশন: `products`, `sales`, `collections`, `transactions`, `stock-movements`, `delivery-routes`, `expenses`, `damage-inventory`, `categories`, `activity-logs`, `licenses`, `subscriptions`।

## সেটআপ

```bash
cd samira-server
cp .env.example .env        # .env পূরণ করুন
npm install
npm run db:init             # PostgreSQL স্কিমা তৈরি
npm run dev                 # ডেভেলপমেন্ট (tsx watch)
```

প্রোডাকশন:

```bash
npm run build
npm start
```

## ধাপে ধাপে ডেপ্লয় (কোডিং জানা লাগবে না)

### অপশন ১ — ডকার দিয়ে নিজের সার্ভারে (সবচেয়ে সহজ)

সার্ভারে Docker ইনস্টল থাকলে:

```bash
cd samira-server
docker compose up --build -d
```

এতে PostgreSQL + সার্ভার একসাথে চালু হবে, স্কিমা নিজে থেকেই তৈরি হবে। অ্যাপ পাবেন `http://<সার্ভার-আইপি>:3001`-এ।

### অপশন ২ — Supabase (ফ্রি) + Render/Railway (ফ্রি টিয়ার)

1. [supabase.com](https://supabase.com)-এ ফ্রি অ্যাকাউন্ট খুলে একটি প্রজেক্ট তৈরি করুন।
2. প্রজেক্টের **Database > Connection String** থেকে URI কপি করুন — এটিই `DATABASE_URL`।
3. [render.com](https://render.com)-এ **New Web Service** দিন, এই GitHub রিপোজিটরি (`samiratraders1-sys/SAMIRA_DMS_-Vibe-`) যুক্ত করুন:
   - Build Command: `npm install && npm run build`
   - Start Command: `node dist/initDb.js && node dist/index.js`
   - Environment Variables: `.env.example`-এর সব ভেরিয়েবল (DATABASE_URL = Supabase URI, JWT_SECRET = অন্তত ৩২ অক্ষরের এলোমেলো লেখা)।
5. ডেপ্লয় শেষে Render-এর দেওয়া URL-ই আপনার নতুন সার্ভার।

### নিরাপত্তা চেকলিস্ট (ডেপ্লয়ের আগে অবশ্যই)

- [ ] `JWT_SECRET` অন্তত ৩২ অক্ষরের এলোমেলো মান (প্রোডাকশনে এটি না দিলে সার্ভার চালুই হবে না)
- [ ] `CORS_ORIGINS`-এ `*` না রেখে আপনার অ্যাপের ডোমেইন (যেমন `https://samiratraders1-sys.github.io`)
- [ ] `BOOTSTRAP_ADMIN_EMAILS`-এ শুধু আপনার ইমেইল
- [ ] `.env` ফাইল কখনো GitHub-এ কমিট করবেন না (`.gitignore` এটি আটকে রাখে)

## টেস্ট ও যাচাই

```bash
npm run typecheck   # টাইপ যাচাই
npm test            # ১৮টি অটোমেটেড টেস্ট (auth, HTTP, নিরাপত্তা)
```

## পরিবেশ ভেরিয়েবল

| ভেরিয়েবল | বর্ণনা |
| --- | --- |
| `PORT` | সার্ভার পোর্ট (ডিফল্ট 3001) |
| `DATABASE_URL` | PostgreSQL কানেকশন স্ট্রিং |
| `JWT_SECRET` | টোকেন সাইনিং সিক্রেট (অবশ্যই পরিবর্তন করুন) |
| `JWT_EXPIRES_IN` | টোকেন মেয়াদ (ডিফল্ট 12h) |
| `GEMINI_API_KEY` | AI ফিচারের জন্য |
| `BOOTSTRAP_ADMIN_EMAILS` | কমা-সেপারেটেড ইমেইল — এদের স্বয়ংক্রিয়ভাবে `admin` রোল দেওয়া হবে |
| `CORS_ORIGINS` | কমা-সেপারেটেড allowed origin, বা `*` |

## অথেনটিকেশন

- রেজিস্ট্রেশন/লগইনের পর `Authorization: Bearer <token>` হেডার পাঠান।
- রোল: `admin`, `manager`, `sr` — `admin`/`manager` লিখতে পারে, `sr` শুধু পড়তে পারে।
- `licenses` ও `subscriptions` লেখা শুধু `admin`-এর জন্য।
- Firestore থেকে সরাসরি কালেকশন ইমপোর্ট করতে চাইলে প্রতিটি ডকুমেন্টের Firestore ID ব্যবহার করে `POST /api/<collection>`-এ `data` ফিল্ড ছাড়া বাকি কনটেন্ট পাঠান — ডকুমেন্ট শেপ অপরিবর্তিত থাকে (JSONB-তে সংরক্ষিত)।

## নোট

- এই সার্ভার মূল অ্যাপের `server.ts`-কে প্রতিস্থাপন করে না; এটি পাশে নতুন একটি সার্ভার হিসেবে চলে।
- `npm run typecheck` দিয়ে টাইপ যাচাই করা যায়।
