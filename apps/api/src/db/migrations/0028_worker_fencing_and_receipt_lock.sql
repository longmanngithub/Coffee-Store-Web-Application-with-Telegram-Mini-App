-- Additive migration for worker fencing tokens and cross-process Telegram receipt coordination locks.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS telegram_receipt_lock_token text,
  ADD COLUMN IF NOT EXISTS telegram_receipt_lock_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS telegram_receipt_ambiguous_at timestamptz;

ALTER TABLE notification_deliveries
  ADD COLUMN IF NOT EXISTS claim_token text;
