import { and, eq, inArray, or, isNull } from 'drizzle-orm';
import {
  buildEffectiveOptionQuantities,
  calculateProductServingAvailability,
  evaluateEquipmentReadinessState,
  evaluateProductWindowAvailability,
  type AvailabilityReasonCode,
  type OptionGroupDto,
  type ProductRecipeItemDto,
  type StaffProductServingAvailabilityDto
} from '@coffee/shared';
import type { DbOrTx } from '../modules/orders/queries.js';
import {
  branchEquipmentStatus,
  branchIngredientStocks,
  productAvailabilityRestrictions
} from '../db/catalogRecipesSchema.js';
import {
  inventoryItems,
  inventoryLocations,
  inventoryLots,
  merchantInventoryPolicies
} from '../db/inventoryProcurementSchema.js';
import { computeRecipeIngredientRequirements } from './pricing.js';

export interface UnifiedRestrictionInput {
  productId: string;
  branchId: string | null;
  reasonCode: string;
  note: string | null;
  untilAt: Date | null;
  isActive: boolean;
}

export interface UnifiedEquipmentInput {
  branchId: string;
  equipmentCode: string;
  equipmentName: string;
  isOperational: boolean;
  note: string | null;
  readinessSource?: string;
  manualOverrideActive?: boolean;
  isStale?: boolean;
}

export interface UnifiedIngredientStockInput {
  branchId: string;
  ingredientCode: string;
  ingredientName: string;
  unit: string;
  onHandQuantity: number;
  reservedQuantity: number;
  isTrackingEnabled: boolean;
}

export interface UnifiedAvailabilityInput {
  product: {
    id: string;
    name: string;
    isAvailable: boolean;
    isArchived: boolean;
    availableFromTime?: string | null;
    availableUntilTime?: string | null;
    startsAt?: Date | string | null;
    endsAt?: Date | string | null;
    requiredEquipmentCodes?: string[];
  };
  branch?: { id: string; name: string; isOpen: boolean } | null;
  branchOverrideAvailable?: boolean | null;
  restrictions?: UnifiedRestrictionInput[];
  equipmentStatuses?: UnifiedEquipmentInput[];
  ingredientStocks?: UnifiedIngredientStockInput[];
  recipeItems?: ProductRecipeItemDto[];
  optionValueIds?: string[];
  optionQuantities?: Record<string, number>;
  quantity?: number;
  enforceWindow?: boolean;
  now?: Date;
}

export interface UnifiedAvailabilityResult {
  isAvailable: boolean;
  reasonCode: AvailabilityReasonCode | null;
  unavailableReason: string | null;
  windowLabel: string | null;
  outsideWindow: boolean;
  servings: StaffProductServingAvailabilityDto;
}

/**
 * Single authoritative Domain 2 Module 5 product availability evaluator used by
 * storefront menus, product detail pages, bundles, carts, favorites, and checkout.
 */
