-- Domain 3 — Orders, Payments & Store Operations (Modules 18–26)
-- 100% additive; preserves all existing Kampot Coffee IDs, orders, receipts, and history.

-- 1. Extend orders with orthogonal acceptance, preparation, handoff, exception, and priority state tracks
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "acceptance_status" text NOT NULL DEFAULT 'accepted';
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "preparation_status" text NOT NULL DEFAULT 'queued';
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "handoff_status" text NOT NULL DEFAULT 'not_ready';
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "exception_status" text NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "priority_level" text NOT NULL DEFAULT 'standard';
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "accepted_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "accepted_by_user_id" text;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "ready_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "handoff_completed_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "handoff_verified_by_user_id" text;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "pickup_deadline_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "no_show_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "pos_register_session_id" uuid;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "packaging_completed_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1;
--> statement-breakpoint

ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_source_platform_check";
--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_source_platform_check" CHECK ("source_platform" IN ('web', 'telegram', 'pos'));
--> statement-breakpoint

-- Backfill orthogonal Domain 3 statuses for existing historical orders
UPDATE "orders"
SET
  "preparation_status" = CASE
    WHEN "status" = 'pending_payment' THEN 'queued'
    WHEN "status" = 'paid' THEN 'accepted'
    WHEN "status" IN ('preparing', 'ready_for_pickup', 'completed', 'canceled') THEN "status"
    ELSE 'queued'
  END,
  "handoff_status" = CASE
    WHEN "status" = 'ready_for_pickup' THEN 'awaiting_verification'
    WHEN "status" = 'completed' THEN 'handed_off'
    ELSE 'not_ready'
  END,
  "accepted_at" = COALESCE("accepted_at", "paid_at")
WHERE "preparation_status" = 'queued' AND "status" <> 'pending_payment';
--> statement-breakpoint

-- 2. Module 19: Branch Capacity & Operating Throttling
CREATE TABLE IF NOT EXISTS "branch_capacity_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "max_concurrent_orders" integer NOT NULL DEFAULT 15 CHECK ("max_concurrent_orders" >= 1),
  "max_active_cups_per_window" integer NOT NULL DEFAULT 40 CHECK ("max_active_cups_per_window" >= 1),
  "window_minutes" integer NOT NULL DEFAULT 15 CHECK ("window_minutes" >= 5),
  "base_lead_time_minutes" integer NOT NULL DEFAULT 5,
  "throttle_threshold_pct" integer NOT NULL DEFAULT 80 CHECK ("throttle_threshold_pct" BETWEEN 10 AND 100),
  "throttle_extra_minutes" integer NOT NULL DEFAULT 5,
  "is_paused" boolean NOT NULL DEFAULT false,
  "pause_reason" text,
  "paused_until_at" timestamptz,
  "disruption_mode" text NOT NULL DEFAULT 'none',
  "updated_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "branch_capacity_configs_branch_uq" ON "branch_capacity_configs" ("branch_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branch_capacity_configs_merchant_idx" ON "branch_capacity_configs" ("merchant_id");
--> statement-breakpoint

-- 3. Module 23: Kitchen / Barista Display System (KDS) Station Tickets
CREATE TABLE IF NOT EXISTS "kds_order_item_tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "order_item_id" uuid NOT NULL REFERENCES "order_items"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "station_code" text NOT NULL CHECK ("station_code" IN ('espresso_bar', 'cold_bar', 'bakery_kitchen', 'pack_handoff')),
  "status" text NOT NULL DEFAULT 'queued' CHECK ("status" IN ('queued', 'in_progress', 'ready', 'packed', 'canceled')),
  "priority_level" text NOT NULL DEFAULT 'standard',
  "sequence_num" integer NOT NULL DEFAULT 0,
  "sla_target_seconds" integer NOT NULL DEFAULT 240,
  "version" integer NOT NULL DEFAULT 1,
  "last_mutation_key" text,
  "started_at" timestamptz,
  "ready_at" timestamptz,
  "packed_at" timestamptz,
  "bumped_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "kds_tickets_order_item_uq" ON "kds_order_item_tickets" ("order_item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kds_tickets_branch_station_status_idx" ON "kds_order_item_tickets" ("merchant_id", "branch_id", "station_code", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kds_tickets_order_idx" ON "kds_order_item_tickets" ("order_id");
