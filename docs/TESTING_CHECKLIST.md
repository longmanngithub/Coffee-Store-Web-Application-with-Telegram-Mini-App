# Testing & Verification Checklist — Kampot Coffee

> Last verified: 2026-11-23
> This document explicitly distinguishes between automated unit/PostgreSQL integration tests, live headless-browser E2E checks, and manual checks requiring live external credentials.

---

## 1. Automated Unit & Real PostgreSQL Integration Tests (`pnpm test`)

### Backend (`apps/api` — Vitest + Fastify `inject()` + PostgreSQL 16 `coffee_test` — 83 tests across 13 files)

- [x] **Sandbox & Production Env Guard** (`apps/api/test/env.test.ts` — 7 tests): enforces `sk_test_`, rejects `sk_live_` / `rk_live_` / invalid `whsec_`, auto-appends `VERCEL_URL` & `VERCEL_PROJECT_PRODUCTION_URL` to `FRONTEND_ORIGINS`, enforces production `BETTER_AUTH_SECRET` & `TELEGRAM_WEBHOOK_SECRET`, and parses CutLuy & OPA configuration.
- [x] **Telegram `initData` & Login Widget Verification** (`apps/api/test/telegram.test.ts` — 14 tests): validates HMAC-SHA256 `initData` and widget hashes, rejects tampered payloads, rejects expired timestamps, and checks malformed user payloads.
- [x] **Authoritative Pricing, Allocation, Taxes & Unified Availability Engine** (`apps/api/test/pricing.test.ts` — 13 tests): computes exact USD cents, blocks iced-only options (`Ice Level`, `Salted Cold Foam`) on hot items, rejects unavailable items/options/outside-window schedules (`409 ITEM_UNAVAILABLE`), enforces multi-quantity modifier `maxQuantity` caps (`400 OPTION_MAX_QUANTITY_EXCEEDED`), multiplies option price deltas linearly, scales recipe BOM requirements across modifiers/cups, resolves scheduled base prices in precedence order, allocates configurable bundle prices & substitution surcharges with exact integer cent conservation, computes inclusive/exclusive synthetic staging taxes, service charges, discounts, tips, and KHR totals, enforces `allowSyntheticTaxRules` (`409 SYNTHETIC_TAX_RULE_BLOCKED` in live mode), and checks Module 5 pilot equipment/stock rules.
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
- [x] **Domain 1, OPA RBAC & Domain 2 PostgreSQL Integration Suite** (`apps/api/test/domain1.integration.test.ts` — 7 tests against real PostgreSQL `coffee_test`):
  - Kampot Coffee backfill reconciliation, `/api/auth/staff/me` (`roleName`, `platformRole: null`), deactivated `/api/platform/*` & `/api/discovery/*` (`404 ENDPOINT_DISABLED`), and historical `pickup_location_id = NULL` retention
  - Single-business Kampot Coffee boundary enforcement across path, `X-Merchant-Slug`, `X-Merchant-Id`, `?merchantSlug=`, and host/custom-domain selectors against stored `teststore` (`Test`) rows (`404`), Kampot two-branch RBAC isolation, and ordinary store/branch/staff/order operations without any `merchant_subscriptions` row
  - **D1** immediate `paid` queue start, **D2** Stripe Sandbox revenue/entitlement exclusion, CutLuy evidence verification, and manual Cash/External KHQR ledger
  - Email OTP, TOTP MFA + recovery codes, session revocation, guest KHR checkout, Khmer localization, privacy export/anonymization (without Sign in with Apple)
  - Custom RBAC lifecycle, removing a member from a role without deactivating their account or sessions, excluding platform owners from `/api/staff/customers`, bilingual Khmer search, CSV import/export, catalog reorder, and scheduled promo banners
  - **Domain 2 Slice 1 — Catalog & Branch Menus**: staff category/product/modifier creation & editing, Branch A vs Branch B visibility without duplicating `products` rows (`branch_product_overrides`), Web & Telegram Mini App branch menu filtering (`Cache-Control: no-store`), `409 ITEM_UNAVAILABLE` on branch-hidden cart add/patch/order, branch-switch cart revalidation, order & receipt snapshot immutability after post-order product/modifier/branch edits, and stored foreign merchant (`teststore`) + cross-tenant `branchId` isolation (`404 LOCATION_NOT_FOUND`)
  - **Domain 2 Slice 2 — Windows, Multi-Quantity Modifiers, Allergens & Recipe BOM**: Cambodia ICT daypart (`availableFromTime`/`availableUntilTime`) & seasonal (`startsAt`/`endsAt`) storefront gating + `409 ITEM_UNAVAILABLE` cart/checkout blocking + cart revalidation on window expiry; multi-quantity add-ons (`maxQuantity`, linear delta multiplication, `400 OPTION_MAX_QUANTITY_EXCEEDED`, `${qty}× ${label}` snapshot preservation after staff price/max-qty edits); bilingual allergen & dietary persistence; `product_recipe_items` BOM creation, stored foreign `optionValueId` rejection (`400 INVALID_RECIPE_OPTION`), and tenant RLS isolation
