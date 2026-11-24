# Kampot Coffee — Reporting & Intelligence Metric Definitions

> Timezone: `Asia/Phnom_Penh` (`UTC+7`, no DST)
> Base Currency: `USD` (integer cents) with `KHR` Riel snapshots (`merchant_exchange_rates`, default `4100 ៛ / USD`, `100 ៛` retail rounding)
> Scope: Single business (`kampot-coffee`), multi-branch (`pickup_locations`)

Every dashboard KPI, detail tab in `/staff/reports`, drilldown query (`/api/staff/reports/drilldown`), and CSV export (`/api/staff/reports/export.csv`) uses the same canonical server-side definitions in `apps/api/src/modules/reporting/queries.ts` and `definitions.ts`.

---

## 1. Sales & Payments

| Metric | Source Tables | ICT Date Basis | Formula | Exclusions | Units / Currency |
|---|---|---|---|---|---|
| **Verified Drink Sales** | `orders`, `payments`, `payment_settlement_claims` | `orders.created_at` in ICT (`[fromDate 00:00+07:00, toDate+1 00:00+07:00)`) | `SUM(orders.total_cents)` across **distinct `orders.id`** where `payment_classification = 'real_external'`, `status <> 'pending_payment'`, and (`verification_status = 'staff_verified'` OR (`verification_status = 'reversed'` with a completed `real_external` refund)). Payment method resolved via `payment_settlement_claims` first, then latest `payments` row (`cash`, `external_khqr`, `cutluy`). | Excludes `simulated_sandbox` (Stripe Sandbox), `pending_payment`, `rejected`, unverified cash/KHQR, and webhook-only `provider_evidence_status`. `$0.00` pass/points-only orders are tracked separately and excluded from cash/QR totals. | USD cents & KHR Riel (`checkout_total_minor` when `checkout_currency = 'KHR'`, else `exchange_rate_khr_per_usd` snapshot) |
| **Verified Prepaid Pass Sales** | `customer_pass_purchases` | `COALESCE(verified_at, created_at)` in ICT | `SUM(amount_cents)` where `payment_classification = 'real_external'` AND `verification_status IN ('staff_verified', 'refunded')`. | Excludes `unverified` pass purchases (including `webhook_scanned` / `webhook_completed` without staff verification) and `rejected` rows. | USD cents & KHR Riel |
| **Completed Refunds** | `order_refunds`, `customer_pass_purchases`, `pass_plans` | `COALESCE(order_refunds.completed_at, created_at)` & `COALESCE(refunded_at, created_at)` in ICT | `SUM(order_refunds.amount_cents)` (`classification = 'real_external'`, `status = 'completed'`) + `SUM(customer_pass_purchases.amount_cents)` (`payment_classification = 'real_external'`, `verification_status = 'refunded'`). Includes prior-period sales refunded in the active ICT window; reconciles 1:1 across headline, `refunds` drilldown (`order_refund` / `pass_refund` labeled), and CSV. | Excludes `pending_approval`, `rejected`, and `simulated_sandbox` refunds. | USD cents & KHR Riel |
| **Net Verified Sales** | `orders`, `order_refunds`, `customer_pass_purchases` | Window-aligned ICT | `(Verified Drink Sales + Verified Prepaid Pass Sales) - Completed Refunds` (unclamped so partial and prior-period refunds reconcile 1:1 with CSV). | Excludes Stripe Sandbox and unverified payments. | USD cents & KHR Riel |
| **Verified Order Count & AOV** | `orders` | `orders.created_at` in ICT | `COUNT(DISTINCT orders.id)` for verified real orders. `AOV = Verified Drink Sales / Paid Verified Drink Orders` (`total_cents > 0`). | Excludes Stripe Sandbox, unverified orders, and `$0.00` pass/points-only orders from AOV denominator. | Orders / USD cents & KHR Riel |
| **Taxes, Discounts, Service Charges & Tips** | `orders` | `orders.created_at` in ICT | Explicit sums of `discount_cents`, `loyalty_discount_cents`, `pass_covered_cents`, `service_charge_cents`, `exclusive_tax_cents`, `inclusive_tax_cents`, and `tip_cents` on verified real orders. | Excludes Stripe Sandbox and unverified orders. Service charges and tips are never merged. | USD cents & KHR Riel |
| **Pending Verification & Stripe Sandbox** | `orders`, `customer_pass_purchases` | `orders.created_at` & `COALESCE(verified_at, created_at)` in ICT | Pending = non-canceled `real_external` orders and unverified `real_external` pass purchases not yet `staff_verified`, `rejected`, or `reversed`. Reconciles 1:1 across headline, `pending_verification` drilldown (`order` / `pass_purchase` labeled), and CSV. Sandbox = orders with `payment_classification = 'simulated_sandbox'`. | Never included in verified sales, net sales, product revenue, or gross margin. | Count / USD cents & KHR Riel |
| **Product & Modifier Performance** | `order_items`, `order_item_options`, `orders` | `orders.created_at` in ICT | `SUM(quantity)` and `SUM(line_total_cents_snapshot - allocated_discount_cents_snapshot)` for verified real orders; modifier delta = `price_delta_cents_snapshot * option.quantity * item.quantity`. | Excludes Stripe Sandbox and unverified orders. | Units / USD cents & KHR Riel |

