import { and, desc, eq, gte, inArray, isNotNull, lt, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  DEFAULT_BRANCH_TIMEZONE,
  convertUsdCentsToKhrRiel,
  toBranchLocalDate,
  type BranchOperationsReportDto,
  type DeliveryReportDto,
  type DemandForecastReportDto,
  type DualCurrencyAmountDto,
  type InventoryMarginReportDto,
  type PaymentMethodBreakdownRowDto,
  type PeriodDeltaDto,
  type ReportDrilldownResponseDto,
  type ReportingBranchOverviewSummaryDto,
  type ReportingDrilldownKind,
  type ReportingOverviewDayBucketDto,
  type ReportingOverviewDto,
  type ReportingPeriodMetaDto,
  type SalesAndPaymentsReportDto
} from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { merchantExchangeRates, paymentVerifications } from '../../db/platformTenancySchema.js';
import { branchEquipmentStatus, branchIngredientStocks } from '../../db/catalogRecipesSchema.js';
import {
  orderExceptions,
  orderRefunds,
  posRegisterSessions
} from '../../db/operationsPosSchema.js';
import {
  inventoryCostLayerConsumptions,
  inventoryCostLayers,
  inventoryItems,
  inventoryMovements,
  inventoryWasteRecords,
  merchantInventoryPolicies
} from '../../db/inventoryProcurementSchema.js';
import {
  customerPassPurchases,
  loyaltyLedgerEntries,
  passPlans,
  passRedemptions,
  paymentSettlementClaims
} from '../../db/loyaltyPassesSchema.js';
import { checklistRuns, equipmentRepairTickets } from '../../db/staffOpsSchema.js';
import { merchantMemberships } from '../../db/platformTenancySchema.js';
import { deliveryAssignments } from '../../db/deliveryLogisticsSchema.js';
import {
  orderItemOptions,
  orderItems,
  orders,
  payments,
  pickupLocations,
  products
} from '../../db/schema.js';
import { forbidden } from '../../lib/errors.js';
import { canAccessBranch, type ResolvedMerchantAccess } from '../access/guard.js';
import {
  addIctDays,
  buildDemandForecast,
  getIctHour,
  ictLocalDateToUtcStart,
  resolveReportingWindow,
  type ForecastObservation,
  type ReportingWindowBounds
} from './forecast.js';

export type ReportingOrderBucket = 'sandbox' | 'verified' | 'pending_verification' | 'other';
export type ReportingPassBucket = 'verified' | 'pending_verification' | 'other';

export function classifyOrderForReporting(
  order: Pick<
    typeof orders.$inferSelect,
    'id' | 'paymentClassification' | 'status' | 'verificationStatus'
  >,
  ordersWithCompletedRealRefund: ReadonlySet<string>
): ReportingOrderBucket {
  if (order.paymentClassification === 'simulated_sandbox') {
    return 'sandbox';
  }
  if (order.paymentClassification !== 'real_external') {
    return 'other';
  }
  const isVerifiedReal =
    order.status !== 'pending_payment' &&
    (order.verificationStatus === 'staff_verified' ||
      (order.verificationStatus === 'reversed' && ordersWithCompletedRealRefund.has(order.id)));
  if (isVerifiedReal) {
    return 'verified';
  }
  if (
    order.status !== 'canceled' &&
    order.verificationStatus !== 'rejected' &&
    order.verificationStatus !== 'reversed'
  ) {
    return 'pending_verification';
  }
  return 'other';
}

export function classifyPassPurchaseForReporting(
  purchase: Pick<
    typeof customerPassPurchases.$inferSelect,
    'paymentClassification' | 'verificationStatus'
  >
): ReportingPassBucket {
  if ((purchase.paymentClassification as string) !== 'real_external') {
    return 'other';
  }
  if (purchase.verificationStatus === 'staff_verified' || purchase.verificationStatus === 'refunded') {
    return 'verified';
  }
  if (purchase.verificationStatus === 'unverified') {
    return 'pending_verification';
  }
  return 'other';
}

export interface FifoConsumptionRowForCoverage {
  movementId: string | null;
  itemCode: string;
  quantityConsumed: number;
  totalCostCents: number;
  layerCostStatus: string;
  layerAmbiguous: boolean;
}

export interface MovementFifoAssessment {
  hasConsumptionRows: boolean;
  isMissingAllocations: boolean;
  isPartialAllocation: boolean;
  hasUnresolvedOrAmbiguousLayer: boolean;
  isComplete: boolean;
  fifoCostCents: number;
}

const QTY_EPSILON = 1e-6;

export function evaluateMovementFifoCoverage(
  quantityDelta: number,
  consumptions: readonly FifoConsumptionRowForCoverage[]
): MovementFifoAssessment {
  const requiredQty = Math.abs(quantityDelta);
  const hasConsumptionRows = consumptions.length > 0;
  if (requiredQty <= QTY_EPSILON || !hasConsumptionRows) {
    return {
      hasConsumptionRows,
      isMissingAllocations: requiredQty > QTY_EPSILON && !hasConsumptionRows,
      isPartialAllocation: false,
      hasUnresolvedOrAmbiguousLayer: consumptions.some(
        (c) => c.layerCostStatus !== 'resolved' || c.layerAmbiguous
      ),
      isComplete: false,
      fifoCostCents: 0
    };
  }

  let allocatedQty = 0;
  let fifoCostCents = 0;
  let hasUnresolvedOrAmbiguousLayer = false;
  for (const c of consumptions) {
    allocatedQty += Math.max(0, c.quantityConsumed);
    fifoCostCents += Math.max(0, c.totalCostCents);
    if (c.layerCostStatus !== 'resolved' || c.layerAmbiguous) {
      hasUnresolvedOrAmbiguousLayer = true;
    }
  }

  const isPartialAllocation = Math.abs(allocatedQty - requiredQty) > QTY_EPSILON;
  const isComplete = !isPartialAllocation && !hasUnresolvedOrAmbiguousLayer;

  return {
    hasConsumptionRows: true,
    isMissingAllocations: false,
    isPartialAllocation,
    hasUnresolvedOrAmbiguousLayer,
    isComplete,
    fifoCostCents
  };
}

interface ExchangeRateContext {
  rateKhrPerUsd: number;
  roundingStep: number;
}

interface BranchScopeContext {
  branchId: string | null;
  branchName: string;
  branchScopeMode: 'all_branches' | 'selected_branches';
  isBusinessWide: boolean;
  emptyScope: boolean;
  allowedBranchIds: string[] | null;
  branchNames: Map<string, string>;
}

function toDualCurrency(
  usdCents: number,
  khrRiel?: number,
  rate?: ExchangeRateContext
): DualCurrencyAmountDto {
  const safeUsd = Math.round(usdCents);
  const safeKhr =
    typeof khrRiel === 'number'
      ? Math.round(khrRiel)
      : convertUsdCentsToKhrRiel(
          safeUsd,
          rate?.rateKhrPerUsd ?? 4100,
          rate?.roundingStep ?? 100
        );
  return { usdCents: safeUsd, khrRiel: safeKhr };
}

function orderAmountToKhr(
  order: Pick<
    typeof orders.$inferSelect,
    'totalCents' | 'checkoutCurrency' | 'checkoutTotalMinor' | 'exchangeRateKhrPerUsd'
  >,
  usdCents: number,
  fallbackRate: ExchangeRateContext
): number {
  if (
    usdCents === order.totalCents &&
    order.checkoutCurrency === 'KHR' &&
    order.checkoutTotalMinor > 0
  ) {
    return order.checkoutTotalMinor;
  }
  const effectiveRate = order.exchangeRateKhrPerUsd ?? fallbackRate.rateKhrPerUsd;
  return convertUsdCentsToKhrRiel(usdCents, effectiveRate, fallbackRate.roundingStep);
}

function makePeriodDelta(currentValue: number, previousValue: number): PeriodDeltaDto {
  const deltaValue = currentValue - previousValue;
  const deltaPct =
    previousValue === 0
      ? currentValue === 0
        ? 0
        : null
      : Number(((deltaValue / Math.abs(previousValue)) * 100).toFixed(1));
  return { currentValue, previousValue, deltaValue, deltaPct };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Number(sorted[mid]!.toFixed(1));
  }
  return Number(((sorted[mid - 1]! + sorted[mid]!) / 2).toFixed(1));
}

function percentile90(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9) - 1);
  return Number(sorted[idx]!.toFixed(1));
}

async function loadExchangeRateContext(db: AppDb, merchantId: string): Promise<ExchangeRateContext> {
  const [latest] = await db
    .select({
      rate: merchantExchangeRates.rate,
      roundingStep: merchantExchangeRates.roundingStep
    })
    .from(merchantExchangeRates)
    .where(
      and(
        eq(merchantExchangeRates.merchantId, merchantId),
        eq(merchantExchangeRates.fromCurrency, 'USD'),
        eq(merchantExchangeRates.toCurrency, 'KHR')
      )
    )
    .orderBy(desc(merchantExchangeRates.effectiveAt), desc(merchantExchangeRates.createdAt))
    .limit(1);

  return {
    rateKhrPerUsd: latest?.rate && latest.rate > 0 ? latest.rate : 4100,
    roundingStep: latest?.roundingStep && latest.roundingStep > 0 ? latest.roundingStep : 100
  };
}

async function resolveBranchScopeContext(
  db: AppDb,
  merchantId: string,
  access: ResolvedMerchantAccess,
  requestedBranchId?: string | null
): Promise<BranchScopeContext> {
  if (requestedBranchId && !canAccessBranch(access, requestedBranchId)) {
    throw forbidden('BRANCH_ACCESS_DENIED', 'Branch is outside your authorized scope.');
  }

  const branchRows = await db
    .select({ id: pickupLocations.id, name: pickupLocations.name })
    .from(pickupLocations)
    .where(eq(pickupLocations.merchantId, merchantId));
  const branchNames = new Map(branchRows.map((b) => [b.id, b.name]));

  if (requestedBranchId) {
    return {
      branchId: requestedBranchId,
      branchName: branchNames.get(requestedBranchId) ?? 'Kampot Coffee Branch',
      branchScopeMode: access.branchScopeMode,
      isBusinessWide: false,
      emptyScope: false,
      allowedBranchIds: [requestedBranchId],
      branchNames
    };
  }

  if (access.branchScopeMode === 'selected_branches') {
    const allowed = access.allowedBranchIds;
    const single = allowed.length === 1 ? allowed[0]! : null;
    return {
      branchId: single,
      branchName:
        allowed.length === 0
          ? 'No Assigned Branches'
          : single
            ? (branchNames.get(single) ?? 'Assigned Branch')
            : `${allowed.length} Assigned Branches`,
      branchScopeMode: 'selected_branches',
      isBusinessWide: false,
      emptyScope: allowed.length === 0,
      allowedBranchIds: allowed,
      branchNames
    };
  }

  return {
    branchId: null,
    branchName: 'All Branches (Business-Wide)',
    branchScopeMode: 'all_branches',
    isBusinessWide: true,
    emptyScope: false,
    allowedBranchIds: null,
    branchNames
  };
}

function buildPeriodMeta(
  window: ReportingWindowBounds,
  scope: BranchScopeContext,
  rate: ExchangeRateContext
): ReportingPeriodMetaDto {
  return {
    fromDate: window.fromDate,
    toDate: window.toDate,
    previousFromDate: window.previousFromDate,
    previousToDate: window.previousToDate,
    daysCount: window.daysCount,
    timezone: DEFAULT_BRANCH_TIMEZONE,
    branchId: scope.branchId,
    branchName: scope.branchName,
    branchScopeMode: scope.branchScopeMode,
    isBusinessWide: scope.isBusinessWide,
    currency: 'USD',
    exchangeRateKhrPerUsd: rate.rateKhrPerUsd,
    roundingStep: rate.roundingStep
  };
}

interface SalesWindowAggregation {
  verifiedDrinkOrderRows: Array<typeof orders.$inferSelect>;
  verifiedDrinkOrderIds: Set<string>;
  verifiedDrinkSalesUsdCents: number;
  verifiedDrinkSalesKhrRiel: number;
  drinkRefundsUsdCents: number;
  drinkRefundsKhrRiel: number;
  verifiedPrepaidPassSalesUsdCents: number;
  verifiedPrepaidPassSalesKhrRiel: number;
  prepaidPassRefundsUsdCents: number;
  prepaidPassRefundsKhrRiel: number;
  verifiedOrderCount: number;
  paidOrderCountExcludingZeroDue: number;
  zeroDollarPassOrPointsOrdersCount: number;
  subtotalUsdCents: number;
  discountUsdCents: number;
  loyaltyDiscountUsdCents: number;
  passCoveredUsdCents: number;
  serviceChargeUsdCents: number;
  exclusiveTaxUsdCents: number;
  inclusiveTaxUsdCents: number;
  tipUsdCents: number;
  pendingOrderCount: number;
  pendingOrderUsdCents: number;
  pendingOrderKhrRiel: number;
  pendingCodCount: number;
  pendingCodUsdCents: number;
  pendingCodKhrRiel: number;
  pendingPassCount: number;
  pendingPassUsdCents: number;
  pendingPassKhrRiel: number;
  sandboxOrderCount: number;
  sandboxOrderUsdCents: number;
  sandboxOrderKhrRiel: number;
  duplicateSettlementFlagsCount: number;
  ambiguousLegacyPassSettlementsCount: number;
  paymentMethodBreakdown: PaymentMethodBreakdownRowDto[];
  dailySeries: ReportingOverviewDayBucketDto[];
  branchBreakdown: ReportingBranchOverviewSummaryDto[];
  allOrdersInWindow: Array<typeof orders.$inferSelect>;
  completedRefundsInWindow: Array<{
    refund: typeof orderRefunds.$inferSelect;
    branchId: string | null;
    exchangeRateKhrPerUsd: number | null;
  }>;
}

