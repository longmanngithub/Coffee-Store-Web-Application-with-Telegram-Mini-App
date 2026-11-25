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
  acknowledgePickupByCustomer,
  assertBranchCanAcceptOrder,
  ensureOrderOperationalArtifacts,
  ensureOrderReceiptSnapshot
} from './operations.js';
import { loadOrderDtoById, loadOrdersDtos } from './queries.js';
import { syncOrderBranchStockLifecycle } from './stockLedger.js';
import {
  expireAbandonedUnpaidOrders,
  getOrCreateInventoryPolicy,
  snapshotOrderInventoryRequirements
} from '../inventory/ledger.js';
import {
  evaluateLoyaltyAndPassPreview,
  reserveOrderLoyaltyAndPass
} from '../loyalty/service.js';
import { createPendingAssignmentForOrder } from '../delivery/dispatchService.js';
import { assertQuoteUnchanged, evaluateDeliveryQuote } from '../delivery/quoteEngine.js';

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
      const [store, pricingCtx] = await Promise.all([
        loadStoreSettings(tx, merchant.merchantId),
        loadMerchantPricingContext(tx, merchant.merchantId)
      ]);
      if (!store.isOpen) {
        throw conflict('STORE_CLOSED', `${merchant.name} is currently closed for new pickup orders.`);
      }

      if (body.tipCents && body.tipCents > 0 && !pricingCtx.policy.allowTips) {
        throw badRequest('TIPS_DISABLED', 'Customer tips are currently disabled for this merchant.');
      }

      const approvalRow = body.adjustmentCode
        ? await loadApprovedPricingAdjustment(tx, merchant.merchantId, body.adjustmentCode)
        : null;
      if (body.adjustmentCode && !approvalRow) {
        throw badRequest(
          'INVALID_ADJUSTMENT_CODE',
          'Discount approval code is invalid, expired, or has already been used.'
        );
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

      const optsByItemId = new Map<string, Array<{ optionValueId: string; quantity: number }>>();
      for (const opt of optRows) {
        const arr = optsByItemId.get(opt.cartItemId) ?? [];
        arr.push({ optionValueId: opt.optionValueId, quantity: opt.quantity });
        optsByItemId.set(opt.cartItemId, arr);
      }

      const now = new Date();
      let deliveryFeeCents = 0;
      let deliveryDistanceKm: number | null = null;
      let deliveryZoneId: string | null = null;
      let deliveryZoneNameSnapshot: string | null = null;
      let deliveryAddressSnapshotJson: DeliveryAddressSnapshotDto | null = null;

      if (body.fulfillmentMode === 'delivery') {
        let resolvedAddr: {
          addressId: string | null;
          label: string;
          recipientName: string | null;
          contactPhone: string | null;
          addressLine: string;
          landmark: string | null;
          deliveryInstructions: string | null;
          latitude: number | null;
          longitude: number | null;
        } | null = null;

        if (body.deliveryAddressId) {
          const [savedAddr] = await tx
            .select()
            .from(customerDeliveryAddresses)
            .where(
              and(
                eq(customerDeliveryAddresses.id, body.deliveryAddressId),
                eq(customerDeliveryAddresses.merchantId, merchant.merchantId),
                eq(customerDeliveryAddresses.customerId, auth.customerId)
              )
            )
            .limit(1);
          if (!savedAddr) {
            throw notFound('ADDRESS_NOT_FOUND', 'Saved delivery address not found.');
          }
          resolvedAddr = {
            addressId: savedAddr.id,
            label: savedAddr.label,
            recipientName: savedAddr.recipientName ?? body.pickupName,
            contactPhone: savedAddr.contactPhone ?? body.contactPhone,
            addressLine: savedAddr.addressLine,
            landmark: savedAddr.landmark,
            deliveryInstructions: savedAddr.deliveryInstructions,
            latitude: savedAddr.latitude,
            longitude: savedAddr.longitude
          };
          await tx
            .update(customerDeliveryAddresses)
            .set({ lastUsedAt: now, updatedAt: now })
            .where(eq(customerDeliveryAddresses.id, savedAddr.id));
        } else if (body.deliveryAddress) {
          let newAddressId: string | null = null;
          if (body.deliveryAddress.saveAddress) {
            const [saved] = await tx
              .insert(customerDeliveryAddresses)
              .values({
                merchantId: merchant.merchantId,
                customerId: auth.customerId,
                label: body.deliveryAddress.label ?? 'Delivery Address',
                recipientName: body.deliveryAddress.recipientName ?? body.pickupName,
                contactPhone: body.deliveryAddress.contactPhone ?? body.contactPhone,
                addressLine: body.deliveryAddress.addressLine,
                landmark: body.deliveryAddress.landmark ?? null,
                deliveryInstructions: body.deliveryAddress.deliveryInstructions ?? null,
                latitude: body.deliveryAddress.latitude ?? null,
                longitude: body.deliveryAddress.longitude ?? null,
                lastUsedAt: now
              })
              .returning({ id: customerDeliveryAddresses.id });
            newAddressId = saved?.id ?? null;
          }
          resolvedAddr = {
            addressId: newAddressId,
            label: body.deliveryAddress.label ?? 'Delivery Address',
            recipientName: body.deliveryAddress.recipientName ?? body.pickupName,
            contactPhone: body.deliveryAddress.contactPhone ?? body.contactPhone,
            addressLine: body.deliveryAddress.addressLine,
            landmark: body.deliveryAddress.landmark ?? null,
            deliveryInstructions: body.deliveryAddress.deliveryInstructions ?? null,
            latitude: body.deliveryAddress.latitude ?? null,
            longitude: body.deliveryAddress.longitude ?? null
          };
        } else {
          throw badRequest(
            'DELIVERY_ADDRESS_REQUIRED',
            'Select a saved delivery address or enter an address and map pin.'
          );
        }

        const quoteLines = itemRows.map((item) => {
          const itemOpts = optsByItemId.get(item.id) ?? [];
          const optionQuantities: Record<string, number> = {};
          for (const o of itemOpts) {
            optionQuantities[o.optionValueId] = o.quantity;
          }
          return {
            productId: item.productId,
            quantity: item.quantity,
            optionValueIds: itemOpts.map((o) => o.optionValueId),
            optionQuantities,
            allocatedUnitPriceCents: item.allocatedUnitPriceCents
          };
        });

        const freshQuote = await evaluateDeliveryQuote(tx, {
          merchantId: merchant.merchantId,
          latitude: resolvedAddr.latitude,
          longitude: resolvedAddr.longitude,
          preferredBranchId: body.pickupLocationId ?? null,
          lines: quoteLines,
          checkoutCurrency,
          tipCents: body.tipCents ?? 0,
          manualDiscountCents: approvalRow ? approvalRow.discountCents : 0,
          now
        });

        if (body.expectedQuote) {
          assertQuoteUnchanged(body.expectedQuote, freshQuote);
        } else if (!freshQuote.eligible || !freshQuote.selectedCandidate) {
          throw conflict(
            freshQuote.reasonCode ?? 'DELIVERY_NOT_ELIGIBLE',
            freshQuote.reasonMessageEn ?? 'Delivery is not available for this location.',
            { freshQuote }
          );
        }

        const candidate = freshQuote.selectedCandidate!;
        const matchedBranch = await loadPickupLocationById(
          tx,
          candidate.branchId,
          merchant.merchantId
        );
        if (!matchedBranch) {
          throw notFound('LOCATION_NOT_FOUND', 'Preparing branch was not found.');
        }
        selectedLocation = matchedBranch;
        deliveryFeeCents = candidate.deliveryFeeCents;
        deliveryDistanceKm = candidate.distanceKm;
        deliveryZoneId = candidate.zoneId;
        deliveryZoneNameSnapshot = candidate.zoneName;
        deliveryAddressSnapshotJson = {
          addressId: resolvedAddr.addressId,
          label: resolvedAddr.label,
          recipientName: resolvedAddr.recipientName,
          contactPhone: resolvedAddr.contactPhone,
          addressLine: resolvedAddr.addressLine,
          landmark: resolvedAddr.landmark,
          deliveryInstructions: resolvedAddr.deliveryInstructions,
          latitude: resolvedAddr.latitude,
          longitude: resolvedAddr.longitude,
          distanceBasis: 'straight_line_haversine',
          distanceKm: candidate.distanceKm,
          feeRuleDescription: candidate.feeRuleDescription
        };
      }

      const incomingCupCount = itemRows.reduce((sum, i) => sum + i.quantity, 0);
      if (selectedLocation) {
        await assertBranchCanAcceptOrder(tx, {
          merchantId: merchant.merchantId,
          branchId: selectedLocation.id,
          incomingCupCount
        });
      }

      const inventoryPolicy = await getOrCreateInventoryPolicy(tx, merchant.merchantId);
      const unpaidExpiresAt =
        inventoryPolicy.unpaidOrderExpiryMinutes && inventoryPolicy.unpaidOrderExpiryMinutes > 0
          ? new Date(now.getTime() + inventoryPolicy.unpaidOrderExpiryMinutes * 60_000)
          : null;

      const preLoaded = [];
      const bundleInputs: CartBundleComponentCheckInput[] = [];

      for (const item of itemRows) {
        const loaded = await loadProductDetailBySlugOrId(tx, {
          merchantId: merchant.merchantId,
          id: item.productId,
          branchId: selectedLocation?.id
        });
        if (!loaded) {
          throw conflict('ITEM_UNAVAILABLE', 'A drink in your cart is no longer on the menu.');
        }

        const itemOpts = optsByItemId.get(item.id) ?? [];
        const optionQuantities: Record<string, number> = {};
        for (const o of itemOpts) {
          optionQuantities[o.optionValueId] = o.quantity;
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
          optionValueIds: itemOpts.map((o) => o.optionValueId),
          optionQuantities,
          quantity: item.quantity,
          now
        });

        if (!loaded.availability.isAvailable || !itemAvail.isAvailable) {
          const blocking = !loaded.availability.isAvailable ? loaded.availability : itemAvail;
          throw conflict(
            'ITEM_UNAVAILABLE',
            blocking.unavailableReason ?? `${loaded.detail.name} is currently unavailable.`
          );
        }

        const baseModifierPricing = validateAndPriceDrinkSelection({
          product: loaded.priceable,
          assignedGroups: loaded.groups,
          selectedOptionValueIds: itemOpts.map((o) => o.optionValueId),
          optionQuantities,
          quantity: 1
        });
        const modifierTotalCents = baseModifierPricing.unitTotalCents - loaded.priceable.basePriceCents;

        if (item.bundleId) {
          bundleInputs.push({
            cartItemId: item.id,
            productId: loaded.detail.id,
            productName: loaded.detail.name,
            rawBaseUnitPriceCents: loaded.priceable.basePriceCents,
            modifierTotalCents,
            optionCount: itemOpts.length,
            selectedOptionValueIds: itemOpts.map((o) => o.optionValueId),
            optionQuantities,
            quantity: item.quantity,
            bundleId: item.bundleId,
            bundleInstanceKey: item.bundleInstanceKey,
            bundleNameSnapshot: item.bundleNameSnapshot,
            bundleSlotNameSnapshot: item.bundleSlotNameSnapshot,
            storedAllocatedUnitPriceCents: item.allocatedUnitPriceCents
          });
        }

        preLoaded.push({
          item,
          loaded,
          itemOpts,
          optionQuantities,
          modifierTotalCents
        });
      }

      const bundleValidation = await validateAndAllocateCartBundleInstances(tx, {
        merchantId: merchant.merchantId,
        branch: selectedLocation
          ? { id: selectedLocation.id, name: selectedLocation.name, isOpen: selectedLocation.isOpen }
          : null,
        components: bundleInputs,
        now
      });

      for (const res of bundleValidation.values()) {
        if (!res.isValid) {
          throw conflict(
            'BUNDLE_SELECTION_INVALID',
            res.unavailableReason ?? 'A combo in your bag changed. Please review your bag before ordering.'
          );
        }
      }

      const pricedLines = [];
      const breakdownInputs: Array<{
        lineTotalCents: number;
        taxCategoryCode: string | null;
        bundleSavingsCents: number;
      }> = [];
      const staleBreakdownInputs: Array<{
        lineTotalCents: number;
        taxCategoryCode: string | null;
        bundleSavingsCents: number;
      }> = [];
      let anyBundlePriceChanged = false;

      for (const entry of preLoaded) {
        const { item, loaded, itemOpts, optionQuantities } = entry;
        const bKey = item.bundleId ? (item.bundleInstanceKey ?? `legacy_${item.id}`) : null;
        const bRes = bKey ? bundleValidation.get(bKey) : undefined;
        if (bRes?.priceChanged) {
          anyBundlePriceChanged = true;
        }
        const isBundleItem = Boolean(item.bundleId && bRes);
        const unitBaseCents = isBundleItem
          ? (bRes!.allocatedBaseUnitByItemId.get(item.id) ?? loaded.priceable.basePriceCents)
          : loaded.priceable.basePriceCents;
        const staleUnitBaseCents =
          isBundleItem && item.allocatedUnitPriceCents !== null
            ? item.allocatedUnitPriceCents
            : unitBaseCents;
        const allocatedDiscountCentsSnapshot = isBundleItem
          ? Math.max(0, loaded.priceable.basePriceCents - unitBaseCents) * item.quantity
          : 0;

        const pricing = validateAndPriceDrinkSelection({
          product: {
            ...loaded.priceable,
            basePriceCents: unitBaseCents
          },
          assignedGroups: loaded.groups,
          selectedOptionValueIds: itemOpts.map((o) => o.optionValueId),
          optionQuantities,
          quantity: item.quantity
        });

        breakdownInputs.push({
          lineTotalCents: pricing.lineTotalCents,
          taxCategoryCode: loaded.taxCategoryCode,
          bundleSavingsCents: allocatedDiscountCentsSnapshot
        });
        staleBreakdownInputs.push({
          lineTotalCents:
            (staleUnitBaseCents + entry.modifierTotalCents) * item.quantity,
          taxCategoryCode: loaded.taxCategoryCode,
          bundleSavingsCents: allocatedDiscountCentsSnapshot
        });

        pricedLines.push({
          productId: loaded.priceable.id,
          categoryId: loaded.detail.categoryId,
          productName: loaded.priceable.name,
          categorySlug: loaded.detail.categorySlug,
          basePriceCents: unitBaseCents,
          quantity: item.quantity,
          specialInstructions: item.specialInstructions,
          bundleId: item.bundleId ?? null,
          bundleInstanceKey: item.bundleInstanceKey ?? null,
          bundleNameSnapshot: item.bundleNameSnapshot ?? null,
          bundleSlotNameSnapshot: item.bundleSlotNameSnapshot ?? null,
          allocatedDiscountCentsSnapshot,
          isBundleItem,
          pricing
        });
      }

      const activeDiscountRules = await loadActiveMerchantDiscountRules(tx, merchant.merchantId);
      const customerRedemptions =
        activeDiscountRules.length > 0
          ? await loadCustomerDiscountRedemptionCounts(
              tx,
              auth.customerId,
              activeDiscountRules.map((d) => d.id)
            )
          : new Map<string, number>();

      const discountEval = evaluateMenuDiscounts({
        lines: pricedLines.map((l) => ({
          productId: l.productId,
          categoryId: l.categoryId,
          unitTotalCents: l.pricing.unitTotalCents,
          quantity: l.quantity,
          isBundleItem: l.isBundleItem
        })),
        branchId: selectedLocation?.id ?? null,
        promoCode: body.promoCode,
        discounts: activeDiscountRules,
        customerRedemptionsByDiscountId: customerRedemptions,
        now
      });

      if (body.promoCode && discountEval.promoCodeError) {
        throw badRequest(discountEval.promoCodeError.code, discountEval.promoCodeError.message);
      }

      const breakdown = calculateCheckoutBreakdown({
        currency: 'USD',
        checkoutCurrency,
        items: breakdownInputs,
        taxCategories: pricingCtx.taxCategories,
        defaultTaxCategoryCode: pricingCtx.policy.defaultTaxCategoryCode,
        serviceChargeBps: pricingCtx.policy.serviceChargeBps,
        serviceChargeLabel: pricingCtx.policy.serviceChargeLabel,
        allowTips: pricingCtx.policy.allowTips,
        tipCents: body.tipCents ?? 0,
        manualDiscountCents: approvalRow ? approvalRow.discountCents : 0,
        menuDiscountCents: discountEval.totalDiscountCents,
        appliedMenuDiscounts: discountEval.appliedDiscounts,
        deliveryFeeCents,
        adjustmentCode: approvalRow ? approvalRow.code : null,
        exchangeRateKhrPerUsd: pricingCtx.exchangeRate.rate,
        khrRoundingStep: pricingCtx.exchangeRate.roundingStep,
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES,
        throwOnBlockedSyntheticTax: true
      });

      const loyaltyPreview =
        body.passId || (body.redeemPoints && body.redeemPoints > 0)
          ? await evaluateLoyaltyAndPassPreview(tx, {
              merchantId: merchant.merchantId,
              customerId: auth.customerId,
              branchId: selectedLocation?.id ?? null,
              passId: body.passId,
              passDrinksToRedeem: body.passDrinksToRedeem,
              redeemPoints: body.redeemPoints,
              lines: pricedLines.map((l) => ({
                productId: l.productId,
                productName: l.productName,
                categorySlug: l.categorySlug,
                quantity: l.quantity,
                baseUnitPriceCents: l.basePriceCents,
                unitTotalPriceCents: l.pricing.unitTotalCents,
                lineTotalCents: l.pricing.lineTotalCents
              })),
              originalTotalCents: breakdown.totalCents,
              strictForCheckout: true,
              allowStagingLoyaltyRules: env.ALLOW_STAGING_LOYALTY_RULES,
              now
            })
          : null;

      const finalTotalCents = loyaltyPreview ? loyaltyPreview.netTotalCents : breakdown.totalCents;
      const finalCheckoutTotalMinor =
        checkoutCurrency === 'KHR'
          ? convertUsdCentsToKhrRiel(
              finalTotalCents,
              pricingCtx.exchangeRate.rate,
              pricingCtx.exchangeRate.roundingStep
            )
          : finalTotalCents;

      const staleBreakdown = anyBundlePriceChanged
        ? calculateCheckoutBreakdown({
            currency: 'USD',
            checkoutCurrency,
            items: staleBreakdownInputs,
            taxCategories: pricingCtx.taxCategories,
            defaultTaxCategoryCode: pricingCtx.policy.defaultTaxCategoryCode,
            serviceChargeBps: pricingCtx.policy.serviceChargeBps,
            serviceChargeLabel: pricingCtx.policy.serviceChargeLabel,
            allowTips: pricingCtx.policy.allowTips,
            tipCents: body.tipCents ?? 0,
            manualDiscountCents: approvalRow ? approvalRow.discountCents : 0,
            menuDiscountCents: discountEval.totalDiscountCents,
            appliedMenuDiscounts: discountEval.appliedDiscounts,
            deliveryFeeCents,
            adjustmentCode: approvalRow ? approvalRow.code : null,
            exchangeRateKhrPerUsd: pricingCtx.exchangeRate.rate,
            khrRoundingStep: pricingCtx.exchangeRate.roundingStep,
            allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
          })
        : null;

      if (
        (body.expectedTotalCents !== undefined && body.expectedTotalCents !== finalTotalCents) ||
        (anyBundlePriceChanged &&
          body.expectedTotalCents === undefined &&
          staleBreakdown &&
          staleBreakdown.totalCents !== breakdown.totalCents)
      ) {
        throw conflict(
          'PRICE_CHANGED_RECONFIRM',
          'Prices or charges changed before order confirmation. Please review and confirm the updated total.',
          {
            previousTotalCents: body.expectedTotalCents ?? staleBreakdown?.totalCents ?? breakdown.totalCents,
            currentBreakdown: breakdown
          }
        );
      }

      const isPassOnlyZeroSale = Boolean(loyaltyPreview?.passOnlyZeroSale);
      const savedPricingBreakdown = {
        ...breakdown,
        grossTotalCents: breakdown.totalCents,
        passCoveredCents: loyaltyPreview?.passCoveredCents ?? 0,
        passDrinksCovered: loyaltyPreview?.passDrinksCovered ?? 0,
        passName: loyaltyPreview?.passName ?? null,
        upgradeChargeCents: loyaltyPreview?.modifierAndSizeUpgradeCents ?? 0,
        loyaltyDiscountCents: loyaltyPreview?.loyaltyDiscountCents ?? 0,
        redeemedPoints: loyaltyPreview?.redeemedPoints ?? 0,
        totalCents: finalTotalCents,
        checkoutTotalMinor: finalCheckoutTotalMinor
      };

      const seqRes = await tx.execute<{ seq: string | number }>(
        sql`SELECT nextval('order_number_seq') AS seq`
      );
      const seqNum = seqRes.rows[0]?.seq;
      if (seqNum === undefined) {
        throw new Error('Failed to generate order number sequence.');
      }
      const orderNumber = `KC-${seqNum}`;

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
          status: isPassOnlyZeroSale ? 'paid' : 'pending_payment',
          subtotalCents: breakdown.itemsSubtotalCents,
          totalCents: finalTotalCents,
          currency: 'USD',
          paidAt: isPassOnlyZeroSale ? now : null,
          paymentClassification: 'real_external',
          verificationStatus: isPassOnlyZeroSale ? 'staff_verified' : 'unverified',
          providerEvidenceStatus: 'none',
          verifiedAt: isPassOnlyZeroSale ? now : null,
          checkoutCurrency,
          checkoutTotalMinor: finalCheckoutTotalMinor,
          exchangeRateKhrPerUsd: checkoutCurrency === 'KHR' ? pricingCtx.exchangeRate.rate : null,
          discountCents: breakdown.manualDiscountCents + (breakdown.menuDiscountCents ?? 0),
          serviceChargeCents: breakdown.serviceChargeCents,
          exclusiveTaxCents: breakdown.exclusiveTaxCents,
          inclusiveTaxCents: breakdown.inclusiveTaxCents,
          tipCents: breakdown.tipCents,
          passCoveredCents: loyaltyPreview?.passCoveredCents ?? 0,
          loyaltyDiscountCents: loyaltyPreview?.loyaltyDiscountCents ?? 0,
          pricingBreakdownJson: savedPricingBreakdown,
          isGuestOrder: Boolean(custRow?.isGuest),
          acceptanceStatus: 'pending_acceptance',
          preparationStatus: 'queued',
          handoffStatus: 'not_ready',
          exceptionStatus: 'none',
          priorityLevel: 'standard',
          unpaidExpiresAt: isPassOnlyZeroSale ? null : unpaidExpiresAt,
          fulfillmentMode: body.fulfillmentMode,
          deliveryFeeCents,
          deliveryDistanceKm,
          deliveryZoneId,
          deliveryZoneNameSnapshot,
          deliveryAddressSnapshotJson,
          deliveryStatus:
            body.fulfillmentMode === 'delivery' && isPassOnlyZeroSale ? 'pending_dispatch' : null,
          version: 1
        })
        .returning();

      if (approvalRow && insertedOrder) {
        const consumed = await tx
          .update(pricingAdjustmentApprovals)
          .set({ consumedOrderId: insertedOrder.id })
          .where(
            and(
              eq(pricingAdjustmentApprovals.id, approvalRow.id),
              isNull(pricingAdjustmentApprovals.consumedOrderId)
            )
          )
          .returning({ id: pricingAdjustmentApprovals.id });
        if (consumed.length === 0) {
          throw conflict(
            'INVALID_ADJUSTMENT_CODE',
            'Discount approval code was consumed by another order.'
          );
        }
      }

      if (discountEval.appliedDiscounts.length > 0 && insertedOrder) {
        const discountIds = discountEval.appliedDiscounts.map((d) => d.discountId);
        const lockedDiscounts = await tx
          .select()
          .from(menuDiscounts)
          .where(inArray(menuDiscounts.id, discountIds))
          .for('update');
        const lockedById = new Map(lockedDiscounts.map((r) => [r.id, r]));

        for (const applied of discountEval.appliedDiscounts) {
          const lockedRule = lockedById.get(applied.discountId);
          if (
            lockedRule &&
            lockedRule.maxRedemptions !== null &&
            lockedRule.redemptionCount >= lockedRule.maxRedemptions
          ) {
            throw conflict(
              'PROMO_LIMIT_REACHED',
              `Discount "${applied.name}" has reached its redemption cap.`
            );
          }
          if (lockedRule && lockedRule.maxPerCustomer !== null && auth.customerId) {
            const [custCountRow] = await tx
              .select({ count: sql<number>`count(*)::int` })
              .from(menuDiscountRedemptions)
              .where(
                and(
                  eq(menuDiscountRedemptions.discountId, applied.discountId),
                  eq(menuDiscountRedemptions.customerId, auth.customerId)
                )
              );
            if ((custCountRow?.count ?? 0) >= lockedRule.maxPerCustomer) {
              throw conflict(
                'PROMO_LIMIT_REACHED',
                `You have already reached the per-customer redemption limit for "${applied.name}".`
              );
            }
          }
          await tx
            .update(menuDiscounts)
            .set({
              redemptionCount: sql`${menuDiscounts.redemptionCount} + 1`,
              updatedAt: now
            })
            .where(eq(menuDiscounts.id, applied.discountId));
        }

        await tx.insert(menuDiscountRedemptions).values(
          discountEval.appliedDiscounts.map((d) => ({
            merchantId: merchant.merchantId,
            discountId: d.discountId,
            orderId: insertedOrder.id,
            customerId: auth.customerId,
            discountCents: d.discountCents
          }))
        );
      }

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
            specialInstructions: line.specialInstructions,
            bundleId: line.bundleId,
            bundleInstanceKey: line.bundleInstanceKey,
            bundleNameSnapshot: line.bundleNameSnapshot,
            bundleSlotNameSnapshot: line.bundleSlotNameSnapshot,
            allocatedDiscountCentsSnapshot: line.allocatedDiscountCentsSnapshot
          })
          .returning({ id: orderItems.id });

        if (!insertedItem) {
          throw new Error('Failed to insert order item.');
        }

        if (line.pricing.selectedOptions.length > 0) {
          await tx.insert(orderItemOptions).values(
            line.pricing.selectedOptions.map((opt) => ({
              orderItemId: insertedItem.id,
              optionValueId: opt.optionValueId,
              optionCodeSnapshot: opt.optionCode,
              groupNameSnapshot: opt.groupName,
              optionLabelSnapshot: opt.optionLabel,
              priceDeltaCentsSnapshot: opt.priceDeltaCents,
              quantity: opt.quantity
            }))
          );
        }
      }

      await tx.insert(orderStatusEvents).values({
        merchantId: merchant.merchantId,
        orderId: insertedOrder.id,
        fromStatus: null,
        toStatus: isPassOnlyZeroSale ? 'paid' : 'pending_payment',
        actorType: 'customer',
        actorId: auth.customerId,
        note: isPassOnlyZeroSale
          ? 'Order covered by verified prepaid pass / loyalty points ($0.00 balance due)'
          : 'Order created awaiting payment'
      });

      if (loyaltyPreview) {
        await reserveOrderLoyaltyAndPass(tx, {
          merchantId: merchant.merchantId,
          customerId: auth.customerId,
          orderId: insertedOrder.id,
          orderNumber,
          branchId: selectedLocation?.id ?? null,
          preview: loyaltyPreview,
          now
        });
      }

      if (isPassOnlyZeroSale) {
        await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
        await ensureOrderReceiptSnapshot(tx, {
          merchantId: merchant.merchantId,
          orderId: insertedOrder.id,
          documentType: 'receipt'
        });
      }

      await ensureOrderOperationalArtifacts(tx, {
        merchantId: merchant.merchantId,
        orderId: insertedOrder.id
      });

      if (body.fulfillmentMode === 'delivery' && isPassOnlyZeroSale && selectedLocation) {
        await createPendingAssignmentForOrder(tx, {
          merchantId: merchant.merchantId,
          orderId: insertedOrder.id,
          branchId: selectedLocation.id
        });
      }

      await snapshotOrderInventoryRequirements(tx, {
        merchantId: merchant.merchantId,
        orderId: insertedOrder.id
      });

      await syncOrderBranchStockLifecycle(tx, {
        merchantId: merchant.merchantId,
        orderId: insertedOrder.id,
        phase: 'reserve',
        actorUserId: null
      });

      return loadOrderDtoById(tx, insertedOrder.id, true, merchant.merchantId, true, true);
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
