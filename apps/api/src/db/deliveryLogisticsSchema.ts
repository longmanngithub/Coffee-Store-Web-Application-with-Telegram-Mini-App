import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  doublePrecision,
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
  CodStatus,
  DeliveryAssignmentStatus,
  DeliveryFeeType,
  DeliveryHoursWindowDto,
  DeliveryZoneType,
  DistanceFeeTierDto,
  DriverAvailabilityStatus,
  DriverDocumentType,
  DriverExpenseCategory,
  DriverExpenseStatus,
  SupportedCurrency,
  VehicleStatus,
  VehicleType
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import { merchantMemberships } from './platformTenancySchema.js';
import { staffPrivateMediaFiles } from './staffOpsSchema.js';
import { authUsers, customers, orders, pickupLocations } from './schema.js';

export const merchantDeliveryDefaults = pgTable(
  'merchant_delivery_defaults',
  {
    merchantId: uuid('merchant_id')
      .primaryKey()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    deliveryEnabledDefault: boolean('delivery_enabled_default').notNull().default(false),
    feeType: text('fee_type').$type<DeliveryFeeType>().notNull().default('distance_tiered'),
    flatFeeCents: integer('flat_fee_cents').notNull().default(150),
    distanceTiersJson: jsonb('distance_tiers_json')
      .$type<DistanceFeeTierDto[]>()
      .notNull()
      .default([
        { upToKm: 2, feeCents: 100 },
        { upToKm: 5, feeCents: 150 },
        { upToKm: 10, feeCents: 250 }
      ]),
    minOrderCents: integer('min_order_cents').notNull().default(300),
    freeDeliveryThresholdCents: integer('free_delivery_threshold_cents').default(1500),
    maxActiveDeliveriesPerBranch: integer('max_active_deliveries_per_branch').notNull().default(20),
    defaultHoursJson: jsonb('default_hours_json')
      .$type<DeliveryHoursWindowDto>()
      .notNull()
      .default({ open: '07:00', close: '20:00', enabled: true }),
    defaultRadiusKm: doublePrecision('default_radius_km').notNull().default(5),
    requireVehicle: boolean('require_vehicle').notNull().default(true),
    requireValidDocuments: boolean('require_valid_documents').notNull().default(true),
    requirePreshiftSafetyCheck: boolean('require_preshift_safety_check').notNull().default(true),
    pinExpiryMinutes: integer('pin_expiry_minutes').notNull().default(120),
    locationTtlMinutes: integer('location_ttl_minutes').notNull().default(30),
    staleThresholdSeconds: integer('stale_threshold_seconds').notNull().default(90),
    updatedByUserId: text('updated_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    check('merchant_delivery_defaults_fee_type_check', sql`${t.feeType} IN ('flat', 'distance_tiered')`),
    check('merchant_delivery_defaults_flat_fee_non_neg', sql`${t.flatFeeCents} >= 0`),
    check('merchant_delivery_defaults_min_order_non_neg', sql`${t.minOrderCents} >= 0`),
    check('merchant_delivery_defaults_max_active_pos', sql`${t.maxActiveDeliveriesPerBranch} >= 1`)
  ]
).enableRLS();

export const branchDeliveryConfigs = pgTable(
  'branch_delivery_configs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    deliveryEnabled: boolean('delivery_enabled').notNull().default(false),
    feeTypeOverride: text('fee_type_override').$type<DeliveryFeeType | null>(),
    flatFeeCentsOverride: integer('flat_fee_cents_override'),
    distanceTiersOverrideJson: jsonb('distance_tiers_override_json').$type<DistanceFeeTierDto[] | null>(),
    minOrderCentsOverride: integer('min_order_cents_override'),
    freeDeliveryThresholdCentsOverride: integer('free_delivery_threshold_cents_override'),
    maxActiveDeliveriesOverride: integer('max_active_deliveries_override'),
    hoursOverrideJson: jsonb('hours_override_json').$type<DeliveryHoursWindowDto | null>(),
    readinessHandoffCheckedAt: timestamp('readiness_handoff_checked_at', { withTimezone: true }),
    readinessHandoffCheckedByUserId: text('readiness_handoff_checked_by_user_id'),
    updatedByUserId: text('updated_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('branch_delivery_configs_branch_uq').on(t.branchId),
    index('branch_delivery_configs_merchant_idx').on(t.merchantId, t.deliveryEnabled),
    check(
      'branch_delivery_configs_fee_type_check',
      sql`${t.feeTypeOverride} IS NULL OR ${t.feeTypeOverride} IN ('flat', 'distance_tiered')`
    )
  ]
).enableRLS();

export const branchDeliveryZones = pgTable(
  'branch_delivery_zones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    zoneType: text('zone_type').$type<DeliveryZoneType>().notNull(),
    radiusKm: doublePrecision('radius_km'),
    polygonJson: jsonb('polygon_json').$type<Array<[number, number]> | null>(),
    priority: integer('priority').notNull().default(0),
    feeOverrideType: text('fee_override_type').$type<DeliveryFeeType | null>(),
    flatFeeCentsOverride: integer('flat_fee_cents_override'),
    distanceTiersOverrideJson: jsonb('distance_tiers_override_json').$type<DistanceFeeTierDto[] | null>(),
    minOrderCentsOverride: integer('min_order_cents_override'),
    freeDeliveryThresholdCentsOverride: integer('free_delivery_threshold_cents_override'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('branch_delivery_zones_branch_idx').on(t.merchantId, t.branchId, t.isActive, t.priority),
    check('branch_delivery_zones_type_check', sql`${t.zoneType} IN ('radius_km', 'polygon')`)
  ]
).enableRLS();

export const customerDeliveryAddresses = pgTable(
  'customer_delivery_addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    recipientName: text('recipient_name'),
    contactPhone: text('contact_phone'),
    addressLine: text('address_line').notNull(),
    landmark: text('landmark'),
    deliveryInstructions: text('delivery_instructions'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    isDefault: boolean('is_default').notNull().default(false),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('customer_delivery_addresses_customer_idx').on(t.merchantId, t.customerId, t.isDefault, t.updatedAt)
  ]
).enableRLS();

export const deliveryVehicles = pgTable(
  'delivery_vehicles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    plateNumber: text('plate_number').notNull(),
    vehicleType: text('vehicle_type').$type<VehicleType>().notNull(),
    makeModel: text('make_model').notNull(),
    status: text('status').$type<VehicleStatus>().notNull().default('active'),
    assignedMembershipId: uuid('assigned_membership_id').references(() => merchantMemberships.id, {
      onDelete: 'set null'
    }),
    registrationExpiresAt: timestamp('registration_expires_at', { withTimezone: true }),
    insuranceExpiresAt: timestamp('insurance_expires_at', { withTimezone: true }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('delivery_vehicles_merchant_plate_uq').on(t.merchantId, t.plateNumber),
    index('delivery_vehicles_branch_idx').on(t.merchantId, t.branchId, t.status),
    check(
      'delivery_vehicles_type_check',
      sql`${t.vehicleType} IN ('motorbike', 'ebike', 'bicycle', 'car', 'van')`
    ),
    check('delivery_vehicles_status_check', sql`${t.status} IN ('active', 'maintenance', 'inactive')`)
  ]
).enableRLS();

export const driverProfiles = pgTable(
  'driver_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    availabilityStatus: text('availability_status')
      .$type<DriverAvailabilityStatus>()
      .notNull()
      .default('offline'),
    maxActiveJobs: integer('max_active_jobs').notNull().default(2),
    defaultVehicleId: uuid('default_vehicle_id').references(() => deliveryVehicles.id, {
      onDelete: 'set null'
    }),
    isDeliveryEligible: boolean('is_delivery_eligible').notNull().default(true),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('driver_profiles_membership_uq').on(t.membershipId),
    index('driver_profiles_merchant_avail_idx').on(t.merchantId, t.availabilityStatus),
    check(
      'driver_profiles_availability_check',
      sql`${t.availabilityStatus} IN ('offline', 'available', 'busy', 'on_break')`
    ),
    check('driver_profiles_max_jobs_pos', sql`${t.maxActiveJobs} BETWEEN 1 AND 10`)
  ]
).enableRLS();

