# Deployment & Local Operations Guide — Kampot Coffee

> Last updated: 2026-12-17
> **Payment Boundaries:** Stripe integration strictly enforces **Stripe Sandbox (`sk_test_`, `pk_test_`, `whsec_`)** at boot and in the browser. Real USD/KHR payments run through optional **CutLuy Bakong KHQR** (`provider_evidence_received` on webhook) or staff-verified Cash/External KHQR recorded in `payment_verifications`.

---

## 1. Local Development Quickstart

### Prerequisites
- **Node.js** `>= 22.14` and **pnpm** (`10+` / `12+`)
- **Docker Desktop** (for local PostgreSQL 16 & Redis 7 via `docker-compose.yml`)
- Optional for live external testing:
  - **Stripe CLI** (`brew install stripe/stripe-cli/stripe`) for local webhook forwarding
  - **`cloudflared`** or **`ngrok`** for a public HTTPS URL when testing inside Telegram mobile/desktop clients

### Setup Steps

#### Option A — Full-Stack Docker Compose (Recommended One-Command Local Stack)
Runs all 6 services (`postgres`, `redis`, `db-init`, `api`, `worker`, `web`) with live bind-mount hot reload, automatic first-boot migrations (`0000_unified_baseline.sql` + `0002_integrations_vault.sql`), and automatic seeding (`FORCE_SEED=1` to re-seed):

```bash
# 1. Copy environment template (third-party secrets are optional and can be managed live at /staff/integrations)
cp .env.example .env

# 2. Build and launch postgres, redis, db-init, api (:3001), worker, and web (:5173)
docker compose up -d --build --wait
```

#### Option B — Docker Infra + Local Host `pnpm dev`
```bash
# 1. Start PostgreSQL 16 (provisions coffee_dev and coffee_test databases) and Redis 7
docker compose up -d --wait postgres redis

# 2. Copy environment template and fill in credentials
cp .env.example .env

# 3. Install dependencies, apply Drizzle SQL migrations (0000_unified_baseline.sql + 0002_integrations_vault.sql), and seed database
pnpm install
pnpm db:migrate
pnpm db:seed

# 4. Run Fastify API (:3001) and React Vite SPA (:5173) concurrently
pnpm dev
```

### Default Seeded Credentials (Change in `.env` before deploying!)
- **Admin (Owner):** `SEED_ADMIN_EMAIL` (default `admin@coffee.local`) / `SEED_ADMIN_PASSWORD`
- **Staff (Barista):** `SEED_STAFF_EMAIL` (default `barista@coffee.local`) / `SEED_STAFF_PASSWORD`
- **Demo Multi-Role Staff (`KampotStaff123!`):** `owner.demo@kampotcoffee.kh`, `manager.bkk1@kampotcoffee.kh`, `dispatch.pp@kampotcoffee.kh`, `driver.bkk1@kampotcoffee.kh`, `cashier.bkk1@kampotcoffee.kh`, `barista.tk@kampotcoffee.kh`, `finance@kampotcoffee.kh`
- **Demo Customers (`KampotUser123!`):** `dara@kampotcoffee.kh`, `sophea@kampotcoffee.kh`
- **Staff Portal URL:** `http://localhost:5173/staff/login`

---

## 2. Brand Logos, Promo Banners, Combos & Product Photography

Brand logos remain static SVGs in `apps/web/public/assets/brand/`, while **160 product images**, **3 promotional banners**, **4 combo deal images**, and **44 ingredient images** are persisted in PostgreSQL and hosted via **Supabase Storage** in production (or optimized Data URLs locally).

- **Static Brand Logos:**
  - `apps/web/public/assets/brand/logo-light.svg`
  - `apps/web/public/assets/brand/logo-dark.svg`
- **Bulk Seed Assets (`apps/api/src/db/seed-assets/`):**
  - `drinks/` — 4:5 or 1:1 `.webp`/`.png`/`.jpg` matching drink slug (e.g., `caffe-latte.webp`)
  - `foods/` — bakery, breakfast, sandwich, cake & parfait photography matching food slug
  - `banners/` — `banner-1.webp`, `banner-2.webp`, `banner-3.webp` (~1600×700 px)
  - `combos/` — combo deal artwork matching `product_bundles.slug` (`afternoon-matcha-treat.webp`, `iced-duo-for-two.webp`, `kampot-morning-pairing.webp`, `workday-bistro-box.webp`)
  - `ingredients/` — ingredient photos matching `inventory_items.item_code`

