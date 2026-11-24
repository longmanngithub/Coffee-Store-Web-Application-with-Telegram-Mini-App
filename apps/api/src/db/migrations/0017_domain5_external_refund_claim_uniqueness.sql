-- Domain 5 External Pass Refund Claim Uniqueness
-- 100% additive; preserves migrations 0000-0016, incoming payment claims, historical amounts, and pass statuses.

CREATE TABLE IF NOT EXISTS "pass_refund_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "merchant_id" uuid NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' REFERENCES "merchants"("id") ON DELETE CASCADE,
  "pass_purchase_id" uuid NOT NULL REFERENCES "customer_pass_purchases"("id") ON DELETE CASCADE,
  "canonical_provider" text NOT NULL CHECK ("canonical_provider" IN ('external_khqr', 'cutluy', 'bank_transfer')),
  "normalized_reference" text NOT NULL,
  "display_reference" text NOT NULL,
  "refund_settlement_key" text NOT NULL,
  "amount_cents" integer NOT NULL,
  "currency" char(3) NOT NULL DEFAULT 'USD',
  "actor_user_id" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pass_refund_claims_merchant_provider_ref_uq"
  ON "pass_refund_claims" ("merchant_id", "canonical_provider", "normalized_reference");
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "pass_refund_claims_purchase_uq"
  ON "pass_refund_claims" ("pass_purchase_id");
--> statement-breakpoint

ALTER TABLE "pass_refund_claims" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

DROP POLICY IF EXISTS tenant_isolation_policy ON "pass_refund_claims";
--> statement-breakpoint

CREATE POLICY tenant_isolation_policy ON "pass_refund_claims"
  USING (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid)
  WITH CHECK (NULLIF(current_setting('app.current_merchant_id', true), '') IS NULL OR merchant_id = NULLIF(current_setting('app.current_merchant_id', true), '')::uuid);
--> statement-breakpoint

ALTER TABLE "customer_pass_purchases"
  ADD COLUMN IF NOT EXISTS "refund_settlement_key" text,
  ADD COLUMN IF NOT EXISTS "refund_review_status" text NOT NULL DEFAULT 'ok',
  ADD COLUMN IF NOT EXISTS "refund_review_reason" text;
--> statement-breakpoint

ALTER TABLE "customer_pass_purchases" DROP CONSTRAINT IF EXISTS "customer_pass_purchases_refund_review_check";
--> statement-breakpoint
ALTER TABLE "customer_pass_purchases" ADD CONSTRAINT "customer_pass_purchases_refund_review_check"
  CHECK ("refund_review_status" IN ('ok', 'ambiguous_legacy_review_required'));
--> statement-breakpoint

-- Safely backfill unambiguous historical external pass refunds while flagging missing or duplicate historical references without altering amounts or pass statuses.
DO $$
DECLARE
  rec RECORD;
  v_eff_method text;
  v_provider text;
  v_norm_ref text;
  v_display_ref text;
  v_refund_key text;
  v_dup_count integer;
BEGIN
  FOR rec IN
    SELECT *
    FROM "customer_pass_purchases"
    WHERE "verification_status" = 'refunded'
    ORDER BY "created_at" ASC, "id" ASC
  LOOP
    v_eff_method := LOWER(BTRIM(COALESCE(rec."refund_method", rec."payment_method")));

    IF v_eff_method = 'cash' THEN
      CONTINUE;
    END IF;

    IF v_eff_method IN ('cutluy', 'cutluy_khqr') THEN
      v_provider := 'cutluy';
    ELSIF v_eff_method = 'bank_transfer' THEN
      v_provider := 'bank_transfer';
    ELSE
      v_provider := 'external_khqr';
    END IF;

    v_display_ref := NULLIF(BTRIM(rec."refund_external_reference"), '');
    v_norm_ref := CASE
      WHEN v_display_ref IS NULL THEN ''
      ELSE UPPER(REGEXP_REPLACE(v_display_ref, '\s+', '', 'g'))
    END;

    IF v_display_ref IS NULL OR v_norm_ref = '' THEN
      UPDATE "customer_pass_purchases"
      SET
        "refund_review_status" = 'ambiguous_legacy_review_required',
        "refund_review_reason" = 'Legacy external pass refund is missing a recorded refund transaction reference; manual finance review required.'
      WHERE "id" = rec."id";
      CONTINUE;
    END IF;

    SELECT COUNT(*)
    INTO v_dup_count
    FROM "customer_pass_purchases" cpp
    WHERE cpp."merchant_id" = rec."merchant_id"
      AND cpp."verification_status" = 'refunded'
      AND LOWER(BTRIM(COALESCE(cpp."refund_method", cpp."payment_method"))) <> 'cash'
      AND NULLIF(BTRIM(cpp."refund_external_reference"), '') IS NOT NULL
      AND (
        CASE
          WHEN LOWER(BTRIM(COALESCE(cpp."refund_method", cpp."payment_method"))) IN ('cutluy', 'cutluy_khqr') THEN 'cutluy'
          WHEN LOWER(BTRIM(COALESCE(cpp."refund_method", cpp."payment_method"))) = 'bank_transfer' THEN 'bank_transfer'
          ELSE 'external_khqr'
        END
      ) = v_provider
      AND UPPER(REGEXP_REPLACE(BTRIM(cpp."refund_external_reference"), '\s+', '', 'g')) = v_norm_ref;

    IF v_dup_count > 1 OR EXISTS (
      SELECT 1 FROM "pass_refund_claims" prc
      WHERE prc."merchant_id" = rec."merchant_id"
        AND prc."canonical_provider" = v_provider
        AND prc."normalized_reference" = v_norm_ref
        AND prc."pass_purchase_id" <> rec."id"
    ) THEN
      UPDATE "customer_pass_purchases"
      SET
        "refund_review_status" = 'ambiguous_legacy_review_required',
        "refund_review_reason" = 'Duplicate historical external refund transaction reference across multiple pass purchases; manual finance review required.'
      WHERE "id" = rec."id";
    ELSE
      v_refund_key := 'refund:' || v_provider || ':' || v_norm_ref;
      UPDATE "customer_pass_purchases"
      SET
        "refund_settlement_key" = v_refund_key,
        "refund_review_status" = 'ok',
        "refund_review_reason" = NULL
      WHERE "id" = rec."id";

      INSERT INTO "pass_refund_claims" (
        "merchant_id",
        "pass_purchase_id",
        "canonical_provider",
        "normalized_reference",
        "display_reference",
        "refund_settlement_key",
        "amount_cents",
        "currency",
        "actor_user_id",
        "created_at"
      ) VALUES (
        rec."merchant_id",
        rec."id",
        v_provider,
        v_norm_ref,
        v_display_ref,
        v_refund_key,
        rec."amount_cents",
        rec."currency",
        rec."refunded_by_user_id",
        COALESCE(rec."refunded_at", rec."created_at")
      )
      ON CONFLICT ("pass_purchase_id") DO NOTHING;
    END IF;
  END LOOP;
END $$;