--> statement-breakpoint

-- 4. Module 24: Packaging & Fulfillment Preparation Checklist
CREATE TABLE IF NOT EXISTS "order_packaging_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "packaging_code" text NOT NULL,
  "packaging_name" text NOT NULL,
  "required_qty" integer NOT NULL DEFAULT 1 CHECK ("required_qty" >= 1),
  "packed_qty" integer NOT NULL DEFAULT 0 CHECK ("packed_qty" >= 0),
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'packed', 'shortage', 'substituted')),
  "substitute_packaging_code" text,
  "substitute_packaging_name" text,
  "note" text,
  "verified_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_packaging_items_order_code_uq" ON "order_packaging_items" ("order_id", "packaging_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_packaging_items_order_idx" ON "order_packaging_items" ("order_id");
--> statement-breakpoint

-- 5. Module 25: Pickup Verification Credentials (Expiring Single-Use PIN/QR)
CREATE TABLE IF NOT EXISTS "order_pickup_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "pin_code" text NOT NULL,
  "qr_token" text NOT NULL,
  "token_hash" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'acknowledged', 'consumed', 'expired', 'superseded')),
  "customer_acknowledged_at" timestamptz,
  "expires_at" timestamptz NOT NULL,
  "extended_until_at" timestamptz,
  "extension_reason" text,
  "extended_by_user_id" text,
  "reminder_sent_at" timestamptz,
  "consumed_at" timestamptz,
  "consumed_by_user_id" text,
  "consumed_branch_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_pickup_credentials_token_hash_uq" ON "order_pickup_credentials" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_pickup_credentials_order_idx" ON "order_pickup_credentials" ("order_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_pickup_credentials_pin_idx" ON "order_pickup_credentials" ("merchant_id", "pin_code", "status");
--> statement-breakpoint

-- 6. Module 21: POS Register Sessions
CREATE TABLE IF NOT EXISTS "pos_register_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "register_code" text NOT NULL DEFAULT 'REG-1',
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'closed_balanced', 'closed_discrepancy_pending', 'closed_approved')),
  "opened_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "opened_at" timestamptz NOT NULL DEFAULT now(),
  "opening_float_cents" integer NOT NULL DEFAULT 0 CHECK ("opening_float_cents" >= 0),
  "expected_cash_cents" integer NOT NULL DEFAULT 0,
  "counted_cash_cents" integer,
  "discrepancy_cents" integer,
  "closed_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "closed_at" timestamptz,
  "close_note" text,
  "approved_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "approved_at" timestamptz,
  "approval_note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pos_register_sessions_branch_idx" ON "pos_register_sessions" ("merchant_id", "branch_id", "status", "opened_at");
--> statement-breakpoint

