# Platform & Coffee Ordering Domain

Ubiquitous language for the **Kampot Coffee** specialty coffee, bistro, counter pickup, and branch delivery platform anchored in Cambodia-first operations (with multi-tenant schema preserved and `/api/platform/*` / `/api/discovery/*` deactivated in single-business Kampot Coffee mode via `ACTIVE_MERCHANT_SLUG=kampot-coffee`).

## Tenancy & Platform Administration

> **Deployment Lock Note:** Under the active single-business `kampot-coffee` deployment, `Platform Operator`, `Merchant Application`, `SaaS Plan`, and `Entitlement` remain schema-retained in PostgreSQL (`0000_unified_baseline.sql`) while `/api/platform/*` and `/api/discovery/*` return `404 ENDPOINT_DISABLED` and SaaS plan limits are bypassed.

**Platform Operator**:
An operator authorized at the global SaaS level to review merchant applications, manage business activation and suspension, and assign SaaS subscriptions.
_Avoid_: Store Admin, Super Staff, Global Barista

**Merchant**:
An independent coffee or bistro business operating its own storefront, branches, catalog, staff memberships, and customer relationships.
_Avoid_: Store, Tenant, Account

**Branch**:
A physical pickup location operated by a merchant where orders are prepared and collected.
_Avoid_: Store, Outlet, Venue

**Merchant Application**:
A formal request submitted by a prospective business to onboard onto the platform, subject to approval or rejection by a Platform Operator.
_Avoid_: Signup Form, Onboarding Ticket

**SaaS Plan**:
A platform-level subscription tier defining branch, catalog, staff, and feature entitlements assigned manually to a merchant without automatic billing.
_Avoid_: Customer Pass, Coffee Membership

**Entitlement**:
The active capability limits and grace-period rules governing what a merchant may operate under its manually assigned SaaS Plan.
_Avoid_: Permission, Role

**Customer Pass**:
A customer-facing prepaid drink pass or membership issued by a merchant (Checkpoints 106–107), distinct from a merchant's SaaS Plan.
_Avoid_: SaaS Plan, Subscription

## Identity & Access Control

**Membership**:
A user's authorization link to a specific merchant under a business role and branch scope, enabling one account to belong to multiple businesses.
_Avoid_: User Account, Global Role

**Branch Scope**:
The set of branches (`ALL_BRANCHES` or selected branches) within a merchant that a staff membership is permitted to view or operate.
_Avoid_: Store Permission, Location Filter

**Merchant Customer**:
A customer's merchant-specific relationship, storing preferences, locale, and marketing consent independently per business.
_Avoid_: Global User, Auth User

**Marketing Consent**:
An explicit opt-in or opt-out decision recorded for a Merchant Customer, initialized as unasked (`not_asked`) for legacy customers and never inferred.
_Avoid_: Transactional Alert Flag, Bot Write Access

## Payments & Verification

**Simulated Sandbox Payment**:
A test-mode payment processed via Stripe Sandbox (`sk_test_`) that can drive order preparation in test flows but never counts as real revenue, verifies a real payment, or grants real-value credit or entitlements.
_Avoid_: Real Payment, Paid Revenue

**Provider Payment Evidence**:
Cryptographically verified external gateway proof (such as a signed CutLuy KHQR completion webhook) attached to an order while awaiting manual staff verification.
_Avoid_: Staff Verification, Settled Revenue

**Staff-Verified Payment**:
A real cash, external bank/QR, or CutLuy KHQR payment explicitly verified and recorded by an authorized staff member in the verification ledger.
_Avoid_: Sandbox Payment, Auto-Paid

## Catalog & Branch Menus

**Branch Menu Override**:
A merchant's branch-specific rule that offers, hides, or reprices an existing catalog product at a designated branch without duplicating the underlying product.
_Avoid_: Duplicate Product, Cloned Menu Item

