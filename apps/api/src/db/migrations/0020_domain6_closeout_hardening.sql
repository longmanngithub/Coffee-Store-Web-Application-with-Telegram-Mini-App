-- Additive migration 0020: Domain 6 Closeout Hardening
-- 1. Atomic per-(timesheet, revision) initial/repeat/preview payroll export tracking & correction chain
-- 2. Legacy tip_pool_allocations single-period backfill & disputed overlap detection
-- 3. Checklist private evidence branch ownership classification & retry-safe step tracking

-- 1. Export batch & item revision-level tracking
ALTER TABLE "staff_timesheet_exports"
  ADD COLUMN IF NOT EXISTS "batch_composition" text NOT NULL DEFAULT 'initial',
  ADD COLUMN IF NOT EXISTS "initial_export_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "repeat_export_count" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "preview_count" integer NOT NULL DEFAULT 0;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_timesheet_exports_composition_check'
  ) THEN
    ALTER TABLE "staff_timesheet_exports"
      ADD CONSTRAINT "staff_timesheet_exports_composition_check"
      CHECK ("batch_composition" IN ('initial', 'repeat', 'mixed', 'preview'));
  END IF;
END $$;
--> statement-breakpoint

ALTER TABLE "staff_timesheet_export_items"
  ADD COLUMN IF NOT EXISTS "export_kind" text NOT NULL DEFAULT 'payout_initial',
  ADD COLUMN IF NOT EXISTS "is_repeat_export" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "prior_export_id" uuid,
  ADD COLUMN IF NOT EXISTS "replaces_revision_number" integer,
  ADD COLUMN IF NOT EXISTS "replaced_export_id" uuid;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_timesheet_export_items_kind_check'
  ) THEN
    ALTER TABLE "staff_timesheet_export_items"
      ADD CONSTRAINT "staff_timesheet_export_items_kind_check"
      CHECK ("export_kind" IN ('payout_initial', 'payout_repeat', 'preview_draft'));
  END IF;
END $$;
--> statement-breakpoint

-- Reclassify any pre-0020 export items cleanly before creating the partial unique index
WITH ranked_items AS (
  SELECT
    i.id,
    i.export_id,
    i.timesheet_id,
    i.revision_number,
    i.status_snapshot,
    e.include_unapproved,
    ROW_NUMBER() OVER (
      PARTITION BY i.timesheet_id, i.revision_number
      ORDER BY
        CASE WHEN i.status_snapshot IN ('approved', 'exported') THEN 0 ELSE 1 END,
        i.created_at ASC,
        i.id ASC
    ) AS payout_rn,
    FIRST_VALUE(i.export_id) OVER (
      PARTITION BY i.timesheet_id, i.revision_number
      ORDER BY
        CASE WHEN i.status_snapshot IN ('approved', 'exported') THEN 0 ELSE 1 END,
        i.created_at ASC,
        i.id ASC
    ) AS first_export_id
  FROM "staff_timesheet_export_items" i
  JOIN "staff_timesheet_exports" e ON e.id = i.export_id
)
UPDATE "staff_timesheet_export_items" i
SET
  "export_kind" = CASE
    WHEN r.status_snapshot NOT IN ('approved', 'exported') THEN 'preview_draft'
    WHEN r.payout_rn = 1 THEN 'payout_initial'
    ELSE 'payout_repeat'
  END,
  "is_repeat_export" = (r.status_snapshot IN ('approved', 'exported') AND r.payout_rn > 1),
  "prior_export_id" = CASE
    WHEN r.status_snapshot IN ('approved', 'exported') AND r.payout_rn > 1 THEN r.first_export_id
    ELSE NULL
  END
FROM ranked_items r
WHERE i.id = r.id;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_timesheet_export_items_payout_initial_uq"
  ON "staff_timesheet_export_items" ("timesheet_id", "revision_number")
  WHERE "export_kind" = 'payout_initial';
--> statement-breakpoint

WITH batch_counts AS (
  SELECT
    i.export_id,
    COUNT(*) FILTER (WHERE i.export_kind = 'payout_initial')::int AS init_cnt,
    COUNT(*) FILTER (WHERE i.export_kind = 'payout_repeat')::int AS rep_cnt,
    COUNT(*) FILTER (WHERE i.export_kind = 'preview_draft')::int AS prev_cnt
  FROM "staff_timesheet_export_items" i
  GROUP BY i.export_id
)
UPDATE "staff_timesheet_exports" e
SET
  "initial_export_count" = bc.init_cnt,
  "repeat_export_count" = bc.rep_cnt,
  "preview_count" = bc.prev_cnt,
  "batch_composition" = CASE
    WHEN bc.init_cnt > 0 AND bc.rep_cnt > 0 THEN 'mixed'
    WHEN bc.rep_cnt > 0 AND bc.init_cnt = 0 THEN 'repeat'
    WHEN bc.prev_cnt > 0 AND bc.init_cnt = 0 AND bc.rep_cnt = 0 THEN 'preview'
    ELSE 'initial'
  END
