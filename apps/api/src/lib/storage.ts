import { randomUUID } from 'node:crypto';
import type sharpTypes from 'sharp';
import type { AppEnv } from '../config/env.js';
import { AppError } from './errors.js';

type SharpFn = typeof sharpTypes;

let sharpLoaderPromise: Promise<SharpFn> | null = null;
async function getSharp(): Promise<SharpFn> {
  if (!sharpLoaderPromise) {
    sharpLoaderPromise = import('sharp')
      .then((mod) => {
        const fn = (mod.default ?? mod) as unknown as SharpFn;
        fn.cache(false);
        fn.concurrency(1);
        return fn;
      })
      .catch((err) => {
        sharpLoaderPromise = null;
        throw err;
      });
  }
  return sharpLoaderPromise;
}

const SHARP_INPUT_LIMITS = { limitInputPixels: 25_000_000, failOn: 'truncated' as const };
const STORAGE_FETCH_TIMEOUT_MS = 15_000;

const DATA_URL_RE =
  /^data:(image\/(?:webp|png|jpeg|jpg|avif|gif));base64,([A-Za-z0-9+/=\s]+)$/i;

const EXT_BY_MIME: Record<string, string> = {
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/avif': 'avif',
  'image/gif': 'gif'
};

export const MIME_BY_EXT: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.avif': 'image/avif',
  '.gif': 'image/gif'
};

export interface ParsedImageDataUrl {
  mimeType: string;
  extension: string;
  buffer: Buffer;
}

export function parseImageDataUrl(dataUrl: string): ParsedImageDataUrl | null {
  const match = DATA_URL_RE.exec(dataUrl.trim());
  if (!match || !match[1] || !match[2]) {
    return null;
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const extension = EXT_BY_MIME[mimeType] ?? 'webp';
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) {
    return null;
  }
  return { mimeType, extension, buffer };
}

export function bufferToImageDataUrl(buffer: Buffer, mimeType: string): string {
  const normalized = mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : mimeType.toLowerCase();
  return `data:${normalized};base64,${buffer.toString('base64')}`;
}

/**
 * Normalizes real uploaded image buffers (> 256 bytes) using sharp:
 * auto-rotates via EXIF orientation (and strips EXIF GPS/metadata), constrains
 * to <= 1200x1200, and encodes to compact WebP for web & Telegram Mini App loads.
 */
export async function optimizeParsedImage(
  parsed: ParsedImageDataUrl,
  maxDims: { width: number; height: number } = { width: 1200, height: 1200 }
): Promise<ParsedImageDataUrl> {
  if (parsed.buffer.length <= 256) {
    return parsed;
  }
  try {
    const sharp = await getSharp();
    if (parsed.mimeType === 'image/webp') {
      const meta = await sharp(parsed.buffer, SHARP_INPUT_LIMITS).metadata();
      if (
        (meta.width ?? 0) <= maxDims.width &&
        (meta.height ?? 0) <= maxDims.height &&
        !meta.exif &&
        !meta.orientation
      ) {
        return parsed;
      }
    }
    const webpBuffer = await sharp(parsed.buffer, SHARP_INPUT_LIMITS)
      .rotate()
      .resize({
        width: maxDims.width,
        height: maxDims.height,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 84 })
      .toBuffer();

    return {
      mimeType: 'image/webp',
      extension: 'webp',
      buffer: webpBuffer
    };
  } catch {
    return parsed;
  }
}

export type StorageFolder = 'drinks' | 'foods' | 'ingredients' | 'banners' | 'checklists' | 'avatars';

export type InlineImageKind =
  | 'product'
  | 'ingredient'
  | 'banner'
  | 'bundle'
  | 'staff-avatar'
  | 'customer-avatar';

const INLINE_IMAGE_PROXY_PREFIX = '/api/media/inline/';

export function isInlineImageProxyUrl(url: string | null | undefined): boolean {
  return Boolean(url && url.startsWith(INLINE_IMAGE_PROXY_PREFIX));
}

/**
 * Replaces multi-hundred-KB inline `data:image/...` strings in API JSON responses
 * with a compact, cacheable binary endpoint URL (`/api/media/inline/:kind/:id?v=...`).
 * External CDN URLs (e.g. Supabase Storage) and static `/images/...` paths pass through untouched.
 */
