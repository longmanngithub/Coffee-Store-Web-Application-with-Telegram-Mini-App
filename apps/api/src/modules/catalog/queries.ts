import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  resolveLocalizedField,
  type AllergenClaimStatus,
  type OptionGroupDto,
  type OptionSelectionType,
  type PickupLocationDto,
  type ProductDetailDto,
  type ProductRecipeItemDto,
  type ProductSummaryDto,
  type PromoBannerDto,
  type RecipeRuleType,
  type RecipeUnit,
  type StoreSettingsDto,
  type SupportedCurrency,
  type SupportedLocale,
  type TemperatureMode
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import type { DbOrTx } from '../orders/queries.js';
import { KAMPOT_MERCHANT_ID, merchants } from '../../db/merchantsSchema.js';
import {
  branchProductOverrides,
  merchantExchangeRates,
  merchantSubscriptions
} from '../../db/platformTenancySchema.js';
import {
  merchantPricingPolicies,
  pricingAdjustmentApprovals,
  scheduledPriceChanges,
  taxCategories
} from '../../db/catalogRecipesSchema.js';
import {
  categories,
  optionGroups,
  optionValues,
  pickupLocations,
  productOptionGroups,
  productRecipeItems,
  products,
  promoBanners,
  storeSettings
} from '../../db/schema.js';
import {
  computeOptionGroupServingLimits,
  evaluateUnifiedProductAvailability,
  loadBranchAvailabilityContext,
  type UnifiedAvailabilityResult,
  type UnifiedEquipmentInput,
  type UnifiedIngredientStockInput,
  type UnifiedRestrictionInput
} from '../../lib/availability.js';
import {
  resolveEffectiveProductBasePrice,
  type PriceableOptionGroup,
  type PriceableProduct,
  type ScheduledPriceCandidate,
  type TaxCategoryRuleInput
} from '../../lib/pricing.js';
import { toCacheableImageUrl } from '../../lib/storage.js';
import {
  loadActiveMerchantDiscountRules,
  resolveBestProductDiscount
} from './discountEngine.js';

function mapPickupLocationDto(
  row: typeof pickupLocations.$inferSelect,
  locale: SupportedLocale = 'en'
): PickupLocationDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    slug: row.slug,
    name: resolveLocalizedField(row.name, row.translationsJson, locale, 'name'),
    district: resolveLocalizedField(row.district, row.translationsJson, locale, 'district'),
    address: resolveLocalizedField(row.address, row.translationsJson, locale, 'address'),
    pickupInstructions: resolveLocalizedField(
      row.pickupInstructions,
      row.translationsJson,
      locale,
      'pickupInstructions'
    ),
    operatingHoursText: row.operatingHoursText,
    latitude: row.latitude,
    longitude: row.longitude,
    isOpen: row.isOpen,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder,
    translationsJson: row.translationsJson ?? null
  };
}

export async function loadPickupLocations(
  db: DbOrTx,
  merchantId = KAMPOT_MERCHANT_ID,
  locale: SupportedLocale = 'en'
): Promise<PickupLocationDto[]> {
  const rows = await db
    .select()
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, merchantId))
    .orderBy(asc(pickupLocations.sortOrder), asc(pickupLocations.name));
  return rows.map((row) => mapPickupLocationDto(row, locale));
}

