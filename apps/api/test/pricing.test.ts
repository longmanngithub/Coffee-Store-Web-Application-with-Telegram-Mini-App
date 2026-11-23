import { describe, expect, it } from 'vitest';
import { evaluateProductWindowAvailability } from '@coffee/shared';
import { evaluateUnifiedProductAvailability } from '../src/lib/availability.js';
import { AppError } from '../src/lib/errors.js';
import {
  allocateBundleComponentPrices,
  calculateCheckoutBreakdown,
  computeRecipeIngredientRequirements,
  resolveEffectiveProductBasePrice,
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

  it('supports multi-quantity modifiers up to maxQuantity and rejects excess quantities', () => {
    const multiShotGroups = groups.map((g) =>
      g.code === 'addon'
        ? {
            ...g,
            values: g.values.map((v) =>
              v.code === 'extra_shot' ? { ...v, maxQuantity: 4 } : v
            )
          }
        : g
    );

    const priced = validateAndPriceDrinkSelection({
      product: caffeLatte,
      assignedGroups: multiShotGroups,
      selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole', 'val-extra-shot'],
      optionQuantities: { 'val-extra-shot': 3 },
      quantity: 2
    });

    // 475 + (3 * 100) = 775 cents per cup; 2 cups = 1550 cents
    expect(priced.unitTotalCents).toBe(775);
    expect(priced.lineTotalCents).toBe(1550);
    const shot = priced.selectedOptions.find((o) => o.optionCode === 'extra_shot');
    expect(shot).toMatchObject({
      optionLabel: '3× Extra Espresso Shot',
      priceDeltaCents: 300,
      unitPriceDeltaCents: 100,
      quantity: 3
    });

    expect(() =>
      validateAndPriceDrinkSelection({
        product: caffeLatte,
        assignedGroups: multiShotGroups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole', 'val-extra-shot'],
        optionQuantities: { 'val-extra-shot': 5 },
        quantity: 1
      })
    ).toThrow(/Maximum quantity for Extra Espresso Shot is 4/);
  });

  it('evaluates Cambodia ICT serving windows and rejects outsideAvailabilityWindow items', () => {
    // 2026-11-23T02:00:00Z = 09:00 ICT (inside 06:30–11:00)
    const morningIct = new Date('2026-11-23T02:00:00.000Z');
    // 2026-11-23T07:00:00Z = 14:00 ICT (outside 06:30–11:00)
    const afternoonIct = new Date('2026-11-23T07:00:00.000Z');

    const morningCheck = evaluateProductWindowAvailability(
      { availableFromTime: '06:30', availableUntilTime: '11:00' },
      morningIct
    );
    expect(morningCheck.activeNow).toBe(true);
    expect(morningCheck.windowLabel).toBe('06:30–11:00');

    const afternoonCheck = evaluateProductWindowAvailability(
      { availableFromTime: '06:30', availableUntilTime: '11:00' },
      afternoonIct
    );
    expect(afternoonCheck.activeNow).toBe(false);
    expect(afternoonCheck.unavailableReason).toContain('06:30–11:00');

    expect(() =>
      validateAndPriceDrinkSelection({
        product: {
          ...caffeLatte,
          outsideAvailabilityWindow: true,
          availabilityWindowReason: afternoonCheck.unavailableReason
        },
        assignedGroups: groups,
        selectedOptionValueIds: ['val-hot', 'val-reg', 'val-whole'],
        quantity: 1
      })
    ).toThrow(/06:30–11:00/);
  });
});

