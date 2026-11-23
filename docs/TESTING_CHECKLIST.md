# Testing & Verification Checklist — Kampot Coffee

> Last verified: 2026-11-23
> This document explicitly distinguishes between automated unit/PostgreSQL integration tests, live headless-browser E2E checks, and manual checks requiring live external credentials.

---

## 1. Automated Unit & Real PostgreSQL Integration Tests (`pnpm test`)

### Backend (`apps/api` — Vitest + Fastify `inject()` + PostgreSQL 16 `coffee_test` — 67 tests across 12 files)

- [x] **Sandbox & Production Env Guard** (`apps/api/test/env.test.ts` — 7 tests): enforces `sk_test_`, rejects `sk_live_` / `rk_live_` / invalid `whsec_`, auto-appends `VERCEL_URL` & `VERCEL_PROJECT_PRODUCTION_URL` to `FRONTEND_ORIGINS`, enforces production `BETTER_AUTH_SECRET` & `TELEGRAM_WEBHOOK_SECRET`, and parses CutLuy & OPA configuration.
- [x] **Telegram `initData` & Login Widget Verification** (`apps/api/test/telegram.test.ts` — 14 tests): validates HMAC-SHA256 `initData` and widget hashes, rejects tampered payloads, rejects expired timestamps, and checks malformed user payloads.
- [x] **Authoritative Pricing Engine** (`apps/api/test/pricing.test.ts` — 5 tests): computes exact USD cents, blocks iced-only options (`Ice Level`, `Salted Cold Foam`) on hot items, rejects unavailable items/options, and rejects duplicate single-select options.
- [x] **Auth Security Guard** (`apps/api/test/auth-security.test.ts` — 5 tests): enforces 10+ char password complexity & blocks weak/email passwords, strips privileged signup fields, enforces 5-attempt email+IP lockout, enforces per-IP burst rate limits, and prevents Telegram widget hash replay.
- [x] **Supabase Storage & Image Resolver** (`apps/api/test/storage.test.ts` — 5 tests): passes through null/Data URLs locally, rejects insecure `http://` and untrusted external origins, and routes uploads to `drinks/`, `foods/`, and `banners/` prefixes in Supabase Storage.
- [x] **CutLuy Bakong KHQR Gateway** (`apps/api/test/cutluy.test.ts` — 4 tests): creates KHQR payments, parses usage quota DTOs, and verifies timing-safe HMAC-SHA256 `X-CutLuy-Signature` webhook signatures.
- [x] **SSE Realtime Hub** (`apps/api/test/realtime.test.ts` — 1 test): isolates customer order streams while broadcasting to staff subscribers.
- [x] **Domain 1 Localization & Money Math** (`apps/api/test/domain1-i18n-money.test.ts` — 3 tests): Khmer/English fallback resolution, USD-to-KHR conversion, and rounding helpers.
- [x] **Domain 1 Payment Verification Rules** (`apps/api/test/domain1-payments-unit.test.ts` — 4 tests): Stripe Sandbox exclusion from real revenue/entitlements and verification state transitions.
- [x] **OPA RBAC Policy & Domain 2 Image Pipeline** (`apps/api/test/rbac-and-domain2.test.ts` — 5 tests): validates 36 permissions / 32 merchant permissions / 17 color swatches / tree implications, `sharp` WebP conversion, and direct `@open-policy-agent/opa-wasm` & `OPA_URL` HTTP evaluations across all 3 Rego entrypoints.
- [x] **Legacy Core PostgreSQL Integration Suite** (`apps/api/test/api.integration.test.ts` — 9 tests against real PostgreSQL `coffee_test`):
  - `/api/health`, `/api/store`, `/api/locations` (55 Phnom Penh branches), `/api/menu` (160 items, 13 categories, 3 promo banners)
  - Better Auth web sign-up, verification email, password reset, sign-out, and CSRF Origin protection
  - Telegram Mini App auth, cart CRUD, immutable order snapshots (`KC-1001`+), Stripe Sandbox retry/webhook HMAC idempotency, and OPA-backed Staff/Admin RBAC
  - Unpaid order cancellation, staff cancellation Telegram DM, and Admin staff account management
  - Cross-platform account linking (code & bot deep-link) and Admin `/api/staff/customers` directory
  - Web **Sign in with Telegram** deep-link polling, bot `/phone` contact sharing, SMTP order status emails, and Barista Issue Alerts (`POST /api/staff/orders/:orderId/alert`)
  - Modular category, option group, option value CRUD, custom image Data URLs, and cart pricing
  - CutLuy KHQR real payments, raw-body HMAC webhook verification (`payment.scanned` non-fulfilling vs `payment.completed`), idempotency, quota usage, and Stripe Sandbox fallback
  - SSE origin rejection before hijack, per-principal stream cap (`MAX_SSE_STREAMS_PER_PRINCIPAL = 5`), and Better Auth `cookieCache` bypass on mutations
- [x] **Domain 1, OPA RBAC & Domain 2 PostgreSQL Integration Suite** (`apps/api/test/domain1.integration.test.ts` — 5 tests against real PostgreSQL `coffee_test`):
  - Kampot Coffee backfill reconciliation, `/api/auth/staff/me` (`roleName`), platform operator isolation, and historical `pickup_location_id = NULL` retention
  - Second merchant onboarding via `/platform/*`, two-merchant/branch-scope/SaaS limit & suspension isolation
  - **D1** immediate `paid` queue start, **D2** Stripe Sandbox revenue/entitlement exclusion, CutLuy evidence verification, and manual Cash/External KHQR ledger
  - Email OTP, TOTP MFA + recovery codes, session revocation, guest KHR checkout, Khmer localization, privacy export/anonymization (without Sign in with Apple)
  - Custom RBAC lifecycle, removing a member from a role without deactivating their account or sessions, excluding platform owners from `/api/staff/customers`, bilingual Khmer search, CSV import/export, catalog reorder, and scheduled promo banners

