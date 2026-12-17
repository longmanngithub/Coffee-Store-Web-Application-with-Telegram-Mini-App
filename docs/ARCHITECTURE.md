# System Architecture — Kampot Coffee

> Status: **Single-Business Kampot Coffee Release (Domains 1–7, Delivery & Logistics Modules 27–29, Unified Baseline Migration `0000_unified_baseline.sql` + Integrations Vault `0002_integrations_vault.sql`, Coarse/Fine RBAC, System-Wide Khmer Localization, Audit Logs, Supabase Keep-Alive & Production Concurrency Hardening Built & Verified Locally; Shared/Live DB rollout, Redis provisioning, worker runtime & live deploy/delivery activation pending separate approval; Module 22 Dine-In, Future Pickup Slots, SaaS Onboarding, Shared Marketplace, Live Statutory Tax & Unapproved Live Loyalty Accrual Deferred)**
> Scale target: Kampot Coffee (multi-branch Phnom Penh pickup network across 55 locations) across a unified **Telegram Mini App**, **Standalone Web Storefront** (`/`, `/m/kampot-coffee/*`), **Telegram Bot**, and **Staff & Roles Portal** (`/staff/*`, `/m/kampot-coffee/staff/*`).
> Deployment lock: `ACTIVE_MERCHANT_SLUG=kampot-coffee` resolves all storefront and staff requests strictly to Kampot Coffee (`00000000-0000-4000-8000-000000000001`), blocks foreign merchant selectors across paths/headers/queries/hosts (`404`), bypasses SaaS plan/renewal gating, and deactivates `/api/platform/*` and `/api/discovery/*` (`404 ENDPOINT_DISABLED`).

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Clients["Clients (Shared React 19 + Vite 6 SPA)"]
        TG["Telegram Mini App WebView\n(iOS / Android / Desktop)"]
        WEB["Standalone Browser\n(/ and /m/kampot-coffee/*)"]
        STAFF["Staff & Roles Portal\n(/staff/* and /m/kampot-coffee/staff/*)"]
    end

    subgraph Edge["Vercel Edge / Static SPA + Serverless Gateway"]
        SPA["Static Vite Bundle +\nEN/KH Localization + Fuse.js"]
        MAP["MapLibre GL JS +\nOpenFreeMap Vector Tiles"]
    end

    subgraph Backend["Fastify 5 Modular Monolith (Node.js 22)"]
        API["REST API + Multi-Tenant Slug Resolver +\nCSRF Origin Check"]
        OPA["OPA RBAC Engine\n(@open-policy-agent/opa-wasm / OPA_URL)\n+ Branch Scope + SaaS Entitlements"]
        AUTH["Auth, MFA & Privacy Module\n(Better Auth + Email OTP + TOTP MFA +\nGuest Sessions + Telegram Linking)"]
        ORD["Catalog, Cart & Order Engine\n(pg_trgm Search + Recipe Servings +\nServer Cent/KHR Pricing + Slide-to-Pickup)"]
        INV["Inventory, FIFO & Equipment Engine\n(FEFO Lots + FIFO Cost Layers + POs/Transfers +\nBatch Prep + Telemetry & Manual Overrides)"]
        LOY["Loyalty, Drink Passes & Settlements\n(Points/Stamps/Vouchers + Atomic Settlements &\nRefund Claims + POS Drawer Reconciliation)"]
        PAY["Payment & Verification Ledger\n(Stripe Sandbox [simulated_sandbox] +\nCutLuy Evidence + Staff Cash/KHQR Verification)"]
        SSE["Order & Branch Availability Streams\n(Merchant/Branch-Isolated SSE)"]
        REP["Reporting & Intelligence Engine\n(ICT Windows, Reconciliation,\nFIFO Margin & Forecast)"]
        BOT["Telegram Bot & Notification Outbox\n(Durable PG Queue · Worker · Editable Receipts · SMTP)"]
    end

    subgraph External["External Services"]
        STRIPE["Stripe Sandbox API\n(sk_test_ / pk_test_ ONLY)"]
        CUTLUY["CutLuy API\n(Bakong KHQR USD)"]
        TGAPI["Telegram Bot API"]
        OAUTH["Google & Facebook OAuth"]
        SMTP["Gmail SMTP (Nodemailer)"]
    end

    subgraph Data["Supabase / PostgreSQL 16 + Redis 7 / Valkey"]
        DB[("PostgreSQL 16\n(RLS-Enabled Schema +\n0000_unified_baseline.sql + pg_trgm +\nnotification_deliveries Outbox)")]
        REDIS[("Redis 7 / Valkey\n(Shared Rate Limits, Lockouts &\nOne-Time Replay Guards)")]
        STORAGE["Supabase Storage + sharp WebP\n(drinks/, foods/, banners/, combos/, ingredients/ +\nPrivate Evidence Storage)"]
    end

    TG --> SPA
    WEB --> SPA
    STAFF --> SPA
    SPA --> MAP
    TG -->|"HTTPS + Bearer Session Token"| API
    WEB -->|"HTTPS + HttpOnly Cookies + x-merchant-slug"| API
    STAFF -->|"HTTPS + Better Auth Staff Session"| API

    API --> OPA
    API --> AUTH
    API --> ORD
    API --> INV
    API --> LOY
    API --> PAY
    API --> SSE
    ORD --> INV
    ORD --> LOY
    ORD --> BOT
    ORD --> SSE
    INV --> SSE
    LOY --> PAY
    PAY --> SSE
    PAY --> BOT

    API -->|"Lua Counters"| REDIS
    OPA --> DB
    AUTH --> DB
    AUTH -->|"Lockouts & Replay Guards"| REDIS
    AUTH <--> OAUTH
    AUTH --> SMTP
    ORD --> DB
    ORD --> STORAGE
    INV --> DB
    LOY --> DB
    PAY --> DB
    PAY <-->|"PaymentIntents (Test Mode)"| STRIPE
    PAY <-->|"Bakong KHQR Payments"| CUTLUY
    STRIPE -->|"Signed Webhooks"| PAY
    CUTLUY -->|"HMAC-SHA256 Webhooks"| PAY
    BOT -->|"FOR UPDATE SKIP LOCKED"| DB
    BOT -->|"Editable Receipt DMs & Alerts"| TGAPI
    BOT -->|"HTML Order & Alert Emails"| SMTP
    TGAPI -->|"Bot Commands & Contact Share"| API
