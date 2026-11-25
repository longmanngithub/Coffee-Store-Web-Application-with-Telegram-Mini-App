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
  BranchDisruptionMode,
  CashMovementType,
  KdsStationCode,
  KdsTicketStatus,
  OrderExceptionRecordStatus,
  OrderExceptionType,
  OrderPriorityLevel,
  OrderRefundMethod,
  OrderRefundStatus,
  PackagingItemStatus,
  PaymentClassification,
  PaymentVerificationStatus,
  PickupCredentialStatus,
  RegisterSessionStatus
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import { authUsers, orderItems, orders, payments, pickupLocations } from './schema.js';
import { paymentVerifications } from './platformTenancySchema.js';

export const branchCapacityConfigs = pgTable(
  'branch_capacity_configs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    maxConcurrentOrders: integer('max_concurrent_orders').notNull().default(15),
    maxActiveCupsPerWindow: integer('max_active_cups_per_window').notNull().default(40),
    windowMinutes: integer('window_minutes').notNull().default(15),
    baseLeadTimeMinutes: integer('base_lead_time_minutes').notNull().default(5),
    throttleThresholdPct: integer('throttle_threshold_pct').notNull().default(80),
    throttleExtraMinutes: integer('throttle_extra_minutes').notNull().default(5),
    isPaused: boolean('is_paused').notNull().default(false),
    pauseReason: text('pause_reason'),
    pausedUntilAt: timestamp('paused_until_at', { withTimezone: true }),
    disruptionMode: text('disruption_mode').$type<BranchDisruptionMode>().notNull().default('none'),
    updatedByUserId: text('updated_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('branch_capacity_configs_branch_uq').on(t.branchId),
    index('branch_capacity_configs_merchant_idx').on(t.merchantId),
    check('branch_capacity_max_orders_pos', sql`${t.maxConcurrentOrders} >= 1`),
    check('branch_capacity_max_cups_pos', sql`${t.maxActiveCupsPerWindow} >= 1`),
    check('branch_capacity_window_pos', sql`${t.windowMinutes} >= 5`),
    check('branch_capacity_throttle_pct_check', sql`${t.throttleThresholdPct} BETWEEN 10 AND 100`)
  ]
).enableRLS();