---

## 2. Branch Operations

| Metric | Source Tables | ICT Date Basis | Formula | Exclusions | Units / Currency |
|---|---|---|---|---|---|
| **Hourly & Channel Order Volume** | `orders` | `orders.created_at` hour (`00`–`23`) in ICT | Count of non-sandbox orders grouped by ICT hour and `source_platform` (`web`, `telegram`, `pos`). Dashboard overview KPIs (`activeQueueCount`, `completedPickupsCount`, `canceledCount`, `noShowCount`, and `branchBreakdown.activeQueueCount`) apply the same non-sandbox exclusion. | Excludes Stripe Sandbox test orders. | Orders |
| **Prep & Pickup Wait Times** | `orders` | `orders.created_at` in ICT | Prep = `(ready_at - COALESCE(accepted_at, paid_at, created_at)) / 60s`; Pickup wait = `(handoff_completed_at - ready_at) / 60s`. Reports `avg`, `median`, `p90`, and `sampleCount`. | Excludes orders missing `ready_at` or `handoff_completed_at`, durations `< 0` or `> 24h`, and Stripe Sandbox orders. | Minutes |
| **Cancellations, No-Shows & Exceptions** | `orders`, `order_exceptions` | `created_at` in ICT | Counts `status = 'canceled'`, `no_show_at IS NOT NULL`, top `cancel_reason` values, and `order_exceptions`. | Excludes Stripe Sandbox orders. | Count / % |
| **Register Discrepancies** | `pos_register_sessions` | `closed_at` in ICT | Closed sessions where `discrepancy_cents <> 0`; `SUM(ABS(discrepancy_cents))` and `SUM(discrepancy_cents)`. | Open sessions excluded until closed. | Count / USD cents & KHR Riel |
| **Checklist Compliance** | `checklist_runs` | `local_run_date` (`YYYY-MM-DD` ICT) | Completion rate = `(completed + reviewed_approved) / total_runs * 100`; tracks `missed` and overdue open runs. | None. | Count / % |
| **Equipment Downtime** | `equipment_repair_tickets`, `branch_equipment_status` | Overlap with `[windowStart, MIN(now, windowEnd))` | Sums minutes for tickets with `takes_equipment_out_of_service = true` clamped to the report window, plus currently out-of-service unit count. | Telemetry reflects software/simulated events or manual status until physical hardware commissioning. | Minutes / Tickets |

> **Privacy Boundary:** Operations reports and drilldowns strictly exclude `staff_timesheets`, `staff_timesheet_exports`, `tip_pool_allocations`, and `staff_performance_reviews`.

