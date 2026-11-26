import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  convertUsdCentsToKhrRiel,
  createOrderSchema,
  formatUsdCents,
  reorderSchema,
  type DeliveryAddressSnapshotDto,
  type ReorderChangeDto,
  type ReorderPreviewItemDto,
  type ReorderResponseDto
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  menuDiscountRedemptions,
  menuDiscounts,
  pricingAdjustmentApprovals
} from '../../db/catalogRecipesSchema.js';
import {
  evaluateMenuDiscounts,
  loadActiveMerchantDiscountRules,
  loadCustomerDiscountRedemptionCounts
} from '../catalog/discountEngine.js';
import { customerDeliveryAddresses } from '../../db/deliveryLogisticsSchema.js';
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
import {
  evaluateUnifiedProductAvailability
} from '../../lib/availability.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import {
  calculateCheckoutBreakdown,
  validateAndPriceDrinkSelection
} from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { createAuthMiddleware } from '../../middleware/auth.js';
import {
  loadApprovedPricingAdjustment,
  loadMerchantPricingContext,
  loadPickupLocationById,
  loadProductDetailBySlugOrId,
  loadStoreSettings
} from '../catalog/queries.js';
import {
  buildCartDto,
  validateAndAllocateCartBundleInstances,
  type CartBundleComponentCheckInput
} from '../cart/routes.js';
import type { OrderRealtimeHub } from '../realtime/hub.js';
import type { TelegramNotifier } from '../telegram/notifier.js';
import { ensureMerchantCustomerRecord, requireActiveMerchant } from '../tenancy/resolver.js';
import {
  insertOrderFromPreparedData,
  prepareValidatedCheckoutSnapshot
} from './checkoutService.js';
import {
  acknowledgePickupByCustomer,
  ensureOrderReceiptSnapshot
} from './operations.js';
import { loadOrderDtoById, loadOrdersDtos } from './queries.js';
import {
  expireAbandonedUnpaidOrders
} from '../inventory/ledger.js';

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

    // Independent bounded expiry cleanup before checkout capacity/stock checks so a full branch does not block releasing abandoned unpaid stock
    const preCheckoutSweep = await db.transaction(async (sweepTx) =>
      expireAbandonedUnpaidOrders(sweepTx, {
        merchantId: merchant.merchantId,
        branchId: body.pickupLocationId ?? undefined,
        limit: 25
      })
    );
    for (const sweptBranchId of preCheckoutSweep.expiredBranchIds) {
      realtimeHub?.publishBranchAvailability({
        merchantId: merchant.merchantId,
        branchId: sweptBranchId,
        reason: 'order.unpaid_expired'
      });
    }

    const createdOrder = await db.transaction(async (tx) => {
      const now = new Date();
      const snapshot = await prepareValidatedCheckoutSnapshot(tx, {
        merchant,
        auth,
        body,
        env,
        now
      });
      const isPassOnlyZeroSale = snapshot.isPassOnlyZeroSale;
      const insertedOrder = await insertOrderFromPreparedData(tx, {
        snapshot,
        status: isPassOnlyZeroSale ? 'paid' : 'pending_payment',
        verificationStatus: isPassOnlyZeroSale ? 'staff_verified' : 'unverified',
        providerEvidenceStatus: 'none',
        paidAt: isPassOnlyZeroSale ? now : null,
        verifiedAt: isPassOnlyZeroSale ? now : null,
        statusEventActorType: 'customer',
        statusEventActorId: auth.customerId,
        statusEventNote: isPassOnlyZeroSale
          ? 'Order covered by verified prepaid pass / loyalty points ($0.00 balance due)'
          : 'Order created awaiting payment',
        allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
        createOperationalArtifacts: true,
        finalizePaidLoyaltyMilestone: false,
        now
      });

      return loadOrderDtoById(tx, insertedOrder.id, true, merchant.merchantId, true, true);
    });

    if (createdOrder) {
      if (createdOrder.status !== 'pending_payment') {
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
      if (createdOrder.pickupLocationId) {
        realtimeHub?.publishBranchAvailability({
          merchantId: merchant.merchantId,
          branchId: createdOrder.pickupLocationId,
          reason: 'order.reserved',
          updatedAt: createdOrder.updatedAt
        });
      }
    }

    return reply.status(201).send({ order: createdOrder });
  });

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/reorder',
    async (request, reply): Promise<ReorderResponseDto | void> => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const body = parseBody(reorderSchema, request.body ?? {});

      const existingOrder = await loadOrderDtoById(db, orderId, false, merchant.merchantId);
      if (!existingOrder || existingOrder.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const targetBranchId = body.branchId ?? existingOrder.pickupLocationId ?? undefined;
      const targetBranch = targetBranchId
        ? await loadPickupLocationById(db, targetBranchId, merchant.merchantId)
        : null;
      if (targetBranchId && !targetBranch) {
        throw notFound('LOCATION_NOT_FOUND', 'Selected pickup location was not found.');
      }

      const changes: ReorderChangeDto[] = [];
      const previewItems: ReorderPreviewItemDto[] = [];
      const validCartEntries: Array<{
        productId: string;
        quantity: number;
        specialInstructions: string | null;
        optionPairs: Array<{ optionValueId: string; quantity: number }>;
      }> = [];

      for (const item of existingOrder.items) {
        if (!item.productId) {
          changes.push({
            type: 'item_unavailable',
            productName: item.productName,
            message: `${item.productName} is no longer on the menu.`,
            previousUnitTotalCents: item.unitTotalCents
          });
          previewItems.push({
            productId: null,
            productName: item.productName,
            quantity: item.quantity,
            isAvailable: false,
            unavailableReason: `${item.productName} is no longer on the menu.`,
            previousUnitTotalCents: item.unitTotalCents,
            currentUnitTotalCents: null,
            selectedOptionLabels: item.options.map((o) => o.optionLabel)
          });
          continue;
        }

        const loaded = await loadProductDetailBySlugOrId(db, {
          merchantId: merchant.merchantId,
          id: item.productId,
          branchId: targetBranchId
        });
        if (!loaded || !loaded.availability.isAvailable) {
          const reason = loaded?.availability.unavailableReason ?? `${item.productName} is unavailable.`;
          changes.push({
            type: 'item_unavailable',
            productName: item.productName,
            message: reason,
            previousUnitTotalCents: item.unitTotalCents
          });
          previewItems.push({
            productId: item.productId,
            productName: item.productName,
            quantity: item.quantity,
            isAvailable: false,
            unavailableReason: reason,
            previousUnitTotalCents: item.unitTotalCents,
            currentUnitTotalCents: null,
            selectedOptionLabels: item.options.map((o) => o.optionLabel)
          });
          continue;
        }

        const selectedOptionIds: string[] = [];
        const optionQuantities: Record<string, number> = {};
        let itemHadOptionChange = false;

        for (const histOpt of item.options) {
          const requestedQty = histOpt.quantity ?? 1;
          const cleanLabel = histOpt.optionLabel.replace(/^\d+×\s+/, '').trim();
          const matchingGroup =
            loaded.groups.find((g) => g.name === histOpt.groupName) ??
            loaded.groups.find((g) => g.values.some((v) => v.label === cleanLabel));
          const matchingVal = matchingGroup?.values.find((v) => v.label === cleanLabel);

          if (!matchingVal || !matchingVal.isAvailable) {
            itemHadOptionChange = true;
            changes.push({
              type: 'option_changed',
              productName: loaded.detail.name,
              message: `${histOpt.optionLabel} is no longer available for ${loaded.detail.name}.`
            });
            continue;
          }

          const cappedQty = Math.min(requestedQty, matchingVal.maxQuantity ?? 1);
          if (cappedQty < requestedQty) {
            itemHadOptionChange = true;
            changes.push({
              type: 'option_changed',
              productName: loaded.detail.name,
              message: `${matchingVal.label} maximum quantity changed from ${requestedQty}× to ${cappedQty}×.`
            });
          }

          selectedOptionIds.push(matchingVal.id);
          optionQuantities[matchingVal.id] = cappedQty;
        }

        // Fill defaults for any currently required group not covered by historical selections
        const selectedSet = new Set(selectedOptionIds);
        const isIcedTemp =
          loaded.detail.temperatureMode === 'iced_only' ||
          loaded.groups.some(
            (g) =>
              g.code === 'temperature' &&
              g.values.some((v) => selectedSet.has(v.id) && v.code === 'iced')
          );

        for (const grp of loaded.groups) {
          if (grp.onlyWhenIced && !isIcedTemp) continue;
          if (!grp.isRequired) continue;
          const hasSelectionInGroup = grp.values.some((v) => selectedSet.has(v.id));
          if (!hasSelectionInGroup) {
            const fallbackVal =
              grp.values.find(
                (v) => v.id === grp.defaultOptionValueId && v.isAvailable && (!v.onlyWhenIced || isIcedTemp)
              ) ?? grp.values.find((v) => v.isAvailable && (!v.onlyWhenIced || isIcedTemp));
            if (fallbackVal) {
              selectedOptionIds.push(fallbackVal.id);
              selectedSet.add(fallbackVal.id);
              optionQuantities[fallbackVal.id] = 1;
              if (!itemHadOptionChange) {
                itemHadOptionChange = true;
                changes.push({
                  type: 'option_changed',
                  productName: loaded.detail.name,
                  message: `Default option ${fallbackVal.label} was selected for ${grp.name}.`
                });
              }
            }
          }
        }

        const itemAvailWithOpts = evaluateUnifiedProductAvailability({
          product: {
            id: loaded.detail.id,
            name: loaded.detail.name,
            isAvailable: true,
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
          quantity: item.quantity
        });

        if (!itemAvailWithOpts.isAvailable) {
          changes.push({
            type: 'item_unavailable',
            productName: loaded.detail.name,
            message: itemAvailWithOpts.unavailableReason ?? `${loaded.detail.name} is unavailable.`,
            previousUnitTotalCents: item.unitTotalCents
          });
          previewItems.push({
            productId: loaded.detail.id,
            productName: loaded.detail.name,
            quantity: item.quantity,
            isAvailable: false,
            unavailableReason: itemAvailWithOpts.unavailableReason,
            previousUnitTotalCents: item.unitTotalCents,
            currentUnitTotalCents: null,
            selectedOptionLabels: item.options.map((o) => o.optionLabel)
          });
          continue;
        }

        const repriced = validateAndPriceDrinkSelection({
          product: loaded.priceable,
          assignedGroups: loaded.groups,
          selectedOptionValueIds: selectedOptionIds,
          optionQuantities,
          quantity: item.quantity
        });

        if (repriced.unitTotalCents !== item.unitTotalCents) {
          changes.push({
            type: 'price_changed',
            productName: loaded.detail.name,
            message: `${loaded.detail.name} updated from ${formatUsdCents(item.unitTotalCents)} to ${formatUsdCents(repriced.unitTotalCents)}.`,
            previousUnitTotalCents: item.unitTotalCents,
            currentUnitTotalCents: repriced.unitTotalCents
          });
        }

        previewItems.push({
          productId: loaded.detail.id,
          productName: loaded.detail.name,
          quantity: item.quantity,
          isAvailable: true,
          unavailableReason: null,
          previousUnitTotalCents: item.unitTotalCents,
          currentUnitTotalCents: repriced.unitTotalCents,
          selectedOptionLabels: repriced.selectedOptions.map((o) => o.optionLabel)
        });

        validCartEntries.push({
          productId: loaded.detail.id,
          quantity: item.quantity,
          specialInstructions: item.specialInstructions,
          optionPairs: repriced.selectedOptions.map((o) => ({
            optionValueId: o.optionValueId,
            quantity: o.quantity
          }))
        });
      }

      if ((changes.length > 0 && !body.confirmChanges) || body.previewOnly) {
        const currentCart = await buildCartDto(
          db,
          merchant.merchantId,
          auth.customerId,
          targetBranch ? { id: targetBranch.id, name: targetBranch.name, isOpen: targetBranch.isOpen } : null
        );
        return {
          status: 'needs_review',
          hasChanges: changes.length > 0,
          changes,
          previewItems,
          addedItemsCount: 0,
          cart: currentCart
        };
      }

      if (validCartEntries.length > 0) {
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
          .where(
            and(eq(carts.merchantId, merchant.merchantId), eq(carts.customerId, auth.customerId))
          )
          .limit(1);

        if (cartRow) {
          await db.transaction(async (tx) => {
            for (const entry of validCartEntries) {
              const [inserted] = await tx
                .insert(cartItems)
                .values({
                  cartId: cartRow.id,
                  productId: entry.productId,
                  quantity: entry.quantity,
                  specialInstructions: entry.specialInstructions
                })
                .returning({ id: cartItems.id });
              if (inserted && entry.optionPairs.length > 0) {
                await tx.insert(cartItemOptions).values(
                  entry.optionPairs.map((pair) => ({
                    cartItemId: inserted.id,
                    optionValueId: pair.optionValueId,
                    quantity: pair.quantity
                  }))
                );
              }
            }
            await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartRow.id));
          });
        }
      }

      const updatedCart = await buildCartDto(
        db,
        merchant.merchantId,
        auth.customerId,
        targetBranch ? { id: targetBranch.id, name: targetBranch.name, isOpen: targetBranch.isOpen } : null
      );

      return {
        status: 'added_to_cart',
        hasChanges: changes.length > 0,
        changes,
        previewItems,
        addedItemsCount: validCartEntries.reduce((sum, e) => sum + e.quantity, 0),
        cart: updatedCart
      };
    }
  );

  fastify.get('/api/orders', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const list = await loadOrdersDtos(db, {
      merchantId: merchant.merchantId,
      customerId: auth.customerId,
      includeEvents: false,
      includePickupSecret: true,
      includeDeliveryDetails: true,
      limit: 50
    });
    return { orders: list };
  });

  fastify.get<{ Params: { orderId: string } }>('/api/orders/:orderId', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const orderId = parseUuid(request.params.orderId, 'orderId');
    const order = await loadOrderDtoById(db, orderId, true, merchant.merchantId, true, true);

    if (!order || order.customerId !== auth.customerId) {
      throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    }

    return { order };
  });

  fastify.get<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/receipt',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');
      const order = await loadOrderDtoById(db, orderId, false, merchant.merchantId, false, true);
      if (!order || order.customerId !== auth.customerId) {
        throw notFound('ORDER_NOT_FOUND', 'Order not found.');
      }

      const receipt = await ensureOrderReceiptSnapshot(db, {
        merchantId: merchant.merchantId,
        orderId: order.id,
        documentType: 'receipt'
      });

      return {
        receipt: {
          id: receipt.id,
          merchantId: receipt.merchantId,
          orderId: receipt.orderId,
          receiptNumber: receipt.receiptNumber,
          invoiceNumber: receipt.invoiceNumber,
          documentType: receipt.documentType,
          customerTaxName: receipt.customerTaxName,
          customerTaxId: receipt.customerTaxId,
          paymentClassification: receipt.paymentClassification,
          verificationStatus: receipt.verificationStatus,
          totalCents: receipt.totalCents,
          checkoutCurrency: receipt.checkoutCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
          checkoutTotalMinor: receipt.checkoutTotalMinor,
          snapshotJson: receipt.snapshotJson,
          issuedByUserId: receipt.issuedByUserId,
          issuedAt: receipt.issuedAt.toISOString()
        },
        order
      };
    }
  );

  fastify.post<{ Params: { orderId: string } }>(
    '/api/orders/:orderId/confirm-pickup',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const orderId = parseUuid(request.params.orderId, 'orderId');

      await acknowledgePickupByCustomer(db, {
        merchantId: merchant.merchantId,
        orderId,
        customerId: auth.customerId
      });

      const fullOrder = await loadOrderDtoById(db, orderId, true, merchant.merchantId, true, true);
      if (fullOrder) {
        realtimeHub?.publishOrderEvent({
          type: 'order.updated',
          merchantId: merchant.merchantId,
          pickupLocationId: fullOrder.pickupLocationId,
          orderId: fullOrder.id,
          orderNumber: fullOrder.orderNumber,
          customerId: fullOrder.customerId,
          status: fullOrder.status,
          updatedAt: fullOrder.updatedAt
        });
      }

      return { order: fullOrder, pickupAcknowledged: true };
    }
  );
}
