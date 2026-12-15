# samira-server

Samira Traders DMS-এর জন্য **সম্পূর্ণ আলাদা, নতুন ব্যাকএন্ড সার্ভার** — মূল অ্যাপের কোনো ফাইল ছাড়াই স্বয়ংসম্পূর্ণ।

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
npm run db:init             # PostgreSQL স্কিমা তৈরি (psql লাগবে)
npm run dev                 # ডেভেলপমেন্ট (tsx watch)
```

প্রোডাকশন:

```bash
npm run build
npm start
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
