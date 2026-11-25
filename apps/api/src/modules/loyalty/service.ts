import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type {
  CustomerLoyaltySummaryDto,
  CustomerPassDto,
  CustomerPassPurchaseDto,
  LoyaltyLedgerEntryDto,
  LoyaltyProgramConfigDto,
  LoyaltyRedemptionPreviewDto,
  LoyaltyTierDto,
  PassPlanDto,
  PassPurchaseTermsSnapshotDto,
  PassRedemptionDto,
  PassTermsSnapshotDto,
  StampRewardOfferDto
} from '@coffee/shared';
import {
  customerLoyaltyAccounts,
  customerPassPurchases,
  customerPasses,
  loyaltyLedgerEntries,
  loyaltyProgramConfigs,
  loyaltyTiers,
  passPlans,
  passRedemptions
} from '../../db/loyaltyPassesSchema.js';
import { orderRefunds, posCashMovements, posRegisterSessions } from '../../db/operationsPosSchema.js';
import {
  categories,
  customers,
  orderItems,
  orders,
  pickupLocations,
  products
} from '../../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import type { AppDb } from '../../db/client.js';
import { recordAuditLog } from '../audit/logger.js';
import type { DbOrTx } from '../orders/queries.js';
import { assertRealVerifiedPaymentForEntitlement } from '../payments/verification.js';
import {
  buildCanonicalSettlementIdentity,
  claimExternalPassRefund,
  claimVerifiedPaymentSettlement,
  isPgUniqueViolation,
  type CanonicalRefundIdentity
} from '../payments/settlements.js';

export function serializeLoyaltyConfig(
  row: typeof loyaltyProgramConfigs.$inferSelect
): LoyaltyProgramConfigDto {
  return {
    merchantId: row.merchantId,
    policyApprovalStatus: row.policyApprovalStatus,
    isEnabled: row.isEnabled,
    pointsPerDollar: row.pointsPerDollar,
    stampsPerEligibleDrink: row.stampsPerEligibleDrink,
    stampsForReward: row.stampsForReward,
    pointValueCents: row.pointValueCents,
    minRedeemPoints: row.minRedeemPoints,
    maxRedeemPctBps: row.maxRedeemPctBps,
    pointsExpiryDays: row.pointsExpiryDays ?? null,
    earnMilestone: row.earnMilestone,
    passFinalizeMilestone: row.passFinalizeMilestone,
    noShowPolicy: row.noShowPolicy,
    allowPassCarryover: row.allowPassCarryover,
    maxCarryoverDrinks: row.maxCarryoverDrinks,
    alreadyRedeemedPassRefundPolicy: row.alreadyRedeemedPassRefundPolicy,
    eligibleCategorySlugs: row.eligibleCategorySlugsJson ?? [],
    eligibleBranchIds: row.eligibleBranchIdsJson ?? [],
    stampRewardType: row.stampRewardType,
    stampRewardLabel: row.stampRewardLabel,
    stampRewardLabelKh: row.stampRewardLabelKh ?? null,
    stampRewardCapCents: row.stampRewardCapCents,
    stampRewardValidityDays: row.stampRewardValidityDays,
    stampRewardBonusPoints: row.stampRewardBonusPoints,
    updatedByUserId: row.updatedByUserId ?? null,
    updatedAt: row.updatedAt.toISOString()
  };
}

export function isLoyaltyPolicyLiveBlocked(
  config: LoyaltyProgramConfigDto,
  allowStagingLoyaltyRules: boolean
): boolean {
  return !allowStagingLoyaltyRules && config.policyApprovalStatus !== 'approved_live';
}

export function assertLoyaltyPolicyActiveForMutation(
  config: LoyaltyProgramConfigDto,
  allowStagingLoyaltyRules: boolean
): void {
  if (isLoyaltyPolicyLiveBlocked(config, allowStagingLoyaltyRules)) {
    throw conflict(
      'LOYALTY_POLICY_APPROVAL_REQUIRED',
      'Loyalty rules remain in staging (configured_staging_pending_approval) and require explicit management approval before live activation.'
    );
  }
}

export function serializeCustomerPassPurchase(
  row: typeof customerPassPurchases.$inferSelect,
  meta: {
    planName: string;
    customerName?: string | null;
    branchName?: string | null;
    grantedPassId?: string | null;
    cashMovementId?: string | null;
    refundCashMovementId?: string | null;
  }
): CustomerPassPurchaseDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    customerId: row.customerId,
    ...(meta.customerName !== undefined ? { customerName: meta.customerName } : {}),
    planId: row.planId,
    planName: meta.planName,
    branchId: row.branchId,
    ...(meta.branchName !== undefined ? { branchName: meta.branchName } : {}),
    renewedFromPassId: row.renewedFromPassId ?? null,
    paymentMethod: row.paymentMethod,
    paymentClassification: 'real_external',
    verificationStatus: row.verificationStatus,
    providerEvidenceStatus: row.providerEvidenceStatus,
    amountCents: row.amountCents,
    currency: row.currency.trim(),
    externalReference: row.externalReference,
    settlementKey: row.settlementKey ?? null,
    settlementReviewStatus: row.settlementReviewStatus ?? 'ok',
    settlementReviewReason: row.settlementReviewReason ?? null,
    termsSnapshot: row.termsSnapshotJson ?? null,
    verifiedByUserId: row.verifiedByUserId,
    verifiedAt: row.verifiedAt ? row.verifiedAt.toISOString() : null,
    refundedByUserId: row.refundedByUserId,
    refundedAt: row.refundedAt ? row.refundedAt.toISOString() : null,
    refundReason: row.refundReason,
    refundMethod: row.refundMethod ?? null,
    refundExternalReference: row.refundExternalReference ?? null,
    refundSettlementKey: row.refundSettlementKey ?? null,
    refundReviewStatus: row.refundReviewStatus ?? 'ok',
    refundReviewReason: row.refundReviewReason ?? null,
    ...(meta.cashMovementId !== undefined ? { cashMovementId: meta.cashMovementId } : {}),
    ...(meta.refundCashMovementId !== undefined
      ? { refundCashMovementId: meta.refundCashMovementId }
      : {}),
    grantedPassId: meta.grantedPassId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export function serializeLoyaltyTier(row: typeof loyaltyTiers.$inferSelect): LoyaltyTierDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    code: row.code,
    name: row.name,
    nameKh: row.nameKh ?? null,
    minLifetimePoints: row.minLifetimePoints,
    earnMultiplierBps: row.earnMultiplierBps,
    perksSummary: row.perksSummary ?? null,
    perksSummaryKh: row.perksSummaryKh ?? null,
    sortOrder: row.sortOrder,
    isActive: row.isActive
  };
}

