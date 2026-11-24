-- Domain 6 — Staff & Daily Operations (Kampot Coffee)
-- 100% additive; preserves migrations 0000–0017 and all historical staff, order, payment, inventory, loyalty, and equipment records.

ALTER TABLE "branch_equipment_status"
  ADD COLUMN IF NOT EXISTS "asset_tag" text,
  ADD COLUMN IF NOT EXISTS "serial_number" text,
  ADD COLUMN IF NOT EXISTS "model_name" text,
  ADD COLUMN IF NOT EXISTS "maintenance_restriction_active" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "maintenance_restriction_reason" text,
  ADD COLUMN IF NOT EXISTS "active_maintenance_ticket_id" uuid,
  ADD COLUMN IF NOT EXISTS "maintenance_restricted_by_user_id" text,
  ADD COLUMN IF NOT EXISTS "maintenance_restricted_at" timestamptz;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_ops_policy_configs" (
  "merchant_id" uuid PRIMARY KEY REFERENCES "merchants"("id") ON DELETE CASCADE,
  "policy_approval_status" text NOT NULL DEFAULT 'configured_staging_pending_approval'
    CHECK ("policy_approval_status" IN ('configured_staging_pending_approval', 'approved_live')),
  "branch_timezone" text NOT NULL DEFAULT 'Asia/Phnom_Penh',
  "late_grace_minutes" integer NOT NULL DEFAULT 10,
  "paid_break_threshold_minutes" integer NOT NULL DEFAULT 15,
  "deduct_unpaid_break_minutes" boolean NOT NULL DEFAULT true,
  "expected_break_minutes_per_shift" integer NOT NULL DEFAULT 30,
  "daily_overtime_threshold_minutes" integer NOT NULL DEFAULT 480,
  "weekly_overtime_threshold_minutes" integer NOT NULL DEFAULT 2880,
  "missed_punch_alert_after_minutes" integer NOT NULL DEFAULT 60,
  "duplicate_punch_window_seconds" integer NOT NULL DEFAULT 60,
  "default_tip_allocation_method" text NOT NULL DEFAULT 'hours_worked'
    CHECK ("default_tip_allocation_method" IN ('hours_worked', 'equal_split', 'individual')),
  "tip_eligible_role_keys_json" jsonb NOT NULL DEFAULT '["barista","cashier"]'::jsonb,
  "service_charge_included_in_tips" boolean NOT NULL DEFAULT false
    CHECK ("service_charge_included_in_tips" = false),
  "cert_expiry_warning_days" integer NOT NULL DEFAULT 30,
  "mandatory_training_grace_days" integer NOT NULL DEFAULT 14,
  "updated_by_user_id" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_shifts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "station_code" text,
  "title" text NOT NULL,
  "local_shift_date" text NOT NULL,
  "end_local_shift_date" text NOT NULL,
  "is_overnight" boolean NOT NULL DEFAULT false,
  "starts_at" timestamptz NOT NULL,
  "ends_at" timestamptz NOT NULL,
  "expected_break_minutes" integer NOT NULL DEFAULT 30,
  "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'published', 'completed', 'canceled')),
  "notes" text,
  "published_at" timestamptz,
  "published_by_user_id" text,
  "created_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "staff_shifts_end_after_start" CHECK ("ends_at" > "starts_at")
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_shifts_branch_start_idx"
  ON "staff_shifts" ("merchant_id", "branch_id", "starts_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_shifts_member_start_idx"
  ON "staff_shifts" ("merchant_id", "membership_id", "starts_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_leave_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "leave_type" text NOT NULL CHECK ("leave_type" IN ('annual', 'sick', 'unpaid', 'emergency', 'other')),
  "start_date" text NOT NULL,
  "end_date" text NOT NULL,
  "reason" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'rejected', 'canceled')),
  "reviewed_by_user_id" text,
  "reviewed_at" timestamptz,
  "review_note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_leave_requests_branch_idx"
  ON "staff_leave_requests" ("merchant_id", "branch_id", "status", "start_date");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_leave_requests_member_idx"
  ON "staff_leave_requests" ("merchant_id", "membership_id", "start_date");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_shift_swap_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "shift_id" uuid NOT NULL REFERENCES "staff_shifts"("id") ON DELETE CASCADE,
  "requester_membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "target_membership_id" uuid REFERENCES "merchant_memberships"("id") ON DELETE SET NULL,
  "reason" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending_manager_approval'
    CHECK ("status" IN ('pending_manager_approval', 'approved', 'rejected', 'canceled')),
  "reviewed_by_user_id" text,
  "reviewed_at" timestamptz,
  "review_note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_shift_swaps_branch_idx"
  ON "staff_shift_swap_requests" ("merchant_id", "branch_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_kiosk_terminals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "terminal_code" text NOT NULL,
  "name" text NOT NULL,
  "token_hash" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "last_used_at" timestamptz,
  "created_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_kiosk_terminals_branch_code_uq"
  ON "staff_kiosk_terminals" ("branch_id", "terminal_code");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_kiosk_terminals_token_hash_uq"
  ON "staff_kiosk_terminals" ("merchant_id", "token_hash");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_kiosk_credentials" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "pin_hash" text,
  "qr_token_hash" text,
  "failed_pin_attempts" integer NOT NULL DEFAULT 0,
  "locked_until_at" timestamptz,
  "is_active" boolean NOT NULL DEFAULT true,
  "updated_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_kiosk_creds_merchant_member_uq"
  ON "staff_kiosk_credentials" ("merchant_id", "membership_id");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_kiosk_creds_qr_hash_uq"
  ON "staff_kiosk_credentials" ("merchant_id", "qr_token_hash")
  WHERE "qr_token_hash" IS NOT NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_time_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "shift_id" uuid REFERENCES "staff_shifts"("id") ON DELETE SET NULL,
  "linked_register_session_id" uuid REFERENCES "pos_register_sessions"("id") ON DELETE SET NULL,
  "local_shift_date" text NOT NULL,
  "end_local_shift_date" text,
  "is_overnight" boolean NOT NULL DEFAULT false,
  "status" text NOT NULL DEFAULT 'clocked_in'
    CHECK ("status" IN ('clocked_in', 'on_break', 'clocked_out', 'missed_clock_out', 'corrected')),
  "clock_in_at" timestamptz NOT NULL,
  "clock_out_at" timestamptz,
  "active_break_started_at" timestamptz,
  "break_minutes" integer NOT NULL DEFAULT 0,
  "paid_break_minutes" integer NOT NULL DEFAULT 0,
  "unpaid_break_minutes" integer NOT NULL DEFAULT 0,
  "total_worked_minutes" integer NOT NULL DEFAULT 0,
  "regular_minutes" integer NOT NULL DEFAULT 0,
  "overtime_minutes" integer NOT NULL DEFAULT 0,
  "late_minutes" integer NOT NULL DEFAULT 0,
  "missed_clock_out_flag" boolean NOT NULL DEFAULT false,
  "correction_count" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_time_entries_branch_date_idx"
  ON "staff_time_entries" ("merchant_id", "branch_id", "local_shift_date", "clock_in_at");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_time_entries_member_date_idx"
  ON "staff_time_entries" ("merchant_id", "membership_id", "local_shift_date");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_time_entries_one_active_per_member_uq"
  ON "staff_time_entries" ("merchant_id", "membership_id")
  WHERE "status" IN ('clocked_in', 'on_break');
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_time_punches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "time_entry_id" uuid NOT NULL REFERENCES "staff_time_entries"("id") ON DELETE CASCADE,
  "punch_type" text NOT NULL CHECK ("punch_type" IN ('clock_in', 'break_start', 'break_end', 'clock_out')),
  "punch_source" text NOT NULL CHECK ("punch_source" IN ('staff_portal', 'branch_kiosk_pin', 'branch_kiosk_qr')),
  "kiosk_terminal_id" uuid REFERENCES "staff_kiosk_terminals"("id") ON DELETE SET NULL,
  "recorded_at" timestamptz NOT NULL,
  "idempotency_key" text NOT NULL,
  "is_immutable_original" boolean NOT NULL DEFAULT true,
  "note" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_time_punches_merchant_idem_uq"
  ON "staff_time_punches" ("merchant_id", "idempotency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_time_punches_entry_idx"
  ON "staff_time_punches" ("time_entry_id", "recorded_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_time_entry_corrections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "time_entry_id" uuid NOT NULL REFERENCES "staff_time_entries"("id") ON DELETE CASCADE,
  "corrected_by_user_id" text NOT NULL,
  "corrected_by_name" text,
  "reason" text NOT NULL,
  "previous_state_json" jsonb NOT NULL,
  "new_state_json" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_time_corrections_entry_idx"
  ON "staff_time_entry_corrections" ("time_entry_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_timesheets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "period_start" text NOT NULL,
  "period_end" text NOT NULL,
  "status" text NOT NULL DEFAULT 'draft'
    CHECK ("status" IN ('draft', 'approved', 'exported', 'needs_reapproval')),
  "regular_minutes" integer NOT NULL DEFAULT 0,
  "overtime_minutes" integer NOT NULL DEFAULT 0,
  "paid_break_minutes" integer NOT NULL DEFAULT 0,
  "unpaid_break_minutes" integer NOT NULL DEFAULT 0,
  "late_minutes" integer NOT NULL DEFAULT 0,
  "shift_count" integer NOT NULL DEFAULT 0,
  "missed_punch_count" integer NOT NULL DEFAULT 0,
  "correction_count" integer NOT NULL DEFAULT 0,
  "linked_register_sessions_count" integer NOT NULL DEFAULT 0,
  "register_discrepancy_count" integer NOT NULL DEFAULT 0,
  "approved_tip_cents" integer NOT NULL DEFAULT 0,
  "revision_number" integer NOT NULL DEFAULT 1,
  "approved_by_user_id" text,
  "approved_at" timestamptz,
  "exported_at" timestamptz,
  "note" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_timesheets_period_member_uq"
  ON "staff_timesheets" ("merchant_id", "branch_id", "membership_id", "period_start", "period_end");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_timesheets_branch_period_idx"
  ON "staff_timesheets" ("merchant_id", "branch_id", "period_start");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tip_pools" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "period_start" text NOT NULL,
  "period_end" text NOT NULL,
  "allocation_method" text NOT NULL DEFAULT 'hours_worked'
    CHECK ("allocation_method" IN ('hours_worked', 'equal_split', 'individual')),
  "status" text NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'approved', 'voided')),
  "gross_verified_tip_cents" integer NOT NULL DEFAULT 0,
  "excluded_sandbox_tip_cents" integer NOT NULL DEFAULT 0,
  "excluded_service_charge_cents" integer NOT NULL DEFAULT 0,
  "net_distributable_tip_cents" integer NOT NULL DEFAULT 0,
  "source_order_count" integer NOT NULL DEFAULT 0,
  "payout_status" text NOT NULL DEFAULT 'external_payroll_export_only'
    CHECK ("payout_status" = 'external_payroll_export_only'),
  "note" text,
  "created_by_user_id" text,
  "approved_by_user_id" text,
  "approved_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tip_pools_branch_period_idx"
  ON "tip_pools" ("merchant_id", "branch_id", "period_start");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tip_pool_source_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "pool_id" uuid NOT NULL REFERENCES "tip_pools"("id") ON DELETE CASCADE,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
  "order_number" text NOT NULL,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "payment_method" text NOT NULL,
  "tip_cents" integer NOT NULL DEFAULT 0,
  "service_charge_cents_excluded" integer NOT NULL DEFAULT 0,
  "total_cents" integer NOT NULL DEFAULT 0,
  "verified_at" timestamptz,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "tip_pool_source_orders_active_order_uq"
  ON "tip_pool_source_orders" ("merchant_id", "order_id")
  WHERE "is_active" = true;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tip_pool_source_orders_pool_idx"
  ON "tip_pool_source_orders" ("pool_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tip_pool_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "pool_id" uuid NOT NULL REFERENCES "tip_pools"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "staff_name_snapshot" text NOT NULL DEFAULT '',
  "role_key_snapshot" text NOT NULL,
  "eligible_worked_minutes" integer NOT NULL DEFAULT 0,
  "share_bps" integer NOT NULL DEFAULT 0,
  "base_allocated_cents" integer NOT NULL DEFAULT 0,
  "adjustment_cents" integer NOT NULL DEFAULT 0,
  "final_allocated_cents" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "tip_pool_allocations_pool_member_uq"
  ON "tip_pool_allocations" ("pool_id", "membership_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tip_pool_allocations_member_idx"
  ON "tip_pool_allocations" ("merchant_id", "membership_id");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "tip_adjustments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "pool_id" uuid NOT NULL REFERENCES "tip_pools"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "staff_name_snapshot" text NOT NULL,
  "delta_cents" integer NOT NULL,
  "reason" text NOT NULL,
  "actor_user_id" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "tip_adjustments_pool_idx"
  ON "tip_adjustments" ("pool_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "training_modules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "code" text NOT NULL,
  "title" text NOT NULL,
  "title_km" text,
  "category" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "description_km" text,
  "is_mandatory" boolean NOT NULL DEFAULT false,
  "validity_days" integer,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "training_modules_merchant_code_uq"
  ON "training_modules" ("merchant_id", "code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_training_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "module_id" uuid NOT NULL REFERENCES "training_modules"("id") ON DELETE RESTRICT,
  "status" text NOT NULL DEFAULT 'assigned'
    CHECK ("status" IN ('assigned', 'in_progress', 'completed', 'expired', 'waived')),
  "assigned_by_user_id" text,
  "assigned_at" timestamptz NOT NULL DEFAULT now(),
  "due_at" timestamptz,
  "completed_at" timestamptz,
  "certified_at" timestamptz,
  "expires_at" timestamptz,
  "verified_by_user_id" text,
  "note" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_training_assignments_member_idx"
  ON "staff_training_assignments" ("merchant_id", "membership_id", "status");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_training_assignments_expiry_idx"
  ON "staff_training_assignments" ("merchant_id", "expires_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_skills" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "skill_code" text NOT NULL,
  "skill_name" text NOT NULL,
  "proficiency" text NOT NULL DEFAULT 'trainee'
    CHECK ("proficiency" IN ('trainee', 'competent', 'proficient', 'trainer_certified')),
  "certified_at" timestamptz,
  "expires_at" timestamptz,
  "assessed_by_user_id" text,
  "note" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "staff_skills_merchant_member_code_uq"
  ON "staff_skills" ("merchant_id", "membership_id", "skill_code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_goals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "description" text,
  "target_date" text,
  "status" text NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'achieved', 'archived')),
  "progress_notes" text,
  "created_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_goals_member_idx"
  ON "staff_goals" ("merchant_id", "membership_id", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "staff_performance_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "membership_id" uuid NOT NULL REFERENCES "merchant_memberships"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "review_type" text NOT NULL,
  "visibility" text NOT NULL DEFAULT 'manager_only_confidential'
    CHECK ("visibility" IN ('shared_with_staff', 'manager_only_confidential')),
  "period_start" text,
  "period_end" text,
  "summary" text NOT NULL,
  "strengths" text,
  "coaching_notes" text,
  "operational_context_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "author_user_id" text NOT NULL,
  "acknowledged_by_staff_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "staff_performance_reviews_member_idx"
  ON "staff_performance_reviews" ("merchant_id", "membership_id", "created_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "checklist_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE SET NULL,
  "code" text NOT NULL,
  "title" text NOT NULL,
  "title_km" text,
  "checklist_type" text NOT NULL,
  "recurrence_rule" text NOT NULL DEFAULT 'daily_open',
  "due_time_local" text NOT NULL DEFAULT '07:30',
  "requires_acknowledgment" boolean NOT NULL DEFAULT true,
  "requires_manager_review" boolean NOT NULL DEFAULT true,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "checklist_templates_merchant_code_uq"
  ON "checklist_templates" ("merchant_id", "code");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "checklist_template_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "template_id" uuid NOT NULL REFERENCES "checklist_templates"("id") ON DELETE CASCADE,
  "version_number" integer NOT NULL,
  "sop_body_en" text NOT NULL,
  "sop_body_km" text,
  "items_json" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "published_by_user_id" text,
  "published_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "checklist_template_versions_tpl_ver_uq"
  ON "checklist_template_versions" ("template_id", "version_number");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "checklist_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "template_id" uuid NOT NULL REFERENCES "checklist_templates"("id") ON DELETE RESTRICT,
  "template_version_id" uuid NOT NULL REFERENCES "checklist_template_versions"("id") ON DELETE RESTRICT,
  "template_version_number" integer NOT NULL,
  "sop_body_en_snapshot" text NOT NULL,
  "sop_body_km_snapshot" text,
  "shift_id" uuid REFERENCES "staff_shifts"("id") ON DELETE SET NULL,
  "assigned_membership_id" uuid REFERENCES "merchant_memberships"("id") ON DELETE SET NULL,
  "local_run_date" text NOT NULL,
  "due_at" timestamptz NOT NULL,
  "status" text NOT NULL DEFAULT 'pending'
    CHECK ("status" IN ('pending', 'acknowledged', 'in_progress', 'completed', 'missed', 'reviewed_approved', 'reviewed_flagged')),
  "acknowledged_by_user_id" text,
  "acknowledged_at" timestamptz,
  "completed_by_user_id" text,
  "completed_at" timestamptz,
  "reviewed_by_user_id" text,
  "reviewed_at" timestamptz,
  "review_note" text,
  "missed_alert_sent_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "checklist_runs_branch_date_idx"
  ON "checklist_runs" ("merchant_id", "branch_id", "local_run_date", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "checklist_run_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL REFERENCES "checklist_runs"("id") ON DELETE CASCADE,
  "item_key" text NOT NULL,
  "label_snapshot" text NOT NULL,
  "label_km_snapshot" text,
  "requires_evidence" boolean NOT NULL DEFAULT false,
  "is_completed" boolean NOT NULL DEFAULT false,
  "completed_by_user_id" text,
  "completed_at" timestamptz,
  "evidence_media_asset_id" uuid REFERENCES "media_assets"("id") ON DELETE SET NULL,
  "evidence_url" text,
  "note" text,
  "sort_order" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "checklist_run_items_run_key_uq"
  ON "checklist_run_items" ("run_id", "item_key");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "equipment_maintenance_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "equipment_code" text NOT NULL,
  "equipment_name" text NOT NULL,
  "task_type" text NOT NULL,
  "title" text NOT NULL,
  "interval_days" integer NOT NULL DEFAULT 7,
  "last_completed_at" timestamptz,
  "next_due_at" timestamptz NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "instructions" text,
  "created_by_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "equipment_pm_schedules_branch_idx"
  ON "equipment_maintenance_schedules" ("merchant_id", "branch_id", "equipment_code", "next_due_at");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "equipment_repair_tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "ticket_number" text NOT NULL,
  "equipment_code" text NOT NULL,
  "equipment_name" text NOT NULL,
  "priority" text NOT NULL DEFAULT 'high',
  "status" text NOT NULL DEFAULT 'open'
    CHECK ("status" IN ('open', 'in_progress', 'awaiting_parts', 'resolved', 'closed')),
  "takes_equipment_out_of_service" boolean NOT NULL DEFAULT true,
  "issue_summary" text NOT NULL,
  "technician_name" text,
  "technician_notes" text,
  "parts_cost_cents" integer NOT NULL DEFAULT 0,
  "labor_cost_cents" integer NOT NULL DEFAULT 0,
  "total_service_cost_cents" integer NOT NULL DEFAULT 0,
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "reported_by_user_id" text,
  "closed_by_user_id" text,
  "closed_at" timestamptz,
  "resolution_summary" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "equipment_repair_tickets_merchant_num_uq"
  ON "equipment_repair_tickets" ("merchant_id", "ticket_number");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "equipment_repair_tickets_branch_eq_idx"
  ON "equipment_repair_tickets" ("merchant_id", "branch_id", "equipment_code", "status");
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "equipment_inspection_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "branch_id" uuid NOT NULL REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "equipment_code" text NOT NULL,
  "equipment_name" text NOT NULL,
  "schedule_id" uuid REFERENCES "equipment_maintenance_schedules"("id") ON DELETE SET NULL,
  "ticket_id" uuid REFERENCES "equipment_repair_tickets"("id") ON DELETE SET NULL,
  "outcome" text NOT NULL CHECK ("outcome" IN ('pass', 'conditional_pass', 'fail_out_of_service')),
  "checklist_summary" text NOT NULL,
  "technician_notes" text,
  "service_cost_cents" integer NOT NULL DEFAULT 0,
  "inspected_by_user_id" text,
  "inspected_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "equipment_inspection_logs_branch_idx"
  ON "equipment_inspection_logs" ("merchant_id", "branch_id", "equipment_code", "inspected_at");
--> statement-breakpoint

-- Enable RLS and tenant_isolation_policy across all 22 Domain 6 tables
DO $$
DECLARE
  tbl text;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'staff_ops_policy_configs',
      'staff_shifts',
      'staff_leave_requests',
      'staff_shift_swap_requests',
      'staff_kiosk_terminals',
      'staff_kiosk_credentials',
      'staff_time_entries',
      'staff_time_punches',
      'staff_time_entry_corrections',
      'staff_timesheets',
      'tip_pools',
      'tip_pool_source_orders',
      'tip_pool_allocations',
      'tip_adjustments',
      'training_modules',
      'staff_training_assignments',
      'staff_skills',
      'staff_goals',
      'staff_performance_reviews',
      'checklist_templates',
      'checklist_template_versions',
      'checklist_runs',
      'checklist_run_items',
      'equipment_maintenance_schedules',
      'equipment_repair_tickets',
      'equipment_inspection_logs'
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

-- Safely append Domain 6 permissions to existing Kampot Coffee system roles without mutating custom roles
UPDATE "merchant_roles"
SET "permissions_json" = (
  SELECT jsonb_agg(DISTINCT elem)
  FROM jsonb_array_elements(
    "permissions_json" ||
    CASE "role_key"
      WHEN 'merchant_owner' THEN '["ops.self.access","ops.schedules.manage","ops.payroll.manage","ops.training.manage","ops.checklists.manage","ops.maintenance.manage"]'::jsonb
      WHEN 'branch_manager' THEN '["ops.self.access","ops.schedules.manage","ops.payroll.manage","ops.training.manage","ops.checklists.manage","ops.maintenance.manage"]'::jsonb
      WHEN 'accountant' THEN '["ops.self.access","ops.payroll.manage"]'::jsonb
      WHEN 'cashier' THEN '["ops.self.access"]'::jsonb
      WHEN 'barista' THEN '["ops.self.access"]'::jsonb
      ELSE '[]'::jsonb
    END
  ) AS elem
)
WHERE "merchant_id" = '00000000-0000-4000-8000-000000000001'
  AND "is_system" = true
  AND "role_key" IN ('merchant_owner', 'branch_manager', 'accountant', 'cashier', 'barista');
