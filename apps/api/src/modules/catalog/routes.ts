import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createCategorySchema,
  createOptionGroupSchema,
  createOptionValueSchema,
  createProductSchema,
  resolveLocalizedField,
  toggleAvailabilitySchema,
  updateCategorySchema,
  updateOptionGroupSchema,
  updateOptionValueSchema,
  updateProductSchema,
  type MenuResponseDto,
  type OptionSelectionType
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  categories,
  optionGroups,
  optionValues,
  productOptionGroups,
  products
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { resolveProductImagePath } from '../../lib/storage.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { requireActiveMerchant, resolveRequestLocale } from '../tenancy/resolver.js';
import {
  loadOptionGroupsForProducts,
  loadPickupLocations,
  loadProductDetailBySlugOrId,
  loadProductSummaries,
  loadPromoBanners,
  loadStoreSettings
} from './queries.js';
import { registerDomain2CatalogRoutes } from './domain2Routes.js';

interface OptionGroupBindingInput {
  optionGroupId: string;
  isRequired: boolean;
  defaultOptionValueId?: string | null;
  sortOrder: number;
}

function toSlugCode(input: string, separator: '-' | '_'): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, separator)
    .replace(new RegExp(`^${separator}+|${separator}+$`, 'g'), '');
  return cleaned || `item${separator}${Date.now().toString(36)}`;
}

async function resolveNormalizedBindings(
  db: AppDb,
  merchantId: string,
  bindings: OptionGroupBindingInput[],
  temperatureMode: string
): Promise<OptionGroupBindingInput[]> {
  if (bindings.length === 0) {
    return [];
  }
  const groupIds = bindings.map((b) => b.optionGroupId);
  const foundGroups = await db
    .select({ id: optionGroups.id, code: optionGroups.code })
    .from(optionGroups)
    .where(and(eq(optionGroups.merchantId, merchantId), inArray(optionGroups.id, groupIds)));
  if (foundGroups.length !== new Set(groupIds).size) {
    throw badRequest('INVALID_OPTION_GROUP', 'One or more optionGroupId values do not exist.');
  }

  const codeByGroupId = new Map(foundGroups.map((g) => [g.id, g.code]));
  const excludedCodes = new Set<string>();
  if (temperatureMode === 'hot_only') {
    excludedCodes.add('temperature');
    excludedCodes.add('ice_level');
  } else if (temperatureMode === 'iced_only') {
    excludedCodes.add('temperature');
  }

  return bindings.filter((b) => {
    const code = codeByGroupId.get(b.optionGroupId);
    return code !== undefined && !excludedCodes.has(code);
  });
}

