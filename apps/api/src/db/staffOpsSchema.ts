import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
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
  ChecklistRecurrenceRule,
  ChecklistReviewAction,
  ChecklistRunStatus,
  ChecklistTemplateItemDef,
  ChecklistType,
  InspectionOutcome,
  KdsStationCode,
  LeaveRequestStatus,
  LeaveType,
  MaintenanceTaskType,
  PerformanceReviewType,
  PerformanceReviewVisibility,
  PrivateMediaBranchOwnershipStatus,
  PrivateMediaMigrationStep,
  PrivateMediaStorageMode,
  RepairTicketPriority,
  RepairTicketStatus,
  ShiftStatus,
  ShiftSwapStatus,
  SkillProficiencyLevel,
  StaffGoalStatus,
  StaffOperationalAlertType,
  StaffOpsPolicyApprovalStatus,
  TimeEntryStatus,
  TimePunchSource,
  TimePunchType,
  TimesheetExportBatchComposition,
  TimesheetExportItemKind,
  TimesheetOverlapReviewStatus,
  TimesheetStatus,
  TipAllocationMethod,
  TipPoolStatus,
  TrainingAssignmentStatus,
  TrainingCategory
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID, merchants } from './merchantsSchema.js';
import { merchantMemberships, notificationDeliveries } from './platformTenancySchema.js';
import { mediaAssets } from './catalogRecipesSchema.js';
import { posRegisterSessions } from './operationsPosSchema.js';
import { orders, pickupLocations } from './schema.js';

export const staffOpsPolicyConfigs = pgTable(
  'staff_ops_policy_configs',
  {
    merchantId: uuid('merchant_id')
      .primaryKey()
      .references(() => merchants.id, { onDelete: 'cascade' }),
    policyApprovalStatus: text('policy_approval_status')
      .$type<StaffOpsPolicyApprovalStatus>()
      .notNull()
      .default('configured_staging_pending_approval'),
    branchTimezone: text('branch_timezone').notNull().default('Asia/Phnom_Penh'),
    lateGraceMinutes: integer('late_grace_minutes').notNull().default(10),
    paidBreakThresholdMinutes: integer('paid_break_threshold_minutes').notNull().default(15),
    deductUnpaidBreakMinutes: boolean('deduct_unpaid_break_minutes').notNull().default(true),
    expectedBreakMinutesPerShift: integer('expected_break_minutes_per_shift').notNull().default(30),
    dailyOvertimeThresholdMinutes: integer('daily_overtime_threshold_minutes')
      .notNull()
      .default(480),
    weeklyOvertimeThresholdMinutes: integer('weekly_overtime_threshold_minutes')
      .notNull()
      .default(2880),
    missedPunchAlertAfterMinutes: integer('missed_punch_alert_after_minutes')
      .notNull()
      .default(60),
    duplicatePunchWindowSeconds: integer('duplicate_punch_window_seconds').notNull().default(60),
    defaultTipAllocationMethod: text('default_tip_allocation_method')
      .$type<TipAllocationMethod>()
      .notNull()
      .default('hours_worked'),
    tipEligibleRoleKeysJson: jsonb('tip_eligible_role_keys_json')
      .$type<string[]>()
      .notNull()
      .default(['barista', 'cashier']),
    serviceChargeIncludedInTips: boolean('service_charge_included_in_tips')
      .notNull()
      .default(false),
    certExpiryWarningDays: integer('cert_expiry_warning_days').notNull().default(30),
    mandatoryTrainingGraceDays: integer('mandatory_training_grace_days').notNull().default(14),
    updatedByUserId: text('updated_by_user_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    check(
      'staff_ops_policy_approval_check',
      sql`${t.policyApprovalStatus} IN ('configured_staging_pending_approval', 'approved_live')`
    ),
    check(
      'staff_ops_policy_tip_method_check',
      sql`${t.defaultTipAllocationMethod} IN ('hours_worked', 'equal_split', 'individual')`
    ),
    check('staff_ops_policy_service_charge_excl_check', sql`${t.serviceChargeIncludedInTips} = false`)
  ]
).enableRLS();

export const staffShifts = pgTable(
  'staff_shifts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    stationCode: text('station_code').$type<KdsStationCode | null>(),
    title: text('title').notNull(),
    localShiftDate: text('local_shift_date').notNull(),
    endLocalShiftDate: text('end_local_shift_date').notNull(),
    isOvernight: boolean('is_overnight').notNull().default(false),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    expectedBreakMinutes: integer('expected_break_minutes').notNull().default(30),
    status: text('status').$type<ShiftStatus>().notNull().default('draft'),
    notes: text('notes'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    publishedByUserId: text('published_by_user_id'),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_shifts_branch_start_idx').on(t.merchantId, t.branchId, t.startsAt),
    index('staff_shifts_member_start_idx').on(t.merchantId, t.membershipId, t.startsAt),
    check('staff_shifts_end_after_start', sql`${t.endsAt} > ${t.startsAt}`),
    check(
      'staff_shifts_status_check',
      sql`${t.status} IN ('draft', 'published', 'completed', 'canceled')`
    )
  ]
).enableRLS();

