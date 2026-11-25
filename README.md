# Kampot Coffee — Multi-Merchant SaaS Platform, Telegram Mini App & Staff Portal

A full-stack specialty coffee & artisan bistro ordering, pickup, 55-branch delivery & OwnTracks logistics, inventory, loyalty, staff operations, reporting & intelligence, and multi-tenant SaaS platform anchored by **Kampot Coffee** (Phnom Penh, Kingdom of Cambodia) built as a TypeScript monorepo. A single React SPA adapts seamlessly between **Telegram Mini App** (iOS, Android, Desktop) and **Standalone Web**, backed by a **Fastify 5** modular monolith, **PostgreSQL 16 (Drizzle ORM)** with Row-Level Security (`0000_unified_baseline.sql`), **Redis 7 / Valkey** shared rate-limit/lockout/replay-guard store and a durable PostgreSQL notification outbox worker (`FOR UPDATE SKIP LOCKED`), **Open Policy Agent (OPA WASM / Rego)** coarse + fine-grained RBAC, **Better Auth**, dual payment gateways (**CutLuy Bakong KHQR** + **Stripe Sandbox**) plus staff-verified Cash/External QR with canonical cross-path settlements & atomic refund claims, **FEFO lot + persisted FIFO costing inventory**, **points/stamps & prepaid Drink Passes**, **branch scheduling, PIN/QR floor kiosks, external payroll exports, versioned SOP checklists & maintenance lockouts**, **55-branch delivery quoting, dispatcher queue, OwnTracks HTTP live tracking & single-use PIN handoff**, **server-side reporting, reconciliation, FIFO cost coverage & comparable-weekday forecasting**, **Server-Sent Events (SSE)** live order & branch availability updates, **Supabase Storage** (`sharp` WebP pipeline + private evidence storage), **Telegram Bot commands**, and **Gmail SMTP** transactional emails.

---

## Features

### Customer Storefront (Telegram Mini App & Standalone Web)

- **Multi-Merchant Tenant Routing & Legacy Compatibility:** Supports isolated merchant storefronts under `/m/:merchantSlug/*` and `/m/:merchantSlug/staff/*`, Platform Operator console under `/platform/*`, and preserves Kampot Coffee's legacy unprefixed routes (`/` through `/staff/*`).
- **Cambodia-First Localization & Dual Currency (`en` / `kh`, `USD` / `KHR`):** Built-in English and Khmer UI translations with backward-compatible locale normalization (`kh`, accepting legacy `km` inputs), localized fallback (`locale -> en -> kh -> base`), explicit USD-to-KHR exchange rates, rounded KHR totals, and dual-currency thermal/receipt snapshots.
- **Adaptive Platform Layer:** Isolated `PlatformAdapter` abstracts Telegram WebView (`initData` HMAC-SHA256 silent auth, native `BackButton`, `colorScheme` sync, safe-area & fullscreen insets, haptic feedback, `requestWriteAccess`, `requestContact`) from standard web browsers (`HttpOnly` cookies and in-page navigation).
- **160-Item Menu, Bilingual Fuzzy Search & Configurator:** 13 categories with `pg_trgm` GIN PostgreSQL search and `Fuse.js` client-side matching across English and Khmer names, dynamic option groups (`Temperature`, `Cup Size`, `Milk`, `Sweetness`, `Ice Level`, `Add-Ons`, `Warming`, `Spreads & Condiments`), iced-only option enforcement, barista notes (`200` chars), and live **Barista Cup Ticket** cent calculation.
- **Promotional Banner Carousel:** PostgreSQL-backed banner carousel (`PromoBanner`) with editorial themes, start/end schedule windows, `DOMPurify` HTML/text sanitization, and direct category/product actions.
- **55 Phnom Penh Pickup Locations & OpenFreeMap:** Interactive WebGL vector maps (`/map` and Order Detail map sheet) powered by **MapLibre GL JS + OpenFreeMap** and Nominatim geocoding, GPS nearest-open-branch detection (Haversine distance), travel/prep ETA estimates, and a branch picker modal.
- **Unified Auth, Guest Checkout, MFA, Privacy & Linking:**
  - **Seamless Guest Checkout:** Anonymous web shoppers automatically receive an isolated merchant-scoped guest session on Add to Cart (or via **Continue as Guest**) without disrupting checkout state.
  - **Better Auth (Web):** Email & password (`PasswordStrengthMeter`, 10+ char policy, 5-attempt lockout), Email OTP, RFC 6238 TOTP MFA + recovery codes, active session revocation, email verification, password reset via Gmail SMTP, and optional Google/Facebook OAuth (**Sign in with Apple excluded**).
  - **Sign in with Telegram & Cross-Platform Linking:** Deep-link browser sign-in (`t.me/<bot>?start=login_<token>`), 10-minute link codes merging carts/orders/phones, verified phone sync, and privacy controls (marketing consent tracking, JSON export, PII anonymization preserving accounting totals).
