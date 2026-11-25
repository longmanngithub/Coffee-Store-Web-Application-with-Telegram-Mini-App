import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  allocateIntegerCents,
  approveTimesheetSchema,
  createTipAdjustmentSchema,
  createTipPoolSchema,
  generateTimesheetsSchema,
  resolveTimesheetOverlapSchema,
  toBranchLocalDate,
  type PayrollDisputedAttendanceEntryDto,
  type PayrollDisputedTipAllocationDto,
  type PayrollEligibleTimesheetPeriodDto,
  type StaffTimesheetDto,
  type StaffTimesheetExportBatchDto,
  type StaffTimesheetExportItemDto,
  type StaffTimesheetExportRowDto,
  type TipAdjustmentDto,
  type TipPoolAllocationDto,
  type TipPoolDto,
  type TipReconciliationPreviewDto,
  type TipSourceOrderSummaryDto,
  type TimesheetExportBatchComposition,
  type TimesheetExportItemKind,
  type TimesheetExportRowStatus
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { merchantMemberships, merchantRoles } from '../../db/platformTenancySchema.js';
import { orderRefunds, posRegisterSessions } from '../../db/operationsPosSchema.js';
import {
  staffTimeEntries,
  staffTimesheetExportItems,
  staffTimesheetExports,
  staffTimesheets,
  tipAdjustments,
  tipPoolAllocations,
  tipPoolSourceOrders,
  tipPools
} from '../../db/staffOpsSchema.js';
import { orders, payments } from '../../db/schema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import type { DbOrTx } from '../orders/queries.js';
import {
  assertStaffAuthorizedForBranch,
  assertStagingStaffOpsAllowed,
  canActorAccessBranchOrThrow,
  getOrCreateStaffOpsPolicy,
  listScopedRosterMembers,
  loadBranchNameMap
} from './helpers.js';

const PAYROLL_EXPORT_DISCLAIMER =
  'Kampot Coffee external payroll export (staging operational rules pending approval). No statutory wage calculations, tax withholdings, or automated payouts are performed here.';

const TIP_PAYOUT_NOTICE =
  'Tips are calculated exclusively from staff-verified real orders (excluding Stripe Sandbox and service charges). Payouts occur externally via approved payroll.';

function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function isPgUniqueViolation(err: unknown): boolean {
  const code =
    (err as { code?: string; cause?: { code?: string } } | null)?.code ??
    (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === '23505';
}

async function mapTimesheetDtos(
  db: DbOrTx,
  merchantId: string,
  rows: Array<typeof staffTimesheets.$inferSelect>
): Promise<StaffTimesheetDto[]> {
  if (rows.length === 0) return [];
  const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));
  const [branchMap, memberRows] = await Promise.all([
    loadBranchNameMap(db as AppDb, merchantId),
    db
      .select({
        id: merchantMemberships.id,
        displayName: merchantMemberships.displayName,
        roleKey: merchantRoles.roleKey
      })
      .from(merchantMemberships)
      .leftJoin(merchantRoles, eq(merchantRoles.id, merchantMemberships.roleId))
      .where(inArray(merchantMemberships.id, memberIds))
  ]);
  const memberMap = new Map(memberRows.map((m) => [m.id, m]));

  return rows.map((r) => {
    const member = memberMap.get(r.membershipId);
    return {
      id: r.id,
      merchantId: r.merchantId,
      branchId: r.branchId,
      branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
      membershipId: r.membershipId,
      staffName: member?.displayName ?? 'Staff Member',
      roleKey: member?.roleKey ?? 'barista',
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      status: r.status,
      regularMinutes: r.regularMinutes,
      overtimeMinutes: r.overtimeMinutes,
      paidBreakMinutes: r.paidBreakMinutes,
      unpaidBreakMinutes: r.unpaidBreakMinutes,
      lateMinutes: r.lateMinutes,
      shiftCount: r.shiftCount,
      missedPunchCount: r.missedPunchCount,
      correctionCount: r.correctionCount,
      linkedRegisterSessionsCount: r.linkedRegisterSessionsCount,
      registerDiscrepancyCount: r.registerDiscrepancyCount,
      approvedTipCents: r.approvedTipCents,
      revisionNumber: r.revisionNumber,
      exportCount: r.exportCount,
      lastExportBatchId: r.lastExportBatchId ?? null,
      overlapReviewStatus: r.overlapReviewStatus,
      overlapReviewNote: r.overlapReviewNote ?? null,
      approvedByUserId: r.approvedByUserId,
      approvedAt: r.approvedAt?.toISOString() ?? null,
      exportedAt: r.exportedAt?.toISOString() ?? null,
      note: r.note,
      payrollDisclaimer: PAYROLL_EXPORT_DISCLAIMER,
      updatedAt: r.updatedAt.toISOString()
    };
  });
}

function toRowExportStatus(kind: TimesheetExportItemKind): TimesheetExportRowStatus {
  if (kind === 'payout_repeat') return 'REPEAT_DOWNLOAD';
  if (kind === 'preview_draft') return 'PREVIEW_DRAFT';
  return 'INITIAL_EXPORT';
}

function isExplicitlyExcludedByResolution(note: string | null | undefined): boolean {
  return typeof note === 'string' && note.startsWith('Resolved (');
}

function mapExportItemDto(
  row: typeof staffTimesheetExportItems.$inferSelect,
  staffName?: string
): StaffTimesheetExportItemDto {
  return {
    id: row.id,
    timesheetId: row.timesheetId,
    membershipId: row.membershipId,
    ...(staffName ? { staffName } : {}),
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    revisionNumber: row.revisionNumber,
    statusSnapshot: row.statusSnapshot,
    exportKind: row.exportKind,
    rowExportStatus: toRowExportStatus(row.exportKind),
    isRepeatExport: row.isRepeatExport,
    priorExportId: row.priorExportId ?? null,
    replacesRevisionNumber: row.replacesRevisionNumber ?? null,
    replacedExportId: row.replacedExportId ?? null,
    regularMinutes: row.regularMinutes,
    overtimeMinutes: row.overtimeMinutes,
    approvedTipCents: row.approvedTipCents,
    createdAt: row.createdAt.toISOString()
  };
}

function mapExportBatchDto(
  row: typeof staffTimesheetExports.$inferSelect,
  items?: StaffTimesheetExportItemDto[]
): StaffTimesheetExportBatchDto {
  return {
    id: row.id,
    branchId: row.branchId,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    format: row.format,
    includeUnapproved: row.includeUnapproved,
    exportFingerprint: row.exportFingerprint,
    batchComposition: row.batchComposition,
    initialExportCount: row.initialExportCount,
    repeatExportCount: row.repeatExportCount,
    previewCount: row.previewCount,
    isRepeatExport: row.isRepeatExport,
    priorExportId: row.priorExportId,
    timesheetCount: row.timesheetCount,
    exportedByUserId: row.exportedByUserId,
    ...(items ? { items } : {}),
    createdAt: row.createdAt.toISOString()
  };
}

async function computeBranchTipReconciliation(
  db: DbOrTx,
  merchantId: string,
  branchId: string,
  periodStart: string,
  periodEnd: string,
  branchTimezone: string
): Promise<TipReconciliationPreviewDto> {
  const [branchOrders, activeClaims] = await Promise.all([
    db
      .select()
      .from(orders)
      .where(and(eq(orders.merchantId, merchantId), eq(orders.pickupLocationId, branchId)))
      .orderBy(asc(orders.createdAt)),
    db
      .select({
        orderId: tipPoolSourceOrders.orderId,
        tipCents: tipPoolSourceOrders.tipCents
      })
      .from(tipPoolSourceOrders)
      .where(and(eq(tipPoolSourceOrders.merchantId, merchantId), eq(tipPoolSourceOrders.isActive, true)))
  ]);

  const claimedOrderIds = new Set(activeClaims.map((c) => c.orderId));
  const periodOrders = branchOrders.filter((o) => {
    const refDate = o.verifiedAt ?? o.createdAt;
    const localDate = toBranchLocalDate(refDate, branchTimezone);
    return localDate >= periodStart && localDate <= periodEnd;
  });

  const periodOrderIds = periodOrders.map((o) => o.id);
  const [paymentRows, refundRows] =
    periodOrderIds.length > 0
      ? await Promise.all([
          db
            .select({
              orderId: payments.orderId,
              provider: payments.provider,
              createdAt: payments.createdAt
            })
            .from(payments)
            .where(inArray(payments.orderId, periodOrderIds))
            .orderBy(desc(payments.createdAt)),
          db
            .select({
              orderId: orderRefunds.orderId,
              amountCents: orderRefunds.amountCents,
              status: orderRefunds.status
            })
            .from(orderRefunds)
            .where(inArray(orderRefunds.orderId, periodOrderIds))
        ])
      : [[], []];

  const paymentMethodByOrderId = new Map<string, string>();
  for (const p of paymentRows) {
    if (!paymentMethodByOrderId.has(p.orderId)) {
      paymentMethodByOrderId.set(p.orderId, p.provider);
    }
  }

  const completedRefundCentsByOrderId = new Map<string, number>();
  for (const r of refundRows) {
    if (r.status === 'completed') {
      completedRefundCentsByOrderId.set(
        r.orderId,
        (completedRefundCentsByOrderId.get(r.orderId) ?? 0) + r.amountCents
      );
    }
  }

  let verifiedRealOrderCount = 0;
  let verifiedRealTipCents = 0;
  let serviceChargeCentsExcludedFromTips = 0;
  let excludedSandboxOrderCount = 0;
  let excludedSandboxTipCents = 0;
  let excludedUnverifiedOrderCount = 0;
  let excludedUnverifiedTipCents = 0;
  let excludedRefundedOrderCount = 0;
  let excludedRefundedTipCents = 0;
  let alreadyAllocatedOrderCount = 0;
  let alreadyAllocatedTipCents = 0;
  const eligibleOrders: TipSourceOrderSummaryDto[] = [];

  for (const o of periodOrders) {
    const tip = Math.max(0, o.tipCents);
    const serviceCharge = Math.max(0, o.serviceChargeCents);

    if (o.paymentClassification === 'simulated_sandbox') {
      if (tip > 0) {
        excludedSandboxOrderCount += 1;
        excludedSandboxTipCents += tip;
      }
      continue;
    }

    const completedRefund = completedRefundCentsByOrderId.get(o.id) ?? 0;
    if (
      o.status === 'canceled' ||
      o.verificationStatus === 'rejected' ||
      o.verificationStatus === 'reversed' ||
      (o.totalCents > 0 && completedRefund >= o.totalCents)
    ) {
      if (tip > 0) {
        excludedRefundedOrderCount += 1;
        excludedRefundedTipCents += tip;
      }
      continue;
    }

    if (o.verificationStatus !== 'staff_verified') {
      if (tip > 0) {
        excludedUnverifiedOrderCount += 1;
        excludedUnverifiedTipCents += tip;
      }
      continue;
    }

    // Verified real order: service charge NEVER enters tip pool
    serviceChargeCentsExcludedFromTips += serviceCharge;

    if (tip <= 0) {
      continue;
    }

    if (claimedOrderIds.has(o.id)) {
      alreadyAllocatedOrderCount += 1;
      alreadyAllocatedTipCents += tip;
      continue;
    }

    verifiedRealOrderCount += 1;
    verifiedRealTipCents += tip;
    eligibleOrders.push({
      orderId: o.id,
      orderNumber: o.orderNumber,
      branchId: o.pickupLocationId,
      paymentMethod: paymentMethodByOrderId.get(o.id) ?? 'external_khqr',
      tipCents: tip,
      serviceChargeCentsExcluded: serviceCharge,
      totalCents: o.totalCents,
      verifiedAt: o.verifiedAt?.toISOString() ?? null
    });
  }

  return {
    branchId,
    periodStart,
    periodEnd,
    verifiedRealOrderCount,
    verifiedRealTipCents,
    serviceChargeCentsExcludedFromTips,
    excludedSandboxOrderCount,
    excludedSandboxTipCents,
    excludedUnverifiedOrderCount,
    excludedUnverifiedTipCents,
    excludedRefundedOrderCount,
    excludedRefundedTipCents,
    alreadyAllocatedOrderCount,
    alreadyAllocatedTipCents,
    eligibleOrders
  };
}

