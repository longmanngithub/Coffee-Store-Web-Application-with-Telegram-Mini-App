import crypto from 'node:crypto';
import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createCustomDomainSchema,
  resolveLocalizedField,
  upsertStorefrontCollectionSchema,
  upsertStorefrontPageSchema,
  upsertStorefrontRedirectSchema,
  verifyCustomDomainSchema,
  type CmsPublishStatus,
  type CustomDomainVerificationStatus,
  type MerchantCustomDomainDto,
  type StorefrontCollectionDto,
  type StorefrontPageDto,
  type StorefrontRedirectDto,
  type StorefrontSectionDto,
  type StorefrontSeoMetaDto,
  type SupportedLocale
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  mediaAssets,
  merchantCustomDomains,
  storefrontCollections,
  storefrontPages,
  storefrontRedirects
} from '../../db/catalogRecipesSchema.js';
import { categories, products } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import {
  loadProductSummaries,
  loadStoreSettings
} from '../catalog/queries.js';
import { requireActiveMerchant, resolveRequestLocale } from '../tenancy/resolver.js';

function isCmsVisibleAt(
  status: string,
  startsAt: Date | null,
  endsAt: Date | null,
  now = new Date()
): boolean {
  if (status === 'draft') return false;
  if (status === 'published') {
    return (!startsAt || startsAt <= now) && (!endsAt || endsAt >= now);
  }
  if (status === 'scheduled') {
    const started = !startsAt || startsAt <= now;
    const ended = Boolean(endsAt && endsAt < now);
    return started && !ended;
  }
  return false;
}

function mapCollectionDto(
  row: typeof storefrontCollections.$inferSelect,
  locale: SupportedLocale = 'en',
  now = new Date()
): StorefrontCollectionDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    slug: row.slug,
    title: resolveLocalizedField(row.title, row.translationsJson, locale, 'title'),
    subtitle: row.subtitle
      ? resolveLocalizedField(row.subtitle, row.translationsJson, locale, 'subtitle')
      : null,
    description: row.description
      ? resolveLocalizedField(row.description, row.translationsJson, locale, 'description')
      : null,
    heroMediaAssetId: row.heroMediaAssetId ?? null,
    heroImagePath: row.heroImagePath ?? null,
    productIds: Array.isArray(row.productIdsJson) ? row.productIdsJson : [],
    status: row.status as CmsPublishStatus,
    isVisibleNow: isCmsVisibleAt(row.status, row.startsAt, row.endsAt, now),
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    seoMeta: (row.seoMetaJson as StorefrontSeoMetaDto | null) ?? null,
    sortOrder: row.sortOrder,
    translationsJson: row.translationsJson ?? null,
    updatedAt: row.updatedAt.toISOString()
  };
}

function mapPageDto(
  row: typeof storefrontPages.$inferSelect,
  locale: SupportedLocale = 'en',
  now = new Date()
): StorefrontPageDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    slug: row.slug,
    title: resolveLocalizedField(row.title, row.translationsJson, locale, 'title'),
    summary: row.summary
      ? resolveLocalizedField(row.summary, row.translationsJson, locale, 'summary')
      : null,
    sections: Array.isArray(row.sectionsJson) ? (row.sectionsJson as StorefrontSectionDto[]) : [],
    status: row.status as CmsPublishStatus,
    isVisibleNow: isCmsVisibleAt(row.status, row.startsAt, row.endsAt, now),
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    seoMeta: (row.seoMetaJson as StorefrontSeoMetaDto | null) ?? null,
    translationsJson: row.translationsJson ?? null,
    updatedAt: row.updatedAt.toISOString()
  };
}

function mapRedirectDto(row: typeof storefrontRedirects.$inferSelect): StorefrontRedirectDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    fromPath: row.fromPath,
    toPath: row.toPath,
    statusCode: row.statusCode === 302 ? 302 : 301,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString()
  };
}