```bash
# Upload/seed images into Supabase Storage (drinks/, foods/, banners/, combos/, ingredients/) or PostgreSQL Data URLs:
pnpm db:seed-images

# Or specify custom directories:
pnpm db:seed-images /path/to/drinks --foods-dir /path/to/foods --banners-dir /path/to/banners --combos-dir /path/to/combos --ingredients-dir /path/to/ingredients

# Inspect which seeded products still lack custom photos:
pnpm --filter @coffee/api db:seed-images --list-missing
```

Admins can also upload or replace individual product photos directly inside `/staff/menu` via `ImageUploadField`.

---

## 3. Production Build & Database Migration Sequence

```bash
# Build @coffee/shared, @coffee/api (dist/server.js, dist/vercel.js, dist/worker.js), and @coffee/web (dist/)
pnpm build

# Apply Drizzle SQL migrations (0000_unified_baseline.sql + 0002_integrations_vault.sql; rollout against live shared DB requires approval)
DATABASE_URL="postgresql://..." pnpm db:migrate

# Idempotent Kampot Coffee platform tenancy backfill (safe on existing DBs; `db:seed` also runs `runDomain1Backfill`)
DATABASE_URL="postgresql://..." pnpm --filter @coffee/api db:backfill-platform

# (Optional — only if multi-tenant platform routes are re-enabled) Grant Platform Operator role explicitly to a Better Auth account
DATABASE_URL="postgresql://..." pnpm --filter @coffee/api tsx src/db/grantPlatformOperator.ts <email> platform_super_admin

# Seed store settings, 55 Phnom Penh branches, 13 categories, 160 items, 43 inventory items, BOM recipes, branch FEFO lots, loyalty/pass plans & staff accounts
DATABASE_URL="postgresql://..." pnpm db:seed

# Dry-run or clean up expired unpaid checkout reservations for idle branches
DATABASE_URL="postgresql://..." pnpm --filter @coffee/api expire-unpaid --dry-run
```

To run the standalone Node.js API server directly:
```bash
node apps/api/dist/server.js
```

---

## 4. Production Hosting Topology & CI/CD

### Current Production Architecture (Vercel + Supabase)
- **Frontend + Serverless API (`vercel.json` + `api/index.mjs`):**
  - `pnpm build` compiles `packages/shared`, bundles `apps/api/dist/vercel.js` (with `@coffee/shared` inlined by `tsup` for Node serverless compatibility), and outputs `apps/web/dist`.
  - `api/index.mjs` exports `config = { api: { bodyParser: false } }` so Fastify receives unmodified raw `Buffer` bodies for Stripe and CutLuy webhook signature checks.
  - `vercel.json` enforces `Content-Security-Policy` (restricting `frame-ancestors 'self' https://web.telegram.org https://*.telegram.org`, allowing MapLibre worker/tiles and Stripe), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`, static caching, and rewrites `/api/*` → `/api/index.mjs` and SPA routes → `/index.html`.
- **Database & Storage (Supabase):**
  - Managed PostgreSQL 16 connected via Supabase Pooler (`DATABASE_URL`), with Row-Level Security (`.enableRLS()`) enabled on all application tables.
  - Public Supabase Storage bucket (`SUPABASE_STORAGE_BUCKET`, `drink-images` by default) organized into `drinks/`, `foods/`, `banners/`, `combos/`, and `ingredients/` prefixes (`storage.ts`).
  - Staff checklist photo evidence uses either PostgreSQL private storage (`db_private`, automatic fallback when omitted) or a separate non-public `SUPABASE_PRIVATE_EVIDENCE_BUCKET` (never `SUPABASE_STORAGE_BUCKET`).
  - **Supabase Free-Tier Keep-Alive (Dual Scheduled Prevention):** Supabase pauses Free-tier projects after 7 days of inactivity. To prevent unexpected pauses, `GET`/`POST /api/internal/cron/keep-alive` performs real PostgreSQL table reads, records a `scheduler_runs` heartbeat (`job_name = 'supabase_keep_alive'`, 60s cooldown), and optionally pings Supabase Storage. It is scheduled redundantly via **Vercel Schedules** (`vercel.json` `schedules.supabase-keep-alive`: `0 3 */2 * *`, every 2 days at 03:00 UTC) and **GitHub Actions** (`.github/workflows/supabase-keep-alive.yml`: `0 4 */2 * *`, every 2 days at 04:00 UTC). Ensure `CRON_SECRET` is configured in both Vercel Project Secrets and GitHub Actions Secrets (plus optional `APP_URL` repo variable if using a custom domain).
- **GitHub Actions CI/CD (`.github/workflows/ci.yml`):**
  - `vercel.json` sets `git.deploymentEnabled.main: false` so pushes to `main` are gated by CI first.
  - Supports `push` to `main`, `pull_request` to `main`, and manual `workflow_dispatch`, with branch concurrency control (cancels stale PR runs; never cancels in-flight `main` deploys).
  - `verify` job spins up `postgres:16-alpine` (`coffee_test`), runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm build`, and `pnpm test`.
  - `deploy` job runs on `push`/`workflow_dispatch` to `main` only after `verify` passes:
    1. Automatically runs Drizzle DB migrations (`src/db/migrate.ts`) when `DATABASE_URL` is set in GitHub Actions secrets (skips gracefully otherwise).
    2. Pulls Vercel production env (`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`), runs `vercel build --prod`, and deploys via `vercel deploy --prebuilt --prod`.
    3. Smoke-tests `${DEPLOY_URL}/api/health` with retries.
    4. Automatically syncs Telegram commands, webhook, and chat menu button (`src/modules/telegram/setupBot.ts`) when `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` (plus optional `TELEGRAM_WEBHOOK_URL` / `FRONTEND_ORIGIN`) are set in GitHub Actions secrets.