export function serializePassPlan(row: typeof passPlans.$inferSelect): PassPlanDto {
  return {
    id: row.id,
    merchantId: row.merchantId,
    code: row.code,
    name: row.name,
    nameKh: row.nameKh ?? null,
    description: row.description ?? null,
    descriptionKh: row.descriptionKh ?? null,
    planType: row.planType,
    priceCents: row.priceCents,
    currency: row.currency.trim(),
    totalDrinks: row.totalDrinks,
    maxDrinksPerDay: row.maxDrinksPerDay ?? null,
    maxDrinksPerOrder: row.maxDrinksPerOrder ?? null,
    validityDays: row.validityDays,
    coveredUnitCapCents: row.coveredUnitCapCents,
    eligibleCategorySlugs: row.eligibleCategorySlugsJson ?? [],
    eligibleProductIds: row.eligibleProductIdsJson ?? [],
    eligibleBranchIds: row.eligibleBranchIdsJson ?? [],
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export function serializeCustomerPass(
  row: typeof customerPasses.$inferSelect,
  now: Date = new Date()
): CustomerPassDto {
  const isExpired =
    row.status === 'expired' ||
    (row.status === 'active' && row.expiresAt.getTime() <= now.getTime());
  const effectiveStatus = isExpired ? 'expired' : row.status;
  const availableDrinks =
    effectiveStatus === 'active'
      ? Math.max(0, row.totalDrinks - row.reservedDrinks - row.redeemedDrinks)
      : 0;
  return {
    id: row.id,
    merchantId: row.merchantId,
    customerId: row.customerId,
    planId: row.planId ?? null,
    purchaseId: row.purchaseId ?? null,
    sourceType: row.sourceType,
    settlementKey: row.settlementKey ?? null,
    planName: row.planNameSnapshot,
    status: effectiveStatus,
    totalDrinks: row.totalDrinks,
    reservedDrinks: row.reservedDrinks,
    redeemedDrinks: row.redeemedDrinks,
    availableDrinks,
    carryoverDrinks: row.carryoverDrinks,
    termsSnapshot: row.termsSnapshotJson,
    issuedAt: row.issuedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export async function getOrCreateLoyaltyConfig(
  db: DbOrTx,
  merchantId: string
): Promise<LoyaltyProgramConfigDto> {
  const [existing] = await db
    .select()
    .from(loyaltyProgramConfigs)
    .where(eq(loyaltyProgramConfigs.merchantId, merchantId))
    .limit(1);
  if (existing) {
    return serializeLoyaltyConfig(existing);
  }
  await db
    .insert(loyaltyProgramConfigs)
    .values({
      merchantId,
      policyApprovalStatus: 'configured_staging_pending_approval'
    })
    .onConflictDoNothing({ target: loyaltyProgramConfigs.merchantId });
  const [created] = await db
    .select()
    .from(loyaltyProgramConfigs)
    .where(eq(loyaltyProgramConfigs.merchantId, merchantId))
    .limit(1);
  return serializeLoyaltyConfig(created!);
}

export async function ensureDefaultLoyaltyTiers(db: DbOrTx, merchantId: string): Promise<void> {
  const existing = await db
    .select({ id: loyaltyTiers.id })
    .from(loyaltyTiers)
    .where(eq(loyaltyTiers.merchantId, merchantId))
    .limit(1);
  if (existing.length > 0) return;

  await db
    .insert(loyaltyTiers)
    .values([
      {
        merchantId,
        code: 'bronze',
        name: 'Kampot Bronze',
        nameKh: 'សំរឹទ្ធ កំពត',
        minLifetimePoints: 0,
        earnMultiplierBps: 10000,
        perksSummary: '10 pts per $1 real purchase · 1 stamp per eligible drink',
        perksSummaryKh: '១០ ពិន្ទុក្នុង ១ ដុល្លារ · ១ ត្រាក្នុង ១ កែវ',
        sortOrder: 1,
        isActive: true
      },
      {
        merchantId,
        code: 'silver',
        name: 'Kampot Silver',
        nameKh: 'ប្រាក់ កំពត',
        minLifetimePoints: 500,
        earnMultiplierBps: 12500,
        perksSummary: '1.25x points multiplier on verified real purchases',
        perksSummaryKh: 'ទទួលពិន្ទុ ១.២៥ ដងលើការទិញពិត',
        sortOrder: 2,
        isActive: true
      },
      {
        merchantId,
        code: 'gold',
        name: 'Kampot Gold Reserve',
        nameKh: 'មាស កំពត',
        minLifetimePoints: 1500,
        earnMultiplierBps: 15000,
        perksSummary: '1.5x points multiplier + priority counter perks',
        perksSummaryKh: 'ទទួលពិន្ទុ ១.៥ ដង និងអត្ថប្រយោជន៍ពិសេស',
        sortOrder: 3,
        isActive: true
      }
    ])
    .onConflictDoNothing({ target: [loyaltyTiers.merchantId, loyaltyTiers.code] });
}

export async function getOrCreateCustomerLoyaltyAccount(
  tx: DbOrTx,
  merchantId: string,
  customerId: string
): Promise<typeof customerLoyaltyAccounts.$inferSelect> {
  await ensureDefaultLoyaltyTiers(tx, merchantId);
  const [existing] = await tx
    .select()
    .from(customerLoyaltyAccounts)
    .where(
      and(
        eq(customerLoyaltyAccounts.merchantId, merchantId),
        eq(customerLoyaltyAccounts.customerId, customerId)
      )
    )
    .limit(1);
  if (existing) {
    return existing;
  }

  const [bronzeTier] = await tx
    .select({ id: loyaltyTiers.id })
    .from(loyaltyTiers)
    .where(and(eq(loyaltyTiers.merchantId, merchantId), eq(loyaltyTiers.isActive, true)))
    .orderBy(asc(loyaltyTiers.minLifetimePoints), asc(loyaltyTiers.sortOrder))
    .limit(1);

  await tx
    .insert(customerLoyaltyAccounts)
    .values({
      merchantId,
      customerId,
      currentTierId: bronzeTier?.id ?? null
    })
    .onConflictDoNothing({
      target: [customerLoyaltyAccounts.merchantId, customerLoyaltyAccounts.customerId]
    });

  const [created] = await tx
    .select()
    .from(customerLoyaltyAccounts)
    .where(
      and(
        eq(customerLoyaltyAccounts.merchantId, merchantId),
        eq(customerLoyaltyAccounts.customerId, customerId)
      )
    )
    .limit(1);
  return created!;
}

async function refreshCustomerTierId(
  tx: DbOrTx,
  merchantId: string,
  lifetimePointsEarned: number
): Promise<string | null> {
  const tiers = await tx
    .select()
    .from(loyaltyTiers)
    .where(and(eq(loyaltyTiers.merchantId, merchantId), eq(loyaltyTiers.isActive, true)))
    .orderBy(asc(loyaltyTiers.minLifetimePoints), asc(loyaltyTiers.sortOrder));
  let matched: typeof tiers[number] | undefined;
  for (const t of tiers) {
    if (lifetimePointsEarned >= t.minLifetimePoints) {
      matched = t;
    }
  }
  return matched?.id ?? tiers[0]?.id ?? null;
}

async function expireStalePointsIfNeeded(
  tx: DbOrTx,
  merchantId: string,
  account: typeof customerLoyaltyAccounts.$inferSelect,
  now: Date
): Promise<typeof customerLoyaltyAccounts.$inferSelect> {
  if (
    !account.pointsExpiresAt ||
    account.pointsExpiresAt.getTime() > now.getTime() ||
    account.pointsBalance <= account.reservedPoints
  ) {
    return account;
  }
  const expirablePoints = account.pointsBalance - account.reservedPoints;
  if (expirablePoints <= 0) return account;

  const nextBalance = account.reservedPoints;
  const [updated] = await tx
    .update(customerLoyaltyAccounts)
    .set({
      pointsBalance: nextBalance,
      pointsExpiresAt: null,
      updatedAt: now
    })
    .where(eq(customerLoyaltyAccounts.id, account.id))
    .returning();

  await tx
    .insert(loyaltyLedgerEntries)
    .values({
      merchantId,
      customerId: account.customerId,
      entryType: 'expire',
      pointsDelta: -expirablePoints,
      stampsDelta: 0,
      balanceAfterPoints: nextBalance,
      balanceAfterStamps: account.stampsBalance,
      reason: 'Unused loyalty points expired after inactivity window',
      idempotencyKey: `points-exp:${account.customerId}:${account.pointsExpiresAt.toISOString()}`
    })
    .onConflictDoNothing({
      target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
    });

  return updated ?? account;
}

export async function loadCustomerLoyaltySummary(
  db: DbOrTx,
  merchantId: string,
  customerId: string,
  options: { allowStagingLoyaltyRules?: boolean } = {}
): Promise<CustomerLoyaltySummaryDto> {
  const allowStagingLoyaltyRules = options.allowStagingLoyaltyRules ?? true;
  const now = new Date();
  const config = await getOrCreateLoyaltyConfig(db, merchantId);
  await ensureDefaultLoyaltyTiers(db, merchantId);
  let account = await getOrCreateCustomerLoyaltyAccount(db, merchantId, customerId);
  account = await expireStalePointsIfNeeded(db, merchantId, account, now);

  const [tierRows, passRows, purchaseRows, ledgerRows, redemptionRows] = await Promise.all([
    db
      .select()
      .from(loyaltyTiers)
      .where(and(eq(loyaltyTiers.merchantId, merchantId), eq(loyaltyTiers.isActive, true)))
      .orderBy(asc(loyaltyTiers.minLifetimePoints), asc(loyaltyTiers.sortOrder)),
    db
      .select()
      .from(customerPasses)
      .where(and(eq(customerPasses.merchantId, merchantId), eq(customerPasses.customerId, customerId)))
      .orderBy(desc(customerPasses.issuedAt)),
    db
      .select({
        p: customerPassPurchases,
        planName: passPlans.name,
        branchName: pickupLocations.name
      })
      .from(customerPassPurchases)
      .innerJoin(passPlans, eq(customerPassPurchases.planId, passPlans.id))
      .leftJoin(pickupLocations, eq(customerPassPurchases.branchId, pickupLocations.id))
      .where(
        and(
          eq(customerPassPurchases.merchantId, merchantId),
          eq(customerPassPurchases.customerId, customerId)
        )
      )
      .orderBy(desc(customerPassPurchases.createdAt))
      .limit(20),
    db
      .select()
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, merchantId),
          eq(loyaltyLedgerEntries.customerId, customerId)
        )
      )
      .orderBy(desc(loyaltyLedgerEntries.createdAt))
      .limit(50),
    db
      .select({
        r: passRedemptions,
        orderNumber: orders.orderNumber
      })
      .from(passRedemptions)
      .innerJoin(orders, eq(passRedemptions.orderId, orders.id))
      .where(
        and(eq(passRedemptions.merchantId, merchantId), eq(passRedemptions.customerId, customerId))
      )
      .orderBy(desc(passRedemptions.reservedAt))
      .limit(50)
  ]);

  const tiers = tierRows.map(serializeLoyaltyTier);
  let currentTier: LoyaltyTierDto | null = null;
  let nextTier: LoyaltyTierDto | null = null;
  for (const t of tiers) {
    if (account.lifetimePointsEarned >= t.minLifetimePoints) {
      currentTier = t;
    } else if (!nextTier) {
      nextTier = t;
    }
  }

  const passByPurchaseId = new Map(
    passRows.filter((p) => Boolean(p.purchaseId)).map((p) => [p.purchaseId!, p.id])
  );
  const availablePoints = Math.max(0, account.pointsBalance - account.reservedPoints);
  const stampsRemainder = account.stampsBalance % config.stampsForReward;
  const stampsUntilReward =
    account.stampsBalance >= config.stampsForReward
      ? 0
      : config.stampsForReward - stampsRemainder;
  const liveGateBlocked = isLoyaltyPolicyLiveBlocked(config, allowStagingLoyaltyRules);
  const stampRewardOffer: StampRewardOfferDto | null =
    liveGateBlocked || !config.isEnabled
      ? null
      : {
          isAvailable: account.stampsBalance >= config.stampsForReward,
          stampsRequired: config.stampsForReward,
          rewardType: config.stampRewardType,
          label: config.stampRewardLabel,
          labelKh: config.stampRewardLabelKh,
          capCents: config.stampRewardCapCents,
          validityDays: config.stampRewardValidityDays,
          bonusPoints: config.stampRewardBonusPoints,
          isStagingFixture: config.policyApprovalStatus !== 'approved_live'
        };

  return {
    customerId,
    merchantId,
    config,
    liveGateBlocked,
    stampRewardOffer,
    pointsBalance: account.pointsBalance,
    reservedPoints: account.reservedPoints,
    availablePoints,
    lifetimePointsEarned: account.lifetimePointsEarned,
    stampsBalance: account.stampsBalance,
    lifetimeStampsEarned: account.lifetimeStampsEarned,
    stampsUntilReward,
    currentTier,
    nextTier,
    pointsToNextTier: nextTier ? Math.max(0, nextTier.minLifetimePoints - account.lifetimePointsEarned) : 0,
    pointsExpiresAt: account.pointsExpiresAt ? account.pointsExpiresAt.toISOString() : null,
    tiers,
    passes: passRows.map((p) => serializeCustomerPass(p, now)),
    pendingPurchases: purchaseRows.map((row) =>
      serializeCustomerPassPurchase(row.p, {
        planName: row.planName,
        branchName: row.branchName ?? null,
        grantedPassId: passByPurchaseId.get(row.p.id) ?? null
      })
    ),
    ledgerEntries: ledgerRows.map((l) => ({
      id: l.id,
      merchantId: l.merchantId,
      customerId: l.customerId,
      orderId: l.orderId,
      paymentId: l.paymentId,
      refundId: l.refundId,
      branchId: l.branchId,
      actorUserId: l.actorUserId,
      entryType: l.entryType,
      pointsDelta: l.pointsDelta,
      stampsDelta: l.stampsDelta,
      balanceAfterPoints: l.balanceAfterPoints,
      balanceAfterStamps: l.balanceAfterStamps,
      reason: l.reason,
      createdAt: l.createdAt.toISOString()
    })),
    redemptions: redemptionRows.map((row) => ({
      id: row.r.id,
      merchantId: row.r.merchantId,
      passId: row.r.passId,
      orderId: row.r.orderId,
      orderNumber: row.orderNumber,
      customerId: row.r.customerId,
      branchId: row.r.branchId,
      drinksCount: row.r.drinksCount,
      coveredAmountCents: row.r.coveredAmountCents,
      upgradeChargeCents: row.r.upgradeChargeCents,
      status: row.r.status,
      reservedAt: row.r.reservedAt.toISOString(),
      finalizedAt: row.r.finalizedAt ? row.r.finalizedAt.toISOString() : null,
      releasedAt: row.r.releasedAt ? row.r.releasedAt.toISOString() : null,
      forfeitedAt: row.r.forfeitedAt ? row.r.forfeitedAt.toISOString() : null,
      reversedAt: row.r.reversedAt ? row.r.reversedAt.toISOString() : null,
      notes: row.r.notes
    }))
  };
}

export interface PreviewCartLineInput {
  productId: string;
  productName: string;
  categorySlug: string;
  quantity: number;
  baseUnitPriceCents: number;
  unitTotalPriceCents: number;
  lineTotalCents: number;
}

export async function evaluateLoyaltyAndPassPreview(
  tx: DbOrTx,
  params: {
    merchantId: string;
    customerId: string;
    branchId: string | null;
    passId?: string;
    passDrinksToRedeem?: number;
    redeemPoints?: number;
    lines: PreviewCartLineInput[];
    originalTotalCents: number;
    strictForCheckout?: boolean;
    allowStagingLoyaltyRules?: boolean;
    now?: Date;
  }
): Promise<LoyaltyRedemptionPreviewDto> {
  const now = params.now ?? new Date();
  const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);
  const allowStagingLoyaltyRules = params.allowStagingLoyaltyRules ?? true;
  if (isLoyaltyPolicyLiveBlocked(config, allowStagingLoyaltyRules)) {
    const requestedBenefit = Boolean(params.passId || (params.redeemPoints && params.redeemPoints > 0));
    if (params.strictForCheckout && requestedBenefit) {
      throw conflict(
        'LOYALTY_POLICY_APPROVAL_REQUIRED',
        'Rewards and drink passes are disabled in live mode until management approves the loyalty policy.'
      );
    }
    return {
      passId: null,
      passName: null,
      passDrinksRequested: 0,
      passDrinksCovered: 0,
      eligibleItemCount: 0,
      passCoveredCents: 0,
      modifierAndSizeUpgradeCents: 0,
      redeemedPoints: 0,
      loyaltyDiscountCents: 0,
      originalTotalCents: params.originalTotalCents,
      netTotalCents: params.originalTotalCents,
      requiresRealPaymentVerification: params.originalTotalCents > 0,
      passOnlyZeroSale: false,
      warnings: requestedBenefit
        ? ['Rewards and drink passes remain gated pending live policy sign-off.']
        : [],
      lineBreakdowns: params.lines.map((l) => ({
        productId: l.productId,
        productName: l.productName,
        quantity: l.quantity,
        drinksCovered: 0,
        coveredCents: 0,
        upgradeChargeCents: 0,
        ineligibleReason: null
      }))
    };
  }
  let passRow: typeof customerPasses.$inferSelect | undefined;
  const warnings: string[] = [];

  let passCoveredCents = 0;
  let modifierAndSizeUpgradeCents = 0;
  let passDrinksCovered = 0;
  const passDrinksRequested = params.passId ? (params.passDrinksToRedeem ?? 999) : 0;

  if (params.passId) {
    const query = tx
      .select()
      .from(customerPasses)
      .where(
        and(
          eq(customerPasses.id, params.passId),
          eq(customerPasses.merchantId, params.merchantId),
          eq(customerPasses.customerId, params.customerId)
        )
      );
    const rows = params.strictForCheckout ? await query.for('update').limit(1) : await query.limit(1);
    passRow = rows[0];
    if (!passRow) {
      if (params.strictForCheckout) {
        throw notFound('PASS_NOT_FOUND', 'Selected drink pass was not found for your account.');
      }
      warnings.push('Selected pass was not found.');
    } else if (passRow.status === 'revoked_refunded') {
      if (params.strictForCheckout) {
        throw conflict('PASS_REVOKED', 'This drink pass was refunded and cannot be redeemed.');
      }
      warnings.push('This drink pass was refunded.');
    } else if (passRow.status !== 'active' || passRow.expiresAt.getTime() <= now.getTime()) {
      if (params.strictForCheckout) {
        throw conflict('PASS_EXPIRED', 'This drink pass is expired or inactive.');
      }
      warnings.push('This drink pass is expired or inactive.');
    } else {
      const terms = passRow.termsSnapshotJson;
      if (
        terms.eligibleBranchIds.length > 0 &&
        (!params.branchId || !terms.eligibleBranchIds.includes(params.branchId))
      ) {
        if (params.strictForCheckout) {
          throw conflict(
            'PASS_BRANCH_INELIGIBLE',
            `${passRow.planNameSnapshot} is not valid at the selected Kampot Coffee branch.`
          );
        }
        warnings.push(`${passRow.planNameSnapshot} is not valid at the selected branch.`);
      }

      const availableDrinks = Math.max(
        0,
        passRow.totalDrinks - passRow.reservedDrinks - passRow.redeemedDrinks
      );
      if (availableDrinks <= 0) {
        if (params.strictForCheckout) {
          throw conflict(
            'PASS_INSUFFICIENT_ALLOWANCE',
            `${passRow.planNameSnapshot} has 0 remaining drinks available.`
          );
        }
        warnings.push(`${passRow.planNameSnapshot} has 0 remaining drinks.`);
      }
    }
  }

  let dailyRemaining = 999;
  let orderCap = 999;
  let availableDrinks = 0;

  if (passRow && passRow.status === 'active' && passRow.expiresAt.getTime() > now.getTime()) {
    const terms = passRow.termsSnapshotJson;
    const branchEligible =
      terms.eligibleBranchIds.length === 0 ||
      Boolean(params.branchId && terms.eligibleBranchIds.includes(params.branchId));

    if (branchEligible) {
      availableDrinks = Math.max(
        0,
        passRow.totalDrinks - passRow.reservedDrinks - passRow.redeemedDrinks
      );
      if (terms.maxDrinksPerOrder && terms.maxDrinksPerOrder > 0) {
        orderCap = terms.maxDrinksPerOrder;
      }
      if (terms.maxDrinksPerDay && terms.maxDrinksPerDay > 0) {
        const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const todayRows = await tx
          .select({ drinksCount: passRedemptions.drinksCount })
          .from(passRedemptions)
          .where(
            and(
              eq(passRedemptions.passId, passRow.id),
              inArray(passRedemptions.status, ['reserved', 'finalized']),
              gte(passRedemptions.reservedAt, startOfDay)
            )
          );
        const usedToday = todayRows.reduce((s, r) => s + r.drinksCount, 0);
        dailyRemaining = Math.max(0, terms.maxDrinksPerDay - usedToday);
        if (params.strictForCheckout && dailyRemaining <= 0) {
          throw conflict(
            'PASS_DAILY_LIMIT_EXCEEDED',
            `${passRow.planNameSnapshot} daily limit (${terms.maxDrinksPerDay}) reached for today.`
          );
        }
      }
    } else {
      availableDrinks = 0;
    }
  }

  let budgetDrinks = Math.min(availableDrinks, passDrinksRequested, orderCap, dailyRemaining);
  let eligibleItemCount = 0;
  const lineBreakdowns: LoyaltyRedemptionPreviewDto['lineBreakdowns'] = [];

  for (const line of params.lines) {
    if (!passRow || passRow.status !== 'active' || passRow.expiresAt.getTime() <= now.getTime()) {
      lineBreakdowns.push({
        productId: line.productId,
        productName: line.productName,
        quantity: line.quantity,
        drinksCovered: 0,
        coveredCents: 0,
        upgradeChargeCents: 0,
        ineligibleReason: null
      });
      continue;
    }

    const terms = passRow.termsSnapshotJson;
    if (
      terms.eligibleBranchIds.length > 0 &&
      (!params.branchId || !terms.eligibleBranchIds.includes(params.branchId))
    ) {
      lineBreakdowns.push({
        productId: line.productId,
        productName: line.productName,
        quantity: line.quantity,
        drinksCovered: 0,
        coveredCents: 0,
        upgradeChargeCents: 0,
        ineligibleReason: 'Branch is not eligible for this pass.'
      });
      continue;
    }

    const catOk =
      terms.eligibleCategorySlugs.length === 0 || terms.eligibleCategorySlugs.includes(line.categorySlug);
    const prodOk =
      terms.eligibleProductIds.length === 0 || terms.eligibleProductIds.includes(line.productId);

    if (!catOk || !prodOk) {
      lineBreakdowns.push({
        productId: line.productId,
        productName: line.productName,
        quantity: line.quantity,
        drinksCovered: 0,
        coveredCents: 0,
        upgradeChargeCents: 0,
        ineligibleReason: `${line.productName} is not covered by ${passRow.planNameSnapshot}.`
      });
      continue;
    }

    eligibleItemCount += line.quantity;
    const coverQty = Math.min(line.quantity, Math.max(0, budgetDrinks));
    budgetDrinks -= coverQty;

    const unitCoverable = Math.min(line.unitTotalPriceCents, Math.min(line.baseUnitPriceCents, terms.coveredUnitCapCents));
    const unitUpgrade = Math.max(0, line.unitTotalPriceCents - unitCoverable);

    const lineCovered = unitCoverable * coverQty;
    const lineUpgrade = unitUpgrade * coverQty;

    passDrinksCovered += coverQty;
    passCoveredCents += lineCovered;
    modifierAndSizeUpgradeCents += lineUpgrade;

    lineBreakdowns.push({
      productId: line.productId,
      productName: line.productName,
      quantity: line.quantity,
      drinksCovered: coverQty,
      coveredCents: lineCovered,
      upgradeChargeCents: lineUpgrade,
      ineligibleReason: null
    });
  }

  if (params.strictForCheckout && params.passId) {
    if (params.passDrinksToRedeem && passDrinksCovered < params.passDrinksToRedeem) {
      throw conflict(
        'PASS_INSUFFICIENT_ALLOWANCE',
        `Requested ${params.passDrinksToRedeem} pass drinks, but only ${passDrinksCovered} eligible drink(s) could be covered.`
      );
    }
    if (passDrinksCovered === 0) {
      throw conflict(
        'PASS_NOT_ELIGIBLE',
        warnings[0] ?? 'No items in your cart are eligible for the selected pass.'
      );
    }
  }

  passCoveredCents = Math.min(passCoveredCents, params.originalTotalCents);
  const remainingAfterPass = Math.max(0, params.originalTotalCents - passCoveredCents);

  let redeemedPoints = 0;
  let loyaltyDiscountCents = 0;
  if (params.redeemPoints && params.redeemPoints > 0) {
    if (!config.isEnabled) {
      if (params.strictForCheckout) {
        throw conflict('LOYALTY_DISABLED', 'Loyalty points redemption is currently paused.');
      }
      warnings.push('Loyalty redemption is currently paused.');
    } else {
      let account = await getOrCreateCustomerLoyaltyAccount(tx, params.merchantId, params.customerId);
      account = await expireStalePointsIfNeeded(tx, params.merchantId, account, now);
      const availPts = Math.max(0, account.pointsBalance - account.reservedPoints);

      if (params.redeemPoints > availPts) {
        if (params.strictForCheckout) {
          throw conflict(
            'INSUFFICIENT_LOYALTY_POINTS',
            `Requested ${params.redeemPoints} points, but only ${availPts} points are available.`
          );
        }
        warnings.push(`Only ${availPts} points available.`);
      } else if (params.redeemPoints < config.minRedeemPoints) {
        if (params.strictForCheckout) {
          throw badRequest(
            'MIN_REDEEM_POINTS_NOT_MET',
            `Minimum ${config.minRedeemPoints} points required for redemption.`
          );
        }
        warnings.push(`Minimum ${config.minRedeemPoints} points required.`);
      } else {
        const maxDiscountCents = Math.floor((remainingAfterPass * config.maxRedeemPctBps) / 10000);
        const requestedDiscount = params.redeemPoints * config.pointValueCents;
        loyaltyDiscountCents = Math.min(remainingAfterPass, maxDiscountCents, requestedDiscount);
        redeemedPoints =
          config.pointValueCents > 0
            ? Math.min(params.redeemPoints, Math.ceil(loyaltyDiscountCents / config.pointValueCents))
            : 0;
      }
    }
  }

  const netTotalCents = Math.max(0, remainingAfterPass - loyaltyDiscountCents);
  const hasPrepaidOrLoyaltyCoverage =
    Boolean(params.passId && passDrinksCovered > 0) || loyaltyDiscountCents > 0;
  const passOnlyZeroSale = Boolean(hasPrepaidOrLoyaltyCoverage && netTotalCents === 0);

  return {
    passId: passRow?.id ?? null,
    passName: passRow?.planNameSnapshot ?? null,
    passDrinksRequested: params.passId ? (params.passDrinksToRedeem ?? passDrinksCovered) : 0,
    passDrinksCovered,
    eligibleItemCount,
    passCoveredCents,
    modifierAndSizeUpgradeCents,
    redeemedPoints,
    loyaltyDiscountCents,
    originalTotalCents: params.originalTotalCents,
    netTotalCents,
    requiresRealPaymentVerification: netTotalCents > 0,
    passOnlyZeroSale,
    warnings,
    lineBreakdowns
  };
}

