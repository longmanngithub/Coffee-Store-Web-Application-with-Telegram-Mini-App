-- Migration 0026: Primary Stop Tracking Window on Delivery Assignments
-- Additive and idempotent.

ALTER TABLE "delivery_assignments"
  ADD COLUMN IF NOT EXISTS "primary_tracking_started_at" timestamp with time zone;

-- Backfill currently-primary active assignments for legacy deliveries that predate this column,
-- matching selectPrimaryTrackableAssignment priority so queued non-primary stops stay NULL until promoted.
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "merchant_id", "assigned_membership_id"
      ORDER BY
        CASE "status"
          WHEN 'arrived' THEN 0
          WHEN 'en_route' THEN 1
          WHEN 'collected' THEN 2
          WHEN 'assigned' THEN 3
          ELSE 99
        END ASC,
        COALESCE("arrived_at", "en_route_at", "collected_at", "assigned_at", "created_at") ASC,
        "id" ASC
    ) AS rn
  FROM "delivery_assignments"
  WHERE "assigned_membership_id" IS NOT NULL
    AND "status" IN ('assigned', 'collected', 'en_route', 'arrived')
)
UPDATE "delivery_assignments" AS da
SET "primary_tracking_started_at" = COALESCE(da."assigned_at", da."created_at")
FROM ranked r
WHERE da."id" = r."id"
  AND r.rn = 1
  AND da."primary_tracking_started_at" IS NULL;
