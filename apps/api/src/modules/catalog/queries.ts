import { asc, eq, inArray } from 'drizzle-orm';
import type {
  OptionGroupDto,
  OptionSelectionType,
  PickupLocationDto,
  ProductDetailDto,
  ProductSummaryDto,
  PromoBannerDto,
  StoreSettingsDto,
  TemperatureMode
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import type { DbOrTx } from '../orders/queries.js';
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

function mapPickupLocationDto(row: typeof pickupLocations.$inferSelect): PickupLocationDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    district: row.district,
    address: row.address,
    pickupInstructions: row.pickupInstructions,
    operatingHoursText: row.operatingHoursText,
    latitude: row.latitude,
    longitude: row.longitude,
    isOpen: row.isOpen,
    isDefault: row.isDefault,
    sortOrder: row.sortOrder
  };
}

export async function loadPickupLocations(db: DbOrTx): Promise<PickupLocationDto[]> {
  const rows = await db
    .select()
    .from(pickupLocations)
    .orderBy(asc(pickupLocations.sortOrder), asc(pickupLocations.name));
  return rows.map(mapPickupLocationDto);
}

export async function loadPromoBanners(db: DbOrTx): Promise<PromoBannerDto[]> {
  const rows = await db
    .select()
    .from(promoBanners)
    .where(eq(promoBanners.isActive, true))
    .orderBy(asc(promoBanners.sortOrder), asc(promoBanners.slug));

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    imagePath: row.imagePath,
    alt: row.alt,
    ctaLabel: row.ctaLabel,
    ctaAriaLabel: row.ctaAriaLabel,
    theme: row.theme as PromoBannerDto['theme'],
    actionType: row.actionType as PromoBannerDto['actionType'],
    actionTarget: row.actionTarget,
    sortOrder: row.sortOrder
  }));
}

export async function loadPickupLocationById(
  db: DbOrTx,
  id: string
): Promise<PickupLocationDto | null> {
  const [row] = await db
    .select()
    .from(pickupLocations)
    .where(eq(pickupLocations.id, id))
    .limit(1);
  return row ? mapPickupLocationDto(row) : null;
}

export async function loadStoreSettings(db: DbOrTx): Promise<StoreSettingsDto> {
  const [row] = await db
    .select()
    .from(storeSettings)
    .where(eq(storeSettings.id, 1))
    .limit(1);

  if (!row) {
    throw new Error('store_settings singleton row is missing. Did you run db:seed?');
  }

  return {
    storeName: row.storeName,
    tagline: row.tagline,
    pickupAddress: row.pickupAddress,
    pickupInstructions: row.pickupInstructions,
    operatingHoursText: row.operatingHoursText,
    isOpen: row.isOpen,
    currency: row.currency.trim(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function loadProductSummaries(
  db: AppDb,
  options: { includeArchived?: boolean } = {}
): Promise<ProductSummaryDto[]> {
  const rows = await db
    .select({
      product: products,
      categorySlug: categories.slug,
      categoryName: categories.name
    })
    .from(products)
    .innerJoin(categories, eq(products.categoryId, categories.id))
    .where(options.includeArchived ? undefined : eq(products.isArchived, false))
    .orderBy(asc(categories.sortOrder), asc(products.sortOrder), asc(products.name));

  return rows.map((r) => ({
    id: r.product.id,
    categoryId: r.product.categoryId,
    categorySlug: r.categorySlug,
    categoryName: r.categoryName,
    slug: r.product.slug,
    name: r.product.name,
    description: r.product.description,
    imagePath: r.product.imagePath,
    basePriceCents: r.product.basePriceCents,
    currency: r.product.currency.trim(),
    temperatureMode: r.product.temperatureMode as TemperatureMode,
    isAvailable: r.product.isAvailable,
    isArchived: r.product.isArchived,
    sortOrder: r.product.sortOrder
  }));
}

export async function loadOptionGroupsForProducts(
  db: DbOrTx,
  productIds: string[]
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
        label: v.label,
        priceDeltaCents: v.priceDeltaCents,
        onlyWhenIced: v.onlyWhenIced,
        isAvailable: v.isAvailable,
        sortOrder: v.sortOrder
      });
      valuesByGroupId.set(v.optionGroupId, list);
    }
  }

  for (const b of bindings) {
    const groups = result.get(b.productId) ?? [];
    groups.push({
      id: b.optionGroupId,
      code: b.code,
      name: b.name,
      selectionType: b.selectionType as OptionSelectionType,
      isRequired: b.isRequired,
      onlyWhenIced: b.onlyWhenIced,
      defaultOptionValueId: b.defaultOptionValueId,
      sortOrder: b.sortOrder,
      values: valuesByGroupId.get(b.optionGroupId) ?? []
    });
    result.set(b.productId, groups);
  }

  return result;
}

export async function loadProductDetailBySlugOrId(
  db: DbOrTx,
  lookup: { slug?: string; id?: string; includeArchived?: boolean }
): Promise<{ detail: ProductDetailDto; priceable: PriceableProduct; groups: PriceableOptionGroup[] } | null> {
  const condition = lookup.id
    ? eq(products.id, lookup.id)
    : eq(products.slug, lookup.slug ?? '');

  const [row] = await db
    .select({
      product: products,
      categorySlug: categories.slug,
      categoryName: categories.name
    })
    .from(products)
    .innerJoin(categories, eq(products.categoryId, categories.id))
    .where(condition)
    .limit(1);

  if (!row || (!lookup.includeArchived && row.product.isArchived)) {
    return null;
  }

  const groupMap = await loadOptionGroupsForProducts(db, [row.product.id]);
  const groups = groupMap.get(row.product.id) ?? [];

  const detail: ProductDetailDto = {
    id: row.product.id,
    categoryId: row.product.categoryId,
    categorySlug: row.categorySlug,
    categoryName: row.categoryName,
    slug: row.product.slug,
    name: row.product.name,
    description: row.product.description,
    imagePath: row.product.imagePath,
    basePriceCents: row.product.basePriceCents,
    currency: row.product.currency.trim(),
    temperatureMode: row.product.temperatureMode as TemperatureMode,
    isAvailable: row.product.isAvailable,
    isArchived: row.product.isArchived,
    sortOrder: row.product.sortOrder,
    optionGroups: groups
  };

  const priceable: PriceableProduct = {
    id: row.product.id,
    name: row.product.name,
    basePriceCents: row.product.basePriceCents,
    temperatureMode: row.product.temperatureMode as TemperatureMode,
    isAvailable: row.product.isAvailable,
    isArchived: row.product.isArchived
  };

  return { detail, priceable, groups };
}
