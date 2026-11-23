# Project Decision Log — Kampot Coffee

> Last updated: 2026-11-23 (Domain 1 SaaS, OPA RBAC Engine & Domain 2 FOSS Upgrades Implemented)
> Rule: Never reinterpret a **Proposed** item as **Confirmed** without explicit user approval.

---

## 1. Confirmed

| Area | Decision |
|---|---|
| **Brand & Identity** | Rebranded from generic `Coffee` to **Kampot Coffee** (Phnom Penh, Kingdom of Cambodia), with order numbers `KC-1001`+ (`order_number_seq`). |
| **Operational Model & Fulfillment** | Real specialty coffee and artisan bistro pickup orders prepared by store staff across **55 Phnom Penh pickup locations** (`pickup_locations`), **ASAP counter pickup only** (no delivery couriers or scheduled slots). |
| **Catalog Expansion (160 Items)** | Expanded from the 9-drink starter menu to **160 prepared beverages and artisan bistro food items across 13 categories**: 8 drink categories (*Espresso Classics, Milk & Signature, Shaken Espresso, Cold Craft, Mocha & Cacao, Matcha & Tea, Glacier Frappes, Botanical Coolers*) and 5 food categories (*Hot Breakfast, Bakery & Pastries, Sandwiches & Bistro, Sweet Treats & Cakes, Oatmeal & Parfaits*). |
| **Modular Customizations** | 8 shared option groups (`temperature`, `size`, `milk`, `sweetness`, `ice_level`, `addon`, `warming`, `food_addons`) dynamically bound per product (`product_option_groups`), with iced-only guards (`ice_level`, `salted_cold_foam`), recipe presets, inline option CRUD in `/staff/menu`, and free-text barista notes up to 200 chars. |
| **Platform Architecture** | Single shared React 19 + Vite 6 SPA adapting between **Telegram Mini App** and **Standalone Web** via isolated `apps/web/src/platform/`, backed by a Fastify 5 modular monolith and PostgreSQL 16 (Drizzle ORM). |
| **Authentication & Account Linking** | Migrated Web/Staff auth to **Better Auth** (Email/Password with 10+ char complexity policy, strength meter, 5-attempt lockout, Gmail SMTP verification & password reset, optional Google & Facebook OAuth). Added **Sign in with Telegram** on Web (`t.me/<bot>?start=login_<token>` deep-link approval), silent TMA `initData` HMAC-SHA256 verification, and **Cross-Platform Account Linking** (`account_link_tokens` one-time codes & deep links). |
| **Verified Phone & Barista Alerts** | Checkout requires `contactPhone`, backed by 1-tap `Use Telegram Phone` (`WebApp.requestContact`) in TMA and `/phone` (`request_contact: true`) in Bot chat. Staff Queue exposes `tel:` links, `@username` chips, and **Alert Customer…** (`POST /api/staff/orders/:orderId/alert`) with rush-hour presets delivered via Telegram DM, email, and SSE. |
| **Dual Payment Architecture** | Retained **Stripe Sandbox ONLY** (`sk_test_` / `pk_test_` / `whsec_` fail-fast guards) for card checkout, and added optional **CutLuy Bakong KHQR** (`POST /api/orders/:orderId/cutluy-payment`) for real Cambodian USD KHQR payments with inline ISO 18004 SVG QR rendering, raw-body `X-CutLuy-Signature` HMAC webhooks (`payment.scanned` non-fulfilling vs `payment.completed`), and automatic fallback to Stripe Sandbox on quota/config limits. |
| **Maps & Pickup Location UX** | Replaced raster Leaflet with **MapLibre GL JS + OpenFreeMap** (`tiles.openfreemap.org`) vector maps + Nominatim Phnom Penh geocoding, browser-only GPS nearest-open-branch Haversine sorting, dynamic prep/travel ETA (`packages/shared/src/eta.ts`), and Foodpanda-style pull-down map sheet + **Slide to Confirm Pickup** (`POST /api/orders/:orderId/confirm-pickup`) + animated **Thermal Receipt Printer** on Order Detail. |
| **Realtime, Bot & Emails** | Added in-process **SSE** (`OrderRealtimeHub` with origin checks and max 5 streams/principal), **single-message editable Telegram receipts** (`telegram_chat_id` + `telegram_message_id` edited via `editMessageText` through `paid` → `preparing` → `ready_for_pickup` → `completed` / `canceled`), 8 Telegram bot commands (`/start`, `/menu`, `/orders`, `/status`, `/phone`, `/locations`, `/hours`, `/help`), and Nodemailer Gmail SMTP order emails. |
| **Media & Storage Architecture** | Upgraded from static `public/assets/drinks/` paths to PostgreSQL/CDN-backed media: direct image upload (`ImageUploadField`) and bulk seeder (`pnpm db:seed-images`) store files in **Supabase Storage** (`drink-images` bucket separated into `drinks/`, `foods/`, and `banners/` folders) when configured, falling back cleanly to optimized PostgreSQL Data URLs locally. |
| **Staff & Admin Portal (`/staff/*`)** | Expanded from 4 to 6 routes protected by Better Auth RBAC: `/staff/dashboard` (KPIs & CutLuy quota), `/staff/orders` (live SSE queue + barista alerts), `/staff/availability` (quick sold-out toggles), `/staff/menu` (Admin modular catalog & image CRUD), `/staff/users` (Admin customer directory + platform filter), and `/staff/settings` (store status, 55-branch editor, Telegram bot sync, staff accounts). |
| **Design System & Motion** | Evolved to Kampot emerald-cedar (`#007A3D` Light / `#1FA362` Dark) over clean botanical stone (`#F9FAF8` Light / `#0D120F` Dark) with `Plus Jakarta Sans` + `Fraunces` typography, concentric floating bottom dock with center pop-out Map FAB, animated category dropdown, layout-matched `PageSkeletons`, and Apple Design Skill audits (`docs/APPLE_DESIGN_AUDIT.md`). |
| **Database Security (RLS)** | Enabled PostgreSQL Row-Level Security (`.enableRLS()`) on all 28 Drizzle tables (`0001`–`0005`) to block unauthorized PostgREST/anon access on Supabase. |
| **Hosting & CI/CD** | Deployed on **Vercel** (`vercel.json` + serverless `api/index.mjs`, bundling `@coffee/shared`) + **Supabase PostgreSQL & Storage**, with automatic Vercel Git pushes disabled in favor of **GitHub Actions CI/CD** (`.github/workflows/ci.yml`) gating production deploys behind typecheck, build, and real PostgreSQL integration tests. |
| **Legal, License & Compliance Docs** | Added repository **MIT License** (`LICENSE`), **Terms of Service** (`docs/TERMS_OF_SERVICE.md`), **Privacy Policy** (`docs/PRIVACY_POLICY.md`), and **Compliance, Cookies & Allergens** (`docs/COMPLIANCE.md`); renamed in-app `/legal/terms` from *"Terms & Conditions"* to **"Terms of Service"** across `LegalPage.tsx`, `AuthPage.tsx`, `CheckoutPage.tsx`, `CustomerShell.tsx`, and tests. |
| **Domain 1 Multi-Merchant SaaS Upgrade (D1–D4)** | Approved Domain 1 upgrade-in-place preserving Kampot Coffee (`00000000-0000-4000-8000-000000000001`) and all 55 `pickup_locations.id` UUIDs: **D1** order preparation starts immediately upon `paid`, while financial verification (`verification_status`) is tracked orthogonally and CutLuy `payment.completed` captures provider evidence awaiting staff verification; **D2** Stripe Sandbox (`sk_test_`) remains playable in the barista pickup queue (`simulated_sandbox`) while excluded from real revenue, customer lifetime spend, and real-value entitlements; **D3** distinct merchant URL routing (`/m/:merchantSlug/*`, `/m/:merchantSlug/staff/*`, `/platform/*`) alongside legacy Kampot Coffee root paths; **D4** historical orders with `pickup_location_id IS NULL` keep `NULL` without synthetic branch assignment. |
| **OPA RBAC Engine & Membership Separation** | Adopted **Open Policy Agent** (`rbac.rego` compiled to in-process `@open-policy-agent/opa-wasm`, with optional `OPA_URL` HTTP sidecar) for merchant/branch/platform authorization and role mutation guardrails; grouped/indented merchant permission hierarchy (`buildMerchantPermissionTree()`), confirmation dialogs on role deletion/member removal, nullable `merchant_memberships.role_id` (`0008`) so removing a member from a role leaves their active account enabled, excluded platform owners and merchant staff from `/staff/users`, and formatted sidebar role badges cleanly. |
| **Domain 2 FOSS Extensions & Guest Checkout** | Adopted permissive FOSS libraries within existing Fastify + Drizzle + React stack: `sharp` server WebP media pipeline, PostgreSQL `pg_trgm` + `Fuse.js` bilingual EN/KM search, `PapaParse` bilingual CSV export/import, `@dnd-kit` drag-and-drop catalog ordering, and `DOMPurify` banner sanitization with `starts_at`/`ends_at` scheduling; fixed anonymous guest checkout via automatic guest session creation on Add to Cart without interrupting checkout state. |

---

## 2. Proposed (Awaiting User Approval)

*None currently pending.*

---

## 3. Unresolved

1. **Production Custom Domain & Live OAuth/SMTP Credentials:** Configure custom domain DNS, production Google/Facebook OAuth redirect URIs, and production Gmail SMTP App Password if not already populated in Vercel project environment variables.
2. **Manual Real-Device Telegram Client Verification:** Final physical iOS/Android Telegram Mini App verification of `safeAreaInset`, `requestContact`, and live CutLuy KHQR / Stripe Sandbox payment confirmation in production environment.

---

## 4. Excluded

- **Authentication:** Sign in with Apple (explicitly excluded by user decision).
- **Payments:** Live Stripe keys (`sk_live_`, `pk_live_`, `rk_live_`), Telegram Stars, automatic SaaS subscription charging.
- **Fulfillment:** Courier/driver delivery, delivery fees, scheduled future pickup time slots.
- **Scope & Infra:** Redis, external message queues, microservices, NestJS rewrite.