-- 7. Module 26: Order Exceptions & Operational Recovery
CREATE TABLE IF NOT EXISTS "order_exceptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "exception_type" text NOT NULL CHECK ("exception_type" IN ('modification', 'cancellation', 'no_show', 'branch_disruption', 'pickup_extension')),
  "stage_at_exception" text NOT NULL,
  "status" text NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'approved', 'resolved', 'rejected')),
  "reason" text NOT NULL,
  "details_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "requires_manager_approval" boolean NOT NULL DEFAULT false,
  "requested_by_user_id" text,
  "approved_by_user_id" text,
  "resolved_at" timestamptz,
  "customer_notified_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_exceptions_order_idx" ON "order_exceptions" ("merchant_id", "order_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_exceptions_status_idx" ON "order_exceptions" ("merchant_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "order_refunds" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "payment_id" uuid REFERENCES "payments"("id") ON DELETE SET NULL,
  "exception_id" uuid REFERENCES "order_exceptions"("id") ON DELETE SET NULL,
  "refund_number" text NOT NULL,
  "amount_cents" integer NOT NULL CHECK ("amount_cents" > 0),
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "refund_method" text NOT NULL,
  "classification" text NOT NULL DEFAULT 'real_external',
  "status" text NOT NULL DEFAULT 'pending_approval' CHECK ("status" IN ('pending_approval', 'completed', 'rejected')),
  "external_reference" text,
  "reason" text NOT NULL,
  "requested_by_user_id" text,
  "approved_by_user_id" text,
  "verified_by_user_id" text,
  "completed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_refunds_merchant_number_uq" ON "order_refunds" ("merchant_id", "refund_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_refunds_order_idx" ON "order_refunds" ("merchant_id", "order_id", "created_at");
--> statement-breakpoint

-- 8. Module 21: POS Cash Movements (with unique guards against double-counting)
CREATE TABLE IF NOT EXISTS "pos_cash_movements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL REFERENCES "pos_register_sessions"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "payment_verification_id" uuid REFERENCES "payment_verifications"("id") ON DELETE SET NULL,
  "refund_id" uuid REFERENCES "order_refunds"("id") ON DELETE SET NULL,
  "movement_type" text NOT NULL CHECK ("movement_type" IN ('opening_float', 'cash_sale', 'cash_refund', 'paid_in', 'paid_out', 'drop_to_safe')),
  "amount_cents" integer NOT NULL,
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "reason" text,
  "actor_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pos_cash_movements_session_idx" ON "pos_cash_movements" ("session_id", "created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pos_cash_movements_payment_verif_uq" ON "pos_cash_movements" ("payment_verification_id") WHERE "payment_verification_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pos_cash_movements_refund_uq" ON "pos_cash_movements" ("refund_id") WHERE "refund_id" IS NOT NULL;
--> statement-breakpoint

-- 9. Module 20: Immutable Receipts & Tax Invoices
CREATE TABLE IF NOT EXISTS "order_receipts_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "receipt_number" text NOT NULL,
  "invoice_number" text NOT NULL,
  "document_type" text NOT NULL DEFAULT 'receipt' CHECK ("document_type" IN ('receipt', 'tax_invoice', 'credit_note')),
  "customer_tax_name" text,
  "customer_tax_id" text,
  "payment_classification" text NOT NULL DEFAULT 'real_external',
  "verification_status" text NOT NULL DEFAULT 'unverified',
  "total_cents" integer NOT NULL,
  "checkout_currency" char(3) NOT NULL DEFAULT 'USD',
  "checkout_total_minor" integer NOT NULL DEFAULT 0,
  "snapshot_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "issued_by_user_id" text,
  "issued_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "order_receipts_invoices_merchant_invoice_uq" ON "order_receipts_invoices" ("merchant_id", "invoice_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_receipts_invoices_order_idx" ON "order_receipts_invoices" ("order_id", "issued_at");
--> statement-breakpoint

-- 10. Enable RLS & tenant isolation policies on every new merchant-owned table
ALTER TABLE "branch_capacity_configs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "branch_capacity_configs";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "branch_capacity_configs"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "kds_order_item_tickets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "kds_order_item_tickets";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "kds_order_item_tickets"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "order_packaging_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "order_packaging_items";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "order_packaging_items"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "order_pickup_credentials" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "order_pickup_credentials";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "order_pickup_credentials"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "pos_register_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "pos_register_sessions";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "pos_register_sessions"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "order_exceptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "order_exceptions";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "order_exceptions"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "order_refunds" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "order_refunds";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "order_refunds"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "pos_cash_movements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "pos_cash_movements";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "pos_cash_movements"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "order_receipts_invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "order_receipts_invoices";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "order_receipts_invoices"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