- **Dual Payment Gateways + Staff Verification Ledger:**
  - **Stripe Sandbox (`simulated_sandbox`):** Embedded Stripe Payment Element with strict fail-fast test-mode guards (`sk_test_` / `pk_test_` / `whsec_`) playable through the barista queue while excluded from real revenue KPIs, customer lifetime spend, and real-value entitlements.
  - **CutLuy Bakong KHQR & Manual Cash / External KHQR:** CutLuy `payment.completed` attaches cryptographic provider evidence (`provider_evidence_received`) while Cash and External KHQR payments are verified and recorded by authorized staff in `payment_verifications`.
- **Live Order Tracker, Thermal Receipt Printer & Bot Updates:** Real-time SSE updates (`/api/orders/stream`), Foodpanda-style status ring (`OrderStatusArtwork`), pull-down pickup map sheet, animated `ReceiptPrinter`, customer **Slide to Confirm Pickup**, single-message editable Telegram receipts, and 8 bot commands (`/start`, `/menu`, `/orders`, `/status`, `/phone`, `/locations`, `/hours`, `/help`).

### Staff, RBAC & Platform Console (`/staff/*` & `/platform/*`)

- **Open Policy Agent (OPA) RBAC Engine & Roles Console (`/staff/roles`):** Powered by compiled Rego (`rbac.rego` → `rbac.wasm`) or optional external `OPA_URL` sidecar with 51 catalog permissions split cleanly into **coarse module access** (`requireCoarseAccess`) and **fine-grained actions** (`requireFinePermission` + `assertBranchAccess` in `guard.ts`), immutable system roles (`merchant_owner`, `branch_manager`, `cashier`, `barista`, `accountant`) plus customizable business roles, indented parent→child permission hierarchy (`buildMerchantPermissionTree()`), `All` / `Modules` / `Actions` filters, confirmation dialogs, and nullable `role_id` unassignment.
- **Platform Console (`/platform/*`):** Platform Operator workflows (`platform_super_admin`, `platform_support`) for reviewing merchant onboarding applications, managing business activation/suspension, and assigning manual SaaS plans/subscriptions without automatic billing.
- **Executive Dashboard, Reporting & Intelligence (`/staff/dashboard`, `/staff/reports`) & Live Operations (`/staff/orders`, `/staff/kds`, `/staff/pos`, `/staff/availability`, `/staff/inventory`):** Server-side branch-scoped KPIs (`/api/staff/reports/*`) in `Asia/Phnom_Penh` ICT with strict calendar-date validation, equivalent-period comparisons, single-counted order & drink-pass settlement/refund reconciliation, Stripe Sandbox isolation across financial and operational KPIs, verified FIFO cost-coverage margin telemetry, loyalty/pass ledger units, explainable comparable-weekday demand forecasts, DB-paginated PII-redacted record drilldowns, formula-safe CSV exports (`reports.csv.exported`), effective-permission UI alignment, station-routed KDS, counter POS & cash registers, live recipe-based makeable servings on FEFO branch stockrooms, and `X-Equipment-Telemetry-Token` device telemetry with manual overrides.
- **Loyalty, Drink Passes & Reconciliation (`/rewards`, `/staff/loyalty`, `/staff/pos`):** Cross-platform Web & Telegram points/stamps/voucher balances, prepaid Drink Passes locking customer-accepted `termsSnapshot`, cash/external QR verification backed by PostgreSQL canonical `payment_settlements` & atomic `pass_refund_claims`, open-register drawer tracking, and reconciliation separating Drink Sales from Prepaid Pass Collections & Refunds.
- **Staff & Daily Operations (`/staff/operations`, `/staff/kiosk`):** Branch scheduling (`Asia/Phnom_Penh` ICT overnight support, leave/overlap guards, swaps), dedicated paired branch PIN/QR attendance kiosks isolated from portal management routes, external-payroll-only timesheet exports with per-revision claim tracking and replacement revisions, verified real tip pool reconciliation, training certifications & confidential manager evaluations, versioned SOP checklists with recurring due/missed alerts & private branch-authorized evidence storage, and 4-tier equipment maintenance lockouts (`maintenance_restriction > manual_override > stale > telemetry`).
- **Modular Catalog & Media Tools (`/staff/menu`):** Full CRUD for categories/products/modifiers/recipes, `sharp` WebP server image optimization, `PapaParse` bilingual CSV export/import, `@dnd-kit` drag-and-drop catalog reordering, and scheduled promo banner management.
- **Customer & Staff Directories (`/staff/users`, `/staff/settings`):** Customer directory excluding platform operators and merchant staff memberships, store/branch editor, exchange rate settings, CutLuy status, bot sync, and staff account management.

