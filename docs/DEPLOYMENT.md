# Deployment & Local Operations Guide — Coffee Store

> Phase 9 — Deployment Preparation
> **Strict Sandbox Boundary:** No cloud or paid services are provisioned automatically. Production/staging deployments MUST continue using Stripe Sandbox (`sk_test_`, `pk_test_`, `whsec_`) unless a new explicit requirement enables real payments.

---

## 1. Local Development Quickstart

### Prerequisites
- Node.js `>=22.14` and `pnpm` (`12+`)
- Docker Desktop (for PostgreSQL 16 via `docker-compose.yml`)
- Optional for live external testing:
  - Stripe CLI (`brew install stripe/stripe-cli/stripe`) for local webhook forwarding
  - `cloudflared` or `ngrok` for a public HTTPS URL when testing inside Telegram mobile/desktop clients

### Setup Steps
```bash
# 1. Start PostgreSQL 16 (creates coffee_dev + coffee_test)
docker compose up -d --wait

# 2. Copy environment template and fill in your sandbox/bot credentials
cp .env.example .env

# 3. Install dependencies, migrate database, and seed starter menu + staff accounts
pnpm install
pnpm db:migrate
pnpm db:seed

# 4. Run Fastify API (:3001) + React Vite SPA (:5173) concurrently
pnpm dev
```

### Default Seeded Staff Credentials (Change in `.env` before deploying!)
- **Admin (Owner):** `SEED_ADMIN_EMAIL` (default `admin@coffee.local`) / `SEED_ADMIN_PASSWORD`
- **Staff (Barista):** `SEED_STAFF_EMAIL` (default `barista@coffee.local`) / `SEED_STAFF_PASSWORD`
- Staff portal URL: `http://localhost:5173/staff/login`

---

## 2. Custom Brand Logo & Drink Photography

Place your custom static assets in `apps/web/public/assets/` before building:
- **Logos:**
  - `apps/web/public/assets/brand/logo-light.svg` (Light mode)
  - `apps/web/public/assets/brand/logo-dark.svg` (Dark mode)
- **Drinks (4:5 `.webp` recommended):**
  - `apps/web/public/assets/drinks/espresso.webp`
  - `apps/web/public/assets/drinks/americano.webp`
  - `apps/web/public/assets/drinks/cappuccino.webp`
  - `apps/web/public/assets/drinks/flat-white.webp`
  - `apps/web/public/assets/drinks/caffe-latte.webp`
  - `apps/web/public/assets/drinks/caffe-mocha.webp`
  - `apps/web/public/assets/drinks/spanish-latte.webp`
  - `apps/web/public/assets/drinks/cold-brew.webp`
  - `apps/web/public/assets/drinks/iced-brown-sugar-espresso.webp`

