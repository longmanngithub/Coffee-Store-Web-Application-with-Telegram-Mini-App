-- Additive migration 0021: Domain 6 Dedicated Private Evidence Bucket & Shared-Reference Review Tracking
-- Preserves existing catalog media, db_private bytes, and pre-0021 evidence written to public catalog bucket
-- so operators can migrate them safely into genuine private storage (db_private or dedicated private bucket).

ALTER TABLE "staff_private_media_files"
  ADD COLUMN IF NOT EXISTS "private_bucket" text,
  ADD COLUMN IF NOT EXISTS "shared_references_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint

ALTER TABLE "staff_private_media_files"
  DROP CONSTRAINT IF EXISTS "staff_private_media_migration_step_check";
--> statement-breakpoint

ALTER TABLE "staff_private_media_files"
  ADD CONSTRAINT "staff_private_media_migration_step_check"
  CHECK ("migration_step" IN (
    'pending',
    'copied_to_private',
    'verified_private_read',
    'reference_updated',
    'public_revocation_verified',
    'shared_reference_review_required',
    'complete',
    'failed',
    'branch_review_required'
  ));
--> statement-breakpoint

-- Any pre-0021 object uploaded with storage_mode = 'supabase_private' without a dedicated private_bucket
-- was stored inside the public catalog bucket (SUPABASE_STORAGE_BUCKET). Mark those unrevoked and pending
-- migration so operators can move them to db_private or SUPABASE_PRIVATE_EVIDENCE_BUCKET and revoke the old object.
UPDATE "staff_private_media_files"
SET
  "public_access_revoked" = false,
  "revoked_at" = NULL,
  "revocation_verified_at" = NULL,
  "migration_step" = CASE
    WHEN "branch_ownership_status" = 'verified' AND "branch_id" IS NOT NULL THEN 'pending'
    ELSE 'branch_review_required'
  END
WHERE "storage_mode" = 'supabase_private'
  AND "private_bucket" IS NULL
  AND "private_object_key" IS NOT NULL;
