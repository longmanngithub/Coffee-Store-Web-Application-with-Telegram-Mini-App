import { and, asc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  addCartItemSchema,
  updateCartItemSchema,
  type CartDto,
  type CartItemDto,
  type CartItemOptionDto,
  type TemperatureMode
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  cartItemOptions,
  cartItems,
  carts,
  optionGroups,
  optionValues,
  products
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { AppError, badRequest, notFound } from '../../lib/errors.js';
import { validateAndPriceDrinkSelection } from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import {
  loadOptionGroupsForProducts,
  loadProductDetailBySlugOrId
} from '../catalog/queries.js';
import { ensureMerchantCustomerRecord, requireActiveMerchant } from '../tenancy/resolver.js';

async function getOrCreateCartId(
  db: AppDb,
  merchantId: string,
  customerId: string
): Promise<string> {
  await ensureMerchantCustomerRecord(db, { merchantId, customerId });
  await db
    .insert(carts)
    .values({ merchantId, customerId })
    .onConflictDoNothing({ target: [carts.merchantId, carts.customerId] });
  const [cart] = await db
    .select({ id: carts.id })
    .from(carts)
    .where(and(eq(carts.merchantId, merchantId), eq(carts.customerId, customerId)))
    .limit(1);
  if (!cart) {
    throw new Error('Failed to load customer cart.');
  }
  return cart.id;
}

export async function buildCartDto(
  db: AppDb,
  merchantId: string,
  customerId: string
): Promise<CartDto> {
  const cartId = await getOrCreateCartId(db, merchantId, customerId);

  const itemRows = await db
    .select({
      cartItem: cartItems,
      product: products
    })
    .from(cartItems)
    .innerJoin(products, eq(cartItems.productId, products.id))
    .where(eq(cartItems.cartId, cartId))
    .orderBy(asc(cartItems.createdAt));

  if (itemRows.length === 0) {
    return {
      id: cartId,
      currency: 'USD',
      items: [],
      subtotalCents: 0,
      totalItemsCount: 0
    };
  }

  const cartItemIds = itemRows.map((r) => r.cartItem.id);
  const productIds = Array.from(new Set(itemRows.map((r) => r.product.id)));

  const [selectedOptRows, groupsByProduct] = await Promise.all([
    db
      .select({
        cartItemId: cartItemOptions.cartItemId,
        optionValueId: optionValues.id,
        optionGroupId: optionGroups.id,
        groupCode: optionGroups.code,
        groupName: optionGroups.name,
        label: optionValues.label,
        priceDeltaCents: optionValues.priceDeltaCents,
        groupSort: optionGroups.sortOrder,
        valSort: optionValues.sortOrder
      })
      .from(cartItemOptions)
      .innerJoin(optionValues, eq(cartItemOptions.optionValueId, optionValues.id))
      .innerJoin(optionGroups, eq(optionValues.optionGroupId, optionGroups.id))
      .where(inArray(cartItemOptions.cartItemId, cartItemIds))
      .orderBy(asc(optionGroups.sortOrder), asc(optionValues.sortOrder)),
    loadOptionGroupsForProducts(db, productIds)
  ]);

  const rawOptsByItemId = new Map<string, typeof selectedOptRows>();
  for (const row of selectedOptRows) {
    const list = rawOptsByItemId.get(row.cartItemId) ?? [];
    list.push(row);
    rawOptsByItemId.set(row.cartItemId, list);
  }

  let subtotalCents = 0;
  let totalItemsCount = 0;

  const items: CartItemDto[] = itemRows.map(({ cartItem, product }) => {
    const itemOptRows = rawOptsByItemId.get(cartItem.id) ?? [];
    const selectedIds = itemOptRows.map((o) => o.optionValueId);
    const assignedGroups = groupsByProduct.get(product.id) ?? [];

    let isValid = true;
    let unavailableReason: string | null = null;
    let unitTotalCents =
      product.basePriceCents + itemOptRows.reduce((s, o) => s + o.priceDeltaCents, 0);
    let lineTotalCents = unitTotalCents * cartItem.quantity;
    let optionsDto: CartItemOptionDto[] = itemOptRows.map((o) => ({
      optionValueId: o.optionValueId,
      groupCode: o.groupCode,
      groupName: o.groupName,
      label: o.label,
      priceDeltaCents: o.priceDeltaCents
    }));

    try {
      const priced = validateAndPriceDrinkSelection({
        product: {
          id: product.id,
          name: product.name,
          basePriceCents: product.basePriceCents,
          temperatureMode: product.temperatureMode as TemperatureMode,
          isAvailable: product.isAvailable,
          isArchived: product.isArchived
        },
        assignedGroups,
        selectedOptionValueIds: selectedIds,
        quantity: cartItem.quantity
      });
      unitTotalCents = priced.unitTotalCents;
      lineTotalCents = priced.lineTotalCents;
      optionsDto = priced.selectedOptions.map((o) => ({
        optionValueId: o.optionValueId,
        groupCode: o.groupCode,
        groupName: o.groupName,
        label: o.optionLabel,
        priceDeltaCents: o.priceDeltaCents
      }));
    } catch (err) {
      isValid = false;
      unavailableReason =
        err instanceof AppError ? err.message : 'This item needs attention before checkout.';
    }

    subtotalCents += lineTotalCents;
    totalItemsCount += cartItem.quantity;

    return {
      id: cartItem.id,
      productId: product.id,
      productSlug: product.slug,
      productName: product.name,
      imagePath: product.imagePath,
      quantity: cartItem.quantity,
      basePriceCents: product.basePriceCents,
      unitTotalCents,
      lineTotalCents,
      specialInstructions: cartItem.specialInstructions,
      isValid,
      unavailableReason,
      options: optionsDto
    };
  });

  return {
    id: cartId,
    currency: 'USD',
    items,
    subtotalCents,
    totalItemsCount
  };
}

function optionSignature(ids: string[]): string {
  return [...new Set(ids)].sort().join(',');
}

export function registerCartRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  fastify.get('/api/cart', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const cart = await buildCartDto(db, merchant.merchantId, auth.customerId);
    return { cart };
  });

  fastify.post('/api/cart/items', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(addCartItemSchema, request.body);

    const loaded = await loadProductDetailBySlugOrId(db, {
      merchantId: merchant.merchantId,
      id: body.productId
    });
    if (!loaded) {
      throw notFound('PRODUCT_NOT_FOUND', 'Drink not found.');
    }

    const pricing = validateAndPriceDrinkSelection({
      product: loaded.priceable,
      assignedGroups: loaded.groups,
      selectedOptionValueIds: body.optionValueIds,
      quantity: body.quantity
    });

    const resolvedIds = pricing.selectedOptions.map((o) => o.optionValueId);
    const targetSig = optionSignature(resolvedIds);
    const targetNote = body.specialInstructions ?? null;
    const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);

    const existingItems = await db
      .select()
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cartId), eq(cartItems.productId, body.productId)));

    let matchingItemId: string | null = null;
    let existingQuantity = 0;

    if (existingItems.length > 0) {
      const existingIds = existingItems.map((i) => i.id);
      const existingOpts = await db
        .select()
        .from(cartItemOptions)
        .where(inArray(cartItemOptions.cartItemId, existingIds));

      const optsByItem = new Map<string, string[]>();
      for (const o of existingOpts) {
        const arr = optsByItem.get(o.cartItemId) ?? [];
        arr.push(o.optionValueId);
        optsByItem.set(o.cartItemId, arr);
      }

      for (const candidate of existingItems) {
        const sig = optionSignature(optsByItem.get(candidate.id) ?? []);
        if (sig === targetSig && (candidate.specialInstructions ?? null) === targetNote) {
          matchingItemId = candidate.id;
          existingQuantity = candidate.quantity;
          break;
        }
      }
    }

    await db.transaction(async (tx) => {
      if (matchingItemId) {
        const mergedQty = existingQuantity + body.quantity;
        if (mergedQty > 20) {
          throw badRequest('MAX_QUANTITY_EXCEEDED', 'Maximum quantity per drink line is 20.');
        }
        await tx
          .update(cartItems)
          .set({ quantity: mergedQty, updatedAt: new Date() })
          .where(eq(cartItems.id, matchingItemId));
      } else {
        const [inserted] = await tx
          .insert(cartItems)
          .values({
            cartId,
            productId: body.productId,
            quantity: body.quantity,
            specialInstructions: targetNote
          })
          .returning({ id: cartItems.id });

        if (!inserted) {
          throw new Error('Failed to add cart item.');
        }

        if (resolvedIds.length > 0) {
          await tx.insert(cartItemOptions).values(
            resolvedIds.map((optionValueId) => ({
              cartItemId: inserted.id,
              optionValueId
            }))
          );
        }
      }

      await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
    });

    const cart = await buildCartDto(db, merchant.merchantId, auth.customerId);
    return reply.status(201).send({ cart });
  });

  fastify.patch<{ Params: { itemId: string } }>(
    '/api/cart/items/:itemId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const itemId = parseUuid(request.params.itemId, 'itemId');
      const body = parseBody(updateCartItemSchema, request.body);

      const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);

      const [existing] = await db
        .select()
        .from(cartItems)
        .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartId)))
        .limit(1);

      if (!existing) {
        throw notFound('CART_ITEM_NOT_FOUND', 'Cart item not found.');
      }

      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId: merchant.merchantId,
        id: existing.productId
      });
      if (!loaded) {
        throw notFound('PRODUCT_NOT_FOUND', 'Drink no longer exists.');
      }

      let optionValueIds = body.optionValueIds;
      if (optionValueIds === undefined) {
        const currentOpts = await db
          .select({ optionValueId: cartItemOptions.optionValueId })
          .from(cartItemOptions)
          .where(eq(cartItemOptions.cartItemId, itemId));
        optionValueIds = currentOpts.map((o) => o.optionValueId);
      }

      const nextQty = body.quantity ?? existing.quantity;
      const pricing = validateAndPriceDrinkSelection({
        product: loaded.priceable,
        assignedGroups: loaded.groups,
        selectedOptionValueIds: optionValueIds,
        quantity: nextQty
      });

      const resolvedIds = pricing.selectedOptions.map((o) => o.optionValueId);

      await db.transaction(async (tx) => {
        await tx
          .update(cartItems)
          .set({
            quantity: nextQty,
            ...(body.specialInstructions !== undefined
              ? { specialInstructions: body.specialInstructions }
              : {}),
            updatedAt: new Date()
          })
          .where(eq(cartItems.id, itemId));

        if (body.optionValueIds !== undefined) {
          await tx.delete(cartItemOptions).where(eq(cartItemOptions.cartItemId, itemId));
          if (resolvedIds.length > 0) {
            await tx.insert(cartItemOptions).values(
              resolvedIds.map((optionValueId) => ({
                cartItemId: itemId,
                optionValueId
              }))
            );
          }
        }

        await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
      });

      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId);
      return { cart };
    }
  );

  fastify.delete<{ Params: { itemId: string } }>(
    '/api/cart/items/:itemId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const itemId = parseUuid(request.params.itemId, 'itemId');
      const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);

      const deleted = await db
        .delete(cartItems)
        .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartId)))
        .returning({ id: cartItems.id });

      if (deleted.length === 0) {
        throw notFound('CART_ITEM_NOT_FOUND', 'Cart item not found.');
      }

      await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));

      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId);
      return { cart };
    }
  );
}
