# Kampot Coffee — Telegram Mini App, Web Storefront & Staff Portal

A full-stack specialty coffee & artisan bistro ordering and pickup platform for **Kampot Coffee** (Phnom Penh, Kingdom of Cambodia) built as a TypeScript monorepo. A single React SPA adapts seamlessly between **Telegram Mini App** (iOS, Android, Desktop) and **Standalone Web**, backed by a **Fastify 5** modular monolith, **PostgreSQL 16 (Drizzle ORM)** with Row-Level Security, **Better Auth**, dual payment gateways (**CutLuy Bakong KHQR** + **Stripe Sandbox**), **Server-Sent Events (SSE)** live order updates, **Supabase Storage**, **Telegram Bot commands**, **Gmail SMTP** transactional emails, and a role-based **Staff & Admin Portal**.

---

## Features

### Customer Storefront (Telegram Mini App & Standalone Web)
- **Adaptive Platform Layer:** Isolated `PlatformAdapter` abstracts Telegram WebView (`initData` HMAC-SHA256 silent auth, native `BackButton`, `colorScheme` sync, safe-area & fullscreen insets, haptic feedback, `requestWriteAccess`, `requestContact`) from standard web browsers (`HttpOnly` cookies and in-page navigation).
- **160-Item Menu across 13 Categories:** 8 beverage categories (*Espresso Classics*, *Milk & Signature*, *Shaken Espresso*, *Cold Craft*, *Mocha & Cacao*, *Matcha & Tea*, *Glacier Frappes*, *Botanical Coolers*) and 5 food categories (*Hot Breakfast*, *Bakery & Pastries*, *Sandwiches & Bistro*, *Sweet Treats & Cakes*, *Oatmeal & Parfaits*) with category pills, search, and infinite scroll.
- **Modular Drink & Food Configurator:** Animated category switcher (`AnimatedSelect`), dynamic option groups (`Temperature`, `Cup Size`, `Milk`, `Sweetness`, `Ice Level`, `Add-Ons`, `Warming`, `Spreads & Condiments`), iced-only option enforcement, barista special instructions (`200` chars), and live **Barista Cup Ticket** USD cent calculation.
- **Promotional Banner Carousel:** PostgreSQL-backed banner carousel (`PromoBanner`) supporting `espresso` and `cream` editorial themes, direct category/product actions, and Supabase Storage / PostgreSQL image delivery.
- **55 Phnom Penh Pickup Locations & OpenFreeMap:** Interactive WebGL vector maps (`/map` and Order Detail map sheet) powered by **MapLibre GL JS + OpenFreeMap** (`tiles.openfreemap.org`) and Nominatim address geocoding, browser-only GPS nearest-open-branch detection (Haversine distance), travel/prep ETA estimates, and a branch picker modal.
- **Unified Auth, Cross-Platform Linking & Verified Phone Collection:**
  - **Better Auth (Web):** Email & password with strength meter (`PasswordStrengthMeter`), 10+ char complexity policy, 5-attempt brute-force lockout, email verification, and password reset via Gmail SMTP, plus optional **Google** and **Facebook** OAuth.
  - **Sign in with Telegram (Web):** Deep-link browser sign-in flow (`t.me/<bot>?start=login_<token>`) with inline Telegram bot approval polling.
  - **Cross-Platform Account Linking:** One-time 10-minute link codes and bot deep links (`?start=link_<code>`) that merge active carts, verified phone numbers, and order history between Web and Telegram.
  - **Verified Phone Collection:** Checkout requires a valid contact phone number (with 1-tap `Use Telegram Phone` via `WebApp.requestContact` in TMA or `/phone` in Bot chat) so baristas can call or message customers if issues arise.
- **Server-Persisted Cart & Authoritative Pricing:** All option ownership, iced-only constraints, availability checks, and total calculations are enforced server-side in integer USD cents with immutable order snapshots (`KC-1001`+).
- **Dual Payment Gateways — CutLuy Bakong KHQR & Stripe Sandbox:**
  - **CutLuy Bakong KHQR (Optional Live USD):** Server-created KHQR orders (`POST /api/orders/:orderId/cutluy-payment`) rendered via an inline ISO 18004 SVG QR encoder (`qrcode.ts`) with raw-body `X-CutLuy-Signature` HMAC-SHA256 webhooks (`payment.scanned`, `payment.completed`, `payment.expired`, `payment.failed`) and automatic fallback to Stripe Sandbox if quota is exceeded or unconfigured.
  - **Stripe Sandbox Checkout:** Embedded Stripe Payment Element with strict fail-fast test-mode guards (`sk_test_` / `pk_test_` / `whsec_`) and raw-body HMAC-verified webhooks (`payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`).
