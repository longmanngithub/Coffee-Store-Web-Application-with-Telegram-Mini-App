CREATE TABLE "telegram_login_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"customer_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"approved_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "telegram_login_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "telegram_login_tokens" ADD CONSTRAINT "telegram_login_tokens_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_login_tokens_token_hash_uq" ON "telegram_login_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "telegram_login_tokens_customer_idx" ON "telegram_login_tokens" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "telegram_login_tokens_expires_at_idx" ON "telegram_login_tokens" USING btree ("expires_at");
