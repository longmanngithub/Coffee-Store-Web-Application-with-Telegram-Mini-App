-- Domain 4 — Inventory, Procurement & Equipment (Kampot Coffee)
-- 100% additive; preserves migration 0011, historical orders, receipts, and audit history.
-- Reconciles prototype opening balances & outstanding reservations once without replaying old audit logs.

-- 1. Additive columns on orders, order_item_options, and branch_equipment_status
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "unpaid_expires_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "order_item_options" ADD COLUMN IF NOT EXISTS "option_value_id" uuid REFERENCES "option_values"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "order_item_options" ADD COLUMN IF NOT EXISTS "option_code_snapshot" text;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "operational_status" text NOT NULL DEFAULT 'operational';
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "readiness_source" text NOT NULL DEFAULT 'manual_override';
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "manual_override_active" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "manual_override_operational" boolean;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "manual_override_reason" text;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "manual_override_by_user_id" text;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "manual_override_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "last_telemetry_status" text;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "last_telemetry_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "last_telemetry_event_id" text;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "last_sequence_num" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "stale_after_seconds" integer NOT NULL DEFAULT 300;
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ADD COLUMN IF NOT EXISTS "telemetry_metadata_json" jsonb;
--> statement-breakpoint

UPDATE "branch_equipment_status"
SET "operational_status" = CASE WHEN "is_operational" THEN 'operational' ELSE 'offline' END
WHERE "operational_status" = 'operational' AND "is_operational" = false;
--> statement-breakpoint