export const staffLeaveRequests = pgTable(
  'staff_leave_requests',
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
    leaveType: text('leave_type').$type<LeaveType>().notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    reason: text('reason').notNull(),
    status: text('status').$type<LeaveRequestStatus>().notNull().default('pending'),
    reviewedByUserId: text('reviewed_by_user_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_leave_requests_branch_idx').on(t.merchantId, t.branchId, t.status, t.startDate),
    index('staff_leave_requests_member_idx').on(t.merchantId, t.membershipId, t.startDate),
    check(
      'staff_leave_requests_type_check',
      sql`${t.leaveType} IN ('annual', 'sick', 'unpaid', 'emergency', 'other')`
    ),
    check(
      'staff_leave_requests_status_check',
      sql`${t.status} IN ('pending', 'approved', 'rejected', 'canceled')`
    )
  ]
).enableRLS();

export const staffShiftSwapRequests = pgTable(
  'staff_shift_swap_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    shiftId: uuid('shift_id')
      .notNull()
      .references(() => staffShifts.id, { onDelete: 'cascade' }),
    requesterMembershipId: uuid('requester_membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    targetMembershipId: uuid('target_membership_id').references(() => merchantMemberships.id, {
      onDelete: 'set null'
    }),
    reason: text('reason').notNull(),
    status: text('status')
      .$type<ShiftSwapStatus>()
      .notNull()
      .default('pending_manager_approval'),
    reviewedByUserId: text('reviewed_by_user_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_shift_swaps_branch_idx').on(t.merchantId, t.branchId, t.status, t.createdAt),
    check(
      'staff_shift_swaps_status_check',
      sql`${t.status} IN ('pending_manager_approval', 'approved', 'rejected', 'canceled')`
    )
  ]
).enableRLS();

export const staffKioskTerminals = pgTable(
  'staff_kiosk_terminals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    terminalCode: text('terminal_code').notNull(),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_kiosk_terminals_branch_code_uq').on(t.branchId, t.terminalCode),
    uniqueIndex('staff_kiosk_terminals_token_hash_uq').on(t.merchantId, t.tokenHash)
  ]
).enableRLS();

export const staffKioskCredentials = pgTable(
  'staff_kiosk_credentials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    pinHash: text('pin_hash'),
    qrTokenHash: text('qr_token_hash'),
    staffShortCode: text('staff_short_code'),
    failedPinAttempts: integer('failed_pin_attempts').notNull().default(0),
    lockedUntilAt: timestamp('locked_until_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    updatedByUserId: text('updated_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_kiosk_creds_merchant_member_uq').on(t.merchantId, t.membershipId),
    uniqueIndex('staff_kiosk_creds_qr_hash_uq')
      .on(t.merchantId, t.qrTokenHash)
      .where(sql`${t.qrTokenHash} IS NOT NULL`),
    uniqueIndex('staff_kiosk_creds_short_code_uq')
      .on(t.merchantId, t.staffShortCode)
      .where(sql`${t.staffShortCode} IS NOT NULL`)
  ]
).enableRLS();

