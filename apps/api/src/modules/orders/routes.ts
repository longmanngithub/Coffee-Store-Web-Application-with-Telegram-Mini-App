import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { convertUsdCentsToKhrRiel, createOrderSchema } from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  authUsers,
  cartItemOptions,
  cartItems,
  carts,
  customers,
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents,
  pickupLocations
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import type { EmailSender } from '../../lib/email.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { validateAndPriceDrinkSelection } from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import {
  loadLatestMerchantExchangeRate,
  loadPickupLocationById,
  loadProductDetailBySlugOrId,
  loadStoreSettings
} from '../catalog/queries.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import { notifyAndPersistOrderReceipt } from '../telegram/orderReceipt.js';
import { ensureMerchantCustomerRecord, requireActiveMerchant } from '../tenancy/resolver.js';
import { loadOrderDtoById, loadOrdersDtos } from './queries.js';

export function registerOrderRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance,
  realtimeHub?: OrderRealtimeHub,
  telegramNotifier?: TelegramNotifier,
  emailSender?: EmailSender,
  telegramAppBaseUrl?: string
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  fastify.post('/api/orders', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(createOrderSchema, request.body);

    const checkoutCurrency = body.checkoutCurrency ?? merchant.baseCurrency;
    if (!merchant.checkoutCurrencies.includes(checkoutCurrency)) {
      throw badRequest(
        'UNSUPPORTED_CHECKOUT_CURRENCY',
        `${checkoutCurrency} is not enabled for ${merchant.name}.`
      );
    }

    const createdOrder = await db.transaction(async (tx) => {
      const store = await loadStoreSettings(tx, merchant.merchantId);
      if (!store.isOpen) {
        throw conflict('STORE_CLOSED', `${merchant.name} is currently closed for new pickup orders.`);
      }

      await ensureMerchantCustomerRecord(tx as unknown as AppDb, {
        merchantId: merchant.merchantId,
        customerId: auth.customerId
      });

      const [custRow] = await tx
        .select({ isGuest: customers.isGuest })
        .from(customers)
        .where(eq(customers.id, auth.customerId))
        .limit(1);

      let selectedLocation = body.pickupLocationId
        ? await loadPickupLocationById(tx, body.pickupLocationId, merchant.merchantId)
        : null;

      if (body.pickupLocationId) {
        if (!selectedLocation) {
          throw notFound('LOCATION_NOT_FOUND', 'Selected pickup location was not found.');
        }
        if (!selectedLocation.isOpen) {
          throw conflict(
            'LOCATION_CLOSED',
            `${selectedLocation.name} is currently closed for pickup orders.`
          );
        }
      } else {
        const allLocs = await tx
          .select()
          .from(pickupLocations)
          .where(eq(pickupLocations.merchantId, merchant.merchantId))
          .orderBy(desc(pickupLocations.isDefault), asc(pickupLocations.sortOrder));
        const openDefault = allLocs.find((l) => l.isOpen);
        if (allLocs.length > 0 && !openDefault) {
          throw conflict(
            'LOCATION_CLOSED',
            `All ${merchant.name} pickup locations are currently closed.`
          );
        }
        if (openDefault) {
          selectedLocation = {
            id: openDefault.id,
            merchantId: openDefault.merchantId,
            slug: openDefault.slug,
            name: openDefault.name,
            district: openDefault.district,
            address: openDefault.address,
            pickupInstructions: openDefault.pickupInstructions,
            operatingHoursText: openDefault.operatingHoursText,
            latitude: openDefault.latitude,
            longitude: openDefault.longitude,
            isOpen: openDefault.isOpen,
            isDefault: openDefault.isDefault,
            sortOrder: openDefault.sortOrder
          };
        }
      }

      const [cart] = await tx
        .select({ id: carts.id })
        .from(carts)
        .where(and(eq(carts.merchantId, merchant.merchantId), eq(carts.customerId, auth.customerId)))
        .limit(1);

      if (!cart) {
        throw badRequest('EMPTY_CART', 'Your cart is empty.');
      }

      const itemRows = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id))
        .orderBy(asc(cartItems.createdAt));

      if (itemRows.length === 0) {
        throw badRequest('EMPTY_CART', 'Your cart is empty.');
      }

      const itemIds = itemRows.map((i) => i.id);
      const optRows = await tx
        .select()
        .from(cartItemOptions)
        .where(inArray(cartItemOptions.cartItemId, itemIds));

      const optIdsByItemId = new Map<string, string[]>();
      for (const opt of optRows) {
        const arr = optIdsByItemId.get(opt.cartItemId) ?? [];
        arr.push(opt.optionValueId);
        optIdsByItemId.set(opt.cartItemId, arr);
      }

      const pricedLines = [];
      let subtotalCents = 0;

      for (const item of itemRows) {
        const loaded = await loadProductDetailBySlugOrId(tx, {
          merchantId: merchant.merchantId,
          id: item.productId
        });
        if (!loaded) {
          throw conflict('ITEM_UNAVAILABLE', 'A drink in your cart is no longer on the menu.');
        }

        const pricing = validateAndPriceDrinkSelection({
          product: loaded.priceable,
          assignedGroups: loaded.groups,
          selectedOptionValueIds: optIdsByItemId.get(item.id) ?? [],
          quantity: item.quantity
        });

        subtotalCents += pricing.lineTotalCents;
        pricedLines.push({
          productId: loaded.priceable.id,
          productName: loaded.priceable.name,
          basePriceCents: loaded.priceable.basePriceCents,
          quantity: item.quantity,
          specialInstructions: item.specialInstructions,
          pricing
        });
      }

      const seqRes = await tx.execute<{ seq: string | number }>(
        sql`SELECT nextval('order_number_seq') AS seq`
      );
      const seqNum = seqRes.rows[0]?.seq;
      if (seqNum === undefined) {
        throw new Error('Failed to generate order number sequence.');
      }
      const orderNumber = `KC-${seqNum}`;
      const rateInfo =
        checkoutCurrency === 'KHR'
          ? await loadLatestMerchantExchangeRate(tx, merchant.merchantId)
          : null;
      const checkoutTotalMinor =
        checkoutCurrency === 'KHR' && rateInfo
          ? convertUsdCentsToKhrRiel(subtotalCents, rateInfo.rate, rateInfo.roundingStep)
          : subtotalCents;

      const [insertedOrder] = await tx
        .insert(orders)
        .values({
          merchantId: merchant.merchantId,
          orderNumber,
          customerId: auth.customerId,
          sourcePlatform: auth.platform,
          pickupName: body.pickupName,
          contactPhone: body.contactPhone,
          pickupLocationId: selectedLocation?.id ?? null,
          pickupLocationNameSnapshot: selectedLocation?.name ?? store.storeName,
          pickupLocationAddressSnapshot: selectedLocation?.address ?? store.pickupAddress,
          status: 'pending_payment',
          subtotalCents,
          totalCents: subtotalCents,
          currency: 'USD',
          paymentClassification: 'real_external',
          verificationStatus: 'unverified',
          providerEvidenceStatus: 'none',
          checkoutCurrency,
          checkoutTotalMinor,
          exchangeRateKhrPerUsd: rateInfo?.rate ?? null,
          isGuestOrder: Boolean(custRow?.isGuest)
        })
        .returning();

      const now = new Date();
      await tx
        .update(customers)
        .set({ phone: body.contactPhone, updatedAt: now })
        .where(eq(customers.id, auth.customerId));

      if (auth.betterAuthUserId) {
        await tx
          .update(authUsers)
          .set({ phone: body.contactPhone, updatedAt: now })
          .where(eq(authUsers.id, auth.betterAuthUserId));
      }

      if (!insertedOrder) {
        throw new Error('Failed to insert order.');
      }

      for (const line of pricedLines) {
        const [insertedItem] = await tx
          .insert(orderItems)
          .values({
            orderId: insertedOrder.id,
            productId: line.productId,
            productNameSnapshot: line.productName,
            basePriceCentsSnapshot: line.basePriceCents,
            quantity: line.quantity,
            unitTotalCentsSnapshot: line.pricing.unitTotalCents,
            lineTotalCentsSnapshot: line.pricing.lineTotalCents,
            specialInstructions: line.specialInstructions
          })
          .returning({ id: orderItems.id });

        if (!insertedItem) {
          throw new Error('Failed to insert order item.');
        }

        if (line.pricing.selectedOptions.length > 0) {
          await tx.insert(orderItemOptions).values(
            line.pricing.selectedOptions.map((opt) => ({
              orderItemId: insertedItem.id,
              groupNameSnapshot: opt.groupName,
              optionLabelSnapshot: opt.optionLabel,
              priceDeltaCentsSnapshot: opt.priceDeltaCents
            }))
          );
        }
      }

      await tx.insert(orderStatusEvents).values({
        merchantId: merchant.merchantId,
        orderId: insertedOrder.id,
        fromStatus: null,
        toStatus: 'pending_payment',
        actorType: 'customer',
        actorId: auth.customerId,
        note: 'Order created awaiting payment'
      });

      return loadOrderDtoById(tx, insertedOrder.id, true, merchant.merchantId);
    });

    if (createdOrder) {
      realtimeHub?.publishOrderEvent({
        type: 'order.created',
        merchantId: merchant.merchantId,
        pickupLocationId: createdOrder.pickupLocationId,
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber,
        customerId: createdOrder.customerId,
        status: createdOrder.status,
        updatedAt: createdOrder.updatedAt
      });
    }

    return reply.status(201).send({ order: createdOrder });
  });

  fastify.get('/api/orders', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const list = await loadOrdersDtos(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      includeEvents: false,
      limit: 50
    });
    return { orders: list };
  });

  fastify.get<{ Params: { orderId: string } }>('/api/orders/:orderId', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const orderId = parseUuid(request.params.orderId, 'orderId');
    const order = await loadOrderDtoById(db, orderId, true, merchant.merchantId);

    if (!order || order.customerId !== auth.customerId) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    return { order };
  });

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/confirm-pickup',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.merchantId, merchant.merchantId)))
        .limit(1);

      if (!existing || existing.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      if (existing.status !== 'ready_for_pickup') {
        throw conflict(
          'ORDER_NOT_READY_FOR_PICKUP',
          `Order ${existing.orderNumber} is currently ${existing.status} and cannot be confirmed as picked up.`
        );
      }

      const updatedOrder = await db.transaction(async (tx) => {
        const now = new Date();
        const [updated] = await tx
          .update(orders)
          .set({
            status: 'completed',
            updatedAt: now
          })
          .where(and(eq(orders.id, orderId), eq(orders.status, 'ready_for_pickup')))
          .returning();

        if (!updated) {
          throw conflict(
            'CONCURRENT_MODIFICATION',
            'Order status was updated concurrently. Please refresh.'
          );
        }

        await tx.insert(orderStatusEvents).values({
          merchantId: merchant.merchantId,
          orderId,
          fromStatus: 'ready_for_pickup',
          toStatus: 'completed',
          actorType: 'customer',
          actorId: auth.customerId,
          note: 'Pickup confirmed by customer'
        });

        return updated;
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, merchant.merchantId);

      realtimeHub?.publishOrderEvent({
        type: 'order.updated',
        merchantId: merchant.merchantId,
        pickupLocationId: updatedOrder.pickupLocationId,
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        customerId: updatedOrder.customerId,
        status: 'completed',
        updatedAt: updatedOrder.updatedAt.toISOString()
      });

      if (telegramNotifier) {
        await notifyAndPersistOrderReceipt({
          db,
          telegramNotifier,
          emailSender,
          appBaseUrl: telegramAppBaseUrl,
          orderId: updatedOrder.id,
          status: 'completed'
        });
      }

      return { order: fullOrder };
    }
  );
}