### Alternative Hosting Options
- **Managed PaaS Split:** Static CDN (`apps/web/dist`) + Render/Railway Node service (`apps/api/dist/server.js`) + Managed Postgres (serve API on a same-parent subdomain or behind one reverse proxy so `SameSite=Lax` cookies work cleanly).
- **Single VPS:** Ubuntu VPS + Docker Compose (`postgres:16`, Node 22 API, static SPA) + Caddy auto-HTTPS.

---

## 5. Complete Environment Variables Reference

| Variable | Target | Notes |
|---|---|---|
| `PORT` / `NODE_ENV` | API | Default `3001`; set `production` when deployed. |
| `DATABASE_URL` | API | PostgreSQL connection string (local Docker or Supabase pooler). |
| `TEST_DATABASE_URL` | Test | PostgreSQL connection string for integration tests (`coffee_test`). |
| `FRONTEND_ORIGIN` | API | Comma-separated exact HTTPS origin(s). `env.ts` also appends `VERCEL_URL` & `VERCEL_PROJECT_PRODUCTION_URL`. |
| `COOKIE_SECURE` | API | Set `true` in HTTPS environments (defaults to `true` when `NODE_ENV=production`). |
| `BETTER_AUTH_SECRET` | API | Random secret (`>= 32` chars); **enforced fail-fast in production**. |
| `BETTER_AUTH_URL` | API | **Required in production (`NODE_ENV=production`)** — canonical HTTPS origin preventing Host header poisoning (e.g. `https://kampot.coffee`). |
| `INTEGRATIONS_MASTER_KEY` | API | Optional AES-256-GCM master key (64-char hex or base64 32-byte key) encrypting `/staff/integrations` secrets (`integration_provider_configs`); derives deterministically via HKDF-SHA256 from `BETTER_AUTH_SECRET` when omitted. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | API | Optional Google OAuth credentials (overridable live via `/staff/integrations`). |
| `FACEBOOK_CLIENT_ID` / `FACEBOOK_CLIENT_SECRET` | API | Optional Facebook OAuth credentials (overridable live via `/staff/integrations`). |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM` | API | Optional Gmail SMTP (App Password) for verification, reset, order status & barista alert emails (`smtp.gmail.com:465` default; hot-reloadable via `/staff/integrations`). |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | API | Optional at boot; when set **MUST start with `sk_test_`** and **`whsec_`** (live keys are always rejected; hot-reloadable via `/staff/integrations`). |
| `CUTLUY_API_KEY` / `CUTLUY_WEBHOOK_SECRET` / `CUTLUY_BASE_URL` | API | Optional CutLuy Bakong KHQR credentials (`https://cutluy.com` default; hot-reloadable via `/staff/integrations`). |
| `TELEGRAM_BOT_TOKEN` | API | Optional at boot; secret token from `@BotFather`. Never expose to frontend (hot-reloadable via `/staff/integrations`). |
| `TELEGRAM_WEBHOOK_SECRET` | API | Optional at boot (`>= 16` chars when set); validated on `POST /api/webhooks/telegram` (hot-reloadable via `/staff/integrations`). |
| `TELEGRAM_WEBHOOK_URL` / `TELEGRAM_BOT_USERNAME` | API | Optional webhook URL override and bot username (without `@`) for deep links (overridable via `/staff/integrations`). |
| `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` | API | Replay protection window in seconds (default `900`). |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_STORAGE_BUCKET` | API / Seed | Optional; enables `sharp`-optimized WebP public catalog CDN uploads (`drink-images` bucket default; hot-reloadable via `/staff/integrations`). |
| `SUPABASE_PRIVATE_EVIDENCE_BUCKET` | API | Optional dedicated **non-public** Supabase bucket for staff checklist evidence (distinct from `SUPABASE_STORAGE_BUCKET`); falls back cleanly to `db_private` PostgreSQL storage when unset and fails safely if misconfigured publicly. |
| `ACTIVE_MERCHANT_SLUG` | API | Single-business deployment lock (`kampot-coffee` default). |
| `EQUIPMENT_TELEMETRY_SECRET` | API | Optional shared secret for `X-Equipment-Telemetry-Token` device telemetry webhook authentication (overridable via `/staff/integrations`). |
| `CRON_SECRET` | API | Bearer / `x-cron-secret` token protecting `/api/internal/cron/keep-alive`, `/api/internal/cron/expire-unpaid-orders`, `/api/internal/cron/staff-ops-checklists`, `/api/internal/cron/cleanup-delivery-locations`, and `/api/internal/cron/process-notifications`. |
| `ALLOW_SYNTHETIC_TAX_RULES` | API | Staging tax flag (defaults `true` outside `production`, `false` in `production` until statutory tax sign-off). |
| `ALLOW_STAGING_LOYALTY_RULES` | API | Staging loyalty & drink-pass promotion flag (defaults `true` outside `production`, `false` in `production` until live reward approval). |
| `ALLOW_STAGING_STAFF_OPS_RULES` | API | Staging staff operations / payroll fixture flag (defaults `true` outside `production`, `false` in `production` until policy sign-off). |
| `OPA_URL` / `OPA_POLICY_PATH` | API | Optional external Open Policy Agent HTTP sidecar URL and decision path (`/v1/data/coffee/rbac` default); uses in-process compiled `rbac.wasm` when unset. |
| `REDIS_URL` / `REDIS_KEY_PREFIX` | API | Shared Redis/Valkey connection string (`redis://` or `rediss://`) for distributed rate limits, lockouts & one-time replay guards; **required in production (`NODE_ENV=production`)**. |
| `NOTIFICATION_WORKER_POLL_MS` / `_BATCH_SIZE` / `_CONCURRENCY` / `_LEASE_SECONDS` | Worker | Standalone durable notification worker tuning (`1500` ms, `25` jobs, `5` concurrent, `60` s lease defaults). |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Seed | Initial Owner credentials. |
| `SEED_STAFF_EMAIL` / `SEED_STAFF_PASSWORD` | Seed | Initial Barista credentials. |
| `VITE_API_BASE_URL` | Web Build | Leave empty for Vite proxy / Vercel same-origin rewrites, or set full API origin. |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Web Build | Optional fallback; **MUST start with `pk_test_`** (`stripe.ts` blocks `pk_live_` and also reads runtime publishable keys configured via `/staff/integrations` through `/api/payments/providers`). |

