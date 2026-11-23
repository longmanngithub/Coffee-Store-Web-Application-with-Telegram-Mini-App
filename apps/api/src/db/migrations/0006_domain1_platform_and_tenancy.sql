CREATE TABLE IF NOT EXISTS "merchants" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "status" text DEFAULT 'pending_review' NOT NULL,
  "country_code" char(2) DEFAULT 'KH' NOT NULL,
  "base_currency" char(3) DEFAULT 'USD' NOT NULL,
  "checkout_currencies" jsonb DEFAULT '["USD","KHR"]'::jsonb NOT NULL,
  "default_locale" text DEFAULT 'en' NOT NULL,
  "translations_json" jsonb,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "merchants_status_check" CHECK ("status" IN ('pending_review','approved','active','suspended','rejected')),
  CONSTRAINT "merchants_currency_check" CHECK ("base_currency" IN ('USD','KHR')),
  CONSTRAINT "merchants_locale_check" CHECK ("default_locale" IN ('km','en'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchants_slug_uq" ON "merchants" ("slug");
--> statement-breakpoint
INSERT INTO "merchants" ("id", "slug", "name", "status", "country_code", "base_currency", "checkout_currencies", "default_locale")
VALUES ('00000000-0000-4000-8000-000000000001', 'kampot-coffee', 'Kampot Coffee', 'active', 'KH', 'USD', '["USD","KHR"]'::jsonb, 'en')
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "store_settings" DROP CONSTRAINT IF EXISTS "store_settings_singleton_check";
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "store_settings_id_seq" START WITH 2;
--> statement-breakpoint
SELECT setval('store_settings_id_seq', GREATEST((SELECT COALESCE(MAX("id"), 1) FROM "store_settings") + 1, 2), false);
--> statement-breakpoint
ALTER TABLE "store_settings" ALTER COLUMN "id" SET DEFAULT nextval('store_settings_id_seq');
--> statement-breakpoint
ALTER TABLE "store_settings"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "base_currency" char(3) DEFAULT 'USD' NOT NULL,
  ADD COLUMN IF NOT EXISTS "checkout_currencies" jsonb DEFAULT '["USD","KHR"]'::jsonb NOT NULL,
  ADD COLUMN IF NOT EXISTS "default_locale" text DEFAULT 'en' NOT NULL,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "store_settings_merchant_uq" ON "store_settings" ("merchant_id");
--> statement-breakpoint
ALTER TABLE "pickup_locations"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
DROP INDEX IF EXISTS "pickup_locations_slug_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pickup_locations_merchant_slug_uq" ON "pickup_locations" ("merchant_id", "slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pickup_locations_merchant_idx" ON "pickup_locations" ("merchant_id");
--> statement-breakpoint
ALTER TABLE "promo_banners"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
DROP INDEX IF EXISTS "promo_banners_slug_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "promo_banners_merchant_slug_uq" ON "promo_banners" ("merchant_id", "slug");
--> statement-breakpoint
ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "is_guest" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "preferred_locale" text DEFAULT 'en' NOT NULL;
--> statement-breakpoint
ALTER TABLE "categories"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
DROP INDEX IF EXISTS "categories_slug_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "categories_merchant_slug_uq" ON "categories" ("merchant_id", "slug");
--> statement-breakpoint
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
DROP INDEX IF EXISTS "products_slug_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "products_merchant_slug_uq" ON "products" ("merchant_id", "slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "products_merchant_idx" ON "products" ("merchant_id");
--> statement-breakpoint
ALTER TABLE "option_groups"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
DROP INDEX IF EXISTS "option_groups_code_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "option_groups_merchant_code_uq" ON "option_groups" ("merchant_id", "code");
--> statement-breakpoint
ALTER TABLE "option_values"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "translations_json" jsonb;
--> statement-breakpoint
ALTER TABLE "carts"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE;
--> statement-breakpoint
DROP INDEX IF EXISTS "carts_customer_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "carts_merchant_customer_uq" ON "carts" ("merchant_id", "customer_id");
--> statement-breakpoint
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "payment_classification" text DEFAULT 'real_external' NOT NULL,
  ADD COLUMN IF NOT EXISTS "verification_status" text DEFAULT 'unverified' NOT NULL,
  ADD COLUMN IF NOT EXISTS "provider_evidence_status" text DEFAULT 'none' NOT NULL,
  ADD COLUMN IF NOT EXISTS "provider_evidence_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "verified_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "checkout_currency" char(3) DEFAULT 'USD' NOT NULL,
  ADD COLUMN IF NOT EXISTS "checkout_total_minor" integer DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS "exchange_rate_khr_per_usd" integer,
  ADD COLUMN IF NOT EXISTS "is_guest_order" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "orders_order_number_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "orders_merchant_order_number_uq" ON "orders" ("merchant_id", "order_number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_merchant_status_idx" ON "orders" ("merchant_id", "status", "created_at");
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_provider_check";
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_check" CHECK ("provider" IN ('stripe', 'cutluy', 'cash', 'external_khqr'));
--> statement-breakpoint
ALTER TABLE "payments"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS "payment_classification" text DEFAULT 'real_external' NOT NULL,
  ADD COLUMN IF NOT EXISTS "verification_status" text DEFAULT 'unverified' NOT NULL,
  ADD COLUMN IF NOT EXISTS "provider_evidence_status" text DEFAULT 'none' NOT NULL,
  ADD COLUMN IF NOT EXISTS "provider_evidence_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "verified_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "external_reference" text;
--> statement-breakpoint
ALTER TABLE "order_status_events"
  ADD COLUMN IF NOT EXISTS "merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "merchant_applications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_name" text NOT NULL,
  "requested_slug" text NOT NULL,
  "owner_email" text NOT NULL,
  "owner_name" text NOT NULL,
  "contact_phone" text,
  "country_code" char(2) DEFAULT 'KH' NOT NULL,
  "base_currency" char(3) DEFAULT 'USD' NOT NULL,
  "notes" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "reviewed_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "reviewed_at" timestamptz,
  "decision_note" text,
  "created_merchant_id" uuid REFERENCES "merchants"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "merchant_applications_status_idx" ON "merchant_applications" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "merchant_applications_slug_idx" ON "merchant_applications" ("requested_slug");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "platform_role_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "auth_user_id" text NOT NULL REFERENCES "auth_users"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "granted_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "platform_role_assignments_user_role_uq" ON "platform_role_assignments" ("auth_user_id", "role");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "saas_plans" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "monthly_price_usd_cents" integer DEFAULT 0 NOT NULL,
  "max_branches" integer,
  "max_staff" integer,
  "features_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "saas_plans_code_uq" ON "saas_plans" ("code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "merchant_subscriptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "plan_id" uuid NOT NULL REFERENCES "saas_plans"("id") ON DELETE RESTRICT,
  "status" text DEFAULT 'active' NOT NULL,
  "effective_from" timestamptz DEFAULT now() NOT NULL,
  "expires_at" timestamptz,
  "grace_until" timestamptz,
  "branch_limit_override" integer,
  "staff_limit_override" integer,
  "feature_overrides_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "assigned_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "note" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "merchant_subscriptions_merchant_idx" ON "merchant_subscriptions" ("merchant_id", "effective_from");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "merchant_roles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "role_key" text NOT NULL,
  "name" text NOT NULL,
  "is_system" boolean DEFAULT false NOT NULL,
  "permissions_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchant_roles_merchant_key_uq" ON "merchant_roles" ("merchant_id", "role_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "merchant_memberships" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "auth_user_id" text REFERENCES "auth_users"("id") ON DELETE CASCADE,
  "staff_user_id" uuid REFERENCES "staff_users"("id") ON DELETE SET NULL,
  "email" text NOT NULL,
  "display_name" text NOT NULL,
  "role_id" uuid NOT NULL REFERENCES "merchant_roles"("id") ON DELETE RESTRICT,
  "branch_scope_mode" text DEFAULT 'all_branches' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "invited_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchant_memberships_merchant_email_uq" ON "merchant_memberships" ("merchant_id", "email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "merchant_memberships_user_idx" ON "merchant_memberships" ("auth_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "membership_branch_scopes" (
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("membership_id", "branch_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "merchant_customers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "is_guest" boolean DEFAULT false NOT NULL,
  "preferred_locale" text DEFAULT 'en' NOT NULL,
  "marketing_consent_status" text DEFAULT 'not_asked' NOT NULL,
  "marketing_consented_at" timestamptz,
  "anonymized_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchant_customers_merchant_customer_uq" ON "merchant_customers" ("merchant_id", "customer_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "customer_consent_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "channel" text NOT NULL,
  "status" text NOT NULL,
  "source" text DEFAULT 'self_service' NOT NULL,
  "actor_user_id" text,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_consent_events_mc_idx" ON "customer_consent_events" ("merchant_id", "customer_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "privacy_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "request_type" text NOT NULL,
  "status" text DEFAULT 'requested' NOT NULL,
  "reason" text,
  "completed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "privacy_requests_mc_idx" ON "privacy_requests" ("merchant_id", "customer_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "merchant_exchange_rates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "from_currency" char(3) DEFAULT 'USD' NOT NULL,
  "to_currency" char(3) DEFAULT 'KHR' NOT NULL,
  "rate" integer NOT NULL,
  "rounding_step" integer DEFAULT 100 NOT NULL,
  "effective_at" timestamptz DEFAULT now() NOT NULL,
  "created_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "merchant_exchange_rates_merchant_idx" ON "merchant_exchange_rates" ("merchant_id", "effective_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "branch_product_overrides" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "is_available" boolean,
  "price_override_cents" integer,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "branch_product_overrides_branch_product_uq" ON "branch_product_overrides" ("branch_id", "product_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "payment_verifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "payment_id" uuid REFERENCES "payments"("id") ON DELETE SET NULL,
  "action" text NOT NULL,
  "method" text,
  "classification" text NOT NULL,
  "verification_status" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" char(3) DEFAULT 'USD' NOT NULL,
  "external_reference" text,
  "note" text,
  "actor_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_verifications_order_idx" ON "payment_verifications" ("merchant_id", "order_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notification_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid NOT NULL REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "customer_id" uuid REFERENCES "customers"("id") ON DELETE SET NULL,
  "channel" text NOT NULL,
  "template_key" text NOT NULL,
  "locale" text DEFAULT 'en' NOT NULL,
  "recipient" text,
  "payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "sent_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notification_deliveries_merchant_idx" ON "notification_deliveries" ("merchant_id", "status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "merchant_id" uuid REFERENCES "merchants"("id") ON DELETE SET NULL,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "actor_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "actor_type" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text,
  "metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_logs_merchant_created_idx" ON "audit_logs" ("merchant_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_mfa_configs" (
  "auth_user_id" text PRIMARY KEY NOT NULL REFERENCES "auth_users"("id") ON DELETE CASCADE,
  "totp_secret_encrypted" text NOT NULL,
  "enabled" boolean DEFAULT false NOT NULL,
  "recovery_code_hashes_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "verified_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_otp_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" text NOT NULL,
  "purpose" text NOT NULL,
  "code_hash" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_otp_tokens_email_idx" ON "email_otp_tokens" ("email", "expires_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "auth_rate_limits" (
  "bucket_key" text PRIMARY KEY NOT NULL,
  "hit_count" integer DEFAULT 1 NOT NULL,
  "window_reset_at" timestamptz NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Backfill historical payments & orders additively without rewriting pickup_location_id NULLs (D4)
UPDATE "payments"
SET
  "payment_classification" = CASE WHEN "provider" = 'stripe' THEN 'simulated_sandbox' ELSE 'real_external' END,
  "provider_evidence_status" = CASE
    WHEN "provider" = 'stripe' AND "status" = 'succeeded' THEN 'sandbox_succeeded'
    WHEN "provider" = 'cutluy' AND "status" = 'succeeded' THEN 'webhook_completed'
    WHEN "provider" = 'cutluy' AND "status" = 'failed' THEN 'webhook_failed'
    WHEN "provider" = 'cutluy' AND "status" IN ('created','requires_action','processing','scanned') THEN 'webhook_pending'
    ELSE 'none'
  END,
  "provider_evidence_at" = CASE WHEN "status" IN ('succeeded','failed') THEN "updated_at" ELSE NULL END,
  "verification_status" = CASE
    WHEN "provider" = 'stripe' THEN 'simulated_not_real'
    WHEN "provider" = 'cutluy' AND "status" = 'succeeded' THEN 'provider_evidence_received'
    ELSE 'unverified'
  END;
--> statement-breakpoint
UPDATE "orders" o
SET
  "checkout_total_minor" = CASE WHEN o."checkout_total_minor" = 0 THEN o."total_cents" ELSE o."checkout_total_minor" END,
  "payment_classification" = COALESCE(
    (SELECT CASE WHEN p."provider" = 'stripe' THEN 'simulated_sandbox' ELSE 'real_external' END
     FROM "payments" p WHERE p."order_id" = o."id" ORDER BY p."created_at" DESC LIMIT 1),
    'real_external'
  ),
  "provider_evidence_status" = COALESCE(
    (SELECT p."provider_evidence_status"
     FROM "payments" p WHERE p."order_id" = o."id" ORDER BY p."created_at" DESC LIMIT 1),
    'none'
  ),
  "provider_evidence_at" = (
    SELECT p."provider_evidence_at"
    FROM "payments" p WHERE p."order_id" = o."id" ORDER BY p."created_at" DESC LIMIT 1
  ),
  "verification_status" = COALESCE(
    (SELECT p."verification_status"
     FROM "payments" p WHERE p."order_id" = o."id" ORDER BY p."created_at" DESC LIMIT 1),
    CASE WHEN o."status" IN ('paid','preparing','ready_for_pickup','completed') THEN 'provider_evidence_received' ELSE 'unverified' END
  );
--> statement-breakpoint
-- Seed default SaaS plans
INSERT INTO "saas_plans" ("code", "name", "description", "monthly_price_usd_cents", "max_branches", "max_staff", "features_json", "is_active")
VALUES
  ('starter', 'Starter Cafe', 'Up to 3 branches, Khmer/English storefront, manual KHQR & cash ledger', 2900, 3, 10, '{"multiBranch": true, "bilingualMenu": true, "dualCurrencyKhr": true, "customRoles": false, "realtimeStaffBoard": true}'::jsonb, true),
  ('growth', 'Growth Roastery', 'Up to 25 branches, custom roles, dual currency rates, audit logs', 7900, 25, 60, '{"multiBranch": true, "bilingualMenu": true, "dualCurrencyKhr": true, "customRoles": true, "realtimeStaffBoard": true}'::jsonb, true),
  ('enterprise', 'Enterprise Chain', 'Unlimited branches, dedicated support, custom RBAC & full audit exports', 19900, NULL, NULL, '{"multiBranch": true, "bilingualMenu": true, "dualCurrencyKhr": true, "customRoles": true, "realtimeStaffBoard": true}'::jsonb, true)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
-- Assign Enterprise SaaS plan to Kampot Coffee so all 55 existing Phnom Penh branches fit cleanly
INSERT INTO "merchant_subscriptions" ("merchant_id", "plan_id", "status", "note")
SELECT '00000000-0000-4000-8000-000000000001', sp."id", 'active', 'Initial SaaS upgrade backfill for Kampot Coffee (55 branches)'
FROM "saas_plans" sp
WHERE sp."code" = 'enterprise'
  AND NOT EXISTS (
    SELECT 1 FROM "merchant_subscriptions" ms WHERE ms."merchant_id" = '00000000-0000-4000-8000-000000000001'
  );
--> statement-breakpoint
-- Seed default exchange rate (4100 KHR per USD)
INSERT INTO "merchant_exchange_rates" ("merchant_id", "from_currency", "to_currency", "rate", "rounding_step")
SELECT '00000000-0000-4000-8000-000000000001', 'USD', 'KHR', 4100, 100
WHERE NOT EXISTS (
  SELECT 1 FROM "merchant_exchange_rates" WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
);
--> statement-breakpoint
-- Seed Kampot Coffee system roles
INSERT INTO "merchant_roles" ("merchant_id", "role_key", "name", "is_system", "permissions_json")
VALUES
  ('00000000-0000-4000-8000-000000000001', 'merchant_owner', 'Merchant Owner', true, '["merchant.settings.read","merchant.settings.write","merchant.branches.manage","merchant.team.manage","merchant.roles.manage","catalog.read","catalog.write","orders.read","orders.fulfill","payments.verify","payments.record_manual","payments.correct","reports.revenue.read","customers.read","customers.privacy.manage","audit.read"]'::jsonb),
  ('00000000-0000-4000-8000-000000000001', 'branch_manager', 'Branch Manager', true, '["merchant.settings.read","merchant.branches.manage","catalog.read","catalog.write","orders.read","orders.fulfill","payments.verify","payments.record_manual","payments.correct","reports.revenue.read","customers.read","audit.read"]'::jsonb),
  ('00000000-0000-4000-8000-000000000001', 'cashier', 'Cashier', true, '["catalog.read","orders.read","payments.verify","payments.record_manual"]'::jsonb),
  ('00000000-0000-4000-8000-000000000001', 'barista', 'Barista', true, '["catalog.read","orders.read","orders.fulfill"]'::jsonb),
  ('00000000-0000-4000-8000-000000000001', 'accountant', 'Accountant', true, '["merchant.settings.read","orders.read","payments.verify","payments.correct","reports.revenue.read","audit.read"]'::jsonb)
ON CONFLICT ("merchant_id", "role_key") DO NOTHING;
--> statement-breakpoint
-- Backfill existing staff_users & admin auth_users into Kampot Coffee memberships (NEVER platform_role_assignments)
INSERT INTO "merchant_memberships" ("merchant_id", "auth_user_id", "staff_user_id", "email", "display_name", "role_id", "branch_scope_mode", "is_active")
SELECT
  '00000000-0000-4000-8000-000000000001',
  au."id",
  su."id",
  LOWER(COALESCE(au."email", su."email")),
  COALESCE(su."display_name", au."name"),
  mr."id",
  'all_branches',
  COALESCE(su."is_active", true)
FROM "auth_users" au
FULL OUTER JOIN "staff_users" su ON LOWER(su."email") = LOWER(au."email")
JOIN "merchant_roles" mr
  ON mr."merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND mr."role_key" = CASE
    WHEN COALESCE(au."role", su."role") = 'admin' THEN 'merchant_owner'
    ELSE 'barista'
  END
WHERE COALESCE(au."role", '') IN ('admin', 'staff') OR su."id" IS NOT NULL
ON CONFLICT ("merchant_id", "email") DO NOTHING;
--> statement-breakpoint
-- Backfill existing customers as Kampot Coffee merchant_customers WITHOUT inferring marketing consent
INSERT INTO "merchant_customers" ("merchant_id", "customer_id", "is_guest", "preferred_locale", "marketing_consent_status", "marketing_consented_at")
SELECT
  '00000000-0000-4000-8000-000000000001',
  c."id",
  c."is_guest",
  c."preferred_locale",
  'not_asked',
  NULL
FROM "customers" c
ON CONFLICT ("merchant_id", "customer_id") DO NOTHING;
--> statement-breakpoint
-- Enable RLS on all Domain 1 tables and install tenant-scoped policies that preserve system/cross-merchant lookups when app.current_merchant_id is unset
ALTER TABLE "merchants" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "merchant_applications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "platform_role_assignments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "saas_plans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "merchant_subscriptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "merchant_roles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "merchant_memberships" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "membership_branch_scopes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "merchant_customers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "customer_consent_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "privacy_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "merchant_exchange_rates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "branch_product_overrides" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "payment_verifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "notification_deliveries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_mfa_configs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_otp_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "auth_rate_limits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'store_settings','pickup_locations','promo_banners','categories','products',
    'option_groups','option_values','carts','orders','payments','order_status_events',
    'merchant_subscriptions','merchant_roles','merchant_memberships','merchant_customers',
    'customer_consent_events','privacy_requests','merchant_exchange_rates',
    'branch_product_overrides','payment_verifications','notification_deliveries'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (NULLIF(current_setting(''app.current_merchant_id'', true), '''') IS NULL OR merchant_id = NULLIF(current_setting(''app.current_merchant_id'', true), '''')::uuid) WITH CHECK (NULLIF(current_setting(''app.current_merchant_id'', true), '''') IS NULL OR merchant_id = NULLIF(current_setting(''app.current_merchant_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;

  FOREACH tbl IN ARRAY ARRAY[
    'merchants','merchant_applications','platform_role_assignments','saas_plans',
    'membership_branch_scopes','audit_logs','user_mfa_configs','email_otp_tokens',
    'auth_rate_limits','auth_users','auth_sessions','auth_accounts','auth_verifications',
    'customers','auth_identities','sessions','staff_users','product_option_groups',
    'cart_items','cart_item_options','order_items','order_item_options',
    'stripe_webhook_events','cutluy_webhook_events','account_link_tokens','telegram_login_tokens'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS app_access_policy ON %I', tbl);
    EXECUTE format('CREATE POLICY app_access_policy ON %I USING (true) WITH CHECK (true)', tbl);
  END LOOP;
END $$;