export const deliveryAssignments = pgTable(
  'delivery_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    assignedMembershipId: uuid('assigned_membership_id').references(() => merchantMemberships.id, {
      onDelete: 'set null'
    }),
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'set null' }),
    status: text('status').$type<DeliveryAssignmentStatus>().notNull().default('pending_dispatch'),
    attemptNumber: integer('attempt_number').notNull().default(1),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    primaryTrackingStartedAt: timestamp('primary_tracking_started_at', { withTimezone: true }),
    collectedAt: timestamp('collected_at', { withTimezone: true }),
    enRouteAt: timestamp('en_route_at', { withTimezone: true }),
    arrivedAt: timestamp('arrived_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    returnedAt: timestamp('returned_at', { withTimezone: true }),
    failureReason: text('failure_reason'),
    returnNote: text('return_note'),
    assignedByUserId: text('assigned_by_user_id'),
    isCod: boolean('is_cod').notNull().default(false),
    codAmountCents: integer('cod_amount_cents').notNull().default(0),
    codStatus: text('cod_status').$type<CodStatus>().notNull().default('not_applicable'),
    codCollectedAt: timestamp('cod_collected_at', { withTimezone: true }),
    codCollectedByMembershipId: uuid('cod_collected_by_membership_id'),
    codCollectedAmountCents: integer('cod_collected_amount_cents'),
    codSettledAt: timestamp('cod_settled_at', { withTimezone: true }),
    codSettledByUserId: text('cod_settled_by_user_id'),
    codRegisterSessionId: uuid('cod_register_session_id'),
    codNotes: text('cod_notes'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('delivery_assignments_active_order_uq')
      .on(t.orderId)
      .where(
        sql`${t.status} IN ('pending_dispatch', 'assigned', 'collected', 'en_route', 'arrived', 'redelivery_scheduled', 'returning_to_branch')`
      ),
    index('delivery_assignments_branch_status_idx').on(t.merchantId, t.branchId, t.status, t.createdAt),
    index('delivery_assignments_driver_status_idx').on(t.merchantId, t.assignedMembershipId, t.status),
    index('delivery_assignments_order_created_idx').on(t.orderId, t.createdAt),
    check(
      'delivery_assignments_status_check',
      sql`${t.status} IN ('pending_dispatch', 'assigned', 'collected', 'en_route', 'arrived', 'delivered', 'failed_attempt', 'redelivery_scheduled', 'returning_to_branch', 'returned_to_branch', 'canceled')`
    )
  ]
).enableRLS();

