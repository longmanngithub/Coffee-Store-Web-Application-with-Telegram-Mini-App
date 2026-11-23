-- Domain 2 Slice 2: Product recipes (BOM), multi-quantity modifiers, allergens/dietary tags,
-- and seasonal/daypart availability windows (additive, preserves all existing records).

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "allergens_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "dietary_tags_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "available_from_time" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "available_until_time" text;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "starts_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "ends_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "option_values" ADD COLUMN IF NOT EXISTS "max_quantity" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "option_values" ADD COLUMN IF NOT EXISTS "allergens_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "option_values" ADD COLUMN IF NOT EXISTS "dietary_tags_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "cart_item_options" ADD COLUMN IF NOT EXISTS "quantity" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE "order_item_options" ADD COLUMN IF NOT EXISTS "quantity" integer NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_recipe_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "option_value_id" uuid REFERENCES "option_values"("id") ON DELETE CASCADE,
  "ingredient_code" text NOT NULL,
  "ingredient_name" text NOT NULL,
  "unit" text NOT NULL,
  "quantity_per_unit" double precision NOT NULL CHECK ("quantity_per_unit" > 0),
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_recipe_items_product_idx" ON "product_recipe_items" ("product_id", "sort_order");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_recipe_items_merchant_idx" ON "product_recipe_items" ("merchant_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_recipe_items_option_value_idx" ON "product_recipe_items" ("option_value_id");
--> statement-breakpoint
ALTER TABLE "product_recipe_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation_policy ON "product_recipe_items";
--> statement-breakpoint
CREATE POLICY tenant_isolation_policy ON "product_recipe_items"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint
UPDATE "option_values"
SET "max_quantity" = 4
WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND "code" = 'extra_shot'
  AND "max_quantity" = 1;
--> statement-breakpoint
UPDATE "option_values"
SET "allergens_json" = '["dairy"]'::jsonb
WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND "code" IN ('whole', 'skim', 'salted_cold_foam', 'cultured_butter', 'whipped_cream_cheese')
  AND "allergens_json" = '[]'::jsonb;
--> statement-breakpoint
UPDATE "option_values"
SET "allergens_json" = '["soy"]'::jsonb, "dietary_tags_json" = '["vegan","dairy_free"]'::jsonb
WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND "code" = 'soy'
  AND "allergens_json" = '[]'::jsonb;
--> statement-breakpoint
UPDATE "option_values"
SET "dietary_tags_json" = '["vegan","dairy_free"]'::jsonb
WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND "code" = 'oat'
  AND "dietary_tags_json" = '[]'::jsonb;
--> statement-breakpoint
UPDATE "option_values"
SET "allergens_json" = '["nuts"]'::jsonb, "dietary_tags_json" = '["vegan","dairy_free"]'::jsonb
WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND "code" = 'almond'
  AND "allergens_json" = '[]'::jsonb;