async function mapTipPoolDtos(
  db: DbOrTx,
  merchantId: string,
  rows: Array<typeof tipPools.$inferSelect>,
  onlyMembershipId?: string
): Promise<TipPoolDto[]> {
  if (rows.length === 0) return [];
  const poolIds = rows.map((r) => r.id);

  const [branchMap, allocRows, adjRows, sourceRows] = await Promise.all([
    loadBranchNameMap(db as AppDb, merchantId),
    db
      .select()
      .from(tipPoolAllocations)
      .where(
        and(
          inArray(tipPoolAllocations.poolId, poolIds),
          ...(onlyMembershipId ? [eq(tipPoolAllocations.membershipId, onlyMembershipId)] : [])
        )
      )
      .orderBy(asc(tipPoolAllocations.staffNameSnapshot)),
    db
      .select()
      .from(tipAdjustments)
      .where(
        and(
          inArray(tipAdjustments.poolId, poolIds),
          ...(onlyMembershipId ? [eq(tipAdjustments.membershipId, onlyMembershipId)] : [])
        )
      )
      .orderBy(asc(tipAdjustments.createdAt)),
    onlyMembershipId
      ? Promise.resolve([])
      : db
          .select()
          .from(tipPoolSourceOrders)
          .where(inArray(tipPoolSourceOrders.poolId, poolIds))
          .orderBy(asc(tipPoolSourceOrders.orderNumber))
  ]);

  const allocByPool = new Map<string, TipPoolAllocationDto[]>();
  for (const a of allocRows) {
    const list = allocByPool.get(a.poolId) ?? [];
    list.push({
      id: a.id,
      membershipId: a.membershipId,
      staffName: a.staffNameSnapshot,
      roleKey: a.roleKeySnapshot,
      eligibleWorkedMinutes: a.eligibleWorkedMinutes,
      shareBps: a.shareBps,
      baseAllocatedCents: a.baseAllocatedCents,
      adjustmentCents: a.adjustmentCents,
      finalAllocatedCents: a.finalAllocatedCents
    });
    allocByPool.set(a.poolId, list);
  }

  const adjByPool = new Map<string, TipAdjustmentDto[]>();
  for (const adj of adjRows) {
    const list = adjByPool.get(adj.poolId) ?? [];
    list.push({
      id: adj.id,
      membershipId: adj.membershipId,
      staffName: adj.staffNameSnapshot,
      deltaCents: adj.deltaCents,
      reason: adj.reason,
      actorUserId: adj.actorUserId,
      createdAt: adj.createdAt.toISOString()
    });
    adjByPool.set(adj.poolId, list);
  }

  const srcByPool = new Map<string, TipSourceOrderSummaryDto[]>();
  for (const s of sourceRows) {
    const list = srcByPool.get(s.poolId) ?? [];
    list.push({
      orderId: s.orderId,
      orderNumber: s.orderNumber,
      branchId: s.branchId,
      paymentMethod: s.paymentMethod,
      tipCents: s.tipCents,
      serviceChargeCentsExcluded: s.serviceChargeCentsExcluded,
      totalCents: s.totalCents,
      verifiedAt: s.verifiedAt?.toISOString() ?? null
    });
    srcByPool.set(s.poolId, list);
  }

  return rows.map((p) => ({
    id: p.id,
    merchantId: p.merchantId,
    branchId: p.branchId,
    branchName: branchMap.get(p.branchId) ?? 'Kampot Coffee Branch',
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    allocationMethod: p.allocationMethod,
    status: p.status,
    grossVerifiedTipCents: p.grossVerifiedTipCents,
    excludedSandboxTipCents: p.excludedSandboxTipCents,
    excludedServiceChargeCents: p.excludedServiceChargeCents,
    netDistributableTipCents: p.netDistributableTipCents,
    sourceOrderCount: p.sourceOrderCount,
    payoutStatus: p.payoutStatus,
    payoutNotice: TIP_PAYOUT_NOTICE,
    approvedByUserId: p.approvedByUserId,
    approvedAt: p.approvedAt?.toISOString() ?? null,
    allocations: allocByPool.get(p.id) ?? [],
    adjustments: adjByPool.get(p.id) ?? [],
    sourceOrders: srcByPool.get(p.id) ?? [],
    createdAt: p.createdAt.toISOString()
  }));
}

export function registerStaffOpsPayrollAndTipsRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.post('/api/staff/ops/timesheets/generate', async (request, reply) => {
    const body = parseBody(generateTimesheetsSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.payroll.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    if (body.periodEnd < body.periodStart) {
      throw badRequest('INVALID_PERIOD', 'periodEnd must be on or after periodStart.');
    }

    const merchantId = scoped.merchant.merchantId;
    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
    assertStagingStaffOpsAllowed(env, policy);

    const savedIds = await db.transaction(async (tx) => {
      const [
        existingSamePeriodSheets,
        overlappingSheets,
        roster,
        registerRows,
        approvedPoolRows,
        memberRows
      ] = await Promise.all([
        tx
          .select()
          .from(staffTimesheets)
          .where(
            and(
              eq(staffTimesheets.merchantId, merchantId),
              eq(staffTimesheets.branchId, body.branchId),
              eq(staffTimesheets.periodStart, body.periodStart),
              eq(staffTimesheets.periodEnd, body.periodEnd)
            )
          )
          .for('update'),
        tx
          .select()
          .from(staffTimesheets)
          .where(
            and(
              eq(staffTimesheets.merchantId, merchantId),
              eq(staffTimesheets.branchId, body.branchId),
              lte(staffTimesheets.periodStart, body.periodEnd),
              gte(staffTimesheets.periodEnd, body.periodStart)
            )
          )
          .for('update'),
        listScopedRosterMembers(tx as unknown as AppDb, merchantId, body.branchId),
        tx
          .select()
          .from(posRegisterSessions)
          .where(
            and(
              eq(posRegisterSessions.merchantId, merchantId),
              eq(posRegisterSessions.branchId, body.branchId)
            )
          ),
        tx
          .select()
          .from(tipPools)
          .where(
            and(
              eq(tipPools.merchantId, merchantId),
              eq(tipPools.branchId, body.branchId),
              eq(tipPools.status, 'approved'),
              lte(tipPools.periodStart, body.periodEnd),
              gte(tipPools.periodEnd, body.periodStart)
            )
          )
          .for('update'),
        tx
          .select({
            id: merchantMemberships.id,
            authUserId: merchantMemberships.authUserId
          })
          .from(merchantMemberships)
          .where(eq(merchantMemberships.merchantId, merchantId))
      ]);

      const samePeriodIds = existingSamePeriodSheets.map((s) => s.id);
      const entryConditions = [
        eq(staffTimeEntries.merchantId, merchantId),
        eq(staffTimeEntries.branchId, body.branchId)
      ];
      if (samePeriodIds.length > 0) {
        entryConditions.push(
          or(
            and(
              gte(staffTimeEntries.localShiftDate, body.periodStart),
              lte(staffTimeEntries.localShiftDate, body.periodEnd)
            ),
            inArray(staffTimeEntries.assignedTimesheetId, samePeriodIds)
          )!
        );
      } else {
        entryConditions.push(gte(staffTimeEntries.localShiftDate, body.periodStart));
        entryConditions.push(lte(staffTimeEntries.localShiftDate, body.periodEnd));
      }

      const entries = await tx
        .select()
        .from(staffTimeEntries)
        .where(and(...entryConditions))
        .for('update');

      const approvedPoolIds = approvedPoolRows.map((p) => p.id);
      const allocConditions =
        approvedPoolIds.length > 0 && samePeriodIds.length > 0
          ? or(
              inArray(tipPoolAllocations.poolId, approvedPoolIds),
              inArray(tipPoolAllocations.assignedTimesheetId, samePeriodIds)
            )
          : approvedPoolIds.length > 0
            ? inArray(tipPoolAllocations.poolId, approvedPoolIds)
            : samePeriodIds.length > 0
              ? inArray(tipPoolAllocations.assignedTimesheetId, samePeriodIds)
              : undefined;
      const tipAllocRows = allocConditions
        ? await tx.select().from(tipPoolAllocations).where(allocConditions).for('update')
        : [];
      const allReferencedPoolIds = Array.from(new Set(tipAllocRows.map((a) => a.poolId)));
      const allReferencedPools =
        allReferencedPoolIds.length > 0
          ? await tx.select().from(tipPools).where(inArray(tipPools.id, allReferencedPoolIds))
          : [];
      const poolById = new Map(allReferencedPools.map((p) => [p.id, p]));

      const membershipIdByAuthUser = new Map<string, string>();
      for (const m of memberRows) {
        if (m.authUserId) membershipIdByAuthUser.set(m.authUserId, m.id);
      }

      const regStatsByMember = new Map<string, { count: number; discrepancyCount: number }>();
      for (const reg of registerRows) {
        const localDate = toBranchLocalDate(reg.openedAt, policy.branchTimezone);
        if (localDate < body.periodStart || localDate > body.periodEnd) continue;
        const mId = reg.openedByUserId ? membershipIdByAuthUser.get(reg.openedByUserId) : undefined;
        if (!mId) continue;
        const cur = regStatsByMember.get(mId) ?? { count: 0, discrepancyCount: 0 };
        cur.count += 1;
        if ((reg.discrepancyCents ?? 0) !== 0 || reg.status === 'closed_discrepancy_pending') {
          cur.discrepancyCount += 1;
        }
        regStatsByMember.set(mId, cur);
      }

      const memberIdsInEntries = new Set(entries.map((e) => e.membershipId));
      const memberIdsWithTips = new Set(tipAllocRows.map((a) => a.membershipId));
      const existingByMember = new Map(existingSamePeriodSheets.map((s) => [s.membershipId, s]));

      const targetMemberIds = Array.from(
        new Set([
          ...memberIdsInEntries,
          ...memberIdsWithTips,
          ...existingSamePeriodSheets.map((s) => s.membershipId),
          ...roster.filter((r) => regStatsByMember.has(r.membershipId)).map((r) => r.membershipId)
        ])
      );

      const outIds: string[] = [];
      const now = new Date();
      for (const membershipId of targetMemberIds) {
        let sheet = existingByMember.get(membershipId);
        if (!sheet) {
          const [inserted] = await tx
            .insert(staffTimesheets)
            .values({
              merchantId,
              branchId: body.branchId,
              membershipId,
              periodStart: body.periodStart,
              periodEnd: body.periodEnd,
              status: 'draft',
              revisionNumber: 1,
              updatedAt: now
            })
            .returning();
          sheet = inserted!;
        }

        const otherOverlappingSheets = overlappingSheets.filter(
          (s) => s.membershipId === membershipId && s.id !== sheet!.id
        );

        const memberEntries = entries.filter((e) => e.membershipId === membershipId);
        const ownedEntries: Array<typeof staffTimeEntries.$inferSelect> = [];
        const overlapNotes: string[] = [];
        let hasAmbiguousOverlap = false;

        for (const entry of memberEntries) {
          if (entry.assignedTimesheetId === sheet.id) {
            ownedEntries.push(entry);
            continue;
          }
          if (entry.assignedTimesheetId && entry.assignedTimesheetId !== sheet.id) {
            // Owned by a different accounting period; never double-count.
            overlapNotes.push(
              `Entry ${entry.localShiftDate} already assigned to another timesheet period.`
            );
            continue;
          }

          // Unclaimed entry (assignedTimesheetId IS NULL)
          if (isExplicitlyExcludedByResolution(entry.legacyOverlapNote)) {
            continue;
          }
          const otherDateOverlap = otherOverlappingSheets.some(
            (os) => os.periodStart <= entry.localShiftDate && os.periodEnd >= entry.localShiftDate
          );
          if (entry.legacyOverlapFlagged || otherDateOverlap) {
            hasAmbiguousOverlap = true;
            const note = `Legacy attendance entry on ${entry.localShiftDate} overlaps multiple timesheet periods; manual payroll review required.`;
            overlapNotes.push(note);
            await tx
              .update(staffTimeEntries)
              .set({
                legacyOverlapFlagged: true,
                legacyOverlapNote: entry.legacyOverlapNote ?? note,
                updatedAt: now
              })
              .where(eq(staffTimeEntries.id, entry.id));
            continue;
          }

          await tx
            .update(staffTimeEntries)
            .set({ assignedTimesheetId: sheet.id, updatedAt: now })
            .where(eq(staffTimeEntries.id, entry.id));
          ownedEntries.push(entry);
        }

        const memberAllocs = tipAllocRows.filter((a) => a.membershipId === membershipId);
        let approvedTipCents = 0;

        for (const alloc of memberAllocs) {
          const pool = poolById.get(alloc.poolId);
          if (!pool || pool.status !== 'approved') continue;

          if (alloc.assignedTimesheetId === sheet.id) {
            approvedTipCents += alloc.finalAllocatedCents;
            if (alloc.overlapReviewFlagged) {
              hasAmbiguousOverlap = true;
              if (alloc.overlapReviewNote) overlapNotes.push(alloc.overlapReviewNote);
            }
            continue;
          }

          if (alloc.assignedTimesheetId && alloc.assignedTimesheetId !== sheet.id) {
            // Single accounting period: tip pool allocation belongs to another timesheet.
            continue;
          }
          if (!alloc.assignedTimesheetId && isExplicitlyExcludedByResolution(alloc.overlapReviewNote)) {
            continue;
          }

          const isExactPeriodMatch =
            pool.periodStart === body.periodStart && pool.periodEnd === body.periodEnd;
          const otherPoolOverlap = otherOverlappingSheets.some(
            (os) => os.periodStart <= pool.periodEnd && os.periodEnd >= pool.periodStart
          );

          if (isExactPeriodMatch) {
            await tx
              .update(tipPoolAllocations)
              .set({ assignedTimesheetId: sheet.id })
              .where(eq(tipPoolAllocations.id, alloc.id));
            approvedTipCents += alloc.finalAllocatedCents;
          } else if (!otherPoolOverlap) {
            const partialNote = `Tip pool (${pool.periodStart}..${pool.periodEnd}) only partially overlaps timesheet (${body.periodStart}..${body.periodEnd}); review single-period ownership.`;
            hasAmbiguousOverlap = true;
            overlapNotes.push(partialNote);
            await tx
              .update(tipPoolAllocations)
              .set({
                assignedTimesheetId: sheet.id,
                overlapReviewFlagged: true,
                overlapReviewNote: partialNote
              })
              .where(eq(tipPoolAllocations.id, alloc.id));
            approvedTipCents += alloc.finalAllocatedCents;
          } else {
            const ambigNote = `Tip pool (${pool.periodStart}..${pool.periodEnd}) overlaps multiple timesheet periods; manual ownership review required.`;
            hasAmbiguousOverlap = true;
            overlapNotes.push(ambigNote);
            await tx
              .update(tipPoolAllocations)
              .set({
                overlapReviewFlagged: true,
                overlapReviewNote: ambigNote
              })
              .where(eq(tipPoolAllocations.id, alloc.id));
          }
        }

        const regularMinutes = ownedEntries.reduce((acc, e) => acc + e.regularMinutes, 0);
        const overtimeMinutes = ownedEntries.reduce((acc, e) => acc + e.overtimeMinutes, 0);
        const paidBreakMinutes = ownedEntries.reduce((acc, e) => acc + e.paidBreakMinutes, 0);
        const unpaidBreakMinutes = ownedEntries.reduce((acc, e) => acc + e.unpaidBreakMinutes, 0);
        const lateMinutes = ownedEntries.reduce((acc, e) => acc + e.lateMinutes, 0);
        const shiftCount = ownedEntries.length;
        const missedPunchCount = ownedEntries.filter(
          (e) =>
            e.missedClockOutFlag ||
            e.status === 'missed_clock_out' ||
            e.status === 'clocked_in' ||
            e.status === 'on_break'
        ).length;
        const correctionCount = ownedEntries.reduce((acc, e) => acc + e.correctionCount, 0);
        const regStats = regStatsByMember.get(membershipId) ?? { count: 0, discrepancyCount: 0 };

        const changed =
          sheet.regularMinutes !== regularMinutes ||
          sheet.overtimeMinutes !== overtimeMinutes ||
          sheet.paidBreakMinutes !== paidBreakMinutes ||
          sheet.unpaidBreakMinutes !== unpaidBreakMinutes ||
          sheet.lateMinutes !== lateMinutes ||
          sheet.correctionCount !== correctionCount ||
          sheet.missedPunchCount !== missedPunchCount ||
          sheet.shiftCount !== shiftCount ||
          sheet.approvedTipCents !== approvedTipCents;
        const needsReapproval =
          changed && (sheet.status === 'approved' || sheet.status === 'exported');

        const nextOverlapStatus = hasAmbiguousOverlap
          ? sheet.overlapReviewStatus === 'resolved' && !changed
            ? 'resolved'
            : 'ambiguous_overlap_review_required'
          : sheet.overlapReviewStatus;
        const nextOverlapNote =
          overlapNotes.length > 0 ? Array.from(new Set(overlapNotes)).join(' ') : sheet.overlapReviewNote;

        const [updated] = await tx
          .update(staffTimesheets)
          .set({
            regularMinutes,
            overtimeMinutes,
            paidBreakMinutes,
            unpaidBreakMinutes,
            lateMinutes,
            shiftCount,
            missedPunchCount,
            correctionCount,
            linkedRegisterSessionsCount: regStats.count,
            registerDiscrepancyCount: regStats.discrepancyCount,
            approvedTipCents,
            overlapReviewStatus: nextOverlapStatus,
            overlapReviewNote: nextOverlapNote,
            ...(needsReapproval
              ? { status: 'needs_reapproval', revisionNumber: sheet.revisionNumber + 1 }
              : {}),
            updatedAt: now
          })
          .where(eq(staffTimesheets.id, sheet.id))
          .returning();
        outIds.push(updated!.id);
      }

      return outIds;
    });

    await recordAuditLog(db, {
      merchantId,
      branchId: body.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.timesheets.generated',
      targetType: 'staff_timesheets',
      targetId: body.branchId,
      metadata: {
        periodStart: body.periodStart,
        periodEnd: body.periodEnd,
        count: savedIds.length
      }
    });

    const rows =
      savedIds.length > 0
        ? await db
            .select()
            .from(staffTimesheets)
            .where(inArray(staffTimesheets.id, savedIds))
            .orderBy(asc(staffTimesheets.createdAt))
        : [];
    return { timesheets: await mapTimesheetDtos(db, merchantId, rows) };
  });

  fastify.get<{
    Querystring: { branchId?: string; periodStart?: string; periodEnd?: string };
  }>('/api/staff/ops/timesheets', async (request, reply) => {
    const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.payroll.manage',
      branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    if (
      !branchId &&
      scoped.access.branchScopeMode === 'selected_branches' &&
      scoped.access.allowedBranchIds.length === 0
    ) {
      return { timesheets: [] };
    }

    const conditions = [eq(staffTimesheets.merchantId, merchantId)];
    if (branchId) {
      conditions.push(eq(staffTimesheets.branchId, branchId));
    } else if (scoped.access.branchScopeMode === 'selected_branches') {
      conditions.push(inArray(staffTimesheets.branchId, scoped.access.allowedBranchIds));
    }
    if (request.query.periodStart) {
      conditions.push(gte(staffTimesheets.periodEnd, request.query.periodStart));
    }
    if (request.query.periodEnd) {
      conditions.push(lte(staffTimesheets.periodStart, request.query.periodEnd));
    }

    const rows = await db
      .select()
      .from(staffTimesheets)
      .where(and(...conditions))
      .orderBy(desc(staffTimesheets.periodStart), desc(staffTimesheets.updatedAt))
      .limit(200);

    return { timesheets: await mapTimesheetDtos(db, merchantId, rows) };
  });

  fastify.get('/api/staff/ops/my/timesheets', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(staffTimesheets)
      .where(
        and(
          eq(staffTimesheets.merchantId, scoped.merchant.merchantId),
          eq(staffTimesheets.membershipId, scoped.access.membershipId)
        )
      )
      .orderBy(desc(staffTimesheets.periodStart))
      .limit(50);

    return { timesheets: await mapTimesheetDtos(db, scoped.merchant.merchantId, rows) };
  });

  interface DisputedRecordsForMember {
    disputedEntries: Array<{
      entry: typeof staffTimeEntries.$inferSelect;
      eligibleSheets: Array<typeof staffTimesheets.$inferSelect>;
    }>;
    disputedAllocs: Array<{
      alloc: typeof tipPoolAllocations.$inferSelect;
      pool: typeof tipPools.$inferSelect;
      eligibleSheets: Array<typeof staffTimesheets.$inferSelect>;
    }>;
  }

  async function findDisputedRecordsForBranchMember(
    tx: DbOrTx,
    params: { merchantId: string; branchId: string; membershipId: string }
  ): Promise<DisputedRecordsForMember> {
    const [memberSheets, memberEntries, memberTipRows] = await Promise.all([
      tx
        .select()
        .from(staffTimesheets)
        .where(
          and(
            eq(staffTimesheets.merchantId, params.merchantId),
            eq(staffTimesheets.branchId, params.branchId),
            eq(staffTimesheets.membershipId, params.membershipId)
          )
        )
        .orderBy(asc(staffTimesheets.periodStart), asc(staffTimesheets.id)),
      tx
        .select()
        .from(staffTimeEntries)
        .where(
          and(
            eq(staffTimeEntries.merchantId, params.merchantId),
            eq(staffTimeEntries.branchId, params.branchId),
            eq(staffTimeEntries.membershipId, params.membershipId)
          )
        )
        .orderBy(asc(staffTimeEntries.localShiftDate), asc(staffTimeEntries.id)),
      tx
        .select({
          alloc: tipPoolAllocations,
          pool: tipPools
        })
        .from(tipPoolAllocations)
        .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
        .where(
          and(
            eq(tipPoolAllocations.merchantId, params.merchantId),
            eq(tipPools.branchId, params.branchId),
            eq(tipPoolAllocations.membershipId, params.membershipId),
            eq(tipPools.status, 'approved')
          )
        )
        .orderBy(asc(tipPools.periodStart), asc(tipPoolAllocations.id))
    ]);

    const disputedEntries: DisputedRecordsForMember['disputedEntries'] = [];
    for (const entry of memberEntries) {
      const eligibleSheets = memberSheets.filter(
        (ts) => ts.periodStart <= entry.localShiftDate && ts.periodEnd >= entry.localShiftDate
      );
      const isUnownedOverlap =
        !entry.assignedTimesheetId &&
        !isExplicitlyExcludedByResolution(entry.legacyOverlapNote) &&
        eligibleSheets.length > 1;
      if (entry.legacyOverlapFlagged || isUnownedOverlap) {
        disputedEntries.push({ entry, eligibleSheets });
      }
    }

    const disputedAllocs: DisputedRecordsForMember['disputedAllocs'] = [];
    for (const row of memberTipRows) {
      const eligibleSheets = memberSheets.filter(
        (ts) => ts.periodStart <= row.pool.periodEnd && ts.periodEnd >= row.pool.periodStart
      );
      const isExactOrContainedSingle =
        eligibleSheets.length === 1 &&
        ((eligibleSheets[0]!.periodStart === row.pool.periodStart &&
          eligibleSheets[0]!.periodEnd === row.pool.periodEnd) ||
          (row.pool.periodStart >= eligibleSheets[0]!.periodStart &&
            row.pool.periodEnd <= eligibleSheets[0]!.periodEnd));
      const isUnownedDispute =
        !row.alloc.assignedTimesheetId &&
        !isExplicitlyExcludedByResolution(row.alloc.overlapReviewNote) &&
        eligibleSheets.length > 0 &&
        !isExactOrContainedSingle;
      if (row.alloc.overlapReviewFlagged || isUnownedDispute) {
        disputedAllocs.push({
          alloc: row.alloc,
          pool: row.pool,
          eligibleSheets
        });
      }
    }

    return { disputedEntries, disputedAllocs };
  }

  fastify.post<{ Params: { timesheetId: string } }>(
    '/api/staff/ops/timesheets/:timesheetId/approve',
    async (request, reply) => {
      const timesheetId = parseUuid(request.params.timesheetId, 'timesheetId');
      const body = parseBody(approveTimesheetSchema, request.body ?? {});
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const approved = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(staffTimesheets)
          .where(
            and(eq(staffTimesheets.id, timesheetId), eq(staffTimesheets.merchantId, merchantId))
          )
          .for('update')
          .limit(1);
        if (!existing) throw notFound('TIMESHEET_NOT_FOUND', 'Timesheet not found.');
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);

        if (existing.overlapReviewStatus === 'ambiguous_overlap_review_required') {
          throw conflict(
            'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
            'Resolve ambiguous period overlap ownership on this timesheet before approving.'
          );
        }

        const otherOverlappingSheets = await tx
          .select({
            id: staffTimesheets.id,
            periodStart: staffTimesheets.periodStart,
            periodEnd: staffTimesheets.periodEnd
          })
          .from(staffTimesheets)
          .where(
            and(
              eq(staffTimesheets.merchantId, merchantId),
              eq(staffTimesheets.branchId, existing.branchId),
              eq(staffTimesheets.membershipId, existing.membershipId),
              ne(staffTimesheets.id, timesheetId),
              lte(staffTimesheets.periodStart, existing.periodEnd),
              gte(staffTimesheets.periodEnd, existing.periodStart)
            )
          )
          .for('update');

        const candidateEntries = await tx
          .select()
          .from(staffTimeEntries)
          .where(
            and(
              eq(staffTimeEntries.merchantId, merchantId),
              eq(staffTimeEntries.branchId, existing.branchId),
              eq(staffTimeEntries.membershipId, existing.membershipId),
              or(
                eq(staffTimeEntries.assignedTimesheetId, timesheetId),
                and(
                  isNull(staffTimeEntries.assignedTimesheetId),
                  gte(staffTimeEntries.localShiftDate, existing.periodStart),
                  lte(staffTimeEntries.localShiftDate, existing.periodEnd)
                )
              )!
            )
          )
          .for('update');

        const now = new Date();
        const periodEntries: Array<typeof staffTimeEntries.$inferSelect> = [];
        for (const e of candidateEntries) {
          if (e.assignedTimesheetId === timesheetId) {
            if (e.legacyOverlapFlagged) {
              throw conflict(
                'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
                `Attendance entry on ${e.localShiftDate} still requires payroll overlap resolution.`
              );
            }
            periodEntries.push(e);
            continue;
          }
          if (isExplicitlyExcludedByResolution(e.legacyOverlapNote)) {
            continue;
          }
          const overlapsOther = otherOverlappingSheets.some(
            (os) => os.periodStart <= e.localShiftDate && os.periodEnd >= e.localShiftDate
          );
          if (e.legacyOverlapFlagged || overlapsOther) {
            throw conflict(
              'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
              `Attendance entry on ${e.localShiftDate} overlaps another timesheet period; resolve ownership before approving.`
            );
          }
          await tx
            .update(staffTimeEntries)
            .set({ assignedTimesheetId: timesheetId, updatedAt: now })
            .where(eq(staffTimeEntries.id, e.id));
          periodEntries.push(e);
        }

        // Check for disputed or unassigned overlapping approved tip pool allocations
        const overlappingTipAllocs = await tx
          .select({ alloc: tipPoolAllocations, pool: tipPools })
          .from(tipPoolAllocations)
          .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
          .where(
            and(
              eq(tipPoolAllocations.merchantId, merchantId),
              eq(tipPools.branchId, existing.branchId),
              eq(tipPoolAllocations.membershipId, existing.membershipId),
              eq(tipPools.status, 'approved'),
              lte(tipPools.periodStart, existing.periodEnd),
              gte(tipPools.periodEnd, existing.periodStart)
            )
          )
          .for('update');

        for (const row of overlappingTipAllocs) {
          if (row.alloc.assignedTimesheetId === timesheetId && row.alloc.overlapReviewFlagged) {
            throw conflict(
              'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
              `Tip pool (${row.pool.periodStart}..${row.pool.periodEnd}) still requires overlap review before approval.`
            );
          }
          if (
            !row.alloc.assignedTimesheetId &&
            !isExplicitlyExcludedByResolution(row.alloc.overlapReviewNote)
          ) {
            const overlapsOther = otherOverlappingSheets.some(
              (os) => os.periodStart <= row.pool.periodEnd && os.periodEnd >= row.pool.periodStart
            );
            const isExactOrContained =
              !overlapsOther &&
              ((row.pool.periodStart === existing.periodStart &&
                row.pool.periodEnd === existing.periodEnd) ||
                (row.pool.periodStart >= existing.periodStart &&
                  row.pool.periodEnd <= existing.periodEnd));
            if (row.alloc.overlapReviewFlagged || !isExactOrContained) {
              throw conflict(
                'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
                `Approved tip pool (${row.pool.periodStart}..${row.pool.periodEnd}) overlaps multiple or partial periods; assign ownership before approving.`
              );
            }
          }
        }

        const unresolvedMissed = periodEntries.filter(
          (e) =>
            e.missedClockOutFlag ||
            e.status === 'missed_clock_out' ||
            e.status === 'clocked_in' ||
            e.status === 'on_break'
        );
        if (unresolvedMissed.length > 0) {
          throw conflict(
            'UNRESOLVED_MISSED_PUNCH',
            `Resolve ${unresolvedMissed.length} open or missed time entry/entries before approving this timesheet.`
          );
        }

        const ownedTipRows = await tx
          .select({
            finalAllocatedCents: tipPoolAllocations.finalAllocatedCents
          })
          .from(tipPoolAllocations)
          .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
          .where(
            and(
              eq(tipPoolAllocations.merchantId, merchantId),
              eq(tipPoolAllocations.assignedTimesheetId, timesheetId),
              eq(tipPools.status, 'approved')
            )
          );
        // Zero owned eligible approved tip allocations MUST compute as 0 (never reuse stale stored tips)
        const approvedTipCents = ownedTipRows.reduce((acc, r) => acc + r.finalAllocatedCents, 0);

        const regularMinutes = periodEntries.reduce((acc, e) => acc + e.regularMinutes, 0);
        const overtimeMinutes = periodEntries.reduce((acc, e) => acc + e.overtimeMinutes, 0);
        const paidBreakMinutes = periodEntries.reduce((acc, e) => acc + e.paidBreakMinutes, 0);
        const unpaidBreakMinutes = periodEntries.reduce((acc, e) => acc + e.unpaidBreakMinutes, 0);
        const lateMinutes = periodEntries.reduce((acc, e) => acc + e.lateMinutes, 0);
        const correctionCount = periodEntries.reduce((acc, e) => acc + e.correctionCount, 0);
        const shiftCount = periodEntries.length;

        const [currentRevisionExport] = await tx
          .select()
          .from(staffTimesheetExportItems)
          .where(
            and(
              eq(staffTimesheetExportItems.timesheetId, timesheetId),
              eq(staffTimesheetExportItems.revisionNumber, existing.revisionNumber),
              inArray(staffTimesheetExportItems.exportKind, ['payout_initial', 'payout_repeat'])
            )
          )
          .orderBy(asc(staffTimesheetExportItems.createdAt))
          .limit(1);

        let nextRevisionNumber = existing.revisionNumber;
        if (currentRevisionExport) {
          const snap = (currentRevisionExport.snapshotJson ?? {}) as Record<string, unknown>;
          const exportedPayableTotalsChanged =
            currentRevisionExport.regularMinutes !== regularMinutes ||
            currentRevisionExport.overtimeMinutes !== overtimeMinutes ||
            currentRevisionExport.approvedTipCents !== approvedTipCents ||
            (typeof snap.paidBreakMinutes === 'number' &&
              snap.paidBreakMinutes !== paidBreakMinutes) ||
            (typeof snap.unpaidBreakMinutes === 'number' &&
              snap.unpaidBreakMinutes !== unpaidBreakMinutes) ||
            (typeof snap.lateMinutes === 'number' && snap.lateMinutes !== lateMinutes) ||
            (typeof snap.shiftCount === 'number' && snap.shiftCount !== shiftCount) ||
            (typeof snap.correctionCount === 'number' && snap.correctionCount !== correctionCount);
          if (exportedPayableTotalsChanged) {
            nextRevisionNumber = existing.revisionNumber + 1;
          }
        }

        const [saved] = await tx
          .update(staffTimesheets)
          .set({
            status: 'approved',
            revisionNumber: nextRevisionNumber,
            regularMinutes,
            overtimeMinutes,
            paidBreakMinutes,
            unpaidBreakMinutes,
            lateMinutes,
            shiftCount,
            missedPunchCount: 0,
            correctionCount,
            approvedTipCents,
            approvedByUserId: scoped.staff.staffUserId,
            approvedAt: now,
            note: body.note ?? existing.note,
            updatedAt: now
          })
          .where(eq(staffTimesheets.id, timesheetId))
          .returning();
        return {
          saved: saved!,
          previousRevisionNumber: existing.revisionNumber,
          revisionAdvancedByApproval: nextRevisionNumber !== existing.revisionNumber
        };
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: approved.saved.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.timesheet.approved',
        targetType: 'staff_timesheets',
        targetId: timesheetId,
        metadata: {
          membershipId: approved.saved.membershipId,
          regularMinutes: approved.saved.regularMinutes,
          overtimeMinutes: approved.saved.overtimeMinutes,
          approvedTipCents: approved.saved.approvedTipCents,
          previousRevisionNumber: approved.previousRevisionNumber,
          revisionNumber: approved.saved.revisionNumber,
          revisionAdvancedByApproval: approved.revisionAdvancedByApproval
        }
      });

      const [dto] = await mapTimesheetDtos(db, merchantId, [approved.saved]);
      return { timesheet: dto };
    }
  );

  fastify.get<{ Querystring: { branchId: string; timesheetId?: string } }>(
    '/api/staff/ops/timesheets/overlaps',
    async (request, reply) => {
      const branchId = parseUuid(request.query.branchId, 'branchId');
      const timesheetId = request.query.timesheetId
        ? parseUuid(request.query.timesheetId, 'timesheetId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [memberRows, branchSheets] = await Promise.all([
        db
          .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
          .from(merchantMemberships)
          .where(eq(merchantMemberships.merchantId, merchantId)),
        db
          .select()
          .from(staffTimesheets)
          .where(
            and(eq(staffTimesheets.merchantId, merchantId), eq(staffTimesheets.branchId, branchId))
          )
          .orderBy(asc(staffTimesheets.periodStart), asc(staffTimesheets.id))
      ]);
      const memberNameMap = new Map(memberRows.map((m) => [m.id, m.displayName]));

      const targetSheet = timesheetId ? branchSheets.find((s) => s.id === timesheetId) : undefined;
      if (timesheetId && !targetSheet) {
        throw notFound('TIMESHEET_NOT_FOUND', 'Timesheet not found at this branch.');
      }

      const candidateMemberIds = targetSheet
        ? [targetSheet.membershipId]
        : Array.from(new Set(branchSheets.map((s) => s.membershipId)));

      const disputedAttendanceEntries: PayrollDisputedAttendanceEntryDto[] = [];
      const disputedTipAllocations: PayrollDisputedTipAllocationDto[] = [];

      for (const mId of candidateMemberIds) {
        const res = await findDisputedRecordsForBranchMember(db, {
          merchantId,
          branchId,
          membershipId: mId
        });
        for (const d of res.disputedEntries) {
          if (
            targetSheet &&
            d.entry.assignedTimesheetId !== targetSheet.id &&
            !(
              targetSheet.periodStart <= d.entry.localShiftDate &&
              targetSheet.periodEnd >= d.entry.localShiftDate
            )
          ) {
            continue;
          }
          disputedAttendanceEntries.push({
            timeEntryId: d.entry.id,
            membershipId: d.entry.membershipId,
            staffName: memberNameMap.get(d.entry.membershipId) ?? 'Staff Member',
            localShiftDate: d.entry.localShiftDate,
            endLocalShiftDate: d.entry.endLocalShiftDate,
            totalWorkedMinutes: d.entry.totalWorkedMinutes,
            regularMinutes: d.entry.regularMinutes,
            overtimeMinutes: d.entry.overtimeMinutes,
            assignedTimesheetId: d.entry.assignedTimesheetId ?? null,
            legacyOverlapFlagged: d.entry.legacyOverlapFlagged,
            legacyOverlapNote: d.entry.legacyOverlapNote ?? null,
            eligiblePeriods: d.eligibleSheets.map(
              (ts): PayrollEligibleTimesheetPeriodDto => ({
                timesheetId: ts.id,
                periodStart: ts.periodStart,
                periodEnd: ts.periodEnd,
                status: ts.status,
                revisionNumber: ts.revisionNumber,
                overlapReviewStatus: ts.overlapReviewStatus
              })
            )
          });
        }

        for (const d of res.disputedAllocs) {
          if (
            targetSheet &&
            d.alloc.assignedTimesheetId !== targetSheet.id &&
            !(
              targetSheet.periodStart <= d.pool.periodEnd &&
              targetSheet.periodEnd >= d.pool.periodStart
            )
          ) {
            continue;
          }
          disputedTipAllocations.push({
            allocationId: d.alloc.id,
            poolId: d.pool.id,
            poolPeriodStart: d.pool.periodStart,
            poolPeriodEnd: d.pool.periodEnd,
            membershipId: d.alloc.membershipId,
            staffName: memberNameMap.get(d.alloc.membershipId) ?? d.alloc.staffNameSnapshot,
            finalAllocatedCents: d.alloc.finalAllocatedCents,
            assignedTimesheetId: d.alloc.assignedTimesheetId ?? null,
            overlapReviewFlagged: d.alloc.overlapReviewFlagged,
            overlapReviewNote: d.alloc.overlapReviewNote ?? null,
            eligiblePeriods: d.eligibleSheets.map(
              (ts): PayrollEligibleTimesheetPeriodDto => ({
                timesheetId: ts.id,
                periodStart: ts.periodStart,
                periodEnd: ts.periodEnd,
                status: ts.status,
                revisionNumber: ts.revisionNumber,
                overlapReviewStatus: ts.overlapReviewStatus
              })
            )
          });
        }
      }

      return {
        branchId,
        disputedAttendanceEntries,
        disputedTipAllocations
      };
    }
  );

  fastify.post<{ Params: { timesheetId: string } }>(
    '/api/staff/ops/timesheets/:timesheetId/resolve-overlap',
    async (request, reply) => {
      const timesheetId = parseUuid(request.params.timesheetId, 'timesheetId');
      const body = parseBody(resolveTimesheetOverlapSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const resolutionResult = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(staffTimesheets)
          .where(
            and(eq(staffTimesheets.id, timesheetId), eq(staffTimesheets.merchantId, merchantId))
          )
          .for('update')
          .limit(1);
        if (!existing) throw notFound('TIMESHEET_NOT_FOUND', 'Timesheet not found.');
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);

        const memberSheets = await tx
          .select()
          .from(staffTimesheets)
          .where(
            and(
              eq(staffTimesheets.merchantId, merchantId),
              eq(staffTimesheets.branchId, existing.branchId),
              eq(staffTimesheets.membershipId, existing.membershipId)
            )
          )
          .orderBy(asc(staffTimesheets.id))
          .for('update');
        const sheetById = new Map(memberSheets.map((s) => [s.id, s]));

        // Lock member entries & allocations in deterministic order
        await tx
          .select({ id: staffTimeEntries.id })
          .from(staffTimeEntries)
          .where(
            and(
              eq(staffTimeEntries.merchantId, merchantId),
              eq(staffTimeEntries.branchId, existing.branchId),
              eq(staffTimeEntries.membershipId, existing.membershipId)
            )
          )
          .orderBy(asc(staffTimeEntries.id))
          .for('update');

        await tx
          .select({ id: tipPoolAllocations.id })
          .from(tipPoolAllocations)
          .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
          .where(
            and(
              eq(tipPoolAllocations.merchantId, merchantId),
              eq(tipPools.branchId, existing.branchId),
              eq(tipPoolAllocations.membershipId, existing.membershipId),
              eq(tipPools.status, 'approved')
            )
          )
          .orderBy(asc(tipPoolAllocations.id))
          .for('update');

        const disputes = await findDisputedRecordsForBranchMember(tx, {
          merchantId,
          branchId: existing.branchId,
          membershipId: existing.membershipId
        });

        const overlappingEntries = disputes.disputedEntries.filter(
          (d) =>
            d.entry.assignedTimesheetId === existing.id ||
            (existing.periodStart <= d.entry.localShiftDate &&
              existing.periodEnd >= d.entry.localShiftDate)
        );
        const overlappingAllocs = disputes.disputedAllocs.filter(
          (d) =>
            d.alloc.assignedTimesheetId === existing.id ||
            (existing.periodStart <= d.pool.periodEnd && existing.periodEnd >= d.pool.periodStart)
        );

        const attDecisionMap = new Map(
          body.attendanceDecisions.map((d) => [d.timeEntryId, d])
        );
        const tipDecisionMap = new Map(
          body.tipAllocationDecisions.map((d) => [d.allocationId, d])
        );

        const missingEntryIds = overlappingEntries
          .filter((d) => !attDecisionMap.has(d.entry.id))
          .map((d) => d.entry.id);
        const missingAllocIds = overlappingAllocs
          .filter((d) => !tipDecisionMap.has(d.alloc.id))
          .map((d) => d.alloc.id);

        if (missingEntryIds.length > 0 || missingAllocIds.length > 0) {
          throw conflict(
            'OVERLAP_DECISIONS_REQUIRED',
            'Explicit single-period ownership decisions with reasons are required for every disputed attendance entry and tip allocation overlapping this timesheet.',
            {
              missingAttendanceEntryIds: missingEntryIds,
              missingTipAllocationIds: missingAllocIds
            }
          );
        }

        const now = new Date();
        const touchedSheetIds = new Set<string>([timesheetId]);
        const allEntries = await tx
          .select()
          .from(staffTimeEntries)
          .where(
            and(
              eq(staffTimeEntries.merchantId, merchantId),
              eq(staffTimeEntries.branchId, existing.branchId),
              eq(staffTimeEntries.membershipId, existing.membershipId)
            )
          );
        const entryMap = new Map(allEntries.map((e) => [e.id, e]));

        for (const dec of body.attendanceDecisions) {
          const entry = entryMap.get(dec.timeEntryId);
          if (!entry) {
            throw notFound('TIME_ENTRY_NOT_FOUND', `Attendance entry ${dec.timeEntryId} not found for this staff member/branch.`);
          }
          if (entry.assignedTimesheetId) touchedSheetIds.add(entry.assignedTimesheetId);
          if (dec.targetTimesheetId !== null) {
            const target = sheetById.get(dec.targetTimesheetId);
            if (!target) {
              throw badRequest('INVALID_OVERLAP_TARGET_PERIOD', 'Target timesheet period does not belong to this staff member/branch.');
            }
            if (!(target.periodStart <= entry.localShiftDate && target.periodEnd >= entry.localShiftDate)) {
              throw badRequest(
                'INVALID_OVERLAP_TARGET_PERIOD',
                `Attendance entry ${entry.localShiftDate} falls outside target timesheet ${target.periodStart}..${target.periodEnd}.`
              );
            }
            touchedSheetIds.add(target.id);
          }

          await tx
            .update(staffTimeEntries)
            .set({
              assignedTimesheetId: dec.targetTimesheetId,
              legacyOverlapFlagged: false,
              legacyOverlapNote: `Resolved (${scoped.access.displayName}): ${dec.reason}`,
              updatedAt: now
            })
            .where(eq(staffTimeEntries.id, entry.id));

          // Any other sheet whose period covers this entry may now have changed status/dispute state
          for (const ms of memberSheets) {
            if (ms.periodStart <= entry.localShiftDate && ms.periodEnd >= entry.localShiftDate) {
              touchedSheetIds.add(ms.id);
            }
          }
        }

        const allAllocs = await tx
          .select({ alloc: tipPoolAllocations, pool: tipPools })
          .from(tipPoolAllocations)
          .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
          .where(
            and(
              eq(tipPoolAllocations.merchantId, merchantId),
              eq(tipPools.branchId, existing.branchId),
              eq(tipPoolAllocations.membershipId, existing.membershipId),
              eq(tipPools.status, 'approved')
            )
          );
        const allocMap = new Map(allAllocs.map((r) => [r.alloc.id, r]));

        for (const dec of body.tipAllocationDecisions) {
          const row = allocMap.get(dec.allocationId);
          if (!row) {
            throw notFound('TIP_ALLOCATION_NOT_FOUND', `Tip allocation ${dec.allocationId} not found for this staff member/branch.`);
          }
          if (row.alloc.assignedTimesheetId) touchedSheetIds.add(row.alloc.assignedTimesheetId);
          if (dec.targetTimesheetId !== null) {
            const target = sheetById.get(dec.targetTimesheetId);
            if (!target) {
              throw badRequest('INVALID_OVERLAP_TARGET_PERIOD', 'Target timesheet period does not belong to this staff member/branch.');
            }
            if (!(target.periodStart <= row.pool.periodEnd && target.periodEnd >= row.pool.periodStart)) {
              throw badRequest(
                'INVALID_OVERLAP_TARGET_PERIOD',
                `Tip pool ${row.pool.periodStart}..${row.pool.periodEnd} does not overlap target timesheet ${target.periodStart}..${target.periodEnd}.`
              );
            }
            touchedSheetIds.add(target.id);
          }

          await tx
            .update(tipPoolAllocations)
            .set({
              assignedTimesheetId: dec.targetTimesheetId,
              overlapReviewFlagged: false,
              overlapReviewNote: `Resolved (${scoped.access.displayName}): ${dec.reason}`
            })
            .where(eq(tipPoolAllocations.id, row.alloc.id));

          for (const ms of memberSheets) {
            if (ms.periodStart <= row.pool.periodEnd && ms.periodEnd >= row.pool.periodStart) {
              touchedSheetIds.add(ms.id);
            }
          }
        }

        // Recompute all touched timesheets from owned records & re-evaluate remaining disputes
        const remainingDisputes = await findDisputedRecordsForBranchMember(tx, {
          merchantId,
          branchId: existing.branchId,
          membershipId: existing.membershipId
        });

        const updatedSheets: Array<typeof staffTimesheets.$inferSelect> = [];
        for (const tsId of touchedSheetIds) {
          const ts = sheetById.get(tsId);
          if (!ts) continue;

          const ownedEntries = await tx
            .select()
            .from(staffTimeEntries)
            .where(eq(staffTimeEntries.assignedTimesheetId, ts.id));
          const ownedTips = await tx
            .select({ finalAllocatedCents: tipPoolAllocations.finalAllocatedCents })
            .from(tipPoolAllocations)
            .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
            .where(
              and(
                eq(tipPoolAllocations.assignedTimesheetId, ts.id),
                eq(tipPools.status, 'approved')
              )
            );

          const regularMinutes = ownedEntries.reduce((acc, e) => acc + e.regularMinutes, 0);
          const overtimeMinutes = ownedEntries.reduce((acc, e) => acc + e.overtimeMinutes, 0);
          const paidBreakMinutes = ownedEntries.reduce((acc, e) => acc + e.paidBreakMinutes, 0);
          const unpaidBreakMinutes = ownedEntries.reduce((acc, e) => acc + e.unpaidBreakMinutes, 0);
          const lateMinutes = ownedEntries.reduce((acc, e) => acc + e.lateMinutes, 0);
          const shiftCount = ownedEntries.length;
          const missedPunchCount = ownedEntries.filter(
            (e) =>
              e.missedClockOutFlag ||
              e.status === 'missed_clock_out' ||
              e.status === 'clocked_in' ||
              e.status === 'on_break'
          ).length;
          const correctionCount = ownedEntries.reduce((acc, e) => acc + e.correctionCount, 0);
          const approvedTipCents = ownedTips.reduce((acc, tRow) => acc + tRow.finalAllocatedCents, 0);

          const stillHasDispute =
            remainingDisputes.disputedEntries.some(
              (d) =>
                d.entry.assignedTimesheetId === ts.id ||
                (ts.periodStart <= d.entry.localShiftDate && ts.periodEnd >= d.entry.localShiftDate)
            ) ||
            remainingDisputes.disputedAllocs.some(
              (d) =>
                d.alloc.assignedTimesheetId === ts.id ||
                (ts.periodStart <= d.pool.periodEnd && ts.periodEnd >= d.pool.periodStart)
            );

          const changed =
            ts.regularMinutes !== regularMinutes ||
            ts.overtimeMinutes !== overtimeMinutes ||
            ts.paidBreakMinutes !== paidBreakMinutes ||
            ts.unpaidBreakMinutes !== unpaidBreakMinutes ||
            ts.lateMinutes !== lateMinutes ||
            ts.shiftCount !== shiftCount ||
            ts.missedPunchCount !== missedPunchCount ||
            ts.correctionCount !== correctionCount ||
            ts.approvedTipCents !== approvedTipCents;

          const needsReapproval =
            changed && (ts.status === 'approved' || ts.status === 'exported');

          const nextOverlapStatus = stillHasDispute
            ? 'ambiguous_overlap_review_required'
            : ts.id === timesheetId || ts.overlapReviewStatus === 'ambiguous_overlap_review_required'
              ? 'resolved'
              : ts.overlapReviewStatus;

          const [saved] = await tx
            .update(staffTimesheets)
            .set({
              regularMinutes,
              overtimeMinutes,
              paidBreakMinutes,
              unpaidBreakMinutes,
              lateMinutes,
              shiftCount,
              missedPunchCount,
              correctionCount,
              approvedTipCents,
              overlapReviewStatus: nextOverlapStatus,
              overlapReviewNote:
                ts.id === timesheetId
                  ? `Resolved (${scoped.access.displayName}): ${body.note}`
                  : stillHasDispute
                    ? ts.overlapReviewNote
                    : ts.overlapReviewStatus === 'ambiguous_overlap_review_required'
                      ? `Resolved (${scoped.access.displayName}): ${body.note}`
                      : ts.overlapReviewNote,
              ...(needsReapproval
                ? { status: 'needs_reapproval', revisionNumber: ts.revisionNumber + 1 }
                : {}),
              updatedAt: now
            })
            .where(eq(staffTimesheets.id, ts.id))
            .returning();
          updatedSheets.push(saved!);
        }

        const primary = updatedSheets.find((s) => s.id === timesheetId)!;
        return { primary, updatedSheets };
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: resolutionResult.primary.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.timesheet.overlap_resolved',
        targetType: 'staff_timesheets',
        targetId: timesheetId,
        metadata: {
          note: body.note,
          attendanceDecisions: body.attendanceDecisions,
          tipAllocationDecisions: body.tipAllocationDecisions,
          affectedTimesheetIds: resolutionResult.updatedSheets.map((s) => s.id)
        }
      });

      const dtos = await mapTimesheetDtos(db, merchantId, resolutionResult.updatedSheets);
      const primaryDto = dtos.find((d) => d.id === timesheetId)!;
      return { timesheet: primaryDto, affectedTimesheets: dtos };
    }
  );

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/timesheets/exports',
    async (request, reply) => {
      const branchId = request.query.branchId
        ? parseUuid(request.query.branchId, 'branchId')
        : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { exports: [] };
      }

      const batches = await db
        .select()
        .from(staffTimesheetExports)
        .where(
          and(
            eq(staffTimesheetExports.merchantId, merchantId),
            ...(branchId
              ? [eq(staffTimesheetExports.branchId, branchId)]
              : scoped.access.branchScopeMode === 'selected_branches'
                ? [inArray(staffTimesheetExports.branchId, scoped.access.allowedBranchIds)]
                : [])
          )
        )
        .orderBy(desc(staffTimesheetExports.createdAt))
        .limit(50);

      const batchIds = batches.map((b) => b.id);
      const itemRows =
        batchIds.length > 0
          ? await db
              .select()
              .from(staffTimesheetExportItems)
              .where(inArray(staffTimesheetExportItems.exportId, batchIds))
              .orderBy(asc(staffTimesheetExportItems.periodStart), asc(staffTimesheetExportItems.createdAt))
          : [];
      const memberIds = Array.from(new Set(itemRows.map((i) => i.membershipId)));
      const memberRows =
        memberIds.length > 0
          ? await db
              .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
              .from(merchantMemberships)
              .where(inArray(merchantMemberships.id, memberIds))
          : [];
      const nameByMember = new Map(memberRows.map((m) => [m.id, m.displayName]));
      const itemsByBatch = new Map<string, StaffTimesheetExportItemDto[]>();
      for (const it of itemRows) {
        const list = itemsByBatch.get(it.exportId) ?? [];
        list.push(mapExportItemDto(it, nameByMember.get(it.membershipId)));
        itemsByBatch.set(it.exportId, list);
      }

      return {
        exports: batches.map((b) => mapExportBatchDto(b, itemsByBatch.get(b.id) ?? []))
      };
    }
  );

  fastify.get<{
    Querystring: {
      branchId?: string;
      periodStart?: string;
      periodEnd?: string;
      format?: 'csv' | 'json';
      includeUnapproved?: string;
      preview?: string;
      periodMatch?: 'exact' | 'include_overlaps';
    };
  }>('/api/staff/ops/timesheets/export', async (request, reply) => {
    const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.payroll.manage',
      branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    if (
      !branchId &&
      scoped.access.branchScopeMode === 'selected_branches' &&
      scoped.access.allowedBranchIds.length === 0
    ) {
      return {
        exportedAt: new Date().toISOString(),
        payrollDisclaimer: PAYROLL_EXPORT_DISCLAIMER,
        exportBatch: null,
        isRepeatExport: false,
        priorExportId: null,
        rows: []
      };
    }

    const format = request.query.format === 'csv' ? 'csv' : 'json';
    const includeUnapproved = request.query.includeUnapproved === 'true';
    const isPreviewOnly = request.query.preview === 'true';
    const exactMatch =
      request.query.periodMatch !== 'include_overlaps' &&
      Boolean(request.query.periodStart && request.query.periodEnd);

    const exportResult = await db.transaction(async (tx) => {
      const conditions = [eq(staffTimesheets.merchantId, merchantId)];
      if (branchId) {
        conditions.push(eq(staffTimesheets.branchId, branchId));
      } else if (scoped.access.branchScopeMode === 'selected_branches') {
        conditions.push(inArray(staffTimesheets.branchId, scoped.access.allowedBranchIds));
      }
      if (exactMatch) {
        conditions.push(eq(staffTimesheets.periodStart, request.query.periodStart!));
        conditions.push(eq(staffTimesheets.periodEnd, request.query.periodEnd!));
      } else if (request.query.periodMatch === 'include_overlaps') {
        if (request.query.periodStart) {
          conditions.push(gte(staffTimesheets.periodEnd, request.query.periodStart));
        }
        if (request.query.periodEnd) {
          conditions.push(lte(staffTimesheets.periodStart, request.query.periodEnd));
        }
      } else {
        if (request.query.periodStart) {
          conditions.push(gte(staffTimesheets.periodStart, request.query.periodStart));
        }
        if (request.query.periodEnd) {
          conditions.push(lte(staffTimesheets.periodEnd, request.query.periodEnd));
        }
      }
      if (!includeUnapproved) {
        conditions.push(inArray(staffTimesheets.status, ['approved', 'exported']));
      }

      // Lock timesheet rows in deterministic ID order so concurrent exports serialize safely without deadlocks
      const lockedRows = await tx
        .select()
        .from(staffTimesheets)
        .where(and(...conditions))
        .orderBy(asc(staffTimesheets.id))
        .for('update');
      const rows = [...lockedRows].sort((a, b) =>
        a.periodStart !== b.periodStart
          ? a.periodStart.localeCompare(b.periodStart)
          : a.membershipId.localeCompare(b.membershipId)
      );

      // Block payout-ready exports when overlap review is unresolved OR disputed entries/tips still overlap
      if (!isPreviewOnly) {
        const blockedAmbiguous = rows.filter(
          (r) =>
            (r.status === 'approved' || r.status === 'exported') &&
            r.overlapReviewStatus === 'ambiguous_overlap_review_required'
        );
        if (blockedAmbiguous.length > 0) {
          throw conflict(
            'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
            `${blockedAmbiguous.length} timesheet(s) have ambiguous period overlaps requiring review before payroll export.`
          );
        }
        const checkedPairs = new Set<string>();
        for (const r of rows) {
          if (r.status !== 'approved' && r.status !== 'exported') continue;
          const pairKey = `${r.branchId}:${r.membershipId}`;
          if (checkedPairs.has(pairKey)) continue;
          checkedPairs.add(pairKey);
          const disputes = await findDisputedRecordsForBranchMember(tx, {
            merchantId,
            branchId: r.branchId,
            membershipId: r.membershipId
          });
          const overlapsExportedSheet = rows.some(
            (cand) =>
              cand.branchId === r.branchId &&
              cand.membershipId === r.membershipId &&
              (cand.status === 'approved' || cand.status === 'exported') &&
              (disputes.disputedEntries.some(
                (d) =>
                  d.entry.assignedTimesheetId === cand.id ||
                  (cand.periodStart <= d.entry.localShiftDate &&
                    cand.periodEnd >= d.entry.localShiftDate)
              ) ||
                disputes.disputedAllocs.some(
                  (d) =>
                    d.alloc.assignedTimesheetId === cand.id ||
                    (cand.periodStart <= d.pool.periodEnd && cand.periodEnd >= d.pool.periodStart)
                ))
          );
          if (overlapsExportedSheet) {
            throw conflict(
              'TIMESHEET_OVERLAP_REVIEW_REQUIRED',
              'Disputed attendance or tip allocations must be assigned or resolved before payout export.'
            );
          }
        }
      }

      const rowIds = rows.map((r) => r.id);
      const priorInitialItems =
        rowIds.length > 0
          ? await tx
              .select()
              .from(staffTimesheetExportItems)
              .where(
                and(
                  inArray(staffTimesheetExportItems.timesheetId, rowIds),
                  eq(staffTimesheetExportItems.exportKind, 'payout_initial')
                )
              )
              .orderBy(
                asc(staffTimesheetExportItems.timesheetId),
                desc(staffTimesheetExportItems.revisionNumber),
                asc(staffTimesheetExportItems.createdAt)
              )
          : [];

      interface RowExportClassification {
        exportKind: TimesheetExportItemKind;
        rowExportStatus: TimesheetExportRowStatus;
        isRepeatExport: boolean;
        priorExportId: string | null;
        replacesRevisionNumber: number | null;
        replacedExportId: string | null;
      }
      const classByTimesheetId = new Map<string, RowExportClassification>();
      let initialExportCount = 0;
      let repeatExportCount = 0;
      let previewCount = 0;

      for (const r of rows) {
        const isPayoutEligible =
          !isPreviewOnly && (r.status === 'approved' || r.status === 'exported');
        const initialSameRevision = priorInitialItems.find(
          (pi) => pi.timesheetId === r.id && pi.revisionNumber === r.revisionNumber
        );
        const priorPrevRevision = priorInitialItems.find(
          (pi) => pi.timesheetId === r.id && pi.revisionNumber < r.revisionNumber
        );

        if (!isPayoutEligible) {
          previewCount += 1;
          classByTimesheetId.set(r.id, {
            exportKind: 'preview_draft',
            rowExportStatus: 'PREVIEW_DRAFT',
            isRepeatExport: false,
            priorExportId: null,
            replacesRevisionNumber: null,
            replacedExportId: null
          });
        } else if (initialSameRevision) {
          repeatExportCount += 1;
          classByTimesheetId.set(r.id, {
            exportKind: 'payout_repeat',
            rowExportStatus: 'REPEAT_DOWNLOAD',
            isRepeatExport: true,
            priorExportId: initialSameRevision.exportId,
            replacesRevisionNumber: priorPrevRevision?.revisionNumber ?? null,
            replacedExportId: priorPrevRevision?.exportId ?? null
          });
        } else {
          initialExportCount += 1;
          classByTimesheetId.set(r.id, {
            exportKind: 'payout_initial',
            rowExportStatus: 'INITIAL_EXPORT',
            isRepeatExport: false,
            priorExportId: null,
            replacesRevisionNumber: priorPrevRevision?.revisionNumber ?? null,
            replacedExportId: priorPrevRevision?.exportId ?? null
          });
        }
      }

      const batchComposition: TimesheetExportBatchComposition =
        initialExportCount > 0 && repeatExportCount > 0
          ? 'mixed'
          : repeatExportCount > 0 && initialExportCount === 0
            ? 'repeat'
            : previewCount > 0 && initialExportCount === 0 && repeatExportCount === 0
              ? 'preview'
              : 'initial';
      const batchIsRepeat = batchComposition === 'repeat';
      const distinctPriorExportIds = Array.from(
        new Set(
          Array.from(classByTimesheetId.values())
            .map((c) => c.priorExportId)
            .filter((id): id is string => Boolean(id))
        )
      );
      const batchPriorExportId =
        distinctPriorExportIds.length === 1 ? distinctPriorExportIds[0]! : null;

      const now = new Date();
      const fingerprintPayload = {
        branchId: branchId ?? null,
        periodStart: request.query.periodStart ?? null,
        periodEnd: request.query.periodEnd ?? null,
        includeUnapproved,
        isPreviewOnly,
        items: rows.map((r) => ({
          id: r.id,
          periodStart: r.periodStart,
          periodEnd: r.periodEnd,
          revisionNumber: r.revisionNumber,
          regularMinutes: r.regularMinutes,
          overtimeMinutes: r.overtimeMinutes,
          approvedTipCents: r.approvedTipCents
        }))
      };
      const exportFingerprint = crypto
        .createHash('sha256')
        .update(JSON.stringify(fingerprintPayload))
        .digest('hex')
        .slice(0, 32);

      const [batch] = await tx
        .insert(staffTimesheetExports)
        .values({
          merchantId,
          branchId: branchId ?? null,
          periodStart: request.query.periodStart ?? null,
          periodEnd: request.query.periodEnd ?? null,
          format,
          includeUnapproved,
          exportFingerprint,
          batchComposition,
          initialExportCount,
          repeatExportCount,
          previewCount,
          isRepeatExport: batchIsRepeat,
          priorExportId: batchPriorExportId,
          timesheetCount: rows.length,
          exportedByUserId: scoped.staff.staffUserId
        })
        .returning();

      const insertedItemRows: Array<typeof staffTimesheetExportItems.$inferSelect> = [];
      for (const r of rows) {
        const cls = classByTimesheetId.get(r.id)!;
        const isPreviewRow = cls.exportKind === 'preview_draft';
        const nextStatus = !isPreviewRow && r.status === 'approved' ? 'exported' : r.status;

        if (!isPreviewRow) {
          await tx
            .update(staffTimesheets)
            .set({
              status: nextStatus,
              exportedAt: r.exportedAt ?? now,
              exportCount: r.exportCount + 1,
              lastExportBatchId: batch!.id,
              updatedAt: now
            })
            .where(eq(staffTimesheets.id, r.id));
        }

        const [insertedItem] = await tx
          .insert(staffTimesheetExportItems)
          .values({
            merchantId,
            exportId: batch!.id,
            timesheetId: r.id,
            membershipId: r.membershipId,
            periodStart: r.periodStart,
            periodEnd: r.periodEnd,
            revisionNumber: r.revisionNumber,
            statusSnapshot: nextStatus,
            exportKind: cls.exportKind,
            isRepeatExport: cls.isRepeatExport,
            priorExportId: cls.priorExportId,
            replacesRevisionNumber: cls.replacesRevisionNumber,
            replacedExportId: cls.replacedExportId,
            regularMinutes: r.regularMinutes,
            overtimeMinutes: r.overtimeMinutes,
            approvedTipCents: r.approvedTipCents,
            snapshotJson: {
              paidBreakMinutes: r.paidBreakMinutes,
              unpaidBreakMinutes: r.unpaidBreakMinutes,
              lateMinutes: r.lateMinutes,
              shiftCount: r.shiftCount,
              correctionCount: r.correctionCount,
              overlapReviewStatus: r.overlapReviewStatus,
              replacesRevisionNumber: cls.replacesRevisionNumber,
              replacedExportId: cls.replacedExportId
            }
          })
          .returning();
        insertedItemRows.push(insertedItem!);
      }

      const refreshedRows =
        rows.length > 0
          ? await tx
              .select()
              .from(staffTimesheets)
              .where(inArray(staffTimesheets.id, rows.map((r) => r.id)))
          : [];
      const sortedRefreshed = [...refreshedRows].sort((a, b) =>
        a.periodStart !== b.periodStart
          ? a.periodStart.localeCompare(b.periodStart)
          : a.membershipId.localeCompare(b.membershipId)
      );
      const baseDtos = await mapTimesheetDtos(tx, merchantId, sortedRefreshed);
      const exportRows: StaffTimesheetExportRowDto[] = baseDtos.map((dto) => {
        const cls = classByTimesheetId.get(dto.id)!;
        return {
          ...dto,
          exportKind: cls.exportKind,
          rowExportStatus: cls.rowExportStatus,
          isRepeatExport: cls.isRepeatExport,
          priorExportId: cls.priorExportId,
          replacesRevisionNumber: cls.replacesRevisionNumber,
          replacedExportId: cls.replacedExportId
        };
      });
      const itemDtos = exportRows.map((row) => {
        const raw = insertedItemRows.find((i) => i.timesheetId === row.id)!;
        return mapExportItemDto(raw, row.staffName);
      });
      return { batch: batch!, exportRows, itemDtos, now };
    });

    await recordAuditLog(db, {
      merchantId,
      branchId: branchId ?? null,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.timesheets.exported',
      targetType: 'staff_timesheets',
      targetId: exportResult.batch.id,
      metadata: {
        format,
        exportBatchId: exportResult.batch.id,
        exportFingerprint: exportResult.batch.exportFingerprint,
        batchComposition: exportResult.batch.batchComposition,
        initialExportCount: exportResult.batch.initialExportCount,
        repeatExportCount: exportResult.batch.repeatExportCount,
        previewCount: exportResult.batch.previewCount,
        isRepeatExport: exportResult.batch.isRepeatExport,
        priorExportId: exportResult.batch.priorExportId,
        count: exportResult.exportRows.length
      }
    });

    reply
      .header('X-Payroll-Export-Batch-Id', exportResult.batch.id)
      .header('X-Payroll-Export-Fingerprint', exportResult.batch.exportFingerprint)
      .header('X-Payroll-Batch-Composition', exportResult.batch.batchComposition)
      .header('X-Payroll-Repeat-Export', exportResult.batch.isRepeatExport ? 'true' : 'false');
    if (exportResult.batch.priorExportId) {
      reply.header('X-Payroll-Prior-Batch-Id', exportResult.batch.priorExportId);
    }

    if (format === 'csv') {
      const headers = [
        'Export Batch ID',
        'Export Fingerprint',
        'Batch Composition',
        'Repeat Download',
        'Prior Batch ID',
        'Replaces Revision',
        'Replaced Batch ID',
        'Timesheet ID',
        'Period Key',
        'Branch',
        'Staff Name',
        'Role',
        'Period Start',
        'Period End',
        'Status',
        'Revision',
        'Overlap Review Status',
        'Regular Hours',
        'Overtime Hours',
        'Paid Break Min',
        'Unpaid Break Min',
        'Late Min',
        'Corrections',
        'Register Sessions (Context)',
        'Register Discrepancies (Context)',
        'Approved Tips USD',
        'Disclaimer'
      ];
      const csvLines = [headers.map(escapeCsvCell).join(',')];
      for (const r of exportResult.exportRows) {
        const periodKey = `${r.periodStart}..${r.periodEnd}#rev${r.revisionNumber}`;
        csvLines.push(
          [
            exportResult.batch.id,
            exportResult.batch.exportFingerprint,
            exportResult.batch.batchComposition.toUpperCase(),
            r.rowExportStatus,
            r.priorExportId ?? '',
            r.replacesRevisionNumber ?? '',
            r.replacedExportId ?? '',
            r.id,
            periodKey,
            r.branchName,
            r.staffName,
            r.roleKey,
            r.periodStart,
            r.periodEnd,
            r.status,
            r.revisionNumber,
            r.overlapReviewStatus,
            (r.regularMinutes / 60).toFixed(2),
            (r.overtimeMinutes / 60).toFixed(2),
            r.paidBreakMinutes,
            r.unpaidBreakMinutes,
            r.lateMinutes,
            r.correctionCount,
            r.linkedRegisterSessionsCount,
            r.registerDiscrepancyCount,
            (r.approvedTipCents / 100).toFixed(2),
            PAYROLL_EXPORT_DISCLAIMER
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }

      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="kampot-timesheets-${request.query.periodStart ?? 'export'}-${exportResult.batch.exportFingerprint.slice(0, 8)}.csv"`
        )
        .send(csvLines.join('\n'));
    }

    return {
      exportBatch: mapExportBatchDto(exportResult.batch, exportResult.itemDtos),
      batchComposition: exportResult.batch.batchComposition,
      initialExportCount: exportResult.batch.initialExportCount,
      repeatExportCount: exportResult.batch.repeatExportCount,
      previewCount: exportResult.batch.previewCount,
      isRepeatExport: exportResult.batch.isRepeatExport,
      priorExportId: exportResult.batch.priorExportId,
      exportedAt: exportResult.now.toISOString(),
      payrollDisclaimer: PAYROLL_EXPORT_DISCLAIMER,
      rows: exportResult.exportRows
    };
  });

  fastify.get<{
    Querystring: { branchId: string; periodStart: string; periodEnd: string };
  }>('/api/staff/ops/tips/reconciliation', async (request, reply) => {
    const branchId = parseUuid(request.query.branchId, 'branchId');
    const periodStart = request.query.periodStart?.trim();
    const periodEnd = request.query.periodEnd?.trim();
    if (!periodStart || !periodEnd || periodEnd < periodStart) {
      throw badRequest('INVALID_PERIOD', 'Provide valid periodStart and periodEnd dates.');
    }

    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.payroll.manage',
      branchId
    });
    if (!scoped) return;

    const policy = await getOrCreateStaffOpsPolicy(db, scoped.merchant.merchantId);
    const preview = await computeBranchTipReconciliation(
      db,
      scoped.merchant.merchantId,
      branchId,
      periodStart,
      periodEnd,
      policy.branchTimezone
    );
    return { preview };
  });

  fastify.post('/api/staff/ops/tips/pools', async (request, reply) => {
    const body = parseBody(createTipPoolSchema, request.body);
    if (body.periodEnd < body.periodStart) {
      throw badRequest('INVALID_PERIOD', 'periodEnd must be on or after periodStart.');
    }

    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.payroll.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;
    const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
    assertStagingStaffOpsAllowed(env, policy);

    const allocationMethod = body.allocationMethod ?? policy.defaultTipAllocationMethod;
    const eligibleRoleKeys =
      body.eligibleRoleKeys ??
      (Array.isArray(policy.tipEligibleRoleKeysJson)
        ? policy.tipEligibleRoleKeysJson
        : ['barista', 'cashier']);

    const createdPoolId = await (async () => {
      try {
        return await db.transaction(async (tx) => {
          const preview = await computeBranchTipReconciliation(
            tx,
            merchantId,
            body.branchId,
            body.periodStart,
            body.periodEnd,
            policy.branchTimezone
          );
          if (preview.eligibleOrders.length === 0 || preview.verifiedRealTipCents <= 0) {
            throw conflict(
              'NO_ELIGIBLE_VERIFIED_TIPS',
              'No unallocated staff-verified real orders with tips found in this branch period.'
            );
          }

          let recipients: Array<{
            membershipId: string;
            staffName: string;
            roleKey: string;
            workedMinutes: number;
            weight: number;
          }> = [];

          if (allocationMethod === 'individual') {
            if (!body.recipientMembershipId) {
              throw badRequest(
                'RECIPIENT_REQUIRED',
                'Select a recipient staff member for individual tip allocation.'
              );
            }
            const info = await assertStaffAuthorizedForBranch(
              db,
              merchantId,
              body.recipientMembershipId,
              body.branchId
            );
            recipients = [
              {
                membershipId: info.membership.id,
                staffName: info.membership.displayName,
                roleKey: info.roleKey,
                workedMinutes: 0,
                weight: 1
              }
            ];
          } else {
            const roster = await listScopedRosterMembers(db, merchantId, body.branchId);
            const roleSet = new Set(eligibleRoleKeys);
            const eligibleRoster = roster.filter((m) => roleSet.has(m.roleKey));
            if (eligibleRoster.length === 0) {
              throw conflict(
                'NO_ELIGIBLE_TIP_RECIPIENTS',
                'No active branch staff match the eligible tip roles.'
              );
            }

            const entries = await tx
              .select()
              .from(staffTimeEntries)
              .where(
                and(
                  eq(staffTimeEntries.merchantId, merchantId),
                  eq(staffTimeEntries.branchId, body.branchId),
                  gte(staffTimeEntries.localShiftDate, body.periodStart),
                  lte(staffTimeEntries.localShiftDate, body.periodEnd),
                  inArray(staffTimeEntries.status, ['clocked_out', 'corrected'])
                )
              );
            const workedByMember = new Map<string, number>();
            for (const e of entries) {
              workedByMember.set(
                e.membershipId,
                (workedByMember.get(e.membershipId) ?? 0) + Math.max(0, e.totalWorkedMinutes)
              );
            }

            recipients = eligibleRoster
              .map((m) => {
                const mins = workedByMember.get(m.membershipId) ?? 0;
                return {
                  membershipId: m.membershipId,
                  staffName: m.displayName,
                  roleKey: m.roleKey,
                  workedMinutes: mins,
                  weight: allocationMethod === 'hours_worked' ? mins : 1
                };
              })
              .filter((r) => (allocationMethod === 'hours_worked' ? r.workedMinutes > 0 : true));

            if (recipients.length === 0) {
              recipients = eligibleRoster.map((m) => ({
                membershipId: m.membershipId,
                staffName: m.displayName,
                roleKey: m.roleKey,
                workedMinutes: 0,
                weight: 1
              }));
            }
          }

          const allocated = allocateIntegerCents(
            preview.verifiedRealTipCents,
            recipients.map((r) => ({ id: r.membershipId, weight: r.weight }))
          );
          const allocatedById = new Map(allocated.map((a) => [a.id, a.allocatedCents]));

          const [pool] = await tx
            .insert(tipPools)
            .values({
              merchantId,
              branchId: body.branchId,
              periodStart: body.periodStart,
              periodEnd: body.periodEnd,
              allocationMethod,
              status: 'draft',
              grossVerifiedTipCents: preview.verifiedRealTipCents,
              excludedSandboxTipCents: preview.excludedSandboxTipCents,
              excludedServiceChargeCents: preview.serviceChargeCentsExcludedFromTips,
              netDistributableTipCents: preview.verifiedRealTipCents,
              sourceOrderCount: preview.eligibleOrders.length,
              payoutStatus: 'external_payroll_export_only',
              note: body.note ?? null,
              createdByUserId: scoped.staff.staffUserId
            })
            .returning();

          await tx.insert(tipPoolSourceOrders).values(
            preview.eligibleOrders.map((o) => ({
              merchantId,
              poolId: pool!.id,
              orderId: o.orderId,
              orderNumber: o.orderNumber,
              branchId: o.branchId,
              paymentMethod: o.paymentMethod,
              tipCents: o.tipCents,
              serviceChargeCentsExcluded: o.serviceChargeCentsExcluded,
              totalCents: o.totalCents,
              verifiedAt: o.verifiedAt ? new Date(o.verifiedAt) : null,
              isActive: true
            }))
          );

          await tx.insert(tipPoolAllocations).values(
            recipients.map((r) => {
              const cents = allocatedById.get(r.membershipId) ?? 0;
              const shareBps =
                preview.verifiedRealTipCents > 0
                  ? Math.round((cents * 10000) / preview.verifiedRealTipCents)
                  : 0;
              return {
                merchantId,
                poolId: pool!.id,
                membershipId: r.membershipId,
                staffNameSnapshot: r.staffName,
                roleKeySnapshot: r.roleKey,
                eligibleWorkedMinutes: r.workedMinutes,
                shareBps,
                baseAllocatedCents: cents,
                adjustmentCents: 0,
                finalAllocatedCents: cents
              };
            })
          );

          return pool!.id;
        });
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw conflict(
            'ORDER_TIP_ALREADY_ALLOCATED',
            'One or more orders were already claimed by another active tip pool.'
          );
        }
        throw err;
      }
    })();

    const [createdPool] = await db
      .select()
      .from(tipPools)
      .where(eq(tipPools.id, createdPoolId))
      .limit(1);

    await recordAuditLog(db, {
      merchantId,
      branchId: body.branchId,
      actorUserId: scoped.staff.staffUserId,
      actorType: 'merchant_staff',
      action: 'staff_ops.tip_pool.created',
      targetType: 'tip_pools',
      targetId: createdPoolId,
      metadata: {
        allocationMethod,
        grossVerifiedTipCents: createdPool!.grossVerifiedTipCents,
        excludedSandboxTipCents: createdPool!.excludedSandboxTipCents,
        excludedServiceChargeCents: createdPool!.excludedServiceChargeCents
      }
    });

    const [dto] = await mapTipPoolDtos(db, merchantId, [createdPool!]);
    return reply.status(201).send({ tipPool: dto });
  });

  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/tips/pools',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { tipPools: [] };
      }

      const rows = await db
        .select()
        .from(tipPools)
        .where(
          and(
            eq(tipPools.merchantId, merchantId),
            ...(branchId
              ? [eq(tipPools.branchId, branchId)]
              : scoped.access.branchScopeMode === 'selected_branches'
                ? [inArray(tipPools.branchId, scoped.access.allowedBranchIds)]
                : [])
          )
        )
        .orderBy(desc(tipPools.createdAt))
        .limit(100);

      return { tipPools: await mapTipPoolDtos(db, merchantId, rows) };
    }
  );

  fastify.get<{ Params: { poolId: string } }>(
    '/api/staff/ops/tips/pools/:poolId',
    async (request, reply) => {
      const poolId = parseUuid(request.params.poolId, 'poolId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage'
      });
      if (!scoped) return;

      const [pool] = await db
        .select()
        .from(tipPools)
        .where(and(eq(tipPools.id, poolId), eq(tipPools.merchantId, scoped.merchant.merchantId)))
        .limit(1);
      if (!pool) throw notFound('TIP_POOL_NOT_FOUND', 'Tip pool not found.');
      canActorAccessBranchOrThrow(scoped.access, pool.branchId);

      const [dto] = await mapTipPoolDtos(db, scoped.merchant.merchantId, [pool]);
      return { tipPool: dto };
    }
  );

  fastify.get('/api/staff/ops/my/tips', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const myAllocs = await db
      .select({ poolId: tipPoolAllocations.poolId })
      .from(tipPoolAllocations)
      .where(
        and(
          eq(tipPoolAllocations.merchantId, merchantId),
          eq(tipPoolAllocations.membershipId, scoped.access.membershipId)
        )
      );
    const poolIds = Array.from(new Set(myAllocs.map((a) => a.poolId)));
    if (poolIds.length === 0) {
      return { tipPools: [] };
    }

    const pools = await db
      .select()
      .from(tipPools)
      .where(
        and(
          eq(tipPools.merchantId, merchantId),
          inArray(tipPools.id, poolIds),
          ne(tipPools.status, 'voided')
        )
      )
      .orderBy(desc(tipPools.createdAt));

    return {
      tipPools: await mapTipPoolDtos(db, merchantId, pools, scoped.access.membershipId)
    };
  });

  fastify.post<{ Params: { poolId: string } }>(
    '/api/staff/ops/tips/pools/:poolId/adjustments',
    async (request, reply) => {
      const poolId = parseUuid(request.params.poolId, 'poolId');
      const body = parseBody(createTipAdjustmentSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const updatedPool = await db.transaction(async (tx) => {
        const [pool] = await tx
          .select()
          .from(tipPools)
          .where(and(eq(tipPools.id, poolId), eq(tipPools.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!pool) throw notFound('TIP_POOL_NOT_FOUND', 'Tip pool not found.');
        canActorAccessBranchOrThrow(scoped.access, pool.branchId);
        if (pool.status !== 'draft') {
          throw conflict(
            'TIP_POOL_ALREADY_APPROVED',
            'Approved or voided tip pools cannot be adjusted directly.'
          );
        }

        const memberInfo = await assertStaffAuthorizedForBranch(
          db,
          merchantId,
          body.membershipId,
          pool.branchId
        );

        const [existingAlloc] = await tx
          .select()
          .from(tipPoolAllocations)
          .where(
            and(
              eq(tipPoolAllocations.poolId, poolId),
              eq(tipPoolAllocations.membershipId, body.membershipId)
            )
          )
          .for('update')
          .limit(1);

        const base = existingAlloc?.baseAllocatedCents ?? 0;
        const nextAdj = (existingAlloc?.adjustmentCents ?? 0) + body.deltaCents;
        const nextFinal = base + nextAdj;
        if (nextFinal < 0) {
          throw badRequest(
            'NEGATIVE_TIP_ALLOCATION',
            'Adjustment would make staff member tip allocation negative.'
          );
        }

        if (existingAlloc) {
          await tx
            .update(tipPoolAllocations)
            .set({
              adjustmentCents: nextAdj,
              finalAllocatedCents: nextFinal
            })
            .where(eq(tipPoolAllocations.id, existingAlloc.id));
        } else {
          await tx.insert(tipPoolAllocations).values({
            merchantId,
            poolId,
            membershipId: body.membershipId,
            staffNameSnapshot: memberInfo.membership.displayName,
            roleKeySnapshot: memberInfo.roleKey,
            eligibleWorkedMinutes: 0,
            shareBps: 0,
            baseAllocatedCents: 0,
            adjustmentCents: nextAdj,
            finalAllocatedCents: nextFinal
          });
        }

        await tx.insert(tipAdjustments).values({
          merchantId,
          poolId,
          membershipId: body.membershipId,
          staffNameSnapshot: memberInfo.membership.displayName,
          deltaCents: body.deltaCents,
          reason: body.reason,
          actorUserId: scoped.staff.staffUserId
        });

        const allAllocs = await tx
          .select({ finalAllocatedCents: tipPoolAllocations.finalAllocatedCents })
          .from(tipPoolAllocations)
          .where(eq(tipPoolAllocations.poolId, poolId));
        const nextNet = allAllocs.reduce((acc, a) => acc + a.finalAllocatedCents, 0);

        const [savedPool] = await tx
          .update(tipPools)
          .set({ netDistributableTipCents: nextNet, updatedAt: new Date() })
          .where(eq(tipPools.id, poolId))
          .returning();
        return savedPool!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updatedPool.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.tip_pool.adjusted',
        targetType: 'tip_pools',
        targetId: poolId,
        metadata: {
          membershipId: body.membershipId,
          deltaCents: body.deltaCents,
          reason: body.reason
        }
      });

      const [dto] = await mapTipPoolDtos(db, merchantId, [updatedPool]);
      return { tipPool: dto };
    }
  );

  fastify.post<{ Params: { poolId: string } }>(
    '/api/staff/ops/tips/pools/:poolId/approve',
    async (request, reply) => {
      const poolId = parseUuid(request.params.poolId, 'poolId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.payroll.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const approvedPool = await db.transaction(async (tx) => {
        const [pool] = await tx
          .select()
          .from(tipPools)
          .where(and(eq(tipPools.id, poolId), eq(tipPools.merchantId, merchantId)))
          .for('update')
          .limit(1);
        if (!pool) throw notFound('TIP_POOL_NOT_FOUND', 'Tip pool not found.');
        canActorAccessBranchOrThrow(scoped.access, pool.branchId);
        if (pool.status === 'voided') {
          throw conflict('TIP_POOL_VOIDED', 'Voided tip pool cannot be approved.');
        }

        const now = new Date();
        const [saved] =
          pool.status === 'approved'
            ? [pool]
            : await tx
                .update(tipPools)
                .set({
                  status: 'approved',
                  approvedByUserId: scoped.staff.staffUserId,
                  approvedAt: now,
                  updatedAt: now
                })
                .where(eq(tipPools.id, poolId))
                .returning();

        const allocs = await tx
          .select()
          .from(tipPoolAllocations)
          .where(eq(tipPoolAllocations.poolId, poolId))
          .for('update');

        for (const a of allocs) {
          const candidateSheets = await tx
            .select()
            .from(staffTimesheets)
            .where(
              and(
                eq(staffTimesheets.merchantId, merchantId),
                eq(staffTimesheets.branchId, pool.branchId),
                eq(staffTimesheets.membershipId, a.membershipId),
                lte(staffTimesheets.periodStart, pool.periodEnd),
                gte(staffTimesheets.periodEnd, pool.periodStart)
              )
            )
            .for('update');

          if (candidateSheets.length === 0) continue;

          const exactSheet = candidateSheets.find(
            (ts) => ts.periodStart === pool.periodStart && ts.periodEnd === pool.periodEnd
          );
          const targetSheet =
            exactSheet ?? (candidateSheets.length === 1 ? candidateSheets[0] : undefined);

          if (!targetSheet) {
            // Multiple overlapping timesheets without exact match: flag for review, never double-credit
            const note = `Approved tip pool (${pool.periodStart}..${pool.periodEnd}) overlaps multiple timesheet periods; assign single-period ownership.`;
            await tx
              .update(tipPoolAllocations)
              .set({ overlapReviewFlagged: true, overlapReviewNote: note })
              .where(eq(tipPoolAllocations.id, a.id));
            for (const sheet of candidateSheets) {
              if (sheet.overlapReviewStatus !== 'resolved') {
                await tx
                  .update(staffTimesheets)
                  .set({
                    overlapReviewStatus: 'ambiguous_overlap_review_required',
                    overlapReviewNote: note,
                    updatedAt: now
                  })
                  .where(eq(staffTimesheets.id, sheet.id));
              }
            }
            continue;
          }

          if (
            a.assignedTimesheetId &&
            a.assignedTimesheetId !== targetSheet.id
          ) {
            continue;
          }

          const partialOverlap = !exactSheet;
          const partialNote = partialOverlap
            ? `Tip pool (${pool.periodStart}..${pool.periodEnd}) only partially overlaps timesheet (${targetSheet.periodStart}..${targetSheet.periodEnd}); verify single-period ownership.`
            : null;

          await tx
            .update(tipPoolAllocations)
            .set({
              assignedTimesheetId: targetSheet.id,
              ...(partialOverlap
                ? { overlapReviewFlagged: true, overlapReviewNote: partialNote }
                : {})
            })
            .where(eq(tipPoolAllocations.id, a.id));

          const totalOwnedTipRows = await tx
            .select({ finalAllocatedCents: tipPoolAllocations.finalAllocatedCents })
            .from(tipPoolAllocations)
            .innerJoin(tipPools, eq(tipPools.id, tipPoolAllocations.poolId))
            .where(
              and(
                eq(tipPoolAllocations.merchantId, merchantId),
                eq(tipPoolAllocations.assignedTimesheetId, targetSheet.id),
                eq(tipPools.status, 'approved')
              )
            );
          const nextTipCents = totalOwnedTipRows.reduce(
            (sum, row) => sum + row.finalAllocatedCents,
            0
          );
          const tipChanged = targetSheet.approvedTipCents !== nextTipCents;
          const requiresReapproval =
            tipChanged &&
            (targetSheet.status === 'approved' || targetSheet.status === 'exported');

          await tx
            .update(staffTimesheets)
            .set({
              approvedTipCents: nextTipCents,
              ...(partialOverlap && targetSheet.overlapReviewStatus !== 'resolved'
                ? {
                    overlapReviewStatus: 'ambiguous_overlap_review_required',
                    overlapReviewNote: partialNote
                  }
                : {}),
              ...(requiresReapproval
                ? {
                    status: 'needs_reapproval',
                    revisionNumber: targetSheet.revisionNumber + 1
                  }
                : {}),
              updatedAt: now
            })
            .where(eq(staffTimesheets.id, targetSheet.id));
        }

        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: approvedPool.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.tip_pool.approved',
        targetType: 'tip_pools',
        targetId: poolId,
        metadata: {
          netDistributableTipCents: approvedPool.netDistributableTipCents,
          payoutStatus: approvedPool.payoutStatus
        }
      });

      const [dto] = await mapTipPoolDtos(db, merchantId, [approvedPool]);
      return { tipPool: dto };
    }
  );
}