---

## Tech Stack

| Layer                          | Technologies                                                                                                                                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend (`apps/web`)**      | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, TanStack Query 5, Radix UI, Stripe Elements (`@stripe/react-stripe-js`), MapLibre GL JS + OpenFreeMap, Better Auth client, Fuse.js, PapaParse, `@dnd-kit`, DOMPurify, Lucide Icons   |
| **Backend (`apps/api`)**       | Fastify 5, TypeScript, Drizzle ORM, PostgreSQL 16 (`pg` + `pg_trgm`), Redis 7 / Valkey (`ioredis`), `@open-policy-agent/opa-wasm` + Rego, Better Auth, Stripe Node SDK, CutLuy KHQR HTTP client & HMAC verifier, `sharp`, Nodemailer (Gmail SMTP), Zod, Helmet, CORS, Rate Limit |
| **Shared (`packages/shared`)** | Shared Zod schemas, API DTO types, OPA RBAC coarse/fine permission catalog/tree/implications (`rbac.ts`), EN/KH i18n (`i18n.ts`), integer money/KHR conversion (`money.ts`), password policy (`passwordPolicy.ts`), ETA estimators (`eta.ts`) |
| **Storage & Hosting**          | Supabase PostgreSQL (RLS-protected multi-tenant schema) & Supabase Storage (`drink-images` bucket), Vercel (`vercel.json` + serverless `api/index.mjs`), GitHub Actions CI/CD                                                                      |
| **Testing**                    | Vitest, Testing Library (`jsdom`), Fastify `inject()` against real PostgreSQL (`coffee_test`), Playwright E2E                                                                                                                                      |

---

## Monorepo Structure

