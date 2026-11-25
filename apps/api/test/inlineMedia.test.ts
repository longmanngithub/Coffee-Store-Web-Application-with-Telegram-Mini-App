import { describe, expect, it } from 'vitest';
import {
  isInlineImageProxyUrl,
  parseImageDataUrl,
  toCacheableImageUrl
} from '../src/lib/storage.js';

describe('Inline media cacheable URL helper', () => {
  it('rewrites inline data:image URLs to immutable /api/media/inline paths while preserving CDN & static URLs', () => {
    const productId = '11111111-1111-4111-8111-111111111111';
    const sampleDataUrl =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

    const proxied = toCacheableImageUrl(
      sampleDataUrl,
      'product',
      productId,
      '2026-11-25T10:00:00.000Z'
    );
    expect(proxied).toMatch(/^\/api\/media\/inline\/product\/11111111-1111-4111-8111-111111111111\?v=\d+$/);
    expect(isInlineImageProxyUrl(proxied)).toBe(true);

    expect(
      toCacheableImageUrl(
        'https://proj.supabase.co/storage/v1/object/public/drink-images/drinks/latte.webp',
        'product',
        productId
      )
    ).toBe('https://proj.supabase.co/storage/v1/object/public/drink-images/drinks/latte.webp');
    expect(toCacheableImageUrl('/images/drinks/latte.webp', 'product', productId)).toBe(
      '/images/drinks/latte.webp'
    );
    expect(toCacheableImageUrl(null, 'product', productId)).toBeNull();
    expect(isInlineImageProxyUrl('/images/drinks/latte.webp')).toBe(false);

    const parsed = parseImageDataUrl(sampleDataUrl);
    expect(parsed?.mimeType).toBe('image/webp');
    expect(parsed?.buffer.length).toBeGreaterThan(0);
  });
});
