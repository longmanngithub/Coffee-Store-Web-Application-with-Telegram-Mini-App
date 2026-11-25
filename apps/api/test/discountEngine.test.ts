import { describe, expect, it } from 'vitest';
import {
  evaluateMenuDiscounts,
  resolveBestProductDiscount,
  type DiscountRuleInput
} from '../src/modules/catalog/discountEngine.js';

function makeRule(overrides: Partial<DiscountRuleInput> = {}): DiscountRuleInput {
  return {
    id: overrides.id ?? 'disc-1',
    code: overrides.code ?? null,
    name: overrides.name ?? 'Promo',
    discountType: overrides.discountType ?? 'percentage',
    scopeType: overrides.scopeType ?? 'all_menu',
    targetCategoryIds: overrides.targetCategoryIds ?? [],
    targetProductIds: overrides.targetProductIds ?? [],
    branchIds: overrides.branchIds ?? null,
    valueBps: overrides.valueBps ?? 1500,
    valueCents: overrides.valueCents ?? 0,
    buyQuantity: overrides.buyQuantity ?? null,
    getQuantity: overrides.getQuantity ?? null,
    getDiscountBps: overrides.getDiscountBps ?? null,
    minOrderCents: overrides.minOrderCents ?? 0,
    maxDiscountCents: overrides.maxDiscountCents ?? null,
    priority: overrides.priority ?? 100,
    isStackable: overrides.isStackable ?? false,
    isActive: overrides.isActive ?? true,
    startsAt: overrides.startsAt ?? null,
    endsAt: overrides.endsAt ?? null,
    daysOfWeek: overrides.daysOfWeek ?? null,
    dailyStartTime: overrides.dailyStartTime ?? null,
    dailyEndTime: overrides.dailyEndTime ?? null,
    maxRedemptions: overrides.maxRedemptions ?? null,
    maxPerCustomer: overrides.maxPerCustomer ?? null,
    redemptionCount: overrides.redemptionCount ?? 0,
    createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z')
  };
}

