import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type {
  AppliedMenuDiscountDto,
  DiscountScopeType,
  DiscountType,
  MenuDiscountDto
} from '@coffee/shared';
import { menuDiscountRedemptions, menuDiscounts } from '../../db/catalogRecipesSchema.js';
import type { DbOrTx } from '../orders/queries.js';

export interface DiscountRuleInput {
  id: string;
  code: string | null;
  name: string;
  discountType: DiscountType;
  scopeType: DiscountScopeType;
  targetCategoryIds: string[];
  targetProductIds: string[];
  branchIds: string[] | null;
  valueBps: number;
  valueCents: number;
  buyQuantity: number | null;
  getQuantity: number | null;
  getDiscountBps: number | null;
  minOrderCents: number;
  maxDiscountCents: number | null;
  priority: number;
  isStackable: boolean;
  isActive: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  daysOfWeek: number[] | null;
  dailyStartTime: string | null;
  dailyEndTime: string | null;
  maxRedemptions: number | null;
  maxPerCustomer: number | null;
  redemptionCount: number;
  createdAt?: Date;
}

export interface DiscountableOrderLineInput {
  productId: string;
  categoryId: string;
  unitTotalCents: number;
  quantity: number;
  isBundleItem?: boolean;
}

export interface PromoCodeValidationError {
  code: 'INVALID_PROMO_CODE' | 'PROMO_NOT_ACTIVE' | 'PROMO_MINIMUM_NOT_MET' | 'PROMO_LIMIT_REACHED';
  message: string;
}

export interface DiscountEvaluationResult {
  totalDiscountCents: number;
  appliedDiscounts: AppliedMenuDiscountDto[];
  promoCodeError: PromoCodeValidationError | null;
}

const WEEKDAY_TO_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

function parseHhMmToMinutes(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return null;
  return Number.parseInt(match[1]!, 10) * 60 + Number.parseInt(match[2]!, 10);
}

/**
 * Returns Phnom Penh (ICT, UTC+7) weekday (0=Sun..6=Sat) and minutes since midnight.
 */
export function getIctScheduleClock(now: Date): { dayOfWeek: number; minutesOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Phnom_Penh',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  let weekday = 'Mon';
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'weekday') weekday = p.value;
    else if (p.type === 'hour') hour = Number.parseInt(p.value, 10) % 24;
    else if (p.type === 'minute') minute = Number.parseInt(p.value, 10);
  }

  return {
    dayOfWeek: WEEKDAY_TO_INDEX[weekday] ?? 0,
    minutesOfDay: hour * 60 + minute
  };
}

export function isWithinDiscountSchedule(
  rule: Pick<
    DiscountRuleInput,
    'isActive' | 'startsAt' | 'endsAt' | 'daysOfWeek' | 'dailyStartTime' | 'dailyEndTime' | 'branchIds'
  >,
  now: Date,
  branchId?: string | null
): boolean {
  if (!rule.isActive) return false;
  const nowMs = now.getTime();
  if (rule.startsAt && nowMs < rule.startsAt.getTime()) return false;
  if (rule.endsAt && nowMs > rule.endsAt.getTime()) return false;

  if (rule.branchIds && rule.branchIds.length > 0) {
    if (!branchId || !rule.branchIds.includes(branchId)) {
      return false;
    }
  }

  const clock = getIctScheduleClock(now);
  if (rule.daysOfWeek && rule.daysOfWeek.length > 0 && !rule.daysOfWeek.includes(clock.dayOfWeek)) {
    return false;
  }

  if (rule.dailyStartTime || rule.dailyEndTime) {
    const startMin = rule.dailyStartTime ? parseHhMmToMinutes(rule.dailyStartTime) : 0;
    const endMin = rule.dailyEndTime ? parseHhMmToMinutes(rule.dailyEndTime) : 24 * 60;
    if (startMin !== null && endMin !== null) {
      if (startMin <= endMin) {
        if (clock.minutesOfDay < startMin || clock.minutesOfDay >= endMin) {
          return false;
        }
      } else {
        // Overnight window e.g. 21:00 -> 04:00
        if (clock.minutesOfDay < startMin && clock.minutesOfDay >= endMin) {
          return false;
        }
      }
    }
  }

  return true;
}

function lineMatchesScope(rule: DiscountRuleInput, line: DiscountableOrderLineInput): boolean {
  if (rule.scopeType === 'all_menu' || rule.scopeType === 'order_subtotal') {
    return true;
  }
  if (rule.scopeType === 'category') {
    return rule.targetCategoryIds.includes(line.categoryId);
  }
  if (rule.scopeType === 'product_batch') {
    return rule.targetProductIds.includes(line.productId);
  }
  return false;
}

