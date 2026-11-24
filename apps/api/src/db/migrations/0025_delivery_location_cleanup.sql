-- Migration 0025: Delivery Location Expiry Cleanup Index & Monotonic High-Water Mark
-- Additive and idempotent.

ALTER TABLE "driver_tracking_devices"
  ADD COLUMN IF NOT EXISTS "last_accepted_fix_at" timestamp with time zone;

CREATE INDEX IF NOT EXISTS "driver_latest_locations_expires_at_idx"
  ON "driver_latest_locations" ("expires_at");
