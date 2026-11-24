-- Modules 27-29: Delivery & Logistics for Kampot Coffee (Own Fleet across 55 Branches)
-- 100% additive; preserves migrations 0000-0022 and all existing pickup orders, receipts, and totals.

ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "fulfillment_mode" text NOT NULL DEFAULT 'pickup',
  ADD COLUMN IF NOT EXISTS "delivery_fee_cents" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "delivery_distance_km" double precision,
  ADD COLUMN IF NOT EXISTS "delivery_zone_id" uuid,
  ADD COLUMN IF NOT EXISTS "delivery_zone_name_snapshot" text,
  ADD COLUMN IF NOT EXISTS "delivery_address_snapshot_json" jsonb,
  ADD COLUMN IF NOT EXISTS "delivery_status" text;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_fulfillment_mode_check') THEN
    ALTER TABLE "orders" ADD CONSTRAINT "orders_fulfillment_mode_check"
      CHECK ("fulfillment_mode" IN ('pickup', 'delivery'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_delivery_fee_non_neg_check') THEN
    ALTER TABLE "orders" ADD CONSTRAINT "orders_delivery_fee_non_neg_check"
      CHECK ("delivery_fee_cents" >= 0);
  END IF;
END $$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "orders_merchant_fulfillment_created_idx"
  ON "orders" ("merchant_id", "fulfillment_mode", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "merchant_delivery_defaults" (
  "merchant_id" uuid PRIMARY KEY REFERENCES "merchants"("id") ON DELETE CASCADE,
  "delivery_enabled_default" boolean NOT NULL DEFAULT false,
  "fee_type" text NOT NULL DEFAULT 'distance_tiered'
    CHECK ("fee_type" IN ('flat', 'distance_tiered')),
  "flat_fee_cents" integer NOT NULL DEFAULT 150 CHECK ("flat_fee_cents" >= 0),
  "distance_tiers_json" jsonb NOT NULL DEFAULT '[{"upToKm":2,"feeCents":100},{"upToKm":5,"feeCents":150},{"upToKm":10,"feeCents":250}]'::jsonb,
  "min_order_cents" integer NOT NULL DEFAULT 300 CHECK ("min_order_cents" >= 0),
  "free_delivery_threshold_cents" integer DEFAULT 1500,
  "max_active_deliveries_per_branch" integer NOT NULL DEFAULT 20 CHECK ("max_active_deliveries_per_branch" >= 1),
  "default_hours_json" jsonb NOT NULL DEFAULT '{"open":"07:00","close":"20:00","enabled":true}'::jsonb,
  "default_radius_km" double precision NOT NULL DEFAULT 5,
  "require_vehicle" boolean NOT NULL DEFAULT true,
  "require_valid_documents" boolean NOT NULL DEFAULT true,
  "require_preshift_safety_check" boolean NOT NULL DEFAULT true,
  "pin_expiry_minutes" integer NOT NULL DEFAULT 120,
  "location_ttl_minutes" integer NOT NULL DEFAULT 30,
  "stale_threshold_seconds" integer NOT NULL DEFAULT 90,
  "updated_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "branch_delivery_configs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "delivery_enabled" boolean NOT NULL DEFAULT false,
  "fee_type_override" text CHECK ("fee_type_override" IS NULL OR "fee_type_override" IN ('flat', 'distance_tiered')),
  "flat_fee_cents_override" integer,
  "distance_tiers_override_json" jsonb,
  "min_order_cents_override" integer,
  "free_delivery_threshold_cents_override" integer,
  "max_active_deliveries_override" integer,
  "hours_override_json" jsonb,
  "readiness_handoff_checked_at" timestamptz,
  "readiness_handoff_checked_by_user_id" text,
  "updated_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "branch_delivery_configs_branch_uq"
  ON "branch_delivery_configs" ("branch_id");
CREATE INDEX IF NOT EXISTS "branch_delivery_configs_merchant_idx"
  ON "branch_delivery_configs" ("merchant_id", "delivery_enabled");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "branch_delivery_zones" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "zone_type" text NOT NULL CHECK ("zone_type" IN ('radius_km', 'polygon')),
  "radius_km" double precision,
  "polygon_json" jsonb,
  "priority" integer NOT NULL DEFAULT 0,
  "fee_override_type" text,
  "flat_fee_cents_override" integer,
  "distance_tiers_override_json" jsonb,
  "min_order_cents_override" integer,
  "free_delivery_threshold_cents_override" integer,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "branch_delivery_zones_branch_idx"
  ON "branch_delivery_zones" ("merchant_id", "branch_id", "is_active", "priority");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "customer_delivery_addresses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "label" text NOT NULL,
  "recipient_name" text,
  "contact_phone" text,
  "address_line" text NOT NULL,
  "landmark" text,
  "delivery_instructions" text,
  "latitude" double precision,
  "longitude" double precision,
  "is_default" boolean NOT NULL DEFAULT false,
  "last_used_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "customer_delivery_addresses_customer_idx"
  ON "customer_delivery_addresses" ("merchant_id", "customer_id", "is_default", "updated_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "delivery_vehicles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "plate_number" text NOT NULL,
  "vehicle_type" text NOT NULL CHECK ("vehicle_type" IN ('motorbike', 'ebike', 'bicycle', 'car', 'van')),
  "make_model" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'maintenance', 'inactive')),
  "assigned_membership_id" uuid REFERENCES "merchant_memberships"("id") ON DELETE SET NULL,
  "registration_expires_at" timestamptz,
  "insurance_expires_at" timestamptz,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "delivery_vehicles_merchant_plate_uq"
  ON "delivery_vehicles" ("merchant_id", "plate_number");
CREATE INDEX IF NOT EXISTS "delivery_vehicles_branch_idx"
  ON "delivery_vehicles" ("merchant_id", "branch_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "driver_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "availability_status" text NOT NULL DEFAULT 'offline' CHECK ("availability_status" IN ('offline', 'available', 'busy', 'on_break')),
  "max_active_jobs" integer NOT NULL DEFAULT 2 CHECK ("max_active_jobs" BETWEEN 1 AND 10),
  "default_vehicle_id" uuid REFERENCES "delivery_vehicles"("id") ON DELETE SET NULL,
  "is_delivery_eligible" boolean NOT NULL DEFAULT true,
  "notes" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "driver_profiles_membership_uq"
  ON "driver_profiles" ("membership_id");
CREATE INDEX IF NOT EXISTS "driver_profiles_merchant_avail_idx"
  ON "driver_profiles" ("merchant_id", "availability_status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "delivery_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "assigned_membership_id" uuid REFERENCES "merchant_memberships"("id") ON DELETE SET NULL,
  "vehicle_id" uuid REFERENCES "delivery_vehicles"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending_dispatch' CHECK ("status" IN (
    'pending_dispatch', 'assigned', 'collected', 'en_route', 'arrived',
    'delivered', 'failed_attempt', 'redelivery_scheduled', 'returning_to_branch',
    'returned_to_branch', 'canceled'
  )),
  "attempt_number" integer NOT NULL DEFAULT 1,
  "assigned_at" timestamptz,
  "collected_at" timestamptz,
  "en_route_at" timestamptz,
  "arrived_at" timestamptz,
  "delivered_at" timestamptz,
  "failed_at" timestamptz,
  "returned_at" timestamptz,
  "failure_reason" text,
  "return_note" text,
  "assigned_by_user_id" text,
  "version" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "delivery_assignments_active_order_uq"
  ON "delivery_assignments" ("order_id")
  WHERE "status" IN (
    'pending_dispatch', 'assigned', 'collected', 'en_route', 'arrived',
    'redelivery_scheduled', 'returning_to_branch'
  );
CREATE INDEX IF NOT EXISTS "delivery_assignments_branch_status_idx"
  ON "delivery_assignments" ("merchant_id", "branch_id", "status", "created_at");
CREATE INDEX IF NOT EXISTS "delivery_assignments_driver_status_idx"
  ON "delivery_assignments" ("merchant_id", "assigned_membership_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "delivery_assignment_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "assignment_id" uuid NOT NULL REFERENCES "delivery_assignments"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "event_type" text NOT NULL,
  "from_status" text,
  "to_status" text NOT NULL,
  "actor_user_id" text,
  "note" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "delivery_assignment_events_assignment_idx"
  ON "delivery_assignment_events" ("assignment_id", "created_at");
CREATE INDEX IF NOT EXISTS "delivery_assignment_events_order_idx"
  ON "delivery_assignment_events" ("order_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "delivery_handoff_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "assignment_id" uuid REFERENCES "delivery_assignments"("id") ON DELETE SET NULL,
  "pin_code" text NOT NULL,
  "pin_hash" text NOT NULL,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'consumed', 'expired', 'superseded')),
  "failed_attempts" integer NOT NULL DEFAULT 0,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "consumed_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "delivery_handoff_credentials_order_idx"
  ON "delivery_handoff_credentials" ("order_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "driver_tracking_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "device_code" text NOT NULL,
  "device_label" text NOT NULL,
  "platform" text NOT NULL DEFAULT 'android',
  "token_hash" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "revoked_at" timestamptz,
  "revoked_reason" text,
  "last_seen_at" timestamptz,
  "last_battery_pct" integer,
  "paired_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "driver_tracking_devices_token_hash_uq"
  ON "driver_tracking_devices" ("token_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "driver_tracking_devices_merchant_code_uq"
  ON "driver_tracking_devices" ("merchant_id", "device_code");
CREATE INDEX IF NOT EXISTS "driver_tracking_devices_member_idx"
  ON "driver_tracking_devices" ("merchant_id", "membership_id", "is_active");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "driver_latest_locations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "assignment_id" uuid REFERENCES "delivery_assignments"("id") ON DELETE SET NULL,
  "device_id" uuid REFERENCES "driver_tracking_devices"("id") ON DELETE SET NULL,
  "latitude" double precision NOT NULL,
  "longitude" double precision NOT NULL,
  "accuracy_m" double precision,
  "velocity_kmh" double precision,
  "battery_pct" integer,
  "fix_timestamp" timestamptz NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "driver_latest_locations_merchant_member_uq"
  ON "driver_latest_locations" ("merchant_id", "membership_id");
CREATE INDEX IF NOT EXISTS "driver_latest_locations_assignment_idx"
  ON "driver_latest_locations" ("assignment_id", "expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "driver_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "document_type" text NOT NULL CHECK ("document_type" IN ('drivers_license', 'national_id', 'vehicle_registration', 'insurance', 'other')),
  "document_number_masked" text NOT NULL,
  "expires_at" timestamptz,
  "private_media_id" uuid REFERENCES "staff_private_media_files"("id") ON DELETE SET NULL,
  "verification_status" text NOT NULL DEFAULT 'verified',
  "verified_by_user_id" text REFERENCES "auth_users"("id") ON DELETE SET NULL,
  "verified_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "driver_documents_member_idx"
  ON "driver_documents" ("merchant_id", "membership_id", "expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "driver_safety_checks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "vehicle_id" uuid REFERENCES "delivery_vehicles"("id") ON DELETE SET NULL,
  "local_shift_date" text NOT NULL,
  "passed" boolean NOT NULL,
  "checklist_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "notes" text,
  "checked_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "driver_safety_checks_member_date_idx"
  ON "driver_safety_checks" ("merchant_id", "membership_id", "local_shift_date", "checked_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "driver_expenses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "vehicle_id" uuid REFERENCES "delivery_vehicles"("id") ON DELETE SET NULL,
  "category" text NOT NULL CHECK ("category" IN ('fuel', 'parking', 'toll', 'maintenance_minor', 'phone_data', 'other')),
  "amount_cents" integer NOT NULL CHECK ("amount_cents" > 0),
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "expense_date" text NOT NULL,
  "description" text NOT NULL,
  "receipt_private_media_id" uuid REFERENCES "staff_private_media_files"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'rejected')),
  "reviewed_by_user_id" text,
  "reviewed_at" timestamptz,
  "review_note" text,
  "external_payout_reference" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "driver_expenses_branch_status_idx"
  ON "driver_expenses" ("merchant_id", "branch_id", "status", "created_at");
CREATE INDEX IF NOT EXISTS "driver_expenses_member_idx"
  ON "driver_expenses" ("merchant_id", "membership_id", "created_at");
--> statement-breakpoint

-- Enable Row-Level Security on all new delivery tables
ALTER TABLE "merchant_delivery_defaults" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_delivery_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_delivery_zones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_delivery_addresses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "delivery_vehicles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "delivery_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "delivery_assignment_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "delivery_handoff_credentials" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_tracking_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_latest_locations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_safety_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "driver_expenses" ENABLE ROW LEVEL SECURITY;
