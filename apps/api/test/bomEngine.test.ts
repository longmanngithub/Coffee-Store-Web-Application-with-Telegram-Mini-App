import { describe, expect, it } from 'vitest';
import { calculateProductServingAvailability, type ServingRecipeItemInput } from '@coffee/shared';
import { resolveLineItemIngredients } from '../src/modules/inventory/bomEngine.js';

const LATTE_BOM: ServingRecipeItemInput[] = [
  {
    optionValueId: null,
    ingredientCode: 'espresso_beans',
    ingredientName: 'Kampot Espresso Beans',
    unit: 'g',
    quantityPerUnit: 18
  },
  {
    optionValueId: null,
    ingredientCode: 'whole_milk',
    ingredientName: 'Fresh Whole Milk',
    unit: 'ml',
    quantityPerUnit: 180,
    ingredientSlot: 'milk'
  },
  {
    optionValueId: null,
    ingredientCode: 'palm_sugar_syrup',
    ingredientName: 'Kampot Palm Sugar Syrup',
    unit: 'ml',
    quantityPerUnit: 20,
    ingredientSlot: 'sweetener'
  },
  {
    optionValueId: 'temp_hot',
    ingredientCode: 'filtered_ice_cubes',
    ingredientName: 'Filtered Ice Cubes',
    unit: 'g',
    quantityPerUnit: 0,
    ruleType: 'omit',
    ingredientSlot: 'ice'
  },
  {
    optionValueId: 'temp_iced',
    ingredientCode: 'filtered_ice_cubes',
    ingredientName: 'Filtered Ice Cubes',
    unit: 'g',
    quantityPerUnit: 130,
    ruleType: 'add',
    ingredientSlot: 'ice'
  },
  {
    optionValueId: 'milk_oat',
    ingredientCode: 'oat_milk',
    ingredientName: 'Barista Oat Milk',
    unit: 'ml',
    quantityPerUnit: 0,
    ruleType: 'replace',
    ingredientSlot: 'milk'
  },
  {
    optionValueId: 'milk_none',
    ingredientCode: 'whole_milk',
    ingredientName: 'Fresh Whole Milk',
    unit: 'ml',
    quantityPerUnit: 0,
    ruleType: 'omit',
    ingredientSlot: 'milk'
  },
  {
    optionValueId: 'size_large',
    ingredientCode: 'all_ingredients',
    ingredientName: 'All Cup Ingredients',
    unit: 'g',
    quantityPerUnit: 0,
    ruleType: 'scale_group',
    ingredientSlot: 'all',
    scaleFactor: 1.33
  },
  {
    optionValueId: 'ice_less',
    ingredientCode: 'filtered_ice_cubes',
    ingredientName: 'Filtered Ice Cubes',
    unit: 'g',
    quantityPerUnit: 0,
    ruleType: 'scale_group',
    ingredientSlot: 'ice',
    scaleFactor: 0.5
  },
  {
    optionValueId: 'sweet_50',
    ingredientCode: 'palm_sugar_syrup',
    ingredientName: 'Kampot Palm Sugar Syrup',
    unit: 'ml',
    quantityPerUnit: 0,
    ruleType: 'scale_group',
    ingredientSlot: 'sweetener',
    scaleFactor: 0.5
  },
  {
    optionValueId: 'sweet_0',
    ingredientCode: 'palm_sugar_syrup',
    ingredientName: 'Kampot Palm Sugar Syrup',
    unit: 'ml',
    quantityPerUnit: 0,
    ruleType: 'omit',
    ingredientSlot: 'sweetener'
  },
  {
    optionValueId: 'addon_extra_shot',
    ingredientCode: 'espresso_beans',
    ingredientName: 'Kampot Espresso Beans',
    unit: 'g',
    quantityPerUnit: 9,
    ruleType: 'add'
  }
];

describe('Modifier-Aware BoM Engine', () => {
  it('swaps base milk cleanly without double-counting whole milk when Oat Milk is selected', () => {
    const reqs = resolveLineItemIngredients(LATTE_BOM, { temp_hot: 1, milk_oat: 1 }, 2);
    const byCode = new Map(reqs.map((r) => [r.ingredientCode, r.requiredQuantity]));

    expect(byCode.get('whole_milk')).toBeUndefined();
    expect(byCode.get('oat_milk')).toBe(360);
    expect(byCode.get('espresso_beans')).toBe(36);
    expect(byCode.get('filtered_ice_cubes')).toBeUndefined();
  });

  it('scales base ingredients by cup size, scales ice separately, omits sweetener at 0%, and adds extra shots', () => {
    const reqs = resolveLineItemIngredients(
      LATTE_BOM,
      {
        temp_iced: 1,
        milk_oat: 1,
        size_large: 1,
        ice_less: 1,
        sweet_0: 1,
        addon_extra_shot: 2
      },
      1
    );
    const byCode = new Map(reqs.map((r) => [r.ingredientCode, r.requiredQuantity]));

    // 18 * 1.33 = 23.94, plus 2 * 9 = 18 => 41.94g espresso beans
    expect(byCode.get('espresso_beans')).toBe(41.94);
    // 180 * 1.33 = 239.4ml oat milk
    expect(byCode.get('oat_milk')).toBe(239.4);
    // 0% sweetener omitted
    expect(byCode.get('palm_sugar_syrup')).toBeUndefined();
    // Iced (130g) scaled by Large (1.33x) = 172.9, then Less Ice (0.5x) = 86.45g
    expect(byCode.get('filtered_ice_cubes')).toBe(86.45);
  });

  it('updates makeable servings based on customer-selected milk substitute stock', () => {
    const stocks = [
      { ingredientCode: 'espresso_beans', ingredientName: 'Beans', unit: 'g', onHandQuantity: 1800, reservedQuantity: 0, isTrackingEnabled: true },
      { ingredientCode: 'whole_milk', ingredientName: 'Whole Milk', unit: 'ml', onHandQuantity: 5000, reservedQuantity: 0, isTrackingEnabled: true },
      { ingredientCode: 'oat_milk', ingredientName: 'Oat Milk', unit: 'ml', onHandQuantity: 360, reservedQuantity: 0, isTrackingEnabled: true },
      { ingredientCode: 'palm_sugar_syrup', ingredientName: 'Palm Sugar', unit: 'ml', onHandQuantity: 1000, reservedQuantity: 0, isTrackingEnabled: true }
    ];

    const wholeServings = calculateProductServingAvailability({
      productId: 'p1',
      productName: 'Kampot Latte',
      recipeItems: LATTE_BOM,
      ingredientStocks: stocks,
      optionValueIds: ['temp_hot'],
      hasBranchContext: true
    });
    expect(wholeServings.servingsRemaining).toBe(27); // 5000 / 180

    const oatServings = calculateProductServingAvailability({
      productId: 'p1',
      productName: 'Kampot Latte',
      recipeItems: LATTE_BOM,
      ingredientStocks: stocks,
      optionValueIds: ['temp_hot', 'milk_oat'],
      hasBranchContext: true
    });
    expect(oatServings.servingsRemaining).toBe(2); // 360 / 180
    expect(oatServings.limitingIngredientCode).toBe('oat_milk');
  });
});
