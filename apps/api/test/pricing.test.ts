import { describe, expect, it } from 'vitest';
import {
  validateAndPriceDrinkSelection,
  type PriceableOptionGroup,
  type PriceableProduct
} from '../src/lib/pricing.js';

const caffeLatte: PriceableProduct = {
  id: 'prod-latte',
  name: 'Caffe Latte',
  basePriceCents: 475,
  temperatureMode: 'hot_and_iced',
  isAvailable: true,
  isArchived: false
};

const groups: PriceableOptionGroup[] = [
  {
    id: 'grp-temp',
    code: 'temperature',
    name: 'Temperature',
    selectionType: 'single',
    isRequired: true,
    onlyWhenIced: false,
    defaultOptionValueId: 'val-hot',
    sortOrder: 1,
    values: [
      {
        id: 'val-hot',
        optionGroupId: 'grp-temp',
        code: 'hot',
        label: 'Hot',
        priceDeltaCents: 0,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 1
      },
      {
        id: 'val-iced',
        optionGroupId: 'grp-temp',
        code: 'iced',
        label: 'Iced',
        priceDeltaCents: 0,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 2
      }
    ]
  },
  {
    id: 'grp-size',
    code: 'size',
    name: 'Cup Size',
    selectionType: 'single',
    isRequired: true,
    onlyWhenIced: false,
    defaultOptionValueId: 'val-reg',
    sortOrder: 2,
    values: [
      {
        id: 'val-reg',
        optionGroupId: 'grp-size',
        code: 'regular',
        label: 'Regular 12 oz',
        priceDeltaCents: 0,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 1
      },
      {
        id: 'val-large',
        optionGroupId: 'grp-size',
        code: 'large',
        label: 'Large 16 oz',
        priceDeltaCents: 75,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 2
      }
    ]
  },
  {
    id: 'grp-milk',
    code: 'milk',
    name: 'Milk',
    selectionType: 'single',
    isRequired: true,
    onlyWhenIced: false,
    defaultOptionValueId: 'val-whole',
    sortOrder: 3,
    values: [
      {
        id: 'val-whole',
        optionGroupId: 'grp-milk',
        code: 'whole',
        label: 'Whole Milk',
        priceDeltaCents: 0,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 1
      },
      {
        id: 'val-oat',
        optionGroupId: 'grp-milk',
        code: 'oat',
        label: 'Oat Milk',
        priceDeltaCents: 75,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 2
      }
    ]
  },
  {
    id: 'grp-ice',
    code: 'ice_level',
    name: 'Ice Level',
    selectionType: 'single',
    isRequired: true,
    onlyWhenIced: true,
    defaultOptionValueId: 'val-ice-reg',
    sortOrder: 4,
    values: [
      {
        id: 'val-ice-reg',
        optionGroupId: 'grp-ice',
        code: 'regular',
        label: 'Regular Ice',
        priceDeltaCents: 0,
        onlyWhenIced: true,
        isAvailable: true,
        sortOrder: 1
      }
    ]
  },
  {
    id: 'grp-addon',
    code: 'addon',
    name: 'Add-Ons',
    selectionType: 'multi',
    isRequired: false,
    onlyWhenIced: false,
    defaultOptionValueId: null,
    sortOrder: 5,
    values: [
      {
        id: 'val-extra-shot',
        optionGroupId: 'grp-addon',
        code: 'extra_shot',
        label: 'Extra Espresso Shot',
        priceDeltaCents: 100,
        onlyWhenIced: false,
        isAvailable: true,
        sortOrder: 1
      },
      {
        id: 'val-cold-foam',
        optionGroupId: 'grp-addon',
        code: 'salted_cold_foam',
        label: 'Salted Cold Foam',
        priceDeltaCents: 75,
        onlyWhenIced: true,
        isAvailable: true,
        sortOrder: 2
      }
    ]
  }
];

describe('validateAndPriceDrinkSelection', () => {
  it('computes exact integer USD cents for Iced Large Caffe Latte + Oat Milk + Extra Shot + Salted Cold Foam', () => {
    const result = validateAndPriceDrinkSelection({
      product: caffeLatte,
      assignedGroups: groups,
      selectedOptionValueIds: [
        'val-iced',
        'val-large',
        'val-oat',
        'val-ice-reg',
        'val-extra-shot',
        'val-cold-foam'
      ],
      quantity: 2
    });

    // 475 + 75 (large) + 75 (oat) + 100 (extra shot) + 75 (cold foam) = 800 cents per cup
    expect(result.isIced).toBe(true);
    expect(result.unitTotalCents).toBe(800);
    expect(result.lineTotalCents).toBe(1600);
    expect(result.selectedOptions.map((o) => o.optionCode)).toEqual([
      'iced',
      'large',
      'oat',
      'regular',
      'extra_shot',
      'salted_cold_foam'
    ]);
  });

  it('rejects Ice Level on a Hot drink', () => {
    expect(() =>
      validateAndPriceDrinkSelection({
        product: caffeLatte,
        assignedGroups: groups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole', 'val-ice-reg'],
        quantity: 1
      })
    ).toThrow(/only applies to iced drinks/);
  });

  it('rejects Salted Cold Foam on a Hot drink', () => {
    expect(() =>
      validateAndPriceDrinkSelection({
        product: caffeLatte,
        assignedGroups: groups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole', 'val-cold-foam'],
        quantity: 1
      })
    ).toThrow(/only available for iced drinks/);
  });

  it('rejects unavailable product or option value', () => {
    expect(() =>
      validateAndPriceDrinkSelection({
        product: { ...caffeLatte, isAvailable: false },
        assignedGroups: groups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole'],
        quantity: 1
      })
    ).toThrow(/currently unavailable/);

    const unavailableMilkGroups = groups.map((g) =>
      g.code === 'milk'
        ? {
            ...g,
            values: g.values.map((v) =>
              v.code === 'oat' ? { ...v, isAvailable: false } : v
            )
          }
        : g
    );

    expect(() =>
      validateAndPriceDrinkSelection({
        product: caffeLatte,
        assignedGroups: unavailableMilkGroups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-oat'],
        quantity: 1
      })
    ).toThrow(/Oat Milk is currently unavailable/);
  });

  it('rejects unknown option IDs and duplicate single-select choices', () => {
    expect(() =>
      validateAndPriceDrinkSelection({
        product: caffeLatte,
        assignedGroups: groups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole', 'unknown-id'],
        quantity: 1
      })
    ).toThrow(/not valid/);

    expect(() =>
      validateAndPriceDrinkSelection({
        product: caffeLatte,
        assignedGroups: groups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-large', 'val-whole'],
        quantity: 1
      })
    ).toThrow(/Only one option/);
  });
});
