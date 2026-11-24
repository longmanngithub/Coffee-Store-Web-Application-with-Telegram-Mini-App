import { describe, expect, it } from 'vitest';
import {
  allocateIntegerCents,
  computeLocalShiftAttribution,
  evaluateEquipmentReadinessState,
  evaluateTimeEntryMetrics,
  toBranchLocalDate,
  toBranchLocalTime
} from '@coffee/shared';

describe('Domain 6 pure staff & daily operations rules', () => {
  it('computes branch-local Asia/Phnom_Penh overnight shift attribution across midnight', () => {
    // 2026-11-24T22:30:00+07:00 -> 2026-11-25T06:30:00+07:00
    const startsAt = '2026-11-24T15:30:00.000Z';
    const endsAt = '2026-11-24T23:30:00.000Z';

    expect(toBranchLocalDate(startsAt)).toBe('2026-11-24');
    expect(toBranchLocalTime(startsAt)).toBe('22:30');
    expect(toBranchLocalDate(endsAt)).toBe('2026-11-25');
    expect(toBranchLocalTime(endsAt)).toBe('06:30');

    const attr = computeLocalShiftAttribution(startsAt, endsAt);
    expect(attr.startLocalDate).toBe('2026-11-24');
    expect(attr.endLocalDate).toBe('2026-11-25');
    expect(attr.isOvernight).toBe(true);
    expect(attr.scheduledMinutes).toBe(480);
    expect(attr.localDateSplits).toEqual([
      { localDate: '2026-11-24', minutes: 90 },
      { localDate: '2026-11-25', minutes: 390 }
    ]);
  });

  it('evaluates lateness grace, paid vs unpaid break deduction, overtime, and missed clock-out', () => {
    const completed = evaluateTimeEntryMetrics({
      scheduledStartAt: '2026-11-24T00:00:00.000Z', // 07:00 ICT
      scheduledEndAt: '2026-11-24T08:00:00.000Z', // 15:00 ICT
      clockInAt: '2026-11-24T00:15:00.000Z', // 15m late (> 10m grace)
      clockOutAt: '2026-11-24T09:15:00.000Z', // 9h elapsed (540m)
      breakMinutes: 45,
      paidBreakThresholdMinutes: 15,
      deductUnpaidBreakMinutes: true,
      lateGraceMinutes: 10,
      dailyOvertimeThresholdMinutes: 480,
      missedPunchAlertAfterMinutes: 60
    });

    expect(completed.lateMinutes).toBe(15);
    expect(completed.paidBreakMinutes).toBe(15);
    expect(completed.unpaidBreakMinutes).toBe(30);
    expect(completed.totalWorkedMinutes).toBe(510);
    expect(completed.regularMinutes).toBe(480);
    expect(completed.overtimeMinutes).toBe(30);
    expect(completed.missedClockOutFlag).toBe(false);

    const missed = evaluateTimeEntryMetrics({
      scheduledStartAt: '2026-11-24T00:00:00.000Z',
      scheduledEndAt: '2026-11-24T08:00:00.000Z',
      clockInAt: '2026-11-24T00:02:00.000Z',
      clockOutAt: null,
      breakMinutes: 0,
      paidBreakThresholdMinutes: 15,
      deductUnpaidBreakMinutes: true,
      lateGraceMinutes: 10,
      dailyOvertimeThresholdMinutes: 480,
      missedPunchAlertAfterMinutes: 60,
      now: new Date('2026-11-24T09:30:00.000Z') // 90m past scheduled end
    });

    expect(missed.lateMinutes).toBe(0);
    expect(missed.missedClockOutFlag).toBe(true);
  });

  it('allocates integer tip cents with deterministic largest remainder and zero cent drift', () => {
    const shares = allocateIntegerCents(1000, [
      { id: 'member-b', weight: 300 },
      { id: 'member-a', weight: 300 },
      { id: 'member-c', weight: 300 }
    ]);

    const sum = shares.reduce((acc, s) => acc + s.allocatedCents, 0);
    expect(sum).toBe(1000);
    expect(shares.find((s) => s.id === 'member-a')?.allocatedCents).toBe(334);
    expect(shares.find((s) => s.id === 'member-b')?.allocatedCents).toBe(333);
    expect(shares.find((s) => s.id === 'member-c')?.allocatedCents).toBe(333);
  });

  it('enforces 4-tier equipment readiness precedence where confirmed maintenance overrides manual override and telemetry', () => {
    const now = new Date('2026-11-24T05:00:00.000Z');
    const underMaintenance = evaluateEquipmentReadinessState({
      maintenanceRestrictionActive: true,
      maintenanceRestrictionReason: 'Boiler valve leak — Ticket MNT-KC-001',
      manualOverrideActive: true,
      manualOverrideOperational: true,
      isOperational: true,
      operationalStatus: 'operational',
      readinessSource: 'telemetry',
      lastTelemetryStatus: 'operational',
      lastTelemetryAt: now,
      staleAfterSeconds: 300,
      failClosedOnStaleTelemetry: true,
      now
    });

    expect(underMaintenance.effectiveOperational).toBe(false);
    expect(underMaintenance.effectiveStatus).toBe('out_of_service_maintenance');
    expect(underMaintenance.effectiveSource).toBe('maintenance_restriction');

    const clearedMaintenanceWithOverride = evaluateEquipmentReadinessState({
      maintenanceRestrictionActive: false,
      manualOverrideActive: true,
      manualOverrideOperational: true,
      isOperational: true,
      operationalStatus: 'operational',
      readinessSource: 'telemetry',
      lastTelemetryStatus: 'offline',
      lastTelemetryAt: now,
      staleAfterSeconds: 300,
      failClosedOnStaleTelemetry: true,
      now
    });

    expect(clearedMaintenanceWithOverride.effectiveOperational).toBe(true);
    expect(clearedMaintenanceWithOverride.effectiveStatus).toBe('maintenance_override');
  });
});
