import { and, asc, desc, eq, isNull, sql, inArray } from 'drizzle-orm';
import {
  convertUsdCentsToKhrRiel,
  type CheckoutPricingBreakdownDto,
  type CreateOrderInput,
  type DeliveryAddressSnapshotDto,
  type FulfillmentMode,
  type LoyaltyRedemptionPreviewDto,
  type OrderSourcePlatform,
  type SupportedCurrency
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import {
  menuDiscountRedemptions,
  menuDiscounts,
  pricingAdjustmentApprovals
} from '../../db/catalogRecipesSchema.js';
import { customerDeliveryAddresses } from '../../db/deliveryLogisticsSchema.js';
import { paymentVerifications } from '../../db/platformTenancySchema.js';
import {
  authUsers,
  cartItemOptions,
  cartItems,
  carts,
  checkoutPaymentSessions,
  customers,
  orderItemOptions,
  orderItems,
  orders,
  orderStatusEvents,
  payments,
  pickupLocations
} from '../../db/schema.js';
import { evaluateUnifiedProductAvailability } from '../../lib/availability.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import {
  calculateCheckoutBreakdown,
  validateAndPriceDrinkSelection
} from '../../lib/pricing.js';
import {
  validateAndAllocateCartBundleInstances,
  type CartBundleComponentCheckInput
} from '../cart/routes.js';
import {
  evaluateMenuDiscounts,
  loadActiveMerchantDiscountRules,
  loadCustomerDiscountRedemptionCounts
} from '../catalog/discountEngine.js';
import {
  loadApprovedPricingAdjustment,
  loadMerchantPricingContext,
  loadPickupLocationById,
  loadProductDetailBySlugOrId,
  loadStoreSettings
} from '../catalog/queries.js';
import { createPendingAssignmentForOrder } from '../delivery/dispatchService.js';
import { assertQuoteUnchanged, evaluateDeliveryQuote } from '../delivery/quoteEngine.js';
import {
  getOrCreateInventoryPolicy,
  snapshotOrderInventoryRequirements
} from '../inventory/ledger.js';
import {
  evaluateLoyaltyAndPassPreview,
  finalizePassAndLoyaltyForOrderMilestone,
  reserveOrderLoyaltyAndPass
} from '../loyalty/service.js';
import { enqueueOrderStatusNotifications } from '../notifications/orderNotificationOutbox.js';
import { ensureMerchantCustomerRecord } from '../tenancy/resolver.js';
import {
  assertBranchCanAcceptOrder,
  ensureOrderOperationalArtifacts,
  ensureOrderReceiptSnapshot
} from './operations.js';
import type { DbOrTx } from './queries.js';
import { syncOrderBranchStockLifecycle } from './stockLedger.js';

export interface PreparedPricedOption {
  optionValueId: string;
  optionCode: string;
  groupName: string;
  optionLabel: string;
  priceDeltaCents: number;
  quantity: number;
}

export interface PreparedPricedLine {
  productId: string;
  productName: string;
  basePriceCents: number;
  quantity: number;
  unitTotalCents: number;
  lineTotalCents: number;
  specialInstructions: string | null;
  bundleId: string | null;
  bundleInstanceKey: string | null;
  bundleNameSnapshot: string | null;
  bundleSlotNameSnapshot: string | null;
  allocatedDiscountCentsSnapshot: number;
  selectedOptions: PreparedPricedOption[];
}