export function registerCatalogRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  registerDomain2CatalogRoutes(fastify, db, env, betterAuth);

  fastify.get<{ Querystring: { branchId?: string; search?: string } }>(
    '/api/menu',
    async (request, reply) => {
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const locale = resolveRequestLocale(request, merchant.defaultLocale);
      const branchId = request.query?.branchId?.trim() || undefined;
      const search = request.query?.search?.trim() || undefined;

      const [store, locations, banners, categoryRows, productRows] = await Promise.all([
        loadStoreSettings(db, merchant.merchantId, locale),
        loadPickupLocations(db, merchant.merchantId, locale),
        loadPromoBanners(db, merchant.merchantId, locale),
        db
          .select()
          .from(categories)
          .where(and(eq(categories.merchantId, merchant.merchantId), eq(categories.isActive, true)))
          .orderBy(asc(categories.sortOrder), asc(categories.name)),
        loadProductSummaries(db, {
          merchantId: merchant.merchantId,
          includeArchived: false,
          locale,
          branchId,
          search
        })
      ]);

    reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    const response: MenuResponseDto = {
      store,
      locations,
      banners,
      categories: categoryRows.map((c) => ({
        id: c.id,
        merchantId: c.merchantId,
        slug: c.slug,
        name: resolveLocalizedField(c.name, c.translationsJson, locale, 'name'),
        sortOrder: c.sortOrder,
        translationsJson: c.translationsJson ?? null
      })),
      products: productRows
    };
    return response;
  });

  fastify.get<{ Params: { slug: string }; Querystring: { branchId?: string } }>(
    '/api/menu/:slug',
    async (request, reply) => {
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const locale = resolveRequestLocale(request, merchant.defaultLocale);
      const branchId = request.query?.branchId?.trim() || undefined;
      const slug = request.params.slug.trim();
      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId: merchant.merchantId,
        slug,
        locale,
        branchId
      });
      if (!loaded) {
        throw notFound('PRODUCT_NOT_FOUND', 'Drink not found.');
      }
      reply.header('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      return { product: loaded.detail };
    }
  );

  fastify.get('/api/staff/menu', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'catalog.read'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const [categoryRows, productRows, allGroups, allValues] = await Promise.all([
      db
        .select()
        .from(categories)
        .where(and(eq(categories.merchantId, merchantId), eq(categories.isActive, true)))
        .orderBy(asc(categories.sortOrder), asc(categories.name)),
      loadProductSummaries(db, { merchantId, includeArchived: true }),
      db
        .select()
        .from(optionGroups)
        .where(eq(optionGroups.merchantId, merchantId))
        .orderBy(asc(optionGroups.sortOrder)),
      db
        .select()
        .from(optionValues)
        .where(eq(optionValues.merchantId, merchantId))
        .orderBy(asc(optionValues.sortOrder), asc(optionValues.label))
    ]);

    const valuesByGroupId = new Map<string, typeof allValues>();
    for (const v of allValues) {
      const list = valuesByGroupId.get(v.optionGroupId) ?? [];
      list.push(v);
      valuesByGroupId.set(v.optionGroupId, list);
    }

    const groupMap = await loadOptionGroupsForProducts(
      db,
      productRows.map((p) => p.id)
    );

    return {
      categories: categoryRows.map((c) => ({
        id: c.id,
        merchantId: c.merchantId,
        slug: c.slug,
        name: c.name,
        sortOrder: c.sortOrder,
        translationsJson: c.translationsJson ?? null
      })),
      products: productRows.map((p) => ({
        ...p,
        optionGroups: groupMap.get(p.id) ?? []
      })),
      optionGroups: allGroups.map((g) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        selectionType: g.selectionType as OptionSelectionType,
        isRequired: g.isRequired,
        onlyWhenIced: g.onlyWhenIced,
        sortOrder: g.sortOrder,
        translationsJson: g.translationsJson ?? null,
        values: (valuesByGroupId.get(g.id) ?? []).map((v) => ({
          id: v.id,
          optionGroupId: v.optionGroupId,
          code: v.code,
          label: v.label,
          priceDeltaCents: v.priceDeltaCents,
          onlyWhenIced: v.onlyWhenIced,
          isAvailable: v.isAvailable,
          sortOrder: v.sortOrder,
          translationsJson: v.translationsJson ?? null
        }))
      }))
    };
  });

  fastify.post('/api/staff/categories', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'catalog.write'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createCategorySchema, request.body);

    const existingRows = await db
      .select()
      .from(categories)
      .where(eq(categories.merchantId, merchantId));
    const existingSlugs = new Set(existingRows.map((c) => c.slug));
    const baseSlug = body.slug ?? toSlugCode(body.name, '-');

    if (body.slug && existingSlugs.has(body.slug)) {
      throw conflict('CATEGORY_SLUG_EXISTS', 'A category with this slug already exists.');
    }

    let finalSlug = baseSlug;
    let suffix = 2;
    while (existingSlugs.has(finalSlug)) {
      finalSlug = `${baseSlug}-${suffix++}`;
    }

    const maxSort = existingRows.reduce((max, c) => Math.max(max, c.sortOrder), 0);
    const sortOrder = body.sortOrder ?? maxSort + 1;

    const [created] = await db
      .insert(categories)
      .values({
        merchantId,
        name: body.name,
        slug: finalSlug,
        sortOrder,
        isActive: true,
        translationsJson: body.translationsJson ?? null
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create category.');
    }

    return reply.status(201).send({
      category: {
        id: created.id,
        merchantId: created.merchantId,
        slug: created.slug,
        name: created.name,
        sortOrder: created.sortOrder,
        translationsJson: created.translationsJson ?? null
      }
    });
  });

  fastify.patch<{ Params: { categoryId: string } }>(
    '/api/staff/categories/:categoryId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'catalog.write'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const categoryId = parseUuid(request.params.categoryId, 'categoryId');
      const body = parseBody(updateCategorySchema, request.body);

      const [existing] = await db
        .select()
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.merchantId, merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('CATEGORY_NOT_FOUND', 'Category not found.');
      }

      if (body.slug && body.slug !== existing.slug) {
        const [dup] = await db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.merchantId, merchantId), eq(categories.slug, body.slug)))
          .limit(1);
        if (dup) {
          throw conflict('CATEGORY_SLUG_EXISTS', 'A category with this slug already exists.');
        }
      }

      const [updated] = await db
        .update(categories)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.slug !== undefined ? { slug: body.slug } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
          ...(body.translationsJson !== undefined
            ? { translationsJson: body.translationsJson }
            : {}),
          updatedAt: new Date()
        })
        .where(and(eq(categories.id, categoryId), eq(categories.merchantId, merchantId)))
        .returning();

      return {
        category: {
          id: updated!.id,
          merchantId: updated!.merchantId,
          slug: updated!.slug,
          name: updated!.name,
          sortOrder: updated!.sortOrder,
          translationsJson: updated!.translationsJson ?? null
        }
      };
    }
  );

  fastify.delete<{ Params: { categoryId: string } }>(
    '/api/staff/categories/:categoryId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'catalog.write'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const categoryId = parseUuid(request.params.categoryId, 'categoryId');

      const [existing] = await db
        .select()
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.merchantId, merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('CATEGORY_NOT_FOUND', 'Category not found.');
      }

      const [activeProduct] = await db
        .select({ id: products.id })
        .from(products)
        .where(
          and(
            eq(products.merchantId, merchantId),
            eq(products.categoryId, categoryId),
            eq(products.isArchived, false)
          )
        )
        .limit(1);

      if (activeProduct) {
        throw conflict(
          'CATEGORY_IN_USE',
          'Move or archive drinks in this category before deleting it.'
        );
      }

      const [anyProduct] = await db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.merchantId, merchantId), eq(products.categoryId, categoryId)))
        .limit(1);

      if (anyProduct) {
        await db
          .update(categories)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(categories.id, categoryId), eq(categories.merchantId, merchantId)));
      } else {
        await db
          .delete(categories)
          .where(and(eq(categories.id, categoryId), eq(categories.merchantId, merchantId)));
      }

      return { ok: true };
    }
  );

  fastify.post('/api/staff/option-groups', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['catalog.modifiers.write', 'catalog.write']
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createOptionGroupSchema, request.body);

    const existingRows = await db
      .select()
      .from(optionGroups)
      .where(eq(optionGroups.merchantId, merchantId));
    const existingCodes = new Set(existingRows.map((g) => g.code));
    const baseCode = body.code ?? toSlugCode(body.name, '_');

    if (body.code && existingCodes.has(body.code)) {
      throw conflict('OPTION_GROUP_CODE_EXISTS', 'An option group with this code already exists.');
    }

    let finalCode = baseCode;
    let suffix = 2;
    while (existingCodes.has(finalCode)) {
      finalCode = `${baseCode}_${suffix++}`;
    }

    const maxSort = existingRows.reduce((max, g) => Math.max(max, g.sortOrder), 0);
    const sortOrder = body.sortOrder ?? maxSort + 1;

    const [created] = await db
      .insert(optionGroups)
      .values({
        merchantId,
        code: finalCode,
        name: body.name,
        selectionType: body.selectionType,
        isRequired: body.selectionType === 'multi' ? false : body.isRequired,
        onlyWhenIced: body.onlyWhenIced,
        sortOrder
      })
      .returning();

    if (!created) {
      throw new Error('Failed to create option group.');
    }

    return reply.status(201).send({
      optionGroup: {
        id: created.id,
        code: created.code,
        name: created.name,
        selectionType: created.selectionType as OptionSelectionType,
        isRequired: created.isRequired,
        onlyWhenIced: created.onlyWhenIced,
        sortOrder: created.sortOrder,
        values: []
      }
    });
  });

  fastify.patch<{ Params: { groupId: string } }>(
    '/api/staff/option-groups/:groupId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.modifiers.write', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const groupId = parseUuid(request.params.groupId, 'groupId');
      const body = parseBody(updateOptionGroupSchema, request.body);

      const [existing] = await db
        .select()
        .from(optionGroups)
        .where(and(eq(optionGroups.id, groupId), eq(optionGroups.merchantId, merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('OPTION_GROUP_NOT_FOUND', 'Option group not found.');
      }

      const [updated] = await db
        .update(optionGroups)
        .set({
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.selectionType !== undefined ? { selectionType: body.selectionType } : {}),
          ...(body.isRequired !== undefined ? { isRequired: body.isRequired } : {}),
          ...(body.onlyWhenIced !== undefined ? { onlyWhenIced: body.onlyWhenIced } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {})
        })
        .where(and(eq(optionGroups.id, groupId), eq(optionGroups.merchantId, merchantId)))
        .returning();

      const values = await db
        .select()
        .from(optionValues)
        .where(and(eq(optionValues.optionGroupId, groupId), eq(optionValues.merchantId, merchantId)))
        .orderBy(asc(optionValues.sortOrder), asc(optionValues.label));

      return {
        optionGroup: {
          id: updated!.id,
          code: updated!.code,
          name: updated!.name,
          selectionType: updated!.selectionType as OptionSelectionType,
          isRequired: updated!.isRequired,
          onlyWhenIced: updated!.onlyWhenIced,
          sortOrder: updated!.sortOrder,
          values: values.map((v) => ({
            id: v.id,
            optionGroupId: v.optionGroupId,
            code: v.code,
            label: v.label,
            priceDeltaCents: v.priceDeltaCents,
            onlyWhenIced: v.onlyWhenIced,
            isAvailable: v.isAvailable,
            sortOrder: v.sortOrder
          }))
        }
      };
    }
  );

  fastify.delete<{ Params: { groupId: string } }>(
    '/api/staff/option-groups/:groupId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.modifiers.write', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const groupId = parseUuid(request.params.groupId, 'groupId');

      const [existing] = await db
        .select()
        .from(optionGroups)
        .where(and(eq(optionGroups.id, groupId), eq(optionGroups.merchantId, merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('OPTION_GROUP_NOT_FOUND', 'Option group not found.');
      }

      if (existing.code === 'temperature') {
        throw badRequest(
          'PROTECTED_OPTION_GROUP',
          'The core Temperature group is managed by each drink’s serving temperature mode and cannot be deleted.'
        );
      }

      await db
        .delete(optionGroups)
        .where(and(eq(optionGroups.id, groupId), eq(optionGroups.merchantId, merchantId)));
      return { ok: true };
    }
  );

  fastify.post<{ Params: { groupId: string } }>(
    '/api/staff/option-groups/:groupId/values',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.modifiers.write', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const groupId = parseUuid(request.params.groupId, 'groupId');
      const body = parseBody(createOptionValueSchema, request.body);

      const [group] = await db
        .select()
        .from(optionGroups)
        .where(and(eq(optionGroups.id, groupId), eq(optionGroups.merchantId, merchantId)))
        .limit(1);

      if (!group) {
        throw notFound('OPTION_GROUP_NOT_FOUND', 'Option group not found.');
      }

      const existingValues = await db
        .select()
        .from(optionValues)
        .where(eq(optionValues.optionGroupId, groupId));

      const existingCodes = new Set(existingValues.map((v) => v.code));
      const baseCode = body.code ?? toSlugCode(body.label, '_');

      if (body.code && existingCodes.has(body.code)) {
        throw conflict(
          'OPTION_VALUE_CODE_EXISTS',
          'An option choice with this code already exists in this group.'
        );
      }

      let finalCode = baseCode;
      let suffix = 2;
      while (existingCodes.has(finalCode)) {
        finalCode = `${baseCode}_${suffix++}`;
      }

      const maxSort = existingValues.reduce((max, v) => Math.max(max, v.sortOrder), 0);
      const sortOrder = body.sortOrder ?? maxSort + 1;

      const [created] = await db
        .insert(optionValues)
        .values({
          merchantId,
          optionGroupId: groupId,
          code: finalCode,
          label: body.label,
          priceDeltaCents: body.priceDeltaCents,
          onlyWhenIced: body.onlyWhenIced,
          isAvailable: body.isAvailable,
          sortOrder
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create option value.');
      }

      return reply.status(201).send({
        optionValue: {
          id: created.id,
          optionGroupId: created.optionGroupId,
          code: created.code,
          label: created.label,
          priceDeltaCents: created.priceDeltaCents,
          onlyWhenIced: created.onlyWhenIced,
          isAvailable: created.isAvailable,
          sortOrder: created.sortOrder
        }
      });
    }
  );

  fastify.patch<{ Params: { optionValueId: string } }>(
    '/api/staff/option-values/:optionValueId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.modifiers.write', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const optionValueId = parseUuid(request.params.optionValueId, 'optionValueId');
      const body = parseBody(updateOptionValueSchema, request.body);

      const [updated] = await db
        .update(optionValues)
        .set({
          ...(body.label !== undefined ? { label: body.label } : {}),
          ...(body.priceDeltaCents !== undefined ? { priceDeltaCents: body.priceDeltaCents } : {}),
          ...(body.onlyWhenIced !== undefined ? { onlyWhenIced: body.onlyWhenIced } : {}),
          ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
          ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {})
        })
        .where(and(eq(optionValues.id, optionValueId), eq(optionValues.merchantId, merchantId)))
        .returning();

      if (!updated) {
        throw notFound('OPTION_VALUE_NOT_FOUND', 'Option value not found.');
      }

      return {
        optionValue: {
          id: updated.id,
          optionGroupId: updated.optionGroupId,
          code: updated.code,
          label: updated.label,
          priceDeltaCents: updated.priceDeltaCents,
          onlyWhenIced: updated.onlyWhenIced,
          isAvailable: updated.isAvailable,
          sortOrder: updated.sortOrder
        }
      };
    }
  );

  fastify.delete<{ Params: { optionValueId: string } }>(
    '/api/staff/option-values/:optionValueId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['catalog.modifiers.write', 'catalog.write']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const optionValueId = parseUuid(request.params.optionValueId, 'optionValueId');

      const [existing] = await db
        .select()
        .from(optionValues)
        .where(and(eq(optionValues.id, optionValueId), eq(optionValues.merchantId, merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('OPTION_VALUE_NOT_FOUND', 'Option value not found.');
      }

      await db.transaction(async (tx) => {
        const [fallback] = await tx
          .select({ id: optionValues.id })
          .from(optionValues)
          .where(
            and(
              eq(optionValues.optionGroupId, existing.optionGroupId),
              ne(optionValues.id, optionValueId)
            )
          )
          .orderBy(desc(optionValues.isAvailable), asc(optionValues.sortOrder))
          .limit(1);

        await tx
          .update(productOptionGroups)
          .set({ defaultOptionValueId: fallback?.id ?? null })
          .where(eq(productOptionGroups.defaultOptionValueId, optionValueId));

        await tx
          .delete(optionValues)
          .where(and(eq(optionValues.id, optionValueId), eq(optionValues.merchantId, merchantId)));
      });

      return { ok: true };
    }
  );

  fastify.patch<{ Params: { productId: string } }>(
    '/api/staff/products/:productId/availability',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply);
      if (!scoped) return;
      if (
        !scoped.access.permissions.has('catalog.availability.toggle') &&
        !scoped.access.permissions.has('orders.fulfill') &&
        !scoped.access.permissions.has('catalog.write')
      ) {
        throw new AppError(403, 'PERMISSION_DENIED', 'Availability permission required.');
      }
      const merchantId = scoped.merchant.merchantId;
      const productId = parseUuid(request.params.productId, 'productId');
      const body = parseBody(toggleAvailabilitySchema, request.body);

      const [updated] = await db
        .update(products)
        .set({ isAvailable: body.isAvailable, updatedAt: new Date() })
        .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
        .returning();

      if (!updated) {
        throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
      }

      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId,
        id: productId,
        includeArchived: true
      });
      return { product: loaded!.detail };
    }
  );

  fastify.patch<{ Params: { optionValueId: string } }>(
    '/api/staff/option-values/:optionValueId/availability',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply);
      if (!scoped) return;
      if (
        !scoped.access.permissions.has('catalog.availability.toggle') &&
        !scoped.access.permissions.has('orders.fulfill') &&
        !scoped.access.permissions.has('catalog.write')
      ) {
        throw new AppError(403, 'PERMISSION_DENIED', 'Availability permission required.');
      }
      const merchantId = scoped.merchant.merchantId;
      const optionValueId = parseUuid(request.params.optionValueId, 'optionValueId');
      const body = parseBody(toggleAvailabilitySchema, request.body);

      const [updated] = await db
        .update(optionValues)
        .set({ isAvailable: body.isAvailable })
        .where(and(eq(optionValues.id, optionValueId), eq(optionValues.merchantId, merchantId)))
        .returning();

      if (!updated) {
        throw notFound('OPTION_VALUE_NOT_FOUND', 'Option value not found.');
      }

      return {
        optionValue: {
          id: updated.id,
          optionGroupId: updated.optionGroupId,
          code: updated.code,
          label: updated.label,
          priceDeltaCents: updated.priceDeltaCents,
          onlyWhenIced: updated.onlyWhenIced,
          isAvailable: updated.isAvailable,
          sortOrder: updated.sortOrder
        }
      };
    }
  );

  fastify.post('/api/staff/products', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'catalog.write'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const body = parseBody(createProductSchema, request.body);

    const [cat] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.id, body.categoryId), eq(categories.merchantId, merchantId)))
      .limit(1);

    if (!cat) {
      throw badRequest('INVALID_CATEGORY', 'Category does not exist.');
    }

    const [existingSlug] = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.merchantId, merchantId), eq(products.slug, body.slug)))
      .limit(1);

    if (existingSlug) {
      throw conflict('SLUG_EXISTS', 'A drink with this slug already exists.');
    }

    const normalizedBindings = body.optionGroupBindings
      ? await resolveNormalizedBindings(db, merchantId, body.optionGroupBindings, body.temperatureMode)
      : undefined;

    const resolvedImagePath = await resolveProductImagePath(env, {
      merchantId,
      slug: body.slug,
      imagePath: body.imagePath || null
    });

    const productId = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(products)
        .values({
          merchantId,
          categoryId: body.categoryId,
          slug: body.slug,
          name: body.name,
          description: body.description,
          imagePath: resolvedImagePath,
          basePriceCents: body.basePriceCents,
          currency: 'USD',
          temperatureMode: body.temperatureMode,
          isAvailable: body.isAvailable,
          sortOrder: body.sortOrder,
          translationsJson: body.translationsJson ?? null
        })
        .returning({ id: products.id });

      if (!inserted) {
        throw new Error('Failed to insert product.');
      }

      if (normalizedBindings && normalizedBindings.length > 0) {
        await tx.insert(productOptionGroups).values(
          normalizedBindings.map((b) => ({
            productId: inserted.id,
            optionGroupId: b.optionGroupId,
            isRequired: b.isRequired,
            defaultOptionValueId: b.defaultOptionValueId ?? null,
            sortOrder: b.sortOrder
          }))
        );
      }

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'product.created',
        targetType: 'product',
        targetId: inserted.id,
        metadata: { slug: body.slug, name: body.name }
      });

      return inserted.id;
    });

    const loaded = await loadProductDetailBySlugOrId(db, {
      merchantId,
      id: productId,
      includeArchived: true
    });
    return reply.status(201).send({ product: loaded!.detail });
  });

  fastify.patch<{ Params: { productId: string } }>(
    '/api/staff/products/:productId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'catalog.write'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const productId = parseUuid(request.params.productId, 'productId');
      const body = parseBody(updateProductSchema, request.body);

      const [existing] = await db
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
        .limit(1);

      if (!existing) {
        throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
      }

      if (body.categoryId) {
        const [cat] = await db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.id, body.categoryId), eq(categories.merchantId, merchantId)))
          .limit(1);
        if (!cat) {
          throw badRequest('INVALID_CATEGORY', 'Category does not exist.');
        }
      }

      if (body.slug && body.slug !== existing.slug) {
        const [dup] = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.merchantId, merchantId), eq(products.slug, body.slug)))
          .limit(1);
        if (dup) {
          throw conflict('SLUG_EXISTS', 'A drink with this slug already exists.');
        }
      }

      const effectiveTempMode = body.temperatureMode ?? existing.temperatureMode;
      const normalizedBindings =
        body.optionGroupBindings !== undefined
          ? await resolveNormalizedBindings(
              db,
              merchantId,
              body.optionGroupBindings,
              effectiveTempMode
            )
          : undefined;

      const resolvedImagePath =
        body.imagePath !== undefined
          ? await resolveProductImagePath(env, {
              merchantId,
              slug: body.slug ?? existing.slug,
              imagePath: body.imagePath || null
            })
          : undefined;

      await db.transaction(async (tx) => {
        await tx
          .update(products)
          .set({
            ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
            ...(body.slug !== undefined ? { slug: body.slug } : {}),
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.description !== undefined ? { description: body.description } : {}),
            ...(resolvedImagePath !== undefined ? { imagePath: resolvedImagePath } : {}),
            ...(body.basePriceCents !== undefined
              ? { basePriceCents: body.basePriceCents }
              : {}),
            ...(body.temperatureMode !== undefined
              ? { temperatureMode: body.temperatureMode }
              : {}),
            ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
            ...(body.isArchived !== undefined ? { isArchived: body.isArchived } : {}),
            ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
            ...(body.translationsJson !== undefined
              ? { translationsJson: body.translationsJson }
              : {}),
            updatedAt: new Date()
          })
          .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)));

        if (normalizedBindings !== undefined) {
          await tx
            .delete(productOptionGroups)
            .where(eq(productOptionGroups.productId, productId));
          if (normalizedBindings.length > 0) {
            await tx.insert(productOptionGroups).values(
              normalizedBindings.map((b) => ({
                productId,
                optionGroupId: b.optionGroupId,
                isRequired: b.isRequired,
                defaultOptionValueId: b.defaultOptionValueId ?? null,
                sortOrder: b.sortOrder
              }))
            );
          }
        }
      });

      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId,
        id: productId,
        includeArchived: true
      });
      return { product: loaded!.detail };
    }
  );

  fastify.delete<{ Params: { productId: string } }>(
    '/api/staff/products/:productId',
    async (request, reply) => {
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'catalog.write'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const productId = parseUuid(request.params.productId, 'productId');

      const [updated] = await db
        .update(products)
        .set({ isArchived: true, isAvailable: false, updatedAt: new Date() })
        .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
        .returning({ id: products.id });

      if (!updated) {
        throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
      }

      return { ok: true };
    }
  );
}
