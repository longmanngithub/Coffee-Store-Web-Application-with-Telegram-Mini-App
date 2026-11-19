# Testing & Verification Checklist — Coffee Store

> Last verified: 2026-11-19
> This document explicitly distinguishes between automated unit/integration tests, live headless-browser E2E checks, and manual checks requiring external Stripe Sandbox & Telegram Bot credentials.

---

## 1. Automated Unit & Real PostgreSQL Integration Tests (`pnpm test`)

### Backend (`apps/api` — Vitest + Fastify `inject()` + Docker PostgreSQL 16 `coffee_test`)
- [x] **Sandbox Env Guard** (`apps/api/test/env.test.ts` — 4 tests): rejects `sk_live_`, `rk_live_`, and invalid webhook secrets; parses multiple allowed `FRONTEND_ORIGIN` values.
- [x] **Telegram `initData` HMAC Verification** (`apps/api/test/telegram.test.ts` — 4 tests): accepts valid HMAC-SHA256 `initData`, rejects tampered payloads, rejects expired `auth_date`, rejects missing user fields.
- [x] **Authoritative Drink Pricing Engine** (`apps/api/test/pricing.test.ts` — 5 tests): exact USD cent calculations, rejects `Ice Level` and `Salted Cold Foam` on `Hot` drinks, rejects unavailable drinks/options, rejects invalid option IDs and duplicate single-select options.
- [x] **Full Backend Integration Suite** (`apps/api/test/api.integration.test.ts` — 4 tests against real PostgreSQL `coffee_test` + real Stripe webhook HMAC signature verification; Stripe PaymentIntent network calls & Telegram outbound `sendMessage` were stubbed/spied):
  - `/api/health`, `/api/store`, `/api/menu`, `/api/menu/caffe-latte`
  - Standalone Web register/login/logout (`HttpOnly` cookie + `Origin` protection)
  - Separate Telegram identity creation, `allowsWriteToPm` opt-in, Bearer auth
  - Cart CRUD (`POST`, `PATCH`, `DELETE`), order creation (`CF-1001`+), immutable order price snapshots after Admin price edit
  - Stripe Sandbox failure (`payment_intent.payment_failed`), safe retry, invalid webhook signature rejection (`400`), `payment_intent.succeeded` cart clearing + duplicate webhook idempotency
  - Staff vs. Admin RBAC (`401`/`403`), valid/invalid order state transitions, cancel reason requirement, Telegram DMs (`paid`, `ready_for_pickup`, `canceled`), store open/closed enforcement (`409 STORE_CLOSED`), and Admin staff user management

### Frontend (`apps/web` — Vitest + Testing Library + jsdom)
- [x] **Platform Detection Isolation** (`apps/web/test/platform.test.ts` — 3 tests): classifies empty `initData` as `web`, classifies non-empty `initData` as `telegram`.
- [x] **Publishable Key Guard** (`apps/web/test/stripe-guard.test.ts` — 3 tests): blocks `pk_live_`, identifies placeholders, accepts `pk_test_...`.
- [x] **Drink Configurator Behavior** (`apps/web/test/drink-configurator.test.tsx` — 1 test, mocked API): dynamic `Hot`/`Iced` toggling of `Ice Level` & `Salted Cold Foam`, live USD total & quantity updates, clean reset of iced-only selections on switch back to `Hot`.
- [x] **Staff Queue & Cancel Modal** (`apps/web/test/staff-orders.test.tsx` — 1 test, mocked API): `Start Preparing` state transition and cancel modal requiring non-empty reason.

---

## 2. Live Full-Stack Headless Chrome E2E Verification (`pnpm --filter @coffee/web test:e2e`)

Ran against live **Vite (`:5173`) + Fastify (`:3001`) + Docker PostgreSQL 16 (`coffee_dev`)** using `/Applications/Google Chrome.app` (`apps/web/e2e/store.spec.ts` — **3/3 tests passing**):

