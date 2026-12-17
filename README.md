# Kampot Coffee — Telegram Mini App, Web Storefront & Staff Operations Platform

Kampot Coffee’s ordering and operations platform serves its Phnom Penh branches. Customers order for pickup or delivery through the Telegram Mini App or web storefront, and branch teams manage orders, inventory, loyalty, and reporting in the staff portal.

![Kampot Coffee system architecture showing frontend and API access to object storage, OPA policy checks, and the PostgreSQL outbox worker sending Telegram and email notifications](docs/assets/kampot-coffee-system-architecture.png)

---

## Features

### Customer Storefront (Telegram Mini App & Standalone Web)

- **Single-Business Storefront & Tenant Compatibility:** Configured for Kampot Coffee (`ACTIVE_MERCHANT_SLUG=kampot-coffee`, `55` Phnom Penh branches) across legacy unprefixed routes (`/` through `/staff/*`) and slug-prefixed storefront paths (`/m/:merchantSlug/*`). Deferred multi-tenant platform/discovery endpoints (`/api/platform/*`, `/api/discovery/*`) return `404 ENDPOINT_DISABLED`.
- **Cambodia-First System-Wide Localization & Dual Currency (`en` / `kh`, `USD` / `KHR`):** Full system-wide English and Khmer UI translation across storefront, auth, legal, and staff consoles via explicit `UI_DICTIONARIES`, a curated 2,039-phrase / 31-pattern Khmer dictionary (`khmerPhrases.ts`), and a React-safe lossless DOM/attribute translator (`khmerDomTranslator.ts`) with backward-compatible locale normalization (`kh`, accepting legacy `km` inputs), localized fallback (`locale -> en -> kh -> base`), explicit USD-to-KHR exchange rates, rounded KHR totals, and dual-currency thermal/receipt snapshots.
- **Adaptive Platform Layer:** Isolated `PlatformAdapter` abstracts Telegram WebView (`initData` HMAC-SHA256 silent auth, native `BackButton`, `colorScheme` sync, safe-area & fullscreen insets, haptic feedback, `requestWriteAccess`, `requestContact`) from standard web browsers (`HttpOnly` cookies and in-page navigation).
- **160-Item Menu, Bilingual Fuzzy Search & Configurator:** 13 categories with `pg_trgm` GIN PostgreSQL search and `Fuse.js` client-side matching across English and Khmer names, dynamic option groups (`Temperature`, `Cup Size`, `Milk`, `Sweetness`, `Ice Level`, `Add-Ons`, `Warming`, `Spreads & Condiments`), iced-only option enforcement, barista notes (`200` chars), and live **Barista Cup Ticket** cent calculation.
- **Promotional Banner Carousel:** PostgreSQL-backed banner carousel (`PromoBanner`) with editorial themes, start/end schedule windows, safe React text escaping/HTML-tag stripping, and direct category/product actions.
- **55 Phnom Penh Pickup Locations & OpenFreeMap:** Interactive WebGL vector maps (`/map` and Order Detail map sheet) powered by **MapLibre GL JS + OpenFreeMap** and Nominatim geocoding, GPS nearest-open-branch detection (Haversine distance), travel/prep ETA estimates, and a branch picker modal.
- **Unified Auth, Guest Checkout, MFA, Privacy & Linking:**
  - **Seamless Guest Checkout:** Anonymous web shoppers automatically receive an isolated merchant-scoped guest session on Add to Cart (or via **Continue as Guest**) without disrupting checkout state.
  - **Better Auth (Web):** Email & password (`PasswordStrengthMeter`, 10+ char policy, 5-attempt lockout), Email OTP, RFC 6238 TOTP MFA + recovery codes, active session revocation, email verification, password reset via Gmail SMTP, and optional Google/Facebook OAuth (**Sign in with Apple excluded**).
  - **Sign in with Telegram & Cross-Platform Linking:** Deep-link browser sign-in (`t.me/<bot>?start=login_<token>`), 10-minute link codes merging carts/orders/phones, verified phone sync, and privacy controls (marketing consent tracking, JSON export, PII anonymization preserving accounting totals).