```

**Why a Modular Monolith + Single PostgreSQL Database (+ Shared Redis Store):**
Preserving ACID transactions inside Fastify and PostgreSQL guarantees atomic tenant-scoped order creation + snapshot generation, atomic payment verification ledger updates, idempotent cross-platform account merging, and durable outbox enqueueing (`notification_deliveries`) alongside the originating business mutation. Multi-instance API deployments share rate-limit, lockout, and replay-guard state through Redis/Valkey (`REDIS_URL`, failing closed on sensitive auth paths) while a bounded outbox worker (`apps/api/src/worker.ts`) claims and delivers Telegram/SMTP jobs outside DB transactions using `FOR UPDATE SKIP LOCKED`, deferring RabbitMQ.

---

## 2. Monorepo & Module Organization

```text
telegram-bot/
├── api/
│   └── index.mjs                        # Vercel serverless adapter (bodyParser: false for raw webhooks)
├── .github/workflows/
│   ├── ci.yml                           # GitHub Actions CI (typecheck, build, Postgres test) -> Vercel CD
│   └── supabase-keep-alive.yml          # Redundant 48h Supabase free-tier keep-alive workflow (04:00 UTC)
├── package.json                         # pnpm workspace scripts (dev, build, typecheck, test, db:*, telegram:setup)
├── pnpm-workspace.yaml
├── docker/
│   ├── Dockerfile.dev                   # Shared Node 22 + pnpm dev image for api, worker, web & db-init
│   ├── db-init.sh                       # Auto-migrates & auto-seeds coffee_dev on first Docker Compose boot
│   └── init-test-db.sql                 # Provisions coffee_test alongside coffee_dev
├── docker-compose.yml                   # Full-stack local stack (postgres, redis, db-init, api, worker, web) with hot reload
├── vercel.json                          # Vercel static build, security headers, API/SPA rewrites & supabase-keep-alive schedule (03:00 UTC)
├── .env.example                         # Environment template (optional third-party secrets, INTEGRATIONS_MASTER_KEY, Redis/Valkey, worker, OPA)
├── GLOSSARY.md                          # Domain ubiquitous language definitions
├── LICENSE                              # MIT License
├── docs/                                # Architecture, Design System, Deployment, Operations, Testing, Driver Guide, Decisions, Legal docs
├── packages/
│   └── shared/                          # Shared Zod schemas, DTO types, rbac.ts (52 perms), i18n.ts + khmerPhrases.ts, money.ts, eta.ts, passwordPolicy.ts, servings.ts, receipts.ts
├── apps/
│   ├── api/                             # Fastify 5 + TypeScript + Drizzle ORM backend
│   │   └── src/
│   │       ├── config/env.ts            # Zod env validation + Stripe Sandbox, Redis/Valkey, OPA, synthetic tax & staging loyalty guards
│   │       ├── db/
│   │       │   ├── schema.ts            # Core storefront, catalog, cart, order, payment & auth Drizzle tables (.enableRLS())
│   │       │   ├── merchantsSchema.ts   # merchants table + KAMPOT_MERCHANT_ID constant
│   │       │   ├── platformTenancySchema.ts # Applications, SaaS plans/subscriptions, RBAC roles/memberships, verification ledger, MFA, privacy, audit, scheduler_runs
│   │       │   ├── catalogRecipesSchema.ts # Recipes (BOM), pricing policies/taxes/schedules/adjustments, bundles/slots, availability, media, CMS, favorites
│   │       │   ├── operationsPosSchema.ts # Capacity configs, KDS station tickets, packaging items, pickup PIN/QR credentials, POS register sessions & cash movements, receipts/invoices, exceptions, refunds
│   │       │   ├── inventoryProcurementSchema.ts # Inventory items/locations/lots/movements, persisted FIFO cost layers, POs/receipts, transfers, batch prep, counts/waste, equipment telemetry
│   │       │   ├── loyaltyPassesSchema.ts # Loyalty program configs/wallets/txns/stamps/vouchers/reservations, drink pass plans/purchases/redemptions, payment_settlements & pass_refund_claims
│   │       │   ├── staffOpsSchema.ts    # Schedules, leave, swaps, kiosks/credentials, immutable punches/corrections, timesheets/exports, tip pools, training/reviews, SOP checklists, maintenance lockouts
│   │       │   ├── deliveryLogisticsSchema.ts # Delivery defaults, 55-branch configs/zones, addresses, assignments/events, PIN handoff credentials, fleet, OwnTracks devices/latest GPS, expenses
│   │       │   ├── integrationsSchema.ts # Encrypted per-merchant/provider config vault (integration_provider_configs) & integration_audit_events
│   │       │   ├── migrations/          # Drizzle SQL migrations: 0000_unified_baseline.sql (Domains 1–7, Delivery & Concurrency) + 0002_integrations_vault.sql (RLS Vault)
│   │       │   ├── backfillPlatformTenancy.ts # Idempotent Kampot Coffee backfill + reconciliation checks
│   │       │   ├── grantPlatformOperator.ts # Explicit CLI grant tool for Platform Operators
│   │       │   ├── drinksCatalog.ts     # 13 categories, 3 promo banners, 160 drink & food items
│   │       │   ├── seedInventory.ts     # Realistic 43-item ingredient/packaging catalog, 160-item BOMs, equipment links & branch FEFO lots
│   │       │   ├── seedDemoData.ts      # Multi-role demo staff accounts (7), customer accounts (2), loyalty balances, fleet, shifts & orders
│   │       │   ├── seed.ts              # Idempotent DB seeder (55 branches, catalog, bundles, inventory, loyalty/passes, demo data & staff/admin)
│   │       │   ├── seedImages.ts        # Bulk asset uploader (drinks/, foods/, banners/, combos/, ingredients/ -> Supabase or Data URL)
│   │       │   └── client.ts            # pg Pool + Drizzle instance
│   │       ├── lib/
│   │       │   ├── auth.ts              # Better Auth config (Drizzle adapter, admin plugin, OAuth, scrypt)
│   │       │   ├── rateLimitStore.ts    # Shared Redis/Valkey Lua + Memory rate-limit, auth lockout & replay-guard store
│   │       │   ├── email.ts             # Nodemailer Gmail SMTP sender (verification, OTP, reset, order status, alerts)
│   │       │   ├── storage.ts           # sharp WebP processing, public catalog CDN uploader & dedicated private bucket / db_private evidence storage + revocation
│   │       │   ├── pricing.ts           # Authoritative USD/KHR pricing, bundle allocation, synthetic tax gate & iced-only option enforcement
│   │       │   ├── availability.ts      # Unified catalog availability engine (branch overrides, ICT windows, restrictions, pilot equipment/stock)
│   │       │   ├── crypto.ts            # Session tokens & SHA-256 hashing
│   │       │   ├── validation.ts        # Zod body/query & UUID helpers
│   │       │   └── errors.ts            # AppError hierarchy
│   │       ├── middleware/auth.ts       # authenticateCustomer, authenticateStaff, CSRF Origin check
│   │       ├── modules/
│   │       │   ├── access/              # guard.ts, opaEngine.ts, policies/rbac.rego + rbac.wasm + rbacWasmBundle.ts
│   │       │   ├── audit/               # Sensitive platform, merchant, role, verification & integration audit logger + enriched /api/staff/audit-logs query
│   │       │   ├── auth/                # routes.ts, sessionAndMfa.ts (OTP/MFA/sessions/guest), linking.ts, security.ts
│   │       │   ├── cart/                # Merchant-scoped cart CRUD, combo unit integrity (PUT/DELETE /bundles), guest merge & validation
│   │       │   ├── catalog/             # queries.ts (pg_trgm search), routes.ts, catalogAdminRoutes.ts (CSV, reorder, banners), pricingBundlesRoutes.ts
│   │       │   ├── delivery/            # Modules 27-29 (geo.ts, quoteEngine.ts, dispatchService.ts, owntracksIngest.ts, driverOpsService.ts, routes.ts)
│   │       │   ├── entitlements/        # Active-deployment single-business bypass & legacy SaaS plan helpers
│   │       │   ├── favorites/           # Saved custom drink favorites & 1-tap add-to-cart validation
│   │       │   ├── integrations/        # AES-256-GCM vault (crypto.ts, providers.ts, configService.ts, liveAdapters.ts, routes.ts) with Redis cross-instance hot-reload
│   │       │   ├── inventory/           # Ledger (FEFO/reserves/servings), FIFO costingAndBatch, suppliers/POs/transfers procurement, telemetry equipment, routes
│   │       │   ├── loyalty/             # Loyalty wallet, stamps/vouchers, drink passes, allowance reservations & verified grant/refund service & routes
│   │       │   ├── media/               # Staff Media Library with sharp WebP variants & in-use checks
│   │       │   ├── notifications/       # Durable PG outbox (orderNotificationOutbox.ts), providerErrors.ts & bounded worker (worker.ts)
│   │       │   ├── ops/                 # PII/secret-free operational diagnostics (diagnostics.ts) & Supabase keep-alive cron (keepAlive.ts)
│   │       │   ├── orders/              # Order creation (KC-1001+), operations.ts (FOR NO KEY UPDATE capacity lock, KDS/packaging/PIN-QR, receipts), exceptions.ts (cancel/modify/refund/disruption), stockLedger.ts, queries.ts
│   │       │   ├── payments/            # routes.ts, verification.ts, settlements.ts (canonical order/pass settlements & pass refund claims), posAndRegisters.ts (POS counter, sessions, invoices, reconciliation)
│   │       │   ├── privacy/             # Consent tracking, verified export & PII anonymization
│   │       │   ├── realtime/            # OrderRealtimeHub + tenant/branch-scoped SSE routes
│   │       │   ├── reporting/           # Definitions, forecast, queries, csv, routes
│   │       │   ├── staff/               # routes.ts, capacityAndKds.ts (capacity, KDS bumps, packaging), rbacRoutes.ts, customers.ts
│   │       │   ├── staffOps/            # Scheduling, attendance, payrollAndTips, trainingAndPerformance, checklists, maintenance, helpers, routes
│   │       │   ├── store/               # /api/store, /api/locations, branch settings & exchange rates
│   │       │   ├── storefront/          # CMS collections, published pages, redirects, XML sitemap & custom domain DNS/HTTPS
│   │       │   ├── telegram/            # initData/widget HMAC verify, bot webhook, editable receipt notifier, setupBot.ts
│   │       │   └── tenancy/             # resolver.ts (single-business ACTIVE_MERCHANT_SLUG=kampot-coffee enforcement)
│   │       ├── scripts/
│   │       │   ├── expireUnpaidOrders.ts          # CLI scheduled cleanup for abandoned unpaid checkout reservations
│   │       │   ├── rehearseDeliveryLoad.ts        # Scoped 55-branch, 110-driver OwnTracks load rehearsal CLI (disposable _test DB only)
│   │       │   └── rehearseProductionConcurrency.ts # Multi-instance API + PG + Redis concurrency & outbox drain rehearsal CLI
│   │       ├── app.ts                   # Fastify composition root (Helmet CSP, CORS, gzip, Redis rate limit, URL rewrite)
│   │       ├── worker.ts                # Standalone bounded PostgreSQL notification outbox worker process
│   │       ├── vercel.ts                # Serverless Fastify handler wrapper
│   │       └── server.ts                # Standalone Node.js server + graceful shutdown
│   └── web/                             # React 19 + Vite 6 + TypeScript shared SPA
│       ├── public/assets/               # Brand SVG marks + asset guide
│       └── src/
│           ├── platform/                # ISOLATED platform layer (types, detect, telegram.ts, web.ts, context.tsx)
│           ├── styles/                  # tokens.css, global.css (motion keyframes, reduced-transparency, print CSS)
│           ├── design-system/           # Button, CupTicket, AnimatedSelect, DateTimeField, ModalDialog, ReceiptPrinter, ReactiveSkeleton, PageSkeletons, MediaPlaceholders, InfiniteScrollList, MotionPrimitives, StatusBadge, SandboxNotice, ToastContext
│           ├── hooks/                   # useInfiniteScroll.tsx
│           ├── lib/                     # apiClient.ts, authClient.ts, i18n.tsx, khmerDomTranslator.ts, tenantPath.ts, queryClient.ts, qrcode.ts, imageUpload.ts, stripe.ts, useOrderEvents.ts, inventorySync.ts
│           ├── features/
│           │   ├── auth/                # AuthPage (Account | Favorites tabs), AccountSecurityAndPrivacyPanels, Forgot/ResetPasswordPage
│           │   ├── cart/                # CartPage (Combo Unit card, Change/Remove Combo, guest flow)
│           │   ├── checkout/            # CheckoutPage (CutLuy KHQR + Stripe Sandbox + Cash/External KHQR + Pass/Points redemption + $0.00 confirm + KHR conversion)
│           │   ├── delivery/            # DeliveryAddressPickerModal & lazy DeliveryLocationMiniMap
│           │   ├── favorites/           # SavedFavoritesSection (used on Menu & User page Favorites tab)
│           │   ├── loyalty/             # LoyaltyPage (/rewards points, stamps, rewards, active passes, terms snapshot & purchase requests)
│           │   ├── menu/                # MenuPage (PromoBanner, Collections -> /drink/:slug, Bundles, Fuse.js, safe serving caps), ComboBannerCarousel, ComboDetailPage, DrinkDetailPage, StorefrontCmsPage (/pages/:slug)
│           │   ├── orders/              # OrdersPage, ReorderAction, OrderDetailPage (tracker, map sheet, Pickup PIN/QR card, non-completing Slide ack, ReceiptPrinter)
│           │   ├── map/                 # StoreMapPage (OpenFreeMap + MapLibre GL JS + Nominatim + geo.ts)
│           │   ├── legal/               # LegalPage (/legal/terms, /legal/privacy, /legal/compliance in EN/KH)
│           │   └── staff/               # StaffDashboardPage, StaffReportsPage (/staff/reports), reportingUiHelpers.ts, StaffOperationsPage (/staff/operations), BranchKioskPage (/staff/kiosk), StaffOrdersPage, StaffKdsPage (/staff/kds), StaffPosPage (/staff/pos), StaffAvailabilityPage, StaffInventoryPage (/staff/inventory), StaffLoyaltyPage (/staff/loyalty), StaffMenuPage, StaffDiscountManagerPanel, StaffTeamPage, StaffDriverOnboardPage, StaffCatalogTools, StaffCommerceTools, StaffUsersPage, StaffRolesPage, StaffAuditLogsPage (/staff/audit), StaffIntegrationsPage (/staff/integrations), IntegrationBrandLogos, StaffSettingsPage, ops/*
│           ├── layouts/                 # CustomerShell & auto-collapsing StaffShell (72px -> 276px hover rail, flush branch lock, compact 2-row profile footer)
│           └── router.tsx               # Lazy-loaded routes supporting Kampot Coffee, /rewards, /pages/:slug, /m/kampot-coffee/*, and deferred redirects
```

**Platform Isolation Rule:**
Only `apps/web/src/platform/telegram.ts` may access `window.Telegram.WebApp`. All UI components consume `PlatformAdapter` via React Context (`usePlatform` / `usePlatformBackButton`) so the standalone website remains completely decoupled from Telegram globals.

---

## 3. PostgreSQL Schema Specification (`0000_unified_baseline.sql` + `0002_integrations_vault.sql`, RLS Enabled)

All timestamps use `TIMESTAMPTZ` (UTC). Monetary amounts use integer cents (`USD` cents + converted `KHR` riel snapshots). Domain tables live in `apps/api/src/db/migrations/0000_unified_baseline.sql` and `0002_integrations_vault.sql` with PostgreSQL Row-Level Security (`.enableRLS()`) enabled across all application tables to block unauthorized PostgREST/anon access on Supabase.

### Schema Highlights

1. **Tenancy, Onboarding, SaaS & Exchange Rates:**
   - `merchants` (anchored by Kampot Coffee UUID `00000000-0000-4000-8000-000000000001`), `merchant_applications`, `platform_role_assignments` (`platform_super_admin`, `platform_support`), `saas_plans`, `merchant_subscriptions` (manual activation/grace periods), and `merchant_exchange_rates` (`USD` ↔ `KHR`).
   - `store_settings` (`store_settings_merchant_uq`), `pickup_locations` (55 Kampot Coffee branches preserving legacy IDs), `branch_product_overrides`, and `promo_banners` (`subtitle`, `starts_at`, `ends_at`, `translations_json`).
2. **OPA RBAC, Memberships & Branch Scoping:**
   - `merchant_roles` (`role_key`, `name`, `description`, `color`, `is_system`, `permissions_json`) with 5 seeded system roles (`merchant_owner`, `branch_manager`, `cashier`, `barista`, `accountant`) plus custom roles.
   - `merchant_memberships` (nullable `role_id` so removing a member from a role leaves their active account enabled without assigning permissions) and `membership_branch_scopes` (`all_branches` vs `selected_branches`).
3. **Auth, Linking, MFA & Privacy:**
   - `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `user_mfa_configs` (TOTP + recovery codes), `email_otp_tokens`, `auth_rate_limits`.
   - `customers` (`is_guest`, `preferred_locale`), `merchant_customers` (merchant-specific preferences and `marketing_consent_status` initialized to `'not_asked'`), `customer_consent_events`, `privacy_requests`, `auth_identities`, `account_link_tokens`, `telegram_login_tokens`, and `sessions`.
