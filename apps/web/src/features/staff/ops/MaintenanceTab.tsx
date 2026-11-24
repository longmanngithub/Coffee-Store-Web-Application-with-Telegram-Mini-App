import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ClipboardCheck, ShieldAlert, Wrench } from 'lucide-react';
import { useState } from 'react';
import {
  INSPECTION_OUTCOMES,
  MAINTENANCE_TASK_TYPES,
  REPAIR_TICKET_PRIORITIES,
  type EquipmentRepairTicketDto,
  type InspectionOutcome,
  type MaintenanceTaskType,
  type RepairTicketPriority
} from '@coffee/shared';
import { SectionCard } from '../../../design-system/Feedback.js';
import { ModalDialog } from '../../../design-system/ModalDialog.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { api } from '../../../lib/apiClient.js';
import { useI18n } from '../../../lib/i18n.js';
import { broadcastInventoryAndAvailabilityChange, invalidateInventoryAndAvailabilityQueries } from '../../../lib/inventorySync.js';
import { OpsStatusBadge, formatBranchIctTime, formatMoney, formatOpsError } from './opsShared.js';

export function MaintenanceTab({ activeBranchId }: { activeBranchId: string }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const eqQuery = useQuery({
    queryKey: ['staff-equipment-overview', activeBranchId],
    queryFn: () => api.staffEquipment.getOverview(activeBranchId),
    enabled: Boolean(activeBranchId)
  });
  const schedulesQuery = useQuery({
    queryKey: ['staff-ops-maint-schedules', activeBranchId],
    queryFn: () => api.staffOps.listMaintenanceSchedules(activeBranchId),
    enabled: Boolean(activeBranchId)
  });
  const ticketsQuery = useQuery({
    queryKey: ['staff-ops-maint-tickets', activeBranchId],
    queryFn: () => api.staffOps.listRepairTickets({ branchId: activeBranchId }),
    enabled: Boolean(activeBranchId)
  });
  const inspectionsQuery = useQuery({
    queryKey: ['staff-ops-maint-inspections', activeBranchId],
    queryFn: () => api.staffOps.listInspections(activeBranchId),
    enabled: Boolean(activeBranchId)
  });

  const invalidateMaint = () => {
    void qc.invalidateQueries({ queryKey: ['staff-ops-maint-schedules'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-maint-tickets'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-maint-inspections'] });
    invalidateInventoryAndAvailabilityQueries(qc);
    broadcastInventoryAndAvailabilityChange('staff_operations_maintenance');
  };

  // New repair ticket
  const [eqCode, setEqCode] = useState('espresso_machine');
  const [eqName, setEqName] = useState('La Marzocco Linea PB #1');
  const [priority, setPriority] = useState<RepairTicketPriority>('high');
  const [outOfService, setOutOfService] = useState(true);
  const [issueSummary, setIssueSummary] = useState('');
  const [partsDollars, setPartsDollars] = useState('0');
  const [laborDollars, setLaborDollars] = useState('0');

  const createTicketMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createRepairTicket({
        branchId: activeBranchId,
        equipmentCode: eqCode.trim(),
        equipmentName: eqName.trim(),
        priority,
        takesEquipmentOutOfService: outOfService,
        issueSummary: issueSummary.trim(),
        partsCostCents: Math.max(0, Math.round(Number(partsDollars || '0') * 100)),
        laborCostCents: Math.max(0, Math.round(Number(laborDollars || '0') * 100))
      }),
    onSuccess: (res) => {
      showToast(
        res.ticket.takesEquipmentOutOfService
          ? `Opened out-of-service ticket ${res.ticket.ticketNumber}. Branch equipment locked.`
          : `Opened repair ticket ${res.ticket.ticketNumber}.`
      );
      setIssueSummary('');
      invalidateMaint();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Close ticket modal
  const [closingTicket, setClosingTicket] = useState<EquipmentRepairTicketDto | null>(null);
  const [resolutionText, setResolutionText] = useState('');
  const [closePartsDollars, setClosePartsDollars] = useState('0');
  const [closeLaborDollars, setCloseLaborDollars] = useState('0');

  const closeTicketMutation = useMutation({
    mutationFn: () =>
      api.staffOps.closeRepairTicket(closingTicket!.id, {
        resolutionSummary: resolutionText.trim(),
        partsCostCents: Math.max(0, Math.round(Number(closePartsDollars || '0') * 100)),
        laborCostCents: Math.max(0, Math.round(Number(closeLaborDollars || '0') * 100))
      }),
    onSuccess: (res) => {
      showToast(`Closed ticket ${res.ticket.ticketNumber}. Equipment readiness re-evaluated.`);
      setClosingTicket(null);
      setResolutionText('');
      invalidateMaint();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Preventive schedule
  const [pmTitle, setPmTitle] = useState('Weekly Descale & Group Seal Check');
  const [pmType, setPmType] = useState<MaintenanceTaskType>('weekly_descaling');
  const [pmIntervalDays, setPmIntervalDays] = useState('7');

  const createPmMutation = useMutation({
    mutationFn: () =>
      api.staffOps.upsertMaintenanceSchedule({
        branchId: activeBranchId,
        equipmentCode: eqCode.trim(),
        equipmentName: eqName.trim(),
        taskType: pmType,
        title: pmTitle.trim(),
        intervalDays: Math.max(1, Number(pmIntervalDays) || 7),
        nextDueAt: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString()
      }),
    onSuccess: () => {
      showToast('Added preventive maintenance schedule.');
      invalidateMaint();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Inspection
  const [inspOutcome, setInspOutcome] = useState<InspectionOutcome>('pass');
  const [inspSummary, setInspSummary] = useState('');

  const createInspMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createInspection({
        branchId: activeBranchId,
        equipmentCode: eqCode.trim(),
        equipmentName: eqName.trim(),
        outcome: inspOutcome,
        checklistSummary: inspSummary.trim()
      }),
    onSuccess: () => {
      showToast('Recorded equipment inspection log.');
      setInspSummary('');
      invalidateMaint();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const equipment = eqQuery.data?.overview.equipment ?? [];
  const schedules = schedulesQuery.data?.schedules ?? [];
  const tickets = ticketsQuery.data?.tickets ?? [];
  const inspections = inspectionsQuery.data?.inspections ?? [];

  return (
    <div className="space-y-6">
      {/* Live Branch Equipment Lockout Status */}
      <SectionCard title="Branch Equipment Readiness & Maintenance Lockouts">
        <div
          className="rounded-xl border p-3 text-[0.8125rem]"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
        >
          <strong>Safety Rule:</strong> An open repair ticket marked{' '}
          <em>Takes Equipment Out of Service</em> outranks healthy telemetry signals and manual
          overrides. Physical hardware sensors remain simulated until on-site hardware commissioning.
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {equipment.map((eq) => (
            <div
              key={eq.equipmentCode}
              className="rounded-2xl border p-3.5 space-y-1.5 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{eq.equipmentName}</span>
                {eq.maintenanceRestrictionActive ? (
                  <OpsStatusBadge tone="danger" label={t('ops.out_of_service_maintenance')} />
                ) : (
                  <OpsStatusBadge
                    tone={eq.isOperational ? 'ready' : 'danger'}
                    label={eq.isOperational ? 'Operational' : eq.operationalStatus ?? 'Offline'}
                  />
                )}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>
                Code: <code>{eq.equipmentCode}</code> · Source: {eq.readinessSource ?? 'manual'}
              </div>
              {eq.maintenanceRestrictionReason ? (
                <div style={{ color: 'var(--signal-danger)' }} className="font-medium">
                  {eq.maintenanceRestrictionReason}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Open Repair Ticket */}
      <SectionCard title="Open Repair Ticket">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createTicketMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              aria-label="Equipment code"
              value={eqCode}
              onChange={(e) => setEqCode(e.target.value)}
              placeholder="espresso_machine"
              className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <input
              type="text"
              aria-label="Equipment name"
              value={eqName}
              onChange={(e) => setEqName(e.target.value)}
              placeholder="La Marzocco Linea PB #1"
              className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <select
              aria-label="Ticket priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as RepairTicketPriority)}
              className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {REPAIR_TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              required
              minLength={5}
              aria-label="Repair issue summary"
              value={issueSummary}
              onChange={(e) => setIssueSummary(e.target.value)}
              placeholder="Describe issue (e.g. Group 1 pressure drop / seal leak)"
              className="sm:col-span-1 min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <input
              type="number"
              step="0.01"
              aria-label="Parts cost USD"
              value={partsDollars}
              onChange={(e) => setPartsDollars(e.target.value)}
              placeholder="Parts $"
              className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <input
              type="number"
              step="0.01"
              aria-label="Labor cost USD"
              value={laborDollars}
              onChange={(e) => setLaborDollars(e.target.value)}
              placeholder="Labor $"
              className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>

          <label className="inline-flex min-h-[44px] items-center gap-2 text-[0.875rem] font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={outOfService}
              onChange={(e) => setOutOfService(e.target.checked)}
            />
            <span>Takes Equipment Out of Service (locks dependent drinks until closed)</span>
          </label>

          <div>
            <button
              type="submit"
              disabled={!activeBranchId || createTicketMutation.isPending || issueSummary.trim().length < 5}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <Wrench className="h-4 w-4" aria-hidden="true" />
              <span>Open Repair Ticket</span>
            </button>
          </div>
        </form>

        <div className="space-y-2.5 pt-2">
          {tickets.map((tk) => (
            <div
              key={tk.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3.5 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <div>
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>
                    {tk.ticketNumber} · {tk.equipmentName}
                  </span>
                  {tk.takesEquipmentOutOfService && tk.status !== 'closed' ? (
                    <OpsStatusBadge tone="danger" label="Locks Availability" />
                  ) : null}
                  <OpsStatusBadge
                    tone={tk.status === 'closed' ? 'ready' : 'preparing'}
                    label={tk.status.replace(/_/g, ' ')}
                  />
                </div>
                <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  {tk.issueSummary} · Service cost {formatMoney(tk.totalServiceCostCents)}
                </div>
              </div>
              {tk.status !== 'closed' ? (
                <button
                  type="button"
                  onClick={() => {
                    setClosingTicket(tk);
                    setClosePartsDollars((tk.partsCostCents / 100).toFixed(2));
                    setCloseLaborDollars((tk.laborCostCents / 100).toFixed(2));
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Close Ticket</span>
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Preventive Schedules & Inspection History */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Preventive Schedules">
          <form
            className="space-y-2 pb-3 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              createPmMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                aria-label="PM schedule title"
                value={pmTitle}
                onChange={(e) => setPmTitle(e.target.value)}
                className="sm:col-span-2 min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <input
                type="number"
                aria-label="Interval days"
                value={pmIntervalDays}
                onChange={(e) => setPmIntervalDays(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="PM task type"
                value={pmType}
                onChange={(e) => setPmType(e.target.value as MaintenanceTaskType)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {MAINTENANCE_TASK_TYPES.map((mt) => (
                  <option key={mt} value={mt}>
                    {mt.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                Save PM Schedule
              </button>
            </div>
          </form>
          <div className="space-y-2 text-[0.8125rem]">
            {schedules.map((s) => (
              <div key={s.id} className="flex justify-between rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>
                  <strong>{s.title}</strong> ({s.equipmentName})
                </span>
                <OpsStatusBadge tone={s.isOverdue ? 'danger' : 'ready'} label={`Due ${s.nextDueAt.slice(0, 10)}`} />
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard title="Inspection History">
          <form
            className="space-y-2 pb-3 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              createInspMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                aria-label="Inspection outcome"
                value={inspOutcome}
                onChange={(e) => setInspOutcome(e.target.value as InspectionOutcome)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {INSPECTION_OUTCOMES.map((io) => (
                  <option key={io} value={io}>
                    {io.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={inspSummary.trim().length < 3}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                <span>Log Inspection</span>
              </button>
            </div>
            <input
              type="text"
              aria-label="Inspection checklist summary"
              value={inspSummary}
              onChange={(e) => setInspSummary(e.target.value)}
              placeholder="Inspection findings (fail_out_of_service opens critical ticket)..."
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </form>
          <div className="space-y-2 text-[0.8125rem]">
            {inspections.map((ins) => (
              <div key={ins.id} className="flex justify-between rounded-xl border p-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <div className="font-semibold">{ins.equipmentName}</div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    {ins.checklistSummary} · {formatBranchIctTime(ins.inspectedAt)}
                  </div>
                </div>
                <OpsStatusBadge
                  tone={ins.outcome === 'pass' ? 'ready' : ins.outcome === 'conditional_pass' ? 'preparing' : 'danger'}
                  label={ins.outcome.replace(/_/g, ' ')}
                />
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      {/* Close Ticket Confirmation Dialog */}
      <ModalDialog
        open={Boolean(closingTicket)}
        onOpenChange={(open) => {
          if (!open) setClosingTicket(null);
        }}
        title="Close Repair Ticket & Restore Availability"
        description={
          closingTicket
            ? `Closing ${closingTicket.ticketNumber} (${closingTicket.equipmentName}) releases its maintenance lockout if no other blocking tickets remain.`
            : undefined
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            closeTicketMutation.mutate();
          }}
        >
          <div>
            <label htmlFor="close-res-input" className="mb-1 block text-[0.8125rem] font-semibold">
              Technician Resolution Summary
            </label>
            <input
              id="close-res-input"
              type="text"
              required
              minLength={5}
              value={resolutionText}
              onChange={(e) => setResolutionText(e.target.value)}
              placeholder="Replaced pump seal & verified 9-bar pressure..."
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="close-parts" className="mb-1 block text-[0.8125rem] font-semibold">
                Final Parts Cost ($)
              </label>
              <input
                id="close-parts"
                type="number"
                step="0.01"
                value={closePartsDollars}
                onChange={(e) => setClosePartsDollars(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <div>
              <label htmlFor="close-labor" className="mb-1 block text-[0.8125rem] font-semibold">
                Final Labor Cost ($)
              </label>
              <input
                id="close-labor"
                type="number"
                step="0.01"
                value={closeLaborDollars}
                onChange={(e) => setCloseLaborDollars(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setClosingTicket(null)}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={closeTicketMutation.isPending || resolutionText.trim().length < 5}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <span>Close & Re-Evaluate Readiness</span>
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