function formatRuleBadgeLabel(rule: DiscountRuleInput): string {
  if (rule.discountType === 'percentage') {
    const pct = Math.round((rule.valueBps / 100) * 10) / 10;
    return `${pct}% OFF`;
  }
  if (rule.discountType === 'fixed_amount') {
    return `$${(rule.valueCents / 100).toFixed(2)} OFF`;
  }
  const buyQ = Math.max(1, rule.buyQuantity ?? 1);
  const getQ = Math.max(1, rule.getQuantity ?? 1);
  const discBps = rule.getDiscountBps ?? 10000;
  if (discBps >= 10000) {
    return `Buy ${buyQ} Get ${getQ} Free`;
  }
  return `Buy ${buyQ} Get ${getQ} (${Math.round(discBps / 100)}% off)`;
}

/**
 * Resolves the highest-savings automatic per-item discount to show on menu cards
 * and product detail pages (excludes promo-code-gated, order-subtotal, and BOGO rules).
 */
export function resolveBestProductDiscount(params: {
  productId: string;
  categoryId: string;
  basePriceCents: number;
  branchId?: string | null;
  discounts: DiscountRuleInput[];
  now?: Date;
}): {
  discountedPriceCents: number | null;
  activeDiscount: {
    id: string;
    name: string;
    badgeLabel: string;
    discountType: DiscountType;
    valueBps: number;
    valueCents: number;
  } | null;
} {
  const now = params.now ?? new Date();
  if (params.basePriceCents <= 0) {
    return { discountedPriceCents: null, activeDiscount: null };
  }

  let bestSavings = 0;
  let bestRule: DiscountRuleInput | null = null;

  for (const rule of params.discounts) {
    if (rule.code) continue;
    if (rule.scopeType === 'order_subtotal') continue;
    if (rule.discountType === 'buy_x_get_y') continue;
    if (rule.minOrderCents > 0) continue;
    if (rule.maxRedemptions !== null && rule.redemptionCount >= rule.maxRedemptions) continue;
    if (!isWithinDiscountSchedule(rule, now, params.branchId)) continue;
    if (
      rule.scopeType === 'category' &&
      !rule.targetCategoryIds.includes(params.categoryId)
    ) {
      continue;
    }
    if (
      rule.scopeType === 'product_batch' &&
      !rule.targetProductIds.includes(params.productId)
    ) {
      continue;
    }

    let rawSavings =
      rule.discountType === 'percentage'
        ? Math.round((params.basePriceCents * rule.valueBps) / 10000)
        : Math.min(params.basePriceCents, rule.valueCents);
    if (rule.maxDiscountCents !== null) {
      rawSavings = Math.min(rawSavings, rule.maxDiscountCents);
    }
    rawSavings = Math.max(0, Math.min(params.basePriceCents, rawSavings));

    if (
      rawSavings > bestSavings ||
      (rawSavings === bestSavings && rawSavings > 0 && bestRule && rule.priority > bestRule.priority)
    ) {
      bestSavings = rawSavings;
      bestRule = rule;
    }
  }

  if (!bestRule || bestSavings <= 0) {
    return { discountedPriceCents: null, activeDiscount: null };
  }

  return {
    discountedPriceCents: Math.max(0, params.basePriceCents - bestSavings),
    activeDiscount: {
      id: bestRule.id,
      name: bestRule.name,
      badgeLabel: formatRuleBadgeLabel(bestRule),
      discountType: bestRule.discountType,
      valueBps: bestRule.valueBps,
      valueCents: bestRule.valueCents
    }
  };
}

/**
 * Evaluates all active automatic and promo-code menu discounts for cart or checkout lines.
 * Rules run in priority DESC order; non-stackable rules stop further non-stackable rules.
 */
