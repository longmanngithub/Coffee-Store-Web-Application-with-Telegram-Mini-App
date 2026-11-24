import type {
  ProductIngredientServingBreakdownDto,
  ServingIngredientStockInput,
  ServingRecipeItemInput,
  StaffProductServingAvailabilityDto
} from './types.js';

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Merges single-select `optionValueIds` (quantity 1 when selected) with explicit
 * multi-quantity `optionQuantities` into one effective multiplier map.
 */
export function buildEffectiveOptionQuantities(
  optionValueIds?: string[],
  optionQuantities?: Record<string, number>
): Record<string, number> {
  const effective: Record<string, number> = {};
  for (const id of optionValueIds ?? []) {
    if (!id) continue;
    effective[id] = Math.max(effective[id] ?? 0, 1);
  }
  for (const [id, qty] of Object.entries(optionQuantities ?? {})) {
    if (!id) continue;
    if (Number.isFinite(qty) && qty > 0) {
      effective[id] = qty;
    } else if (qty <= 0) {
      delete effective[id];
    }
  }
  return effective;
}

/**
 * Calculates how many servings of a product can be made right now at a branch
 * from eligible unreserved lot stock, including active modifier ingredients.
 */
export function calculateProductServingAvailability(params: {
  productId: string;
  productSlug?: string;
  productName: string;
  categoryName?: string;
  recipeItems: ServingRecipeItemInput[];
  ingredientStocks: ServingIngredientStockInput[];
  optionValueIds?: string[];
  optionQuantities?: Record<string, number>;
  hasBranchContext?: boolean;
  maxCapPerLine?: number;
}): StaffProductServingAvailabilityDto {
  const maxCap = params.maxCapPerLine ?? 20;
  const effectiveOpts = buildEffectiveOptionQuantities(
    params.optionValueIds,
    params.optionQuantities
  );

  if (params.recipeItems.length === 0) {
    return {
      productId: params.productId,
      productSlug: params.productSlug,
      productName: params.productName,
      categoryName: params.categoryName,
      servingStatus: 'missing_recipe',
      servingsRemaining: null,
      maxOrderableQuantity: maxCap,
      limitingIngredientCode: null,
      limitingIngredientName: null,
      untrackedIngredientCodes: [],
      untrackedIngredientNames: [],
      statusSummary: 'Missing recipe',
      isEstimateUntilReserved: true,
      ingredientBreakdowns: []
    };
  }

  const byKey = new Map<
    string,
    { ingredientCode: string; ingredientName: string; unit: string; requiredPerServing: number }
  >();
  for (const item of params.recipeItems) {
    let multiplier = 1;
    if (item.optionValueId) {
      const optQty = effectiveOpts[item.optionValueId] ?? 0;
      if (optQty <= 0) {
        continue;
      }
      multiplier = optQty;
    }
    if (item.quantityPerUnit <= 0) continue;
    const key = `${item.ingredientCode}::${item.unit}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.requiredPerServing = round4(
        existing.requiredPerServing + item.quantityPerUnit * multiplier
      );
    } else {
      byKey.set(key, {
        ingredientCode: item.ingredientCode,
        ingredientName: item.ingredientName,
        unit: item.unit,
        requiredPerServing: round4(item.quantityPerUnit * multiplier)
      });
    }
  }

  const reqs = Array.from(byKey.values());
  if (reqs.length === 0) {
    return {
      productId: params.productId,
      productSlug: params.productSlug,
      productName: params.productName,
      categoryName: params.categoryName,
      servingStatus: 'missing_recipe',
      servingsRemaining: null,
      maxOrderableQuantity: maxCap,
      limitingIngredientCode: null,
      limitingIngredientName: null,
      untrackedIngredientCodes: [],
      untrackedIngredientNames: [],
      statusSummary: 'Missing recipe',
      isEstimateUntilReserved: true,
      ingredientBreakdowns: []
    };
  }

  if (params.hasBranchContext === false) {
    return {
      productId: params.productId,
      productSlug: params.productSlug,
      productName: params.productName,
      categoryName: params.categoryName,
      servingStatus: 'branch_not_selected',
      servingsRemaining: null,
      maxOrderableQuantity: maxCap,
      limitingIngredientCode: null,
      limitingIngredientName: null,
      untrackedIngredientCodes: [],
      untrackedIngredientNames: [],
      statusSummary: 'Select branch to calculate servings',
      isEstimateUntilReserved: true,
      ingredientBreakdowns: reqs.map((r) => ({
        ingredientCode: r.ingredientCode,
        ingredientName: r.ingredientName,
        unit: r.unit,
        requiredPerServing: r.requiredPerServing,
        isTracked: false,
        availableQuantity: null,
        possibleServings: null
      }))
    };
  }

  const stockByCode = new Map(params.ingredientStocks.map((s) => [s.ingredientCode, s]));
  const breakdowns: ProductIngredientServingBreakdownDto[] = [];
  const untrackedCodes: string[] = [];
  const untrackedNames: string[] = [];
  let minServings: number | null = null;
  let limitingCode: string | null = null;
  let limitingName: string | null = null;

  for (const req of reqs) {
    const stock = stockByCode.get(req.ingredientCode);
    if (!stock || !stock.isTrackingEnabled) {
      untrackedCodes.push(req.ingredientCode);
      untrackedNames.push(stock?.ingredientName ?? req.ingredientName);
      breakdowns.push({
        ingredientCode: req.ingredientCode,
        ingredientName: stock?.ingredientName ?? req.ingredientName,
        unit: req.unit,
        requiredPerServing: req.requiredPerServing,
        isTracked: false,
        availableQuantity: null,
        possibleServings: null
      });
      continue;
    }

    const rawAvail =
      stock.availableQuantity !== undefined
        ? stock.availableQuantity
        : stock.onHandQuantity - stock.reservedQuantity;
    const availableQty = Math.max(0, round4(rawAvail));
    const possibleServings = Math.max(
      0,
      Math.floor((availableQty + 1e-9) / req.requiredPerServing)
    );
    const displayName = stock.ingredientName || req.ingredientName;

    breakdowns.push({
      ingredientCode: req.ingredientCode,
      ingredientName: displayName,
      unit: req.unit,
      requiredPerServing: req.requiredPerServing,
      isTracked: true,
      availableQuantity: availableQty,
      possibleServings
    });

    if (minServings === null || possibleServings < minServings) {
      minServings = possibleServings;
      limitingCode = req.ingredientCode;
      limitingName = displayName;
    }
  }

  if (minServings !== null && minServings === 0) {
    return {
      productId: params.productId,
      productSlug: params.productSlug,
      productName: params.productName,
      categoryName: params.categoryName,
      servingStatus: 'out_of_stock',
      servingsRemaining: 0,
      maxOrderableQuantity: 0,
      limitingIngredientCode: limitingCode,
      limitingIngredientName: limitingName,
      untrackedIngredientCodes: untrackedCodes,
      untrackedIngredientNames: untrackedNames,
      statusSummary: `0 available, limited by ${limitingName}`,
      isEstimateUntilReserved: true,
      ingredientBreakdowns: breakdowns
    };
  }

  if (untrackedCodes.length > 0) {
    const untrackedLabel = untrackedNames.join(', ');
    const summary =
      minServings !== null && limitingName
        ? `Up to ${minServings} from tracked items (${limitingName}); untracked: ${untrackedLabel}`
        : `Untracked ingredients (${untrackedLabel})`;
    return {
      productId: params.productId,
      productSlug: params.productSlug,
      productName: params.productName,
      categoryName: params.categoryName,
      servingStatus: 'untracked_ingredients',
      servingsRemaining: null,
      maxOrderableQuantity: minServings !== null ? Math.min(maxCap, minServings) : maxCap,
      limitingIngredientCode: limitingCode,
      limitingIngredientName: limitingName,
      untrackedIngredientCodes: untrackedCodes,
      untrackedIngredientNames: untrackedNames,
      statusSummary: summary,
      isEstimateUntilReserved: true,
      ingredientBreakdowns: breakdowns
    };
  }

  const confirmedCount = minServings ?? 0;
  return {
    productId: params.productId,
    productSlug: params.productSlug,
    productName: params.productName,
    categoryName: params.categoryName,
    servingStatus: 'confirmed',
    servingsRemaining: confirmedCount,
    maxOrderableQuantity: Math.max(0, Math.min(maxCap, confirmedCount)),
    limitingIngredientCode: limitingCode,
    limitingIngredientName: limitingName,
    untrackedIngredientCodes: [],
    untrackedIngredientNames: [],
    statusSummary: `${confirmedCount} available, limited by ${limitingName}`,
    isEstimateUntilReserved: true,
    ingredientBreakdowns: breakdowns
  };
}