---

## 3. Inventory, Margin & Loyalty

| Metric | Source Tables | ICT Date Basis | Formula | Exclusions | Units / Currency |
|---|---|---|---|---|---|
| **Ingredient Usage & Recorded FIFO Cost** | `inventory_movements`, `inventory_cost_layer_consumptions`, `inventory_cost_layers`, `inventory_items` | `inventory_movements.created_at` in ICT | Sums `ABS(quantity_delta)` and `ABS(total_cost_cents)` for `order_consume` / `batch_consume`, plus `waste` quantities. Flags items/movements linked to `unresolved_opening_cost` or `ambiguous_opening_balance = true`. | Does not fabricate unit costs for unresolved opening stock. | `g` / `ml` / `pcs` & USD cents / KHR Riel |
| **Waste & Stockouts** | `inventory_waste_records`, `branch_ingredient_stocks`, `inventory_items` | `inventory_waste_records.created_at` in ICT (stockouts = current live snapshot) | Groups waste by `reason` (`expired`, `damaged`, `preparation_waste`, `spoilage`, `count_variance`, `transit_discrepancy`). Stockout when `on_hand - reserved <= 0`; Low stock when `<= reorder_point`. | Untracked items (`is_tracking_enabled = false`) excluded from stock alerts. | Qty / USD cents & KHR Riel |
| **Gross Margin & Cost Coverage** | `orders`, `order_refunds`, `inventory_movements`, `inventory_cost_layer_consumptions`, `inventory_cost_layers` | `orders.created_at` in ICT | Each `order_consume` movement is verified against `inventory_cost_layer_consumptions`: `SUM(quantity_consumed)` must equal `ABS(movement.quantity_delta)` within `1e-6`, and every linked `inventory_cost_layers` row must be `cost_status = 'resolved'` with `ambiguous_opening_balance = false` (legitimate resolved `$0.00` allocations remain complete). When `0` verified paid drink orders are complete, `grossMargin` and `grossMarginPct` are `unavailable` (`null`). When partial, `Gross Margin = Costed Orders Net Revenue - Costed Orders FIFO COGS` computed strictly across the same fully costed order subset (`marginBasis = 'costed_subset_only'`). `Cost Coverage % = costedVerifiedDrinkOrders / verifiedDrinkOrders * 100`. | Excludes orders missing movements, missing FIFO layer allocations, partial consumption allocations, or linked `unresolved_opening_cost` / `ambiguous_opening_balance = true` layers; uncosted orders are excluded from partial margin revenue so missing costs never inflate margin. | USD cents, KHR Riel, % |
| **Loyalty & Drink-Pass Ledger Usage** | `loyalty_ledger_entries`, `pass_redemptions`, `customer_pass_purchases` | `created_at` / `reserved_at` / `verified_at` in ICT | Sums earned/redeemed/reversed points (`pts`) & stamps; finalized/forfeited/reversed pass drinks (`drinks`), covered value, upgrade charges, and verified pass purchases. | Sandbox and unverified pass purchases excluded. | `pts`, `stamps`, `drinks`, USD cents, KHR Riel |

---

## 4. Advisory Demand Forecast

| Metric | Source Tables | ICT Date Basis | Formula | Exclusions / Guardrails |
|---|---|---|---|---|
| **Comparable-Day Forecast** | `orders`, `order_items` | `orders.created_at` in ICT over trailing `lookbackDays` (`7`–`90`, default `28`) | Groups qualifying non-sandbox, non-canceled, non-`pending_payment` orders by ICT `localDate`. Requires `>= 3` active sample days; otherwise returns `status: 'insufficient_history'`. For each target day in horizon (`1`–`14` days), computes mean/min/max of matching ICT weekdays (or all active days fallback if that weekday has 0 samples) and `suggestedBaristas = MAX(1, CEIL(expectedOrders / 25))`. | Strictly **advisory** (`isAdvisory: true`). Excludes Stripe Sandbox and canceled/unpaid orders. |

