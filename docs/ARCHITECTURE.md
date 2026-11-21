# System Architecture — Kampot Coffee

> Status: **Production-Ready (Multi-Location Specialty Coffee & Bistro Platform)**
> Scale target: 55 Phnom Penh pickup branches operating across a unified **Telegram Mini App**, **Standalone Web Storefront**, **Telegram Bot**, and protected **Staff & Admin Web Portal** (`/staff/*`).

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Clients["Clients (Shared React 19 + Vite 6 SPA)"]
        TG["Telegram Mini App WebView\n(iOS / Android / Desktop)"]
        WEB["Standalone Browser\n(Mobile / Tablet / Desktop)"]
        STAFF["Staff & Admin Portal\n(Web Browser /staff/*)"]
    end

    subgraph Edge["Vercel Edge / Static SPA + Serverless Gateway"]
        SPA["Static Vite Bundle +\nBrand SVG Marks"]
        MAP["MapLibre GL JS +\nOpenFreeMap Vector Tiles"]
    end

    subgraph Backend["Fastify 5 Modular Monolith (Node.js 22)"]
        API["REST API + RBAC + CSRF Origin Check"]
        AUTH["Auth & Linking Module\n(Better Auth + OAuth + Telegram initData +\nDeep-Link Login + Account Linking + Lockout)"]
        ORD["Catalog, Cart & Order Engine\n(160 Items · 55 Branches · Server Cent Pricing · Slide-to-Pickup)"]
        PAY["Dual Payment Engine\n(Stripe Sandbox + CutLuy Bakong KHQR +\nRaw-Body HMAC Webhooks)"]
        SSE["OrderRealtimeHub\n(SSE Streams · Per-Principal Cap = 5)"]
        BOT["Telegram Bot & Email Notifier\n(Editable Single Receipt · Barista Alerts · SMTP)"]
    end

    subgraph External["External Services"]
        STRIPE["Stripe Sandbox API\n(sk_test_ / pk_test_ ONLY)"]
        CUTLUY["CutLuy API\n(Bakong KHQR USD)"]
        TGAPI["Telegram Bot API"]
        OAUTH["Google & Facebook OAuth"]
        SMTP["Gmail SMTP (Nodemailer)"]
    end

    subgraph Data["Supabase / PostgreSQL 16"]
        DB[("PostgreSQL 16\n(28 RLS-Enabled Tables +\nDrizzle SQL Migrations 0000–0005)")]
        STORAGE["Supabase Storage\n(drink-images: drinks/, foods/, banners/)"]
    end

    TG --> SPA
    WEB --> SPA
    STAFF --> SPA
    SPA --> MAP
    TG -->|"HTTPS + Bearer Session Token"| API
    WEB -->|"HTTPS + HttpOnly Session Cookies"| API
    STAFF -->|"HTTPS + Better Auth Staff Session"| API

    API --> AUTH
    API --> ORD
    API --> PAY
    API --> SSE
    ORD --> BOT
    ORD --> SSE
    PAY --> SSE
    PAY --> BOT

    AUTH --> DB
    AUTH <--> OAUTH
    AUTH --> SMTP
    ORD --> DB
    ORD --> STORAGE
    PAY --> DB
    PAY <-->|"PaymentIntents (Test Mode)"| STRIPE
    PAY <-->|"Bakong KHQR Payments"| CUTLUY
    STRIPE -->|"Signed Webhooks"| PAY
    CUTLUY -->|"HMAC-SHA256 Webhooks"| PAY
    BOT -->|"Editable Receipt DMs & Alerts"| TGAPI
    BOT -->|"HTML Order & Alert Emails"| SMTP
    TGAPI -->|"Bot Commands & Contact Share"| API
