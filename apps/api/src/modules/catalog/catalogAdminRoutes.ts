import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  bulkCatalogImportSchema,
  createPromoBannerSchema,
  reorderCatalogItemsSchema,
  updatePromoBannerSchema,
  type PromoBannerDto,
  type TemperatureMode
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { categories, products, promoBanners } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { conflict, notFound } from '../../lib/errors.js';
import {
  isInlineImageProxyUrl,
  resolveBannerImagePath,
  toCacheableImageUrl
} from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';

function mapStaffBannerDto(row: typeof promoBanners.$inferSelect): PromoBannerDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    slug: row.slug,
    imagePath: toCacheableImageUrl(row.imagePath, 'banner', row.id, row.updatedAt),
    alt: row.alt,
    subtitle: row.subtitle ?? null,
    ctaLabel: row.ctaLabel,
    ctaAriaLabel: row.ctaAriaLabel,
    theme: row.theme as PromoBannerDto['theme'],
    actionType: row.actionType as PromoBannerDto['actionType'],
    actionTarget: row.actionTarget,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    translationsJson: row.translationsJson ?? null
  };
}

export function registerDomain2CatalogRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  // Batch reorder categories, products, or promo banners
  fastify.post('/api/staff/catalog/reorder', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.write', 'catalog.promotions.manage']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(reorderCatalogItemsSchema, request.body);

    const targetTable =
      body.kind === 'categories'
        ? categories
        : body.kind === 'banners'
          ? promoBanners
          : products;

    const existingRows = await db
      .select({ id: targetTable.id })
      .from(targetTable)
      .where(and(eq(targetTable.merchantId, merchantId), inArray(targetTable.id, body.orderedIds)));

    const ownedSet = new Set(existingRows.map((r) => r.id));
    const filteredIds = body.orderedIds.filter((id) => ownedSet.has(id));

    await db.transaction(async (tx) => {
      for (let i = 0; i < filteredIds.length; i++) {
        await tx
          .update(targetTable)
          .set({ sortOrder: (i + 1) * 10, updatedAt: new Date() })
          .where(and(eq(targetTable.id, filteredIds[i]!), eq(targetTable.merchantId, merchantId)));
      }
    });

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: `catalog.${body.kind}.reordered`,
      targetType: body.kind,
      targetId: merchantId,
      metadata: { count: filteredIds.length }
    });

    return { ok: true, count: filteredIds.length };
  });

  // Structured CSV-ready catalog export
  fastify.get('/api/staff/catalog/export', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.import_export', 'catalog.read']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const rows = await db
      .select({
        product: products,
        categorySlug: categories.slug,
        categoryName: categories.name
      })
      .from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(and(eq(products.merchantId, merchantId), eq(products.isArchived, false)))
      .orderBy(asc(categories.sortOrder), asc(products.sortOrder), asc(products.name));

    return {
      rows: rows.map(({ product, categorySlug, categoryName }) => {
        const kh =
          product.translationsJson &&
          typeof product.translationsJson.kh === 'object' &&
          product.translationsJson.kh !== null
            ? (product.translationsJson.kh as Record<string, unknown>)
            : product.translationsJson &&
                typeof product.translationsJson.km === 'object' &&
                product.translationsJson.km !== null
              ? (product.translationsJson.km as Record<string, unknown>)
              : {};
        return {
          slug: product.slug,
          name: product.name,
          description: product.description,
          categorySlug,
          categoryName,
          basePriceCents: product.basePriceCents,
          temperatureMode: product.temperatureMode as TemperatureMode,
          isAvailable: product.isAvailable,
          nameKh: typeof kh.name === 'string' ? kh.name : '',
          descriptionKh: typeof kh.description === 'string' ? kh.description : ''
        };
      })
    };
  });

  // Structured bulk catalog CSV import
  fastify.post('/api/staff/catalog/import', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.import_export', 'catalog.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(bulkCatalogImportSchema, request.body);

    const summary = await db.transaction(async (tx) => {
      const existingCats = await tx
        .select()
        .from(categories)
        .where(eq(categories.merchantId, merchantId));
      const catIdBySlug = new Map(existingCats.map((c) => [c.slug, c.id]));
      let nextCatSort = existingCats.reduce((max, c) => Math.max(max, c.sortOrder), 0) + 10;

      let createdCount = 0;
      let updatedCount = 0;

      for (let idx = 0; idx < body.rows.length; idx++) {
        const row = body.rows[idx]!;
        let categoryId = catIdBySlug.get(row.categorySlug);
        if (!categoryId) {
          const [newCat] = await tx
            .insert(categories)
            .values({
              merchantId,
              slug: row.categorySlug,
              name: row.categoryName?.trim() || row.categorySlug,
              sortOrder: nextCatSort
            })
            .returning({ id: categories.id });
          nextCatSort += 10;
          categoryId = newCat!.id;
          catIdBySlug.set(row.categorySlug, categoryId);
        }

        const translationsJson =
          row.nameKh || row.descriptionKh
            ? {
                kh: {
                  ...(row.nameKh ? { name: row.nameKh } : {}),
                  ...(row.descriptionKh ? { description: row.descriptionKh } : {})
                }
              }
            : null;

        const [existingProd] = await tx
          .select({ id: products.id, translationsJson: products.translationsJson })
          .from(products)
          .where(and(eq(products.merchantId, merchantId), eq(products.slug, row.slug)))
          .limit(1);

        if (existingProd) {
          await tx
            .update(products)
            .set({
              categoryId,
              name: row.name,
              description: row.description,
              basePriceCents: row.basePriceCents,
              temperatureMode: row.temperatureMode,
              isAvailable: row.isAvailable,
              isArchived: false,
              ...(translationsJson ? { translationsJson } : {}),
              updatedAt: new Date()
            })
            .where(eq(products.id, existingProd.id));
          updatedCount += 1;
        } else {
          await tx.insert(products).values({
            merchantId,
            categoryId,
            slug: row.slug,
            name: row.name,
            description: row.description,
            basePriceCents: row.basePriceCents,
            currency: 'USD',
            temperatureMode: row.temperatureMode,
            isAvailable: row.isAvailable,
            sortOrder: (idx + 1) * 10,
            translationsJson
          });
          createdCount += 1;
        }
      }

      return { createdCount, updatedCount, total: body.rows.length };
    });

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'catalog.csv.imported',
      targetType: 'catalog',
      targetId: merchantId,
      metadata: summary
    });

    return summary;
  });

  // Promo Banner Staff CRUD (storefront announcement/hero management)
  fastify.get('/api/staff/banners', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.promotions.manage', 'catalog.read', 'catalog.write']
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(promoBanners)
      .where(eq(promoBanners.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(promoBanners.sortOrder), asc(promoBanners.slug));
    reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    return { banners: rows.map(mapStaffBannerDto) };
  });

  fastify.post('/api/staff/banners', { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.promotions.manage', 'catalog.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createPromoBannerSchema, request.body);

    const [dup] = await db
      .select({ id: promoBanners.id })
      .from(promoBanners)
      .where(and(eq(promoBanners.merchantId, merchantId), eq(promoBanners.slug, body.slug)))
      .limit(1);
    if (dup) {
      throw conflict('BANNER_SLUG_EXISTS', 'A promo banner with this slug already exists.');
    }

    const imagePath = await resolveBannerImagePath(env, {
      merchantId,
      slug: body.slug,
      imagePath: body.imagePath ?? null
    });

    const [created] = await db
      .insert(promoBanners)
      .values({
        merchantId,
        slug: body.slug,
        imagePath,
        alt: body.alt,
        subtitle: body.subtitle ?? null,
        ctaLabel: body.ctaLabel,
        ctaAriaLabel: body.ctaAriaLabel,
        theme: body.theme,
        actionType: body.actionType,
        actionTarget: body.actionTarget,
        isActive: body.isActive,
        sortOrder: body.sortOrder,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        translationsJson: body.translationsJson ?? null
      })
      .returning();

    return reply.status(201).send({ banner: mapStaffBannerDto(created!) });
  });

  fastify.patch<{ Params: { bannerId: string } }>(
    '/api/staff/banners/:bannerId',
    { bodyLimit: 4 * 1024 * 1024 },
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.promotions.manage', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const bannerId = parseUuid(request.params.bannerId, 'bannerId');
      const body = parseBody(updatePromoBannerSchema, request.body);

      const [existing] = await db
        .select()
        .from(promoBanners)
        .where(and(eq(promoBanners.id, bannerId), eq(promoBanners.merchantId, merchantId)))
        .limit(1);
      if (!existing) {
        throw notFound('BANNER_NOT_FOUND', 'Promo banner not found.');
      }

      const imagePath =
        body.imagePath !== undefined && !isInlineImageProxyUrl(body.imagePath)
          ? await resolveBannerImagePath(env, {
              merchantId,
              slug: body.slug ?? existing.slug,
              imagePath: body.imagePath
            })
          : undefined;

      const [updated] = await db
        .update(promoBanners)
        .set({
          ...(body.slug !== undefined ? { slug: body.slug } : {}),
          ...(imagePath !== undefined ? { imagePath } : {}),
          ...(body.alt !== undefined ? { alt: body.alt } : {}),
          ...(body.subtitle !== undefined ? { subtitle: body.subtitle } : {}),
          ...(body.ctaLabel !== undefined ? { ctaLabel: body.ctaLabel } : {}),
          ...(body.ctaAriaLabel !== undefined ? { ctaAriaLabel: body.ctaAriaLabel } : {}),
          ...(body.theme !== undefined ? { theme: body.theme } : {}),
          ...(body.actionType !== undefined ? { actionType: body.actionType } : {}),
          ...(body.actionTarget !== undefined ? { actionTarget: body.actionTarget } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
          ...(body.startsAt !== undefined
            ? { startsAt: body.startsAt ? new Date(body.startsAt) : null }
            : {}),
          ...(body.endsAt !== undefined
            ? { endsAt: body.endsAt ? new Date(body.endsAt) : null }
            : {}),
          ...(body.translationsJson !== undefined
            ? { translationsJson: body.translationsJson }
            : {}),
          updatedAt: new Date()
        })
        .where(eq(promoBanners.id, existing.id))
        .returning();

      return { banner: mapStaffBannerDto(updated!) };
    }
  );

  fastify.delete<{ Params: { bannerId: string } }>(
    '/api/staff/banners/:bannerId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.promotions.manage', 'catalog.write']
      });
      if (!scoped) return;
      const bannerId = parseUuid(request.params.bannerId, 'bannerId');

      const [deleted] = await db
        .delete(promoBanners)
        .where(
          and(eq(promoBanners.id, bannerId), eq(promoBanners.merchantId, scoped.merchant.merchantId))
        )
        .returning({ id: promoBanners.id });
      if (!deleted) {
        throw notFound('BANNER_NOT_FOUND', 'Promo banner not found.');
      }
      return { ok: true };
    }
  );
}