- **Dual Payment Gateways + Staff Verification Ledger:**
  - **Stripe Sandbox (`simulated_sandbox`):** Embedded Stripe Payment Element with strict fail-fast test-mode guards (`sk_test_` / `pk_test_` / `whsec_`) playable through the barista queue while excluded from real revenue KPIs, customer lifetime spend, and real-value entitlements.
  - **CutLuy Bakong KHQR & Manual Cash / External KHQR:** CutLuy `payment.completed` attaches cryptographic provider evidence (`provider_evidence_received`) while Cash and External KHQR payments are verified and recorded by authorized staff in `payment_verifications`.
- **Live Order Tracker, Thermal Receipt Printer & Bot Updates:** Real-time SSE updates (`/api/orders/stream`), Foodpanda-style status ring (`OrderStatusArtwork`), pull-down pickup map sheet, animated `ReceiptPrinter`, customer **Slide to Confirm Pickup**, single-message editable Telegram receipts, and 8 bot commands (`/start`, `/menu`, `/orders`, `/status`, `/phone`, `/locations`, `/hours`, `/help`).

### Staff & RBAC Console (`/staff/*`)

- **Open Policy Agent (OPA) RBAC Engine & Roles Console (`/staff/roles`):** Powered by compiled Rego (`rbac.rego` → `rbac.wasm`) or optional external `OPA_URL` sidecar with 52 catalog permissions (48 merchant + 4 platform) split cleanly into **coarse module access** (`requireCoarseAccess`) and **fine-grained actions** (`requireFinePermission` + `assertBranchAccess` in `guard.ts`), immutable system roles (`merchant_owner`, `branch_manager`, `cashier`, `barista`, `accountant`) plus customizable business roles, strict role-dominance & branch-scope guards, indented parent→child permission hierarchy (`buildMerchantPermissionTree()`), `All` / `Modules` / `Actions` filters, confirmation dialogs, and nullable `role_id` unassignment.
- **Auto-Collapsing Desktop Staff Rail (`StaffShell.tsx`):** Zero-shift fixed `72px` collapsed icon rail that expands smoothly to a `276px` floating overlay on hover/focus (`w-[47px]` locked left icon column), featuring a flush branch switcher with pin/lock toggle and a compact 2-row footer with `Customer Storefront`, profile pill, `KH`/`EN` toggle, and sign-out controls.
- **Modular Integrations & Secrets Vault (`/staff/integrations`):** AES-256-GCM encrypted per-merchant/provider configuration vault (`0002_integrations_vault.sql` with RLS) decoupled from `.env` via `vault > .env > unset` precedence across 7 modular providers (`stripe`, `cutluy`, `telegram`, `gmail_smtp`, `supabase_storage`, `oauth_social`, `automation_security`), featuring official SVG brand logos (`IntegrationBrandLogos.tsx`), masked Active Credentials Registry, 15-second auto-remasking audited reveal, live connection tests, Send Test Email, runtime Stripe publishable key sync, and Redis cross-instance hot-reload without server restarts.
- **System-Wide Audit Logs (`/staff/audit`):** Searchable, filterable operational audit trail (`GET /api/staff/audit-logs`) with left-joined actor/branch details, `useInfiniteQuery` + `IntersectionObserver` lazy loading, 250ms debounced search, KPI summary cards, CSV export, and JSON metadata inspector.
- **Supabase Free-Tier Keep-Alive:** Authenticated `GET`/`POST /api/internal/cron/keep-alive` endpoint recording `scheduler_runs` heartbeats (`supabase_keep_alive`) with real PostgreSQL reads and optional Storage ping, scheduled redundantly via Vercel Schedules (`vercel.json`, every 2 days at 03:00 UTC) and GitHub Actions (`.github/workflows/supabase-keep-alive.yml`, every 2 days at 04:00 UTC).
- **Executive Dashboard, Reporting & Intelligence (`/staff/dashboard`, `/staff/reports`) & Live Operations (`/staff/orders`, `/staff/kds`, `/staff/pos`, `/staff/availability`, `/staff/inventory`):** Server-side branch-scoped KPIs (`/api/staff/reports/*`) in `Asia/Phnom_Penh` ICT with strict calendar-date validation, equivalent-period comparisons, single-counted order & drink-pass settlement/refund reconciliation, Stripe Sandbox isolation across financial and operational KPIs, verified FIFO cost-coverage margin telemetry, loyalty/pass ledger units, explainable comparable-weekday demand forecasts, DB-paginated PII-redacted record drilldowns, formula-safe CSV exports (`reports.csv.exported`), effective-permission UI alignment, station-routed KDS, counter POS & cash registers, live recipe-based makeable servings on FEFO branch stockrooms, and `X-Equipment-Telemetry-Token` device telemetry with manual overrides.
- **Loyalty, Drink Passes & Reconciliation (`/rewards`, `/staff/loyalty`, `/staff/pos`):** Cross-platform Web & Telegram points/stamps/voucher balances, prepaid Drink Passes locking customer-accepted `termsSnapshot`, cash/external QR verification backed by PostgreSQL canonical `payment_settlements` & atomic `pass_refund_claims`, open-register drawer tracking, and reconciliation separating Drink Sales from Prepaid Pass Collections & Refunds.
- **Staff & Daily Operations (`/staff/operations`, `/staff/kiosk`):** Branch scheduling (`Asia/Phnom_Penh` ICT overnight support, leave/overlap guards, swaps), dedicated paired branch PIN/QR attendance kiosks isolated from portal management routes, external-payroll-only timesheet exports with per-revision claim tracking and replacement revisions, verified real tip pool reconciliation, training certifications & confidential manager evaluations, versioned SOP checklists with recurring due/missed alerts & private branch-authorized evidence storage, and 4-tier equipment maintenance lockouts (`maintenance_restriction > manual_override > stale > telemetry`).
- **Modular Catalog & Media Tools (`/staff/menu`):** Full CRUD for categories/products/modifiers/recipes, `sharp` WebP server image optimization, `PapaParse` bilingual CSV export/import, `@dnd-kit` drag-and-drop catalog reordering, and scheduled promo banner management.
- **Customer & Staff Directories (`/staff/users`, `/staff/settings`):** Customer directory excluding platform operators and merchant staff memberships, store/branch editor, exchange rate settings, CutLuy status, bot sync, and staff account management.