---

## 5b. Shared Rate-Limit Store, Vercel Secret Setup, Worker & Cron Jobs

- **Shared Rate Limits & Lockouts (`REDIS_URL`):** All HTTP route rate limits (`@fastify/rate-limit`, including OwnTracks per-device throttling), auth endpoint bursts, email+IP failed-login lockouts, OTP send/verify counters, and Telegram widget one-time hash replay protection share one Redis/Valkey store via atomic Lua/`SET NX PX` scripts with SHA-256 hashed scope keys. See [OPERATIONS_RUNBOOK.md](OPERATIONS_RUNBOOK.md) for failure modes and production deployment.
- **Configuring `REDIS_URL` and `CRON_SECRET` on Vercel:**
  - Add both as **Secret** environment variables in **Vercel Dashboard → Project Settings → Environment Variables** (or via CLI `vercel env add REDIS_URL production --type secret < file` and `vercel env add CRON_SECRET production --type secret < file`), then redeploy.
  - Because `apps/api` connects with `ioredis`, `REDIS_URL` **must** start with `redis://` or `rediss://`. If using **Upstash Redis** via Vercel Marketplace, copy the TLS TCP `rediss://` endpoint URL—do **not** use the `https://` `UPSTASH_REDIS_REST_URL` / `KV_REST_API_URL` REST URL.
  - Generate a random `CRON_SECRET` (`openssl rand -hex 32`); internal cron endpoints validate `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret: <CRON_SECRET>` with `crypto.timingSafeEqual`. Note that `/api/internal/cron/keep-alive`, `/api/internal/cron/expire-unpaid-orders`, `/api/internal/cron/cleanup-delivery-locations`, and `/api/internal/cron/staff-ops-checklists` accept `GET` and `POST`, whereas `/api/internal/cron/process-notifications` accepts **`POST` only**.
