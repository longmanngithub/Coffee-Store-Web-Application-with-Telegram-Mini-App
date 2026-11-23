import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  resolveLocalizedField,
  type OptionGroupDto,
  type OptionSelectionType,
  type PickupLocationDto,
  type ProductDetailDto,
  type ProductSummaryDto,
  type PromoBannerDto,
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
} from '../../db/domain1Schema.js';
import {
  categories,
  optionGroups,
  optionValues,
  pickupLocations,
  productOptionGroups,
  products,
  promoBanners,
  storeSettings
} from '../../db/schema.js';
import type { PriceableOptionGroup, PriceableProduct } from '../../lib/pricing.js';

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
      imagePath: row.imagePath,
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
    defaultLocale: row.defaultLocale === 'km' ? 'km' : 'en',
    translationsJson: row.translationsJson ?? null,
    subscriptionStatus: (sub?.status as StoreSettingsDto['subscriptionStatus']) ?? 'active',
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function loadProductSummaries(
  db: AppDb,
  options: {
    merchantId?: string;
    includeArchived?: boolean;
    locale?: SupportedLocale;
    branchId?: string;
    search?: string;
  } = {}
): Promise<ProductSummaryDto[]> {
  const merchantId = options.merchantId ?? KAMPOT_MERCHANT_ID;
  const locale = options.locale ?? 'en';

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

  const overrideMap = new Map<string, { isAvailable: boolean | null; priceOverrideCents: number | null }>();
  if (options.branchId && rows.length > 0) {
    const overrides = await db
      .select()
      .from(branchProductOverrides)
      .where(
        and(
          eq(branchProductOverrides.merchantId, merchantId),
          eq(branchProductOverrides.branchId, options.branchId)
        )
      );
    for (const ov of overrides) {
      overrideMap.set(ov.productId, {
        isAvailable: ov.isAvailable,
        priceOverrideCents: ov.priceOverrideCents
      });
    }
  }

  const mapped = rows.map((r) => {
    const ov = overrideMap.get(r.product.id);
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
      imagePath: r.product.imagePath,
      basePriceCents: ov?.priceOverrideCents ?? r.product.basePriceCents,
      currency: r.product.currency.trim(),
      temperatureMode: r.product.temperatureMode as TemperatureMode,
      isAvailable: ov?.isAvailable ?? r.product.isAvailable,
      isArchived: r.product.isArchived,
      sortOrder: r.product.sortOrder,
      translationsJson: r.product.translationsJson ?? null
    };
  });

  const q = options.search?.trim().toLowerCase();
  if (!q) {
    return mapped;
  }

  return mapped.filter((item, idx) => {
    const raw = rows[idx]!;
    const km =
      item.translationsJson &&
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
      typeof km.name === 'string' ? km.name : '',
      typeof km.description === 'string' ? km.description : ''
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
  }
): Promise<{
  detail: ProductDetailDto;
  priceable: PriceableProduct;
  groups: PriceableOptionGroup[];
} | null> {
  const merchantId = lookup.merchantId ?? KAMPOT_MERCHANT_ID;
  const locale = lookup.locale ?? 'en';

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

  let effectivePrice = row.product.basePriceCents;
  let effectiveAvailable = row.product.isAvailable;

  if (lookup.branchId) {
    const [ov] = await db
      .select()
      .from(branchProductOverrides)
      .where(
        and(
          eq(branchProductOverrides.merchantId, merchantId),
          eq(branchProductOverrides.branchId, lookup.branchId),
          eq(branchProductOverrides.productId, row.product.id)
        )
      )
      .limit(1);
    if (ov) {
      if (ov.priceOverrideCents !== null) effectivePrice = ov.priceOverrideCents;
      if (ov.isAvailable !== null) effectiveAvailable = ov.isAvailable;
    }
  }

  const groupMap = await loadOptionGroupsForProducts(db, [row.product.id], locale);
  const groups = groupMap.get(row.product.id) ?? [];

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
    imagePath: row.product.imagePath,
    basePriceCents: effectivePrice,
    currency: row.product.currency.trim(),
    temperatureMode: row.product.temperatureMode as TemperatureMode,
    isAvailable: effectiveAvailable,
    isArchived: row.product.isArchived,
    sortOrder: row.product.sortOrder,
    translationsJson: row.product.translationsJson ?? null,
    optionGroups: groups
  };

  const priceable: PriceableProduct = {
    id: row.product.id,
    name: row.product.name,
    basePriceCents: effectivePrice,
    temperatureMode: row.product.temperatureMode as TemperatureMode,
    isAvailable: effectiveAvailable,
    isArchived: row.product.isArchived
  };

  return { detail, priceable, groups };
}