export const staffTimeEntries = pgTable(
  'staff_time_entries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    shiftId: uuid('shift_id').references(() => staffShifts.id, { onDelete: 'set null' }),
    linkedRegisterSessionId: uuid('linked_register_session_id').references(
      () => posRegisterSessions.id,
      { onDelete: 'set null' }
    ),
    localShiftDate: text('local_shift_date').notNull(),
    endLocalShiftDate: text('end_local_shift_date'),
    isOvernight: boolean('is_overnight').notNull().default(false),
    status: text('status').$type<TimeEntryStatus>().notNull().default('clocked_in'),
    clockInAt: timestamp('clock_in_at', { withTimezone: true }).notNull(),
    clockOutAt: timestamp('clock_out_at', { withTimezone: true }),
    activeBreakStartedAt: timestamp('active_break_started_at', { withTimezone: true }),
    breakMinutes: integer('break_minutes').notNull().default(0),
    paidBreakMinutes: integer('paid_break_minutes').notNull().default(0),
    unpaidBreakMinutes: integer('unpaid_break_minutes').notNull().default(0),
    totalWorkedMinutes: integer('total_worked_minutes').notNull().default(0),
    regularMinutes: integer('regular_minutes').notNull().default(0),
    overtimeMinutes: integer('overtime_minutes').notNull().default(0),
    lateMinutes: integer('late_minutes').notNull().default(0),
    missedClockOutFlag: boolean('missed_clock_out_flag').notNull().default(false),
    correctionCount: integer('correction_count').notNull().default(0),
    assignedTimesheetId: uuid('assigned_timesheet_id').references(
      (): AnyPgColumn => staffTimesheets.id,
      { onDelete: 'set null' }
    ),
    legacyOverlapFlagged: boolean('legacy_overlap_flagged').notNull().default(false),
    legacyOverlapNote: text('legacy_overlap_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_time_entries_branch_date_idx').on(
      t.merchantId,
      t.branchId,
      t.localShiftDate,
      t.clockInAt
    ),
    index('staff_time_entries_member_date_idx').on(t.merchantId, t.membershipId, t.localShiftDate),
    index('staff_time_entries_timesheet_idx').on(t.assignedTimesheetId),
    uniqueIndex('staff_time_entries_one_active_per_member_uq')
      .on(t.merchantId, t.membershipId)
      .where(sql`${t.status} IN ('clocked_in', 'on_break')`),
    check(
      'staff_time_entries_status_check',
      sql`${t.status} IN ('clocked_in', 'on_break', 'clocked_out', 'missed_clock_out', 'corrected')`
    )
  ]
).enableRLS();

export const staffTimePunches = pgTable(
  'staff_time_punches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    timeEntryId: uuid('time_entry_id')
      .notNull()
      .references(() => staffTimeEntries.id, { onDelete: 'cascade' }),
    punchType: text('punch_type').$type<TimePunchType>().notNull(),
    punchSource: text('punch_source').$type<TimePunchSource>().notNull(),
    kioskTerminalId: uuid('kiosk_terminal_id').references(() => staffKioskTerminals.id, {
      onDelete: 'set null'
    }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    isImmutableOriginal: boolean('is_immutable_original').notNull().default(true),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_time_punches_merchant_idem_uq').on(t.merchantId, t.idempotencyKey),
    index('staff_time_punches_entry_idx').on(t.timeEntryId, t.recordedAt),
    check(
      'staff_time_punches_type_check',
      sql`${t.punchType} IN ('clock_in', 'break_start', 'break_end', 'clock_out')`
    ),
    check(
      'staff_time_punches_source_check',
      sql`${t.punchSource} IN ('staff_portal', 'branch_kiosk_pin', 'branch_kiosk_qr')`
    )
  ]
).enableRLS();

export const staffTimeEntryCorrections = pgTable(
  'staff_time_entry_corrections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    timeEntryId: uuid('time_entry_id')
      .notNull()
      .references(() => staffTimeEntries.id, { onDelete: 'cascade' }),
    correctedByUserId: text('corrected_by_user_id').notNull(),
    correctedByName: text('corrected_by_name'),
    reason: text('reason').notNull(),
    previousStateJson: jsonb('previous_state_json').$type<Record<string, unknown>>().notNull(),
    newStateJson: jsonb('new_state_json').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('staff_time_corrections_entry_idx').on(t.timeEntryId, t.createdAt)]
).enableRLS();

export const staffTimesheets = pgTable(
  'staff_timesheets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    status: text('status').$type<TimesheetStatus>().notNull().default('draft'),
    regularMinutes: integer('regular_minutes').notNull().default(0),
    overtimeMinutes: integer('overtime_minutes').notNull().default(0),
    paidBreakMinutes: integer('paid_break_minutes').notNull().default(0),
    unpaidBreakMinutes: integer('unpaid_break_minutes').notNull().default(0),
    lateMinutes: integer('late_minutes').notNull().default(0),
    shiftCount: integer('shift_count').notNull().default(0),
    missedPunchCount: integer('missed_punch_count').notNull().default(0),
    correctionCount: integer('correction_count').notNull().default(0),
    linkedRegisterSessionsCount: integer('linked_register_sessions_count').notNull().default(0),
    registerDiscrepancyCount: integer('register_discrepancy_count').notNull().default(0),
    approvedTipCents: integer('approved_tip_cents').notNull().default(0),
    revisionNumber: integer('revision_number').notNull().default(1),
    exportCount: integer('export_count').notNull().default(0),
    lastExportBatchId: uuid('last_export_batch_id'),
    overlapReviewStatus: text('overlap_review_status')
      .$type<TimesheetOverlapReviewStatus>()
      .notNull()
      .default('clean'),
    overlapReviewNote: text('overlap_review_note'),
    approvedByUserId: text('approved_by_user_id'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    exportedAt: timestamp('exported_at', { withTimezone: true }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_timesheets_period_member_uq').on(
      t.merchantId,
      t.branchId,
      t.membershipId,
      t.periodStart,
      t.periodEnd
    ),
    index('staff_timesheets_branch_period_idx').on(t.merchantId, t.branchId, t.periodStart),
    check(
      'staff_timesheets_status_check',
      sql`${t.status} IN ('draft', 'approved', 'exported', 'needs_reapproval')`
    ),
    check(
      'staff_timesheets_overlap_review_status_check',
      sql`${t.overlapReviewStatus} IN ('clean', 'ambiguous_overlap_review_required', 'resolved')`
    )
  ]
).enableRLS();