export const deliveryAssignmentEvents = pgTable(
  'delivery_assignment_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    assignmentId: uuid('assignment_id')
      .notNull()
      .references(() => deliveryAssignments.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    fromStatus: text('from_status').$type<DeliveryAssignmentStatus | null>(),
    toStatus: text('to_status').$type<DeliveryAssignmentStatus>().notNull(),
    actorUserId: text('actor_user_id'),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('delivery_assignment_events_assignment_idx').on(t.assignmentId, t.createdAt),
    index('delivery_assignment_events_order_idx').on(t.orderId, t.createdAt)
  ]
).enableRLS();

export const deliveryHandoffCredentials = pgTable(
  'delivery_handoff_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    assignmentId: uuid('assignment_id').references(() => deliveryAssignments.id, {
      onDelete: 'set null'
    }),
    pinCode: text('pin_code').notNull(),
    pinHash: text('pin_hash').notNull(),
    status: text('status').notNull().default('active'),
    failedAttempts: integer('failed_attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    consumedByUserId: text('consumed_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('delivery_handoff_credentials_order_idx').on(t.orderId, t.status, t.createdAt),
    check(
      'delivery_handoff_credentials_status_check',
      sql`${t.status} IN ('active', 'consumed', 'expired', 'superseded', 'locked')`
    )
  ]
).enableRLS();