```text
telegram-bot/
├── api/
│   └── index.mjs                  # Vercel serverless entrypoint (bodyParser disabled for raw webhooks)
├── .github/workflows/
│   └── ci.yml                     # CI (typecheck, build, Postgres tests) gating Vercel production CD
├── apps/
│   ├── api/                       # Fastify 5 REST API, SSE hub, OPA RBAC, Drizzle schema, migrations & seeders
│   │   ├── src/
│   │   │   ├── config/            # Zod env validation + Stripe Sandbox, Redis & OPA config guards
│   │   │   ├── db/                # schemas (core, platformTenancy, catalogRecipes, operationsPos, inventoryProcurement, loyaltyPasses, staffOps, deliveryLogistics), unified migration 0000_unified_baseline.sql, seeders & seedDemoData
│   │   │   ├── lib/               # Better Auth setup, Redis/Memory rateLimitStore, email (SMTP), Supabase Storage + sharp WebP + private evidence storage, pricing & availability calc, crypto, errors
│   │   │   ├── middleware/        # Customer/Staff auth, CORS/Origin CSRF checks
│   │   │   └── modules/           # access (OPA), audit, auth, cart, catalog, delivery, entitlements, favorites, inventory, loyalty, media, notifications (outbox + worker), ops, orders, payments, platform, privacy, realtime, reporting, staff, staffOps, store, storefront, telegram, tenancy
│   │   │   └── worker.ts          # Bounded PostgreSQL notification outbox worker entrypoint
│   │   ├── src/scripts/           # expireUnpaidOrders.ts, rehearseDeliveryLoad.ts & rehearseProductionConcurrency.ts CLIs
│   │   └── test/                  # Unit & real PostgreSQL integration tests
│   └── web/                       # Shared React + Vite SPA (Telegram Mini App + Web + Staff + Platform Console)
│       ├── public/assets/         # Brand SVG logos and static asset drop-in guide
│       ├── src/
│       │   ├── platform/          # Isolated Telegram WebApp vs. Web adapter
│       │   ├── styles/            # Tokens & global CSS
│       │   ├── design-system/     # Pill primitives, DateTimeField, AnimatedSelect, MediaPlaceholders, ReactiveSkeleton, PageSkeletons, InfiniteScrollList, MotionPrimitives, ReceiptPrinter, CupTicket, ModalDialog
│       │   ├── features/          # auth, cart, checkout, favorites, legal (EN/KH), loyalty, map, menu, orders, staff
│       │   ├── hooks/             # useInfiniteScroll
│       │   ├── lib/               # apiClient, authClient, i18n, tenantPath, qrcode, imageUpload, stripe, useOrderEvents, inventorySync
│       │   └── layouts/           # Adaptive CustomerShell & StaffShell
│       ├── test/                  # Frontend unit & component tests
│       └── e2e/                   # Playwright full-stack E2E tests
├── packages/
│   └── shared/                    # Shared Zod schemas, types, RBAC tree, i18n, password policy, ETA math, servings, receipts & money helpers
├── docker/
│   └── init-test-db.sql           # Auto-creates `coffee_test` database alongside `coffee_dev`
├── docs/                          # Architecture, Design System, Deployment, Testing, Audit, Decisions & Legal docs
├── GLOSSARY.md                    # Ubiquitous domain terminology (Platform, Merchant, Membership, Verification)
├── LICENSE                        # MIT License
├── docker-compose.yml             # Local PostgreSQL 16 container
├── vercel.json                    # Vercel build, security headers & API/SPA rewrites
└── .env.example                   # Complete environment variable template
```

---

## Getting Started

### Prerequisites

- **Node.js** `>= 22.14`
- **pnpm** `10+` (`12+` used in CI)
- **Docker** (for local PostgreSQL 16)
- _(Optional)_ **Stripe CLI** for local webhook forwarding, and **`cloudflared`** or **`ngrok`** for testing inside live Telegram clients.

### Local Setup

```bash
# 1. Start PostgreSQL 16 (provisions coffee_dev and coffee_test databases)
docker compose up -d --wait

# 2. Create your local environment file
cp .env.example .env

# 3. Install dependencies
pnpm install

# 4. Run database migrations and seed 55 branches, 13 categories, 160 items, 3 banners & staff accounts
pnpm db:migrate
pnpm db:seed

# 5. Start API (http://localhost:3001) and Web SPA (http://localhost:5173) concurrently
pnpm dev
```