export async function reserveOrderLoyaltyAndPass(
  tx: DbOrTx,
  params: {
    merchantId: string;
    customerId: string;
    orderId: string;
    orderNumber: string;
    branchId: string | null;
    preview: LoyaltyRedemptionPreviewDto;
    now?: Date;
  }
): Promise<void> {
  const now = params.now ?? new Date();
  const { preview } = params;

  if (preview.passId && preview.passDrinksCovered > 0) {
    const [passRow] = await tx
      .select()
      .from(customerPasses)
      .where(
        and(
          eq(customerPasses.id, preview.passId),
          eq(customerPasses.merchantId, params.merchantId),
          eq(customerPasses.customerId, params.customerId)
        )
      )
      .for('update')
      .limit(1);

    if (!passRow || passRow.status !== 'active' || passRow.expiresAt.getTime() <= now.getTime()) {
      throw conflict('PASS_EXPIRED', 'Selected drink pass is no longer active.');
    }
    const avail = passRow.totalDrinks - passRow.reservedDrinks - passRow.redeemedDrinks;
    if (avail < preview.passDrinksCovered) {
      throw conflict(
        'PASS_INSUFFICIENT_ALLOWANCE',
        `${passRow.planNameSnapshot} has only ${avail} drink(s) remaining.`
      );
    }

    await tx
      .update(customerPasses)
      .set({
        reservedDrinks: passRow.reservedDrinks + preview.passDrinksCovered,
        updatedAt: now
      })
      .where(eq(customerPasses.id, passRow.id));

    await tx
      .insert(passRedemptions)
      .values({
        merchantId: params.merchantId,
        passId: passRow.id,
        orderId: params.orderId,
        customerId: params.customerId,
        branchId: params.branchId,
        drinksCount: preview.passDrinksCovered,
        coveredAmountCents: preview.passCoveredCents,
        upgradeChargeCents: preview.modifierAndSizeUpgradeCents,
        status: 'reserved',
        idempotencyKey: `pass-res:${params.orderId}:${passRow.id}`,
        reservedAt: now,
        notes: `Reserved ${preview.passDrinksCovered} drink(s) for ${params.orderNumber}`
      })
      .onConflictDoNothing({
        target: [passRedemptions.merchantId, passRedemptions.idempotencyKey]
      });
  }

  if (preview.redeemedPoints > 0) {
    const account = await getOrCreateCustomerLoyaltyAccount(tx, params.merchantId, params.customerId);
    const [locked] = await tx
      .select()
      .from(customerLoyaltyAccounts)
      .where(eq(customerLoyaltyAccounts.id, account.id))
      .for('update')
      .limit(1);
    const availPts = locked ? locked.pointsBalance - locked.reservedPoints : 0;
    if (!locked || availPts < preview.redeemedPoints) {
      throw conflict('INSUFFICIENT_LOYALTY_POINTS', 'Insufficient available loyalty points.');
    }
    await tx
      .update(customerLoyaltyAccounts)
      .set({
        reservedPoints: locked.reservedPoints + preview.redeemedPoints,
        updatedAt: now
      })
      .where(eq(customerLoyaltyAccounts.id, locked.id));

    await tx
      .insert(loyaltyLedgerEntries)
      .values({
        merchantId: params.merchantId,
        customerId: params.customerId,
        orderId: params.orderId,
        branchId: params.branchId,
        entryType: 'redeem_reserve',
        pointsDelta: -preview.redeemedPoints,
        stampsDelta: 0,
        balanceAfterPoints: locked.pointsBalance - (locked.reservedPoints + preview.redeemedPoints),
        balanceAfterStamps: locked.stampsBalance,
        reason: `Reserved ${preview.redeemedPoints} points on order ${params.orderNumber}`,
        idempotencyKey: `pts-res:${params.orderId}`
      })
      .onConflictDoNothing({
        target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
      });
  }
}

export async function finalizePassAndLoyaltyForOrderMilestone(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    milestone: 'paid' | 'preparing' | 'verified_pickup';
    actorUserId?: string | null;
    allowStagingLoyaltyRules?: boolean;
    now?: Date;
  }
): Promise<void> {
  const now = params.now ?? new Date();
  const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);
  const allowStagingLoyaltyRules = params.allowStagingLoyaltyRules ?? true;

  const shouldFinalizePass =
    params.milestone === 'verified_pickup' || config.passFinalizeMilestone === params.milestone;

  if (shouldFinalizePass) {
    const reservedRedemptions = await tx
      .select()
      .from(passRedemptions)
      .where(
        and(
          eq(passRedemptions.merchantId, params.merchantId),
          eq(passRedemptions.orderId, params.orderId),
          eq(passRedemptions.status, 'reserved')
        )
      )
      .for('update');

    for (const red of reservedRedemptions) {
      const [passRow] = await tx
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.id, red.passId))
        .for('update')
        .limit(1);
      if (passRow) {
        const nextReserved = Math.max(0, passRow.reservedDrinks - red.drinksCount);
        const nextRedeemed = passRow.redeemedDrinks + red.drinksCount;
        const nextStatus =
          nextRedeemed >= passRow.totalDrinks && nextReserved === 0 ? 'exhausted' : passRow.status;
        await tx
          .update(customerPasses)
          .set({
            reservedDrinks: nextReserved,
            redeemedDrinks: nextRedeemed,
            status: nextStatus,
            updatedAt: now
          })
          .where(eq(customerPasses.id, passRow.id));
      }

      await tx
        .update(passRedemptions)
        .set({
          status: 'finalized',
          finalizedAt: now,
          actorUserId: params.actorUserId ?? red.actorUserId
        })
        .where(eq(passRedemptions.id, red.id));
    }

    // Finalize reserved points if any
    const [reserveEntry] = await tx
      .select()
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, params.merchantId),
          eq(loyaltyLedgerEntries.orderId, params.orderId),
          eq(loyaltyLedgerEntries.entryType, 'redeem_reserve')
        )
      )
      .limit(1);

    if (reserveEntry && reserveEntry.pointsDelta < 0) {
      const reservedPts = Math.abs(reserveEntry.pointsDelta);
      const [finCheck] = await tx
        .select({ id: loyaltyLedgerEntries.id })
        .from(loyaltyLedgerEntries)
        .where(
          and(
            eq(loyaltyLedgerEntries.merchantId, params.merchantId),
            eq(loyaltyLedgerEntries.idempotencyKey, `pts-fin:${params.orderId}`)
          )
        )
        .limit(1);
      const [relCheck] = await tx
        .select({ id: loyaltyLedgerEntries.id })
        .from(loyaltyLedgerEntries)
        .where(
          and(
            eq(loyaltyLedgerEntries.merchantId, params.merchantId),
            eq(loyaltyLedgerEntries.idempotencyKey, `pts-rel:${params.orderId}`)
          )
        )
        .limit(1);

      if (!finCheck && !relCheck) {
        const account = await getOrCreateCustomerLoyaltyAccount(
          tx,
          params.merchantId,
          reserveEntry.customerId
        );
        const [locked] = await tx
          .select()
          .from(customerLoyaltyAccounts)
          .where(eq(customerLoyaltyAccounts.id, account.id))
          .for('update')
          .limit(1);
        if (locked) {
          const decReserved = Math.min(locked.reservedPoints, reservedPts);
          const nextBal = Math.max(0, locked.pointsBalance - decReserved);
          const nextRes = Math.max(0, locked.reservedPoints - decReserved);
          await tx
            .update(customerLoyaltyAccounts)
            .set({
              pointsBalance: nextBal,
              reservedPoints: nextRes,
              updatedAt: now
            })
            .where(eq(customerLoyaltyAccounts.id, locked.id));
          await tx
            .insert(loyaltyLedgerEntries)
            .values({
              merchantId: params.merchantId,
              customerId: reserveEntry.customerId,
              orderId: params.orderId,
              branchId: reserveEntry.branchId,
              actorUserId: params.actorUserId ?? null,
              entryType: 'redeem_finalize',
              pointsDelta: 0,
              stampsDelta: 0,
              balanceAfterPoints: nextBal - nextRes,
              balanceAfterStamps: locked.stampsBalance,
              reason: `Finalized ${decReserved} redeemed points`,
              idempotencyKey: `pts-fin:${params.orderId}`
            })
            .onConflictDoNothing({
              target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
            });
        }
      }
    }
  }

  // Earn points & stamps only when live-approved or staging-allowed, on configured milestone against verified real spend > $0
  if (
    config.isEnabled &&
    !isLoyaltyPolicyLiveBlocked(config, allowStagingLoyaltyRules) &&
    (params.milestone === config.earnMilestone || params.milestone === 'verified_pickup')
  ) {
    const [orderRow] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.merchantId, params.merchantId)))
      .limit(1);

    if (
      orderRow &&
      orderRow.status !== 'canceled' &&
      orderRow.paymentClassification === 'real_external' &&
      orderRow.verificationStatus === 'staff_verified' &&
      orderRow.totalCents > 0
    ) {
      if (
        config.eligibleBranchIds.length > 0 &&
        (!orderRow.pickupLocationId || !config.eligibleBranchIds.includes(orderRow.pickupLocationId))
      ) {
        return;
      }

      const [existingEarn] = await tx
        .select({ id: loyaltyLedgerEntries.id })
        .from(loyaltyLedgerEntries)
        .where(
          and(
            eq(loyaltyLedgerEntries.merchantId, params.merchantId),
            eq(loyaltyLedgerEntries.idempotencyKey, `earn:${orderRow.id}`)
          )
        )
        .limit(1);
      if (existingEarn) {
        return;
      }

      const itemRows = await tx
        .select({
          quantity: orderItems.quantity,
          lineTotalCents: orderItems.lineTotalCentsSnapshot,
          categorySlug: categories.slug
        })
        .from(orderItems)
        .leftJoin(products, eq(orderItems.productId, products.id))
        .leftJoin(categories, eq(products.categoryId, categories.id))
        .where(eq(orderItems.orderId, orderRow.id));

      const eligibleLines = itemRows.filter(
        (item) =>
          config.eligibleCategorySlugs.length === 0 ||
          (item.categorySlug && config.eligibleCategorySlugs.includes(item.categorySlug))
      );
      if (eligibleLines.length === 0) {
        return;
      }

      const eligibleStampsUnits = eligibleLines.reduce((s, l) => s + l.quantity, 0);
      const account = await getOrCreateCustomerLoyaltyAccount(tx, params.merchantId, orderRow.customerId);
      const [locked] = await tx
        .select()
        .from(customerLoyaltyAccounts)
        .where(eq(customerLoyaltyAccounts.id, account.id))
        .for('update')
        .limit(1);
      if (!locked) return;

      let multiplierBps = 10000;
      if (locked.currentTierId) {
        const [tier] = await tx
          .select({ earnMultiplierBps: loyaltyTiers.earnMultiplierBps })
          .from(loyaltyTiers)
          .where(eq(loyaltyTiers.id, locked.currentTierId))
          .limit(1);
        if (tier) multiplierBps = tier.earnMultiplierBps;
      }

      const earnedPoints = Math.floor(
        (orderRow.totalCents * config.pointsPerDollar * multiplierBps) / (100 * 10000)
      );
      const earnedStamps = eligibleStampsUnits * config.stampsPerEligibleDrink;
      if (earnedPoints <= 0 && earnedStamps <= 0) return;

      const nextPoints = locked.pointsBalance + earnedPoints;
      const nextLifetime = locked.lifetimePointsEarned + earnedPoints;
      const nextStamps = locked.stampsBalance + earnedStamps;
      const nextLifetimeStamps = locked.lifetimeStampsEarned + earnedStamps;
      const nextTierId = await refreshCustomerTierId(tx, params.merchantId, nextLifetime);
      const nextExpiresAt =
        config.pointsExpiryDays && config.pointsExpiryDays > 0
          ? new Date(now.getTime() + config.pointsExpiryDays * 86400_000)
          : locked.pointsExpiresAt;

      const inserted = await tx
        .insert(loyaltyLedgerEntries)
        .values({
          merchantId: params.merchantId,
          customerId: orderRow.customerId,
          orderId: orderRow.id,
          branchId: orderRow.pickupLocationId,
          actorUserId: params.actorUserId ?? null,
          entryType: 'earn_order',
          pointsDelta: earnedPoints,
          stampsDelta: earnedStamps,
          balanceAfterPoints: nextPoints - locked.reservedPoints,
          balanceAfterStamps: nextStamps,
          reason: `Earned on verified order ${orderRow.orderNumber}`,
          idempotencyKey: `earn:${orderRow.id}`,
          metadataJson: {
            realPaidCents: orderRow.totalCents,
            passCoveredCents: orderRow.passCoveredCents,
            multiplierBps
          }
        })
        .onConflictDoNothing({
          target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
        })
        .returning({ id: loyaltyLedgerEntries.id });

      if (inserted.length > 0) {
        await tx
          .update(customerLoyaltyAccounts)
          .set({
            pointsBalance: nextPoints,
            lifetimePointsEarned: nextLifetime,
            stampsBalance: nextStamps,
            lifetimeStampsEarned: nextLifetimeStamps,
            currentTierId: nextTierId,
            pointsExpiresAt: nextExpiresAt,
            updatedAt: now
          })
          .where(eq(customerLoyaltyAccounts.id, locked.id));
      }
    }
  }
}