### Frontend (`apps/web` — Vitest + Testing Library + `jsdom` — 41 tests across 11 files)

- [x] **Platform Detection & Fullscreen Handling** (`apps/web/test/platform.test.ts` — 4 tests): `web` vs `telegram` classification, `ready()`, `expand()`, `disableVerticalSwipes()`, safe-area CSS inset sums, and `fullscreenChanged` subscription.
- [x] **Publishable Key Sandbox Guard** (`apps/web/test/stripe-guard.test.ts` — 3 tests): blocks `pk_live_`, flags placeholders, accepts `pk_test_`.
- [x] **Drink Configurator, Guest Add-to-Bag & Admin Modular Menu** (`apps/web/test/drink-configurator.test.tsx` — 7 tests): dynamic `Hot`/`Iced` toggling of `Ice Level` & `Salted Cold Foam`, live USD total, automatic guest session creation on anonymous Add to Cart, binding edits, custom image upload, and inline option group/choice editing.
- [x] **Auth & Account Page** (`apps/web/test/auth-page.test.tsx` — 5 tests): Google/Facebook buttons, Forgot Password link, Telegram link code generation & verification resend, TMA Web-linking view, Telegram unlink + **Terms of Service** / **Privacy Policy** / **Compliance** links, and **Continue with Telegram** deep-link modal.
- [x] **Legal Hub & OpenFreeMap Helpers** (`apps/web/test/legal-and-map.test.tsx` — 5 tests): **Terms of Service**, **Privacy Policy**, **Compliance, Cookies & Allergens** pages, OpenFreeMap vector tile style URL & XSS-escaped marker/popup HTML, and Haversine nearest-open-branch detection.
- [x] **Slide-to-Confirm Pickup & Branch Editor** (`apps/web/test/pickup-and-branch-edit.test.tsx` — 3 tests): keyboard/pointer `SlideToConfirmPickup`, Admin branch edit via `api.locations.update`, and store pause confirmation modal.
- [x] **KHQR Matrix Encoder & CutLuy Checkout UI** (`apps/web/test/qrcode-and-checkout.test.tsx` — 3 tests): ISO 18004 QR matrix encoding, CutLuy inline KHQR SVG + scanned indicator, and graceful 402 quota fallback to Stripe Sandbox.
- [x] **Scroll Reset & Thermal Receipt Printer** (`apps/web/test/scroll-and-print.test.tsx` — 2 tests): route navigation scroll-to-top reset and thermal receipt print/render.
- [x] **Staff Pickup Queue & Barista Alerts** (`apps/web/test/staff-orders.test.tsx` — 2 tests): status progression, cancel modal reason requirement, `tel:` / `@username` contact chips, and barista issue alert dispatch.
- [x] **Admin Users & Customers Directory** (`apps/web/test/staff-users.test.tsx` — 2 tests): non-admin RBAC guard, customer KPI cards, platform filter, and detail modal.
- [x] **Domain 1 Multi-Tenancy, Grouped RBAC & Staff Header** (`apps/web/test/domain1-ui.test.tsx` — 5 tests): `ReceiptPrinter` verification classification & `USD`/`KHR` formatting, tenant path routing, `StaffRolesPage` Display/Permissions/Members tabs (with grouped/indented sub-permissions and confirmation modals for role deletion & member removal), `StaffShell` `Owner` role badge, bilingual Khmer CSV round-trip, and `DOMPurify` banner XSS sanitization.

---

## 2. Live Full-Stack Headless Chrome E2E (`pnpm --filter @coffee/web test:e2e`)

`apps/web/e2e/store.spec.ts` covers end-to-end Desktop (`1280×800`) storefront & staff flows and Compact Mobile (`390×844`) Light/Dark layout overflow/overlap checks against live Vite + Fastify + PostgreSQL. _(Note: `store.spec.ts` contains early-sprint assertions such as 9 starter drinks and old bottom-nav text labels; update selectors if re-running against the 160-item catalog and concentric floating dock.)_

---

## 3. Manual Live Sandbox & Genuine Telegram Client Verification

### A. Live Payment Gateways (Stripe Sandbox & CutLuy KHQR)

- [ ] Run `stripe listen --forward-to localhost:3001/api/webhooks/stripe` and test decline card `4000 0000 0000 0002`, success card `4242 4242 4242 4242`, and 3DS card `4000 0025 0000 3155`.
- [ ] With `CUTLUY_API_KEY` & `CUTLUY_WEBHOOK_SECRET` configured, scan a generated KHQR code in a Cambodian banking app, confirm `payment.scanned` leaves order `pending_payment`, and confirm `payment.completed` advances order to `paid` and opens the thermal receipt popup.

### B. Genuine Telegram Mini App & Bot Client (iOS / Android / Desktop)

- [ ] Run `pnpm telegram:setup` against the HTTPS deployment URL and verify all 8 bot commands (`/start`, `/menu`, `/orders`, `/status`, `/phone`, `/locations`, `/hours`, `/help`).
- [ ] Verify automatic `initData` sign-in, `safeAreaInset` clearance, Light/Dark chrome color sync, `WebApp.requestContact()` 1-tap phone sync, **Enable Pickup Alerts** (`requestWriteAccess`), and single-message receipt edits (`editMessageText`) through customer **Slide to Confirm Pickup** (`completed`).