### Default Seeded Accounts

Configured via `.env` (change before deploying):

- **Admin (Owner):** `admin@coffee.local` / `change-me-admin-123`
- **Staff (Barista):** `barista@coffee.local` / `change-me-barista-123`
- **Multi-Role Demo Staff (`KampotStaff123!`, seeded outside `test`):** `owner.demo@kampotcoffee.kh`, `manager.bkk1@kampotcoffee.kh`, `dispatch.pp@kampotcoffee.kh`, `driver.bkk1@kampotcoffee.kh`, `cashier.bkk1@kampotcoffee.kh`, `barista.tk@kampotcoffee.kh`, `finance@kampotcoffee.kh`
- **Demo Customers (`KampotUser123!`):** `dara@kampotcoffee.kh`, `sophea@kampotcoffee.kh`
- **Staff Portal:** `http://localhost:5173/staff/login`

---

## Environment Variables

See [`.env.example`](.env.example) for the complete template.

| Variable                                                                 | Scope      | Description                                                                                                                                    |
| ------------------------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT` / `NODE_ENV`                                                      | API        | Server port (default `3001`) and environment (`development`, `test`, `production`).                                                            |
| `DATABASE_URL`                                                           | API        | PostgreSQL connection string (local Docker or Supabase Transaction/Session Pooler).                                                            |
| `TEST_DATABASE_URL`                                                      | Test       | PostgreSQL connection string for integration tests (`coffee_test`).                                                                            |
| `REDIS_URL` / `REDIS_KEY_PREFIX`                                         | API        | Shared Redis / Valkey URL (**required in production**, local Docker `redis://localhost:6379`) and SHA-256 key prefix (`kampot:rl` default) for shared rate limits, auth lockouts, and replay guards. |
| `FRONTEND_ORIGIN`                                                        | API        | Comma-separated allowed CORS/Origin values (Vercel URLs auto-appended in `env.ts`).                                                            |
| `COOKIE_SECURE`                                                          | API        | `false` for local HTTP; `true` for HTTPS deployments (auto-enabled in `production`).                                                           |
| `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL`                                 | API        | `>=32` char secret (**required in production**) and canonical app origin (omit URL on Vercel previews).                                        |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`                              | API        | Optional Google OAuth credentials (auto-enables **Continue with Google** on `/auth`).                                                          |
| `FACEBOOK_CLIENT_ID` / `FACEBOOK_CLIENT_SECRET`                          | API        | Optional Facebook OAuth credentials (auto-enables **Continue with Facebook** on `/auth`).                                                      |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM`     | API        | Optional Gmail SMTP credentials for verification, password-reset, order receipt & barista alert emails (logs links to console when unset).     |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`                            | API        | **Must start with `sk_test_`** and **`whsec_`** (API refuses to boot with live Stripe keys).                                                   |
| `CUTLUY_API_KEY` / `CUTLUY_WEBHOOK_SECRET` / `CUTLUY_BASE_URL`           | API        | Optional CutLuy Bakong KHQR credentials (`CUTLUY_BASE_URL` defaults to `https://cutluy.com`).                                                  |
| `TELEGRAM_BOT_TOKEN`                                                     | API        | Secret bot token from `@BotFather` (server-side only).                                                                                         |
| `TELEGRAM_WEBHOOK_SECRET`                                                | API        | Secret header token for `POST /api/webhooks/telegram` (**min 16 chars required in production**).                                               |
| `TELEGRAM_WEBHOOK_URL` / `TELEGRAM_BOT_USERNAME`                         | API        | Optional webhook override URL and bot username (without `@`) for `t.me/<bot>?start=...` deep links.                                            |
| `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS`                                     | API        | Max age for Telegram `initData` replay protection (default `900`).                                                                             |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | API / Seed | Optional Supabase Storage config (uploads `drinks/`, `foods/`, `banners/` as WebP to `drink-images` bucket; falls back locally when unset).    |
| `SUPABASE_PRIVATE_EVIDENCE_BUCKET`                                       | API        | Optional dedicated **non-public** bucket for private checklist evidence (falls back to PostgreSQL `db_private` when unset; never reuses catalog bucket). |
| `ACTIVE_MERCHANT_SLUG`                                                   | API        | Single-business deployment lock (`kampot-coffee` default).                                                                                     |
| `EQUIPMENT_TELEMETRY_SECRET`                                             | API        | Optional shared secret for `X-Equipment-Telemetry-Token` device telemetry webhook auth.                                                        |
| `CRON_SECRET`                                                            | API        | Bearer / `x-cron-secret` token protecting `/api/internal/cron/expire-unpaid-orders`, `/api/internal/cron/staff-ops-checklists`, `/api/internal/cron/cleanup-delivery-locations`, and `/api/internal/cron/process-notifications`. |
| `NOTIFICATION_WORKER_CONCURRENCY` / `NOTIFICATION_WORKER_BATCH_SIZE` / `NOTIFICATION_WORKER_LEASE_SECONDS` / `NOTIFICATION_WORKER_POLL_INTERVAL_MS` / `NOTIFICATION_WORKER_MAX_ATTEMPTS` | Worker | Bounded PostgreSQL notification outbox worker tuning (default concurrency `4`, batch `25`, lease `60s`, poll `2000ms`, max attempts `6`). |
| `ALLOW_SYNTHETIC_TAX_RULES`                                              | API        | Staging synthetic tax toggle (defaults `true` in dev/test, `false` in `production`).                                                           |
| `ALLOW_STAGING_LOYALTY_RULES`                                            | API        | Staging loyalty & drink-pass promotion toggle (defaults `true` in dev/test, `false` in `production`).                                          |
| `ALLOW_STAGING_STAFF_OPS_RULES`                                          | API        | Staging staff operations & payroll fixture toggle (defaults `true` in dev/test, `false` in `production`).                                      |
| `OPA_URL` / `OPA_POLICY_PATH`                                            | API        | Optional external OPA HTTP sidecar endpoint and policy path (`/v1/data/coffee/rbac` default); uses compiled in-process `rbac.wasm` when unset. |
| `SEED_ADMIN_*` / `SEED_STAFF_*`                                          | Seed       | Initial Owner and Barista credentials.                                                                                                         |
| `VITE_API_BASE_URL`                                                      | Web        | Leave empty for Vite proxy / same-origin rewrites, or set full API origin.                                                                     |
| `VITE_STRIPE_PUBLISHABLE_KEY`                                            | Web        | **Must start with `pk_test_`** (frontend blocks live keys).                                                                                    |

