import type { OptionSelectionType, TemperatureMode } from '@coffee/shared';
import { badRequest, conflict } from './errors.js';

export interface PriceableProduct {
  id: string;
  name: string;
  basePriceCents: number;
  temperatureMode: TemperatureMode;
  isAvailable: boolean;
  isArchived: boolean;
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
  quantity: number;
}): DrinkPricingResult {
  const { product, assignedGroups, selectedOptionValueIds, quantity } = params;

  if (product.isArchived || !product.isAvailable) {
    throw conflict('ITEM_UNAVAILABLE', `${product.name} is currently unavailable.`);
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    throw badRequest('INVALID_QUANTITY', 'Quantity must be an integer between 1 and 20.');
  }

  const uniqueSelectedIds = Array.from(new Set(selectedOptionValueIds));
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
      resolvedSelections.push({
        optionValueId: val.id,
        optionGroupId: group.id,
        groupCode: group.code,
        groupName: group.name,
        optionCode: val.code,
        optionLabel: val.label,
        priceDeltaCents: val.priceDeltaCents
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
