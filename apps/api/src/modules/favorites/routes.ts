import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  createFavoriteSchema,
  type CustomerFavoriteDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { customerFavorites } from '../../db/catalogRecipesSchema.js';
import { cartItemOptions, cartItems, carts, products } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { evaluateUnifiedProductAvailability } from '../../lib/availability.js';
import { conflict, notFound } from '../../lib/errors.js';
import { validateAndPriceDrinkSelection } from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import { loadProductDetailBySlugOrId } from '../catalog/queries.js';
import { buildCartDto } from '../cart/routes.js';
import {
  ensureMerchantCustomerRecord,
  requireActiveMerchant,
  resolveRequestLocale
} from '../tenancy/resolver.js';

export function registerFavoritesRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  async function buildFavoritesList(
    merchantId: string,
    customerId: string,
    locale: 'en' | 'km',
    branchId?: string
  ): Promise<CustomerFavoriteDto[]> {
    const rows = await db
      .select({
        fav: customerFavorites,
        product: products
      })
      .from(customerFavorites)
      .innerJoin(products, eq(customerFavorites.productId, products.id))
      .where(
        and(
          eq(customerFavorites.merchantId, merchantId),
          eq(customerFavorites.customerId, customerId)
        )
      )
      .orderBy(desc(customerFavorites.createdAt));

    const dtos: CustomerFavoriteDto[] = [];
    for (const { fav } of rows) {
      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId,
        id: fav.productId,
        includeArchived: true,
        locale,
        branchId
      });
      if (!loaded) continue;

      const savedPairs = Array.isArray(fav.selectedOptionsJson) ? fav.selectedOptionsJson : [];
      const optionQuantities: Record<string, number> = {};
      const selectedIds: string[] = [];
      for (const pair of savedPairs) {
        selectedIds.push(pair.optionValueId);
        optionQuantities[pair.optionValueId] = pair.quantity ?? 1;
      }

      const valueLookup = new Map<
        string,
        { groupName: string; label: string; priceDeltaCents: number; isAvailable: boolean }
      >();
      for (const g of loaded.groups) {
        for (const v of g.values) {
          valueLookup.set(v.id, {
            groupName: g.name,
            label: v.label,
            priceDeltaCents: v.priceDeltaCents,
            isAvailable: v.isAvailable
          });
        }
      }

      const itemAvail = evaluateUnifiedProductAvailability({
        product: {
          id: loaded.detail.id,
          name: loaded.detail.name,
          isAvailable: loaded.detail.isAvailable || loaded.availability.isAvailable,
          isArchived: loaded.detail.isArchived,
          availableFromTime: loaded.detail.availableFromTime,
          availableUntilTime: loaded.detail.availableUntilTime,
          startsAt: loaded.detail.startsAt,
          endsAt: loaded.detail.endsAt,
          requiredEquipmentCodes: loaded.detail.requiredEquipmentCodes ?? []
        },
        branch: loaded.branch
          ? { id: loaded.branch.id, name: loaded.branch.name, isOpen: loaded.branch.isOpen }
          : null,
        branchOverrideAvailable: loaded.branchOverrideAvailable,
        restrictions: loaded.restrictions,
        equipmentStatuses: loaded.equipmentStatuses,
        ingredientStocks: loaded.ingredientStocks,
        recipeItems: loaded.recipeItems,
        optionQuantities,
        quantity: 1
      });

      const availableFlag = loaded.availability.isAvailable && itemAvail.isAvailable;
      let unavailableReason = !loaded.availability.isAvailable
        ? loaded.availability.unavailableReason
        : itemAvail.unavailableReason;

      let currentUnitTotalCents = loaded.priceable.basePriceCents;
      try {
        const priced = validateAndPriceDrinkSelection({
          product: loaded.priceable,
          assignedGroups: loaded.groups,
          selectedOptionValueIds: selectedIds,
          optionQuantities,
          quantity: 1
        });
        currentUnitTotalCents = priced.unitTotalCents;
      } catch (err) {
        if (!unavailableReason) {
          unavailableReason = err instanceof Error ? err.message : 'Option unavailable';
        }
      }

      const selectedOptions = savedPairs.map((pair) => {
        const meta = valueLookup.get(pair.optionValueId);
        const qty = pair.quantity ?? 1;
        return {
          optionValueId: pair.optionValueId,
          groupName: meta?.groupName ?? 'Option',
          label: meta ? (qty > 1 ? `${qty}× ${meta.label}` : meta.label) : 'Removed Option',
          quantity: qty,
          priceDeltaCents: (meta?.priceDeltaCents ?? 0) * qty,
          isAvailable: Boolean(meta?.isAvailable)
        };
      });

      dtos.push({
        id: fav.id,
        merchantId: fav.merchantId,
        customerId: fav.customerId,
        productId: loaded.detail.id,
        productSlug: loaded.detail.slug,
        productName: loaded.detail.name,
        imagePath: loaded.detail.imagePath,
        label: fav.label,
        selectedOptions,
        specialInstructions: fav.specialInstructions ?? null,
        currentUnitTotalCents,
        isAvailable: availableFlag && selectedOptions.every((o) => o.isAvailable),
        unavailableReason,
        createdAt: fav.createdAt.toISOString()
      });
    }

    return dtos;
  }

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/favorites',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const locale = resolveRequestLocale(request, merchant.defaultLocale);
      const branchId = request.query?.branchId?.trim()
        ? parseUuid(request.query.branchId.trim(), 'branchId')
        : undefined;
      const favorites = await buildFavoritesList(merchant.merchantId, auth.customerId, locale, branchId);
      return { favorites };
    }
  );

  fastify.post('/api/favorites', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(createFavoriteSchema, request.body);

    const loaded = await loadProductDetailBySlugOrId(db, {
      merchantId: merchant.merchantId,
      id: body.productId,
      enforceAvailabilityWindow: false
    });
    if (!loaded) {
      throw notFound('PRODUCT_NOT_FOUND', 'Product not found.');
    }

    const pricing = validateAndPriceDrinkSelection({
      product: { ...loaded.priceable, outsideAvailabilityWindow: false, isAvailable: true },
      assignedGroups: loaded.groups,
      selectedOptionValueIds: body.optionValueIds,
      optionQuantities: body.optionQuantities,
      quantity: 1
    });

    await ensureMerchantCustomerRecord(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId
    });

    const [created] = await db
      .insert(customerFavorites)
      .values({
        merchantId: merchant.merchantId,
        customerId: auth.customerId,
        productId: body.productId,
        label: body.label?.trim() || loaded.detail.name,
        selectedOptionsJson: pricing.selectedOptions.map((o) => ({
          optionValueId: o.optionValueId,
          quantity: o.quantity
        })),
        specialInstructions: body.specialInstructions ?? null
      })
      .returning();

    const list = await buildFavoritesList(
      merchant.merchantId,
      auth.customerId,
      resolveRequestLocale(request, merchant.defaultLocale)
    );
    const favorite = list.find((f) => f.id === created!.id) ?? list[0];
    return reply.status(201).send({ favorite });
  });

  fastify.delete<{ Params: { favoriteId: string } }>(
    '/api/favorites/:favoriteId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const favoriteId = parseUuid(request.params.favoriteId, 'favoriteId');

      const deleted = await db
        .delete(customerFavorites)
        .where(
          and(
            eq(customerFavorites.id, favoriteId),
            eq(customerFavorites.merchantId, merchant.merchantId),
            eq(customerFavorites.customerId, auth.customerId)
          )
        )
        .returning({ id: customerFavorites.id });
      if (deleted.length === 0) {
        throw notFound('FAVORITE_NOT_FOUND', 'Saved favorite not found.');
      }
      return { ok: true };
    }
  );

  fastify.post<{ Params: { favoriteId: string }; Body: { branchId?: string; quantity?: number } }>(
    '/api/favorites/:favoriteId/add-to-cart',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const favoriteId = parseUuid(request.params.favoriteId, 'favoriteId');
      const branchId = request.body?.branchId?.trim()
        ? parseUuid(request.body.branchId.trim(), 'branchId')
        : undefined;
      const qty = Math.max(1, Math.min(20, request.body?.quantity ?? 1));

      const [fav] = await db
        .select()
        .from(customerFavorites)
        .where(
          and(
            eq(customerFavorites.id, favoriteId),
            eq(customerFavorites.merchantId, merchant.merchantId),
            eq(customerFavorites.customerId, auth.customerId)
          )
        )
        .limit(1);
      if (!fav) {
        throw notFound('FAVORITE_NOT_FOUND', 'Saved favorite not found.');
      }

      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId: merchant.merchantId,
        id: fav.productId,
        branchId
      });
      if (!loaded || !loaded.availability.isAvailable) {
        throw conflict(
          'ITEM_UNAVAILABLE',
          loaded?.availability.unavailableReason ?? 'Favorite drink is currently unavailable.'
        );
      }

      const savedPairs = Array.isArray(fav.selectedOptionsJson) ? fav.selectedOptionsJson : [];
      const optionValueIds = savedPairs.map((p) => p.optionValueId);
      const optionQuantities = Object.fromEntries(savedPairs.map((p) => [p.optionValueId, p.quantity]));

      const priced = validateAndPriceDrinkSelection({
        product: loaded.priceable,
        assignedGroups: loaded.groups,
        selectedOptionValueIds: optionValueIds,
        optionQuantities,
        quantity: qty
      });

      await ensureMerchantCustomerRecord(db, {
        merchantId: merchant.merchantId,
        customerId: auth.customerId
      });
      await db
        .insert(carts)
        .values({ merchantId: merchant.merchantId, customerId: auth.customerId })
        .onConflictDoNothing({ target: [carts.merchantId, carts.customerId] });
      const [cartRow] = await db
        .select({ id: carts.id })
        .from(carts)
        .where(and(eq(carts.merchantId, merchant.merchantId), eq(carts.customerId, auth.customerId)))
        .limit(1);

      await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(cartItems)
          .values({
            cartId: cartRow!.id,
            productId: fav.productId,
            quantity: qty,
            specialInstructions: fav.specialInstructions
          })
          .returning({ id: cartItems.id });
        if (priced.selectedOptions.length > 0) {
          await tx.insert(cartItemOptions).values(
            priced.selectedOptions.map((o) => ({
              cartItemId: inserted!.id,
              optionValueId: o.optionValueId,
              quantity: o.quantity
            }))
          );
        }
        await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartRow!.id));
      });

      const branchRef = loaded.branch
        ? { id: loaded.branch.id, name: loaded.branch.name, isOpen: loaded.branch.isOpen }
        : null;
      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branchRef);
      return reply.status(201).send({ cart });
    }
  );
}