4. **Bilingual Catalog (`pg_trgm`), Cart, Orders & Payment Verification Ledger:**
   - `categories`, `products` (with `pg_trgm` GIN indexes + `products_merchant_image_path_idx`), `promo_banners` (`promo_banners_merchant_image_path_idx`), `option_groups`, `option_values`, `product_option_groups`, `carts`, `cart_items`, `cart_item_options`.
   - `orders` (preserving `pickup_location_id = NULL` on historical rows; Domain 3 orthogonal `acceptance_status`, `preparation_status`, `handoff_status`, `exception_status`, `priority_level`, `pickup_deadline_at`, `version`, `source_platform`, and `orders_merchant_created_idx`), `order_items`, `order_item_options`, `payments` (`payment_classification`, `verification_status`), `payment_verifications` ledger, `stripe_webhook_events`, `cutluy_webhook_events`, `order_status_events`, `notification_deliveries`, and `audit_logs`.
5. **Domain 3 Store Operations, KDS, Pickup Credentials, POS Registers & Refunds:**
   - `branch_capacity_configs`, `kds_order_item_tickets` (station routing + `version`/`last_mutation_key` bump idempotency), `order_packaging_items` (derived pack checklist + substitutions), `order_pickup_credentials` (single-use expiring PIN/QR revealed only to owning customer), `pos_register_sessions` & `pos_cash_movements`, `order_receipts_invoices` (`RCP-*`, `INV-*`, `CN-*`), `order_exceptions`, and `order_refunds`.
