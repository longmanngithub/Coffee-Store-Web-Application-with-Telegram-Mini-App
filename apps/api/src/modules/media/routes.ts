import { and, desc, eq, ne, or } from 'drizzle-orm';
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
import { mediaAssets, storefrontCollections } from '../../db/catalogRecipesSchema.js';
import { products, promoBanners } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, notFound } from '../../lib/errors.js';
import { generateResponsiveImageVariants } from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';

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
    altTextKm: row.altTextKm ?? null,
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

async function countAssetReferences(
  db: AppDb,
  merchantId: string,
  assetId: string,
  originalUrl: string
): Promise<number> {
  const [prodRefs, bannerRefs, colRefs] = await Promise.all([
    db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.merchantId, merchantId), eq(products.imagePath, originalUrl))),
    db
      .select({ id: promoBanners.id })
      .from(promoBanners)
      .where(and(eq(promoBanners.merchantId, merchantId), eq(promoBanners.imagePath, originalUrl))),
    db
      .select({ id: storefrontCollections.id })
      .from(storefrontCollections)
      .where(
        and(
          eq(storefrontCollections.merchantId, merchantId),
          or(
            eq(storefrontCollections.heroMediaAssetId, assetId),
            eq(storefrontCollections.heroImagePath, originalUrl)
          )
        )
      )
  ]);

  return prodRefs.length + bannerRefs.length + colRefs.length;
}

export function registerMediaRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get<{ Querystring: { folder?: string; tag?: string; includeArchived?: string } }>(
    '/api/staff/media',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'catalog.read'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const rows = await db
        .select()
        .from(mediaAssets)
        .where(
          request.query?.includeArchived === 'true'
            ? and(eq(mediaAssets.merchantId, merchantId), ne(mediaAssets.folder, 'checklists'))
            : and(
                eq(mediaAssets.merchantId, merchantId),
                eq(mediaAssets.isArchived, false),
                ne(mediaAssets.folder, 'checklists')
              )
        )
        .orderBy(desc(mediaAssets.createdAt));

      const folderFilter = request.query?.folder?.trim();
      const tagFilter = request.query?.tag?.trim().toLowerCase();

      const filtered = rows.filter((row) => {
        if (folderFilter && row.folder !== folderFilter) return false;
        if (tagFilter) {
          const tags = Array.isArray(row.tagsJson) ? row.tagsJson : [];
          if (!tags.some((t) => t.toLowerCase() === tagFilter)) return false;
        }
        return true;
      });

      const counts = await Promise.all(
        filtered.map((r) => countAssetReferences(db, merchantId, r.id, r.originalUrl))
      );

      return {
        assets: filtered.map((r, i) => mapMediaAssetDto(r, counts[i]))
      };
    }
  );

  fastify.post('/api/staff/media', async (request, reply) => {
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

    const processed = await generateResponsiveImageVariants(env, {
      folder:
        body.folder === 'banners'
          ? 'banners'
          : body.folder === 'foods'
            ? 'foods'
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
        altTextKm: body.altTextKm ?? null,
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

      const [updated] = await db
        .update(mediaAssets)
        .set({
          ...(body.folder !== undefined ? { folder: body.folder } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.altText !== undefined ? { altText: body.altText } : {}),
          ...(body.altTextKm !== undefined ? { altTextKm: body.altTextKm } : {}),
          ...(body.tags !== undefined ? { tagsJson: body.tags } : {}),
          ...(body.isArchived !== undefined ? { isArchived: body.isArchived } : {}),
          updatedAt: new Date()
        })
        .where(and(eq(mediaAssets.id, assetId), eq(mediaAssets.merchantId, merchantId)))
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
        .where(and(eq(mediaAssets.id, assetId), eq(mediaAssets.merchantId, merchantId)))
        .limit(1);
      if (!existing) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Media asset not found.');
      }

      const processed = await generateResponsiveImageVariants(env, {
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
            ...(body.altTextKm !== undefined ? { altTextKm: body.altTextKm } : {}),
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

        await tx
          .update(storefrontCollections)
          .set({ heroImagePath: processed.originalUrl, updatedAt: new Date() })
          .where(
            and(
              eq(storefrontCollections.merchantId, merchantId),
              or(
                eq(storefrontCollections.heroMediaAssetId, assetId),
                eq(storefrontCollections.heroImagePath, existing.originalUrl)
              )
            )
          );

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
        .where(and(eq(mediaAssets.id, assetId), eq(mediaAssets.merchantId, merchantId)))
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
        .where(and(eq(mediaAssets.id, assetId), eq(mediaAssets.merchantId, merchantId), ne(mediaAssets.id, '00000000-0000-0000-0000-000000000000')));

      return { ok: true };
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
