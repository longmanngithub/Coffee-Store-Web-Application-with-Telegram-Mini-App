import { and, eq, inArray, or, isNull } from 'drizzle-orm';
import {
  evaluateProductWindowAvailability,
  type AvailabilityReasonCode,
  type ProductRecipeItemDto
} from '@coffee/shared';
import type { DbOrTx } from '../modules/orders/queries.js';
import {
  branchEquipmentStatus,
  branchIngredientStocks,
  productAvailabilityRestrictions
} from '../db/domain2Schema.js';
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

  if (input.product.isArchived || !input.product.isAvailable) {
    return {
      isAvailable: false,
      reasonCode: 'PRODUCT_UNAVAILABLE',
      unavailableReason: `${input.product.name} is currently unavailable.`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow
    };
  }

  if (input.branch && !input.branch.isOpen) {
    return {
      isAvailable: false,
      reasonCode: 'BRANCH_CLOSED',
      unavailableReason: `${input.branch.name} is currently closed for pickup orders.`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow
    };
  }

  if (input.branchOverrideAvailable === false) {
    return {
      isAvailable: false,
      reasonCode: 'HIDDEN_AT_BRANCH',
      unavailableReason: `${input.product.name} is not offered at ${input.branch?.name ?? 'the selected pickup branch'}.`,
      windowLabel: win.windowLabel,
      outsideWindow: !win.activeNow
    };
  }

  const branchId = input.branch?.id ?? null;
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
      outsideWindow: !win.activeNow
    };
  }

  if (input.enforceWindow !== false && !win.activeNow) {
    return {
      isAvailable: false,
      reasonCode: 'OUTSIDE_WINDOW',
      unavailableReason: win.unavailableReason ?? `${input.product.name} is outside its serving hours.`,
      windowLabel: win.windowLabel,
      outsideWindow: true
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
        return {
          isAvailable: false,
          reasonCode: 'EQUIPMENT_UNAVAILABLE',
          unavailableReason: `${input.product.name} is unavailable while ${status.equipmentName} is offline at ${input.branch?.name ?? 'this branch'}.`,
          windowLabel: win.windowLabel,
          outsideWindow: !win.activeNow
        };
      }
    }
  }

  if (branchId && (input.recipeItems?.length ?? 0) > 0 && (input.ingredientStocks?.length ?? 0) > 0) {
    const reqs = computeRecipeIngredientRequirements(
      input.recipeItems ?? [],
      input.optionQuantities,
      input.quantity ?? 1
    );
    const stockMap = new Map(
      (input.ingredientStocks ?? [])
        .filter((s) => s.branchId === branchId)
        .map((s) => [s.ingredientCode, s])
    );
    for (const req of reqs) {
      const stock = stockMap.get(req.ingredientCode);
      if (stock && stock.isTrackingEnabled) {
        const available = stock.onHandQuantity - stock.reservedQuantity;
        if (available < req.requiredQuantity) {
          return {
            isAvailable: false,
            reasonCode: 'INGREDIENT_OUT_OF_STOCK',
            unavailableReason: `${input.product.name} is unavailable because ${stock.ingredientName} is out of stock at ${input.branch?.name ?? 'this branch'}.`,
            windowLabel: win.windowLabel,
            outsideWindow: !win.activeNow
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
    outsideWindow: !win.activeNow
  };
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
  const [restrictions, equipmentStatuses, ingredientStocks] = await Promise.all([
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
      : Promise.resolve([])
  ]);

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
    equipmentStatuses: equipmentStatuses.map((e) => ({
      branchId: e.branchId,
      equipmentCode: e.equipmentCode,
      equipmentName: e.equipmentName,
      isOperational: e.isOperational,
      note: e.note
    })),
    ingredientStocks: ingredientStocks.map((s) => ({
      branchId: s.branchId,
      ingredientCode: s.ingredientCode,
      ingredientName: s.ingredientName,
      unit: s.unit,
      onHandQuantity: s.onHandQuantity,
      reservedQuantity: s.reservedQuantity,
      isTrackingEnabled: s.isTrackingEnabled
    }))
  };
}
