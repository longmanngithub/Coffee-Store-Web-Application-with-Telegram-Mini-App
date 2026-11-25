import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coffee,
  Flame,
  Gauge,
  Info,
  LayoutGrid,
  ListChecks,
  PackageCheck,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Undo2,
  Utensils
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useInRouterContext } from 'react-router';
import type {
  KdsStationCode,
  KdsStationTicketDto,
  KdsTicketStatus,
  OrderPriorityLevel,
  PackagingItemStatus
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { DrawerSheet, PageTransition } from '../../design-system/MotionPrimitives.js';
import { StaffKdsSkeleton } from '../../design-system/PageSkeletons.js';
import { StaffPageHeader } from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';

const STAGE_FILTERS: Array<{ stage: 'all' | Exclude<KdsOrderStage, 'packed'>; label: string }> = [
  { stage: 'all', label: 'All Stages' },
  { stage: 'queued', label: '1. Queued' },
  { stage: 'in_progress', label: '2. Brewing' },
  { stage: 'ready', label: '3. Pack & Handoff' }
];

type KdsOrderStage = 'queued' | 'in_progress' | 'ready' | 'packed';

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function stationLabel(code: KdsStationCode): string {
  switch (code) {
    case 'espresso_bar':
      return 'Espresso';
    case 'cold_bar':
      return 'Cold Bar';
    case 'bakery_kitchen':
      return 'Bakery';
    case 'pack_handoff':
      return 'Pack';
  }
}

function getPreviousStatus(status: KdsTicketStatus): KdsTicketStatus | null {
  switch (status) {
    case 'packed':
      return 'ready';
    case 'ready':
      return 'in_progress';
    case 'in_progress':
      return 'queued';
    default:
      return null;
  }
}

function deriveOrderStage(items: KdsStationTicketDto[]): KdsOrderStage {
  if (items.length > 0 && items.every((i) => i.status === 'packed')) {
    return 'packed';
  }
  if (items.length > 0 && items.every((i) => i.status === 'ready' || i.status === 'packed')) {
    return 'ready';
  }
  if (items.some((i) => i.status === 'in_progress' || i.status === 'ready' || i.status === 'packed')) {
    return 'in_progress';
  }
  return 'queued';
}

interface OrderTicketGroup {
  orderId: string;
  orderNumber: string;
  stage: KdsOrderStage;
  priorityLevel: OrderPriorityLevel;
  createdAtMs: number;
  slaTargetSeconds: number;
  items: KdsStationTicketDto[];
}

export function StaffKdsPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const inRouter = useInRouterContext();

  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<'all' | Exclude<KdsOrderStage, 'packed'>>('all');
  const [viewMode, setViewMode] = useState<'stages' | 'item'>('stages');
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [completedItemKeys, setCompletedItemKeys] = useState<Set<string>>(() => new Set());
  const [searchTerm, setSearchTerm] = useState(() =>
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('q') ?? '' : ''
  );
  const [capacityDrawerOpen, setCapacityDrawerOpen] = useState(false);
  const [instructionOrder, setInstructionOrder] = useState<OrderTicketGroup | null>(null);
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
    queryKey: ['staff-kds', activeBranchId, includeCompleted],
    queryFn: () =>
      api.staffKds.tickets({
        branchId: activeBranchId || undefined,
        includeCompleted
      }),
    refetchInterval: 4000
  });

  const capacityQuery = useQuery({
    queryKey: ['staff-capacity', activeBranchId],
    queryFn: () => api.staffCapacity.get(activeBranchId),
    enabled: Boolean(activeBranchId),
    refetchInterval: 8000
  });

  const activeChecklistOrderId = packagingOrderId ?? instructionOrder?.orderId ?? null;
  const packagingQuery = useQuery({
    queryKey: ['staff-order-packaging', activeChecklistOrderId],
    queryFn: () => api.staffOrders.getPackaging(activeChecklistOrderId!),
    enabled: Boolean(activeChecklistOrderId)
  });

  const bumpMutation = useMutation({
    mutationFn: ({
      ticket,
      targetStatus
    }: {
      ticket: KdsStationTicketDto;
      targetStatus?: KdsTicketStatus;
    }) =>
      api.staffKds.bumpTicket(ticket.id, {
        expectedVersion: ticket.version,
        ...(targetStatus ? { targetStatus } : {}),
        mutationKey: targetStatus
          ? `bump:${ticket.id}:v${ticket.version}:${targetStatus}`
          : `bump:${ticket.id}:v${ticket.version}`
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
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update ticket.', 'error');
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
    }
  });

  const advanceOrderMutation = useMutation({
    mutationFn: async (orderTickets: KdsStationTicketDto[]) => {
      const actionable = orderTickets.filter((t) => t.status !== 'packed');
      for (const ticket of actionable) {
        await api.staffKds.bumpTicket(ticket.id, {
          expectedVersion: ticket.version,
          mutationKey: `bulk:${ticket.id}:v${ticket.version}`
        });
      }
    },
    onSuccess: () => {
      showToast('Stage advanced for order');
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-capacity'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to advance order.', 'error');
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
        pauseReason: isPaused ? 'Paused by barista lead on Shop Floor KDS' : null
      }),
    onSuccess: (res) => {
      showToast(res.capacity.isPaused ? 'Branch ordering paused' : 'Branch ordering resumed');
      void qc.invalidateQueries({ queryKey: ['staff-capacity'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update capacity.', 'error');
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
      void qc.invalidateQueries({ queryKey: ['staff-order-packaging'] });
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update packaging.', 'error');
    }
  });

  const allTickets = ticketsQuery.data?.tickets ?? [];
  const capacity = capacityQuery.data?.capacity;

  const isTicketCompleteForStage = (ticket: KdsStationTicketDto, stage: KdsOrderStage): boolean => {
    if (stage === 'queued') {
      return ticket.status !== 'queued';
    }
    if (stage === 'in_progress') {
      return (
        ticket.status === 'ready' ||
        ticket.status === 'packed' ||
        completedItemKeys.has(`${ticket.id}:in_progress`)
      );
    }
    if (stage === 'ready') {
      return (
        ticket.status === 'packed' || completedItemKeys.has(`${ticket.id}:ready`)
      );
    }
    return ticket.status === 'packed';
  };

  const toggleItemCompleteForStage = (ticket: KdsStationTicketDto) => {
    const key = `${ticket.id}:${ticket.status}`;
    setCompletedItemKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const filteredTickets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return allTickets;
    return allTickets.filter(
      (t) =>
        t.orderNumber.toLowerCase().includes(q) ||
        t.productName.toLowerCase().includes(q) ||
        (t.bundleNameSnapshot ?? '').toLowerCase().includes(q)
    );
  }, [allTickets, searchTerm]);

  const orderGroups: OrderTicketGroup[] = useMemo(() => {
    const map = new Map<string, KdsStationTicketDto[]>();
    for (const t of filteredTickets) {
      const list = map.get(t.orderId) ?? [];
      list.push(t);
      map.set(t.orderId, list);
    }
    return Array.from(map.entries()).map(([orderId, items]) => {
      const head = items[0]!;
      const oldestCreated = items.reduce(
        (min, i) => (new Date(i.createdAt).getTime() < min ? new Date(i.createdAt).getTime() : min),
        new Date(head.createdAt).getTime()
      );
      const maxSla = Math.max(...items.map((i) => i.slaTargetSeconds), 180);
      return {
        orderId,
        orderNumber: head.orderNumber,
        stage: deriveOrderStage(items),
        priorityLevel: items.some((i) => i.priorityLevel === 'vip_recovery')
          ? ('vip_recovery' as OrderPriorityLevel)
          : items.some((i) => i.priorityLevel === 'rush')
            ? ('rush' as OrderPriorityLevel)
            : ('standard' as OrderPriorityLevel),
        createdAtMs: oldestCreated,
        slaTargetSeconds: maxSla,
        items
      };
    });
  }, [filteredTickets]);

  const stageCounts = useMemo(() => {
    const counts: Record<KdsOrderStage, number> = {
      queued: 0,
      in_progress: 0,
      ready: 0,
      packed: 0
    };
    for (const g of orderGroups) {
      counts[g.stage] += 1;
    }
    return counts;
  }, [orderGroups]);

  const stageColumns = useMemo(() => {
    const cols: Array<{
      stage: KdsOrderStage;
      title: string;
      subtitle: string;
      accentBg: string;
      accentColor: string;
    }> = [
      {
        stage: 'queued',
        title: 'Queued / New',
        subtitle: 'Awaiting barista start',
        accentBg: 'var(--bg-subtle)',
        accentColor: 'var(--text-primary)'
      },
      {
        stage: 'in_progress',
        title: 'Brewing / Prep',
        subtitle: 'Mark each item complete to unlock Advance',
        accentBg: 'var(--signal-preparing-bg)',
        accentColor: 'var(--signal-preparing)'
      },
      {
        stage: 'ready',
        title: 'Pack & Handoff',
        subtitle: 'Pack all items & hand off to customer',
        accentBg: 'var(--signal-ready-bg)',
        accentColor: 'var(--signal-ready)'
      }
    ];
    if (includeCompleted) {
      cols.push({
        stage: 'packed',
        title: 'Completed / Packed',
        subtitle: 'Done & handed over',
        accentBg: 'var(--accent-tint)',
        accentColor: 'var(--accent-primary)'
      });
    }
    if (stageFilter !== 'all') {
      return cols.filter((c) => c.stage === stageFilter || (includeCompleted && c.stage === 'packed'));
    }
    return cols;
  }, [includeCompleted, stageFilter]);

  if (ticketsQuery.isLoading && branches.length === 0) {
    return <StaffKdsSkeleton />;
  }

  return (
    <PageTransition className="w-full space-y-6">
      {/* Header matching Live Orders (no enclosing card box) */}
      <StaffPageHeader
        title="Barista KDS"
        subtitle="Mark each drink or item complete to activate Advance Stage. Tap i on any ticket for full barista instructions."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-full border p-0.5"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              aria-label="Workspace view switcher"
            >
              {inRouter ? (
                <Link
                  to="../orders"
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-colors hover:opacity-90"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Live Orders</span>
                </Link>
              ) : (
                <a
                  href="/staff/orders"
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-colors hover:opacity-90"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Live Orders</span>
                </a>
              )}
              <span
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold"
                style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
              >
                <Flame className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                <span>Barista KDS</span>
              </span>
            </div>
            {branches.length > 0 ? (
              <div className="min-w-[210px]">
                <AnimatedSelect
                  aria-label="KDS branch"
                  size="sm"
                  searchable
                  disabled={isBranchLocked}
                  value={activeBranchId}
                  onChange={(val) => {
                    setSelectedBranchId(val);
                    staffBranch?.setActiveBranchId(val);
                  }}
                  options={branches.map((b) => ({ value: b.id, label: b.name }))}
                />
              </div>
            ) : null}

            {capacity ? (
              <Button
                size="sm"
                variant={capacity.isPaused ? 'destructive' : 'secondary'}
                onClick={() => setCapacityDrawerOpen(true)}
              >
                <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {capacity.isPaused
                    ? 'Ordering Paused'
                    : `Load ${capacity.activeOrdersCount}/${capacity.maxConcurrentOrders}`}
                </span>
              </Button>
            ) : null}

            <Button
              size="sm"
              variant="secondary"
              loading={ticketsQuery.isFetching}
              onClick={() => {
                void ticketsQuery.refetch();
                void capacityQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Resync</span>
            </Button>
          </div>
        }
      />

      {/* Stage Filter Strip & Board Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="no-scrollbar inline-flex items-center gap-1 overflow-x-auto rounded-full border p-1"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          role="tablist"
          aria-label="KDS stage filter"
        >
          {STAGE_FILTERS.map((sf) => {
            const count =
              sf.stage === 'all'
                ? stageCounts.queued + stageCounts.in_progress + stageCounts.ready
                : stageCounts[sf.stage];
            const active = stageFilter === sf.stage;
            return (
              <button
                key={sf.stage}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStageFilter(sf.stage)}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                }}
              >
                <span>{sf.label}</span>
                <span
                  className="rounded-full px-1.5 py-0.5 text-[0.6875rem] font-bold tabular-nums"
                  style={{
                    backgroundColor: active ? 'rgba(255,255,255,0.2)' : 'var(--bg-subtle)',
                    color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                  }}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-52 sm:flex-none">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Order # or drink…"
              className="min-h-[40px] w-full rounded-full border pr-3.5 pl-9 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div
            className="inline-flex rounded-full border p-1"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setViewMode('stages')}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: viewMode === 'stages' ? 'var(--bg-subtle)' : 'transparent',
                color: viewMode === 'stages' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Stages</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('item')}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: viewMode === 'item' ? 'var(--bg-subtle)' : 'transparent',
                color: viewMode === 'item' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Items</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setIncludeCompleted((v) => !v)}
            className="min-h-[40px] rounded-full border px-4 text-[0.75rem] font-semibold transition-colors cursor-pointer"
            style={{
              borderColor: includeCompleted ? 'var(--accent-primary)' : 'var(--border-subtle)',
              backgroundColor: includeCompleted ? 'var(--accent-tint)' : 'var(--bg-surface)',
              color: includeCompleted ? 'var(--accent-primary)' : 'var(--text-secondary)'
            }}
          >
            {includeCompleted ? 'Showing Completed' : 'Show Completed'}
          </button>
        </div>
      </div>

      {ticketsQuery.isError ? (
        <ErrorBanner
          title="Unable to load KDS stage board"
          message={ticketsQuery.error instanceof Error ? ticketsQuery.error.message : 'Retry sync.'}
        />
      ) : null}

      {filteredTickets.length === 0 ? (
        <EmptyState
          title="KDS stage board is clear"
          message="Incoming paid, COD, and POS orders appear in Queued, Brewing, and Pack & Handoff automatically."
        />
      ) : viewMode === 'stages' ? (
        /* Stage Kanban Columns matching Live Orders aesthetic */
        <div
          className={`grid grid-cols-1 gap-6 ${
            stageColumns.length === 1
              ? 'lg:grid-cols-1'
              : stageColumns.length === 2
                ? 'lg:grid-cols-2'
                : stageColumns.length >= 4
                  ? 'lg:grid-cols-2 2xl:grid-cols-4'
                  : 'lg:grid-cols-3'
          }`}
        >
          {stageColumns.map((col) => {
            const colOrders = orderGroups.filter((g) => g.stage === col.stage);
            return (
              <section
                key={col.stage}
                aria-label={col.title}
                className="space-y-3"
              >
                <div className="flex items-center justify-between px-1">
                  <div>
                    <h2
                      className="text-[0.8125rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {col.title}
                    </h2>
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {col.subtitle}
                    </p>
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-bold tabular-nums"
                    style={{ backgroundColor: col.accentBg, color: col.accentColor }}
                  >
                    {colOrders.length}
                  </span>
                </div>

                {colOrders.length === 0 ? (
                  <div
                    className="rounded-3xl border border-dashed p-6 text-center text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                  >
                    No orders in {col.title}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {colOrders.map((group) => {
                      const elapsedSec = Math.max(
                        0,
                        Math.floor((nowMs - group.createdAtMs) / 1000)
                      );
                      const slaRatio = elapsedSec / Math.max(1, group.slaTargetSeconds);
                      const hasActivePrep = group.items.some(
                        (i) => i.status === 'queued' || i.status === 'in_progress'
                      );
                      const isOverdue = hasActivePrep && slaRatio > 1;
                      const urgencyColor = isOverdue
                        ? 'var(--signal-danger)'
                        : slaRatio >= 0.7 && hasActivePrep
                          ? 'var(--signal-preparing)'
                          : 'var(--signal-ready)';
                      const stageDoneCount = group.items.filter((i) =>
                        isTicketCompleteForStage(i, group.stage)
                      ).length;
                      const allStageItemsComplete =
                        group.items.length > 0 && stageDoneCount === group.items.length;
                      const hasUnpacked = group.items.some((i) => i.status !== 'packed');

                      return (
                        <article
                          key={group.orderId}
                          className="surface-card overflow-hidden rounded-3xl border"
                          style={{
                            borderColor: isOverdue ? 'var(--signal-danger)' : 'var(--border-subtle)'
                          }}
                        >
                          <div className="h-1 w-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                            <div
                              className="h-full transition-all duration-700"
                              style={{
                                width: `${Math.min(100, Math.round(slaRatio * 100))}%`,
                                backgroundColor: urgencyColor
                              }}
                            />
                          </div>

                          <div className="space-y-3 p-4">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono-ticket text-[1.0625rem] font-extrabold">
                                    #{group.orderNumber}
                                  </span>
                                  {group.priorityLevel !== 'standard' ? (
                                    <span
                                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-bold uppercase"
                                      style={{
                                        backgroundColor: 'var(--signal-danger-bg)',
                                        color: 'var(--signal-danger)'
                                      }}
                                    >
                                      <Flame className="h-3 w-3" aria-hidden="true" />
                                      <span>{group.priorityLevel}</span>
                                    </span>
                                  ) : null}
                                </div>
                                <div
                                  className="mt-0.5 text-[0.75rem] font-medium"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  {stageDoneCount}/{group.items.length} items complete
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setInstructionOrder(group)}
                                  aria-label={`Order instructions for #${group.orderNumber}`}
                                  title="View Barista Prep Instructions"
                                  className="flex h-8 w-8 items-center justify-center rounded-full border transition-colors hover:opacity-85 cursor-pointer"
                                  style={{
                                    borderColor: 'var(--accent-primary)',
                                    backgroundColor: 'var(--accent-tint)',
                                    color: 'var(--accent-primary)'
                                  }}
                                >
                                  <Info className="h-4 w-4" aria-hidden="true" />
                                </button>
                                <div
                                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 tabular-nums text-[0.75rem] font-bold"
                                  style={{
                                    backgroundColor: isOverdue
                                      ? 'var(--signal-danger-bg)'
                                      : 'var(--bg-subtle)',
                                    color: isOverdue
                                      ? 'var(--signal-danger)'
                                      : 'var(--text-primary)'
                                  }}
                                >
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{formatTimer(elapsedSec)}</span>
                                </div>
                              </div>
                            </div>

                            {/* Interactive Item Checklist Rows */}
                            <div className="space-y-2">
                              {group.items.map((ticket) => {
                                const prevStatus = getPreviousStatus(ticket.status);
                                const isDoneInStage = isTicketCompleteForStage(ticket, group.stage);
                                const itemButtonLabel =
                                  ticket.status === 'queued'
                                    ? 'Start Item'
                                    : isDoneInStage
                                      ? 'Completed'
                                      : ticket.status === 'ready'
                                        ? 'Mark Packed'
                                        : 'Mark Complete';

                                return (
                                  <div
                                    key={ticket.id}
                                    className="flex items-start justify-between gap-2 rounded-2xl border p-2.5"
                                    style={{
                                      borderColor: isDoneInStage
                                        ? 'var(--signal-ready)'
                                        : 'var(--border-subtle)',
                                      backgroundColor: isDoneInStage
                                        ? 'var(--signal-ready-bg)'
                                        : 'var(--bg-canvas)'
                                    }}
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[0.875rem] font-bold tabular-nums">
                                          {ticket.quantity}×
                                        </span>
                                        <span className="text-[0.875rem] font-bold">
                                          {ticket.productName}
                                        </span>
                                      </div>
                                      {ticket.bundleNameSnapshot ? (
                                        <div
                                          className="text-[0.6875rem] font-semibold"
                                          style={{ color: 'var(--accent-primary)' }}
                                        >
                                          {ticket.bundleNameSnapshot}
                                        </div>
                                      ) : null}
                                      {ticket.modifiers.length > 0 ? (
                                        <p
                                          className="text-[0.75rem]"
                                          style={{ color: 'var(--text-secondary)' }}
                                        >
                                          {ticket.modifiers.join(' · ')}
                                        </p>
                                      ) : null}
                                      {ticket.specialInstructions ? (
                                        <p
                                          className="text-[0.75rem] font-semibold"
                                          style={{ color: 'var(--signal-preparing)' }}
                                        >
                                          Note: {ticket.specialInstructions}
                                        </p>
                                      ) : null}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-1">
                                      {prevStatus ? (
                                        <button
                                          type="button"
                                          title={`Recall back to ${prevStatus.replace('_', ' ')}`}
                                          aria-label={`Recall ${ticket.productName}`}
                                          onClick={() =>
                                            bumpMutation.mutate({
                                              ticket,
                                              targetStatus: prevStatus
                                            })
                                          }
                                          className="flex h-8 w-8 items-center justify-center rounded-xl border transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
                                          style={{
                                            borderColor: 'var(--border-subtle)',
                                            color: 'var(--text-secondary)'
                                          }}
                                        >
                                          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                                        </button>
                                      ) : null}
                                      {ticket.status !== 'packed' ? (
                                        <button
                                          type="button"
                                          aria-pressed={isDoneInStage}
                                          onClick={() => {
                                            if (ticket.status === 'queued') {
                                              bumpMutation.mutate({ ticket });
                                            } else {
                                              toggleItemCompleteForStage(ticket);
                                            }
                                          }}
                                          className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-3 text-[0.75rem] font-bold transition-transform active:scale-95 cursor-pointer"
                                          style={{
                                            backgroundColor: isDoneInStage
                                              ? 'var(--signal-ready)'
                                              : 'var(--accent-primary)',
                                            color: 'var(--on-accent)'
                                          }}
                                        >
                                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                          <span>{itemButtonLabel}</span>
                                        </button>
                                      ) : (
                                        <span
                                          className="rounded-full px-2.5 py-1 text-[0.6875rem] font-bold"
                                          style={{
                                            backgroundColor: 'var(--signal-ready-bg)',
                                            color: 'var(--signal-ready)'
                                          }}
                                        >
                                          Packed
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Order Footer Controls */}
                            <div
                              className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
                              style={{ borderColor: 'var(--border-subtle)' }}
                            >
                              <div className="flex items-center gap-1.5">
                                {group.priorityLevel === 'standard' ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      priorityMutation.mutate({
                                        orderId: group.orderId,
                                        priorityLevel: 'rush'
                                      })
                                    }
                                    className="min-h-[30px] rounded-full border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                                    style={{ borderColor: 'var(--border-subtle)' }}
                                  >
                                    Rush
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => setPackagingOrderId(group.orderId)}
                                  className="inline-flex min-h-[30px] items-center gap-1 rounded-full border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                                  style={{ borderColor: 'var(--border-subtle)' }}
                                >
                                  <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Checklist</span>
                                </button>
                              </div>

                              {hasUnpacked ? (
                                <Button
                                  size="sm"
                                  className="rounded-full"
                                  disabled={!allStageItemsComplete}
                                  loading={advanceOrderMutation.isPending}
                                  title={
                                    allStageItemsComplete
                                      ? 'Advance order to the next stage'
                                      : `Mark all items complete first (${stageDoneCount}/${group.items.length})`
                                  }
                                  onClick={() => {
                                    const stageTargets = group.items.filter((t) => {
                                      if (group.stage === 'in_progress') {
                                        return t.status === 'in_progress';
                                      }
                                      if (group.stage === 'ready') {
                                        return t.status === 'ready';
                                      }
                                      return t.status !== 'packed';
                                    });
                                    advanceOrderMutation.mutate(
                                      stageTargets.length > 0 ? stageTargets : group.items
                                    );
                                  }}
                                >
                                  <Coffee className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>
                                    {allStageItemsComplete
                                      ? 'Advance Stage'
                                      : `Complete items (${stageDoneCount}/${group.items.length})`}
                                  </span>
                                </Button>
                              ) : null}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        /* Item Queue View */
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredTickets.map((ticket) => {
            const liveElapsed = Math.max(
              0,
              Math.floor((nowMs - new Date(ticket.createdAt).getTime()) / 1000)
            );
            const overdue =
              (ticket.status === 'queued' || ticket.status === 'in_progress') &&
              liveElapsed > ticket.slaTargetSeconds;
            const prevStatus = getPreviousStatus(ticket.status);
            const bumpLabel =
              ticket.status === 'queued'
                ? 'Start Item'
                : ticket.status === 'in_progress'
                  ? 'Mark Ready'
                  : 'Mark Packed';

            return (
              <article
                key={ticket.id}
                className="surface-card flex flex-col justify-between gap-3 rounded-3xl border p-4"
                style={{ borderColor: overdue ? 'var(--signal-danger)' : 'var(--border-subtle)' }}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-ticket text-[1rem] font-extrabold">
                        #{ticket.orderNumber}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                        style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                      >
                        {stationLabel(ticket.stationCode)}
                      </span>
                    </div>
                    <span className="tabular-nums text-[0.75rem] font-bold">
                      {formatTimer(liveElapsed)}
                    </span>
                  </div>

                  {ticket.bundleNameSnapshot ? (
                    <div
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                      style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                    >
                      <Utensils className="h-3 w-3" aria-hidden="true" />
                      <span>{ticket.bundleNameSnapshot}</span>
                    </div>
                  ) : null}

                  <div className="flex items-center gap-1.5 text-[1rem] font-bold">
                    <span className="tabular-nums">{ticket.quantity}×</span>
                    <span>{ticket.productName}</span>
                  </div>
                  {ticket.modifiers.length > 0 ? (
                    <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {ticket.modifiers.join(' · ')}
                    </p>
                  ) : null}
                </div>

                <div
                  className="flex items-center justify-between gap-2 border-t pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {prevStatus ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => bumpMutation.mutate({ ticket, targetStatus: prevStatus })}
                    >
                      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Recall</span>
                    </Button>
                  ) : (
                    <span
                      className="text-[0.75rem] font-semibold uppercase"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {ticket.status}
                    </span>
                  )}
                  {ticket.status !== 'packed' ? (
                    <Button
                      size="sm"
                      className="rounded-full"
                      loading={bumpMutation.isPending}
                      onClick={() => bumpMutation.mutate({ ticket })}
                    >
                      {bumpLabel}
                    </Button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Order Preparation Instructions ("i") Modal */}
      <ModalDialog
        open={Boolean(instructionOrder)}
        onOpenChange={(open) => {
          if (!open) setInstructionOrder(null);
        }}
        title={
          instructionOrder
            ? `Order #${instructionOrder.orderNumber} · Preparation Guide`
            : 'Preparation Guide'
        }
        description="Follow station instructions, verify allergen & modifier specs, and complete packaging checks before handoff."
        maxWidthClass="max-w-2xl"
      >
        {instructionOrder ? (
          <div className="space-y-4">
            <div
              className="rounded-2xl border p-4 space-y-2"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--accent-tint)' }}
            >
              <div className="flex items-center gap-2 text-[0.875rem] font-bold" style={{ color: 'var(--accent-primary)' }}>
                <ClipboardList className="h-4 w-4" aria-hidden="true" />
                <span>Barista Execution Checklist</span>
              </div>
              <ol className="list-decimal space-y-1 pl-5 text-[0.8125rem]" style={{ color: 'var(--text-primary)' }}>
                <li>
                  Build each drink/food ticket at its assigned station ({Array.from(new Set(instructionOrder.items.map((i) => stationLabel(i.stationCode)))).join(', ')}).
                </li>
                <li>
                  Verify milk swaps, sweetness/ice specs, and highlighted customer notes before pouring/plating.
                </li>
                <li>
                  Check off every cup/sleeve/carrier below, advance items to <strong>Pack &amp; Handoff</strong>, and verify the pickup or driver PIN on release.
                </li>
              </ol>
            </div>

            <div className="space-y-2.5">
              <h3 className="text-[0.8125rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Items to Prepare ({instructionOrder.items.length})
              </h3>
              {instructionOrder.items.map((t, idx) => (
                <div
                  key={t.id}
                  className="rounded-2xl border p-3.5 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold">
                      {idx + 1}. {t.quantity}× {t.productName}
                    </div>
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold uppercase"
                      style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                    >
                      {stationLabel(t.stationCode)} · {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  {t.bundleNameSnapshot ? (
                    <div className="mt-1 text-[0.75rem] font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      Part of combo: {t.bundleNameSnapshot}
                      {t.bundleSlotNameSnapshot ? ` (${t.bundleSlotNameSnapshot})` : ''}
                    </div>
                  ) : null}
                  {t.modifiers.length > 0 ? (
                    <div className="mt-1.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      <strong>Customizations:</strong> {t.modifiers.join(', ')}
                    </div>
                  ) : (
                    <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Standard house recipe
                    </div>
                  )}
                  {t.specialInstructions ? (
                    <div
                      className="mt-1.5 rounded-xl px-2.5 py-1.5 text-[0.75rem] font-semibold"
                      style={{
                        backgroundColor: 'var(--signal-preparing-bg)',
                        color: 'var(--signal-preparing)'
                      }}
                    >
                      Customer Note: {t.specialInstructions}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <h3 className="text-[0.8125rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                Packaging &amp; Cups Required
              </h3>
              {packagingQuery.isLoading ? (
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Loading packaging specs…
                </p>
              ) : (packagingQuery.data?.packagingItems ?? []).length === 0 ? (
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  No additional packaging items logged for this order.
                </p>
              ) : (
                <div className="space-y-2">
                  {(packagingQuery.data?.packagingItems ?? []).map((pkg) => (
                    <div
                      key={pkg.id}
                      className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[0.8125rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      <div>
                        <span className="font-semibold">
                          {pkg.requiredQty}× {pkg.packagingName}
                        </span>
                        <span className="ml-2 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          ({pkg.status})
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant={pkg.status === 'packed' ? 'secondary' : 'primary'}
                        onClick={() =>
                          updatePackagingMutation.mutate({
                            orderId: instructionOrder.orderId,
                            code: pkg.packagingCode,
                            status: 'packed',
                            packedQty: pkg.requiredQty
                          })
                        }
                      >
                        {pkg.status === 'packed' ? 'Packed' : 'Mark Packed'}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </ModalDialog>

      {/* Slide-Over Branch Capacity Drawer */}
      <DrawerSheet
        open={capacityDrawerOpen}
        onClose={() => setCapacityDrawerOpen(false)}
        title="Branch Kitchen Capacity & Throttling"
        subtitle="Monitor live queue load and pause or resume digital ordering for this branch."
      >
        {capacity ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div
                className="rounded-2xl border p-3.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Active Orders
                </div>
                <div className="mt-1 text-[1.25rem] font-extrabold tabular-nums">
                  {capacity.activeOrdersCount} / {capacity.maxConcurrentOrders}
                </div>
              </div>
              <div
                className="rounded-2xl border p-3.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Utilization
                </div>
                <div className="mt-1 text-[1.25rem] font-extrabold tabular-nums">
                  {capacity.loadPct}%
                </div>
              </div>
            </div>

            <div
              className="flex items-start gap-2.5 rounded-2xl border p-3.5 text-[0.8125rem]"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: capacity.isPaused
                  ? 'var(--signal-danger-bg)'
                  : 'var(--signal-ready-bg)',
                color: capacity.isPaused ? 'var(--signal-danger)' : 'var(--signal-ready)'
              }}
            >
              {capacity.isPaused ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div>
                <strong>{capacity.isPaused ? 'Orders Currently Paused' : 'Accepting Digital Orders'}</strong>
                <div className="mt-0.5 opacity-90">
                  {capacity.isPaused
                    ? capacity.pauseReason ?? 'Manual floor pause active.'
                    : 'Lead baristas can pause intake temporarily during peak espresso rush.'}
                </div>
              </div>
            </div>

            <Button
              className="w-full rounded-full"
              variant={capacity.isPaused ? 'primary' : 'destructive'}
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
                  <span>Resume Branch Ordering</span>
                </>
              ) : (
                <>
                  <PauseCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Pause Branch Ordering</span>
                </>
              )}
            </Button>
          </div>
        ) : null}
      </DrawerSheet>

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
                      style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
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
    </PageTransition>
  );
}