export async function loadPromoBanners(
  db: DbOrTx,
  merchantId = KAMPOT_MERCHANT_ID,
  locale: SupportedLocale = 'en'
): Promise<PromoBannerDto[]> {
  const rows = await db
    .select()
    .from(promoBanners)
    .where(and(eq(promoBanners.merchantId, merchantId), eq(promoBanners.isActive, true)))
    .orderBy(asc(promoBanners.sortOrder), asc(promoBanners.slug));

  const now = new Date();
  return rows
    .filter((row) => (!row.startsAt || row.startsAt <= now) && (!row.endsAt || row.endsAt >= now))
    .map((row) => ({
      id: row.id,
      merchantId: row.merchantId,
      slug: row.slug,
      imagePath: toCacheableImageUrl(row.imagePath, 'banner', row.id, row.updatedAt),
      alt: resolveLocalizedField(row.alt, row.translationsJson, locale, 'alt'),
      subtitle: row.subtitle
        ? resolveLocalizedField(row.subtitle, row.translationsJson, locale, 'subtitle')
        : null,
      ctaLabel: resolveLocalizedField(row.ctaLabel, row.translationsJson, locale, 'ctaLabel'),
      ctaAriaLabel: resolveLocalizedField(
        row.ctaAriaLabel,
        row.translationsJson,
        locale,
        'ctaAriaLabel'
      ),
      theme: row.theme as PromoBannerDto['theme'],
      actionType: row.actionType as PromoBannerDto['actionType'],
      actionTarget: row.actionTarget,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      startsAt: row.startsAt ? row.startsAt.toISOString() : null,
      endsAt: row.endsAt ? row.endsAt.toISOString() : null,
      translationsJson: row.translationsJson ?? null
    }));
}

export async function loadPickupLocationById(
  db: DbOrTx,
  id: string,
  merchantId = KAMPOT_MERCHANT_ID,
  locale: SupportedLocale = 'en'
): Promise<PickupLocationDto | null> {
  const [row] = await db
    .select()
    .from(pickupLocations)
    .where(and(eq(pickupLocations.id, id), eq(pickupLocations.merchantId, merchantId)))
    .limit(1);
  return row ? mapPickupLocationDto(row, locale) : null;
}

export async function loadLatestMerchantExchangeRate(
  db: DbOrTx,
  merchantId = KAMPOT_MERCHANT_ID
): Promise<{ rate: number; roundingStep: number }> {
  const [row] = await db
    .select({
      rate: merchantExchangeRates.rate,
      roundingStep: merchantExchangeRates.roundingStep
    })
    .from(merchantExchangeRates)
    .where(eq(merchantExchangeRates.merchantId, merchantId))
    .orderBy(desc(merchantExchangeRates.effectiveAt), desc(merchantExchangeRates.createdAt))
    .limit(1);
  return row ?? { rate: 4100, roundingStep: 100 };
}

