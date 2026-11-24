import type {
  EquipmentOperationalStatus,
  EquipmentReadinessSource
} from './enums.js';

export const DEFAULT_BRANCH_TIMEZONE = 'Asia/Phnom_Penh';

/**
 * Format an instant into YYYY-MM-DD in the branch's local timezone (defaults to Asia/Phnom_Penh ICT).
 */
export function toBranchLocalDate(
  date: Date | string,
  timeZone: string = DEFAULT_BRANCH_TIMEZONE
): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid date supplied to toBranchLocalDate.');
  }
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(d);
}

/**
 * Format an instant into HH:MM in the branch's local timezone.
 */
export function toBranchLocalTime(
  date: Date | string,
  timeZone: string = DEFAULT_BRANCH_TIMEZONE
): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid date supplied to toBranchLocalTime.');
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hh}:${mm}`;
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const asUtc = Date.UTC(
    num('year'),
    num('month') - 1,
    num('day'),
    num('hour'),
    num('minute'),
    num('second')
  );
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Convert a local YYYY-MM-DD (in `timeZone`) + 00:00:00 to an exact UTC instant for the next midnight boundary.
 */
function nextBranchLocalMidnightUtc(
  currentInstant: Date,
  timeZone: string = DEFAULT_BRANCH_TIMEZONE
): Date {
  const localDate = toBranchLocalDate(currentInstant, timeZone);
  const [y, m, d] = localDate.split('-').map((n) => Number.parseInt(n, 10));
  const approxNextMidnightUtc = new Date(Date.UTC(y!, m! - 1, d! + 1, 0, 0, 0));
  const offset = getTimeZoneOffsetMs(approxNextMidnightUtc, timeZone);
  return new Date(approxNextMidnightUtc.getTime() - offset);
}

export interface LocalDateSplit {
  localDate: string;
  minutes: number;
}

export interface LocalShiftAttribution {
  startLocalDate: string;
  endLocalDate: string;
  isOvernight: boolean;
  scheduledMinutes: number;
  localDateSplits: LocalDateSplit[];
}

/**
 * Split a shift or time entry across branch-local calendar days (handles overnight ICT shifts cleanly).
 */
export function computeLocalShiftAttribution(
  startsAt: Date | string,
  endsAt: Date | string,
  timeZone: string = DEFAULT_BRANCH_TIMEZONE
): LocalShiftAttribution {
  const start = startsAt instanceof Date ? new Date(startsAt.getTime()) : new Date(startsAt);
  const end = endsAt instanceof Date ? new Date(endsAt.getTime()) : new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Invalid shift timestamps.');
  }
  if (end.getTime() <= start.getTime()) {
    throw new Error('Shift end time must be after start time.');
  }

  const startLocalDate = toBranchLocalDate(start, timeZone);
  const endLocalDate = toBranchLocalDate(new Date(end.getTime() - 1), timeZone);
  const isOvernight = startLocalDate !== endLocalDate;
  const scheduledMinutes = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));

  const splits: LocalDateSplit[] = [];
  let cursor = new Date(start.getTime());
  let guard = 0;

  while (cursor.getTime() < end.getTime() && guard < 14) {
    guard += 1;
    const localDate = toBranchLocalDate(cursor, timeZone);
    const midnight = nextBranchLocalMidnightUtc(cursor, timeZone);
    const segmentEnd = midnight.getTime() < end.getTime() ? midnight : end;
    const mins = Math.max(0, Math.round((segmentEnd.getTime() - cursor.getTime()) / 60_000));
    if (mins > 0) {
      splits.push({ localDate, minutes: mins });
    }
    cursor = new Date(segmentEnd.getTime());
  }

  return {
    startLocalDate,
    endLocalDate,
    isOvernight,
    scheduledMinutes,
    localDateSplits: splits
  };
}

export interface TimeEntryMetricsInput {
  scheduledStartAt?: Date | string | null;
  scheduledEndAt?: Date | string | null;
  clockInAt: Date | string;
  clockOutAt?: Date | string | null;
  breakMinutes: number;
  lateGraceMinutes: number;
  paidBreakThresholdMinutes: number;
  deductUnpaidBreakMinutes: boolean;
  dailyOvertimeThresholdMinutes: number;
  missedPunchAlertAfterMinutes: number;
  now?: Date;
  timeZone?: string;
}

export interface TimeEntryMetricsResult {
  localShiftDate: string;
  endLocalShiftDate: string | null;
  isOvernight: boolean;
  lateMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  totalWorkedMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  missedClockOutFlag: boolean;
}

/**
 * Pure attendance metrics evaluator used by time clock, corrections, and timesheet aggregation.
 */
export function evaluateTimeEntryMetrics(input: TimeEntryMetricsInput): TimeEntryMetricsResult {
  const tz = input.timeZone ?? DEFAULT_BRANCH_TIMEZONE;
  const clockIn = input.clockInAt instanceof Date ? input.clockInAt : new Date(input.clockInAt);
  const clockOut = input.clockOutAt
    ? input.clockOutAt instanceof Date
      ? input.clockOutAt
      : new Date(input.clockOutAt)
    : null;
  const schedStart = input.scheduledStartAt
    ? input.scheduledStartAt instanceof Date
      ? input.scheduledStartAt
      : new Date(input.scheduledStartAt)
    : null;
  const schedEnd = input.scheduledEndAt
    ? input.scheduledEndAt instanceof Date
      ? input.scheduledEndAt
      : new Date(input.scheduledEndAt)
    : null;

  const localShiftDate = toBranchLocalDate(clockIn, tz);

  let lateMinutes = 0;
  if (schedStart && !Number.isNaN(schedStart.getTime())) {
    const rawLate = Math.floor((clockIn.getTime() - schedStart.getTime()) / 60_000);
    if (rawLate > Math.max(0, input.lateGraceMinutes)) {
      lateMinutes = rawLate;
    }
  }

  const totalBreak = Math.max(0, Math.round(input.breakMinutes));
  const paidBreakMinutes = Math.min(totalBreak, Math.max(0, input.paidBreakThresholdMinutes));
  const unpaidBreakMinutes = input.deductUnpaidBreakMinutes
    ? Math.max(0, totalBreak - paidBreakMinutes)
    : 0;

  if (!clockOut || Number.isNaN(clockOut.getTime())) {
    const now = input.now ?? new Date();
    const expectedCloseRef = schedEnd ?? new Date(clockIn.getTime() + 8 * 60 * 60_000);
    const overdueMinutes = Math.floor((now.getTime() - expectedCloseRef.getTime()) / 60_000);
    return {
      localShiftDate,
      endLocalShiftDate: null,
      isOvernight: toBranchLocalDate(now, tz) !== localShiftDate,
      lateMinutes,
      paidBreakMinutes,
      unpaidBreakMinutes,
      totalWorkedMinutes: 0,
      regularMinutes: 0,
      overtimeMinutes: 0,
      missedClockOutFlag: overdueMinutes >= Math.max(1, input.missedPunchAlertAfterMinutes)
    };
  }

  const grossMinutes = Math.max(0, Math.round((clockOut.getTime() - clockIn.getTime()) / 60_000));
  const totalWorkedMinutes = Math.max(0, grossMinutes - unpaidBreakMinutes);
  const dailyThreshold = Math.max(60, input.dailyOvertimeThresholdMinutes);
  const regularMinutes = Math.min(totalWorkedMinutes, dailyThreshold);
  const overtimeMinutes = Math.max(0, totalWorkedMinutes - dailyThreshold);
  const endLocalShiftDate = toBranchLocalDate(new Date(Math.max(clockIn.getTime(), clockOut.getTime() - 1)), tz);

  return {
    localShiftDate,
    endLocalShiftDate,
    isOvernight: endLocalShiftDate !== localShiftDate,
    lateMinutes,
    paidBreakMinutes,
    unpaidBreakMinutes,
    totalWorkedMinutes,
    regularMinutes,
    overtimeMinutes,
    missedClockOutFlag: false
  };
}

/**
 * Deterministic largest-remainder integer cent allocation ensuring exact cent conservation.
 */
export function allocateIntegerCents(
  totalCents: number,
  entries: ReadonlyArray<{ id: string; weight: number }>
): Array<{ id: string; allocatedCents: number }> {
  const safeTotal = Math.max(0, Math.round(totalCents));
  if (entries.length === 0) {
    return [];
  }
  const normalized = entries.map((e) => ({
    id: e.id,
    weight: Math.max(0, Number.isFinite(e.weight) ? e.weight : 0)
  }));
  const sumWeights = normalized.reduce((acc, item) => acc + item.weight, 0);

  if (safeTotal === 0 || sumWeights <= 0) {
    if (safeTotal === 0) {
      return normalized.map((e) => ({ id: e.id, allocatedCents: 0 }));
    }
    // Equal split fallback if all weights are zero
    const equalBase = Math.floor(safeTotal / normalized.length);
    const rem = safeTotal - equalBase * normalized.length;
    const sortedIds = [...normalized].sort((a, b) => a.id.localeCompare(b.id));
    const bonusSet = new Set(sortedIds.slice(0, rem).map((x) => x.id));
    return normalized.map((e) => ({
      id: e.id,
      allocatedCents: equalBase + (bonusSet.has(e.id) ? 1 : 0)
    }));
  }

  const shares = normalized.map((item) => {
    const exact = (safeTotal * item.weight) / sumWeights;
    const floor = Math.floor(exact);
    return {
      id: item.id,
      floor,
      remainder: exact - floor
    };
  });

  const allocatedFloorSum = shares.reduce((acc, s) => acc + s.floor, 0);
  const leftover = safeTotal - allocatedFloorSum;

  const rankedForRemainder = [...shares].sort((a, b) => {
    if (Math.abs(b.remainder - a.remainder) > 1e-12) {
      return b.remainder - a.remainder;
    }
    return a.id.localeCompare(b.id);
  });
  const extraIds = new Set(rankedForRemainder.slice(0, leftover).map((s) => s.id));

  return shares.map((s) => ({
    id: s.id,
    allocatedCents: s.floor + (extraIds.has(s.id) ? 1 : 0)
  }));
}

export interface EquipmentReadinessEvalInput {
  maintenanceRestrictionActive?: boolean;
  maintenanceRestrictionReason?: string | null;
  manualOverrideActive: boolean;
  manualOverrideOperational: boolean | null;
  isOperational: boolean;
  operationalStatus: string;
  readinessSource: string;
  lastTelemetryStatus: string | null;
  lastTelemetryAt: Date | null;
  staleAfterSeconds: number;
  failClosedOnStaleTelemetry: boolean;
  now?: Date;
}

export interface EquipmentReadinessEvalResult {
  effectiveOperational: boolean;
  effectiveStatus: EquipmentOperationalStatus;
  effectiveSource: EquipmentReadinessSource;
  isStale: boolean;
  staleReason: string | null;
  restrictionNotice: string | null;
}

/**
 * Authoritative 4-tier precedence evaluator:
 * 1. Confirmed maintenance restriction (open out-of-service ticket) -> always unavailable.
 * 2. Authorized manual staff override.
 * 3. Stale telemetry fail-closed gating.
 * 4. Latest live/simulated telemetry signal.
 */
export function evaluateEquipmentReadinessState(
  input: EquipmentReadinessEvalInput
): EquipmentReadinessEvalResult {
  const now = input.now ?? new Date();
  const isTelemetrySource =
    input.readinessSource === 'telemetry' || input.readinessSource === 'simulator';
  const isStale =
    !input.maintenanceRestrictionActive &&
    !input.manualOverrideActive &&
    isTelemetrySource &&
    input.lastTelemetryAt !== null &&
    now.getTime() - input.lastTelemetryAt.getTime() > input.staleAfterSeconds * 1000;

  if (input.maintenanceRestrictionActive) {
    return {
      effectiveOperational: false,
      effectiveStatus: 'out_of_service_maintenance',
      effectiveSource: 'maintenance_restriction',
      isStale: false,
      staleReason: null,
      restrictionNotice:
        input.maintenanceRestrictionReason?.trim() ||
        'Confirmed out-of-service maintenance restriction is active.'
    };
  }

  if (input.manualOverrideActive) {
    return {
      effectiveOperational: Boolean(input.manualOverrideOperational ?? input.isOperational),
      effectiveStatus: 'maintenance_override',
      effectiveSource: 'manual_override',
      isStale: false,
      staleReason: null,
      restrictionNotice: null
    };
  }

  if (isStale && input.failClosedOnStaleTelemetry) {
    return {
      effectiveOperational: false,
      effectiveStatus: (input.operationalStatus || 'offline') as EquipmentOperationalStatus,
      effectiveSource: (input.readinessSource || 'telemetry') as EquipmentReadinessSource,
      isStale: true,
      staleReason: `No telemetry signal received for >${input.staleAfterSeconds}s (last signal: ${input.lastTelemetryAt?.toISOString()})`,
      restrictionNotice: null
    };
  }

  const effectiveOp = input.isOperational && input.operationalStatus !== 'offline';
  return {
    effectiveOperational: effectiveOp,
    effectiveStatus: (input.operationalStatus || 'operational') as EquipmentOperationalStatus,
    effectiveSource: (input.readinessSource || 'manual_override') as EquipmentReadinessSource,
    isStale,
    staleReason: isStale
      ? `No telemetry signal received for >${input.staleAfterSeconds}s (last signal: ${input.lastTelemetryAt?.toISOString()})`
      : null,
    restrictionNotice: null
  };
}
