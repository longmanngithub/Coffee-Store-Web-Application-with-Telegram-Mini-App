import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { asc, eq } from 'drizzle-orm';
import { parseEnv, type AppEnv } from '../config/env.js';
import {
  MIME_BY_EXT,
  bufferToImageDataUrl,
  resolveBannerImagePath,
  resolveIngredientImagePath,
  resolveProductImagePath
} from '../lib/storage.js';
import { createDb, type AppDb } from './client.js';
import { productBundles } from './catalogRecipesSchema.js';
import { inventoryItems } from './inventoryProcurementSchema.js';
import { products, promoBanners } from './schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_DRINKS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/drinks');
export const DEFAULT_FOODS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/foods');
export const DEFAULT_BANNERS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/banners');
export const DEFAULT_COMBOS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/combos');
export const DEFAULT_INGREDIENTS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/ingredients');

const IMAGE_EXTENSIONS = ['.webp', '.png', '.jpg', '.jpeg', '.avif', '.gif'] as const;

export function normalizeLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const fileDataUrlCache = new Map<string, string | null>();

export async function findAndReadSeedAssetDataUrl(
  dir: string,
  slug: string,
  useCache = false
): Promise<string | null> {
  const cacheKey = `${dir}:${slug}`;
  if (useCache && fileDataUrlCache.has(cacheKey)) {
    return fileDataUrlCache.get(cacheKey) ?? null;
  }

  for (const ext of IMAGE_EXTENSIONS) {
    const filePath = path.join(dir, `${slug}${ext}`);
    try {
      const buf = await fs.readFile(filePath);
      const mime = MIME_BY_EXT[ext] ?? 'image/webp';
      const dataUrl = bufferToImageDataUrl(buf, mime);
      if (useCache) {
        fileDataUrlCache.set(cacheKey, dataUrl);
      }
      return dataUrl;
    } catch {
      // Try next extension
    }
  }

  if (useCache) {
    fileDataUrlCache.set(cacheKey, null);
  }
  return null;
}

export interface BulkSeedImagesResult {
  drinksMatched: number;
  drinksUpdated: number;
  bannersUpdated: number;
  combosUpdated: number;
  ingredientsUpdated: number;
  unmatchedFiles: string[];
  missingDrinkSlugs: string[];
  storageMode: 'supabase' | 'postgres';
}

