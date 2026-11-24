-- Additive migration 0019: Domain 6 Hardening (payroll single-period ownership & export batches,
-- recurring SOP scheduling & branch-manager alerts, strict review lifecycle & reopen history,
-- private checklist evidence storage & legacy public URL revocation tracking, and kiosk short staff codes).

-- 1. Payroll & tip ownership hardening
ALTER TABLE "staff_time_entries"
  ADD COLUMN IF NOT EXISTS "assigned_timesheet_id" uuid REFERENCES "staff_timesheets"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "legacy_overlap_flagged" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "legacy_overlap_note" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_time_entries_timesheet_idx"
  ON "staff_time_entries" ("assigned_timesheet_id");
--> statement-breakpoint

ALTER TABLE "tip_pool_allocations"
  ADD COLUMN IF NOT EXISTS "assigned_timesheet_id" uuid REFERENCES "staff_timesheets"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "overlap_review_flagged" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "overlap_review_note" text;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tip_pool_allocations_timesheet_idx"
  ON "tip_pool_allocations" ("assigned_timesheet_id");
--> statement-breakpoint

ALTER TABLE "staff_timesheets"
  ADD COLUMN IF NOT EXISTS "export_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_export_batch_id" uuid,
  ADD COLUMN IF NOT EXISTS "overlap_review_status" text NOT NULL DEFAULT 'clean',
  ADD COLUMN IF NOT EXISTS "overlap_review_note" text;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_timesheets_overlap_review_status_check'
  ) THEN
    ALTER TABLE "staff_timesheets"
      ADD CONSTRAINT "staff_timesheets_overlap_review_status_check"
      CHECK ("overlap_review_status" IN ('clean', 'ambiguous_overlap_review_required', 'resolved'));
  END IF;