async function computeSalesWindowAggregation(
  db: AppDb,
  merchantId: string,
  scope: BranchScopeContext,
  window: ReportingWindowBounds,
  rate: ExchangeRateContext
): Promise<SalesWindowAggregation> {
  if (scope.emptyScope) {
    return {
      verifiedDrinkOrderRows: [],
      verifiedDrinkOrderIds: new Set(),
      verifiedDrinkSalesUsdCents: 0,
      verifiedDrinkSalesKhrRiel: 0,
      drinkRefundsUsdCents: 0,
      drinkRefundsKhrRiel: 0,
      verifiedPrepaidPassSalesUsdCents: 0,
      verifiedPrepaidPassSalesKhrRiel: 0,
      prepaidPassRefundsUsdCents: 0,
      prepaidPassRefundsKhrRiel: 0,
      verifiedOrderCount: 0,
      paidOrderCountExcludingZeroDue: 0,
      zeroDollarPassOrPointsOrdersCount: 0,
      subtotalUsdCents: 0,
      discountUsdCents: 0,
      loyaltyDiscountUsdCents: 0,
      passCoveredUsdCents: 0,
      serviceChargeUsdCents: 0,
      exclusiveTaxUsdCents: 0,
      inclusiveTaxUsdCents: 0,
      tipUsdCents: 0,
      pendingOrderCount: 0,
      pendingOrderUsdCents: 0,
      pendingOrderKhrRiel: 0,
      pendingCodCount: 0,
      pendingCodUsdCents: 0,
      pendingCodKhrRiel: 0,
      pendingPassCount: 0,
      pendingPassUsdCents: 0,
      pendingPassKhrRiel: 0,
      sandboxOrderCount: 0,
      sandboxOrderUsdCents: 0,
      sandboxOrderKhrRiel: 0,
      duplicateSettlementFlagsCount: 0,
      ambiguousLegacyPassSettlementsCount: 0,
      paymentMethodBreakdown: [],
      dailySeries: window.localDates.map((localDate) => ({
        localDate,
        verifiedOrdersCount: 0,
        verifiedSalesUsdCents: 0,
        verifiedSalesKhrRiel: 0,
        refundsUsdCents: 0,
        netSalesUsdCents: 0,
        netSalesKhrRiel: 0
      })),
      branchBreakdown: [],
      allOrdersInWindow: [],
      completedRefundsInWindow: []
    };
  }

  const orderBranchFilter = scope.allowedBranchIds
    ? [inArray(orders.pickupLocationId, scope.allowedBranchIds)]
    : [];
  const passBranchFilter = scope.allowedBranchIds
    ? [inArray(customerPassPurchases.branchId, scope.allowedBranchIds)]
    : [];

  const refundTimeExpr = sql`COALESCE(${orderRefunds.completedAt}, ${orderRefunds.createdAt})`;
  const passEffectiveTimeExpr = sql`COALESCE(${customerPassPurchases.verifiedAt}, ${customerPassPurchases.createdAt})`;
  const passRefundTimeExpr = sql`COALESCE(${customerPassPurchases.refundedAt}, ${customerPassPurchases.createdAt})`;

  const [orderRows, rawRefundRows, passPurchaseRows, refundedPassRows] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.merchantId, merchantId),
          gte(orders.createdAt, window.startUtc),
          lt(orders.createdAt, window.endUtcExclusive),
          ...orderBranchFilter
        )
      ),
    db
      .select({
        refund: orderRefunds,
        branchId: orders.pickupLocationId,
        exchangeRateKhrPerUsd: orders.exchangeRateKhrPerUsd
      })
      .from(orderRefunds)
      .innerJoin(orders, eq(orders.id, orderRefunds.orderId))
      .where(
        and(
          eq(orderRefunds.merchantId, merchantId),
          eq(orderRefunds.classification, 'real_external'),
          eq(orderRefunds.status, 'completed'),
          gte(refundTimeExpr, window.startUtc),
          lt(refundTimeExpr, window.endUtcExclusive),
          ...orderBranchFilter
        )
      ),
    db
      .select()
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.merchantId, merchantId),
          gte(passEffectiveTimeExpr, window.startUtc),
          lt(passEffectiveTimeExpr, window.endUtcExclusive),
          ...passBranchFilter
        )
      ),
    db
      .select()
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.merchantId, merchantId),
          eq(customerPassPurchases.verificationStatus, 'refunded'),
          gte(passRefundTimeExpr, window.startUtc),
          lt(passRefundTimeExpr, window.endUtcExclusive),
          ...passBranchFilter
        )
      )
  ]);

  const orderIds = orderRows.map((o) => o.id);
  const [paymentRows, claimRows, verifRows, orderRefundRowsForOrders] =
    orderIds.length > 0
      ? await Promise.all([
          db
            .select()
            .from(payments)
            .where(inArray(payments.orderId, orderIds))
            .orderBy(desc(payments.createdAt)),
          db
            .select()
            .from(paymentSettlementClaims)
            .where(
              and(
                eq(paymentSettlementClaims.merchantId, merchantId),
                inArray(paymentSettlementClaims.orderId, orderIds)
              )
            ),
          db
            .select({
              orderId: paymentVerifications.orderId,
              action: paymentVerifications.action
            })
            .from(paymentVerifications)
            .where(inArray(paymentVerifications.orderId, orderIds)),
          db
            .select({
              orderId: orderRefunds.orderId,
              classification: orderRefunds.classification,
              status: orderRefunds.status
            })
            .from(orderRefunds)
            .where(inArray(orderRefunds.orderId, orderIds))
        ])
      : [[], [], [], []];

  const latestPaymentByOrderId = new Map<string, typeof payments.$inferSelect>();
  for (const p of paymentRows) {
    if (!latestPaymentByOrderId.has(p.orderId)) {
      latestPaymentByOrderId.set(p.orderId, p);
    }
  }
  const claimByOrderId = new Map<string, typeof paymentSettlementClaims.$inferSelect>();
  for (const c of claimRows) {
    if (c.orderId && !claimByOrderId.has(c.orderId)) {
      claimByOrderId.set(c.orderId, c);
    }
  }
  const ordersWithCompletedRealRefund = new Set<string>(
    orderRefundRowsForOrders
      .filter((r) => r.classification === 'real_external' && r.status === 'completed')
      .map((r) => r.orderId)
  );

  // Detect any duplicate active verify_real/record_manual ledger rows on the same order
  const seenVerifyOrders = new Set<string>();
  let duplicateSettlementFlagsCount = 0;
  for (const v of verifRows) {
    if (v.action === 'verify_real' || v.action === 'record_manual') {
      if (seenVerifyOrders.has(v.orderId)) {
        duplicateSettlementFlagsCount += 1;
      }
      seenVerifyOrders.add(v.orderId);
    }
  }

  const methodBuckets: Record<
    PaymentMethodBreakdownRowDto['method'],
    { count: number; grossUsd: number; grossKhr: number; refundUsd: number; refundKhr: number }
  > = {
    cash: { count: 0, grossUsd: 0, grossKhr: 0, refundUsd: 0, refundKhr: 0 },
    external_khqr: { count: 0, grossUsd: 0, grossKhr: 0, refundUsd: 0, refundKhr: 0 },
    cutluy: { count: 0, grossUsd: 0, grossKhr: 0, refundUsd: 0, refundKhr: 0 },
    stripe: { count: 0, grossUsd: 0, grossKhr: 0, refundUsd: 0, refundKhr: 0 },
    pass_or_points_zero_due: { count: 0, grossUsd: 0, grossKhr: 0, refundUsd: 0, refundKhr: 0 }
  };

  const dayMap = new Map<
    string,
    { orders: number; salesUsd: number; salesKhr: number; refundsUsd: number; refundsKhr: number }
  >();
  for (const ld of window.localDates) {
    dayMap.set(ld, { orders: 0, salesUsd: 0, salesKhr: 0, refundsUsd: 0, refundsKhr: 0 });
  }

  const branchMap = new Map<
    string,
    {
      verifiedOrders: number;
      salesUsd: number;
      salesKhr: number;
      refundsUsd: number;
      refundsKhr: number;
      pendingCount: number;
      pendingUsd: number;
      pendingKhr: number;
      sandboxCount: number;
      activeQueueCount: number;
    }
  >();
  const ensureBranch = (branchId: string | null) => {
    const key = branchId ?? 'unassigned';
    let b = branchMap.get(key);
    if (!b) {
      b = {
        verifiedOrders: 0,
        salesUsd: 0,
        salesKhr: 0,
        refundsUsd: 0,
        refundsKhr: 0,
        pendingCount: 0,
        pendingUsd: 0,
        pendingKhr: 0,
        sandboxCount: 0,
        activeQueueCount: 0
      };
      branchMap.set(key, b);
    }
    return b;
  };

  const verifiedDrinkOrderRows: Array<typeof orders.$inferSelect> = [];
  const verifiedDrinkOrderIds = new Set<string>();

  let verifiedDrinkSalesUsdCents = 0;
  let verifiedDrinkSalesKhrRiel = 0;
  let paidOrderCountExcludingZeroDue = 0;
  let zeroDollarPassOrPointsOrdersCount = 0;
  let subtotalUsdCents = 0;
  let discountUsdCents = 0;
  let loyaltyDiscountUsdCents = 0;
  let passCoveredUsdCents = 0;
  let serviceChargeUsdCents = 0;
  let exclusiveTaxUsdCents = 0;
  let inclusiveTaxUsdCents = 0;
  let tipUsdCents = 0;
  let pendingOrderCount = 0;
  let pendingOrderUsdCents = 0;
  let pendingOrderKhrRiel = 0;
  let pendingCodCount = 0;
  let pendingCodUsdCents = 0;
  let pendingCodKhrRiel = 0;
  let sandboxOrderCount = 0;
  let sandboxOrderUsdCents = 0;
  let sandboxOrderKhrRiel = 0;

  for (const o of orderRows) {
    const br = ensureBranch(o.pickupLocationId);
    const bucket = classifyOrderForReporting(o, ordersWithCompletedRealRefund);

    if (bucket === 'sandbox') {
      sandboxOrderCount += 1;
      br.sandboxCount += 1;
      if (o.status !== 'canceled' && o.status !== 'pending_payment') {
        sandboxOrderUsdCents += o.totalCents;
        sandboxOrderKhrRiel += orderAmountToKhr(o, o.totalCents, rate);
      }
      continue;
    }

    if (['paid', 'preparing', 'ready_for_pickup'].includes(o.status)) {
      br.activeQueueCount += 1;
    }

    if (bucket === 'verified') {
      verifiedDrinkOrderRows.push(o);
      verifiedDrinkOrderIds.add(o.id);

      const orderKhr = orderAmountToKhr(o, o.totalCents, rate);
      verifiedDrinkSalesUsdCents += o.totalCents;
      verifiedDrinkSalesKhrRiel += orderKhr;

      subtotalUsdCents += o.subtotalCents;
      discountUsdCents += o.discountCents;
      loyaltyDiscountUsdCents += o.loyaltyDiscountCents;
      passCoveredUsdCents += o.passCoveredCents;
      serviceChargeUsdCents += o.serviceChargeCents;
      exclusiveTaxUsdCents += o.exclusiveTaxCents;
      inclusiveTaxUsdCents += o.inclusiveTaxCents;
      tipUsdCents += o.tipCents;

      br.verifiedOrders += 1;
      br.salesUsd += o.totalCents;
      br.salesKhr += orderKhr;

      const localDay = toBranchLocalDate(o.createdAt, DEFAULT_BRANCH_TIMEZONE);
      const dayEntry = dayMap.get(localDay);
      if (dayEntry) {
        dayEntry.orders += 1;
        dayEntry.salesUsd += o.totalCents;
        dayEntry.salesKhr += orderKhr;
      }

      if (o.totalCents <= 0) {
        zeroDollarPassOrPointsOrdersCount += 1;
        methodBuckets.pass_or_points_zero_due.count += 1;
      } else {
        paidOrderCountExcludingZeroDue += 1;
        const claim = claimByOrderId.get(o.id);
        const latestP = latestPaymentByOrderId.get(o.id);
        const provider = claim?.canonicalProvider ?? latestP?.provider ?? 'external_khqr';
        const methodKey: PaymentMethodBreakdownRowDto['method'] =
          provider === 'cash'
            ? 'cash'
            : provider === 'cutluy'
              ? 'cutluy'
              : provider === 'stripe'
                ? 'stripe'
                : 'external_khqr';
        methodBuckets[methodKey].count += 1;
        methodBuckets[methodKey].grossUsd += o.totalCents;
        methodBuckets[methodKey].grossKhr += orderKhr;
      }
    } else if (bucket === 'pending_verification') {
      pendingOrderCount += 1;
      const khr = orderAmountToKhr(o, o.totalCents, rate);
      pendingOrderUsdCents += o.totalCents;
      pendingOrderKhrRiel += khr;
      if (o.isCod && o.codStatus !== 'handed_over_verified') {
        pendingCodCount += 1;
        pendingCodUsdCents += o.codAmountCents || o.totalCents;
        pendingCodKhrRiel += orderAmountToKhr(o, o.codAmountCents || o.totalCents, rate);
      }
      br.pendingCount += 1;
      br.pendingUsd += o.totalCents;
      br.pendingKhr += khr;
    }
  }

  let drinkRefundsUsdCents = 0;
  let drinkRefundsKhrRiel = 0;
  for (const row of rawRefundRows) {
    const r = row.refund;
    const refundKhr = convertUsdCentsToKhrRiel(
      r.amountCents,
      row.exchangeRateKhrPerUsd ?? rate.rateKhrPerUsd,
      rate.roundingStep
    );
    drinkRefundsUsdCents += r.amountCents;
    drinkRefundsKhrRiel += refundKhr;

    const methodKey: PaymentMethodBreakdownRowDto['method'] =
      r.refundMethod === 'cash'
        ? 'cash'
        : r.refundMethod === 'cutluy_khqr'
          ? 'cutluy'
          : r.refundMethod === 'stripe'
            ? 'stripe'
            : 'external_khqr';
    methodBuckets[methodKey].refundUsd += r.amountCents;
    methodBuckets[methodKey].refundKhr += refundKhr;

    const localDay = toBranchLocalDate(
      r.completedAt ?? r.createdAt,
      DEFAULT_BRANCH_TIMEZONE
    );
    const dayEntry = dayMap.get(localDay);
    if (dayEntry) {
      dayEntry.refundsUsd += r.amountCents;
      dayEntry.refundsKhr += refundKhr;
    }

    const br = ensureBranch(row.branchId);
    br.refundsUsd += r.amountCents;
    br.refundsKhr += refundKhr;
  }

  let verifiedPrepaidPassSalesUsdCents = 0;
  let verifiedPrepaidPassSalesKhrRiel = 0;
  let pendingPassCount = 0;
  let pendingPassUsdCents = 0;
  let pendingPassKhrRiel = 0;
  let ambiguousLegacyPassSettlementsCount = 0;

  for (const pp of passPurchaseRows) {
    const passBucket = classifyPassPurchaseForReporting(pp);
    if (passBucket === 'other') continue;
    const khr = convertUsdCentsToKhrRiel(pp.amountCents, rate.rateKhrPerUsd, rate.roundingStep);
    if (passBucket === 'verified') {
      verifiedPrepaidPassSalesUsdCents += pp.amountCents;
      verifiedPrepaidPassSalesKhrRiel += khr;
      if (
        pp.settlementReviewStatus === 'ambiguous_legacy_review_required' ||
        pp.refundReviewStatus === 'ambiguous_legacy_review_required'
      ) {
        ambiguousLegacyPassSettlementsCount += 1;
      }
      const methodKey: PaymentMethodBreakdownRowDto['method'] =
        pp.paymentMethod === 'cash'
          ? 'cash'
          : pp.paymentMethod === 'cutluy_khqr'
            ? 'cutluy'
            : 'external_khqr';
      methodBuckets[methodKey].count += 1;
      methodBuckets[methodKey].grossUsd += pp.amountCents;
      methodBuckets[methodKey].grossKhr += khr;

      const localDay = toBranchLocalDate(
        pp.verifiedAt ?? pp.createdAt,
        DEFAULT_BRANCH_TIMEZONE
      );
      const dayEntry = dayMap.get(localDay);
      if (dayEntry) {
        dayEntry.salesUsd += pp.amountCents;
        dayEntry.salesKhr += khr;
      }
      const br = ensureBranch(pp.branchId);
      br.salesUsd += pp.amountCents;
      br.salesKhr += khr;
    } else if (passBucket === 'pending_verification') {
      pendingPassCount += 1;
      pendingPassUsdCents += pp.amountCents;
      pendingPassKhrRiel += khr;
      const br = ensureBranch(pp.branchId);
      br.pendingCount += 1;
      br.pendingUsd += pp.amountCents;
      br.pendingKhr += khr;
    }
  }

  let prepaidPassRefundsUsdCents = 0;
  let prepaidPassRefundsKhrRiel = 0;
  for (const pp of refundedPassRows) {
    if ((pp.paymentClassification as string) !== 'real_external') continue;
    const khr = convertUsdCentsToKhrRiel(pp.amountCents, rate.rateKhrPerUsd, rate.roundingStep);
    prepaidPassRefundsUsdCents += pp.amountCents;
    prepaidPassRefundsKhrRiel += khr;
    const rMethod = pp.refundMethod ?? pp.paymentMethod;
    const methodKey: PaymentMethodBreakdownRowDto['method'] =
      rMethod === 'cash'
        ? 'cash'
        : rMethod === 'cutluy_khqr'
          ? 'cutluy'
          : 'external_khqr';
    methodBuckets[methodKey].refundUsd += pp.amountCents;
    methodBuckets[methodKey].refundKhr += khr;

    const localDay = toBranchLocalDate(
      pp.refundedAt ?? pp.createdAt,
      DEFAULT_BRANCH_TIMEZONE
    );
    const dayEntry = dayMap.get(localDay);
    if (dayEntry) {
      dayEntry.refundsUsd += pp.amountCents;
      dayEntry.refundsKhr += khr;
    }
    const br = ensureBranch(pp.branchId);
    br.refundsUsd += pp.amountCents;
    br.refundsKhr += khr;
  }

  const paymentMethodMeta: Array<{
    method: PaymentMethodBreakdownRowDto['method'];
    labelEn: string;
    labelKh: string;
  }> = [
    { method: 'cash', labelEn: 'Counter Cash', labelKh: 'សាច់ប្រាក់នៅបញ្ជរ' },
    { method: 'external_khqr', labelEn: 'External KHQR / Bank', labelKh: 'KHQR ខាងក្រៅ / ធនាគារ' },
    { method: 'cutluy', labelEn: 'CutLuy Bakong KHQR', labelKh: 'CutLuy Bakong KHQR' },
    { method: 'stripe', labelEn: 'Stripe Card / Wallet', labelKh: 'កាត Stripe' },
    {
      method: 'pass_or_points_zero_due',
      labelEn: 'Prepaid Pass / Loyalty ($0.00 Due)',
      labelKh: 'Pass ឬ ពិន្ទុ ($0.00 ត្រូវបង់)'
    }
  ];

  const paymentMethodBreakdown: PaymentMethodBreakdownRowDto[] = paymentMethodMeta.map((m) => {
    const b = methodBuckets[m.method];
    return {
      method: m.method,
      labelEn: m.labelEn,
      labelKh: m.labelKh,
      orderOrPurchaseCount: b.count,
      grossAmount: toDualCurrency(b.grossUsd, b.grossKhr, rate),
      refundedAmount: toDualCurrency(b.refundUsd, b.refundKhr, rate),
      netAmount: toDualCurrency(b.grossUsd - b.refundUsd, b.grossKhr - b.refundKhr, rate)
    };
  });

  const dailySeries: ReportingOverviewDayBucketDto[] = window.localDates.map((localDate) => {
    const d = dayMap.get(localDate)!;
    return {
      localDate,
      verifiedOrdersCount: d.orders,
      verifiedSalesUsdCents: d.salesUsd,
      verifiedSalesKhrRiel: d.salesKhr,
      refundsUsdCents: d.refundsUsd,
      netSalesUsdCents: d.salesUsd - d.refundsUsd,
      netSalesKhrRiel: d.salesKhr - d.refundsKhr
    };
  });

  const branchBreakdown: ReportingBranchOverviewSummaryDto[] = Array.from(branchMap.entries())
    .map(([bId, b]) => ({
      branchId: bId,
      branchName:
        bId === 'unassigned'
          ? 'Unassigned Branch'
          : (scope.branchNames.get(bId) ?? 'Kampot Coffee Branch'),
      verifiedOrdersCount: b.verifiedOrders,
      verifiedSales: toDualCurrency(b.salesUsd, b.salesKhr, rate),
      refunds: toDualCurrency(b.refundsUsd, b.refundsKhr, rate),
      netSales: toDualCurrency(b.salesUsd - b.refundsUsd, b.salesKhr - b.refundsKhr, rate),
      pendingVerificationCount: b.pendingCount,
      pendingVerificationAmount: toDualCurrency(b.pendingUsd, b.pendingKhr, rate),
      sandboxCount: b.sandboxCount,
      activeQueueCount: b.activeQueueCount
    }))
    .sort((a, b) => b.netSales.usdCents - a.netSales.usdCents);

  return {
    verifiedDrinkOrderRows,
    verifiedDrinkOrderIds,
    verifiedDrinkSalesUsdCents,
    verifiedDrinkSalesKhrRiel,
    drinkRefundsUsdCents,
    drinkRefundsKhrRiel,
    verifiedPrepaidPassSalesUsdCents,
    verifiedPrepaidPassSalesKhrRiel,
    prepaidPassRefundsUsdCents,
    prepaidPassRefundsKhrRiel,
    verifiedOrderCount: verifiedDrinkOrderRows.length,
    paidOrderCountExcludingZeroDue,
    zeroDollarPassOrPointsOrdersCount,
    subtotalUsdCents,
    discountUsdCents,
    loyaltyDiscountUsdCents,
    passCoveredUsdCents,
    serviceChargeUsdCents,
    exclusiveTaxUsdCents,
    inclusiveTaxUsdCents,
    tipUsdCents,
    pendingOrderCount,
    pendingOrderUsdCents,
    pendingOrderKhrRiel,
    pendingCodCount,
    pendingCodUsdCents,
    pendingCodKhrRiel,
    pendingPassCount,
    pendingPassUsdCents,
    pendingPassKhrRiel,
    sandboxOrderCount,
    sandboxOrderUsdCents,
    sandboxOrderKhrRiel,
    duplicateSettlementFlagsCount,
    ambiguousLegacyPassSettlementsCount,
    paymentMethodBreakdown,
    dailySeries,
    branchBreakdown,
    allOrdersInWindow: orderRows,
    completedRefundsInWindow: rawRefundRows
  };
}