export function toCacheableImageUrl(
  imagePath: string | null | undefined,
  kind: InlineImageKind,
  id: string,
  updatedAt?: Date | string | null
): string | null {
  if (!imagePath) {
    return null;
  }
  const trimmed = imagePath.trim();
  if (!trimmed) {
    return null;
  }
  if (!trimmed.startsWith('data:image/')) {
    return imagePath;
  }
  const parsedTime = updatedAt ? new Date(updatedAt).getTime() : NaN;
  const version = Number.isFinite(parsedTime) && parsedTime > 0 ? Math.floor(parsedTime) : 1;
  return `${INLINE_IMAGE_PROXY_PREFIX}${kind}/${encodeURIComponent(id)}?v=${version}`;
}

/**
 * Uploads base64 Data URLs to Supabase Storage when SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are configured (production), returning a public CDN URL.
 * Falls back to keeping the Data URL in PostgreSQL in local dev/test when storage credentials are absent.
 */
export async function resolveStorageImagePath(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: {
    folder?: StorageFolder;
    merchantId?: string;
    slug: string;
    imagePath: string | null | undefined;
    skipUpload?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  const raw = input.imagePath?.trim();
  if (!raw) {
    return null;
  }

  if (!raw.startsWith('data:image/')) {
    if (raw.startsWith('http://') || raw.startsWith('//')) {
      throw new AppError(400, 'INVALID_IMAGE_URL', 'Insecure HTTP image URLs are not allowed.');
    }
    if (raw.startsWith('https://') && env.SUPABASE_URL) {
      let allowedOrigin: string;
      let candidateOrigin: string;
      try {
        allowedOrigin = new URL(env.SUPABASE_URL).origin;
        candidateOrigin = new URL(raw).origin;
      } catch {
        throw new AppError(400, 'INVALID_IMAGE_URL', 'Image URL is not a valid URL.');
      }
      if (candidateOrigin !== allowedOrigin) {
        throw new AppError(
          400,
          'UNTRUSTED_IMAGE_ORIGIN',
          'External image URLs must be hosted on the configured Supabase Storage origin.'
        );
      }
    }
    return raw;
  }

  if (input.skipUpload) {
    return raw;
  }

  const optimizeDims =
    input.folder === 'banners' ? { width: 1600, height: 900 } : { width: 1200, height: 1200 };

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    const parsedLocal = parseImageDataUrl(raw);
    if (!parsedLocal) {
      return raw;
    }
    const optimizedLocal = await optimizeParsedImage(parsedLocal, optimizeDims);
    return optimizedLocal === parsedLocal
      ? raw
      : bufferToImageDataUrl(optimizedLocal.buffer, optimizedLocal.mimeType);
  }

  const rawParsed = parseImageDataUrl(raw);
  if (!rawParsed) {
    throw new AppError(400, 'INVALID_IMAGE_DATA_URL', 'Uploaded image is not a valid image.');
  }
  const parsed = await optimizeParsedImage(rawParsed, optimizeDims);

  const folder = input.folder ?? 'drinks';
  const safeSlug =
    input.slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'asset';
  const safeMerchantId = input.merchantId
    ?.toLowerCase()
    .replace(/[^a-z0-9-]+/g, '');
  const prefix = safeMerchantId ? `merchants/${safeMerchantId}/${folder}` : folder;
  const objectKey = `${prefix}/${safeSlug}-${Date.now()}-${randomUUID().slice(0, 8)}.${parsed.extension}`;
  const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
  const bucket = encodeURIComponent(env.SUPABASE_STORAGE_BUCKET || 'drink-images');
  const uploadUrl = `${baseUrl}/storage/v1/object/${bucket}/${objectKey}`;

  const response = await fetchImpl(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      'Content-Type': parsed.mimeType,
      'x-upsert': 'true',
      'cache-control': '31536000'
    },
    body: new Uint8Array(parsed.buffer),
    signal: AbortSignal.timeout(STORAGE_FETCH_TIMEOUT_MS)
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new AppError(
      502,
      'STORAGE_UPLOAD_FAILED',
      `Unable to upload ${folder === 'banners' ? 'banner' : folder === 'foods' ? 'food' : folder === 'ingredients' ? 'ingredient' : folder === 'avatars' ? 'profile' : 'drink'} photo to Supabase Storage.`,
      {
        status: response.status,
        detail: detail.slice(0, 300)
      }
    );
  }

  return `${baseUrl}/storage/v1/object/public/${bucket}/${objectKey}`;
}