export const staffTimesheetExports = pgTable(
  'staff_timesheet_exports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    periodStart: text('period_start'),
    periodEnd: text('period_end'),
    format: text('format').$type<'csv' | 'json'>().notNull(),
    includeUnapproved: boolean('include_unapproved').notNull().default(false),
    exportFingerprint: text('export_fingerprint').notNull(),
    batchComposition: text('batch_composition')
      .$type<TimesheetExportBatchComposition>()
      .notNull()
      .default('initial'),
    initialExportCount: integer('initial_export_count').notNull().default(0),
    repeatExportCount: integer('repeat_export_count').notNull().default(0),
    previewCount: integer('preview_count').notNull().default(0),
    isRepeatExport: boolean('is_repeat_export').notNull().default(false),
    priorExportId: uuid('prior_export_id'),
    timesheetCount: integer('timesheet_count').notNull().default(0),
    exportedByUserId: text('exported_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_timesheet_exports_fp_idx').on(t.merchantId, t.exportFingerprint, t.createdAt),
    index('staff_timesheet_exports_period_idx').on(
      t.merchantId,
      t.branchId,
      t.periodStart,
      t.periodEnd,
      t.createdAt
    ),
    check('staff_timesheet_exports_format_check', sql`${t.format} IN ('csv', 'json')`),
    check(
      'staff_timesheet_exports_composition_check',
      sql`${t.batchComposition} IN ('initial', 'repeat', 'mixed', 'preview')`
    )
  ]
).enableRLS();

export const staffTimesheetExportItems = pgTable(
  'staff_timesheet_export_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    exportId: uuid('export_id')
      .notNull()
      .references(() => staffTimesheetExports.id, { onDelete: 'cascade' }),
    timesheetId: uuid('timesheet_id')
      .notNull()
      .references(() => staffTimesheets.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    revisionNumber: integer('revision_number').notNull(),
    statusSnapshot: text('status_snapshot').notNull(),
    exportKind: text('export_kind')
      .$type<TimesheetExportItemKind>()
      .notNull()
      .default('payout_initial'),
    isRepeatExport: boolean('is_repeat_export').notNull().default(false),
    priorExportId: uuid('prior_export_id'),
    replacesRevisionNumber: integer('replaces_revision_number'),
    replacedExportId: uuid('replaced_export_id'),
    regularMinutes: integer('regular_minutes').notNull().default(0),
    overtimeMinutes: integer('overtime_minutes').notNull().default(0),
    approvedTipCents: integer('approved_tip_cents').notNull().default(0),
    snapshotJson: jsonb('snapshot_json').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_timesheet_export_items_export_ts_uq').on(t.exportId, t.timesheetId),
    uniqueIndex('staff_timesheet_export_items_payout_initial_uq')
      .on(t.timesheetId, t.revisionNumber)
      .where(sql`${t.exportKind} = 'payout_initial'`),
    index('staff_timesheet_export_items_ts_rev_idx').on(t.timesheetId, t.revisionNumber),
    check(
      'staff_timesheet_export_items_kind_check',
      sql`${t.exportKind} IN ('payout_initial', 'payout_repeat', 'preview_draft')`
    )
  ]
).enableRLS();

