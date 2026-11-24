import { describe, expect, it, vi } from 'vitest';
import {
  resolveBannerImagePath,
  resolveProductImagePath,
  storePrivateEvidenceBuffer
} from '../src/lib/storage.js';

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

describe('storePrivateEvidenceBuffer', () => {
  const SAMPLE_BYTES = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );

  it('uses db_private fallback when SUPABASE_PRIVATE_EVIDENCE_BUCKET is unset even if public catalog bucket env vars are set', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const res = await storePrivateEvidenceBuffer(
      {
        SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        SUPABASE_STORAGE_BUCKET: 'drink-images',
        SUPABASE_PRIVATE_EVIDENCE_BUCKET: undefined
      },
      {
        merchantId: 'merchant-1',
        branchId: 'branch-1',
        slug: 'ev-1',
        buffer: SAMPLE_BYTES,
        mimeType: 'image/png'
      },
      fetchMock
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.storageMode).toBe('db_private');
    expect(res.privateBucket).toBeNull();
    expect(res.privateObjectKey).toBeNull();
    expect(res.contentBase64).toMatch(/^data:image\/png;base64,/);
  });

  it('fails safely with PRIVATE_STORAGE_MISCONFIGURED if SUPABASE_PRIVATE_EVIDENCE_BUCKET matches SUPABASE_STORAGE_BUCKET', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(
      storePrivateEvidenceBuffer(
        {
          SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
          SUPABASE_STORAGE_BUCKET: 'drink-images',
          SUPABASE_PRIVATE_EVIDENCE_BUCKET: 'drink-images'
        },
        {
          merchantId: 'merchant-1',
          branchId: 'branch-1',
          slug: 'ev-2',
          buffer: SAMPLE_BYTES,
          mimeType: 'image/png'
        },
        fetchMock
      )
    ).rejects.toMatchObject({ code: 'PRIVATE_STORAGE_MISCONFIGURED', statusCode: 500 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stores evidence in dedicated SUPABASE_PRIVATE_EVIDENCE_BUCKET and verifies unauthenticated denial + service readback', async () => {
    const uploadedObjects = new Map<string, Buffer>();
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const urlStr = String(url);
      const headers = new Headers(init?.headers);
      const hasAuth = headers.get('Authorization') === 'Bearer test-service-role-key';
      if (init?.method === 'POST' && urlStr.includes('/storage/v1/object/staff-private-evidence/')) {
        expect(urlStr).not.toContain('drink-images');
        const bodyBuf = Buffer.from(init.body as Uint8Array);
        uploadedObjects.set(urlStr, bodyBuf);
        return new Response(JSON.stringify({ Key: 'ok' }), { status: 200 });
      }
      if (urlStr.includes('/storage/v1/object/public/staff-private-evidence/')) {
        return new Response('Bucket not public', { status: 400 });
      }
      if (urlStr.includes('/storage/v1/object/staff-private-evidence/')) {
        if (!hasAuth) {
          return new Response('Unauthorized', { status: 401 });
        }
        const buf = uploadedObjects.get(urlStr);
        return buf
          ? new Response(new Uint8Array(buf), {
              status: 200,
              headers: { 'Content-Type': 'image/png' }
            })
          : new Response('Not found', { status: 404 });
      }
      return new Response('Unexpected', { status: 404 });
    });

    const res = await storePrivateEvidenceBuffer(
      {
        SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
        SUPABASE_STORAGE_BUCKET: 'drink-images',
        SUPABASE_PRIVATE_EVIDENCE_BUCKET: 'staff-private-evidence'
      },
      {
        merchantId: 'merchant-1',
        branchId: 'branch-1',
        slug: 'ev-3',
        buffer: SAMPLE_BYTES,
        mimeType: 'image/png'
      },
      fetchMock
    );

    expect(res.storageMode).toBe('supabase_private');
    expect(res.privateBucket).toBe('staff-private-evidence');
    expect(res.privateObjectKey).toContain('merchants/merchant-1/branches/branch-1/checklists/');
    expect(res.contentBase64).toBeNull();
  });

  it('deletes object and fails safely if dedicated bucket unexpectedly allows unauthenticated GET', async () => {
    let deletedLeaked = false;
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const urlStr = String(url);
      if (init?.method === 'POST') {
        return new Response('{}', { status: 200 });
      }
      if (init?.method === 'DELETE' && urlStr.includes('/storage/v1/object/public-oops/')) {
        deletedLeaked = true;
        return new Response('{}', { status: 200 });
      }
      if (urlStr.includes('/storage/v1/object/public/public-oops/')) {
        // Simulates misconfigured public bucket returning 200 without credentials!
        return new Response(SAMPLE_BYTES, { status: 200 });
      }
      return new Response('Denied', { status: 403 });
    });

    await expect(
      storePrivateEvidenceBuffer(
        {
          SUPABASE_URL: 'https://ekggdqycwigwiqrqdkho.supabase.co',
          SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
          SUPABASE_STORAGE_BUCKET: 'drink-images',
          SUPABASE_PRIVATE_EVIDENCE_BUCKET: 'public-oops'
        },
        {
          merchantId: 'merchant-1',
          branchId: 'branch-1',
          slug: 'ev-4',
          buffer: SAMPLE_BYTES,
          mimeType: 'image/png'
        },
        fetchMock
      )
    ).rejects.toMatchObject({ code: 'PRIVATE_STORAGE_BUCKET_NOT_PRIVATE', statusCode: 502 });

    expect(deletedLeaked).toBe(true);
  });
});