END $$;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_timesheet_exports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "period_start" text,
  "period_end" text,
  "format" text NOT NULL CHECK ("format" IN ('csv', 'json')),
  "include_unapproved" boolean NOT NULL DEFAULT false,
  "export_fingerprint" text NOT NULL,
  "is_repeat_export" boolean NOT NULL DEFAULT false,
  "prior_export_id" uuid,
  "timesheet_count" integer NOT NULL DEFAULT 0,
  "exported_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_timesheet_exports_fp_idx"
  ON "staff_timesheet_exports" ("merchant_id", "export_fingerprint", "created_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_timesheet_exports_period_idx"
  ON "staff_timesheet_exports" ("merchant_id", "branch_id", "period_start", "period_end", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_timesheet_export_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "export_id" uuid NOT NULL REFERENCES "staff_timesheet_exports"("id") ON DELETE CASCADE,
  "timesheet_id" uuid NOT NULL REFERENCES "staff_timesheets"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "period_start" text NOT NULL,
  "period_end" text NOT NULL,
  "revision_number" integer NOT NULL,
  "status_snapshot" text NOT NULL,
  "regular_minutes" integer NOT NULL DEFAULT 0,
  "overtime_minutes" integer NOT NULL DEFAULT 0,
  "approved_tip_cents" integer NOT NULL DEFAULT 0,
  "snapshot_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_timesheet_export_items_export_ts_uq"
  ON "staff_timesheet_export_items" ("export_id", "timesheet_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_timesheet_export_items_ts_rev_idx"
  ON "staff_timesheet_export_items" ("timesheet_id", "revision_number");
--> statement-breakpoint

-- 2. Recurring SOPs, reopen history & branch-manager alerts
ALTER TABLE "checklist_runs"
  ADD COLUMN IF NOT EXISTS "recurrence_slot_key" text,
  ADD COLUMN IF NOT EXISTS "reopen_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_reopened_by_user_id" text,
  ADD COLUMN IF NOT EXISTS "last_reopened_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "last_reopen_reason" text;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "checklist_runs_recurring_slot_uq"
  ON "checklist_runs" ("merchant_id", "branch_id", "template_id", "local_run_date", "recurrence_slot_key")
  WHERE "recurrence_slot_key" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "checklist_run_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "checklist_runs"("id") ON DELETE CASCADE,
  "review_action" text NOT NULL CHECK ("review_action" IN ('approve', 'flag', 'reopen')),
  "previous_status" text NOT NULL,
  "next_status" text NOT NULL,
  "actor_user_id" text NOT NULL,
  "note" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "checklist_run_reviews_run_idx"
  ON "checklist_run_reviews" ("run_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_operational_alerts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "alert_type" text NOT NULL CHECK ("alert_type" IN ('checklist_missed', 'leave_overlap', 'payroll_overlap', 'maintenance')),
  "source_type" text NOT NULL,
  "source_id" uuid NOT NULL,
  "recipient_membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "message" text NOT NULL,
  "message_km" text,
  "dedupe_key" text NOT NULL,
  "notification_delivery_id" uuid REFERENCES "notification_deliveries"("id") ON DELETE SET NULL,
  "read_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_operational_alerts_dedupe_uq"
  ON "staff_operational_alerts" ("merchant_id", "dedupe_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_operational_alerts_recipient_idx"
  ON "staff_operational_alerts" ("merchant_id", "recipient_membership_id", "read_at", "created_at");
--> statement-breakpoint

-- 3. Private staff checklist evidence storage & legacy revocation tracking
CREATE TABLE IF NOT EXISTS "staff_private_media_files" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "asset_id" uuid NOT NULL REFERENCES "media_assets"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "storage_mode" text NOT NULL DEFAULT 'db_private' CHECK ("storage_mode" IN ('db_private', 'supabase_private', 'legacy_public_revoked')),
  "private_object_key" text,
  "mime_type" text NOT NULL DEFAULT 'image/webp',
  "byte_size" integer NOT NULL DEFAULT 0,
  "content_base64" text,
  "legacy_public_url" text,
  "public_access_revoked" boolean NOT NULL DEFAULT true,
  "revoked_at" timestamptz,
  "migrated_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_private_media_files_asset_uq"
  ON "staff_private_media_files" ("asset_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_private_media_files_branch_idx"
  ON "staff_private_media_files" ("merchant_id", "branch_id", "created_at");
--> statement-breakpoint

-- 4. Shared kiosk short staff codes
ALTER TABLE "staff_kiosk_credentials"
  ADD COLUMN IF NOT EXISTS "staff_short_code" text;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_kiosk_creds_short_code_uq"
  ON "staff_kiosk_credentials" ("merchant_id", "staff_short_code")
  WHERE "staff_short_code" IS NOT NULL;
--> statement-breakpoint

-- 5. Enable RLS and tenant_isolation_policy on all new Domain 6 tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'staff_timesheet_exports',
      'staff_timesheet_export_items',
      'checklist_run_reviews',
      'staff_operational_alerts',
      'staff_private_media_files'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (NULLIF(current_setting(''app.current_merchant_id'', true), '''') IS NULL OR merchant_id = NULLIF(current_setting(''app.current_merchant_id'', true), '''')::uuid) WITH CHECK (NULLIF(current_setting(''app.current_merchant_id'', true), '''') IS NULL OR merchant_id = NULLIF(current_setting(''app.current_merchant_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;
--> statement-breakpoint

-- 6. Data-preserving legacy backfill:
-- 6a) Assign single-match staff_time_entries to timesheets and flag multi-period ambiguities
WITH entry_matches AS (
  SELECT
    te.id AS entry_id,
    array_agg(ts.id ORDER BY ts.created_at ASC, ts.id ASC) AS matched_ts_ids
  FROM "staff_time_entries" te
  JOIN "staff_timesheets" ts
    ON ts.merchant_id = te.merchant_id
   AND ts.branch_id = te.branch_id
   AND ts.membership_id = te.membership_id
   AND te.local_shift_date >= ts.period_start
   AND te.local_shift_date <= ts.period_end
  WHERE te.assigned_timesheet_id IS NULL
  GROUP BY te.id
)
UPDATE "staff_time_entries" te
SET
  "assigned_timesheet_id" = CASE WHEN array_length(em.matched_ts_ids, 1) = 1 THEN em.matched_ts_ids[1] ELSE NULL END,
  "legacy_overlap_flagged" = (array_length(em.matched_ts_ids, 1) > 1),
  "legacy_overlap_note" = CASE
    WHEN array_length(em.matched_ts_ids, 1) > 1
    THEN 'Pre-0019 legacy attendance entry spans multiple overlapping timesheet periods; manual payroll review required.'
    ELSE te.legacy_overlap_note
  END
FROM entry_matches em
WHERE te.id = em.entry_id;
--> statement-breakpoint

WITH ambiguous_ts AS (
  SELECT DISTINCT ts.id AS timesheet_id
  FROM "staff_timesheets" ts
  JOIN "staff_time_entries" te
    ON te.merchant_id = ts.merchant_id
   AND te.branch_id = ts.branch_id
   AND te.membership_id = ts.membership_id
   AND te.local_shift_date >= ts.period_start
   AND te.local_shift_date <= ts.period_end
   AND te.legacy_overlap_flagged = true
)
UPDATE "staff_timesheets" ts
SET
  "overlap_review_status" = 'ambiguous_overlap_review_required',
  "overlap_review_note" = COALESCE(
    ts.overlap_review_note,
    'Contains legacy attendance or tip overlap across adjacent timesheet periods; review before payout export.'
  )
FROM ambiguous_ts a
WHERE ts.id = a.timesheet_id;
--> statement-breakpoint

-- 6b) Backfill existing checklist evidence into private media metadata without deleting rows;
--     preserve inline data URLs inside private storage and mark legacy public URLs for bucket revocation.
INSERT INTO "staff_private_media_files" (
  "merchant_id",
  "asset_id",
  "branch_id",
  "storage_mode",
  "mime_type",
  "byte_size",
  "content_base64",
  "legacy_public_url",
  "public_access_revoked",
  "revoked_at",
  "migrated_at"
)
SELECT DISTINCT ON (ma.id)
  ma.merchant_id,
  ma.id,
  cr.branch_id,
  CASE
    WHEN ma.original_url LIKE 'data:%' THEN 'db_private'
    ELSE 'legacy_public_revoked'
  END,
  COALESCE(ma.mime_type, 'image/webp'),
  COALESCE(ma.byte_size, 0),
  CASE
    WHEN ma.original_url LIKE 'data:%' THEN ma.original_url
    ELSE NULL
  END,
  CASE
    WHEN ma.original_url LIKE 'data:%' THEN NULL
    ELSE ma.original_url
  END,
  CASE
    WHEN ma.original_url LIKE 'data:%' THEN true
    ELSE false
  END,
  CASE
    WHEN ma.original_url LIKE 'data:%' THEN now()
    ELSE NULL
  END,
  now()
FROM "media_assets" ma
LEFT JOIN "checklist_run_items" cri ON cri.evidence_media_asset_id = ma.id
LEFT JOIN "checklist_runs" cr ON cr.id = cri.run_id
WHERE ma.folder = 'checklists' OR cri.evidence_media_asset_id IS NOT NULL
ON CONFLICT ("asset_id") DO NOTHING;
--> statement-breakpoint

UPDATE "checklist_run_items" cri
SET "evidence_url" = '/api/staff/ops/checklists/evidence/' || cri.evidence_media_asset_id::text
WHERE cri.evidence_media_asset_id IS NOT NULL
  AND (cri.evidence_url IS NULL OR cri.evidence_url NOT LIKE '/api/staff/ops/checklists/evidence/%');
