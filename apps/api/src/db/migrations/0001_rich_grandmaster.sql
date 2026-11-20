CREATE TABLE "pickup_locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"district" text NOT NULL,
	"address" text NOT NULL,
	"pickup_instructions" text NOT NULL,
	"operating_hours_text" text NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"is_open" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pickup_locations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "auth_identities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cart_item_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cart_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "carts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "option_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "option_values" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_item_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_status_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_option_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "staff_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "store_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stripe_webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_location_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_location_name_snapshot" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "pickup_location_address_snapshot" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "telegram_chat_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "telegram_message_id" integer;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pickup_locations_slug_uq" ON "pickup_locations" USING btree ("slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pickup_locations_sort_idx" ON "pickup_locations" USING btree ("sort_order");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_pickup_location_id_pickup_locations_id_fk" FOREIGN KEY ("pickup_location_id") REFERENCES "public"."pickup_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_item_options_option_value_idx" ON "cart_item_options" USING btree ("option_value_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cart_items_product_idx" ON "cart_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_items_product_idx" ON "order_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_pickup_location_idx" ON "orders" USING btree ("pickup_location_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_option_groups_option_group_idx" ON "product_option_groups" USING btree ("option_group_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_option_groups_default_value_idx" ON "product_option_groups" USING btree ("default_option_value_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_customer_idx" ON "sessions" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_staff_user_idx" ON "sessions" USING btree ("staff_user_id");--> statement-breakpoint
UPDATE "store_settings"
SET
  "store_name" = 'Kampot Coffee',
  "tagline" = 'Small-batch Cambodian espresso & cold craft, roasted for Phnom Penh.',
  "pickup_address" = 'Kampot Coffee — BKK1 Flagship, #28 Street 306, Boeung Keng Kang 1, Phnom Penh',
  "pickup_instructions" = 'Order ahead and pick up at your chosen Kampot Coffee bar counter in Phnom Penh using your order number (e.g., KC-1004).',
  "operating_hours_text" = 'Mon–Sun, 06:30 – 20:00',
  "updated_at" = now()
WHERE "id" = 1 AND ("store_name" = 'Coffee' OR "pickup_address" LIKE '%42 Artisan Lane%');