# System Architecture — Coffee Store

> Status: **Approved (Phase 2)**
> Scale target: Single-location prepared-coffee pickup store operating across Telegram Mini App, Standalone Web, and a protected Staff/Admin Web Portal.

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Clients["Clients (Shared React + Vite SPA)"]
        TG["Telegram Mini App WebView\n(iOS / Android / Desktop)"]
        WEB["Standalone Browser\n(Mobile / Tablet / Desktop)"]
        STAFF["Staff & Admin Portal\n(Web Browser /staff)"]
    end

    subgraph Edge["Frontend Hosting / Static Assets"]
        SPA["Static Vite Bundle +\nBrand/Drink Assets"]
    end

    subgraph Backend["Node.js Modular Monolith (Fastify 5)"]
        API["REST API + RBAC Middleware"]
        AUTH["Auth Module\n(Telegram initData HMAC +\nWeb Email/Pass + Staff Sessions)"]
        ORD["Catalog, Cart & Order Engine\n(Server Pricing & State Machine)"]
        PAY["Stripe Sandbox Service +\nRaw-Body Webhook Handler"]
        BOT["Telegram Bot Notifier\n(Best-Effort sendMessage)"]
    end

    subgraph External["External Services"]
        STRIPE["Stripe Sandbox API\n(sk_test_ / pk_test_ ONLY)"]
        TGAPI["Telegram Bot API"]
    end

    DB[("PostgreSQL\n(Single Source of Truth +\nDrizzle SQL Migrations)")]

    TG --> SPA
    WEB --> SPA
    STAFF --> SPA
    TG -->|"HTTPS + Bearer Session Token"| API
    WEB -->|"HTTPS + HttpOnly Session Cookie"| API
    STAFF -->|"HTTPS + HttpOnly Staff Cookie"| API

    API --> AUTH
    API --> ORD
    API --> PAY
    ORD --> BOT

    AUTH --> DB
    ORD --> DB
    PAY --> DB
    PAY <-->|"PaymentIntents (Test Mode)"| STRIPE
    STRIPE -->|"Signed Webhooks"| PAY
    BOT -->|"Order Status DMs"| TGAPI
