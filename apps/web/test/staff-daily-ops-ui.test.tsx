import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  PickupLocationDto,
  StaffTimeEntryDto,
  StaffUserDto,
  TipReconciliationPreviewDto
} from '@coffee/shared';
import { ToastProvider } from '../src/design-system/ToastContext.js';
import * as StaffAuthContextModule from '../src/features/staff/StaffAuthContext.js';
import { StaffAvailabilityPage } from '../src/features/staff/StaffAvailabilityPage.js';
import { BranchKioskPage } from '../src/features/staff/BranchKioskPage.js';
import { StaffOperationsPage } from '../src/features/staff/StaffOperationsPage.js';
import { api } from '../src/lib/apiClient.js';
import { I18nProvider, useI18n } from '../src/lib/i18n.js';
import { PlatformProvider } from '../src/platform/context.js';
import { createWebAdapter } from '../src/platform/web.js';

const branchAId = '11111111-1111-4111-8111-111111111111';
const branchBId = '22222222-2222-4222-8222-222222222222';
const nowIso = '2026-11-24T01:00:00.000Z';

const branchLocations: PickupLocationDto[] = [
  {
    id: branchAId,
    merchantId: 'merch-1',
    slug: 'bkk1-flagship',
    name: 'Kampot Coffee — BKK1 Flagship',
    district: 'BKK1',
    address: 'St 51, BKK1',
    pickupInstructions: 'Counter pickup',
    operatingHoursText: '06:30–20:30',
    latitude: 11.55,
    longitude: 104.92,
    isOpen: true,
    isDefault: true,
    sortOrder: 0
  },
  {
    id: branchBId,
    merchantId: 'merch-1',
    slug: 'toul-kork',
    name: 'Kampot Coffee — Toul Kork',
    district: 'Toul Kork',
    address: 'St 315, Toul Kork',
    pickupInstructions: 'Counter pickup',
    operatingHoursText: '07:00–20:00',
    latitude: 11.58,
    longitude: 104.89,
    isOpen: true,
    isDefault: false,
    sortOrder: 1
  }
];

const baristaBranchA: StaffUserDto = {
  id: 'barista-u1',
  email: 'sokha@coffee.local',
  displayName: 'Sokha Barista',
  role: 'staff',
  roleKey: 'barista',
  roleName: 'Barista',
  permissions: ['ops.self.access', 'orders.read'],
  branchScopeMode: 'selected_branches',
  branchIds: [branchAId],
  isActive: true,
  createdAt: nowIso,
  updatedAt: nowIso
};

const managerBranchA: StaffUserDto = {
  id: 'manager-u1',
  email: 'manager@coffee.local',
  displayName: 'Dara Manager',
  role: 'admin',
  roleKey: 'branch_manager',
  roleName: 'Branch Manager',
  permissions: [
    'ops.self.access',
    'ops.schedules.manage',
    'ops.payroll.manage',
    'ops.training.manage',
    'ops.checklists.manage',
    'ops.maintenance.manage',
    'catalog.availability.toggle',
    'orders.read'
  ],
  branchScopeMode: 'all_branches',
  branchIds: [],
  isActive: true,
  createdAt: nowIso,
  updatedAt: nowIso
};

function LocaleSwitchHelper() {
  const { locale, toggleLocale } = useI18n();
  return (
    <button type="button" onClick={toggleLocale}>
      SwitchLocale:{locale}
    </button>
  );
}

function renderWithApp(ui: React.ReactElement, initialPath = '/staff/operations') {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <PlatformProvider overrideAdapter={createWebAdapter()}>
      <QueryClientProvider client={qc}>
        <I18nProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[initialPath]}>
              <Routes>
                <Route
                  path="/staff/*"
                  element={
                    <>
                      <LocaleSwitchHelper />
                      {ui}
                    </>
                  }
                />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>
    </PlatformProvider>
  );
}