```

**Why a Modular Monolith + Single PostgreSQL Instance:**
A regional 55-branch coffee pickup brand benefits enormously from ACID transactions inside one Node.js Fastify process and PostgreSQL database: atomic order creation + phone sync + snapshot generation, atomic payment webhook deduplication + cart clearing, atomic cross-platform account merging, and direct in-process fanout to `OrderRealtimeHub` SSE streams without distributed queue overhead.

---

## 2. Monorepo & Module Organization

```text
telegram-bot/
├── api/
│   └── index.mjs                        # Vercel serverless adapter (bodyParser: false for raw webhooks)
├── .github/workflows/
│   └── ci.yml                           # GitHub Actions CI (typecheck, build, Postgres test) -> Vercel CD
├── package.json                         # pnpm workspace scripts (dev, build, typecheck, test, db:*, telegram:setup)
├── pnpm-workspace.yaml
├── docker-compose.yml                   # Local PostgreSQL 16 (+ coffee_test DB init)
├── vercel.json                          # Vercel static build, security headers, API/SPA rewrites
├── .env.example                         # Environment template (never real secrets)
├── LICENSE                              # MIT License
├── docs/                                # Architecture, Design System, Deployment, Testing, Audit, Decisions, Legal docs
├── packages/
│   └── shared/                          # Shared Zod schemas, enums, DTO types, money/cents, eta.ts, passwordPolicy.ts
├── apps/
│   ├── api/                             # Fastify 5 + TypeScript + Drizzle ORM backend
│   │   └── src/
│   │       ├── config/env.ts            # Zod env validation + Stripe Sandbox & production secret guards
│   │       ├── db/
│   │       │   ├── schema.ts            # 28 Drizzle tables (all .enableRLS()) + order_number_seq
│   │       │   ├── migrations/          # SQL migrations 0000 through 0005
│   │       │   ├── drinksCatalog.ts     # 13 categories, 3 promo banners, 160 drink & food items
│   │       │   ├── seed.ts              # Idempotent DB seeder (55 branches, catalog, staff/admin)
│   │       │   ├── seedImages.ts        # Bulk asset uploader (drinks/, foods/, banners/ -> Supabase or Data URL)
│   │       │   └── client.ts            # pg Pool + Drizzle instance
│   │       ├── lib/
│   │       │   ├── auth.ts              # Better Auth config (Drizzle adapter, admin plugin, OAuth, scrypt)
│   │       │   ├── email.ts             # Nodemailer Gmail SMTP sender (verification, reset, order status, issue alerts)
│   │       │   ├── storage.ts           # Supabase Storage CDN uploader + local Data URL fallback
│   │       │   ├── pricing.ts           # Authoritative USD cent pricing & iced-only option enforcement
│   │       │   ├── crypto.ts            # Session tokens & SHA-256 hashing
│   │       │   ├── validation.ts        # Zod body/query & UUID helpers
│   │       │   └── errors.ts            # AppError hierarchy
│   │       ├── middleware/auth.ts       # authenticateCustomer (Bearer / Better Auth / tg_web_sid), authenticateStaff, requireAdmin, CSRF Origin check
│   │       ├── modules/
│   │       │   ├── auth/                # routes.ts, linking.ts (deep-link login, link codes, contact sync), security.ts (lockout & rate limit)
│   │       │   ├── store/               # /api/store, /api/locations, Admin store/branch updates
│   │       │   ├── catalog/             # /api/menu, Admin category/option-group/option-value/product CRUD, Staff availability toggles
│   │       │   ├── cart/                # Server-persisted cart CRUD + option validation
│   │       │   ├── orders/              # Order creation (KC-1001+), customer history, confirm-pickup, queries
│   │       │   ├── payments/            # Stripe Sandbox PaymentIntents + CutLuy Bakong KHQR + raw-body HMAC webhooks
│   │       │   ├── staff/               # Pickup queue transitions, Barista Issue Alerts, Staff & Admin user/customer directory
│   │       │   ├── realtime/            # OrderRealtimeHub + SSE routes (/api/orders/stream, /api/staff/orders/stream)
│   │       │   └── telegram/            # initData/widget HMAC verify, bot webhook (/start, /menu, /orders, /status, /phone, /locations, /hours, /help), editable single-receipt notifier, setupBot.ts
│   │       ├── app.ts                   # Fastify composition root (Helmet CSP, CORS, gzip compression, rate limit, error handler)
│   │       ├── vercel.ts                # Serverless Fastify handler wrapper
│   │       └── server.ts                # Standalone Node.js server + graceful shutdown
│   └── web/                             # React 19 + Vite 6 + TypeScript shared SPA
│       ├── public/assets/               # Brand SVG marks + asset guide
│       └── src/
│           ├── platform/                # ISOLATED platform layer (types, detect, telegram.ts, web.ts, context.tsx)
│           ├── styles/                  # tokens.css, global.css (motion keyframes, reduced-transparency, print media CSS)
│           ├── design-system/           # Button, CupTicket, AnimatedSelect, ModalDialog, ReceiptPrinter, PageSkeletons, StatusBadge, SandboxNotice, ToastContext
│           ├── hooks/                   # useInfiniteScroll.tsx
│           ├── lib/                     # apiClient.ts, authClient.ts, queryClient.ts, qrcode.ts (ISO 18004 SVG), imageUpload.ts, stripe.ts, useOrderEvents.ts
│           ├── features/
│           │   ├── auth/                # AuthPage (Apple Account UI + linking + Telegram deep-link login), Forgot/ResetPasswordPage, PasswordStrengthMeter
│           │   ├── menu/                # MenuPage (PromoBanner + 13 categories), DrinkDetailPage (modular configurator)
│           │   ├── cart/                # CartPage
│           │   ├── checkout/            # CheckoutPage (CutLuy KHQR + Stripe Sandbox + pickup phone & branch picker)
│           │   ├── orders/              # OrdersPage, OrderDetailPage (Foodpanda-style tracker, OrderStatusArtwork, OrderPickupMap, SlideToConfirmPickup, ReceiptPrinter)
│           │   ├── map/                 # StoreMapPage (OpenFreeMap + MapLibre GL JS + Nominatim search + geo.ts Haversine ETA)
│           │   ├── legal/               # LegalPage (/legal/terms Terms of Service, /legal/privacy, /legal/compliance)
│           │   └── staff/               # StaffDashboardPage, StaffOrdersPage (contact chips + Alert modal), StaffAvailabilityPage, StaffMenuPage (OptionCatalogEditor + ImageUploadField), StaffUsersPage, StaffSettingsPage
│           ├── layouts/                 # CustomerShell (concentric mobile dock + desktop footer) & StaffShell
│           └── router.tsx               # Lazy-loaded routes + ScrollToTop + skeleton fallbacks
```

**Platform Isolation Rule:**
Only `apps/web/src/platform/telegram.ts` may access `window.Telegram.WebApp`. All UI components consume `PlatformAdapter` via React Context (`usePlatform` / `usePlatformBackButton`) so the standalone website remains completely decoupled from Telegram globals.

---

## 3. PostgreSQL Schema Specification (28 Tables + Sequence)

All timestamps use `TIMESTAMPTZ` (UTC). All monetary amounts use integer USD cents (`CHECK >= 0`, or `> 0` on payments) with `currency CHAR(3) NOT NULL DEFAULT 'USD'`. Every table in `apps/api/src/db/schema.ts` calls `.enableRLS()` so direct unauthenticated Supabase PostgREST/anon access is blocked by default.

```mermaid
erDiagram
    store_settings ||--o{ pickup_locations : operates
    promo_banners {
        uuid id PK
        text slug UK
        text image_path
        text theme
        text action_type
        text action_target
    }

    auth_users ||--o{ auth_sessions : holds
    auth_users ||--o{ auth_accounts : links
    auth_users ||--o| customers : backs
    customers ||--o{ auth_identities : has
    customers ||--o{ account_link_tokens : initiates
    customers ||--o{ telegram_login_tokens : approves
    customers ||--o| carts : owns
    customers ||--o{ orders : places
    customers ||--o{ sessions : holds
    staff_users ||--o{ sessions : holds

    categories ||--o{ products : contains
    products ||--o{ product_option_groups : enables
    option_groups ||--o{ option_values : defines
    option_groups ||--o{ product_option_groups : linked_to

    carts ||--o{ cart_items : contains
    cart_items ||--o{ cart_item_options : selects
    products ||--o{ cart_items : referenced_by
    option_values ||--o{ cart_item_options : selected_value

    pickup_locations ||--o{ orders : fulfills
    orders ||--o{ order_items : snapshots
    order_items ||--o{ order_item_options : snapshots
    orders ||--o{ payments : tracks
    orders ||--o{ order_status_events : audits

    stripe_webhook_events {
        text stripe_event_id PK
        text event_type
        timestamptz processed_at
    }
    cutluy_webhook_events {
        uuid id PK
        text cutluy_payment_id
        text event_type
        text event_id
        timestamptz processed_at
    }
```

### Schema Highlights (Migrations `0000`–`0005`)
1. **Store, Branches & Merchandising:**
   - `store_settings` (singleton `id = 1`, Kampot Coffee master open/closed, tagline, hours, currency)
   - `pickup_locations` (55 Phnom Penh branches with `slug`, `district`, `address`, `pickup_instructions`, `operating_hours_text`, `latitude`, `longitude`, `is_open`, `is_default`, `sort_order`)
   - `promo_banners` (`slug`, `image_path`, `alt`, `cta_label`, `cta_aria_label`, `theme` `'espresso' | 'cream'`, `action_type` `'category' | 'link'`, `action_target`)
2. **Better Auth & Customer/Staff Identities:**
   - `auth_users` (`role` `'customer' | 'staff' | 'admin'`, `email_verified`, `phone`, `banned`, `ban_reason`), `auth_sessions`, `auth_accounts`, `auth_verifications`
   - `customers` (`id`, nullable `better_auth_user_id` FK, `display_name`, `phone`)
   - `auth_identities` (`provider` `'email_password' | 'telegram'`, `provider_user_id`, `telegram_username`, `allows_write_to_pm`)
   - `account_link_tokens` (SHA-256 `code_hash`, `initiator_customer_id`, `initiator_platform` `'web' | 'telegram'`, `expires_at`, `consumed_at`)
   - `telegram_login_tokens` (SHA-256 `token_hash`, `customer_id`, `expires_at`, `approved_at`, `consumed_at`)
   - `sessions` (opaque SHA-256 `token_hash` for Telegram Mini App Bearer sessions and `coffee_tg_web_sid` web Telegram sessions; legacy `staff_users` table retained for schema continuity while live Staff/Admin accounts authenticate via `auth_users`)
3. **Modular Menu & Cart:**
   - `categories` (13 categories), `products` (160 drinks & bistro foods, `temperature_mode`, `is_available`, `is_archived`), `option_groups` (8 groups: `temperature`, `size`, `milk`, `sweetness`, `ice_level`, `addon`, `warming`, `food_addons`), `option_values`, `product_option_groups`
   - `carts`, `cart_items` (`quantity BETWEEN 1 AND 20`, `special_instructions` up to 200 chars), `cart_item_options`
4. **Orders, Dual Payments & Audit Trail:**
   - `order_number_seq` starting at `1001`, formatted `KC-1001`+
   - `orders` (`status` in `'pending_payment' | 'paid' | 'preparing' | 'ready_for_pickup' | 'completed' | 'canceled'`, `contact_phone`, `pickup_location_id` + location name/address snapshots, `telegram_chat_id`, `telegram_message_id`)
   - `order_items`, `order_item_options` (immutable price & label snapshots)
   - `payments` (`provider` `'stripe' | 'cutluy'`, `stripe_payment_intent_id`, `cutluy_payment_id`, `checkout_url`, `qr_string`, `idempotency_key`, `status` `'created' | 'requires_action' | 'processing' | 'scanned' | 'succeeded' | 'failed' | 'expired' | 'canceled'`)
   - `stripe_webhook_events`, `cutluy_webhook_events` (`UNIQUE (cutluy_payment_id, event_type)`), `order_status_events` (`actor_type` in `'customer' | 'staff' | 'stripe_webhook' | 'cutluy_webhook' | 'system'`)

---

## 4. Authentication & Account Linking Sequences

1. **Telegram Mini App (`POST /api/auth/telegram/verify`):**
   - Verifies `window.Telegram.WebApp.initData` via `HMAC-SHA256("WebAppData", TELEGRAM_BOT_TOKEN)`, checks `auth_date` freshness (`TELEGRAM_INIT_DATA_MAX_AGE_SECONDS`), upserts `customers` + `auth_identities`, stores a `SHA-256` session in `sessions` (`platform = 'telegram'`), and returns `{ sessionToken, customer }` held strictly in JS memory (`Authorization: Bearer <token>`).
2. **Standalone Web & Staff/Admin (Better Auth):**
   - Customers register/login via Better Auth (`/api/auth/*`) with `passwordPolicy.ts` (10–128 chars, 3/4 character classes, weak password & email-substring checks), per-IP/email 5-attempt lockout & rate limiting (`security.ts`), Gmail SMTP verification/reset links, or Google/Facebook OAuth.
   - Staff & Admins sign in via Better Auth and are authorized by `authenticateStaff` / `requireAdmin` checking `role IN ('staff', 'admin')` and `!banned`.
   - Mutating routes always bypass Better Auth's cookie cache (`disableCookieCache: true`) and enforce `assertAllowedOrigin`.
3. **Web "Continue with Telegram" Deep-Link Flow:**
   - Web calls `POST /api/auth/telegram/login-request` (receives `loginToken`, `deepLinkUrl`, and sets an `HttpOnly` `coffee_tg_login_nonce` cookie).
   - User taps **Approve Sign-In** inside `@<bot>` (`callback_data: tg_login_approve:<token>`).
   - Browser polls `POST /api/auth/telegram/login-poll`, validates the nonce cookie, receives an `HttpOnly` `coffee_tg_web_sid` cookie (`platform = 'web'`), and updates `allowsWriteToPm = true`.
4. **Cross-Platform Account Linking (`linking.ts`):**
   - Web or Telegram generates a 10-minute link code (`POST /api/auth/link/code`) returning both a display code and `t.me/<bot>?start=link_<code>` deep link.
   - Redeeming on the counterpart platform (`POST /api/auth/link/redeem` or via bot `/start link_<code>`) merges carts, orders, and `phone` inside a single DB transaction (`unlinkTelegram` supported via `POST /api/auth/unlink/telegram`).

---

## 5. Ordering, Dual Payments & Live Fulfillment Lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending_payment : Create order from cart\n(verify store & branch open, sync contact_phone, calc USD cents)
    pending_payment --> pending_payment : Payment failed/expired/scanned\n(retry Stripe PI, CutLuy QR, or switch to Stripe fallback)
    pending_payment --> paid : Verified Stripe (payment_intent.succeeded)\nor CutLuy (payment.completed) webhook\n(idempotent TX + clear cart + SSE + receipt DM/email)
    pending_payment --> canceled : Customer cancels unpaid order\n(POST /api/orders/:id/cancel-unpaid)
    paid --> preparing : Staff starts order\n(PATCH /api/staff/orders/:id/status)
    preparing --> ready_for_pickup : Staff marks ready\n(edit Telegram receipt + SMTP email + SSE)
    ready_for_pickup --> completed : Staff completes pickup OR\nCustomer slides to confirm (POST /api/orders/:id/confirm-pickup)
    paid --> canceled : Staff cancels with required reason
    preparing --> canceled : Staff cancels with required reason
```

- **Dual Payment Verification:**
  - **Stripe Sandbox:** Startup fails fast unless `STRIPE_SECRET_KEY.startsWith('sk_test_')` and `STRIPE_WEBHOOK_SECRET.startsWith('whsec_')`.
  - **CutLuy KHQR:** When `CUTLUY_API_KEY` + `CUTLUY_WEBHOOK_SECRET` are configured, `POST /api/orders/:orderId/cutluy-payment` obtains a KHQR string & checkout URL. `payment.scanned` updates payment status without fulfilling the order; only `payment.completed` with timing-safe `X-CutLuy-Signature` HMAC verification marks the order `paid`. If CutLuy returns `402` quota exceeded or `503` unconfigured, checkout cleanly falls back to Stripe Sandbox.
- **Single-Receipt Telegram Updates & Barista Issue Alerts:**
  - `notifyAndPersistOrderReceipt` stores `telegram_chat_id` and `telegram_message_id` on `orders`, editing that same message in place (`editMessageText`) on every subsequent status change (`paid` → `preparing` → `ready_for_pickup` → `completed` / `canceled`).
  - `POST /api/staff/orders/:orderId/alert` records a `Barista Alert: ...` entry in `order_status_events` and dispatches notifications across Telegram DM, email, and SSE.
- **SSE Live Streams (`OrderRealtimeHub`):**
  - `/api/orders/stream` and `/api/staff/orders/stream` enforce `FRONTEND_ORIGIN` allowlists before hijacking the response, enforce `MAX_SSE_STREAMS_PER_PRINCIPAL = 5`, and emit heartbeats every 25 seconds.

---

## 6. Security Controls & Production Operations

- **Security Hardening:** Helmet CSP restricting `frame-ancestors` to `'self'`, `https://web.telegram.org`, `https://*.telegram.org`; strict `FRONTEND_ORIGINS` CORS + `Origin`/`Referer` CSRF verification on browser mutations; `pino` log redaction (`authorization`, `cookie`, passwords, tokens, `initData`); `12`-column/JSON error envelopes; per-route auth rate limiting & login lockout; HTTPS-only image validation in `storage.ts`; and PostgreSQL RLS on all 28 tables.
- **Performance:** Gzip response compression (non-Vercel Node server for payloads `>= 2048` bytes), `Cache-Control: public, max-age=15, stale-while-revalidate=60` on public catalog/store endpoints, `Cache-Control: no-store` on `/api/auth/*`, route-level code splitting (`React.lazy`) paired with layout-matched `PageSkeletons`.
- **CI/CD:** GitHub Actions (`.github/workflows/ci.yml`) runs `pnpm typecheck`, `pnpm build`, and `pnpm test` against PostgreSQL 16 on every push/PR to `main`, gating Vercel production deployments (`vercel build --prod && vercel deploy --prebuilt --prod`).
