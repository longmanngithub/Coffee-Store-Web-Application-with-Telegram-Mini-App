-- Additive migration extending notification_deliveries into a durable PostgreSQL job outbox
-- and adding scheduler run tracking for diagnostics without dropping or modifying existing rows.

CREATE SEQUENCE IF NOT EXISTS notification_event_seq START WITH 1 INCREMENT BY 1;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS telegram_receipt_sequence integer NOT NULL DEFAULT 0;

ALTER TABLE notification_deliveries
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS job_kind text NOT NULL DEFAULT 'tracked_notification',
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'transactional',
  ADD COLUMN IF NOT EXISTS event_sequence integer,
  ADD COLUMN IF NOT EXISTS target_status text,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS available_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS locked_at timestamptz,
  ADD COLUMN IF NOT EXISTS locked_by text,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS provider_status text,
  ADD COLUMN IF NOT EXISTS failed_permanently_at timestamptz,
  ADD COLUMN IF NOT EXISTS superseded_by_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS notification_deliveries_dedupe_key_uq
  ON notification_deliveries (dedupe_key);

CREATE INDEX IF NOT EXISTS notification_deliveries_claimable_idx
  ON notification_deliveries (available_at, created_at)
  WHERE status IN ('pending', 'processing');

CREATE INDEX IF NOT EXISTS notification_deliveries_status_created_idx
  ON notification_deliveries (status, created_at);

CREATE INDEX IF NOT EXISTS notification_deliveries_order_channel_idx
  ON notification_deliveries (order_id, channel, created_at)
  WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS scheduler_runs (
  job_name text PRIMARY KEY,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_status text NOT NULL DEFAULT 'never_run',
  last_duration_ms integer,
  last_processed_count integer NOT NULL DEFAULT 0,
  last_error_code text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE scheduler_runs ENABLE ROW LEVEL SECURITY;