---

## Tech Stack

| Layer                          | Technologies                                                                                                                                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend (`apps/web`)**      | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, TanStack Query 5, Radix UI, Stripe Elements (`@stripe/react-stripe-js`), MapLibre GL JS + OpenFreeMap, Better Auth client, Fuse.js, PapaParse, `@dnd-kit`, Lucide Icons   |
| **Backend (`apps/api`)**       | Fastify 5, TypeScript, Drizzle ORM, PostgreSQL 16 (`pg` + `pg_trgm`), Redis 7 / Valkey (`ioredis`), `@open-policy-agent/opa-wasm` + Rego, Better Auth, Stripe Node SDK, CutLuy KHQR HTTP client & HMAC verifier, `sharp`, Nodemailer (Gmail SMTP), Zod, Helmet, CORS, Rate Limit |
| **Shared (`packages/shared`)** | Shared Zod schemas, API DTO types, OPA RBAC coarse/fine permission catalog/tree/implications (`rbac.ts`), EN/KH i18n (`i18n.ts` + `khmerPhrases.ts`), integer money/KHR conversion (`money.ts`), password policy (`passwordPolicy.ts`), ETA estimators (`eta.ts`) |
| **Storage & Hosting**          | Supabase PostgreSQL (RLS-protected multi-tenant schema) & Supabase Storage (`drink-images` bucket), Vercel (`vercel.json` + serverless `api/index.mjs`), GitHub Actions CI/CD                                                                      |
| **Testing**                    | Vitest, Testing Library (`jsdom`), Fastify `inject()` against real PostgreSQL (`coffee_test`), Playwright E2E                                                                                                                                      |

---

## Monorepo Structure

