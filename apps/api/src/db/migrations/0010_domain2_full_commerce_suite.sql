-- Domain 2 Complete Suite (Modules 2–9): Claim Verification, Scheduled Pricing,
-- Synthetic Staging Taxes & Charges, Configurable Bundles, Unified Availability Pilot Controls,
-- Merchant Media Library, Storefront CMS/SEO/Custom Domains, and Customer Favorites.
-- 100% additive; preserves all existing Kampot Coffee data, IDs, links, and historical orders.

-- Module 2 & 5 additive product / option_value metadata
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "allergen_claim_status" text NOT NULL DEFAULT 'unreviewed';
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "required_equipment_codes_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tax_category_code" text;
--> statement-breakpoint
ALTER TABLE "option_values" ADD COLUMN IF NOT EXISTS "allergen_claim_status" text NOT NULL DEFAULT 'unreviewed';
--> statement-breakpoint

-- Module 3: Scheduled prices, synthetic staging tax categories, pricing policy & approvals
CREATE TABLE IF NOT EXISTS "scheduled_price_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "price_cents" integer NOT NULL CHECK ("price_cents" >= 0),
  "label" text NOT NULL,
  "starts_at" timestamptz NOT NULL,
  "ends_at" timestamptz NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scheduled_price_changes_lookup_idx" ON "scheduled_price_changes" ("merchant_id", "product_id", "is_active", "starts_at", "ends_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tax_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "rate_bps" integer NOT NULL DEFAULT 0 CHECK ("rate_bps" >= 0 AND "rate_bps" <= 5000),
  "treatment" text NOT NULL DEFAULT 'exclusive' CHECK ("treatment" IN ('inclusive', 'exclusive')),
  "is_synthetic_staging" boolean NOT NULL DEFAULT true,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tax_categories_merchant_code_uq" ON "tax_categories" ("merchant_id", "code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "merchant_pricing_policies" (
  "merchant_id" uuid PRIMARY KEY REFERENCES "merchants"("id") ON DELETE CASCADE,
  "default_tax_category_code" text,
  "service_charge_bps" integer NOT NULL DEFAULT 0 CHECK ("service_charge_bps" >= 0 AND "service_charge_bps" <= 3000),
  "service_charge_label" text NOT NULL DEFAULT 'Service Charge',
  "allow_tips" boolean NOT NULL DEFAULT true,
  "max_discount_bps_without_approval" integer NOT NULL DEFAULT 1000 CHECK ("max_discount_bps_without_approval" >= 0 AND "max_discount_bps_without_approval" <= 10000),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "pricing_adjustment_approvals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "discount_cents" integer NOT NULL CHECK ("discount_cents" > 0),
  "reason" text NOT NULL,
  "approved_by_user_id" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_order_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pricing_adjustment_approvals_merchant_code_uq" ON "pricing_adjustment_approvals" ("merchant_id", "code");
--> statement-breakpoint

ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "discount_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "service_charge_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "exclusive_tax_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inclusive_tax_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "tip_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "pricing_breakdown_json" jsonb;
--> statement-breakpoint

-- Module 4: Bundles & Combo Deals
CREATE TABLE IF NOT EXISTS "product_bundles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "image_path" text,
  "bundle_type" text NOT NULL DEFAULT 'configurable' CHECK ("bundle_type" IN ('fixed', 'configurable')),
  "bundle_price_cents" integer NOT NULL CHECK ("bundle_price_cents" >= 0),
  "is_active" boolean NOT NULL DEFAULT true,
  "available_from_time" text,
  "available_until_time" text,
  "starts_at" timestamptz,
  "ends_at" timestamptz,
  "translations_json" jsonb,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_bundles_merchant_slug_uq" ON "product_bundles" ("merchant_id", "slug");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "product_bundle_slots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "bundle_id" uuid NOT NULL REFERENCES "product_bundles"("id") ON DELETE CASCADE,
  "slot_code" text NOT NULL,
  "slot_name" text NOT NULL,
  "min_select" integer NOT NULL DEFAULT 1,
  "max_select" integer NOT NULL DEFAULT 1,
  "sort_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_bundle_slots_bundle_idx" ON "product_bundle_slots" ("bundle_id", "sort_order");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "product_bundle_slot_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "slot_id" uuid NOT NULL REFERENCES "product_bundle_slots"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "is_default" boolean NOT NULL DEFAULT false,
  "surcharge_cents" integer NOT NULL DEFAULT 0 CHECK ("surcharge_cents" >= 0),
  "allow_modifiers" boolean NOT NULL DEFAULT true,
  "sort_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_bundle_slot_items_slot_idx" ON "product_bundle_slot_items" ("slot_id", "sort_order");
--> statement-breakpoint

ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "bundle_id" uuid REFERENCES "product_bundles"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "bundle_instance_key" text;
--> statement-breakpoint
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "bundle_name_snapshot" text;
--> statement-breakpoint
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "bundle_slot_name_snapshot" text;
--> statement-breakpoint
ALTER TABLE "cart_items" ADD COLUMN IF NOT EXISTS "allocated_unit_price_cents" integer;
--> statement-breakpoint

ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "bundle_id" uuid REFERENCES "product_bundles"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "bundle_instance_key" text;
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "bundle_name_snapshot" text;
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "bundle_slot_name_snapshot" text;
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "allocated_discount_cents_snapshot" integer NOT NULL DEFAULT 0;
--> statement-breakpoint

-- Module 5: Availability restrictions, equipment readiness & ingredient stock pilot integration
CREATE TABLE IF NOT EXISTS "product_availability_restrictions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "reason_code" text NOT NULL DEFAULT 'manual_sold_out',
  "note" text,
  "until_at" timestamptz,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_avail_restrictions_lookup_idx" ON "product_availability_restrictions" ("merchant_id", "product_id", "branch_id", "is_active");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "branch_equipment_status" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "equipment_code" text NOT NULL,
  "equipment_name" text NOT NULL,
  "is_operational" boolean NOT NULL DEFAULT true,
  "note" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "branch_equipment_status_branch_code_uq" ON "branch_equipment_status" ("branch_id", "equipment_code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "branch_ingredient_stocks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "ingredient_code" text NOT NULL,
  "ingredient_name" text NOT NULL,
  "unit" text NOT NULL DEFAULT 'g',
  "on_hand_quantity" double precision NOT NULL DEFAULT 0,
  "reserved_quantity" double precision NOT NULL DEFAULT 0,
  "is_tracking_enabled" boolean NOT NULL DEFAULT true,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "branch_ingredient_stocks_branch_code_uq" ON "branch_ingredient_stocks" ("branch_id", "ingredient_code");
--> statement-breakpoint

-- Module 6: Merchant-scoped Digital Asset & Media Library
CREATE TABLE IF NOT EXISTS "media_assets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "folder" text NOT NULL DEFAULT 'drinks',
  "title" text NOT NULL,
  "alt_text" text NOT NULL,
  "alt_text_km" text,
  "tags_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "original_url" text NOT NULL,
  "variants_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "mime_type" text NOT NULL DEFAULT 'image/webp',
  "width" integer,
  "height" integer,
  "byte_size" integer,
  "is_archived" boolean NOT NULL DEFAULT false,
  "uploaded_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "media_assets_merchant_folder_idx" ON "media_assets" ("merchant_id", "folder", "created_at");
--> statement-breakpoint

-- Module 7: Merchant Storefront, CMS, SEO & Verified Custom Domains
CREATE TABLE IF NOT EXISTS "storefront_collections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "subtitle" text,
  "description" text,
  "hero_media_asset_id" uuid REFERENCES "media_assets"("id") ON DELETE SET NULL,
  "hero_image_path" text,
  "product_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'published' CHECK ("status" IN ('draft', 'scheduled', 'published')),
  "starts_at" timestamptz,
  "ends_at" timestamptz,
  "seo_meta_json" jsonb,
  "translations_json" jsonb,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "storefront_collections_merchant_slug_uq" ON "storefront_collections" ("merchant_id", "slug");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "storefront_pages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "summary" text,
  "sections_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "status" text NOT NULL DEFAULT 'published' CHECK ("status" IN ('draft', 'scheduled', 'published')),
  "starts_at" timestamptz,
  "ends_at" timestamptz,
  "seo_meta_json" jsonb,
  "translations_json" jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "storefront_pages_merchant_slug_uq" ON "storefront_pages" ("merchant_id", "slug");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "storefront_redirects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "from_path" text NOT NULL,
  "to_path" text NOT NULL,
  "status_code" integer NOT NULL DEFAULT 301 CHECK ("status_code" IN (301, 302)),
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "storefront_redirects_merchant_from_uq" ON "storefront_redirects" ("merchant_id", "from_path");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "merchant_custom_domains" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "hostname" text NOT NULL,
  "verification_token" text NOT NULL,
  "verification_status" text NOT NULL DEFAULT 'pending_dns' CHECK ("verification_status" IN ('pending_dns', 'verified', 'failed')),
  "https_status" text NOT NULL DEFAULT 'pending' CHECK ("https_status" IN ('pending', 'provisioned')),
  "is_primary" boolean NOT NULL DEFAULT false,
  "verified_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchant_custom_domains_hostname_uq" ON "merchant_custom_domains" ("hostname");
--> statement-breakpoint

-- Module 9: Customer Favorites & Saved Customizations
CREATE TABLE IF NOT EXISTS "customer_favorites" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "label" text NOT NULL,
  "selected_options_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "special_instructions" varchar(200),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "customer_favorites_mc_idx" ON "customer_favorites" ("merchant_id", "customer_id", "created_at");
--> statement-breakpoint

-- Enable RLS & tenant isolation policies on every new merchant-owned table
ALTER TABLE "scheduled_price_changes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "scheduled_price_changes";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "scheduled_price_changes"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "tax_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "tax_categories";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "tax_categories"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "merchant_pricing_policies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "merchant_pricing_policies";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "merchant_pricing_policies"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "pricing_adjustment_approvals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "pricing_adjustment_approvals";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "pricing_adjustment_approvals"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "product_bundles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "product_bundles";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "product_bundles"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "product_bundle_slots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "product_bundle_slots";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "product_bundle_slots"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "product_bundle_slot_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "product_bundle_slot_items";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "product_bundle_slot_items"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "product_availability_restrictions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "product_availability_restrictions";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "product_availability_restrictions"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "branch_equipment_status" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "branch_equipment_status";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "branch_equipment_status"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "branch_ingredient_stocks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "branch_ingredient_stocks";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "branch_ingredient_stocks"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "media_assets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "media_assets";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "media_assets"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "storefront_collections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "storefront_collections";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "storefront_collections"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "storefront_pages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "storefront_pages";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "storefront_pages"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "storefront_redirects" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "storefront_redirects";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "storefront_redirects"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "merchant_custom_domains" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "merchant_custom_domains";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "merchant_custom_domains"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE "customer_favorites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "customer_favorites";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "customer_favorites"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
