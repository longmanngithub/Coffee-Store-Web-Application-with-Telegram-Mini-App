import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import type {
  AlreadyRedeemedPassRefundPolicy,
  CanonicalSettlementProvider,
  CustomerPassStatus,
  LoyaltyEarnMilestone,
  LoyaltyLedgerEntryType,
  PassFinalizeMilestone,
  PassNoShowPolicy,
  PassPlanType,
  PassPurchaseTermsSnapshotDto,
  PassRedemptionStatus,
  PassSourceType,
  PassTermsSnapshotDto,
  SettlementReviewStatus,
  StampRewardType
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import { customers, orders, payments, pickupLocations } from './schema.js';

export const loyaltyProgramConfigs = pgTable(
  'loyalty_program_configs',
  {
    merchantId: uuid('merchant_id')
      .primaryKey()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    policyApprovalStatus: text('policy_approval_status')
      .$type<'configured_staging_pending_approval' | 'approved_live'>()
      .notNull()
      .default('configured_staging_pending_approval'),
    isEnabled: boolean('is_enabled').notNull().default(true),
    pointsPerDollar: integer('points_per_dollar').notNull().default(10),
    stampsPerEligibleDrink: integer('stamps_per_eligible_drink').notNull().default(1),
    stampsForReward: integer('stamps_for_reward').notNull().default(10),
    pointValueCents: integer('point_value_cents').notNull().default(1),
    minRedeemPoints: integer('min_redeem_points').notNull().default(100),
    maxRedeemPctBps: integer('max_redeem_pct_bps').notNull().default(10000),
    pointsExpiryDays: integer('points_expiry_days').default(365),
    earnMilestone: text('earn_milestone')
      .$type<LoyaltyEarnMilestone>()
      .notNull()
      .default('verified_pickup'),
    passFinalizeMilestone: text('pass_finalize_milestone')
      .$type<PassFinalizeMilestone>()
      .notNull()
      .default('preparing'),
    noShowPolicy: text('no_show_policy')
      .$type<PassNoShowPolicy>()
      .notNull()
      .default('forfeit'),
    allowPassCarryover: boolean('allow_pass_carryover').notNull().default(false),
    maxCarryoverDrinks: integer('max_carryover_drinks').notNull().default(3),
    alreadyRedeemedPassRefundPolicy: text('already_redeemed_pass_refund_policy')
      .$type<AlreadyRedeemedPassRefundPolicy>()
      .notNull()
      .default('block_pending_approval'),
    eligibleCategorySlugsJson: jsonb('eligible_category_slugs_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    eligibleBranchIdsJson: jsonb('eligible_branch_ids_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    stampRewardType: text('stamp_reward_type')
      .$type<StampRewardType>()
      .notNull()
      .default('single_drink_pass'),
    stampRewardLabel: text('stamp_reward_label')
      .notNull()
      .default('Free Regular Kampot Drink (Staging Fixture)'),
    stampRewardLabelKm: text('stamp_reward_label_km').default(
      'ភេសជ្ជៈឥតគិតថ្លៃ ១ កែវ (សាកល្បង)'
    ),
    stampRewardCapCents: integer('stamp_reward_cap_cents').notNull().default(450),
    stampRewardValidityDays: integer('stamp_reward_validity_days').notNull().default(30),
    stampRewardBonusPoints: integer('stamp_reward_bonus_points').notNull().default(500),
    updatedByUserId: text('updated_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    check(
      'loyalty_cfg_approval_check',
      sql`${t.policyApprovalStatus} IN ('configured_staging_pending_approval', 'approved_live')`
    ),
    check('loyalty_cfg_earn_ms_check', sql`${t.earnMilestone} IN ('verified_pickup', 'paid')`),
    check(
      'loyalty_cfg_pass_ms_check',
      sql`${t.passFinalizeMilestone} IN ('preparing', 'verified_pickup')`
    ),
    check('loyalty_cfg_noshow_check', sql`${t.noShowPolicy} IN ('forfeit', 'release')`),
    check(
      'loyalty_cfg_refund_pol_check',
      sql`${t.alreadyRedeemedPassRefundPolicy} IN ('block_pending_approval', 'pro_rata_credit', 'full_refund_revoke')`
    ),
    check(
      'loyalty_cfg_stamp_reward_type_check',
      sql`${t.stampRewardType} IN ('single_drink_pass', 'bonus_points')`
    )
  ]
).enableRLS();

export const loyaltyTiers = pgTable(
  'loyalty_tiers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameKm: text('name_km'),
    minLifetimePoints: integer('min_lifetime_points').notNull().default(0),
    earnMultiplierBps: integer('earn_multiplier_bps').notNull().default(10000),
    perksSummary: text('perks_summary'),
    perksSummaryKm: text('perks_summary_km'),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('loyalty_tiers_merchant_code_uq').on(t.merchantId, t.code),
    index('loyalty_tiers_merchant_sort_idx').on(t.merchantId, t.minLifetimePoints, t.sortOrder)
  ]
).enableRLS();

export const customerLoyaltyAccounts = pgTable(
  'customer_loyalty_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    pointsBalance: integer('points_balance').notNull().default(0),
    reservedPoints: integer('reserved_points').notNull().default(0),
    lifetimePointsEarned: integer('lifetime_points_earned').notNull().default(0),
    stampsBalance: integer('stamps_balance').notNull().default(0),
    lifetimeStampsEarned: integer('lifetime_stamps_earned').notNull().default(0),
    currentTierId: uuid('current_tier_id').references(() => loyaltyTiers.id, {
      onDelete: 'set null'
    }),
    pointsExpiresAt: timestamp('points_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('customer_loyalty_accounts_merchant_cust_uq').on(t.merchantId, t.customerId),
    check('customer_loyalty_points_non_neg', sql`${t.pointsBalance} >= 0`),
    check('customer_loyalty_reserved_non_neg', sql`${t.reservedPoints} >= 0`),
    check('customer_loyalty_reserved_le_bal', sql`${t.reservedPoints} <= ${t.pointsBalance}`),
    check('customer_loyalty_stamps_non_neg', sql`${t.stampsBalance} >= 0`)
  ]
).enableRLS();

export const loyaltyLedgerEntries = pgTable(
  'loyalty_ledger_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    refundId: uuid('refund_id'),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    actorUserId: text('actor_user_id'),
    entryType: text('entry_type').$type<LoyaltyLedgerEntryType>().notNull(),
    pointsDelta: integer('points_delta').notNull().default(0),
    stampsDelta: integer('stamps_delta').notNull().default(0),
    balanceAfterPoints: integer('balance_after_points').notNull().default(0),
    balanceAfterStamps: integer('balance_after_stamps').notNull().default(0),
    reason: text('reason').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('loyalty_ledger_merchant_idem_uq').on(t.merchantId, t.idempotencyKey),
    index('loyalty_ledger_customer_idx').on(t.merchantId, t.customerId, t.createdAt),
    index('loyalty_ledger_order_idx').on(t.orderId)
  ]
).enableRLS();