describe('Domain 2 pricing, recipe BOM, bundle allocation, taxes & unified availability unit rules', () => {
  it('computes scaled recipe ingredient requirements across base recipe and selected modifier quantities', () => {
    const reqs = computeRecipeIngredientRequirements(
      [
        {
          id: 'r1',
          productId: 'prod-1',
          optionValueId: null,
          ingredientCode: 'espresso_beans',
          ingredientName: 'Espresso Beans',
          quantityPerUnit: 18,
          unit: 'g',
          sortOrder: 1
        },
        {
          id: 'r2',
          productId: 'prod-1',
          optionValueId: 'val-extra-shot',
          ingredientCode: 'espresso_beans',
          ingredientName: 'Espresso Beans',
          quantityPerUnit: 9,
          unit: 'g',
          sortOrder: 2
        },
        {
          id: 'r3',
          productId: 'prod-1',
          optionValueId: 'val-oat-milk',
          ingredientCode: 'oat_milk',
          ingredientName: 'Oat Milk',
          quantityPerUnit: 180,
          unit: 'ml',
          sortOrder: 3
        }
      ],
      { 'val-extra-shot': 2, 'val-oat-milk': 1 },
      3
    );

    expect(reqs).toEqual([
      {
        ingredientCode: 'espresso_beans',
        ingredientName: 'Espresso Beans',
        unit: 'g',
        requiredQuantity: 108 // (18 + 9*2) * 3
      },
      {
        ingredientCode: 'oat_milk',
        ingredientName: 'Oat Milk',
        unit: 'ml',
        requiredQuantity: 540
      }
    ]);
  });

  it('resolves scheduled base prices in precedence order: branch schedule > global schedule > branch override > base price', () => {
    const now = new Date('2026-06-15T10:00:00.000Z');
    const pastEnd = new Date('2026-06-10T10:00:00.000Z');
    const activeStart = new Date('2026-06-01T00:00:00.000Z');
    const activeEnd = new Date('2026-06-30T23:59:59.000Z');

    const resBranch = resolveEffectiveProductBasePrice({
      productId: 'p1',
      productBasePriceCents: 450,
      branchId: 'b1',
      branchOverridePriceCents: 425,
      now,
      scheduledPrices: [
        {
          productId: 'p1',
          branchId: null,
          priceCents: 390,
          label: 'Global Happy Hour',
          startsAt: activeStart,
          endsAt: activeEnd,
          isActive: true
        },
        {
          productId: 'p1',
          branchId: 'b1',
          priceCents: 350,
          label: 'BKK1 Morning Promo',
          startsAt: activeStart,
          endsAt: activeEnd,
          isActive: true
        },
        {
          productId: 'p1',
          branchId: 'b1',
          priceCents: 299,
          label: 'Expired Promo',
          startsAt: new Date('2026-06-01T00:00:00.000Z'),
          endsAt: pastEnd,
          isActive: true
        }
      ]
    });
    expect(resBranch).toEqual({
      effectiveBasePriceCents: 350,
      scheduledPriceCents: 350,
      activePriceLabel: 'BKK1 Morning Promo'
    });

    const resGlobalFallback = resolveEffectiveProductBasePrice({
      productId: 'p1',
      productBasePriceCents: 450,
      branchId: 'b2',
      branchOverridePriceCents: 425,
      now,
      scheduledPrices: [
        {
          productId: 'p1',
          branchId: null,
          priceCents: 390,
          label: 'Global Happy Hour',
          startsAt: activeStart,
          endsAt: activeEnd,
          isActive: true
        }
      ]
    });
    expect(resGlobalFallback.effectiveBasePriceCents).toBe(390);
    expect(resGlobalFallback.activePriceLabel).toBe('Global Happy Hour');

    const resOverrideOnly = resolveEffectiveProductBasePrice({
      productId: 'p1',
      productBasePriceCents: 450,
      branchId: 'b2',
      branchOverridePriceCents: 425,
      now,
      scheduledPrices: []
    });
    expect(resOverrideOnly).toEqual({
      effectiveBasePriceCents: 425,
      scheduledPriceCents: null,
      activePriceLabel: null
    });
  });

  it('allocates configurable bundle prices and surcharges proportionally with exact cent conservation', () => {
    const allocated = allocateBundleComponentPrices({
      bundlePriceCents: 600,
      components: [
        { rawBaseUnitPriceCents: 450, surchargeCents: 0, modifierTotalCents: 75, quantity: 1 },
        { rawBaseUnitPriceCents: 300, surchargeCents: 50, modifierTotalCents: 0, quantity: 1 }
      ]
    });

    expect(allocated).toHaveLength(2);
    expect(allocated[0]!.allocatedBaseUnitCents + allocated[1]!.allocatedBaseUnitCents).toBe(650);
    expect(allocated[0]!.allocatedBaseUnitCents).toBe(390);
    expect(allocated[1]!.allocatedBaseUnitCents).toBe(260);
    expect(allocated[0]!.allocatedUnitPriceCents).toBe(465);
    expect(allocated[1]!.allocatedUnitPriceCents).toBe(260);
    expect(allocated[0]!.allocatedDiscountCents).toBe(60);
    expect(allocated[1]!.allocatedDiscountCents).toBe(40);
  });

  it('computes exclusive and inclusive synthetic staging taxes, service charges, discounts, tips, and KHR totals consistently', () => {
    const breakdownExclusive = calculateCheckoutBreakdown({
      currency: 'USD',
      checkoutCurrency: 'KHR',
      items: [
        { lineTotalCents: 500, taxCategoryCode: 'VAT_EXCL_10', bundleSavingsCents: 100 },
        { lineTotalCents: 500, taxCategoryCode: 'VAT_INCL_10', bundleSavingsCents: 0 }
      ],
      taxCategories: [
        {
          code: 'VAT_EXCL_10',
          name: 'Staging VAT 10% (Exclusive)',
          rateBps: 1000,
          treatment: 'exclusive',
          isSyntheticStaging: true,
          isActive: true
        },
        {
          code: 'VAT_INCL_10',
          name: 'Staging VAT 10% (Inclusive)',
          rateBps: 1000,
          treatment: 'inclusive',
          isSyntheticStaging: true,
          isActive: true
        }
      ],
      serviceChargeBps: 500, // 5%
      serviceChargeLabel: 'Dine-In Service (Staging)',
      allowTips: true,
      tipCents: 150,
      manualDiscountCents: 200,
      adjustmentCode: 'MGR-TEST',
      exchangeRateKhrPerUsd: 4100,
      khrRoundingStep: 100
    });

    // netItems = 1000 - 200 = 800; serviceCharge = round(800 * 5%) = 40
    // discountRatio = 0.8 => taxable VAT_EXCL_10 = 400 -> 40 excl tax; VAT_INCL_10 = 400 -> round(400 - 4000000/11000)=36 incl tax
    expect(breakdownExclusive.itemsSubtotalCents).toBe(1000);
    expect(breakdownExclusive.bundleSavingsCents).toBe(100);
    expect(breakdownExclusive.manualDiscountCents).toBe(200);
    expect(breakdownExclusive.netItemsCents).toBe(800);
    expect(breakdownExclusive.serviceChargeCents).toBe(40);
    expect(breakdownExclusive.exclusiveTaxCents).toBe(40);
    expect(breakdownExclusive.inclusiveTaxCents).toBe(36);
    expect(breakdownExclusive.tipCents).toBe(150);
    expect(breakdownExclusive.totalCents).toBe(1030);
    expect(breakdownExclusive.checkoutTotalMinor).toBe(42200); // round(10.30*4100=42230 -> 42200 to nearest 100)
  });

  it('evaluates unified Module 5 availability across restrictions, offline equipment, and recipe stock', () => {
    const baseInput = {
      product: {
        id: 'prod-1',
        name: 'Kampot Latte',
        isAvailable: true,
        isArchived: false,
        requiredEquipmentCodes: ['espresso_machine']
      },
      branch: { id: 'branch-a', name: 'BKK1', isOpen: true },
      branchOverrideAvailable: true,
      recipeItems: [
        {
          id: 'r1',
          productId: 'prod-1',
          optionValueId: null,
          ingredientCode: 'espresso_beans',
          ingredientName: 'Espresso Beans',
          quantityPerUnit: 20,
          unit: 'g' as const,
          sortOrder: 1
        }
      ],
      quantity: 2
    };

    // 1. Offline equipment blocks product
    const eqBlocked = evaluateUnifiedProductAvailability({
      ...baseInput,
      equipmentStatuses: [
        {
          branchId: 'branch-a',
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Espresso',
          isOperational: false,
          note: 'Descaling'
        }
      ]
    });
    expect(eqBlocked.isAvailable).toBe(false);
    expect(eqBlocked.reasonCode).toBe('EQUIPMENT_UNAVAILABLE');

    // 2. Insufficient available stock (onHand 45 - reserved 10 = 35g < 40g required for 2 cups)
    const stockBlocked = evaluateUnifiedProductAvailability({
      ...baseInput,
      equipmentStatuses: [
        {
          branchId: 'branch-a',
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Espresso',
          isOperational: true,
          note: null
        }
      ],
      ingredientStocks: [
        {
          branchId: 'branch-a',
          ingredientCode: 'espresso_beans',
          ingredientName: 'Espresso Beans',
          unit: 'g',
          onHandQuantity: 45,
          reservedQuantity: 10,
          isTrackingEnabled: true
        }
      ]
    });
    expect(stockBlocked.isAvailable).toBe(false);
    expect(stockBlocked.reasonCode).toBe('INGREDIENT_OUT_OF_STOCK');

    // 3. Sufficient stock + operational equipment passes
    const ok = evaluateUnifiedProductAvailability({
      ...baseInput,
      equipmentStatuses: [
        {
          branchId: 'branch-a',
          equipmentCode: 'espresso_machine',
          equipmentName: 'La Marzocco Espresso',
          isOperational: true,
          note: null
        }
      ],
      ingredientStocks: [
        {
          branchId: 'branch-a',
          ingredientCode: 'espresso_beans',
          ingredientName: 'Espresso Beans',
          unit: 'g',
          onHandQuantity: 60,
          reservedQuantity: 10,
          isTrackingEnabled: true
        }
      ]
    });
    expect(ok.isAvailable).toBe(true);
    expect(ok.reasonCode).toBeNull();
  });

  it('enforces isSyntheticStaging: applies in staging, excludes totals and blocks checkout in live mode', () => {
    const syntheticRule = {
      code: 'VAT_SYNTH_10',
      name: 'Synthetic Staging VAT 10%',
      rateBps: 1000,
      treatment: 'exclusive' as const,
      isSyntheticStaging: true,
      isActive: true
    };

    const staging = calculateCheckoutBreakdown({
      currency: 'USD',
      items: [{ lineTotalCents: 500, taxCategoryCode: syntheticRule.code }],
      taxCategories: [syntheticRule],
      allowSyntheticTaxRules: true,
      throwOnBlockedSyntheticTax: true
    });
    expect(staging.exclusiveTaxCents).toBe(50);
    expect(staging.totalCents).toBe(550);
    expect(staging.taxLines[0]?.isSyntheticStaging).toBe(true);

    const livePreview = calculateCheckoutBreakdown({
      currency: 'USD',
      items: [{ lineTotalCents: 500, taxCategoryCode: syntheticRule.code }],
      taxCategories: [syntheticRule],
      allowSyntheticTaxRules: false
    });
    expect(livePreview.exclusiveTaxCents).toBe(0);
    expect(livePreview.totalCents).toBe(500);
    expect(livePreview.taxLines).toHaveLength(0);

    expect(() =>
      calculateCheckoutBreakdown({
        currency: 'USD',
        items: [{ lineTotalCents: 500, taxCategoryCode: syntheticRule.code }],
        taxCategories: [syntheticRule],
        allowSyntheticTaxRules: false,
        throwOnBlockedSyntheticTax: true
      })
    ).toThrowError(AppError);

    try {
      calculateCheckoutBreakdown({
        currency: 'USD',
        items: [{ lineTotalCents: 500, taxCategoryCode: syntheticRule.code }],
        taxCategories: [syntheticRule],
        allowSyntheticTaxRules: false,
        throwOnBlockedSyntheticTax: true
      });
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(409);
      expect((err as AppError).code).toBe('SYNTHETIC_TAX_RULE_BLOCKED');
    }
  });
});