async function restoreOrReverseOrderPassAndPoints(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    actorUserId?: string | null;
    reason?: string;
    auditAction: 'loyalty.pass_redemption.reversed_on_cancel' | 'loyalty.pass_redemption.reversed_on_noshow';
    pointsReversalPrefix: string;
    now: Date;
  }
): Promise<void> {
  const { now } = params;
  const openOrFinalized = await tx
    .select()
    .from(passRedemptions)
    .where(
      and(
        eq(passRedemptions.merchantId, params.merchantId),
        eq(passRedemptions.orderId, params.orderId),
        inArray(passRedemptions.status, ['reserved', 'finalized'])
      )
    )
    .for('update');

  for (const red of openOrFinalized) {
    const [passRow] = await tx
      .select()
      .from(customerPasses)
      .where(eq(customerPasses.id, red.passId))
      .for('update')
      .limit(1);

    if (red.status === 'reserved') {
      if (passRow) {
        const nextReserved = Math.max(0, passRow.reservedDrinks - red.drinksCount);
        await tx
          .update(customerPasses)
          .set({
            reservedDrinks: nextReserved,
            updatedAt: now
          })
          .where(eq(customerPasses.id, passRow.id));
      }
      await tx
        .update(passRedemptions)
        .set({
          status: 'released',
          releasedAt: now,
          actorUserId: params.actorUserId ?? red.actorUserId,
          notes: params.reason ?? red.notes
        })
        .where(eq(passRedemptions.id, red.id));
    } else if (red.status === 'finalized') {
      if (passRow) {
        const nextRedeemed = Math.max(0, passRow.redeemedDrinks - red.drinksCount);
        const reactivate =
          passRow.status === 'exhausted' &&
          nextRedeemed < passRow.totalDrinks &&
          passRow.expiresAt.getTime() > now.getTime();
        await tx
          .update(customerPasses)
          .set({
            redeemedDrinks: nextRedeemed,
            status: reactivate ? 'active' : passRow.status,
            updatedAt: now
          })
          .where(eq(customerPasses.id, passRow.id));
      }
      await tx
        .update(passRedemptions)
        .set({
          status: 'reversed',
          reversedAt: now,
          actorUserId: params.actorUserId ?? red.actorUserId,
          notes: params.reason ?? 'Reversed finalized pass drink allowance'
        })
        .where(eq(passRedemptions.id, red.id));

      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: params.merchantId,
        branchId: red.branchId,
        actorUserId: params.actorUserId ?? null,
        actorType: params.actorUserId ? 'merchant_staff' : 'system',
        action: params.auditAction,
        targetType: 'pass_redemption',
        targetId: red.id,
        metadata: {
          orderId: params.orderId,
          passId: red.passId,
          drinksRestored: red.drinksCount,
          reason: params.reason ?? null
        }
      });
    }
  }

  const [reserveEntry] = await tx
    .select()
    .from(loyaltyLedgerEntries)
    .where(
      and(
        eq(loyaltyLedgerEntries.merchantId, params.merchantId),
        eq(loyaltyLedgerEntries.orderId, params.orderId),
        eq(loyaltyLedgerEntries.entryType, 'redeem_reserve')
      )
    )
    .limit(1);

  if (reserveEntry && reserveEntry.pointsDelta < 0) {
    const reservedPts = Math.abs(reserveEntry.pointsDelta);
    const [existingClosure] = await tx
      .select({ id: loyaltyLedgerEntries.id, idempotencyKey: loyaltyLedgerEntries.idempotencyKey })
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, params.merchantId),
          inArray(loyaltyLedgerEntries.idempotencyKey, [
            `pts-fin:${params.orderId}`,
            `pts-rel:${params.orderId}`,
            `pts-rev-cancel:${params.orderId}`,
            `pts-rev-noshow:${params.orderId}`
          ])
        )
      )
      .limit(1);

    const [alreadyReversed] = await tx
      .select({ id: loyaltyLedgerEntries.id })
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, params.merchantId),
          inArray(loyaltyLedgerEntries.idempotencyKey, [
            `pts-rel:${params.orderId}`,
            `pts-rev-cancel:${params.orderId}`,
            `pts-rev-noshow:${params.orderId}`
          ])
        )
      )
      .limit(1);

    if (!alreadyReversed) {
      const [locked] = await tx
        .select()
        .from(customerLoyaltyAccounts)
        .where(
          and(
            eq(customerLoyaltyAccounts.merchantId, params.merchantId),
            eq(customerLoyaltyAccounts.customerId, reserveEntry.customerId)
          )
        )
        .for('update')
        .limit(1);

      if (locked) {
        if (!existingClosure) {
          const relPts = Math.min(locked.reservedPoints, reservedPts);
          const nextRes = Math.max(0, locked.reservedPoints - relPts);
          const inserted = await tx
            .insert(loyaltyLedgerEntries)
            .values({
              merchantId: params.merchantId,
              customerId: reserveEntry.customerId,
              orderId: params.orderId,
              branchId: reserveEntry.branchId,
              actorUserId: params.actorUserId ?? null,
              entryType: 'redeem_release',
              pointsDelta: relPts,
              stampsDelta: 0,
              balanceAfterPoints: locked.pointsBalance - nextRes,
              balanceAfterStamps: locked.stampsBalance,
              reason: params.reason ?? 'Released reserved points on order termination',
              idempotencyKey: `pts-rel:${params.orderId}`
            })
            .onConflictDoNothing({
              target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
            })
            .returning({ id: loyaltyLedgerEntries.id });
          if (inserted.length > 0 && relPts > 0) {
            await tx
              .update(customerLoyaltyAccounts)
              .set({
                reservedPoints: nextRes,
                updatedAt: now
              })
              .where(eq(customerLoyaltyAccounts.id, locked.id));
          }
        } else if (existingClosure.idempotencyKey === `pts-fin:${params.orderId}`) {
          const nextPoints = locked.pointsBalance + reservedPts;
          const inserted = await tx
            .insert(loyaltyLedgerEntries)
            .values({
              merchantId: params.merchantId,
              customerId: reserveEntry.customerId,
              orderId: params.orderId,
              branchId: reserveEntry.branchId,
              actorUserId: params.actorUserId ?? null,
              entryType: 'redeem_release',
              pointsDelta: reservedPts,
              stampsDelta: 0,
              balanceAfterPoints: nextPoints - locked.reservedPoints,
              balanceAfterStamps: locked.stampsBalance,
              reason: params.reason ?? 'Reversed finalized points on order cancellation/no-show release',
              idempotencyKey: `${params.pointsReversalPrefix}:${params.orderId}`
            })
            .onConflictDoNothing({
              target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
            })
            .returning({ id: loyaltyLedgerEntries.id });
          if (inserted.length > 0) {
            await tx
              .update(customerLoyaltyAccounts)
              .set({
                pointsBalance: nextPoints,
                updatedAt: now
              })
              .where(eq(customerLoyaltyAccounts.id, locked.id));
          }
        }
      }
    }
  }
}

export async function releaseOrderLoyaltyAndPass(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    actorUserId?: string | null;
    reason?: string;
    now?: Date;
  }
): Promise<void> {
  await restoreOrReverseOrderPassAndPoints(tx, {
    merchantId: params.merchantId,
    orderId: params.orderId,
    actorUserId: params.actorUserId,
    reason: params.reason ?? 'Released reserved allowance on cancellation/expiry',
    auditAction: 'loyalty.pass_redemption.reversed_on_cancel',
    pointsReversalPrefix: 'pts-rev-cancel',
    now: params.now ?? new Date()
  });
}

export async function settleOrderLoyaltyAndPassOnCancellation(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    actorUserId?: string | null;
    reason?: string;
    inPreparationOrReady: boolean;
    now?: Date;
  }
): Promise<void> {
  await restoreOrReverseOrderPassAndPoints(tx, {
    merchantId: params.merchantId,
    orderId: params.orderId,
    actorUserId: params.actorUserId,
    reason:
      params.reason ??
      (params.inPreparationOrReady
        ? 'Restored/reversed pass and points allowance on staff in-prep cancellation'
        : 'Released pass and points allowance on pre-prep cancellation'),
    auditAction: 'loyalty.pass_redemption.reversed_on_cancel',
    pointsReversalPrefix: 'pts-rev-cancel',
    now: params.now ?? new Date()
  });
}

