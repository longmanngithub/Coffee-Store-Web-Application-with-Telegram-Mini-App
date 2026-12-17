CREATE TABLE IF NOT EXISTS "integration_provider_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"provider" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"public_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"encrypted_secrets" text,
	"nonce" text,
	"key_version" integer DEFAULT 1 NOT NULL,
	"last_tested_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_message" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_provider_configs_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action
);

CREATE UNIQUE INDEX IF NOT EXISTS "integration_provider_configs_merchant_provider_uq" ON "integration_provider_configs" USING btree ("merchant_id", "provider");

CREATE TABLE IF NOT EXISTS "integration_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid DEFAULT '00000000-0000-4000-8000-000000000001' NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"provider" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_audit_events_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action
);

CREATE INDEX IF NOT EXISTS "integration_audit_events_merchant_created_idx" ON "integration_audit_events" USING btree ("merchant_id", "created_at");

ALTER TABLE "integration_provider_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "integration_audit_events" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'integration_provider_configs'
      AND policyname = 'tenant_isolation_policy'
  ) THEN
    CREATE POLICY tenant_isolation_policy ON public.integration_provider_configs
      USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)))
      WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'integration_audit_events'
      AND policyname = 'tenant_isolation_policy'
  ) THEN
    CREATE POLICY tenant_isolation_policy ON public.integration_audit_events
      USING (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)))
      WITH CHECK (((NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text) IS NULL) OR (merchant_id = (NULLIF(current_setting('app.current_merchant_id'::text, true), ''::text))::uuid)));
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.integration_provider_configs FROM anon;
    REVOKE ALL ON TABLE public.integration_audit_events FROM anon;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.integration_provider_configs FROM authenticated;
    REVOKE ALL ON TABLE public.integration_audit_events FROM authenticated;
  END IF;
END $$;