FROM batch_counts bc
WHERE e.id = bc.export_id;
--> statement-breakpoint

-- 2. Legacy backfill for unassigned tip_pool_allocations and timesheet overlap/tip recomputation
WITH alloc_candidates AS (
  SELECT
    tpa.id AS alloc_id,
    tp.period_start AS pool_start,
    tp.period_end AS pool_end,
    array_agg(ts.id ORDER BY ts.created_at ASC, ts.id ASC) AS all_ts_ids,
    array_agg(ts.id ORDER BY ts.created_at ASC, ts.id ASC) FILTER (
      WHERE ts.period_start = tp.period_start AND ts.period_end = tp.period_end
    ) AS exact_ts_ids,
    array_agg(ts.id ORDER BY ts.created_at ASC, ts.id ASC) FILTER (
      WHERE tp.period_start >= ts.period_start AND tp.period_end <= ts.period_end
    ) AS contained_ts_ids
  FROM "tip_pool_allocations" tpa
  JOIN "tip_pools" tp ON tp.id = tpa.pool_id
  JOIN "staff_timesheets" ts
    ON ts.merchant_id = tpa.merchant_id
   AND ts.branch_id = tp.branch_id
   AND ts.membership_id = tpa.membership_id
   AND ts.period_start <= tp.period_end
   AND ts.period_end >= tp.period_start
  WHERE tp.status = 'approved'
    AND tpa.assigned_timesheet_id IS NULL
  GROUP BY tpa.id, tp.period_start, tp.period_end
)
UPDATE "tip_pool_allocations" tpa
SET
  "assigned_timesheet_id" = CASE
    WHEN COALESCE(array_length(ac.exact_ts_ids, 1), 0) = 1 THEN ac.exact_ts_ids[1]
    WHEN COALESCE(array_length(ac.all_ts_ids, 1), 0) = 1
      AND COALESCE(array_length(ac.contained_ts_ids, 1), 0) = 1 THEN ac.contained_ts_ids[1]
    ELSE NULL
  END,
  "overlap_review_flagged" = CASE
    WHEN COALESCE(array_length(ac.exact_ts_ids, 1), 0) = 1 THEN false
    WHEN COALESCE(array_length(ac.all_ts_ids, 1), 0) = 1
      AND COALESCE(array_length(ac.contained_ts_ids, 1), 0) = 1 THEN false
    ELSE true
  END,
  "overlap_review_note" = CASE
    WHEN COALESCE(array_length(ac.exact_ts_ids, 1), 0) = 1 THEN tpa.overlap_review_note
    WHEN COALESCE(array_length(ac.all_ts_ids, 1), 0) = 1
      AND COALESCE(array_length(ac.contained_ts_ids, 1), 0) = 1 THEN tpa.overlap_review_note
    ELSE 'Legacy approved tip pool (' || ac.pool_start || '..' || ac.pool_end || ') spans multiple or partial timesheet periods; manual ownership decision required.'
  END
FROM alloc_candidates ac
WHERE tpa.id = ac.alloc_id;
--> statement-breakpoint