- [x] **Domain 2 Full Digital Commerce Suite (Modules 1–9, Single-Business Scoped)** (`apps/api/test/domain2.integration.test.ts` — 6 tests against real PostgreSQL `coffee_test` and disposable `coffee_rehearsal_tmp`):
  - **Migration `0008 -> 0009 -> 0010` Rehearsal & Backfill Isolation**: upgrades a disposable PostgreSQL database with pre-existing two-merchant option data and historical `order_item_options`, confirming Kampot-only backfill (`max_quantity = 4`, `dairy` allergen) and untouched second-merchant rows + historical receipts
  - **Batch 1–2 (M1–M5)**: allergen claim provenance (`unreviewed` vs `merchant_verified` + bound option value propagation), synthetic staging VAT (`isSyntheticStaging: true`), service charges, scheduled promo prices, single-use manager adjustment codes, `409 PRICE_CHANGED_RECONFIRM`, configurable combo bundles with proportional allocation & snapshots, and pilot equipment/stock blocking (`EQUIPMENT_UNAVAILABLE`, `INGREDIENT_OUT_OF_STOCK`)
  - **Batch 3 (M6–M7 & Deferred M8 Verification)**: Media Library `sharp` responsive WebP variants, `409 ASSET_IN_USE` delete guard, safe replacement URL propagation, CMS published/draft/future-scheduled filtering, redirects, XML sitemap, DNS TXT verification + `403 CUSTOM_DOMAIN_HTTPS_REQUIRED` HTTPS enforcement, in-store bilingual EN/KM search & branch finder, deactivated `/api/discovery/*` & `/api/platform/*` (`404 ENDPOINT_DISABLED`), and blocked foreign custom domain/slug (`404`)
  - **Batch 4 (M9)**: guest-to-customer cart merge (`POST /api/cart/merge`), Web + linked Telegram cart continuity, saved favorites (`/api/favorites`), and `POST /api/orders/:orderId/reorder` change diff review (`needs_review`) & confirmation (`added_to_cart`)
  - **Synthetic Tax Staging-vs-Live Enforcement**: confirms same `vat_synth_10` (`isSyntheticStaging: true`) rule adds staging VAT (`ALLOW_SYNTHETIC_TAX_RULES=true`) while live checkout (`ALLOW_SYNTHETIC_TAX_RULES=false`) excludes synthetic tax from totals, blocks `POST /api/orders` with `409 SYNTHETIC_TAX_RULE_BLOCKED` before creating orders/payments, and preserves recorded historical snapshots
  - **Combo Unit Cart & Checkout Integrity**: verifies auto-resolved default options on bundle add, atomic unit quantity & delete operations across `bundleInstanceKey`, `PUT /api/cart/bundles/:bundleInstanceKey` slot updates, `409 PRICE_CHANGED_RECONFIRM` when staff adjust bundle price post-add, and `409 BUNDLE_SELECTION_INVALID` / `BUNDLE_CONFIGURATION_CHANGED` blocking when staff alter slot eligibility

### Frontend (`apps/web` — Vitest + Testing Library + `jsdom` — 51 tests across 11 files)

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
- [x] **Domain 1 Single-Business Routing, Grouped RBAC, Staff Header & Domain 2 UI** (`apps/web/test/domain1-ui.test.tsx` — 15 tests): `ReceiptPrinter` verification classification & `USD`/`KHR` formatting, Kampot Coffee single-business path routing (`/m/kampot-coffee/*` vs normalized foreign slugs), `StaffRolesPage` Display/Permissions/Members tabs (with grouped/indented sub-permissions and confirmation modals for role deletion & member removal), `StaffShell` `Owner` role badge, bilingual Khmer CSV round-trip, `DOMPurify` banner XSS sanitization, `StaffAvailabilityPage` branch scope toggle (`setBranchProductOverride` without product duplication) & pilot equipment/stock controls, `MenuPage` `branchId` query forwarding, `CartPage` branch revalidation + `Switch Branch` recovery + **Combo Unit** grouping with `Change Combo` / `Remove Combo`, `DrinkDetailPage` borderless allergen alert / combined dynamic allergens / claim provenance (`Unreviewed metadata — confirm with barista` vs `Merchant-verified claim`) / filtered dietary tags / scheduled price badge / multi-quantity add-on stepper (`optionQuantities`) / Save Favorite, `AuthPage` responsive `Account` \| `Favorites` tab & `SavedFavoritesSection` (`Add to Bag` & `Remove`), collection links (`/drink/:slug`) & `StorefrontCmsPage` (`/pages/:slug`), `OrdersPage` reorder diff review modal, removal of Discover & Platform navigation/panels with redirects for `/discover`, `/platform`, and `/m/teststore` to Kampot Coffee menu, and outside-serving-window Add-to-Cart disablement.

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