export async function getOverviewReport(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    fromDate?: string;
    toDate?: string;
    branchId?: string;
    now?: Date;
  }
): Promise<ReportingOverviewDto> {
  const canViewFinancials = params.access.permissions.has('reports.revenue.read');
  const window = resolveReportingWindow({
    fromDate: params.fromDate,
    toDate: params.toDate,
    defaultDays: 7,
    now: params.now
  });
  const prevWindow = resolveReportingWindow({
    fromDate: window.previousFromDate,
    toDate: window.previousToDate,
    defaultDays: window.daysCount,
    now: params.now
  });

  const [scope, rate, prodRows] = await Promise.all([
    resolveBranchScopeContext(db, params.merchantId, params.access, params.branchId),
    loadExchangeRateContext(db, params.merchantId),
    db
      .select({ id: products.id, isAvailable: products.isAvailable, isArchived: products.isArchived })
      .from(products)
      .where(and(eq(products.merchantId, params.merchantId), eq(products.isArchived, false)))
  ]);

  const [cur, prev] = await Promise.all([
    computeSalesWindowAggregation(db, params.merchantId, scope, window, rate),
    computeSalesWindowAggregation(db, params.merchantId, scope, prevWindow, rate)
  ]);

  const curVerifiedSalesUsd = cur.verifiedDrinkSalesUsdCents + cur.verifiedPrepaidPassSalesUsdCents;
  const curVerifiedSalesKhr = cur.verifiedDrinkSalesKhrRiel + cur.verifiedPrepaidPassSalesKhrRiel;
  const curRefundsUsd = cur.drinkRefundsUsdCents + cur.prepaidPassRefundsUsdCents;
  const curRefundsKhr = cur.drinkRefundsKhrRiel + cur.prepaidPassRefundsKhrRiel;
  const curNetUsd = curVerifiedSalesUsd - curRefundsUsd;
  const curNetKhr = curVerifiedSalesKhr - curRefundsKhr;

  const prevVerifiedSalesUsd =
    prev.verifiedDrinkSalesUsdCents + prev.verifiedPrepaidPassSalesUsdCents;
  const prevRefundsUsd = prev.drinkRefundsUsdCents + prev.prepaidPassRefundsUsdCents;
  const prevNetUsd = prevVerifiedSalesUsd - prevRefundsUsd;

  const curAovUsd =
    cur.paidOrderCountExcludingZeroDue > 0
      ? Math.round(cur.verifiedDrinkSalesUsdCents / cur.paidOrderCountExcludingZeroDue)
      : 0;
  const prevAovUsd =
    prev.paidOrderCountExcludingZeroDue > 0
      ? Math.round(prev.verifiedDrinkSalesUsdCents / prev.paidOrderCountExcludingZeroDue)
      : 0;

  let activePaid = 0;
  let activePreparing = 0;
  let activeReady = 0;
  let completedPickupsCount = 0;
  let canceledCount = 0;
  let noShowCount = 0;
  let web = 0;
  let telegram = 0;
  let pos = 0;

  for (const o of cur.allOrdersInWindow) {
    if (o.paymentClassification === 'simulated_sandbox') {
      continue;
    }
    if (o.status === 'paid') activePaid += 1;
    else if (o.status === 'preparing') activePreparing += 1;
    else if (o.status === 'ready_for_pickup') activeReady += 1;
    else if (o.status === 'completed') completedPickupsCount += 1;
    else if (o.status === 'canceled') canceledCount += 1;
    if (o.noShowAt) noShowCount += 1;

    if (o.sourcePlatform === 'telegram') telegram += 1;
    else if (o.sourcePlatform === 'pos') pos += 1;
    else web += 1;
  }

  const verifiedOrderIdsArr = Array.from(cur.verifiedDrinkOrderIds);
  const itemRows =
    verifiedOrderIdsArr.length > 0
      ? await db
          .select()
          .from(orderItems)
          .where(inArray(orderItems.orderId, verifiedOrderIdsArr))
      : [];

  const orderById = new Map(cur.verifiedDrinkOrderRows.map((o) => [o.id, o]));
  const topProdMap = new Map<
    string,
    { productId: string | null; productName: string; unitsSold: number; usd: number; khr: number }
  >();
  for (const item of itemRows) {
    const order = orderById.get(item.orderId);
    const key = item.productId ?? item.productNameSnapshot;
    const entry = topProdMap.get(key) ?? {
      productId: item.productId ?? null,
      productName: item.productNameSnapshot,
      unitsSold: 0,
      usd: 0,
      khr: 0
    };
    entry.unitsSold += item.quantity;
    entry.usd += item.lineTotalCentsSnapshot;
    entry.khr += order
      ? orderAmountToKhr(order, item.lineTotalCentsSnapshot, rate)
      : convertUsdCentsToKhrRiel(item.lineTotalCentsSnapshot, rate.rateKhrPerUsd, rate.roundingStep);
    topProdMap.set(key, entry);
  }

  const topProducts = Array.from(topProdMap.values())
    .sort((a, b) => b.unitsSold - a.unitsSold || b.usd - a.usd)
    .slice(0, 6)
    .map((p) => ({
      productId: p.productId,
      productName: p.productName,
      unitsSold: p.unitsSold,
      revenue: canViewFinancials ? toDualCurrency(p.usd, p.khr, rate) : null
    }));

  return {
    period: buildPeriodMeta(window, scope, rate),
    canViewFinancials,
    kpis: {
      verifiedSales: canViewFinancials
        ? toDualCurrency(curVerifiedSalesUsd, curVerifiedSalesKhr, rate)
        : null,
      refunds: canViewFinancials ? toDualCurrency(curRefundsUsd, curRefundsKhr, rate) : null,
      netSales: canViewFinancials ? toDualCurrency(curNetUsd, curNetKhr, rate) : null,
      verifiedOrdersCount: cur.verifiedOrderCount,
      averageOrderValue: canViewFinancials ? toDualCurrency(curAovUsd, undefined, rate) : null,
      activeQueueCount: activePaid + activePreparing + activeReady,
      activeQueueBreakdown: {
        paid: activePaid,
        preparing: activePreparing,
        readyForPickup: activeReady
      },
      completedPickupsCount,
      canceledCount,
      noShowCount,
      pendingVerificationCount: cur.pendingOrderCount + cur.pendingPassCount,
      pendingVerificationAmount: canViewFinancials
        ? toDualCurrency(
            cur.pendingOrderUsdCents + cur.pendingPassUsdCents,
            cur.pendingOrderKhrRiel + cur.pendingPassKhrRiel,
            rate
          )
        : null,
      sandboxOrdersCount: cur.sandboxOrderCount,
      sandboxAmount: canViewFinancials
        ? toDualCurrency(cur.sandboxOrderUsdCents, cur.sandboxOrderKhrRiel, rate)
        : null,
      zeroDollarPassOrPointsOrdersCount: cur.zeroDollarPassOrPointsOrdersCount
    },
    deltas: {
      verifiedOrdersCount: makePeriodDelta(cur.verifiedOrderCount, prev.verifiedOrderCount),
      verifiedSalesUsdCents: canViewFinancials
        ? makePeriodDelta(curVerifiedSalesUsd, prevVerifiedSalesUsd)
        : null,
      netSalesUsdCents: canViewFinancials ? makePeriodDelta(curNetUsd, prevNetUsd) : null,
      averageOrderValueUsdCents: canViewFinancials ? makePeriodDelta(curAovUsd, prevAovUsd) : null
    },
    dailyTrend: canViewFinancials
      ? cur.dailySeries
      : cur.dailySeries.map((d) => ({
          localDate: d.localDate,
          verifiedOrdersCount: d.verifiedOrdersCount,
          verifiedSalesUsdCents: null,
          verifiedSalesKhrRiel: null,
          refundsUsdCents: null,
          netSalesUsdCents: null,
          netSalesKhrRiel: null
        })),
    channelSplit: { web, telegram, pos, total: web + telegram + pos },
    catalogAvailability: {
      totalProducts: prodRows.length,
      soldOutProducts: prodRows.filter((p) => !p.isAvailable).length
    },
    topProducts,
    branchBreakdown: canViewFinancials ? cur.branchBreakdown : []
  };
}

export async function getSalesAndPaymentsReport(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    fromDate?: string;
    toDate?: string;
    branchId?: string;
    now?: Date;
  }
): Promise<SalesAndPaymentsReportDto> {
  const window = resolveReportingWindow({
    fromDate: params.fromDate,
    toDate: params.toDate,
    defaultDays: 7,
    now: params.now
  });
  const prevWindow = resolveReportingWindow({
    fromDate: window.previousFromDate,
    toDate: window.previousToDate,
    defaultDays: window.daysCount,
    now: params.now
  });

  const [scope, rate] = await Promise.all([
    resolveBranchScopeContext(db, params.merchantId, params.access, params.branchId),
    loadExchangeRateContext(db, params.merchantId)
  ]);

  const [cur, prev] = await Promise.all([
    computeSalesWindowAggregation(db, params.merchantId, scope, window, rate),
    computeSalesWindowAggregation(db, params.merchantId, scope, prevWindow, rate)
  ]);

  const verifiedOrderIdsArr = Array.from(cur.verifiedDrinkOrderIds);
  const itemRows =
    verifiedOrderIdsArr.length > 0
      ? await db
          .select()
          .from(orderItems)
          .where(inArray(orderItems.orderId, verifiedOrderIdsArr))
      : [];

  const orderItemIds = itemRows.map((i) => i.id);
  const optionRows =
    orderItemIds.length > 0
      ? await db
          .select()
          .from(orderItemOptions)
          .where(inArray(orderItemOptions.orderItemId, orderItemIds))
      : [];

  const orderById = new Map(cur.verifiedDrinkOrderRows.map((o) => [o.id, o]));
  const itemById = new Map(itemRows.map((i) => [i.id, i]));

  const prodPerfMap = new Map<
    string,
    {
      productId: string | null;
      productName: string;
      quantitySold: number;
      grossUsd: number;
      grossKhr: number;
      discountUsd: number;
      orderIds: Set<string>;
    }
  >();

  for (const item of itemRows) {
    const order = orderById.get(item.orderId);
    const key = item.productId ?? item.productNameSnapshot;
    const entry = prodPerfMap.get(key) ?? {
      productId: item.productId ?? null,
      productName: item.productNameSnapshot,
      quantitySold: 0,
      grossUsd: 0,
      grossKhr: 0,
      discountUsd: 0,
      orderIds: new Set()
    };
    entry.quantitySold += item.quantity;
    entry.grossUsd += item.lineTotalCentsSnapshot;
    entry.grossKhr += order
      ? orderAmountToKhr(order, item.lineTotalCentsSnapshot, rate)
      : convertUsdCentsToKhrRiel(item.lineTotalCentsSnapshot, rate.rateKhrPerUsd, rate.roundingStep);
    entry.discountUsd += item.allocatedDiscountCentsSnapshot;
    entry.orderIds.add(item.orderId);
    prodPerfMap.set(key, entry);
  }

  const productPerformance = Array.from(prodPerfMap.values())
    .map((p) => {
      const netUsd = Math.max(0, p.grossUsd - p.discountUsd);
      const netKhr = convertUsdCentsToKhrRiel(netUsd, rate.rateKhrPerUsd, rate.roundingStep);
      return {
        productId: p.productId,
        productName: p.productName,
        quantitySold: p.quantitySold,
        grossItemRevenue: toDualCurrency(p.grossUsd, p.grossKhr, rate),
        allocatedDiscountCents: p.discountUsd,
        netItemRevenue: toDualCurrency(netUsd, netKhr, rate),
        orderCount: p.orderIds.size
      };
    })
    .sort((a, b) => b.netItemRevenue.usdCents - a.netItemRevenue.usdCents || b.quantitySold - a.quantitySold);

  const modMap = new Map<
    string,
    {
      optionValueId: string | null;
      groupName: string;
      optionLabel: string;
      timesSelected: number;
      totalQuantity: number;
      deltaUsd: number;
      deltaKhr: number;
    }
  >();

  for (const opt of optionRows) {
    const parentItem = itemById.get(opt.orderItemId);
    const order = parentItem ? orderById.get(parentItem.orderId) : undefined;
    const itemQty = parentItem?.quantity ?? 1;
    const totalModQty = opt.quantity * itemQty;
    const modDeltaUsd = opt.priceDeltaCentsSnapshot * totalModQty;
    const modDeltaKhr = order
      ? orderAmountToKhr(order, modDeltaUsd, rate)
      : convertUsdCentsToKhrRiel(modDeltaUsd, rate.rateKhrPerUsd, rate.roundingStep);

    const key = `${opt.groupNameSnapshot}::${opt.optionLabelSnapshot}`;
    const entry = modMap.get(key) ?? {
      optionValueId: opt.optionValueId ?? null,
      groupName: opt.groupNameSnapshot,
      optionLabel: opt.optionLabelSnapshot,
      timesSelected: 0,
      totalQuantity: 0,
      deltaUsd: 0,
      deltaKhr: 0
    };
    entry.timesSelected += 1;
    entry.totalQuantity += totalModQty;
    entry.deltaUsd += modDeltaUsd;
    entry.deltaKhr += modDeltaKhr;
    modMap.set(key, entry);
  }

  const modifierPerformance = Array.from(modMap.values())
    .map((m) => ({
      optionValueId: m.optionValueId,
      groupName: m.groupName,
      optionLabel: m.optionLabel,
      timesSelected: m.timesSelected,
      totalQuantity: m.totalQuantity,
      deltaRevenue: toDualCurrency(m.deltaUsd, m.deltaKhr, rate)
    }))
    .sort((a, b) => b.timesSelected - a.timesSelected || b.deltaRevenue.usdCents - a.deltaRevenue.usdCents);

  const totalVerifiedSalesUsd = cur.verifiedDrinkSalesUsdCents + cur.verifiedPrepaidPassSalesUsdCents;
  const totalVerifiedSalesKhr = cur.verifiedDrinkSalesKhrRiel + cur.verifiedPrepaidPassSalesKhrRiel;
  const totalRefundsUsd = cur.drinkRefundsUsdCents + cur.prepaidPassRefundsUsdCents;
  const totalRefundsKhr = cur.drinkRefundsKhrRiel + cur.prepaidPassRefundsKhrRiel;

  const prevTotalVerifiedUsd =
    prev.verifiedDrinkSalesUsdCents + prev.verifiedPrepaidPassSalesUsdCents;
  const prevTotalRefundsUsd = prev.drinkRefundsUsdCents + prev.prepaidPassRefundsUsdCents;

  const curAovUsd =
    cur.paidOrderCountExcludingZeroDue > 0
      ? Math.round(cur.verifiedDrinkSalesUsdCents / cur.paidOrderCountExcludingZeroDue)
      : 0;
  const prevAovUsd =
    prev.paidOrderCountExcludingZeroDue > 0
      ? Math.round(prev.verifiedDrinkSalesUsdCents / prev.paidOrderCountExcludingZeroDue)
      : 0;

  return {
    period: buildPeriodMeta(window, scope, rate),
    summary: {
      verifiedDrinkSales: toDualCurrency(
        cur.verifiedDrinkSalesUsdCents,
        cur.verifiedDrinkSalesKhrRiel,
        rate
      ),
      drinkRefunds: toDualCurrency(cur.drinkRefundsUsdCents, cur.drinkRefundsKhrRiel, rate),
      netDrinkSales: toDualCurrency(
        cur.verifiedDrinkSalesUsdCents - cur.drinkRefundsUsdCents,
        cur.verifiedDrinkSalesKhrRiel - cur.drinkRefundsKhrRiel,
        rate
      ),
      verifiedPrepaidPassSales: toDualCurrency(
        cur.verifiedPrepaidPassSalesUsdCents,
        cur.verifiedPrepaidPassSalesKhrRiel,
        rate
      ),
      prepaidPassRefunds: toDualCurrency(
        cur.prepaidPassRefundsUsdCents,
        cur.prepaidPassRefundsKhrRiel,
        rate
      ),
      netPrepaidPassSales: toDualCurrency(
        cur.verifiedPrepaidPassSalesUsdCents - cur.prepaidPassRefundsUsdCents,
        cur.verifiedPrepaidPassSalesKhrRiel - cur.prepaidPassRefundsKhrRiel,
        rate
      ),
      totalVerifiedSales: toDualCurrency(totalVerifiedSalesUsd, totalVerifiedSalesKhr, rate),
      totalRefunds: toDualCurrency(totalRefundsUsd, totalRefundsKhr, rate),
      totalNetSales: toDualCurrency(
        totalVerifiedSalesUsd - totalRefundsUsd,
        totalVerifiedSalesKhr - totalRefundsKhr,
        rate
      ),
      verifiedOrderCount: cur.verifiedOrderCount,
      paidOrderCountExcludingZeroDue: cur.paidOrderCountExcludingZeroDue,
      zeroDollarPassOrPointsOrdersCount: cur.zeroDollarPassOrPointsOrdersCount,
      averageOrderValue: toDualCurrency(curAovUsd, undefined, rate),
      subtotal: toDualCurrency(cur.subtotalUsdCents, undefined, rate),
      discount: toDualCurrency(cur.discountUsdCents, undefined, rate),
      loyaltyDiscount: toDualCurrency(cur.loyaltyDiscountUsdCents, undefined, rate),
      passCovered: toDualCurrency(cur.passCoveredUsdCents, undefined, rate),
      serviceCharge: toDualCurrency(cur.serviceChargeUsdCents, undefined, rate),
      exclusiveTax: toDualCurrency(cur.exclusiveTaxUsdCents, undefined, rate),
      inclusiveTax: toDualCurrency(cur.inclusiveTaxUsdCents, undefined, rate),
      tips: toDualCurrency(cur.tipUsdCents, undefined, rate),
      pendingVerificationOrderCount: cur.pendingOrderCount,
      pendingVerificationOrderAmount: toDualCurrency(
        cur.pendingOrderUsdCents,
        cur.pendingOrderKhrRiel,
        rate
      ),
      pendingVerificationPassCount: cur.pendingPassCount,
      pendingVerificationPassAmount: toDualCurrency(
        cur.pendingPassUsdCents,
        cur.pendingPassKhrRiel,
        rate
      ),
      pendingCodCount: cur.pendingCodCount,
      pendingCodAmount: toDualCurrency(cur.pendingCodUsdCents, cur.pendingCodKhrRiel, rate),
      sandboxOrderCount: cur.sandboxOrderCount,
      sandboxOrderAmount: toDualCurrency(cur.sandboxOrderUsdCents, cur.sandboxOrderKhrRiel, rate),
      duplicateSettlementClaimsPreventedOrFlagged: cur.duplicateSettlementFlagsCount,
      ambiguousLegacyPassSettlementsCount: cur.ambiguousLegacyPassSettlementsCount
    },
    previousPeriodComparison: {
      verifiedOrderCount: makePeriodDelta(cur.verifiedOrderCount, prev.verifiedOrderCount),
      totalVerifiedSalesUsdCents: makePeriodDelta(totalVerifiedSalesUsd, prevTotalVerifiedUsd),
      totalRefundsUsdCents: makePeriodDelta(totalRefundsUsd, prevTotalRefundsUsd),
      totalNetSalesUsdCents: makePeriodDelta(
        totalVerifiedSalesUsd - totalRefundsUsd,
        prevTotalVerifiedUsd - prevTotalRefundsUsd
      ),
      averageOrderValueUsdCents: makePeriodDelta(curAovUsd, prevAovUsd)
    },
    paymentMethodBreakdown: cur.paymentMethodBreakdown,
    dailySeries: cur.dailySeries,
    productPerformance,
    modifierPerformance,
    branchBreakdown: cur.branchBreakdown
  };
}

