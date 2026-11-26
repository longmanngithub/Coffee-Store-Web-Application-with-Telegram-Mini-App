import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  addBundleToCartSchema,
  addCartItemSchema,
  mergeCartSchema,
  updateCartItemSchema,
  type AvailabilityReasonCode,
  type CartDto,
  type CartItemDto,
  type CartItemOptionDto,
  type TemperatureMode
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { branchProductOverrides } from '../../db/platformTenancySchema.js';
import {
  productBundleSlotItems,
  productBundleSlots,
  productBundles
} from '../../db/catalogRecipesSchema.js';
import {
  cartItemOptions,
  cartItems,
  carts,
  customers,
  optionGroups,
  optionValues,
  pickupLocations,
  products,
  sessions
} from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import {
  evaluateUnifiedProductAvailability,
  loadBranchAvailabilityContext
} from '../../lib/availability.js';
import { hashToken } from '../../lib/crypto.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import {
  allocateBundleComponentPrices,
  calculateCheckoutBreakdown,
  resolveEffectiveProductBasePrice,
  validateAndPriceDrinkSelection
} from '../../lib/pricing.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { toCacheableImageUrl } from '../../lib/storage.js';
import { createAuthMiddleware, TELEGRAM_WEB_SESSION_COOKIE } from '../../middleware/auth.js';
import {
  evaluateMenuDiscounts,
  loadActiveMerchantDiscountRules,
  loadCustomerDiscountRedemptionCounts
} from '../catalog/discountEngine.js';
import {
  loadApprovedPricingAdjustment,
  loadMerchantPricingContext,
  loadOptionGroupsForProducts,
  loadProductDetailBySlugOrId,
  loadRecipeItemsForProducts,
  loadScheduledPriceChangesForProducts
} from '../catalog/queries.js';
import { ensureMerchantCustomerRecord, requireActiveMerchant } from '../tenancy/resolver.js';

interface VerifiedBranchRef {
  id: string;
  name: string;
  isOpen: boolean;
}

function resolveDefaultBundleOptionIds(
  product: { temperatureMode: TemperatureMode },
  assignedGroups: Array<{
    code: string;
    selectionType: string;
    isRequired: boolean;
    onlyWhenIced: boolean;
    defaultOptionValueId: string | null;
    values: Array<{
      id: string;
      code: string;
      isAvailable: boolean;
      onlyWhenIced: boolean;
    }>;
  }>
): string[] {
  const tempGroup = assignedGroups.find((g) => g.code === 'temperature');
  let isIced = product.temperatureMode === 'iced_only';
  let resolvedTempValId: string | null = null;

  if (tempGroup) {
    if (product.temperatureMode === 'iced_only') {
      const icedVal =
        tempGroup.values.find((v) => v.code === 'iced' && v.isAvailable) ??
        tempGroup.values.find((v) => v.isAvailable);
      resolvedTempValId = icedVal?.id ?? null;
      isIced = true;
    } else if (product.temperatureMode === 'hot_only') {
      const hotVal =
        tempGroup.values.find((v) => v.code === 'hot' && v.isAvailable) ??
        tempGroup.values.find((v) => v.isAvailable);
      resolvedTempValId = hotVal?.id ?? null;
      isIced = false;
    } else {
      const chosen =
        tempGroup.values.find((v) => v.id === tempGroup.defaultOptionValueId && v.isAvailable) ??
        tempGroup.values.find((v) => v.isAvailable);
      resolvedTempValId = chosen?.id ?? null;
      isIced = chosen?.code === 'iced';
    }
  }

  const ids: string[] = [];
  for (const grp of assignedGroups) {
    if (grp.onlyWhenIced && !isIced) continue;
    if (grp.code === 'temperature') {
      if (resolvedTempValId && (grp.isRequired || product.temperatureMode === 'hot_and_iced')) {
        ids.push(resolvedTempValId);
      }
      continue;
    }
    if (!grp.isRequired) continue;
    const picked =
      grp.values.find(
        (v) => v.id === grp.defaultOptionValueId && v.isAvailable && (!v.onlyWhenIced || isIced)
      ) ?? grp.values.find((v) => v.isAvailable && (!v.onlyWhenIced || isIced));
    if (picked) {
      ids.push(picked.id);
    }
  }
  return ids;
}

export interface CartBundleComponentCheckInput {
  cartItemId: string;
  productId: string;
  productName: string;
  rawBaseUnitPriceCents: number;
  modifierTotalCents: number;
  optionCount: number;
  selectedOptionValueIds?: string[];
  optionQuantities?: Record<string, number>;
  quantity: number;
  bundleId: string | null;
  bundleInstanceKey: string | null;
  bundleNameSnapshot: string | null;
  bundleSlotNameSnapshot: string | null;
  storedAllocatedUnitPriceCents: number | null;
}

function matchesBaristaPresetSelection(
  selectedOptionValueIds: string[],
  optionQuantities: Record<string, number> | undefined,
  baristaDefaultIds: string[],
  allowEmptyFallback = false
): boolean {
  if (allowEmptyFallback && selectedOptionValueIds.length === 0) return true;
  const expectedSig = [...baristaDefaultIds].sort().join(',');
  const actualSig = [...selectedOptionValueIds].sort().join(',');
  if (actualSig !== expectedSig) return false;
  if (optionQuantities) {
    for (const id of selectedOptionValueIds) {
      if ((optionQuantities[id] ?? 1) !== 1) return false;
    }
  }
  return true;
}

function assertUnlockedBundleGroupSelections(params: {
  bundleName: string;
  productName: string;
  baristaDefaultIds: string[];
  unlockedOptionGroupIdsJson: string[] | null | undefined;
  groups: Array<{ id: string; name: string; values: Array<{ id: string }> }>;
  selectedOptionValueIds: string[];
  optionQuantities?: Record<string, number>;
}): void {
  const {
    bundleName,
    productName,
    baristaDefaultIds,
    unlockedOptionGroupIdsJson,
    groups,
    selectedOptionValueIds,
    optionQuantities
  } = params;

  const unlockedGroupSet = new Set(
    Array.isArray(unlockedOptionGroupIdsJson) ? unlockedOptionGroupIdsJson : []
  );
  const baristaByGroupId = new Map<string, string>();
  const selectedByGroupId = new Map<string, string[]>();
  for (const grp of groups) {
    const picked = grp.values.find((v) => baristaDefaultIds.includes(v.id));
    if (picked) {
      baristaByGroupId.set(grp.id, picked.id);
    }
    selectedByGroupId.set(
      grp.id,
      grp.values.filter((v) => selectedOptionValueIds.includes(v.id)).map((v) => v.id)
    );
  }
  for (const grp of groups) {
    if (unlockedGroupSet.has(grp.id)) continue;
    const expectedDefaultId = baristaByGroupId.get(grp.id) ?? null;
    const chosenIds = selectedByGroupId.get(grp.id) ?? [];
    if (expectedDefaultId) {
      const chosenQty = optionQuantities?.[expectedDefaultId] ?? 1;
      if (chosenIds.length !== 1 || chosenIds[0] !== expectedDefaultId || chosenQty !== 1) {
        throw badRequest(
          'COMBO_OPTION_LOCKED',
          `${grp.name} is locked by barista preset for ${productName} in ${bundleName}.`
        );
      }
    } else if (chosenIds.length > 0) {
      throw badRequest(
        'COMBO_OPTION_LOCKED',
        `${grp.name} is locked by barista preset for ${productName} in ${bundleName}.`
      );
    }
  }
}

export interface CartBundleInstanceValidationResult {
  bundleInstanceKey: string;
  bundleId: string;
  isValid: boolean;
  unavailableReason: string | null;
  reasonCode: AvailabilityReasonCode | null;
  priceChanged: boolean;
  allocatedBaseUnitByItemId: Map<string, number>;
}

