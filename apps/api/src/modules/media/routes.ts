import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createMediaAssetSchema,
  replaceMediaAssetSchema,
  updateMediaAssetSchema,
  type MediaAssetDto,
  type MediaFolder
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { mediaAssets, productBundles } from '../../db/catalogRecipesSchema.js';
import { inventoryItems } from '../../db/inventoryProcurementSchema.js';
import { authUsers, customers, products, promoBanners } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, notFound, badRequest } from '../../lib/errors.js';
import {
  generateResponsiveImageVariants,
  parseImageDataUrl,
  type InlineImageKind
} from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import { resolveRuntimeStorageEnv } from '../integrations/adapters.js';
import type { IntegrationRuntimeResolver } from '../integrations/runtime.js';

function mapMediaAssetDto(
  row: typeof mediaAssets.$inferSelect,
  referenceCount?: number
): MediaAssetDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    folder: row.folder as MediaFolder,
    title: row.title,
    altText: row.altText,
    altTextKh: row.altTextKh ?? null,
    tags: Array.isArray(row.tagsJson) ? row.tagsJson : [],
    originalUrl: row.originalUrl,
    variants: row.variantsJson ?? {},
    mimeType: row.mimeType,
    width: row.width ?? null,
    height: row.height ?? null,
    byteSize: row.byteSize ?? null,
    isArchived: row.isArchived,
    ...(referenceCount !== undefined ? { referenceCount } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

async function batchCountAssetReferences(
  db: AppDb,
  merchantId: string,
  originalUrls: readonly string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const uniqueUrls = Array.from(new Set(originalUrls.filter((u) => u.length > 0)));
  if (uniqueUrls.length === 0) {
    return counts;
  }

  const [prodRows, bannerRows] = await Promise.all([
    db
      .select({
        imagePath: products.imagePath,
        cnt: sql<number>`count(*)::int`
      })
      .from(products)
      .where(and(eq(products.merchantId, merchantId), inArray(products.imagePath, uniqueUrls)))
      .groupBy(products.imagePath),
    db
      .select({
        imagePath: promoBanners.imagePath,
        cnt: sql<number>`count(*)::int`
      })
      .from(promoBanners)
      .where(
        and(eq(promoBanners.merchantId, merchantId), inArray(promoBanners.imagePath, uniqueUrls))
      )
      .groupBy(promoBanners.imagePath)
  ]);

  for (const row of prodRows) {
    if (row.imagePath) {
      counts.set(row.imagePath, (counts.get(row.imagePath) ?? 0) + Number(row.cnt));
    }
  }
  for (const row of bannerRows) {
    if (row.imagePath) {
      counts.set(row.imagePath, (counts.get(row.imagePath) ?? 0) + Number(row.cnt));
    }
  }
  return counts;
}

async function countAssetReferences(
  db: AppDb,
  merchantId: string,
  _assetId: string,
  originalUrl: string
): Promise<number> {
  const counts = await batchCountAssetReferences(db, merchantId, [originalUrl]);
  return counts.get(originalUrl) ?? 0;
}

export function registerMediaRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  integrationResolver?: IntegrationRuntimeResolver
): void {
  fastify.get<{ Querystring: { folder?: string; tag?: string; includeArchived?: string } }>(
    '/api/staff/media',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'catalog.read'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const folderFilter = request.query?.folder?.trim();
      const tagFilter = request.query?.tag?.trim().toLowerCase();

      const conditions = [
        eq(mediaAssets.merchantId, merchantId),
        ne(mediaAssets.folder, 'checklists'),
        ...(request.query?.includeArchived === 'true' ? [] : [eq(mediaAssets.isArchived, false)]),
        ...(folderFilter ? [eq(mediaAssets.folder, folderFilter as MediaFolder)] : [])
      ];

      const rows = await db
        .select()
        .from(mediaAssets)
        .where(and(...conditions))
        .orderBy(desc(mediaAssets.createdAt))
        .limit(200);

      const filtered = tagFilter
        ? rows.filter((row) => {
            const tags = Array.isArray(row.tagsJson) ? row.tagsJson : [];
            return tags.some((t) => t.toLowerCase() === tagFilter);
          })
        : rows;

      const refCountMap = await batchCountAssetReferences(
        db,
        merchantId,
        filtered.map((r) => r.originalUrl)
      );

      return {
        assets: filtered.map((r) => mapMediaAssetDto(r, refCountMap.get(r.originalUrl) ?? 0))
      };
    }
  );

  fastify.post('/api/staff/media', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'catalog.promotions.manage', 'merchant.settings.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createMediaAssetSchema, request.body);
    if (body.folder === 'checklists') {
      throw conflict(
        'PRIVATE_EVIDENCE_USE_CHECKLIST_UPLOAD',
        'Checklist staff evidence must be uploaded via the private checklist evidence endpoint.'
      );
    }

    const storageEnv = await resolveRuntimeStorageEnv(integrationResolver, env, merchantId);
    const processed = await generateResponsiveImageVariants(storageEnv, {
      folder:
        body.folder === 'banners'
          ? 'banners'
          : body.folder === 'foods'
            ? 'foods'
            : body.folder === 'ingredients'
              ? 'ingredients'
              : 'drinks',
      merchantId,
      slug: body.title,
      imagePath: body.imagePath
    });

    const [created] = await db
      .insert(mediaAssets)
      .values({
        merchantId,
        folder: body.folder,
        title: body.title,
        altText: body.altText,
        altTextKh: body.altTextKh ?? null,
        tagsJson: body.tags,
        originalUrl: processed.originalUrl,
        variantsJson: processed.variants,
        mimeType: processed.mimeType,
        width: processed.width,
        height: processed.height,
        byteSize: processed.byteSize,
        uploadedByUserId: scoped.staff.staffUserId
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'media.asset.uploaded',
      targetType: 'media_asset',
      targetId: created!.id,
      metadata: { folder: body.folder, title: body.title }
    });

    return reply.status(201).send({ asset: mapMediaAssetDto(created!, 0) });
  });

  fastify.patch<{ Params: { assetId: string } }>(
    '/api/staff/media/:assetId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'catalog.promotions.manage', 'merchant.settings.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const assetId = parseUuid(request.params.assetId, 'assetId');
      const body = parseBody(updateMediaAssetSchema, request.body);

      if (body.folder === 'checklists') {
        throw badRequest(
          'INVALID_MEDIA_FOLDER',
          'Catalog media assets cannot be moved into the private checklists folder.'
        );
      }

      const [updated] = await db
        .update(mediaAssets)
        .set({
          ...(body.folder !== undefined ? { folder: body.folder } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.altText !== undefined ? { altText: body.altText } : {}),
          ...(body.altTextKh !== undefined ? { altTextKh: body.altTextKh } : {}),
          ...(body.tags !== undefined ? { tagsJson: body.tags } : {}),
          ...(body.isArchived !== undefined ? { isArchived: body.isArchived } : {}),
          updatedAt: new Date()
        })
        .where(
          and(
            eq(mediaAssets.id, assetId),
            eq(mediaAssets.merchantId, merchantId),
            ne(mediaAssets.folder, 'checklists')
          )
        )
        .returning();

      if (!updated) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Media asset not found.');
      }

      const refCount = await countAssetReferences(db, merchantId, updated.id, updated.originalUrl);
      return { asset: mapMediaAssetDto(updated, refCount) };
    }
  );

  fastify.post<{ Params: { assetId: string } }>(
    '/api/staff/media/:assetId/replace',
    { bodyLimit: 4 * 1024 * 1024 },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'catalog.promotions.manage', 'merchant.settings.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const assetId = parseUuid(request.params.assetId, 'assetId');
      const body = parseBody(replaceMediaAssetSchema, request.body);

      const [existing] = await db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, assetId),
            eq(mediaAssets.merchantId, merchantId),
            ne(mediaAssets.folder, 'checklists')
          )
        )
        .limit(1);
      if (!existing) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Media asset not found.');
      }

      const storageEnv = await resolveRuntimeStorageEnv(integrationResolver, env, merchantId);
      const processed = await generateResponsiveImageVariants(storageEnv, {
        folder:
          existing.folder === 'banners'
            ? 'banners'
            : existing.folder === 'foods'
              ? 'foods'
              : 'drinks',
        merchantId,
        slug: existing.title,
        imagePath: body.imagePath
      });

      const updated = await db.transaction(async (tx) => {
        const [saved] = await tx
          .update(mediaAssets)
          .set({
            originalUrl: processed.originalUrl,
            variantsJson: processed.variants,
            mimeType: processed.mimeType,
            width: processed.width,
            height: processed.height,
            byteSize: processed.byteSize,
            ...(body.altText !== undefined ? { altText: body.altText } : {}),
            ...(body.altTextKh !== undefined ? { altTextKh: body.altTextKh } : {}),
            updatedAt: new Date()
          })
          .where(and(eq(mediaAssets.id, assetId), eq(mediaAssets.merchantId, merchantId)))
          .returning();

        // Propagate safe asset replacement to referencing entities of the same merchant only.
        if (existing.originalUrl !== processed.originalUrl) {
          await tx
            .update(products)
            .set({ imagePath: processed.originalUrl, updatedAt: new Date() })
            .where(
              and(
                eq(products.merchantId, merchantId),
                eq(products.imagePath, existing.originalUrl)
              )
            );
          await tx
            .update(promoBanners)
            .set({ imagePath: processed.originalUrl, updatedAt: new Date() })
            .where(
              and(
                eq(promoBanners.merchantId, merchantId),
                eq(promoBanners.imagePath, existing.originalUrl)
              )
            );
        }

        return saved!;
      });

      const refCount = await countAssetReferences(db, merchantId, updated.id, updated.originalUrl);
      return { asset: mapMediaAssetDto(updated, refCount) };
    }
  );

  fastify.delete<{ Params: { assetId: string }; Querystring: { force?: string } }>(
    '/api/staff/media/:assetId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.write', 'catalog.promotions.manage']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const assetId = parseUuid(request.params.assetId, 'assetId');

      const [existing] = await db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, assetId),
            eq(mediaAssets.merchantId, merchantId),
            ne(mediaAssets.folder, 'checklists')
          )
        )
        .limit(1);
      if (!existing) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Media asset not found.');
      }

      const refCount = await countAssetReferences(db, merchantId, existing.id, existing.originalUrl);
      if (refCount > 0 && request.query?.force !== 'true') {
        throw conflict(
          'ASSET_IN_USE',
          `This image is referenced by ${refCount} active menu or storefront item(s). Replace it instead or pass force=true.`,
          { referenceCount: refCount }
        );
      }

      await db
        .delete(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, assetId),
            eq(mediaAssets.merchantId, merchantId),
            ne(mediaAssets.folder, 'checklists'),
            ne(mediaAssets.id, '00000000-0000-0000-0000-000000000000')
          )
        );

      return { ok: true };
    }
  );

  const ALLOWED_INLINE_KINDS = new Set<InlineImageKind>([
    'product',
    'ingredient',
    'banner',
    'bundle',
    'staff-avatar',
    'customer-avatar'
  ]);
  const STAFF_TEXT_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

  fastify.get<{ Params: { kind: string; id: string }; Querystring: { v?: string } }>(
    '/api/media/inline/:kind/:id',
    { config: { rateLimit: false } },
    async (request, reply) => {
      const kind = request.params.kind as InlineImageKind;
      if (!ALLOWED_INLINE_KINDS.has(kind)) {
        throw badRequest('INVALID_MEDIA_KIND', 'Unsupported inline media category.');
      }

      const rawId = request.params.id;
      const entityId =
        kind === 'staff-avatar'
          ? (() => {
              if (!STAFF_TEXT_ID_RE.test(rawId)) {
                throw badRequest('INVALID_USER_ID', 'Invalid staff user ID format.');
              }
              return rawId;
            })()
          : parseUuid(rawId, 'id');

      let rawDataUrl: string | null = null;
      let updatedAt: Date | null = null;

      if (kind === 'product') {
        const [row] = await db
          .select({ imagePath: products.imagePath, updatedAt: products.updatedAt })
          .from(products)
          .where(eq(products.id, entityId))
          .limit(1);
        rawDataUrl = row?.imagePath ?? null;
        updatedAt = row?.updatedAt ?? null;
      } else if (kind === 'ingredient') {
        const [row] = await db
          .select({ imagePath: inventoryItems.imagePath, updatedAt: inventoryItems.updatedAt })
          .from(inventoryItems)
          .where(eq(inventoryItems.id, entityId))
          .limit(1);
        rawDataUrl = row?.imagePath ?? null;
        updatedAt = row?.updatedAt ?? null;
      } else if (kind === 'banner') {
        const [row] = await db
          .select({ imagePath: promoBanners.imagePath, updatedAt: promoBanners.updatedAt })
          .from(promoBanners)
          .where(eq(promoBanners.id, entityId))
          .limit(1);
        rawDataUrl = row?.imagePath ?? null;
        updatedAt = row?.updatedAt ?? null;
      } else if (kind === 'bundle') {
        const [row] = await db
          .select({ imagePath: productBundles.imagePath, updatedAt: productBundles.updatedAt })
          .from(productBundles)
          .where(eq(productBundles.id, entityId))
          .limit(1);
        rawDataUrl = row?.imagePath ?? null;
        updatedAt = row?.updatedAt ?? null;
      } else if (kind === 'staff-avatar') {
        const [row] = await db
          .select({ imagePath: authUsers.image, updatedAt: authUsers.updatedAt })
          .from(authUsers)
          .where(eq(authUsers.id, entityId))
          .limit(1);
        rawDataUrl = row?.imagePath ?? null;
        updatedAt = row?.updatedAt ?? null;
      } else {
        const [row] = await db
          .select({ imagePath: customers.avatarUrl, updatedAt: customers.updatedAt })
          .from(customers)
          .where(eq(customers.id, entityId))
          .limit(1);
        rawDataUrl = row?.imagePath ?? null;
        updatedAt = row?.updatedAt ?? null;
      }

      if (!rawDataUrl || !rawDataUrl.startsWith('data:image/')) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Inline image not found.');
      }

      const parsed = parseImageDataUrl(rawDataUrl);
      if (!parsed) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Inline image payload is invalid.');
      }

      const etagHash = createHash('sha1')
        .update(`${kind}:${entityId}:${updatedAt?.getTime() ?? 0}:`)
        .update(parsed.buffer)
        .digest('base64url')
        .slice(0, 20);
      const etag = `"${etagHash}"`;

      const ifNoneMatch = request.headers['if-none-match'];
      if (typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').some((t) => t.trim() === etag)) {
        return reply.code(304).send();
      }

      const hasVersion = Boolean(request.query?.v);
      reply.header('Content-Type', parsed.mimeType);
      reply.header('ETag', etag);
      reply.header(
        'Cache-Control',
        hasVersion
          ? 'public, max-age=31536000, immutable'
          : 'public, max-age=3600, stale-while-revalidate=86400'
      );
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cross-Origin-Resource-Policy', 'same-site');
      return reply.send(parsed.buffer);
    }
  );

  fastify.get<{ Params: { assetId: string } }>('/api/media/:assetId', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const assetId = parseUuid(request.params.assetId, 'assetId');
    const [asset] = await db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.id, assetId),
          eq(mediaAssets.merchantId, merchant.merchantId),
          eq(mediaAssets.isArchived, false),
          ne(mediaAssets.folder, 'checklists')
        )
      )
      .limit(1);
    if (!asset) {
      throw notFound('MEDIA_ASSET_NOT_FOUND', 'Media asset not found.');
    }
    return { asset: mapMediaAssetDto(asset) };
  });
}
