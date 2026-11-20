# Kampot Coffee — Telegram Mini App, Web Storefront & Staff Portal

A full-stack specialty coffee ordering and pickup platform for **Kampot Coffee** (Phnom Penh) built as a TypeScript monorepo. A single React SPA adapts seamlessly between **Telegram Mini App** (iOS, Android, Desktop) and **Standalone Web**, backed by a **Fastify 5** modular monolith, **PostgreSQL 16 (Drizzle ORM)**, **Stripe Sandbox** payments, **Server-Sent Events (SSE)** live order updates, **Telegram Bot commands**, and a role-based **Staff & Admin Portal**.

---

## Features

### Customer Storefront (Telegram Mini App & Standalone Web)
- **Adaptive Platform Layer:** Isolated `PlatformAdapter` abstracts Telegram WebView (`initData` silent authentication, native `BackButton`, theme sync, safe-area insets) from standard web browsers (email/password auth with `HttpOnly` cookies).
- **Phnom Penh Multi-Location Pickup:** Interactive Leaflet map (`/map`) and branch picker modal across 5 Phnom Penh pickup locations (**BKK1 Flagship**, **Toul Kork**, **Riverside**, **Russian Market**, **Koh Pich**).
- **Custom Promotional Banner Carousel:** Full-bleed responsive carousel (`apps/web/public/assets/banners/banner-1.*`, `banner-2.*`, `banner-3.*`) with automatic image format detection (`.webp`, `.jpg`, `.jpeg`, `.png`) and editorial fallbacks.
- **Interactive Menu & Drink Configurator:** Category tabs, search, Light/Dark mode, and dynamic option groups (`Hot`/`Iced` temperature modes that toggle iced-only options like `Ice Level` and `Salted Cold Foam`) with live USD cent calculation.
- **Server-Persisted Cart & Authoritative Pricing:** All option ownership checks, availability checks, and total calculations are enforced server-side in integer USD cents with immutable order snapshots (`KC-1001`, etc.).
- **Stripe Sandbox Checkout:** Embedded Stripe Payment Element with strict test-mode guards (`sk_test_` / `pk_test_` / `whsec_`) and raw-body HMAC-verified webhooks (`payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`) with idempotent transaction handling.
- **Real-Time Order Tracking & Single-Receipt Telegram Updates:** Live status updates via SSE (`/api/orders/stream`) and single-message live Telegram receipt DMs that edit the original receipt in place (`editMessageText`) as baristas advance the order (`paid` → `preparing` → `ready_for_pickup` → `completed` or `canceled`).
- **Telegram Bot Commands:** Built-in webhook handler (`POST /api/webhooks/telegram`) supporting `/start`, `/menu`, `/orders`, `/status [order#]`, `/locations`, `/hours`, and `/help`.

### Staff & Admin Portal (`/staff`)
- **Role-Based Access Control (RBAC):** Separate staff session cookie (`coffee_staff_sid`) with `staff` (Barista) and `admin` (Owner) roles.
- **Live Pickup Queue:** Real-time SSE ticket feed (`/api/staff/orders/stream`) with atomic status transitions (`paid` → `preparing` → `ready_for_pickup` → `completed`, or `canceled` with required reason).
- **Menu & Availability Management:** Baristas can toggle items `Sold Out` / `Restock`; Admins have full CRUD over menu items, prices, and image paths.
- **Phnom Penh Branches, Store Settings & Bot Sync:** Admins can toggle master store and individual Phnom Penh branches Open/Closed, sync Telegram bot commands, and manage staff accounts.

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Frontend (`apps/web`)** | React 19, TypeScript, Vite 6, Tailwind CSS 4, React Router 7, TanStack Query 5, Radix UI, Stripe Elements, Leaflet, Lucide Icons |
| **Backend (`apps/api`)** | Fastify 5, TypeScript, Drizzle ORM, PostgreSQL 16 (`pg`), Stripe Node SDK, Zod, Helmet, CORS, Rate Limit |
| **Shared (`packages/shared`)** | Shared Zod schemas, API types, order status enums, and integer-cent money helpers |
| **Testing** | Vitest, Testing Library (`jsdom`), Fastify `inject()` against real PostgreSQL, Playwright E2E |
| **Deployment** | Vercel (`vercel.json` + serverless `api/index.mjs`), or any Node.js 22 + PostgreSQL 16 host |

---

## Monorepo Structure

```text
telegram-bot/
├── api/
│   └── index.mjs                # Vercel serverless entrypoint (raw body preserved for Stripe webhooks)
├── apps/
│   ├── api/                     # Fastify 5 REST API, SSE hub, Drizzle schema & migrations
│   │   ├── src/
│   │   │   ├── config/          # Zod env validation + Stripe Sandbox fail-fast guard
│   │   │   ├── db/              # Drizzle schema, SQL migrations, seed script
│   │   │   ├── middleware/      # Customer/Staff auth, RBAC, CSRF Origin check
│   │   │   └── modules/         # auth, store, catalog, cart, orders, payments, staff, realtime, telegram
│   │   └── test/                # Unit & real PostgreSQL integration tests
│   └── web/                     # Shared React + Vite SPA (Telegram Mini App + Web + Staff Portal)
│       ├── public/assets/       # Brand logos and drink photography
│       ├── src/
│       │   ├── platform/        # Isolated Telegram WebApp vs. Web adapter
│       │   ├── design-system/   # Tokens, typography, and UI primitives
│       │   ├── features/        # auth, menu, cart, checkout, orders, map, staff
│       │   └── layouts/         # Adaptive CustomerShell & StaffShell
│       ├── test/                # Frontend unit & component tests
│       └── e2e/                 # Playwright full-stack E2E tests
├── packages/
│   └── shared/                  # Shared Zod schemas, types, and money helpers
├── docker/
│   └── init-test-db.sql         # Auto-creates `coffee_test` database alongside `coffee_dev`
├── docs/                        # Architecture, Design System, Deployment, Testing & Decision Log
├── docker-compose.yml           # Local PostgreSQL 16 container
├── vercel.json                  # Vercel build & rewrite configuration
└── .env.example                 # Environment variable template
```

