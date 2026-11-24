-- Domain 7: Reporting & Intelligence additive read-optimization indexes
-- Non-destructive index additions only; preserves all existing tables and data.

CREATE INDEX IF NOT EXISTS orders_merchant_branch_created_idx
  ON orders (merchant_id, pickup_location_id, created_at);

CREATE INDEX IF NOT EXISTS order_refunds_merchant_status_completed_idx
  ON order_refunds (merchant_id, status, completed_at);

CREATE INDEX IF NOT EXISTS inventory_movements_merchant_branch_created_idx
  ON inventory_movements (merchant_id, branch_id, created_at);

CREATE INDEX IF NOT EXISTS inventory_waste_merchant_branch_created_idx
  ON inventory_waste_records (merchant_id, branch_id, created_at);

CREATE INDEX IF NOT EXISTS checklist_runs_merchant_branch_date_idx
  ON checklist_runs (merchant_id, branch_id, local_run_date);

CREATE INDEX IF NOT EXISTS pass_redemptions_merchant_branch_reserved_idx
  ON pass_redemptions (merchant_id, branch_id, reserved_at);

CREATE INDEX IF NOT EXISTS loyalty_ledger_merchant_branch_created_idx
  ON loyalty_ledger_entries (merchant_id, branch_id, created_at);
