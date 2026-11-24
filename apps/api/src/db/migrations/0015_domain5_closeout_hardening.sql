ALTER TABLE "loyalty_program_configs" ADD COLUMN IF NOT EXISTS "stamp_reward_type" text NOT NULL DEFAULT 'single_drink_pass';--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD COLUMN IF NOT EXISTS "stamp_reward_label" text NOT NULL DEFAULT 'Free Regular Kampot Drink (Staging Fixture)';--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD COLUMN IF NOT EXISTS "stamp_reward_label_km" text DEFAULT 'ភេសជ្ជៈឥតគិតថ្លៃ ១ កែវ (សាកល្បង)';--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD COLUMN IF NOT EXISTS "stamp_reward_cap_cents" integer NOT NULL DEFAULT 450;--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD COLUMN IF NOT EXISTS "stamp_reward_validity_days" integer NOT NULL DEFAULT 30;--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD COLUMN IF NOT EXISTS "stamp_reward_bonus_points" integer NOT NULL DEFAULT 500;--> statement-breakpoint

ALTER TABLE "loyalty_program_configs" DROP CONSTRAINT IF EXISTS "loyalty_cfg_stamp_reward_type_check";--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD CONSTRAINT "loyalty_cfg_stamp_reward_type_check" CHECK ("stamp_reward_type" IN ('single_drink_pass', 'bonus_points'));--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" DROP CONSTRAINT IF EXISTS "loyalty_cfg_stamp_cap_pos";--> statement-breakpoint
ALTER TABLE "loyalty_program_configs" ADD CONSTRAINT "loyalty_cfg_stamp_cap_pos" CHECK ("stamp_reward_cap_cents" > 0 AND "stamp_reward_validity_days" > 0 AND "stamp_reward_bonus_points" > 0);--> statement-breakpoint

ALTER TABLE "customer_pass_purchases" ADD COLUMN IF NOT EXISTS "settlement_key" text;--> statement-breakpoint
ALTER TABLE "customer_pass_purchases" ADD COLUMN IF NOT EXISTS "terms_snapshot_json" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customer_pass_purchases_merchant_settlement_uq" ON "customer_pass_purchases" USING btree ("merchant_id", "settlement_key") WHERE ("settlement_key" IS NOT NULL AND "verification_status" IN ('staff_verified', 'refunded'));--> statement-breakpoint

ALTER TABLE "customer_passes" ALTER COLUMN "plan_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_passes" ALTER COLUMN "purchase_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_passes" ADD COLUMN IF NOT EXISTS "source_type" text NOT NULL DEFAULT 'pass_purchase';--> statement-breakpoint
ALTER TABLE "customer_passes" ADD COLUMN IF NOT EXISTS "settlement_key" text;--> statement-breakpoint
ALTER TABLE "customer_passes" DROP CONSTRAINT IF EXISTS "customer_passes_source_type_check";--> statement-breakpoint
ALTER TABLE "customer_passes" ADD CONSTRAINT "customer_passes_source_type_check" CHECK ("source_type" IN ('pass_purchase', 'stamp_reward'));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customer_passes_merchant_settlement_uq" ON "customer_passes" USING btree ("merchant_id", "settlement_key") WHERE ("settlement_key" IS NOT NULL);--> statement-breakpoint

ALTER TABLE "pass_redemptions" ADD COLUMN IF NOT EXISTS "reversed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pass_redemptions" DROP CONSTRAINT IF EXISTS "pass_redemptions_status_check";--> statement-breakpoint
ALTER TABLE "pass_redemptions" ADD CONSTRAINT "pass_redemptions_status_check" CHECK ("status" IN ('reserved', 'finalized', 'released', 'forfeited', 'reversed'));