export interface PreparedCheckoutSnapshot {
  merchantId: string;
  customerId: string;
  betterAuthUserId: string | null;
  sourcePlatform: OrderSourcePlatform;
  pickupName: string;
  contactPhone: string;
  pickupLocationId: string | null;
  pickupLocationNameSnapshot: string;
  pickupLocationAddressSnapshot: string;
  subtotalCents: number;
  totalCents: number;
  checkoutCurrency: SupportedCurrency;
  checkoutTotalMinor: number;
  exchangeRateKhrPerUsd: number | null;
  discountCents: number;
  serviceChargeCents: number;
  exclusiveTaxCents: number;
  inclusiveTaxCents: number;
  tipCents: number;
  passCoveredCents: number;
  loyaltyDiscountCents: number;
  pricingBreakdownJson: CheckoutPricingBreakdownDto & Record<string, unknown>;
  isGuestOrder: boolean;
  fulfillmentMode: FulfillmentMode;
  deliveryFeeCents: number;
  deliveryDistanceKm: number | null;
  deliveryZoneId: string | null;
  deliveryZoneNameSnapshot: string | null;
  deliveryAddressSnapshotJson: DeliveryAddressSnapshotDto | null;
  pendingSaveDeliveryAddress: {
    label: string;
    recipientName: string;
    contactPhone: string;
    addressLine: string;
    landmark: string | null;
    deliveryInstructions: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  savedAddressIdToTouch: string | null;
  adjustmentApprovalId: string | null;
  appliedMenuDiscounts: Array<{ discountId: string; name: string; discountCents: number }>;
  loyaltyPreview: LoyaltyRedemptionPreviewDto | null;
  isPassOnlyZeroSale: boolean;
  unpaidOrderExpiryMinutes: number | null;
  lines: PreparedPricedLine[];
}

export async function prepareValidatedCheckoutSnapshot(
  tx: DbOrTx,
  params: {
    merchant: {
      merchantId: string;
      name: string;
      baseCurrency: SupportedCurrency;
      checkoutCurrencies: SupportedCurrency[];
    };
    auth: {
      customerId: string;
      platform: OrderSourcePlatform;
      betterAuthUserId?: string | null;
    };
    body: CreateOrderInput;
    env: AppEnv;
    now?: Date;
  }
): Promise<PreparedCheckoutSnapshot> {
  const { merchant, auth, body, env } = params;
  const now = params.now ?? new Date();

  const checkoutCurrency = body.checkoutCurrency ?? merchant.baseCurrency;
  if (!merchant.checkoutCurrencies.includes(checkoutCurrency)) {
    throw badRequest(
      'UNSUPPORTED_CHECKOUT_CURRENCY',
      `${checkoutCurrency} is not enabled for ${merchant.name}.`
    );
  }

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

  let deliveryFeeCents = 0;
  let deliveryDistanceKm: number | null = null;
  let deliveryZoneId: string | null = null;
  let deliveryZoneNameSnapshot: string | null = null;
  let deliveryAddressSnapshotJson: DeliveryAddressSnapshotDto | null = null;
  let pendingSaveDeliveryAddress: PreparedCheckoutSnapshot['pendingSaveDeliveryAddress'] = null;
  let savedAddressIdToTouch: string | null = null;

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
      savedAddressIdToTouch = savedAddr.id;
    } else if (body.deliveryAddress) {
      if (body.deliveryAddress.saveAddress) {
        pendingSaveDeliveryAddress = {
          label: body.deliveryAddress.label ?? 'Delivery Address',
          recipientName: body.deliveryAddress.recipientName ?? body.pickupName,
          contactPhone: body.deliveryAddress.contactPhone ?? body.contactPhone,
          addressLine: body.deliveryAddress.addressLine,
          landmark: body.deliveryAddress.landmark ?? null,
          deliveryInstructions: body.deliveryAddress.deliveryInstructions ?? null,
          latitude: body.deliveryAddress.latitude ?? null,
          longitude: body.deliveryAddress.longitude ?? null
        };
      }
      resolvedAddr = {
        addressId: null,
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
      lineTotalCents: (staleUnitBaseCents + entry.modifierTotalCents) * item.quantity,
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
        previousTotalCents:
          body.expectedTotalCents ?? staleBreakdown?.totalCents ?? breakdown.totalCents,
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

  return {
    merchantId: merchant.merchantId,
    customerId: auth.customerId,
    betterAuthUserId: auth.betterAuthUserId ?? null,
    sourcePlatform: auth.platform,
    pickupName: body.pickupName,
    contactPhone: body.contactPhone,
    pickupLocationId: selectedLocation?.id ?? null,
    pickupLocationNameSnapshot: selectedLocation?.name ?? store.storeName,
    pickupLocationAddressSnapshot: selectedLocation?.address ?? store.pickupAddress,
    subtotalCents: breakdown.itemsSubtotalCents,
    totalCents: finalTotalCents,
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
    fulfillmentMode: body.fulfillmentMode,
    deliveryFeeCents,
    deliveryDistanceKm,
    deliveryZoneId,
    deliveryZoneNameSnapshot,
    deliveryAddressSnapshotJson,
    pendingSaveDeliveryAddress,
    savedAddressIdToTouch,
    adjustmentApprovalId: approvalRow?.id ?? null,
    appliedMenuDiscounts: discountEval.appliedDiscounts.map((d) => ({
      discountId: d.discountId,
      name: d.name,
      discountCents: d.discountCents
    })),
    loyaltyPreview,
    isPassOnlyZeroSale,
    unpaidOrderExpiryMinutes: inventoryPolicy.unpaidOrderExpiryMinutes ?? null,
    lines: pricedLines.map((l) => ({
      productId: l.productId,
      productName: l.productName,
      basePriceCents: l.basePriceCents,
      quantity: l.quantity,
      unitTotalCents: l.pricing.unitTotalCents,
      lineTotalCents: l.pricing.lineTotalCents,
      specialInstructions: l.specialInstructions,
      bundleId: l.bundleId,
      bundleInstanceKey: l.bundleInstanceKey,
      bundleNameSnapshot: l.bundleNameSnapshot,
      bundleSlotNameSnapshot: l.bundleSlotNameSnapshot,
      allocatedDiscountCentsSnapshot: l.allocatedDiscountCentsSnapshot,
      selectedOptions: l.pricing.selectedOptions.map((opt) => ({
        optionValueId: opt.optionValueId,
        optionCode: opt.optionCode,
        groupName: opt.groupName,
        optionLabel: opt.optionLabel,
        priceDeltaCents: opt.priceDeltaCents,
        quantity: opt.quantity
      }))
    }))
  };
}

export async function insertOrderFromPreparedData(
  tx: DbOrTx,
  params: {
    snapshot: PreparedCheckoutSnapshot;
    status: 'pending_payment' | 'paid';
    verificationStatus: 'unverified' | 'provider_evidence_received' | 'staff_verified';
    providerEvidenceStatus: 'none' | 'webhook_completed';
    paidAt: Date | null;
    verifiedAt: Date | null;
    isCod?: boolean;
    codNote?: string | null;
    statusEventActorType: 'customer' | 'stripe_webhook' | 'cutluy_webhook' | 'system';
    statusEventActorId: string | null;
    statusEventNote: string;
    allowStagingLoyaltyRules?: boolean;
    createOperationalArtifacts?: boolean;
    finalizePaidLoyaltyMilestone?: boolean;
    now?: Date;
  }
) {
  const { snapshot } = params;
  const now = params.now ?? new Date();

  let resolvedDeliverySnapshot = snapshot.deliveryAddressSnapshotJson;
  if (snapshot.savedAddressIdToTouch) {
    await tx
      .update(customerDeliveryAddresses)
      .set({ lastUsedAt: now, updatedAt: now })
      .where(eq(customerDeliveryAddresses.id, snapshot.savedAddressIdToTouch));
  } else if (snapshot.pendingSaveDeliveryAddress && resolvedDeliverySnapshot) {
    const [saved] = await tx
      .insert(customerDeliveryAddresses)
      .values({
        merchantId: snapshot.merchantId,
        customerId: snapshot.customerId,
        label: snapshot.pendingSaveDeliveryAddress.label,
        recipientName: snapshot.pendingSaveDeliveryAddress.recipientName,
        contactPhone: snapshot.pendingSaveDeliveryAddress.contactPhone,
        addressLine: snapshot.pendingSaveDeliveryAddress.addressLine,
        landmark: snapshot.pendingSaveDeliveryAddress.landmark,
        deliveryInstructions: snapshot.pendingSaveDeliveryAddress.deliveryInstructions,
        latitude: snapshot.pendingSaveDeliveryAddress.latitude,
        longitude: snapshot.pendingSaveDeliveryAddress.longitude,
        lastUsedAt: now
      })
      .returning({ id: customerDeliveryAddresses.id });
    if (saved) {
      resolvedDeliverySnapshot = {
        ...resolvedDeliverySnapshot,
        addressId: saved.id
      };
    }
  }

  const unpaidExpiresAt =
    params.status === 'pending_payment' &&
    snapshot.unpaidOrderExpiryMinutes &&
    snapshot.unpaidOrderExpiryMinutes > 0
      ? new Date(now.getTime() + snapshot.unpaidOrderExpiryMinutes * 60_000)
      : null;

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
      merchantId: snapshot.merchantId,
      orderNumber,
      customerId: snapshot.customerId,
      sourcePlatform: snapshot.sourcePlatform,
      pickupName: snapshot.pickupName,
      contactPhone: snapshot.contactPhone,
      pickupLocationId: snapshot.pickupLocationId,
      pickupLocationNameSnapshot: snapshot.pickupLocationNameSnapshot,
      pickupLocationAddressSnapshot: snapshot.pickupLocationAddressSnapshot,
      status: params.status,
      subtotalCents: snapshot.subtotalCents,
      totalCents: snapshot.totalCents,
      currency: 'USD',
      paidAt: params.paidAt,
      paymentClassification: 'real_external',
      verificationStatus: params.verificationStatus,
      providerEvidenceStatus: params.providerEvidenceStatus,
      providerEvidenceAt: params.providerEvidenceStatus !== 'none' ? now : null,
      verifiedAt: params.verifiedAt,
      checkoutCurrency: snapshot.checkoutCurrency,
      checkoutTotalMinor: snapshot.checkoutTotalMinor,
      exchangeRateKhrPerUsd: snapshot.exchangeRateKhrPerUsd,
      discountCents: snapshot.discountCents,
      serviceChargeCents: snapshot.serviceChargeCents,
      exclusiveTaxCents: snapshot.exclusiveTaxCents,
      inclusiveTaxCents: snapshot.inclusiveTaxCents,
      tipCents: snapshot.tipCents,
      passCoveredCents: snapshot.passCoveredCents,
      loyaltyDiscountCents: snapshot.loyaltyDiscountCents,
      pricingBreakdownJson: snapshot.pricingBreakdownJson,
      isGuestOrder: snapshot.isGuestOrder,
      acceptanceStatus: 'pending_acceptance',
      preparationStatus: 'queued',
      handoffStatus: 'not_ready',
      exceptionStatus: 'none',
      priorityLevel: 'standard',
      unpaidExpiresAt,
      fulfillmentMode: snapshot.fulfillmentMode,
      deliveryFeeCents: snapshot.deliveryFeeCents,
      deliveryDistanceKm: snapshot.deliveryDistanceKm,
      deliveryZoneId: snapshot.deliveryZoneId,
      deliveryZoneNameSnapshot: snapshot.deliveryZoneNameSnapshot,
      deliveryAddressSnapshotJson: resolvedDeliverySnapshot,
      deliveryStatus:
        snapshot.fulfillmentMode === 'delivery' && params.status === 'paid'
          ? 'pending_dispatch'
          : null,
      isCod: Boolean(params.isCod),
      codAmountCents: params.isCod ? snapshot.totalCents : 0,
      codStatus: params.isCod ? 'pending_collection' : 'not_applicable',
      codNotes: params.isCod ? (params.codNote ?? null) : null,
      version: 1
    })
    .returning();