export async function loadStoreSettings(
  db: DbOrTx,
  merchantId = KAMPOT_MERCHANT_ID,
  locale: SupportedLocale = 'en'
): Promise<StoreSettingsDto> {
  const [row] = await db
    .select()
    .from(storeSettings)
    .where(eq(storeSettings.merchantId, merchantId))
    .limit(1);

  if (!row) {
    throw new Error(`store_settings row is missing for merchant ${merchantId}.`);
  }

  const [[merchant], [sub], rateInfo] = await Promise.all([
    db.select().from(merchants).where(eq(merchants.id, merchantId)).limit(1),
    db
      .select({ status: merchantSubscriptions.status })
      .from(merchantSubscriptions)
      .where(eq(merchantSubscriptions.merchantId, merchantId))
      .orderBy(desc(merchantSubscriptions.effectiveFrom), desc(merchantSubscriptions.createdAt))
      .limit(1),
    loadLatestMerchantExchangeRate(db, merchantId)
  ]);

  const checkoutCurrencies = Array.isArray(row.checkoutCurrencies)
    ? (row.checkoutCurrencies.filter((c) => c === 'USD' || c === 'KHR') as SupportedCurrency[])
    : (['USD', 'KHR'] as SupportedCurrency[]);

  return {
    merchantId,
    merchantSlug: merchant?.slug ?? 'kampot-coffee',
    storeName: resolveLocalizedField(row.storeName, row.translationsJson, locale, 'storeName'),
    tagline: resolveLocalizedField(row.tagline, row.translationsJson, locale, 'tagline'),
    pickupAddress: resolveLocalizedField(
      row.pickupAddress,
      row.translationsJson,
      locale,
      'pickupAddress'
    ),
    pickupInstructions: resolveLocalizedField(
      row.pickupInstructions,
      row.translationsJson,
      locale,
      'pickupInstructions'
    ),
    operatingHoursText: row.operatingHoursText,
    isOpen: row.isOpen,
    currency: row.currency.trim(),
    baseCurrency: row.baseCurrency.trim() === 'KHR' ? 'KHR' : 'USD',
    checkoutCurrencies: checkoutCurrencies.length > 0 ? checkoutCurrencies : ['USD', 'KHR'],
    exchangeRateKhrPerUsd: rateInfo.rate,
    khrRoundingStep: rateInfo.roundingStep,
    defaultLocale: row.defaultLocale === 'kh' ? 'kh' : 'en',
    translationsJson: row.translationsJson ?? null,
    subscriptionStatus: (sub?.status as StoreSettingsDto['subscriptionStatus']) ?? 'active',
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function loadRecipeItemsForProducts(
  db: DbOrTx,
  productIds: string[]
): Promise<Map<string, ProductRecipeItemDto[]>> {
  const map = new Map<string, ProductRecipeItemDto[]>();
  if (productIds.length === 0) {
    return map;
  }

  const rows = await db
    .select()
    .from(productRecipeItems)
    .where(inArray(productRecipeItems.productId, productIds))
    .orderBy(asc(productRecipeItems.sortOrder), asc(productRecipeItems.ingredientName));

  for (const row of rows) {
    const list = map.get(row.productId) ?? [];
    list.push({
      id: row.id,
      productId: row.productId,
      optionValueId: row.optionValueId,
      ingredientCode: row.ingredientCode,
      ingredientName: row.ingredientName,
      unit: row.unit as RecipeUnit,
      quantityPerUnit: row.quantityPerUnit,
      ruleType: (row.ruleType as RecipeRuleType) ?? 'add',
      ingredientSlot: row.ingredientSlot ?? null,
      scaleFactor: row.scaleFactor ?? null,
      sortOrder: row.sortOrder
    });
    map.set(row.productId, list);
  }

  return map;
}

export async function loadScheduledPriceChangesForProducts(
  db: DbOrTx,
  merchantId: string,
  productIds: string[]
): Promise<Map<string, ScheduledPriceCandidate[]>> {
  const map = new Map<string, ScheduledPriceCandidate[]>();
  if (productIds.length === 0) {
    return map;
  }

  const rows = await db
    .select()
    .from(scheduledPriceChanges)
    .where(
      and(
        eq(scheduledPriceChanges.merchantId, merchantId),
        inArray(scheduledPriceChanges.productId, productIds),
        eq(scheduledPriceChanges.isActive, true)
      )
    );

  for (const row of rows) {
    const list = map.get(row.productId) ?? [];
    list.push({
      productId: row.productId,
      branchId: row.branchId,
      priceCents: row.priceCents,
      label: row.label,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      isActive: row.isActive
    });
    map.set(row.productId, list);
  }
  return map;
}

export async function loadMerchantPricingContext(
  db: DbOrTx,
  merchantId: string
): Promise<{
  policy: {
    merchantId: string;
    defaultTaxCategoryCode: string | null;
    serviceChargeBps: number;
    serviceChargeLabel: string;
    allowTips: boolean;
    maxDiscountBpsWithoutApproval: number;
    updatedAt: string;
  };
  taxCategories: TaxCategoryRuleInput[];
  taxCategoryRows: Array<typeof taxCategories.$inferSelect>;
  exchangeRate: { rate: number; roundingStep: number };
}> {
  const [[policyRow], taxRows, exchangeRate] = await Promise.all([
    db
      .select()
      .from(merchantPricingPolicies)
      .where(eq(merchantPricingPolicies.merchantId, merchantId))
      .limit(1),
    db
      .select()
      .from(taxCategories)
      .where(eq(taxCategories.merchantId, merchantId))
      .orderBy(asc(taxCategories.code)),
    loadLatestMerchantExchangeRate(db, merchantId)
  ]);

  const policy = policyRow
    ? {
        merchantId: policyRow.merchantId,
        defaultTaxCategoryCode: policyRow.defaultTaxCategoryCode,
        serviceChargeBps: policyRow.serviceChargeBps,
        serviceChargeLabel: policyRow.serviceChargeLabel,
        allowTips: policyRow.allowTips,
        maxDiscountBpsWithoutApproval: policyRow.maxDiscountBpsWithoutApproval,
        updatedAt: policyRow.updatedAt.toISOString()
      }
    : {
        merchantId,
        defaultTaxCategoryCode: null,
        serviceChargeBps: 0,
        serviceChargeLabel: 'Service Charge',
        allowTips: true,
        maxDiscountBpsWithoutApproval: 1000,
        updatedAt: new Date(0).toISOString()
      };

  return {
    policy,
    taxCategories: taxRows.map((t) => ({
      code: t.code,
      name: t.name,
      rateBps: t.rateBps,
      treatment: t.treatment as TaxCategoryRuleInput['treatment'],
      isSyntheticStaging: t.isSyntheticStaging,
      isActive: t.isActive
    })),
    taxCategoryRows: taxRows,
    exchangeRate
  };
}

export async function loadApprovedPricingAdjustment(
  db: DbOrTx,
  merchantId: string,
  code: string
): Promise<typeof pricingAdjustmentApprovals.$inferSelect | null> {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  const [row] = await db
    .select()
    .from(pricingAdjustmentApprovals)
    .where(
      and(
        eq(pricingAdjustmentApprovals.merchantId, merchantId),
        eq(pricingAdjustmentApprovals.code, normalized)
      )
    )
    .limit(1);
  if (!row || row.consumedOrderId || row.expiresAt.getTime() < Date.now()) {
    return null;
  }
  return row;
}

export async function loadProductSummaries(
  db: AppDb,
  options: {
    merchantId?: string;
    includeArchived?: boolean;
    locale?: SupportedLocale;
    branchId?: string;
    hideBranchUnavailable?: boolean;
    enforceAvailabilityWindow?: boolean;
    includeStaffServingDetails?: boolean;
    now?: Date;
    search?: string;
  } = {}
): Promise<ProductSummaryDto[]> {
  const merchantId = options.merchantId ?? KAMPOT_MERCHANT_ID;
  const locale = options.locale ?? 'en';
  const now = options.now ?? new Date();

  const whereCond = options.includeArchived
    ? eq(products.merchantId, merchantId)
    : and(eq(products.merchantId, merchantId), eq(products.isArchived, false));

  const rows = await db
    .select({
      product: products,
      categorySlug: categories.slug,
      categoryName: categories.name,
      categoryTranslations: categories.translationsJson
    })
    .from(products)
    .innerJoin(categories, eq(products.categoryId, categories.id))
    .where(whereCond)
    .orderBy(asc(categories.sortOrder), asc(products.sortOrder), asc(products.name));

  const productIds = rows.map((r) => r.product.id);
  const [branch, overrideRows, scheduledMap, recipeMap, availCtx, activeDiscountRules] = await Promise.all([
    options.branchId ? loadPickupLocationById(db, options.branchId, merchantId, locale) : null,
    options.branchId && rows.length > 0
      ? db
          .select()
          .from(branchProductOverrides)
          .where(
            and(
              eq(branchProductOverrides.merchantId, merchantId),
              eq(branchProductOverrides.branchId, options.branchId)
            )
          )
      : Promise.resolve([]),
    loadScheduledPriceChangesForProducts(db, merchantId, productIds),
    loadRecipeItemsForProducts(db, productIds),
    loadBranchAvailabilityContext(db, merchantId, productIds, options.branchId),
    loadActiveMerchantDiscountRules(db, merchantId)
  ]);

  const overrideMap = new Map<string, { isAvailable: boolean | null; priceOverrideCents: number | null }>();
  for (const ov of overrideRows) {
    overrideMap.set(ov.productId, {
      isAvailable: ov.isAvailable,
      priceOverrideCents: ov.priceOverrideCents
    });
  }

  const filteredRows =
    options.branchId && options.hideBranchUnavailable !== false
      ? rows.filter((r) => overrideMap.get(r.product.id)?.isAvailable !== false)
      : rows;

  const mapped: ProductSummaryDto[] = filteredRows.map((r) => {
    const ov = overrideMap.get(r.product.id);
    const priced = resolveEffectiveProductBasePrice({
      productId: r.product.id,
      productBasePriceCents: r.product.basePriceCents,
      branchId: options.branchId ?? null,
      branchOverridePriceCents: ov?.priceOverrideCents ?? null,
      scheduledPrices: scheduledMap.get(r.product.id) ?? [],
      now
    });

    const enforceWindow = options.enforceAvailabilityWindow !== false;
    const avail = evaluateUnifiedProductAvailability({
      product: {
        id: r.product.id,
        name: r.product.name,
        isAvailable: r.product.isAvailable,
        isArchived: r.product.isArchived,
        availableFromTime: r.product.availableFromTime,
        availableUntilTime: r.product.availableUntilTime,
        startsAt: r.product.startsAt,
        endsAt: r.product.endsAt,
        requiredEquipmentCodes: r.product.requiredEquipmentCodesJson ?? []
      },
      branch: branch ? { id: branch.id, name: branch.name, isOpen: branch.isOpen } : null,
      branchOverrideAvailable: ov?.isAvailable ?? null,
      restrictions: availCtx.restrictionsByProductId.get(r.product.id) ?? [],
      equipmentStatuses: availCtx.equipmentStatuses,
      ingredientStocks: availCtx.ingredientStocks,
      recipeItems: recipeMap.get(r.product.id) ?? [],
      enforceWindow,
      now
    });

    return {
      id: r.product.id,
      merchantId: r.product.merchantId,
      categoryId: r.product.categoryId,
      categorySlug: r.categorySlug,
      categoryName: resolveLocalizedField(
        r.categoryName,
        r.categoryTranslations,
        locale,
        'name'
      ),
      slug: r.product.slug,
      name: resolveLocalizedField(r.product.name, r.product.translationsJson, locale, 'name'),
      description: resolveLocalizedField(
        r.product.description,
        r.product.translationsJson,
        locale,
        'description'
      ),
      imagePath: toCacheableImageUrl(r.product.imagePath, 'product', r.product.id, r.product.updatedAt),
      basePriceCents: priced.effectiveBasePriceCents,
      scheduledPriceCents: priced.scheduledPriceCents,
      activePriceLabel: priced.activePriceLabel,
      ...resolveBestProductDiscount({
        productId: r.product.id,
        categoryId: r.product.categoryId,
        basePriceCents: priced.effectiveBasePriceCents,
        branchId: options.branchId ?? null,
        discounts: activeDiscountRules,
        now
      }),
      currency: r.product.currency.trim(),
      temperatureMode: r.product.temperatureMode as TemperatureMode,
      isAvailable: avail.isAvailable,
      isArchived: r.product.isArchived,
      sortOrder: r.product.sortOrder,
      allergens: r.product.allergensJson ?? [],
      dietaryTags: r.product.dietaryTagsJson ?? [],
      allergenClaimStatus:
        (r.product.allergenClaimStatus as AllergenClaimStatus) ?? 'unreviewed',
      requiredEquipmentCodes: r.product.requiredEquipmentCodesJson ?? [],
      taxCategoryCode: r.product.taxCategoryCode ?? null,
      availabilityReasonCode: avail.reasonCode,
      unavailableReason: avail.unavailableReason,
      availableFromTime: r.product.availableFromTime ?? null,
      availableUntilTime: r.product.availableUntilTime ?? null,
      startsAt: r.product.startsAt ? r.product.startsAt.toISOString() : null,
      endsAt: r.product.endsAt ? r.product.endsAt.toISOString() : null,
      outsideAvailabilityWindow: avail.outsideWindow,
      availabilityWindowLabel: avail.windowLabel,
      servingsRemaining: avail.servings.servingsRemaining,
      maxOrderableQuantity: avail.isAvailable ? avail.servings.maxOrderableQuantity : 0,
      servingStatus: avail.servings.servingStatus,
      ...(options.includeStaffServingDetails ? { servingAvailability: avail.servings } : {}),
      translationsJson: r.product.translationsJson ?? null
    };
  });

  const q = options.search?.trim().toLowerCase();
  if (!q) {
    return mapped;
  }

  return mapped.filter((item, idx) => {
    const raw = filteredRows[idx]!;
    const kh =
      item.translationsJson &&
      typeof item.translationsJson.kh === 'object' &&
      item.translationsJson.kh !== null
        ? (item.translationsJson.kh as Record<string, unknown>)
        : item.translationsJson &&
            typeof item.translationsJson.km === 'object' &&
            item.translationsJson.km !== null
          ? (item.translationsJson.km as Record<string, unknown>)
          : {};
    const haystack = [
      item.name,
      item.description,
      item.categoryName,
      raw.product.name,
      raw.product.description,
      typeof kh.name === 'string' ? kh.name : '',
      typeof kh.description === 'string' ? kh.description : ''
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export async function loadOptionGroupsForProducts(
  db: DbOrTx,
  productIds: string[],
  locale: SupportedLocale = 'en'
): Promise<Map<string, OptionGroupDto[]>> {
  const result = new Map<string, OptionGroupDto[]>();
  if (productIds.length === 0) {
    return result;
  }

  const bindings = await db
    .select({
      productId: productOptionGroups.productId,
      optionGroupId: optionGroups.id,
      code: optionGroups.code,
      name: optionGroups.name,
      translationsJson: optionGroups.translationsJson,
      selectionType: optionGroups.selectionType,
      isRequired: productOptionGroups.isRequired,
      onlyWhenIced: optionGroups.onlyWhenIced,
      defaultOptionValueId: productOptionGroups.defaultOptionValueId,
      sortOrder: productOptionGroups.sortOrder
    })
    .from(productOptionGroups)
    .innerJoin(optionGroups, eq(productOptionGroups.optionGroupId, optionGroups.id))
    .where(inArray(productOptionGroups.productId, productIds))
    .orderBy(asc(productOptionGroups.sortOrder), asc(optionGroups.sortOrder));

  const groupIds = Array.from(new Set(bindings.map((b) => b.optionGroupId)));
  const valuesByGroupId = new Map<string, OptionGroupDto['values']>();

  if (groupIds.length > 0) {
    const valRows = await db
      .select()
      .from(optionValues)
      .where(inArray(optionValues.optionGroupId, groupIds))
      .orderBy(asc(optionValues.sortOrder), asc(optionValues.label));

    for (const v of valRows) {
      const list = valuesByGroupId.get(v.optionGroupId) ?? [];
      list.push({
        id: v.id,
        optionGroupId: v.optionGroupId,
        code: v.code,
        label: resolveLocalizedField(v.label, v.translationsJson, locale, 'label'),
        priceDeltaCents: v.priceDeltaCents,
        onlyWhenIced: v.onlyWhenIced,
        isAvailable: v.isAvailable,
        sortOrder: v.sortOrder,
        maxQuantity: v.maxQuantity,
        allergens: v.allergensJson ?? [],
        dietaryTags: v.dietaryTagsJson ?? [],
        allergenClaimStatus: (v.allergenClaimStatus as AllergenClaimStatus) ?? 'unreviewed',
        translationsJson: v.translationsJson ?? null
      });
      valuesByGroupId.set(v.optionGroupId, list);
    }
  }

  for (const b of bindings) {
    const groups = result.get(b.productId) ?? [];
    groups.push({
      id: b.optionGroupId,
      code: b.code,
      name: resolveLocalizedField(b.name, b.translationsJson, locale, 'name'),
      selectionType: b.selectionType as OptionSelectionType,
      isRequired: b.isRequired,
      onlyWhenIced: b.onlyWhenIced,
      defaultOptionValueId: b.defaultOptionValueId,
      sortOrder: b.sortOrder,
      values: valuesByGroupId.get(b.optionGroupId) ?? [],
      translationsJson: b.translationsJson ?? null
    });
    result.set(b.productId, groups);
  }

  return result;
}

export async function loadProductDetailBySlugOrId(
  db: DbOrTx,
  lookup: {
    merchantId?: string;
    slug?: string;
    id?: string;
    includeArchived?: boolean;
    locale?: SupportedLocale;
    branchId?: string;
    optionValueIds?: string[];
    optionQuantities?: Record<string, number>;
    enforceAvailabilityWindow?: boolean;
    now?: Date;
  }
): Promise<{
  detail: ProductDetailDto;
  priceable: PriceableProduct;
  groups: PriceableOptionGroup[];
  hiddenAtBranch: boolean;
  recipeItems: ProductRecipeItemDto[];
  availability: UnifiedAvailabilityResult;
  branch: PickupLocationDto | null;
  branchOverrideAvailable: boolean | null;
  restrictions: UnifiedRestrictionInput[];
  equipmentStatuses: UnifiedEquipmentInput[];
  ingredientStocks: UnifiedIngredientStockInput[];
  taxCategoryCode: string | null;
} | null> {
  const merchantId = lookup.merchantId ?? KAMPOT_MERCHANT_ID;
  const locale = lookup.locale ?? 'en';
  const now = lookup.now ?? new Date();

  const identityCond = lookup.id
    ? eq(products.id, lookup.id)
    : eq(products.slug, lookup.slug ?? '');
  const condition = and(eq(products.merchantId, merchantId), identityCond);

  const [row] = await db
    .select({
      product: products,
      categorySlug: categories.slug,
      categoryName: categories.name,
      categoryTranslations: categories.translationsJson
    })
    .from(products)
    .innerJoin(categories, eq(products.categoryId, categories.id))
    .where(condition)
    .limit(1);

  if (!row || (!lookup.includeArchived && row.product.isArchived)) {
    return null;
  }

  const [branch, overrideRows, scheduledMap, groupMap, recipeMap, availCtx, activeDiscountRules] =
    await Promise.all([
      lookup.branchId ? loadPickupLocationById(db, lookup.branchId, merchantId, locale) : null,
      lookup.branchId
        ? db
            .select()
            .from(branchProductOverrides)
            .where(
              and(
                eq(branchProductOverrides.merchantId, merchantId),
                eq(branchProductOverrides.branchId, lookup.branchId),
                eq(branchProductOverrides.productId, row.product.id)
              )
            )
            .limit(1)
        : Promise.resolve([]),
      loadScheduledPriceChangesForProducts(db, merchantId, [row.product.id]),
      loadOptionGroupsForProducts(db, [row.product.id], locale),
      loadRecipeItemsForProducts(db, [row.product.id]),
      loadBranchAvailabilityContext(db, merchantId, [row.product.id], lookup.branchId),
      loadActiveMerchantDiscountRules(db, merchantId)
    ]);

  const ov = overrideRows[0];
  const hiddenAtBranch = Boolean(ov && ov.isAvailable === false);
  const priced = resolveEffectiveProductBasePrice({
    productId: row.product.id,
    productBasePriceCents: row.product.basePriceCents,
    branchId: lookup.branchId ?? null,
    branchOverridePriceCents: ov?.priceOverrideCents ?? null,
    scheduledPrices: scheduledMap.get(row.product.id) ?? [],
    now
  });

  const groups = computeOptionGroupServingLimits({
    optionGroups: groupMap.get(row.product.id) ?? [],
    recipeItems: recipeMap.get(row.product.id) ?? [],
    ingredientStocks: availCtx.ingredientStocks,
    branchId: branch?.id,
    selectedOptionValueIds: lookup.optionValueIds,
    optionQuantities: lookup.optionQuantities
  });
  const recipeItems = recipeMap.get(row.product.id) ?? [];
  const restrictions = availCtx.restrictionsByProductId.get(row.product.id) ?? [];

  const enforceWindow = lookup.enforceAvailabilityWindow !== false;
  const availability = evaluateUnifiedProductAvailability({
    product: {
      id: row.product.id,
      name: row.product.name,
      isAvailable: row.product.isAvailable,
      isArchived: row.product.isArchived,
      availableFromTime: row.product.availableFromTime,
      availableUntilTime: row.product.availableUntilTime,
      startsAt: row.product.startsAt,
      endsAt: row.product.endsAt,
      requiredEquipmentCodes: row.product.requiredEquipmentCodesJson ?? []
    },
    branch: branch ? { id: branch.id, name: branch.name, isOpen: branch.isOpen } : null,
    branchOverrideAvailable: ov?.isAvailable ?? null,
    restrictions,
    equipmentStatuses: availCtx.equipmentStatuses,
    ingredientStocks: availCtx.ingredientStocks,
    recipeItems,
    optionValueIds: lookup.optionValueIds,
    optionQuantities: lookup.optionQuantities,
    enforceWindow,
    now
  });

  const detail: ProductDetailDto = {
    id: row.product.id,
    merchantId: row.product.merchantId,
    categoryId: row.product.categoryId,
    categorySlug: row.categorySlug,
    categoryName: resolveLocalizedField(
      row.categoryName,
      row.categoryTranslations,
      locale,
      'name'
    ),
    slug: row.product.slug,
    name: resolveLocalizedField(row.product.name, row.product.translationsJson, locale, 'name'),
    description: resolveLocalizedField(
      row.product.description,
      row.product.translationsJson,
      locale,
      'description'
    ),
    imagePath: toCacheableImageUrl(row.product.imagePath, 'product', row.product.id, row.product.updatedAt),
    basePriceCents: priced.effectiveBasePriceCents,
    scheduledPriceCents: priced.scheduledPriceCents,
    activePriceLabel: priced.activePriceLabel,
    ...resolveBestProductDiscount({
      productId: row.product.id,
      categoryId: row.product.categoryId,
      basePriceCents: priced.effectiveBasePriceCents,
      branchId: branch?.id ?? null,
      discounts: activeDiscountRules,
      now
    }),
    currency: row.product.currency.trim(),
    temperatureMode: row.product.temperatureMode as TemperatureMode,
    isAvailable: availability.isAvailable,
    ...(hiddenAtBranch ? { hiddenAtBranch: true } : {}),
    isArchived: row.product.isArchived,
    sortOrder: row.product.sortOrder,
    allergens: row.product.allergensJson ?? [],
    dietaryTags: row.product.dietaryTagsJson ?? [],
    allergenClaimStatus:
      (row.product.allergenClaimStatus as AllergenClaimStatus) ?? 'unreviewed',
    requiredEquipmentCodes: row.product.requiredEquipmentCodesJson ?? [],
    taxCategoryCode: row.product.taxCategoryCode ?? null,
    availabilityReasonCode: availability.reasonCode,
    unavailableReason: availability.unavailableReason,
    availableFromTime: row.product.availableFromTime ?? null,
    availableUntilTime: row.product.availableUntilTime ?? null,
    startsAt: row.product.startsAt ? row.product.startsAt.toISOString() : null,
    endsAt: row.product.endsAt ? row.product.endsAt.toISOString() : null,
    outsideAvailabilityWindow: availability.outsideWindow,
    availabilityWindowLabel: availability.windowLabel,
    servingsRemaining: availability.servings.servingsRemaining,
    maxOrderableQuantity: availability.isAvailable ? availability.servings.maxOrderableQuantity : 0,
    servingStatus: availability.servings.servingStatus,
    translationsJson: row.product.translationsJson ?? null,
    optionGroups: groups,
    recipeItems
  };

  const priceable: PriceableProduct = {
    id: row.product.id,
    name: row.product.name,
    basePriceCents: priced.effectiveBasePriceCents,
    temperatureMode: row.product.temperatureMode as TemperatureMode,
    isAvailable: availability.isAvailable,
    isArchived: row.product.isArchived,
    outsideAvailabilityWindow: enforceWindow ? availability.outsideWindow : false,
    availabilityWindowReason: availability.unavailableReason
  };

  return {
    detail,
    priceable,
    groups,
    hiddenAtBranch,
    recipeItems,
    availability,
    branch,
    branchOverrideAvailable: ov?.isAvailable ?? null,
    restrictions,
    equipmentStatuses: availCtx.equipmentStatuses,
    ingredientStocks: availCtx.ingredientStocks,
    taxCategoryCode: row.product.taxCategoryCode ?? null
  };
}