/**
 * Validates each combo instance in a cart as an atomic unit against live bundle state,
 * slot selection bounds, slot-item eligibility, modifier rules, and live pricing allocation.
 */
export async function validateAndAllocateCartBundleInstances(
  dbOrTx: Pick<AppDb, 'select'>,
  params: {
    merchantId: string;
    branch: VerifiedBranchRef | null;
    components: CartBundleComponentCheckInput[];
    now?: Date;
  }
): Promise<Map<string, CartBundleInstanceValidationResult>> {
  const now = params.now ?? new Date();
  const grouped = new Map<string, CartBundleComponentCheckInput[]>();
  for (const comp of params.components) {
    if (!comp.bundleId) continue;
    const key = comp.bundleInstanceKey ?? `legacy_${comp.cartItemId}`;
    const arr = grouped.get(key) ?? [];
    arr.push(comp);
    grouped.set(key, arr);
  }

  const results = new Map<string, CartBundleInstanceValidationResult>();
  if (grouped.size === 0) {
    return results;
  }

  const bundleIds = Array.from(
    new Set(Array.from(grouped.values()).map((items) => items[0]!.bundleId!))
  );
  const [bundleRows, slotRows] = await Promise.all([
    dbOrTx
      .select()
      .from(productBundles)
      .where(and(eq(productBundles.merchantId, params.merchantId), inArray(productBundles.id, bundleIds))),
    dbOrTx
      .select()
      .from(productBundleSlots)
      .where(inArray(productBundleSlots.bundleId, bundleIds))
      .orderBy(asc(productBundleSlots.sortOrder))
  ]);

  const slotIds = slotRows.map((s) => s.id);
  const slotItemRows =
    slotIds.length > 0
      ? await dbOrTx
          .select()
          .from(productBundleSlotItems)
          .where(inArray(productBundleSlotItems.slotId, slotIds))
      : [];

  const bundleById = new Map(bundleRows.map((b) => [b.id, b]));
  const slotsByBundleId = new Map<string, typeof slotRows>();
  for (const slot of slotRows) {
    const arr = slotsByBundleId.get(slot.bundleId) ?? [];
    arr.push(slot);
    slotsByBundleId.set(slot.bundleId, arr);
  }
  const slotItemsBySlotId = new Map<string, typeof slotItemRows>();
  for (const si of slotItemRows) {
    const arr = slotItemsBySlotId.get(si.slotId) ?? [];
    arr.push(si);
    slotItemsBySlotId.set(si.slotId, arr);
  }

  const lockedProductIdsNeedingPresetCheck = Array.from(
    new Set(
      params.components
        .filter((comp) => {
          const optCount = comp.selectedOptionValueIds?.length ?? comp.optionCount;
          if (optCount === 0) return false;
          const b = comp.bundleId ? bundleById.get(comp.bundleId) : undefined;
          if (!b) return false;
          const bSlots = slotsByBundleId.get(b.id) ?? [];
          return bSlots.some(
            (s) =>
              s.slotName === comp.bundleSlotNameSnapshot &&
              (slotItemsBySlotId.get(s.id) ?? []).some(
                (si) => si.productId === comp.productId && !si.allowModifiers
              )
          );
        })
        .map((comp) => comp.productId)
    )
  );

  const [lockedProductRows, lockedGroupsByProductId] =
    lockedProductIdsNeedingPresetCheck.length > 0
      ? await Promise.all([
          dbOrTx
            .select({ id: products.id, temperatureMode: products.temperatureMode })
            .from(products)
            .where(inArray(products.id, lockedProductIdsNeedingPresetCheck)),
          loadOptionGroupsForProducts(dbOrTx as AppDb, lockedProductIdsNeedingPresetCheck)
        ])
      : [[], new Map()];
  const lockedProductById = new Map(lockedProductRows.map((p) => [p.id, p]));

  for (const [bundleInstanceKey, groupItems] of grouped.entries()) {
    const bundleId = groupItems[0]!.bundleId!;
    const bundleLabel = groupItems[0]!.bundleNameSnapshot ?? 'Combo bundle';
    const bundle = bundleById.get(bundleId);

    const makeInvalid = (
      unavailableReason: string,
      reasonCode: AvailabilityReasonCode = 'BUNDLE_CONFIGURATION_CHANGED'
    ): CartBundleInstanceValidationResult => ({
      bundleInstanceKey,
      bundleId,
      isValid: false,
      unavailableReason,
      reasonCode,
      priceChanged: false,
      allocatedBaseUnitByItemId: new Map()
    });

    if (!bundle || !bundle.isActive) {
      results.set(
        bundleInstanceKey,
        makeInvalid(
          `${bundleLabel} is no longer active. Please remove it from your bag.`,
          'PRODUCT_UNAVAILABLE'
        )
      );
      continue;
    }

    const bundleWindowCheck = evaluateUnifiedProductAvailability({
      product: {
        id: bundle.id,
        name: bundle.name,
        isAvailable: bundle.isActive,
        isArchived: false,
        availableFromTime: bundle.availableFromTime,
        availableUntilTime: bundle.availableUntilTime,
        startsAt: bundle.startsAt,
        endsAt: bundle.endsAt
      },
      branch: params.branch,
      now
    });
    if (!bundleWindowCheck.isAvailable) {
      results.set(
        bundleInstanceKey,
        makeInvalid(
          bundleWindowCheck.unavailableReason ?? `${bundle.name} is currently unavailable.`,
          bundleWindowCheck.reasonCode ?? 'OUTSIDE_WINDOW'
        )
      );
      continue;
    }

    const groupSlots = slotsByBundleId.get(bundle.id) ?? [];
    if (groupSlots.length === 0) {
      results.set(
        bundleInstanceKey,
        makeInvalid(`${bundle.name} slots have changed. Please update or remove this combo.`)
      );
      continue;
    }

    const matchedCounts = new Map<string, number>();
    const matchedSlotItemByCartItemId = new Map<string, (typeof slotItemRows)[number]>();
    let structuralError: string | null = null;

    for (const item of groupItems) {
      const candidateSlots = groupSlots.filter((s) => s.slotName === item.bundleSlotNameSnapshot);
      if (candidateSlots.length === 0) {
        structuralError = `${bundle.name} configuration changed. Please update or remove this combo.`;
        break;
      }

      let matchedSlot: (typeof groupSlots)[number] | undefined;
      let matchedEligible: (typeof slotItemRows)[number] | undefined;
      for (const s of candidateSlots) {
        const eligible = (slotItemsBySlotId.get(s.id) ?? []).find(
          (si) => si.productId === item.productId
        );
        if (eligible) {
          matchedSlot = s;
          matchedEligible = eligible;
          break;
        }
      }

      if (!matchedSlot || !matchedEligible) {
        structuralError = `${item.productName} is no longer eligible in ${bundle.name}. Please change or remove this combo.`;
        break;
      }
      if (!matchedEligible.allowModifiers) {
        const selectedIds = item.selectedOptionValueIds;
        const hasStoredOptions = selectedIds ? selectedIds.length > 0 : item.optionCount > 0;
        if (hasStoredOptions) {
          if (!selectedIds) {
            structuralError = `Custom modifiers are no longer allowed for ${item.productName} in ${bundle.name}.`;
            break;
          }
          const prodMeta = lockedProductById.get(item.productId);
          const prodGroups = lockedGroupsByProductId.get(item.productId) ?? [];
          const baristaDefaultIds =
            Array.isArray(matchedEligible.defaultOptionValueIdsJson) &&
            matchedEligible.defaultOptionValueIdsJson.length > 0
              ? matchedEligible.defaultOptionValueIdsJson
              : prodMeta
                ? resolveDefaultBundleOptionIds(
                    {
                      temperatureMode:
                        (prodMeta.temperatureMode as TemperatureMode) ?? 'iced_only'
                    },
                    prodGroups
                  )
                : [];
          if (!matchesBaristaPresetSelection(selectedIds, item.optionQuantities, baristaDefaultIds)) {
            structuralError = `Custom modifiers are no longer allowed for ${item.productName} in ${bundle.name}.`;
            break;
          }
        }
      }

      matchedCounts.set(matchedSlot.id, (matchedCounts.get(matchedSlot.id) ?? 0) + 1);
      matchedSlotItemByCartItemId.set(item.cartItemId, matchedEligible);
    }

    if (!structuralError) {
      for (const slot of groupSlots) {
        const count = matchedCounts.get(slot.id) ?? 0;
        if (count < slot.minSelect || count > slot.maxSelect) {
          structuralError = `${bundle.name} requires a valid selection for "${slot.slotName}". Please update or remove this combo.`;
          break;
        }
      }
    }

    if (structuralError) {
      results.set(bundleInstanceKey, makeInvalid(structuralError, 'BUNDLE_CONFIGURATION_CHANGED'));
      continue;
    }

    const allocations = allocateBundleComponentPrices({
      bundlePriceCents: bundle.bundlePriceCents,
      components: groupItems.map((it) => {
        const eligible = matchedSlotItemByCartItemId.get(it.cartItemId)!;
        return {
          rawBaseUnitPriceCents: it.rawBaseUnitPriceCents,
          surchargeCents: eligible.surchargeCents,
          modifierTotalCents: it.modifierTotalCents,
          quantity: it.quantity
        };
      })
    });

    const allocatedBaseUnitByItemId = new Map<string, number>();
    let priceChanged = false;
    for (let i = 0; i < groupItems.length; i++) {
      const it = groupItems[i]!;
      const liveBaseCents = allocations[i]!.allocatedBaseUnitCents;
      allocatedBaseUnitByItemId.set(it.cartItemId, liveBaseCents);
      if (it.storedAllocatedUnitPriceCents !== liveBaseCents) {
        priceChanged = true;
      }
    }

    results.set(bundleInstanceKey, {
      bundleInstanceKey,
      bundleId,
      isValid: true,
      unavailableReason: null,
      reasonCode: null,
      priceChanged,
      allocatedBaseUnitByItemId
    });
  }

  return results;
}