export const driverTrackingDevices = pgTable(
  'driver_tracking_devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    deviceCode: text('device_code').notNull(),
    deviceLabel: text('device_label').notNull(),
    platform: text('platform').notNull().default('android'),
    tokenHash: text('token_hash').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    lastAcceptedFixAt: timestamp('last_accepted_fix_at', { withTimezone: true }),
    lastBatteryPct: integer('last_battery_pct'),
    pairedByUserId: text('paired_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('driver_tracking_devices_token_hash_uq').on(t.tokenHash),
    uniqueIndex('driver_tracking_devices_merchant_code_uq').on(t.merchantId, t.deviceCode),
    index('driver_tracking_devices_member_idx').on(t.merchantId, t.membershipId, t.isActive)
  ]
).enableRLS();

export const driverLatestLocations = pgTable(
  'driver_latest_locations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    assignmentId: uuid('assignment_id').references(() => deliveryAssignments.id, {
      onDelete: 'set null'
    }),
    deviceId: uuid('device_id').references(() => driverTrackingDevices.id, {
      onDelete: 'set null'
    }),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    accuracyM: doublePrecision('accuracy_m'),
    velocityKmh: doublePrecision('velocity_kmh'),
    batteryPct: integer('battery_pct'),
    fixTimestamp: timestamp('fix_timestamp', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
  },
  (t) => [
    uniqueIndex('driver_latest_locations_merchant_member_uq').on(t.merchantId, t.membershipId),
    index('driver_latest_locations_assignment_idx').on(t.assignmentId, t.expiresAt),
    index('driver_latest_locations_expires_at_idx').on(t.expiresAt)
  ]
).enableRLS();

export const driverDocuments = pgTable(
  'driver_documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    documentType: text('document_type').$type<DriverDocumentType>().notNull(),
    documentNumberMasked: text('document_number_masked').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    privateMediaId: uuid('private_media_id').references(() => staffPrivateMediaFiles.id, {
      onDelete: 'set null'
    }),
    verificationStatus: text('verification_status').notNull().default('verified'),
    verifiedByUserId: text('verified_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('driver_documents_member_idx').on(t.merchantId, t.membershipId, t.expiresAt),
    check(
      'driver_documents_type_check',
      sql`${t.documentType} IN ('drivers_license', 'national_id', 'vehicle_registration', 'insurance', 'other')`
    )
  ]
).enableRLS();

export const driverSafetyChecks = pgTable(
  'driver_safety_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'set null' }),
    localShiftDate: text('local_shift_date').notNull(),
    passed: boolean('passed').notNull(),
    checklistJson: jsonb('checklist_json').$type<Record<string, boolean>>().notNull().default({}),
    notes: text('notes'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('driver_safety_checks_member_date_idx').on(
      t.merchantId,
      t.membershipId,
      t.localShiftDate,
      t.checkedAt
    )
  ]
).enableRLS();

export const driverExpenses = pgTable(
  'driver_expenses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    vehicleId: uuid('vehicle_id').references(() => deliveryVehicles.id, { onDelete: 'set null' }),
    category: text('category').$type<DriverExpenseCategory>().notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).$type<SupportedCurrency>().notNull().default('USD'),
    expenseDate: text('expense_date').notNull(),
    description: text('description').notNull(),
    receiptPrivateMediaId: uuid('receipt_private_media_id').references(
      () => staffPrivateMediaFiles.id,
      { onDelete: 'set null' }
    ),
    status: text('status').$type<DriverExpenseStatus>().notNull().default('pending'),
    reviewedByUserId: text('reviewed_by_user_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    externalPayoutReference: text('external_payout_reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('driver_expenses_branch_status_idx').on(t.merchantId, t.branchId, t.status, t.createdAt),
    index('driver_expenses_member_idx').on(t.merchantId, t.membershipId, t.createdAt),
    check('driver_expenses_amount_pos', sql`${t.amountCents} > 0`),
    check(
      'driver_expenses_category_check',
      sql`${t.category} IN ('fuel', 'parking', 'toll', 'maintenance_minor', 'phone_data', 'other')`
    ),
    check('driver_expenses_status_check', sql`${t.status} IN ('pending', 'approved', 'rejected')`)
  ]
).enableRLS();

export const driverOnboardingTokens = pgTable(
  'driver_onboarding_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    issuedByUserId: text('issued_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('driver_onboarding_tokens_hash_uq').on(t.tokenHash),
    index('driver_onboarding_tokens_member_idx').on(t.membershipId, t.expiresAt)
  ]
).enableRLS();
