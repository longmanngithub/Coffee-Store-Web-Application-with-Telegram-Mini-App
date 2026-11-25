# Compliance, Cookies & Allergens — Kampot Coffee

> **Effective Date:** November 25, 2026  
> **Operator:** Kampot Coffee, Phnom Penh, Kingdom of Cambodia  
> **In-App Route:** `/legal/compliance`

This document summarizes Kampot Coffee's cookie and local storage usage, food and beverage allergen disclosures, payment security controls, Telegram messaging consent rules, and open-source attributions.

---

## 1. At-a-Glance Compliance Summary

| Area | Policy & Technical Control |
|---|---|
| **Cookies** | Strictly essential authentication cookies only — zero advertising or third-party tracking pixels |
| **Local Storage** | Preference keys: `kampot_pickup_location_id` (branch), `kampot_locale` (`en`/`kh`), plus `kampot_branch_kiosk_token` on paired staff kiosks |
| **Payment Environment** | Stripe Sandbox (`pk_test_` / `sk_test_` enforced fail-fast), optional CutLuy Bakong KHQR (USD), and staff-verified Cash / External KHQR |
| **GPS Geolocation** | Browser-only distance sorting on `/map`; delivery dropoff pins stored only when customer saves/submits a delivery address; driver OwnTracks GPS stores only a single TTL-bounded latest coordinate |
| **Rate Limits & Lockouts** | Redis / Valkey shared store (`REDIS_URL`) using SHA-256 hashed scope keys |
| **Map Engine** | OpenFreeMap + MapLibre GL JS (OpenMapTiles schema & OpenStreetMap data under ODbL) |
| **Database & Media Storage** | PostgreSQL with Row-Level Security (RLS) enabled on all application tables; Supabase Storage CDN (`drink-images`) + private staff evidence storage (`db_private` / dedicated private bucket) |

---

## 2. Cookie & Browser Storage Notice

Kampot Coffee uses **strictly essential cookies** solely for authentication, session integrity, and CSRF/replay protection:
- **Better Auth session cookie** (`better-auth.session_token`) for Web customer and Staff/Admin sessions (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS).
- **Telegram Web session cookie** (`coffee_tg_web_sid`) when signing in on the Web via "Continue with Telegram" (`HttpOnly`, `SameSite=Lax`).
- **Telegram Login nonce cookie** (`coffee_tg_login_nonce`, scoped to `/api/auth/telegram`, 5-minute TTL) to bind deep-link login polling to the originating browser session.
- **Browser `localStorage`:** Stores interface preferences such as `kampot_pickup_location_id` (preferred Phnom Penh branch) and `kampot_locale` (`en` / `kh`) — plus `kampot_branch_kiosk_token` on dedicated paired branch tablets (`/staff/kiosk`). Telegram Mini App customer Bearer session tokens are held exclusively in JavaScript memory and are never written to `localStorage`.

We do **not** use advertising pixels, cross-site behavioral trackers, or third-party analytics cookies.

---

## 3. Food & Beverage Allergen, Dietary & Caffeine Notice

- **Shared Preparation Equipment:** Across our 160 menu items (beverages, hot breakfast, bakery pastries, sandwiches/bistro items, sweet treats, and parfaits), our espresso bars and kitchens handle **dairy milk, eggs, wheat/gluten, oat, soy, tree nuts (almond, pistachio, pecan, walnut, and coconut), sesame, and flavored syrups** using shared steam wands, pitchers, blenders, ovens, and prep counters.
- **No Allergen-Free Guarantee:** Although baristas and kitchen staff take care with plant-based milks and custom instructions, cross-contact can occur and we cannot guarantee an allergen-free environment. Please note allergies in **Special Instructions** and notify counter staff upon pickup.
- **Caffeine Disclosure:** Espresso beverages, cold brews, nitro drafts, and matcha drinks naturally contain caffeine; selecting **Extra Espresso Shot** increases caffeine content per cup.

---

## 4. Payment Security & Gateway Compliance

- **Stripe Sandbox Compliance & PCI-DSS Scope:**
  - Card inputs are rendered exclusively inside **Stripe Elements** (`@stripe/react-stripe-js`), isolating sensitive card data inside Stripe's PCI-DSS Level 1 compliant iframe. Kampot Coffee never collects, logs, or stores raw card numbers or CVV codes.
  - `apps/api/src/config/env.ts` and `apps/web/src/lib/stripe.ts` enforce a fail-fast Sandbox guard requiring `sk_test_`, `whsec_`, and `pk_test_` prefixes and blocking live Stripe keys (`sk_live_`, `rk_live_`, `pk_live_`).
  - Stripe webhook fulfillment requires a valid HMAC `Stripe-Signature` over the unmodified raw request buffer and deduplicates events via `stripe_webhook_events`.
- **CutLuy Bakong KHQR Compliance:**
  - When enabled (`CUTLUY_API_KEY` + `CUTLUY_WEBHOOK_SECRET`), Bakong KHQR payments are created server-side via `RealCutluyGateway` and encoded client-side into ISO 18004 SVG QR codes (`apps/web/src/lib/qrcode.ts`).
  - Webhook transitions (`payment.scanned`, `payment.completed`, `payment.expired`, `payment.failed`) require timing-safe HMAC-SHA256 verification of the `X-CutLuy-Signature` header over the raw request body and idempotent recording in `cutluy_webhook_events`. Note that `payment.scanned` updates UI status without fulfilling the order; only `payment.completed` marks an order `paid`.

---

## 5. Telegram Mini App & Messaging Consent

- **Cryptographic `initData` Verification:** Telegram Mini App requests are verified using `HMAC-SHA256("WebAppData", TELEGRAM_BOT_TOKEN)` with constant-time comparison and configurable replay expiration (`TELEGRAM_INIT_DATA_MAX_AGE_SECONDS`, default `900` seconds).
- **Opt-In Direct Messaging:** Automated Telegram order receipts and Barista Issue Alerts (enqueued transactionally into the durable PostgreSQL `notification_deliveries` outbox and dispatched by the bounded worker) are sent **only** when `allows_write_to_pm` is `true` (granted via Telegram's `requestWriteAccess()` prompt or direct `/start` interaction with the bot).
- **CSP & Frame Embedding:** Both `vercel.json` (SPA responses) and `@fastify/helmet` (API responses) enforce `Content-Security-Policy` `frame-ancestors` strictly to `'self'`, `https://web.telegram.org`, and `https://*.telegram.org` alongside `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`.

---

## 6. Open-Source Software & Map Data Attributions

- **Project Source Code:** Licensed under the [MIT License](../LICENSE).
- **Vector Maps & Geocoding:**
  - [OpenFreeMap](https://openfreemap.org) — free vector tile hosting (`https://tiles.openfreemap.org/styles/liberty`)
  - [MapLibre GL JS](https://maplibre.org) — BSD-3-Clause WebGL map renderer
  - [OpenMapTiles](https://openmaptiles.org) vector tile schema & map data &copy; [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL)
  - Optional address search geocoding via OpenStreetMap Nominatim
- **Core Open-Source Frameworks:** React, Vite, Tailwind CSS, Radix UI, Lucide Icons, Fastify, Drizzle ORM, Better Auth, TanStack Query, Zod, and Nodemailer.