```text
telegram-bot/
├── api/
│   └── index.mjs                  # Vercel serverless entrypoint (bodyParser disabled for raw webhooks)
├── .github/workflows/
│   ├── ci.yml                     # CI (typecheck, build, Postgres tests) gating Vercel production CD
│   └── supabase-keep-alive.yml    # Redundant 48h Supabase free-tier keep-alive cron workflow
├── apps/
│   ├── api/                       # Fastify 5 REST API, SSE hub, OPA RBAC, Drizzle schema, migrations & seeders
│   │   ├── src/
│   │   │   ├── config/            # Zod env validation + Stripe Sandbox, Redis & OPA config guards (third-party secrets optional at boot)
│   │   │   ├── db/                # schemas (core, platformTenancy, catalogRecipes, operationsPos, inventoryProcurement, loyaltyPasses, staffOps, deliveryLogistics, integrations), migrations (0000_unified_baseline.sql, 0002_integrations_vault.sql), seeders & seedDemoData
│   │   │   ├── lib/               # Better Auth setup, Redis/Memory rateLimitStore, email (SMTP), Supabase Storage + sharp WebP + private evidence storage, pricing & availability calc, crypto, errors
│   │   │   ├── middleware/        # Customer/Staff auth, CORS/Origin CSRF checks
│   │   │   └── modules/           # access (OPA), audit, auth, cart, catalog, delivery, entitlements, favorites, integrations (AES-256-GCM vault + hot-reload), inventory, loyalty, media, notifications (outbox + worker), ops (diagnostics + keep-alive), orders, payments, privacy, realtime, reporting, staff, staffOps, store, storefront, telegram, tenancy
│   │   │   └── worker.ts          # Bounded PostgreSQL notification outbox worker entrypoint
│   │   ├── src/scripts/           # expireUnpaidOrders.ts, rehearseDeliveryLoad.ts & rehearseProductionConcurrency.ts CLIs
│   │   └── test/                  # Unit & real PostgreSQL integration tests
│   └── web/                       # Shared React + Vite SPA (Telegram Mini App + Web + Staff Console)
│       ├── public/assets/         # Brand SVG logos and static asset drop-in guide
│       ├── src/
│       │   ├── platform/          # Isolated Telegram WebApp vs. Web adapter
│       │   ├── styles/            # Tokens & global CSS
│       │   ├── design-system/     # Pill primitives, DateTimeField, AnimatedSelect, MediaPlaceholders, ReactiveSkeleton, PageSkeletons, InfiniteScrollList, MotionPrimitives, ReceiptPrinter, CupTicket, ModalDialog
│       │   ├── features/          # auth, cart, checkout, delivery, favorites, legal (EN/KH), loyalty, map, menu, orders, staff (incl. StaffIntegrationsPage, IntegrationBrandLogos, StaffAuditLogsPage)
│       │   ├── hooks/             # useInfiniteScroll
│       │   ├── lib/               # apiClient, authClient, i18n, khmerDomTranslator, tenantPath, qrcode, imageUpload, stripe, useOrderEvents, inventorySync
│       │   └── layouts/           # Adaptive CustomerShell & auto-collapsing StaffShell
│       ├── test/                  # Frontend unit & component tests
│       └── e2e/                   # Playwright full-stack E2E tests
├── packages/
│   └── shared/                    # Shared Zod schemas, types, RBAC tree (52 permissions), i18n + khmerPhrases, password policy, ETA math, servings, receipts & money helpers
├── docker/
│   ├── Dockerfile.dev             # Shared Node 22 + pnpm dev image for api, worker, web & db-init
│   ├── db-init.sh                 # Auto-migrates & auto-seeds coffee_dev on first Docker Compose boot
│   └── init-test-db.sql           # Auto-creates `coffee_test` database alongside `coffee_dev`
├── docs/                          # Architecture, Design System, Deployment, Operations, Testing, Reporting, Decisions & Legal docs
├── GLOSSARY.md                    # Ubiquitous domain terminology (Platform, Merchant, Membership, Verification, Vault, Keep-Alive)
├── LICENSE                        # MIT License
├── docker-compose.yml             # Full-stack local stack (postgres, redis, db-init, api, worker, web) with hot reload
├── vercel.json                    # Vercel build, security headers, API/SPA rewrites & supabase-keep-alive schedule
└── .env.example                   # Complete environment variable template
```

---

## Getting Started

### Prerequisites

- **Node.js** `>= 22.14`
- **pnpm** `10+` (`12+` used in CI)
- **Docker** (for local PostgreSQL 16 and Redis 7)
- _(Optional)_ **Stripe CLI** for local webhook forwarding, and **`cloudflared`** or **`ngrok`** for testing inside live Telegram clients.

### Local Setup

