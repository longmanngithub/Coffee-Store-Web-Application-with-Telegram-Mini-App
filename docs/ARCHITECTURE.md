# System Architecture — Kampot Coffee & Multi-Merchant SaaS Platform

> Status: **Domain 1 Multi-Tenant SaaS + OPA RBAC + Domain 2 Catalog/Media Upgrade**
> Scale target: Kampot Coffee (55 Phnom Penh pickup branches) plus isolated onboarded merchants across a unified **Telegram Mini App**, **Standalone Web Storefront**, **Telegram Bot**, **Staff & Roles Portal** (`/staff/*`, `/m/:merchantSlug/staff/*`), and **Platform Console** (`/platform/*`).

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Clients["Clients (Shared React 19 + Vite 6 SPA)"]
        TG["Telegram Mini App WebView\n(iOS / Android / Desktop)"]
        WEB["Standalone Browser\n(/ and /m/:merchantSlug/*)"]
        STAFF["Staff & Roles Portal\n(/staff/* and /m/:merchantSlug/staff/*)"]
        PLATFORM["Platform Console\n(/platform/*)"]
    end

    subgraph Edge["Vercel Edge / Static SPA + Serverless Gateway"]
        SPA["Static Vite Bundle +\nEN/KM Localization + Fuse.js"]
        MAP["MapLibre GL JS +\nOpenFreeMap Vector Tiles"]
    end

    subgraph Backend["Fastify 5 Modular Monolith (Node.js 22)"]
        API["REST API + Multi-Tenant Slug Resolver +\nCSRF Origin Check"]
        OPA["OPA RBAC Engine\n(@open-policy-agent/opa-wasm / OPA_URL)\n+ Branch Scope + SaaS Entitlements"]
        AUTH["Auth, MFA & Privacy Module\n(Better Auth + Email OTP + TOTP MFA +\nGuest Sessions + Telegram Linking)"]
        ORD["Catalog, Cart & Order Engine\n(pg_trgm Search + CSV Import/Export +\nServer Cent/KHR Pricing + Slide-to-Pickup)"]
        PAY["Payment & Verification Ledger\n(Stripe Sandbox [simulated_sandbox] +\nCutLuy Evidence + Staff Cash/KHQR Verification)"]
        SSE["OrderRealtimeHub\n(Merchant/Branch-Isolated SSE Streams)"]
        BOT["Telegram Bot & Notification Outbox\n(Editable Single Receipt · Barista Alerts · SMTP)"]
    end

    subgraph External["External Services"]
        STRIPE["Stripe Sandbox API\n(sk_test_ / pk_test_ ONLY)"]
        CUTLUY["CutLuy API\n(Bakong KHQR USD)"]
        TGAPI["Telegram Bot API"]
        OAUTH["Google & Facebook OAuth"]
        SMTP["Gmail SMTP (Nodemailer)"]
    end

    subgraph Data["Supabase / PostgreSQL 16"]
        DB[("PostgreSQL 16\n(RLS-Enabled Multi-Tenant Schema +\nDrizzle Migrations 0000–0008 + pg_trgm)")]
        STORAGE["Supabase Storage + sharp WebP\n(drink-images: drinks/, foods/, banners/)"]
    end

    TG --> SPA
    WEB --> SPA
    STAFF --> SPA
    PLATFORM --> SPA
    SPA --> MAP
    TG -->|"HTTPS + Bearer Session Token"| API
    WEB -->|"HTTPS + HttpOnly Cookies + x-merchant-slug"| API
    STAFF -->|"HTTPS + Better Auth Staff Session"| API
    PLATFORM -->|"HTTPS + Platform Operator Session"| API

    API --> OPA
    API --> AUTH
    API --> ORD
    API --> PAY
    API --> SSE
    ORD --> BOT
    ORD --> SSE
    PAY --> SSE
    PAY --> BOT

    OPA --> DB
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
Preserving ACID transactions inside one Node.js Fastify process and PostgreSQL database guarantees atomic tenant-scoped order creation + snapshot generation, atomic payment verification ledger updates, idempotent cross-platform account merging, and direct merchant/branch-scoped SSE fanout without distributed queue overhead.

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
├── .env.example                         # Environment template (includes optional OPA_URL / OPA_POLICY_PATH)
├── GLOSSARY.md                          # Domain ubiquitous language definitions
├── LICENSE                              # MIT License
├── docs/                                # Architecture, Design System, Deployment, Testing, Audit, Decisions, Legal docs
├── packages/
│   └── shared/                          # Shared Zod schemas, DTO types, rbac.ts, i18n.ts, money.ts, eta.ts, passwordPolicy.ts
├── apps/
│   ├── api/                             # Fastify 5 + TypeScript + Drizzle ORM backend
│   │   └── src/
│   │       ├── config/env.ts            # Zod env validation + Stripe Sandbox, OPA & production secret guards
│   │       ├── db/
│   │       │   ├── schema.ts            # Core storefront, catalog, cart, order, payment & auth Drizzle tables (.enableRLS())
│   │       │   ├── merchantsSchema.ts   # merchants table + KAMPOT_MERCHANT_ID constant
│   │       │   ├── domain1Schema.ts     # Applications, SaaS plans/subscriptions, RBAC roles/memberships, verification ledger, MFA, privacy, audit
│   │       │   ├── migrations/          # SQL migrations 0000 through 0008
│   │       │   ├── backfillDomain1.ts   # Idempotent Kampot Coffee backfill + reconciliation checks
│   │       │   ├── grantPlatformOperator.ts # Explicit CLI grant tool for Platform Operators
│   │       │   ├── drinksCatalog.ts     # 13 categories, 3 promo banners, 160 drink & food items
│   │       │   ├── seed.ts              # Idempotent DB seeder (55 branches, catalog, SaaS plans, staff/admin)
│   │       │   ├── seedImages.ts        # Bulk asset uploader (drinks/, foods/, banners/ -> Supabase or Data URL)
│   │       │   └── client.ts            # pg Pool + Drizzle instance
│   │       ├── lib/
│   │       │   ├── auth.ts              # Better Auth config (Drizzle adapter, admin plugin, OAuth, scrypt)
│   │       │   ├── email.ts             # Nodemailer Gmail SMTP sender (verification, OTP, reset, order status, alerts)
│   │       │   ├── storage.ts           # sharp WebP processing + Supabase Storage CDN uploader + local fallback
│   │       │   ├── pricing.ts           # Authoritative USD cent / KHR pricing & iced-only option enforcement
│   │       │   ├── crypto.ts            # Session tokens & SHA-256 hashing
│   │       │   ├── validation.ts        # Zod body/query & UUID helpers
│   │       │   └── errors.ts            # AppError hierarchy
│   │       ├── middleware/auth.ts       # authenticateCustomer, authenticateStaff, CSRF Origin check
│   │       ├── modules/
│   │       │   ├── access/              # guard.ts, opaEngine.ts, policies/rbac.rego + rbac.wasm + rbacWasmBundle.ts
│   │       │   ├── audit/               # Sensitive platform, merchant, role & verification audit logger
│   │       │   ├── auth/                # routes.ts, domain1Auth.ts (OTP/MFA/sessions/guest), linking.ts, security.ts
│   │       │   ├── cart/                # Merchant-scoped cart CRUD + option validation
│   │       │   ├── catalog/             # queries.ts (pg_trgm search), routes.ts, domain2Routes.ts (CSV, reorder, banners)
│   │       │   ├── entitlements/        # Manual SaaS plan limits, expiry & grace-period enforcement
│   │       │   ├── notifications/       # Localized outbox + delivery status persistence
│   │       │   ├── orders/              # Order creation (KC-1001+), customer history, confirm-pickup, queries
│   │       │   ├── payments/            # routes.ts + verification.ts ledger (Stripe Sandbox, CutLuy evidence, manual Cash/KHQR)
│   │       │   ├── platform/            # Platform Operator merchant onboarding, activation, suspension & subscriptions
│   │       │   ├── privacy/             # Consent tracking, verified export & PII anonymization
│   │       │   ├── realtime/            # OrderRealtimeHub + tenant/branch-scoped SSE routes
│   │       │   ├── staff/               # routes.ts, rbacRoutes.ts, customers.ts (excluding platform owners & staff)
│   │       │   ├── store/               # /api/store, /api/locations, branch settings & exchange rates
│   │       │   ├── telegram/            # initData/widget HMAC verify, bot webhook, editable receipt notifier, setupBot.ts
│   │       │   └── tenancy/             # resolver.ts (/api/m/:merchantSlug/* + x-merchant-slug + Kampot fallback)
│   │       ├── app.ts                   # Fastify composition root (Helmet CSP, CORS, gzip, rate limit, URL rewrite)
│   │       ├── vercel.ts                # Serverless Fastify handler wrapper
│   │       └── server.ts                # Standalone Node.js server + graceful shutdown
│   └── web/                             # React 19 + Vite 6 + TypeScript shared SPA
│       ├── public/assets/               # Brand SVG marks + asset guide
│       └── src/
│           ├── platform/                # ISOLATED platform layer (types, detect, telegram.ts, web.ts, context.tsx)
│           ├── styles/                  # tokens.css, global.css (motion keyframes, reduced-transparency, print CSS)
│           ├── design-system/           # Button, CupTicket, AnimatedSelect, ModalDialog, ReceiptPrinter, PageSkeletons, StatusBadge, SandboxNotice, ToastContext
│           ├── hooks/                   # useInfiniteScroll.tsx
│           ├── lib/                     # apiClient.ts, authClient.ts, i18n.tsx, tenantPath.ts, queryClient.ts, qrcode.ts, imageUpload.ts, stripe.ts, useOrderEvents.ts
│           ├── features/
│           │   ├── auth/                # AuthPage (no Apple sign-in), Domain1AccountPanels (OTP/MFA/sessions/privacy), Forgot/ResetPasswordPage
│           │   ├── menu/                # MenuPage (PromoBanner + Fuse.js bilingual search), DrinkDetailPage (auto-guest Add to Cart)
│           │   ├── cart/                # CartPage (Continue as Guest + tenant links)
│           │   ├── checkout/            # CheckoutPage (CutLuy KHQR + Stripe Sandbox + Cash/External KHQR + KHR conversion)
│           │   ├── orders/              # OrdersPage, OrderDetailPage (tracker, map sheet, SlideToConfirmPickup, ReceiptPrinter)
│           │   ├── map/                 # StoreMapPage (OpenFreeMap + MapLibre GL JS + Nominatim + geo.ts)
│           │   ├── legal/               # LegalPage (/legal/terms, /legal/privacy, /legal/compliance)
│           │   ├── platform/            # PlatformConsolePage (/platform/* merchant onboarding & SaaS subscriptions)
│           │   └── staff/               # StaffDashboardPage, StaffOrdersPage, StaffAvailabilityPage, StaffMenuPage, StaffCatalogTools, StaffUsersPage, StaffRolesPage, StaffSettingsPage
│           ├── layouts/                 # CustomerShell & StaffShell (formatted role badge beside logo)
│           └── router.tsx               # Lazy-loaded routes supporting /m/:merchantSlug/*, /platform/*, and legacy routes
```

**Platform Isolation Rule:**
Only `apps/web/src/platform/telegram.ts` may access `window.Telegram.WebApp`. All UI components consume `PlatformAdapter` via React Context (`usePlatform` / `usePlatformBackButton`) so the standalone website remains completely decoupled from Telegram globals.

---

## 3. PostgreSQL Schema Specification (Migrations `0000`–`0008`, RLS Enabled)

All timestamps use `TIMESTAMPTZ` (UTC). Monetary amounts use integer cents (`USD` cents + converted `KHR` riel snapshots). All domain tables enable PostgreSQL Row-Level Security (`.enableRLS()`) to block unauthorized PostgREST/anon access on Supabase.

### Schema Highlights
1. **Tenancy, Onboarding, SaaS & Exchange Rates (`0006`):**
   - `merchants` (anchored by Kampot Coffee UUID `00000000-0000-4000-8000-000000000001`), `merchant_applications`, `platform_role_assignments` (`platform_super_admin`, `platform_support`), `saas_plans`, `merchant_subscriptions` (manual activation/grace periods), and `merchant_exchange_rates` (`USD` ↔ `KHR`).
   - `store_settings` (`store_settings_merchant_uq`), `pickup_locations` (55 Kampot Coffee branches preserving legacy IDs), `branch_product_overrides`, and `promo_banners` (`subtitle`, `starts_at`, `ends_at`, `translations_json` in `0007`).
2. **OPA RBAC, Memberships & Branch Scoping (`0006`–`0008`):**
   - `merchant_roles` (`role_key`, `name`, `description`, `color`, `is_system`, `permissions_json`) with 5 seeded system roles (`merchant_owner`, `branch_manager`, `cashier`, `barista`, `accountant`) plus custom roles.
   - `merchant_memberships` (nullable `role_id` via migration `0008` so removing a member from a role leaves their active account enabled without assigning permissions) and `membership_branch_scopes` (`all_branches` vs `selected_branches`).
3. **Auth, Linking, MFA & Privacy (`0000`–`0006`):**
   - `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `user_mfa_configs` (TOTP + recovery codes), `email_otp_tokens`, `auth_rate_limits`.
   - `customers` (`is_guest`, `preferred_locale`), `merchant_customers` (merchant-specific preferences and `marketing_consent_status` initialized to `'not_asked'`), `customer_consent_events`, `privacy_requests`, `auth_identities`, `account_link_tokens`, `telegram_login_tokens`, and `sessions`.
