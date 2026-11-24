-- Domain 4 Completion — Persisted FIFO Accounting Cost Layers
-- 100% additive; preserves migration 0012, historical posted movement costs, and audit history.
-- Decouples accounting FIFO cost layers from physical lot expiry and quarantine status.

CREATE TABLE IF NOT EXISTS "inventory_cost_layers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "branch_id" uuid REFERENCES "pickup_locations"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "inventory_items"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "lot_id" uuid REFERENCES "inventory_lots"("id") ON DELETE SET NULL,
  "source_movement_id" uuid REFERENCES "inventory_movements"("id") ON DELETE SET NULL,
  "source_type" text NOT NULL DEFAULT 'manual_receipt',
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "initial_quantity" double precision NOT NULL CHECK ("initial_quantity" >= 0),
  "remaining_quantity" double precision NOT NULL CHECK ("remaining_quantity" >= 0),
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "cost_status" text NOT NULL DEFAULT 'unresolved_opening_cost' CHECK ("cost_status" IN ('resolved', 'unresolved_opening_cost')),
  "ambiguous_opening_balance" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_cost_layers_source_move_uq"
  ON "inventory_cost_layers" ("source_movement_id")
  WHERE "source_movement_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_cost_layers_fifo_idx"
  ON "inventory_cost_layers" ("merchant_id", "location_id", "item_code", "received_at", "created_at", "id")
  WHERE "remaining_quantity" > 0;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "inventory_cost_layer_consumptions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "layer_id" uuid NOT NULL REFERENCES "inventory_cost_layers"("id") ON DELETE CASCADE,
  "movement_id" uuid REFERENCES "inventory_movements"("id") ON DELETE SET NULL,
  "location_id" uuid NOT NULL REFERENCES "inventory_locations"("id") ON DELETE CASCADE,
  "item_code" text NOT NULL,
  "quantity_consumed" double precision NOT NULL CHECK ("quantity_consumed" > 0),
  "unit_cost_micro_cents" integer NOT NULL DEFAULT 0,
  "total_cost_cents" integer NOT NULL DEFAULT 0,
  "idempotency_key" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "inventory_cost_layer_consumptions_idem_uq"
  ON "inventory_cost_layer_consumptions" ("merchant_id", "idempotency_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_cost_layer_consumptions_layer_idx"
  ON "inventory_cost_layer_consumptions" ("layer_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "inventory_cost_layer_consumptions_move_idx"
  ON "inventory_cost_layer_consumptions" ("movement_id");
--> statement-breakpoint

ALTER TABLE "inventory_cost_layers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

ALTER TABLE "inventory_cost_layer_consumptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Idempotent reconciliation of starting accounting layers from historical inventory_movements.
-- Preserves all historical posted movement costs and flags ambiguous/unmatched opening balances.
DO $$
DECLARE
  mv record;
  lyr record;
  rec record;
  v_rem double precision;
  v_take double precision;
  v_diff double precision;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "inventory_cost_layers") THEN
    FOR mv IN
      SELECT
        m.id,
        m.merchant_id,
        m.location_id,
        m.branch_id,
        m.item_id,
        m.item_code,
        m.lot_id,
        m.movement_type,
        m.quantity_delta,
        m.unit_cost_micro_cents,
        m.created_at,
        COALESCE(l.received_at, m.created_at) AS effective_received_at
      FROM "inventory_movements" m
      LEFT JOIN "inventory_lots" l ON l.id = m.lot_id
      ORDER BY m.created_at ASC, m.id ASC
    LOOP
      IF mv.quantity_delta > 1e-6 THEN
        INSERT INTO "inventory_cost_layers" (
          "merchant_id",
          "location_id",
          "branch_id",
          "item_id",
          "item_code",
          "lot_id",
          "source_movement_id",
          "source_type",
          "received_at",
          "initial_quantity",
          "remaining_quantity",
          "unit_cost_micro_cents",
          "cost_status",
          "ambiguous_opening_balance",
          "created_at",
          "updated_at"
        )
        VALUES (
          mv.merchant_id,
          mv.location_id,
          mv.branch_id,
          mv.item_id,
          mv.item_code,
          mv.lot_id,
          mv.id,
          mv.movement_type,
          mv.effective_received_at,
          mv.quantity_delta,
          mv.quantity_delta,
          mv.unit_cost_micro_cents,
          CASE
            WHEN mv.movement_type = 'opening_balance_reconciliation' OR mv.unit_cost_micro_cents <= 0
              THEN 'unresolved_opening_cost'
            ELSE 'resolved'
          END,
          (mv.movement_type = 'opening_balance_reconciliation'),
          mv.created_at,
          mv.created_at
        )
        ON CONFLICT ("source_movement_id") WHERE "source_movement_id" IS NOT NULL DO NOTHING;
      ELSIF mv.quantity_delta < -1e-6 THEN
        v_rem := ABS(mv.quantity_delta);
        FOR lyr IN
          SELECT id, remaining_quantity, unit_cost_micro_cents
          FROM "inventory_cost_layers"
          WHERE "merchant_id" = mv.merchant_id
            AND "location_id" = mv.location_id
            AND "item_code" = mv.item_code
            AND "remaining_quantity" > 1e-6
          ORDER BY "received_at" ASC, "created_at" ASC, "id" ASC
          FOR UPDATE
        LOOP
          EXIT WHEN v_rem <= 1e-6;
          v_take := LEAST(lyr.remaining_quantity, v_rem);
          UPDATE "inventory_cost_layers"
          SET "remaining_quantity" = GREATEST(0, "remaining_quantity" - v_take),
              "updated_at" = mv.created_at
          WHERE "id" = lyr.id;

          INSERT INTO "inventory_cost_layer_consumptions" (
            "merchant_id",
            "layer_id",
            "movement_id",
            "location_id",
            "item_code",
            "quantity_consumed",
            "unit_cost_micro_cents",
            "total_cost_cents",
            "idempotency_key",
            "created_at"
          )
          VALUES (
            mv.merchant_id,
            lyr.id,
            mv.id,
            mv.location_id,
            mv.item_code,
            v_take,
            lyr.unit_cost_micro_cents,
            ROUND((v_take * lyr.unit_cost_micro_cents) / 10000.0)::integer,
            'mig0013:' || mv.id::text || ':' || lyr.id::text,
            mv.created_at
          )
          ON CONFLICT ("merchant_id", "idempotency_key") DO NOTHING;

          v_rem := v_rem - v_take;
        END LOOP;
      END IF;
    END LOOP;

    -- Flag any residual lot balance lacking matching receipt movements as ambiguous opening balance
    FOR rec IN
      SELECT
        lot_agg.merchant_id,
        lot_agg.location_id,
        lot_agg.branch_id,
        lot_agg.item_id,
        lot_agg.item_code,
        lot_agg.on_hand,
        lot_agg.min_received_at,
        lot_agg.sample_cost,
        COALESCE(lyr_agg.rem_qty, 0) AS layer_qty
      FROM (
        SELECT
          merchant_id,
          location_id,
          branch_id,
          item_id,
          item_code,
          SUM(GREATEST(quantity_on_hand, 0)) AS on_hand,
          MIN(received_at) AS min_received_at,
          MAX(unit_cost_micro_cents) AS sample_cost
        FROM "inventory_lots"
        GROUP BY merchant_id, location_id, branch_id, item_id, item_code
      ) lot_agg
      LEFT JOIN (
        SELECT
          merchant_id,
          location_id,
          item_code,
          SUM(remaining_quantity) AS rem_qty
        FROM "inventory_cost_layers"
        GROUP BY merchant_id, location_id, item_code
      ) lyr_agg
        ON lyr_agg.merchant_id = lot_agg.merchant_id
        AND lyr_agg.location_id = lot_agg.location_id
        AND lyr_agg.item_code = lot_agg.item_code
      WHERE lot_agg.on_hand > COALESCE(lyr_agg.rem_qty, 0) + 1e-4
    LOOP
      v_diff := rec.on_hand - rec.layer_qty;
      INSERT INTO "inventory_cost_layers" (
        "merchant_id",
        "location_id",
        "branch_id",
        "item_id",
        "item_code",
        "source_type",
        "received_at",
        "initial_quantity",
        "remaining_quantity",
        "unit_cost_micro_cents",
        "cost_status",
        "ambiguous_opening_balance"
      )
      VALUES (
        rec.merchant_id,
        rec.location_id,
        rec.branch_id,
        rec.item_id,
        rec.item_code,
        'ambiguous_opening_reconciliation',
        rec.min_received_at,
        v_diff,
        v_diff,
        COALESCE(rec.sample_cost, 0),
        'unresolved_opening_cost',
        true
      );
    END LOOP;
  END IF;
END $$;