export function evaluateMenuDiscounts(params: {
  lines: DiscountableOrderLineInput[];
  branchId?: string | null;
  promoCode?: string | null;
  discounts: DiscountRuleInput[];
  customerRedemptionsByDiscountId?: ReadonlyMap<string, number>;
  now?: Date;
}): DiscountEvaluationResult {
  const now = params.now ?? new Date();
  const normalizedCode = params.promoCode?.trim().toUpperCase() || null;
  const itemsSubtotalCents = params.lines.reduce(
    (s, l) => s + Math.max(0, l.unitTotalCents) * Math.max(0, l.quantity),
    0
  );

  let promoCodeError: PromoCodeValidationError | null = null;
  if (normalizedCode) {
    const matchedCodeRule = params.discounts.find(
      (d) => d.code?.trim().toUpperCase() === normalizedCode
    );
    if (!matchedCodeRule) {
      promoCodeError = {
        code: 'INVALID_PROMO_CODE',
        message: `Promo code "${normalizedCode}" was not found.`
      };
    } else if (!isWithinDiscountSchedule(matchedCodeRule, now, params.branchId)) {
      promoCodeError = {
        code: 'PROMO_NOT_ACTIVE',
        message: `Promo code "${normalizedCode}" is not active right now or at this branch.`
      };
    } else if (
      (matchedCodeRule.maxRedemptions !== null &&
        matchedCodeRule.redemptionCount >= matchedCodeRule.maxRedemptions) ||
      (matchedCodeRule.maxPerCustomer !== null &&
        (params.customerRedemptionsByDiscountId?.get(matchedCodeRule.id) ?? 0) >=
          matchedCodeRule.maxPerCustomer)
    ) {
      promoCodeError = {
        code: 'PROMO_LIMIT_REACHED',
        message: `Promo code "${normalizedCode}" has reached its redemption limit.`
      };
    } else if (itemsSubtotalCents < matchedCodeRule.minOrderCents) {
      promoCodeError = {
        code: 'PROMO_MINIMUM_NOT_MET',
        message: `Order subtotal must be at least $${(matchedCodeRule.minOrderCents / 100).toFixed(2)} for "${normalizedCode}".`
      };
    }
  }

  if (params.lines.length === 0 || itemsSubtotalCents <= 0) {
    return { totalDiscountCents: 0, appliedDiscounts: [], promoCodeError };
  }

  const eligibleRules = params.discounts
    .filter((d) => {
      if (d.code) {
        if (!normalizedCode || d.code.trim().toUpperCase() !== normalizedCode) {
          return false;
        }
      }
      if (!isWithinDiscountSchedule(d, now, params.branchId)) return false;
      if (d.maxRedemptions !== null && d.redemptionCount >= d.maxRedemptions) return false;
      if (
        d.maxPerCustomer !== null &&
        (params.customerRedemptionsByDiscountId?.get(d.id) ?? 0) >= d.maxPerCustomer
      ) {
        return false;
      }
      if (itemsSubtotalCents < d.minOrderCents) return false;
      return true;
    })
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      // Prefer promo code if tied so customer-entered codes are honored predictably
      if (Boolean(a.code) !== Boolean(b.code)) return a.code ? -1 : 1;
      return (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
    });

  const lineRemainingCents = params.lines.map(
    (l) => Math.max(0, l.unitTotalCents) * Math.max(0, l.quantity)
  );

  const appliedDiscounts: AppliedMenuDiscountDto[] = [];
  let totalDiscountCents = 0;
  let hasExclusiveApplied = false;

  for (const rule of eligibleRules) {
    if (!rule.isStackable && hasExclusiveApplied) {
      continue;
    }

    const matchedLineIndices: number[] = [];
    let matchedRemainingCents = 0;
    for (let i = 0; i < params.lines.length; i++) {
      if (lineRemainingCents[i]! <= 0) continue;
      if (lineMatchesScope(rule, params.lines[i]!)) {
        matchedLineIndices.push(i);
        matchedRemainingCents += lineRemainingCents[i]!;
      }
    }

    if (matchedLineIndices.length === 0 || matchedRemainingCents <= 0) {
      continue;
    }

    let rawDiscountCents = 0;

    if (rule.discountType === 'percentage') {
      rawDiscountCents = Math.round((matchedRemainingCents * rule.valueBps) / 10000);
    } else if (rule.discountType === 'fixed_amount') {
      rawDiscountCents = Math.min(matchedRemainingCents, rule.valueCents);
    } else if (rule.discountType === 'buy_x_get_y') {
      const buyQty = Math.max(1, rule.buyQuantity ?? 1);
      const getQty = Math.max(1, rule.getQuantity ?? 1);
      const getBps = Math.min(10000, Math.max(1, rule.getDiscountBps ?? 10000));
      const unitPrices: number[] = [];
      for (const idx of matchedLineIndices) {
        const line = params.lines[idx]!;
        const effectiveUnit = Math.floor(lineRemainingCents[idx]! / Math.max(1, line.quantity));
        for (let q = 0; q < line.quantity; q++) {
          unitPrices.push(effectiveUnit);
        }
      }
      unitPrices.sort((a, b) => a - b);
      const groupSize = buyQty + getQty;
      const discountedUnitCount = Math.floor(unitPrices.length / groupSize) * getQty;
      for (let u = 0; u < discountedUnitCount; u++) {
        rawDiscountCents += Math.round((unitPrices[u]! * getBps) / 10000);
      }
    }

    if (rule.maxDiscountCents !== null) {
      rawDiscountCents = Math.min(rawDiscountCents, rule.maxDiscountCents);
    }
    const appliedCents = Math.max(0, Math.min(matchedRemainingCents, rawDiscountCents));
    if (appliedCents <= 0) {
      continue;
    }

    // Deduct applied discount proportionally across matched remaining line amounts
    let distributed = 0;
    for (let m = 0; m < matchedLineIndices.length; m++) {
      const idx = matchedLineIndices[m]!;
      const isLast = m === matchedLineIndices.length - 1;
      const portion = isLast
        ? Math.min(lineRemainingCents[idx]!, appliedCents - distributed)
        : Math.min(
            lineRemainingCents[idx]!,
            Math.floor((appliedCents * lineRemainingCents[idx]!) / matchedRemainingCents)
          );
      lineRemainingCents[idx] = Math.max(0, lineRemainingCents[idx]! - portion);
      distributed += portion;
    }

    totalDiscountCents += appliedCents;
    appliedDiscounts.push({
      discountId: rule.id,
      code: rule.code,
      name: rule.name,
      discountType: rule.discountType,
      scopeType: rule.scopeType,
      discountCents: appliedCents
    });

    if (!rule.isStackable) {
      hasExclusiveApplied = true;
    }
  }

  return {
    totalDiscountCents,
    appliedDiscounts,
    promoCodeError
  };
}