6. **Domain 4 Inventory, Procurement, FIFO Layers & Equipment:**
   - `merchant_inventory_policies`, `inventory_items`, `inventory_locations` (`central_warehouse` + per-branch stockrooms), `inventory_lots` (lot number, expiry, status, micro-cent cost), `order_inventory_requirements` (frozen snapshots at checkout), `order_inventory_allocations`, `inventory_movements` (idempotent double-entry ledger), `inventory_fifo_cost_layers` & `inventory_fifo_consumptions` (physical-expiry-independent FIFO cost tracking), `suppliers`, `supplier_catalog_items`, `inventory_purchase_orders` & `inventory_purchase_receipts`, `inventory_transfers`, `inventory_batches`, `inventory_physical_counts`, `inventory_waste_logs`, `inventory_cost_adjustments`, and `branch_equipment_status` / `equipment_telemetry_events`.
7. **Domain 5 Loyalty, Drink Passes, Canonical Settlements & Refund Claims:**
   - `loyalty_program_configs`, `customer_loyalty_wallets`, `loyalty_point_transactions`, `customer_stamp_cards`, `loyalty_reward_vouchers`, `loyalty_reservations`, `drink_pass_plans`, `customer_pass_purchases` (`terms_snapshot`, `settlement_key`, `settlement_review_status`, `refund_settlement_key`, `refund_review_status`), `customer_drink_passes`, `order_pass_redemptions`, `payment_settlements` (cross-path uniqueness across order & pass grants), and `pass_refund_claims` (atomic external refund reference claims).