**Availability Window (Daypart & Seasonal)**:
Optional daily operating hours (`HH:MM` Cambodia time, ICT/UTC+7) and/or seasonal date range governing when a catalog product is actively orderable across storefronts and carts.
_Avoid_: Permanent Archive, Stock Out

**Multi-Quantity Modifier**:
A configurable multi-select modifier option (such as `Extra Espresso Shot`) allowing a customer to select `1×` up to a product-option cap (`maxQuantity`) per cup with linear price multiplication.
_Avoid_: Duplicate Modifier Options, Free-Text Quantity

**Allergen & Dietary Profile**:
Structured bilingual metadata attached to base products and modifier choices (e.g., `dairy`, `soy`, `nuts`, `vegan`) dynamically combined to reflect each customized drink cup.
_Avoid_: Unstructured Warning Prose Only

**Recipe BOM (`product_recipe_items`)**:
Structured ingredient bill of materials linking base products or optional modifiers to measurable ingredient quantities and units (`g`, `ml`, `shot`, `pump`) for downstream inventory tracking.
_Avoid_: Unstructured Prep Note, Inventory Ledger

## Pricing, Bundles, Availability & Commerce Suite

**Allergen Claim Status**:
Explicit provenance badge (`unreviewed` vs `merchant_verified`) separating unreviewed imported metadata from staff-confirmed dietary and allergen claims.
_Avoid_: Guaranteed Medical Safety Claim

**Scheduled Price Change**:
Time-bounded price override targeting either an entire merchant or a single branch, automatically taking precedence over static base prices during checkout and cart revalidation.
_Avoid_: Ad-Hoc Discount, Permanent Price Edit

**Synthetic Staging Tax Category**:
Configurable inclusive or exclusive tax rate (marked `isSyntheticStaging: true`, defaulting to `0 bps` until formally approved) used to exercise Cambodia/multi-rate pricing math cleanly without fabricating statutory tax policy.
_Avoid_: Live Statutory Tax Filing

**Product Bundle**:
A fixed or configurable multi-slot combo deal offering eligible product substitutions, per-slot surcharges, branch availability validation for every component, and proportional item-level price allocation.
_Avoid_: Unvalidated Free-Text Package

**Unified Availability Engine**:
Single server-side evaluator combining merchant/branch visibility, operating hours, daypart/seasonal windows, manual staff restrictions, branch equipment readiness, and pilot ingredient stock/reservations across storefront, cart, bundles, and checkout.
_Avoid_: Duplicated Client-Only Sold-Out Checks

**Storefront Collection & Custom Domain**:
Merchant-owned CMS content blocks with draft/scheduled/published status, XML sitemaps, URL redirects, and verified custom hostname mapping enforcing HTTPS in controlled hosting environments.
_Avoid_: Unverified Host Header Spoofing

## Orders, Payments & Store Operations (Domain 3)

**Order Acceptance (`acceptance_status`)**:
Explicit branch-level confirmation (`pending_acceptance` → `accepted` or `rejected`) guarded by live branch capacity and operating status before preparation begins.
_Avoid_: Implicit Overbooked Auto-Accept

**Preparation Station Ticket (`kds_order_item_tickets`)**:
Per-item kitchen/barista display unit routed to a branch station (`espresso_bar`, `cold_bar`, `bakery_kitchen`, `pack_handoff`) with optimistic concurrency (`version`) and idempotent bump keys.
_Avoid_: Whole-Order Blind Bump

**Assembly Readiness**:
State reached when every station ticket belonging to an order is `ready` (or `packed`) and derived packaging items are packed or authorized as substituted.
_Avoid_: Partial Drink Counter Release

**Packaging Checklist & Substitution (`order_packaging_items`)**:
Derived pickup cups, lids, sleeves, carriers, and pastry bags tracked per order with shortage flags and staff-authorized substitutions, preserved on the order record.
_Avoid_: Unrecorded Bag Improvisation

**Pickup Verification Credential (`order_pickup_credentials`)**:
Expiring, single-use 6-digit PIN and SHA-256 hashed QR token issued when an order is ready for pickup, verified by branch staff to complete handoff.
_Avoid_: Customer-Only Self-Completion