---

## Scripts & Testing

| Command                                             | Description                                                                                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                          | Run `@coffee/api` and `@coffee/web` concurrently                                                                                            |
| `pnpm dev:api`                                      | Run Fastify API with hot reload (`tsx watch`)                                                                                               |
| `pnpm dev:web`                                      | Run Vite dev server                                                                                                                         |
| `pnpm --filter @coffee/api worker`                  | Run the standalone bounded PostgreSQL notification outbox worker (`src/worker.ts`)                                                          |
| `pnpm build`                                        | Build `@coffee/shared`, `@coffee/api` (`server.js`, `vercel.js`, `worker.js`), and `@coffee/web`                                            |
| `pnpm typecheck`                                    | Run TypeScript typechecking across all workspace packages                                                                                   |
| `pnpm test`                                         | Run backend unit/PostgreSQL/Redis integration tests (29 files, 194 tests) and frontend tests (22 files, 82 tests)                         |
| `pnpm --filter @coffee/web test:e2e`                | Run Playwright full-stack E2E tests                                                                                                         |
| `pnpm db:generate`                                  | Generate Drizzle SQL migrations from schema files                                                                                           |
| `pnpm db:migrate`                                   | Apply unified Drizzle baseline migration (`0000_unified_baseline.sql`)                                                                      |
| `pnpm db:seed`                                      | Seed store settings, 55 branches, 13 categories, 160 items, 4 combos, inventory/recipes, loyalty/passes, demo orders & multi-role accounts  |
| `pnpm --filter @coffee/api expire-unpaid --dry-run` | Preview or clean up abandoned unpaid checkout stock & loyalty reservations                                                                  |
| `pnpm --filter @coffee/api exec tsx src/scripts/rehearseProductionConcurrency.ts` | Run the multi-instance API + PostgreSQL + Redis concurrency & outbox drain rehearsal against `coffee_test`   |
| `pnpm db:seed-images`                               | Bulk-upload images from `apps/api/src/db/seed-assets/{drinks,foods,banners,combos,ingredients}/` to Supabase Storage or PostgreSQL          |
| `pnpm telegram:setup`                               | Register all 8 Telegram bot commands, Mini App chat menu button, and webhook                                                                |