- **Runtime Configuration Vault (`/staff/integrations`):** Owners or staff with `merchant.integrations.manage` can configure, rotate, reveal (15-second auto-remask, audited), and test Stripe Sandbox, CutLuy KHQR, Telegram Bot, Gmail SMTP, Supabase Storage, Social OAuth, and Automation & Security credentials directly from the Staff Portal without redeploying `.env`. Precedence is `vault > .env > unset`, and updates publish Redis invalidation events across instances.
- **Durable Order Notification Worker (`node apps/api/dist/worker.js`):** Order status updates (Telegram & Email) and barista/exception issue alerts enqueue rows into PostgreSQL `notification_deliveries` inside the same database transaction as the order state change. Run the dedicated worker alongside long-lived Node API processes (or schedule `POST /api/internal/cron/process-notifications` on cron/VPS), plus automated schedulers for `cleanup-delivery-locations` (`<= 15m`), `expire-unpaid-orders` (`<= 5m`), and `staff-ops-checklists`.

---

## 6. External Webhook & `@BotFather` Configuration

### Stripe Sandbox Webhook Endpoint
1. In Stripe Dashboard (**Test Mode / Sandbox**), create a webhook endpoint pointing to:
   `https://<your-domain>/api/webhooks/stripe`
2. Subscribe to: `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`.
3. Copy `whsec_...` into `STRIPE_WEBHOOK_SECRET`.

### CutLuy Bakong KHQR Webhook Endpoint
1. In your CutLuy dashboard, set the webhook URL to:
   `https://<your-domain>/api/webhooks/cutluy`
2. Configure `CUTLUY_API_KEY` and `CUTLUY_WEBHOOK_SECRET` (verified via HMAC-SHA256 `X-CutLuy-Signature`).

### Telegram Bot (`@BotFather` + `pnpm telegram:setup`)
1. Create your bot with `/newbot` in `@BotFather` and set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME`.
2. Run:
   ```bash
   pnpm telegram:setup
   ```
   This calls `setMyCommands` (registering `/start`, `/menu`, `/orders`, `/status`, `/phone`, `/locations`, `/hours`, `/help`), `setWebhook` (with `TELEGRAM_WEBHOOK_SECRET`), and `setChatMenuButton` pointing to your HTTPS storefront URL. (Admins can also re-sync commands anytime from `/staff/settings`.)

---

## 7. Operations & Health Verification

- **Health Check:** `GET /api/health` returns `200 { ok: true, database: "connected", stripeMode: "sandbox" }`.
- **Database Backups:** Enable automated daily snapshots on Supabase Postgres (or daily `pg_dump` on self-hosted VPS).
- **Reporting & Legacy Evidence Guardrails:** Reporting queries (`/api/staff/reports/*`) validate calendar dates (`400` on impossible dates), run inside `Asia/Phnom_Penh` ICT windows supported by composite indexes in `0000_unified_baseline.sql`, log `reports.csv.exported`, and enforce strict branch & effective OPA RBAC permissions; running legacy checklist evidence cleanup inspects `storefront_pages.sections_json` and SEO preview URLs so published pages keep shared objects intact.
- **Store & Branch Controls:** Admins can toggle individual Phnom Penh branches or pause ordering store-wide from `/staff/settings` when bars are unstaffed.
- **Delivery & OwnTracks Cleanup:** Live delivery (`delivery_enabled`) defaults off per branch and requires physical iOS/Android OwnTracks verification ([DRIVER_SETUP_GUIDE.md](DRIVER_SETUP_GUIDE.md)) and live scheduler setup (`<= 15 min` interval calling `/api/internal/cron/cleanup-delivery-locations` for TTL `driver_latest_locations` cleanup) before enabling live customer tracking.