**Verified Handoff (`handoff_status`)**:
Physical transfer of a prepared order completed by authorized branch staff after validating the single-use pickup credential at the correct branch and confirming real payment settlement (`staff_verified`).
_Avoid_: Unsettled Counter Release

**Register Session & Cash Close (`pos_register_sessions`, `pos_cash_movements`)**:
Branch counter cash drawer lifecycle tracking opening float, single-recorded cash sales/refunds, paid-in/paid-out movements, expected vs counted cash close, and manager discrepancy approval.
_Avoid_: Mixing Stripe Sandbox Into Cash Totals

**Immutable Receipt & Tax Invoice Snapshot (`order_receipts_invoices`)**:
Frozen post-order receipt (`RCP-KC-*`), tax invoice (`INV-KC-*`), and refund credit note (`CN-KC-*`) documents preserving exact amounts, currencies, synthetic-tax disclosure, and verification status.
_Avoid_: Recomputing Past Receipts From Live Menu

**Order Exception & Verified Refund (`order_exceptions`, `order_refunds`)**:
Auditable operational recovery trail for stage-gated modifications/cancellations, branch disruptions, pickup extensions, no-show outcomes, and staff-verified real payment refunds/reversals.
_Avoid_: Silent Order Mutation Or Unverified Refund

---

## Inventory, Procurement & Equipment (Domain 4)

**Inventory Item (`inventory_items`)**:
Canonical merchant-scoped stockable entity (`ingredient`, `packaging`, or `prepared_item`) identified by stable `item_code`, base `RecipeUnit`, reorder point, par level, and weighted-average unit cost (`micro_cents`).
_Avoid_: Matching Stock By Product Name Or Display Label

**Storage Location (`inventory_locations`)**:
Named physical stockroom boundary scoped cleanly to either `central_warehouse` (`KAMPOT-CENTRAL-WH`) or a single `branch_stockroom` so branch balances remain independent.
_Avoid_: Shared Cross-Branch Stock Pool

**Stock Lot (`inventory_lots`)**:
Traceable batch of an `Inventory Item` at a `Storage Location` holding lot number, receipt timestamp, optional expiry (`expires_at`), status (`available`, `quarantined`, `expired`, `depleted`), `quantity_on_hand`, `quantity_reserved`, and `unit_cost_micro_cents`.
_Avoid_: Negative Or Unlotted On-Hand Adjustments

**FEFO Lot Selection (`sortLotsFefo`)**:
Deterministic physical picking rule that always allocates earliest eligible expiring lots first, followed deterministically by non-expiring lots ordered by receipt and creation time, while excluding `expired` and `quarantined` lots.
_Avoid_: Mixing Accounting Costing With Physical Expiry Order

**Order Inventory Requirement Snapshot (`order_inventory_requirements`)**:
Frozen per-order ingredient and packaging demand captured at order creation using stable `product_id`, `option_value_id`, `option_code_snapshot`, and `item_code` so later recipe or packaging edits never mutate open orders.
_Avoid_: Reading Live Recipes During Preparation Or Handoff

**Order Inventory Allocation (`order_inventory_allocations`)**:
Lot-level reservation, consumption, and waste ledger tracking how much of each order's frozen requirement is reserved, physically deducted, or marked as prep waste idempotently.
_Avoid_: Double-Deducting Stock On Pack Or Handoff Retries

**Inventory Movement Ledger (`inventory_movements`)**:
Append-only double-entry quantity & cost ledger keyed by unique `idempotency_key` reconciling every `inventory_lots` balance without mutating historical entries.
_Avoid_: Replaying Prototype Audit Logs Into Stock Balances

**Purchase Order & Partial Receipt (`inventory_purchase_orders`, `inventory_purchase_receipts`)**:
Manually reviewed and approved supplier procurement workflow supporting multi-part receiving, rejected/quarantined quality discrepancies, duplicate receipt idempotency, and over-receive guards (`409 OVER_RECEIVE_NOT_ALLOWED`).
_Avoid_: Automatic Supplier Ordering Or Unapproved Receiving

