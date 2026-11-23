import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { AppEnv } from '../config/env.js';
import { AppError } from './errors.js';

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
export async function optimizeParsedImage(parsed: ParsedImageDataUrl): Promise<ParsedImageDataUrl> {
  if (parsed.buffer.length <= 256) {
    return parsed;
  }
  try {
    const webpBuffer = await sharp(parsed.buffer)
      .rotate()
      .resize({
        width: 1200,
        height: 1200,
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

export type StorageFolder = 'drinks' | 'foods' | 'banners';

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

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    const parsedLocal = parseImageDataUrl(raw);
    if (!parsedLocal) {
      return raw;
    }
    const optimizedLocal = await optimizeParsedImage(parsedLocal);
    return optimizedLocal === parsedLocal
      ? raw
      : bufferToImageDataUrl(optimizedLocal.buffer, optimizedLocal.mimeType);
  }

  const rawParsed = parseImageDataUrl(raw);
  if (!rawParsed) {
    throw new AppError(400, 'INVALID_IMAGE_DATA_URL', 'Uploaded image is not a valid image.');
  }
  const parsed = await optimizeParsedImage(rawParsed);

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
    body: new Uint8Array(parsed.buffer)
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new AppError(
      502,
      'STORAGE_UPLOAD_FAILED',
      `Unable to upload ${folder === 'banners' ? 'banner' : folder === 'foods' ? 'food' : 'drink'} photo to Supabase Storage.`,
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
    const meta = await sharp(parsed.buffer).metadata();
    width = meta.width ?? null;
    height = meta.height ?? null;

    if (parsed.buffer.length > 256) {
      const makeVariant = async (maxDim: number, variantTag: string): Promise<string> => {
        const buf = await sharp(parsed.buffer)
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