async function resolveVerifiedMerchantBranch(
  db: AppDb,
  merchantId: string,
  rawBranchId?: string
): Promise<VerifiedBranchRef | null> {
  const trimmed = rawBranchId?.trim();
  if (!trimmed) {
    return null;
  }
  const branchId = parseUuid(trimmed, 'branchId');
  const [branch] = await db
    .select({ id: pickupLocations.id, name: pickupLocations.name, isOpen: pickupLocations.isOpen })
    .from(pickupLocations)
    .where(and(eq(pickupLocations.id, branchId), eq(pickupLocations.merchantId, merchantId)))
    .limit(1);
  if (!branch) {
    throw notFound('LOCATION_NOT_FOUND', 'Selected pickup location was not found.');
  }
  return branch;
}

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
  customerId: string,
  branch: VerifiedBranchRef | null = null,
  pricingPreviewOptions: {
    tipCents?: number;
    adjustmentCode?: string;
    promoCode?: string;
    checkoutCurrency?: 'USD' | 'KHR';
    allowSyntheticTaxRules?: boolean;
  } = {}
): Promise<CartDto & { promoCodeError?: { code: string; message: string } | null }> {
  const cartId = await getOrCreateCartId(db, merchantId, customerId);
  const now = new Date();

  const [itemRows, pricingCtx] = await Promise.all([
    db
      .select({
        cartItem: cartItems,
        product: products
      })
      .from(cartItems)
      .innerJoin(products, eq(cartItems.productId, products.id))
      .where(eq(cartItems.cartId, cartId))
      .orderBy(asc(cartItems.createdAt)),
    loadMerchantPricingContext(db, merchantId)
  ]);

  if (itemRows.length === 0) {
    const emptyBreakdown = calculateCheckoutBreakdown({
      currency: 'USD',
      checkoutCurrency: pricingPreviewOptions.checkoutCurrency ?? 'USD',
      items: [],
      taxCategories: pricingCtx.taxCategories,
      defaultTaxCategoryCode: pricingCtx.policy.defaultTaxCategoryCode,
      serviceChargeBps: pricingCtx.policy.serviceChargeBps,
      serviceChargeLabel: pricingCtx.policy.serviceChargeLabel,
      allowTips: pricingCtx.policy.allowTips,
      tipCents: pricingPreviewOptions.tipCents,
      exchangeRateKhrPerUsd: pricingCtx.exchangeRate.rate,
      khrRoundingStep: pricingCtx.exchangeRate.roundingStep,
      allowSyntheticTaxRules: pricingPreviewOptions.allowSyntheticTaxRules
    });
    return {
      id: cartId,
      currency: 'USD',
      branchId: branch?.id ?? null,
      items: [],
      subtotalCents: 0,
      totalItemsCount: 0,
      pricingBreakdown: emptyBreakdown
    };
  }

  const cartItemIds = itemRows.map((r) => r.cartItem.id);
  const productIds = Array.from(new Set(itemRows.map((r) => r.product.id)));

  const [
    selectedOptRows,
    groupsByProduct,
    overrideRows,
    scheduledMap,
    recipeMap,
    availCtx,
    approvalRow,
    activeDiscountRules
  ] = await Promise.all([
    db
      .select({
        cartItemId: cartItemOptions.cartItemId,
        optionValueId: optionValues.id,
        optionGroupId: optionGroups.id,
        groupCode: optionGroups.code,
        groupName: optionGroups.name,
        label: optionValues.label,
        priceDeltaCents: optionValues.priceDeltaCents,
        quantity: cartItemOptions.quantity,
        groupSort: optionGroups.sortOrder,
        valSort: optionValues.sortOrder
      })
      .from(cartItemOptions)
      .innerJoin(optionValues, eq(cartItemOptions.optionValueId, optionValues.id))
      .innerJoin(optionGroups, eq(optionValues.optionGroupId, optionGroups.id))
      .where(inArray(cartItemOptions.cartItemId, cartItemIds))
      .orderBy(asc(optionGroups.sortOrder), asc(optionValues.sortOrder)),
    loadOptionGroupsForProducts(db, productIds),
    branch
      ? db
          .select()
          .from(branchProductOverrides)
          .where(
            and(
              eq(branchProductOverrides.merchantId, merchantId),
              eq(branchProductOverrides.branchId, branch.id),
              inArray(branchProductOverrides.productId, productIds)
            )
          )
      : Promise.resolve([]),
    loadScheduledPriceChangesForProducts(db, merchantId, productIds),
    loadRecipeItemsForProducts(db, productIds),
    loadBranchAvailabilityContext(db, merchantId, productIds, branch?.id),
    pricingPreviewOptions.adjustmentCode
      ? loadApprovedPricingAdjustment(db, merchantId, pricingPreviewOptions.adjustmentCode)
      : Promise.resolve(null),
    loadActiveMerchantDiscountRules(db, merchantId)
  ]);

  const customerRedemptions =
    activeDiscountRules.length > 0
      ? await loadCustomerDiscountRedemptionCounts(
          db,
          customerId,
          activeDiscountRules.map((d) => d.id)
        )
      : new Map<string, number>();

  const overrideByProductId = new Map(
    overrideRows.map((ov) => [
      ov.productId,
      { isAvailable: ov.isAvailable, priceOverrideCents: ov.priceOverrideCents }
    ])
  );

  const rawOptsByItemId = new Map<string, typeof selectedOptRows>();
  for (const row of selectedOptRows) {
    const list = rawOptsByItemId.get(row.cartItemId) ?? [];
    list.push(row);
    rawOptsByItemId.set(row.cartItemId, list);
  }

  let subtotalCents = 0;
  let totalItemsCount = 0;
  const breakdownInputs: Array<{
    lineTotalCents: number;
    taxCategoryCode: string | null;
    bundleSavingsCents: number;
  }> = [];

  const items: CartItemDto[] = [];
  const discountLines: Array<{
    productId: string;
    categoryId: string;
    unitTotalCents: number;
    quantity: number;
    isBundleItem: boolean;
  }> = [];
  const bundleCheckInputs: CartBundleComponentCheckInput[] = [];
  const preComputed = itemRows.map(({ cartItem, product }) => {
    const itemOptRows = rawOptsByItemId.get(cartItem.id) ?? [];
    const selectedIds = itemOptRows.map((o) => o.optionValueId);
    const optionQuantities: Record<string, number> = {};
    for (const o of itemOptRows) {
      optionQuantities[o.optionValueId] = o.quantity;
    }
    const assignedGroups = groupsByProduct.get(product.id) ?? [];
    const ov = overrideByProductId.get(product.id);
    const pricedBase = resolveEffectiveProductBasePrice({
      productId: product.id,
      productBasePriceCents: product.basePriceCents,
      branchId: branch?.id ?? null,
      branchOverridePriceCents: ov?.priceOverrideCents ?? null,
      scheduledPrices: scheduledMap.get(product.id) ?? [],
      now
    });

    const avail = evaluateUnifiedProductAvailability({
      product: {
        id: product.id,
        name: product.name,
        isAvailable: product.isAvailable,
        isArchived: product.isArchived,
        availableFromTime: product.availableFromTime,
        availableUntilTime: product.availableUntilTime,
        startsAt: product.startsAt,
        endsAt: product.endsAt,
        requiredEquipmentCodes: product.requiredEquipmentCodesJson ?? []
      },
      branch: branch ? { id: branch.id, name: branch.name, isOpen: branch.isOpen } : null,
      branchOverrideAvailable: ov?.isAvailable ?? null,
      restrictions: availCtx.restrictionsByProductId.get(product.id) ?? [],
      equipmentStatuses: availCtx.equipmentStatuses,
      ingredientStocks: availCtx.ingredientStocks,
      recipeItems: recipeMap.get(product.id) ?? [],
      optionValueIds: selectedIds,
      optionQuantities,
      quantity: cartItem.quantity,
      now
    });

    const modifierTotalCents = itemOptRows.reduce((s, o) => s + o.priceDeltaCents * o.quantity, 0);
    if (cartItem.bundleId) {
      bundleCheckInputs.push({
        cartItemId: cartItem.id,
        productId: product.id,
        productName: product.name,
        rawBaseUnitPriceCents: pricedBase.effectiveBasePriceCents,
        modifierTotalCents,
        optionCount: itemOptRows.length,
        selectedOptionValueIds: selectedIds,
        optionQuantities,
        quantity: cartItem.quantity,
        bundleId: cartItem.bundleId,
        bundleInstanceKey: cartItem.bundleInstanceKey,
        bundleNameSnapshot: cartItem.bundleNameSnapshot,
        bundleSlotNameSnapshot: cartItem.bundleSlotNameSnapshot,
        storedAllocatedUnitPriceCents: cartItem.allocatedUnitPriceCents
      });
    }

    return {
      cartItem,
      product,
      itemOptRows,
      selectedIds,
      optionQuantities,
      assignedGroups,
      pricedBase,
      avail
    };
  });

  const bundleResults = await validateAndAllocateCartBundleInstances(db, {
    merchantId,
    branch,
    components: bundleCheckInputs,
    now
  });

  const bundleInvalidGroupReasons = new Map<string, string>();
  for (const row of preComputed) {
    const bKey = row.cartItem.bundleInstanceKey;
    if (row.cartItem.bundleId && bKey) {
      const bRes = bundleResults.get(bKey);
      if (bRes && !bRes.isValid && bRes.unavailableReason) {
        bundleInvalidGroupReasons.set(bKey, bRes.unavailableReason);
      } else if (!row.avail.isAvailable && !bundleInvalidGroupReasons.has(bKey)) {
        bundleInvalidGroupReasons.set(
          bKey,
          row.avail.unavailableReason ?? `${row.product.name} in this combo is currently unavailable.`
        );
      }
    }
  }

  for (const row of preComputed) {
    const {
      cartItem,
      product,
      itemOptRows,
      selectedIds,
      optionQuantities,
      assignedGroups,
      pricedBase,
      avail
    } = row;
    const bKey = cartItem.bundleId
      ? (cartItem.bundleInstanceKey ?? `legacy_${cartItem.id}`)
      : null;
    const bRes = bKey ? bundleResults.get(bKey) : undefined;
    const isBundleItem = Boolean(cartItem.bundleId && bRes);
    const liveAllocatedBase = bRes?.allocatedBaseUnitByItemId.get(cartItem.id);
    const effectiveBasePriceCents = isBundleItem
      ? (liveAllocatedBase ?? cartItem.allocatedUnitPriceCents ?? pricedBase.effectiveBasePriceCents)
      : pricedBase.effectiveBasePriceCents;
    const bundleSavingsCents = isBundleItem
      ? Math.max(0, pricedBase.effectiveBasePriceCents - effectiveBasePriceCents) * cartItem.quantity
      : 0;

    let isValid = true;
    let unavailableReason: string | null = null;
    let availabilityReasonCode: AvailabilityReasonCode | null = avail.reasonCode;
    let unitTotalCents =
      effectiveBasePriceCents +
      itemOptRows.reduce((s, o) => s + o.priceDeltaCents * o.quantity, 0);
    let lineTotalCents = unitTotalCents * cartItem.quantity;
    let optionsDto: CartItemOptionDto[] = itemOptRows.map((o) => ({
      optionValueId: o.optionValueId,
      groupCode: o.groupCode,
      groupName: o.groupName,
      label: o.quantity > 1 ? `${o.quantity}× ${o.label}` : o.label,
      priceDeltaCents: o.priceDeltaCents * o.quantity,
      quantity: o.quantity
    }));

    try {
      if (bRes && !bRes.isValid) {
        availabilityReasonCode = bRes.reasonCode;
        throw conflict(
          'ITEM_UNAVAILABLE',
          bRes.unavailableReason ?? `${cartItem.bundleNameSnapshot ?? 'Combo'} needs attention.`
        );
      }
      if (bKey && bundleInvalidGroupReasons.has(bKey)) {
        throw conflict('ITEM_UNAVAILABLE', bundleInvalidGroupReasons.get(bKey)!);
      }
      if (!avail.isAvailable) {
        throw conflict(
          'ITEM_UNAVAILABLE',
          avail.unavailableReason ?? `${product.name} is currently unavailable.`
        );
      }
      const priced = validateAndPriceDrinkSelection({
        product: {
          id: product.id,
          name: product.name,
          basePriceCents: effectiveBasePriceCents,
          temperatureMode: product.temperatureMode as TemperatureMode,
          isAvailable: avail.isAvailable,
          isArchived: product.isArchived,
          outsideAvailabilityWindow: avail.outsideWindow,
          availabilityWindowReason: avail.unavailableReason
        },
        assignedGroups,
        selectedOptionValueIds: selectedIds,
        optionQuantities,
        quantity: cartItem.quantity
      });
      unitTotalCents = priced.unitTotalCents;
      lineTotalCents = priced.lineTotalCents;
      optionsDto = priced.selectedOptions.map((o) => ({
        optionValueId: o.optionValueId,
        groupCode: o.groupCode,
        groupName: o.groupName,
        label: o.optionLabel,
        priceDeltaCents: o.priceDeltaCents,
        quantity: o.quantity
      }));
    } catch (err) {
      isValid = false;
      unavailableReason =
        err instanceof AppError ? err.message : 'This item needs attention before checkout.';
    }

    subtotalCents += lineTotalCents;
    totalItemsCount += cartItem.quantity;
    breakdownInputs.push({
      lineTotalCents,
      taxCategoryCode: product.taxCategoryCode ?? null,
      bundleSavingsCents
    });
    discountLines.push({
      productId: product.id,
      categoryId: product.categoryId,
      unitTotalCents,
      quantity: cartItem.quantity,
      isBundleItem
    });

    items.push({
      id: cartItem.id,
      productId: product.id,
      productSlug: product.slug,
      productName: product.name,
      imagePath: toCacheableImageUrl(product.imagePath, 'product', product.id, product.updatedAt),
      quantity: cartItem.quantity,
      basePriceCents: effectiveBasePriceCents,
      unitTotalCents,
      lineTotalCents,
      specialInstructions: cartItem.specialInstructions,
      isValid,
      unavailableReason,
      availabilityReasonCode,
      servingsRemaining: avail.servings.servingsRemaining,
      maxOrderableQuantity: avail.isAvailable ? avail.servings.maxOrderableQuantity : 0,
      ...(cartItem.bundleId ? { bundleId: cartItem.bundleId } : {}),
      ...(cartItem.bundleInstanceKey ? { bundleInstanceKey: cartItem.bundleInstanceKey } : {}),
      ...(cartItem.bundleNameSnapshot ? { bundleNameSnapshot: cartItem.bundleNameSnapshot } : {}),
      ...(cartItem.bundleSlotNameSnapshot
        ? { bundleSlotNameSnapshot: cartItem.bundleSlotNameSnapshot }
        : {}),
      ...(isBundleItem ? { allocatedUnitPriceCents: effectiveBasePriceCents } : {}),
      options: optionsDto
    });
  }

  const discountEval = evaluateMenuDiscounts({
    lines: discountLines,
    branchId: branch?.id ?? null,
    promoCode: pricingPreviewOptions.promoCode,
    discounts: activeDiscountRules,
    customerRedemptionsByDiscountId: customerRedemptions,
    now
  });

  const pricingBreakdown = calculateCheckoutBreakdown({
    currency: 'USD',
    checkoutCurrency: pricingPreviewOptions.checkoutCurrency ?? 'USD',
    items: breakdownInputs,
    taxCategories: pricingCtx.taxCategories,
    defaultTaxCategoryCode: pricingCtx.policy.defaultTaxCategoryCode,
    serviceChargeBps: pricingCtx.policy.serviceChargeBps,
    serviceChargeLabel: pricingCtx.policy.serviceChargeLabel,
    allowTips: pricingCtx.policy.allowTips,
    tipCents: pricingPreviewOptions.tipCents,
    manualDiscountCents: approvalRow ? approvalRow.discountCents : 0,
    menuDiscountCents: discountEval.totalDiscountCents,
    appliedMenuDiscounts: discountEval.appliedDiscounts,
    adjustmentCode: approvalRow ? approvalRow.code : null,
    exchangeRateKhrPerUsd: pricingCtx.exchangeRate.rate,
    khrRoundingStep: pricingCtx.exchangeRate.roundingStep,
    allowSyntheticTaxRules: pricingPreviewOptions.allowSyntheticTaxRules
  });

  return {
    id: cartId,
    currency: 'USD',
    branchId: branch?.id ?? null,
    items,
    subtotalCents,
    totalItemsCount,
    pricingBreakdown,
    ...(discountEval.promoCodeError ? { promoCodeError: discountEval.promoCodeError } : {})
  };
}