**Stock Transfer & In-Transit Stock (`inventory_transfers`, `inventory_transfer_lines`)**:
Four-stage inter-location movement (`requested` → `approved` → `in_transit` → `received`) that deducts source stock on dispatch and creates the destination lot only upon receipt, preserving lot number, expiry, and unit cost.
_Avoid_: Making In-Transit Stock Available At Both Locations Simultaneously

**Prepared Batch & Yield (`inventory_batches`, `inventory_batch_inputs`)**:
In-house preparation record (e.g., cold brew concentrate or house syrup) deducting FEFO input lots, rolling up input costs, recording expected vs actual `yield_pct`, and creating a dated output lot.
_Avoid_: Uncosted Or Untracked Batch Prep

**Accounting Valuation Policy (`merchant_inventory_policies.valuation_method`)**:
Merchant-configured financial costing method (`fifo` or `weighted_average`) used independently of physical FEFO picking to compute direct product costs (base recipe + modifiers + packaging + batch cost), with additive `inventory_cost_adjustments`.
_Avoid_: Overwriting Historical Lot Costs In Place

**Equipment Telemetry & Manual Override Precedence (`branch_equipment_status`, `equipment_telemetry_events`)**:
Authenticated, sequence-guarded device health pipeline with deduplication, out-of-order rejection, stale fail-closed gating, and authorized manual overrides that take precedence over telemetry while continuing to log incoming sensor state.
_Avoid_: Claiming Live Hardware Verification From Simulator Fixtures

---

## Loyalty, Drink Passes & Memberships (Domain 5)

**Loyalty Program Config (`loyalty_program_configs`)**:
Merchant-level loyalty rules (`pointsPerDollar`, `stampsPerEligibleDrink`, `stampsPerReward`, `earnMilestone`, `passFinalizeMilestone`, `noShowPolicy`, `approvalStatus`), initialized in staging (`configured_staging_pending_approval`) and gated behind `ALLOW_STAGING_LOYALTY_RULES` until formal approval.
_Avoid_: Hardcoded Live Reward Multipliers Or Unapproved Auto-Activation

**Drink Pass Plan & Purchase Terms Snapshot (`drink_pass_plans`, `customer_pass_purchases.terms_snapshot`)**:
Prepaid pass catalog template (`includedDrinks`, `unitValueCapCents`, `validityDays`, branch eligibility) whose commercial terms are frozen onto each `customer_pass_purchases` row at request time so later plan edits never silently alter an already-requested or granted pass.
_Avoid_: Mutating Active Passes When Admin Edits Plan Templates

**Canonical Payment Settlement (`payment_settlements`)**:
PostgreSQL-enforced unique settlement identity (`merchant_id`, normalized `canonical_provider`, normalized `normalized_reference`) spanning regular orders (`orders`) and prepaid pass purchases (`customer_pass_purchases`) so one receipt or external QR/CutLuy transaction can never grant more than one order verification or drink pass.
_Avoid_: Synthesizing Fallback Settlement Keys From Purchase Request IDs

**Pass Refund Claim (`pass_refund_claims`)**:
Separate PostgreSQL-enforced uniqueness identity (`merchant_id`, `canonical_provider`, `normalized_reference`, plus unique `pass_purchase_id`) atomically claiming confirmed external refund references (`409` on cross-purchase conflicts while permitting identical `idempotencyKey` retries) independently of incoming payment identities.
_Avoid_: Reusing Incoming Settlement Keys Or Application-Only Duplicate Checks

**Allowance Reservation & Pass Coverage (`loyalty_reservations`, `order_pass_redemptions`)**:
Order-scoped holds on customer points and pass drink allowances created at checkout, finalized at the configured milestone (`verified_pickup` or `preparing`), and released across all order terminations (including post-prep staff cancellations, no-shows, and unpaid expiry) independently of prep ingredient waste.
_Avoid_: Stranded Pass Allowances On Staff Cancel Or Non-`$0.00` Pass Totals

