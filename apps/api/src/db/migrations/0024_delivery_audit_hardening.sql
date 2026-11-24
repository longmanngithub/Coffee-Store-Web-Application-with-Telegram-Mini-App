-- Migration 0024: Delivery Audit Hardening (PIN Lockout Status & Assignment Window Indexes)
-- Additive and idempotent.

ALTER TABLE "delivery_handoff_credentials"
  DROP CONSTRAINT IF EXISTS "delivery_handoff_credentials_status_check";

ALTER TABLE "delivery_handoff_credentials"
  ADD CONSTRAINT "delivery_handoff_credentials_status_check"
  CHECK ("status" IN ('active', 'consumed', 'expired', 'superseded', 'locked'));

CREATE INDEX IF NOT EXISTS "delivery_assignments_active_driver_stage_idx"
  ON "delivery_assignments" ("merchant_id", "assigned_membership_id", "status", "assigned_at");