#### Option A — Full-Stack Docker Compose (One Command, Recommended)
Starts `postgres`, `redis`, `db-init` (auto-migrate + auto-seed on first boot), `api` (`:3001`), `worker`, and `web` (`:5173`) with live bind-mount hot reload:

```bash
# 1. Create your local environment file (third-party secrets are optional and can be set in /staff/integrations)
cp .env.example .env

# 2. Build and start the entire stack
docker compose up -d --build --wait
```

#### Option B — Docker Infra + Local Host `pnpm dev`

```bash
# 1. Start PostgreSQL 16 (provisions coffee_dev and coffee_test databases) & Redis 7
docker compose up -d --wait postgres redis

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

See [`.env.example`](.env.example) for the complete template. Third-party integration secrets (`STRIPE_*`, `CUTLUY_*`, `TELEGRAM_*`, `SMTP_*`, `SUPABASE_*`, OAuth, `EQUIPMENT_TELEMETRY_SECRET`) are **optional at boot** and can be configured, rotated, and tested live via **`/staff/integrations`** (`vault > .env > unset` precedence).

| Variable                                                                 | Scope      | Description                                                                                                                                    |
| ------------------------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT` / `NODE_ENV`                                                      | API        | Server port (default `3001`) and environment (`development`, `test`, `production`).                                                            |
| `DATABASE_URL`                                                           | API        | PostgreSQL connection string (local Docker or Supabase Transaction/Session Pooler).                                                            |
| `TEST_DATABASE_URL`                                                      | Test       | PostgreSQL connection string for integration tests (`coffee_test`).                                                                            |
| `REDIS_URL` / `REDIS_KEY_PREFIX`                                         | API        | Shared Redis / Valkey URL (**required in production**, local Docker `redis://localhost:6379`) and SHA-256 key prefix (`kampot:rl` default) for shared rate limits, auth lockouts, replay guards, and integration vault invalidation. |
| `FRONTEND_ORIGIN`                                                        | API        | Comma-separated allowed CORS/Origin values (Vercel URLs auto-appended in `env.ts`).                                                            |
| `COOKIE_SECURE`                                                          | API        | `false` for local HTTP; `true` for HTTPS deployments (auto-enabled in `production`).                                                           |
| `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL`                                 | API        | `>=32` char secret (**required in production**) and canonical app origin (omit URL on Vercel previews).                                        |
| `INTEGRATIONS_MASTER_KEY`                                                | API        | Optional AES-256-GCM master key (64-char hex or base64 32-byte key) for `/staff/integrations` encrypted secrets vault (derives via HKDF-SHA256 from `BETTER_AUTH_SECRET` when omitted). |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`                              | API        | Optional Google OAuth credentials (auto-enables **Continue with Google** on `/auth`; overridable in `/staff/integrations`).                    |
| `FACEBOOK_CLIENT_ID` / `FACEBOOK_CLIENT_SECRET`                          | API        | Optional Facebook OAuth credentials (auto-enables **Continue with Facebook** on `/auth`; overridable in `/staff/integrations`).                |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM`     | API        | Optional Gmail SMTP credentials for verification, password-reset, order receipt & barista alert emails (logs links to console when unset; hot-reloadable in `/staff/integrations`). |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`                            | API        | Optional at boot; when set **must start with `sk_test_`** and **`whsec_`** (live Stripe keys are always rejected; hot-reloadable in `/staff/integrations`). |
| `CUTLUY_API_KEY` / `CUTLUY_WEBHOOK_SECRET` / `CUTLUY_BASE_URL`           | API        | Optional CutLuy Bakong KHQR credentials (`CUTLUY_BASE_URL` defaults to `https://cutluy.com`; hot-reloadable in `/staff/integrations`).         |
| `TELEGRAM_BOT_TOKEN`                                                     | API        | Optional at boot; secret bot token from `@BotFather` (server-side only; hot-reloadable in `/staff/integrations`).                              |
| `TELEGRAM_WEBHOOK_SECRET`                                                | API        | Optional at boot (`>= 16` chars when set); secret header token for `POST /api/webhooks/telegram` (hot-reloadable in `/staff/integrations`).    |
| `TELEGRAM_WEBHOOK_URL` / `TELEGRAM_BOT_USERNAME`                         | API        | Optional webhook override URL and bot username (without `@`) for `t.me/<bot>?start=...` deep links (overridable in `/staff/integrations`).     |
| `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS`                                     | API        | Max age for Telegram `initData` replay protection (default `900`).                                                                             |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | API / Seed | Optional Supabase Storage config (uploads `drinks/`, `foods/`, `banners/` as WebP to `drink-images` bucket; falls back locally when unset; hot-reloadable in `/staff/integrations`). |
| `SUPABASE_PRIVATE_EVIDENCE_BUCKET`                                       | API        | Optional dedicated **non-public** bucket for private checklist evidence (falls back to PostgreSQL `db_private` when unset; never reuses catalog bucket). |
| `ACTIVE_MERCHANT_SLUG`                                                   | API        | Single-business deployment lock (`kampot-coffee` default).                                                                                     |
| `EQUIPMENT_TELEMETRY_SECRET`                                             | API        | Optional shared secret for `X-Equipment-Telemetry-Token` device telemetry webhook auth (overridable in `/staff/integrations`).                 |
| `CRON_SECRET`                                                            | API        | Bearer / `x-cron-secret` token protecting `/api/internal/cron/keep-alive`, `/api/internal/cron/expire-unpaid-orders`, `/api/internal/cron/staff-ops-checklists`, `/api/internal/cron/cleanup-delivery-locations`, and `/api/internal/cron/process-notifications`. |
| `NOTIFICATION_WORKER_CONCURRENCY` / `NOTIFICATION_WORKER_BATCH_SIZE` / `NOTIFICATION_WORKER_LEASE_SECONDS` / `NOTIFICATION_WORKER_POLL_MS` | Worker | Bounded PostgreSQL notification outbox worker tuning (default concurrency `5`, batch `25`, lease `60s`, poll `1500ms`; schema default `max_attempts = 5`). |
| `ALLOW_SYNTHETIC_TAX_RULES`                                              | API        | Staging synthetic tax toggle (defaults `true` in dev/test, `false` in `production`).                                                           |
| `ALLOW_STAGING_LOYALTY_RULES`                                            | API        | Staging loyalty & drink-pass promotion toggle (defaults `true` in dev/test, `false` in `production`).                                          |
| `ALLOW_STAGING_STAFF_OPS_RULES`                                          | API        | Staging staff operations & payroll fixture toggle (defaults `true` in dev/test, `false` in `production`).                                      |
| `OPA_URL` / `OPA_POLICY_PATH`                                            | API        | Optional external OPA HTTP sidecar endpoint and policy path (`/v1/data/coffee/rbac` default); uses compiled in-process `rbac.wasm` when unset. |
| `SEED_ADMIN_*` / `SEED_STAFF_*`                                          | Seed       | Initial Owner and Barista credentials.                                                                                                         |
| `VITE_API_BASE_URL`                                                      | Web        | Leave empty for Vite proxy / same-origin rewrites, or set full API origin.                                                                     |
| `VITE_STRIPE_PUBLISHABLE_KEY`                                            | Web        | Optional fallback; **must start with `pk_test_`** (frontend blocks live keys and also supports runtime publishable keys from `/staff/integrations` via `/api/payments/providers`). |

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
| `pnpm test`                                         | Run backend unit/PostgreSQL/Redis integration tests (32 files, 204+ tests) and frontend tests (25 files, 95 tests)                          |
| `pnpm --filter @coffee/web test:e2e`                | Run Playwright full-stack E2E tests                                                                                                         |
| `pnpm db:generate`                                  | Generate Drizzle SQL migrations from schema files                                                                                           |
| `pnpm db:migrate`                                   | Apply Drizzle SQL migrations (`0000_unified_baseline.sql` + `0002_integrations_vault.sql`)                                                  |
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
- [Decision Log](docs/DECISION_LOG.md) — Chronological record of product and architectural decisions
- [License (MIT)](LICENSE) — Repository open-source software license
- [Terms of Service](docs/TERMS_OF_SERVICE.md) — Customer terms governing Web Store & Telegram Mini App orders
- [Privacy Policy](docs/PRIVACY_POLICY.md) — Data collection, security controls, third-party processors, and user rights
- [Compliance, Cookies & Allergens](docs/COMPLIANCE.md) — Cookie/storage disclosures, allergen notice, PCI-DSS/KHQR & map attributions
