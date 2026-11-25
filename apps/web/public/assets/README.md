# Kampot Coffee — Brand, Banner & Drink Asset Guide

Brand logos remain static SVGs in `apps/web/public/assets/brand/`, while drink photography and promotional banners are seeded into PostgreSQL (and uploaded to Supabase Storage in production when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured).

## 1. Promotional Banners (`apps/api/src/db/seed-assets/banners/` + PostgreSQL)
Drop landscape banner images (recommended **1600×700 px**, ~16:7 landscape ratio) in `apps/api/src/db/seed-assets/banners/` (or any directory passed with `--banners-dir`):
- `banner-1.webp` *(or `.jpg` / `.jpeg` / `.png`)* — Slide 1
- `banner-2.webp` *(or `.jpg` / `.jpeg` / `.png`)* — Slide 2
- `banner-3.webp` *(or `.jpg` / `.jpeg` / `.png`)* — Slide 3

## 2. Brand Logos (`apps/web/public/assets/brand/`)
- `logo-light.svg` — displayed in Light Mode
- `logo-dark.svg` — displayed in Dark Mode

## 3. Drink, Food, Combo & Ingredient Photography (`apps/api/src/db/seed-assets/{drinks,foods,combos,ingredients}/` + PostgreSQL)
Recommended aspect ratio: **4:5** (or **1:1**) `.webp` (or `.jpg` / `.jpeg` / `.png`):

1. Name each file using the item's **slug** (e.g. `uji-ceremonial-matcha-latte.webp`, `french-cultured-butter-croissant.webp`, `kampot-morning-pairing.webp`) or **normalized name** (`inventory_items.item_code` for `ingredients/`).
2. Drop generated images into `apps/api/src/db/seed-assets/drinks/`, `foods/`, `combos/`, and `ingredients/` (or any external folders), then run:

```bash
pnpm db:seed-images
# or point at external folders:
pnpm db:seed-images /path/to/drinks --foods-dir /path/to/foods --banners-dir /path/to/banners --combos-dir /path/to/combos --ingredients-dir /path/to/ingredients
# or inspect which seeded items still need custom images:
pnpm --filter @coffee/api db:seed-images --list-missing
```

When `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, `pnpm db:seed` and `pnpm db:seed-images` upload optimized images into Supabase Storage (`drinks/`, `foods/`, `banners/`, `combos/`, and `ingredients/`) and save their public URLs into PostgreSQL (`products.image_path`, `promo_banners.image_path`, `product_bundles.image_path`, and `inventory_items.image_path`). Otherwise, optimized base64 Data URLs are persisted directly in PostgreSQL.
