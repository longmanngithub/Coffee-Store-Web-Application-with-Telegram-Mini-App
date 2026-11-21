import { describe, expect, it, vi } from 'vitest';
import { resolveBannerImagePath, resolveProductImagePath } from '../src/lib/storage.js';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('resolveProductImagePath', () => {
  it('passes through null, external URLs, and data URLs when Supabase Storage is not configured', async () => {
    const unconfiguredEnv = {
      SUPABASE_URL: undefined,
      SUPABASE_SERVICE_ROLE_KEY: undefined,
      SUPABASE_STORAGE_BUCKET: 'drink-images'
    };

    await expect(
      resolveProductImagePath(unconfiguredEnv, { slug: 'latte', imagePath: null })
    ).resolves.toBeNull();

    await expect(
      resolveProductImagePath(unconfiguredEnv, {
        slug: 'latte',
        imagePath: 'https://cdn.example.com/latte.webp'
      })
    ).resolves.toBe('https://cdn.example.com/latte.webp');

    await expect(
      resolveProductImagePath(unconfiguredEnv, { slug: 'latte', imagePath: SAMPLE_PNG_DATA_URL })
    ).resolves.toBe(SAMPLE_PNG_DATA_URL);
  });

  it('uploads data URLs to Supabase Storage when configured and returns public URL', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ Key: 'drink-images/drinks/pandan-cloud.png' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    const configuredEnv = {
      SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'drink-images'
    };

    const result = await resolveProductImagePath(
      configuredEnv,
      { slug: 'Pandan Cloud!', imagePath: SAMPLE_PNG_DATA_URL },
      fetchMock
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(
      /^https:\/\/ekggdqycwigwiqrqdkho\.supabase\.co\/storage\/v1\/object\/drink-images\/drinks\/pandan-cloud-\d+-[a-f0-9]+\.png$/
    );
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer test-service-role-key',
      apikey: 'test-service-role-key',
      'Content-Type': 'image/png',
      'x-upsert': 'true'
    });
    expect(result).toMatch(
      /^https:\/\/ekggdqycwigwiqrqdkho\.supabase\.co\/storage\/v1\/object\/public\/drink-images\/drinks\/pandan-cloud-\d+-[a-f0-9]+\.png$/
    );
  });

  it('uploads banner data URLs under banners/ folder in Supabase Storage', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ Key: 'drink-images/banners/banner-1.png' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    const configuredEnv = {
      SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'drink-images'
    };

    const result = await resolveBannerImagePath(
      configuredEnv,
      { slug: 'banner-1', imagePath: SAMPLE_PNG_DATA_URL },
      fetchMock
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(
      /^https:\/\/ekggdqycwigwiqrqdkho\.supabase\.co\/storage\/v1\/object\/drink-images\/banners\/banner-1-\d+-[a-f0-9]+\.png$/
    );
    expect(result).toMatch(
      /^https:\/\/ekggdqycwigwiqrqdkho\.supabase\.co\/storage\/v1\/object\/public\/drink-images\/banners\/banner-1-\d+-[a-f0-9]+\.png$/
    );
  });

  it('throws STORAGE_UPLOAD_FAILED when Supabase Storage rejects the upload', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Bucket not found', { status: 404 }));

    await expect(
      resolveProductImagePath(
        {
          SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
          SUPABASE_STORAGE_BUCKET: 'drink-images'
        },
        { slug: 'latte', imagePath: SAMPLE_PNG_DATA_URL },
        fetchMock
      )
    ).rejects.toMatchObject({ code: 'STORAGE_UPLOAD_FAILED', statusCode: 502 });
  });

  it('rejects plaintext http://, protocol-relative //, and untrusted external origins when SUPABASE_URL is configured', async () => {
    const configuredEnv = {
      SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      SUPABASE_STORAGE_BUCKET: 'drink-images'
    };

    await expect(
      resolveProductImagePath(configuredEnv, {
        slug: 'latte',
        imagePath: 'http://evil.example/latte.png'
      })
    ).rejects.toMatchObject({ code: 'INVALID_IMAGE_URL', statusCode: 400 });

    await expect(
      resolveProductImagePath(configuredEnv, {
        slug: 'latte',
        imagePath: '//evil.example/latte.png'
      })
    ).rejects.toMatchObject({ code: 'INVALID_IMAGE_URL', statusCode: 400 });

    await expect(
      resolveProductImagePath(configuredEnv, {
        slug: 'latte',
        imagePath: 'https://evil.example/track.png'
      })
    ).rejects.toMatchObject({ code: 'UNTRUSTED_IMAGE_ORIGIN', statusCode: 400 });

    const trustedUrl =
      'https://ekggdqycwigwiqrqdkho.supabase.co/storage/v1/object/public/drink-images/drinks/latte.webp';
    await expect(
      resolveProductImagePath(configuredEnv, { slug: 'latte', imagePath: trustedUrl })
    ).resolves.toBe(trustedUrl);
  });
});