-- Re-check unassigned attendance entries spanning multiple timesheets
WITH entry_overlaps AS (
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
  "assigned_timesheet_id" = CASE WHEN array_length(eo.matched_ts_ids, 1) = 1 THEN eo.matched_ts_ids[1] ELSE NULL END,
  "legacy_overlap_flagged" = (array_length(eo.matched_ts_ids, 1) > 1),
  "legacy_overlap_note" = CASE
    WHEN array_length(eo.matched_ts_ids, 1) > 1
    THEN COALESCE(te.legacy_overlap_note, 'Legacy attendance entry spans multiple overlapping timesheet periods; manual payroll review required.')
    ELSE te.legacy_overlap_note
  END
FROM entry_overlaps eo
WHERE te.id = eo.entry_id;
--> statement-breakpoint

-- Flag any timesheet overlapping disputed/unassigned attendance or tip allocations
WITH disputed_sheets AS (
  SELECT DISTINCT ts.id AS timesheet_id
  FROM "staff_timesheets" ts
  JOIN "staff_time_entries" te
    ON te.merchant_id = ts.merchant_id
   AND te.branch_id = ts.branch_id
   AND te.membership_id = ts.membership_id
   AND te.local_shift_date >= ts.period_start
   AND te.local_shift_date <= ts.period_end
   AND te.assigned_timesheet_id IS NULL
   AND te.legacy_overlap_flagged = true
  UNION
  SELECT DISTINCT ts.id AS timesheet_id
  FROM "staff_timesheets" ts
  JOIN "tip_pool_allocations" tpa
    ON tpa.merchant_id = ts.merchant_id
   AND tpa.membership_id = ts.membership_id
   AND tpa.assigned_timesheet_id IS NULL
   AND tpa.overlap_review_flagged = true
  JOIN "tip_pools" tp
    ON tp.id = tpa.pool_id
   AND tp.branch_id = ts.branch_id
   AND tp.status = 'approved'
   AND ts.period_start <= tp.period_end
   AND ts.period_end >= tp.period_start
)
UPDATE "staff_timesheets" ts
SET
  "overlap_review_status" = 'ambiguous_overlap_review_required',
  "overlap_review_note" = COALESCE(
    ts.overlap_review_note,
    'Contains disputed attendance or tip allocation ownership requiring explicit period assignment.'
  )
FROM disputed_sheets ds
WHERE ts.id = ds.timesheet_id;
--> statement-breakpoint

-- Recompute legacy timesheet tip totals strictly from owned approved tip_pool_allocations;
-- mark changed approved/exported sheets as needs_reapproval without touching prior export snapshots.
WITH owned_tips AS (
  SELECT
    ts.id AS timesheet_id,
    COALESCE(SUM(tpa.final_allocated_cents), 0)::int AS owned_tip_cents
  FROM "staff_timesheets" ts
  LEFT JOIN "tip_pool_allocations" tpa
    ON tpa.assigned_timesheet_id = ts.id
  LEFT JOIN "tip_pools" tp
    ON tp.id = tpa.pool_id
   AND tp.status = 'approved'
  GROUP BY ts.id
)
UPDATE "staff_timesheets" ts
SET
  "approved_tip_cents" = ot.owned_tip_cents,
  "status" = CASE
    WHEN ts.status IN ('approved', 'exported') AND ts.approved_tip_cents IS DISTINCT FROM ot.owned_tip_cents
    THEN 'needs_reapproval'
    ELSE ts.status
  END,
  "revision_number" = CASE
    WHEN ts.status IN ('approved', 'exported') AND ts.approved_tip_cents IS DISTINCT FROM ot.owned_tip_cents
    THEN ts.revision_number + 1
    ELSE ts.revision_number
  END
FROM owned_tips ot
WHERE ts.id = ot.timesheet_id
  AND ts.approved_tip_cents IS DISTINCT FROM ot.owned_tip_cents;
--> statement-breakpoint

-- 3. Private evidence branch ownership classification & retry-safe step tracking
ALTER TABLE "staff_private_media_files"
  ADD COLUMN IF NOT EXISTS "branch_ownership_status" text NOT NULL DEFAULT 'verified',
  ADD COLUMN IF NOT EXISTS "migration_step" text NOT NULL DEFAULT 'complete',
  ADD COLUMN IF NOT EXISTS "migration_error" text,
  ADD COLUMN IF NOT EXISTS "last_migration_attempt_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "private_verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "revocation_verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "candidate_branch_ids_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_private_media_branch_ownership_check'
  ) THEN
    ALTER TABLE "staff_private_media_files"
      ADD CONSTRAINT "staff_private_media_branch_ownership_check"
      CHECK ("branch_ownership_status" IN ('verified', 'missing_branch', 'ambiguous_branch'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_private_media_migration_step_check'
  ) THEN
    ALTER TABLE "staff_private_media_files"
      ADD CONSTRAINT "staff_private_media_migration_step_check"
      CHECK ("migration_step" IN (
        'pending',
        'copied_to_private',
        'verified_private_read',
        'reference_updated',
        'public_revocation_verified',
        'complete',
        'failed',
        'branch_review_required'
      ));
  END IF;
END $$;
--> statement-breakpoint

WITH asset_branches AS (
  SELECT
    p.asset_id,
    array_remove(array_agg(DISTINCT cr.branch_id), NULL) AS run_branch_ids
  FROM "staff_private_media_files" p
  LEFT JOIN "checklist_run_items" cri ON cri.evidence_media_asset_id = p.asset_id
  LEFT JOIN "checklist_runs" cr ON cr.id = cri.run_id
  GROUP BY p.asset_id
)
UPDATE "staff_private_media_files" p
SET
  "branch_id" = CASE
    WHEN COALESCE(array_length(ab.run_branch_ids, 1), 0) = 1 THEN ab.run_branch_ids[1]
    WHEN COALESCE(array_length(ab.run_branch_ids, 1), 0) > 1 THEN NULL
    ELSE p.branch_id
  END,
  "candidate_branch_ids_json" = COALESCE(to_jsonb(ab.run_branch_ids), '[]'::jsonb),
  "branch_ownership_status" = CASE
    WHEN COALESCE(array_length(ab.run_branch_ids, 1), 0) > 1 THEN 'ambiguous_branch'
    WHEN COALESCE(array_length(ab.run_branch_ids, 1), 0) = 1 THEN 'verified'
    WHEN p.branch_id IS NOT NULL THEN 'verified'
    ELSE 'missing_branch'
  END,
  "migration_step" = CASE
    WHEN COALESCE(array_length(ab.run_branch_ids, 1), 0) > 1 OR (COALESCE(array_length(ab.run_branch_ids, 1), 0) = 0 AND p.branch_id IS NULL)
      THEN 'branch_review_required'
    WHEN p.legacy_public_url IS NOT NULL AND p.public_access_revoked = false
      THEN 'pending'
    ELSE 'complete'
  END
FROM asset_branches ab
WHERE p.asset_id = ab.asset_id;
