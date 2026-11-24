import {
  convertUsdCentsToKhrRiel,
  type CheckoutPricingBreakdownDto,
  type CheckoutTaxLineDto,
  type OptionSelectionType,
  type ProductRecipeItemDto,
  type RecipeUnit,
  type SupportedCurrency,
  type TaxTreatment,
  type TemperatureMode
} from '@coffee/shared';
import { badRequest, conflict } from './errors.js';

export interface PriceableProduct {
  id: string;
  name: string;
  basePriceCents: number;
  temperatureMode: TemperatureMode;
  isAvailable: boolean;
  isArchived: boolean;
  outsideAvailabilityWindow?: boolean;
  availabilityWindowReason?: string | null;
}

export interface PriceableOptionValue {
  id: string;
  optionGroupId: string;
  code: string;
  label: string;
  priceDeltaCents: number;
  onlyWhenIced: boolean;
  isAvailable: boolean;
  sortOrder: number;
  maxQuantity?: number;
}

export interface PriceableOptionGroup {
  id: string;
  code: string;
  name: string;
  selectionType: OptionSelectionType;
  isRequired: boolean;
  onlyWhenIced: boolean;
  defaultOptionValueId: string | null;
  sortOrder: number;
  values: PriceableOptionValue[];
}

export interface SelectedOptionSnapshot {
  optionValueId: string;
  optionGroupId: string;
  groupCode: string;
  groupName: string;
  optionCode: string;
  optionLabel: string;
  priceDeltaCents: number;
  unitPriceDeltaCents: number;
  quantity: number;
}

export interface DrinkPricingResult {
  isIced: boolean;
  unitTotalCents: number;
  lineTotalCents: number;
  selectedOptions: SelectedOptionSnapshot[];
}