---

## Deployment & CI/CD

The repository includes [`vercel.json`](vercel.json) and [`api/index.mjs`](api/index.mjs) for single-origin deployment on Vercel (serving `apps/web/dist` as static assets and routing `/api/*` to the compiled Fastify serverless handler with `bodyParser: false`), alongside [`.github/workflows/ci.yml`](.github/workflows/ci.yml) which runs typecheck, build, and real PostgreSQL integration tests before deploying prebuilt artifacts to Vercel Production. Multi-instance deployments require shared **Redis / Valkey** (`REDIS_URL`) and running the notification outbox worker (`apps/api/dist/worker.js`) alongside scheduled internal cron invocations (`CRON_SECRET`).

For full production build steps, Redis/Valkey & worker setup, Supabase Storage/Postgres setup, hosting trade-offs, backup/restore drills, and webhook configuration, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md).

---

## Documentation, License & Legal

- [Architecture](docs/ARCHITECTURE.md) — System diagrams, multi-tenant schema, OPA RBAC, Redis shared rate limits, durable PG outbox worker, auth/linking sequences, and payment ledger
- [Domain Glossary](GLOSSARY.md) — Ubiquitous terminology for Platform Operators, Merchants, Memberships, and Payment Verification
- [Design System](docs/DESIGN_SYSTEM.md) — Visual tokens, animations, typography, and component architecture
- [Deployment Guide](docs/DEPLOYMENT.md) — Local setup, asset seeding, Supabase/Vercel/Redis hosting, CI/CD, and webhook setup
- [Operations Runbook](docs/OPERATIONS_RUNBOOK.md) — Redis/Valkey configuration, notification worker runtime, scheduler SLAs, diagnostics, failed-job recovery, and PostgreSQL backup/restore verification
- [Testing Checklist](docs/TESTING_CHECKLIST.md) — Automated unit/integration coverage, multi-instance load rehearsals, Playwright E2E, and manual checks
- [Reporting Metric Definitions](docs/REPORTING_METRICS.md) — Metric sources, ICT business-day boundaries, formulas, exclusions, FIFO margin coverage rules, and permissions
- [Apple Design Audit](docs/APPLE_DESIGN_AUDIT.md) — Post-implementation HIG and accessibility audit notes
- [Decision Log](docs/DECISION_LOG.md) — Chronological record of product and architectural decisions
- [License (MIT)](LICENSE) — Repository open-source software license
- [Terms of Service](docs/TERMS_OF_SERVICE.md) — Customer terms governing Web Store & Telegram Mini App orders
- [Privacy Policy](docs/PRIVACY_POLICY.md) — Data collection, security controls, third-party processors, and user rights
- [Compliance, Cookies & Allergens](docs/COMPLIANCE.md) — Cookie/storage disclosures, allergen notice, PCI-DSS/KHQR & map attributions
