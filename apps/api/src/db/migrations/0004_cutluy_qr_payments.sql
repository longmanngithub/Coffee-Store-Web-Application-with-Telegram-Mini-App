ALTER TABLE "payments" ALTER COLUMN "stripe_payment_intent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "provider" text DEFAULT 'stripe' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "cutluy_payment_id" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "checkout_url" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "qr_string" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_cutluy_id_uq" ON "payments" USING btree ("cutluy_payment_id");--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_status_check";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_status_check" CHECK ("payments"."status" IN ('created', 'requires_action', 'processing', 'scanned', 'succeeded', 'failed', 'expired', 'canceled'));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_provider_check" CHECK ("payments"."provider" IN ('stripe', 'cutluy'));--> statement-breakpoint
ALTER TABLE "order_status_events" DROP CONSTRAINT "order_status_events_actor_type_check";--> statement-breakpoint
ALTER TABLE "order_status_events" ADD CONSTRAINT "order_status_events_actor_type_check" CHECK ("order_status_events"."actor_type" IN ('customer', 'staff', 'stripe_webhook', 'cutluy_webhook', 'system'));--> statement-breakpoint
CREATE TABLE "cutluy_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cutluy_payment_id" text NOT NULL,
	"event_type" text NOT NULL,
	"event_id" text,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cutluy_webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "cutluy_webhook_events_payment_event_uq" ON "cutluy_webhook_events" USING btree ("cutluy_payment_id","event_type");