export async function getBranchOperationsReport(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    fromDate?: string;
    toDate?: string;
    branchId?: string;
    now?: Date;
  }
): Promise<BranchOperationsReportDto> {
  const canViewFinancials = params.access.permissions.has('reports.revenue.read');
  const window = resolveReportingWindow({
    fromDate: params.fromDate,
    toDate: params.toDate,
    defaultDays: 7,
    now: params.now
  });
  const prevWindow = resolveReportingWindow({
    fromDate: window.previousFromDate,
    toDate: window.previousToDate,
    defaultDays: window.daysCount,
    now: params.now
  });

  const [scope, rate] = await Promise.all([
    resolveBranchScopeContext(db, params.merchantId, params.access, params.branchId),
    loadExchangeRateContext(db, params.merchantId)
  ]);

  if (scope.emptyScope) {
    return {
      period: buildPeriodMeta(window, scope, rate),
      canViewFinancials,
      privacyNotice:
        'Payroll tables (staff_timesheets, tip_pool_allocations) and confidential staff performance evaluations are strictly excluded.',
      hourlyVolume: Array.from({ length: 24 }, (_, hour) => ({
        hour,
        label: `${String(hour).padStart(2, '0')}:00`,
        totalOrders: 0,
        verifiedOrders: 0,
        webOrders: 0,
        telegramOrders: 0,
        posOrders: 0
      })),
      channelVolume: { web: 0, telegram: 0, pos: 0, total: 0 },
      timingMetrics: {
        prepSampleCount: 0,
        avgPrepMinutes: null,
        medianPrepMinutes: null,
        p90PrepMinutes: null,
        pickupWaitSampleCount: 0,
        avgPickupWaitMinutes: null,
        medianPickupWaitMinutes: null
      },
      exceptionsAndCancellations: {
        totalOrdersInPeriod: 0,
        completedCount: 0,
        canceledCount: 0,
        cancellationRatePct: 0,
        noShowCount: 0,
        noShowRatePct: 0,
        exceptionsCount: 0,
        topCancelReasons: []
      },
      registerDiscrepancies: {
        sessionsClosedCount: 0,
        sessionsPendingApprovalCount: 0,
        sessionsWithDiscrepancyCount: 0,
        totalAbsDiscrepancy: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        netDiscrepancy: canViewFinancials ? toDualCurrency(0, 0, rate) : null
      },
      checklistCompliance: {
        totalRunsCount: 0,
        completedOrApprovedCount: 0,
        missedCount: 0,
        overdueOpenCount: 0,
        completionRatePct: null
      },
      equipmentDowntime: {
        ticketsOpenedCount: 0,
        ticketsClosedCount: 0,
        openOutOfServiceTicketsCount: 0,
        currentlyOutOfServiceUnitsCount: 0,
        recordedDowntimeMinutes: 0,
        telemetryNote:
          'Simulated software telemetry and repair ticket records only; physical espresso/grinder hardware commissioning pending.'
      },
      previousPeriodComparison: {
        totalOrders: makePeriodDelta(0, 0),
        canceledCount: makePeriodDelta(0, 0),
        noShowCount: makePeriodDelta(0, 0),
        missedChecklistsCount: makePeriodDelta(0, 0)
      }
    };
  }

  const orderBranchFilter = scope.allowedBranchIds
    ? [inArray(orders.pickupLocationId, scope.allowedBranchIds)]
    : [];
  const branchIdFilter = <T extends { branchId: unknown }>(col: T['branchId']) =>
    scope.allowedBranchIds ? [inArray(col as never, scope.allowedBranchIds)] : [];

  const [
    orderRows,
    prevOrderRows,
    exceptionRows,
    registerRows,
    checklistRows,
    prevChecklistRows,
    ticketRows,
    equipStatusRows
  ] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.merchantId, params.merchantId),
          gte(orders.createdAt, window.startUtc),
          lt(orders.createdAt, window.endUtcExclusive),
          ...orderBranchFilter
        )
      ),
    db
      .select({
        id: orders.id,
        status: orders.status,
        noShowAt: orders.noShowAt,
        paymentClassification: orders.paymentClassification
      })
      .from(orders)
      .where(
        and(
          eq(orders.merchantId, params.merchantId),
          gte(orders.createdAt, prevWindow.startUtc),
          lt(orders.createdAt, prevWindow.endUtcExclusive),
          ...orderBranchFilter
        )
      ),
    db
      .select()
      .from(orderExceptions)
      .where(
        and(
          eq(orderExceptions.merchantId, params.merchantId),
          gte(orderExceptions.createdAt, window.startUtc),
          lt(orderExceptions.createdAt, window.endUtcExclusive),
          ...branchIdFilter(orderExceptions.branchId)
        )
      ),
    db
      .select()
      .from(posRegisterSessions)
      .where(
        and(
          eq(posRegisterSessions.merchantId, params.merchantId),
          isNotNull(posRegisterSessions.closedAt),
          gte(posRegisterSessions.closedAt, window.startUtc),
          lt(posRegisterSessions.closedAt, window.endUtcExclusive),
          ...branchIdFilter(posRegisterSessions.branchId)
        )
      ),
    db
      .select()
      .from(checklistRuns)
      .where(
        and(
          eq(checklistRuns.merchantId, params.merchantId),
          gte(checklistRuns.localRunDate, window.fromDate),
          lte(checklistRuns.localRunDate, window.toDate),
          ...branchIdFilter(checklistRuns.branchId)
        )
      ),
    db
      .select({ status: checklistRuns.status })
      .from(checklistRuns)
      .where(
        and(
          eq(checklistRuns.merchantId, params.merchantId),
          gte(checklistRuns.localRunDate, prevWindow.fromDate),
          lte(checklistRuns.localRunDate, prevWindow.toDate),
          ...branchIdFilter(checklistRuns.branchId)
        )
      ),
    db
      .select()
      .from(equipmentRepairTickets)
      .where(
        and(
          eq(equipmentRepairTickets.merchantId, params.merchantId),
          lt(equipmentRepairTickets.createdAt, window.endUtcExclusive),
          or(
            sql`${equipmentRepairTickets.closedAt} IS NULL`,
            gte(equipmentRepairTickets.closedAt, window.startUtc)
          ),
          ...branchIdFilter(equipmentRepairTickets.branchId)
        )
      ),
    db
      .select()
      .from(branchEquipmentStatus)
      .where(
        and(
          eq(branchEquipmentStatus.merchantId, params.merchantId),
          ...branchIdFilter(branchEquipmentStatus.branchId)
        )
      )
  ]);

  const hourlyVolume = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, '0')}:00`,
    totalOrders: 0,
    verifiedOrders: 0,
    webOrders: 0,
    telegramOrders: 0,
    posOrders: 0
  }));

  let web = 0;
  let telegram = 0;
  let pos = 0;
  let completedCount = 0;
  let canceledCount = 0;
  let noShowCount = 0;
  const prepMinutesList: number[] = [];
  const pickupWaitMinutesList: number[] = [];
  const cancelReasonCounts = new Map<string, number>();

  const nonSandboxOrders = orderRows.filter((o) => o.paymentClassification !== 'simulated_sandbox');
  for (const o of nonSandboxOrders) {
    const h = getIctHour(o.createdAt);
    const bucket = hourlyVolume[h]!;
    bucket.totalOrders += 1;
    if (o.verificationStatus === 'staff_verified' && o.status !== 'pending_payment') {
      bucket.verifiedOrders += 1;
    }
    if (o.sourcePlatform === 'telegram') {
      telegram += 1;
      bucket.telegramOrders += 1;
    } else if (o.sourcePlatform === 'pos') {
      pos += 1;
      bucket.posOrders += 1;
    } else {
      web += 1;
      bucket.webOrders += 1;
    }

    if (o.status === 'completed') completedCount += 1;
    if (o.status === 'canceled') {
      canceledCount += 1;
      const reason = (o.cancelReason ?? 'Unspecified reason').trim() || 'Unspecified reason';
      cancelReasonCounts.set(reason, (cancelReasonCounts.get(reason) ?? 0) + 1);
    }
    if (o.noShowAt) noShowCount += 1;

    if (o.readyAt) {
      const startRef = o.acceptedAt ?? o.paidAt ?? o.createdAt;
      const mins = (o.readyAt.getTime() - startRef.getTime()) / 60_000;
      if (mins >= 0 && mins <= 1440) {
        prepMinutesList.push(mins);
      }
      if (o.handoffCompletedAt) {
        const waitMins = (o.handoffCompletedAt.getTime() - o.readyAt.getTime()) / 60_000;
        if (waitMins >= 0 && waitMins <= 1440) {
          pickupWaitMinutesList.push(waitMins);
        }
      }
    }
  }

  const totalOrdersInPeriod = nonSandboxOrders.length;
  const topCancelReasons = Array.from(cancelReasonCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  let sessionsPendingApprovalCount = 0;
  let sessionsWithDiscrepancyCount = 0;
  let totalAbsDiscrepancyUsd = 0;
  let netDiscrepancyUsd = 0;
  for (const reg of registerRows) {
    if (reg.status === 'closed_discrepancy_pending') {
      sessionsPendingApprovalCount += 1;
    }
    const diff = reg.discrepancyCents ?? 0;
    if (diff !== 0) {
      sessionsWithDiscrepancyCount += 1;
      totalAbsDiscrepancyUsd += Math.abs(diff);
      netDiscrepancyUsd += diff;
    }
  }

  const nowMs = (params.now ?? new Date()).getTime();
  let completedOrApprovedCount = 0;
  let missedCount = 0;
  let overdueOpenCount = 0;
  for (const cr of checklistRows) {
    if (cr.status === 'completed' || cr.status === 'reviewed_approved') {
      completedOrApprovedCount += 1;
    }
    if (cr.status === 'missed') {
      missedCount += 1;
    } else if (
      ['pending', 'acknowledged', 'in_progress'].includes(cr.status) &&
      cr.dueAt.getTime() < nowMs
    ) {
      overdueOpenCount += 1;
    }
  }

  const windowStartMs = window.startUtc.getTime();
  const windowEndCapMs = Math.min(nowMs, window.endUtcExclusive.getTime());
  let ticketsOpenedCount = 0;
  let ticketsClosedCount = 0;
  let openOutOfServiceTicketsCount = 0;
  let recordedDowntimeMinutes = 0;

  for (const t of ticketRows) {
    if (t.createdAt.getTime() >= windowStartMs && t.createdAt.getTime() < window.endUtcExclusive.getTime()) {
      ticketsOpenedCount += 1;
    }
    if (
      t.closedAt &&
      t.closedAt.getTime() >= windowStartMs &&
      t.closedAt.getTime() < window.endUtcExclusive.getTime()
    ) {
      ticketsClosedCount += 1;
    }
    if (t.status !== 'closed' && t.takesEquipmentOutOfService) {
      openOutOfServiceTicketsCount += 1;
    }
    if (t.takesEquipmentOutOfService) {
      const effStart = Math.max(t.createdAt.getTime(), windowStartMs);
      const effEnd = Math.min(t.closedAt ? t.closedAt.getTime() : windowEndCapMs, windowEndCapMs);
      if (effEnd > effStart) {
        recordedDowntimeMinutes += Math.round((effEnd - effStart) / 60_000);
      }
    }
  }

  const currentlyOutOfServiceUnitsCount = equipStatusRows.filter(
    (e) => !e.isOperational || e.maintenanceRestrictionActive
  ).length;

  const prevNonSandbox = prevOrderRows.filter((o) => o.paymentClassification !== 'simulated_sandbox');
  const prevCanceledCount = prevNonSandbox.filter((o) => o.status === 'canceled').length;
  const prevNoShowCount = prevNonSandbox.filter((o) => Boolean(o.noShowAt)).length;
  const prevMissedChecklists = prevChecklistRows.filter((c) => c.status === 'missed').length;

  const avgPrepMinutes =
    prepMinutesList.length > 0
      ? Number((prepMinutesList.reduce((a, b) => a + b, 0) / prepMinutesList.length).toFixed(1))
      : null;
  const avgPickupWaitMinutes =
    pickupWaitMinutesList.length > 0
      ? Number(
          (
            pickupWaitMinutesList.reduce((a, b) => a + b, 0) / pickupWaitMinutesList.length
          ).toFixed(1)
        )
      : null;

  return {
    period: buildPeriodMeta(window, scope, rate),
    canViewFinancials,
    privacyNotice:
      'Payroll tables (staff_timesheets, tip_pool_allocations) and confidential staff performance evaluations are strictly excluded.',
    hourlyVolume,
    channelVolume: { web, telegram, pos, total: web + telegram + pos },
    timingMetrics: {
      prepSampleCount: prepMinutesList.length,
      avgPrepMinutes,
      medianPrepMinutes: median(prepMinutesList),
      p90PrepMinutes: percentile90(prepMinutesList),
      pickupWaitSampleCount: pickupWaitMinutesList.length,
      avgPickupWaitMinutes,
      medianPickupWaitMinutes: median(pickupWaitMinutesList)
    },
    exceptionsAndCancellations: {
      totalOrdersInPeriod,
      completedCount,
      canceledCount,
      cancellationRatePct:
        totalOrdersInPeriod > 0
          ? Number(((canceledCount / totalOrdersInPeriod) * 100).toFixed(1))
          : 0,
      noShowCount,
      noShowRatePct:
        totalOrdersInPeriod > 0 ? Number(((noShowCount / totalOrdersInPeriod) * 100).toFixed(1)) : 0,
      exceptionsCount: exceptionRows.length,
      topCancelReasons
    },
    registerDiscrepancies: {
      sessionsClosedCount: registerRows.length,
      sessionsPendingApprovalCount,
      sessionsWithDiscrepancyCount,
      totalAbsDiscrepancy: canViewFinancials
        ? toDualCurrency(totalAbsDiscrepancyUsd, undefined, rate)
        : null,
      netDiscrepancy: canViewFinancials
        ? toDualCurrency(netDiscrepancyUsd, undefined, rate)
        : null
    },
    checklistCompliance: {
      totalRunsCount: checklistRows.length,
      completedOrApprovedCount,
      missedCount,
      overdueOpenCount,
      completionRatePct:
        checklistRows.length > 0
          ? Number(((completedOrApprovedCount / checklistRows.length) * 100).toFixed(1))
          : null
    },
    equipmentDowntime: {
      ticketsOpenedCount,
      ticketsClosedCount,
      openOutOfServiceTicketsCount,
      currentlyOutOfServiceUnitsCount,
      recordedDowntimeMinutes,
      telemetryNote:
        'Simulated software telemetry and repair ticket records only; physical espresso/grinder hardware commissioning pending.'
    },
    previousPeriodComparison: {
      totalOrders: makePeriodDelta(totalOrdersInPeriod, prevNonSandbox.length),
      canceledCount: makePeriodDelta(canceledCount, prevCanceledCount),
      noShowCount: makePeriodDelta(noShowCount, prevNoShowCount),
      missedChecklistsCount: makePeriodDelta(missedCount, prevMissedChecklists)
    }
  };
}

export async function getInventoryMarginReport(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    fromDate?: string;
    toDate?: string;
    branchId?: string;
    now?: Date;
  }
): Promise<InventoryMarginReportDto> {
  const canViewFinancials = params.access.permissions.has('reports.revenue.read');
  const window = resolveReportingWindow({
    fromDate: params.fromDate,
    toDate: params.toDate,
    defaultDays: 7,
    now: params.now
  });

  const [scope, rate, policyRows, itemCatalogRows] = await Promise.all([
    resolveBranchScopeContext(db, params.merchantId, params.access, params.branchId),
    loadExchangeRateContext(db, params.merchantId),
    db
      .select({ valuationPolicyStatus: merchantInventoryPolicies.valuationPolicyStatus })
      .from(merchantInventoryPolicies)
      .where(eq(merchantInventoryPolicies.merchantId, params.merchantId))
      .limit(1),
    db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.merchantId, params.merchantId))
  ]);

  const valuationPolicyStatus =
    policyRows[0]?.valuationPolicyStatus ?? 'configured_staging_pending_finance_signoff';

  if (scope.emptyScope) {
    return {
      period: buildPeriodMeta(window, scope, rate),
      canViewFinancials,
      valuationPolicyStatus,
      marginSummary: {
        status: 'unavailable',
        marginBasis: 'unavailable',
        netVerifiedDrinkRevenue: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        costedOrdersNetRevenue: null,
        costedOrdersFifoCogs: null,
        recordedFifoCogs: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        grossMargin: null,
        grossMarginPct: null,
        verifiedDrinkOrdersCount: 0,
        costedVerifiedDrinkOrdersCount: 0,
        uncostedVerifiedDrinkOrdersCount: 0,
        costCoveragePct: null,
        partialCoverageBreakdown: {
          missingMovementsCount: 0,
          missingAllocationsCount: 0,
          partialAllocationsCount: 0,
          unresolvedLayerOrdersCount: 0,
          zeroCostCompleteOrdersCount: 0
        },
        unresolvedOpeningCostItemsCount: 0,
        unresolvedOpeningCostLayersCount: 0,
        unresolvedOpeningCostInventoryQuantity: 0,
        warningMessageEn: null,
        warningMessageKh: null
      },
      ingredientUsage: [],
      wasteByReason: [],
      totalWasteCost: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
      stockAlerts: [],
      loyaltyAndPasses: {
        pointsEarned: 0,
        pointsRedeemed: 0,
        pointsReversed: 0,
        stampsEarned: 0,
        stampsRedeemed: 0,
        loyaltyDiscountGranted: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        passDrinksReservedOrFinalized: 0,
        passDrinksFinalized: 0,
        passDrinksForfeited: 0,
        passDrinksReversedOrReleased: 0,
        passCoveredValue: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        passUpgradeCharges: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        verifiedPassPurchasesCount: 0,
        verifiedPassPurchasesAmount: canViewFinancials ? toDualCurrency(0, 0, rate) : null
      }
    };
  }

  const branchIdFilter = <T>(col: T) =>
    scope.allowedBranchIds ? [inArray(col as never, scope.allowedBranchIds)] : [];

  const [
    salesAgg,
    movementRows,
    wasteRows,
    stockRows,
    unresolvedLayerRows,
    loyaltyRows,
    passRedemptionRows,
    passPurchaseRows
  ] = await Promise.all([
    computeSalesWindowAggregation(db, params.merchantId, scope, window, rate),
    db
      .select()
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.merchantId, params.merchantId),
          gte(inventoryMovements.createdAt, window.startUtc),
          lt(inventoryMovements.createdAt, window.endUtcExclusive),
          ...branchIdFilter(inventoryMovements.branchId)
        )
      ),
    db
      .select()
      .from(inventoryWasteRecords)
      .where(
        and(
          eq(inventoryWasteRecords.merchantId, params.merchantId),
          gte(inventoryWasteRecords.createdAt, window.startUtc),
          lt(inventoryWasteRecords.createdAt, window.endUtcExclusive),
          ...branchIdFilter(inventoryWasteRecords.branchId)
        )
      ),
    db
      .select()
      .from(branchIngredientStocks)
      .where(
        and(
          eq(branchIngredientStocks.merchantId, params.merchantId),
          eq(branchIngredientStocks.isTrackingEnabled, true),
          ...branchIdFilter(branchIngredientStocks.branchId)
        )
      ),
    db
      .select()
      .from(inventoryCostLayers)
      .where(
        and(
          eq(inventoryCostLayers.merchantId, params.merchantId),
          or(
            eq(inventoryCostLayers.costStatus, 'unresolved_opening_cost'),
            eq(inventoryCostLayers.ambiguousOpeningBalance, true)
          ),
          ...branchIdFilter(inventoryCostLayers.branchId)
        )
      ),
    db
      .select()
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, params.merchantId),
          gte(loyaltyLedgerEntries.createdAt, window.startUtc),
          lt(loyaltyLedgerEntries.createdAt, window.endUtcExclusive),
          ...branchIdFilter(loyaltyLedgerEntries.branchId)
        )
      ),
    db
      .select()
      .from(passRedemptions)
      .where(
        and(
          eq(passRedemptions.merchantId, params.merchantId),
          gte(passRedemptions.reservedAt, window.startUtc),
          lt(passRedemptions.reservedAt, window.endUtcExclusive),
          ...branchIdFilter(passRedemptions.branchId)
        )
      ),
    db
      .select()
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.merchantId, params.merchantId),
          gte(
            sql`COALESCE(${customerPassPurchases.verifiedAt}, ${customerPassPurchases.createdAt})`,
            window.startUtc
          ),
          lt(
            sql`COALESCE(${customerPassPurchases.verifiedAt}, ${customerPassPurchases.createdAt})`,
            window.endUtcExclusive
          ),
          ...branchIdFilter(customerPassPurchases.branchId)
        )
      )
  ]);

  const itemByCode = new Map(itemCatalogRows.map((it) => [it.itemCode, it]));

  // Look up FIFO layer consumptions linked to window consumption movements + verified orders
  const verifiedOrderIds = Array.from(salesAgg.verifiedDrinkOrderIds);
  const verifiedOrderConsumeMoves =
    verifiedOrderIds.length > 0
      ? await db
          .select()
          .from(inventoryMovements)
          .where(
            and(
              eq(inventoryMovements.merchantId, params.merchantId),
              inArray(inventoryMovements.orderId, verifiedOrderIds),
              eq(inventoryMovements.movementType, 'order_consume')
            )
          )
      : [];

  const consumeMoveIds = Array.from(
    new Set([
      ...movementRows
        .filter((m) => m.movementType === 'order_consume' || m.movementType === 'batch_consume')
        .map((m) => m.id),
      ...verifiedOrderConsumeMoves.map((m) => m.id)
    ])
  );

  const consumptionLayerRows: FifoConsumptionRowForCoverage[] =
    consumeMoveIds.length > 0
      ? await db
          .select({
            movementId: inventoryCostLayerConsumptions.movementId,
            itemCode: inventoryCostLayerConsumptions.itemCode,
            quantityConsumed: inventoryCostLayerConsumptions.quantityConsumed,
            totalCostCents: inventoryCostLayerConsumptions.totalCostCents,
            layerCostStatus: inventoryCostLayers.costStatus,
            layerAmbiguous: inventoryCostLayers.ambiguousOpeningBalance
          })
          .from(inventoryCostLayerConsumptions)
          .innerJoin(
            inventoryCostLayers,
            eq(inventoryCostLayers.id, inventoryCostLayerConsumptions.layerId)
          )
          .where(inArray(inventoryCostLayerConsumptions.movementId, consumeMoveIds))
      : [];

  const consumptionsByMoveId = new Map<string, FifoConsumptionRowForCoverage[]>();
  const unresolvedItemCodesFromConsumptions = new Set<string>();
  for (const cl of consumptionLayerRows) {
    if (cl.movementId) {
      const arr = consumptionsByMoveId.get(cl.movementId) ?? [];
      arr.push(cl);
      consumptionsByMoveId.set(cl.movementId, arr);
    }
    if (cl.layerCostStatus !== 'resolved' || cl.layerAmbiguous) {
      unresolvedItemCodesFromConsumptions.add(cl.itemCode);
    }
  }

  const allConsumeMovesMap = new Map<string, typeof inventoryMovements.$inferSelect>();
  for (const m of movementRows) {
    if (m.movementType === 'order_consume' || m.movementType === 'batch_consume') {
      allConsumeMovesMap.set(m.id, m);
    }
  }
  for (const m of verifiedOrderConsumeMoves) {
    allConsumeMovesMap.set(m.id, m);
  }
  const assessmentByMoveId = new Map<string, MovementFifoAssessment>();
  for (const m of allConsumeMovesMap.values()) {
    assessmentByMoveId.set(
      m.id,
      evaluateMovementFifoCoverage(m.quantityDelta, consumptionsByMoveId.get(m.id) ?? [])
    );
  }

  // Ingredient usage aggregation in window
  const usageMap = new Map<
    string,
    {
      itemCode: string;
      itemName: string;
      unit: string;
      consumedQty: number;
      wastedQty: number;
      fifoCostCents: number;
      hasUnresolved: boolean;
    }
  >();

  for (const m of movementRows) {
    if (m.movementType !== 'order_consume' && m.movementType !== 'batch_consume') {
      continue;
    }
    const catItem = itemByCode.get(m.itemCode);
    const assessment = assessmentByMoveId.get(m.id);
    const entry = usageMap.get(m.itemCode) ?? {
      itemCode: m.itemCode,
      itemName: catItem?.name ?? m.itemCode,
      unit: catItem?.baseUnit ?? 'g',
      consumedQty: 0,
      wastedQty: 0,
      fifoCostCents: 0,
      hasUnresolved:
        catItem?.costStatus === 'unresolved_opening_cost' ||
        unresolvedItemCodesFromConsumptions.has(m.itemCode)
    };
    const absQty = Math.abs(m.quantityDelta);
    entry.consumedQty += absQty;
    entry.fifoCostCents += assessment?.hasConsumptionRows ? assessment.fifoCostCents : 0;
    if (!assessment?.isComplete) {
      entry.hasUnresolved = true;
    }
    usageMap.set(m.itemCode, entry);
  }

  const wasteReasonMap = new Map<
    string,
    { reason: string; recordCount: number; totalQty: number; totalCostCents: number }
  >();
  let totalWasteCostCents = 0;

  for (const w of wasteRows) {
    totalWasteCostCents += w.totalCostCents;
    const rw = wasteReasonMap.get(w.reason) ?? {
      reason: w.reason,
      recordCount: 0,
      totalQty: 0,
      totalCostCents: 0
    };
    rw.recordCount += 1;
    rw.totalQty += w.quantity;
    rw.totalCostCents += w.totalCostCents;
    wasteReasonMap.set(w.reason, rw);

    if (!usageMap.has(w.itemCode)) {
      const catItem = itemByCode.get(w.itemCode);
      usageMap.set(w.itemCode, {
        itemCode: w.itemCode,
        itemName: w.itemName,
        unit: w.unit,
        consumedQty: 0,
        wastedQty: w.quantity,
        fifoCostCents: 0,
        hasUnresolved: catItem?.costStatus === 'unresolved_opening_cost'
      });
    } else {
      usageMap.get(w.itemCode)!.wastedQty += w.quantity;
    }
  }

  const ingredientUsage = Array.from(usageMap.values())
    .map((u) => ({
      itemCode: u.itemCode,
      itemName: u.itemName,
      unit: u.unit,
      consumedQuantity: Number(u.consumedQty.toFixed(2)),
      wastedQuantity: Number(u.wastedQty.toFixed(2)),
      recordedFifoCost: canViewFinancials
        ? toDualCurrency(u.fifoCostCents, undefined, rate)
        : null,
      hasUnresolvedOpeningCost: u.hasUnresolved
    }))
    .sort((a, b) => {
      const aCost = a.recordedFifoCost?.usdCents ?? 0;
      const bCost = b.recordedFifoCost?.usdCents ?? 0;
      return bCost - aCost || b.consumedQuantity - a.consumedQuantity;
    });

  const wasteByReason = Array.from(wasteReasonMap.values())
    .map((w) => ({
      reason: w.reason,
      recordCount: w.recordCount,
      totalQuantitySummary: Number(w.totalQty.toFixed(2)),
      totalCost: canViewFinancials ? toDualCurrency(w.totalCostCents, undefined, rate) : null
    }))
    .sort((a, b) => (b.totalCost?.usdCents ?? 0) - (a.totalCost?.usdCents ?? 0));

  // Stockouts & low stock
  const stockAlerts = stockRows
    .map((s) => {
      const cat = itemByCode.get(s.ingredientCode);
      const reorderPoint = cat?.reorderPoint ?? 0;
      const available = Number((s.onHandQuantity - s.reservedQuantity).toFixed(2));
      const isOut = available <= 0;
      const isLow = !isOut && reorderPoint > 0 && available <= reorderPoint;
      if (!isOut && !isLow) return null;
      return {
        branchId: s.branchId,
        branchName: scope.branchNames.get(s.branchId) ?? 'Kampot Coffee Branch',
        itemCode: s.ingredientCode,
        itemName: s.ingredientName,
        unit: s.unit,
        onHandQuantity: Number(s.onHandQuantity.toFixed(2)),
        reservedQuantity: Number(s.reservedQuantity.toFixed(2)),
        availableQuantity: available,
        reorderPoint,
        status: isOut ? ('stockout' as const) : ('low_stock' as const)
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
    .sort((a, b) => (a.status === b.status ? a.availableQuantity - b.availableQuantity : a.status === 'stockout' ? -1 : 1));

  // Gross margin calculation over verified paid drink orders (excluding canceled)
  const verifiedDrinkOrdersForMargin = salesAgg.verifiedDrinkOrderRows.filter(
    (o) => o.status !== 'canceled' && o.totalCents > 0
  );
  const movesByOrder = new Map<string, Array<typeof inventoryMovements.$inferSelect>>();
  for (const m of verifiedOrderConsumeMoves) {
    if (!m.orderId) continue;
    const list = movesByOrder.get(m.orderId) ?? [];
    list.push(m);
    movesByOrder.set(m.orderId, list);
  }

  const refundsByOrderIdInWindow = new Map<string, number>();
  for (const rr of salesAgg.completedRefundsInWindow) {
    refundsByOrderIdInWindow.set(
      rr.refund.orderId,
      (refundsByOrderIdInWindow.get(rr.refund.orderId) ?? 0) + rr.refund.amountCents
    );
  }

  let recordedFifoCogsUsdCents = 0;
  let costedVerifiedDrinkOrdersCount = 0;
  let uncostedVerifiedDrinkOrdersCount = 0;
  let costedOrdersNetUsdCents = 0;
  let costedOrdersNetKhrRiel = 0;
  let costedOrdersFifoCogsUsdCents = 0;
  let missingMovementsCount = 0;
  let missingAllocationsCount = 0;
  let partialAllocationsCount = 0;
  let unresolvedLayerOrdersCount = 0;
  let zeroCostCompleteOrdersCount = 0;

  for (const o of verifiedDrinkOrdersForMargin) {
    const oMoves = movesByOrder.get(o.id) ?? [];
    if (oMoves.length === 0) {
      uncostedVerifiedDrinkOrdersCount += 1;
      missingMovementsCount += 1;
      continue;
    }

    let orderFifoCogs = 0;
    let orderMissingAllocations = false;
    let orderPartialAllocations = false;
    let orderUnresolvedLayer = false;

    for (const m of oMoves) {
      const a = assessmentByMoveId.get(m.id)!;
      orderFifoCogs += a.fifoCostCents;
      if (a.isMissingAllocations) orderMissingAllocations = true;
      if (a.isPartialAllocation) orderPartialAllocations = true;
      if (a.hasUnresolvedOrAmbiguousLayer) orderUnresolvedLayer = true;
    }
    recordedFifoCogsUsdCents += orderFifoCogs;

    const orderComplete =
      !orderMissingAllocations && !orderPartialAllocations && !orderUnresolvedLayer;
    if (!orderComplete) {
      uncostedVerifiedDrinkOrdersCount += 1;
      if (orderMissingAllocations) missingAllocationsCount += 1;
      if (orderPartialAllocations) partialAllocationsCount += 1;
      if (orderUnresolvedLayer) unresolvedLayerOrdersCount += 1;
      continue;
    }

    costedVerifiedDrinkOrdersCount += 1;
    costedOrdersFifoCogsUsdCents += orderFifoCogs;
    if (orderFifoCogs === 0) {
      zeroCostCompleteOrdersCount += 1;
    }

    const orderRefundUsd = Math.min(o.totalCents, refundsByOrderIdInWindow.get(o.id) ?? 0);
    const orderGrossKhr = orderAmountToKhr(o, o.totalCents, rate);
    const orderRefundKhr = convertUsdCentsToKhrRiel(
      orderRefundUsd,
      o.exchangeRateKhrPerUsd ?? rate.rateKhrPerUsd,
      rate.roundingStep
    );
    costedOrdersNetUsdCents += o.totalCents - orderRefundUsd;
    costedOrdersNetKhrRiel += orderGrossKhr - orderRefundKhr;
  }

  const netVerifiedDrinkUsdCents =
    salesAgg.verifiedDrinkSalesUsdCents - salesAgg.drinkRefundsUsdCents;
  const netVerifiedDrinkKhrRiel =
    salesAgg.verifiedDrinkSalesKhrRiel - salesAgg.drinkRefundsKhrRiel;

  const unresolvedOpeningCostItemsCount = itemCatalogRows.filter(
    (i) => i.isActive && i.costStatus === 'unresolved_opening_cost'
  ).length;
  const activeUnresolvedLayers = unresolvedLayerRows.filter((l) => l.remainingQuantity > 0);
  const unresolvedOpeningCostLayersCount = activeUnresolvedLayers.length;
  const unresolvedOpeningCostInventoryQuantity = Number(
    activeUnresolvedLayers.reduce((sum, l) => sum + l.remainingQuantity, 0).toFixed(2)
  );

  const verifiedDrinkOrdersCount = verifiedDrinkOrdersForMargin.length;
  const costCoveragePct =
    verifiedDrinkOrdersCount > 0
      ? Number(((costedVerifiedDrinkOrdersCount / verifiedDrinkOrdersCount) * 100).toFixed(1))
      : null;

  let marginStatus: 'complete' | 'partial_missing_costs' | 'unavailable' = 'complete';
  let marginBasis: 'complete_period' | 'costed_subset_only' | 'unavailable' = 'complete_period';
  let warningMessageEn: string | null = null;
  let warningMessageKh: string | null = null;

  if (verifiedDrinkOrdersCount === 0 || costedVerifiedDrinkOrdersCount === 0) {
    marginStatus = 'unavailable';
    marginBasis = 'unavailable';
    if (verifiedDrinkOrdersCount > 0) {
      warningMessageEn = `Margin unavailable: 0 of ${verifiedDrinkOrdersCount} verified drink orders have complete FIFO layer cost allocations (${unresolvedOpeningCostItemsCount} catalog items / ${unresolvedOpeningCostLayersCount} stock layers carry unresolved opening costs).`;
      warningMessageKh = `មិនអាចគណនាប្រាក់ចំណេញដុលបានទេ៖ 0 នៃ ${verifiedDrinkOrdersCount} កម្ម៉ង់មានថ្លៃដើម FIFO ពេញលេញ (${unresolvedOpeningCostItemsCount} មុខទំនិញ និង ${unresolvedOpeningCostLayersCount} ស្រទាប់ស្តុកមិនទាន់កំណត់ថ្លៃដើមដំបូង)។`;
    }
  } else if (
    uncostedVerifiedDrinkOrdersCount > 0 ||
    unresolvedOpeningCostLayersCount > 0 ||
    unresolvedOpeningCostItemsCount > 0
  ) {
    marginStatus = 'partial_missing_costs';
    marginBasis = uncostedVerifiedDrinkOrdersCount > 0 ? 'costed_subset_only' : 'complete_period';
    if (uncostedVerifiedDrinkOrdersCount > 0) {
      warningMessageEn = `Partial margin on costed subset only (${costCoveragePct}% coverage: ${costedVerifiedDrinkOrdersCount}/${verifiedDrinkOrdersCount} verified orders): excludes ${uncostedVerifiedDrinkOrdersCount} order(s) with missing, partial, or unresolved FIFO cost allocations.`;
      warningMessageKh = `ប្រាក់ចំណេញផ្នែកខ្លះគិតតែលើការកម្ម៉ង់ដែលមានថ្លៃដើម (${costCoveragePct}% — ${costedVerifiedDrinkOrdersCount}/${verifiedDrinkOrdersCount} កម្ម៉ង់)៖ ដកចេញ ${uncostedVerifiedDrinkOrdersCount} កម្ម៉ង់ដែលខ្វះ ឬមិនទាន់ពេញលេញថ្លៃដើម FIFO។`;
    } else {
      warningMessageEn = `100% of verified drink orders have complete FIFO allocations, while ${unresolvedOpeningCostItemsCount} catalog item(s) / ${unresolvedOpeningCostLayersCount} active layer(s) still carry unresolved opening costs.`;
      warningMessageKh = `១០០% នៃការកម្ម៉ង់មានថ្លៃដើម FIFO ពេញលេញ ប៉ុន្តែនៅសល់ ${unresolvedOpeningCostItemsCount} មុខទំនិញ / ${unresolvedOpeningCostLayersCount} ស្រទាប់ស្តុកមិនទាន់កំណត់ថ្លៃដើមដំបូង។`;
    }
  }

  const hasComputableMargin = marginStatus !== 'unavailable' && costedVerifiedDrinkOrdersCount > 0;
  const grossMarginUsdCents = costedOrdersNetUsdCents - costedOrdersFifoCogsUsdCents;
  const grossMarginKhrRiel =
    costedOrdersNetKhrRiel -
    convertUsdCentsToKhrRiel(costedOrdersFifoCogsUsdCents, rate.rateKhrPerUsd, rate.roundingStep);

  // Loyalty & drink pass ledger aggregation
  let pointsEarned = 0;
  let pointsRedeemed = 0;
  let pointsReversed = 0;
  let stampsEarned = 0;
  let stampsRedeemed = 0;

  for (const le of loyaltyRows) {
    if (le.pointsDelta > 0) {
      if (le.entryType === 'redeem_release') {
        pointsReversed += le.pointsDelta;
      } else {
        pointsEarned += le.pointsDelta;
      }
    } else if (le.pointsDelta < 0) {
      if (le.entryType === 'redeem_reserve' || le.entryType === 'redeem_finalize') {
        pointsRedeemed += Math.abs(le.pointsDelta);
      } else if (le.entryType === 'refund_clawback') {
        pointsReversed += Math.abs(le.pointsDelta);
      }
    }
    if (le.stampsDelta > 0) {
      stampsEarned += le.stampsDelta;
    } else if (le.stampsDelta < 0 && le.entryType === 'stamp_reward_claim') {
      stampsRedeemed += Math.abs(le.stampsDelta);
    }
  }

  let passDrinksReservedOrFinalized = 0;
  let passDrinksFinalized = 0;
  let passDrinksForfeited = 0;
  let passDrinksReversedOrReleased = 0;
  let passCoveredValueUsd = 0;
  let passUpgradeChargesUsd = 0;

  for (const pr of passRedemptionRows) {
    if (pr.status === 'finalized') {
      passDrinksFinalized += pr.drinksCount;
      passDrinksReservedOrFinalized += pr.drinksCount;
      passCoveredValueUsd += pr.coveredAmountCents;
      passUpgradeChargesUsd += pr.upgradeChargeCents;
    } else if (pr.status === 'reserved') {
      passDrinksReservedOrFinalized += pr.drinksCount;
      passCoveredValueUsd += pr.coveredAmountCents;
      passUpgradeChargesUsd += pr.upgradeChargeCents;
    } else if (pr.status === 'forfeited') {
      passDrinksForfeited += pr.drinksCount;
    } else {
      passDrinksReversedOrReleased += pr.drinksCount;
    }
  }

  const verifiedPassPurchases = passPurchaseRows.filter(
    (p) => p.verificationStatus === 'staff_verified'
  );
  const verifiedPassPurchasesUsd = verifiedPassPurchases.reduce((s, p) => s + p.amountCents, 0);

  return {
    period: buildPeriodMeta(window, scope, rate),
    canViewFinancials,
    valuationPolicyStatus,
    marginSummary: {
      status: marginStatus,
      marginBasis,
      netVerifiedDrinkRevenue: canViewFinancials
        ? toDualCurrency(netVerifiedDrinkUsdCents, netVerifiedDrinkKhrRiel, rate)
        : null,
      costedOrdersNetRevenue:
        canViewFinancials && hasComputableMargin
          ? toDualCurrency(costedOrdersNetUsdCents, costedOrdersNetKhrRiel, rate)
          : null,
      costedOrdersFifoCogs:
        canViewFinancials && hasComputableMargin
          ? toDualCurrency(costedOrdersFifoCogsUsdCents, undefined, rate)
          : null,
      recordedFifoCogs: canViewFinancials
        ? toDualCurrency(recordedFifoCogsUsdCents, undefined, rate)
        : null,
      grossMargin:
        canViewFinancials && hasComputableMargin
          ? toDualCurrency(grossMarginUsdCents, grossMarginKhrRiel, rate)
          : null,
      grossMarginPct:
        canViewFinancials && hasComputableMargin && costedOrdersNetUsdCents > 0
          ? Number(((grossMarginUsdCents / costedOrdersNetUsdCents) * 100).toFixed(1))
          : null,
      verifiedDrinkOrdersCount,
      costedVerifiedDrinkOrdersCount,
      uncostedVerifiedDrinkOrdersCount,
      costCoveragePct,
      partialCoverageBreakdown: {
        missingMovementsCount,
        missingAllocationsCount,
        partialAllocationsCount,
        unresolvedLayerOrdersCount,
        zeroCostCompleteOrdersCount
      },
      unresolvedOpeningCostItemsCount,
      unresolvedOpeningCostLayersCount,
      unresolvedOpeningCostInventoryQuantity,
      warningMessageEn,
      warningMessageKh
    },
    ingredientUsage,
    wasteByReason,
    totalWasteCost: canViewFinancials
      ? toDualCurrency(totalWasteCostCents, undefined, rate)
      : null,
    stockAlerts,
    loyaltyAndPasses: {
      pointsEarned,
      pointsRedeemed,
      pointsReversed,
      stampsEarned,
      stampsRedeemed,
      loyaltyDiscountGranted: canViewFinancials
        ? toDualCurrency(salesAgg.loyaltyDiscountUsdCents, undefined, rate)
        : null,
      passDrinksReservedOrFinalized,
      passDrinksFinalized,
      passDrinksForfeited,
      passDrinksReversedOrReleased,
      passCoveredValue: canViewFinancials
        ? toDualCurrency(passCoveredValueUsd, undefined, rate)
        : null,
      passUpgradeCharges: canViewFinancials
        ? toDualCurrency(passUpgradeChargesUsd, undefined, rate)
        : null,
      verifiedPassPurchasesCount: verifiedPassPurchases.length,
      verifiedPassPurchasesAmount: canViewFinancials
        ? toDualCurrency(verifiedPassPurchasesUsd, undefined, rate)
        : null
    }
  };
}

export async function getDemandForecastReport(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    branchId?: string;
    horizonDays?: number;
    lookbackDays?: number;
    targetStartDate?: string;
    now?: Date;
  }
): Promise<DemandForecastReportDto> {
  const now = params.now ?? new Date();
  const todayIct = toBranchLocalDate(now, DEFAULT_BRANCH_TIMEZONE);
  const horizonDays = params.horizonDays ?? 7;
  const lookbackDays = params.lookbackDays ?? 28;
  const targetStartDate = params.targetStartDate ?? addIctDays(todayIct, 1);
  const windowEndDate = addIctDays(targetStartDate, -1);
  const windowStartDate = addIctDays(windowEndDate, -(lookbackDays - 1));

  const scope = await resolveBranchScopeContext(
    db,
    params.merchantId,
    params.access,
    params.branchId
  );

  if (scope.emptyScope) {
    return buildDemandForecast({
      branchId: scope.branchId,
      branchName: scope.branchName,
      observations: [],
      targetStartDate,
      horizonDays,
      lookbackDays,
      windowStartDate,
      windowEndDate
    });
  }

  const startUtc = ictLocalDateToUtcStart(windowStartDate);
  const endUtcExclusive = ictLocalDateToUtcStart(addIctDays(windowEndDate, 1));
  const branchFilter = scope.allowedBranchIds
    ? [inArray(orders.pickupLocationId, scope.allowedBranchIds)]
    : [];

  const orderRows = await db
    .select({
      id: orders.id,
      status: orders.status,
      paymentClassification: orders.paymentClassification,
      createdAt: orders.createdAt
    })
    .from(orders)
    .where(
      and(
        eq(orders.merchantId, params.merchantId),
        gte(orders.createdAt, startUtc),
        lt(orders.createdAt, endUtcExclusive),
        ...branchFilter
      )
    );

  const qualifying = orderRows.filter(
    (o) =>
      o.paymentClassification !== 'simulated_sandbox' &&
      o.status !== 'canceled' &&
      o.status !== 'pending_payment'
  );

  const orderIds = qualifying.map((o) => o.id);
  const itemRows =
    orderIds.length > 0
      ? await db
          .select({ orderId: orderItems.orderId, quantity: orderItems.quantity })
          .from(orderItems)
          .where(inArray(orderItems.orderId, orderIds))
      : [];

  const itemCountByOrder = new Map<string, number>();
  for (const it of itemRows) {
    itemCountByOrder.set(it.orderId, (itemCountByOrder.get(it.orderId) ?? 0) + it.quantity);
  }

  const observations: ForecastObservation[] = qualifying.map((o) => ({
    localDate: toBranchLocalDate(o.createdAt, DEFAULT_BRANCH_TIMEZONE),
    hour: getIctHour(o.createdAt),
    itemCount: itemCountByOrder.get(o.id) ?? 1
  }));

  return buildDemandForecast({
    branchId: scope.branchId,
    branchName: scope.branchName,
    observations,
    targetStartDate,
    horizonDays,
    lookbackDays,
    windowStartDate,
    windowEndDate
  });
}

export async function getReportDrilldown(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    kind: ReportingDrilldownKind;
    fromDate?: string;
    toDate?: string;
    branchId?: string;
    limit?: number;
    offset?: number;
    now?: Date;
  }
): Promise<ReportDrilldownResponseDto> {
  const canViewFinancials = params.access.permissions.has('reports.revenue.read');
  const window = resolveReportingWindow({
    fromDate: params.fromDate,
    toDate: params.toDate,
    defaultDays: 7,
    now: params.now
  });
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));
  const offset = Math.max(0, params.offset ?? 0);

  const [scope, rate] = await Promise.all([
    resolveBranchScopeContext(db, params.merchantId, params.access, params.branchId),
    loadExchangeRateContext(db, params.merchantId)
  ]);

  const period = buildPeriodMeta(window, scope, rate);

  if (scope.emptyScope) {
    return {
      kind: params.kind,
      period,
      totalCount: 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [],
      rows: []
    };
  }

  const branchFilterOrder = scope.allowedBranchIds
    ? [inArray(orders.pickupLocationId, scope.allowedBranchIds)]
    : [];
  const branchFilterCol = <T>(col: T) =>
    scope.allowedBranchIds ? [inArray(col as never, scope.allowedBranchIds)] : [];

  const orderBranchRawSql = scope.allowedBranchIds
    ? sql`AND o.pickup_location_id IN (${sql.join(
        scope.allowedBranchIds.map((id) => sql`${id}::uuid`),
        sql`, `
      )})`
    : sql``;
  const passBranchRawSql = scope.allowedBranchIds
    ? sql`AND pp.branch_id IN (${sql.join(
        scope.allowedBranchIds.map((id) => sql`${id}::uuid`),
        sql`, `
      )})`
    : sql``;

  const makeOrderRows = (list: Array<typeof orders.$inferSelect>) =>
    list.map((o) => ({
      orderId: o.id,
      orderNumber: o.orderNumber,
      localDateIct: toBranchLocalDate(o.createdAt, DEFAULT_BRANCH_TIMEZONE),
      branchName:
        o.pickupLocationNameSnapshot ??
        (o.pickupLocationId ? scope.branchNames.get(o.pickupLocationId) ?? 'Branch' : 'Unassigned'),
      channel: o.sourcePlatform,
      status: o.status,
      classification: o.paymentClassification,
      verificationStatus: o.verificationStatus,
      ...(canViewFinancials
        ? {
            totalUsdCents: o.totalCents,
            totalKhrRiel: orderAmountToKhr(o, o.totalCents, rate)
          }
        : {}),
      createdAt: o.createdAt.toISOString()
    }));

  const orderColumns = [
    { key: 'orderNumber', labelEn: 'Order #', labelKh: 'លេខកម្ម៉ង់' },
    { key: 'localDateIct', labelEn: 'Date (ICT)', labelKh: 'កាលបរិច្ឆេទ (ICT)' },
    { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
    { key: 'channel', labelEn: 'Channel', labelKh: 'បណ្តាញ' },
    { key: 'status', labelEn: 'Status', labelKh: 'ស្ថានភាព' },
    { key: 'verificationStatus', labelEn: 'Verification', labelKh: 'ការផ្ទៀងផ្ទាត់' },
    ...(canViewFinancials
      ? [
          { key: 'totalUsdCents', labelEn: 'USD (cents)', labelKh: 'USD (សេន)' },
          { key: 'totalKhrRiel', labelEn: 'KHR (Riel)', labelKh: 'KHR (រៀល)' }
        ]
      : [])
  ];

  if (
    params.kind === 'verified_orders' ||
    params.kind === 'sandbox_orders' ||
    params.kind === 'cancellations_noshows'
  ) {
    const whereClause =
      params.kind === 'verified_orders'
        ? and(
            eq(orders.merchantId, params.merchantId),
            gte(orders.createdAt, window.startUtc),
            lt(orders.createdAt, window.endUtcExclusive),
            eq(orders.paymentClassification, 'real_external'),
            ne(orders.status, 'pending_payment'),
            or(
              eq(orders.verificationStatus, 'staff_verified'),
              and(
                eq(orders.verificationStatus, 'reversed'),
                sql`EXISTS (
                  SELECT 1 FROM order_refunds r
                  WHERE r.order_id = ${orders.id}
                    AND r.classification = 'real_external'
                    AND r.status = 'completed'
                )`
              )
            ),
            ...branchFilterOrder
          )
        : params.kind === 'sandbox_orders'
          ? and(
              eq(orders.merchantId, params.merchantId),
              gte(orders.createdAt, window.startUtc),
              lt(orders.createdAt, window.endUtcExclusive),
              eq(orders.paymentClassification, 'simulated_sandbox'),
              ...branchFilterOrder
            )
          : and(
              eq(orders.merchantId, params.merchantId),
              gte(orders.createdAt, window.startUtc),
              lt(orders.createdAt, window.endUtcExclusive),
              ne(orders.paymentClassification, 'simulated_sandbox'),
              or(eq(orders.status, 'canceled'), isNotNull(orders.noShowAt)),
              ...branchFilterOrder
            );

    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(orders).where(whereClause),
      db
        .select()
        .from(orders)
        .where(whereClause)
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: orderColumns,
      rows: makeOrderRows(rows)
    };
  }

  if (params.kind === 'pending_verification') {
    const pendingCte = sql`
      WITH pending_records AS (
        SELECT
          o.id::text AS record_id,
          'order'::text AS source_type,
          o.order_number AS reference_number,
          COALESCE(o.pickup_location_name_snapshot, pl.name, 'Unassigned') AS branch_name,
          o.source_platform AS channel,
          o.status AS status,
          o.verification_status AS verification_status,
          o.total_cents AS amount_usd_cents,
          o.checkout_currency AS checkout_currency,
          o.checkout_total_minor AS checkout_total_minor,
          o.exchange_rate_khr_per_usd AS exchange_rate_khr_per_usd,
          o.created_at AS sort_ts
        FROM orders o
        LEFT JOIN pickup_locations pl ON pl.id = o.pickup_location_id
        WHERE o.merchant_id = ${params.merchantId}::uuid
          AND o.created_at >= ${window.startUtc}
          AND o.created_at < ${window.endUtcExclusive}
          AND o.payment_classification = 'real_external'
          AND o.status <> 'canceled'
          AND o.verification_status NOT IN ('rejected', 'reversed')
          AND (o.status = 'pending_payment' OR o.verification_status <> 'staff_verified')
          ${orderBranchRawSql}

        UNION ALL

        SELECT
          pp.id::text AS record_id,
          'pass_purchase'::text AS source_type,
          COALESCE(pp.external_reference, 'PASS-' || UPPER(SUBSTRING(pp.id::text, 1, 8))) AS reference_number,
          COALESCE(loc.name, 'Merchant-Wide / Unassigned') AS branch_name,
          pp.payment_method AS channel,
          pp.verification_status AS status,
          pp.verification_status AS verification_status,
          pp.amount_cents AS amount_usd_cents,
          'USD'::text AS checkout_currency,
          pp.amount_cents AS checkout_total_minor,
          NULL::integer AS exchange_rate_khr_per_usd,
          COALESCE(pp.verified_at, pp.created_at) AS sort_ts
        FROM customer_pass_purchases pp
        LEFT JOIN pickup_locations loc ON loc.id = pp.branch_id
        WHERE pp.merchant_id = ${params.merchantId}::uuid
          AND COALESCE(pp.verified_at, pp.created_at) >= ${window.startUtc}
          AND COALESCE(pp.verified_at, pp.created_at) < ${window.endUtcExclusive}
          AND pp.payment_classification = 'real_external'
          AND pp.verification_status = 'unverified'
          ${passBranchRawSql}
      )
    `;

    const [countRes, pageRes] = await Promise.all([
      db.execute<{ total_count: number }>(sql`
        ${pendingCte}
        SELECT COUNT(*)::int AS total_count FROM pending_records
      `),
      db.execute<{
        record_id: string;
        source_type: string;
        reference_number: string;
        branch_name: string;
        channel: string;
        status: string;
        verification_status: string;
        amount_usd_cents: number;
        checkout_currency: string;
        checkout_total_minor: number;
        exchange_rate_khr_per_usd: number | null;
        sort_ts: Date | string;
      }>(sql`
        ${pendingCte}
        SELECT *
        FROM pending_records
        ORDER BY sort_ts DESC, source_type ASC, record_id DESC
        LIMIT ${limit} OFFSET ${offset}
      `)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRes.rows[0]?.total_count ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'sourceLabel', labelEn: 'Source', labelKh: 'ប្រភព' },
        { key: 'orderNumber', labelEn: 'Reference #', labelKh: 'លេខយោង' },
        { key: 'localDateIct', labelEn: 'Date (ICT)', labelKh: 'កាលបរិច្ឆេទ (ICT)' },
        { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
        { key: 'channel', labelEn: 'Method / Channel', labelKh: 'វិធី / បណ្តាញ' },
        { key: 'verificationStatus', labelEn: 'Verification', labelKh: 'ការផ្ទៀងផ្ទាត់' },
        { key: 'totalUsdCents', labelEn: 'USD (cents)', labelKh: 'USD (សេន)' },
        { key: 'totalKhrRiel', labelEn: 'KHR (Riel)', labelKh: 'KHR (រៀល)' }
      ],
      rows: pageRes.rows.map((r) => {
        const ts = r.sort_ts instanceof Date ? r.sort_ts : new Date(String(r.sort_ts));
        const khrRiel =
          r.source_type === 'order'
            ? orderAmountToKhr(
                {
                  totalCents: Number(r.amount_usd_cents),
                  checkoutCurrency: r.checkout_currency,
                  checkoutTotalMinor: Number(r.checkout_total_minor),
                  exchangeRateKhrPerUsd: r.exchange_rate_khr_per_usd
                },
                Number(r.amount_usd_cents),
                rate
              )
            : convertUsdCentsToKhrRiel(
                Number(r.amount_usd_cents),
                rate.rateKhrPerUsd,
                rate.roundingStep
              );
        return {
          recordId: r.record_id,
          sourceType: r.source_type,
          sourceLabel: r.source_type === 'pass_purchase' ? 'Drink Pass Purchase' : 'Order',
          orderNumber: r.reference_number,
          localDateIct: toBranchLocalDate(ts, DEFAULT_BRANCH_TIMEZONE),
          branchName: r.branch_name,
          channel: r.channel,
          status: r.status,
          verificationStatus: r.verification_status,
          totalUsdCents: Number(r.amount_usd_cents),
          totalKhrRiel: khrRiel,
          createdAt: ts.toISOString()
        };
      })
    };
  }

  if (params.kind === 'refunds') {
    const refundsCte = sql`
      WITH refund_records AS (
        SELECT
          r.id::text AS record_id,
          'order_refund'::text AS source_type,
          r.refund_number AS refund_number,
          o.order_number AS target_ref,
          COALESCE(o.pickup_location_name_snapshot, loc.name, 'Unassigned') AS branch_name,
          r.refund_method AS refund_method,
          r.amount_cents AS amount_usd_cents,
          o.exchange_rate_khr_per_usd AS exchange_rate_khr_per_usd,
          r.reason AS reason,
          COALESCE(r.completed_at, r.created_at) AS sort_ts
        FROM order_refunds r
        INNER JOIN orders o ON o.id = r.order_id
        LEFT JOIN pickup_locations loc ON loc.id = o.pickup_location_id
        WHERE r.merchant_id = ${params.merchantId}::uuid
          AND r.classification = 'real_external'
          AND r.status = 'completed'
          AND COALESCE(r.completed_at, r.created_at) >= ${window.startUtc}
          AND COALESCE(r.completed_at, r.created_at) < ${window.endUtcExclusive}
          ${orderBranchRawSql}

        UNION ALL

        SELECT
          pp.id::text AS record_id,
          'pass_refund'::text AS source_type,
          COALESCE(pp.refund_external_reference, pp.external_reference, 'PASS-RF-' || UPPER(SUBSTRING(pp.id::text, 1, 8))) AS refund_number,
          COALESCE(pl.name, 'Prepaid Drink Pass') AS target_ref,
          COALESCE(loc.name, 'Merchant-Wide / Unassigned') AS branch_name,
          COALESCE(pp.refund_method, pp.payment_method) AS refund_method,
          pp.amount_cents AS amount_usd_cents,
          NULL::integer AS exchange_rate_khr_per_usd,
          COALESCE(pp.refund_reason, 'Drink pass purchase refunded') AS reason,
          COALESCE(pp.refunded_at, pp.created_at) AS sort_ts
        FROM customer_pass_purchases pp
        LEFT JOIN pass_plans pl ON pl.id = pp.plan_id
        LEFT JOIN pickup_locations loc ON loc.id = pp.branch_id
        WHERE pp.merchant_id = ${params.merchantId}::uuid
          AND pp.payment_classification = 'real_external'
          AND pp.verification_status = 'refunded'
          AND COALESCE(pp.refunded_at, pp.created_at) >= ${window.startUtc}
          AND COALESCE(pp.refunded_at, pp.created_at) < ${window.endUtcExclusive}
          ${passBranchRawSql}
      )
    `;

    const [countRes, pageRes] = await Promise.all([
      db.execute<{ total_count: number }>(sql`
        ${refundsCte}
        SELECT COUNT(*)::int AS total_count FROM refund_records
      `),
      db.execute<{
        record_id: string;
        source_type: string;
        refund_number: string;
        target_ref: string;
        branch_name: string;
        refund_method: string;
        amount_usd_cents: number;
        exchange_rate_khr_per_usd: number | null;
        reason: string;
        sort_ts: Date | string;
      }>(sql`
        ${refundsCte}
        SELECT *
        FROM refund_records
        ORDER BY sort_ts DESC, source_type ASC, record_id DESC
        LIMIT ${limit} OFFSET ${offset}
      `)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRes.rows[0]?.total_count ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'sourceLabel', labelEn: 'Source', labelKh: 'ប្រភព' },
        { key: 'refundNumber', labelEn: 'Refund #', labelKh: 'លេខសងប្រាក់' },
        { key: 'orderNumber', labelEn: 'Order / Pass', labelKh: 'កម្ម៉ង់ / Pass' },
        { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
        { key: 'refundMethod', labelEn: 'Method', labelKh: 'វិធីសាស្ត្រ' },
        { key: 'amountUsdCents', labelEn: 'USD (cents)', labelKh: 'USD (សេន)' },
        { key: 'amountKhrRiel', labelEn: 'KHR (Riel)', labelKh: 'KHR (រៀល)' },
        { key: 'reason', labelEn: 'Reason', labelKh: 'មូលហេតុ' }
      ],
      rows: pageRes.rows.map((r) => {
        const ts = r.sort_ts instanceof Date ? r.sort_ts : new Date(String(r.sort_ts));
        const amtUsd = Number(r.amount_usd_cents);
        const amtKhr = convertUsdCentsToKhrRiel(
          amtUsd,
          r.exchange_rate_khr_per_usd ?? rate.rateKhrPerUsd,
          rate.roundingStep
        );
        return {
          refundId: r.record_id,
          sourceType: r.source_type,
          sourceLabel: r.source_type === 'pass_refund' ? 'Drink Pass Refund' : 'Order Refund',
          refundNumber: r.refund_number,
          orderNumber: r.target_ref,
          branchName: r.branch_name,
          refundMethod: r.refund_method,
          amountUsdCents: amtUsd,
          amountKhrRiel: amtKhr,
          reason: r.reason,
          completedAt: ts.toISOString()
        };
      })
    };
  }

  if (params.kind === 'register_discrepancies') {
    const whereClause = and(
      eq(posRegisterSessions.merchantId, params.merchantId),
      isNotNull(posRegisterSessions.closedAt),
      gte(posRegisterSessions.closedAt, window.startUtc),
      lt(posRegisterSessions.closedAt, window.endUtcExclusive),
      ...branchFilterCol(posRegisterSessions.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(posRegisterSessions).where(whereClause),
      db
        .select()
        .from(posRegisterSessions)
        .where(whereClause)
        .orderBy(desc(posRegisterSessions.closedAt), desc(posRegisterSessions.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
        { key: 'registerCode', labelEn: 'Register', labelKh: 'កេះប្រាក់' },
        { key: 'status', labelEn: 'Status', labelKh: 'ស្ថានភាព' },
        { key: 'expectedCashCents', labelEn: 'Expected (cents)', labelKh: 'រំពឹងទុក (សេន)' },
        { key: 'countedCashCents', labelEn: 'Counted (cents)', labelKh: 'រាប់ជាក់ស្តែង (សេន)' },
        { key: 'discrepancyCents', labelEn: 'Discrepancy (cents)', labelKh: 'ភាពខុសគ្នា (សេន)' }
      ],
      rows: rows.map((s) => ({
        sessionId: s.id,
        branchName: scope.branchNames.get(s.branchId) ?? 'Branch',
        registerCode: s.registerCode,
        status: s.status,
        expectedCashCents: s.expectedCashCents,
        countedCashCents: s.countedCashCents ?? 0,
        discrepancyCents: s.discrepancyCents ?? 0,
        closedAt: s.closedAt?.toISOString() ?? null
      }))
    };
  }

  if (params.kind === 'checklists') {
    const whereClause = and(
      eq(checklistRuns.merchantId, params.merchantId),
      gte(checklistRuns.localRunDate, window.fromDate),
      lte(checklistRuns.localRunDate, window.toDate),
      ...branchFilterCol(checklistRuns.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(checklistRuns).where(whereClause),
      db
        .select()
        .from(checklistRuns)
        .where(whereClause)
        .orderBy(desc(checklistRuns.localRunDate), desc(checklistRuns.dueAt), desc(checklistRuns.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'localRunDate', labelEn: 'Run Date (ICT)', labelKh: 'ថ្ងៃអនុវត្ត (ICT)' },
        { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
        { key: 'status', labelEn: 'Status', labelKh: 'ស្ថានភាព' },
        { key: 'dueAt', labelEn: 'Due At', labelKh: 'កាលកំណត់' }
      ],
      rows: rows.map((r) => ({
        runId: r.id,
        localRunDate: r.localRunDate,
        branchName: scope.branchNames.get(r.branchId) ?? 'Branch',
        status: r.status,
        dueAt: r.dueAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null
      }))
    };
  }

  if (params.kind === 'equipment_downtime') {
    const whereClause = and(
      eq(equipmentRepairTickets.merchantId, params.merchantId),
      lt(equipmentRepairTickets.createdAt, window.endUtcExclusive),
      or(
        sql`${equipmentRepairTickets.closedAt} IS NULL`,
        gte(equipmentRepairTickets.closedAt, window.startUtc)
      ),
      ...branchFilterCol(equipmentRepairTickets.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(equipmentRepairTickets).where(whereClause),
      db
        .select()
        .from(equipmentRepairTickets)
        .where(whereClause)
        .orderBy(desc(equipmentRepairTickets.createdAt), desc(equipmentRepairTickets.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'ticketNumber', labelEn: 'Ticket #', labelKh: 'លេខសំណើជួសជុល' },
        { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
        { key: 'equipmentName', labelEn: 'Equipment', labelKh: 'ឧបករណ៍' },
        { key: 'status', labelEn: 'Status', labelKh: 'ស្ថានភាព' },
        { key: 'issueSummary', labelEn: 'Issue', labelKh: 'បញ្ហា' }
      ],
      rows: rows.map((t) => ({
        ticketId: t.id,
        ticketNumber: t.ticketNumber,
        branchName: scope.branchNames.get(t.branchId) ?? 'Branch',
        equipmentName: t.equipmentName,
        status: t.status,
        issueSummary: t.issueSummary,
        createdAt: t.createdAt.toISOString(),
        closedAt: t.closedAt?.toISOString() ?? null
      }))
    };
  }

  if (params.kind === 'waste_records') {
    const whereClause = and(
      eq(inventoryWasteRecords.merchantId, params.merchantId),
      gte(inventoryWasteRecords.createdAt, window.startUtc),
      lt(inventoryWasteRecords.createdAt, window.endUtcExclusive),
      ...branchFilterCol(inventoryWasteRecords.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(inventoryWasteRecords).where(whereClause),
      db
        .select()
        .from(inventoryWasteRecords)
        .where(whereClause)
        .orderBy(desc(inventoryWasteRecords.createdAt), desc(inventoryWasteRecords.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'itemCode', labelEn: 'Item Code', labelKh: 'កូដទំនិញ' },
        { key: 'itemName', labelEn: 'Item', labelKh: 'ឈ្មោះ' },
        { key: 'reason', labelEn: 'Reason', labelKh: 'មូលហេតុ' },
        { key: 'quantity', labelEn: 'Qty', labelKh: 'បរិមាណ' },
        { key: 'unit', labelEn: 'Unit', labelKh: 'ឯកតា' },
        ...(canViewFinancials
          ? [{ key: 'totalCostCents', labelEn: 'Cost (cents)', labelKh: 'ថ្លៃដើម (សេន)' }]
          : [])
      ],
      rows: rows.map((w) => ({
        wasteId: w.id,
        itemCode: w.itemCode,
        itemName: w.itemName,
        reason: w.reason,
        quantity: w.quantity,
        unit: w.unit,
        ...(canViewFinancials ? { totalCostCents: w.totalCostCents } : {}),
        createdAt: w.createdAt.toISOString()
      }))
    };
  }

  if (params.kind === 'unresolved_cost_layers') {
    const whereClause = and(
      eq(inventoryCostLayers.merchantId, params.merchantId),
      or(
        eq(inventoryCostLayers.costStatus, 'unresolved_opening_cost'),
        eq(inventoryCostLayers.ambiguousOpeningBalance, true)
      ),
      ...branchFilterCol(inventoryCostLayers.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(inventoryCostLayers).where(whereClause),
      db
        .select()
        .from(inventoryCostLayers)
        .where(whereClause)
        .orderBy(desc(inventoryCostLayers.receivedAt), desc(inventoryCostLayers.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'itemCode', labelEn: 'Item Code', labelKh: 'កូដទំនិញ' },
        { key: 'branchName', labelEn: 'Branch', labelKh: 'សាខា' },
        { key: 'sourceType', labelEn: 'Source', labelKh: 'ប្រភព' },
        { key: 'remainingQuantity', labelEn: 'Remaining Qty', labelKh: 'បរិមាណនៅសល់' },
        { key: 'costStatus', labelEn: 'Cost Status', labelKh: 'ស្ថានភាពថ្លៃដើម' }
      ],
      rows: rows.map((l) => ({
        layerId: l.id,
        itemCode: l.itemCode,
        branchName: l.branchId ? (scope.branchNames.get(l.branchId) ?? 'Branch') : 'Merchant',
        sourceType: l.sourceType,
        remainingQuantity: l.remainingQuantity,
        costStatus: l.costStatus,
        ambiguousOpeningBalance: l.ambiguousOpeningBalance
      }))
    };
  }

  if (params.kind === 'loyalty_ledger') {
    const whereClause = and(
      eq(loyaltyLedgerEntries.merchantId, params.merchantId),
      gte(loyaltyLedgerEntries.createdAt, window.startUtc),
      lt(loyaltyLedgerEntries.createdAt, window.endUtcExclusive),
      ...branchFilterCol(loyaltyLedgerEntries.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(loyaltyLedgerEntries).where(whereClause),
      db
        .select()
        .from(loyaltyLedgerEntries)
        .where(whereClause)
        .orderBy(desc(loyaltyLedgerEntries.createdAt), desc(loyaltyLedgerEntries.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'entryType', labelEn: 'Entry Type', labelKh: 'ប្រភេទកំណត់ត្រា' },
        { key: 'pointsDelta', labelEn: 'Points (pts)', labelKh: 'ពិន្ទុ (pts)' },
        { key: 'stampsDelta', labelEn: 'Stamps', labelKh: 'ត្រា' },
        { key: 'reason', labelEn: 'Reason', labelKh: 'មូលហេតុ' }
      ],
      rows: rows.map((e) => ({
        entryId: e.id,
        entryType: e.entryType,
        pointsDelta: e.pointsDelta,
        stampsDelta: e.stampsDelta,
        reason: e.reason,
        createdAt: e.createdAt.toISOString()
      }))
    };
  }

  if (params.kind === 'pass_redemptions') {
    const whereClause = and(
      eq(passRedemptions.merchantId, params.merchantId),
      gte(passRedemptions.reservedAt, window.startUtc),
      lt(passRedemptions.reservedAt, window.endUtcExclusive),
      ...branchFilterCol(passRedemptions.branchId)
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(passRedemptions).where(whereClause),
      db
        .select()
        .from(passRedemptions)
        .where(whereClause)
        .orderBy(desc(passRedemptions.reservedAt), desc(passRedemptions.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        { key: 'status', labelEn: 'Status', labelKh: 'ស្ថានភាព' },
        { key: 'drinksCount', labelEn: 'Drinks', labelKh: 'ចំនួនកែវ' },
        ...(canViewFinancials
          ? [
              { key: 'coveredAmountCents', labelEn: 'Covered (cents)', labelKh: 'គ្របដណ្តប់ (សេន)' },
              { key: 'upgradeChargeCents', labelEn: 'Upgrade (cents)', labelKh: 'ថ្លៃបន្ថែម (សេន)' }
            ]
          : [])
      ],
      rows: rows.map((pr) => ({
        redemptionId: pr.id,
        orderId: pr.orderId,
        status: pr.status,
        drinksCount: pr.drinksCount,
        ...(canViewFinancials
          ? {
              coveredAmountCents: pr.coveredAmountCents,
              upgradeChargeCents: pr.upgradeChargeCents
            }
          : {}),
        reservedAt: pr.reservedAt.toISOString()
      }))
    };
  }

  if (params.kind === 'delivery_orders') {
    const whereClause = and(
      eq(orders.merchantId, params.merchantId),
      eq(orders.fulfillmentMode, 'delivery'),
      gte(orders.createdAt, window.startUtc),
      lt(orders.createdAt, window.endUtcExclusive),
      ne(orders.paymentClassification, 'simulated_sandbox'),
      ...branchFilterOrder
    );
    const [countRows, rows] = await Promise.all([
      db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(orders).where(whereClause),
      db
        .select()
        .from(orders)
        .where(whereClause)
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(limit)
        .offset(offset)
    ]);

    return {
      kind: params.kind,
      period,
      totalCount: countRows[0]?.totalCount ?? 0,
      limit,
      offset,
      piiRedacted: true,
      columns: [
        ...orderColumns,
        { key: 'deliveryStatus', labelEn: 'Delivery Status', labelKh: 'ស្ថានភាពដឹកជញ្ជូន' },
        ...(canViewFinancials
          ? [{ key: 'deliveryFeeCents', labelEn: 'Delivery Fee (cents)', labelKh: 'ថ្លៃដឹកជញ្ជូន (សេន)' }]
          : [])
      ],
      rows: makeOrderRows(rows).map((row, idx) => ({
        ...row,
        deliveryStatus: rows[idx]?.deliveryStatus ?? null,
        ...(canViewFinancials ? { deliveryFeeCents: rows[idx]?.deliveryFeeCents ?? 0 } : {})
      }))
    };
  }

  // Default: inventory_movements
  const movWhere = and(
    eq(inventoryMovements.merchantId, params.merchantId),
    gte(inventoryMovements.createdAt, window.startUtc),
    lt(inventoryMovements.createdAt, window.endUtcExclusive),
    ...branchFilterCol(inventoryMovements.branchId)
  );
  const [movCountRows, movRows] = await Promise.all([
    db.select({ totalCount: sql<number>`COUNT(*)::int` }).from(inventoryMovements).where(movWhere),
    db
      .select()
      .from(inventoryMovements)
      .where(movWhere)
      .orderBy(desc(inventoryMovements.createdAt), desc(inventoryMovements.id))
      .limit(limit)
      .offset(offset)
  ]);

  return {
    kind: params.kind,
    period,
    totalCount: movCountRows[0]?.totalCount ?? 0,
    limit,
    offset,
    piiRedacted: true,
    columns: [
      { key: 'itemCode', labelEn: 'Item Code', labelKh: 'កូដទំនិញ' },
      { key: 'movementType', labelEn: 'Movement', labelKh: 'ចលនាស្តុក' },
      { key: 'quantityDelta', labelEn: 'Qty Delta', labelKh: 'បម្រែបម្រួលបរិមាណ' },
      ...(canViewFinancials
        ? [{ key: 'totalCostCents', labelEn: 'Cost (cents)', labelKh: 'ថ្លៃដើម (សេន)' }]
        : [])
    ],
    rows: movRows.map((m) => ({
      movementId: m.id,
      itemCode: m.itemCode,
      movementType: m.movementType,
      quantityDelta: m.quantityDelta,
      ...(canViewFinancials ? { totalCostCents: m.totalCostCents } : {}),
      createdAt: m.createdAt.toISOString()
    }))
  };
}

export async function getDeliveryReport(
  db: AppDb,
  params: {
    merchantId: string;
    access: ResolvedMerchantAccess;
    fromDate?: string;
    toDate?: string;
    branchId?: string;
    now?: Date;
  }
): Promise<DeliveryReportDto> {
  const canViewFinancials = params.access.permissions.has('reports.revenue.read');
  const window = resolveReportingWindow({
    fromDate: params.fromDate,
    toDate: params.toDate,
    defaultDays: 7,
    now: params.now
  });
  const [scope, rate] = await Promise.all([
    resolveBranchScopeContext(db, params.merchantId, params.access, params.branchId),
    loadExchangeRateContext(db, params.merchantId)
  ]);
  const period = buildPeriodMeta(window, scope, rate);

  if (scope.emptyScope) {
    return {
      period,
      canViewFinancials,
      summary: {
        pickupOrdersCount: 0,
        deliveryOrdersCount: 0,
        deliverySharePct: 0,
        deliveredCount: 0,
        failedAttemptsCount: 0,
        returnedToBranchCount: 0,
        canceledDeliveryCount: 0,
        verifiedDeliveryFeeRevenue: canViewFinancials ? toDualCurrency(0, 0, rate) : null,
        avgDispatchWaitMinutes: null,
        avgTransitMinutes: null,
        avgTotalDeliveryMinutes: null,
        p90TotalDeliveryMinutes: null,
        sandboxDeliveryOrdersCount: 0
      },
      channelByFulfillment: [
        { sourcePlatform: 'web', pickupCount: 0, deliveryCount: 0 },
        { sourcePlatform: 'telegram', pickupCount: 0, deliveryCount: 0 },
        { sourcePlatform: 'pos', pickupCount: 0, deliveryCount: 0 }
      ],
      driverWorkload: [],
      branchBreakdown: []
    };
  }

  const branchFilterOrder = scope.allowedBranchIds
    ? [inArray(orders.pickupLocationId, scope.allowedBranchIds)]
    : [];

  const orderRows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.merchantId, params.merchantId),
        gte(orders.createdAt, window.startUtc),
        lt(orders.createdAt, window.endUtcExclusive),
        ...branchFilterOrder
      )
    );

  const nonSandboxOrders = orderRows.filter((o) => o.paymentClassification !== 'simulated_sandbox');
  const sandboxDeliveryOrdersCount = orderRows.filter(
    (o) => o.paymentClassification === 'simulated_sandbox' && o.fulfillmentMode === 'delivery'
  ).length;

  const deliveryOrders = nonSandboxOrders.filter((o) => o.fulfillmentMode === 'delivery');
  const pickupOrdersCount = nonSandboxOrders.length - deliveryOrders.length;
  const deliveryOrdersCount = deliveryOrders.length;
  const deliverySharePct =
    nonSandboxOrders.length > 0
      ? Number(((deliveryOrdersCount / nonSandboxOrders.length) * 100).toFixed(1))
      : 0;

  const deliveryOrderIds = deliveryOrders.map((o) => o.id);
  const assignmentRows =
    deliveryOrderIds.length > 0
      ? await db
          .select()
          .from(deliveryAssignments)
          .where(inArray(deliveryAssignments.orderId, deliveryOrderIds))
      : [];

  const assignmentByOrderId = new Map<string, typeof deliveryAssignments.$inferSelect>();
  for (const a of assignmentRows) {
    assignmentByOrderId.set(a.orderId, a);
  }

  const driverIds = Array.from(
    new Set(
      assignmentRows
        .map((a) => a.assignedMembershipId)
        .filter((v): v is string => Boolean(v))
    )
  );
  const memberRows =
    driverIds.length > 0
      ? await db
          .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
          .from(merchantMemberships)
          .where(inArray(merchantMemberships.id, driverIds))
      : [];
  const driverNameMap = new Map(memberRows.map((m) => [m.id, m.displayName]));

  let verifiedDeliveryFeeCents = 0;
  let deliveredCount = 0;
  let failedAttemptsCount = 0;
  let returnedToBranchCount = 0;
  let canceledDeliveryCount = 0;

  const dispatchWaits: number[] = [];
  const transits: number[] = [];
  const totals: number[] = [];

  for (const o of deliveryOrders) {
    if (o.paymentClassification === 'real_external' && o.verificationStatus === 'staff_verified') {
      verifiedDeliveryFeeCents += o.deliveryFeeCents ?? 0;
    }
    const a = assignmentByOrderId.get(o.id);
    if (a?.status === 'delivered' || o.deliveryStatus === 'delivered') {
      deliveredCount += 1;
    }
    if (a?.failedAt || a?.status === 'failed_attempt') {
      failedAttemptsCount += 1;
    }
    if (a?.status === 'returned_to_branch' || o.deliveryStatus === 'returned_to_branch') {
      returnedToBranchCount += 1;
    }
    if (o.status === 'canceled') {
      canceledDeliveryCount += 1;
    }
    if (a?.assignedAt && o.readyAt) {
      const wait = (a.assignedAt.getTime() - o.readyAt.getTime()) / 60_000;
      if (wait >= 0) dispatchWaits.push(wait);
    }
    if (a?.deliveredAt && a?.collectedAt) {
      const transit = (a.deliveredAt.getTime() - a.collectedAt.getTime()) / 60_000;
      if (transit >= 0) transits.push(transit);
    }
    if (a?.deliveredAt) {
      const totalMin = (a.deliveredAt.getTime() - o.createdAt.getTime()) / 60_000;
      if (totalMin >= 0) totals.push(totalMin);
    }
  }

  const avg = (arr: number[]) =>
    arr.length > 0 ? Number((arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(1)) : null;

  const platforms = ['web', 'telegram', 'pos'] as const;
  const channelByFulfillment = platforms.map((platform) => {
    const pOrders = nonSandboxOrders.filter((o) => o.sourcePlatform === platform);
    const deliv = pOrders.filter((o) => o.fulfillmentMode === 'delivery').length;
    return {
      sourcePlatform: platform,
      pickupCount: pOrders.length - deliv,
      deliveryCount: deliv
    };
  });

  const workloadMap = new Map<
    string,
    {
      membershipId: string;
      driverName: string;
      assignedCount: number;
      deliveredCount: number;
      failedAttemptsCount: number;
      returnedCount: number;
      transitSamples: number[];
    }
  >();

  for (const a of assignmentRows) {
    if (!a.assignedMembershipId) continue;
    const entry = workloadMap.get(a.assignedMembershipId) ?? {
      membershipId: a.assignedMembershipId,
      driverName: driverNameMap.get(a.assignedMembershipId) ?? 'Driver',
      assignedCount: 0,
      deliveredCount: 0,
      failedAttemptsCount: 0,
      returnedCount: 0,
      transitSamples: []
    };
    entry.assignedCount += 1;
    if (a.status === 'delivered') {
      entry.deliveredCount += 1;
      if (a.deliveredAt && a.collectedAt) {
        const m = (a.deliveredAt.getTime() - a.collectedAt.getTime()) / 60_000;
        if (m >= 0) entry.transitSamples.push(m);
      }
    }
    if (a.failedAt || a.status === 'failed_attempt') {
      entry.failedAttemptsCount += 1;
    }
    if (a.status === 'returned_to_branch') {
      entry.returnedCount += 1;
    }
    workloadMap.set(a.assignedMembershipId, entry);
  }

  const branchMap = new Map<
    string,
    {
      branchId: string;
      branchName: string;
      pickupCount: number;
      deliveryCount: number;
      deliveredCount: number;
      failedAttemptsCount: number;
      verifiedDeliveryFeeCents: number;
    }
  >();
  for (const o of nonSandboxOrders) {
    if (!o.pickupLocationId) continue;
    const entry = branchMap.get(o.pickupLocationId) ?? {
      branchId: o.pickupLocationId,
      branchName:
        o.pickupLocationNameSnapshot ??
        scope.branchNames.get(o.pickupLocationId) ??
        'Kampot Coffee Branch',
      pickupCount: 0,
      deliveryCount: 0,
      deliveredCount: 0,
      failedAttemptsCount: 0,
      verifiedDeliveryFeeCents: 0
    };
    if (o.fulfillmentMode === 'delivery') {
      entry.deliveryCount += 1;
      const a = assignmentByOrderId.get(o.id);
      if (a?.status === 'delivered' || o.deliveryStatus === 'delivered') {
        entry.deliveredCount += 1;
      }
      if (a?.failedAt || a?.status === 'failed_attempt') {
        entry.failedAttemptsCount += 1;
      }
      if (o.paymentClassification === 'real_external' && o.verificationStatus === 'staff_verified') {
        entry.verifiedDeliveryFeeCents += o.deliveryFeeCents ?? 0;
      }
    } else {
      entry.pickupCount += 1;
    }
    branchMap.set(o.pickupLocationId, entry);
  }

  return {
    period,
    canViewFinancials,
    summary: {
      pickupOrdersCount,
      deliveryOrdersCount,
      deliverySharePct,
      deliveredCount,
      failedAttemptsCount,
      returnedToBranchCount,
      canceledDeliveryCount,
      verifiedDeliveryFeeRevenue: canViewFinancials
        ? toDualCurrency(verifiedDeliveryFeeCents, undefined, rate)
        : null,
      avgDispatchWaitMinutes: avg(dispatchWaits),
      avgTransitMinutes: avg(transits),
      avgTotalDeliveryMinutes: avg(totals),
      p90TotalDeliveryMinutes: percentile90(totals),
      sandboxDeliveryOrdersCount
    },
    channelByFulfillment,
    driverWorkload: Array.from(workloadMap.values()).map((w) => ({
      membershipId: w.membershipId,
      driverName: w.driverName,
      assignedCount: w.assignedCount,
      deliveredCount: w.deliveredCount,
      failedAttemptsCount: w.failedAttemptsCount,
      returnedCount: w.returnedCount,
      avgTransitMinutes: avg(w.transitSamples)
    })),
    branchBreakdown: Array.from(branchMap.values()).map((b) => ({
      branchId: b.branchId,
      branchName: b.branchName,
      pickupCount: b.pickupCount,
      deliveryCount: b.deliveryCount,
      deliveredCount: b.deliveredCount,
      failedAttemptsCount: b.failedAttemptsCount,
      verifiedDeliveryFees: canViewFinancials
        ? toDualCurrency(b.verifiedDeliveryFeeCents, undefined, rate)
        : null
    }))
  };
}