- [x] **Desktop Storefront, Configurator, Web Registration, Cart & Sandbox Checkout (`1280×800`):**
  - Menu renders 9 drinks, 3 categories, `Open for Pickup`, `42 Artisan Lane`, zero mobile bottom bar, zero uncaught `pageerror`.
  - Category tabs (`Cold Craft`) and search (`Latte`) filter accurately.
  - Drink configurator shows/hides `Ice Level` & `Salted Cold Foam`, computes `$8.00` live.
  - Unauthenticated `Add to Cart` redirects to `/auth?redirect=...` → Web account creation → returns to drink → cart updates quantity to 2 (`$16.00`) → checkout creates order (`CF-1001`+), expands Stripe test cards, surfaces honest `Stripe Sandbox Key Required` guard (when `.env` uses placeholder keys), cancels unpaid order, and verifies `Canceled` record in `/orders`.
- [x] **Staff & Admin Portal (`1280×800`):**
  - Admin login at `/staff/login` → verifies sidebar links & `Admin` role → toggles `Espresso` to `Sold Out` and restores `Restock` → verifies 9 drinks in `/staff/menu` and 2 staff accounts in `/staff/settings`.
- [x] **Compact Mobile Light & Dark Modes (`390×844`):**
  - Verifies bottom tab bar (`Menu`, `Cart`, `Orders`, `Sign In`), `scrollWidth <= innerWidth` (zero horizontal overflow), `Add to Cart` hit target `>= 44px` with zero overlap above bottom tab bar, and Dark Mode `#141210` / `#F2EDE4` tokens.

---

## 3. Manual Live Sandbox & Genuine Telegram Client Verification *(Pending Real Credentials)*

Once real Stripe Sandbox keys and a `@BotFather` bot token are placed in `.env`, run these manual end-to-end checks:

### A. Live Stripe Sandbox Checkout & Webhook Forwarding
- [ ] Set real `STRIPE_SECRET_KEY=sk_test_...`, `VITE_STRIPE_PUBLISHABLE_KEY=pk_test_...`, and `STRIPE_WEBHOOK_SECRET=whsec_...` (from `stripe listen`) in `.env`.
- [ ] Run `stripe listen --forward-to localhost:3001/api/webhooks/stripe` and `pnpm dev`.
- [ ] Complete checkout with Stripe test card `4000 0000 0000 0002` → verify inline error and clean retry without creating duplicate orders.
- [ ] Complete checkout with Stripe test card `4242 4242 4242 4242` → verify webhook marks order `paid`, clears cart, transitions UI to `/orders/:id`, and shows ticket in `/staff/orders`.
- [ ] Complete checkout with a 3DS test card (e.g., Stripe's `4000 0025 0000 3155`) in both desktop browser and Telegram mobile WebView.

### B. Genuine Telegram Mini App Client Verification (iOS / Android / Desktop)
- [ ] Expose local frontend via HTTPS (`cloudflared tunnel --url http://localhost:5173`) and update `FRONTEND_ORIGIN` + `TELEGRAM_BOT_TOKEN` in `.env` (restart `pnpm dev:api`).
- [ ] Point `@BotFather` Main Mini App, Bot Menu Button, and Direct Link to the HTTPS tunnel URL.
- [ ] Launch via Main Mini App, Menu Button, and Direct Link:
  - Confirm automatic silent sign-in (no `/auth` login screen), native `BackButton` behavior without duplicate web back links, Light/Dark theme chrome sync, and `safeAreaInset` clearance around notches/Dynamic Island.
  - Complete a simulated Stripe Sandbox payment inline inside the Telegram WebView without breaking out into Safari or losing session state.
  - Tap **Enable Pickup Alerts** on `/orders/:id` (`requestWriteAccess`), advance the ticket in `/staff/orders` (`Preparing` → `Ready for Pickup`), and confirm Telegram bot DMs arrive in the bot chat.
