import type { RecipeUnit } from './enums.js';
import type { ServingRecipeItemInput } from './types.js';

export interface ResolvedIngredientRequirement {
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit | string;
  requiredQuantity: number;
}

const MILK_CODES = new Set([
  'whole_milk',
  'skim_milk',
  'soy_milk',
  'oat_milk',
  'almond_milk',
  'condensed_milk'
]);

const ICE_CODES = new Set(['filtered_ice_cubes']);

const SWEETENER_CODES = new Set([
  'vanilla_syrup',
  'caramel_syrup',
  'hazelnut_praline_syrup',
  'palm_sugar_syrup',
  'wildflower_honey'
]);

export function inferIngredientSlot(
  ingredientCode: string,
  explicitSlot?: string | null
): string | null {
  if (explicitSlot && explicitSlot.trim()) {
    return explicitSlot.trim();
  }
  if (MILK_CODES.has(ingredientCode)) return 'milk';
  if (ICE_CODES.has(ingredientCode)) return 'ice';
  if (SWEETENER_CODES.has(ingredientCode)) return 'sweetener';
  return null;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

interface WorkingIngredientLine {
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit | string;
  quantityPerCup: number;
  ingredientSlot: string | null;
}

/**
 * Pure 4-stage BoM (Bill of Materials) resolver shared across storefront availability,
 * inventory recipe previews, and order stock deduction.
 *
 * Stages:
 * 1. Base lines (`optionValueId == null`), tagged with resolved `ingredientSlot`.
 * 2. `'omit'` modifier rules remove matching slot or ingredient lines (e.g. Hot omits ice; No Milk omits milk).
 * 3. `'replace'` modifier rules swap slot ingredients (e.g. Oat Milk replaces Whole Milk preserving base volume).
 * 4. `'scale_group'` modifier rules scale matching slot or `'all'` lines (e.g. Large 1.33x, Less Ice 0.5x).
 * 5. `'add'` modifier rules add extra ingredients (e.g. Extra Shot x2, Syrups, Cold Foam, Iced cubes).
 */
export function resolveRecipeIngredients(
  recipeItems: ServingRecipeItemInput[],
  optionQuantities: Record<string, number> = {},
  cupQuantity = 1
): ResolvedIngredientRequirement[] {
  if (recipeItems.length === 0 || cupQuantity <= 0) {
    return [];
  }

  let working: WorkingIngredientLine[] = [];
  const activeModifiers: Array<{ item: ServingRecipeItemInput; optQty: number }> = [];

  for (const item of recipeItems) {
    if (!item.optionValueId) {
      if (item.quantityPerUnit > 0) {
        working.push({
          ingredientCode: item.ingredientCode,
          ingredientName: item.ingredientName,
          unit: item.unit,
          quantityPerCup: item.quantityPerUnit,
          ingredientSlot: inferIngredientSlot(item.ingredientCode, item.ingredientSlot)
        });
      }
      continue;
    }

    const optQty = optionQuantities[item.optionValueId] ?? 0;
    if (optQty > 0) {
      activeModifiers.push({ item, optQty });
    }
  }

  // Stage 1: Omit rules
  for (const { item } of activeModifiers) {
    if (item.ruleType !== 'omit') continue;
    const slot = item.ingredientSlot?.trim() || null;
    working = working.filter((line) => {
      if (slot && line.ingredientSlot === slot) return false;
      if (!slot && line.ingredientCode === item.ingredientCode) return false;
      return true;
    });
  }

  // Stage 2: Replace rules
  for (const { item } of activeModifiers) {
    if (item.ruleType !== 'replace') continue;
    const slot = inferIngredientSlot(item.ingredientCode, item.ingredientSlot);
    let replaced = false;
    working = working.map((line) => {
      const matches = slot ? line.ingredientSlot === slot : line.ingredientCode === item.ingredientCode;
      if (!matches) return line;
      replaced = true;
      return {
        ingredientCode: item.ingredientCode,
        ingredientName: item.ingredientName,
        unit: item.unit,
        quantityPerCup: item.quantityPerUnit > 0 ? item.quantityPerUnit : line.quantityPerCup,
        ingredientSlot: slot ?? line.ingredientSlot
      };
    });
    if (!replaced && item.quantityPerUnit > 0) {
      working.push({
        ingredientCode: item.ingredientCode,
        ingredientName: item.ingredientName,
        unit: item.unit,
        quantityPerCup: item.quantityPerUnit,
        ingredientSlot: slot
      });
    }
  }

  // Stage 3: Slotted additive modifiers (e.g. Iced temperature adding ice cubes) before scaling
  for (const { item, optQty } of activeModifiers) {
    const ruleType = item.ruleType ?? 'add';
    const explicitSlot = item.ingredientSlot?.trim() || null;
    if (ruleType !== 'add' || !explicitSlot || item.quantityPerUnit <= 0) continue;
    if (
      explicitSlot === 'ice' &&
      working.some((w) => w.ingredientSlot === 'ice' && w.ingredientCode === item.ingredientCode)
    ) {
      continue;
    }
    working.push({
      ingredientCode: item.ingredientCode,
      ingredientName: item.ingredientName,
      unit: item.unit,
      quantityPerCup: round4(item.quantityPerUnit * optQty),
      ingredientSlot: explicitSlot
    });
  }

  // Stage 4: Scale group rules (size, ice level, sweetness level)
  for (const { item } of activeModifiers) {
    if (item.ruleType !== 'scale_group') continue;
    const factor =
      item.scaleFactor !== undefined && item.scaleFactor !== null
        ? item.scaleFactor
        : item.quantityPerUnit > 0
          ? item.quantityPerUnit
          : 1;
    const slot = item.ingredientSlot?.trim() || null;
    for (const line of working) {
      const applies =
        slot === 'all' || item.ingredientCode === 'all_ingredients'
          ? true
          : slot
            ? line.ingredientSlot === slot
            : line.ingredientCode === item.ingredientCode;
      if (applies) {
        line.quantityPerCup = round4(line.quantityPerCup * factor);
      }
    }
    working = working.filter((l) => l.quantityPerCup > 0);
  }

  // Stage 5: Un-slotted add-ons (Extra Shot, Syrups, Cold Foam, Spreads)
  for (const { item, optQty } of activeModifiers) {
    const ruleType = item.ruleType ?? 'add';
    const explicitSlot = item.ingredientSlot?.trim() || null;
    if (ruleType !== 'add' || explicitSlot || item.quantityPerUnit <= 0) continue;
    working.push({
      ingredientCode: item.ingredientCode,
      ingredientName: item.ingredientName,
      unit: item.unit,
      quantityPerCup: round4(item.quantityPerUnit * optQty),
      ingredientSlot: inferIngredientSlot(item.ingredientCode, null)
    });
  }

  const byKey = new Map<string, ResolvedIngredientRequirement>();
  for (const line of working) {
    const total = round4(line.quantityPerCup * cupQuantity);
    if (total <= 0) continue;
    const key = `${line.ingredientCode}::${line.unit}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.requiredQuantity = round4(existing.requiredQuantity + total);
    } else {
      byKey.set(key, {
        ingredientCode: line.ingredientCode,
        ingredientName: line.ingredientName,
        unit: line.unit,
        requiredQuantity: total
      });
    }
  }

  return Array.from(byKey.values());
}