- **Live Order Tracker, Thermal Receipt Printer & Slide-to-Confirm Pickup:**
  - Real-time SSE updates (`/api/orders/stream`), Foodpanda-style status ring artwork (`OrderStatusArtwork`), pull-down interactive pickup map sheet (`OrderPickupMap`), animated thermal receipt printer & printable dialog (`ReceiptPrinter`), Barista Issue Alert cards, and customer **Slide to Confirm Pickup** (`SlideToConfirmPickup` → `POST /api/orders/:orderId/confirm-pickup`).
- **Single-Receipt Telegram Bot Updates, Bot Commands & SMTP Emails:**
  - Persists `telegram_chat_id` and `telegram_message_id` on orders so every status change (`paid` → `preparing` → `ready_for_pickup` → `completed` / `canceled`) edits the original receipt message in place (`editMessageText`) alongside transactional HTML emails (`Nodemailer`).
  - Built-in Telegram bot webhook (`POST /api/webhooks/telegram`) supporting `/start`, `/menu`, `/orders`, `/status [order#]`, `/phone`, `/locations`, `/hours`, and `/help`.
- **In-App Legal & Compliance Hub (`/legal/*`):** Dedicated pages for **Terms of Service** (`/legal/terms`), **Privacy Policy** (`/legal/privacy`), and **Compliance, Cookies & Allergens** (`/legal/compliance`).

### Staff & Admin Portal (`/staff/*`)
- **Role-Based Access Control (RBAC):** Authenticated via Better Auth admin/staff roles (`staff` = Barista, `admin` = Owner).
- **Executive Dashboard (`/staff/dashboard`):** Today & all-time revenue, order volume, 7-day interactive trend chart, Web vs. Telegram channel split, active queue status breakdown, and CutLuy KHQR monthly quota meter.
- **Live Pickup Queue (`/staff/orders`):** Real-time SSE ticket feed (`/api/staff/orders/stream`) with atomic status transitions (`paid` → `preparing` → `ready_for_pickup` → `completed` / `canceled` with required reason), customer contact chips (`tel:` call link + Telegram `@username`), and **Alert Customer…** modal (quick presets: *Out of Ingredient*, *Drink Question*, *Short Delay* delivered via Telegram DM + email + SSE).
- **Availability Toggles (`/staff/availability`):** Fast Sold-Out / Restock switches for all 160 menu items and modifier values.
- **Modular Menu & Catalog Editor (`/staff/menu` — Admin):** Full CRUD for categories, products, modular option groups/values (`OptionCatalogEditor`), recipe presets, and direct photo upload (`ImageUploadField`) backed by **Supabase Storage** (`drinks/`, `foods/`, `banners/` in `drink-images` bucket) or PostgreSQL Data URLs.
- **Customer & Staff Directory (`/staff/users` — Admin):** Customer KPI summary cards, platform filtering (`All`, `Web`, `Telegram`, `Linked`), search, and read-only customer order inspection modal.
- **Store Settings, 55-Branch Editor & Bot Sync (`/staff/settings` — Admin):** Master store open/closed toggle (with pause confirmation), searchable 55-branch editor (`name`, `district`, `address`, hours, pickup instructions, open/closed), Telegram bot command sync, CutLuy usage status, and staff account management.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend (`apps/web`)** | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, TanStack Query 5, Radix UI (`@radix-ui/react-dialog`), Stripe Elements (`@stripe/react-stripe-js`), MapLibre GL JS (`maplibre-gl`) + OpenFreeMap, Better Auth client, Lucide Icons |
| **Backend (`apps/api`)** | Fastify 5, TypeScript, Drizzle ORM, PostgreSQL 16 (`pg`), Better Auth, Stripe Node SDK, CutLuy KHQR HTTP client & HMAC verifier, Nodemailer (Gmail SMTP), Zod, Helmet, CORS, Rate Limit |
| **Shared (`packages/shared`)** | Shared Zod schemas, API DTO types, password strength policy (`passwordPolicy.ts`), ETA estimators (`eta.ts`), order/payment enums, and integer-cent money helpers |
| **Storage & Hosting** | Supabase PostgreSQL (28 RLS-protected tables) & Supabase Storage (`drink-images` bucket), Vercel (`vercel.json` + serverless `api/index.mjs`), GitHub Actions CI/CD |
| **Testing** | Vitest, Testing Library (`jsdom`), Fastify `inject()` against real PostgreSQL, Playwright E2E |