---

## Staff & Daily Operations (Domain 6)

**Branch Shift & Local Attribution (`staff_shifts`, `computeLocalShiftAttribution`)**:
Published or draft work shift scoped strictly to one merchant branch and one authorized staff member, computing `localShiftDate`, `endLocalShiftDate`, and overnight attribution (`isOvernight`) in branch-local `Asia/Phnom_Penh` (`+07:00`) while blocking overlapping assignments and approved-leave conflicts (`409`).
_Avoid_: Treating Employee Shifts And Cash Register Sessions As The Same Record

**Immutable Original Punch & Audited Correction (`staff_time_entries`, `staff_time_punches`, `staff_time_entry_corrections`)**:
Append-only attendance event (`clock_in`, `break_start`, `break_end`, `clock_out`) preserving every original timestamp and source (`staff_portal`, `branch_kiosk_pin`, `branch_kiosk_qr`) while requiring an audited correction row (and automatic timesheet `needs_reapproval` invalidation) for manager adjustments.
_Avoid_: Overwriting Original Punch Timestamps In Place

**Branch Kiosk Terminal & Staff Credentials (`staff_kiosk_terminals`, `staff_kiosk_credentials`, `staff_short_code`)**:
Branch-locked tablet credential (`X-Kiosk-Token`) paired once per branch device (`GET /api/staff/ops/kiosk/terminal-roster`), supporting staff selection or `staffShortCode` + masked salted `scrypt` PIN (with lockout after failed attempts) and rotated/revoked QR badge tokens for floor punches only, kept strictly separate from personal portal sessions.
_Avoid_: Sharing Terminal Credentials On Personal Portal Forms Or Cross-Branch Kiosk Punches

**Payroll-Ready Timesheet & Export Batch (`staff_timesheets`, `staff_timesheet_exports`, `staff_timesheet_export_items`, `assigned_timesheet_id`)**:
Single-period payroll attendance and approved-tip ledger row claiming payable `staff_time_entries` and `tip_pool_allocations` exclusively via `assigned_timesheet_id`, flagging ambiguous overlaps (`ambiguous_overlap_review_required`), advancing to a linked replacement revision (`replacesRevisionNumber`, `replacedExportId`) whenever corrections or changed direct reapprovals alter exported totals, and recording immutable per-`(timesheet_id, revision_number)` payout export claims so repeat CSV/JSON downloads are distinguished cleanly from new payouts.
_Avoid_: Double-Counting Overlapping Tip Pools Or Treating Repeat CSV Downloads As Second Payouts

**Versioned SOP Checklist, Reopen Audit & Private Evidence (`checklist_templates`, `checklist_runs`, `checklist_run_reviews`, `staff_operational_alerts`, `staff_private_media_files`)**:
Recurring branch operating procedure (`daily_open`, `daily_close`, `per_shift`, `weekly` in `Asia/Phnom_Penh`) preserving the completed template version snapshot, locking reviewed runs unless explicitly reopened via audited `checklist_run_reviews`, delivering deduplicated missed alerts to authorized branch managers, storing staff evidence privately in PostgreSQL (`db_private`) or a verified non-public `SUPABASE_PRIVATE_EVIDENCE_BUCKET` served per branch via `/api/staff/ops/checklists/evidence/:assetId`, and inspecting shared catalog, variant, and published storefront CMS (`storefront_pages.sections_json`, `seo_json`) references (`shared_reference_review_required`) before revoking legacy public objects.
_Avoid_: Publishing Staff Evidence On Public Bucket URLs Or Overwriting Concurrent Completions

**Confidential Performance Evaluation (`staff_performance_reviews`)**:
Manager-authored coaching or periodic evaluation separating `shared_with_staff` feedback (visible and acknowledgeable in self-service) from `manager_only_confidential` evaluations (never returned on `/my/*` endpoints and restricted by branch + OPA `ops.training.manage`), optionally storing read-only operational context.
_Avoid_: Exposing Confidential Manager Evaluations In Self-Service Endpoints