export function validateAndPriceDrinkSelection(params: {
  product: PriceableProduct;
  assignedGroups: PriceableOptionGroup[];
  selectedOptionValueIds: string[];
  optionQuantities?: Record<string, number>;
  quantity: number;
}): DrinkPricingResult {
  const { product, assignedGroups, selectedOptionValueIds, optionQuantities, quantity } = params;

  if (product.outsideAvailabilityWindow) {
    throw conflict(
      'ITEM_UNAVAILABLE',
      product.availabilityWindowReason ?? `${product.name} is outside its serving hours.`
    );
  }

  if (product.isArchived || !product.isAvailable) {
    throw conflict('ITEM_UNAVAILABLE', `${product.name} is currently unavailable.`);
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    throw badRequest('INVALID_QUANTITY', 'Quantity must be an integer between 1 and 20.');
  }

  const rawCounts = new Map<string, number>();
  for (const optionValueId of selectedOptionValueIds) {
    rawCounts.set(optionValueId, (rawCounts.get(optionValueId) ?? 0) + 1);
  }
  const uniqueSelectedIds = Array.from(rawCounts.keys());
  const valueById = new Map<string, { group: PriceableOptionGroup; value: PriceableOptionValue }>();

  for (const group of assignedGroups) {
    for (const value of group.values) {
      valueById.set(value.id, { group, value });
    }
  }

  const selectedByGroupId = new Map<string, PriceableOptionValue[]>();
  for (const optionValueId of uniqueSelectedIds) {
    const match = valueById.get(optionValueId);
    if (!match) {
      throw badRequest(
        'INVALID_OPTION',
        `Option ${optionValueId} is not valid for ${product.name}.`
      );
    }
    if (!match.value.isAvailable) {
      throw conflict(
        'OPTION_UNAVAILABLE',
        `${match.value.label} is currently unavailable.`
      );
    }
    const existing = selectedByGroupId.get(match.group.id) ?? [];
    existing.push(match.value);
    selectedByGroupId.set(match.group.id, existing);
  }

  // Determine effective drink temperature before validating temperature-gated groups.
  let isIced = false;
  if (product.temperatureMode === 'iced_only') {
    isIced = true;
  } else if (product.temperatureMode === 'hot_only') {
    isIced = false;
  } else {
    const tempGroup = assignedGroups.find((g) => g.code === 'temperature');
    const tempSelections = tempGroup ? (selectedByGroupId.get(tempGroup.id) ?? []) : [];
    if (tempSelections.length !== 1) {
      throw badRequest(
        'TEMPERATURE_REQUIRED',
        `Please select Hot or Iced for ${product.name}.`
      );
    }
    const chosenTemp = tempSelections[0]!;
    if (chosenTemp.code !== 'hot' && chosenTemp.code !== 'iced') {
      throw badRequest('INVALID_OPTION', 'Invalid temperature selection.');
    }
    isIced = chosenTemp.code === 'iced';
  }

  const sortedGroups = [...assignedGroups].sort((a, b) => a.sortOrder - b.sortOrder);
  const resolvedSelections: SelectedOptionSnapshot[] = [];

  for (const group of sortedGroups) {
    const selections = [...(selectedByGroupId.get(group.id) ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder
    );

    if (group.onlyWhenIced && !isIced) {
      if (selections.length > 0) {
        throw badRequest(
          'INVALID_OPTION_FOR_TEMPERATURE',
          `${group.name} only applies to iced drinks.`
        );
      }
      continue;
    }

    if (group.selectionType === 'single' && selections.length > 1) {
      throw badRequest(
        'MULTIPLE_OPTIONS_NOT_ALLOWED',
        `Only one option may be selected for ${group.name}.`
      );
    }

    if (group.isRequired && selections.length === 0) {
      throw badRequest(
        'REQUIRED_OPTION_MISSING',
        `Please choose an option for ${group.name}.`
      );
    }

    for (const val of selections) {
      if (val.onlyWhenIced && !isIced) {
        throw badRequest(
          'INVALID_OPTION_FOR_TEMPERATURE',
          `${val.label} is only available for iced drinks.`
        );
      }

      const explicitQty = optionQuantities?.[val.id];
      const requestedQty =
        explicitQty !== undefined ? explicitQty : (rawCounts.get(val.id) ?? 1);
      const maxQty =
        group.selectionType === 'single' ? 1 : Math.max(1, val.maxQuantity ?? 1);
      if (!Number.isInteger(requestedQty) || requestedQty < 1 || requestedQty > maxQty) {
        throw badRequest(
          'OPTION_MAX_QUANTITY_EXCEEDED',
          `Maximum quantity for ${val.label} is ${maxQty}.`
        );
      }

      resolvedSelections.push({
        optionValueId: val.id,
        optionGroupId: group.id,
        groupCode: group.code,
        groupName: group.name,
        optionCode: val.code,
        optionLabel: requestedQty > 1 ? `${requestedQty}× ${val.label}` : val.label,
        priceDeltaCents: val.priceDeltaCents * requestedQty,
        unitPriceDeltaCents: val.priceDeltaCents,
        quantity: requestedQty
      });
    }
  }

  const optionsTotalCents = resolvedSelections.reduce(
    (sum, item) => sum + item.priceDeltaCents,
    0
  );
  const unitTotalCents = product.basePriceCents + optionsTotalCents;
  const lineTotalCents = unitTotalCents * quantity;

  return {
    isIced,
    unitTotalCents,
    lineTotalCents,
    selectedOptions: resolvedSelections
  };
}

export interface ComputedRecipeRequirement {
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit;
  requiredQuantity: number;
}

/**
 * Computes aggregated BOM ingredient requirements for a customized cup multiplied
 * by drink quantity (base recipe items plus active modifier recipe items).
 */
export function computeRecipeIngredientRequirements(
  recipeItems: ProductRecipeItemDto[],
  optionQuantities: Record<string, number> = {},
  cupQuantity = 1
): ComputedRecipeRequirement[] {
  if (recipeItems.length === 0 || cupQuantity <= 0) {
    return [];
  }

  const byKey = new Map<string, ComputedRecipeRequirement>();
  for (const item of recipeItems) {
    let multiplier = cupQuantity;
    if (item.optionValueId) {
      const optQty = optionQuantities[item.optionValueId] ?? 0;
      if (optQty <= 0) {
        continue;
      }
      multiplier = optQty * cupQuantity;
    }

    const key = `${item.ingredientCode}::${item.unit}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.requiredQuantity += item.quantityPerUnit * multiplier;
    } else {
      byKey.set(key, {
        ingredientCode: item.ingredientCode,
        ingredientName: item.ingredientName,
        unit: item.unit,
        requiredQuantity: item.quantityPerUnit * multiplier
      });
    }
  }

  return Array.from(byKey.values());
}

export interface ScheduledPriceCandidate {
  productId: string;
  branchId: string | null;
  priceCents: number;
  label: string;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
}

/**
 * Resolves effective product base price in precedence order:
 * 1) Active branch-specific scheduled price window
 * 2) Active merchant-wide scheduled price window
 * 3) Static branch price override
 * 4) Base catalog price
 */
export function resolveEffectiveProductBasePrice(params: {
  productId: string;
  productBasePriceCents: number;
  branchId?: string | null;
  branchOverridePriceCents?: number | null;
  scheduledPrices?: ScheduledPriceCandidate[];
  now?: Date;
}): {
  effectiveBasePriceCents: number;
  scheduledPriceCents: number | null;
  activePriceLabel: string | null;
} {
  const nowMs = (params.now ?? new Date()).getTime();
  const activeSchedules = (params.scheduledPrices ?? []).filter(
    (s) =>
      s.productId === params.productId &&
      s.isActive &&
      s.startsAt.getTime() <= nowMs &&
      s.endsAt.getTime() >= nowMs
  );

  const branchSchedule = params.branchId
    ? activeSchedules.find((s) => s.branchId === params.branchId)
    : undefined;
  const globalSchedule = activeSchedules.find((s) => s.branchId === null);
  const chosen = branchSchedule ?? globalSchedule ?? null;

  if (chosen) {
    return {
      effectiveBasePriceCents: chosen.priceCents,
      scheduledPriceCents: chosen.priceCents,
      activePriceLabel: chosen.label
    };
  }

  return {
    effectiveBasePriceCents: params.branchOverridePriceCents ?? params.productBasePriceCents,
    scheduledPriceCents: null,
    activePriceLabel: null
  };
}

export interface BundleComponentAllocationInput {
  rawBaseUnitPriceCents: number;
  surchargeCents: number;
  modifierTotalCents: number;
  quantity: number;
}

export interface BundleComponentAllocationResult {
  allocatedBaseUnitCents: number;
  allocatedUnitPriceCents: number;
  allocatedDiscountCents: number;
}

/**
 * Allocates a fixed or configurable bundle base price (plus substitution surcharges)
 * proportionally across components, assigning any integer cent remainder cleanly.
 */
export function allocateBundleComponentPrices(params: {
  bundlePriceCents: number;
  components: BundleComponentAllocationInput[];
}): BundleComponentAllocationResult[] {
  const { bundlePriceCents, components } = params;
  if (components.length === 0) {
    return [];
  }

  const totalSurcharges = components.reduce((s, c) => s + Math.max(0, c.surchargeCents), 0);
  const targetBasePoolCents = Math.max(0, bundlePriceCents + totalSurcharges);
  const weights = components.map((c) => Math.max(1, c.rawBaseUnitPriceCents));
  const totalWeight = weights.reduce((s, w) => s + w, 0);

  let allocatedSum = 0;
  return components.map((c, idx) => {
    const isLast = idx === components.length - 1;
    const allocatedBaseUnitCents = isLast
      ? Math.max(0, targetBasePoolCents - allocatedSum)
      : Math.floor((targetBasePoolCents * weights[idx]!) / totalWeight);
    allocatedSum += allocatedBaseUnitCents;

    return {
      allocatedBaseUnitCents,
      allocatedUnitPriceCents: allocatedBaseUnitCents + Math.max(0, c.modifierTotalCents),
      allocatedDiscountCents: Math.max(0, c.rawBaseUnitPriceCents - allocatedBaseUnitCents)
    };
  });
}

export interface TaxCategoryRuleInput {
  code: string;
  name: string;
  rateBps: number;
  treatment: TaxTreatment;
  isSyntheticStaging: boolean;
  isActive: boolean;
}

export interface CheckoutBreakdownItemInput {
  lineTotalCents: number;
  taxCategoryCode?: string | null;
  bundleSavingsCents?: number;
}

/**
 * Single authoritative checkout breakdown calculator shared by `/api/cart` preview
 * and `/api/orders` order snapshot creation. Uses explicit rates only.
 */
export function calculateCheckoutBreakdown(params: {
  currency?: string;
  checkoutCurrency?: SupportedCurrency;
  items: CheckoutBreakdownItemInput[];
  taxCategories?: TaxCategoryRuleInput[];
  defaultTaxCategoryCode?: string | null;
  serviceChargeBps?: number;
  serviceChargeLabel?: string;
  allowTips?: boolean;
  tipCents?: number;
  manualDiscountCents?: number;
  deliveryFeeCents?: number;
  adjustmentCode?: string | null;
  exchangeRateKhrPerUsd?: number;
  khrRoundingStep?: number;
  allowSyntheticTaxRules?: boolean;
  throwOnBlockedSyntheticTax?: boolean;
}): CheckoutPricingBreakdownDto {
  const currency = params.currency?.trim() || 'USD';
  const allowSyntheticTaxRules = params.allowSyntheticTaxRules ?? true;
  const checkoutCurrency: SupportedCurrency = params.checkoutCurrency === 'KHR' ? 'KHR' : 'USD';
  const itemsSubtotalCents = params.items.reduce((sum, item) => sum + item.lineTotalCents, 0);
  const bundleSavingsCents = params.items.reduce(
    (sum, item) => sum + Math.max(0, item.bundleSavingsCents ?? 0),
    0
  );
  const requestedDiscount = Math.max(0, Math.round(params.manualDiscountCents ?? 0));
  const manualDiscountCents = Math.min(itemsSubtotalCents, requestedDiscount);
  const netItemsCents = Math.max(0, itemsSubtotalCents - manualDiscountCents);

  const serviceChargeBps = Math.max(0, Math.round(params.serviceChargeBps ?? 0));
  const serviceChargeLabel = params.serviceChargeLabel?.trim() || 'Service Charge';
  const serviceChargeCents =
    serviceChargeBps > 0 ? Math.round((netItemsCents * serviceChargeBps) / 10000) : 0;

  const discountRatio =
    itemsSubtotalCents > 0 ? netItemsCents / itemsSubtotalCents : 1;

  const activeTaxes = (params.taxCategories ?? []).filter((t) => t.isActive && t.rateBps >= 0);
  const taxByCode = new Map(activeTaxes.map((t) => [t.code, t]));

  const taxableByCode = new Map<string, number>();
  for (const item of params.items) {
    const code = item.taxCategoryCode || params.defaultTaxCategoryCode || null;
    if (!code || !taxByCode.has(code)) {
      continue;
    }
    const discountedItemCents = Math.round(item.lineTotalCents * discountRatio);
    taxableByCode.set(code, (taxableByCode.get(code) ?? 0) + discountedItemCents);
  }

  const taxLines: CheckoutTaxLineDto[] = [];
  const blockedSyntheticRuleCodes: string[] = [];
  let exclusiveTaxCents = 0;
  let inclusiveTaxCents = 0;

  for (const [code, taxableCents] of taxableByCode.entries()) {
    const rule = taxByCode.get(code)!;
    if (rule.isSyntheticStaging && !allowSyntheticTaxRules) {
      blockedSyntheticRuleCodes.push(rule.code);
      continue;
    }
    if (rule.rateBps <= 0 || taxableCents <= 0) {
      if (rule.rateBps === 0) {
        taxLines.push({
          code: rule.code,
          name: rule.name,
          rateBps: 0,
          treatment: rule.treatment,
          isSyntheticStaging: rule.isSyntheticStaging,
          taxableCents,
          taxCents: 0
        });
      }
      continue;
    }

    const taxCents =
      rule.treatment === 'inclusive'
        ? Math.max(0, Math.round(taxableCents - (taxableCents * 10000) / (10000 + rule.rateBps)))
        : Math.max(0, Math.round((taxableCents * rule.rateBps) / 10000));

    if (rule.treatment === 'inclusive') {
      inclusiveTaxCents += taxCents;
    } else {
      exclusiveTaxCents += taxCents;
    }

    taxLines.push({
      code: rule.code,
      name: rule.name,
      rateBps: rule.rateBps,
      treatment: rule.treatment,
      isSyntheticStaging: rule.isSyntheticStaging,
      taxableCents,
      taxCents
    });
  }

  if (params.throwOnBlockedSyntheticTax && blockedSyntheticRuleCodes.length > 0) {
    throw conflict(
      'SYNTHETIC_TAX_RULE_BLOCKED',
      `Live checkout cannot apply synthetic staging tax rule(s): ${blockedSyntheticRuleCodes.join(', ')}. Deactivate synthetic tax rules or enable ALLOW_SYNTHETIC_TAX_RULES for staging.`,
      { blockedRuleCodes: blockedSyntheticRuleCodes }
    );
  }

  const tipCents =
    params.allowTips === false ? 0 : Math.max(0, Math.round(params.tipCents ?? 0));
  const deliveryFeeCents = Math.max(0, Math.round(params.deliveryFeeCents ?? 0));
  const totalCents =
    netItemsCents + serviceChargeCents + exclusiveTaxCents + tipCents + deliveryFeeCents;
  const exchangeRateKhrPerUsd = params.exchangeRateKhrPerUsd ?? 4100;
  const khrRoundingStep = params.khrRoundingStep ?? 100;
  const checkoutTotalMinor =
    checkoutCurrency === 'KHR'
      ? convertUsdCentsToKhrRiel(totalCents, exchangeRateKhrPerUsd, khrRoundingStep)
      : totalCents;

  return {
    currency,
    checkoutCurrency,
    itemsSubtotalCents,
    bundleSavingsCents,
    manualDiscountCents,
    adjustmentCode: manualDiscountCents > 0 ? (params.adjustmentCode ?? null) : null,
    netItemsCents,
    serviceChargeBps,
    serviceChargeLabel,
    serviceChargeCents,
    exclusiveTaxCents,
    inclusiveTaxCents,
    taxLines,
    tipCents,
    deliveryFeeCents,
    totalCents,
    exchangeRateKhrPerUsd,
    khrRoundingStep,
    checkoutTotalMinor
  };
}