export const tipPools = pgTable(
  'tip_pools',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    allocationMethod: text('allocation_method')
      .$type<TipAllocationMethod>()
      .notNull()
      .default('hours_worked'),
    status: text('status').$type<TipPoolStatus>().notNull().default('draft'),
    grossVerifiedTipCents: integer('gross_verified_tip_cents').notNull().default(0),
    excludedSandboxTipCents: integer('excluded_sandbox_tip_cents').notNull().default(0),
    excludedServiceChargeCents: integer('excluded_service_charge_cents').notNull().default(0),
    netDistributableTipCents: integer('net_distributable_tip_cents').notNull().default(0),
    sourceOrderCount: integer('source_order_count').notNull().default(0),
    payoutStatus: text('payout_status')
      .$type<'external_payroll_export_only'>()
      .notNull()
      .default('external_payroll_export_only'),
    note: text('note'),
    createdByUserId: text('created_by_user_id'),
    approvedByUserId: text('approved_by_user_id'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('tip_pools_branch_period_idx').on(t.merchantId, t.branchId, t.periodStart),
    check(
      'tip_pools_method_check',
      sql`${t.allocationMethod} IN ('hours_worked', 'equal_split', 'individual')`
    ),
    check('tip_pools_status_check', sql`${t.status} IN ('draft', 'approved', 'voided')`),
    check('tip_pools_payout_status_check', sql`${t.payoutStatus} = 'external_payroll_export_only'`)
  ]
).enableRLS();

export const tipPoolSourceOrders = pgTable(
  'tip_pool_source_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => tipPools.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderNumber: text('order_number').notNull(),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    paymentMethod: text('payment_method').notNull(),
    tipCents: integer('tip_cents').notNull().default(0),
    serviceChargeCentsExcluded: integer('service_charge_cents_excluded').notNull().default(0),
    totalCents: integer('total_cents').notNull().default(0),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('tip_pool_source_orders_active_order_uq')
      .on(t.merchantId, t.orderId)
      .where(sql`${t.isActive} = true`),
    index('tip_pool_source_orders_pool_idx').on(t.poolId)
  ]
).enableRLS();

export const tipPoolAllocations = pgTable(
  'tip_pool_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => tipPools.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    staffNameSnapshot: text('staff_name_snapshot').notNull(),
    roleKeySnapshot: text('role_key_snapshot').notNull(),
    eligibleWorkedMinutes: integer('eligible_worked_minutes').notNull().default(0),
    shareBps: integer('share_bps').notNull().default(0),
    baseAllocatedCents: integer('base_allocated_cents').notNull().default(0),
    adjustmentCents: integer('adjustment_cents').notNull().default(0),
    finalAllocatedCents: integer('final_allocated_cents').notNull().default(0),
    assignedTimesheetId: uuid('assigned_timesheet_id').references(() => staffTimesheets.id, {
      onDelete: 'set null'
    }),
    overlapReviewFlagged: boolean('overlap_review_flagged').notNull().default(false),
    overlapReviewNote: text('overlap_review_note')
  },
  (t) => [
    uniqueIndex('tip_pool_allocations_pool_member_uq').on(t.poolId, t.membershipId),
    index('tip_pool_allocations_member_idx').on(t.merchantId, t.membershipId),
    index('tip_pool_allocations_timesheet_idx').on(t.assignedTimesheetId)
  ]
).enableRLS();

export const tipAdjustments = pgTable(
  'tip_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    poolId: uuid('pool_id')
      .notNull()
      .references(() => tipPools.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    staffNameSnapshot: text('staff_name_snapshot').notNull(),
    deltaCents: integer('delta_cents').notNull(),
    reason: text('reason').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('tip_adjustments_pool_idx').on(t.poolId, t.createdAt)]
).enableRLS();

export const trainingModules = pgTable(
  'training_modules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    title: text('title').notNull(),
    titleKh: text('title_kh'),
    category: text('category').$type<TrainingCategory>().notNull(),
    description: text('description').notNull().default(''),
    descriptionKh: text('description_kh'),
    isMandatory: boolean('is_mandatory').notNull().default(false),
    validityDays: integer('validity_days'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('training_modules_merchant_code_uq').on(t.merchantId, t.code)]
).enableRLS();

export const staffTrainingAssignments = pgTable(
  'staff_training_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    moduleId: uuid('module_id')
      .notNull()
      .references(() => trainingModules.id, { onDelete: 'restrict' }),
    status: text('status').$type<TrainingAssignmentStatus>().notNull().default('assigned'),
    assignedByUserId: text('assigned_by_user_id'),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    certifiedAt: timestamp('certified_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    verifiedByUserId: text('verified_by_user_id'),
    note: text('note'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_training_assignments_member_idx').on(t.merchantId, t.membershipId, t.status),
    index('staff_training_assignments_expiry_idx').on(t.merchantId, t.expiresAt),
    check(
      'staff_training_assignments_status_check',
      sql`${t.status} IN ('assigned', 'in_progress', 'completed', 'expired', 'waived')`
    )
  ]
).enableRLS();

export const staffSkills = pgTable(
  'staff_skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    skillCode: text('skill_code').notNull(),
    skillName: text('skill_name').notNull(),
    proficiency: text('proficiency').$type<SkillProficiencyLevel>().notNull().default('trainee'),
    certifiedAt: timestamp('certified_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    assessedByUserId: text('assessed_by_user_id'),
    note: text('note'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_skills_merchant_member_code_uq').on(
      t.merchantId,
      t.membershipId,
      t.skillCode
    ),
    check(
      'staff_skills_proficiency_check',
      sql`${t.proficiency} IN ('trainee', 'competent', 'proficient', 'trainer_certified')`
    )
  ]
).enableRLS();

export const staffGoals = pgTable(
  'staff_goals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    targetDate: text('target_date'),
    status: text('status').$type<StaffGoalStatus>().notNull().default('active'),
    progressNotes: text('progress_notes'),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_goals_member_idx').on(t.merchantId, t.membershipId, t.status),
    check('staff_goals_status_check', sql`${t.status} IN ('active', 'achieved', 'archived')`)
  ]
).enableRLS();