4. **Bilingual Catalog (`pg_trgm`), Cart, Orders & Payment Verification Ledger (`0000`–`0007`):**
   - `categories`, `products` (with `pg_trgm` GIN indexes), `option_groups`, `option_values`, `product_option_groups`, `carts`, `cart_items`, `cart_item_options`.
   - `orders` (preserving `pickup_location_id = NULL` on historical rows), `order_items`, `order_item_options`, `payments` (`payment_classification`, `verification_status`), `payment_verifications` ledger, `stripe_webhook_events`, `cutluy_webhook_events`, `order_status_events`, `notification_deliveries`, and `audit_logs`.

---

## 4. Authentication, OPA RBAC & Account Linking

1. **Telegram Mini App (`POST /api/auth/telegram/verify`):**
   - Verifies `window.Telegram.WebApp.initData` via `HMAC-SHA256("WebAppData", TELEGRAM_BOT_TOKEN)`, upserts `customers` + `auth_identities`, and issues an in-memory Bearer token.
2. **Standalone Web, Guest Sessions & Security (`Better Auth` + `domain1Auth.ts`):**
   - Supports Email/Password (10+ chars, lockout, verification, reset), Email OTP, RFC 6238 TOTP MFA + recovery codes, active session listing/revocation, optional Google/Facebook OAuth (**no Sign in with Apple**), and `POST /api/auth/guest` (automatically invoked when an anonymous shopper adds a drink to their bag).
   - **Sign in with Telegram** deep-link flow (`POST /api/auth/telegram/login-request` + poll) and cross-platform link codes (`POST /api/auth/link/code` / `redeem`) merge carts, orders, and verified phones atomically.
