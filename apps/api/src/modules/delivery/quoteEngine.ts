import crypto from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  convertUsdCentsToKhrRiel,
  type DeliveryFeeType,
  type DeliveryHoursWindowDto,
  type DeliveryQuoteDto,
  type DistanceFeeTierDto,
  type SupportedCurrency
} from '@coffee/shared';
import {
  branchDeliveryConfigs,
  branchDeliveryZones,
  deliveryAssignments,
  merchantDeliveryDefaults
} from '../../db/deliveryLogisticsSchema.js';
import { pickupLocations } from '../../db/schema.js';
import { evaluateUnifiedProductAvailability } from '../../lib/availability.js';
import { conflict } from '../../lib/errors.js';
import { calculateCheckoutBreakdown, validateAndPriceDrinkSelection } from '../../lib/pricing.js';
import {
  loadMerchantPricingContext,
  loadProductDetailBySlugOrId
} from '../catalog/queries.js';
import { evaluateBranchCapacity } from '../orders/operations.js';
import type { DbOrTx } from '../orders/queries.js';
import { haversineDistanceKm, isPointInPolygon, isWithinPhnomPenhHours } from './geo.js';

const ACTIVE_DELIVERY_STATUSES = [
  'pending_dispatch',
  'assigned',
  'collected',
  'en_route',
  'arrived',
  'redelivery_scheduled',
  'returning_to_branch'
] as const;

export interface CartQuoteLineInput {
  productId: string;
  quantity: number;
  optionValueIds: string[];
  optionQuantities: Record<string, number>;
  allocatedUnitPriceCents?: number | null;
}

export interface DeliveryFeeEvalInput {
  feeType: DeliveryFeeType;
  flatFeeCents: number;
  distanceTiers: DistanceFeeTierDto[];
  minOrderCents: number;
  freeDeliveryThresholdCents: number | null;
  distanceKm: number;
  subtotalCents: number;
}

export function computeDeliveryFeeForDistance(input: DeliveryFeeEvalInput): {
  eligible: boolean;
  deliveryFeeCents: number;
  deliveryFeeWaived: boolean;
  feeRuleDescription: string;
  reasonCode: string | null;
} {
  if (input.subtotalCents < input.minOrderCents) {
    return {
      eligible: false,
      deliveryFeeCents: 0,
      deliveryFeeWaived: false,
      feeRuleDescription: `Minimum order ${input.minOrderCents} cents`,
      reasonCode: 'BELOW_MIN_ORDER'
    };
  }

  let baseFeeCents = Math.max(0, input.flatFeeCents);
  let ruleDesc = `Flat fee (${baseFeeCents} cents)`;

  if (input.feeType === 'distance_tiered') {
    const sorted = [...input.distanceTiers].sort((a, b) => a.upToKm - b.upToKm);
    const matched = sorted.find((t) => input.distanceKm <= t.upToKm);
    if (!matched) {
      if (sorted.length > 0) {
        const highest = sorted[sorted.length - 1]!;
        baseFeeCents = Math.max(0, highest.feeCents);
        ruleDesc = `Straight-line tier >${highest.upToKm} km (${baseFeeCents} cents)`;
      }
    } else {
      baseFeeCents = Math.max(0, matched.feeCents);
      ruleDesc = `Straight-line tier <=${matched.upToKm} km (${baseFeeCents} cents)`;
    }
  }

  const waived =
    input.freeDeliveryThresholdCents !== null &&
    input.freeDeliveryThresholdCents >= 0 &&
    input.subtotalCents >= input.freeDeliveryThresholdCents;

  return {
    eligible: true,
    deliveryFeeCents: waived ? 0 : baseFeeCents,
    deliveryFeeWaived: waived,
    feeRuleDescription: waived
      ? `Free delivery threshold (>=${input.freeDeliveryThresholdCents} cents)`
      : ruleDesc,
    reasonCode: null
  };
}

export interface DeliveryBranchCandidate {
  branchId: string;
  branchName: string;
  branchAddress: string;
  branchLatitude: number;
  branchLongitude: number;
  sortOrder: number;
  zoneId: string;
  zoneName: string;
  distanceKm: number;
  deliveryFeeCents: number;
  deliveryFeeWaived: boolean;
  feeRuleDescription: string;
  minOrderCents: number;
  freeDeliveryThresholdCents: number | null;
  combinedLoadPct: number;
  estimatedPrepMinutes: number;
}