export const staffPerformanceReviews = pgTable(
  'staff_performance_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    reviewType: text('review_type').$type<PerformanceReviewType>().notNull(),
    visibility: text('visibility')
      .$type<PerformanceReviewVisibility>()
      .notNull()
      .default('manager_only_confidential'),
    periodStart: text('period_start'),
    periodEnd: text('period_end'),
    summary: text('summary').notNull(),
    strengths: text('strengths'),
    coachingNotes: text('coaching_notes'),
    operationalContextJson: jsonb('operational_context_json')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    authorUserId: text('author_user_id').notNull(),
    acknowledgedByStaffAt: timestamp('acknowledged_by_staff_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('staff_performance_reviews_member_idx').on(t.merchantId, t.membershipId, t.createdAt),
    check(
      'staff_perf_reviews_vis_check',
      sql`${t.visibility} IN ('shared_with_staff', 'manager_only_confidential')`
    )
  ]
).enableRLS();

export const checklistTemplates = pgTable(
  'checklist_templates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'set null' }),
    code: text('code').notNull(),
    title: text('title').notNull(),
    titleKh: text('title_kh'),
    checklistType: text('checklist_type').$type<ChecklistType>().notNull(),
    recurrenceRule: text('recurrence_rule')
      .$type<ChecklistRecurrenceRule>()
      .notNull()
      .default('daily_open'),
    dueTimeLocal: text('due_time_local').notNull().default('07:30'),
    requiresAcknowledgment: boolean('requires_acknowledgment').notNull().default(true),
    requiresManagerReview: boolean('requires_manager_review').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('checklist_templates_merchant_code_uq').on(t.merchantId, t.code)]
).enableRLS();

export const checklistTemplateVersions = pgTable(
  'checklist_template_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => checklistTemplates.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    sopBodyEn: text('sop_body_en').notNull(),
    sopBodyKh: text('sop_body_kh'),
    itemsJson: jsonb('items_json').$type<ChecklistTemplateItemDef[]>().notNull().default([]),
    publishedByUserId: text('published_by_user_id'),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [uniqueIndex('checklist_template_versions_tpl_ver_uq').on(t.templateId, t.versionNumber)]
).enableRLS();