*(Admins can also adjust any drink's `imagePath` in `/staff/menu`.)*

---

## 3. Production Build & Database Migration Sequence

```bash
# Build @coffee/shared, @coffee/api (dist/server.js), and @coffee/web (dist/)
pnpm build

# Apply pending Drizzle SQL migrations to target PostgreSQL instance
DATABASE_URL="postgresql://..." pnpm --filter @coffee/api db:migrate

# Run once on a fresh database to populate store settings, 9 drinks, and initial staff accounts
DATABASE_URL="postgresql://..." pnpm --filter @coffee/api db:seed
```

Start the compiled API server:
```bash
node apps/api/dist/server.js
```

---

## 4. Hosting Options & Trade-Offs (Approval Required Before Provisioning)

| Option | Components | Pros | Trade-Offs |
|---|---|---|---|
| **Option A — Managed PaaS *(Recommended)*** | **Frontend (`apps/web/dist`):** Cloudflare Pages or Vercel<br>**API (`apps/api`):** Render or Railway<br>**Database:** Managed PostgreSQL 16 | Automatic HTTPS certificates (required by Telegram & Stripe), zero server OS patching, built-in Postgres automated daily backups, fast global static CDN. | Separate frontend/backend origins require `COOKIE_SECURE=true`, `FRONTEND_ORIGIN=https://<web-domain>`, and `VITE_API_BASE_URL=https://<api-domain>`. |
| **Option B — Single VPS** | Ubuntu VPS + Docker Compose (`postgres:16`, Node 22 API, static frontend) + **Caddy** reverse proxy | Same-origin cookies (`VITE_API_BASE_URL` empty), predictable flat monthly VPS cost, zero cross-origin cookie friction. | You manage OS updates, Caddy/Docker monitoring, and offsite `pg_dump` cron backups yourself. |

> **Cross-origin cookie note for Option A:** When `apps/web` and `apps/api` live on different domains (e.g., `coffee.example.com` and `api.coffee.example.com`), serve the API on a **subdomain of the same parent domain** (so `SameSite=Lax` cookies still work) or keep both behind a single reverse proxy/CDN path (`/api/*` → API, `/*` → SPA).

---

## 5. Required Environment Variables & Sandbox Guard

| Variable | Target | Notes |
|---|---|---|
| `PORT` | API | Default `3001` (or platform-injected `$PORT`). |
| `NODE_ENV` | API | Set `production` when deployed. |
| `DATABASE_URL` | API | PostgreSQL connection string. |
| `FRONTEND_ORIGIN` | API | Exact HTTPS origin(s), comma-separated (e.g., `https://coffee.example.com`). |
| `COOKIE_SECURE` | API | Set `true` in HTTPS environments. |
| `STRIPE_SECRET_KEY` | API | **MUST start with `sk_test_`** (`env.ts` fails fast on `sk_live_`). |
| `STRIPE_WEBHOOK_SECRET` | API | **MUST start with `whsec_`** from your Stripe Sandbox webhook endpoint. |
| `TELEGRAM_BOT_TOKEN` | API | Secret token from `@BotFather`. Never expose to frontend. |
| `TELEGRAM_BOT_USERNAME` | API | Optional bot username (without `@`) for `t.me/<bot>?start=link_<code>` deep links. |
| `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS` | API | Default `900` (15 minutes). |
| `BETTER_AUTH_SECRET` | API | Random secret (`>= 32` chars); **required in production** (`env.ts` enforces). |
| `BETTER_AUTH_URL` | API | Set to production URL in Production (e.g., `https://coffee.example.com`); omit on Vercel Previews. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | API | Optional Google OAuth credentials (enables "Continue with Google"). |
| `FACEBOOK_CLIENT_ID` / `FACEBOOK_CLIENT_SECRET` | API | Optional Facebook Login credentials (enables "Continue with Facebook"). |
| `SMTP_USER` / `SMTP_PASS` | API | Optional Gmail SMTP credentials (Gmail address + Google App Password) for verification/password-reset emails (`SMTP_HOST` defaults to `smtp.gmail.com`, `SMTP_PORT` to `465`, `EMAIL_FROM` to `Kampot Coffee <SMTP_USER>`; logs links to console when unset). |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` | Seed | Initial Owner account; change password immediately. |
| `SEED_STAFF_EMAIL` / `SEED_STAFF_PASSWORD` | Seed | Initial Barista account; change password immediately. |
| `VITE_API_BASE_URL` | Web Build | Leave empty for same-origin proxy, or set `https://api.example.com`. |
| `VITE_STRIPE_PUBLISHABLE_KEY` | Web Build | **MUST start with `pk_test_`** (`stripe.ts` blocks `pk_live_`). |

---

## 6. External Webhook & `@BotFather` Configuration

### Stripe Sandbox Webhook Endpoint
1. In the Stripe Dashboard (**Test Mode / Sandbox**), create a webhook endpoint pointing to:
   `https://<your-api-domain>/api/webhooks/stripe`
2. Subscribe to events:
   - `payment_intent.succeeded`
   - `payment_intent.payment_failed`
   - `payment_intent.canceled`
3. Copy the `whsec_...` signing secret into `STRIPE_WEBHOOK_SECRET`.

### Telegram Bot (`@BotFather`)
1. Create your bot with `/newbot` and store the token in `TELEGRAM_BOT_TOKEN`.
2. Configure Mini App launch surfaces pointing to your **HTTPS** storefront URL (`https://<your-web-domain>/`):
   - **Main Mini App** (`/setdomain` / Bot Mini App settings in `@BotFather`)
   - **Bot Menu Button** (`/setmenubutton` → `Order Coffee` → `https://<your-web-domain>/`)
   - **Direct Link** (`/newapp` → `https://t.me/<your_bot>/<app_short_name>`)

---

## 7. Operations, Backups & Known MVP Limitations

- **Health Check:** Monitor `GET /api/health` (`200 { ok: true, database: "connected", stripeMode: "sandbox" }`).
- **Database Backups:** Enable automated daily snapshots on managed PostgreSQL (or schedule daily `pg_dump` to encrypted offsite storage on VPS).
- **Sandbox Order Spam Protection:** Because Stripe Sandbox accepts public test cards (`4242...`) without charging real money, keep the Admin **Accepting Pickup Orders (`isOpen`)** toggle off when the bar is not actively staffed, or share the staging URL privately while testing.
- **Auth & Account Linking:** Web Customers and Staff/Admin authenticate through Better Auth (Email/Password + optional Google & Facebook OAuth + Gmail SMTP verification/password-reset emails), Telegram Mini App auto-authenticates via `initData`, and customers can optionally link their Web and Telegram accounts via one-time codes or bot deep links. No live payment acceptance is enabled.
