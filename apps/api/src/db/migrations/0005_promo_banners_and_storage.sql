CREATE TABLE "promo_banners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"image_path" text,
	"alt" text NOT NULL,
	"cta_label" text NOT NULL,
	"cta_aria_label" text NOT NULL,
	"theme" text DEFAULT 'espresso' NOT NULL,
	"action_type" text DEFAULT 'category' NOT NULL,
	"action_target" text DEFAULT 'all' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promo_banners_theme_check" CHECK ("promo_banners"."theme" IN ('espresso', 'cream')),
	CONSTRAINT "promo_banners_action_type_check" CHECK ("promo_banners"."action_type" IN ('category', 'link'))
);
--> statement-breakpoint
ALTER TABLE "promo_banners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "promo_banners_slug_uq" ON "promo_banners" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "promo_banners_sort_idx" ON "promo_banners" USING btree ("sort_order");