export async function resolveProductImagePath(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: {
    merchantId?: string;
    slug: string;
    imagePath: string | null | undefined;
    folder?: 'drinks' | 'foods';
    skipUpload?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  return resolveStorageImagePath(env, { ...input, folder: input.folder ?? 'drinks' }, fetchImpl);
}

export async function resolveBannerImagePath(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: {
    merchantId?: string;
    slug: string;
    imagePath: string | null | undefined;
    skipUpload?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  return resolveStorageImagePath(env, { ...input, folder: 'banners' }, fetchImpl);
}

export async function resolveIngredientImagePath(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: {
    merchantId?: string;
    itemCode: string;
    imagePath: string | null | undefined;
    skipUpload?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  return resolveStorageImagePath(
    env,
    {
      merchantId: input.merchantId,
      slug: input.itemCode,
      imagePath: input.imagePath,
      folder: 'ingredients',
      skipUpload: input.skipUpload
    },
    fetchImpl
  );
}

export async function resolveAvatarImagePath(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: {
    userId: string;
    avatarUrl: string | null | undefined;
    skipUpload?: boolean;
  },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  return resolveStorageImagePath(
    env,
    {
      slug: `avatar-${input.userId}`,
      imagePath: input.avatarUrl,
      folder: 'avatars',
      skipUpload: input.skipUpload
    },
    fetchImpl
  );
}

export interface ResponsiveImageResult {
  originalUrl: string;
  variants: { thumb?: string; medium?: string; large?: string };
  mimeType: string;
  width: number | null;
  height: number | null;
  byteSize: number | null;
}

/**
 * Generates responsive WebP variants (`thumb` 320px, `medium` 640px, `large` 1200px)
 * via sharp while preserving existing `/images/...` and trusted Supabase URLs untouched.
 */
export async function generateResponsiveImageVariants(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: {
    folder?: StorageFolder;
    merchantId?: string;
    slug: string;
    imagePath: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<ResponsiveImageResult> {
  const resolvedOriginal = await resolveStorageImagePath(
    env,
    {
      folder: input.folder ?? 'drinks',
      merchantId: input.merchantId,
      slug: input.slug,
      imagePath: input.imagePath
    },
    fetchImpl
  );
  if (!resolvedOriginal) {
    throw new AppError(400, 'INVALID_IMAGE_URL', 'Provide an image URL or upload.');
  }

  const parsed = parseImageDataUrl(input.imagePath);
  if (!parsed) {
    return {
      originalUrl: resolvedOriginal,
      variants: { thumb: resolvedOriginal, medium: resolvedOriginal, large: resolvedOriginal },
      mimeType: resolvedOriginal.endsWith('.png') ? 'image/png' : 'image/webp',
      width: null,
      height: null,
      byteSize: null
    };
  }

  let width: number | null = null;
  let height: number | null = null;
  const byteSize = parsed.buffer.length;
  let thumbUrl = resolvedOriginal;
  let mediumUrl = resolvedOriginal;
  const largeUrl = resolvedOriginal;

  try {
    const sharp = await getSharp();
    const meta = await sharp(parsed.buffer, SHARP_INPUT_LIMITS).metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;

    if (parsed.buffer.length > 256) {
      const makeVariant = async (maxDim: number, variantTag: string): Promise<string> => {
        const buf = await sharp(parsed.buffer, SHARP_INPUT_LIMITS)
          .rotate()
          .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer();
        const dataUrl = bufferToImageDataUrl(buf, 'image/webp');
        if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
          const uploaded = await resolveStorageImagePath(
            env,
            {
              folder: input.folder ?? 'drinks',
              merchantId: input.merchantId,
              slug: `${input.slug}-${variantTag}`,
              imagePath: dataUrl
            },
            fetchImpl
          );
          return uploaded ?? dataUrl;
        }
        return dataUrl;
      };

      const [t, m] = await Promise.all([makeVariant(320, 'thumb'), makeVariant(640, 'medium')]);
      thumbUrl = t;
      mediumUrl = m;
    }
  } catch {
    // Keep base resolved URL if buffer cannot be decoded (e.g., synthetic 1-byte Data URLs)
  }

  return {
    originalUrl: resolvedOriginal,
    variants: { thumb: thumbUrl, medium: mediumUrl, large: largeUrl },
    mimeType: parsed.mimeType,
    width,
    height,
    byteSize
  };
}

export interface PrivateEvidenceUploadResult {
  storageMode: 'db_private' | 'supabase_private';
  privateBucket: string | null;
  privateObjectKey: string | null;
  contentBase64: string | null;
  mimeType: string;
  width: number | null;
  height: number | null;
  byteSize: number;
}

type PrivateEvidenceStorageEnv = Pick<
  AppEnv,
  | 'SUPABASE_URL'
  | 'SUPABASE_SERVICE_ROLE_KEY'
  | 'SUPABASE_STORAGE_BUCKET'
  | 'SUPABASE_PRIVATE_EVIDENCE_BUCKET'
>;

export function resolvePrivateEvidenceBucketConfig(env: PrivateEvidenceStorageEnv):
  | { mode: 'db_private'; publicBucket: string }
  | {
      mode: 'supabase_private';
      baseUrl: string;
      serviceRoleKey: string;
      privateBucket: string;
      publicBucket: string;
    } {
  const publicBucket = (env.SUPABASE_STORAGE_BUCKET || 'drink-images').trim();
  const privateBucket = env.SUPABASE_PRIVATE_EVIDENCE_BUCKET?.trim() || null;

  if (!privateBucket) {
    // No separate private Supabase bucket configured -> always fall back to DB-backed private storage.
    // Never write checklist staff evidence into the public catalog bucket (SUPABASE_STORAGE_BUCKET).
    return { mode: 'db_private', publicBucket };
  }

  if (privateBucket === publicBucket) {
    throw new AppError(
      500,
      'PRIVATE_STORAGE_MISCONFIGURED',
      'SUPABASE_PRIVATE_EVIDENCE_BUCKET must be a dedicated non-public bucket distinct from SUPABASE_STORAGE_BUCKET.'
    );
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return { mode: 'db_private', publicBucket };
  }

  return {
    mode: 'supabase_private',
    baseUrl: env.SUPABASE_URL.replace(/\/+$/, ''),
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    privateBucket,
    publicBucket
  };
}

export async function assertPrivateSupabaseObjectUnauthenticatedDenied(
  cfg: { baseUrl: string; serviceRoleKey: string; privateBucket: string },
  objectKey: string,
  fetchImpl: typeof fetch = fetch,
  opts: { deleteOnLeak?: boolean } = {}
): Promise<void> {
  const encodedBucket = encodeURIComponent(cfg.privateBucket);
  const probeUrls = [
    `${cfg.baseUrl}/storage/v1/object/public/${encodedBucket}/${objectKey}`,
    `${cfg.baseUrl}/storage/v1/object/${encodedBucket}/${objectKey}`
  ];

  for (const probeUrl of probeUrls) {
    let probeRes: Response;
    try {
      probeRes = await fetchImpl(probeUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(STORAGE_FETCH_TIMEOUT_MS)
      });
    } catch {
      throw new AppError(
        502,
        'PRIVATE_STORAGE_VERIFICATION_FAILED',
        'Unable to verify unauthenticated access denial on private evidence bucket.'
      );
    }
    if (probeRes.ok) {
      if (opts.deleteOnLeak) {
        try {
          await fetchImpl(`${cfg.baseUrl}/storage/v1/object/${encodedBucket}/${objectKey}`, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${cfg.serviceRoleKey}`,
              apikey: cfg.serviceRoleKey
            },
            signal: AbortSignal.timeout(STORAGE_FETCH_TIMEOUT_MS)
          });
        } catch {
          // Best-effort cleanup of leaked object before failing safely
        }
      }
      throw new AppError(
        502,
        'PRIVATE_STORAGE_BUCKET_NOT_PRIVATE',
        'Configured SUPABASE_PRIVATE_EVIDENCE_BUCKET allowed unauthenticated HTTP read access; upload rejected safely.'
      );
    }
  }
}

export function buildPublicCatalogObjectUrl(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_STORAGE_BUCKET'>,
  objectKey: string
): string | null {
  if (!env.SUPABASE_URL || !objectKey) return null;
  const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
  const publicBucket = encodeURIComponent((env.SUPABASE_STORAGE_BUCKET || 'drink-images').trim());
  const normalizedKey = objectKey.replace(/^\/+/, '');
  return `${baseUrl}/storage/v1/object/public/${publicBucket}/${normalizedKey}`;
}

/**
 * Optimizes and stores sensitive staff evidence privately without exposing public CDN URLs.
 * Uses a dedicated private Supabase bucket when SUPABASE_PRIVATE_EVIDENCE_BUCKET is configured
 * (and verifies unauthenticated access is denied); otherwise stores optimized bytes privately
 * in PostgreSQL (`db_private`). Never stores evidence inside the public catalog bucket.
 */
export async function storePrivateEvidenceBuffer(
  env: PrivateEvidenceStorageEnv,
  input: {
    merchantId: string;
    branchId: string;
    slug: string;
    buffer: Buffer;
    mimeType: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<PrivateEvidenceUploadResult> {
  if (!input.buffer || input.buffer.length === 0) {
    throw new AppError(400, 'INVALID_IMAGE_DATA_URL', 'Evidence payload is empty.');
  }
  const normalizedMime =
    input.mimeType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : input.mimeType.toLowerCase();
  const rawParsed: ParsedImageDataUrl = {
    mimeType: normalizedMime,
    extension: EXT_BY_MIME[normalizedMime] ?? 'webp',
    buffer: input.buffer
  };
  const optimized = await optimizeParsedImage(rawParsed);
  let width: number | null = null;
  let height: number | null = null;
  try {
    const sharp = await getSharp();
    const meta = await sharp(optimized.buffer, SHARP_INPUT_LIMITS).metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;
  } catch {
    // Allow minimal synthetic image buffers in tests
  }

  const cfg = resolvePrivateEvidenceBucketConfig(env);
  if (cfg.mode === 'supabase_private') {
    const safeSlug =
      input.slug
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'evidence';
    const objectKey = `merchants/${input.merchantId}/branches/${input.branchId}/checklists/${safeSlug}-${Date.now()}-${randomUUID().slice(0, 8)}.${optimized.extension}`;
    const encodedBucket = encodeURIComponent(cfg.privateBucket);
    const uploadUrl = `${cfg.baseUrl}/storage/v1/object/${encodedBucket}/${objectKey}`;
    const response = await fetchImpl(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.serviceRoleKey}`,
        apikey: cfg.serviceRoleKey,
        'Content-Type': optimized.mimeType,
        'x-upsert': 'true',
        'cache-control': 'private, no-store'
      },
      body: new Uint8Array(optimized.buffer),
      signal: AbortSignal.timeout(STORAGE_FETCH_TIMEOUT_MS)
    });
    if (!response.ok) {
      throw new AppError(502, 'STORAGE_UPLOAD_FAILED', 'Unable to store private checklist evidence.');
    }

    await assertPrivateSupabaseObjectUnauthenticatedDenied(cfg, objectKey, fetchImpl, {
      deleteOnLeak: true
    });

    const readback = await fetchPrivateSupabaseObject(env, objectKey, fetchImpl, cfg.privateBucket);
    if (!readback || readback.buffer.length === 0) {
      throw new AppError(
        502,
        'PRIVATE_EVIDENCE_VERIFICATION_FAILED',
        'Uploaded private checklist evidence could not be read back with service credentials.'
      );
    }

    return {
      storageMode: 'supabase_private',
      privateBucket: cfg.privateBucket,
      privateObjectKey: objectKey,
      contentBase64: null,
      mimeType: optimized.mimeType,
      width,
      height,
      byteSize: optimized.buffer.length
    };
  }

  return {
    storageMode: 'db_private',
    privateBucket: null,
    privateObjectKey: null,
    contentBase64: bufferToImageDataUrl(optimized.buffer, optimized.mimeType),
    mimeType: optimized.mimeType,
    width,
    height,
    byteSize: optimized.buffer.length
  };
}

/**
 * Optimizes and stores sensitive staff evidence privately without exposing public CDN URLs.
 */
export async function storePrivateEvidenceImage(
  env: PrivateEvidenceStorageEnv,
  input: {
    merchantId: string;
    branchId: string;
    slug: string;
    imagePath: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<PrivateEvidenceUploadResult> {
  const rawParsed = parseImageDataUrl(input.imagePath);
  if (!rawParsed) {
    throw new AppError(
      400,
      'INVALID_IMAGE_DATA_URL',
      'Checklist evidence must be uploaded as a valid image payload.'
    );
  }
  return storePrivateEvidenceBuffer(
    env,
    {
      merchantId: input.merchantId,
      branchId: input.branchId,
      slug: input.slug,
      buffer: rawParsed.buffer,
      mimeType: rawParsed.mimeType
    },
    fetchImpl
  );
}

export async function fetchPrivateSupabaseObject(
  env: PrivateEvidenceStorageEnv,
  objectKey: string,
  fetchImpl: typeof fetch = fetch,
  bucketNameOverride?: string | null
): Promise<{ buffer: Buffer; contentType: string } | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const resolvedBucket =
    bucketNameOverride?.trim() ||
    env.SUPABASE_PRIVATE_EVIDENCE_BUCKET?.trim() ||
    env.SUPABASE_STORAGE_BUCKET ||
    'drink-images';
  const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
  const bucket = encodeURIComponent(resolvedBucket);
  const url = `${baseUrl}/storage/v1/object/${bucket}/${objectKey}`;
  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: env.SUPABASE_SERVICE_ROLE_KEY
    },
    signal: AbortSignal.timeout(STORAGE_FETCH_TIMEOUT_MS)
  });
  if (!res.ok) return null;
  const arr = await res.arrayBuffer();
  return {
    buffer: Buffer.from(arr),
    contentType: res.headers.get('content-type') || 'image/webp'
  };
}

function isAllowedLegacyEvidenceOrigin(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'NODE_ENV'>,
  rawUrl: string
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, 'INVALID_LEGACY_EVIDENCE_URL', 'Legacy evidence URL is malformed.');
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol === 'http:' && isLoopback && env.NODE_ENV !== 'production') {
    return parsed;
  }
  if (parsed.protocol === 'https:' && env.SUPABASE_URL) {
    const allowedOrigin = new URL(env.SUPABASE_URL).origin;
    if (parsed.origin === allowedOrigin) {
      return parsed;
    }
  }
  if (parsed.protocol === 'https:' && env.NODE_ENV === 'test' && parsed.pathname.includes('/storage/v1/object/public/')) {
    return parsed;
  }
  throw new AppError(
    400,
    'UNTRUSTED_LEGACY_EVIDENCE_ORIGIN',
    'Legacy checklist evidence migration only reads from the configured Supabase Storage origin or non-production local fixtures.'
  );
}