export const kdsOrderItemTickets = pgTable(
  'kds_order_item_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    stationCode: text('station_code').$type<KdsStationCode>().notNull(),
    status: text('status').$type<KdsTicketStatus>().notNull().default('queued'),
    priorityLevel: text('priority_level').$type<OrderPriorityLevel>().notNull().default('standard'),
    sequenceNum: integer('sequence_num').notNull().default(0),
    slaTargetSeconds: integer('sla_target_seconds').notNull().default(240),
    version: integer('version').notNull().default(1),
    lastMutationKey: text('last_mutation_key'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    packedAt: timestamp('packed_at', { withTimezone: true }),
    bumpedByUserId: text('bumped_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('kds_tickets_order_item_uq').on(t.orderItemId),
    index('kds_tickets_branch_station_status_idx').on(t.merchantId, t.branchId, t.stationCode, t.status),
    index('kds_tickets_order_idx').on(t.orderId),
    check(
      'kds_tickets_station_check',
      sql`${t.stationCode} IN ('espresso_bar', 'cold_bar', 'bakery_kitchen', 'pack_handoff')`
    ),
    check(
      'kds_tickets_status_check',
      sql`${t.status} IN ('queued', 'in_progress', 'ready', 'packed', 'canceled')`
    )
  ]
).enableRLS();

export const orderPackagingItems = pgTable(
  'order_packaging_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    packagingCode: text('packaging_code').notNull(),
    packagingName: text('packaging_name').notNull(),
    requiredQty: integer('required_qty').notNull().default(1),
    packedQty: integer('packed_qty').notNull().default(0),
    status: text('status').$type<PackagingItemStatus>().notNull().default('pending'),
    substitutePackagingCode: text('substitute_packaging_code'),
    substitutePackagingName: text('substitute_packaging_name'),
    note: text('note'),
    verifiedByUserId: text('verified_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('order_packaging_items_order_code_uq').on(t.orderId, t.packagingCode),
    index('order_packaging_items_order_idx').on(t.orderId),
    check('order_packaging_req_qty_pos', sql`${t.requiredQty} >= 1`),
    check('order_packaging_packed_non_neg', sql`${t.packedQty} >= 0`),
    check(
      'order_packaging_status_check',
      sql`${t.status} IN ('pending', 'packed', 'shortage', 'substituted')`
    )
  ]
).enableRLS();

export const orderPickupCredentials = pgTable(
  'order_pickup_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    pinCode: text('pin_code').notNull(),
    qrToken: text('qr_token').notNull(),
    tokenHash: text('token_hash').notNull(),
    status: text('status').$type<PickupCredentialStatus>().notNull().default('active'),
    customerAcknowledgedAt: timestamp('customer_acknowledged_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    extendedUntilAt: timestamp('extended_until_at', { withTimezone: true }),
    extensionReason: text('extension_reason'),
    extendedByUserId: text('extended_by_user_id'),
    reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    consumedByUserId: text('consumed_by_user_id'),
    consumedBranchId: uuid('consumed_branch_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('order_pickup_credentials_token_hash_uq').on(t.tokenHash),
    index('order_pickup_credentials_order_idx').on(t.orderId, t.createdAt),
    index('order_pickup_credentials_pin_idx').on(t.merchantId, t.pinCode, t.status),
    check(
      'order_pickup_credentials_status_check',
      sql`${t.status} IN ('active', 'acknowledged', 'consumed', 'expired', 'superseded')`
    )
  ]
).enableRLS();

export const posRegisterSessions = pgTable(
  'pos_register_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    registerCode: text('register_code').notNull().default('REG-1'),
    status: text('status').$type<RegisterSessionStatus>().notNull().default('open'),
    openedByUserId: text('opened_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    openingFloatCents: integer('opening_float_cents').notNull().default(0),
    expectedCashCents: integer('expected_cash_cents').notNull().default(0),
    countedCashCents: integer('counted_cash_cents'),
    discrepancyCents: integer('discrepancy_cents'),
    closedByUserId: text('closed_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closeNote: text('close_note'),
    approvedByUserId: text('approved_by_user_id').references(() => authUsers.id, {
      onDelete: 'set null'
    }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    approvalNote: text('approval_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('pos_register_sessions_branch_idx').on(t.merchantId, t.branchId, t.status, t.openedAt),
    check('pos_register_opening_float_non_neg', sql`${t.openingFloatCents} >= 0`),
    check(
      'pos_register_status_check',
      sql`${t.status} IN ('open', 'closed_balanced', 'closed_discrepancy_pending', 'closed_approved')`
    )
  ]
).enableRLS();

export const orderExceptions = pgTable(
  'order_exceptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    exceptionType: text('exception_type').$type<OrderExceptionType>().notNull(),
    stageAtException: text('stage_at_exception').notNull(),
    status: text('status').$type<OrderExceptionRecordStatus>().notNull().default('open'),
    reason: text('reason').notNull(),
    detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
    requiresManagerApproval: boolean('requires_manager_approval').notNull().default(false),
    requestedByUserId: text('requested_by_user_id'),
    approvedByUserId: text('approved_by_user_id'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    customerNotifiedAt: timestamp('customer_notified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('order_exceptions_order_idx').on(t.merchantId, t.orderId, t.createdAt),
    index('order_exceptions_status_idx').on(t.merchantId, t.status, t.createdAt),
    check(
      'order_exceptions_type_check',
      sql`${t.exceptionType} IN ('modification', 'cancellation', 'no_show', 'branch_disruption', 'pickup_extension')`
    ),
    check(
      'order_exceptions_status_check',
      sql`${t.status} IN ('open', 'approved', 'resolved', 'rejected')`
    )
  ]
).enableRLS();

export const orderRefunds = pgTable(
  'order_refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'set null' }),
    exceptionId: uuid('exception_id').references(() => orderExceptions.id, { onDelete: 'set null' }),
    refundNumber: text('refund_number').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    refundMethod: text('refund_method').$type<OrderRefundMethod>().notNull(),
    classification: text('classification')
      .$type<PaymentClassification>()
      .notNull()
      .default('real_external'),
    status: text('status').$type<OrderRefundStatus>().notNull().default('pending_approval'),
    externalReference: text('external_reference'),
    reason: text('reason').notNull(),
    requestedByUserId: text('requested_by_user_id'),
    approvedByUserId: text('approved_by_user_id'),
    verifiedByUserId: text('verified_by_user_id'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('order_refunds_merchant_number_uq').on(t.merchantId, t.refundNumber),
    index('order_refunds_order_idx').on(t.merchantId, t.orderId, t.createdAt),
    check('order_refunds_amount_pos_check', sql`${t.amountCents} > 0`),
    check(
      'order_refunds_status_check',
      sql`${t.status} IN ('pending_approval', 'completed', 'rejected')`
    )
  ]
).enableRLS();

export const posCashMovements = pgTable(
  'pos_cash_movements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => posRegisterSessions.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    paymentVerificationId: uuid('payment_verification_id').references(
      () => paymentVerifications.id,
      { onDelete: 'set null' }
    ),
    refundId: uuid('refund_id').references(() => orderRefunds.id, { onDelete: 'set null' }),
    passPurchaseId: uuid('pass_purchase_id'),
    movementType: text('movement_type').$type<CashMovementType>().notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    reason: text('reason'),
    actorUserId: text('actor_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('pos_cash_movements_session_idx').on(t.sessionId, t.createdAt),
    uniqueIndex('pos_cash_movements_pass_sale_uq')
      .on(t.passPurchaseId)
      .where(sql`${t.passPurchaseId} IS NOT NULL AND ${t.movementType} = 'cash_sale'`),
    uniqueIndex('pos_cash_movements_pass_refund_uq')
      .on(t.passPurchaseId)
      .where(sql`${t.passPurchaseId} IS NOT NULL AND ${t.movementType} = 'cash_refund'`),
    check(
      'pos_cash_movements_type_check',
      sql`${t.movementType} IN ('opening_float', 'cash_sale', 'cash_refund', 'paid_in', 'paid_out', 'drop_to_safe', 'cod_driver_handover')`
    )
  ]
).enableRLS();

export const orderReceiptsInvoices = pgTable(
  'order_receipts_invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    receiptNumber: text('receipt_number').notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    documentType: text('document_type')
      .$type<'receipt' | 'tax_invoice' | 'credit_note'>()
      .notNull()
      .default('receipt'),
    customerTaxName: text('customer_tax_name'),
    customerTaxId: text('customer_tax_id'),
    paymentClassification: text('payment_classification')
      .$type<PaymentClassification>()
      .notNull()
      .default('real_external'),
    verificationStatus: text('verification_status')
      .$type<PaymentVerificationStatus>()
      .notNull()
      .default('unverified'),
    totalCents: integer('total_cents').notNull(),
    checkoutCurrency: char('checkout_currency', { length: 3 }).notNull().default('USD'),
    checkoutTotalMinor: integer('checkout_total_minor').notNull().default(0),
    snapshotJson: jsonb('snapshot_json').$type<Record<string, unknown>>().notNull().default({}),
    issuedByUserId: text('issued_by_user_id'),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('order_receipts_invoices_merchant_invoice_uq').on(t.merchantId, t.invoiceNumber),
    index('order_receipts_invoices_order_idx').on(t.orderId, t.issuedAt),
    check(
      'order_receipts_invoices_doc_type_check',
      sql`${t.documentType} IN ('receipt', 'tax_invoice', 'credit_note')`
    )
  ]
).enableRLS();