  if (!insertedOrder) {
    throw new Error('Failed to insert order.');
  }

  if (snapshot.adjustmentApprovalId) {
    const consumed = await tx
      .update(pricingAdjustmentApprovals)
      .set({ consumedOrderId: insertedOrder.id })
      .where(
        and(
          eq(pricingAdjustmentApprovals.id, snapshot.adjustmentApprovalId),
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

  if (snapshot.appliedMenuDiscounts.length > 0) {
    const discountIds = snapshot.appliedMenuDiscounts.map((d) => d.discountId);
    const lockedDiscounts = await tx
      .select()
      .from(menuDiscounts)
      .where(inArray(menuDiscounts.id, discountIds))
      .for('update');
    const lockedById = new Map(lockedDiscounts.map((r) => [r.id, r]));

    for (const applied of snapshot.appliedMenuDiscounts) {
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
      if (lockedRule && lockedRule.maxPerCustomer !== null && snapshot.customerId) {
        const [custCountRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(menuDiscountRedemptions)
          .where(
            and(
              eq(menuDiscountRedemptions.discountId, applied.discountId),
              eq(menuDiscountRedemptions.customerId, snapshot.customerId)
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
      snapshot.appliedMenuDiscounts.map((d) => ({
        merchantId: snapshot.merchantId,
        discountId: d.discountId,
        orderId: insertedOrder.id,
        customerId: snapshot.customerId,
        discountCents: d.discountCents
      }))
    );
  }

  await tx
    .update(customers)
    .set({ phone: snapshot.contactPhone, updatedAt: now })
    .where(eq(customers.id, snapshot.customerId));

  if (snapshot.betterAuthUserId) {
    await tx
      .update(authUsers)
      .set({ phone: snapshot.contactPhone, updatedAt: now })
      .where(eq(authUsers.id, snapshot.betterAuthUserId));
  }

  for (const line of snapshot.lines) {
    const [insertedItem] = await tx
      .insert(orderItems)
      .values({
        orderId: insertedOrder.id,
        productId: line.productId,
        productNameSnapshot: line.productName,
        basePriceCentsSnapshot: line.basePriceCents,
        quantity: line.quantity,
        unitTotalCentsSnapshot: line.unitTotalCents,
        lineTotalCentsSnapshot: line.lineTotalCents,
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

    if (line.selectedOptions.length > 0) {
      await tx.insert(orderItemOptions).values(
        line.selectedOptions.map((opt) => ({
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
    merchantId: snapshot.merchantId,
    orderId: insertedOrder.id,
    fromStatus: null,
    toStatus: params.status,
    actorType: params.statusEventActorType,
    actorId: params.statusEventActorId,
    note: params.statusEventNote
  });

  if (snapshot.loyaltyPreview) {
    await reserveOrderLoyaltyAndPass(tx, {
      merchantId: snapshot.merchantId,
      customerId: snapshot.customerId,
      orderId: insertedOrder.id,
      orderNumber,
      branchId: snapshot.pickupLocationId,
      preview: snapshot.loyaltyPreview,
      now
    });
  }

  if (params.status === 'paid') {
    const [customerCart] = await tx
      .select({ id: carts.id })
      .from(carts)
      .where(and(eq(carts.merchantId, snapshot.merchantId), eq(carts.customerId, snapshot.customerId)))
      .limit(1);
    if (customerCart) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, customerCart.id));
    }
    await ensureOrderReceiptSnapshot(tx, {
      merchantId: snapshot.merchantId,
      orderId: insertedOrder.id,
      documentType: 'receipt'
    });
  }

  if (params.createOperationalArtifacts ?? params.status === 'paid') {
    await ensureOrderOperationalArtifacts(tx, {
      merchantId: snapshot.merchantId,
      orderId: insertedOrder.id
    });
  }

  if (snapshot.fulfillmentMode === 'delivery' && params.status === 'paid' && snapshot.pickupLocationId) {
    await createPendingAssignmentForOrder(tx, {
      merchantId: snapshot.merchantId,
      orderId: insertedOrder.id,
      branchId: snapshot.pickupLocationId
    });
  }

  await snapshotOrderInventoryRequirements(tx, {
    merchantId: snapshot.merchantId,
    orderId: insertedOrder.id
  });

  await syncOrderBranchStockLifecycle(tx, {
    merchantId: snapshot.merchantId,
    orderId: insertedOrder.id,
    phase: 'reserve',
    actorUserId: null
  });

  if (
    params.status === 'paid' &&
    snapshot.loyaltyPreview &&
    (params.finalizePaidLoyaltyMilestone ?? true)
  ) {
    await finalizePassAndLoyaltyForOrderMilestone(tx, {
      merchantId: snapshot.merchantId,
      orderId: insertedOrder.id,
      milestone: 'paid',
      actorUserId: null,
      allowStagingLoyaltyRules: params.allowStagingLoyaltyRules,
      now
    });
  }

  return insertedOrder;
}

export async function materializeCheckoutSessionOrderInTx(
  tx: DbOrTx,
  params: {
    checkoutSessionId: string;
    provider: 'stripe' | 'cutluy';
    externalRef: string;
    stripePaymentIntentId?: string | null;
    cutluyPaymentId?: string | null;
    sourceLabel: string;
    now?: Date;
    appBaseUrl?: string;
    allowStagingLoyaltyRules?: boolean;
  }
): Promise<{
  orderId: string;
  merchantId: string;
  pickupLocationId: string | null;
  orderNumber: string;
  customerId: string;
  alreadyMaterialized: boolean;
} | null> {
  const now = params.now ?? new Date();
  const [lockedSession] = await tx
    .select()
    .from(checkoutPaymentSessions)
    .where(eq(checkoutPaymentSessions.id, params.checkoutSessionId))
    .for('update')
    .limit(1);

  if (!lockedSession) {
    return null;
  }

  if (lockedSession.orderId) {
    const [existingOrder] = await tx
      .select({
        id: orders.id,
        merchantId: orders.merchantId,
        pickupLocationId: orders.pickupLocationId,
        orderNumber: orders.orderNumber,
        customerId: orders.customerId
      })
      .from(orders)
      .where(eq(orders.id, lockedSession.orderId))
      .limit(1);

    if (existingOrder) {
      return {
        orderId: existingOrder.id,
        merchantId: existingOrder.merchantId,
        pickupLocationId: existingOrder.pickupLocationId,
        orderNumber: existingOrder.orderNumber,
        customerId: existingOrder.customerId,
        alreadyMaterialized: true
      };
    }
  }

  const snapshot = lockedSession.snapshotJson as unknown as PreparedCheckoutSnapshot;
  const isStripe = params.provider === 'stripe';

  const insertedOrder = await insertOrderFromPreparedData(tx, {
    snapshot,
    status: 'paid',
    verificationStatus: isStripe ? 'staff_verified' : 'provider_evidence_received',
    providerEvidenceStatus: 'webhook_completed',
    paidAt: now,
    verifiedAt: isStripe ? now : null,
    statusEventActorType: isStripe ? 'stripe_webhook' : 'cutluy_webhook',
    statusEventActorId: params.externalRef,
    statusEventNote: isStripe
      ? `${params.sourceLabel} payment confirmed & verified in accounting`
      : 'CutLuy KHQR provider evidence received (awaiting staff verification)',
    allowStagingLoyaltyRules: params.allowStagingLoyaltyRules,
    createOperationalArtifacts: true,
    now
  });

  const [insertedPayment] = await tx
    .insert(payments)
    .values({
      merchantId: insertedOrder.merchantId,
      orderId: insertedOrder.id,
      provider: params.provider,
      stripePaymentIntentId: isStripe
        ? (params.stripePaymentIntentId ?? lockedSession.stripePaymentIntentId ?? lockedSession.stripeSessionId)
        : null,
      cutluyPaymentId: !isStripe ? (params.cutluyPaymentId ?? lockedSession.cutluyPaymentId) : null,
      checkoutUrl: lockedSession.checkoutUrl,
      qrString: lockedSession.qrString,
      idempotencyKey: `checkout-session:${lockedSession.id}:${params.provider}`,
      amountCents: lockedSession.amountCents,
      currency: lockedSession.currency.trim() || 'USD',
      status: 'succeeded',
      paymentClassification: 'real_external',
      verificationStatus: isStripe ? 'staff_verified' : 'provider_evidence_received',
      providerEvidenceStatus: 'webhook_completed',
      providerEvidenceAt: now,
      verifiedAt: isStripe ? now : null,
      externalReference: params.externalRef
    })
    .returning({ id: payments.id });

  if (isStripe && insertedPayment) {
    await tx.insert(paymentVerifications).values({
      merchantId: insertedOrder.merchantId,
      orderId: insertedOrder.id,
      paymentId: insertedPayment.id,
      action: 'verify_real',
      method: 'stripe',
      classification: 'real_external',
      verificationStatus: 'staff_verified',
      amountCents: insertedOrder.totalCents,
      currency: insertedOrder.currency,
      externalReference: params.externalRef,
      note: `${params.sourceLabel} payment settled (${params.externalRef})`
    });
  }

  await enqueueOrderStatusNotifications(tx, {
    merchantId: insertedOrder.merchantId,
    orderId: insertedOrder.id,
    status: 'paid',
    dedupeKey: `${params.provider}:${lockedSession.id}:paid`,
    appBaseUrl: params.appBaseUrl
  });

  await tx
    .update(checkoutPaymentSessions)
    .set({
      orderId: insertedOrder.id,
      status: 'completed',
      lastErrorCode: null,
      lastErrorMessage: null,
      completedAt: now,
      updatedAt: now
    })
    .where(eq(checkoutPaymentSessions.id, lockedSession.id));

  return {
    orderId: insertedOrder.id,
    merchantId: insertedOrder.merchantId,
    pickupLocationId: insertedOrder.pickupLocationId,
    orderNumber: insertedOrder.orderNumber,
    customerId: insertedOrder.customerId,
    alreadyMaterialized: false
  };
}