export async function fetchLegacyPublicEvidenceObject(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'NODE_ENV'>,
  legacyPublicUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ buffer: Buffer; mimeType: string }> {
  isAllowedLegacyEvidenceOrigin(env, legacyPublicUrl);
  const res = await fetchImpl(legacyPublicUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(STORAGE_FETCH_TIMEOUT_MS)
  });
  if (!res.ok) {
    throw new AppError(
      502,
      'LEGACY_EVIDENCE_FETCH_FAILED',
      `Unable to download legacy public evidence object (HTTP ${res.status}).`
    );
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length === 0) {
    throw new AppError(502, 'LEGACY_EVIDENCE_EMPTY', 'Downloaded legacy public evidence object was empty.');
  }
  const rawCt = (res.headers.get('content-type') || 'image/webp').split(';')[0]!.trim().toLowerCase();
  const mimeType = rawCt.startsWith('image/') ? rawCt : 'image/webp';
  return { buffer, mimeType };
}

export async function verifyPrivateStoredEvidenceObject(
  env: PrivateEvidenceStorageEnv,
  priv: {
    storageMode: 'db_private' | 'supabase_private' | 'legacy_public_revoked';
    privateBucket?: string | null;
    contentBase64: string | null;
    privateObjectKey: string | null;
    byteSize: number;
  },
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  if (priv.storageMode === 'db_private') {
    if (!priv.contentBase64) return false;
    const parsed = parseImageDataUrl(priv.contentBase64);
    return Boolean(parsed && parsed.buffer.length > 0 && parsed.buffer.length === priv.byteSize);
  }
  const publicBucket = (env.SUPABASE_STORAGE_BUCKET || 'drink-images').trim();
  if (
    priv.storageMode === 'supabase_private' &&
    priv.privateObjectKey &&
    priv.privateBucket &&
    priv.privateBucket !== publicBucket &&
    env.SUPABASE_URL &&
    env.SUPABASE_SERVICE_ROLE_KEY
  ) {
    const obj = await fetchPrivateSupabaseObject(
      env,
      priv.privateObjectKey,
      fetchImpl,
      priv.privateBucket
    );
    if (!obj || obj.buffer.length === 0 || obj.buffer.length !== priv.byteSize) {
      return false;
    }
    await assertPrivateSupabaseObjectUnauthenticatedDenied(
      {
        baseUrl: env.SUPABASE_URL.replace(/\/+$/, ''),
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
        privateBucket: priv.privateBucket
      },
      priv.privateObjectKey,
      fetchImpl
    );
    return true;
  }
  return false;
}