**Equipment Maintenance Lockout Precedence (`evaluateEquipmentReadinessState`, `equipment_repair_tickets`)**:
Deterministic 4-tier readiness hierarchy where an open repair ticket with `takes_equipment_out_of_service = true` locks `out_of_service_maintenance` (`is_operational = false`), outranking healthy telemetry signals, stale checks, and staff manual overrides (`409 MAINTENANCE_RESTRICTION_ACTIVE`) until the repair ticket is explicitly closed.
_Avoid_: Allowing Automated Telemetry Recovery Or Optimistic Toggles To Clear Confirmed Out-of-Service Repairs

---

## Reporting & Intelligence (Domain 7)

**Verified Net Sales & Settlement Reconciliation (`payment_settlements`, `order_refunds`, `pass_refund_claims`)**:
Server-computed revenue metric (`verifiedRealSales - completedRealRefunds`) grounded in canonical single-counted order and drink-pass settlements and completed refunds in `Asia/Phnom_Penh` ICT, separating verified `real_external` payments from `pending_verification` items and keeping `simulated_sandbox` (Stripe Sandbox) orders excluded from both financial totals and non-Sandbox operational KPIs (`activeQueueCount`, `completedPickupsCount`, `canceledCount`, `noShowCount`).
_Avoid_: Aggregating Client-Side `orders.list('all')`, Mixing Pass Refunds Out Of Drilldowns, Or Counting Stripe Sandbox In Operational Pickups

**FIFO Cost Coverage & Costed-Subset Margin (`costCoveragePct`, `marginBasis`, `inventory_fifo_consumptions`)**:
Inventory accounting completeness gate checking consumed quantities against persisted FIFO layer allocations (`inventory_fifo_cost_layers`) before reporting gross margin: `unavailable` when zero orders are fully costed, `costed_subset_only` when partial coverage exists (computing revenue and COGS strictly over the same fully costed order subset, preserving legitimate `$0.00` resolved layers while flagging missing allocations and `unresolved_opening_cost`), and `complete` when every consumed unit is backed by resolved layers.
_Avoid_: Returning Unqualified Margin Numbers On Missing FIFO Layers Or Mixing Uncosted Revenue With Costed COGS

**Reporting Business Day & Calendar Validation (`Asia/Phnom_Penh`, `isValidCalendarDate`)**:
Date boundary (`00:00:00` to `23:59:59.999` UTC+7) enforced uniformly across report windows, equivalent prior-period comparisons, paginated drilldowns, CSV exports, and demand forecast start dates, validating real calendar dates (rejecting impossible dates such as `2026-13-01` or `2026-02-29` with `400 VALIDATION_ERROR`) prior to window math or database queries.
_Avoid_: Silent Date Rollover Or Passing Invalid `YYYY-MM-DD` Strings To Timestamp Construction

**Explainable Comparable-Weekday Demand Forecast (`forecast.ts`, `insufficient_history`)**:
Advisory non-auto-ordering staffing and prep projection calculated over the trailing `8` weeks of matching ICT weekdays for verified `real_external` demand; emits `insufficient_history` until at least `3` comparable active days exist, and respects effective OPA permission redaction and audit-logged CSV safety (`=`, `+`, `-`, `@`, `\t`, `\r` neutralization).
_Avoid_: Opaque Black-Box Forecasts, Automated Purchasing Triggers, Or Legacy Role-Label UI Bypasses

---

## Delivery & Logistics (Modules 27–29 / Domain 8)

**Fulfillment Mode (`fulfillmentMode`)**:
Orthogonal order fulfillment channel (`pickup` | `delivery`) separate from order capture platform (`sourcePlatform`: `web` | `telegram` | `pos`), enabling comparable Web vs. Telegram delivery and pickup reporting.
_Avoid_: Conflating Fulfillment Mode With Ordering Channel

