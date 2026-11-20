import { asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createProductSchema,
  toggleAvailabilitySchema,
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
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import {
  loadPickupLocations,
  loadProductDetailBySlugOrId,
  loadProductSummaries,
  loadStoreSettings
} from './queries.js';

export function registerCatalogRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { authenticateStaff, requireAdmin } = createAuthMiddleware(db, env, betterAuth);

  fastify.get('/api/menu', async (): Promise<MenuResponseDto> => {
    const [store, locations, categoryRows, productRows] = await Promise.all([
      loadStoreSettings(db),
      loadPickupLocations(db),
      db
        .select()
        .from(categories)
        .where(eq(categories.isActive, true))
        .orderBy(asc(categories.sortOrder), asc(categories.name)),
      loadProductSummaries(db, { includeArchived: false })
    ]);

    return {
      store,
      locations,
      categories: categoryRows.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        sortOrder: c.sortOrder
      })),
      products: productRows
    };
  });

  fastify.get<{ Params: { slug: string } }>('/api/menu/:slug', async (request) => {
    const slug = request.params.slug.trim();
    const loaded = await loadProductDetailBySlugOrId(db, { slug });
    if (!loaded) {
      throw notFound('PRODUCT_NOT_FOUND', 'Drink not found.');
    }
    return { product: loaded.detail };
  });

  fastify.get('/api/staff/menu', async (request) => {
    await authenticateStaff(request);

    const [categoryRows, productRows, allGroups, allValues] = await Promise.all([
      db.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.name)),
      loadProductSummaries(db, { includeArchived: true }),
      db.select().from(optionGroups).orderBy(asc(optionGroups.sortOrder)),
      db.select().from(optionValues).orderBy(asc(optionValues.sortOrder), asc(optionValues.label))
    ]);

    const valuesByGroupId = new Map<string, typeof allValues>();
    for (const v of allValues) {
      const list = valuesByGroupId.get(v.optionGroupId) ?? [];
      list.push(v);
      valuesByGroupId.set(v.optionGroupId, list);
    }

    return {
      categories: categoryRows.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        sortOrder: c.sortOrder
      })),
      products: productRows,
      optionGroups: allGroups.map((g) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        selectionType: g.selectionType as OptionSelectionType,
        isRequired: g.isRequired,
        onlyWhenIced: g.onlyWhenIced,
        sortOrder: g.sortOrder,
        values: (valuesByGroupId.get(g.id) ?? []).map((v) => ({
          id: v.id,
          optionGroupId: v.optionGroupId,
          code: v.code,
          label: v.label,
          priceDeltaCents: v.priceDeltaCents,
          onlyWhenIced: v.onlyWhenIced,
          isAvailable: v.isAvailable,
          sortOrder: v.sortOrder
        }))
      }))
    };
  });

  fastify.patch<{ Params: { productId: string } }>(
    '/api/staff/products/:productId/availability',
    async (request) => {
      await authenticateStaff(request);
      const productId = parseUuid(request.params.productId, 'productId');
      const body = parseBody(toggleAvailabilitySchema, request.body);

      const [updated] = await db
        .update(products)
        .set({ isAvailable: body.isAvailable, updatedAt: new Date() })
        .where(eq(products.id, productId))
        .returning();

      if (!updated) {
        throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
      }

      const loaded = await loadProductDetailBySlugOrId(db, {
        id: productId,
        includeArchived: true
      });
      return { product: loaded!.detail };
    }
  );

  fastify.patch<{ Params: { optionValueId: string } }>(
    '/api/staff/option-values/:optionValueId/availability',
    async (request) => {
      await authenticateStaff(request);
      const optionValueId = parseUuid(request.params.optionValueId, 'optionValueId');
      const body = parseBody(toggleAvailabilitySchema, request.body);

      const [updated] = await db
        .update(optionValues)
        .set({ isAvailable: body.isAvailable })
        .where(eq(optionValues.id, optionValueId))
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
    await requireAdmin(request);
    const body = parseBody(createProductSchema, request.body);

    const [cat] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, body.categoryId))
      .limit(1);

    if (!cat) {
      throw badRequest('INVALID_CATEGORY', 'Category does not exist.');
    }

    const [existingSlug] = await db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.slug, body.slug))
      .limit(1);

    if (existingSlug) {
      throw conflict('SLUG_EXISTS', 'A drink with this slug already exists.');
    }

    if (body.optionGroupBindings && body.optionGroupBindings.length > 0) {
      const groupIds = body.optionGroupBindings.map((b) => b.optionGroupId);
      const foundGroups = await db
        .select({ id: optionGroups.id })
        .from(optionGroups)
        .where(inArray(optionGroups.id, groupIds));
      if (foundGroups.length !== new Set(groupIds).size) {
        throw badRequest('INVALID_OPTION_GROUP', 'One or more optionGroupId values do not exist.');
      }
    }

    const productId = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(products)
        .values({
          categoryId: body.categoryId,
          slug: body.slug,
          name: body.name,
          description: body.description,
          imagePath: body.imagePath ?? null,
          basePriceCents: body.basePriceCents,
          currency: 'USD',
          temperatureMode: body.temperatureMode,
          isAvailable: body.isAvailable,
          sortOrder: body.sortOrder
        })
        .returning({ id: products.id });

      if (!inserted) {
        throw new Error('Failed to insert product.');
      }

      if (body.optionGroupBindings && body.optionGroupBindings.length > 0) {
        await tx.insert(productOptionGroups).values(
          body.optionGroupBindings.map((b) => ({
            productId: inserted.id,
            optionGroupId: b.optionGroupId,
            isRequired: b.isRequired,
            defaultOptionValueId: b.defaultOptionValueId ?? null,
            sortOrder: b.sortOrder
          }))
        );
      }

      return inserted.id;
    });

    const loaded = await loadProductDetailBySlugOrId(db, {
      id: productId,
      includeArchived: true
    });
    return reply.status(201).send({ product: loaded!.detail });
  });

  fastify.patch<{ Params: { productId: string } }>(
    '/api/staff/products/:productId',
    async (request) => {
      await requireAdmin(request);
      const productId = parseUuid(request.params.productId, 'productId');
      const body = parseBody(updateProductSchema, request.body);

      const [existing] = await db
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);

      if (!existing) {
        throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
      }

      if (body.categoryId) {
        const [cat] = await db
          .select({ id: categories.id })
          .from(categories)
          .where(eq(categories.id, body.categoryId))
          .limit(1);
        if (!cat) {
          throw badRequest('INVALID_CATEGORY', 'Category does not exist.');
        }
      }

      if (body.slug && body.slug !== existing.slug) {
        const [dup] = await db
          .select({ id: products.id })
          .from(products)
          .where(eq(products.slug, body.slug))
          .limit(1);
        if (dup) {
          throw conflict('SLUG_EXISTS', 'A drink with this slug already exists.');
        }
      }

      await db.transaction(async (tx) => {
        await tx
          .update(products)
          .set({
            ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
            ...(body.slug !== undefined ? { slug: body.slug } : {}),
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.description !== undefined ? { description: body.description } : {}),
            ...(body.imagePath !== undefined ? { imagePath: body.imagePath } : {}),
            ...(body.basePriceCents !== undefined
              ? { basePriceCents: body.basePriceCents }
              : {}),
            ...(body.temperatureMode !== undefined
              ? { temperatureMode: body.temperatureMode }
              : {}),
            ...(body.isAvailable !== undefined ? { isAvailable: body.isAvailable } : {}),
            ...(body.isArchived !== undefined ? { isArchived: body.isArchived } : {}),
            ...(body.sortOrder !== undefined ? { sortOrder: body.sortOrder } : {}),
            updatedAt: new Date()
          })
          .where(eq(products.id, productId));

        if (body.optionGroupBindings !== undefined) {
          await tx
            .delete(productOptionGroups)
            .where(eq(productOptionGroups.productId, productId));
          if (body.optionGroupBindings.length > 0) {
            await tx.insert(productOptionGroups).values(
              body.optionGroupBindings.map((b) => ({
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
        id: productId,
        includeArchived: true
      });
      return { product: loaded!.detail };
    }
  );

  fastify.delete<{ Params: { productId: string } }>(
    '/api/staff/products/:productId',
    async (request) => {
      await requireAdmin(request);
      const productId = parseUuid(request.params.productId, 'productId');

      const [updated] = await db
        .update(products)
        .set({ isArchived: true, isAvailable: false, updatedAt: new Date() })
        .where(eq(products.id, productId))
        .returning({ id: products.id });

      if (!updated) {
        throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
      }

      return { ok: true };
    }
  );
}