-- 2. Merchant Inventory & Telemetry Policy
CREATE TABLE IF NOT EXISTS "merchant_inventory_policies" (
  "merchant_id" uuid PRIMARY KEY REFERENCES "merchants"("id") ON DELETE CASCADE,
  "valuation_method" text NOT NULL DEFAULT 'fifo' CHECK ("valuation_method" IN ('fifo', 'weighted_average')),
  "valuation_policy_status" text NOT NULL DEFAULT 'configured_staging_pending_finance_signoff',
  "unpaid_order_expiry_minutes" integer DEFAULT 30 CHECK ("unpaid_order_expiry_minutes" IS NULL OR "unpaid_order_expiry_minutes" >= 1),
  "default_telemetry_stale_seconds" integer NOT NULL DEFAULT 300,
  "fail_closed_on_stale_telemetry" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

-- 3. Inventory Items & Storage Locations
CREATE TABLE IF NOT EXISTS "inventory_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "name" text NOT NULL,
  "name_km" text,
  "item_type" text NOT NULL DEFAULT 'ingredient' CHECK ("item_type" IN ('ingredient', 'packaging', 'prepared_item')),
  "base_unit" text NOT NULL DEFAULT 'g',
  "reorder_point" double precision NOT NULL DEFAULT 0,
  "par_level" double precision NOT NULL DEFAULT 0,
  "default_unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "weighted_avg_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "cost_status" text NOT NULL DEFAULT 'unresolved_opening_cost',
  "is_lot_tracked" boolean NOT NULL DEFAULT true,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_items_merchant_code_uq" ON "inventory_items" ("merchant_id", "item_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_items_merchant_type_idx" ON "inventory_items" ("merchant_id", "item_type");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_locations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "location_code" text NOT NULL,
  "name" text NOT NULL,
  "location_type" text NOT NULL DEFAULT 'branch_stockroom' CHECK ("location_type" IN ('branch_stockroom', 'central_warehouse')),
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_locations_merchant_code_uq" ON "inventory_locations" ("merchant_id", "location_code");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_locations_branch_uq" ON "inventory_locations" ("branch_id");
--> statement-breakpoint

-- 4. Lot-Tracked Stock Balances
CREATE TABLE IF NOT EXISTS "inventory_lots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "lot_number" text NOT NULL,
  "source_type" text NOT NULL DEFAULT 'manual_receipt',
  "source_reference_id" text,
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "manufactured_at" timestamptz,
  "expires_at" timestamptz,
  "status" text NOT NULL DEFAULT 'available' CHECK ("status" IN ('available', 'quarantined', 'expired', 'depleted')),
  "initial_quantity" double precision NOT NULL DEFAULT 0,
  "quantity_on_hand" double precision NOT NULL DEFAULT 0 CHECK ("quantity_on_hand" >= 0),
  "quantity_reserved" double precision NOT NULL DEFAULT 0 CHECK ("quantity_reserved" >= 0),
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "cost_status" text NOT NULL DEFAULT 'unresolved_opening_cost',
  "notes" text,
  "created_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_lots_loc_item_lot_uq" ON "inventory_lots" ("location_id", "item_id", "lot_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_lots_fefo_idx" ON "inventory_lots" ("merchant_id", "location_id", "item_code", "status", "expires_at", "received_at");
--> statement-breakpoint

-- 5. Order Requirement Snapshots, Lot Allocations & Authoritative Movement Ledger
CREATE TABLE IF NOT EXISTS "order_inventory_requirements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "order_item_id" uuid REFERENCES "order_items"("id") ON DELETE SET NULL,
  "product_id" uuid REFERENCES "products"("id") ON DELETE SET NULL,
  "recipe_item_id" uuid,
  "option_value_id" uuid,
  "item_id" uuid REFERENCES "inventory_items"("id") ON DELETE SET NULL,
  "item_code" text NOT NULL,
  "item_name_snapshot" text NOT NULL,
  "source_kind" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "required_quantity" double precision NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_inv_req_order_kind_code_uq" ON "order_inventory_requirements" ("order_id", "source_kind", "item_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_inv_req_order_idx" ON "order_inventory_requirements" ("order_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "order_inventory_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "requirement_id" uuid REFERENCES "order_inventory_requirements"("id") ON DELETE SET NULL,
  "item_code" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "source_kind" text NOT NULL,
  "reserved_quantity" double precision NOT NULL DEFAULT 0,
  "consumed_quantity" double precision NOT NULL DEFAULT 0,
  "wasted_quantity" double precision NOT NULL DEFAULT 0,
  "unit_cost_micro_cents_snapshot" integer NOT NULL DEFAULT 0,
  "valuation_method_snapshot" text NOT NULL DEFAULT 'fifo',
  "reconciled_from_prototype" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_inv_alloc_order_idx" ON "order_inventory_allocations" ("order_id", "item_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_inv_alloc_lot_idx" ON "order_inventory_allocations" ("lot_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_movements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "movement_type" text NOT NULL,
  "quantity_delta" double precision NOT NULL DEFAULT 0,
  "reserved_delta" double precision NOT NULL DEFAULT 0,
  "resulting_on_hand" double precision NOT NULL DEFAULT 0,
  "resulting_reserved" double precision NOT NULL DEFAULT 0,
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "total_cost_cents" integer NOT NULL DEFAULT 0,
  "valuation_method" text NOT NULL DEFAULT 'fifo',
  "reference_type" text NOT NULL,
  "reference_id" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "reason" text,
  "metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "actor_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_movements_merchant_idem_uq" ON "inventory_movements" ("merchant_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_movements_loc_item_idx" ON "inventory_movements" ("location_id", "item_code", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_movements_order_idx" ON "inventory_movements" ("order_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_movements_lot_idx" ON "inventory_movements" ("lot_id");
--> statement-breakpoint

-- 6. Suppliers, Price History, Purchase Orders & Partial Receiving
CREATE TABLE IF NOT EXISTS "inventory_suppliers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "contact_name" text,
  "email" text,
  "phone" text,
  "address" text,
  "lead_time_days" integer NOT NULL DEFAULT 2,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_suppliers_merchant_code_uq" ON "inventory_suppliers" ("merchant_id", "code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_supplier_price_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "supplier_id" uuid NOT NULL REFERENCES "inventory_suppliers"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "min_order_qty" double precision NOT NULL DEFAULT 1,
  "effective_from" timestamptz NOT NULL DEFAULT now(),
  "recorded_by_user_id" text,
  "source_po_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_supplier_prices_lookup_idx" ON "inventory_supplier_price_history" ("merchant_id", "supplier_id", "item_id", "effective_from");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_purchase_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "po_number" text NOT NULL,
  "supplier_id" uuid NOT NULL REFERENCES "inventory_suppliers"("id") ON DELETE RESTRICT,
  "destination_location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE RESTRICT,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'submitted', 'approved', 'partially_received', 'received', 'canceled')),
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "subtotal_cents" integer NOT NULL DEFAULT 0,
  "notes" text,
  "requested_by_user_id" text,
  "approved_by_user_id" text,
  "approved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_po_merchant_number_uq" ON "inventory_purchase_orders" ("merchant_id", "po_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_po_merchant_status_idx" ON "inventory_purchase_orders" ("merchant_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_purchase_order_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "purchase_order_id" uuid NOT NULL REFERENCES "inventory_purchase_orders"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
  "item_code" text NOT NULL,
  "item_name_snapshot" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "ordered_quantity" double precision NOT NULL,
  "received_quantity" double precision NOT NULL DEFAULT 0,
  "rejected_quantity" double precision NOT NULL DEFAULT 0,
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "line_total_cents" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_po_lines_po_idx" ON "inventory_purchase_order_lines" ("purchase_order_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_purchase_receipts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "purchase_order_id" uuid NOT NULL REFERENCES "inventory_purchase_orders"("id") ON DELETE CASCADE,
  "receipt_number" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "supplier_invoice_ref" text,
  "notes" text,
  "received_by_user_id" text,
  "received_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_po_receipts_idem_uq" ON "inventory_purchase_receipts" ("purchase_order_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_po_receipts_po_idx" ON "inventory_purchase_receipts" ("purchase_order_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_purchase_receipt_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "receipt_id" uuid NOT NULL REFERENCES "inventory_purchase_receipts"("id") ON DELETE CASCADE,
  "po_line_id" uuid NOT NULL REFERENCES "inventory_purchase_order_lines"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "received_quantity" double precision NOT NULL,
  "rejected_quantity" double precision NOT NULL DEFAULT 0,
  "quality_status" text NOT NULL DEFAULT 'accepted',
  "discrepancy_reason" text,
  "lot_number" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "expires_at" timestamptz,
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_po_receipt_lines_rcpt_idx" ON "inventory_purchase_receipt_lines" ("receipt_id");
--> statement-breakpoint

-- 7. Warehouse & Branch Stock Transfers
CREATE TABLE IF NOT EXISTS "inventory_transfers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "transfer_number" text NOT NULL,
  "source_location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE RESTRICT,
  "source_branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "destination_location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE RESTRICT,
  "destination_branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'requested' CHECK ("status" IN ('requested', 'approved', 'in_transit', 'partially_received', 'received', 'canceled')),
  "notes" text,
  "requested_by_user_id" text,
  "approved_by_user_id" text,
  "dispatched_by_user_id" text,
  "received_by_user_id" text,
  "approved_at" timestamptz,
  "dispatched_at" timestamptz,
  "received_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_transfers_merchant_number_uq" ON "inventory_transfers" ("merchant_id", "transfer_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_transfers_status_idx" ON "inventory_transfers" ("merchant_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_transfer_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "transfer_id" uuid NOT NULL REFERENCES "inventory_transfers"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
  "item_code" text NOT NULL,
  "item_name_snapshot" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "source_lot_id" uuid NOT NULL REFERENCES "inventory_lots"("id") ON DELETE RESTRICT,
  "lot_number_snapshot" text NOT NULL,
  "expires_at_snapshot" timestamptz,
  "unit_cost_micro_cents_snapshot" integer NOT NULL DEFAULT 0,
  "requested_quantity" double precision NOT NULL,
  "approved_quantity" double precision NOT NULL DEFAULT 0,
  "dispatched_quantity" double precision NOT NULL DEFAULT 0,
  "in_transit_quantity" double precision NOT NULL DEFAULT 0,
  "received_quantity" double precision NOT NULL DEFAULT 0,
  "discrepancy_quantity" double precision NOT NULL DEFAULT 0,
  "discrepancy_reason" text,
  "destination_lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_transfer_lines_tr_idx" ON "inventory_transfer_lines" ("transfer_id");
--> statement-breakpoint

-- 8. Batch Preparation, Waste, Counts & Cost Adjustments
CREATE TABLE IF NOT EXISTS "inventory_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "batch_number" text NOT NULL,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "output_item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
  "output_item_code" text NOT NULL,
  "output_item_name" text NOT NULL,
  "output_unit" text NOT NULL DEFAULT 'ml',
  "output_lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "output_lot_number" text NOT NULL,
  "expected_output_quantity" double precision NOT NULL,
  "actual_output_quantity" double precision NOT NULL,
  "yield_pct" double precision NOT NULL DEFAULT 100,
  "total_input_cost_cents" integer NOT NULL DEFAULT 0,
  "output_unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "valuation_method" text NOT NULL DEFAULT 'fifo',
  "expires_at" timestamptz,
  "notes" text,
  "produced_by_user_id" text,
  "produced_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_batches_merchant_number_uq" ON "inventory_batches" ("merchant_id", "batch_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_batches_loc_idx" ON "inventory_batches" ("merchant_id", "location_id", "produced_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_batch_inputs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "batch_id" uuid NOT NULL REFERENCES "inventory_batches"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
  "item_code" text NOT NULL,
  "item_name_snapshot" text NOT NULL,
  "lot_id" uuid NOT NULL REFERENCES "inventory_lots"("id") ON DELETE RESTRICT,
  "lot_number_snapshot" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "quantity_used" double precision NOT NULL,
  "unit_cost_micro_cents_snapshot" integer NOT NULL DEFAULT 0,
  "total_cost_cents" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_batch_inputs_batch_idx" ON "inventory_batch_inputs" ("batch_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_waste_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
  "item_code" text NOT NULL,
  "item_name" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "batch_id" uuid REFERENCES "inventory_batches"("id") ON DELETE SET NULL,
  "reason" text NOT NULL CHECK ("reason" IN ('expired', 'damaged', 'preparation_waste', 'spoilage', 'count_variance', 'transit_discrepancy')),
  "quantity" double precision NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "total_cost_cents" integer NOT NULL DEFAULT 0,
  "already_deducted_from_stock" boolean NOT NULL DEFAULT false,
  "notes" text,
  "actor_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_waste_loc_idx" ON "inventory_waste_records" ("merchant_id", "location_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_counts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "count_number" text NOT NULL,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'submitted',
  "notes" text,
  "counted_by_user_id" text,
  "approved_by_user_id" text,
  "approved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_counts_merchant_number_uq" ON "inventory_counts" ("merchant_id", "count_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_counts_loc_idx" ON "inventory_counts" ("merchant_id", "location_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_count_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "count_id" uuid NOT NULL REFERENCES "inventory_counts"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE RESTRICT,
  "item_code" text NOT NULL,
  "item_name" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "lot_number" text,
  "unit" text NOT NULL DEFAULT 'g',
  "expected_quantity" double precision NOT NULL,
  "counted_quantity" double precision NOT NULL,
  "variance_quantity" double precision NOT NULL,
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "variance_cost_cents" integer NOT NULL DEFAULT 0,
  "note" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_count_lines_count_idx" ON "inventory_count_lines" ("count_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_cost_adjustments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "location_id" uuid REFERENCES "inventory_locations"("id") ON DELETE SET NULL,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "previous_unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "new_unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "reason" text NOT NULL,
  "actor_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_cost_adjustments_item_idx" ON "inventory_cost_adjustments" ("merchant_id", "item_code", "created_at");
--> statement-breakpoint

-- 9. Equipment Telemetry Events
CREATE TABLE IF NOT EXISTS "equipment_telemetry_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "equipment_code" text NOT NULL,
  "event_id" text NOT NULL,
  "source" text NOT NULL DEFAULT 'telemetry',
  "operational_status" text NOT NULL,
  "sequence_num" integer NOT NULL DEFAULT 0,
  "observed_at" timestamptz NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "processing_outcome" text NOT NULL DEFAULT 'applied',
  "metrics_json" jsonb NOT NULL DEFAULT '{}'::jsonb
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "equipment_telemetry_merchant_event_uq" ON "equipment_telemetry_events" ("merchant_id", "event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "equipment_telemetry_branch_eq_idx" ON "equipment_telemetry_events" ("branch_id", "equipment_code", "received_at");
--> statement-breakpoint

-- 10. Enable RLS & tenant isolation policies on all new tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'merchant_inventory_policies',
    'inventory_items',
    'inventory_locations',
    'inventory_lots',
    'order_inventory_requirements',
    'order_inventory_allocations',
    'inventory_movements',
    'inventory_suppliers',
    'inventory_supplier_price_history',
    'inventory_purchase_orders',
    'inventory_purchase_order_lines',
    'inventory_purchase_receipts',
    'inventory_purchase_receipt_lines',
    'inventory_transfers',
    'inventory_transfer_lines',
    'inventory_batches',
    'inventory_batch_inputs',
    'inventory_waste_records',
    'inventory_counts',
    'inventory_count_lines',
    'inventory_cost_adjustments',
    'equipment_telemetry_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (NULLIF(current_setting(''app.current_merchant_id'', true), '''') IS NULL OR merchant_id = NULLIF(current_setting(''app.current_merchant_id'', true), '''')::uuid) WITH CHECK (NULLIF(current_setting(''app.current_merchant_id'', true), '''') IS NULL OR merchant_id = NULLIF(current_setting(''app.current_merchant_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- 11. Backfill & Explicit Prototype Reconciliation (Never replays historical audit_logs into stock)
INSERT INTO "merchant_inventory_policies" ("merchant_id", "valuation_method", "valuation_policy_status", "unpaid_order_expiry_minutes")
SELECT id, 'fifo', 'configured_staging_pending_finance_signoff', 30
FROM "merchants"
ON CONFLICT ("merchant_id") DO NOTHING;
--> statement-breakpoint

-- Provision Central Warehouse per merchant + Branch Stockrooms per pickup_location
INSERT INTO "inventory_locations" ("merchant_id", "branch_id", "location_code", "name", "location_type")
SELECT id, NULL, 'KAMPOT-CENTRAL-WH', 'Kampot Coffee Central Warehouse', 'central_warehouse'
FROM "merchants"
ON CONFLICT ("merchant_id", "location_code") DO NOTHING;
--> statement-breakpoint

INSERT INTO "inventory_locations" ("merchant_id", "branch_id", "location_code", "name", "location_type")
SELECT pl.merchant_id, pl.id, 'BRANCH-' || pl.slug, pl.name || ' Stockroom', 'branch_stockroom'
FROM "pickup_locations" pl
ON CONFLICT ("branch_id") DO NOTHING;
--> statement-breakpoint

-- Seed inventory_items from existing branch stocks, product recipes, and standard Domain 3 packaging SKUs
INSERT INTO "inventory_items" ("merchant_id", "item_code", "name", "item_type", "base_unit", "cost_status")
SELECT DISTINCT ON (bis.merchant_id, bis.ingredient_code)
  bis.merchant_id,
  bis.ingredient_code,
  bis.ingredient_name,
  CASE
    WHEN bis.ingredient_code IN ('hot_cup_sleeve', 'cold_cup_lid', 'cup_carrier', 'pastry_bistro_bag', 'kraft_tote_2') THEN 'packaging'
    ELSE 'ingredient'
  END,
  bis.unit,
  'unresolved_opening_cost'
FROM "branch_ingredient_stocks" bis
ON CONFLICT ("merchant_id", "item_code") DO NOTHING;
--> statement-breakpoint

INSERT INTO "inventory_items" ("merchant_id", "item_code", "name", "item_type", "base_unit", "cost_status")
SELECT DISTINCT ON (pri.merchant_id, pri.ingredient_code)
  pri.merchant_id,
  pri.ingredient_code,
  pri.ingredient_name,
  'ingredient',
  pri.unit,
  'unresolved_opening_cost'
FROM "product_recipe_items" pri
ON CONFLICT ("merchant_id", "item_code") DO NOTHING;
--> statement-breakpoint

INSERT INTO "inventory_items" ("merchant_id", "item_code", "name", "item_type", "base_unit", "cost_status")
SELECT m.id, pkg.code, pkg.name, 'packaging', 'pc', 'unresolved_opening_cost'
FROM "merchants" m
CROSS JOIN (
  VALUES
    ('hot_cup_sleeve', 'Hot Cup, Sip Lid & Kraft Sleeve'),
    ('cold_cup_lid', 'Recyclable Cold Cup & Lid'),
    ('cup_carrier', 'Molded Fiber 2-Cup Carrier'),
    ('pastry_bistro_bag', 'Artisan Kraft Bag & Napkin Set'),
    ('kraft_tote_2', 'Kraft 2-Drink Tote')
) AS pkg(code, name)
ON CONFLICT ("merchant_id", "item_code") DO NOTHING;
--> statement-breakpoint

-- Reconcile existing branch_ingredient_stocks opening balances into OPENING-PROTOTYPE lots (idempotent)
INSERT INTO "inventory_lots" (
  "merchant_id", "location_id", "branch_id", "item_id", "item_code", "lot_number",
  "source_type", "source_reference_id", "status", "initial_quantity",
  "quantity_on_hand", "quantity_reserved", "unit_cost_micro_cents", "cost_status", "notes"
)
SELECT
  bis.merchant_id,
  loc.id,
  bis.branch_id,
  itm.id,
  bis.ingredient_code,
  'OPENING-PROTOTYPE',
  'prototype_reconciliation',
  bis.id::text,
  'available',
  bis.on_hand_quantity,
  bis.on_hand_quantity,
  bis.reserved_quantity,
  0,
  'unresolved_opening_cost',
  'Reconciled opening balance from Domain 2/3 branch_ingredient_stocks prototype'
FROM "branch_ingredient_stocks" bis
JOIN "inventory_locations" loc ON loc.branch_id = bis.branch_id
JOIN "inventory_items" itm ON itm.merchant_id = bis.merchant_id AND itm.item_code = bis.ingredient_code
WHERE bis.on_hand_quantity > 0 OR bis.reserved_quantity > 0
ON CONFLICT ("location_id", "item_id", "lot_number") DO NOTHING;
--> statement-breakpoint

INSERT INTO "inventory_movements" (
  "merchant_id", "location_id", "branch_id", "item_id", "item_code", "lot_id",
  "movement_type", "quantity_delta", "reserved_delta", "resulting_on_hand", "resulting_reserved",
  "unit_cost_micro_cents", "total_cost_cents", "valuation_method", "reference_type",
  "reference_id", "idempotency_key", "reason"
)
SELECT
  lot.merchant_id,
  lot.location_id,
  lot.branch_id,
  lot.item_id,
  lot.item_code,
  lot.id,
  'opening_balance_reconciliation',
  lot.quantity_on_hand,
  lot.quantity_reserved,
  lot.quantity_on_hand,
  lot.quantity_reserved,
  0,
  0,
  'fifo',
  'prototype_reconciliation',
  lot.source_reference_id,
  'opening-reconcile:' || COALESCE(lot.source_reference_id, lot.id::text),
  'Reconciled prototype opening stock and active reservation balance'
FROM "inventory_lots" lot
WHERE lot.lot_number = 'OPENING-PROTOTYPE'
ON CONFLICT ("merchant_id", "idempotency_key") DO NOTHING;
--> statement-breakpoint

-- Reconcile outstanding prototype order_stock_ledger allocations for active non-terminal orders
WITH prototype_net AS (
  SELECT
    al.merchant_id,
    al.target_id::uuid AS order_id,
    o.pickup_location_id AS branch_id,
    al.metadata_json->>'code' AS item_code,
    COALESCE(NULLIF(al.metadata_json->>'kind', ''), 'ingredient') AS source_kind,
    SUM(COALESCE((al.metadata_json->>'deltaReserved')::double precision, 0)) AS net_reserved,
    SUM(COALESCE((al.metadata_json->>'deltaConsumed')::double precision, 0)) AS net_consumed
  FROM "audit_logs" al
  JOIN "orders" o ON o.id = al.target_id::uuid
  WHERE al.target_type = 'order_stock_ledger'
    AND o.status IN ('pending_payment', 'paid', 'preparing', 'ready_for_pickup')
    AND al.metadata_json->>'code' IS NOT NULL
  GROUP BY al.merchant_id, al.target_id, o.pickup_location_id, al.metadata_json->>'code', al.metadata_json->>'kind'
  HAVING SUM(COALESCE((al.metadata_json->>'deltaReserved')::double precision, 0)) > 0
      OR SUM(COALESCE((al.metadata_json->>'deltaConsumed')::double precision, 0)) > 0
)
INSERT INTO "order_inventory_requirements" (
  "merchant_id", "order_id", "item_id", "item_code", "item_name_snapshot", "source_kind", "unit", "required_quantity"
)
SELECT
  pn.merchant_id,
  pn.order_id,
  itm.id,
  pn.item_code,
  COALESCE(itm.name, pn.item_code),
  CASE WHEN pn.source_kind = 'packaging' THEN 'packaging' ELSE 'ingredient' END,
  COALESCE(itm.base_unit, 'g'),
  GREATEST(pn.net_reserved + pn.net_consumed, 0)
FROM prototype_net pn
LEFT JOIN "inventory_items" itm ON itm.merchant_id = pn.merchant_id AND itm.item_code = pn.item_code
WHERE GREATEST(pn.net_reserved + pn.net_consumed, 0) > 0
ON CONFLICT ("order_id", "source_kind", "item_code") DO NOTHING;
--> statement-breakpoint

WITH prototype_net AS (
  SELECT
    al.merchant_id,
    al.target_id::uuid AS order_id,
    o.pickup_location_id AS branch_id,
    al.metadata_json->>'code' AS item_code,
    COALESCE(NULLIF(al.metadata_json->>'kind', ''), 'ingredient') AS source_kind,
    SUM(COALESCE((al.metadata_json->>'deltaReserved')::double precision, 0)) AS net_reserved,
    SUM(COALESCE((al.metadata_json->>'deltaConsumed')::double precision, 0)) AS net_consumed
  FROM "audit_logs" al
  JOIN "orders" o ON o.id = al.target_id::uuid
  WHERE al.target_type = 'order_stock_ledger'
    AND o.status IN ('pending_payment', 'paid', 'preparing', 'ready_for_pickup')
    AND al.metadata_json->>'code' IS NOT NULL
  GROUP BY al.merchant_id, al.target_id, o.pickup_location_id, al.metadata_json->>'code', al.metadata_json->>'kind'
  HAVING SUM(COALESCE((al.metadata_json->>'deltaReserved')::double precision, 0)) > 0
      OR SUM(COALESCE((al.metadata_json->>'deltaConsumed')::double precision, 0)) > 0
)
INSERT INTO "order_inventory_allocations" (
  "merchant_id", "order_id", "branch_id", "requirement_id", "item_code", "lot_id",
  "source_kind", "reserved_quantity", "consumed_quantity", "reconciled_from_prototype"
)
SELECT
  pn.merchant_id,
  pn.order_id,
  pn.branch_id,
  req.id,
  pn.item_code,
  lot.id,
  CASE WHEN pn.source_kind = 'packaging' THEN 'packaging' ELSE 'ingredient' END,
  GREATEST(pn.net_reserved, 0),
  GREATEST(pn.net_consumed, 0),
  true
FROM prototype_net pn
LEFT JOIN "order_inventory_requirements" req
  ON req.order_id = pn.order_id AND req.item_code = pn.item_code
LEFT JOIN "inventory_lots" lot
  ON lot.branch_id = pn.branch_id AND lot.item_code = pn.item_code AND lot.lot_number = 'OPENING-PROTOTYPE'
WHERE NOT EXISTS (
  SELECT 1 FROM "order_inventory_allocations" existing
  WHERE existing.order_id = pn.order_id AND existing.item_code = pn.item_code
);