---

## 5. Permissions, Validation, Branch Scope & CSV Exports

- **Calendar-Date Validation (`400`):** Report filter dates (`fromDate`, `toDate`) and forecast `targetStartDate` are validated by `isValidCalendarDate` / `calendarDateSchema` (`packages/shared/src/schemas.ts`), rejecting impossible dates (such as `2026-13-01` or non-leap `2026-02-29`) with `400` before window math or SQL queries.
- **Cross-Branch Isolation:** `selected_branches` staff receive `403 BRANCH_ACCESS_DENIED` on any unauthorized `branchId` and never receive branchless (`pickup_location_id IS NULL`) or other-branch records. `all_branches` staff receive a business-wide view plus optional single-branch filtering.
- **Financial Gating (`reports.revenue.read`) & UI Alignment:** `GET /api/staff/reports/sales` and financial drilldowns (`verified_orders`, `refunds`, `pending_verification`, `sandbox_orders`, `register_discrepancies`) strictly require `reports.revenue.read`. Redactable endpoints and drilldowns (`overview`, `operations`, `inventory-margin`, `cancellations_noshows`, `inventory_movements`, `waste_records`, `pass_redemptions`) allow operational/catalog permissions with all nested revenue, payment, discrepancy, and cost fields redacted (`null` / omitted) unless `reports.revenue.read` is held. Portal navigation, tabs, and export controls use `resolveEffectivePermissions` (`merchant_owner` preserved via `roleKey`) without legacy `admin` bypasses.
- **CSV Export Permissions, Safety & Audit:** Every `GET /api/staff/reports/export.csv` request requires explicit `orders.export` **in addition to** the target report permission (`sales` requires `reports.revenue.read` + `orders.export`). All CSV cells neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r` characters with `'`. Financial amounts print `REDACTED` if exported operationally without `reports.revenue.read`, and `Unavailable` when `marginSummary.status = 'unavailable'`. Every export excludes customer phone/email and staff personal data (`piiRedacted: true`) and writes an immutable `reports.csv.exported` entry to `audit_logs`.

---

## 6. Delivery & Logistics (`GET /api/staff/reports/delivery` & `reportType=delivery`)

| Metric | Source Tables | ICT Date Basis | Formula | Exclusions / Guardrails | Units / Currency |
|---|---|---|---|---|---|
| **Pickup vs. Delivery Channel Mix** | `orders` | `orders.created_at` in ICT | Non-sandbox `pickupOrdersCount`, `deliveryOrdersCount`, `deliverySharePct`, and breakdown across `source_platform` (`web`, `telegram`, `pos`). | Excludes `simulated_sandbox` orders (reported separately in `sandboxDeliveryOrdersCount`). | Orders / % |
| **Verified Delivery Fee Revenue** | `orders` | `orders.created_at` in ICT | `SUM(COALESCE(delivery_fee_cents, 0))` across non-sandbox `fulfillment_mode = 'delivery'` orders with `payment_classification = 'real_external'` and `verification_status = 'staff_verified'`. | Redacted (`null`) unless `reports.revenue.read` is held; excludes Stripe Sandbox and unverified orders. | USD cents & KHR Riel |
| **Delivery Outcomes & Turnaround** | `orders`, `delivery_assignments` | `orders.created_at` in ICT | Counts `deliveredCount`, `failedAttemptsCount`, `returnedToBranchCount`, `canceledDeliveryCount`; `avgDispatchWaitMinutes` (`assignedAt - readyAt`), `avgTransitMinutes` (`deliveredAt - collectedAt`), `avgTotalDeliveryMinutes` & `p90TotalDeliveryMinutes` (`deliveredAt - createdAt`), plus per-driver workload & per-branch delivery summary. | Excludes Stripe Sandbox and negative durations; distance calculations record `distanceBasis: 'straight_line_haversine'` (never labeled road routes). | Minutes / Count |