8. **Domain 6 Staff & Daily Operations:**
   - `staff_ops_policies`, `staff_shifts`, `staff_leave_requests`, `staff_shift_swap_requests`, `staff_kiosk_terminals`, `staff_kiosk_credentials`, `staff_time_entries`, `staff_time_punches`, `staff_time_entry_corrections`, `staff_timesheets`, `staff_timesheet_exports`, `staff_timesheet_export_items`, `tip_pools`, `tip_pool_allocations`, `tip_adjustments`, `tip_pool_source_orders`, `training_modules`, `staff_training_assignments`, `staff_skills`, `staff_goals`, `staff_performance_reviews`, `checklist_templates`, `checklist_template_versions`, `checklist_runs`, `checklist_run_items`, `checklist_run_reviews`, `staff_operational_alerts`, `staff_private_media_files`, `equipment_maintenance_schedules`, `equipment_repair_tickets`, and `equipment_inspection_logs` (31 Domain 6 RLS tables + additive maintenance lockout columns on `branch_equipment_status`).
9. **Domain 7 Reporting Indexes:**
   - Reporting composite indexes over orders, payment verifications, canonical settlements/pass purchases, inventory movements/FIFO consumptions, loyalty/pass redemptions, register sessions, checklist runs, and repair tickets.
10. **Delivery & Logistics Schema (Modules 27–29):**
   - 14 RLS-enabled tables (`merchant_delivery_defaults`, `branch_delivery_configs`, `branch_delivery_zones`, `customer_delivery_addresses`, `delivery_vehicles`, `driver_profiles`, `delivery_assignments` with `delivery_assignments_order_created_idx`, `delivery_assignment_events`, `delivery_handoff_credentials`, `driver_tracking_devices`, `driver_latest_locations` indexed on `expires_at`, `driver_documents`, `driver_safety_checks`, `driver_expenses`) plus additive delivery snapshot columns on `orders`, retaining `last_accepted_fix_at` on tracking devices and `primary_tracking_started_at` on `delivery_assignments`.
11. **Durable Notification Outbox, Worker Fencing & Scheduler Telemetry:**
   - `notification_event_seq`, `orders.telegram_receipt_sequence`, `orders.telegram_receipt_lock_token`, `telegram_receipt_lock_expires_at`, `telegram_receipt_ambiguous_at`, `notification_deliveries` (`claim_token` worker lease fencing + `notification_deliveries_dedupe_key_uq`), and `scheduler_runs` (recording cleanup, expiry, checklist, notification sweep, and `supabase_keep_alive` heartbeat runs).
12. **Modular Integrations & Secrets Vault (`0002_integrations_vault.sql`):**
   - `integration_provider_configs` (AES-256-GCM encrypted `secrets_ciphertext`/`secrets_iv`/`secrets_auth_tag` + non-secret `config_json` + `is_enabled` + `key_version`, scoped per `(merchant_id, provider_key)` with `tenant_isolation_policy` RLS and `anon`/`authenticated` revokes) and `integration_audit_events` (recording saves, 15s secret reveals, provider resets, and connection tests alongside central `audit_logs`). Resolves credentials live in `vault > .env > unset` order with Redis cross-instance cache invalidation and `merchant.integrations.manage` OPA RBAC enforcement (52 total permissions: 48 merchant + 4 platform).

---

## 4. Authentication, OPA RBAC & Account Linking

1. **Telegram Mini App (`POST /api/auth/telegram/verify`):**
   - Verifies `window.Telegram.WebApp.initData` via `HMAC-SHA256("WebAppData", TELEGRAM_BOT_TOKEN)`, upserts `customers` + `auth_identities`, and issues an in-memory Bearer token.
2. **Standalone Web, Guest Sessions & Security (`Better Auth` + `sessionAndMfa.ts`):**
   - Supports Email/Password (10+ chars, lockout, verification, reset), Email OTP, RFC 6238 TOTP MFA + recovery codes, active session listing/revocation, optional Google/Facebook OAuth (**no Sign in with Apple**), and `POST /api/auth/guest` (automatically invoked when an anonymous shopper adds a drink to their bag).
   - **Sign in with Telegram** deep-link flow (`POST /api/auth/telegram/login-request` + poll) and cross-platform link codes (`POST /api/auth/link/code` / `redeem`) merge carts, orders, and verified phones atomically.
3. **Open Policy Agent (OPA) RBAC Engine (`apps/api/src/modules/access/`):**
   - Authoritative permission checks (`requireScopedStaff`, `requirePlatformOperator`) and role/member mutations evaluate [rbac.rego](../apps/api/src/modules/access/policies/rbac.rego) via compiled WASM (`@open-policy-agent/opa-wasm`) or fail-closed HTTP sidecar (`OPA_URL` / `OPA_POLICY_PATH`).
   - Merchant roles cannot inherit `platform.*` permissions, `merchant_owner` resolves full merchant permissions, parent permissions expand declaratively (`PERMISSION_IMPLICATIONS`), and removing a member from a role clears `role_id` (`NULL`) while leaving their account active (`is_active = true`).

---

## 5. Ordering, Payment Verification Ledger, KDS, POS & Verified Handoff (Domains 1–3)