/**
 * Deterministic multi-branch selection rule:
 * 1) Eligible now (open, delivery enabled, within ICT hours, under kitchen + delivery cap, items in stock)
 * 2) Lowest computed delivery fee (USD cents)
 * 3) Shortest straight-line (Haversine) distance
 * 4) Lowest combined kitchen + delivery load %
 * 5) branch sort_order ASC, then branchId ASC
 */
export function selectDeterministicBestBranch(
  candidates: DeliveryBranchCandidate[]
): DeliveryBranchCandidate | null {
  if (candidates.length === 0) {
    return null;
  }
  const sorted = [...candidates].sort((a, b) => {
    if (a.deliveryFeeCents !== b.deliveryFeeCents) {
      return a.deliveryFeeCents - b.deliveryFeeCents;
    }
    if (Math.abs(a.distanceKm - b.distanceKm) > 1e-6) {
      return a.distanceKm - b.distanceKm;
    }
    if (a.combinedLoadPct !== b.combinedLoadPct) {
      return a.combinedLoadPct - b.combinedLoadPct;
    }
    if (a.sortOrder !== b.sortOrder) {
      return a.sortOrder - b.sortOrder;
    }
    return a.branchId.localeCompare(b.branchId);
  });
  return sorted[0]!;
}

export function buildQuoteHash(input: {
  branchId: string;
  zoneId: string;
  deliveryFeeCents: number;
  subtotalCents: number;
  totalCents: number;
  latitude: number;
  longitude: number;
}): string {
  const payload = JSON.stringify({
    b: input.branchId,
    z: input.zoneId,
    f: input.deliveryFeeCents,
    s: input.subtotalCents,
    t: input.totalCents,
    lat: Number(input.latitude.toFixed(5)),
    lng: Number(input.longitude.toFixed(5))
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

export async function getOrDefaultMerchantDeliveryDefaults(db: DbOrTx, merchantId: string) {
  const [existing] = await db
    .select()
    .from(merchantDeliveryDefaults)
    .where(eq(merchantDeliveryDefaults.merchantId, merchantId))
    .limit(1);

  if (existing) {
    return existing;
  }

  return {
    merchantId,
    deliveryEnabledDefault: false,
    feeType: 'distance_tiered' as DeliveryFeeType,
    flatFeeCents: 150,
    distanceTiersJson: [
      { upToKm: 2, feeCents: 100 },
      { upToKm: 5, feeCents: 150 },
      { upToKm: 10, feeCents: 250 }
    ] as DistanceFeeTierDto[],
    minOrderCents: 300,
    freeDeliveryThresholdCents: 1500 as number | null,
    maxActiveDeliveriesPerBranch: 20,
    defaultHoursJson: { open: '07:00', close: '20:00', enabled: true } as DeliveryHoursWindowDto,
    defaultRadiusKm: 5,
    requireVehicle: true,
    requireValidDocuments: true,
    requirePreshiftSafetyCheck: true,
    pinExpiryMinutes: 120,
    locationTtlMinutes: 30,
    staleThresholdSeconds: 90,
    updatedByUserId: null as string | null,
    updatedAt: new Date()
  };
}

export async function evaluateDeliveryQuote(
  db: DbOrTx,
  params: {
    merchantId: string;
    latitude: number | null;
    longitude: number | null;
    preferredBranchId?: string | null;
    lines: CartQuoteLineInput[];
    checkoutCurrency?: SupportedCurrency;
    tipCents?: number;
    manualDiscountCents?: number;
    loyaltyDiscountCents?: number;
    passCoveredCents?: number;
    now?: Date;
  }
): Promise<DeliveryQuoteDto & { selectedCandidate: DeliveryBranchCandidate | null }> {
  const now = params.now ?? new Date();
  const pricingCtx = await loadMerchantPricingContext(db, params.merchantId);
  const checkoutCurrency: SupportedCurrency = params.checkoutCurrency === 'KHR' ? 'KHR' : 'USD';
  const exchangeRateKhrPerUsd = pricingCtx.exchangeRate.rate;
  const khrRoundingStep = pricingCtx.exchangeRate.roundingStep;

  if (params.latitude === null || params.longitude === null) {
    return {
      eligible: false,
      reasonCode: 'PIN_REQUIRED',
      reasonMessageEn:
        'Please place a pin on the map so we can verify delivery zone coverage and calculate the straight-line distance fee.',
      reasonMessageKm:
        'សូមដាក់ម្ជុលលើផែនទី ដើម្បីផ្ទៀងផ្ទាត់តំបន់ដឹកជញ្ជូន និងគណនាថ្លៃសេវាតាមចម្ងាយបន្ទាត់ត្រង់។',
      pinRequired: true,
      distanceBasis: 'straight_line_haversine',
      branchId: null,
      branchName: null,
      branchAddress: null,
      branchLatitude: null,
      branchLongitude: null,
      zoneId: null,
      zoneName: null,
      distanceKm: null,
      deliveryFeeCents: 0,
      deliveryFeeWaived: false,
      minOrderCents: 0,
      freeDeliveryThresholdCents: null,
      subtotalCents: 0,
      totalCents: 0,
      checkoutCurrency,
      checkoutTotalMinor: 0,
      exchangeRateKhrPerUsd,
      quoteHash: null,
      estimatedPrepMinutes: null,
      candidateCount: 0,
      selectedCandidate: null
    };
  }

  const defaults = await getOrDefaultMerchantDeliveryDefaults(db, params.merchantId);
  const [branches, branchConfigs, zones, activeDeliveryRows] = await Promise.all([
    db
      .select()
      .from(pickupLocations)
      .where(eq(pickupLocations.merchantId, params.merchantId))
      .orderBy(asc(pickupLocations.sortOrder), asc(pickupLocations.id)),
    db
      .select()
      .from(branchDeliveryConfigs)
      .where(eq(branchDeliveryConfigs.merchantId, params.merchantId)),
    db
      .select()
      .from(branchDeliveryZones)
      .where(
        and(eq(branchDeliveryZones.merchantId, params.merchantId), eq(branchDeliveryZones.isActive, true))
      )
      .orderBy(asc(branchDeliveryZones.priority)),
    db
      .select({
        branchId: deliveryAssignments.branchId,
        id: deliveryAssignments.id
      })
      .from(deliveryAssignments)
      .where(
        and(
          eq(deliveryAssignments.merchantId, params.merchantId),
          inArray(deliveryAssignments.status, [...ACTIVE_DELIVERY_STATUSES])
        )
      )
  ]);

  const configByBranch = new Map(branchConfigs.map((c) => [c.branchId, c]));
  const zonesByBranch = new Map<string, Array<typeof branchDeliveryZones.$inferSelect>>();
  for (const z of zones) {
    const arr = zonesByBranch.get(z.branchId) ?? [];
    arr.push(z);
    zonesByBranch.set(z.branchId, arr);
  }
  const activeDeliveryCountByBranch = new Map<string, number>();
  for (const row of activeDeliveryRows) {
    activeDeliveryCountByBranch.set(
      row.branchId,
      (activeDeliveryCountByBranch.get(row.branchId) ?? 0) + 1
    );
  }

  // First pass: find all open, delivery-enabled branches whose zone covers the pin
  const zoneMatches: Array<{
    branch: typeof pickupLocations.$inferSelect;
    config: typeof branchDeliveryConfigs.$inferSelect | undefined;
    zone: typeof branchDeliveryZones.$inferSelect;
    distanceKm: number;
    hours: DeliveryHoursWindowDto;
    maxActiveDeliveries: number;
    activeDeliveriesCount: number;
  }> = [];

  for (const branch of branches) {
    const cfg = configByBranch.get(branch.id);
    const enabled = cfg ? cfg.deliveryEnabled : defaults.deliveryEnabledDefault;
    if (!branch.isOpen || !enabled) {
      continue;
    }

    const hours = cfg?.hoursOverrideJson ?? defaults.defaultHoursJson;
    if (!isWithinPhnomPenhHours(hours, now)) {
      continue;
    }

    const branchZones = zonesByBranch.get(branch.id) ?? [];
    if (branchZones.length === 0) {
      continue;
    }

    const distanceKm = haversineDistanceKm(
      { lat: branch.latitude, lng: branch.longitude },
      { lat: params.latitude, lng: params.longitude }
    );

    const matchedZone = branchZones.find((z) => {
      if (z.zoneType === 'polygon' && Array.isArray(z.polygonJson)) {
        return isPointInPolygon({ lat: params.latitude!, lng: params.longitude! }, z.polygonJson);
      }
      const radius = z.radiusKm ?? defaults.defaultRadiusKm;
      return distanceKm <= radius;
    });

    if (!matchedZone) {
      continue;
    }

    const maxActiveDeliveries =
      cfg?.maxActiveDeliveriesOverride ?? defaults.maxActiveDeliveriesPerBranch;
    const activeDeliveriesCount = activeDeliveryCountByBranch.get(branch.id) ?? 0;

    zoneMatches.push({
      branch,
      config: cfg,
      zone: matchedZone,
      distanceKm,
      hours,
      maxActiveDeliveries,
      activeDeliveriesCount
    });
  }

  if (zoneMatches.length === 0) {
    return {
      eligible: false,
      reasonCode: 'OUT_OF_DELIVERY_ZONE',
      reasonMessageEn:
        'Sorry, this location is outside our active delivery coverage area or delivery hours.',
      reasonMessageKm:
        'សូមអភ័យទោស ទីតាំងនេះនៅក្រៅតំបន់សេវាដឹកជញ្ជូន ឬម៉ោងដឹកជញ្ជូនបច្ចុប្បន្ន។',
      pinRequired: false,
      distanceBasis: 'straight_line_haversine',
      branchId: null,
      branchName: null,
      branchAddress: null,
      branchLatitude: null,
      branchLongitude: null,
      zoneId: null,
      zoneName: null,
      distanceKm: null,
      deliveryFeeCents: 0,
      deliveryFeeWaived: false,
      minOrderCents: defaults.minOrderCents,
      freeDeliveryThresholdCents: defaults.freeDeliveryThresholdCents,
      subtotalCents: 0,
      totalCents: 0,
      checkoutCurrency,
      checkoutTotalMinor: 0,
      exchangeRateKhrPerUsd,
      quoteHash: null,
      estimatedPrepMinutes: null,
      candidateCount: 0,
      selectedCandidate: null
    };
  }

  // Sort zoneMatches by distance first and check top eligible branches (respecting preferredBranchId first if requested)
  const orderedMatches = [...zoneMatches].sort((a, b) => {
    if (params.preferredBranchId) {
      if (a.branch.id === params.preferredBranchId && b.branch.id !== params.preferredBranchId) return -1;
      if (b.branch.id === params.preferredBranchId && a.branch.id !== params.preferredBranchId) return 1;
    }
    return a.distanceKm - b.distanceKm;
  });

  const eligibleCandidates: DeliveryBranchCandidate[] = [];
  let minOrderBlock: { minOrderCents: number; subtotalCents: number } | null = null;
  let lastBlockCode: string | null = null;
  let lastBlockReason: string | null = null;
  const totalIncomingCups = params.lines.reduce((s, l) => s + l.quantity, 0);

  // Evaluate up to 8 closest matching branches to keep DB work bounded across 55 branches
  for (const match of orderedMatches.slice(0, 8)) {
    if (match.activeDeliveriesCount >= match.maxActiveDeliveries) {
      lastBlockCode = 'BRANCH_DELIVERY_AT_CAPACITY';
      lastBlockReason = `${match.branch.name} is currently at full delivery dispatch capacity.`;
      continue;
    }

    const cap = await evaluateBranchCapacity(db, {
      merchantId: params.merchantId,
      branchId: match.branch.id,
      incomingCupCount: totalIncomingCups
    });

    if (
      cap.throttleStatus === 'closed' ||
      cap.throttleStatus === 'paused' ||
      cap.throttleStatus === 'at_capacity'
    ) {
      lastBlockCode = 'BRANCH_AT_CAPACITY';
      lastBlockReason = cap.customerFeedbackEn;
      continue;
    }

    // Validate item availability & compute branch-specific subtotal
    let branchSubtotalCents = 0;
    let itemsAvailable = true;
    const breakdownItems: Array<{ lineTotalCents: number; taxCategoryCode?: string | null }> = [];

    for (const line of params.lines) {
      const loaded = await loadProductDetailBySlugOrId(db, {
        merchantId: params.merchantId,
        id: line.productId,
        branchId: match.branch.id
      });
      if (!loaded) {
        itemsAvailable = false;
        lastBlockCode = 'ITEM_UNAVAILABLE';
        lastBlockReason = `An item in your cart is unavailable at ${match.branch.name}.`;
        break;
      }

      const itemAvail = evaluateUnifiedProductAvailability({
        product: {
          id: loaded.detail.id,
          name: loaded.detail.name,
          isAvailable: loaded.detail.isAvailable || loaded.availability.isAvailable,
          isArchived: loaded.detail.isArchived,
          availableFromTime: loaded.detail.availableFromTime,
          availableUntilTime: loaded.detail.availableUntilTime,
          startsAt: loaded.detail.startsAt,
          endsAt: loaded.detail.endsAt,
          requiredEquipmentCodes: loaded.detail.requiredEquipmentCodes ?? []
        },
        branch: loaded.branch
          ? { id: loaded.branch.id, name: loaded.branch.name, isOpen: loaded.branch.isOpen }
          : null,
        branchOverrideAvailable: loaded.branchOverrideAvailable,
        restrictions: loaded.restrictions,
        equipmentStatuses: loaded.equipmentStatuses,
        ingredientStocks: loaded.ingredientStocks,
        recipeItems: loaded.recipeItems,
        optionValueIds: line.optionValueIds,
        optionQuantities: line.optionQuantities,
        quantity: line.quantity,
        now
      });

      if (!loaded.availability.isAvailable || !itemAvail.isAvailable) {
        itemsAvailable = false;
        lastBlockCode = 'ITEM_UNAVAILABLE';
        lastBlockReason =
          itemAvail.unavailableReason ??
          loaded.availability.unavailableReason ??
          `${loaded.detail.name} is unavailable at ${match.branch.name}.`;
        break;
      }

      const priced = validateAndPriceDrinkSelection({
        product: loaded.priceable,
        assignedGroups: loaded.groups,
        selectedOptionValueIds: line.optionValueIds,
        optionQuantities: line.optionQuantities,
        quantity: line.quantity
      });

      const lineTotal =
        typeof line.allocatedUnitPriceCents === 'number'
          ? line.allocatedUnitPriceCents * line.quantity
          : priced.lineTotalCents;

      branchSubtotalCents += lineTotal;
      breakdownItems.push({
        lineTotalCents: lineTotal,
        taxCategoryCode: loaded.detail.taxCategoryCode ?? null
      });
    }

    if (!itemsAvailable) {
      continue;
    }

    const effectiveFeeType =
      match.zone.feeOverrideType ?? match.config?.feeTypeOverride ?? defaults.feeType;
    const effectiveFlatFee =
      match.zone.flatFeeCentsOverride ?? match.config?.flatFeeCentsOverride ?? defaults.flatFeeCents;
    const effectiveTiers =
      match.zone.distanceTiersOverrideJson ??
      match.config?.distanceTiersOverrideJson ??
      defaults.distanceTiersJson;
    const effectiveMinOrder =
      match.zone.minOrderCentsOverride ?? match.config?.minOrderCentsOverride ?? defaults.minOrderCents;
    const effectiveFreeThreshold =
      match.zone.freeDeliveryThresholdCentsOverride !== undefined
        ? match.zone.freeDeliveryThresholdCentsOverride
        : match.config?.freeDeliveryThresholdCentsOverride !== undefined
          ? match.config.freeDeliveryThresholdCentsOverride
          : defaults.freeDeliveryThresholdCents;

    const feeEval = computeDeliveryFeeForDistance({
      feeType: effectiveFeeType,
      flatFeeCents: effectiveFlatFee,
      distanceTiers: effectiveTiers,
      minOrderCents: effectiveMinOrder,
      freeDeliveryThresholdCents: effectiveFreeThreshold,
      distanceKm: match.distanceKm,
      subtotalCents: branchSubtotalCents
    });

    if (!feeEval.eligible) {
      minOrderBlock = { minOrderCents: effectiveMinOrder, subtotalCents: branchSubtotalCents };
      continue;
    }

    const deliveryLoadPct = Math.round(
      (match.activeDeliveriesCount / Math.max(1, match.maxActiveDeliveries)) * 100
    );

    eligibleCandidates.push({
      branchId: match.branch.id,
      branchName: match.branch.name,
      branchAddress: match.branch.address,
      branchLatitude: match.branch.latitude,
      branchLongitude: match.branch.longitude,
      sortOrder: match.branch.sortOrder,
      zoneId: match.zone.id,
      zoneName: match.zone.name,
      distanceKm: Number(match.distanceKm.toFixed(2)),
      deliveryFeeCents: feeEval.deliveryFeeCents,
      deliveryFeeWaived: feeEval.deliveryFeeWaived,
      feeRuleDescription: feeEval.feeRuleDescription,
      minOrderCents: effectiveMinOrder,
      freeDeliveryThresholdCents: effectiveFreeThreshold,
      combinedLoadPct: Math.round((cap.loadPct + deliveryLoadPct) / 2),
      estimatedPrepMinutes: cap.estimatedLeadTimeMinutes
    });
  }

  const best = selectDeterministicBestBranch(eligibleCandidates);
  if (!best) {
    if (minOrderBlock) {
      const minUsd = (minOrderBlock.minOrderCents / 100).toFixed(2);
      return {
        eligible: false,
        reasonCode: 'BELOW_MIN_ORDER',
        reasonMessageEn: `Minimum order for delivery in this zone is $${minUsd}.`,
        reasonMessageKm: `ការកម្ម៉ង់អប្បបរមាសម្រាប់ដឹកជញ្ជូនក្នុងតំបន់នេះគឺ $${minUsd}។`,
        pinRequired: false,
        distanceBasis: 'straight_line_haversine',
        branchId: null,
        branchName: null,
        branchAddress: null,
        branchLatitude: null,
        branchLongitude: null,
        zoneId: null,
        zoneName: null,
        distanceKm: null,
        deliveryFeeCents: 0,
        deliveryFeeWaived: false,
        minOrderCents: minOrderBlock.minOrderCents,
        freeDeliveryThresholdCents: defaults.freeDeliveryThresholdCents,
        subtotalCents: minOrderBlock.subtotalCents,
        totalCents: minOrderBlock.subtotalCents,
        checkoutCurrency,
        checkoutTotalMinor:
          checkoutCurrency === 'KHR'
            ? convertUsdCentsToKhrRiel(minOrderBlock.subtotalCents, exchangeRateKhrPerUsd, khrRoundingStep)
            : minOrderBlock.subtotalCents,
        exchangeRateKhrPerUsd,
        quoteHash: null,
        estimatedPrepMinutes: null,
        candidateCount: 0,
        selectedCandidate: null
      };
    }

    return {
      eligible: false,
      reasonCode: lastBlockCode ?? 'NO_ELIGIBLE_DELIVERY_BRANCH',
      reasonMessageEn:
        lastBlockReason ?? 'No nearby delivery branch can fulfill all items in your bag right now.',
      reasonMessageKm: 'សាខាដឹកជញ្ជូនជិតបំផុតមិនអាចទទួលការកម្ម៉ង់នេះនៅពេលនេះទេ។',
      pinRequired: false,
      distanceBasis: 'straight_line_haversine',
      branchId: null,
      branchName: null,
      branchAddress: null,
      branchLatitude: null,
      branchLongitude: null,
      zoneId: null,
      zoneName: null,
      distanceKm: null,
      deliveryFeeCents: 0,
      deliveryFeeWaived: false,
      minOrderCents: defaults.minOrderCents,
      freeDeliveryThresholdCents: defaults.freeDeliveryThresholdCents,
      subtotalCents: 0,
      totalCents: 0,
      checkoutCurrency,
      checkoutTotalMinor: 0,
      exchangeRateKhrPerUsd,
      quoteHash: null,
      estimatedPrepMinutes: null,
      candidateCount: 0,
      selectedCandidate: null
    };
  }

  // Recompute exact breakdown for the selected branch
  let subtotalCents = 0;
  const itemsForBreakdown: Array<{ lineTotalCents: number; taxCategoryCode?: string | null }> = [];
  for (const line of params.lines) {
    const loaded = await loadProductDetailBySlugOrId(db, {
      merchantId: params.merchantId,
      id: line.productId,
      branchId: best.branchId
    });
    if (!loaded) continue;
    const priced = validateAndPriceDrinkSelection({
      product: loaded.priceable,
      assignedGroups: loaded.groups,
      selectedOptionValueIds: line.optionValueIds,
      optionQuantities: line.optionQuantities,
      quantity: line.quantity
    });
    const lineTotal =
      typeof line.allocatedUnitPriceCents === 'number'
        ? line.allocatedUnitPriceCents * line.quantity
        : priced.lineTotalCents;
    subtotalCents += lineTotal;
    itemsForBreakdown.push({
      lineTotalCents: lineTotal,
      taxCategoryCode: loaded.detail.taxCategoryCode ?? null
    });
  }

  const breakdown = calculateCheckoutBreakdown({
    currency: 'USD',
    checkoutCurrency,
    items: itemsForBreakdown,
    taxCategories: pricingCtx.taxCategories,
    defaultTaxCategoryCode: pricingCtx.policy.defaultTaxCategoryCode,
    serviceChargeBps: pricingCtx.policy.serviceChargeBps,
    serviceChargeLabel: pricingCtx.policy.serviceChargeLabel,
    allowTips: pricingCtx.policy.allowTips,
    tipCents: params.tipCents ?? 0,
    manualDiscountCents: params.manualDiscountCents ?? 0,
    deliveryFeeCents: best.deliveryFeeCents,
    exchangeRateKhrPerUsd,
    khrRoundingStep
  });

  const benefitCents = (params.passCoveredCents ?? 0) + (params.loyaltyDiscountCents ?? 0);
  const netTotalCents = Math.max(0, breakdown.totalCents - benefitCents);
  const netMinor =
    checkoutCurrency === 'KHR'
      ? convertUsdCentsToKhrRiel(netTotalCents, exchangeRateKhrPerUsd, khrRoundingStep)
      : netTotalCents;

  const quoteHash = buildQuoteHash({
    branchId: best.branchId,
    zoneId: best.zoneId,
    deliveryFeeCents: best.deliveryFeeCents,
    subtotalCents,
    totalCents: netTotalCents,
    latitude: params.latitude,
    longitude: params.longitude
  });

  return {
    eligible: true,
    reasonCode: null,
    reasonMessageEn: null,
    reasonMessageKm: null,
    pinRequired: false,
    distanceBasis: 'straight_line_haversine',
    branchId: best.branchId,
    branchName: best.branchName,
    branchAddress: best.branchAddress,
    branchLatitude: best.branchLatitude,
    branchLongitude: best.branchLongitude,
    zoneId: best.zoneId,
    zoneName: best.zoneName,
    distanceKm: best.distanceKm,
    deliveryFeeCents: best.deliveryFeeCents,
    deliveryFeeWaived: best.deliveryFeeWaived,
    minOrderCents: best.minOrderCents,
    freeDeliveryThresholdCents: best.freeDeliveryThresholdCents,
    subtotalCents,
    totalCents: netTotalCents,
    checkoutCurrency,
    checkoutTotalMinor: netMinor,
    exchangeRateKhrPerUsd,
    quoteHash,
    estimatedPrepMinutes: best.estimatedPrepMinutes,
    candidateCount: eligibleCandidates.length,
    selectedCandidate: best
  };
}

export function assertQuoteUnchanged(
  expected: {
    branchId: string;
    deliveryFeeCents: number;
    totalCents: number;
    quoteHash: string;
  },
  freshQuote: DeliveryQuoteDto
): void {
  if (!freshQuote.eligible || !freshQuote.branchId || !freshQuote.quoteHash) {
    throw conflict(
      'DELIVERY_QUOTE_CHANGED',
      freshQuote.reasonMessageEn ?? 'Delivery availability changed for this address.',
      { freshQuote }
    );
  }

  const changed =
    expected.branchId !== freshQuote.branchId ||
    expected.deliveryFeeCents !== freshQuote.deliveryFeeCents ||
    expected.totalCents !== freshQuote.totalCents ||
    expected.quoteHash !== freshQuote.quoteHash;

  if (changed) {
    throw conflict(
      'DELIVERY_QUOTE_CHANGED',
      'Delivery branch or fee changed while checking out. Please review and confirm the updated quote.',
      { freshQuote }
    );
  }
}
