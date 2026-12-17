import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import {
  authUsers,
  customers,
  orders,
  payments,
  pickupLocations,
  products,
  staffUsers
} from './schema.js';

export * from './merchantsSchema.js';

export const merchantApplications = pgTable(
  'merchant_applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    businessName: text('business_name').notNull(),
    requestedSlug: text('requested_slug').notNull(),
    ownerEmail: text('owner_email').notNull(),
    ownerName: text('owner_name').notNull(),
    contactPhone: text('contact_phone'),
    countryCode: char('country_code', { length: 2 }).notNull().default('KH'),
    baseCurrency: char('base_currency', { length: 3 }).notNull().default('USD'),
    notes: text('notes'),
    status: text('status').notNull().default('pending'),
    reviewedByUserId: text('reviewed_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    createdMerchantId: uuid('created_merchant_id').references(() => merchants.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    index('merchant_applications_status_idx').on(t.status, t.createdAt),
    index('merchant_applications_slug_idx').on(t.requestedSlug)
  ]
).enableRLS();

export const platformRoleAssignments = pgTable(
  'platform_role_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    authUserId: text('auth_user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    grantedByUserId: text('granted_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('platform_role_assignments_user_role_uq').on(t.authUserId, t.role)]
).enableRLS();

export const saasPlans = pgTable(
  'saas_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    monthlyPriceUsdCents: integer('monthly_price_usd_cents').notNull().default(0),
    maxBranches: integer('max_branches'),
    maxStaff: integer('max_staff'),
    featuresJson: jsonb('features_json').$type<Record<string, boolean>>().notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('saas_plans_code_uq').on(t.code)]
).enableRLS();

export const merchantSubscriptions = pgTable(
  'merchant_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id')
      .notNull()
      .references(() => saasPlans.id, { onDelete: 'restrict' }),
    status: text('status').notNull().default('active'),
    effectiveFrom: timestamp('effective_from', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    graceUntil: timestamp('grace_until', { withTimezone: true }),
    branchLimitOverride: integer('branch_limit_override'),
    staffLimitOverride: integer('staff_limit_override'),
    featureOverridesJson: jsonb('feature_overrides_json')
      .$type<Record<string, boolean>>()
      .notNull()
      .default({}),
    assignedByUserId: text('assigned_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('merchant_subscriptions_merchant_idx').on(t.merchantId, t.effectiveFrom)]
).enableRLS();

export const merchantRoles = pgTable(
  'merchant_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    roleKey: text('role_key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    color: text('color').notNull().default('#3B82F6'),
    isSystem: boolean('is_system').notNull().default(false),
    permissionsJson: jsonb('permissions_json').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('merchant_roles_merchant_key_uq').on(t.merchantId, t.roleKey)]
).enableRLS();