```mermaid
stateDiagram-v2
    [*] --> pending_payment : Create order from Web/Telegram cart or POS (/api/staff/pos/orders)\n(FOR NO KEY UPDATE capacity lock, ASAP lead time, KDS & packaging derivation)
    pending_payment --> pending_payment : Payment failed/expired/scanned\n(retry Stripe Sandbox, CutLuy KHQR, or manual Cash/KHQR)
    pending_payment --> paid : Verified Stripe Sandbox webhook (simulated_sandbox)\nor CutLuy payment.completed (provider_evidence_received)\nor Cash/External KHQR counter recording
    paid --> preparing : Staff accepts & starts preparation (orthogonal to real payment verification)
    preparing --> ready_for_pickup : All station KDS tickets bumped or staff marks ready\n(issues single-use expiring PIN + QR credential + RCP-* snapshot)
    ready_for_pickup --> ready_for_pickup : Customer Slide acknowledges ready info (does NOT complete order)
    ready_for_pickup --> completed : Staff verifies 6-digit PIN/QR (/verify-pickup or /pickup/verify-code)\n(real_external gated on staff_verified payment)
    ready_for_pickup --> no_show : Deadline passed -> manager marks no-show (remains in exceptions queue)
    paid --> canceled : Staff cancels (or POS/branch exception)
    preparing --> canceled : Manager-approved cancel + verified refund / CN-* credit note
```

- **Orthogonal Order Axes & Verified Pickup (`orders/operations.ts`, `staff/routes.ts`):**
  - Alongside compatibility `status`, `orders` tracks `acceptanceStatus` (`pending_acceptance`/`accepted`/`rejected`), `preparationStatus` (`awaiting_prep`/`preparing`/`ready_for_pickup`/`completed`/`canceled`), `handoffStatus` (`not_ready`/`awaiting_customer`/`customer_acknowledged`/`handed_off`/`no_show`), and `exceptionStatus`.
  - `order_pickup_credentials` issues expiring, single-use 6-digit PINs and QR tokens revealed only to the owning customer (`pinCode`/`qrToken` masked on staff DTOs). Customer slide acknowledgment records `customer_acknowledged` without transitioning `status` to `completed`. Real cash/external KHQR orders require `staff_verified` payment before verified handoff.
- **D1 & D2 Payment Classification, POS Registers & Financial Reconciliation (`payments/verification.ts`, `payments/posAndRegisters.ts`):**
  - **Stripe Sandbox (`simulated_sandbox`):** Drives test order fulfillment in the barista queue while strictly excluded from cash drawer totals, real revenue KPIs, customer verified spend, and real-value entitlements (`assertRealVerifiedPaymentForEntitlement`).
  - **CutLuy KHQR, Cash & External KHQR (`real_external`):** CutLuy `payment.completed` marks provider evidence (`provider_evidence_received`), while authorized staff verify or record Cash / External KHQR / CutLuy payments (`staff_verified`, `rejected`, `reversed`) in `payment_verifications`.
  - **POS & Cash Register Sessions:** `POST /api/staff/pos/orders` supports counter orders with cash/KHQR/sandbox modes; `pos_register_sessions` & `pos_cash_movements` track opening float, cash sales, cash refunds, paid-in/out/safe-drops, expected vs counted close, discrepancy pending, and manager approval; `GET /api/staff/payments/reconciliation` enforces single-counted totals.
- **Station KDS, Derived Packaging & Exceptions (`staff/capacityAndKds.ts`, `orders/exceptions.ts`):**
  - Multi-station routing (`espresso_bar`, `cold_bar`, `bakery_kitchen`, `pack_handoff`) with optimistic `expectedVersion`/`mutationKey` bump idempotency and SSE reconnect resync (`syncedAt`).
  - Derived pickup packaging checklists (`order_packaging_items`) support packed/shortage/substitution states alongside active Domain 4 FEFO lot reservations and FIFO cost deductions.
  - Stage-gated modifications/cancellations, `order_refunds` + `CN-*` credit notes + register cash refund movements, pickup deadline extensions, no-shows, and branch disruptions.
- **Single-Receipt Telegram Updates, Barista Alerts & SSE:**
  - `enqueueOrderNotificationOutbox` + `apps/api/src/worker.ts` persist and dispatch editable Telegram receipts (`editMessageText`) via the durable `notification_deliveries` outbox.
  - `OrderRealtimeHub` enforces origin allowlists, per-principal stream caps (`5`), and tenant + branch scoping across `/api/orders/stream` and `/api/staff/orders/stream`.

---

## 6. Inventory, Procurement, FIFO Costing & Equipment (Domain 4)

- **Branch-Scoped FEFO Stock Ledger & Live Servings (`modules/inventory/ledger.ts`, `packages/shared/src/servings.ts`):**
  - Captures frozen ingredient & packaging snapshots (`order_inventory_requirements`) on order creation, allocates eligible non-expired/non-quarantined lots strictly by FEFO (`sortLotsFefo`), revalidates reservations on consumption/transfer dispatch, and releases reservations idempotently across cancel, expiry (`expireUnpaidOrders.ts` & `/api/internal/cron/expire-unpaid-orders`), and no-show flows.
  - Calculates live makeable servings (`floor(eligibleUnreservedStock / requiredPerServing)` across base recipe + selected modifiers) for staff (`/staff/availability`, exposing limiting ingredient names) and safe `maxOrderableQuantity` caps for Web & Telegram customers (hiding raw grams/milliliters and limiting ingredients), pushing real-time updates over `GET /api/branches/:branchId/availability-stream`.
- **Persisted FIFO Accounting Layers (`modules/inventory/costingAndBatch.ts`):**
  - Maintains arrival-ordered `inventory_fifo_cost_layers` independently of physical expiry/quarantine status so consuming an earlier-expiring batch never reuses a depleted receipt's cost after expiry; supports `fifo` vs `weighted_average` direct product costing, batch prep yields, and additive `inventory_cost_adjustments`.
- **Procurement, Transfers & Equipment Telemetry (`modules/inventory/procurement.ts`, `equipment.ts`):**
  - Manual supplier POs, multi-part receiving with quality discrepancies and over-receive guards, 4-stage `central_warehouse` <-> branch transfers, physical cycle counts, prep/spoilage waste logs, `X-Equipment-Telemetry-Token` device telemetry with sequence/stale guards, and staff manual equipment overrides.

---

## 7. Loyalty, Drink Passes & Canonical Settlement Uniqueness (Domain 5)