export async function handleNoShowPassAndLoyalty(
  tx: DbOrTx,
  params: {
    merchantId: string;
    orderId: string;
    actorUserId: string;
    now?: Date;
  }
): Promise<void> {
  const now = params.now ?? new Date();
  const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);

  if (config.noShowPolicy === 'release') {
    await restoreOrReverseOrderPassAndPoints(tx, {
      merchantId: params.merchantId,
      orderId: params.orderId,
      actorUserId: params.actorUserId,
      reason: 'No-show released pass and points allowance per merchant policy',
      auditAction: 'loyalty.pass_redemption.reversed_on_noshow',
      pointsReversalPrefix: 'pts-rev-noshow',
      now
    });
    return;
  }

  const candidateRedemptions = await tx
    .select()
    .from(passRedemptions)
    .where(
      and(
        eq(passRedemptions.merchantId, params.merchantId),
        eq(passRedemptions.orderId, params.orderId),
        inArray(passRedemptions.status, ['reserved', 'finalized'])
      )
    )
    .for('update');

  for (const red of candidateRedemptions) {
    if (red.status === 'reserved') {
      const [passRow] = await tx
        .select()
        .from(customerPasses)
        .where(eq(customerPasses.id, red.passId))
        .for('update')
        .limit(1);
      if (passRow) {
        const nextReserved = Math.max(0, passRow.reservedDrinks - red.drinksCount);
        const nextRedeemed = passRow.redeemedDrinks + red.drinksCount;
        await tx
          .update(customerPasses)
          .set({
            reservedDrinks: nextReserved,
            redeemedDrinks: nextRedeemed,
            status: nextRedeemed >= passRow.totalDrinks && nextReserved === 0 ? 'exhausted' : passRow.status,
            updatedAt: now
          })
          .where(eq(customerPasses.id, passRow.id));
      }
    }

    await tx
      .update(passRedemptions)
      .set({
        status: 'forfeited',
        forfeitedAt: now,
        actorUserId: params.actorUserId,
        notes: 'Forfeited on customer pickup no-show'
      })
      .where(eq(passRedemptions.id, red.id));
  }

  const [reserveEntry] = await tx
    .select()
    .from(loyaltyLedgerEntries)
    .where(
      and(
        eq(loyaltyLedgerEntries.merchantId, params.merchantId),
        eq(loyaltyLedgerEntries.orderId, params.orderId),
        eq(loyaltyLedgerEntries.entryType, 'redeem_reserve')
      )
    )
    .limit(1);

  if (reserveEntry && reserveEntry.pointsDelta < 0) {
    const reservedPts = Math.abs(reserveEntry.pointsDelta);
    const [existingClosure] = await tx
      .select({ id: loyaltyLedgerEntries.id })
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, params.merchantId),
          inArray(loyaltyLedgerEntries.idempotencyKey, [
            `pts-fin:${params.orderId}`,
            `pts-rel:${params.orderId}`,
            `pts-rev-cancel:${params.orderId}`,
            `pts-rev-noshow:${params.orderId}`
          ])
        )
      )
      .limit(1);

    if (!existingClosure) {
      const [locked] = await tx
        .select()
        .from(customerLoyaltyAccounts)
        .where(
          and(
            eq(customerLoyaltyAccounts.merchantId, params.merchantId),
            eq(customerLoyaltyAccounts.customerId, reserveEntry.customerId)
          )
        )
        .for('update')
        .limit(1);
      if (locked) {
        const decReserved = Math.min(locked.reservedPoints, reservedPts);
        const nextBal = Math.max(0, locked.pointsBalance - decReserved);
        const nextRes = Math.max(0, locked.reservedPoints - decReserved);
        const inserted = await tx
          .insert(loyaltyLedgerEntries)
          .values({
            merchantId: params.merchantId,
            customerId: reserveEntry.customerId,
            orderId: params.orderId,
            branchId: reserveEntry.branchId,
            actorUserId: params.actorUserId,
            entryType: 'redeem_finalize',
            pointsDelta: 0,
            stampsDelta: 0,
            balanceAfterPoints: nextBal - nextRes,
            balanceAfterStamps: locked.stampsBalance,
            reason: `Forfeited ${decReserved} reserved points on customer no-show`,
            idempotencyKey: `pts-fin:${params.orderId}`
          })
          .onConflictDoNothing({
            target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
          })
          .returning({ id: loyaltyLedgerEntries.id });
        if (inserted.length > 0 && decReserved > 0) {
          await tx
            .update(customerLoyaltyAccounts)
            .set({
              pointsBalance: nextBal,
              reservedPoints: nextRes,
              updatedAt: now
            })
            .where(eq(customerLoyaltyAccounts.id, locked.id));
        }
      }
    }
  }
}

export async function clawbackOrderLoyaltyOnRefund(
  tx: DbOrTx,
  params: {
    merchantId: string;
    order: typeof orders.$inferSelect;
    refund: { id: string; refundNumber: string; amountCents: number; reason: string };
    actorUserId: string;
    now?: Date;
  }
): Promise<void> {
  const now = params.now ?? new Date();
  const { merchantId, order, refund } = params;

  const [existingClaw] = await tx
    .select({ id: loyaltyLedgerEntries.id })
    .from(loyaltyLedgerEntries)
    .where(
      and(
        eq(loyaltyLedgerEntries.merchantId, merchantId),
        eq(loyaltyLedgerEntries.idempotencyKey, `clawback:${refund.id}`)
      )
    )
    .limit(1);
  if (existingClaw) return;

  const [earnEntry] = await tx
    .select()
    .from(loyaltyLedgerEntries)
    .where(
      and(
        eq(loyaltyLedgerEntries.merchantId, merchantId),
        eq(loyaltyLedgerEntries.orderId, order.id),
        eq(loyaltyLedgerEntries.entryType, 'earn_order')
      )
    )
    .limit(1);
  if (!earnEntry || (earnEntry.pointsDelta <= 0 && earnEntry.stampsDelta <= 0)) {
    return;
  }

  const priorClaws = await tx
    .select({ pointsDelta: loyaltyLedgerEntries.pointsDelta, stampsDelta: loyaltyLedgerEntries.stampsDelta })
    .from(loyaltyLedgerEntries)
    .where(
      and(
        eq(loyaltyLedgerEntries.merchantId, merchantId),
        eq(loyaltyLedgerEntries.orderId, order.id),
        eq(loyaltyLedgerEntries.entryType, 'refund_clawback')
      )
    );
  const alreadyClawedPts = priorClaws.reduce((s, r) => s + Math.abs(r.pointsDelta), 0);
  const alreadyClawedStamps = priorClaws.reduce((s, r) => s + Math.abs(r.stampsDelta), 0);
  const remEarnedPts = Math.max(0, earnEntry.pointsDelta - alreadyClawedPts);
  const remEarnedStamps = Math.max(0, earnEntry.stampsDelta - alreadyClawedStamps);
  if (remEarnedPts === 0 && remEarnedStamps === 0) return;

  const allCompletedRefunds = await tx
    .select({ id: orderRefunds.id, amountCents: orderRefunds.amountCents, status: orderRefunds.status })
    .from(orderRefunds)
    .where(eq(orderRefunds.orderId, order.id));
  const totalRefundedCents = allCompletedRefunds
    .filter((r) => r.status === 'completed' || r.id === refund.id)
    .reduce((s, r) => s + r.amountCents, 0);
  const isFullRefund = order.totalCents <= 0 || totalRefundedCents >= order.totalCents;

  const clawPts = isFullRefund
    ? remEarnedPts
    : Math.min(remEarnedPts, Math.round((earnEntry.pointsDelta * refund.amountCents) / order.totalCents));
  const clawStamps = isFullRefund
    ? remEarnedStamps
    : Math.min(remEarnedStamps, Math.round((earnEntry.stampsDelta * refund.amountCents) / order.totalCents));
  if (clawPts <= 0 && clawStamps <= 0) return;

  const [locked] = await tx
    .select()
    .from(customerLoyaltyAccounts)
    .where(
      and(
        eq(customerLoyaltyAccounts.merchantId, merchantId),
        eq(customerLoyaltyAccounts.customerId, order.customerId)
      )
    )
    .for('update')
    .limit(1);
  if (!locked) return;

  const maxRemovablePts = Math.max(0, locked.pointsBalance - locked.reservedPoints);
  const finalClawPts = Math.min(clawPts, maxRemovablePts);
  const finalClawStamps = Math.min(clawStamps, locked.stampsBalance);
  const nextPoints = Math.max(locked.reservedPoints, locked.pointsBalance - finalClawPts);
  const nextStamps = Math.max(0, locked.stampsBalance - finalClawStamps);

  await tx
    .update(customerLoyaltyAccounts)
    .set({
      pointsBalance: nextPoints,
      stampsBalance: nextStamps,
      updatedAt: now
    })
    .where(eq(customerLoyaltyAccounts.id, locked.id));

  await tx
    .insert(loyaltyLedgerEntries)
    .values({
      merchantId,
      customerId: order.customerId,
      orderId: order.id,
      refundId: refund.id,
      branchId: order.pickupLocationId,
      actorUserId: params.actorUserId,
      entryType: 'refund_clawback',
      pointsDelta: -finalClawPts,
      stampsDelta: -finalClawStamps,
      balanceAfterPoints: nextPoints - locked.reservedPoints,
      balanceAfterStamps: nextStamps,
      reason: `Clawback for ${isFullRefund ? 'full' : 'partial'} refund ${refund.refundNumber}: ${refund.reason}`,
      idempotencyKey: `clawback:${refund.id}`
    })
    .onConflictDoNothing({
      target: [loyaltyLedgerEntries.merchantId, loyaltyLedgerEntries.idempotencyKey]
    });
}

function buildPurchaseTermsSnapshot(
  plan: typeof passPlans.$inferSelect,
  now: Date
): PassPurchaseTermsSnapshotDto {
  return {
    planId: plan.id,
    code: plan.code,
    name: plan.name,
    nameKh: plan.nameKh ?? null,
    planType: plan.planType,
    priceCents: plan.priceCents,
    currency: plan.currency.trim() || 'USD',
    totalDrinks: plan.totalDrinks,
    maxDrinksPerDay: plan.maxDrinksPerDay ?? null,
    maxDrinksPerOrder: plan.maxDrinksPerOrder ?? null,
    validityDays: plan.validityDays,
    coveredUnitCapCents: plan.coveredUnitCapCents,
    eligibleCategorySlugs: [...(plan.eligibleCategorySlugsJson ?? [])],
    eligibleProductIds: [...(plan.eligibleProductIdsJson ?? [])],
    eligibleBranchIds: [...(plan.eligibleBranchIdsJson ?? [])],
    capturedAt: now.toISOString()
  };
}

export function buildPassPurchaseSettlementKey(
  paymentMethod: 'cash' | 'external_khqr' | 'cutluy_khqr',
  rawExternalReference: string | null | undefined,
  settlementMovementId?: string | null
): { settlementKey: string; displayRef: string; canonicalProvider: string; normalizedReference: string } {
  const trimmed = rawExternalReference?.trim() ?? '';
  if (paymentMethod === 'external_khqr' || paymentMethod === 'cutluy_khqr') {
    if (!trimmed) {
      throw badRequest(
        'PAYMENT_REFERENCE_REQUIRED',
        'A verified provider QR transaction reference is required before granting a QR-paid pass.'
      );
    }
    const id = buildCanonicalSettlementIdentity(paymentMethod, trimmed);
    return {
      settlementKey: id.settlementKey,
      displayRef: id.displayReference,
      canonicalProvider: id.canonicalProvider,
      normalizedReference: id.normalizedReference
    };
  }

  if (trimmed) {
    const id = buildCanonicalSettlementIdentity('cash', trimmed);
    return {
      settlementKey: id.settlementKey,
      displayRef: id.displayReference,
      canonicalProvider: id.canonicalProvider,
      normalizedReference: id.normalizedReference
    };
  }

  if (settlementMovementId) {
    const fallbackRef = `CASH-SET-${settlementMovementId.slice(0, 8).toUpperCase()}`;
    const id = buildCanonicalSettlementIdentity('cash', `MOVEMENT-${settlementMovementId}`);
    return {
      settlementKey: id.settlementKey,
      displayRef: fallbackRef,
      canonicalProvider: id.canonicalProvider,
      normalizedReference: id.normalizedReference
    };
  }

  throw badRequest(
    'PAYMENT_REFERENCE_REQUIRED',
    'A recorded counter cash receipt reference or recorded cash drawer settlementId is required before granting a cash-paid pass.'
  );
}

async function lockOpenBranchRegisterForPassCash(
  tx: DbOrTx,
  merchantId: string,
  branchId: string,
  registerSessionId?: string
): Promise<typeof posRegisterSessions.$inferSelect> {
  if (registerSessionId) {
    const [selected] = await tx
      .select()
      .from(posRegisterSessions)
      .where(
        and(
          eq(posRegisterSessions.id, registerSessionId),
          eq(posRegisterSessions.merchantId, merchantId)
        )
      )
      .for('update')
      .limit(1);
    if (!selected) {
      throw notFound('REGISTER_SESSION_NOT_FOUND', 'Selected cash register session was not found.');
    }
    if (selected.branchId !== branchId) {
      throw conflict(
        'REGISTER_SESSION_BRANCH_MISMATCH',
        'Selected register session does not belong to the pass purchase branch.'
      );
    }
    if (selected.status !== 'open') {
      throw conflict(
        'REGISTER_SESSION_CLOSED',
        `Register ${selected.registerCode} is closed. Open a new register session before verifying or refunding cash pass payments.`
      );
    }
    return selected;
  }

  const [openReg] = await tx
    .select()
    .from(posRegisterSessions)
    .where(
      and(
        eq(posRegisterSessions.merchantId, merchantId),
        eq(posRegisterSessions.branchId, branchId),
        eq(posRegisterSessions.status, 'open')
      )
    )
    .orderBy(desc(posRegisterSessions.openedAt))
    .for('update')
    .limit(1);

  if (openReg) {
    return openReg;
  }

  const [latestReg] = await tx
    .select({ id: posRegisterSessions.id, status: posRegisterSessions.status, registerCode: posRegisterSessions.registerCode })
    .from(posRegisterSessions)
    .where(
      and(
        eq(posRegisterSessions.merchantId, merchantId),
        eq(posRegisterSessions.branchId, branchId)
      )
    )
    .orderBy(desc(posRegisterSessions.openedAt))
    .limit(1);

  if (latestReg && latestReg.status !== 'open') {
    throw conflict(
      'REGISTER_SESSION_CLOSED',
      `Register ${latestReg.registerCode} was closed at this branch. Open a new register session before processing cash pass verification or refund.`
    );
  }

  throw conflict(
    'REGISTER_SESSION_REQUIRED',
    'An open cash register session is required at this branch before processing cash pass verification or refund.'
  );
}

export async function assignPassPurchaseBranch(
  db: AppDb,
  params: {
    merchantId: string;
    purchaseId: string;
    branchId: string;
    actorUserId: string;
    note?: string;
  }
): Promise<CustomerPassPurchaseDto> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [purchase] = await tx
      .select()
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.id, params.purchaseId),
          eq(customerPassPurchases.merchantId, params.merchantId)
        )
      )
      .for('update')
      .limit(1);

    if (!purchase) {
      throw notFound('PASS_PURCHASE_NOT_FOUND', 'Pass purchase was not found.');
    }

    const [loc] = await tx
      .select({ id: pickupLocations.id, name: pickupLocations.name })
      .from(pickupLocations)
      .where(
        and(
          eq(pickupLocations.id, params.branchId),
          eq(pickupLocations.merchantId, params.merchantId)
        )
      )
      .limit(1);
    if (!loc) {
      throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
    }

    if (
      purchase.verificationStatus !== 'unverified' &&
      purchase.branchId !== null &&
      purchase.branchId !== params.branchId
    ) {
      throw conflict(
        'PASS_PURCHASE_BRANCH_LOCKED',
        'Verified or refunded pass purchases cannot be reassigned to a different branch.'
      );
    }

    const [updated] = await tx
      .update(customerPassPurchases)
      .set({
        branchId: params.branchId,
        updatedAt: now
      })
      .where(eq(customerPassPurchases.id, purchase.id))
      .returning();

    const [plan] = await tx
      .select({ name: passPlans.name })
      .from(passPlans)
      .where(eq(passPlans.id, purchase.planId))
      .limit(1);
    const [existingPass] = await tx
      .select({ id: customerPasses.id })
      .from(customerPasses)
      .where(eq(customerPasses.purchaseId, purchase.id))
      .limit(1);

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: params.branchId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'loyalty.pass_purchase.branch_assigned',
      targetType: 'customer_pass_purchase',
      targetId: purchase.id,
      metadata: {
        previousBranchId: purchase.branchId,
        assignedBranchId: params.branchId,
        assignedBranchName: loc.name,
        note: params.note ?? null
      }
    });

    return serializeCustomerPassPurchase(updated!, {
      planName: updated!.termsSnapshotJson?.name ?? plan?.name ?? 'Pass',
      branchName: loc.name,
      grantedPassId: existingPass?.id ?? null
    });
  });
}