function optionSignature(entries: Array<{ optionValueId: string; quantity: number }>): string {
  return [...entries]
    .map((e) => `${e.optionValueId}:${e.quantity}`)
    .sort()
    .join(',');
}

export function registerCartRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  const { authenticateCustomer } = createAuthMiddleware(db, env, betterAuth);

  fastify.get<{
    Querystring: {
      branchId?: string;
      tipCents?: string;
      adjustmentCode?: string;
      promoCode?: string;
      checkoutCurrency?: string;
    };
  }>('/api/cart', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const branch = await resolveVerifiedMerchantBranch(
      db,
      merchant.merchantId,
      request.query?.branchId
    );
    const parsedTip = Number.parseInt(request.query?.tipCents ?? '0', 10);
    const { promoCodeError, ...cart } = await buildCartDto(
      db,
      merchant.merchantId,
      auth.customerId,
      branch,
      {
        tipCents: Number.isFinite(parsedTip) && parsedTip > 0 ? parsedTip : 0,
        adjustmentCode: request.query?.adjustmentCode?.trim() || undefined,
        promoCode: request.query?.promoCode?.trim() || undefined,
        checkoutCurrency: request.query?.checkoutCurrency === 'KHR' ? 'KHR' : 'USD',
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
      }
    );
    return { cart, ...(promoCodeError ? { promoCodeError } : {}) };
  });

  fastify.post('/api/cart/promo-code', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const rawBody = (request.body ?? {}) as {
      code?: string;
      branchId?: string;
      tipCents?: number;
      checkoutCurrency?: string;
    };
    const code = typeof rawBody.code === 'string' ? rawBody.code.trim().toUpperCase() : '';
    if (!code) {
      throw badRequest('INVALID_PROMO_CODE', 'Enter a promo code to apply.');
    }
    const branch = await resolveVerifiedMerchantBranch(
      db,
      merchant.merchantId,
      rawBody.branchId
    );
    const { promoCodeError, ...cart } = await buildCartDto(
      db,
      merchant.merchantId,
      auth.customerId,
      branch,
      {
        tipCents:
          typeof rawBody.tipCents === 'number' && Number.isFinite(rawBody.tipCents) && rawBody.tipCents > 0
            ? Math.round(rawBody.tipCents)
            : 0,
        promoCode: code,
        checkoutCurrency: rawBody.checkoutCurrency === 'KHR' ? 'KHR' : 'USD',
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
      }
    );
    if (promoCodeError) {
      throw badRequest(promoCodeError.code, promoCodeError.message);
    }
    return { ok: true, code, cart };
  });

  fastify.post<{ Querystring: { branchId?: string } }>(
    '/api/cart/items',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const body = parseBody(addCartItemSchema, request.body);
      const branch = await resolveVerifiedMerchantBranch(
        db,
        merchant.merchantId,
        body.branchId ?? request.query?.branchId
      );

      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId: merchant.merchantId,
        id: body.productId,
        branchId: branch?.id
      });
      if (!loaded) {
        throw notFound('PRODUCT_NOT_FOUND', 'Drink not found.');
      }

      const itemAvailability = evaluateUnifiedProductAvailability({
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
        optionValueIds: body.optionValueIds,
        optionQuantities: body.optionQuantities,
        quantity: body.quantity
      });

      if (!loaded.availability.isAvailable || !itemAvailability.isAvailable) {
        const blocking = !loaded.availability.isAvailable ? loaded.availability : itemAvailability;
        throw conflict(
          'ITEM_UNAVAILABLE',
          blocking.unavailableReason ?? `${loaded.detail.name} is currently unavailable.`,
          { reasonCode: blocking.reasonCode }
        );
      }

      const pricing = validateAndPriceDrinkSelection({
        product: loaded.priceable,
        assignedGroups: loaded.groups,
        selectedOptionValueIds: body.optionValueIds,
        optionQuantities: body.optionQuantities,
        quantity: body.quantity
      });

      const resolvedPairs = pricing.selectedOptions.map((o) => ({
        optionValueId: o.optionValueId,
        quantity: o.quantity
      }));
      const targetSig = optionSignature(resolvedPairs);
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

        const optsByItem = new Map<string, Array<{ optionValueId: string; quantity: number }>>();
        for (const o of existingOpts) {
          const arr = optsByItem.get(o.cartItemId) ?? [];
          arr.push({ optionValueId: o.optionValueId, quantity: o.quantity });
          optsByItem.set(o.cartItemId, arr);
        }

        for (const candidate of existingItems) {
          if (candidate.bundleInstanceKey) continue;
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

          if (resolvedPairs.length > 0) {
            await tx.insert(cartItemOptions).values(
              resolvedPairs.map((pair) => ({
                cartItemId: inserted.id,
                optionValueId: pair.optionValueId,
                quantity: pair.quantity
              }))
            );
          }
        }

        await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
      });

      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch);
      return reply.status(201).send({ cart });
    }
  );

  async function prepareBundleCartComponents(
    merchantId: string,
    branch: VerifiedBranchRef | null,
    body: ReturnType<typeof addBundleToCartSchema.parse>
  ) {
    const [bundle] = await db
      .select()
      .from(productBundles)
      .where(
        and(eq(productBundles.id, body.bundleId), eq(productBundles.merchantId, merchantId))
      )
      .limit(1);
    if (!bundle || !bundle.isActive) {
      throw notFound('BUNDLE_NOT_FOUND', 'Combo bundle not found or currently inactive.');
    }

    const bundleAvail = evaluateUnifiedProductAvailability({
      product: {
        id: bundle.id,
        name: bundle.name,
        isAvailable: bundle.isActive,
        isArchived: false,
        availableFromTime: bundle.availableFromTime,
        availableUntilTime: bundle.availableUntilTime,
        startsAt: bundle.startsAt,
        endsAt: bundle.endsAt
      },
      branch
    });
    if (!bundleAvail.isAvailable) {
      throw conflict('ITEM_UNAVAILABLE', bundleAvail.unavailableReason ?? 'Combo is unavailable.');
    }

    const slots = await db
      .select()
      .from(productBundleSlots)
      .where(eq(productBundleSlots.bundleId, bundle.id))
      .orderBy(asc(productBundleSlots.sortOrder));
    const slotIds = slots.map((s) => s.id);
    const slotItems =
      slotIds.length > 0
        ? await db
            .select()
            .from(productBundleSlotItems)
            .where(inArray(productBundleSlotItems.slotId, slotIds))
        : [];

    const slotById = new Map(slots.map((s) => [s.id, s]));
    const slotItemsByKey = new Map(slotItems.map((it) => [`${it.slotId}::${it.productId}`, it]));
    const selectionsBySlotId = new Map<string, typeof body.selections>();
    for (const sel of body.selections) {
      if (!slotById.has(sel.slotId)) {
        throw badRequest('INVALID_BUNDLE_SLOT', `Slot ${sel.slotId} does not belong to this bundle.`);
      }
      const list = selectionsBySlotId.get(sel.slotId) ?? [];
      list.push(sel);
      selectionsBySlotId.set(sel.slotId, list);
    }

    for (const slot of slots) {
      const picked = selectionsBySlotId.get(slot.id) ?? [];
      if (picked.length < slot.minSelect || picked.length > slot.maxSelect) {
        throw badRequest(
          'INVALID_BUNDLE_SELECTION_COUNT',
          `${slot.slotName} requires between ${slot.minSelect} and ${slot.maxSelect} selection(s).`
        );
      }
    }

    const pricedComponents: Array<{
      slotName: string;
      productId: string;
      surchargeCents: number;
      rawBaseUnitPriceCents: number;
      modifierTotalCents: number;
      optionPairs: Array<{ optionValueId: string; quantity: number }>;
      specialInstructions: string | null;
    }> = [];

    for (const sel of body.selections) {
      const slot = slotById.get(sel.slotId)!;
      const eligible = slotItemsByKey.get(`${sel.slotId}::${sel.productId}`);
      if (!eligible) {
        throw badRequest(
          'INVALID_BUNDLE_ITEM',
          `Selected item is not eligible for slot ${slot.slotName}.`
        );
      }

      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId,
        id: sel.productId,
        branchId: branch?.id
      });
      if (!loaded) {
        throw conflict('ITEM_UNAVAILABLE', 'A bundle component is no longer available.');
      }
      if (!loaded.availability.isAvailable) {
        throw conflict(
          'ITEM_UNAVAILABLE',
          loaded.availability.unavailableReason ?? `${loaded.detail.name} is unavailable at this branch.`,
          { reasonCode: loaded.availability.reasonCode }
        );
      }

      const baristaDefaultIds =
        Array.isArray(eligible.defaultOptionValueIdsJson) &&
        eligible.defaultOptionValueIdsJson.length > 0
          ? eligible.defaultOptionValueIdsJson
          : resolveDefaultBundleOptionIds(loaded.priceable, loaded.groups);

      const resolvedOptionValueIds =
        sel.optionValueIds.length > 0 ? sel.optionValueIds : baristaDefaultIds;

      if (sel.optionValueIds.length > 0 && eligible.allowModifiers) {
        assertUnlockedBundleGroupSelections({
          bundleName: bundle.name,
          productName: loaded.detail.name,
          baristaDefaultIds,
          unlockedOptionGroupIdsJson: eligible.unlockedOptionGroupIdsJson,
          groups: loaded.groups,
          selectedOptionValueIds: sel.optionValueIds,
          optionQuantities: sel.optionQuantities
        });
      }

      const componentAvail = evaluateUnifiedProductAvailability({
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
        optionValueIds: resolvedOptionValueIds,
        optionQuantities: sel.optionQuantities,
        quantity: body.quantity
      });
      if (!componentAvail.isAvailable) {
        throw conflict(
          'ITEM_UNAVAILABLE',
          componentAvail.unavailableReason ?? `${loaded.detail.name} is unavailable.`
        );
      }

      if (
        !eligible.allowModifiers &&
        !matchesBaristaPresetSelection(
          sel.optionValueIds,
          sel.optionQuantities,
          baristaDefaultIds,
          true
        )
      ) {
        throw badRequest(
          'MODIFIERS_NOT_ALLOWED',
          `Modifiers are disabled for ${loaded.detail.name} in ${bundle.name}.`
        );
      }

      const pricing = validateAndPriceDrinkSelection({
        product: loaded.priceable,
        assignedGroups: loaded.groups,
        selectedOptionValueIds: resolvedOptionValueIds,
        optionQuantities: sel.optionQuantities,
        quantity: 1
      });
      const modifierTotalCents = pricing.unitTotalCents - loaded.priceable.basePriceCents;

      pricedComponents.push({
        slotName: slot.slotName,
        productId: sel.productId,
        surchargeCents: eligible.surchargeCents,
        rawBaseUnitPriceCents: loaded.priceable.basePriceCents,
        modifierTotalCents,
        optionPairs: pricing.selectedOptions.map((o) => ({
          optionValueId: o.optionValueId,
          quantity: o.quantity
        })),
        specialInstructions: sel.specialInstructions ?? null
      });
    }

    const allocations = allocateBundleComponentPrices({
      bundlePriceCents: bundle.bundlePriceCents,
      components: pricedComponents.map((c) => ({
        rawBaseUnitPriceCents: c.rawBaseUnitPriceCents,
        surchargeCents: c.surchargeCents,
        modifierTotalCents: c.modifierTotalCents,
        quantity: body.quantity
      }))
    });

    return { bundle, pricedComponents, allocations };
  }

  fastify.post('/api/cart/bundles', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(addBundleToCartSchema, request.body);
    const branch = await resolveVerifiedMerchantBranch(db, merchant.merchantId, body.branchId);
    const { bundle, pricedComponents, allocations } = await prepareBundleCartComponents(
      merchant.merchantId,
      branch,
      body
    );

    const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);
    const bundleInstanceKey = `bnd_${randomUUID()}`;

    await db.transaction(async (tx) => {
      for (let i = 0; i < pricedComponents.length; i++) {
        const comp = pricedComponents[i]!;
        const alloc = allocations[i]!;
        const [inserted] = await tx
          .insert(cartItems)
          .values({
            cartId,
            productId: comp.productId,
            quantity: body.quantity,
            specialInstructions: comp.specialInstructions,
            bundleId: bundle.id,
            bundleInstanceKey,
            bundleNameSnapshot: bundle.name,
            bundleSlotNameSnapshot: comp.slotName,
            allocatedUnitPriceCents: alloc.allocatedBaseUnitCents
          })
          .returning({ id: cartItems.id });

        if (comp.optionPairs.length > 0) {
          await tx.insert(cartItemOptions).values(
            comp.optionPairs.map((pair) => ({
              cartItemId: inserted!.id,
              optionValueId: pair.optionValueId,
              quantity: pair.quantity
            }))
          );
        }
      }
      await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
    });

    const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch, {
      allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
    });
    return reply.status(201).send({ cart, bundleInstanceKey });
  });

  fastify.put<{ Params: { bundleInstanceKey: string } }>(
    '/api/cart/bundles/:bundleInstanceKey',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const bundleInstanceKey = request.params.bundleInstanceKey.trim();
      if (!bundleInstanceKey) {
        throw badRequest('INVALID_BUNDLE_INSTANCE_KEY', 'bundleInstanceKey is required.');
      }
      const body = parseBody(addBundleToCartSchema, request.body);
      const branch = await resolveVerifiedMerchantBranch(db, merchant.merchantId, body.branchId);
      const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);

      const existingRows = await db
        .select({ id: cartItems.id })
        .from(cartItems)
        .where(
          and(eq(cartItems.cartId, cartId), eq(cartItems.bundleInstanceKey, bundleInstanceKey))
        );
      if (existingRows.length === 0) {
        throw notFound('CART_BUNDLE_NOT_FOUND', 'Combo bundle was not found in your cart.');
      }

      const { bundle, pricedComponents, allocations } = await prepareBundleCartComponents(
        merchant.merchantId,
        branch,
        body
      );

      await db.transaction(async (tx) => {
        await tx
          .delete(cartItems)
          .where(
            and(eq(cartItems.cartId, cartId), eq(cartItems.bundleInstanceKey, bundleInstanceKey))
          );

        for (let i = 0; i < pricedComponents.length; i++) {
          const comp = pricedComponents[i]!;
          const alloc = allocations[i]!;
          const [inserted] = await tx
            .insert(cartItems)
            .values({
              cartId,
              productId: comp.productId,
              quantity: body.quantity,
              specialInstructions: comp.specialInstructions,
              bundleId: bundle.id,
              bundleInstanceKey,
              bundleNameSnapshot: bundle.name,
              bundleSlotNameSnapshot: comp.slotName,
              allocatedUnitPriceCents: alloc.allocatedBaseUnitCents
            })
            .returning({ id: cartItems.id });

          if (comp.optionPairs.length > 0) {
            await tx.insert(cartItemOptions).values(
              comp.optionPairs.map((pair) => ({
                cartItemId: inserted!.id,
                optionValueId: pair.optionValueId,
                quantity: pair.quantity
              }))
            );
          }
        }
        await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
      });

      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch, {
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
      });
      return { cart, bundleInstanceKey };
    }
  );

  fastify.delete<{ Params: { bundleInstanceKey: string }; Querystring: { branchId?: string } }>(
    '/api/cart/bundles/:bundleInstanceKey',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const bundleInstanceKey = request.params.bundleInstanceKey.trim();
      const branch = await resolveVerifiedMerchantBranch(
        db,
        merchant.merchantId,
        request.query?.branchId
      );
      const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);

      const deleted = await db
        .delete(cartItems)
        .where(
          and(eq(cartItems.cartId, cartId), eq(cartItems.bundleInstanceKey, bundleInstanceKey))
        )
        .returning({ id: cartItems.id });

      if (deleted.length === 0) {
        throw notFound('CART_BUNDLE_NOT_FOUND', 'Combo bundle was not found in your cart.');
      }

      await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch, {
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
      });
      return { cart };
    }
  );

  fastify.post('/api/cart/merge', async (request, reply) => {
    const auth = await authenticateCustomer(request);
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const body = parseBody(mergeCartSchema, request.body);
    const branch = await resolveVerifiedMerchantBranch(db, merchant.merchantId, body.branchId);

    if (body.guestCustomerId === auth.customerId) {
      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch);
      return { mergedCount: 0, cart };
    }

    const [guestCust] = await db
      .select({ id: customers.id, isGuest: customers.isGuest })
      .from(customers)
      .where(eq(customers.id, body.guestCustomerId))
      .limit(1);
    if (!guestCust || !guestCust.isGuest) {
      throw badRequest('INVALID_GUEST_CART_SOURCE', 'Guest customer source is not eligible to merge.');
    }

    const guestSessionToken = request.cookies?.[TELEGRAM_WEB_SESSION_COOKIE]?.trim();
    if (!guestSessionToken) {
      throw forbidden(
        'GUEST_SESSION_PROOF_REQUIRED',
        'A valid guest session cookie is required to merge this guest cart.'
      );
    }
    const [guestSess] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.customerId, body.guestCustomerId),
          eq(sessions.tokenHash, hashToken(guestSessionToken)),
          gt(sessions.expiresAt, new Date())
        )
      )
      .limit(1);
    if (!guestSess) {
      throw forbidden(
        'INVALID_GUEST_SESSION_PROOF',
        'Guest session proof does not match the requested guest cart.'
      );
    }

    const [guestCart] = await db
      .select({ id: carts.id })
      .from(carts)
      .where(and(eq(carts.merchantId, merchant.merchantId), eq(carts.customerId, body.guestCustomerId)))
      .limit(1);
    if (!guestCart) {
      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch);
      return { mergedCount: 0, cart };
    }

    const targetCartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);
    let mergedCount = 0;

    await db.transaction(async (tx) => {
      const guestItems = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, guestCart.id));
      if (guestItems.length === 0) return;

      const guestItemIds = guestItems.map((i) => i.id);
      const guestOpts = await tx
        .select()
        .from(cartItemOptions)
        .where(inArray(cartItemOptions.cartItemId, guestItemIds));
      const guestOptsByItem = new Map<string, Array<{ optionValueId: string; quantity: number }>>();
      for (const o of guestOpts) {
        const arr = guestOptsByItem.get(o.cartItemId) ?? [];
        arr.push({ optionValueId: o.optionValueId, quantity: o.quantity });
        guestOptsByItem.set(o.cartItemId, arr);
      }

      const targetItems = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, targetCartId));
      const targetOpts =
        targetItems.length > 0
          ? await tx
              .select()
              .from(cartItemOptions)
              .where(
                inArray(
                  cartItemOptions.cartItemId,
                  targetItems.map((i) => i.id)
                )
              )
          : [];
      const targetOptsByItem = new Map<
        string,
        Array<{ optionValueId: string; quantity: number }>
      >();
      for (const o of targetOpts) {
        const arr = targetOptsByItem.get(o.cartItemId) ?? [];
        arr.push({ optionValueId: o.optionValueId, quantity: o.quantity });
        targetOptsByItem.set(o.cartItemId, arr);
      }

      for (const gItem of guestItems) {
        const gOpts = guestOptsByItem.get(gItem.id) ?? [];
        const gSig = optionSignature(gOpts);
        const match = !gItem.bundleInstanceKey
          ? targetItems.find(
              (t) =>
                !t.bundleInstanceKey &&
                t.productId === gItem.productId &&
                (t.specialInstructions ?? null) === (gItem.specialInstructions ?? null) &&
                optionSignature(targetOptsByItem.get(t.id) ?? []) === gSig
            )
          : undefined;

        if (match) {
          await tx
            .update(cartItems)
            .set({
              quantity: Math.min(20, match.quantity + gItem.quantity),
              updatedAt: new Date()
            })
            .where(eq(cartItems.id, match.id));
        } else {
          const [inserted] = await tx
            .insert(cartItems)
            .values({
              cartId: targetCartId,
              productId: gItem.productId,
              quantity: gItem.quantity,
              specialInstructions: gItem.specialInstructions,
              bundleId: gItem.bundleId,
              bundleInstanceKey: gItem.bundleInstanceKey,
              bundleNameSnapshot: gItem.bundleNameSnapshot,
              bundleSlotNameSnapshot: gItem.bundleSlotNameSnapshot,
              allocatedUnitPriceCents: gItem.allocatedUnitPriceCents
            })
            .returning({ id: cartItems.id });
          if (gOpts.length > 0) {
            await tx.insert(cartItemOptions).values(
              gOpts.map((pair) => ({
                cartItemId: inserted!.id,
                optionValueId: pair.optionValueId,
                quantity: pair.quantity
              }))
            );
          }
        }
        mergedCount += 1;
      }

      await tx.delete(cartItems).where(eq(cartItems.cartId, guestCart.id));
      await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, targetCartId));
    });

    const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch);
    return { mergedCount, cart };
  });

  fastify.patch<{ Params: { itemId: string }; Querystring: { branchId?: string } }>(
    '/api/cart/items/:itemId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const itemId = parseUuid(request.params.itemId, 'itemId');
      const body = parseBody(updateCartItemSchema, request.body);
      const branch = await resolveVerifiedMerchantBranch(
        db,
        merchant.merchantId,
        body.branchId ?? request.query?.branchId
      );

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
        id: existing.productId,
        branchId: branch?.id
      });
      if (!loaded) {
        throw notFound('PRODUCT_NOT_FOUND', 'Drink no longer exists.');
      }

      let optionValueIds = body.optionValueIds;
      let effectiveOptionQuantities = body.optionQuantities;
      if (optionValueIds === undefined) {
        const currentOpts = await db
          .select({
            optionValueId: cartItemOptions.optionValueId,
            quantity: cartItemOptions.quantity
          })
          .from(cartItemOptions)
          .where(eq(cartItemOptions.cartItemId, itemId));
        optionValueIds = currentOpts.map((o) => o.optionValueId);
        if (effectiveOptionQuantities === undefined) {
          effectiveOptionQuantities = Object.fromEntries(
            currentOpts.map((o) => [o.optionValueId, o.quantity])
          );
        }
      }

      const nextQty = body.quantity ?? existing.quantity;
      const itemAvailability = evaluateUnifiedProductAvailability({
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
        optionValueIds,
        optionQuantities: effectiveOptionQuantities,
        quantity: nextQty
      });

      if (!loaded.availability.isAvailable || !itemAvailability.isAvailable) {
        const blocking = !loaded.availability.isAvailable ? loaded.availability : itemAvailability;
        throw conflict(
          'ITEM_UNAVAILABLE',
          blocking.unavailableReason ?? `${loaded.detail.name} is currently unavailable.`,
          { reasonCode: blocking.reasonCode }
        );
      }

      const pricing = validateAndPriceDrinkSelection({
        product: {
          ...loaded.priceable,
          basePriceCents:
            existing.allocatedUnitPriceCents !== null
              ? existing.allocatedUnitPriceCents
              : loaded.priceable.basePriceCents
        },
        assignedGroups: loaded.groups,
        selectedOptionValueIds: optionValueIds,
        optionQuantities: effectiveOptionQuantities,
        quantity: nextQty
      });

      if (
        existing.bundleId &&
        (body.optionValueIds !== undefined || body.optionQuantities !== undefined)
      ) {
        const [bundleRow] = await db
          .select({ id: productBundles.id, name: productBundles.name })
          .from(productBundles)
          .where(eq(productBundles.id, existing.bundleId))
          .limit(1);
        if (bundleRow) {
          const bundleSlots = await db
            .select()
            .from(productBundleSlots)
            .where(eq(productBundleSlots.bundleId, bundleRow.id));
          const matchingSlots = existing.bundleSlotNameSnapshot
            ? bundleSlots.filter((s) => s.slotName === existing.bundleSlotNameSnapshot)
            : bundleSlots;
          if (matchingSlots.length > 0) {
            const slotItems = await db
              .select()
              .from(productBundleSlotItems)
              .where(inArray(productBundleSlotItems.slotId, matchingSlots.map((s) => s.id)));
            const matchedEligible = slotItems.find((si) => si.productId === existing.productId);
            if (matchedEligible) {
              const baristaDefaultIds =
                Array.isArray(matchedEligible.defaultOptionValueIdsJson) &&
                matchedEligible.defaultOptionValueIdsJson.length > 0
                  ? matchedEligible.defaultOptionValueIdsJson
                  : resolveDefaultBundleOptionIds(loaded.priceable, loaded.groups);
              if (
                !matchedEligible.allowModifiers &&
                !matchesBaristaPresetSelection(
                  optionValueIds,
                  effectiveOptionQuantities,
                  baristaDefaultIds
                )
              ) {
                throw badRequest(
                  'MODIFIERS_NOT_ALLOWED',
                  `Modifiers are disabled for ${loaded.detail.name} in ${bundleRow.name}.`
                );
              }
              if (matchedEligible.allowModifiers) {
                assertUnlockedBundleGroupSelections({
                  bundleName: bundleRow.name,
                  productName: loaded.detail.name,
                  baristaDefaultIds,
                  unlockedOptionGroupIdsJson: matchedEligible.unlockedOptionGroupIdsJson,
                  groups: loaded.groups,
                  selectedOptionValueIds: optionValueIds,
                  optionQuantities: effectiveOptionQuantities
                });
              }
            }
          }
        }
      }

      const resolvedPairs = pricing.selectedOptions.map((o) => ({
        optionValueId: o.optionValueId,
        quantity: o.quantity
      }));

      await db.transaction(async (tx) => {
        if (existing.bundleInstanceKey && body.quantity !== undefined) {
          await tx
            .update(cartItems)
            .set({
              quantity: nextQty,
              updatedAt: new Date()
            })
            .where(
              and(
                eq(cartItems.cartId, cartId),
                eq(cartItems.bundleInstanceKey, existing.bundleInstanceKey)
              )
            );
        }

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

        if (body.optionValueIds !== undefined || body.optionQuantities !== undefined) {
          await tx.delete(cartItemOptions).where(eq(cartItemOptions.cartItemId, itemId));
          if (resolvedPairs.length > 0) {
            await tx.insert(cartItemOptions).values(
              resolvedPairs.map((pair) => ({
                cartItemId: itemId,
                optionValueId: pair.optionValueId,
                quantity: pair.quantity
              }))
            );
          }
        }

        await tx.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));
      });

      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch, {
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
      });
      return { cart };
    }
  );

  fastify.delete<{ Params: { itemId: string }; Querystring: { branchId?: string } }>(
    '/api/cart/items/:itemId',
    async (request, reply) => {
      const auth = await authenticateCustomer(request);
      const merchant = await requireActiveMerchant(db, request, reply);
      if (!merchant) return;
      const itemId = parseUuid(request.params.itemId, 'itemId');
      const branch = await resolveVerifiedMerchantBranch(
        db,
        merchant.merchantId,
        request.query?.branchId
      );
      const cartId = await getOrCreateCartId(db, merchant.merchantId, auth.customerId);

      const [existing] = await db
        .select({
          id: cartItems.id,
          bundleInstanceKey: cartItems.bundleInstanceKey
        })
        .from(cartItems)
        .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartId)))
        .limit(1);

      if (!existing) {
        throw notFound('CART_ITEM_NOT_FOUND', 'Cart item not found.');
      }

      if (existing.bundleInstanceKey) {
        await db
          .delete(cartItems)
          .where(
            and(
              eq(cartItems.cartId, cartId),
              eq(cartItems.bundleInstanceKey, existing.bundleInstanceKey)
            )
          );
      } else {
        await db
          .delete(cartItems)
          .where(and(eq(cartItems.id, itemId), eq(cartItems.cartId, cartId)));
      }

      await db.update(carts).set({ updatedAt: new Date() }).where(eq(carts.id, cartId));

      const cart = await buildCartDto(db, merchant.merchantId, auth.customerId, branch, {
        allowSyntheticTaxRules: env.ALLOW_SYNTHETIC_TAX_RULES
      });
      return { cart };
    }
  );
}
