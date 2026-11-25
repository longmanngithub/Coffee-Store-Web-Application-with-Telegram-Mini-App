import type { MetricDefinitionDto } from '@coffee/shared';

export const REPORTING_METRIC_DEFINITIONS: MetricDefinitionDto[] = [
  {
    key: 'verified_real_sales',
    domain: 'sales',
    labelEn: 'Verified Real Sales',
    labelKh: 'ការលក់ពិតដែលបានផ្ទៀងផ្ទាត់',
    sourceTables: ['orders', 'payments', 'payment_settlement_claims', 'customer_pass_purchases'],
    dateBasis: 'orders.created_at (drinks) & COALESCE(customer_pass_purchases.verified_at, created_at) (passes) in Asia/Phnom_Penh (+07:00)',
    formula:
      'SUM(orders.total_cents) for distinct orders.id where payment_classification = real_external AND verification_status = staff_verified (or reversed with a completed real refund), plus SUM(customer_pass_purchases.amount_cents) for staff_verified/refunded pass purchases.',
    exclusions:
      'Excludes internal POS sandbox test orders (simulated_sandbox), pending_payment, rejected verifications, unverified KHQR/cash, and webhook-only CutLuy/unverified evidence.',
    unitOrCurrency: 'USD cents & KHR Riel (snapshot rate)'
  },
  {
    key: 'completed_refunds',
    domain: 'sales',
    labelEn: 'Completed Refunds (Order + Pass)',
    labelKh: 'ប្រាក់សងវិញដែលបានបញ្ចប់ (កម្ម៉ង់ និង Pass)',
    sourceTables: ['order_refunds', 'customer_pass_purchases', 'pass_plans'],
    dateBasis: 'COALESCE(order_refunds.completed_at, order_refunds.created_at) & COALESCE(customer_pass_purchases.refunded_at, created_at) in Asia/Phnom_Penh (+07:00)',
    formula:
      'SUM(order_refunds.amount_cents) where classification = real_external AND status = completed, plus SUM(customer_pass_purchases.amount_cents) where payment_classification = real_external AND verification_status = refunded. Supports partial refunds and prior-period sales refunded in the active ICT window; reconciles 1:1 with headline, refunds drilldown, and CSV.',
    exclusions: 'Excludes pending_approval, rejected, and simulated_sandbox refunds.',
    unitOrCurrency: 'USD cents & KHR Riel'
  },
  {
    key: 'net_verified_sales',
    domain: 'sales',
    labelEn: 'Net Verified Sales',
    labelKh: 'ការលក់សុទ្ធដែលបានផ្ទៀងផ្ទាត់',
    sourceTables: ['orders', 'order_refunds', 'customer_pass_purchases'],
    dateBasis: 'Matches Verified Real Sales and Completed Refunds in the selected ICT window',
    formula: 'Verified Real Sales - Completed Refunds (unclamped; supports partial and prior-period refunds).',
    exclusions: 'Excludes internal POS sandbox test orders and unverified payments.',
    unitOrCurrency: 'USD cents & KHR Riel'
  },
  {
    key: 'verified_order_count_and_aov',
    domain: 'sales',
    labelEn: 'Verified Orders & Average Order Value',
    labelKh: 'ចំនួនកម្ម៉ង់ផ្ទៀងផ្ទាត់ និងតម្លៃមធ្យម',
    sourceTables: ['orders'],
    dateBasis: 'orders.created_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Count of distinct verified real orders. AOV = Verified Drink Sales / Paid Verified Drink Orders (orders with total_cents > 0; $0 pass/points-only orders tracked separately).',
    exclusions: 'Excludes internal POS sandbox test orders, canceled unverified orders, pending_payment, and $0 pass-only orders from AOV denominator.',
    unitOrCurrency: 'Orders / USD cents & KHR Riel'
  },
  {
    key: 'taxes_discounts_service_tips',
    domain: 'sales',
    labelEn: 'Taxes, Discounts, Service Charges & Tips',
    labelKh: 'ពន្ធ ការបញ្ចុះតម្លៃ សេវាកម្ម និងប្រាក់ធីប',
    sourceTables: ['orders'],
    dateBasis: 'orders.created_at in Asia/Phnom_Penh (+07:00) for verified real orders',
    formula:
      'Explicitly sums discount_cents, loyalty_discount_cents, pass_covered_cents, service_charge_cents, exclusive_tax_cents, inclusive_tax_cents, and tip_cents across verified real orders.',
    exclusions: 'Excludes internal POS sandbox test orders and unverified orders. Service charges and tips remain strictly separated.',
    unitOrCurrency: 'USD cents & KHR Riel'
  },
  {
    key: 'pending_and_sandbox_separation',
    domain: 'sales',
    labelEn: 'Pending Verification & Sandbox Separation',
    labelKh: 'ការបំបែកការទូទាត់រង់ចាំផ្ទៀងផ្ទាត់ និង Sandbox',
    sourceTables: ['orders', 'customer_pass_purchases'],
    dateBasis: 'orders.created_at & COALESCE(customer_pass_purchases.verified_at, created_at) in Asia/Phnom_Penh (+07:00)',
    formula:
      'Pending = real_external non-canceled orders/pass purchases not yet staff_verified, rejected, or reversed (including unverified CutLuy/COD awaiting handover verification). Sandbox = internal test orders with payment_classification = simulated_sandbox. Pending drilldown includes both order and pass records matching headline counts and totals.',
    exclusions: 'Never included in Verified Real Sales, Net Sales, Product Revenue, or Gross Margin.',
    unitOrCurrency: 'Count & USD cents / KHR Riel'
  },
  {
    key: 'hourly_and_channel_volume',
    domain: 'operations',
    labelEn: 'Hourly & Channel Order Volume',
    labelKh: 'បរិមាណកម្ម៉ង់តាមម៉ោង និងបណ្តាញ',
    sourceTables: ['orders'],
    dateBasis: 'orders.created_at localized to Asia/Phnom_Penh hour (00–23 ICT)',
    formula: 'Counts non-sandbox orders grouped by ICT hour and source_platform (web, telegram, pos).',
    exclusions: 'Excludes internal POS sandbox test orders.',
    unitOrCurrency: 'Orders'
  },
  {
    key: 'prep_and_pickup_times',
    domain: 'operations',
    labelEn: 'Preparation & Pickup Wait Times',
    labelKh: 'រយៈពេលរៀបចំ និងរង់ចាំទទួល',
    sourceTables: ['orders'],
    dateBasis: 'orders.created_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Prep minutes = (ready_at - COALESCE(accepted_at, paid_at, created_at)) / 60s. Pickup wait = (handoff_completed_at - ready_at) / 60s.',
    exclusions: 'Excludes orders missing ready_at or handoff_completed_at and Stripe Sandbox orders.',
    unitOrCurrency: 'Minutes (avg, median, p90)'
  },
  {
    key: 'cancellations_noshows_discrepancies',
    domain: 'operations',
    labelEn: 'Cancellations, No-Shows & Register Discrepancies',
    labelKh: 'ការបោះបង់ ការមិនមកទទួល និងភាពខុសគ្នានៃកេះប្រាក់',
    sourceTables: ['orders', 'order_exceptions', 'pos_register_sessions'],
    dateBasis: 'orders.created_at & pos_register_sessions.closed_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Counts canceled orders, no_show_at orders, and closed POS register sessions with discrepancy_cents != 0.',
    exclusions: 'Strictly excludes staff payroll tables (staff_timesheets, tip_pool_allocations) and confidential performance reviews.',
    unitOrCurrency: 'Count / % / USD cents & KHR Riel'
  },
  {
    key: 'checklists_and_equipment_downtime',
    domain: 'operations',
    labelEn: 'Checklist Compliance & Equipment Downtime',
    labelKh: 'ការអនុវត្តបញ្ជីត្រួតពិនិត្យ និងពេលផ្អាកឧបករណ៍',
    sourceTables: ['checklist_runs', 'equipment_repair_tickets', 'branch_equipment_status'],
    dateBasis: 'checklist_runs.local_run_date & equipment_repair_tickets.created_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Completion rate = (completed + reviewed_approved) / total checklist runs. Downtime minutes = SUM(COALESCE(closed_at, window_end) - created_at) for out-of-service repair tickets.',
    exclusions: 'Equipment telemetry status reflects software/simulator or manual state until physical hardware commissioning.',
    unitOrCurrency: '% / Minutes / Tickets'
  },
  {
    key: 'inventory_fifo_and_gross_margin',
    domain: 'inventory_margin',
    labelEn: 'FIFO Ingredient Cost, Waste & Gross Margin',
    labelKh: 'ថ្លៃដើម FIFO ការខ្ជះខ្ជាយ និងប្រាក់ចំណេញដុល',
    sourceTables: [
      'inventory_movements',
      'inventory_cost_layers',
      'inventory_cost_layer_consumptions',
      'inventory_waste_records',
      'inventory_items',
      'branch_ingredient_stocks'
    ],
    dateBasis: 'created_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Every order_consume movement must match inventory_cost_layer_consumptions whose SUM(quantity_consumed) equals ABS(movement.quantity_delta) and whose linked inventory_cost_layers are resolved and non-ambiguous (preserving legitimate resolved $0.00 cost allocations). When 0 verified drink orders have complete FIFO allocations, grossMargin is unavailable (null). When partially covered, Gross Margin = Costed Orders Net Revenue - Costed Orders FIFO COGS using ONLY the matched fully costed subset. Cost coverage % = costed verified drink orders / total verified drink orders.',
    exclusions:
      'Excludes movements missing FIFO layer allocations, movements with partial quantity coverage, and layers marked unresolved_opening_cost or ambiguous_opening_balance = true; partial margin excludes uncosted orders from revenue so incomplete costs never inflate profit.',
    unitOrCurrency: 'Quantity (g/ml/pcs) & USD cents / KHR Riel'
  },
  {
    key: 'loyalty_and_drink_passes',
    domain: 'loyalty',
    labelEn: 'Loyalty Redemptions & Drink Pass Usage',
    labelKh: 'ការប្តូរពិន្ទុរង្វាន់ និងការប្រើប្រាស់ Pass ភេសជ្ជៈ',
    sourceTables: ['loyalty_ledger_entries', 'pass_redemptions', 'customer_pass_purchases'],
    dateBasis: 'created_at / reserved_at / verified_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Sums earned/redeemed/reversed points & stamps from loyalty_ledger_entries, and finalized/forfeited/reversed drinks & covered value from pass_redemptions.',
    exclusions: 'Stripe Sandbox and unverified pass purchases never grant points or pass redemptions.',
    unitOrCurrency: 'Points (pts), Stamps, Drinks, USD cents & KHR Riel'
  },
  {
    key: 'demand_forecast_advisory',
    domain: 'forecast',
    labelEn: 'Advisory Demand Forecast (Comparable ICT Days)',
    labelKh: 'ការព្យាករណ៍តម្រូវការ (ថ្ងៃប្រហាក់ប្រហែលតាម ICT)',
    sourceTables: ['orders', 'order_items'],
    dateBasis: 'orders.created_at in Asia/Phnom_Penh (+07:00) over trailing lookback window',
    formula:
      'Mean, min, and max of verified/completed non-sandbox orders across comparable ICT weekdays in the lookback window (falls back to all active days if a specific weekday has 0 samples). Requires >= 3 active sample days; otherwise returns insufficient_history.',
    exclusions: 'Excludes Stripe Sandbox and canceled orders. Advisory only for staffing/prep planning.',
    unitOrCurrency: 'Expected Orders / Items / Suggested Baristas'
  },
  {
    key: 'delivery_and_logistics',
    domain: 'operations',
    labelEn: 'Delivery Volumes, Fees, Timing & Driver Workload',
    labelKh: 'បរិមាណដឹកជញ្ជូន ថ្លៃដឹកជញ្ជូន រយៈពេល និងបន្ទុកការងារអ្នកដឹកជញ្ជូន',
    sourceTables: ['orders', 'delivery_assignments'],
    dateBasis: 'orders.created_at in Asia/Phnom_Penh (+07:00)',
    formula:
      'Compares pickup vs delivery fulfillment_mode orthogonally across source_platform (web, telegram, pos); sums orders.delivery_fee_cents for verified real delivery orders; measures dispatch wait, transit, failed attempts, returns, and per-driver workload.',
    exclusions: 'Excludes Stripe Sandbox orders from verified fees and operational KPIs.',
    unitOrCurrency: 'Orders / Minutes / USD cents & KHR Riel'
  }
];