- **Points, Stamps, Vouchers & Allowance Reservations (`modules/loyalty/service.ts`):**
  - `ALLOW_STAGING_LOYALTY_RULES` gates unapproved staging loyalty rules while preserving negative reversals; customer Web & Telegram linked accounts share a single `customer_loyalty_wallets`, `customer_stamp_cards`, and `customer_drink_passes` balance; every pass/points reservation closes transactionally across prep cancellation, unpaid expiry, and no-show paths independently of ingredient prep waste.
- **Canonical Settlements, Atomic External Refund Claims & Deadlock-Safe Reconciliation (`modules/payments/settlements.ts`, `posAndRegisters.ts`):**
  - `payment_settlements` enforces cross-path `(merchant_id, canonical_provider, normalized_reference)` uniqueness across orders and pass purchases (requiring real counter receipts or drawer `paid_in` references for cash, never request-ID fallbacks, and blocking Stripe Sandbox / provider-evidence-only events from granting passes).
  - `pass_refund_claims` atomically claims confirmed external pass refund references under `(merchant_id, canonical_provider, normalized_reference)` (`409` on concurrent reuse across purchases while allowing `idempotencyKey` retries), flags ambiguous legacy records for finance review, and reconciles Prepaid Pass Collections & Refunds separately from Drink Sales.
  - `evaluateBranchCapacity` uses `FOR NO KEY UPDATE` on `pickup_locations` while POS cash checkout locks `pos_register_sessions FOR UPDATE` first, eliminating PostgreSQL `40P01` deadlocks against concurrent register closing.

---

## 8. Staff & Daily Operations (Domain 6)

- **Scheduling, Attendance & Branch Kiosks (`modules/staffOps/scheduling.ts`, `attendance.ts`):**
  - Managers create, edit, and publish branch shifts (`Asia/Phnom_Penh` ICT attribution supporting overnight shifts) using unified `FOR UPDATE` scheduling conflict checks (`assertNoShiftSchedulingConflicts`); leave approvals block (`409`) with affected shift summaries when assigned shifts overlap, and stale swap approvals (`409 STALE_SHIFT_SWAP`) are rejected atomically.
  - Supports self-service clock-in/break/clock-out (rejecting kiosk terminal tokens) and paired shared-tablet floor punches on dedicated unauthenticated-shell `/staff/kiosk` (`/kiosk` redirect) via `X-Kiosk-Token` (`terminal-roster`, `staffShortCode`/member + masked PIN `scrypt` lockout, or QR badge scan/fallback) with terminal rotation, revocation, input clearing, and `403` isolation on staff management routes (`requireScopedStaff`).
- **Payroll-Ready Timesheets & Verified Tip Reconciliation (`modules/staffOps/payrollAndTips.ts`):**
  - Enforces single-period ownership (`assigned_timesheet_id`) across attendance entries and approved tip allocations (`ambiguous_overlap_review_required` resolved explicitly via `/api/staff/ops/timesheets/overlaps` + `resolve-overlap`), per-`(timesheet_id, revision_number)` payout-initial uniqueness (`staff_timesheet_export_items_payout_initial_uq`), mixed-batch row classification (`INITIAL_EXPORT`, `REPEAT_DOWNLOAD`, `PREVIEW_DRAFT`), replacement revision creation when direct reapproval changes exported payable totals (linking `replacesRevisionNumber` and `replacedExportId` across CSV and JSON while preserving prior snapshots), and `needs_reapproval` + `revisionNumber + 1` on post-export corrections.
  - Reconciles tip pools strictly from completed, `real_external` + `staff_verified` orders while excluding Stripe Sandbox, unverified webhooks, refunds, and `service_charge_cents`, supporting audited adjustments and approval.
- **Training, Versioned Checklists & Equipment Maintenance Lockout (`trainingAndPerformance.ts`, `checklists.ts`, `maintenance.ts`):**
  - Tracks mandatory modules, expiry warnings (`certExpiryWarningDays`), skills, goals, shared coaching vs `manager_only_confidential` evaluations, and read-only operational context metrics.
  - Generates idempotent recurring runs (`recurrence_slot_key` + ICT `dueTimeLocal`), exposes `CRON_SECRET`-authenticated `/api/internal/cron/staff-ops-checklists` (live cron timer inactive until approval), delivers deduplicated branch-manager alerts (`staff_operational_alerts`), enforces `completed -> reviewed_*` locks with audited `reopen` (`checklist_run_reviews`), and isolates evidence privately in PostgreSQL (`db_private`) or a verified non-public `SUPABASE_PRIVATE_EVIDENCE_BUCKET` (never `SUPABASE_STORAGE_BUCKET`) served only via branch-scoped `/api/staff/ops/checklists/evidence/:assetId`, with branch-scoped retry-safe migration that preserves shared catalog, variant, and published CMS storefront (`storefront_pages.sections_json`, `seo_json`) URLs (`shared_reference_review_required`).
  - Connects out-of-service repair tickets to `branch_equipment_status` and `evaluateEquipmentReadinessState`, enforcing `maintenance_restriction > manual_override > stale > telemetry` across `/api/menu`, `/api/orders`, `/api/staff/pos/orders`, telemetry ingestion, and branch SSE updates.

---

## 9. Reporting & Intelligence (Domain 7)

- **Shared Server-Side Reporting Engine (`modules/reporting/`, `packages/shared/src/schemas.ts`):**
  - Replaces client-side `staffOrders.list('all')` aggregation with branch-scoped reporting endpoints (`/api/staff/reports/overview`, `sales`, `operations`, `inventory-margin`, `forecast`, `drilldown`, `definitions`, `export.csv`) grounded in canonical order and drink-pass settlements (`payment_settlements`, `order_refunds`, `pass_refund_claims`).
  - Enforces real calendar-date validation (`isValidCalendarDate`, rejecting invalid dates such as `2026-13-01` or `2026-02-29` with `400` before window math) and exact `Asia/Phnom_Penh` (`+07:00`) ICT midnight boundaries across reports, equivalent previous-period comparisons, union drilldowns, and CSV exports.
  - Excludes Stripe Sandbox (`simulated_sandbox`) orders uniformly from verified revenue, refund totals, and operational KPIs (`activeQueueCount`, `completedPickupsCount`, `canceledCount`, `noShowCount`, `branchBreakdown[].activeQueueCount`, `channelSplit`), while exposing separate Sandbox counters and keeping `pending_verification` items distinct.