export function evaluateUnifiedProductAvailability(
  input: UnifiedAvailabilityInput
): UnifiedAvailabilityResult {
  const now = input.now ?? new Date();
  const win = evaluateProductWindowAvailability(
    {
      availableFromTime: input.product.availableFromTime,
      availableUntilTime: input.product.availableUntilTime,
      startsAt: input.product.startsAt,
      endsAt: input.product.endsAt
    },
    now
  );

  const branchId = input.branch?.id ?? null;
  const effectiveOptionQuantities = buildEffectiveOptionQuantities(
    input.optionValueIds,
    input.optionQuantities
  );
  const branchScopedStocks = branchId
    ? (input.ingredientStocks ?? []).filter((s) => s.branchId === branchId)
    : [];
  const servings = calculateProductServingAvailability({
    productId: input.product.id,
    productName: input.product.name,
    recipeItems: input.recipeItems ?? [],
    ingredientStocks: branchScopedStocks,
    optionQuantities: effectiveOptionQuantities,
    hasBranchContext: Boolean(branchId)
  });

  if (input.product.isArchived || !input.product.isAvailable) {
    return {
      isAvailable: false,
      reasonCode: 'PRODUCT_UNAVAILABLE',
      unavailableReason: `${input.product.name} is currently unavailable.`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow,
      servings
    };
  }

  if (input.branch && !input.branch.isOpen) {
    return {
      isAvailable: false,
      reasonCode: 'BRANCH_CLOSED',
      unavailableReason: `${input.branch.name} is currently closed for pickup orders.`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow,
      servings
    };
  }

  if (input.branchOverrideAvailable === false) {
    return {
      isAvailable: false,
      reasonCode: 'HIDDEN_AT_BRANCH',
      unavailableReason: `${input.product.name} is not offered at ${input.branch?.name ?? 'the selected pickup branch'}.`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow,
      servings
    };
  }

  const activeRestriction = (input.restrictions ?? []).find(
    (r) =>
      r.productId === input.product.id &&
      r.isActive &&
      (r.branchId === null || r.branchId === branchId) &&
      (!r.untilAt || r.untilAt.getTime() > now.getTime())
  );
  if (activeRestriction) {
    return {
      isAvailable: false,
      reasonCode: 'MANUAL_RESTRICTION',
      unavailableReason:
        activeRestriction.note?.trim() ||
        `${input.product.name} is temporarily restricted (${activeRestriction.reasonCode}).`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow,
      servings
    };
  }

  if (input.enforceWindow !== false && !win.activeNow) {
    return {
      isAvailable: false,
      reasonCode: 'OUTSIDE_WINDOW',
      unavailableReason: win.unavailableReason ?? `${input.product.name} is outside its serving hours.`,
      windowLabel: win.windowLabel,
      outsideWindow: true,
      servings
    };
  }

  if (branchId && (input.product.requiredEquipmentCodes?.length ?? 0) > 0) {
    const eqMap = new Map(
      (input.equipmentStatuses ?? [])
        .filter((e) => e.branchId === branchId)
        .map((e) => [e.equipmentCode, e])
    );
    for (const code of input.product.requiredEquipmentCodes ?? []) {
      const status = eqMap.get(code);
      if (status && !status.isOperational) {
        const reasonDetail = status.isStale
          ? `telemetry is stale for ${status.equipmentName} at ${input.branch?.name ?? 'this branch'}`
          : `${status.equipmentName} is offline at ${input.branch?.name ?? 'this branch'}`;
        return {
          isAvailable: false,
          reasonCode: 'EQUIPMENT_UNAVAILABLE',
          unavailableReason: `${input.product.name} is unavailable because ${reasonDetail}.`,
          windowLabel: win.windowLabel,
          outsideWindow: !win.activeNow,
          servings
        };
      }
    }
  }

  if (branchId && (input.recipeItems?.length ?? 0) > 0 && branchScopedStocks.length > 0) {
    const reqs = computeRecipeIngredientRequirements(
      input.recipeItems ?? [],
      effectiveOptionQuantities,
      input.quantity ?? 1
    );
    const stockMap = new Map(branchScopedStocks.map((s) => [s.ingredientCode, s]));
    for (const req of reqs) {
      const stock = stockMap.get(req.ingredientCode);
      if (stock && stock.isTrackingEnabled) {
        const available = Math.max(0, stock.onHandQuantity - stock.reservedQuantity);
        if (available + 1e-9 < req.requiredQuantity) {
          const remainingCount = servings.servingsRemaining;
          const customerReason =
            remainingCount !== null && remainingCount > 0 && (input.quantity ?? 1) > remainingCount
              ? `Only ${remainingCount} serving${remainingCount === 1 ? '' : 's'} of ${input.product.name} can be prepared right now at ${input.branch?.name ?? 'this branch'}.`
              : `${input.product.name} is currently out of stock at ${input.branch?.name ?? 'this branch'}.`;
          return {
            isAvailable: false,
            reasonCode: 'INGREDIENT_OUT_OF_STOCK',
            unavailableReason: customerReason,
            windowLabel: win.windowLabel,
            outsideWindow: !win.activeNow,
            servings
          };
        }
      }
    }
  }

  return {
    isAvailable: true,
    reasonCode: null,
    unavailableReason: null,
    windowLabel: win.windowLabel,
    outsideWindow: !win.activeNow,
    servings
  };
}

/**
 * Computes per-option available quantity bounds (`maxAvailableQuantity`) from branch stock
 * without exposing raw ingredient amounts to customer payloads.
 */
