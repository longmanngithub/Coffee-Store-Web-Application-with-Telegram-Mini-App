import crypto from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  correctTimeEntrySchema,
  createKioskTerminalSchema,
  evaluateTimeEntryMetrics,
  recordKioskTimePunchSchema,
  recordSelfTimePunchSchema,
  setStaffKioskCredentialSchema,
  type StaffKioskRosterMemberDto,
  type StaffKioskTerminalDto,
  type StaffKioskTerminalRosterDto,
  type StaffTimeEntryCorrectionDto,
  type StaffTimeEntryDto,
  type StaffTimePunchDto,
  type TimePunchSource,
  type TimePunchType
} from '@coffee/shared';
import type { AppEnv } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { merchantMemberships } from '../../db/platformTenancySchema.js';
import { posRegisterSessions } from '../../db/operationsPosSchema.js';
import {
  staffKioskCredentials,
  staffKioskTerminals,
  staffShifts,
  staffTimeEntries,
  staffTimeEntryCorrections,
  staffTimePunches,
  staffTimesheets
} from '../../db/staffOpsSchema.js';
import type { BetterAuthInstance } from '../../lib/auth.js';
import { hashPassword, hashToken, verifyPassword } from '../../lib/crypto.js';
import {
  AppError,
  badRequest,
  conflict,
  forbidden,
  notFound,
  unauthorized
} from '../../lib/errors.js';
import { parseBody, parseUuid } from '../../lib/validation.js';
import { requireScopedStaff } from '../access/guard.js';
import { recordAuditLog } from '../audit/logger.js';
import { checkDbRateLimit } from '../auth/sessionAndMfa.js';
import { requireActiveMerchant } from '../tenancy/resolver.js';
import {
  assertManagerCanAccessTargetStaff,
  assertStaffAuthorizedForBranch,
  assertStagingStaffOpsAllowed,
  canActorAccessBranchOrThrow,
  getOrCreateStaffOpsPolicy,
  listScopedRosterMembers,
  loadBranchNameMap
} from './helpers.js';

const SELF_PUNCH_MAX_CLOCK_SKEW_MS = 120_000;

export function resolveSelfPunchOccurredAt(
  rawOccurredAt: string | undefined,
  now: Date,
  nodeEnv: string
): Date {
  if (!rawOccurredAt) {
    return now;
  }
  const parsed = new Date(rawOccurredAt);
  if (Number.isNaN(parsed.getTime())) {
    throw badRequest('INVALID_PUNCH_TIME', 'Invalid punch timestamp.');
  }
  if (nodeEnv === 'test') {
    return parsed;
  }
  if (Math.abs(parsed.getTime() - now.getTime()) > SELF_PUNCH_MAX_CLOCK_SKEW_MS) {
    throw badRequest(
      'INVALID_PUNCH_TIME',
      'Self-service punches must use current server time.'
    );
  }
  return now;
}

async function requireKioskTerminal(
  db: AppDb,
  merchantId: string,
  headers: Record<string, string | string[] | undefined>
): Promise<typeof staffKioskTerminals.$inferSelect> {
  const rawKioskToken =
    typeof headers['x-kiosk-token'] === 'string' ? headers['x-kiosk-token'].trim() : '';
  if (!rawKioskToken) {
    throw unauthorized('KIOSK_AUTH_REQUIRED', 'Valid X-Kiosk-Token terminal header is required.');
  }

  const [terminal] = await db
    .select()
    .from(staffKioskTerminals)
    .where(
      and(
        eq(staffKioskTerminals.merchantId, merchantId),
        eq(staffKioskTerminals.tokenHash, hashToken(rawKioskToken))
      )
    )
    .limit(1);
  if (!terminal) {
    throw unauthorized('INVALID_KIOSK_TOKEN', 'Invalid kiosk terminal token.');
  }
  if (!terminal.isActive) {
    throw forbidden('KIOSK_TERMINAL_DISABLED', 'This branch kiosk terminal is deactivated.');
  }
  return terminal;
}

const MAX_KIOSK_PIN_FAILURES = 5;
const KIOSK_LOCKOUT_MS = 15 * 60_000;

function isPgUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code ??
    (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === '23505';
}

async function mapTimeEntryDtos(
  db: AppDb,
  merchantId: string,
  rows: Array<typeof staffTimeEntries.$inferSelect>
): Promise<StaffTimeEntryDto[]> {
  if (rows.length === 0) return [];
  const entryIds = rows.map((r) => r.id);
  const memberIds = Array.from(new Set(rows.map((r) => r.membershipId)));

  const [branchMap, memberRows, punchRows, correctionRows] = await Promise.all([
    loadBranchNameMap(db, merchantId),
    db
      .select({ id: merchantMemberships.id, displayName: merchantMemberships.displayName })
      .from(merchantMemberships)
      .where(inArray(merchantMemberships.id, memberIds)),
    db
      .select()
      .from(staffTimePunches)
      .where(inArray(staffTimePunches.timeEntryId, entryIds))
      .orderBy(asc(staffTimePunches.recordedAt)),
    db
      .select()
      .from(staffTimeEntryCorrections)
      .where(inArray(staffTimeEntryCorrections.timeEntryId, entryIds))
      .orderBy(asc(staffTimeEntryCorrections.createdAt))
  ]);

  const memberMap = new Map(memberRows.map((m) => [m.id, m.displayName]));
  const punchesByEntry = new Map<string, StaffTimePunchDto[]>();
  for (const p of punchRows) {
    const list = punchesByEntry.get(p.timeEntryId) ?? [];
    list.push({
      id: p.id,
      timeEntryId: p.timeEntryId,
      punchType: p.punchType,
      punchSource: p.punchSource,
      kioskTerminalId: p.kioskTerminalId,
      recordedAt: p.recordedAt.toISOString(),
      idempotencyKey: p.idempotencyKey,
      isImmutableOriginal: true,
      note: p.note
    });
    punchesByEntry.set(p.timeEntryId, list);
  }

  const correctionsByEntry = new Map<string, StaffTimeEntryCorrectionDto[]>();
  for (const c of correctionRows) {
    const list = correctionsByEntry.get(c.timeEntryId) ?? [];
    list.push({
      id: c.id,
      timeEntryId: c.timeEntryId,
      correctedByUserId: c.correctedByUserId,
      correctedByName: c.correctedByName,
      reason: c.reason,
      previousStateJson: c.previousStateJson,
      newStateJson: c.newStateJson,
      createdAt: c.createdAt.toISOString()
    });
    correctionsByEntry.set(c.timeEntryId, list);
  }

  return rows.map((r) => ({
    id: r.id,
    merchantId: r.merchantId,
    branchId: r.branchId,
    branchName: branchMap.get(r.branchId) ?? 'Kampot Coffee Branch',
    membershipId: r.membershipId,
    staffName: memberMap.get(r.membershipId) ?? 'Staff Member',
    shiftId: r.shiftId,
    linkedRegisterSessionId: r.linkedRegisterSessionId,
    localShiftDate: r.localShiftDate,
    endLocalShiftDate: r.endLocalShiftDate,
    isOvernight: r.isOvernight,
    status: r.status,
    clockInAt: r.clockInAt.toISOString(),
    clockOutAt: r.clockOutAt?.toISOString() ?? null,
    breakMinutes: r.breakMinutes,
    paidBreakMinutes: r.paidBreakMinutes,
    unpaidBreakMinutes: r.unpaidBreakMinutes,
    totalWorkedMinutes: r.totalWorkedMinutes,
    regularMinutes: r.regularMinutes,
    overtimeMinutes: r.overtimeMinutes,
    lateMinutes: r.lateMinutes,
    missedClockOutFlag: r.missedClockOutFlag,
    correctionCount: r.correctionCount,
    assignedTimesheetId: r.assignedTimesheetId ?? null,
    legacyOverlapFlagged: r.legacyOverlapFlagged,
    legacyOverlapNote: r.legacyOverlapNote ?? null,
    punches: punchesByEntry.get(r.id) ?? [],
    corrections: correctionsByEntry.get(r.id) ?? [],
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString()
  }));
}

