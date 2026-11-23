-- Domain 2: RBAC Engine metadata (color & description), pg_trgm Khmer/English search indexes,
-- and promo banner subtitle/scheduling columns (additive, preserves all existing records).

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
ALTER TABLE "merchant_roles" ADD COLUMN IF NOT EXISTS "description" text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE "merchant_roles" ADD COLUMN IF NOT EXISTS "color" text NOT NULL DEFAULT '#3B82F6';
--> statement-breakpoint
UPDATE "merchant_roles"
SET
  "color" = CASE "role_key"
    WHEN 'merchant_owner' THEN '#EA580C'
    WHEN 'branch_manager' THEN '#3B82F6'
    WHEN 'cashier' THEN '#10B981'
    WHEN 'barista' THEN '#D97706'
    WHEN 'accountant' THEN '#8B5CF6'
    ELSE "color"
  END,
  "description" = CASE
    WHEN "description" <> '' THEN "description"
    WHEN "role_key" = 'merchant_owner' THEN 'Full merchant ownership, billing, roles, menu, branches, and financial oversight.'
    WHEN "role_key" = 'branch_manager' THEN 'Manages branch operations, catalog, pricing overrides, payments, and queue.'
    WHEN "role_key" = 'cashier' THEN 'Handles front-counter orders, cash receipts, and external KHQR verification.'
    WHEN "role_key" = 'barista' THEN 'Prepares pickup drinks, manages queue status, and toggles out-of-stock items.'
    WHEN "role_key" = 'accountant' THEN 'Audits verified revenue, reconciles payment evidence, and exports ledgers.'
    ELSE "description"
  END
WHERE "role_key" IN ('merchant_owner', 'branch_manager', 'cashier', 'barista', 'accountant');
--> statement-breakpoint
ALTER TABLE "promo_banners" ADD COLUMN IF NOT EXISTS "subtitle" text;
--> statement-breakpoint
ALTER TABLE "promo_banners" ADD COLUMN IF NOT EXISTS "starts_at" timestamptz;
--> statement-breakpoint
ALTER TABLE "promo_banners" ADD COLUMN IF NOT EXISTS "ends_at" timestamptz;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "products_name_trgm_idx" ON "products" USING gin ("name" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pickup_locations_name_trgm_idx" ON "pickup_locations" USING gin ("name" gin_trgm_ops);