export async function createCustomerPassPurchase(
  db: AppDb,
  params: {
    merchantId: string;
    customerId: string;
    planId: string;
    branchId?: string | null;
    renewedFromPassId?: string | null;
    paymentMethod: 'cash' | 'external_khqr' | 'cutluy_khqr';
    externalReference?: string | null;
    allowStagingLoyaltyRules?: boolean;
  }
): Promise<CustomerPassPurchaseDto> {
  const config = await getOrCreateLoyaltyConfig(db, params.merchantId);
  assertLoyaltyPolicyActiveForMutation(config, params.allowStagingLoyaltyRules ?? true);

  const [plan] = await db
    .select()
    .from(passPlans)
    .where(and(eq(passPlans.id, params.planId), eq(passPlans.merchantId, params.merchantId), eq(passPlans.isActive, true)))
    .limit(1);
  if (!plan) {
    throw notFound('PASS_PLAN_NOT_FOUND', 'Pass or membership plan not found or inactive.');
  }

  let branchName: string | null = null;
  if (params.branchId) {
    const [loc] = await db
      .select({ id: pickupLocations.id, name: pickupLocations.name })
      .from(pickupLocations)
      .where(and(eq(pickupLocations.id, params.branchId), eq(pickupLocations.merchantId, params.merchantId)))
      .limit(1);
    if (!loc) throw notFound('LOCATION_NOT_FOUND', 'Branch not found.');
    branchName = loc.name;
  }

  if (params.renewedFromPassId) {
    const [oldPass] = await db
      .select({ id: customerPasses.id })
      .from(customerPasses)
      .where(
        and(
          eq(customerPasses.id, params.renewedFromPassId),
          eq(customerPasses.merchantId, params.merchantId),
          eq(customerPasses.customerId, params.customerId)
        )
      )
      .limit(1);
    if (!oldPass) {
      throw notFound('PASS_NOT_FOUND', 'Original pass to renew was not found.');
    }
  }

  const now = new Date();
  const termsSnapshot = buildPurchaseTermsSnapshot(plan, now);

  const [created] = await db
    .insert(customerPassPurchases)
    .values({
      merchantId: params.merchantId,
      customerId: params.customerId,
      planId: plan.id,
      branchId: params.branchId ?? null,
      renewedFromPassId: params.renewedFromPassId ?? null,
      paymentMethod: params.paymentMethod,
      paymentClassification: 'real_external',
      verificationStatus: 'unverified',
      providerEvidenceStatus: 'none',
      amountCents: termsSnapshot.priceCents,
      currency: termsSnapshot.currency,
      externalReference: params.externalReference ?? null,
      termsSnapshotJson: termsSnapshot
    })
    .returning();

  return serializeCustomerPassPurchase(created!, {
    planName: termsSnapshot.name,
    branchName,
    grantedPassId: null
  });
}

export async function verifyAndGrantPassPurchase(
  db: AppDb,
  params: {
    merchantId: string;
    purchaseId: string;
    actorUserId: string;
    allowedBranchIds: string[] | null;
    canReviewBranchless?: boolean;
    assignBranchId?: string;
    externalReference?: string;
    settlementId?: string;
    registerSessionId?: string;
    note?: string;
    confirmLegacyPlanTerms?: boolean;
    allowStagingLoyaltyRules?: boolean;
  }
): Promise<{ purchase: CustomerPassPurchaseDto; pass: CustomerPassDto; idempotentReplay: boolean }> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);

    const [purchase] = await tx
      .select()
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.id, params.purchaseId),
          eq(customerPassPurchases.merchantId, params.merchantId)
        )
      )
      .for('update')
      .limit(1);

    if (!purchase) {
      throw notFound('PASS_PURCHASE_NOT_FOUND', 'Pass purchase request was not found.');
    }

    const canReviewBranchless =
      params.canReviewBranchless ?? params.allowedBranchIds === null;

    if (purchase.branchId === null) {
      if (!canReviewBranchless) {
        throw forbidden(
          'PASS_PURCHASE_BRANCH_REQUIRED',
          'This pass purchase has no assigned branch. An authorized merchant-wide reviewer must assign a branch before verification.'
        );
      }
    } else if (
      params.allowedBranchIds !== null &&
      !params.allowedBranchIds.includes(purchase.branchId)
    ) {
      throw forbidden(
        'BRANCH_ACCESS_DENIED',
        'Pass purchase belongs to another branch outside your authorized scope.'
      );
    }

    const [plan] = await tx
      .select()
      .from(passPlans)
      .where(eq(passPlans.id, purchase.planId))
      .limit(1);
    if (!plan) {
      throw notFound('PASS_PLAN_NOT_FOUND', 'Associated pass plan not found.');
    }

    const [existingPass] = await tx
      .select()
      .from(customerPasses)
      .where(eq(customerPasses.purchaseId, purchase.id))
      .limit(1);

    // Check idempotent replay BEFORE live/open-register checks so retries succeed even if drawer closed later
    if (purchase.verificationStatus === 'staff_verified' && existingPass) {
      const [saleMovement] = await tx
        .select({ id: posCashMovements.id })
        .from(posCashMovements)
        .where(
          and(
            eq(posCashMovements.passPurchaseId, purchase.id),
            eq(posCashMovements.movementType, 'cash_sale')
          )
        )
        .limit(1);
      return {
        idempotentReplay: true,
        pass: serializeCustomerPass(existingPass, now),
        purchase: serializeCustomerPassPurchase(purchase, {
          planName: purchase.termsSnapshotJson?.name ?? existingPass.planNameSnapshot ?? plan.name,
          cashMovementId: saleMovement?.id ?? null,
          grantedPassId: existingPass.id
        })
      };
    }

    assertLoyaltyPolicyActiveForMutation(config, params.allowStagingLoyaltyRules ?? true);

    if (purchase.verificationStatus === 'refunded' || purchase.verificationStatus === 'rejected') {
      throw conflict(
        'PASS_PURCHASE_NOT_VERIFIABLE',
        `Pass purchase is already ${purchase.verificationStatus} and cannot grant a pass.`
      );
    }
    if (
      (purchase.paymentClassification as string) !== 'real_external' ||
      (purchase.providerEvidenceStatus as string) === 'sandbox_succeeded'
    ) {
      throw conflict(
        'REAL_PAYMENT_REQUIRED_FOR_PASS',
        'Stripe Sandbox and simulated payments cannot grant prepaid drink passes.'
      );
    }

    let effectiveBranchId = purchase.branchId;
    if (!effectiveBranchId && params.assignBranchId) {
      const [loc] = await tx
        .select({ id: pickupLocations.id, name: pickupLocations.name })
        .from(pickupLocations)
        .where(
          and(
            eq(pickupLocations.id, params.assignBranchId),
            eq(pickupLocations.merchantId, params.merchantId)
          )
        )
        .limit(1);
      if (!loc) {
        throw notFound('LOCATION_NOT_FOUND', 'Selected branch was not found.');
      }
      effectiveBranchId = loc.id;
      await recordAuditLog(tx as unknown as AppDb, {
        merchantId: params.merchantId,
        branchId: loc.id,
        actorUserId: params.actorUserId,
        actorType: 'merchant_staff',
        action: 'loyalty.pass_purchase.branch_assigned',
        targetType: 'customer_pass_purchase',
        targetId: purchase.id,
        metadata: {
          previousBranchId: null,
          assignedBranchId: loc.id,
          assignedBranchName: loc.name,
          assignedDuringVerify: true
        }
      });
    }

    if (!effectiveBranchId) {
      throw conflict(
        'PASS_PURCHASE_BRANCH_REQUIRED',
        'Assign a Kampot Coffee branch before verifying payment and granting a pass.'
      );
    }

    let acceptedTerms = purchase.termsSnapshotJson;
    let legacyTermsReconfirmed = false;
    if (!acceptedTerms) {
      if (!params.confirmLegacyPlanTerms) {
        throw conflict(
          'PASS_PURCHASE_TERMS_RECONFIRMATION_REQUIRED',
          'This pending pass request predates term snapshotting and requires explicit staff reconfirmation of current plan terms before granting.'
        );
      }
      acceptedTerms = {
        ...buildPurchaseTermsSnapshot(plan, now),
        priceCents: purchase.amountCents,
        currency: purchase.currency.trim() || plan.currency.trim() || 'USD'
      };
      legacyTermsReconfirmed = true;
    }

    let resolvedSettlementMovement: typeof posCashMovements.$inferSelect | undefined;
    if (params.settlementId) {
      if (purchase.paymentMethod !== 'cash') {
        throw badRequest(
          'SETTLEMENT_METHOD_MISMATCH',
          'Cash drawer settlementId can only be linked when verifying a cash pass purchase.'
        );
      }
      const [mov] = await tx
        .select()
        .from(posCashMovements)
        .where(
          and(
            eq(posCashMovements.id, params.settlementId),
            eq(posCashMovements.merchantId, params.merchantId)
          )
        )
        .for('update')
        .limit(1);
      if (!mov) {
        throw notFound('SETTLEMENT_NOT_FOUND', 'Cash drawer settlement record was not found.');
      }
      if (mov.branchId !== effectiveBranchId) {
        throw conflict(
          'SETTLEMENT_BRANCH_MISMATCH',
          'Cash drawer settlement does not belong to the pass purchase branch.'
        );
      }
      if (mov.movementType !== 'paid_in' || mov.orderId !== null) {
        throw conflict(
          'INVALID_SETTLEMENT_MOVEMENT',
          'Only unlinked paid_in cash drawer settlements can back a prepaid pass verification.'
        );
      }
      if (mov.passPurchaseId && mov.passPurchaseId !== purchase.id) {
        throw conflict(
          'DUPLICATE_PAYMENT_SETTLEMENT',
          'That cash drawer settlement has already been claimed by another pass purchase.'
        );
      }
      if (mov.amountCents !== purchase.amountCents) {
        throw conflict(
          'SETTLEMENT_AMOUNT_MISMATCH',
          `Cash settlement amount (${mov.amountCents} cents) does not match pass purchase (${purchase.amountCents} cents).`
        );
      }
      resolvedSettlementMovement = mov;
    }

    const explicitRef =
      params.externalReference?.trim() || purchase.externalReference?.trim() || '';

    const { settlementKey, displayRef } = buildPassPurchaseSettlementKey(
      purchase.paymentMethod,
      explicitRef || null,
      resolvedSettlementMovement?.id ?? null
    );

    const claimRawRef = explicitRef || (resolvedSettlementMovement ? `MOVEMENT-${resolvedSettlementMovement.id}` : '');
    await claimVerifiedPaymentSettlement(tx, {
      merchantId: params.merchantId,
      providerOrMethod: purchase.paymentMethod,
      rawReference: claimRawRef,
      amountCents: purchase.amountCents,
      currency: purchase.currency.trim() || 'USD',
      claimSourceType: 'pass_purchase',
      passPurchaseId: purchase.id,
      actorUserId: params.actorUserId
    });

    if (resolvedSettlementMovement && explicitRef) {
      await claimVerifiedPaymentSettlement(tx, {
        merchantId: params.merchantId,
        providerOrMethod: 'cash',
        rawReference: `MOVEMENT-${resolvedSettlementMovement.id}`,
        amountCents: purchase.amountCents,
        currency: purchase.currency.trim() || 'USD',
        claimSourceType: 'pass_purchase',
        passPurchaseId: purchase.id,
        actorUserId: params.actorUserId
      });
    }

    const [duplicateSettlement] = await tx
      .select({ id: customerPassPurchases.id })
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.merchantId, params.merchantId),
          eq(customerPassPurchases.settlementKey, settlementKey),
          inArray(customerPassPurchases.verificationStatus, ['staff_verified', 'refunded'])
        )
      )
      .limit(1);
    if (duplicateSettlement && duplicateSettlement.id !== purchase.id) {
      throw conflict(
        'DUPLICATE_PAYMENT_SETTLEMENT',
        `Payment reference ${displayRef} has already been verified on another pass purchase.`
      );
    }

    const [duplicateGrantedSettlement] = await tx
      .select({ id: customerPasses.id })
      .from(customerPasses)
      .where(
        and(
          eq(customerPasses.merchantId, params.merchantId),
          eq(customerPasses.settlementKey, settlementKey)
        )
      )
      .limit(1);
    if (duplicateGrantedSettlement) {
      throw conflict(
        'DUPLICATE_PAYMENT_SETTLEMENT',
        `Payment reference ${displayRef} has already granted a prepaid pass.`
      );
    }

    let cashMovementId: string | null = null;
    if (purchase.paymentMethod === 'cash') {
      if (resolvedSettlementMovement) {
        await tx
          .update(posCashMovements)
          .set({ passPurchaseId: purchase.id })
          .where(eq(posCashMovements.id, resolvedSettlementMovement.id));
        cashMovementId = resolvedSettlementMovement.id;
      } else {
        const openReg = await lockOpenBranchRegisterForPassCash(
          tx,
          params.merchantId,
          effectiveBranchId,
          params.registerSessionId
        );
        const [cashMove] = await tx
          .insert(posCashMovements)
          .values({
            merchantId: params.merchantId,
            sessionId: openReg.id,
            branchId: effectiveBranchId,
            passPurchaseId: purchase.id,
            movementType: 'cash_sale',
            amountCents: purchase.amountCents,
            currency: purchase.currency.trim() || 'USD',
            reason: `Prepaid pass cash sale (${acceptedTerms.name}) · ref ${displayRef}`,
            actorUserId: params.actorUserId
          })
          .returning({ id: posCashMovements.id });
        cashMovementId = cashMove?.id ?? null;
        await tx
          .update(posRegisterSessions)
          .set({ updatedAt: now })
          .where(eq(posRegisterSessions.id, openReg.id));
      }
    }

    let verifiedPurchase: typeof customerPassPurchases.$inferSelect | undefined;
    try {
      const updatedRows = await tx
        .update(customerPassPurchases)
        .set({
          branchId: effectiveBranchId,
          verificationStatus: 'staff_verified',
          externalReference: displayRef,
          settlementKey,
          settlementReviewStatus: 'ok',
          settlementReviewReason: null,
          termsSnapshotJson: acceptedTerms,
          verifiedByUserId: params.actorUserId,
          verifiedAt: now,
          updatedAt: now
        })
        .where(eq(customerPassPurchases.id, purchase.id))
        .returning();
      verifiedPurchase = updatedRows[0];
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict(
          'DUPLICATE_PAYMENT_SETTLEMENT',
          `Payment reference ${displayRef} has already been verified to grant a pass.`
        );
      }
      throw err;
    }

    assertRealVerifiedPaymentForEntitlement({
      paymentClassification: verifiedPurchase!.paymentClassification,
      verificationStatus: verifiedPurchase!.verificationStatus
    });

    let carryoverDrinks = 0;
    if (config.allowPassCarryover && purchase.renewedFromPassId) {
      const [prevPass] = await tx
        .select()
        .from(customerPasses)
        .where(
          and(
            eq(customerPasses.id, purchase.renewedFromPassId),
            eq(customerPasses.customerId, purchase.customerId),
            eq(customerPasses.status, 'active')
          )
        )
        .for('update')
        .limit(1);
      if (prevPass && prevPass.expiresAt.getTime() > now.getTime() && prevPass.reservedDrinks === 0) {
        const unused = Math.max(0, prevPass.totalDrinks - prevPass.redeemedDrinks);
        carryoverDrinks = Math.min(unused, Math.max(0, config.maxCarryoverDrinks));
        if (carryoverDrinks > 0) {
          await tx
            .update(customerPasses)
            .set({ status: 'carried_over', updatedAt: now })
            .where(eq(customerPasses.id, prevPass.id));
        }
      }
    }

    const totalDrinks = acceptedTerms.totalDrinks + carryoverDrinks;
    const expiresAt = new Date(now.getTime() + acceptedTerms.validityDays * 86400_000);
    const termsSnapshot: PassTermsSnapshotDto = {
      planId: acceptedTerms.planId,
      code: acceptedTerms.code,
      name: acceptedTerms.name,
      nameKh: acceptedTerms.nameKh ?? null,
      planType: acceptedTerms.planType,
      totalDrinks,
      maxDrinksPerDay: acceptedTerms.maxDrinksPerDay ?? null,
      maxDrinksPerOrder: acceptedTerms.maxDrinksPerOrder ?? null,
      validityDays: acceptedTerms.validityDays,
      coveredUnitCapCents: acceptedTerms.coveredUnitCapCents,
      eligibleCategorySlugs: [...(acceptedTerms.eligibleCategorySlugs ?? [])],
      eligibleProductIds: [...(acceptedTerms.eligibleProductIds ?? [])],
      eligibleBranchIds: [...(acceptedTerms.eligibleBranchIds ?? [])],
      carryoverAppliedDrinks: carryoverDrinks
    };

    let finalPass: typeof customerPasses.$inferSelect;
    try {
      const [grantedPass] = await tx
        .insert(customerPasses)
        .values({
          merchantId: params.merchantId,
          customerId: purchase.customerId,
          planId: plan.id,
          purchaseId: purchase.id,
          sourceType: 'pass_purchase',
          settlementKey,
          planNameSnapshot: acceptedTerms.name,
          status: 'active',
          totalDrinks,
          reservedDrinks: 0,
          redeemedDrinks: 0,
          carryoverDrinks,
          termsSnapshotJson: termsSnapshot,
          issuedAt: now,
          expiresAt
        })
        .returning();
      finalPass = grantedPass!;
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict(
          'DUPLICATE_PAYMENT_SETTLEMENT',
          `Payment reference ${displayRef} has already been verified to grant a pass.`
        );
      }
      throw err;
    }

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: effectiveBranchId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'loyalty.pass_purchase.verified',
      targetType: 'customer_pass_purchase',
      targetId: purchase.id,
      metadata: {
        passId: finalPass.id,
        planCode: acceptedTerms.code,
        amountCents: purchase.amountCents,
        paymentMethod: purchase.paymentMethod,
        settlementKey,
        cashMovementId,
        legacyTermsReconfirmed,
        carryoverDrinks,
        note: params.note ?? null
      }
    });

    return {
      idempotentReplay: false,
      pass: serializeCustomerPass(finalPass, now),
      purchase: serializeCustomerPassPurchase(verifiedPurchase!, {
        planName: acceptedTerms.name,
        cashMovementId,
        grantedPassId: finalPass.id
      })
    };
  });
}