async function executeStaffTimePunch(
  db: AppDb,
  env: AppEnv,
  params: {
    merchantId: string;
    branchId: string;
    membershipId: string;
    actorUserId: string | null;
    punchType: TimePunchType;
    punchSource: TimePunchSource;
    kioskTerminalId?: string | null;
    shiftId?: string;
    linkedRegisterSessionId?: string;
    idempotencyKey: string;
    note?: string;
    occurredAt?: Date;
  }
): Promise<{
  idempotentReplay: boolean;
  entry: StaffTimeEntryDto;
  punch: typeof staffTimePunches.$inferSelect;
}> {
  const policy = await getOrCreateStaffOpsPolicy(db, params.merchantId);
  assertStagingStaffOpsAllowed(env, policy);

  const now = params.occurredAt ?? new Date();

  const txResult = await (async () => {
    try {
      return await db.transaction(async (tx) => {
        const [existingIdem] = await tx
          .select()
          .from(staffTimePunches)
          .where(
            and(
              eq(staffTimePunches.merchantId, params.merchantId),
              eq(staffTimePunches.idempotencyKey, params.idempotencyKey)
            )
          )
          .limit(1);

        if (existingIdem) {
          const [entryRow] = await tx
            .select()
            .from(staffTimeEntries)
            .where(eq(staffTimeEntries.id, existingIdem.timeEntryId))
            .limit(1);
          return {
            idempotentReplay: true as const,
            entryRow: entryRow!,
            punchRow: existingIdem
          };
        }

        await tx
          .select({ id: merchantMemberships.id })
          .from(merchantMemberships)
          .where(eq(merchantMemberships.id, params.membershipId))
          .for('update');

        const [recheckedIdem] = await tx
          .select()
          .from(staffTimePunches)
          .where(
            and(
              eq(staffTimePunches.merchantId, params.merchantId),
              eq(staffTimePunches.idempotencyKey, params.idempotencyKey)
            )
          )
          .limit(1);
        if (recheckedIdem) {
          const [entryRow] = await tx
            .select()
            .from(staffTimeEntries)
            .where(eq(staffTimeEntries.id, recheckedIdem.timeEntryId))
            .limit(1);
          return {
            idempotentReplay: true as const,
            entryRow: entryRow!,
            punchRow: recheckedIdem
          };
        }

        if (params.linkedRegisterSessionId) {
          const [reg] = await tx
            .select({ id: posRegisterSessions.id })
            .from(posRegisterSessions)
            .where(
              and(
                eq(posRegisterSessions.id, params.linkedRegisterSessionId),
                eq(posRegisterSessions.merchantId, params.merchantId),
                eq(posRegisterSessions.branchId, params.branchId)
              )
            )
            .limit(1);
          if (!reg) {
            throw notFound(
              'REGISTER_SESSION_NOT_FOUND',
              'Linked POS register session was not found at this branch.'
            );
          }
        }

        const [latestSameType] = await tx
          .select()
          .from(staffTimePunches)
          .where(
            and(
              eq(staffTimePunches.merchantId, params.merchantId),
              eq(staffTimePunches.membershipId, params.membershipId),
              eq(staffTimePunches.punchType, params.punchType)
            )
          )
          .orderBy(desc(staffTimePunches.recordedAt))
          .limit(1);

        if (
          latestSameType &&
          Math.abs(now.getTime() - latestSameType.recordedAt.getTime()) <
            policy.duplicatePunchWindowSeconds * 1000
        ) {
          throw conflict(
            'DUPLICATE_PUNCH_BLOCKED',
            `Duplicate ${params.punchType} punch within ${policy.duplicatePunchWindowSeconds}s window was blocked.`
          );
        }

        const [activeEntry] = await tx
          .select()
          .from(staffTimeEntries)
          .where(
            and(
              eq(staffTimeEntries.merchantId, params.merchantId),
              eq(staffTimeEntries.membershipId, params.membershipId),
              inArray(staffTimeEntries.status, ['clocked_in', 'on_break'])
            )
          )
          .for('update')
          .limit(1);

        let entryRow: typeof staffTimeEntries.$inferSelect;

        if (params.punchType === 'clock_in') {
          if (activeEntry) {
            throw conflict(
              'ALREADY_CLOCKED_IN',
              'Staff member already has an active open time entry.'
            );
          }

          let matchedShift: typeof staffShifts.$inferSelect | undefined;
          if (params.shiftId) {
            const [s] = await tx
              .select()
              .from(staffShifts)
              .where(
                and(
                  eq(staffShifts.id, params.shiftId),
                  eq(staffShifts.merchantId, params.merchantId),
                  eq(staffShifts.branchId, params.branchId),
                  eq(staffShifts.membershipId, params.membershipId)
                )
              )
              .limit(1);
            if (!s) throw notFound('SHIFT_NOT_FOUND', 'Assigned shift not found at this branch.');
            matchedShift = s;
          } else {
            const candidateShifts = await tx
              .select()
              .from(staffShifts)
              .where(
                and(
                  eq(staffShifts.merchantId, params.merchantId),
                  eq(staffShifts.branchId, params.branchId),
                  eq(staffShifts.membershipId, params.membershipId),
                  eq(staffShifts.status, 'published')
                )
              )
              .orderBy(asc(staffShifts.startsAt));
            matchedShift = candidateShifts.find(
              (s) => Math.abs(s.startsAt.getTime() - now.getTime()) <= 6 * 60 * 60_000
            );
          }

          const metrics = evaluateTimeEntryMetrics({
            scheduledStartAt: matchedShift?.startsAt ?? null,
            scheduledEndAt: matchedShift?.endsAt ?? null,
            clockInAt: now,
            clockOutAt: null,
            breakMinutes: 0,
            lateGraceMinutes: policy.lateGraceMinutes,
            paidBreakThresholdMinutes: policy.paidBreakThresholdMinutes,
            deductUnpaidBreakMinutes: policy.deductUnpaidBreakMinutes,
            dailyOvertimeThresholdMinutes: policy.dailyOvertimeThresholdMinutes,
            missedPunchAlertAfterMinutes: policy.missedPunchAlertAfterMinutes,
            now,
            timeZone: policy.branchTimezone
          });

          const [createdEntry] = await tx
            .insert(staffTimeEntries)
            .values({
              merchantId: params.merchantId,
              branchId: params.branchId,
              membershipId: params.membershipId,
              shiftId: matchedShift?.id ?? null,
              linkedRegisterSessionId: params.linkedRegisterSessionId ?? null,
              localShiftDate: metrics.localShiftDate,
              endLocalShiftDate: null,
              isOvernight: metrics.isOvernight,
              status: 'clocked_in',
              clockInAt: now,
              lateMinutes: metrics.lateMinutes,
              missedClockOutFlag: false
            })
            .returning();
          entryRow = createdEntry!;
        } else {
          if (!activeEntry) {
            throw conflict('NOT_CLOCKED_IN', 'No active clock-in entry found to update.');
          }
          if (activeEntry.branchId !== params.branchId) {
            throw conflict(
              'WRONG_BRANCH_CLOCK_OUT',
              'Active shift is clocked in at a different branch.'
            );
          }

          if (params.punchType === 'break_start') {
            if (activeEntry.status === 'on_break') {
              throw conflict('ALREADY_ON_BREAK', 'Break has already started.');
            }
            const [updated] = await tx
              .update(staffTimeEntries)
              .set({
                status: 'on_break',
                activeBreakStartedAt: now,
                updatedAt: now
              })
              .where(eq(staffTimeEntries.id, activeEntry.id))
              .returning();
            entryRow = updated!;
          } else if (params.punchType === 'break_end') {
            if (activeEntry.status !== 'on_break' || !activeEntry.activeBreakStartedAt) {
              throw conflict('NOT_ON_BREAK', 'Staff member is not currently on break.');
            }
            const addedBreak = Math.max(
              1,
              Math.round((now.getTime() - activeEntry.activeBreakStartedAt.getTime()) / 60_000)
            );
            const nextBreakMinutes = activeEntry.breakMinutes + addedBreak;
            const [updated] = await tx
              .update(staffTimeEntries)
              .set({
                status: 'clocked_in',
                activeBreakStartedAt: null,
                breakMinutes: nextBreakMinutes,
                updatedAt: now
              })
              .where(eq(staffTimeEntries.id, activeEntry.id))
              .returning();
            entryRow = updated!;
          } else {
            // clock_out
            if (now.getTime() <= activeEntry.clockInAt.getTime()) {
              throw badRequest('INVALID_CLOCK_OUT_TIME', 'Clock-out time must be after clock-in.');
            }
            let totalBreak = activeEntry.breakMinutes;
            if (activeEntry.status === 'on_break' && activeEntry.activeBreakStartedAt) {
              totalBreak += Math.max(
                0,
                Math.round((now.getTime() - activeEntry.activeBreakStartedAt.getTime()) / 60_000)
              );
            }

            let schedStart: Date | null = null;
            let schedEnd: Date | null = null;
            if (activeEntry.shiftId) {
              const [s] = await tx
                .select({ startsAt: staffShifts.startsAt, endsAt: staffShifts.endsAt })
                .from(staffShifts)
                .where(eq(staffShifts.id, activeEntry.shiftId))
                .limit(1);
              schedStart = s?.startsAt ?? null;
              schedEnd = s?.endsAt ?? null;
            }

            const metrics = evaluateTimeEntryMetrics({
              scheduledStartAt: schedStart,
              scheduledEndAt: schedEnd,
              clockInAt: activeEntry.clockInAt,
              clockOutAt: now,
              breakMinutes: totalBreak,
              lateGraceMinutes: policy.lateGraceMinutes,
              paidBreakThresholdMinutes: policy.paidBreakThresholdMinutes,
              deductUnpaidBreakMinutes: policy.deductUnpaidBreakMinutes,
              dailyOvertimeThresholdMinutes: policy.dailyOvertimeThresholdMinutes,
              missedPunchAlertAfterMinutes: policy.missedPunchAlertAfterMinutes,
              now,
              timeZone: policy.branchTimezone
            });

            const [updated] = await tx
              .update(staffTimeEntries)
              .set({
                status: 'clocked_out',
                clockOutAt: now,
                activeBreakStartedAt: null,
                linkedRegisterSessionId:
                  params.linkedRegisterSessionId ?? activeEntry.linkedRegisterSessionId,
                endLocalShiftDate: metrics.endLocalShiftDate,
                isOvernight: metrics.isOvernight,
                breakMinutes: totalBreak,
                paidBreakMinutes: metrics.paidBreakMinutes,
                unpaidBreakMinutes: metrics.unpaidBreakMinutes,
                totalWorkedMinutes: metrics.totalWorkedMinutes,
                regularMinutes: metrics.regularMinutes,
                overtimeMinutes: metrics.overtimeMinutes,
                missedClockOutFlag: false,
                updatedAt: now
              })
              .where(eq(staffTimeEntries.id, activeEntry.id))
              .returning();
            entryRow = updated!;

            if (activeEntry.shiftId) {
              await tx
                .update(staffShifts)
                .set({ status: 'completed', updatedAt: now })
                .where(eq(staffShifts.id, activeEntry.shiftId));
            }
          }
        }

        const [punchRow] = await tx
          .insert(staffTimePunches)
          .values({
            merchantId: params.merchantId,
            branchId: params.branchId,
            membershipId: params.membershipId,
            timeEntryId: entryRow.id,
            punchType: params.punchType,
            punchSource: params.punchSource,
            kioskTerminalId: params.kioskTerminalId ?? null,
            recordedAt: now,
            idempotencyKey: params.idempotencyKey,
            isImmutableOriginal: true,
            note: params.note ?? null
          })
          .returning();

        return {
          idempotentReplay: false as const,
          entryRow,
          punchRow: punchRow!
        };
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict(
          'ALREADY_CLOCKED_IN',
          'Concurrent punch rejected because an active time entry or punch key already exists.'
        );
      }
      throw err;
    }
  })();

  if (!txResult.idempotentReplay) {
    await recordAuditLog(db, {
      merchantId: params.merchantId,
      branchId: params.branchId,
      actorUserId: params.actorUserId,
      actorType: 'merchant_staff',
      action: `staff_ops.punch.${params.punchType}`,
      targetType: 'staff_time_entries',
      targetId: txResult.entryRow.id,
      metadata: {
        punchId: txResult.punchRow.id,
        punchSource: params.punchSource,
        membershipId: params.membershipId,
        idempotencyKey: params.idempotencyKey
      }
    });
  }

  const [entryDto] = await mapTimeEntryDtos(db, params.merchantId, [txResult.entryRow]);
  return {
    idempotentReplay: txResult.idempotentReplay,
    entry: entryDto!,
    punch: txResult.punchRow
  };
}

export function registerStaffOpsAttendanceRoutes(
  fastify: FastifyInstance,
  db: AppDb,
  env: AppEnv,
  betterAuth: BetterAuthInstance
): void {
  fastify.get<{ Querystring: { branchId?: string } }>(
    '/api/staff/ops/kiosk/terminals',
    async (request, reply) => {
      const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.schedules.manage',
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { terminals: [] };
      }

      const [rows, branchMap] = await Promise.all([
        db
          .select()
          .from(staffKioskTerminals)
          .where(
            and(
              eq(staffKioskTerminals.merchantId, merchantId),
              ...(branchId
                ? [eq(staffKioskTerminals.branchId, branchId)]
                : scoped.access.branchScopeMode === 'selected_branches'
                  ? [inArray(staffKioskTerminals.branchId, scoped.access.allowedBranchIds)]
                  : [])
            )
          )
          .orderBy(asc(staffKioskTerminals.terminalCode)),
        loadBranchNameMap(db, merchantId)
      ]);

      const terminals: StaffKioskTerminalDto[] = rows.map((t) => ({
        id: t.id,
        merchantId: t.merchantId,
        branchId: t.branchId,
        branchName: branchMap.get(t.branchId) ?? 'Kampot Coffee Branch',
        terminalCode: t.terminalCode,
        name: t.name,
        isActive: t.isActive,
        lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString()
      }));

      return { terminals };
    }
  );

  fastify.post('/api/staff/ops/kiosk/terminals', async (request, reply) => {
    const body = parseBody(createKioskTerminalSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.schedules.manage',
      branchId: body.branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    const rawToken = `ksk_${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = hashToken(rawToken);

    try {
      const [created] = await db
        .insert(staffKioskTerminals)
        .values({
          merchantId,
          branchId: body.branchId,
          terminalCode: body.terminalCode.toUpperCase(),
          name: body.name,
          tokenHash,
          isActive: true,
          createdByUserId: scoped.staff.staffUserId
        })
        .returning();

      const branchMap = await loadBranchNameMap(db, merchantId);
      await recordAuditLog(db, {
        merchantId,
        branchId: body.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.kiosk_terminal.created',
        targetType: 'staff_kiosk_terminals',
        targetId: created!.id,
        metadata: { terminalCode: created!.terminalCode }
      });

      return reply.status(201).send({
        terminal: {
          id: created!.id,
          merchantId: created!.merchantId,
          branchId: created!.branchId,
          branchName: branchMap.get(created!.branchId) ?? 'Kampot Coffee Branch',
          terminalCode: created!.terminalCode,
          name: created!.name,
          isActive: created!.isActive,
          lastUsedAt: null,
          createdAt: created!.createdAt.toISOString()
        },
        terminalToken: rawToken
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw conflict('KIOSK_CODE_EXISTS', 'A kiosk with this code already exists at this branch.');
      }
      throw err;
    }
  });

  fastify.post<{ Params: { terminalId: string } }>(
    '/api/staff/ops/kiosk/terminals/:terminalId/rotate',
    async (request, reply) => {
      const terminalId = parseUuid(request.params.terminalId, 'terminalId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.schedules.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [existing] = await db
        .select()
        .from(staffKioskTerminals)
        .where(
          and(
            eq(staffKioskTerminals.id, terminalId),
            eq(staffKioskTerminals.merchantId, merchantId)
          )
        )
        .limit(1);
      if (!existing) throw notFound('KIOSK_TERMINAL_NOT_FOUND', 'Kiosk terminal not found.');
      canActorAccessBranchOrThrow(scoped.access, existing.branchId);

      const rawToken = `ksk_${crypto.randomBytes(24).toString('hex')}`;
      await db
        .update(staffKioskTerminals)
        .set({ tokenHash: hashToken(rawToken), updatedAt: new Date() })
        .where(eq(staffKioskTerminals.id, terminalId));

      await recordAuditLog(db, {
        merchantId,
        branchId: existing.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.kiosk_terminal.token_rotated',
        targetType: 'staff_kiosk_terminals',
        targetId: terminalId
      });

      return { terminalId, terminalToken: rawToken };
    }
  );

  fastify.post<{ Params: { terminalId: string } }>(
    '/api/staff/ops/kiosk/terminals/:terminalId/revoke',
    async (request, reply) => {
      const terminalId = parseUuid(request.params.terminalId, 'terminalId');
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.schedules.manage'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const [existing] = await db
        .select()
        .from(staffKioskTerminals)
        .where(
          and(
            eq(staffKioskTerminals.id, terminalId),
            eq(staffKioskTerminals.merchantId, merchantId)
          )
        )
        .limit(1);
      if (!existing) throw notFound('KIOSK_TERMINAL_NOT_FOUND', 'Kiosk terminal not found.');
      canActorAccessBranchOrThrow(scoped.access, existing.branchId);

      const [revoked] = await db
        .update(staffKioskTerminals)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(staffKioskTerminals.id, terminalId))
        .returning();

      await recordAuditLog(db, {
        merchantId,
        branchId: existing.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.kiosk_terminal.revoked',
        targetType: 'staff_kiosk_terminals',
        targetId: terminalId
      });

      return { ok: true, terminalId, isActive: revoked!.isActive };
    }
  );

  fastify.get('/api/staff/ops/kiosk/terminal-roster', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const merchantId = merchant.merchantId;

    const terminal = await requireKioskTerminal(db, merchantId, request.headers);
    const [branchMap, branchMembers, creds] = await Promise.all([
      loadBranchNameMap(db, merchantId),
      listScopedRosterMembers(db, merchantId, terminal.branchId),
      db
        .select()
        .from(staffKioskCredentials)
        .where(eq(staffKioskCredentials.merchantId, merchantId))
    ]);

    const nowMs = Date.now();
    const credByMember = new Map(creds.map((c) => [c.membershipId, c]));
    const roster: StaffKioskRosterMemberDto[] = branchMembers
      .filter((m) => m.isActive)
      .map((m) => {
        const cred = credByMember.get(m.membershipId);
        return {
          membershipId: m.membershipId,
          displayName: m.displayName,
          roleKey: m.roleKey,
          staffShortCode: cred?.staffShortCode ?? m.staffShortCode ?? null,
          hasKioskPin: Boolean(cred?.pinHash && cred.isActive),
          hasKioskQr: Boolean(cred?.qrTokenHash && cred.isActive),
          isLocked: Boolean(cred?.lockedUntilAt && cred.lockedUntilAt.getTime() > nowMs)
        };
      });

    const payload: StaffKioskTerminalRosterDto = {
      terminal: {
        id: terminal.id,
        branchId: terminal.branchId,
        branchName: branchMap.get(terminal.branchId) ?? 'Kampot Coffee Branch',
        terminalCode: terminal.terminalCode,
        name: terminal.name
      },
      roster
    };
    return payload;
  });

  fastify.put<{ Params: { membershipId: string } }>(
    '/api/staff/ops/kiosk/credentials/:membershipId',
    async (request, reply) => {
      const membershipId = parseUuid(request.params.membershipId, 'membershipId');
      const body = parseBody(setStaffKioskCredentialSchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: 'ops.self.access'
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;

      const isSelf = membershipId === scoped.access.membershipId;
      if (!isSelf) {
        if (!scoped.access.permissions.has('ops.schedules.manage')) {
          throw forbidden('PERMISSION_DENIED', 'Missing permission to manage another staff member kiosk credential.');
        }
        await assertManagerCanAccessTargetStaff(db, scoped.access, membershipId);
      }

      const [existing] = await db
        .select()
        .from(staffKioskCredentials)
        .where(
          and(
            eq(staffKioskCredentials.merchantId, merchantId),
            eq(staffKioskCredentials.membershipId, membershipId)
          )
        )
        .limit(1);

      let nextPinHash = existing?.pinHash ?? null;
      if (body.pin !== undefined) {
        nextPinHash = await hashPassword(body.pin);
      }

      let rawQrToken: string | null = null;
      let nextQrHash = existing?.qrTokenHash ?? null;
      if (body.revokeQrBadge) {
        nextQrHash = null;
      } else if (body.rotateQrBadge) {
        rawQrToken = `kqr_${crypto.randomBytes(20).toString('base64url')}`;
        nextQrHash = hashToken(rawQrToken);
      }

      const nextShortCode =
        body.staffShortCode === undefined
          ? (existing?.staffShortCode ?? null)
          : body.staffShortCode === null
            ? null
            : body.staffShortCode.toUpperCase();

      const now = new Date();
      try {
        const [saved] = await db
          .insert(staffKioskCredentials)
          .values({
            merchantId,
            membershipId,
            pinHash: nextPinHash,
            qrTokenHash: nextQrHash,
            staffShortCode: nextShortCode,
            failedPinAttempts: 0,
            lockedUntilAt: null,
            isActive: body.isActive ?? true,
            updatedByUserId: scoped.staff.staffUserId,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: [staffKioskCredentials.merchantId, staffKioskCredentials.membershipId],
            set: {
              pinHash: nextPinHash,
              qrTokenHash: nextQrHash,
              staffShortCode: nextShortCode,
              failedPinAttempts: 0,
              lockedUntilAt: null,
              ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
              updatedByUserId: scoped.staff.staffUserId,
              updatedAt: now
            }
          })
          .returning();

        await recordAuditLog(db, {
          merchantId,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'staff_ops.kiosk_credential.updated',
          targetType: 'staff_kiosk_credentials',
          targetId: saved!.id,
          metadata: {
            targetMembershipId: membershipId,
            pinUpdated: body.pin !== undefined,
            shortCodeUpdated: body.staffShortCode !== undefined,
            qrRotated: body.rotateQrBadge,
            qrRevoked: body.revokeQrBadge
          }
        });

        return {
          ok: true,
          membershipId,
          staffShortCode: saved!.staffShortCode ?? null,
          hasPin: Boolean(saved!.pinHash),
          hasQrBadge: Boolean(saved!.qrTokenHash),
          ...(rawQrToken ? { qrBadgeToken: rawQrToken } : {})
        };
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          throw conflict(
            'KIOSK_SHORT_CODE_EXISTS',
            'That short staff code is already assigned to another staff member.'
          );
        }
        throw err;
      }
    }
  );

  fastify.post('/api/staff/ops/attendance/punch', async (request, reply) => {
    if (request.headers['x-kiosk-token']) {
      throw forbidden(
        'KIOSK_CREDENTIAL_NOT_ALLOWED_ON_STAFF_PORTAL',
        'Kiosk terminal credentials cannot be used on the personal staff attendance endpoint.'
      );
    }
    const body = parseBody(recordSelfTimePunchSchema, request.body);
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access',
      branchId: body.branchId
    });
    if (!scoped) return;

    const result = await executeStaffTimePunch(db, env, {
      merchantId: scoped.merchant.merchantId,
      branchId: body.branchId,
      membershipId: scoped.access.membershipId,
      actorUserId: scoped.staff.staffUserId,
      punchType: body.punchType,
      punchSource: 'staff_portal',
      shiftId: body.shiftId,
      linkedRegisterSessionId: body.linkedRegisterSessionId,
      idempotencyKey: body.idempotencyKey,
      note: body.note,
      occurredAt: resolveSelfPunchOccurredAt(body.occurredAt, new Date(), env.NODE_ENV)
    });

    return reply.status(result.idempotentReplay ? 200 : 201).send({
      idempotentReplay: result.idempotentReplay,
      entry: result.entry
    });
  });

  fastify.post('/api/staff/ops/kiosk/punch', async (request, reply) => {
    const merchant = await requireActiveMerchant(db, request, reply);
    if (!merchant) return;
    const merchantId = merchant.merchantId;

    const terminal = await requireKioskTerminal(db, merchantId, request.headers);

    const terminalRate = await checkDbRateLimit(
      db,
      `kiosk-punch:${terminal.id}`,
      30,
      60_000
    );
    if (!terminalRate.allowed) {
      reply.header('Retry-After', String(terminalRate.retryAfterSeconds));
      throw new AppError(
        429,
        'KIOSK_RATE_LIMITED',
        'Too many kiosk punch attempts on this terminal. Please wait a moment.'
      );
    }

    const body = parseBody(recordKioskTimePunchSchema, request.body);
    if (!body.pin && !body.qrToken) {
      throw badRequest('KIOSK_CREDENTIAL_REQUIRED', 'Provide either a staff PIN or QR badge token.');
    }

    const now = new Date();
    let authenticatedMembershipId: string;
    let punchSource: TimePunchSource;

    if (body.qrToken) {
      const [cred] = await db
        .select()
        .from(staffKioskCredentials)
        .where(
          and(
            eq(staffKioskCredentials.merchantId, merchantId),
            eq(staffKioskCredentials.qrTokenHash, hashToken(body.qrToken)),
            eq(staffKioskCredentials.isActive, true)
          )
        )
        .limit(1);
      if (!cred) {
        throw unauthorized('INVALID_KIOSK_CREDENTIAL', 'QR badge token is invalid or revoked.');
      }
      authenticatedMembershipId = cred.membershipId;
      punchSource = 'branch_kiosk_qr';
    } else {
      let targetMembershipId = body.membershipId;
      if (!targetMembershipId && body.staffShortCode) {
        const normalizedCode = body.staffShortCode.trim().toUpperCase();
        const [codeCred] = await db
          .select()
          .from(staffKioskCredentials)
          .where(
            and(
              eq(staffKioskCredentials.merchantId, merchantId),
              eq(staffKioskCredentials.staffShortCode, normalizedCode)
            )
          )
          .limit(1);
        if (!codeCred) {
          throw unauthorized(
            'INVALID_KIOSK_CREDENTIAL',
            'Staff short code or PIN is not recognized.'
          );
        }
        targetMembershipId = codeCred.membershipId;
      }

      if (!targetMembershipId) {
        throw badRequest(
          'KIOSK_MEMBER_REQUIRED',
          'Select staff member or enter a short staff ID before entering kiosk PIN.'
        );
      }

      const memberRate = await checkDbRateLimit(
        db,
        `kiosk-pin-member:${terminal.id}:${targetMembershipId}`,
        10,
        5 * 60_000
      );
      if (!memberRate.allowed) {
        reply.header('Retry-After', String(memberRate.retryAfterSeconds));
        throw new AppError(
          429,
          'KIOSK_PIN_RATE_LIMITED',
          'Too many kiosk PIN attempts for this staff member. Please wait.'
        );
      }

      const pinOutcome = await db.transaction(async (tx) => {
        const [cred] = await tx
          .select()
          .from(staffKioskCredentials)
          .where(
            and(
              eq(staffKioskCredentials.merchantId, merchantId),
              eq(staffKioskCredentials.membershipId, targetMembershipId)
            )
          )
          .for('update')
          .limit(1);
        if (!cred || !cred.isActive || !cred.pinHash) {
          throw unauthorized('INVALID_KIOSK_CREDENTIAL', 'Kiosk PIN is not configured or inactive.');
        }

        await assertStaffAuthorizedForBranch(
          tx as unknown as AppDb,
          merchantId,
          cred.membershipId,
          terminal.branchId
        );

        if (cred.lockedUntilAt && cred.lockedUntilAt.getTime() > now.getTime()) {
          throw new AppError(
            429,
            'KIOSK_PIN_LOCKED',
            'Too many invalid kiosk PIN attempts. Try again later or ask a manager to reset.'
          );
        }

        const pinOk = await verifyPassword(body.pin!, cred.pinHash);
        if (!pinOk) {
          const nextAttempts = cred.failedPinAttempts + 1;
          const lockUntil =
            nextAttempts >= MAX_KIOSK_PIN_FAILURES
              ? new Date(now.getTime() + KIOSK_LOCKOUT_MS)
              : null;
          await tx
            .update(staffKioskCredentials)
            .set({
              failedPinAttempts: nextAttempts,
              lockedUntilAt: lockUntil,
              updatedAt: now
            })
            .where(eq(staffKioskCredentials.id, cred.id));

          await recordAuditLog(tx as unknown as AppDb, {
            merchantId,
            branchId: terminal.branchId,
            actorType: 'system',
            action: 'staff_ops.kiosk.pin_failed',
            targetType: 'staff_kiosk_credentials',
            targetId: cred.id,
            metadata: {
              terminalId: terminal.id,
              membershipId: cred.membershipId,
              attempts: nextAttempts,
              locked: Boolean(lockUntil)
            }
          });

          if (lockUntil) {
            return { ok: false as const, locked: true as const };
          }
          return { ok: false as const, locked: false as const };
        }

        if (cred.failedPinAttempts > 0 || cred.lockedUntilAt) {
          await tx
            .update(staffKioskCredentials)
            .set({ failedPinAttempts: 0, lockedUntilAt: null, updatedAt: now })
            .where(eq(staffKioskCredentials.id, cred.id));
        }

        return { ok: true as const, membershipId: cred.membershipId };
      });

      if (!pinOutcome.ok) {
        if (pinOutcome.locked) {
          throw new AppError(429, 'KIOSK_PIN_LOCKED', 'Kiosk PIN locked after 5 failed attempts.');
        }
        throw unauthorized('INVALID_KIOSK_CREDENTIAL', 'Invalid staff kiosk PIN.');
      }

      authenticatedMembershipId = pinOutcome.membershipId;
      punchSource = 'branch_kiosk_pin';
    }

    const memberInfo = await assertStaffAuthorizedForBranch(
      db,
      merchantId,
      authenticatedMembershipId,
      terminal.branchId
    );

    await db
      .update(staffKioskTerminals)
      .set({ lastUsedAt: now, updatedAt: now })
      .where(eq(staffKioskTerminals.id, terminal.id));

    const result = await executeStaffTimePunch(db, env, {
      merchantId,
      branchId: terminal.branchId,
      membershipId: authenticatedMembershipId,
      actorUserId: memberInfo.membership.authUserId ?? null,
      punchType: body.punchType,
      punchSource,
      kioskTerminalId: terminal.id,
      shiftId: body.shiftId,
      linkedRegisterSessionId: body.linkedRegisterSessionId,
      idempotencyKey: body.idempotencyKey,
      note: body.note,
      occurredAt: now
    });

    return reply.status(result.idempotentReplay ? 200 : 201).send({
      idempotentReplay: result.idempotentReplay,
      entry: result.entry
    });
  });

  fastify.get<{
    Querystring: { branchId?: string; from?: string; to?: string; membershipId?: string };
  }>('/api/staff/ops/attendance/entries', async (request, reply) => {
    const branchId = request.query.branchId ? parseUuid(request.query.branchId, 'branchId') : undefined;
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: ['ops.schedules.manage', 'ops.payroll.manage'],
      branchId
    });
    if (!scoped) return;
    const merchantId = scoped.merchant.merchantId;

    if (
      !branchId &&
      scoped.access.branchScopeMode === 'selected_branches' &&
      scoped.access.allowedBranchIds.length === 0
    ) {
      return { entries: [] };
    }

    const conditions = [eq(staffTimeEntries.merchantId, merchantId)];
    if (branchId) {
      conditions.push(eq(staffTimeEntries.branchId, branchId));
    } else if (scoped.access.branchScopeMode === 'selected_branches') {
      conditions.push(inArray(staffTimeEntries.branchId, scoped.access.allowedBranchIds));
    }
    if (request.query.membershipId) {
      conditions.push(
        eq(staffTimeEntries.membershipId, parseUuid(request.query.membershipId, 'membershipId'))
      );
    }
    if (request.query.from) {
      conditions.push(gte(staffTimeEntries.localShiftDate, request.query.from));
    }
    if (request.query.to) {
      conditions.push(lte(staffTimeEntries.localShiftDate, request.query.to));
    }

    const rows = await db
      .select()
      .from(staffTimeEntries)
      .where(and(...conditions))
      .orderBy(desc(staffTimeEntries.clockInAt))
      .limit(200);

    return { entries: await mapTimeEntryDtos(db, merchantId, rows) };
  });

  fastify.get('/api/staff/ops/my/attendance', async (request, reply) => {
    const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
      permission: 'ops.self.access'
    });
    if (!scoped) return;
    const rows = await db
      .select()
      .from(staffTimeEntries)
      .where(
        and(
          eq(staffTimeEntries.merchantId, scoped.merchant.merchantId),
          eq(staffTimeEntries.membershipId, scoped.access.membershipId)
        )
      )
      .orderBy(desc(staffTimeEntries.clockInAt))
      .limit(100);

    return { entries: await mapTimeEntryDtos(db, scoped.merchant.merchantId, rows) };
  });

  fastify.post<{ Body: { branchId?: string; asOf?: string } }>(
    '/api/staff/ops/attendance/detect-missed',
    async (request, reply) => {
      const body = (request.body ?? {}) as { branchId?: string; asOf?: string };
      const branchId = body.branchId ? parseUuid(body.branchId, 'branchId') : undefined;
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['ops.schedules.manage', 'ops.payroll.manage'],
        branchId
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      if (
        !branchId &&
        scoped.access.branchScopeMode === 'selected_branches' &&
        scoped.access.allowedBranchIds.length === 0
      ) {
        return { flaggedCount: 0, entryIds: [] };
      }
      const policy = await getOrCreateStaffOpsPolicy(db, merchantId);
      const now = body.asOf ? new Date(body.asOf) : new Date();

      const openEntries = await db
        .select()
        .from(staffTimeEntries)
        .where(
          and(
            eq(staffTimeEntries.merchantId, merchantId),
            inArray(staffTimeEntries.status, ['clocked_in', 'on_break']),
            isNull(staffTimeEntries.clockOutAt),
            ...(branchId
              ? [eq(staffTimeEntries.branchId, branchId)]
              : scoped.access.branchScopeMode === 'selected_branches' &&
                  scoped.access.allowedBranchIds.length > 0
                ? [inArray(staffTimeEntries.branchId, scoped.access.allowedBranchIds)]
                : [])
          )
        );

      const shiftIds = openEntries
        .map((e) => e.shiftId)
        .filter((id): id is string => Boolean(id));
      const shiftRows =
        shiftIds.length > 0
          ? await db.select().from(staffShifts).where(inArray(staffShifts.id, shiftIds))
          : [];
      const shiftById = new Map(shiftRows.map((s) => [s.id, s]));

      const flaggedIds: string[] = [];
      for (const entry of openEntries) {
        const s = entry.shiftId ? shiftById.get(entry.shiftId) : undefined;
        const metrics = evaluateTimeEntryMetrics({
          scheduledStartAt: s?.startsAt ?? null,
          scheduledEndAt: s?.endsAt ?? null,
          clockInAt: entry.clockInAt,
          clockOutAt: null,
          breakMinutes: entry.breakMinutes,
          lateGraceMinutes: policy.lateGraceMinutes,
          paidBreakThresholdMinutes: policy.paidBreakThresholdMinutes,
          deductUnpaidBreakMinutes: policy.deductUnpaidBreakMinutes,
          dailyOvertimeThresholdMinutes: policy.dailyOvertimeThresholdMinutes,
          missedPunchAlertAfterMinutes: policy.missedPunchAlertAfterMinutes,
          now,
          timeZone: policy.branchTimezone
        });

        if (metrics.missedClockOutFlag) {
          await db
            .update(staffTimeEntries)
            .set({
              status: 'missed_clock_out',
              missedClockOutFlag: true,
              updatedAt: new Date()
            })
            .where(eq(staffTimeEntries.id, entry.id));
          flaggedIds.push(entry.id);
        }
      }

      if (flaggedIds.length > 0) {
        await recordAuditLog(db, {
          merchantId,
          branchId: branchId ?? null,
          actorUserId: scoped.staff.staffUserId,
          actorType: 'merchant_staff',
          action: 'staff_ops.attendance.missed_detected',
          targetType: 'staff_time_entries',
          targetId: branchId ?? merchantId,
          metadata: { flaggedCount: flaggedIds.length, entryIds: flaggedIds }
        });
      }

      return { flaggedCount: flaggedIds.length, entryIds: flaggedIds };
    }
  );

  fastify.post<{ Params: { entryId: string } }>(
    '/api/staff/ops/attendance/entries/:entryId/correct',
    async (request, reply) => {
      const entryId = parseUuid(request.params.entryId, 'entryId');
      const body = parseBody(correctTimeEntrySchema, request.body);
      const scoped = await requireScopedStaff(db, env, betterAuth, request, reply, {
        permission: ['ops.schedules.manage', 'ops.payroll.manage']
      });
      if (!scoped) return;
      const merchantId = scoped.merchant.merchantId;
      const policy = await getOrCreateStaffOpsPolicy(db, merchantId);

      const updatedRow = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(staffTimeEntries)
          .where(
            and(eq(staffTimeEntries.id, entryId), eq(staffTimeEntries.merchantId, merchantId))
          )
          .for('update')
          .limit(1);
        if (!existing) throw notFound('TIME_ENTRY_NOT_FOUND', 'Time entry not found.');
        canActorAccessBranchOrThrow(scoped.access, existing.branchId);

        const nextClockIn = body.clockInAt ? new Date(body.clockInAt) : existing.clockInAt;
        const nextClockOut =
          body.clockOutAt !== undefined
            ? body.clockOutAt === null
              ? null
              : new Date(body.clockOutAt)
            : existing.clockOutAt;

        if (nextClockOut && nextClockOut.getTime() <= nextClockIn.getTime()) {
          throw badRequest('INVALID_CORRECTION_TIMES', 'Clock-out must be after clock-in.');
        }

        const nextBreak = body.breakMinutes ?? existing.breakMinutes;
        let schedStart: Date | null = null;
        let schedEnd: Date | null = null;
        if (existing.shiftId) {
          const [s] = await tx
            .select({ startsAt: staffShifts.startsAt, endsAt: staffShifts.endsAt })
            .from(staffShifts)
            .where(eq(staffShifts.id, existing.shiftId))
            .limit(1);
          schedStart = s?.startsAt ?? null;
          schedEnd = s?.endsAt ?? null;
        }

        const metrics = evaluateTimeEntryMetrics({
          scheduledStartAt: schedStart,
          scheduledEndAt: schedEnd,
          clockInAt: nextClockIn,
          clockOutAt: nextClockOut,
          breakMinutes: nextBreak,
          lateGraceMinutes: policy.lateGraceMinutes,
          paidBreakThresholdMinutes: policy.paidBreakThresholdMinutes,
          deductUnpaidBreakMinutes: policy.deductUnpaidBreakMinutes,
          dailyOvertimeThresholdMinutes: policy.dailyOvertimeThresholdMinutes,
          missedPunchAlertAfterMinutes: policy.missedPunchAlertAfterMinutes,
          timeZone: policy.branchTimezone
        });

        const nextMissedFlag = nextClockOut
          ? body.clearMissedFlag
            ? false
            : existing.missedClockOutFlag
          : true;
        const nextStatus = nextClockOut ? 'corrected' : 'missed_clock_out';
        const now = new Date();

        const [saved] = await tx
          .update(staffTimeEntries)
          .set({
            status: nextStatus,
            clockInAt: nextClockIn,
            clockOutAt: nextClockOut,
            activeBreakStartedAt: null,
            linkedRegisterSessionId:
              body.linkedRegisterSessionId !== undefined
                ? body.linkedRegisterSessionId
                : existing.linkedRegisterSessionId,
            localShiftDate: metrics.localShiftDate,
            endLocalShiftDate: metrics.endLocalShiftDate,
            isOvernight: metrics.isOvernight,
            breakMinutes: nextBreak,
            paidBreakMinutes: metrics.paidBreakMinutes,
            unpaidBreakMinutes: metrics.unpaidBreakMinutes,
            totalWorkedMinutes: metrics.totalWorkedMinutes,
            regularMinutes: metrics.regularMinutes,
            overtimeMinutes: metrics.overtimeMinutes,
            lateMinutes: metrics.lateMinutes,
            missedClockOutFlag: nextMissedFlag,
            correctionCount: existing.correctionCount + 1,
            updatedAt: now
          })
          .where(eq(staffTimeEntries.id, entryId))
          .returning();

        await tx.insert(staffTimeEntryCorrections).values({
          merchantId,
          timeEntryId: entryId,
          correctedByUserId: scoped.staff.staffUserId,
          correctedByName: scoped.access.displayName,
          reason: body.reason,
          previousStateJson: {
            status: existing.status,
            clockInAt: existing.clockInAt.toISOString(),
            clockOutAt: existing.clockOutAt?.toISOString() ?? null,
            breakMinutes: existing.breakMinutes,
            totalWorkedMinutes: existing.totalWorkedMinutes,
            missedClockOutFlag: existing.missedClockOutFlag
          },
          newStateJson: {
            status: saved!.status,
            clockInAt: saved!.clockInAt.toISOString(),
            clockOutAt: saved!.clockOutAt?.toISOString() ?? null,
            breakMinutes: saved!.breakMinutes,
            totalWorkedMinutes: saved!.totalWorkedMinutes,
            missedClockOutFlag: saved!.missedClockOutFlag
          }
        });

        // Lock and mark owning or date-overlapping approved/exported timesheets for re-approval
        // without altering prior immutable export batch snapshots.
        const affectedDates = [existing.localShiftDate, saved!.localShiftDate];
        const minDate = affectedDates.sort()[0]!;
        const maxDate = affectedDates.sort()[1]!;
        const tsScopeCondition = existing.assignedTimesheetId
          ? or(
              eq(staffTimesheets.id, existing.assignedTimesheetId),
              and(
                eq(staffTimesheets.merchantId, merchantId),
                eq(staffTimesheets.branchId, existing.branchId),
                eq(staffTimesheets.membershipId, existing.membershipId),
                lte(staffTimesheets.periodStart, maxDate),
                gte(staffTimesheets.periodEnd, minDate)
              )
            )
          : and(
              eq(staffTimesheets.merchantId, merchantId),
              eq(staffTimesheets.branchId, existing.branchId),
              eq(staffTimesheets.membershipId, existing.membershipId),
              lte(staffTimesheets.periodStart, maxDate),
              gte(staffTimesheets.periodEnd, minDate)
            );
        const matchingSheets = await tx
          .select()
          .from(staffTimesheets)
          .where(
            and(
              tsScopeCondition,
              inArray(staffTimesheets.status, ['approved', 'exported'])
            )
          )
          .for('update');

        for (const sheet of matchingSheets) {
          await tx
            .update(staffTimesheets)
            .set({
              status: 'needs_reapproval',
              revisionNumber: sheet.revisionNumber + 1,
              updatedAt: now
            })
            .where(eq(staffTimesheets.id, sheet.id));
        }

        return saved!;
      });

      await recordAuditLog(db, {
        merchantId,
        branchId: updatedRow.branchId,
        actorUserId: scoped.staff.staffUserId,
        actorType: 'merchant_staff',
        action: 'staff_ops.attendance.corrected',
        targetType: 'staff_time_entries',
        targetId: entryId,
        metadata: {
          reason: body.reason,
          correctionCount: updatedRow.correctionCount,
          totalWorkedMinutes: updatedRow.totalWorkedMinutes
        }
      });

      const [dto] = await mapTimeEntryDtos(db, merchantId, [updatedRow]);
      return { entry: dto };
    }
  );
}