export const checklistRuns = pgTable(
  'checklist_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => checklistTemplates.id, { onDelete: 'restrict' }),
    templateVersionId: uuid('template_version_id')
      .notNull()
      .references(() => checklistTemplateVersions.id, { onDelete: 'restrict' }),
    templateVersionNumber: integer('template_version_number').notNull(),
    sopBodyEnSnapshot: text('sop_body_en_snapshot').notNull(),
    sopBodyKhSnapshot: text('sop_body_kh_snapshot'),
    shiftId: uuid('shift_id').references(() => staffShifts.id, { onDelete: 'set null' }),
    assignedMembershipId: uuid('assigned_membership_id').references(() => merchantMemberships.id, {
      onDelete: 'set null'
    }),
    localRunDate: text('local_run_date').notNull(),
    recurrenceSlotKey: text('recurrence_slot_key'),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    status: text('status').$type<ChecklistRunStatus>().notNull().default('pending'),
    acknowledgedByUserId: text('acknowledged_by_user_id'),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    completedByUserId: text('completed_by_user_id'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    reviewedByUserId: text('reviewed_by_user_id'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewNote: text('review_note'),
    reopenCount: integer('reopen_count').notNull().default(0),
    lastReopenedByUserId: text('last_reopened_by_user_id'),
    lastReopenedAt: timestamp('last_reopened_at', { withTimezone: true }),
    lastReopenReason: text('last_reopen_reason'),
    missedAlertSentAt: timestamp('missed_alert_sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('checklist_runs_branch_date_idx').on(t.merchantId, t.branchId, t.localRunDate, t.status),
    uniqueIndex('checklist_runs_recurring_slot_uq')
      .on(t.merchantId, t.branchId, t.templateId, t.localRunDate, t.recurrenceSlotKey)
      .where(sql`${t.recurrenceSlotKey} IS NOT NULL`),
    check(
      'checklist_runs_status_check',
      sql`${t.status} IN ('pending', 'acknowledged', 'in_progress', 'completed', 'missed', 'reviewed_approved', 'reviewed_flagged')`
    )
  ]
).enableRLS();

export const checklistRunReviews = pgTable(
  'checklist_run_reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => checklistRuns.id, { onDelete: 'cascade' }),
    reviewAction: text('review_action').$type<ChecklistReviewAction>().notNull(),
    previousStatus: text('previous_status').notNull(),
    nextStatus: text('next_status').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('checklist_run_reviews_run_idx').on(t.runId, t.createdAt),
    check(
      'checklist_run_reviews_action_check',
      sql`${t.reviewAction} IN ('approve', 'flag', 'reopen')`
    )
  ]
).enableRLS();

export const staffOperationalAlerts = pgTable(
  'staff_operational_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    alertType: text('alert_type').$type<StaffOperationalAlertType>().notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id').notNull(),
    recipientMembershipId: uuid('recipient_membership_id')
      .notNull()
      .references(() => merchantMemberships.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    message: text('message').notNull(),
    messageKh: text('message_kh'),
    dedupeKey: text('dedupe_key').notNull(),
    notificationDeliveryId: uuid('notification_delivery_id').references(
      () => notificationDeliveries.id,
      { onDelete: 'set null' }
    ),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_operational_alerts_dedupe_uq').on(t.merchantId, t.dedupeKey),
    index('staff_operational_alerts_recipient_idx').on(
      t.merchantId,
      t.recipientMembershipId,
      t.readAt,
      t.createdAt
    ),
    check(
      'staff_operational_alerts_type_check',
      sql`${t.alertType} IN ('checklist_missed', 'leave_overlap', 'payroll_overlap', 'maintenance')`
    )
  ]
).enableRLS();

export const staffPrivateMediaFiles = pgTable(
  'staff_private_media_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => mediaAssets.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => pickupLocations.id, { onDelete: 'cascade' }),
    branchOwnershipStatus: text('branch_ownership_status')
      .$type<PrivateMediaBranchOwnershipStatus>()
      .notNull()
      .default('verified'),
    candidateBranchIdsJson: jsonb('candidate_branch_ids_json')
      .$type<string[]>()
      .notNull()
      .default([]),
    storageMode: text('storage_mode')
      .$type<PrivateMediaStorageMode>()
      .notNull()
      .default('db_private'),
    migrationStep: text('migration_step')
      .$type<PrivateMediaMigrationStep>()
      .notNull()
      .default('complete'),
    migrationError: text('migration_error'),
    lastMigrationAttemptAt: timestamp('last_migration_attempt_at', { withTimezone: true }),
    privateVerifiedAt: timestamp('private_verified_at', { withTimezone: true }),
    revocationVerifiedAt: timestamp('revocation_verified_at', { withTimezone: true }),
    privateBucket: text('private_bucket'),
    privateObjectKey: text('private_object_key'),
    sharedReferencesJson: jsonb('shared_references_json')
      .$type<Array<{ sourceType: string; sourceId: string; field: string; label: string }>>()
      .notNull()
      .default([]),
    mimeType: text('mime_type').notNull().default('image/webp'),
    byteSize: integer('byte_size').notNull().default(0),
    contentBase64: text('content_base64'),
    legacyPublicUrl: text('legacy_public_url'),
    publicAccessRevoked: boolean('public_access_revoked').notNull().default(true),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    migratedAt: timestamp('migrated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('staff_private_media_files_asset_uq').on(t.assetId),
    index('staff_private_media_files_branch_idx').on(t.merchantId, t.branchId, t.createdAt),
    check(
      'staff_private_media_files_mode_check',
      sql`${t.storageMode} IN ('db_private', 'supabase_private', 'legacy_public_revoked')`
    ),
    check(
      'staff_private_media_branch_ownership_check',
      sql`${t.branchOwnershipStatus} IN ('verified', 'missing_branch', 'ambiguous_branch')`
    ),
    check(
      'staff_private_media_migration_step_check',
      sql`${t.migrationStep} IN ('pending', 'copied_to_private', 'verified_private_read', 'reference_updated', 'public_revocation_verified', 'shared_reference_review_required', 'complete', 'failed', 'branch_review_required')`
    )
  ]
).enableRLS();