export function computeOptionGroupServingLimits(params: {
  optionGroups: OptionGroupDto[];
  recipeItems: ProductRecipeItemDto[];
  ingredientStocks: UnifiedIngredientStockInput[];
  branchId?: string | null;
  selectedOptionValueIds?: string[];
  optionQuantities?: Record<string, number>;
}): OptionGroupDto[] {
  if (!params.branchId || params.recipeItems.length === 0 || params.ingredientStocks.length === 0) {
    return params.optionGroups;
  }

  const branchStocks = params.ingredientStocks.filter((s) => s.branchId === params.branchId);
  if (branchStocks.length === 0) {
    return params.optionGroups;
  }

  const effectiveSelected = buildEffectiveOptionQuantities(
    params.selectedOptionValueIds,
    params.optionQuantities
  );
  const stockByCode = new Map(branchStocks.map((s) => [s.ingredientCode, s]));
  const baseReqs = computeRecipeIngredientRequirements(
    params.recipeItems.filter((r) => !r.optionValueId),
    {},
    1
  );

  // Remaining tracked stock after subtracting 1 cup's base recipe and currently selected other modifiers
  const itemsByOptionId = new Map<string, ProductRecipeItemDto[]>();
  for (const r of params.recipeItems) {
    if (!r.optionValueId) continue;
    const list = itemsByOptionId.get(r.optionValueId) ?? [];
    list.push(r);
    itemsByOptionId.set(r.optionValueId, list);
  }

  return params.optionGroups.map((group) => ({
    ...group,
    values: group.values.map((val) => {
      const modRecipes = itemsByOptionId.get(val.id);
      if (!modRecipes || modRecipes.length === 0) {
        return val;
      }

      const otherOpts = { ...effectiveSelected };
      delete otherOpts[val.id];
      const otherReqs = computeRecipeIngredientRequirements(
        params.recipeItems.filter((r) => r.optionValueId !== null),
        otherOpts,
        1
      );

      const usedByBaseAndOther = new Map<string, number>();
      for (const req of [...baseReqs, ...otherReqs]) {
        usedByBaseAndOther.set(
          req.ingredientCode,
          (usedByBaseAndOther.get(req.ingredientCode) ?? 0) + req.requiredQuantity
        );
      }

      let maxForOption = group.selectionType === 'single' ? 1 : Math.max(1, val.maxQuantity ?? 1);
      for (const mr of modRecipes) {
        if (mr.quantityPerUnit <= 0) continue;
        const stock = stockByCode.get(mr.ingredientCode);
        if (!stock || !stock.isTrackingEnabled) continue;
        const avail = Math.max(0, stock.onHandQuantity - stock.reservedQuantity);
        const alreadyNeeded = usedByBaseAndOther.get(mr.ingredientCode) ?? 0;
        const headroom = Math.max(0, avail - alreadyNeeded);
        const possibleAddUnits = Math.max(0, Math.floor((headroom + 1e-9) / mr.quantityPerUnit));
        maxForOption = Math.min(maxForOption, possibleAddUnits);
      }

      return {
        ...val,
        isAvailable: val.isAvailable && maxForOption > 0,
        maxAvailableQuantity: maxForOption
      };
    })
  }));
}

