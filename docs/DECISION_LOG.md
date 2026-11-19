# Project Decision Log — Coffee Store

> Last updated: 2026-11-19 (Phases 4–9 Complete — Ready for User Assets, Sandbox Credentials & Deployment Approval)
> Rule: Never reinterpret a **Proposed** item as **Confirmed** without explicit user approval.

---

## 1. Confirmed

| Area | Decision |
|---|---|
| **Store & Product Scope** | Store name **`Coffee`**. Sells prepared coffee beverages only. |
| **Operational Model** | Real coffee orders prepared and fulfilled by store staff (not demonstration-only orders). |
| **Fulfillment** | Single physical store location; **ASAP customer pickup only**. |
| **Staff & Admin Portal** | Built-in web Staff/Admin portal (`/staff`) with **two roles** enforced by server-side RBAC: **Staff (Barista)** (live order queue, order status updates, availability toggles) and **Admin (Owner)** (all Staff permissions + menu/pricing CRUD, store settings, staff account management). |
| **Platform Architecture** | Single shared React + Vite frontend codebase supporting both a **Telegram Bot Mini App** and a **fully functional standalone website** (platform-independent, zero Telegram dependencies on Web), backed by a shared Node.js API and PostgreSQL database. |
| **Customer Authentication** | Standalone Web uses **Email + Password accounts** (browsing menu is open; sign-in required to check out and view order history). Telegram Mini App auto-authenticates via backend-verified `initData` (HMAC-SHA256 + freshness window). **Separate platform identities** (no cross-platform account linking). |
| **Telegram Bot Experience** | Launch via Main Mini App, Bot Menu Button, and Direct Link, plus **best-effort Telegram DM notifications** (`sendMessage`) for key order-status transitions (`paid`, `ready_for_pickup`, `canceled`), handling `allows_write_to_pm` / `requestWriteAccess()`. |
| **Currency & Menu Catalog** | **USD** stored as integer cents. Approved 9-drink sample menu across 3 categories: **Espresso Classics** (Espresso \$3.00, Americano \$3.50, Cappuccino \$4.50), **Milk & Signature** (Flat White \$4.50, Caffe Latte \$4.75, Caffe Mocha \$5.25, Spanish Latte \$5.25), **Cold Craft** (Cold Brew \$4.50, Iced Brown Sugar Espresso \$5.50). |
| **Drink Customizations** | All 7 customization dimensions: **Temperature** (Hot/Iced), **Cup Size** (Regular 12 oz +\$0.00 / Large 16 oz +\$0.75), **Milk** (Whole/Skim +\$0.00, Soy +\$0.50, Oat/Almond +\$0.75, or `No Milk` default for black coffees), **Sweetness** (0%–100% +\$0.00), **Ice Level** (Less/Regular/Extra +\$0.00, shown & valid only when Iced), **Paid Add-Ons** (Extra Espresso Shot +\$1.00, Vanilla/Caramel Syrup +\$0.50, Salted Cold Foam +\$0.75 iced-only), and **Special Instructions** (free text up to 200 chars). Backend recalculates authoritative prices. |
| **Customer Ordering Flow** | Browse Menu → Customize Drink → Server-persisted Cart → Checkout & Simulated Payment → Order Confirmation & Live Pickup Tracking / History. |
| **Branding & Theme** | **Natural, artisan design style**. **Brand-first Light + Dark theme (Option A)**: follows system `prefers-color-scheme` on Web and Telegram `colorScheme` inside TMA (syncing header/background and safe areas), not overridden by arbitrary Telegram chat color themes. User will supply logo and drink photos later into `apps/web/public/assets/`. |
| **Phase 2 Tech Stack** | **Monorepo**: `pnpm` workspaces (`apps/web`, `apps/api`, `packages/shared`) with TypeScript.<br>**Backend**: Node.js (v22+) + **Fastify 5**, **Drizzle ORM + `drizzle-kit` + `pg`**, Zod validation, Node `crypto.scrypt` password hashing, PostgreSQL opaque hashed sessions (`HttpOnly` cookies on Web/Staff, in-memory Bearer token in TMA).<br>**Frontend**: React + Vite, React Router v7 (library mode), TanStack Query + native `fetch`, React Context for local UI state, Tailwind CSS v4 + CSS custom properties + selective `@radix-ui` primitives, isolated `src/platform/` adapter.<br>**Payments**: **Stripe Sandbox ONLY** (`sk_test_` / `pk_test_` enforced fail-fast at startup), **Stripe Payment Element (`PaymentIntents` API, `confirmPayment({ redirect: 'if_required' })`)**, raw-body webhook signature verification, idempotent `stripe_webhook_events` table.<br>**Testing**: Vitest + Testing Library + Fastify `inject()` against test Postgres + targeted Playwright E2E.<br>**Sample Pickup Info**: Seeded in `store_settings` (`Coffee — Counter Pickup, 42 Artisan Lane, Suite 101`, `Mon–Sun, 07:00 – 19:00`, editable in Admin). |
| **Design Skill** | `dickwu/apple-design-skill` installed in workspace at `.agents/skills/apple-design/` and applied to design planning and audits. |
| **Phase 3 Design System** | Approved natural, artisan design tokens (Light Unbleached Stoneware `#F7F5F0` + Dark Kiln Charcoal `#141210` + Cedar Botanical accent `#2C4A3E` / `#7EB89E`), Fraunces + System Sans typography, **Live Barista Cup Ticket** signature component, responsive navigation & wireframes, asset drop-in paths, and 7-point Apple Design Skill audit resolutions in [`docs/DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md). |
| **PostgreSQL Runtime (Local)** | Switched local development & test database from Homebrew PostgreSQL to Docker Compose `postgres:16-alpine` (`docker-compose.yml`). |
| **Implemented Application & QA Docs** | Completed Phase 4 Backend (`apps/api`), Phase 5 Frontend (`apps/web`), Phase 6–8 Apple Design Skill Audit ([`docs/APPLE_DESIGN_AUDIT.md`](./APPLE_DESIGN_AUDIT.md)) + Testing Checklist ([`docs/TESTING_CHECKLIST.md`](./TESTING_CHECKLIST.md)), and Phase 9 Deployment Preparation ([`docs/DEPLOYMENT.md`](./DEPLOYMENT.md)). |

---

## 2. Proposed (Awaiting User Approval)

| Area | Proposal | Target Phase |
|---|---|---|
| **Future Hosting Topology** | Managed PaaS option (Cloudflare Pages/Vercel for `apps/web` + Render/Railway for `apps/api` and managed PostgreSQL) vs. Single VPS (Docker Compose + Caddy). **No cloud or paid services will be provisioned without explicit approval.** | Phase 9 |

---

## 3. Unresolved

1. **User-supplied brand logo & product photography** (`logo-light.svg`, `logo-dark.svg`, and 9 drink `.webp` images to be placed in `apps/web/public/assets/`).
2. **Real Stripe Sandbox & Telegram Bot credentials** (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `VITE_STRIPE_PUBLISHABLE_KEY`, `TELEGRAM_BOT_TOKEN` in `.env`) to execute live manual checks in [`docs/TESTING_CHECKLIST.md`](./TESTING_CHECKLIST.md).
3. **Final production domain & hosting selection** (see [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md); requires explicit user approval before provisioning).

---

## 4. Excluded

- **Payments:** Live Stripe keys, real money processing, real card collection, payouts, settlements, or Telegram Stars.
- **Catalog:** Packaged coffee beans, brewing equipment, merchandise, food/pastries.
- **Fulfillment:** Delivery addresses, delivery fees, service-area geofencing, driver/courier tracking, multi-store operations, scheduled pickup time slots.
- **Auth & Telegram:** Guest web checkout, automatic or linked cross-platform accounts, conversational ordering inside Telegram chat.
- **Scope & Infra:** Loyalty points, promo codes/coupons, subscriptions, advanced inventory forecasting, Redis, message queues, microservices.