**Straight-Line Haversine Distance (`distanceBasis: 'straight_line_haversine'`)**:
Direct spherical Earth surface distance between a preparing branch and a customer's pinned dropoff coordinate used for zone radius eligibility and distance-tiered delivery fee calculation; explicitly labeled as straight-line rather than a road route.
_Avoid_: Referring To Straight-Line Radius Or Haversine Distance As Driving Or Road Route Distance

**Deterministic Multi-Branch Delivery Selection (`evaluateDeliveryQuote`)**:
Server-side candidate branch ranking when multiple of the 55 branches cover a pin: (1) currently open, `delivery_enabled`, within ICT delivery hours, under delivery and kitchen capacity, and items in stock; (2) lowest delivery fee (`deliveryFeeCents`); (3) shortest straight-line Haversine distance; (4) lowest combined active load percentage; (5) `sort_order ASC, branch_id ASC`.
_Avoid_: Client-Selected Arbitrary Branch Overrides On Unverified Addresses

**OwnTracks HTTP Device Credential (`driver_tracking_devices`)**:
Per-device revocable HTTP Basic credential (`deviceCode` username + SHA-256 hashed secret) bound server-side to a single `merchantMemberships` driver ID (`tid` ignored), accepting `location` updates only inside an active assignment window (`assignedSecondMs`), rejecting stale/duplicate/out-of-order/implausible-speed points, storing only latest coordinates with TTL expiry, and pausing off-duty.
_Avoid_: Shared Fleet Passwords, Client-Claimed Driver IDs, Or Permanent Route History Logs

**Single-Use Customer Delivery PIN (`delivery_handoff_credentials`)**:
Expiring, hashed 6-digit handoff credential (`timingSafeEqual` / single-use) presented by the customer to the currently assigned driver to atomically complete delivery and finalize eligible loyalty side effects, remaining usable offline during OwnTracks GPS outages.
_Avoid_: Cash-On-Delivery Collection Or GPS-Gated Final Handoff

---

## Integrations Vault, Keep-Alive & System Governance

**Integrations & Secrets Vault (`integration_provider_configs`, `integration_audit_events`)**:
Per-merchant, AES-256-GCM encrypted runtime configuration store (`0002_integrations_vault.sql`, RLS-enabled) for modular third-party providers (`stripe`, `cutluy`, `telegram`, `gmail_smtp`, `supabase_storage`, `oauth_social`, `automation_security`) managed at `/staff/integrations` under OPA permission `merchant.integrations.manage`, resolving credentials in strict `vault > .env > unset` precedence with Redis cross-instance hot-reload, masked registry views, and 15-second auto-remasking audited secret reveals.
_Avoid_: Storing Plaintext Provider Secrets In Database Rows, Requiring Redeploys To Rotate Integration Keys, Or Allowing Live Stripe (`sk_live_`/`pk_live_`) Keys

**Supabase Keep-Alive (`supabase_keep_alive`, `/api/internal/cron/keep-alive`)**:
`CRON_SECRET`-protected heartbeat endpoint recording real PostgreSQL table reads, `scheduler_runs` execution rows (60s cooldown), and optional Storage pings on a redundant 48-hour cadence (Vercel Schedules `0 3 */2 * *` + GitHub Actions `0 4 */2 * *`) to prevent Supabase Free-tier 7-day inactivity pauses.
_Avoid_: Unauthenticated Keep-Alive Routes Or Relying On Static Non-Database Health Checks To Keep Postgres Active

**System Audit Trail (`audit_logs`, `/staff/audit`)**:
Merchant- and branch-scoped operational accountability log enriched with actor identity and branch names via `GET /api/staff/audit-logs` (`Cache-Control: private, no-store`), surfaced in the Staff Portal with infinite-scroll lazy loading, action/target/actor facets, CSV export, and raw JSON metadata inspection.
_Avoid_: Logging Raw Secret Values In Audit Payloads Or Loading Unbounded Full-Table Audit History In One Request