3. **Open Policy Agent (OPA) RBAC Engine (`apps/api/src/modules/access/`):**
   - Authoritative permission checks (`requireScopedStaff`, `requirePlatformOperator`) and role/member mutations evaluate [rbac.rego](file:///Users/long/Library/Mobile%20Documents/com~apple~CloudDocs/Developer/Paragon%20IU/Semester%20VII/CS%20491/telegram-bot/apps/api/src/modules/access/policies/rbac.rego) via compiled WASM (`@open-policy-agent/opa-wasm`) or fail-closed HTTP sidecar (`OPA_URL` / `OPA_POLICY_PATH`).
   - Merchant roles cannot inherit `platform.*` permissions, `merchant_owner` resolves full merchant permissions, parent permissions expand declaratively (`PERMISSION_IMPLICATIONS`), and removing a member from a role clears `role_id` (`NULL`) while leaving their account active (`is_active = true`).

---

## 5. Ordering, Payment Verification Ledger & Fulfillment Lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending_payment : Create order from cart\n(calc USD cents + KHR snapshot, sync contact_phone)
    pending_payment --> pending_payment : Payment failed/expired/scanned\n(retry Stripe Sandbox, CutLuy KHQR, or manual Cash/KHQR)
    pending_payment --> paid : Verified Stripe Sandbox webhook (simulated_sandbox)\nor CutLuy payment.completed (provider_evidence_received)\nor Cash/External KHQR selection
    paid --> preparing : Staff starts order (D1 immediate barista queue start)
    preparing --> ready_for_pickup : Staff marks ready (Telegram receipt edit + SMTP email + SSE)
    ready_for_pickup --> completed : Staff completes pickup OR Customer slides to confirm
    paid --> canceled : Staff cancels with required reason
    preparing --> canceled : Staff cancels with required reason
```

- **D1 & D2 Payment Classification & Verification Ledger (`payments/verification.ts`):**
  - **Stripe Sandbox (`simulated_sandbox`):** Drives test order fulfillment in the barista queue while strictly excluded from real revenue KPIs, customer verified spend, manual verification actions, and real-value entitlements (`assertRealVerifiedPaymentForEntitlement`).
  - **CutLuy KHQR, Cash & External KHQR (`real_external`):** CutLuy `payment.completed` marks provider evidence (`provider_evidence_received`), while authorized staff verify or record Cash / External KHQR / CutLuy payments (`staff_verified`, `rejected`, `reversed`) in `payment_verifications`.
- **Single-Receipt Telegram Updates, Barista Alerts & SSE:**
  - `notifyAndPersistOrderReceipt` edits the persisted Telegram receipt (`editMessageText`) on transitions and records outbox deliveries in `notification_deliveries`.
  - `OrderRealtimeHub` enforces origin allowlists, per-principal stream caps (`5`), and tenant + branch scoping across `/api/orders/stream` and `/api/staff/orders/stream`.

---

## 6. Security Controls & Production Operations

- **Security Hardening:** Helmet CSP (`frame-ancestors` `'self'`, `https://web.telegram.org`, `https://*.telegram.org`), CORS + CSRF Origin checks, `pino` redaction, auth rate limiting & lockout, `sharp` EXIF stripping & WebP sanitization (`storage.ts`), `DOMPurify` banner sanitization, and PostgreSQL RLS on all application tables.
- **Performance:** Gzip response compression (Node server), route-level code splitting (`React.lazy`), `Cache-Control: no-store` on `/api/auth/*`, and `pg_trgm` GIN indexes for fast EN/KM menu & branch filtering.
- **CI/CD:** GitHub Actions (`.github/workflows/ci.yml`) runs `pnpm typecheck`, `pnpm build`, and `pnpm test` against PostgreSQL 16 on every push/PR to `main`, gating Vercel production deployments.