export async function seedImagesFromDirectory(
  db: AppDb,
  env: Pick<
    AppEnv,
    'NODE_ENV' | 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'
  >,
  options: {
    drinksDir?: string;
    foodsDir?: string;
    bannersDir?: string;
    combosDir?: string;
    ingredientsDir?: string;
    concurrency?: number;
  } = {}
): Promise<BulkSeedImagesResult> {
  const drinksDir = path.resolve(options.drinksDir ?? DEFAULT_DRINKS_SEED_ASSETS_DIR);
  const foodsDir = path.resolve(options.foodsDir ?? DEFAULT_FOODS_SEED_ASSETS_DIR);
  const bannersDir = path.resolve(options.bannersDir ?? DEFAULT_BANNERS_SEED_ASSETS_DIR);
  const combosDir = path.resolve(options.combosDir ?? DEFAULT_COMBOS_SEED_ASSETS_DIR);
  const ingredientsDir = path.resolve(
    options.ingredientsDir ?? DEFAULT_INGREDIENTS_SEED_ASSETS_DIR
  );
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const usesSupabase = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);

  const [allProducts, allBanners, allBundles] = await Promise.all([
    db
      .select({
        id: products.id,
        slug: products.slug,
        name: products.name,
        imagePath: products.imagePath
      })
      .from(products)
      .orderBy(asc(products.sortOrder), asc(products.name)),
    db
      .select({
        id: promoBanners.id,
        slug: promoBanners.slug,
        imagePath: promoBanners.imagePath
      })
      .from(promoBanners)
      .orderBy(asc(promoBanners.sortOrder)),
    db
      .select({
        id: productBundles.id,
        merchantId: productBundles.merchantId,
        slug: productBundles.slug,
        name: productBundles.name,
        imagePath: productBundles.imagePath
      })
      .from(productBundles)
      .orderBy(asc(productBundles.sortOrder), asc(productBundles.name))
  ]);

  const productBySlug = new Map(allProducts.map((p) => [p.slug, p]));
  const productByNormName = new Map(allProducts.map((p) => [normalizeLookupKey(p.name), p]));

  const assetDirs = drinksDir === foodsDir ? [drinksDir] : [drinksDir, foodsDir];
  const matchedTasks: Array<{
    product: (typeof allProducts)[number];
    filePath: string;
    mimeType: string;
    folder: 'drinks' | 'foods';
  }> = [];
  const unmatchedFiles: string[] = [];

  for (const dir of assetDirs) {
    const folder: 'drinks' | 'foods' = dir === foodsDir && drinksDir !== foodsDir ? 'foods' : 'drinks';
    let files: string[] = [];
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      files = entries
        .filter((e) => e.isFile() && Boolean(MIME_BY_EXT[path.extname(e.name).toLowerCase()]))
        .map((e) => e.name)
        .sort();
    } catch {
      files = [];
    }

    for (const filename of files) {
      const ext = path.extname(filename).toLowerCase();
      const mimeType = MIME_BY_EXT[ext];
      if (!mimeType) continue;
      const stem = path.basename(filename, path.extname(filename));
      const norm = normalizeLookupKey(stem);
      const matched =
        productBySlug.get(stem.toLowerCase()) ??
        productBySlug.get(norm) ??
        productByNormName.get(norm);
      if (!matched) {
        unmatchedFiles.push(filename);
        continue;
      }
      matchedTasks.push({
        product: matched,
        filePath: path.join(dir, filename),
        mimeType,
        folder
      });
    }
  }

  let drinksUpdated = 0;
  const updatedSlugs = new Set<string>();

  for (let i = 0; i < matchedTasks.length; i += concurrency) {
    const chunk = matchedTasks.slice(i, i + concurrency);
    await Promise.all(
      chunk.map(async (task) => {
        const buf = await fs.readFile(task.filePath);
        const dataUrl = bufferToImageDataUrl(buf, task.mimeType);
        const resolved = await resolveProductImagePath(env, {
          slug: task.product.slug,
          imagePath: dataUrl,
          folder: task.folder,
          skipUpload: env.NODE_ENV === 'test'
        });

        await db
          .update(products)
          .set({ imagePath: resolved, updatedAt: new Date() })
          .where(eq(products.id, task.product.id));

        drinksUpdated += 1;
        updatedSlugs.add(task.product.slug);
      })
    );
  }

  let bannersUpdated = 0;
  let bannerFiles: string[] = [];
  try {
    const entries = await fs.readdir(bannersDir, { withFileTypes: true });
    bannerFiles = entries
      .filter((e) => e.isFile() && Boolean(MIME_BY_EXT[path.extname(e.name).toLowerCase()]))
      .map((e) => e.name)
      .sort();
  } catch {
    bannerFiles = [];
  }

  const bannerBySlug = new Map(allBanners.map((b) => [b.slug, b]));
  for (const filename of bannerFiles) {
    const ext = path.extname(filename).toLowerCase();
    const mimeType = MIME_BY_EXT[ext];
    if (!mimeType) continue;
    const stem = normalizeLookupKey(path.basename(filename, path.extname(filename)));
    const banner = bannerBySlug.get(stem);
    if (!banner) continue;

    const buf = await fs.readFile(path.join(bannersDir, filename));
    const dataUrl = bufferToImageDataUrl(buf, mimeType);
    const resolved = await resolveBannerImagePath(env, {
      slug: banner.slug,
      imagePath: dataUrl,
      skipUpload: env.NODE_ENV === 'test'
    });
    await db
      .update(promoBanners)
      .set({ imagePath: resolved, updatedAt: new Date() })
      .where(eq(promoBanners.id, banner.id));
    bannersUpdated += 1;
  }

  let combosUpdated = 0;
  let comboFiles: string[] = [];
  try {
    const entries = await fs.readdir(combosDir, { withFileTypes: true });
    comboFiles = entries
      .filter((e) => e.isFile() && Boolean(MIME_BY_EXT[path.extname(e.name).toLowerCase()]))
      .map((e) => e.name)
      .sort();
  } catch {
    comboFiles = [];
  }

  const bundleBySlug = new Map(allBundles.map((b) => [b.slug.toLowerCase(), b]));
  const bundleByNormName = new Map(allBundles.map((b) => [normalizeLookupKey(b.name), b]));
  for (const filename of comboFiles) {
    const ext = path.extname(filename).toLowerCase();
    const mimeType = MIME_BY_EXT[ext];
    if (!mimeType) continue;
    const stem = path.basename(filename, path.extname(filename));
    const norm = normalizeLookupKey(stem);
    const bundle =
      bundleBySlug.get(stem.trim().toLowerCase()) ??
      bundleBySlug.get(norm) ??
      bundleByNormName.get(norm);
    if (!bundle) {
      unmatchedFiles.push(`combos/${filename}`);
      continue;
    }

    const buf = await fs.readFile(path.join(combosDir, filename));
    const dataUrl = bufferToImageDataUrl(buf, mimeType);
    const resolved = await resolveBannerImagePath(env, {
      merchantId: bundle.merchantId,
      slug: `combo-${bundle.slug}`,
      imagePath: dataUrl,
      skipUpload: env.NODE_ENV === 'test'
    });
    await db
      .update(productBundles)
      .set({ imagePath: resolved, updatedAt: new Date() })
      .where(eq(productBundles.id, bundle.id));
    combosUpdated += 1;
  }

  let ingredientsUpdated = 0;
  let ingredientFiles: string[] = [];
  try {
    const entries = await fs.readdir(ingredientsDir, { withFileTypes: true });
    ingredientFiles = entries
      .filter((e) => e.isFile() && Boolean(MIME_BY_EXT[path.extname(e.name).toLowerCase()]))
      .map((e) => e.name)
      .sort();
  } catch {
    ingredientFiles = [];
  }

  if (ingredientFiles.length > 0) {
    const allIngredientItems = await db
      .select({
        id: inventoryItems.id,
        merchantId: inventoryItems.merchantId,
        itemCode: inventoryItems.itemCode,
        name: inventoryItems.name
      })
      .from(inventoryItems);
    const ingredientByCode = new Map(allIngredientItems.map((i) => [i.itemCode.toLowerCase(), i]));

    const ingredientTasks: Array<{
      item: (typeof allIngredientItems)[number];
      filePath: string;
      mimeType: string;
    }> = [];

    for (const filename of ingredientFiles) {
      const ext = path.extname(filename).toLowerCase();
      const mimeType = MIME_BY_EXT[ext];
      if (!mimeType) continue;
      const stem = path.basename(filename, path.extname(filename)).trim().toLowerCase();
      const matched = ingredientByCode.get(stem) ?? ingredientByCode.get(stem.replace(/-/g, '_'));
      if (!matched) {
        unmatchedFiles.push(`ingredients/${filename}`);
        continue;
      }
      ingredientTasks.push({
        item: matched,
        filePath: path.join(ingredientsDir, filename),
        mimeType
      });
    }

    for (let i = 0; i < ingredientTasks.length; i += concurrency) {
      const chunk = ingredientTasks.slice(i, i + concurrency);
      await Promise.all(
        chunk.map(async (task) => {
          const buf = await fs.readFile(task.filePath);
          const dataUrl = bufferToImageDataUrl(buf, task.mimeType);
          const resolved = await resolveIngredientImagePath(env, {
            merchantId: task.item.merchantId,
            itemCode: task.item.itemCode,
            imagePath: dataUrl,
            skipUpload: env.NODE_ENV === 'test'
          });
          await db
            .update(inventoryItems)
            .set({ imagePath: resolved, updatedAt: new Date() })
            .where(eq(inventoryItems.id, task.item.id));
          ingredientsUpdated += 1;
        })
      );
    }
  }

  const missingDrinkSlugs = allProducts
    .filter((p) => !updatedSlugs.has(p.slug) && (!p.imagePath || p.imagePath.startsWith('/assets/')))
    .map((p) => p.slug);

  return {
    drinksMatched: matchedTasks.length,
    drinksUpdated,
    bannersUpdated,
    combosUpdated,
    ingredientsUpdated,
    unmatchedFiles,
    missingDrinkSlugs,
    storageMode: usesSupabase && env.NODE_ENV !== 'test' ? 'supabase' : 'postgres'
  };
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectEntry) {
  const args = process.argv.slice(2);
  let drinksDir = DEFAULT_DRINKS_SEED_ASSETS_DIR;
  let foodsDir = DEFAULT_FOODS_SEED_ASSETS_DIR;
  let bannersDir = DEFAULT_BANNERS_SEED_ASSETS_DIR;
  let combosDir = DEFAULT_COMBOS_SEED_ASSETS_DIR;
  let ingredientsDir = DEFAULT_INGREDIENTS_SEED_ASSETS_DIR;
  let listMissingOnly = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--list-missing') {
      listMissingOnly = true;
    } else if (arg === '--foods-dir' && args[i + 1]) {
      foodsDir = args[++i]!;
    } else if (arg === '--banners-dir' && args[i + 1]) {
      bannersDir = args[++i]!;
    } else if (arg === '--combos-dir' && args[i + 1]) {
      combosDir = args[++i]!;
    } else if (arg === '--ingredients-dir' && args[i + 1]) {
      ingredientsDir = args[++i]!;
    } else if (!arg.startsWith('-')) {
      drinksDir = arg;
    }
  }

  const env = parseEnv(process.env);
  const { db, pool } = createDb(env.DATABASE_URL);

  (async () => {
    if (listMissingOnly) {
      const rows = await db
        .select({ slug: products.slug, name: products.name, imagePath: products.imagePath })
        .from(products)
        .orderBy(asc(products.sortOrder), asc(products.name));
      const missing = rows.filter((r) => !r.imagePath || r.imagePath.startsWith('/assets/'));
      console.log(`Missing images for ${missing.length} / ${rows.length} drinks:`);
      for (const row of missing) {
        console.log(`  - ${row.slug}.webp  (${row.name})`);
      }
      return;
    }

    const result = await seedImagesFromDirectory(db, env, {
      drinksDir,
      foodsDir,
      bannersDir,
      combosDir,
      ingredientsDir
    });
    console.log(
      `Seeded ${result.drinksUpdated} drink images, ${result.bannersUpdated} banner images, ${result.combosUpdated} combo images, and ${result.ingredientsUpdated} ingredient images (${
        result.storageMode === 'supabase' ? 'Supabase Storage CDN URLs' : 'PostgreSQL Data URLs'
      }).`
    );
    if (result.unmatchedFiles.length > 0) {
      console.log(`Unmatched files (${result.unmatchedFiles.length}): ${result.unmatchedFiles.join(', ')}`);
    }
    console.log(`Remaining drinks without photo: ${result.missingDrinkSlugs.length}`);
  })()
    .catch((err) => {
      console.error('Image seeding failed:', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await pool.end();
    });
}