export const merchantMemberships = pgTable(
  'merchant_memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    authUserId: text('auth_user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    staffUserId: uuid('staff_user_id').references(() => staffUsers.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    roleId: uuid('role_id').references(() => merchantRoles.id, { onDelete: 'set null' }),
    branchScopeMode: text('branch_scope_mode').notNull().default('all_branches'),
    isActive: boolean('is_active').notNull().default(true),
    invitedByUserId: text('invited_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    uniqueIndex('merchant_memberships_merchant_email_uq').on(t.merchantId, t.email),
    index('merchant_memberships_user_idx').on(t.authUserId)
  ]
).enableRLS();

export const membershipBranchScopes = pgTable(
  'membership_branch_scopes',
  {
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [primaryKey({ columns: [t.membershipId, t.branchId] })]
).enableRLS();

export const merchantCustomers = pgTable(
  'merchant_customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    isGuest: boolean('is_guest').notNull().default(false),
    preferredLocale: text('preferred_locale').notNull().default('en'),
    marketingConsentStatus: text('marketing_consent_status').notNull().default('not_asked'),
    marketingConsentedAt: timestamp('marketing_consented_at', { withTimezone: true }),
    anonymizedAt: timestamp('anonymized_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('merchant_customers_merchant_customer_uq').on(t.merchantId, t.customerId)]
).enableRLS();

export const customerConsentEvents = pgTable(
  'customer_consent_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    status: text('status').notNull(),
    source: text('source').notNull().default('self_service'),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('customer_consent_events_mc_idx').on(t.merchantId, t.customerId, t.createdAt)]
).enableRLS();

export const privacyRequests = pgTable(
  'privacy_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    requestType: text('request_type').notNull(),
    status: text('status').notNull().default('requested'),
    reason: text('reason'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('privacy_requests_mc_idx').on(t.merchantId, t.customerId, t.createdAt)]
).enableRLS();

export const merchantExchangeRates = pgTable(
  'merchant_exchange_rates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    fromCurrency: char('from_currency', { length: 3 }).notNull().default('USD'),
    toCurrency: char('to_currency', { length: 3 }).notNull().default('KHR'),
    rate: integer('rate').notNull(),
    roundingStep: integer('rounding_step').notNull().default(100),
    effectiveAt: timestamp('effective_at', { withTimezone: true }).defaultNow().notNull(),
    createdByUserId: text('created_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('merchant_exchange_rates_merchant_idx').on(t.merchantId, t.effectiveAt)]
).enableRLS();

export const branchProductOverrides = pgTable(
  'branch_product_overrides',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    isAvailable: boolean('is_available'),
    priceOverrideCents: integer('price_override_cents'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('branch_product_overrides_branch_product_uq').on(t.branchId, t.productId)]
).enableRLS();

export const paymentVerifications = pgTable(
  'payment_verifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    method: text('method'),
    classification: text('classification').notNull(),
    verificationStatus: text('verification_status').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    externalReference: text('external_reference'),
    note: text('note'),
    actorUserId: text('actor_user_id').references(() => authUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('payment_verifications_order_idx').on(t.merchantId, t.orderId, t.createdAt)]
).enableRLS();

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    channel: text('channel').notNull(),
    templateKey: text('template_key').notNull(),
    locale: text('locale').notNull().default('en'),
    recipient: text('recipient'),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull().default({}),
    dedupeKey: text('dedupe_key'),
    jobKind: text('job_kind').notNull().default('tracked_notification'),
    category: text('category').notNull().default('transactional'),
    eventSequence: integer('event_sequence'),
    targetStatus: text('target_status'),
    status: text('status').notNull().default('pending'),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: text('locked_by'),
    claimToken: text('claim_token'),
    leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
    providerMessageId: text('provider_message_id'),
    providerStatus: text('provider_status'),
    lastError: text('last_error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    failedPermanentlyAt: timestamp('failed_permanently_at', { withTimezone: true }),
    supersededById: uuid('superseded_by_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [
    index('notification_deliveries_merchant_idx').on(t.merchantId, t.status, t.createdAt),
    uniqueIndex('notification_deliveries_dedupe_key_uq').on(t.dedupeKey),
    index('notification_deliveries_claimable_idx')
      .on(t.availableAt, t.createdAt)
      .where(sql`${t.status} IN ('pending', 'processing')`),
    index('notification_deliveries_status_created_idx').on(t.status, t.createdAt),
    index('notification_deliveries_order_channel_idx')
      .on(t.orderId, t.channel, t.createdAt)
      .where(sql`${t.orderId} IS NOT NULL`)
  ]
).enableRLS();

export const schedulerRuns = pgTable('scheduler_runs', {
  jobName: text('job_name').primaryKey(),
  lastStartedAt: timestamp('last_started_at', { withTimezone: true }),
  lastFinishedAt: timestamp('last_finished_at', { withTimezone: true }),
  lastStatus: text('last_status').notNull().default('never_run'),
  lastDurationMs: integer('last_duration_ms'),
  lastProcessedCount: integer('last_processed_count').notNull().default(0),
  lastErrorCode: text('last_error_code'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}).enableRLS();

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id').references(() => merchants.id, { onDelete: 'set null' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    actorUserId: text('actor_user_id').references(() => authUsers.id, { onDelete: 'set null' }),
    actorType: text('actor_type').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('audit_logs_merchant_created_idx').on(t.merchantId, t.createdAt)]
).enableRLS();

export const userMfaConfigs = pgTable('user_mfa_configs', {
  authUserId: text('auth_user_id')
    .primaryKey()
    .references(() => authUsers.id, { onDelete: 'cascade' }),
  totpSecretEncrypted: text('totp_secret_encrypted').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  recoveryCodeHashesJson: jsonb('recovery_code_hashes_json').$type<string[]>().notNull().default([]),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}).enableRLS();

export const emailOtpTokens = pgTable(
  'email_otp_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    purpose: text('purpose').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    attemptCount: integer('attempt_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('email_otp_tokens_email_idx').on(t.email, t.expiresAt)]
).enableRLS();

export const authRateLimits = pgTable('auth_rate_limits', {
  bucketKey: text('bucket_key').primaryKey(),
  hitCount: integer('hit_count').notNull().default(1),
  windowResetAt: timestamp('window_reset_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
}).enableRLS();

export const integrationProviderConfigs = pgTable(
  'integration_provider_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    publicConfig: jsonb('public_config').$type<Record<string, string>>().notNull().default({}),
    encryptedSecrets: text('encrypted_secrets'),
    nonce: text('nonce'),
    keyVersion: integer('key_version').notNull().default(1),
    lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
    lastTestOk: boolean('last_test_ok'),
    lastTestMessage: text('last_test_message'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [uniqueIndex('integration_provider_configs_merchant_provider_uq').on(t.merchantId, t.provider)]
).enableRLS();

export const integrationAuditEvents = pgTable(
  'integration_audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    provider: text('provider').notNull(),
    detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => [index('integration_audit_events_merchant_created_idx').on(t.merchantId, t.createdAt)]
).enableRLS();