---

## Monorepo Structure

```text
telegram-bot/
├── api/
│   └── index.mjs                  # Vercel serverless entrypoint (bodyParser disabled for raw webhooks)
├── .github/workflows/
│   └── ci.yml                     # CI (typecheck, build, Postgres tests) gating Vercel production CD
├── apps/
│   ├── api/                       # Fastify 5 REST API, SSE hub, Drizzle schema, migrations & seeders
│   │   ├── src/
│   │   │   ├── config/            # Zod env validation + Stripe Sandbox fail-fast guard
│   │   │   ├── db/                # schema.ts (28 tables w/ RLS), migrations 0000–0005, 160-item catalog, seedImages.ts
│   │   │   ├── lib/               # Better Auth setup, email (SMTP), Supabase Storage, pricing calc, crypto, errors
│   │   │   ├── middleware/        # Customer/Staff auth, RBAC, CORS/Origin CSRF checks
│   │   │   └── modules/           # auth (+ linking/security), store, catalog, cart, orders, payments (Stripe + CutLuy), realtime, staff, telegram
│   │   └── test/                  # Unit & real PostgreSQL integration tests (8 test suites)
│   └── web/                       # Shared React + Vite SPA (Telegram Mini App + Web + Staff Portal)
│       ├── public/assets/         # Brand SVG logos and static asset drop-in guide
│       ├── src/
│       │   ├── platform/          # Isolated Telegram WebApp vs. Web adapter
│       │   ├── design-system/     # Tokens, animations, skeletons, ReceiptPrinter, CupTicket, AnimatedSelect, UI primitives
│       │   ├── features/          # auth, menu, cart, checkout (KHQR + Stripe), orders (Map + SlidePickup), map, legal, staff
│       │   ├── hooks/             # useInfiniteScroll
│       │   ├── lib/               # apiClient, authClient, qrcode (ISO 18004 SVG), imageUpload, stripe, useOrderEvents
│       │   └── layouts/           # Adaptive CustomerShell (concentric mobile dock) & StaffShell
│       ├── test/                  # Frontend unit & component tests (10 test suites)
│       └── e2e/                   # Playwright full-stack E2E tests
├── packages/
│   └── shared/                    # Shared Zod schemas, types, password policy, ETA math & money helpers
├── docker/
│   └── init-test-db.sql           # Auto-creates `coffee_test` database alongside `coffee_dev`
├── docs/                          # Architecture, Design System, Deployment, Testing, Audit, Decisions & Legal docs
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
- *(Optional)* **Stripe CLI** for local webhook forwarding, and **`cloudflared`** or **`ngrok`** for testing inside live Telegram clients.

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
- **Staff Portal:** `http://localhost:5173/staff/login`

---

## Environment Variables

See [`.env.example`](.env.example) for the complete template.

| Variable | Scope | Description |
|---|---|---|
| `PORT` / `NODE_ENV` | API | Server port (default `3001`) and environment (`development`, `test`, `production`). |
| `DATABASE_URL` | API | PostgreSQL connection string (local Docker or Supabase Transaction/Session Pooler). |
| `TEST_DATABASE_URL` | Test | PostgreSQL connection string for integration tests (`coffee_test`). |
| `FRONTEND_ORIGIN` | API | Comma-separated allowed CORS/Origin values (Vercel URLs auto-appended in `env.ts`). |
| `COOKIE_SECURE` | API | `false` for local HTTP; `true` for HTTPS deployments (auto-enabled in `production`). |
| `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` | API | `>=32` char secret (**required in production**) and canonical app origin (omit URL on Vercel previews). |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | API | Optional Google OAuth credentials (auto-enables **Continue with Google** on `/auth`). |
| `FACEBOOK_CLIENT_ID` / `FACEBOOK_CLIENT_SECRET` | API | Optional Facebook OAuth credentials (auto-enables **Continue with Facebook** on `/auth`). |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | API | Optional Gmail SMTP credentials for verification, password-reset, order receipt & barista alert emails (logs links to console when unset). |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | API | **Must start with `sk_test_`** and **`whsec_`** (API refuses to boot with live Stripe keys). |
| `CUTLUY_API_KEY` / `CUTLUY_WEBHOOK_SECRET` / `CUTLUY_BASE_URL` | API | Optional CutLuy Bakong KHQR credentials (`CUTLUY_BASE_URL` defaults to `https://cutluy.com`). |
| `TELEGRAM_BOT_TOKEN` | API | Secret bot token from `@BotFather` (server-side only). |
| `TELEGRAM_WEBHOOK_SECRET` | API | Secret header token for `POST /api/webhooks/telegram` (**min 16 chars required in production**). |
| `TELEGRAM_WEBHOOK_URL` / `TELEGRAM_BOT_USERNAME` | API | Optional webhook override URL and bot username (without `@`) for `t.me/<bot>?start=...` deep links. |
| `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` | API | Max age for Telegram `initData` replay protection (default `900`). |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | API / Seed | Optional Supabase Storage config (uploads `drinks/`, `foods/`, `banners/` to `drink-images` bucket; falls back to PostgreSQL Data URLs when unset). |
| `SEED_ADMIN_*` / `SEED_STAFF_*` | Seed | Initial Admin and Barista credentials. |
| `VITE_API_BASE_URL` | Web | Leave empty for Vite proxy / same-origin rewrites, or set full API origin. |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Web | **Must start with `pk_test_`** (frontend blocks live keys). |