describe('Domain 6 Staff & Daily Operations UI', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    window.localStorage.clear();
    for (const s of spies.splice(0)) s.mockRestore();
  });

  function stubCommonStaffOpsApis() {
    spies.push(vi.spyOn(api.locations, 'list').mockResolvedValue({ locations: branchLocations }));
    spies.push(
      vi.spyOn(api.staffOps, 'getMySchedule').mockResolvedValue({
        shifts: [],
        leaveRequests: [],
        swaps: []
      })
    );
    spies.push(vi.spyOn(api.staffOps, 'getMyAttendance').mockResolvedValue({ entries: [] }));
    spies.push(vi.spyOn(api.staffOps, 'getMyTimesheets').mockResolvedValue({ timesheets: [] }));
    spies.push(vi.spyOn(api.staffOps, 'getMyTips').mockResolvedValue({ tipPools: [] }));
    spies.push(
      vi.spyOn(api.staffOps, 'getMyTrainingPerformance').mockResolvedValue({
        assignments: [],
        skills: [],
        goals: [],
        sharedReviews: []
      })
    );
    spies.push(
      vi.spyOn(api.staffOps, 'listChecklistTemplates').mockResolvedValue({ templates: [] })
    );
    spies.push(vi.spyOn(api.staffOps, 'listChecklistRuns').mockResolvedValue({ runs: [] }));
    spies.push(
      vi.spyOn(api.staffOps, 'listOperationalAlerts').mockResolvedValue({
        unreadCount: 0,
        alerts: []
      })
    );
  }

  it('scopes self-only barista to authorized branch, hides manager tabs, masks kiosk PIN & supports EN/KH', async () => {
    stubCommonStaffOpsApis();
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: baristaBranchA,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );

    const punchEntry: StaffTimeEntryDto = {
      id: 'entry-1',
      merchantId: 'merch-1',
      branchId: branchAId,
      branchName: branchLocations[0]!.name,
      membershipId: 'm-sokha',
      staffName: 'Sokha Barista',
      shiftId: null,
      linkedRegisterSessionId: null,
      localShiftDate: '2026-11-24',
      endLocalShiftDate: null,
      isOvernight: false,
      status: 'clocked_in',
      clockInAt: nowIso,
      clockOutAt: null,
      breakMinutes: 0,
      paidBreakMinutes: 0,
      unpaidBreakMinutes: 0,
      totalWorkedMinutes: 0,
      regularMinutes: 0,
      overtimeMinutes: 0,
      lateMinutes: 0,
      missedClockOutFlag: false,
      correctionCount: 0,
      assignedTimesheetId: null,
      legacyOverlapFlagged: false,
      legacyOverlapNote: null,
      punches: [],
      corrections: [],
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const punchSpy = vi
      .spyOn(api.staffOps, 'punchAttendance')
      .mockResolvedValue({ entry: punchEntry });
    spies.push(punchSpy);

    const user = userEvent.setup();
    renderWithApp(<StaffOperationsPage />);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Staff & Daily Operations' })).toBeInTheDocument());

    // Branch selector only shows Branch A (Branch B filtered out)
    const branchSelect = screen.getByLabelText('Branch');
    await user.click(branchSelect);
    const branchOptions = await screen.findAllByRole('option');
    expect(branchOptions.map((o) => o.textContent)).toEqual([
      'Kampot Coffee — BKK1 Flagship'
    ]);
    await user.keyboard('{Escape}');

    // Self-only tabs visible; manager-only tabs hidden
    expect(screen.getByRole('tab', { name: 'My Shift & Kiosk' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'SOPs & Checklists' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Schedules & Swaps' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Timesheets & Tips' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Equipment Maintenance' })).not.toBeInTheDocument();

    // One-tap clock in
    await user.click(screen.getByRole('button', { name: 'Clock In' }));
    expect(punchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: branchAId, punchType: 'clock_in' })
    );

    // Normal punch form keeps terminal credentials completely separate
    expect(screen.queryByLabelText(/terminal token/i)).not.toBeInTheDocument();

    // Pair Branch Tablet Once, load branch roster, and verify short ID + masked PIN + QR fallback
    spies.push(
      vi.spyOn(api.staffOps, 'getKioskTerminalRoster').mockResolvedValue({
        terminal: {
          id: 'term-1',
          branchId: branchAId,
          branchName: branchLocations[0]!.name,
          terminalCode: 'TAB-A1',
          name: 'BKK1 Counter Tablet'
        },
        roster: [
          {
            membershipId: 'm-sokha',
            displayName: 'Sokha Barista',
            roleKey: 'barista',
            staffShortCode: 'KC-01',
            hasKioskPin: true,
            hasKioskQr: true,
            isLocked: false
          }
        ]
      })
    );

    await user.click(screen.getByRole('button', { name: 'Branch Kiosk Punch' }));
    const pairInput = screen.getByLabelText('Pair Branch Tablet Once');
    await user.type(pairInput, 'ksk_tablet_secret_1');
    await user.click(screen.getByRole('button', { name: 'Pair Branch Tablet Once' }));

    await waitFor(() => expect(screen.getByText('Sokha Barista')).toBeInTheDocument());
    expect(screen.getByLabelText('Short Staff ID')).toBeInTheDocument();
    const pinInput = screen.getByLabelText('Personal Kiosk PIN') as HTMLInputElement;
    expect(pinInput.type).toBe('password');
    expect(pinInput.inputMode).toBe('numeric');
    await user.click(screen.getByRole('button', { name: 'Scan QR Badge' }));
    expect(screen.getByLabelText('Manual / Scanner QR Token Fallback')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // Toggle localization -> Khmer renders cleanly, then restore EN
    await user.click(screen.getByRole('button', { name: 'SwitchLocale:en' }));
    expect(
      screen.getByRole('heading', { name: 'បុគ្គលិក និងប្រតិបត្តិការប្រចាំថ្ងៃ' })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'SwitchLocale:kh' }));
  });

  it('displays tip reconciliation excluding Stripe Sandbox & service charges and renders maintenance lockout badges', async () => {
    stubCommonStaffOpsApis();
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: managerBranchA,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    spies.push(vi.spyOn(api.staffOps, 'listTimesheets').mockResolvedValue({ timesheets: [] }));
    spies.push(vi.spyOn(api.staffOps, 'listTimesheetExports').mockResolvedValue({ exports: [] }));
    spies.push(vi.spyOn(api.staffOps, 'listAttendanceEntries').mockResolvedValue({ entries: [] }));
    spies.push(vi.spyOn(api.staffOps, 'listTipPools').mockResolvedValue({ tipPools: [] }));

    const preview: TipReconciliationPreviewDto = {
      branchId: branchAId,
      periodStart: '2026-11-24',
      periodEnd: '2026-11-24',
      verifiedRealOrderCount: 2,
      verifiedRealTipCents: 900,
      serviceChargeCentsExcludedFromTips: 100,
      excludedSandboxOrderCount: 1,
      excludedSandboxTipCents: 500,
      excludedUnverifiedOrderCount: 1,
      excludedUnverifiedTipCents: 200,
      excludedRefundedOrderCount: 1,
      excludedRefundedTipCents: 400,
      alreadyAllocatedOrderCount: 0,
      alreadyAllocatedTipCents: 0,
      eligibleOrders: []
    };
    spies.push(vi.spyOn(api.staffOps, 'reconcileTips').mockResolvedValue({ preview }));

    spies.push(
      vi.spyOn(api.staffEquipment, 'getOverview').mockResolvedValue({
        overview: {
          branchId: branchAId,
          branchName: branchLocations[0]!.name,
          hardwareVerificationStatus: 'simulated_software_verified_awaiting_live_hardware',
          telemetryPolicy: {
            defaultStaleSeconds: 900,
            failClosedOnStaleTelemetry: true,
            manualOverridePrecedence: 'maintenance_restriction > manual_override > stale > telemetry'
          },
          equipment: [
            {
              id: 'eq-1',
              merchantId: 'merch-1',
              branchId: branchAId,
              equipmentCode: 'espresso_machine',
              equipmentName: 'La Marzocco Linea PB #1',
              isOperational: false,
              operationalStatus: 'out_of_service_maintenance',
              readinessSource: 'maintenance_restriction',
              manualOverrideActive: false,
              manualOverrideOperational: null,
              manualOverrideReason: null,
              manualOverrideAt: null,
              maintenanceRestrictionActive: true,
              maintenanceRestrictionReason: 'Repair ticket MNT-KC-001: Pump seal leak',
              activeMaintenanceTicketId: 'tk-1',
              lastTelemetryStatus: 'operational',
              lastTelemetryAt: nowIso,
              lastSequenceNum: 12,
              staleAfterSeconds: 900,
              isStale: false,
              staleReason: null,
              note: null,
              updatedAt: nowIso
            }
          ],
          recentEvents: []
        }
      })
    );
    spies.push(vi.spyOn(api.staffOps, 'listMaintenanceSchedules').mockResolvedValue({ schedules: [] }));
    spies.push(
      vi.spyOn(api.staffOps, 'listRepairTickets').mockResolvedValue({
        tickets: [
          {
            id: 'tk-1',
            merchantId: 'merch-1',
            branchId: branchAId,
            branchName: branchLocations[0]!.name,
            ticketNumber: 'MNT-KC-001',
            equipmentCode: 'espresso_machine',
            equipmentName: 'La Marzocco Linea PB #1',
            priority: 'critical',
            status: 'open',
            takesEquipmentOutOfService: true,
            issueSummary: 'Pump seal leak',
            technicianName: 'Dara Tech',
            technicianNotes: null,
            partsCostCents: 4500,
            laborCostCents: 3000,
            totalServiceCostCents: 7500,
            currency: 'USD',
            reportedByUserId: 'manager-u1',
            closedByUserId: null,
            closedAt: null,
            resolutionSummary: null,
            createdAt: nowIso,
            updatedAt: nowIso
          }
        ]
      })
    );
    spies.push(vi.spyOn(api.staffOps, 'listInspections').mockResolvedValue({ inspections: [] }));

    const user = userEvent.setup();
    renderWithApp(<StaffOperationsPage />);

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Timesheets & Tips' })).toBeInTheDocument());
    expect(screen.getByRole('note')).toHaveTextContent('Staging operational fixtures active');

    await user.click(screen.getByRole('tab', { name: 'Timesheets & Tips' }));
    await waitFor(() => expect(screen.getByText('Verified Real Tips')).toBeInTheDocument());
    expect(screen.getByText('$9.00')).toBeInTheDocument();
    expect(screen.getByText('Excluded Service Charges')).toBeInTheDocument();
    expect(screen.getByText('$1.00')).toBeInTheDocument();
    expect(screen.getByText('Excluded Stripe Sandbox')).toBeInTheDocument();
    expect(screen.getByText('$5.00')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Equipment Maintenance' }));
    await waitFor(() => expect(screen.getByText('Out of Service (Maintenance)')).toBeInTheDocument());
    expect(screen.getByText('Locks Availability')).toBeInTheDocument();
  });

  it('disables equipment toggle on StaffAvailabilityPage when an active maintenance restriction locks it', async () => {
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: managerBranchA,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    spies.push(
      vi.spyOn(api.staffMenu, 'list').mockResolvedValue({
        locations: branchLocations,
        branchOverrides: [],
        categories: [],
        products: [],
        optionGroups: []
      })
    );
    spies.push(
      vi.spyOn(api.staffAvailability, 'pilotOverview').mockResolvedValue({
        overview: {
          branchId: branchAId,
          restrictions: [],
          equipment: [
            {
              id: 'eq-1',
              merchantId: 'merch-1',
              branchId: branchAId,
              equipmentCode: 'espresso_machine',
              equipmentName: 'La Marzocco Linea PB #1',
              isOperational: false,
              note: 'Repair ticket MNT-KC-001',
              maintenanceRestrictionActive: true,
              maintenanceRestrictionReason: 'Repair ticket MNT-KC-001: Pump seal leak',
              operationalStatus: 'out_of_service_maintenance',
              readinessSource: 'maintenance_restriction',
              updatedAt: nowIso
            }
          ],
          ingredients: [],
          productServings: [],
          openDependencies: []
        }
      })
    );

    const user = userEvent.setup();
    renderWithApp(<StaffAvailabilityPage />, '/staff/availability');
    await waitFor(() => expect(screen.getByLabelText('Branch scope')).toBeInTheDocument());
    await user.click(screen.getByLabelText('Branch scope'));
    await user.click(await screen.findByRole('option', { name: /Kampot Coffee — BKK1 Flagship/i }));

    await waitFor(() => expect(screen.getByText('Out of Service (Maintenance)')).toBeInTheDocument());
    const toggle = screen.getByRole('switch', { name: 'Toggle La Marzocco Linea PB #1' });
    expect(toggle).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Manage repair ticket in Daily Ops' })).toBeInTheDocument();
  });

  it('supports editable recurring EN/KH multi-item SOP authoring, missed alerts, and payroll batch/overlap controls', async () => {
    stubCommonStaffOpsApis();
    spies.push(
      vi.spyOn(StaffAuthContextModule, 'useStaffAuth').mockReturnValue({
        staff: managerBranchA,
        isLoading: false,
        login: vi.fn(),
        logout: vi.fn(),
        refresh: vi.fn()
      })
    );
    spies.push(
      vi.spyOn(api.staffOps, 'listOperationalAlerts').mockResolvedValue({
        unreadCount: 1,
        alerts: [
          {
            id: 'al-1',
            merchantId: 'merch-1',
            branchId: branchAId,
            branchName: branchLocations[0]!.name,
            alertType: 'checklist_missed',
            sourceType: 'checklist_runs',
            sourceId: 'run-1',
            recipientMembershipId: 'mgr-m1',
            title: 'Overdue SOP: Opening Check',
            message: 'BKK1 Flagship missed 07:30 ICT checklist.',
            messageKh: 'សាខា BKK1 យឺតពេល 07:30 ICT។',
            dedupeKey: 'checklist_missed:run-1:mgr-m1',
            notificationDeliveryId: null,
            readAt: null,
            createdAt: nowIso
          }
        ]
      })
    );
    spies.push(
      vi.spyOn(api.staffOps, 'listTimesheets').mockResolvedValue({
        timesheets: [
          {
            id: 'ts-1',
            merchantId: 'merch-1',
            branchId: branchAId,
            branchName: branchLocations[0]!.name,
            membershipId: 'm-sokha',
            staffName: 'Sokha Barista',
            roleKey: 'barista',
            periodStart: '2026-11-20',
            periodEnd: '2026-11-21',
            status: 'draft',
            regularMinutes: 240,
            overtimeMinutes: 0,
            paidBreakMinutes: 15,
            unpaidBreakMinutes: 0,
            lateMinutes: 0,
            shiftCount: 1,
            missedPunchCount: 0,
            correctionCount: 0,
            linkedRegisterSessionsCount: 0,
            registerDiscrepancyCount: 0,
            approvedTipCents: 600,
            revisionNumber: 1,
            exportCount: 1,
            lastExportBatchId: 'batch-1111',
            overlapReviewStatus: 'ambiguous_overlap_review_required',
            overlapReviewNote: 'Overlapping legacy period requires confirmation.',
            approvedByUserId: null,
            approvedAt: null,
            exportedAt: null,
            note: null,
            payrollDisclaimer: 'External payroll only',
            updatedAt: nowIso
          }
        ]
      })
    );
    spies.push(vi.spyOn(api.staffOps, 'listTimesheetExports').mockResolvedValue({
        exports: [
          {
            id: 'batch-1111',
            branchId: branchAId,
            periodStart: '2026-11-20',
            periodEnd: '2026-11-20',
            format: 'csv',
            includeUnapproved: false,
            exportFingerprint: 'abc123fingerprint',
            batchComposition: 'repeat',
            initialExportCount: 0,
            repeatExportCount: 1,
            previewCount: 0,
            isRepeatExport: true,
            priorExportId: 'batch-0000',
            timesheetCount: 1,
            exportedByUserId: 'mgr-1',
            createdAt: nowIso
          }
        ]
      }));
    spies.push(
      vi.spyOn(api.staffOps, 'listPayrollOverlapDisputes').mockResolvedValue({
        branchId: branchAId,
        disputedAttendanceEntries: [],
        disputedTipAllocations: []
      })
    );
    spies.push(
      vi.spyOn(api.staffOps, 'getEvidenceMigrationStatus').mockResolvedValue({
        totalPrivateEvidenceCount: 0,
        dbPrivateCount: 0,
        supabasePrivateCount: 0,
        legacyPublicPendingRevocationCount: 0,
        sharedReferenceReviewCount: 0,
        unassignedOrAmbiguousCount: 0,
        incompleteOrFailedCount: 0,
        pendingLegacyPublicAssets: [],
        sharedReferenceAssets: [],
        branchReviewAssets: []
      })
    );
    spies.push(vi.spyOn(api.staffOps, 'listAttendanceEntries').mockResolvedValue({ entries: [] }));
    spies.push(vi.spyOn(api.staffOps, 'listTipPools').mockResolvedValue({ tipPools: [] }));
    spies.push(
      vi.spyOn(api.staffOps, 'reconcileTips').mockResolvedValue({
        preview: {
          branchId: branchAId,
          periodStart: '2026-11-24',
          periodEnd: '2026-11-24',
          verifiedRealOrderCount: 0,
          verifiedRealTipCents: 0,
          serviceChargeCentsExcludedFromTips: 0,
          excludedSandboxOrderCount: 0,
          excludedSandboxTipCents: 0,
          excludedUnverifiedOrderCount: 0,
          excludedUnverifiedTipCents: 0,
          excludedRefundedOrderCount: 0,
          excludedRefundedTipCents: 0,
          alreadyAllocatedOrderCount: 0,
          alreadyAllocatedTipCents: 0,
          eligibleOrders: []
        }
      })
    );
    const createTplSpy = vi
      .spyOn(api.staffOps, 'createChecklistTemplate')
      .mockResolvedValue({
        template: {
          id: 'tpl-new',
          merchantId: 'merch-1',
          branchId: branchAId,
          code: 'open_sop_2',
          title: 'Opening Check',
          titleKh: 'បញ្ជីបើកហាង',
          checklistType: 'opening',
          recurrenceRule: 'daily_open',
          dueTimeLocal: '07:30',
          requiresAcknowledgment: true,
          requiresManagerReview: true,
          isActive: true,
          latestVersion: null,
          versionsCount: 1,
          updatedAt: nowIso
        }
      });
    spies.push(createTplSpy);

    const user = userEvent.setup();
    renderWithApp(<StaffOperationsPage />);

    await waitFor(() => expect(screen.getByRole('tab', { name: 'SOPs & Checklists' })).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: 'SOPs & Checklists' }));

    await waitFor(() => expect(screen.getByText('Overdue SOP: Opening Check')).toBeInTheDocument());
    expect(screen.getByLabelText('Recurrence schedule')).toBeInTheDocument();
    expect(screen.getByLabelText('Due Time ICT')).toBeInTheDocument();
    expect(screen.getByLabelText('Khmer SOP instructions')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add Checklist Item' }));
    await user.type(screen.getByLabelText('Checklist item 2 EN'), 'Wipe espresso group head');
    await user.click(screen.getByRole('button', { name: 'Create Versioned SOP Template' }));
    expect(createTplSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        recurrenceRule: 'daily_open',
        dueTimeLocal: '07:30',
        items: expect.arrayContaining([
          expect.objectContaining({ label: 'Wipe espresso group head' })
        ])
      })
    );

    await user.click(screen.getByRole('tab', { name: 'Timesheets & Tips' }));
    await waitFor(() => expect(screen.getByText('Overlap Review Required')).toBeInTheDocument());
    expect(screen.getByText('Repeat Download (Same Revision)')).toBeInTheDocument();
  });

  it('renders dedicated /staff/kiosk punch-only route when logged out, clears inputs between staff & hides staff portal links', async () => {
    window.localStorage.setItem('kampot_branch_kiosk_token', 'ksk_tablet_secret_logged_out');
    spies.push(
      vi.spyOn(api.staffOps, 'getKioskTerminalRoster').mockResolvedValue({
        terminal: {
          id: 'term-standalone',
          branchId: branchAId,
          branchName: branchLocations[0]!.name,
          terminalCode: 'KSK-BKK1',
          name: 'Counter Standalone Tablet'
        },
        roster: [
          {
            membershipId: 'm-sokha',
            displayName: 'Sokha Barista',
            roleKey: 'barista',
            staffShortCode: 'KC-01',
            hasKioskPin: true,
            hasKioskQr: true,
            isLocked: false
          },
          {
            membershipId: 'm-vanna',
            displayName: 'Vanna Barista',
            roleKey: 'barista',
            staffShortCode: 'KC-02',
            hasKioskPin: true,
            hasKioskQr: false,
            isLocked: false
          }
        ]
      })
    );
    const punchSpy = vi.spyOn(api.staffOps, 'kioskPunch').mockResolvedValue({
      entry: {
        id: 'entry-k1',
        merchantId: 'merch-1',
        branchId: branchAId,
        branchName: branchLocations[0]!.name,
        membershipId: 'm-sokha',
        staffName: 'Sokha Barista',
        shiftId: null,
        linkedRegisterSessionId: null,
        localShiftDate: '2026-11-24',
        endLocalShiftDate: null,
        isOvernight: false,
        status: 'clocked_in',
        clockInAt: nowIso,
        clockOutAt: null,
        breakMinutes: 0,
        paidBreakMinutes: 0,
        unpaidBreakMinutes: 0,
        totalWorkedMinutes: 0,
        regularMinutes: 0,
        overtimeMinutes: 0,
        lateMinutes: 0,
        missedClockOutFlag: false,
        correctionCount: 0,
        assignedTimesheetId: null,
        legacyOverlapFlagged: false,
        legacyOverlapNote: null,
        punches: [
          {
            id: 'p-1',
            timeEntryId: 'entry-k1',
            punchType: 'clock_in',
            punchSource: 'branch_kiosk_pin',
            kioskTerminalId: 'term-standalone',
            recordedAt: nowIso,
            idempotencyKey: 'k-1',
            isImmutableOriginal: true,
            note: null
          }
        ],
        corrections: [],
        createdAt: nowIso,
        updatedAt: nowIso
      }
    });
    spies.push(punchSpy);

    const user = userEvent.setup();
    renderWithApp(<BranchKioskPage />, '/staff/kiosk');

    await waitFor(() => expect(screen.getByText('Branch Attendance Kiosk')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('Sokha Barista')).toBeInTheDocument());

    // Zero staff management navigation links on standalone kiosk page
    expect(screen.queryByRole('link', { name: /Orders|Timesheets|Schedules|Settings|Users/i })).not.toBeInTheDocument();

    // Select Sokha, enter PIN, then switch to Vanna -> PIN must clear between staff!
    await user.click(screen.getByText('Sokha Barista'));
    const pinInput = screen.getByLabelText('Personal Kiosk PIN') as HTMLInputElement;
    await user.type(pinInput, '4829');
    expect(pinInput.value).toBe('4829');

    await user.click(screen.getByText('Vanna Barista'));
    expect(pinInput.value).toBe('');

    // Enter Vanna's PIN and submit -> inputs clear cleanly afterwards
    await user.type(pinInput, '1357');
    await user.click(screen.getByRole('button', { name: 'Submit Kiosk Punch' }));
    await waitFor(() => expect(punchSpy).toHaveBeenCalled());
    expect(pinInput.value).toBe('');

    // Switch to Khmer on standalone kiosk page
    await user.click(screen.getByRole('button', { name: 'SwitchLocale:en' }));
    expect(screen.getByText('អេក្រង់ Kiosk ចុះវត្តមានសាខា')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'SwitchLocale:kh' }));
  });
});
