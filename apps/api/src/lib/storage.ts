import { randomUUID } from 'node:crypto';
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

/**
 * Uploads base64 Data URLs to Supabase Storage when SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are configured (production), returning a public CDN URL.
 * Falls back to keeping the Data URL in local dev/test when storage credentials are absent.
 */
export async function resolveProductImagePath(
  env: Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_SERVICE_ROLE_KEY' | 'SUPABASE_STORAGE_BUCKET'>,
  input: { slug: string; imagePath: string | null | undefined },
  fetchImpl: typeof fetch = fetch
): Promise<string | null> {
  const raw = input.imagePath?.trim();
  if (!raw) {
    return null;
  }

  if (!raw.startsWith('data:image/')) {
    return raw;
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return raw;
  }

  const parsed = parseImageDataUrl(raw);
  if (!parsed) {
    throw new AppError(400, 'INVALID_IMAGE_DATA_URL', 'Uploaded drink photo is not a valid image.');
  }

  const safeSlug =
    input.slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'drink';
  const objectKey = `drinks/${safeSlug}-${Date.now()}-${randomUUID().slice(0, 8)}.${parsed.extension}`;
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
    throw new AppError(502, 'STORAGE_UPLOAD_FAILED', 'Unable to upload drink photo to Supabase Storage.', {
      status: response.status,
      detail: detail.slice(0, 300)
    });
  }

  return `${baseUrl}/storage/v1/object/public/${bucket}/${objectKey}`;
}
