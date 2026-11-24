-- Domain 5 — Loyalty, Drink Passes & Memberships (Checkpoints 106–107)
-- 100% additive; preserves migrations 0000–0013 and historical orders/receipts.

ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "pass_covered_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "loyalty_discount_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "loyalty_program_configs" (
  "merchant_id" uuid PRIMARY KEY REFERENCES "merchants"("id") ON DELETE CASCADE,
  "policy_approval_status" text NOT NULL DEFAULT 'configured_staging_pending_approval'
    CHECK ("policy_approval_status" IN ('configured_staging_pending_approval', 'approved_live')),
  "is_enabled" boolean NOT NULL DEFAULT true,
  "points_per_dollar" integer NOT NULL DEFAULT 10,
  "stamps_per_eligible_drink" integer NOT NULL DEFAULT 1,
  "stamps_for_reward" integer NOT NULL DEFAULT 10,
  "point_value_cents" integer NOT NULL DEFAULT 1,
  "min_redeem_points" integer NOT NULL DEFAULT 100,
  "max_redeem_pct_bps" integer NOT NULL DEFAULT 10000,
  "points_expiry_days" integer DEFAULT 365,
  "earn_milestone" text NOT NULL DEFAULT 'verified_pickup' CHECK ("earn_milestone" IN ('verified_pickup', 'paid')),
  "pass_finalize_milestone" text NOT NULL DEFAULT 'preparing' CHECK ("pass_finalize_milestone" IN ('preparing', 'verified_pickup')),
  "no_show_policy" text NOT NULL DEFAULT 'forfeit' CHECK ("no_show_policy" IN ('forfeit', 'release')),
  "allow_pass_carryover" boolean NOT NULL DEFAULT false,
  "max_carryover_drinks" integer NOT NULL DEFAULT 3,
  "already_redeemed_pass_refund_policy" text NOT NULL DEFAULT 'block_pending_approval'
    CHECK ("already_redeemed_pass_refund_policy" IN ('block_pending_approval', 'pro_rata_credit', 'full_refund_revoke')),
  "eligible_category_slugs_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "eligible_branch_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "updated_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "loyalty_tiers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "name_km" text,
  "min_lifetime_points" integer NOT NULL DEFAULT 0,
  "earn_multiplier_bps" integer NOT NULL DEFAULT 10000,
  "perks_summary" text,
  "perks_summary_km" text,
  "sort_order" integer NOT NULL DEFAULT 0,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_tiers_merchant_code_uq"
  ON "loyalty_tiers" ("merchant_id", "code");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "loyalty_tiers_merchant_sort_idx"
  ON "loyalty_tiers" ("merchant_id", "min_lifetime_points", "sort_order");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "customer_loyalty_accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "points_balance" integer NOT NULL DEFAULT 0 CHECK ("points_balance" >= 0),
  "reserved_points" integer NOT NULL DEFAULT 0 CHECK ("reserved_points" >= 0),
  "lifetime_points_earned" integer NOT NULL DEFAULT 0,
  "stamps_balance" integer NOT NULL DEFAULT 0 CHECK ("stamps_balance" >= 0),
  "lifetime_stamps_earned" integer NOT NULL DEFAULT 0,
  "current_tier_id" uuid REFERENCES "loyalty_tiers"("id") ON DELETE SET NULL,
  "points_expires_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "customer_loyalty_reserved_le_bal" CHECK ("reserved_points" <= "points_balance")
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "customer_loyalty_accounts_merchant_cust_uq"
  ON "customer_loyalty_accounts" ("merchant_id", "customer_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "loyalty_ledger_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "payment_id" uuid REFERENCES "payments"("id") ON DELETE SET NULL,
  "refund_id" uuid,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "actor_user_id" text,
  "entry_type" text NOT NULL,
  "points_delta" integer NOT NULL DEFAULT 0,
  "stamps_delta" integer NOT NULL DEFAULT 0,
  "balance_after_points" integer NOT NULL DEFAULT 0,
  "balance_after_stamps" integer NOT NULL DEFAULT 0,
  "reason" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_ledger_merchant_idem_uq"
  ON "loyalty_ledger_entries" ("merchant_id", "idempotency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "loyalty_ledger_customer_idx"
  ON "loyalty_ledger_entries" ("merchant_id", "customer_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "loyalty_ledger_order_idx"
  ON "loyalty_ledger_entries" ("order_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "pass_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "name_km" text,
  "description" text,
  "description_km" text,
  "plan_type" text NOT NULL DEFAULT 'drink_pass' CHECK ("plan_type" IN ('drink_pass', 'membership')),
  "price_cents" integer NOT NULL CHECK ("price_cents" > 0),
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "total_drinks" integer NOT NULL CHECK ("total_drinks" > 0),
  "max_drinks_per_day" integer,
  "max_drinks_per_order" integer,
  "validity_days" integer NOT NULL DEFAULT 30,
  "covered_unit_cap_cents" integer NOT NULL DEFAULT 500,
  "eligible_category_slugs_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "eligible_product_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "eligible_branch_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pass_plans_merchant_code_uq"
  ON "pass_plans" ("merchant_id", "code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "customer_pass_purchases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "plan_id" uuid NOT NULL REFERENCES "pass_plans"("id") ON DELETE RESTRICT,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "renewed_from_pass_id" uuid,
  "payment_method" text NOT NULL CHECK ("payment_method" IN ('cash', 'external_khqr', 'cutluy_khqr')),
  "payment_classification" text NOT NULL DEFAULT 'real_external' CHECK ("payment_classification" = 'real_external'),
  "verification_status" text NOT NULL DEFAULT 'unverified',
  "provider_evidence_status" text NOT NULL DEFAULT 'none',
  "amount_cents" integer NOT NULL,
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "external_reference" text,
  "verified_by_user_id" text,
  "verified_at" timestamptz,
  "refunded_by_user_id" text,
  "refunded_at" timestamptz,
  "refund_reason" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "customer_pass_purchases_cust_idx"
  ON "customer_pass_purchases" ("merchant_id", "customer_id", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "customer_pass_purchases_status_idx"
  ON "customer_pass_purchases" ("merchant_id", "verification_status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "customer_passes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "plan_id" uuid NOT NULL REFERENCES "pass_plans"("id") ON DELETE RESTRICT,
  "purchase_id" uuid NOT NULL REFERENCES "customer_pass_purchases"("id") ON DELETE RESTRICT,
  "plan_name_snapshot" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'exhausted', 'expired', 'revoked_refunded', 'carried_over')),
  "total_drinks" integer NOT NULL,
  "reserved_drinks" integer NOT NULL DEFAULT 0 CHECK ("reserved_drinks" >= 0),
  "redeemed_drinks" integer NOT NULL DEFAULT 0 CHECK ("redeemed_drinks" >= 0),
  "carryover_drinks" integer NOT NULL DEFAULT 0,
  "terms_snapshot_json" jsonb NOT NULL,
  "issued_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "customer_passes_usage_bounds_check" CHECK ("reserved_drinks" + "redeemed_drinks" <= "total_drinks")
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "customer_passes_purchase_uq"
  ON "customer_passes" ("purchase_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "customer_passes_cust_status_idx"
  ON "customer_passes" ("merchant_id", "customer_id", "status", "expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "pass_redemptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "pass_id" uuid NOT NULL REFERENCES "customer_passes"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "drinks_count" integer NOT NULL CHECK ("drinks_count" > 0),
  "covered_amount_cents" integer NOT NULL DEFAULT 0,
  "upgrade_charge_cents" integer NOT NULL DEFAULT 0,
  "status" text NOT NULL DEFAULT 'reserved' CHECK ("status" IN ('reserved', 'finalized', 'released', 'forfeited')),
  "idempotency_key" text NOT NULL,
  "actor_user_id" text,
  "reserved_at" timestamptz NOT NULL DEFAULT now(),
  "finalized_at" timestamptz,
  "released_at" timestamptz,
  "forfeited_at" timestamptz,
  "notes" text
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pass_redemptions_merchant_idem_uq"
  ON "pass_redemptions" ("merchant_id", "idempotency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "pass_redemptions_order_idx"
  ON "pass_redemptions" ("order_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "pass_redemptions_pass_idx"
  ON "pass_redemptions" ("pass_id", "reserved_at");
--> statement-breakpoint

ALTER TABLE "loyalty_program_configs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "loyalty_tiers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_loyalty_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "loyalty_ledger_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pass_plans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_pass_purchases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_passes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pass_redemptions" ENABLE ROW LEVEL SECURITY;