export const passPlans = pgTable(
  'pass_plans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameKm: text('name_km'),
    description: text('description'),
    descriptionKm: text('description_km'),
    planType: text('plan_type').$type<PassPlanType>().notNull().default('drink_pass'),
    priceCents: integer('price_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    totalDrinks: integer('total_drinks').notNull(),
    maxDrinksPerDay: integer('max_drinks_per_day'),
    maxDrinksPerOrder: integer('max_drinks_per_order'),
    validityDays: integer('validity_days').notNull().default(30),
    coveredUnitCapCents: integer('covered_unit_cap_cents').notNull().default(500),
    eligibleCategorySlugsJson: jsonb('eligible_category_slugs_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    eligibleProductIdsJson: jsonb('eligible_product_ids_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    eligibleBranchIdsJson: jsonb('eligible_branch_ids_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('pass_plans_merchant_code_uq').on(t.merchantId, t.code),
    check('pass_plans_type_check', sql`${t.planType} IN ('drink_pass', 'membership')`),
    check('pass_plans_drinks_pos', sql`${t.totalDrinks} > 0`),
    check('pass_plans_price_pos', sql`${t.priceCents} > 0`)
  ]
).enableRLS();

export const customerPassPurchases = pgTable(
  'customer_pass_purchases',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => passPlans.id, { onDelete: 'restrict' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    renewedFromPassId: uuid('renewed_from_pass_id'),
    paymentMethod: text('payment_method')
      .$type<'cash' | 'external_khqr' | 'cutluy_khqr'>()
      .notNull(),
    paymentClassification: text('payment_classification')
      .$type<'real_external'>()
      .notNull()
      .default('real_external'),
    verificationStatus: text('verification_status')
      .$type<'unverified' | 'staff_verified' | 'rejected' | 'refunded'>()
      .notNull()
      .default('unverified'),
    providerEvidenceStatus: text('provider_evidence_status')
      .$type<'none' | 'webhook_scanned' | 'webhook_completed'>()
      .notNull()
      .default('none'),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    externalReference: text('external_reference'),
    settlementKey: text('settlement_key'),
    settlementReviewStatus: text('settlement_review_status')
      .$type<SettlementReviewStatus>()
      .notNull()
      .default('ok'),
    settlementReviewReason: text('settlement_review_reason'),
    termsSnapshotJson: jsonb('terms_snapshot_json').$type<PassPurchaseTermsSnapshotDto | null>(),
    verifiedByUserId: text('verified_by_user_id'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    refundedByUserId: text('refunded_by_user_id'),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    refundReason: text('refund_reason'),
    refundMethod: text('refund_method').$type<'cash' | 'external_khqr' | 'cutluy_khqr'>(),
    refundExternalReference: text('refund_external_reference'),
    refundIdempotencyKey: text('refund_idempotency_key'),
    refundSettlementKey: text('refund_settlement_key'),
    refundReviewStatus: text('refund_review_status')
      .$type<SettlementReviewStatus>()
      .notNull()
      .default('ok'),
    refundReviewReason: text('refund_review_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('customer_pass_purchases_cust_idx').on(t.merchantId, t.customerId, t.createdAt),
    index('customer_pass_purchases_status_idx').on(t.merchantId, t.verificationStatus, t.createdAt),
    uniqueIndex('customer_pass_purchases_merchant_settlement_uq')
      .on(t.merchantId, t.settlementKey)
      .where(sql`${t.settlementKey} IS NOT NULL AND ${t.verificationStatus} IN ('staff_verified', 'refunded')`),
    uniqueIndex('customer_pass_purchases_refund_idem_uq')
      .on(t.merchantId, t.refundIdempotencyKey)
      .where(sql`${t.refundIdempotencyKey} IS NOT NULL`),
    check(
      'customer_pass_purchases_method_check',
      sql`${t.paymentMethod} IN ('cash', 'external_khqr', 'cutluy_khqr')`
    ),
    check(
      'customer_pass_purchases_class_check',
      sql`${t.paymentClassification} = 'real_external'`
    ),
    check(
      'customer_pass_purchases_review_status_check',
      sql`${t.settlementReviewStatus} IN ('ok', 'ambiguous_legacy_review_required')`
    ),
    check(
      'customer_pass_purchases_refund_method_check',
      sql`${t.refundMethod} IS NULL OR ${t.refundMethod} IN ('cash', 'external_khqr', 'cutluy_khqr')`
    ),
    check(
      'customer_pass_purchases_refund_review_check',
      sql`${t.refundReviewStatus} IN ('ok', 'ambiguous_legacy_review_required')`
    )
  ]
).enableRLS();

export const customerPasses = pgTable(
  'customer_passes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').references(() => passPlans.id, { onDelete: 'restrict' }),
    purchaseId: uuid('purchase_id').references(() => customerPassPurchases.id, {
      onDelete: 'restrict'
    }),
    sourceType: text('source_type').$type<PassSourceType>().notNull().default('pass_purchase'),
    settlementKey: text('settlement_key'),
    planNameSnapshot: text('plan_name_snapshot').notNull(),
    status: text('status').$type<CustomerPassStatus>().notNull().default('active'),
    totalDrinks: integer('total_drinks').notNull(),
    reservedDrinks: integer('reserved_drinks').notNull().default(0),
    redeemedDrinks: integer('redeemed_drinks').notNull().default(0),
    carryoverDrinks: integer('carryover_drinks').notNull().default(0),
    termsSnapshotJson: jsonb('terms_snapshot_json').$type<PassTermsSnapshotDto>().notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('customer_passes_purchase_uq').on(t.purchaseId),
    uniqueIndex('customer_passes_merchant_settlement_uq')
      .on(t.merchantId, t.settlementKey)
      .where(sql`${t.settlementKey} IS NOT NULL`),
    index('customer_passes_cust_status_idx').on(t.merchantId, t.customerId, t.status, t.expiresAt),
    check(
      'customer_passes_status_check',
      sql`${t.status} IN ('active', 'exhausted', 'expired', 'revoked_refunded', 'carried_over')`
    ),
    check('customer_passes_reserved_non_neg', sql`${t.reservedDrinks} >= 0`),
    check('customer_passes_redeemed_non_neg', sql`${t.redeemedDrinks} >= 0`),
    check(
      'customer_passes_usage_bounds_check',
      sql`${t.reservedDrinks} + ${t.redeemedDrinks} <= ${t.totalDrinks}`
    )
  ]
).enableRLS();

export const passRedemptions = pgTable(
  'pass_redemptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    passId: uuid('pass_id')
      .notNull()
      .references(() => customerPasses.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    drinksCount: integer('drinks_count').notNull(),
    coveredAmountCents: integer('covered_amount_cents').notNull().default(0),
    upgradeChargeCents: integer('upgrade_charge_cents').notNull().default(0),
    status: text('status').$type<PassRedemptionStatus>().notNull().default('reserved'),
    idempotencyKey: text('idempotency_key').notNull(),
    actorUserId: text('actor_user_id'),
    reservedAt: timestamp('reserved_at', { withTimezone: true }).notNull().defaultNow(),
    finalizedAt: timestamp('finalized_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    forfeitedAt: timestamp('forfeited_at', { withTimezone: true }),
    reversedAt: timestamp('reversed_at', { withTimezone: true }),
    notes: text('notes')
  },
  (t) => [
    uniqueIndex('pass_redemptions_merchant_idem_uq').on(t.merchantId, t.idempotencyKey),
    index('pass_redemptions_order_idx').on(t.orderId),
    index('pass_redemptions_pass_idx').on(t.passId, t.reservedAt),
    check(
      'pass_redemptions_status_check',
      sql`${t.status} IN ('reserved', 'finalized', 'released', 'forfeited', 'reversed')`
    ),
    check('pass_redemptions_drinks_pos', sql`${t.drinksCount} > 0`)
  ]
).enableRLS();

export const paymentSettlementClaims = pgTable(
  'payment_settlement_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    settlementKey: text('settlement_key').notNull(),
    canonicalProvider: text('canonical_provider')
      .$type<CanonicalSettlementProvider>()
      .notNull(),
    normalizedReference: text('normalized_reference').notNull(),
    displayReference: text('display_reference').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    claimSourceType: text('claim_source_type')
      .$type<'order_payment' | 'pass_purchase'>()
      .notNull(),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    paymentVerificationId: uuid('payment_verification_id'),
    passPurchaseId: uuid('pass_purchase_id').references(() => customerPassPurchases.id, {
      onDelete: 'set null'
    }),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('payment_settlement_claims_merchant_key_uq').on(t.merchantId, t.settlementKey),
    index('payment_settlement_claims_order_idx').on(t.orderId),
    index('payment_settlement_claims_pass_purchase_idx').on(t.passPurchaseId),
    check(
      'payment_settlement_claims_provider_check',
      sql`${t.canonicalProvider} IN ('cash', 'external_khqr', 'cutluy', 'bank_transfer')`
    ),
    check(
      'payment_settlement_claims_source_check',
      sql`${t.claimSourceType} IN ('order_payment', 'pass_purchase')`
    )
  ]
).enableRLS();

export const passRefundClaims = pgTable(
  'pass_refund_claims',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    passPurchaseId: uuid('pass_purchase_id')
      .notNull()
      .references(() => customerPassPurchases.id, { onDelete: 'cascade' }),
    canonicalProvider: text('canonical_provider')
      .$type<'external_khqr' | 'cutluy' | 'bank_transfer'>()
      .notNull(),
    normalizedReference: text('normalized_reference').notNull(),
    displayReference: text('display_reference').notNull(),
    refundSettlementKey: text('refund_settlement_key').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('pass_refund_claims_merchant_provider_ref_uq').on(
      t.merchantId,
      t.canonicalProvider,
      t.normalizedReference
    ),
    uniqueIndex('pass_refund_claims_purchase_uq').on(t.passPurchaseId),
    check(
      'pass_refund_claims_provider_check',
      sql`${t.canonicalProvider} IN ('external_khqr', 'cutluy', 'bank_transfer')`
    )
  ]
).enableRLS();