export const checklistRunItems = pgTable(
  'checklist_run_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => checklistRuns.id, { onDelete: 'cascade' }),
    itemKey: text('item_key').notNull(),
    labelSnapshot: text('label_snapshot').notNull(),
    labelKhSnapshot: text('label_kh_snapshot'),
    requiresEvidence: boolean('requires_evidence').notNull().default(false),
    isCompleted: boolean('is_completed').notNull().default(false),
    completedByUserId: text('completed_by_user_id'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    evidenceMediaAssetId: uuid('evidence_media_asset_id').references(() => mediaAssets.id, {
      onDelete: 'set null'
    }),
    evidenceUrl: text('evidence_url'),
    note: text('note'),
    sortOrder: integer('sort_order').notNull().default(0)
  },
  (t) => [uniqueIndex('checklist_run_items_run_key_uq').on(t.runId, t.itemKey)]
).enableRLS();

export const equipmentMaintenanceSchedules = pgTable(
  'equipment_maintenance_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    equipmentCode: text('equipment_code').notNull(),
    equipmentName: text('equipment_name').notNull(),
    taskType: text('task_type').$type<MaintenanceTaskType>().notNull(),
    title: text('title').notNull(),
    intervalDays: integer('interval_days').notNull().default(7),
    lastCompletedAt: timestamp('last_completed_at', { withTimezone: true }),
    nextDueAt: timestamp('next_due_at', { withTimezone: true }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    instructions: text('instructions'),
    createdByUserId: text('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('equipment_pm_schedules_branch_idx').on(
      t.merchantId,
      t.branchId,
      t.equipmentCode,
      t.nextDueAt
    )
  ]
).enableRLS();

export const equipmentRepairTickets = pgTable(
  'equipment_repair_tickets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    ticketNumber: text('ticket_number').notNull(),
    equipmentCode: text('equipment_code').notNull(),
    equipmentName: text('equipment_name').notNull(),
    priority: text('priority').$type<RepairTicketPriority>().notNull().default('high'),
    status: text('status').$type<RepairTicketStatus>().notNull().default('open'),
    takesEquipmentOutOfService: boolean('takes_equipment_out_of_service').notNull().default(true),
    issueSummary: text('issue_summary').notNull(),
    technicianName: text('technician_name'),
    technicianNotes: text('technician_notes'),
    partsCostCents: integer('parts_cost_cents').notNull().default(0),
    laborCostCents: integer('labor_cost_cents').notNull().default(0),
    totalServiceCostCents: integer('total_service_cost_cents').notNull().default(0),
    currency: char('currency', { length: 3 }).notNull().default('USD'),
    reportedByUserId: text('reported_by_user_id'),
    closedByUserId: text('closed_by_user_id'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    resolutionSummary: text('resolution_summary'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    uniqueIndex('equipment_repair_tickets_merchant_num_uq').on(t.merchantId, t.ticketNumber),
    index('equipment_repair_tickets_branch_eq_idx').on(
      t.merchantId,
      t.branchId,
      t.equipmentCode,
      t.status
    ),
    check(
      'equipment_repair_tickets_status_check',
      sql`${t.status} IN ('open', 'in_progress', 'awaiting_parts', 'resolved', 'closed')`
    )
  ]
).enableRLS();

export const equipmentInspectionLogs = pgTable(
  'equipment_inspection_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    merchantId: uuid('merchant_id')
      .notNull()
      .default(KAMPOT_MERCHANT_ID)
      .references(() => merchants.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => pickupLocations.id, { onDelete: 'cascade' }),
    equipmentCode: text('equipment_code').notNull(),
    equipmentName: text('equipment_name').notNull(),
    scheduleId: uuid('schedule_id').references(() => equipmentMaintenanceSchedules.id, {
      onDelete: 'set null'
    }),
    ticketId: uuid('ticket_id').references(() => equipmentRepairTickets.id, {
      onDelete: 'set null'
    }),
    outcome: text('outcome').$type<InspectionOutcome>().notNull(),
    checklistSummary: text('checklist_summary').notNull(),
    technicianNotes: text('technician_notes'),
    serviceCostCents: integer('service_cost_cents').notNull().default(0),
    inspectedByUserId: text('inspected_by_user_id'),
    inspectedAt: timestamp('inspected_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [
    index('equipment_inspection_logs_branch_idx').on(
      t.merchantId,
      t.branchId,
      t.equipmentCode,
      t.inspectedAt
    ),
    check(
      'equipment_inspection_outcome_check',
      sql`${t.outcome} IN ('pass', 'conditional_pass', 'fail_out_of_service')`
    )
  ]
).enableRLS();
