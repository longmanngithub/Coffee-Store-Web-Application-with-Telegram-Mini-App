CREATE TABLE IF NOT EXISTS "checkout_payment_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"customer_id" uuid NOT NULL,
	"source_platform" text NOT NULL,
	"provider" text NOT NULL,
	"status" text DEFAULT 'created' NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"stripe_session_id" text,
	"stripe_payment_intent_id" text,
	"cutluy_payment_id" text,
	"client_secret" text,
	"checkout_url" text,
	"qr_string" text,
	"order_id" uuid,
	"snapshot_json" jsonb NOT NULL,
	"last_error_code" text,
	"last_error_message" text,
	"expires_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "checkout_payment_sessions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "checkout_payment_sessions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "checkout_payment_sessions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "checkout_payment_sessions_provider_check" CHECK ("provider" IN ('stripe', 'cutluy')),
	CONSTRAINT "checkout_payment_sessions_status_check" CHECK ("status" IN ('created', 'requires_action', 'scanned', 'succeeded', 'completed', 'expired', 'failed', 'canceled')),
	CONSTRAINT "checkout_payment_sessions_amount_pos_check" CHECK ("amount_cents" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "checkout_payment_sessions_stripe_session_uq" ON "checkout_payment_sessions" USING btree ("stripe_session_id");
CREATE UNIQUE INDEX IF NOT EXISTS "checkout_payment_sessions_stripe_pi_uq" ON "checkout_payment_sessions" USING btree ("stripe_payment_intent_id");
CREATE UNIQUE INDEX IF NOT EXISTS "checkout_payment_sessions_cutluy_id_uq" ON "checkout_payment_sessions" USING btree ("cutluy_payment_id");
CREATE INDEX IF NOT EXISTS "checkout_payment_sessions_customer_created_idx" ON "checkout_payment_sessions" USING btree ("customer_id", "created_at");

ALTER TABLE "checkout_payment_sessions" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'checkout_payment_sessions'
      AND policyname = 'tenant_isolation_policy'
  ) THEN
    CREATE POLICY tenant_isolation_policy ON public.checkout_payment_sessions
      USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)))
      WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));
  END IF;
END $$;