export async function claimStampReward(
  db: AppDb,
  params: {
    merchantId: string;
    customerId: string;
    idempotencyKey?: string;
    allowStagingLoyaltyRules?: boolean;
  }
): Promise<{
  entry: LoyaltyLedgerEntryDto;
  grantedPass: CustomerPassDto | null;
  pointsAwarded: number;
  stampsRemaining: number;
  pointsBalance: number;
  idempotentReplay: boolean;
}> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);
    assertLoyaltyPolicyActiveForMutation(config, params.allowStagingLoyaltyRules ?? true);
    if (!config.isEnabled) {
      throw conflict('LOYALTY_DISABLED', 'Loyalty rewards are currently paused.');
    }

    const account = await getOrCreateCustomerLoyaltyAccount(tx, params.merchantId, params.customerId);
    const [locked] = await tx
      .select()
      .from(customerLoyaltyAccounts)
      .where(eq(customerLoyaltyAccounts.id, account.id))
      .for('update')
      .limit(1);
    if (!locked) {
      throw notFound('CUSTOMER_NOT_FOUND', 'Customer loyalty account not found.');
    }

    const claimKey = params.idempotencyKey?.trim()
      ? `stamp-claim:${params.customerId}:${params.idempotencyKey.trim()}`
      : `stamp-claim:${params.customerId}:cycle:${locked.lifetimeStampsEarned}:${locked.stampsBalance}:${now.getTime()}`;

    const [existingClaim] = await tx
      .select()
      .from(loyaltyLedgerEntries)
      .where(
        and(
          eq(loyaltyLedgerEntries.merchantId, params.merchantId),
          eq(loyaltyLedgerEntries.idempotencyKey, claimKey)
        )
      )
      .limit(1);

    if (existingClaim) {
      const [existingPass] = await tx
        .select()
        .from(customerPasses)
        .where(
          and(
            eq(customerPasses.merchantId, params.merchantId),
            eq(customerPasses.settlementKey, claimKey)
          )
        )
        .limit(1);
      return {
        idempotentReplay: true,
        pointsAwarded: existingClaim.pointsDelta,
        stampsRemaining: locked.stampsBalance,
        pointsBalance: locked.pointsBalance,
        grantedPass: existingPass ? serializeCustomerPass(existingPass, now) : null,
        entry: {
          id: existingClaim.id,
          merchantId: existingClaim.merchantId,
          customerId: existingClaim.customerId,
          orderId: existingClaim.orderId,
          paymentId: existingClaim.paymentId,
          refundId: existingClaim.refundId,
          branchId: existingClaim.branchId,
          actorUserId: existingClaim.actorUserId,
          entryType: existingClaim.entryType,
          pointsDelta: existingClaim.pointsDelta,
          stampsDelta: existingClaim.stampsDelta,
          balanceAfterPoints: existingClaim.balanceAfterPoints,
          balanceAfterStamps: existingClaim.balanceAfterStamps,
          reason: existingClaim.reason,
          createdAt: existingClaim.createdAt.toISOString()
        }
      };
    }

    if (locked.stampsBalance < config.stampsForReward) {
      throw conflict(
        'INSUFFICIENT_STAMPS',
        `You need ${config.stampsForReward} stamps to claim ${config.stampRewardLabel} (currently ${locked.stampsBalance}).`
      );
    }

    const nextStamps = locked.stampsBalance - config.stampsForReward;
    let pointsAdded = 0;
    let grantedPass: CustomerPassDto | null = null;
    let nextPoints = locked.pointsBalance;
    let nextLifetimePoints = locked.lifetimePointsEarned;
    let nextTierId = locked.currentTierId;

    if (config.stampRewardType === 'single_drink_pass') {
      const expiresAt = new Date(now.getTime() + config.stampRewardValidityDays * 86400_000);
      const termsSnapshot: PassTermsSnapshotDto = {
        planId: 'stamp_reward',
        code: 'STAMP-REWARD-DRINK',
        name: config.stampRewardLabel,
        nameKh: config.stampRewardLabelKh,
        planType: 'drink_pass',
        totalDrinks: 1,
        maxDrinksPerDay: 1,
        maxDrinksPerOrder: 1,
        validityDays: config.stampRewardValidityDays,
        coveredUnitCapCents: config.stampRewardCapCents,
        eligibleCategorySlugs: [...config.eligibleCategorySlugs],
        eligibleProductIds: [],
        eligibleBranchIds: [...config.eligibleBranchIds],
        carryoverAppliedDrinks: 0
      };
      const [insertedPass] = await tx
        .insert(customerPasses)
        .values({
          merchantId: params.merchantId,
          customerId: params.customerId,
          planId: null,
          purchaseId: null,
          sourceType: 'stamp_reward',
          settlementKey: claimKey,
          planNameSnapshot: config.stampRewardLabel,
          status: 'active',
          totalDrinks: 1,
          reservedDrinks: 0,
          redeemedDrinks: 0,
          carryoverDrinks: 0,
          termsSnapshotJson: termsSnapshot,
          issuedAt: now,
          expiresAt
        })
        .returning();
      grantedPass = serializeCustomerPass(insertedPass!, now);
    } else {
      pointsAdded = config.stampRewardBonusPoints;
      nextPoints += pointsAdded;
      nextLifetimePoints += pointsAdded;
      nextTierId = await refreshCustomerTierId(tx, params.merchantId, nextLifetimePoints);
    }

    await tx
      .update(customerLoyaltyAccounts)
      .set({
        stampsBalance: nextStamps,
        pointsBalance: nextPoints,
        lifetimePointsEarned: nextLifetimePoints,
        currentTierId: nextTierId,
        updatedAt: now
      })
      .where(eq(customerLoyaltyAccounts.id, locked.id));

    const [entryRow] = await tx
      .insert(loyaltyLedgerEntries)
      .values({
        merchantId: params.merchantId,
        customerId: params.customerId,
        entryType: 'stamp_reward_claim',
        pointsDelta: pointsAdded,
        stampsDelta: -config.stampsForReward,
        balanceAfterPoints: nextPoints - locked.reservedPoints,
        balanceAfterStamps: nextStamps,
        reason: `Claimed stamp reward (${config.stampRewardLabel}) using ${config.stampsForReward} stamps`,
        idempotencyKey: claimKey,
        metadataJson: {
          rewardType: config.stampRewardType,
          grantedPassId: grantedPass?.id ?? null,
          isStagingFixture: config.policyApprovalStatus !== 'approved_live'
        }
      })
      .returning();

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      actorUserId: null,
      actorType: 'customer',
      action: 'loyalty.stamp_reward.claimed',
      targetType: 'customer_loyalty_account',
      targetId: locked.id,
      metadata: {
        customerId: params.customerId,
        rewardType: config.stampRewardType,
        stampsRedeemed: config.stampsForReward,
        grantedPassId: grantedPass?.id ?? null,
        pointsAdded,
        idempotencyKey: claimKey
      }
    });

    return {
      idempotentReplay: false,
      pointsAwarded: pointsAdded,
      stampsRemaining: nextStamps,
      pointsBalance: nextPoints,
      grantedPass,
      entry: {
        id: entryRow!.id,
        merchantId: entryRow!.merchantId,
        customerId: entryRow!.customerId,
        orderId: entryRow!.orderId,
        paymentId: entryRow!.paymentId,
        refundId: entryRow!.refundId,
        branchId: entryRow!.branchId,
        actorUserId: entryRow!.actorUserId,
        entryType: entryRow!.entryType,
        pointsDelta: entryRow!.pointsDelta,
        stampsDelta: entryRow!.stampsDelta,
        balanceAfterPoints: entryRow!.balanceAfterPoints,
        balanceAfterStamps: entryRow!.balanceAfterStamps,
        reason: entryRow!.reason,
        createdAt: entryRow!.createdAt.toISOString()
      }
    };
  });
}