- **FIFO Cost-Coverage Margin, Forecasts & Permission-Matched UI (`StaffDashboardPage`, `StaffReportsPage`, `reportingUiHelpers.ts`):**
  - Computes gross margin strictly from verified consumption allocations against `inventory_fifo_cost_layers`: returns `unavailable` when zero orders are fully costed, `costed_subset_only` computed over the exact costed order subset when partially covered (preserving resolved `$0.00` layers while warning on missing allocations and `unresolved_opening_cost`), and `complete` when 100% covered.
  - Generates explainable comparable-weekday demand forecasts (`forecast.ts`) from trailing 8-week ICT history (explicitly entering `insufficient_history` when `< 3` active comparable days exist), serves DB-paginated PII-redacted drilldowns (`ORDER BY created_at DESC, source_id DESC`, filter reset to Page 1), and applies formula-neutralized audit-logged CSV exports (`reports.csv.exported`).
  - Matches OPA effective permissions end-to-end across API responses and UI (`requireScopedStaff` requiring `reports.revenue.read` for monetary fields and `orders.export` + tab permission for CSV; `reportingUiHelpers.ts` evaluating `hasPermission` without legacy `'admin'` label bypasses). Also supports delivery metrics (`/api/staff/reports/delivery` & `export.csv?reportType=delivery`). See [docs/REPORTING_METRICS.md](REPORTING_METRICS.md).

---

## 10. Delivery & Logistics, OwnTracks & MapLibre/OpenFreeMap (Modules 27–29)

- **Multi-Branch Delivery Quote & Deterministic Selection (`modules/delivery/quoteEngine.ts`, `geo.ts`):**
  - Supports Web & Telegram Mini App `pickup | delivery` mode with MapLibre + OpenFreeMap pin placement and saved addresses across all 55 Phnom Penh branches, using straight-line Haversine distance (`distanceBasis: 'straight_line_haversine'`), polygon/radius zone matching, ICT delivery hours, capacity checks, and deterministic tie-breaking (`fee -> distance -> combinedLoadPct -> sort_order ASC, branch_id ASC`), snapshotting branch, zone, address/pin, fee, and dual USD/KHR totals onto `orders`.
  - Real cash & external KHQR orders require `verificationStatus = 'staff_verified'` prior to driver dispatch or PIN handoff (`409 PAYMENT_VERIFICATION_REQUIRED`); Stripe Sandbox remains isolated from verified totals.
- **Dispatch Queue, Single-Use PIN Handoff & OwnTracks Privacy (`dispatchService.ts`, `owntracksIngest.ts`, `driverOpsService.ts`):**
  - Integrates KDS readiness with branch-scoped dispatch, fleet compliance (shifts, vehicles, verified docs, safety checks), driver mobile jobs (`/staff/driver`), expiring single-use 6-digit customer PIN handoff with atomic lockout & audited dispatcher reissue, failed/return-to-branch Domain 4 prep waste, and private-media driver expense receipts.
  - OwnTracks HTTP ingest (`POST /api/delivery/tracking/owntracks`) uses revocable per-device Basic credentials (SHA-256 hashed at rest), atomic canonical locking (`ORDER BY id ASC`) matching `dispatchService.ts`, primary-stop tracking windows (`primary_tracking_started_at` captured post-lock with conservative whole-second `tst` filtering), immediate scoped `driver_latest_locations` deletion on completion/reassignment/return/cancellation/revocation, monotonic replay tracking via `last_accepted_fix_at`, and bounded `CRON_SECRET`-protected cleanup (`GET/POST /api/internal/cron/cleanup-delivery-locations`). See [DRIVER_SETUP_GUIDE.md](DRIVER_SETUP_GUIDE.md).

---

## 11. Security Controls & Production Operations

- **Security Hardening:** Helmet & Vercel SPA CSP (`frame-ancestors` `'self'`, `https://web.telegram.org`, `https://*.telegram.org`), CORS + CSRF Origin checks, `BETTER_AUTH_URL` production validation (preventing Host header poisoning), OPA role-dominance & branch-scope guards (`merchant_owner` exclusivity, no self-promotion/demotion or self branch-scope expansion), driver onboarding eligibility checks, private-media domain isolation (`driverDocuments`/`driverExpenses` vs checklist evidence), `pino` redaction, PostgreSQL TLS verification (`verify-full`/`verify-ca`), Redis/Valkey shared auth rate limiting + bounded `MemoryRateLimitStore` (`10,000` entry cap) + fail-closed `503 RATE_LIMIT_STORE_UNAVAILABLE` in production, `512 KB` global Fastify `bodyLimit` (`4 MB` per-route on base64 uploads), `sharp` EXIF stripping & WebP sanitization (`storage.ts`), and PostgreSQL RLS on all application tables.
- **Durable Notifications & Diagnostics:** Transactionally enqueued PostgreSQL `notification_deliveries` outbox processed by the bounded worker (`apps/api/src/worker.ts` using `FOR UPDATE SKIP LOCKED`, `claim_token` worker fencing, per-order Telegram receipt lease coordination, exponential backoff, `dead_letter`, sequence-bound ambiguous-timeout & terminal-recovery repairs without advancing `telegram_receipt_sequence`, and monotonic stale-edit guards) alongside PII/credential-free `GET /api/staff/ops/diagnostics` and `POST /api/staff/notifications/:deliveryId/retry`. See [docs/OPERATIONS_RUNBOOK.md](OPERATIONS_RUNBOOK.md).
- **Performance & Memory:** Content-type-gated gzip compression (Node server), lazy-loaded `sharp` (`cache(false)`, `concurrency(1)`) for light serverless cold starts, `AbortSignal.timeout` on storage/OPA fetches, SQL-level principal/folder filters and batched driver/media/order queries, hot-path composite indexes (`orders_merchant_created_idx`, `delivery_assignments_order_created_idx`, `products_merchant_image_path_idx`, `promo_banners_merchant_image_path_idx`), bounded SSE stream cap (`500` total, `5` per principal, 45s Vercel lifetime), route-level code splitting (`React.lazy`, including `DeliveryLocationMiniMap` and conditional MapLibre CSS), `Cache-Control: no-store` on `/api/auth/*`, and `pg_trgm` GIN indexes for fast EN/KM menu & branch filtering.
- **CI/CD:** GitHub Actions (`.github/workflows/ci.yml`) runs `pnpm typecheck`, `pnpm build`, and `pnpm test` against PostgreSQL 16 on every push/PR to `main`, gating Vercel production deployments.