function mapDomainDto(row: typeof merchantCustomDomains.$inferSelect): MerchantCustomDomainDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    hostname: row.hostname,
    verificationToken: row.verificationToken,
    verificationStatus: row.verificationStatus as CustomDomainVerificationStatus,
    httpsStatus: row.httpsStatus === 'provisioned' ? 'provisioned' : 'pending',
    isPrimary: row.isPrimary,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function registerStorefrontCmsRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/storefront',
    async (request, reply) => {
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const locale = resolveRequestLocale(request, merchant.defaultLocale);
      const branchId = request.query?.branchId?.trim()
        ? parseUuid(request.query.branchId.trim(), 'branchId')
        : undefined;
      const now = new Date();

      const [store, colRows, pageRows, allProducts] = await Promise.all([
        loadStoreSettings(db, merchant.merchantId, locale),
        db
          .select()
          .from(storefrontCollections)
          .where(eq(storefrontCollections.merchantId, merchant.merchantId))
          .orderBy(asc(storefrontCollections.sortOrder), asc(storefrontCollections.title)),
        db
          .select()
          .from(storefrontPages)
          .where(eq(storefrontPages.merchantId, merchant.merchantId))
          .orderBy(asc(storefrontPages.title)),
        loadProductSummaries(db, {
          merchantId: merchant.merchantId,
          includeArchived: false,
          locale,
          branchId,
          hideBranchUnavailable: true,
          now
        })
      ]);

      const prodMap = new Map(allProducts.map((p) => [p.id, p]));
      const visibleCollections = colRows
        .filter((c) => isCmsVisibleAt(c.status, c.startsAt, c.endsAt, now))
        .map((c) => {
          const dto = mapCollectionDto(c, locale, now);
          dto.products = dto.productIds
            .map((id) => prodMap.get(id))
            .filter((p): p is NonNullable<typeof p> => Boolean(p));
          return dto;
        });

      const visiblePages = pageRows
        .filter((p) => isCmsVisibleAt(p.status, p.startsAt, p.endsAt, now))
        .map((p) => mapPageDto(p, locale, now));

      const seo: StorefrontSeoMetaDto = {
        metaTitle: `${store.storeName} — Specialty Coffee Pickup`,
        metaDescription: store.tagline,
        canonicalPath: merchant.slug === 'kampot-coffee' ? '/' : `/m/${merchant.slug}`
      };

      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate');
      return {
        store,
        collections: visibleCollections,
        pages: visiblePages,
        seo
      };
    }
  );

  fastify.get<{ Params: { slug: string } }>(
    '/api/storefront/pages/:slug',
    async (request, reply) => {
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const locale = resolveRequestLocale(request, merchant.defaultLocale);
      const now = new Date();
      const [page] = await db
        .select()
        .from(storefrontPages)
        .where(
          and(
            eq(storefrontPages.merchantId, merchant.merchantId),
            eq(storefrontPages.slug, request.params.slug.trim())
          )
        )
        .limit(1);

      if (!page || !isCmsVisibleAt(page.status, page.startsAt, page.endsAt, now)) {
        throw notFound('PAGE_NOT_FOUND', 'Storefront page not found or not currently published.');
      }

      return { page: mapPageDto(page, locale, now) };
    }
  );

  fastify.get<{ Querystring: { path?: string } }>(
    '/api/storefront/resolve-redirect',
    async (request, reply) => {
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const fromPath = request.query?.path?.trim();
      if (!fromPath) {
        return { match: false };
      }

      const [rule] = await db
        .select()
        .from(storefrontRedirects)
        .where(
          and(
            eq(storefrontRedirects.merchantId, merchant.merchantId),
            eq(storefrontRedirects.fromPath, fromPath),
            eq(storefrontRedirects.isActive, true)
          )
        )
        .limit(1);

      if (!rule || rule.fromPath === rule.toPath) {
        return { match: false };
      }

      return {
        match: true,
        fromPath: rule.fromPath,
        toPath: rule.toPath,
        statusCode: rule.statusCode === 302 ? 302 : 301
      };
    }
  );

  fastify.get('/api/storefront/sitemap.xml', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const now = new Date();

    const [domainRows, prodRows, pageRows, catRows] = await Promise.all([
      db
        .select()
        .from(merchantCustomDomains)
        .where(
          and(
            eq(merchantCustomDomains.merchantId, merchant.merchantId),
            eq(merchantCustomDomains.verificationStatus, 'verified'),
            eq(merchantCustomDomains.httpsStatus, 'provisioned')
          )
        )
        .orderBy(desc(merchantCustomDomains.isPrimary)),
      db
        .select({ slug: products.slug, updatedAt: products.updatedAt })
        .from(products)
        .where(and(eq(products.merchantId, merchant.merchantId), eq(products.isArchived, false))),
      db
        .select()
        .from(storefrontPages)
        .where(eq(storefrontPages.merchantId, merchant.merchantId)),
      db
        .select({ slug: categories.slug })
        .from(categories)
        .where(and(eq(categories.merchantId, merchant.merchantId), eq(categories.isActive, true)))
    ]);

    const primaryDomain = domainRows[0]?.hostname;
    const fallbackOrigin = env.FRONTEND_ORIGINS[0] ?? 'https://kampot-coffee.local';
    const basePrefix = primaryDomain
      ? `https://${primaryDomain}`
      : merchant.slug === 'kampot-coffee'
        ? fallbackOrigin.replace(/\/+$/, '')
        : `${fallbackOrigin.replace(/\/+$/, '')}/m/${merchant.slug}`;

    const urls: Array<{ loc: string; lastmod?: string }> = [{ loc: `${basePrefix}/` }];
    for (const c of catRows) {
      urls.push({ loc: `${basePrefix}/?category=${encodeURIComponent(c.slug)}` });
    }
    for (const p of prodRows) {
      urls.push({
        loc: `${basePrefix}/drink/${encodeURIComponent(p.slug)}`,
        lastmod: p.updatedAt.toISOString()
      });
    }
    for (const pg of pageRows) {
      if (isCmsVisibleAt(pg.status, pg.startsAt, pg.endsAt, now)) {
        urls.push({
          loc: `${basePrefix}/pages/${encodeURIComponent(pg.slug)}`,
          lastmod: pg.updatedAt.toISOString()
        });
      }
    }

    const xmlBody = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls.map((u) =>
        `  <url><loc>${escapeXml(u.loc)}</loc>${u.lastmod ? `<lastmod>${escapeXml(u.lastmod)}</lastmod>` : ''}</url>`
      ),
      '</urlset>'
    ].join('\n');

    reply.header('Content-Type', 'application/xml; charset=utf-8');
    return xmlBody;
  });

  // ---------------------------------------------------------------------------
  // Staff CMS, Collections, Pages, Redirects & Custom Domain Verification
  // ---------------------------------------------------------------------------
  fastify.get('/api/staff/storefront/collections', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'catalog.read'
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(storefrontCollections)
      .where(eq(storefrontCollections.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(storefrontCollections.sortOrder));
    return { collections: rows.map((r) => mapCollectionDto(r)) };
  });

  fastify.post('/api/staff/storefront/collections', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.promotions.manage', 'catalog.write', 'merchant.settings.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(upsertStorefrontCollectionSchema, request.body);

    let resolvedHeroImage = body.heroImagePath ?? null;
    if (body.heroMediaAssetId) {
      const [asset] = await db
        .select()
        .from(mediaAssets)
        .where(
          and(eq(mediaAssets.id, body.heroMediaAssetId), eq(mediaAssets.merchantId, merchantId))
        )
        .limit(1);
      if (!asset) {
        throw notFound('MEDIA_ASSET_NOT_FOUND', 'Selected media asset was not found.');
      }
      resolvedHeroImage = asset.variantsJson?.medium ?? asset.originalUrl;
    }

    const [existing] = await db
      .select({ id: storefrontCollections.id })
      .from(storefrontCollections)
      .where(
        and(
          eq(storefrontCollections.merchantId, merchantId),
          eq(storefrontCollections.slug, body.slug)
        )
      )
      .limit(1);
    if (existing) {
      throw conflict('COLLECTION_SLUG_EXISTS', 'A collection with this slug already exists.');
    }

    const [created] = await db
      .insert(storefrontCollections)
      .values({
        merchantId,
        slug: body.slug,
        title: body.title,
        subtitle: body.subtitle ?? null,
        description: body.description ?? null,
        heroMediaAssetId: body.heroMediaAssetId ?? null,
        heroImagePath: resolvedHeroImage,
        productIdsJson: body.productIds,
        status: body.status,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        seoMetaJson: body.seoMeta ?? null,
        sortOrder: body.sortOrder,
        translationsJson: body.translationsJson ?? null
      })
      .returning();

    return reply.status(201).send({ collection: mapCollectionDto(created!) });
  });

  fastify.patch<{ Params: { collectionId: string } }>(
    '/api/staff/storefront/collections/:collectionId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.promotions.manage', 'catalog.write', 'merchant.settings.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const collectionId = parseUuid(request.params.collectionId, 'collectionId');
      const body = parseBody(upsertStorefrontCollectionSchema.partial(), request.body);

      let resolvedHeroImage = body.heroImagePath;
      if (body.heroMediaAssetId) {
        const [asset] = await db
          .select()
          .from(mediaAssets)
          .where(
            and(eq(mediaAssets.id, body.heroMediaAssetId), eq(mediaAssets.merchantId, merchantId))
          )
          .limit(1);
        if (!asset) {
          throw notFound('MEDIA_ASSET_NOT_FOUND', 'Selected media asset was not found.');
        }
        resolvedHeroImage = asset.variantsJson?.medium ?? asset.originalUrl;
      }

      const [updated] = await db
        .update(storefrontCollections)
        .set({
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.subtitle !== undefined ? { subtitle: body.subtitle } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.heroMediaAssetId !== undefined
            ? { heroMediaAssetId: body.heroMediaAssetId }
            : {}),
          ...(resolvedHeroImage !== undefined ? { heroImagePath: resolvedHeroImage } : {}),
          ...(body.productIds !== undefined ? { productIdsJson: body.productIds } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.startsAt !== undefined
            ? { startsAt: body.startsAt ? new Date(body.startsAt) : null }
            : {}),
          ...(body.endsAt !== undefined
            ? { endsAt: body.endsAt ? new Date(body.endsAt) : null }
            : {}),
          ...(body.seoMeta !== undefined ? { seoMetaJson: body.seoMeta } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
          ...(body.translationsJson !== undefined
            ? { translationsJson: body.translationsJson }
            : {}),
          updatedAt: new Date()
        })
        .where(
          and(
            eq(storefrontCollections.id, collectionId),
            eq(storefrontCollections.merchantId, merchantId)
          )
        )
        .returning();

      if (!updated) {
        throw notFound('COLLECTION_NOT_FOUND', 'Storefront collection not found.');
      }

      return { collection: mapCollectionDto(updated) };
    }
  );

  fastify.get('/api/staff/storefront/pages', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.read', 'merchant.settings.read']
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(storefrontPages)
      .where(eq(storefrontPages.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(storefrontPages.title));
    return { pages: rows.map((r) => mapPageDto(r)) };
  });

  fastify.post('/api/staff/storefront/pages', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.promotions.manage', 'merchant.settings.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(upsertStorefrontPageSchema, request.body);

    const [dup] = await db
      .select({ id: storefrontPages.id })
      .from(storefrontPages)
      .where(and(eq(storefrontPages.merchantId, merchantId), eq(storefrontPages.slug, body.slug)))
      .limit(1);
    if (dup) {
      throw conflict('PAGE_SLUG_EXISTS', 'A storefront page with this slug already exists.');
    }

    const [created] = await db
      .insert(storefrontPages)
      .values({
        merchantId,
        slug: body.slug,
        title: body.title,
        summary: body.summary ?? null,
        sectionsJson: body.sections,
        status: body.status,
        startsAt: body.startsAt ? new Date(body.startsAt) : null,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        seoMetaJson: body.seoMeta ?? null,
        translationsJson: body.translationsJson ?? null
      })
      .returning();

    return reply.status(201).send({ page: mapPageDto(created!) });
  });

  fastify.patch<{ Params: { pageId: string } }>(
    '/api/staff/storefront/pages/:pageId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.promotions.manage', 'merchant.settings.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const pageId = parseUuid(request.params.pageId, 'pageId');
      const body = parseBody(upsertStorefrontPageSchema.partial(), request.body);

      const [updated] = await db
        .update(storefrontPages)
        .set({
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
          ...(body.sections !== undefined ? { sectionsJson: body.sections } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.startsAt !== undefined
            ? { startsAt: body.startsAt ? new Date(body.startsAt) : null }
            : {}),
          ...(body.endsAt !== undefined
            ? { endsAt: body.endsAt ? new Date(body.endsAt) : null }
            : {}),
          ...(body.seoMeta !== undefined ? { seoMetaJson: body.seoMeta } : {}),
          ...(body.translationsJson !== undefined
            ? { translationsJson: body.translationsJson }
            : {}),
          updatedAt: new Date()
        })
        .where(and(eq(storefrontPages.id, pageId), eq(storefrontPages.merchantId, merchantId)))
        .returning();

      if (!updated) {
        throw notFound('PAGE_NOT_FOUND', 'Storefront page not found.');
      }
      return { page: mapPageDto(updated) };
    }
  );

  fastify.get('/api/staff/storefront/redirects', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.settings.read', 'catalog.read']
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(storefrontRedirects)
      .where(eq(storefrontRedirects.merchantId, scoped.merchant.merchantId))
      .orderBy(asc(storefrontRedirects.fromPath));
    return { redirects: rows.map(mapRedirectDto) };
  });

  fastify.post('/api/staff/storefront/redirects', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['merchant.settings.write', 'catalog.promotions.manage']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(upsertStorefrontRedirectSchema, request.body);
    if (body.fromPath === body.toPath) {
      throw badRequest('REDIRECT_SELF_LOOP', 'Redirect source and target paths cannot match.');
    }

    const [saved] = await db
      .insert(storefrontRedirects)
      .values({
        merchantId,
        fromPath: body.fromPath,
        toPath: body.toPath,
        statusCode: body.statusCode,
        isActive: body.isActive
      })
      .onConflictDoUpdate({
        target: [storefrontRedirects.merchantId, storefrontRedirects.fromPath],
        set: {
          toPath: body.toPath,
          statusCode: body.statusCode,
          isActive: body.isActive
        }
      })
      .returning();

    return reply.status(201).send({ redirect: mapRedirectDto(saved!) });
  });

  fastify.delete<{ Params: { redirectId: string } }>(
    '/api/staff/storefront/redirects/:redirectId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['merchant.settings.write', 'catalog.promotions.manage']
      });
      if (!scoped) return;
      const redirectId = parseUuid(request.params.redirectId, 'redirectId');
      await db
        .delete(storefrontRedirects)
        .where(
          and(
            eq(storefrontRedirects.id, redirectId),
            eq(storefrontRedirects.merchantId, scoped.merchant.merchantId)
          )
        );
      return { ok: true };
    }
  );

  fastify.get('/api/staff/storefront/domains', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.settings.read'
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(merchantCustomDomains)
      .where(eq(merchantCustomDomains.merchantId, scoped.merchant.merchantId))
      .orderBy(desc(merchantCustomDomains.createdAt));
    return { domains: rows.map(mapDomainDto) };
  });

  fastify.post('/api/staff/storefront/domains', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'merchant.settings.write'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createCustomDomainSchema, request.body);

    const [dup] = await db
      .select({ id: merchantCustomDomains.id })
      .from(merchantCustomDomains)
      .where(eq(merchantCustomDomains.hostname, body.hostname))
      .limit(1);
    if (dup) {
      throw conflict('DOMAIN_ALREADY_REGISTERED', 'Hostname is already registered.');
    }

    const token = `kc-verify-${crypto.randomBytes(8).toString('hex')}`;
    const [created] = await db
      .insert(merchantCustomDomains)
      .values({
        merchantId,
        hostname: body.hostname,
        verificationToken: token,
        verificationStatus: 'pending_dns',
        httpsStatus: 'pending',
        isPrimary: body.isPrimary
      })
      .returning();

    await recordAuditLog(db, {
      merchantId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'storefront.domain.created',
      targetType: 'merchant_custom_domain',
      targetId: created!.id,
      metadata: { hostname: body.hostname }
    });

    return reply.status(201).send({ domain: mapDomainDto(created!) });
  });

  fastify.post<{ Params: { domainId: string } }>(
    '/api/staff/storefront/domains/:domainId/verify',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'merchant.settings.write'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const domainId = parseUuid(request.params.domainId, 'domainId');
      const body = parseBody(verifyCustomDomainSchema, request.body);

      const [existing] = await db
        .select()
        .from(merchantCustomDomains)
        .where(
          and(
            eq(merchantCustomDomains.id, domainId),
            eq(merchantCustomDomains.merchantId, merchantId)
          )
        )
        .limit(1);
      if (!existing) {
        throw notFound('DOMAIN_NOT_FOUND', 'Custom domain not found.');
      }
      if (existing.verificationToken !== body.verificationToken) {
        throw badRequest(
          'DOMAIN_VERIFICATION_FAILED',
          'DNS TXT verification token does not match.'
        );
      }

      const [updated] = await db
        .update(merchantCustomDomains)
        .set({
          verificationStatus: 'verified',
          httpsStatus: 'provisioned',
          verifiedAt: new Date(),
          updatedAt: new Date()
        })
        .where(
          and(
            eq(merchantCustomDomains.id, domainId),
            eq(merchantCustomDomains.merchantId, merchantId)
          )
        )
        .returning();

      return { domain: mapDomainDto(updated!) };
    }
  );
}