export function mapMenuDiscountRowToRule(
  row: typeof menuDiscounts.$inferSelect
): DiscountRuleInput {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    discountType: row.discountType as DiscountType,
    scopeType: row.scopeType as DiscountScopeType,
    targetCategoryIds: row.targetCategoryIdsJson ?? [],
    targetProductIds: row.targetProductIdsJson ?? [],
    branchIds: row.branchIdsJson ?? null,
    valueBps: row.valueBps,
    valueCents: row.valueCents,
    buyQuantity: row.buyQuantity,
    getQuantity: row.getQuantity,
    getDiscountBps: row.getDiscountBps,
    minOrderCents: row.minOrderCents,
    maxDiscountCents: row.maxDiscountCents,
    priority: row.priority,
    isStackable: row.isStackable,
    isActive: row.isActive,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    daysOfWeek: row.daysOfWeekJson ?? null,
    dailyStartTime: row.dailyStartTime,
    dailyEndTime: row.dailyEndTime,
    maxRedemptions: row.maxRedemptions,
    maxPerCustomer: row.maxPerCustomer,
    redemptionCount: row.redemptionCount,
    createdAt: row.createdAt
  };
}

export function mapMenuDiscountRowToDto(
  row: typeof menuDiscounts.$inferSelect,
  now = new Date()
): MenuDiscountDto {
  const rule = mapMenuDiscountRowToRule(row);
  const withinSchedule = isWithinDiscountSchedule(rule, now, null);
  const underCap = rule.maxRedemptions === null || rule.redemptionCount < rule.maxRedemptions;
  return {
    id: row.id,
    merchantId: row.merchantId,
    code: row.code,
    name: row.name,
    description: row.description,
    discountType: row.discountType as DiscountType,
    scopeType: row.scopeType as DiscountScopeType,
    targetCategoryIds: row.targetCategoryIdsJson ?? [],
    targetProductIds: row.targetProductIdsJson ?? [],
    branchIds: row.branchIdsJson ?? null,
    valueBps: row.valueBps,
    valueCents: row.valueCents,
    buyQuantity: row.buyQuantity,
    getQuantity: row.getQuantity,
    getDiscountBps: row.getDiscountBps,
    minOrderCents: row.minOrderCents,
    maxDiscountCents: row.maxDiscountCents,
    priority: row.priority,
    isStackable: row.isStackable,
    isActive: row.isActive,
    isActiveNow: withinSchedule && underCap,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    daysOfWeek: row.daysOfWeekJson ?? null,
    dailyStartTime: row.dailyStartTime,
    dailyEndTime: row.dailyEndTime,
    maxRedemptions: row.maxRedemptions,
    maxPerCustomer: row.maxPerCustomer,
    redemptionCount: row.redemptionCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function loadActiveMerchantDiscountRules(
  db: DbOrTx,
  merchantId: string
): Promise<DiscountRuleInput[]> {
  const rows = await db
    .select()
    .from(menuDiscounts)
    .where(and(eq(menuDiscounts.merchantId, merchantId), eq(menuDiscounts.isActive, true)))
    .orderBy(desc(menuDiscounts.priority), asc(menuDiscounts.createdAt));
  return rows.map(mapMenuDiscountRowToRule);
}

export async function loadCustomerDiscountRedemptionCounts(
  db: DbOrTx,
  customerId: string,
  discountIds: string[]
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (discountIds.length === 0) return map;
  const rows = await db
    .select({ discountId: menuDiscountRedemptions.discountId })
    .from(menuDiscountRedemptions)
    .where(
      and(
        eq(menuDiscountRedemptions.customerId, customerId),
        inArray(menuDiscountRedemptions.discountId, discountIds)
      )
    );
  for (const r of rows) {
    map.set(r.discountId, (map.get(r.discountId) ?? 0) + 1);
  }
  return map;
}
