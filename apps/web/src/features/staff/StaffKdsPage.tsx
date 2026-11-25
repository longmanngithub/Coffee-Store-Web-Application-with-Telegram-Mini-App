import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Coffee,
  Flame,
  PackageCheck,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Utensils
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  KdsStationCode,
  KdsStationTicketDto,
  OrderPriorityLevel,
  PackagingItemStatus
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffOrdersSkeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';

const STATIONS: Array<{ code: 'all' | KdsStationCode; label: string }> = [
  { code: 'all', label: 'All Stations' },
  { code: 'espresso_bar', label: 'Espresso Bar' },
  { code: 'cold_bar', label: 'Cold Bar' },
  { code: 'bakery_kitchen', label: 'Bakery & Kitchen' },
  { code: 'pack_handoff', label: 'Pack & Handoff' }
];

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function stationLabel(code: KdsStationCode): string {
  switch (code) {
    case 'espresso_bar':
      return 'Espresso Bar';
    case 'cold_bar':
      return 'Cold Bar';
    case 'bakery_kitchen':
      return 'Bakery & Kitchen';
    case 'pack_handoff':
      return 'Pack & Handoff';
  }
}

export function StaffKdsPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [stationFilter, setStationFilter] = useState<'all' | KdsStationCode>('all');
  const [packagingOrderId, setPackagingOrderId] = useState<string | null>(null);
  const [subDraft, setSubDraft] = useState<Record<string, { name: string; note: string }>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const staffBranch = useOptionalStaffBranch();
  const fallbackLocationsQuery = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.locations.list(),
    enabled: !staffBranch
  });

  const branches = staffBranch?.branches ?? fallbackLocationsQuery.data?.locations ?? [];
  const isBranchLocked = staffBranch?.isLocked ?? false;
  const activeBranchId =
    (isBranchLocked ? staffBranch?.activeBranchId : selectedBranchId) ||
    staffBranch?.activeBranchId ||
    branches.find((b) => b.isDefault)?.id ||
    branches[0]?.id ||
    '';

  const ticketsQuery = useQuery({
    queryKey: ['staff-kds', activeBranchId, stationFilter],
    queryFn: () =>
      api.staffKds.tickets({
        branchId: activeBranchId || undefined,
        station: stationFilter === 'all' ? undefined : stationFilter
      }),
    refetchInterval: 4000
  });

  const capacityQuery = useQuery({
    queryKey: ['staff-capacity', activeBranchId],
    queryFn: () => api.staffCapacity.get(activeBranchId),
    enabled: Boolean(activeBranchId),
    refetchInterval: 8000
  });

  const packagingQuery = useQuery({
    queryKey: ['staff-order-packaging', packagingOrderId],
    queryFn: () => api.staffOrders.getPackaging(packagingOrderId!),
    enabled: Boolean(packagingOrderId)
  });

  const bumpMutation = useMutation({
    mutationFn: (ticket: KdsStationTicketDto) =>
      api.staffKds.bumpTicket(ticket.id, {
        expectedVersion: ticket.version,
        mutationKey: `bump:${ticket.id}:v${ticket.version}`
      }),
    onSuccess: (res) => {
      showToast(
        res.idempotentReplay
          ? `Ticket #${res.ticket.orderNumber} already synced`
          : `Ticket #${res.ticket.orderNumber} (${res.ticket.productName}) → ${res.ticket.status.replace('_', ' ')}`
      );
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-capacity'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to advance ticket.', 'error');
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
    }
  });

  const priorityMutation = useMutation({
    mutationFn: ({ orderId, priorityLevel }: { orderId: string; priorityLevel: OrderPriorityLevel }) =>
      api.staffOrders.updatePriority(orderId, { priorityLevel }),
    onSuccess: () => {
      showToast('Order priority updated');
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update priority.', 'error');
    }
  });

  const togglePauseMutation = useMutation({
    mutationFn: ({ branchId, isPaused }: { branchId: string; isPaused: boolean }) =>
      api.staffCapacity.update(branchId, {
        isPaused,
        pauseReason: isPaused ? 'Paused by barista lead on KDS' : null
      }),
    onSuccess: (res) => {
      showToast(
        res.capacity.isPaused ? 'Branch ordering paused' : 'Branch ordering resumed'
      );
      void qc.invalidateQueries({ queryKey: ['staff-capacity'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update branch capacity.', 'error');
    }
  });

  const updatePackagingMutation = useMutation({
    mutationFn: (payload: {
      orderId: string;
      code: string;
      status: PackagingItemStatus;
      packedQty: number;
      substitutePackagingCode?: string | null;
      substitutePackagingName?: string | null;
      note?: string | null;
    }) =>
      api.staffOrders.updatePackaging(payload.orderId, {
        items: [
          {
            packagingCode: payload.code,
            status: payload.status,
            packedQty: payload.packedQty,
            substitutePackagingCode: payload.substitutePackagingCode,
            substitutePackagingName: payload.substitutePackagingName,
            note: payload.note
          }
        ]
      }),
    onSuccess: () => {
      showToast('Packaging checklist updated');
      void qc.invalidateQueries({ queryKey: ['staff-order-packaging', packagingOrderId] });
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update packaging.', 'error');
    }
  });

  const tickets = ticketsQuery.data?.tickets ?? [];
  const capacity = capacityQuery.data?.capacity;

  const ticketsByOrder = useMemo(() => {
    const map = new Map<string, KdsStationTicketDto[]>();
    for (const t of tickets) {
      const arr = map.get(t.orderId) ?? [];
      arr.push(t);
      map.set(t.orderId, arr);
    }
    return map;
  }, [tickets]);

  if (ticketsQuery.isLoading && branches.length === 0) {
    return <StaffOrdersSkeleton />;
  }

  return (
    <div className="w-full space-y-5">
      {/* Header + Branch Selector + Reconnect Resync */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
            Barista & Kitchen Display (KDS)
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Station-routed preparation tickets with SLA timers and packaging verification.
            {ticketsQuery.data?.syncedAt ? (
              <span className="ml-2 tabular-nums text-[0.75rem]">
                · Synced {new Date(ticketsQuery.data.syncedAt).toLocaleTimeString()}
              </span>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[220px]">
            <AnimatedSelect
              size="sm"
              searchable
              disabled={isBranchLocked}
              aria-label="Select branch for KDS"
              value={activeBranchId}
              onChange={(val) => {
                setSelectedBranchId(val);
                staffBranch?.setActiveBranchId(val);
              }}
              options={branches.map((b) => ({ value: b.id, label: b.name }))}
            />
          </div>

          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void ticketsQuery.refetch();
              void capacityQuery.refetch();
            }}
            loading={ticketsQuery.isFetching}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Resync</span>
          </Button>
        </div>
      </div>

      {/* Branch Capacity & Throttling Strip */}
      {capacity ? (
        <section
          className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-2xl border px-4 py-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.75rem] font-bold uppercase tracking-wide"
              style={{
                backgroundColor:
                  capacity.throttleStatus === 'normal'
                    ? 'var(--signal-ready-bg)'
                    : capacity.throttleStatus === 'throttled'
                      ? 'var(--signal-preparing-bg)'
                      : 'var(--signal-danger-bg)',
                color:
                  capacity.throttleStatus === 'normal'
                    ? 'var(--signal-ready)'
                    : capacity.throttleStatus === 'throttled'
                      ? 'var(--signal-preparing)'
                      : 'var(--signal-danger)'
              }}
            >
              {capacity.throttleStatus === 'normal' ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{capacity.throttleStatus.replace('_', ' ')}</span>
            </span>

            <div className="text-[0.875rem]">
              <span className="font-semibold tabular-nums">
                {capacity.activeOrdersCount}/{capacity.maxConcurrentOrders} orders
              </span>
              <span className="mx-2 opacity-50">·</span>
              <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {capacity.activeCupsCount}/{capacity.maxActiveCupsPerWindow} cups ({capacity.windowMinutes}m)
              </span>
              <span className="mx-2 opacity-50">·</span>
              <span className="tabular-nums font-medium">
                ASAP ~{capacity.estimatedLeadTimeMinutes} min
              </span>
            </div>
          </div>

          <Button
            size="sm"
            variant={capacity.isPaused ? 'primary' : 'secondary'}
            loading={togglePauseMutation.isPending}
            onClick={() =>
              togglePauseMutation.mutate({
                branchId: capacity.branchId,
                isPaused: !capacity.isPaused
              })
            }
          >
            {capacity.isPaused ? (
              <>
                <PlayCircle className="h-4 w-4" aria-hidden="true" />
                <span>Resume Branch</span>
              </>
            ) : (
              <>
                <PauseCircle className="h-4 w-4" aria-hidden="true" />
                <span>Pause Branch</span>
              </>
            )}
          </Button>
        </section>
      ) : null}

      {/* Station Filter Tabs */}
      <div
        className="flex flex-wrap gap-1.5 rounded-2xl p-1.5"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
        role="tablist"
        aria-label="Preparation stations"
      >
        {STATIONS.map((st) => {
          const count =
            st.code === 'all'
              ? tickets.length
              : tickets.filter((t) => t.stationCode === st.code).length;
          const active = stationFilter === st.code;
          return (
            <button
              key={st.code}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setStationFilter(st.code)}
              className="min-h-[40px] rounded-xl px-3.5 text-[0.875rem] font-semibold transition-all cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              {st.label} ({count})
            </button>
          );
        })}
      </div>

      {ticketsQuery.isError ? (
        <ErrorBanner
          title="Unable to load KDS tickets"
          message={ticketsQuery.error instanceof Error ? ticketsQuery.error.message : 'Retry sync.'}
        />
      ) : null}

      {tickets.length === 0 ? (
        <EmptyState
          title="No active station tickets"
          message="Accepted orders and counter tickets will route to Espresso Bar, Cold Bar, and Bakery stations here."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {tickets.map((ticket) => {
            const liveElapsed = Math.max(
              0,
              Math.floor((nowMs - new Date(ticket.createdAt).getTime()) / 1000)
            );
            const overdue =
              (ticket.status === 'queued' || ticket.status === 'in_progress') &&
              liveElapsed > ticket.slaTargetSeconds;
            const orderSiblings = ticketsByOrder.get(ticket.orderId) ?? [];
            const readyCount = orderSiblings.filter(
              (s) => s.status === 'ready' || s.status === 'packed'
            ).length;

            const bumpLabel =
              ticket.status === 'queued'
                ? 'Start Item'
                : ticket.status === 'in_progress'
                  ? 'Mark Item Ready'
                  : 'Mark Packed';

            return (
              <article
                key={ticket.id}
                className="surface-card flex flex-col justify-between gap-3.5 rounded-2xl border p-4"
                style={{
                  borderColor: overdue ? 'var(--signal-danger)' : 'var(--border-subtle)'
                }}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-ticket text-[1.0625rem] font-extrabold">
                          {ticket.orderNumber}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          {stationLabel(ticket.stationCode)}
                        </span>
                        {ticket.priorityLevel !== 'standard' ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-bold uppercase"
                            style={{
                              backgroundColor: 'var(--signal-danger-bg)',
                              color: 'var(--signal-danger)'
                            }}
                          >
                            <Flame className="h-3 w-3" aria-hidden="true" />
                            <span>{ticket.priorityLevel.replace('_', ' ')}</span>
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Assembly: {readyCount}/{orderSiblings.length} ready
                      </div>
                    </div>

                    <div
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 tabular-nums text-[0.75rem] font-bold"
                      style={{
                        backgroundColor: overdue ? 'var(--signal-danger-bg)' : 'var(--bg-subtle)',
                        color: overdue ? 'var(--signal-danger)' : 'var(--text-primary)'
                      }}
                    >
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{formatTimer(liveElapsed)}</span>
                    </div>
                  </div>

                  {ticket.bundleNameSnapshot ? (
                    <div
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[0.75rem] font-semibold"
                      style={{
                        backgroundColor: 'var(--accent-tint)',
                        color: 'var(--accent-primary)'
                      }}
                    >
                      <Utensils className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {ticket.bundleNameSnapshot}
                        {ticket.bundleSlotNameSnapshot ? ` · ${ticket.bundleSlotNameSnapshot}` : ''}
                      </span>
                    </div>
                  ) : null}

                  <div>
                    <div className="text-[1rem] font-bold">
                      <span className="tabular-nums mr-1.5">{ticket.quantity}×</span>
                      {ticket.productName}
                    </div>
                    {ticket.modifiers.length > 0 ? (
                      <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {ticket.modifiers.join(' · ')}
                      </p>
                    ) : null}
                    {ticket.specialInstructions ? (
                      <p
                        className="mt-1.5 rounded-lg px-2.5 py-1 text-[0.8125rem] font-medium"
                        style={{ backgroundColor: 'var(--bg-subtle)' }}
                      >
                        Note: {ticket.specialInstructions}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center justify-between gap-2 text-[0.75rem]">
                    <span className="font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                      Status: {ticket.status.replace('_', ' ')} (v{ticket.version})
                    </span>
                    <div className="flex items-center gap-1.5">
                      {ticket.priorityLevel === 'standard' ? (
                        <button
                          type="button"
                          onClick={() =>
                            priorityMutation.mutate({
                              orderId: ticket.orderId,
                              priorityLevel: 'rush'
                            })
                          }
                          className="min-h-[30px] rounded-full border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          Promote Rush
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setPackagingOrderId(ticket.orderId)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded-full border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Pack</span>
                      </button>
                    </div>
                  </div>

                  {ticket.status !== 'packed' ? (
                    <Button
                      className="w-full"
                      loading={bumpMutation.isPending && bumpMutation.variables?.id === ticket.id}
                      onClick={() => bumpMutation.mutate(ticket)}
                    >
                      <Coffee className="h-4 w-4" aria-hidden="true" />
                      <span>{bumpLabel}</span>
                    </Button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Packaging & Substitutions Modal */}
      <ModalDialog
        open={Boolean(packagingOrderId)}
        onOpenChange={(open) => {
          if (!open) setPackagingOrderId(null);
        }}
        title="Pickup Packaging Checklist"
        description="Verify derived cups, sleeves, carriers, or record an authorized substitution."
      >
        {packagingQuery.isLoading ? (
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Loading packaging checklist…
          </p>
        ) : (
          <div className="space-y-3">
            {(packagingQuery.data?.packagingItems ?? []).map((pkg) => {
              const draft = subDraft[pkg.packagingCode] ?? {
                name: pkg.substitutePackagingName ?? '',
                note: pkg.note ?? ''
              };
              return (
                <div
                  key={pkg.id}
                  className="space-y-2 rounded-2xl border p-3.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[0.9375rem] font-bold">
                        {pkg.requiredQty}× {pkg.packagingName}
                      </div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Code: {pkg.packagingCode} · Status: {pkg.status}
                        {pkg.stockAvailable !== null ? ` · Stock: ${pkg.stockAvailable}` : ''}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={pkg.status === 'packed' ? 'secondary' : 'primary'}
                      onClick={() =>
                        updatePackagingMutation.mutate({
                          orderId: packagingOrderId!,
                          code: pkg.packagingCode,
                          status: 'packed',
                          packedQty: pkg.requiredQty
                        })
                      }
                    >
                      {pkg.status === 'packed' ? 'Packed' : 'Mark Packed'}
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      placeholder="Substitute item name (if shortage)"
                      value={draft.name}
                      onChange={(e) =>
                        setSubDraft((prev) => ({
                          ...prev,
                          [pkg.packagingCode]: { ...draft, name: e.target.value }
                        }))
                      }
                      className="min-h-[38px] rounded-xl border px-3 text-[0.8125rem]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    />
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!draft.name.trim()}
                        onClick={() =>
                          updatePackagingMutation.mutate({
                            orderId: packagingOrderId!,
                            code: pkg.packagingCode,
                            status: 'substituted',
                            packedQty: pkg.requiredQty,
                            substitutePackagingCode: `${pkg.packagingCode}_alt`,
                            substitutePackagingName: draft.name.trim(),
                            note: draft.note || 'Authorized counter substitution'
                          })
                        }
                      >
                        Substitute
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() =>
                          updatePackagingMutation.mutate({
                            orderId: packagingOrderId!,
                            code: pkg.packagingCode,
                            status: 'shortage',
                            packedQty: 0,
                            note: draft.note || 'Out of packaging stock'
                          })
                        }
                      >
                        Shortage
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
