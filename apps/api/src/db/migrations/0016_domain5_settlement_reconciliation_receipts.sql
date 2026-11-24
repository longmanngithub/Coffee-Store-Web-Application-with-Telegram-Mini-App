-- Domain 5 Closeout — Cross-Path Canonical Settlements, Pass Reconciliation & Receipt Math
-- 100% additive; preserves migrations 0000-0015 and historical orders, receipts, payments, and entitlements.

CREATE TABLE IF NOT EXISTS "payment_settlement_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "settlement_key" text NOT NULL,
  "canonical_provider" text NOT NULL CHECK ("canonical_provider" IN ('cash', 'external_khqr', 'cutluy', 'bank_transfer')),
  "normalized_reference" text NOT NULL,
  "display_reference" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "claim_source_type" text NOT NULL CHECK ("claim_source_type" IN ('order_payment', 'pass_purchase')),
  "order_id" uuid REFERENCES "orders"("id") ON DELETE SET NULL,
  "payment_verification_id" uuid REFERENCES "payment_verifications"("id") ON DELETE SET NULL,
  "pass_purchase_id" uuid REFERENCES "customer_pass_purchases"("id") ON DELETE SET NULL,
  "actor_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "payment_settlement_claims_merchant_key_uq"
  ON "payment_settlement_claims" ("merchant_id", "settlement_key");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "payment_settlement_claims_order_idx"
  ON "payment_settlement_claims" ("order_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "payment_settlement_claims_pass_purchase_idx"
  ON "payment_settlement_claims" ("pass_purchase_id");
--> statement-breakpoint

ALTER TABLE "payment_settlement_claims" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

DROP POLICY IF EXISTS tenant_isolation_policy ON "payment_settlement_claims";
--> statement-breakpoint

CREATE POLICY tenant_isolation_policy ON "payment_settlement_claims"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "customer_pass_purchases"
  ADD COLUMN IF NOT EXISTS "settlement_review_status" text NOT NULL DEFAULT 'ok',
  ADD COLUMN IF NOT EXISTS "settlement_review_reason" text,
  ADD COLUMN IF NOT EXISTS "refund_method" text,
  ADD COLUMN IF NOT EXISTS "refund_external_reference" text,
  ADD COLUMN IF NOT EXISTS "refund_idempotency_key" text;
--> statement-breakpoint

ALTER TABLE "customer_pass_purchases" DROP CONSTRAINT IF EXISTS "customer_pass_purchases_review_status_check";
--> statement-breakpoint
ALTER TABLE "customer_pass_purchases" ADD CONSTRAINT "customer_pass_purchases_review_status_check"
  CHECK ("settlement_review_status" IN ('ok', 'ambiguous_legacy_review_required'));
--> statement-breakpoint

ALTER TABLE "customer_pass_purchases" DROP CONSTRAINT IF EXISTS "customer_pass_purchases_refund_method_check";
--> statement-breakpoint
ALTER TABLE "customer_pass_purchases" ADD CONSTRAINT "customer_pass_purchases_refund_method_check"
  CHECK ("refund_method" IS NULL OR "refund_method" IN ('cash', 'external_khqr', 'cutluy_khqr'));
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "customer_pass_purchases_refund_idem_uq"
  ON "customer_pass_purchases" ("merchant_id", "refund_idempotency_key")
  WHERE ("refund_idempotency_key" IS NOT NULL);
--> statement-breakpoint

ALTER TABLE "pos_cash_movements"
  ADD COLUMN IF NOT EXISTS "pass_purchase_id" uuid REFERENCES "customer_pass_purchases"("id") ON DELETE SET NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pos_cash_movements_pass_sale_uq"
  ON "pos_cash_movements" ("pass_purchase_id")
  WHERE ("pass_purchase_id" IS NOT NULL AND "movement_type" = 'cash_sale');
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pos_cash_movements_pass_refund_uq"
  ON "pos_cash_movements" ("pass_purchase_id")
  WHERE ("pass_purchase_id" IS NOT NULL AND "movement_type" = 'cash_refund');
--> statement-breakpoint

UPDATE "customer_pass_purchases"
SET "refund_method" = "payment_method"
WHERE "verification_status" = 'refunded'
  AND "refund_method" IS NULL;
--> statement-breakpoint

INSERT INTO "payment_settlement_claims" (
  "merchant_id",
  "settlement_key",
  "canonical_provider",
  "normalized_reference",
  "display_reference",
  "amount_cents",
  "currency",
  "claim_source_type",
  "order_id",
  "payment_verification_id",
  "actor_user_id",
  "created_at"
)
SELECT
  pv."merchant_id",
  'settlement:' || CASE
    WHEN COALESCE(p."provider", '') = 'cutluy' OR COALESCE(pv."method", '') = 'cutluy_khqr' THEN 'cutluy'
    WHEN COALESCE(pv."method", '') = 'cash' OR COALESCE(p."provider", '') = 'cash' THEN 'cash'
    ELSE 'external_khqr'
  END || ':' || UPPER(REGEXP_REPLACE(COALESCE(NULLIF(BTRIM(pv."external_reference"), ''), NULLIF(BTRIM(p."external_reference"), '')), '\s+', '', 'g')),
  CASE
    WHEN COALESCE(p."provider", '') = 'cutluy' OR COALESCE(pv."method", '') = 'cutluy_khqr' THEN 'cutluy'
    WHEN COALESCE(pv."method", '') = 'cash' OR COALESCE(p."provider", '') = 'cash' THEN 'cash'
    ELSE 'external_khqr'
  END,
  UPPER(REGEXP_REPLACE(COALESCE(NULLIF(BTRIM(pv."external_reference"), ''), NULLIF(BTRIM(p."external_reference"), '')), '\s+', '', 'g')),
  BTRIM(COALESCE(NULLIF(BTRIM(pv."external_reference"), ''), NULLIF(BTRIM(p."external_reference"), ''))),
  pv."amount_cents",
  pv."currency",
  'order_payment',
  pv."order_id",
  pv."id",
  pv."actor_user_id",
  pv."created_at"
FROM "payment_verifications" pv
LEFT JOIN "payments" p ON p."id" = pv."payment_id"
WHERE pv."classification" = 'real_external'
  AND pv."action" IN ('verify_real', 'record_manual')
  AND COALESCE(NULLIF(BTRIM(pv."external_reference"), ''), NULLIF(BTRIM(p."external_reference"), '')) IS NOT NULL
ORDER BY pv."created_at" ASC, pv."id" ASC
ON CONFLICT ("merchant_id", "settlement_key") DO NOTHING;
--> statement-breakpoint

INSERT INTO "payment_settlement_claims" (
  "merchant_id",
  "settlement_key",
  "canonical_provider",
  "normalized_reference",
  "display_reference",
  "amount_cents",
  "currency",
  "claim_source_type",
  "order_id",
  "payment_verification_id",
  "actor_user_id",
  "created_at"
)
SELECT
  pv."merchant_id",
  'settlement:cutluy:' || UPPER(REGEXP_REPLACE(BTRIM(p."cutluy_payment_id"), '\s+', '', 'g')),
  'cutluy',
  UPPER(REGEXP_REPLACE(BTRIM(p."cutluy_payment_id"), '\s+', '', 'g')),
  BTRIM(p."cutluy_payment_id"),
  pv."amount_cents",
  pv."currency",
  'order_payment',
  pv."order_id",
  pv."id",
  pv."actor_user_id",
  pv."created_at"
FROM "payment_verifications" pv
INNER JOIN "payments" p ON p."id" = pv."payment_id"
WHERE pv."classification" = 'real_external'
  AND pv."action" IN ('verify_real', 'record_manual')
  AND p."provider" = 'cutluy'
  AND NULLIF(BTRIM(p."cutluy_payment_id"), '') IS NOT NULL
ORDER BY pv."created_at" ASC, pv."id" ASC
ON CONFLICT ("merchant_id", "settlement_key") DO NOTHING;
--> statement-breakpoint

UPDATE "customer_pass_purchases"
SET
  "settlement_review_status" = 'ambiguous_legacy_review_required',
  "settlement_review_reason" = CASE
    WHEN "settlement_key" IS NULL THEN
      'Legacy verified pass purchase predates settlement key tracking; manual finance review required.'
    ELSE
      'Legacy cash pass purchase used synthetic request-derived key without recorded cash receipt; manual finance review required.'
  END
WHERE "verification_status" IN ('staff_verified', 'refunded')
  AND ("settlement_key" IS NULL OR "settlement_key" LIKE 'cash:verify:%')
  AND "settlement_review_status" <> 'ambiguous_legacy_review_required';
--> statement-breakpoint

DO $$
DECLARE
  rec RECORD;
  v_provider text;
  v_norm_ref text;
  v_new_key text;
  v_display_ref text;
  v_conflict_exists boolean;
BEGIN
  FOR rec IN
    SELECT *
    FROM "customer_pass_purchases"
    WHERE "verification_status" IN ('staff_verified', 'refunded')
      AND "settlement_key" IS NOT NULL
      AND (
        "settlement_key" LIKE 'qr:external_khqr:%'
        OR "settlement_key" LIKE 'qr:cutluy_khqr:%'
        OR "settlement_key" LIKE 'cash:receipt:%'
      )
    ORDER BY "created_at" ASC, "id" ASC
  LOOP
    IF rec."settlement_key" LIKE 'qr:external_khqr:%' THEN
      v_provider := 'external_khqr';
      v_norm_ref := SUBSTRING(rec."settlement_key" FROM LENGTH('qr:external_khqr:') + 1);
    ELSIF rec."settlement_key" LIKE 'qr:cutluy_khqr:%' THEN
      v_provider := 'cutluy';
      v_norm_ref := SUBSTRING(rec."settlement_key" FROM LENGTH('qr:cutluy_khqr:') + 1);
    ELSE
      v_provider := 'cash';
      v_norm_ref := SUBSTRING(rec."settlement_key" FROM LENGTH('cash:receipt:') + 1);
    END IF;

    v_new_key := 'settlement:' || v_provider || ':' || v_norm_ref;
    v_display_ref := COALESCE(NULLIF(BTRIM(rec."external_reference"), ''), v_norm_ref);

    SELECT (
      EXISTS (
        SELECT 1 FROM "payment_settlement_claims" psc
        WHERE psc."merchant_id" = rec."merchant_id" AND psc."settlement_key" = v_new_key
      )
      OR EXISTS (
        SELECT 1 FROM "customer_pass_purchases" cpp
        WHERE cpp."merchant_id" = rec."merchant_id"
          AND cpp."settlement_key" = v_new_key
          AND cpp."verification_status" IN ('staff_verified', 'refunded')
          AND cpp."id" <> rec."id"
      )
      OR EXISTS (
        SELECT 1 FROM "customer_passes" cp
        WHERE cp."merchant_id" = rec."merchant_id"
          AND cp."settlement_key" = v_new_key
          AND (cp."purchase_id" IS NULL OR cp."purchase_id" <> rec."id")
      )
    ) INTO v_conflict_exists;

    IF v_conflict_exists THEN
      UPDATE "customer_pass_purchases"
      SET
        "settlement_review_status" = 'ambiguous_legacy_review_required',
        "settlement_review_reason" = 'Legacy settlement reference collides with an existing verified settlement claim; manual finance review required.'
      WHERE "id" = rec."id";
    ELSE
      UPDATE "customer_pass_purchases"
      SET "settlement_key" = v_new_key
      WHERE "id" = rec."id";

      UPDATE "customer_passes"
      SET "settlement_key" = v_new_key
      WHERE "purchase_id" = rec."id";

      INSERT INTO "payment_settlement_claims" (
        "merchant_id",
        "settlement_key",
        "canonical_provider",
        "normalized_reference",
        "display_reference",
        "amount_cents",
        "currency",
        "claim_source_type",
        "pass_purchase_id",
        "actor_user_id",
        "created_at"
      ) VALUES (
        rec."merchant_id",
        v_new_key,
        v_provider,
        v_norm_ref,
        v_display_ref,
        rec."amount_cents",
        rec."currency",
        'pass_purchase',
        rec."id",
        rec."verified_by_user_id",
        COALESCE(rec."verified_at", rec."created_at")
      )
      ON CONFLICT ("merchant_id", "settlement_key") DO NOTHING;
    END IF;
  END LOOP;
END $$;