---

## Scripts & Testing

| Command | Description |
|---|---|
| `pnpm dev` | Run `@coffee/api` and `@coffee/web` concurrently |
| `pnpm dev:api` | Run Fastify API with hot reload (`tsx watch`) |
| `pnpm dev:web` | Run Vite dev server |
| `pnpm build` | Build `@coffee/shared`, `@coffee/api` (`server.js` + `vercel.js`), and `@coffee/web` |
| `pnpm typecheck` | Run TypeScript typechecking across all workspace packages |
| `pnpm test` | Run backend unit/PostgreSQL integration tests and frontend unit tests |
| `pnpm --filter @coffee/web test:e2e` | Run Playwright full-stack E2E tests |
| `pnpm db:generate` | Generate Drizzle SQL migrations from `schema.ts` |
| `pnpm db:migrate` | Apply pending database migrations (`0000`–`0005`) |
| `pnpm db:seed` | Seed store settings, 55 branches, 13 categories, 160 items, 3 promo banners, and staff accounts |
| `pnpm db:seed-images` | Bulk-upload images from `apps/api/src/db/seed-assets/{drinks,foods,banners}/` to Supabase Storage or PostgreSQL |
| `pnpm telegram:setup` | Register all 8 Telegram bot commands, Mini App chat menu button, and webhook |

---

## Deployment & CI/CD

The repository includes [`vercel.json`](vercel.json) and [`api/index.mjs`](api/index.mjs) for single-origin deployment on Vercel (serving `apps/web/dist` as static assets and routing `/api/*` to the compiled Fastify serverless handler with `bodyParser: false`), alongside [`.github/workflows/ci.yml`](.github/workflows/ci.yml) which runs typecheck, build, and real PostgreSQL integration tests before deploying prebuilt artifacts to Vercel Production.

For full production build steps, Supabase Storage/Postgres setup, hosting trade-offs, and webhook configuration, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Documentation, License & Legal

- [Architecture](docs/ARCHITECTURE.md) — System diagrams, 28-table RLS schema, auth/linking sequences, and dual-payment lifecycle
- [Design System](docs/DESIGN_SYSTEM.md) — Visual tokens, animations, typography, and component architecture
- [Deployment Guide](docs/DEPLOYMENT.md) — Local setup, asset seeding, Supabase/Vercel hosting, CI/CD, and webhook setup
- [Testing Checklist](docs/TESTING_CHECKLIST.md) — Automated unit/integration coverage, Playwright E2E, and manual checks
- [Apple Design Audit](docs/APPLE_DESIGN_AUDIT.md) — Post-implementation HIG and accessibility audit notes
- [Decision Log](docs/DECISION_LOG.md) — Chronological record of product and architectural decisions
- [License (MIT)](LICENSE) — Repository open-source software license
- [Terms of Service](docs/TERMS_OF_SERVICE.md) — Customer terms governing Web Store & Telegram Mini App orders
- [Privacy Policy](docs/PRIVACY_POLICY.md) — Data collection, security controls, third-party processors, and user rights
- [Compliance, Cookies & Allergens](docs/COMPLIANCE.md) — Cookie/storage disclosures, allergen notice, PCI-DSS/KHQR & map attributions