export async function refundPassPurchaseByStaff(
  db: AppDb,
  params: {
    merchantId: string;
    purchaseId: string;
    actorUserId: string;
    allowedBranchIds: string[] | null;
    canReviewBranchless?: boolean;
    reason: string;
    refundMethod?: 'cash' | 'external_khqr' | 'cutluy_khqr';
    externalReference?: string;
    confirmExternalRefundCompleted?: boolean;
    registerSessionId?: string;
    idempotencyKey?: string;
  }
): Promise<{
  purchase: CustomerPassPurchaseDto;
  pass: CustomerPassDto | null;
  idempotentReplay: boolean;
}> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [purchase] = await tx
      .select()
      .from(customerPassPurchases)
      .where(
        and(
          eq(customerPassPurchases.id, params.purchaseId),
          eq(customerPassPurchases.merchantId, params.merchantId)
        )
      )
      .for('update')
      .limit(1);

    if (!purchase) {
      throw notFound('PASS_PURCHASE_NOT_FOUND', 'Pass purchase was not found.');
    }

    const canReviewBranchless =
      params.canReviewBranchless ?? params.allowedBranchIds === null;
    if (purchase.branchId === null) {
      if (!canReviewBranchless) {
        throw forbidden(
          'PASS_PURCHASE_BRANCH_REQUIRED',
          'This pass purchase has no assigned branch. An authorized merchant-wide reviewer must assign a branch before processing a refund.'
        );
      }
    } else if (
      params.allowedBranchIds !== null &&
      !params.allowedBranchIds.includes(purchase.branchId)
    ) {
      throw forbidden(
        'BRANCH_ACCESS_DENIED',
        'Pass purchase belongs to another branch outside your authorized scope.'
      );
    }

    const [plan] = await tx
      .select({ name: passPlans.name })
      .from(passPlans)
      .where(eq(passPlans.id, purchase.planId))
      .limit(1);

    const [grantedPass] = await tx
      .select()
      .from(customerPasses)
      .where(eq(customerPasses.purchaseId, purchase.id))
      .for('update')
      .limit(1);

    if (purchase.verificationStatus === 'refunded') {
      const cleanIdem = params.idempotencyKey?.trim();
      if (cleanIdem && purchase.refundIdempotencyKey === cleanIdem) {
        const [refundMove] = await tx
          .select({ id: posCashMovements.id })
          .from(posCashMovements)
          .where(
            and(
              eq(posCashMovements.passPurchaseId, purchase.id),
              eq(posCashMovements.movementType, 'cash_refund')
            )
          )
          .limit(1);
        return {
          idempotentReplay: true,
          pass: grantedPass ? serializeCustomerPass(grantedPass, now) : null,
          purchase: serializeCustomerPassPurchase(purchase, {
            planName: purchase.termsSnapshotJson?.name ?? plan?.name ?? grantedPass?.planNameSnapshot ?? 'Pass',
            refundCashMovementId: refundMove?.id ?? null,
            grantedPassId: grantedPass?.id ?? null
          })
        };
      }
      throw conflict(
        'PASS_PURCHASE_ALREADY_REFUNDED',
        'This prepaid pass purchase has already been refunded.'
      );
    }

    if (purchase.verificationStatus !== 'staff_verified') {
      throw conflict(
        'PASS_PURCHASE_NOT_REFUNDABLE',
        `Only staff-verified pass purchases can be refunded (currently ${purchase.verificationStatus}).`
      );
    }

    const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);

    if (grantedPass && (grantedPass.redeemedDrinks > 0 || grantedPass.reservedDrinks > 0)) {
      if (config.alreadyRedeemedPassRefundPolicy === 'block_pending_approval') {
        throw conflict(
          'ALREADY_REDEEMED_PASS_REFUND_REQUIRES_POLICY_APPROVAL',
          `Pass ${grantedPass.planNameSnapshot} already has ${grantedPass.redeemedDrinks} redeemed and ${grantedPass.reservedDrinks} reserved drinks. Refunding partially-used passes requires explicit finance/policy sign-off before live activation.`
        );
      }
    }

    const effectiveRefundMethod = params.refundMethod ?? purchase.paymentMethod;
    const cleanRefundRef = params.externalReference?.trim() || null;

    let refundClaim: CanonicalRefundIdentity | null = null;
    if (effectiveRefundMethod !== 'cash') {
      if (params.confirmExternalRefundCompleted !== true) {
        throw conflict(
          'EXTERNAL_REFUND_CONFIRMATION_REQUIRED',
          'Confirm that the external KHQR/CutLuy refund transfer was completed before revoking this pass and counting the refund.'
        );
      }
      if (!cleanRefundRef) {
        throw badRequest(
          'PAYMENT_REFERENCE_REQUIRED',
          'Enter the completed external refund transaction reference before revoking this pass.'
        );
      }
      refundClaim = await claimExternalPassRefund(tx, {
        merchantId: params.merchantId,
        passPurchaseId: purchase.id,
        providerOrMethod: effectiveRefundMethod,
        rawReference: cleanRefundRef,
        amountCents: purchase.amountCents,
        currency: purchase.currency.trim() || 'USD',
        actorUserId: params.actorUserId
      });
    }

    let refundCashMovementId: string | null = null;
    if (effectiveRefundMethod === 'cash') {
      if (!purchase.branchId) {
        throw conflict(
          'PASS_PURCHASE_BRANCH_REQUIRED',
          'Assign a branch with an open cash register before refunding a pass in cash.'
        );
      }
      const openReg = await lockOpenBranchRegisterForPassCash(
        tx,
        params.merchantId,
        purchase.branchId,
        params.registerSessionId
      );
      const [refundMove] = await tx
        .insert(posCashMovements)
        .values({
          merchantId: params.merchantId,
          sessionId: openReg.id,
          branchId: purchase.branchId,
          passPurchaseId: purchase.id,
          movementType: 'cash_refund',
          amountCents: purchase.amountCents,
          currency: purchase.currency.trim() || 'USD',
          reason: `Pass purchase cash refund: ${params.reason}`,
          actorUserId: params.actorUserId
        })
        .returning({ id: posCashMovements.id });
      refundCashMovementId = refundMove?.id ?? null;
      await tx
        .update(posRegisterSessions)
        .set({ updatedAt: now })
        .where(eq(posRegisterSessions.id, openReg.id));
    }

    let updatedPassRow: typeof customerPasses.$inferSelect | null = null;
    if (grantedPass) {
      const [revoked] = await tx
        .update(customerPasses)
        .set({
          status: 'revoked_refunded',
          updatedAt: now
        })
        .where(eq(customerPasses.id, grantedPass.id))
        .returning();
      updatedPassRow = revoked ?? grantedPass;
    }

    let updatedPurchase: typeof customerPassPurchases.$inferSelect | undefined;
    try {
      const [saved] = await tx
        .update(customerPassPurchases)
        .set({
          verificationStatus: 'refunded',
          refundMethod: effectiveRefundMethod,
          refundExternalReference: refundClaim ? refundClaim.displayReference : cleanRefundRef,
          refundSettlementKey: refundClaim?.refundSettlementKey ?? null,
          refundReviewStatus: 'ok',
          refundReviewReason: null,
          refundIdempotencyKey: params.idempotencyKey?.trim() ?? null,
          refundedByUserId: params.actorUserId,
          refundedAt: now,
          refundReason: params.reason,
          updatedAt: now
        })
        .where(
          and(
            eq(customerPassPurchases.id, purchase.id),
            eq(customerPassPurchases.verificationStatus, 'staff_verified')
          )
        )
        .returning();
      updatedPurchase = saved;
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict(
          'PASS_PURCHASE_ALREADY_REFUNDED',
          'Duplicate refund request detected for this pass purchase.'
        );
      }
      throw err;
    }

    if (!updatedPurchase) {
      throw conflict(
        'PASS_PURCHASE_ALREADY_REFUNDED',
        'This prepaid pass purchase has already been refunded.'
      );
    }

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: purchase.branchId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'loyalty.pass_purchase.refunded',
      targetType: 'customer_pass_purchase',
      targetId: purchase.id,
      metadata: {
        passId: updatedPassRow?.id ?? null,
        amountCents: purchase.amountCents,
        refundMethod: effectiveRefundMethod,
        refundExternalReference: refundClaim ? refundClaim.displayReference : cleanRefundRef,
        refundSettlementKey: refundClaim?.refundSettlementKey ?? null,
        externalRefundConfirmed: effectiveRefundMethod !== 'cash',
        refundCashMovementId,
        reason: params.reason
      }
    });

    return {
      idempotentReplay: false,
      pass: updatedPassRow ? serializeCustomerPass(updatedPassRow, now) : null,
      purchase: serializeCustomerPassPurchase(updatedPurchase, {
        planName: updatedPurchase.termsSnapshotJson?.name ?? plan?.name ?? updatedPassRow?.planNameSnapshot ?? 'Pass',
        refundCashMovementId,
        grantedPassId: updatedPassRow?.id ?? null
      })
    };
  });
}

export async function applyStaffLoyaltyAdjustment(
  db: AppDb,
  params: {
    merchantId: string;
    customerId: string;
    actorUserId: string;
    branchId?: string | null;
    allowedBranchIds: string[] | null;
    pointsDelta: number;
    stampsDelta: number;
    reason: string;
    allowStagingLoyaltyRules: boolean;
  }
): Promise<LoyaltyLedgerEntryDto> {
  if (params.pointsDelta === 0 && params.stampsDelta === 0) {
    throw badRequest(
      'INVALID_LOYALTY_ADJUSTMENT',
      'Points or stamps adjustment delta must be non-zero.'
    );
  }
  if (
    params.branchId &&
    params.allowedBranchIds !== null &&
    !params.allowedBranchIds.includes(params.branchId)
  ) {
    throw forbidden(
      'BRANCH_ACCESS_DENIED',
      'Adjustment branch is outside your authorized branch scope.'
    );
  }

  return db.transaction(async (tx) => {
    const now = new Date();
    const config = await getOrCreateLoyaltyConfig(tx, params.merchantId);
    const grantsPositiveValue = params.pointsDelta > 0 || params.stampsDelta > 0;

    if (grantsPositiveValue) {
      assertLoyaltyPolicyActiveForMutation(config, params.allowStagingLoyaltyRules);
      if (!config.isEnabled) {
        throw conflict(
          'LOYALTY_DISABLED',
          'Loyalty program is currently paused; positive points or stamp grants are disabled.'
        );
      }
    }

    const account = await getOrCreateCustomerLoyaltyAccount(tx, params.merchantId, params.customerId);
    const [locked] = await tx
      .select()
      .from(customerLoyaltyAccounts)
      .where(eq(customerLoyaltyAccounts.id, account.id))
      .for('update')
      .limit(1);
    if (!locked) {
      throw notFound('CUSTOMER_NOT_FOUND', 'Customer loyalty account not found.');
    }

    const nextPoints = locked.pointsBalance + params.pointsDelta;
    const nextStamps = locked.stampsBalance + params.stampsDelta;
    if (nextPoints < locked.reservedPoints || nextPoints < 0 || nextStamps < 0) {
      throw conflict(
        'INVALID_LOYALTY_ADJUSTMENT',
        'Adjustment would leave customer balance negative or below active reserved points.'
      );
    }

    const nextLifetime = locked.lifetimePointsEarned + Math.max(0, params.pointsDelta);
    const nextLifetimeStamps = locked.lifetimeStampsEarned + Math.max(0, params.stampsDelta);
    const nextTierId = await refreshCustomerTierId(tx, params.merchantId, nextLifetime);

    await tx
      .update(customerLoyaltyAccounts)
      .set({
        pointsBalance: nextPoints,
        lifetimePointsEarned: nextLifetime,
        stampsBalance: nextStamps,
        lifetimeStampsEarned: nextLifetimeStamps,
        currentTierId: nextTierId,
        updatedAt: now
      })
      .where(eq(customerLoyaltyAccounts.id, locked.id));

    const [inserted] = await tx
      .insert(loyaltyLedgerEntries)
      .values({
        merchantId: params.merchantId,
        customerId: params.customerId,
        branchId: params.branchId ?? null,
        actorUserId: params.actorUserId,
        entryType: 'staff_adjustment',
        pointsDelta: params.pointsDelta,
        stampsDelta: params.stampsDelta,
        balanceAfterPoints: nextPoints - locked.reservedPoints,
        balanceAfterStamps: nextStamps,
        reason: params.reason,
        idempotencyKey: `staff-adj:${params.customerId}:${now.getTime()}:${Math.random().toString(36).slice(2, 7)}`,
        metadataJson: {
          grantsPositiveValue,
          policyApprovalStatus: config.policyApprovalStatus,
          isEnabled: config.isEnabled
        }
      })
      .returning();

    await recordAuditLog(tx as unknown as AppDb, {
      merchantId: params.merchantId,
      branchId: params.branchId ?? null,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: 'loyalty.account.adjusted',
      targetType: 'customer',
      targetId: params.customerId,
      metadata: {
        pointsDelta: params.pointsDelta,
        stampsDelta: params.stampsDelta,
        grantsPositiveValue,
        reason: params.reason
      }
    });

    return {
      id: inserted!.id,
      merchantId: inserted!.merchantId,
      customerId: inserted!.customerId,
      orderId: inserted!.orderId,
      paymentId: inserted!.paymentId,
      refundId: inserted!.refundId,
      branchId: inserted!.branchId,
      actorUserId: inserted!.actorUserId,
      entryType: inserted!.entryType,
      pointsDelta: inserted!.pointsDelta,
      stampsDelta: inserted!.stampsDelta,
      balanceAfterPoints: inserted!.balanceAfterPoints,
      balanceAfterStamps: inserted!.balanceAfterStamps,
      reason: inserted!.reason,
      createdAt: inserted!.createdAt.toISOString()
    };
  });
}

export async function seedDomain5LoyaltyDefaults(
  db: DbOrTx,
  merchantId: string
): Promise<void> {
  await getOrCreateLoyaltyConfig(db, merchantId);
  await ensureDefaultLoyaltyTiers(db, merchantId);
  await db
    .insert(passPlans)
    .values([
      {
        merchantId,
        code: 'PASS-10-DRINK',
        name: '10-Drink Kampot Coffee Pass',
        nameKh: 'កាតភេសជ្ជៈ ១០ កែវ កំពត',
        description: 'Prepaid allowance for 10 regular beverages up to $5.00 base value across eligible branches; size & modifier upgrades billed at checkout.',
        descriptionKh: 'ភេសជ្ជៈធម្មតា ១០ កែវ រហូតដល់ $5.00 ក្នុងមួយកែវ នៅសាខាដែលចូលរួម។',
        planType: 'drink_pass',
        priceCents: 3800,
        currency: 'USD',
        totalDrinks: 10,
        maxDrinksPerDay: 4,
        maxDrinksPerOrder: 4,
        validityDays: 60,
        coveredUnitCapCents: 500,
        eligibleCategorySlugsJson: [],
        eligibleProductIdsJson: [],
        eligibleBranchIdsJson: [],
        isActive: true
      },
      {
        merchantId,
        code: 'PASS-MONTHLY-ESPRESSO',
        name: 'Kampot Espresso Club (20 Drinks / 30 Days)',
        nameKh: 'សមាជិក អេស្ព្រេសសូ កំពត (២០ កែវ / ៣០ ថ្ងៃ)',
        description: 'Monthly membership allowance up to 2 drinks per day with optional renewal carryover per merchant policy.',
        descriptionKh: 'សមាជិកប្រចាំខែ រហូតដល់ ២ កែវក្នុងមួយថ្ងៃ។',
        planType: 'membership',
        priceCents: 6500,
        currency: 'USD',
        totalDrinks: 20,
        maxDrinksPerDay: 2,
        maxDrinksPerOrder: 2,
        validityDays: 30,
        coveredUnitCapCents: 550,
        eligibleCategorySlugsJson: [],
        eligibleProductIdsJson: [],
        eligibleBranchIdsJson: [],
        isActive: true
      }
    ])
    .onConflictDoNothing({ target: [passPlans.merchantId, passPlans.code] });
}