describe('Menu Discount Engine', () => {
  it('applies category and product-batch percentage & fixed discounts respecting ICT happy-hour schedules', () => {
    // 2026-06-15T08:00:00Z = 15:00 ICT on a Monday (day 1)
    const duringHappyHour = new Date('2026-06-15T08:00:00Z');
    // 2026-06-15T03:00:00Z = 10:00 ICT on a Monday (before 14:00)
    const outsideHappyHour = new Date('2026-06-15T03:00:00Z');

    const rules = [
      makeRule({
        id: 'hh-espresso',
        name: 'Afternoon Espresso 20% Off',
        discountType: 'percentage',
        scopeType: 'category',
        targetCategoryIds: ['cat-espresso'],
        valueBps: 2000,
        daysOfWeek: [1, 2, 3, 4, 5],
        dailyStartTime: '14:00',
        dailyEndTime: '17:00',
        priority: 200
      }),
      makeRule({
        id: 'pastry-batch',
        name: 'Pastry Batch $1.00 Off',
        discountType: 'fixed_amount',
        scopeType: 'product_batch',
        targetProductIds: ['prod-croissant'],
        valueCents: 100,
        isStackable: true,
        priority: 50
      })
    ];

    const lines = [
      { productId: 'prod-latte', categoryId: 'cat-espresso', unitTotalCents: 400, quantity: 2 },
      { productId: 'prod-croissant', categoryId: 'cat-bakery', unitTotalCents: 350, quantity: 1 }
    ];

    const activeEval = evaluateMenuDiscounts({
      lines,
      discounts: rules,
      now: duringHappyHour
    });
    // 20% off $8.00 = 160 cents + stackable $1.00 off pastry = 260 cents
    expect(activeEval.totalDiscountCents).toBe(260);
    expect(activeEval.appliedDiscounts.map((d) => d.discountId)).toEqual(['hh-espresso', 'pastry-batch']);

    const offHourEval = evaluateMenuDiscounts({
      lines,
      discounts: rules,
      now: outsideHappyHour
    });
    expect(offHourEval.totalDiscountCents).toBe(100);
    expect(offHourEval.appliedDiscounts.map((d) => d.discountId)).toEqual(['pastry-batch']);

    const badge = resolveBestProductDiscount({
      productId: 'prod-latte',
      categoryId: 'cat-espresso',
      basePriceCents: 400,
      discounts: rules,
      now: duringHappyHour
    });
    expect(badge.discountedPriceCents).toBe(320);
    expect(badge.activeDiscount?.badgeLabel).toBe('20% OFF');
  });

  it('evaluates Buy-X-Get-Y across cheapest matched units and respects priority & non-stackability', () => {
    const bogoRule = makeRule({
      id: 'bogo-iced',
      name: 'Buy 1 Get 1 50% Off Drinks',
      discountType: 'buy_x_get_y',
      scopeType: 'product_batch',
      targetProductIds: ['p-latte', 'p-americano'],
      buyQuantity: 1,
      getQuantity: 1,
      getDiscountBps: 5000,
      priority: 150,
      isStackable: false
    });
    const weakerAllMenu = makeRule({
      id: 'all-10',
      name: 'All Menu 10% Off',
      discountType: 'percentage',
      scopeType: 'all_menu',
      valueBps: 1000,
      priority: 100,
      isStackable: false
    });

    const evalRes = evaluateMenuDiscounts({
      lines: [
        { productId: 'p-latte', categoryId: 'cat-1', unitTotalCents: 500, quantity: 1 },
        { productId: 'p-americano', categoryId: 'cat-1', unitTotalCents: 300, quantity: 1 }
      ],
      discounts: [bogoRule, weakerAllMenu]
    });
    // Cheapest unit is 300c * 50% = 150c; bogo is non-stackable so all-10 is skipped
    expect(evalRes.totalDiscountCents).toBe(150);
    expect(evalRes.appliedDiscounts).toHaveLength(1);
    expect(evalRes.appliedDiscounts[0]!.discountId).toBe('bogo-iced');
  });

  it('enforces promo code matching, branch scopes, min order subtotal, and customer usage caps', () => {
    const codeRule = makeRule({
      id: 'vip-25',
      code: 'KAMPOT25',
      name: 'VIP $2.50 Off',
      discountType: 'fixed_amount',
      scopeType: 'order_subtotal',
      valueCents: 250,
      branchIds: ['branch-a'],
      minOrderCents: 600,
      maxPerCustomer: 1
    });

    const lines = [{ productId: 'p1', categoryId: 'c1', unitTotalCents: 700, quantity: 1 }];

    // Wrong branch -> PROMO_NOT_ACTIVE
    const wrongBranch = evaluateMenuDiscounts({
      lines,
      branchId: 'branch-b',
      promoCode: 'kampot25',
      discounts: [codeRule]
    });
    expect(wrongBranch.totalDiscountCents).toBe(0);
    expect(wrongBranch.promoCodeError?.code).toBe('PROMO_NOT_ACTIVE');

    // Already redeemed by customer -> PROMO_LIMIT_REACHED
    const capped = evaluateMenuDiscounts({
      lines,
      branchId: 'branch-a',
      promoCode: 'KAMPOT25',
      discounts: [codeRule],
      customerRedemptionsByDiscountId: new Map([['vip-25', 1]])
    });
    expect(capped.promoCodeError?.code).toBe('PROMO_LIMIT_REACHED');

    // Eligible branch & first use -> $2.50 off
    const ok = evaluateMenuDiscounts({
      lines,
      branchId: 'branch-a',
      promoCode: ' kampot25 ',
      discounts: [codeRule]
    });
    expect(ok.promoCodeError).toBeNull();
    expect(ok.totalDiscountCents).toBe(250);
  });
});
