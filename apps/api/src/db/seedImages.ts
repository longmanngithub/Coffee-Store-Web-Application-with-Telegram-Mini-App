import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { asc, eq } from 'drizzle-orm';
import { parseEnv, type AppEnv } from '../config/env.js';
import {
  MIME_BY_EXT,
  bufferToImageDataUrl,
  resolveBannerImagePath,
  resolveProductImagePath
} from '../lib/storage.js';
import { createDb, type AppDb } from './client.js';
import { products, promoBanners } from './schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_DRINKS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/drinks');
export const DEFAULT_FOODS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/foods');
export const DEFAULT_BANNERS_SEED_ASSETS_DIR = path.resolve(__dirname, 'seed-assets/banners');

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
    concurrency?: number;
  } = {}
): Promise<BulkSeedImagesResult> {
  const drinksDir = path.resolve(options.drinksDir ?? DEFAULT_DRINKS_SEED_ASSETS_DIR);
  const foodsDir = path.resolve(options.foodsDir ?? DEFAULT_FOODS_SEED_ASSETS_DIR);
  const bannersDir = path.resolve(options.bannersDir ?? DEFAULT_BANNERS_SEED_ASSETS_DIR);
  const concurrency = Math.max(1, options.concurrency ?? 5);
  const usesSupabase = Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);

  const [allProducts, allBanners] = await Promise.all([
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
      .orderBy(asc(promoBanners.sortOrder))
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

  const missingDrinkSlugs = allProducts
    .filter((p) => !updatedSlugs.has(p.slug) && (!p.imagePath || p.imagePath.startsWith('/assets/')))
    .map((p) => p.slug);

  return {
    drinksMatched: matchedTasks.length,
    drinksUpdated,
    bannersUpdated,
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
  let listMissingOnly = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--list-missing') {
      listMissingOnly = true;
    } else if (arg === '--foods-dir' && args[i + 1]) {
      foodsDir = args[++i]!;
    } else if (arg === '--banners-dir' && args[i + 1]) {
      bannersDir = args[++i]!;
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

    const result = await seedImagesFromDirectory(db, env, { drinksDir, foodsDir, bannersDir });
    console.log(
      `Seeded ${result.drinksUpdated} drink images and ${result.bannersUpdated} banner images (${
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