export async function loadBranchAvailabilityContext(
  db: DbOrTx,
  merchantId: string,
  productIds: string[],
  branchId?: string
): Promise<{
  restrictionsByProductId: Map<string, UnifiedRestrictionInput[]>;
  equipmentStatuses: UnifiedEquipmentInput[];
  ingredientStocks: UnifiedIngredientStockInput[];
}> {
  const now = new Date();
  const [restrictions, equipmentStatuses, ingredientStocks, policyRows, branchLocRows] =
    await Promise.all([
      productIds.length > 0
        ? db
            .select()
            .from(productAvailabilityRestrictions)
            .where(
              and(
                eq(productAvailabilityRestrictions.merchantId, merchantId),
                inArray(productAvailabilityRestrictions.productId, productIds),
                eq(productAvailabilityRestrictions.isActive, true),
                branchId
                  ? or(
                      isNull(productAvailabilityRestrictions.branchId),
                      eq(productAvailabilityRestrictions.branchId, branchId)
                    )
                  : isNull(productAvailabilityRestrictions.branchId)
              )
            )
        : Promise.resolve([]),
      branchId
        ? db
            .select()
            .from(branchEquipmentStatus)
            .where(
              and(
                eq(branchEquipmentStatus.merchantId, merchantId),
                eq(branchEquipmentStatus.branchId, branchId)
              )
            )
        : Promise.resolve([]),
      branchId
        ? db
            .select()
            .from(branchIngredientStocks)
            .where(
              and(
                eq(branchIngredientStocks.merchantId, merchantId),
                eq(branchIngredientStocks.branchId, branchId)
              )
            )
        : Promise.resolve([]),
      branchId
        ? db
            .select()
            .from(merchantInventoryPolicies)
            .where(eq(merchantInventoryPolicies.merchantId, merchantId))
            .limit(1)
        : Promise.resolve([]),
      branchId
        ? db
            .select({ id: inventoryLocations.id })
            .from(inventoryLocations)
            .where(eq(inventoryLocations.branchId, branchId))
            .limit(1)
        : Promise.resolve([])
    ]);

  const [branchLots, merchantItemRows] =
    branchId && branchLocRows[0]
      ? await Promise.all([
          db
            .select()
            .from(inventoryLots)
            .where(
              and(
                eq(inventoryLots.merchantId, merchantId),
                eq(inventoryLots.locationId, branchLocRows[0].id)
              )
            ),
          db
            .select({
              itemCode: inventoryItems.itemCode,
              name: inventoryItems.name,
              baseUnit: inventoryItems.baseUnit
            })
            .from(inventoryItems)
            .where(eq(inventoryItems.merchantId, merchantId))
        ])
      : [[], []];

  const liveLotAggByCode = new Map<string, { onHand: number; reserved: number; count: number }>();
  for (const lot of branchLots) {
    const cur = liveLotAggByCode.get(lot.itemCode) ?? { onHand: 0, reserved: 0, count: 0 };
    cur.count += 1;
    const isExpired = lot.expiresAt !== null && lot.expiresAt.getTime() <= now.getTime();
    if (lot.status === 'available' && !isExpired) {
      const lotOnHand = Math.max(0, lot.quantityOnHand);
      const lotReserved = Math.min(lotOnHand, Math.max(0, lot.quantityReserved));
      cur.onHand += lotOnHand;
      cur.reserved += lotReserved;
    }
    liveLotAggByCode.set(lot.itemCode, cur);
  }

  const itemMetaByCode = new Map(merchantItemRows.map((i) => [i.itemCode, i]));
  const mergedStocks: UnifiedIngredientStockInput[] = ingredientStocks.map((s) => {
    const liveAgg = liveLotAggByCode.get(s.ingredientCode);
    const onHand = liveAgg && liveAgg.count > 0 ? Math.round(liveAgg.onHand * 10000) / 10000 : s.onHandQuantity;
    const reserved = liveAgg && liveAgg.count > 0 ? Math.round(liveAgg.reserved * 10000) / 10000 : s.reservedQuantity;
    return {
      branchId: s.branchId,
      ingredientCode: s.ingredientCode,
      ingredientName: s.ingredientName,
      unit: s.unit,
      onHandQuantity: onHand,
      reservedQuantity: reserved,
      isTrackingEnabled: s.isTrackingEnabled
    };
  });

  if (branchId) {
    const seenCodes = new Set(mergedStocks.map((s) => s.ingredientCode));
    for (const [itemCode, agg] of liveLotAggByCode.entries()) {
      if (seenCodes.has(itemCode)) continue;
      const meta = itemMetaByCode.get(itemCode);
      mergedStocks.push({
        branchId,
        ingredientCode: itemCode,
        ingredientName: meta?.name ?? itemCode,
        unit: meta?.baseUnit ?? 'g',
        onHandQuantity: Math.round(agg.onHand * 10000) / 10000,
        reservedQuantity: Math.round(agg.reserved * 10000) / 10000,
        isTrackingEnabled: true
      });
    }
  }

  const failClosedOnStale = policyRows[0]?.failClosedOnStaleTelemetry ?? true;
  const defaultStaleSec = policyRows[0]?.defaultTelemetryStaleSeconds ?? 300;

  const restrictionsByProductId = new Map<string, UnifiedRestrictionInput[]>();
  for (const r of restrictions) {
    const list = restrictionsByProductId.get(r.productId) ?? [];
    list.push({
      productId: r.productId,
      branchId: r.branchId,
      reasonCode: r.reasonCode,
      note: r.note,
      untilAt: r.untilAt,
      isActive: r.isActive
    });
    restrictionsByProductId.set(r.productId, list);
  }

  return {
    restrictionsByProductId,
    equipmentStatuses: equipmentStatuses.map((e) => {
      const staleSec = e.staleAfterSeconds ?? defaultStaleSec;
      const readiness = evaluateEquipmentReadinessState({
        maintenanceRestrictionActive: e.maintenanceRestrictionActive,
        maintenanceRestrictionReason: e.maintenanceRestrictionReason,
        manualOverrideActive: e.manualOverrideActive,
        manualOverrideOperational: e.manualOverrideOperational,
        isOperational: e.isOperational,
        operationalStatus: e.operationalStatus,
        readinessSource: e.readinessSource,
        lastTelemetryStatus: e.lastTelemetryStatus,
        lastTelemetryAt: e.lastTelemetryAt,
        staleAfterSeconds: staleSec,
        failClosedOnStaleTelemetry: failClosedOnStale,
        now
      });
      return {
        branchId: e.branchId,
        equipmentCode: e.equipmentCode,
        equipmentName: e.equipmentName,
        isOperational: readiness.effectiveOperational,
        note: readiness.restrictionNotice ?? e.note,
        readinessSource: readiness.effectiveSource,
        manualOverrideActive: e.manualOverrideActive,
        isStale: readiness.isStale
      };
    }),
    ingredientStocks: mergedStocks
  };
}