---

## Getting Started

### Prerequisites
- **Node.js** `>= 22.14`
- **pnpm** `10+`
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

# 4. Run database migrations and seed starter menu + staff accounts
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
| `PORT` | API | API server port (default `3001`). |
| `NODE_ENV` | API | `development`, `test`, or `production`. |
| `DATABASE_URL` | API | PostgreSQL connection string (local Docker or managed Postgres/Supabase). |
| `TEST_DATABASE_URL` | Test | PostgreSQL connection string for integration tests (`coffee_test`). |
| `FRONTEND_ORIGIN` | API | Comma-separated allowed CORS origins (e.g., `http://localhost:5173`). |
| `COOKIE_SECURE` | API | `false` for local HTTP; `true` for HTTPS deployments. |
| `STRIPE_SECRET_KEY` | API | **Must start with `sk_test_`** (API refuses to boot with live keys). |
| `STRIPE_WEBHOOK_SECRET` | API | **Must start with `whsec_`** from Stripe CLI or Sandbox webhook settings. |
| `TELEGRAM_BOT_TOKEN` | API | Bot token from `@BotFather` (server-side only). |
| `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` | API | Max age for Telegram `initData` replay protection (default `900`). |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Seed | Initial Admin credentials. |
| `SEED_STAFF_EMAIL` / `SEED_STAFF_PASSWORD` | Seed | Initial Barista credentials. |
| `VITE_API_BASE_URL` | Web | Leave empty for Vite proxy / same-origin rewrites, or set full API origin. |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Web | **Must start with `pk_test_`** (frontend blocks live keys). |

---

## Stripe Sandbox & Telegram Setup

### Local Stripe Webhook Forwarding
```bash
stripe listen --forward-to localhost:3001/api/webhooks/stripe
```
Copy the printed `whsec_...` signing secret into `STRIPE_WEBHOOK_SECRET` in `.env` and restart the API.

### Telegram Mini App & Bot Commands (`@BotFather`)
1. Expose your local or deployed HTTPS storefront URL (e.g., via `cloudflared tunnel --url http://localhost:5173` or a Vercel deployment).
2. Add the HTTPS origin to `FRONTEND_ORIGIN` and set `TELEGRAM_BOT_TOKEN` (and optional `TELEGRAM_WEBHOOK_SECRET`) in `.env`.
3. Register the bot commands (`/start`, `/menu`, `/orders`, `/status`, `/locations`, `/hours`, `/help`), menu button, and webhook automatically by running:
   ```bash
   pnpm telegram:setup
   ```
4. For custom promotional banners on the menu page, drop up to 3 landscape images into `apps/web/public/assets/banners/` named `banner-1.webp`, `banner-2.webp`, and `banner-3.webp` (or `.jpg` / `.png`).

---

## Scripts & Testing

| Command | Description |
|---|---|
| `pnpm dev` | Run `@coffee/api` and `@coffee/web` concurrently |
| `pnpm dev:api` | Run Fastify API with hot reload (`tsx watch`) |
| `pnpm dev:web` | Run Vite dev server |
| `pnpm build` | Build `@coffee/shared`, `@coffee/api`, and `@coffee/web` |
| `pnpm typecheck` | Run TypeScript typechecking across all workspace packages |
| `pnpm test` | Run backend unit/PostgreSQL integration tests and frontend unit tests |
| `pnpm --filter @coffee/web test:e2e` | Run Playwright full-stack E2E tests |
| `pnpm db:generate` | Generate Drizzle SQL migrations from `schema.ts` |
| `pnpm db:migrate` | Apply pending database migrations |
| `pnpm db:seed` | Seed store settings, starter menu (9 drinks), and staff accounts |

---

## Deployment

The repository includes [`vercel.json`](vercel.json) and [`api/index.mjs`](api/index.mjs) for single-origin deployment on Vercel (serving `apps/web/dist` as static assets and routing `/api/*` to the compiled Fastify serverless handler), and also supports standalone Node.js (`node apps/api/dist/server.js`) on any PaaS or VPS.

For full production build steps, hosting trade-offs, webhook setup, and operational notes, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — System diagrams, database schema, auth flows, and order state machine
- [Design System](docs/DESIGN_SYSTEM.md) — Visual tokens, typography, and component guidelines
- [Deployment Guide](docs/DEPLOYMENT.md) — Local setup, asset replacement, hosting options, and webhook setup
- [Testing Checklist](docs/TESTING_CHECKLIST.md) — Automated test coverage and manual Telegram/Stripe verification steps
- [Decision Log](docs/DECISION_LOG.md) — Key architectural and product decisions