export async function revokeLegacyPublicEvidenceObject(
  env: Pick<
    AppEnv,
    'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET' | 'NODE_ENV'
  >,
  legacyPublicUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ revoked: true; verifyStatus: number }> {
  const parsed = isAllowedLegacyEvidenceOrigin(env, legacyPublicUrl);
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '[::1]';
  const configuredSupabaseOrigin = env.SUPABASE_URL ? new URL(env.SUPABASE_URL).origin : null;

  let deleteRes: Response;
  if (
    configuredSupabaseOrigin &&
    env.SUPABASE_SERVICE_ROLE_KEY &&
    parsed.origin === configuredSupabaseOrigin &&
    parsed.pathname.includes('/storage/v1/object/public/')
  ) {
    const match = /\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/.exec(parsed.pathname);
    if (!match) {
      throw new AppError(400, 'INVALID_LEGACY_PUBLIC_KEY', 'Could not parse bucket/object key from legacy URL.');
    }
    const baseUrl = env.SUPABASE_URL!.replace(/\/+$/, '');
    const deleteUrl = `${baseUrl}/storage/v1/object/${match[1]}/${match[2]}`;
    deleteRes = await fetchImpl(deleteUrl, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: env.SUPABASE_SERVICE_ROLE_KEY
      }
    });
  } else if (isLoopback && env.NODE_ENV !== 'production') {
    deleteRes = await fetchImpl(legacyPublicUrl, { method: 'DELETE' });
  } else if (env.NODE_ENV === 'test' && parsed.pathname.includes('/storage/v1/object/public/')) {
    deleteRes = await fetchImpl(legacyPublicUrl, { method: 'DELETE' });
  } else {
    throw new AppError(
      409,
      'SUPABASE_CREDENTIALS_REQUIRED_FOR_PUBLIC_REVOCATION',
      'Supabase Storage service-role credentials are required to revoke live public objects.'
    );
  }

  if (!deleteRes.ok && deleteRes.status !== 404) {
    throw new AppError(
      502,
      'LEGACY_PUBLIC_REVOCATION_FAILED',
      `Failed to revoke legacy public object (HTTP ${deleteRes.status}).`
    );
  }

  // Verify unauthenticated GET to the old public URL is now denied/absent
  const verifyRes = await fetchImpl(legacyPublicUrl, { method: 'GET' });
  if (verifyRes.ok) {
    throw new AppError(
      502,
      'LEGACY_PUBLIC_STILL_ACCESSIBLE',
      `Legacy public evidence URL still returned HTTP ${verifyRes.status} after revocation.`
    );
  }

  return { revoked: true, verifyStatus: verifyRes.status };
}