```

**Why a Modular Monolith + Single PostgreSQL Instance:**
A single-location coffee store does not justify microservices, message queues, or distributed caches. One Node.js Fastify process and one PostgreSQL database provide ACID transactions (atomic order creation + cart clearing, atomic webhook deduplication + order transitions), low hosting cost, and straightforward local development.

---

## 2. Monorepo & Module Organization

```text
telegram-bot/
├── package.json                 # pnpm workspace root scripts
├── pnpm-workspace.yaml
├── docker-compose.yml           # Local PostgreSQL 16 (+ test DB)
├── .env.example                 # Placeholders only (never real secrets)
├── docs/                        # Decision log, Architecture, Design System
├── packages/
│   └── shared/                  # Shared Zod schemas, money/cents helpers, order status enums, API types
├── apps/
│   ├── api/                     # Fastify 5 + TypeScript + Drizzle ORM backend
│   │   └── src/
│   │       ├── config/          # Zod-validated env.ts (FAIL-FAST if Stripe key is not sk_test_)
│   │       ├── db/              # schema.ts, migrations/, seed.ts, client.ts
│   │       ├── lib/             # AppError hierarchy, scrypt password hash, SHA-256 token hash, pricing calc
│   │       ├── middleware/      # authenticateCustomer, authenticateStaff, requireRole, csrfOriginCheck
│   │       ├── modules/
│   │       │   ├── auth/        # Web register/login/logout, Telegram initData verify, Staff auth
│   │       │   ├── store/       # Public store info + Admin store settings updates
│   │       │   ├── catalog/     # Menu queries, Admin CRUD, Staff sold-out toggles
│   │       │   ├── cart/        # Server-persisted cart items + option validation
│   │       │   ├── orders/      # Order creation, customer history/tracking, state machine
│   │       │   ├── payments/    # PaymentIntent creation + raw-body Stripe webhook handler
│   │       │   ├── staff/       # Staff pickup queue, status transitions, staff user management
│   │       │   └── telegram/    # initData HMAC-SHA256 verification + best-effort sendMessage DM notifier
│   │       ├── app.ts           # Fastify composition root (helmet, cors, rate-limit, error handler)
│   │       └── server.ts        # Boot + graceful shutdown
│   └── web/                     # React + Vite + TypeScript shared SPA
│       ├── public/assets/
│       │   ├── brand/           # User-supplied logo-light.* / logo-dark.*
│       │   └── drinks/          # User-supplied drink photos by slug
│       └── src/
│           ├── platform/        # ISOLATED platform layer (types, detect, telegram.ts, web.ts, context)
│           ├── design-system/   # tokens.css, typography, primitives (Button, Sheet, CupTicket, etc.)
│           ├── lib/             # apiClient.ts, queryClient.ts, money.ts, stripe.ts
│           ├── features/        # auth, menu, cart, checkout, orders, staff (lazy-loaded)
│           ├── layouts/         # CustomerShell (Web vs TMA adaptive) & StaffShell
│           └── router.tsx
```

**Platform Isolation Rule:**
Only `apps/web/src/platform/telegram.ts` may touch `window.Telegram.WebApp`. All React UI components consume the `PlatformAdapter` interface via React Context so the standalone website has zero runtime dependence on Telegram.

---

## 3. PostgreSQL Schema Specification

All timestamps use `TIMESTAMPTZ` (stored in UTC). All money uses integer USD cents (`CHECK >= 0`, or `> 0` on payments) with `currency CHAR(3) NOT NULL DEFAULT 'USD'`.

```mermaid
erDiagram
    store_settings {
        int id PK
        text store_name
        text tagline
        text pickup_address
        text pickup_instructions
        text operating_hours_text
        boolean is_open
        char currency
        timestamptz updated_at
    }

    customers ||--o{ auth_identities : has
    customers ||--o| carts : owns
    customers ||--o{ orders : places
    customers ||--o{ sessions : holds
    staff_users ||--o{ sessions : holds

    categories ||--o{ products : contains
    products ||--o{ product_option_groups : enables
    option_groups ||--o{ option_values : defines
    option_groups ||--o{ product_option_groups : linked_to

    carts ||--o{ cart_items : contains
    cart_items ||--o{ cart_item_options : selects
    products ||--o{ cart_items : referenced_by
    option_values ||--o{ cart_item_options : selected_value

    orders ||--o{ order_items : snapshots
    order_items ||--o{ order_item_options : snapshots
    orders ||--o{ payments : tracks
    orders ||--o{ order_status_events : audits

    stripe_webhook_events {
        text stripe_event_id PK
        text event_type
        timestamptz processed_at
    }
```

### Entities, Constraints & Indexes

1. **`store_settings`** (single row `id = 1` enforced via `CHECK (id = 1)`):
   - `store_name`, `tagline`, `pickup_address`, `pickup_instructions`, `operating_hours_text`, `is_open` (`boolean`), `currency` (`CHAR(3) DEFAULT 'USD'`), `updated_at`.
   - Seed defaults: `Coffee`, `Small-batch espresso & cold craft, brewed to order.`, `Coffee — Counter Pickup, 42 Artisan Lane, Suite 101`, `Order ahead and pick up at the espresso bar counter using your order number (e.g., CF-1004).`, `Mon–Sun, 07:00 – 19:00`, `is_open = true`.
2. **`customers`**: `id` (UUID PK), `display_name`, `phone` (nullable), `created_at`, `updated_at`.
3. **`auth_identities`**:
   - `id` (UUID PK), `customer_id` (FK → `customers.id` CASCADE), `provider` (`'email_password' | 'telegram'`), `provider_user_id` (lowercased email or Telegram numeric ID string), `password_hash` (nullable, used for `email_password`), `telegram_username` (nullable), `allows_write_to_pm` (`boolean DEFAULT false`), `created_at`, `updated_at`.
   - Constraint: `UNIQUE (provider, provider_user_id)`.
4. **`staff_users`**:
   - `id` (UUID PK), `email` (`UNIQUE`), `display_name`, `role` (`CHECK (role IN ('staff', 'admin'))`), `password_hash`, `is_active` (`boolean DEFAULT true`), `created_at`, `updated_at`.
5. **`sessions`**:
   - `id` (UUID PK), `token_hash` (`UNIQUE`), `customer_id` (FK nullable), `staff_user_id` (FK nullable), `platform` (`'web' | 'telegram' | 'staff_web'`), `expires_at`, `created_at`, `last_seen_at`.
   - Constraint: `CHECK ((customer_id IS NOT NULL AND staff_user_id IS NULL) OR (customer_id IS NULL AND staff_user_id IS NOT NULL))`.
   - Indexes: `(token_hash)`, `(expires_at)`.
6. **`categories`**: `id` (UUID PK), `slug` (`UNIQUE`), `name`, `sort_order`, `is_active`, `created_at`, `updated_at`.
7. **`products`**:
   - `id` (UUID PK), `category_id` (FK → `categories.id`), `slug` (`UNIQUE`), `name`, `description`, `image_path` (nullable), `base_price_cents` (`CHECK (>= 0)`), `currency` (`CHAR(3) DEFAULT 'USD'`), `temperature_mode` (`CHECK IN ('hot_only', 'iced_only', 'hot_and_iced')`), `is_available` (`boolean DEFAULT true`), `is_archived` (`boolean DEFAULT false`), `sort_order`, `created_at`, `updated_at`.
   - Index: `(category_id, sort_order)`.
8. **`option_groups`**:
   - `id` (UUID PK), `code` (`UNIQUE`, e.g., `temperature`, `size`, `milk`, `sweetness`, `ice_level`, `addon`), `name`, `selection_type` (`'single' | 'multi'`), `is_required`, `only_when_iced` (`boolean DEFAULT false`), `sort_order`.
9. **`option_values`**:
   - `id` (UUID PK), `option_group_id` (FK → `option_groups.id`), `code`, `label`, `price_delta_cents` (`CHECK (>= 0)`), `only_when_iced` (`boolean DEFAULT false`), `is_available` (`boolean DEFAULT true`), `sort_order`.
   - Constraint: `UNIQUE (option_group_id, code)`.
10. **`product_option_groups`**:
    - `product_id` (FK), `option_group_id` (FK), `is_required` (`boolean`), `default_option_value_id` (FK nullable), `sort_order`.
    - PK: `(product_id, option_group_id)`.
11. **`carts`**, **`cart_items`**, **`cart_item_options`**:
    - `carts`: `id`, `customer_id` (`UNIQUE` FK → `customers.id`), `updated_at`.
    - `cart_items`: `id`, `cart_id` (FK CASCADE), `product_id` (FK), `quantity` (`CHECK (quantity BETWEEN 1 AND 20)`), `special_instructions` (`varchar(200)` nullable), `created_at`, `updated_at`.
    - `cart_item_options`: `cart_item_id` (FK CASCADE), `option_value_id` (FK), PK `(cart_item_id, option_value_id)`.
12. **`orders`**, **`order_items`**, **`order_item_options`**:
    - Sequence: `order_number_seq` starting at `1001`, formatted as `CF-1001`.
    - `orders`: `id` (UUID PK), `order_number` (`UNIQUE`), `customer_id` (FK), `source_platform` (`'web' | 'telegram'`), `pickup_name`, `status` (`CHECK IN ('pending_payment','paid','preparing','ready_for_pickup','completed','canceled')`), `cancel_reason` (nullable), `subtotal_cents`, `total_cents`, `currency` (`CHAR(3) DEFAULT 'USD'`), `paid_at`, `created_at`, `updated_at`.
    - Indexes: `(status, created_at)`, `(customer_id, created_at DESC)`.
    - `order_items`: `id`, `order_id` (FK CASCADE), `product_id` (FK SET NULL/RESTRICT), `product_name_snapshot`, `base_price_cents_snapshot`, `quantity`, `unit_total_cents_snapshot`, `line_total_cents_snapshot`, `special_instructions`.
    - `order_item_options`: `id`, `order_item_id` (FK CASCADE), `group_name_snapshot`, `option_label_snapshot`, `price_delta_cents_snapshot`.
13. **`payments`**:
    - `id` (UUID PK), `order_id` (FK → `orders.id`), `stripe_payment_intent_id` (`UNIQUE`), `idempotency_key` (`UNIQUE`), `amount_cents` (`CHECK (> 0)`), `currency` (`CHAR(3) DEFAULT 'USD'`), `status` (`CHECK IN ('created','requires_action','processing','succeeded','failed','canceled')`), `last_error_code`, `last_error_message`, `created_at`, `updated_at`.
    - Index: `(order_id, created_at DESC)`.
14. **`stripe_webhook_events`**:
    - `stripe_event_id` (TEXT PK), `event_type`, `processed_at`.
15. **`order_status_events`**:
    - `id` (UUID PK), `order_id` (FK CASCADE), `from_status` (nullable), `to_status`, `actor_type` (`'customer' | 'staff' | 'stripe_webhook' | 'system'`), `actor_id` (nullable), `note` (nullable), `created_at`.

---

## 4. Authentication Sequences

### A. Telegram Mini App Authentication
1. Client reads raw `window.Telegram.WebApp.initData` and sends `POST /api/auth/telegram/verify`.
2. Backend parses params, computes `HMAC-SHA256("WebAppData", TELEGRAM_BOT_TOKEN)`, compares `hash` in constant time, and rejects `auth_date` older than 15 minutes.
3. Backend upserts `customers` + `auth_identities` (`provider = 'telegram'`, updating `allows_write_to_pm`), creates a `sessions` row storing `SHA-256(token)`, and returns `{ sessionToken, customer }`.
4. Client holds `sessionToken` in memory (avoiding iOS WebView third-party cookie drops) and sends `Authorization: Bearer <token>`.

### B. Standalone Website & Staff Authentication
1. Customer registers (`POST /api/auth/web/register`) or logs in (`POST /api/auth/web/login`) with email + password (`crypto.scrypt` + `timingSafeEqual`).
2. Backend sets `coffee_sid` (`HttpOnly`, `SameSite=Lax`, `Secure` when HTTPS) and enforces `Origin` checks on cookie-authenticated mutations.
3. Staff/Admin authenticates at `POST /api/auth/staff/login`, receiving a distinct `coffee_staff_sid` cookie checked against `staff_users.is_active` and `role` (`staff` vs `admin`).

---

## 5. Ordering & Stripe Sandbox Payment Lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending_payment : Create order from cart\n(verify store open, availability, recalculate USD cents)
    pending_payment --> pending_payment : Sandbox payment failed or canceled\n(safe retry via PaymentIntent)
    pending_payment --> paid : Verified Stripe webhook payment_intent.succeeded\n(idempotent TX + clear cart + best-effort Telegram DM)
    pending_payment --> canceled : Abandoned/canceled unpaid order
    paid --> preparing : Staff starts order
    preparing --> ready_for_pickup : Staff marks ready\n(+ best-effort Telegram DM)
    ready_for_pickup --> completed : Customer picks up drink
    paid --> canceled : Staff cancels with reason\n(+ best-effort Telegram DM)
    preparing --> canceled : Staff cancels with reason\n(+ best-effort Telegram DM)
```

- **Strict Sandbox Guard:** API refuses to boot unless `STRIPE_SECRET_KEY.startsWith('sk_test_')` and `STRIPE_WEBHOOK_SECRET.startsWith('whsec_')`. Frontend guards against non-`pk_test_` publishable keys.
- **Webhook Authority:** Client `stripe.confirmPayment({ redirect: 'if_required' })` moves the UI to `"Confirming Payment…"`; only the verified raw-body `POST /api/webhooks/stripe` event (`payment_intent.succeeded`) transitions the order to `paid`, clears the cart, and logs `stripe_webhook_events.stripe_event_id` in the same DB transaction.
- **Conditional Atomic Updates:** Staff transitions and webhook updates use `WHERE id = $1 AND status = $2` inside transactions to prevent race conditions.

---

## 6. Error Handling, Security & Development Topology

- **Error Envelope:** `{ "error": { "code": "...", "message": "...", "details": {}, "requestId": "..." } }` via Fastify central error handler; `pino` redacts passwords, cookies, tokens, and raw `initData`.
- **MVP Security Controls:** Zod request validation, server-side option ownership & price recalculation, `initData` HMAC + freshness, `scrypt` password hashing, hashed session tokens, `HttpOnly` cookies + `Origin` checks, strict CORS allowlist, Helmet + CSP allowing `js.stripe.com`, rate limiting on `/auth/*` and order/payment creation, raw-body webhook signature verification, and strict RBAC.
- **Local Development:**
  - `docker-compose.yml` for PostgreSQL 16 (dev + test databases).
  - `pnpm dev` runs `apps/api` and `apps/web` concurrently.
  - Stripe CLI (`stripe listen --forward-to localhost:<port>/api/webhooks/stripe`) for local webhook testing.
  - HTTPS tunnel (e.g., `cloudflared` / `ngrok`) when verifying inside live Telegram iOS/Android/Desktop clients.
- **Deployment Options (Phase 9, requires explicit approval):** Managed PaaS (Cloudflare Pages/Vercel + Render/Railway Postgres) or Single VPS (Docker Compose + Caddy auto-HTTPS).
