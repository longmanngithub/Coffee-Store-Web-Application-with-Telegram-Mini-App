import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  Flame,
  KeyRound,
  LayoutGrid,
  List,
  Phone,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert
} from 'lucide-react';
import { useState } from 'react';
import { Link, useInRouterContext } from 'react-router';
import {
  computeOrderReceiptSummary,
  evaluateOrderCancellationPolicy,
  formatMoney,
  formatUsdCents,
  type OrderDto,
  type OrderStatus
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { CupTicket } from '../../design-system/CupTicket.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffOrdersSkeleton } from '../../design-system/PageSkeletons.js';
import { ReceiptPrinter } from '../../design-system/ReceiptPrinter.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries
} from '../../lib/inventorySync.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';

function formatElapsed(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m`;
  return `${Math.floor(diffMin / 60)}h ${diffMin % 60}m`;
}

type ActiveColumn = 'paid' | 'preparing' | 'ready_for_pickup';

const COLUMNS: Array<{
  status: ActiveColumn;
  title: string;
  nextStatus: Extract<OrderStatus, 'preparing' | 'ready_for_pickup' | 'completed'>;
  actionLabel: string;
  canCancel: boolean;
}> = [
  {
    status: 'paid',
    title: 'Confirmed',
    nextStatus: 'preparing',
    actionLabel: 'Start Preparing',
    canCancel: true
  },
  {
    status: 'preparing',
    title: 'Preparing',
    nextStatus: 'ready_for_pickup',
    actionLabel: 'Mark Ready',
    canCancel: true
  },
  {
    status: 'ready_for_pickup',
    title: 'Ready for Pickup',
    nextStatus: 'completed',
    actionLabel: 'Complete Pickup',
    canCancel: true
  }
];

const ALERT_PRESETS: Array<{ label: string; text: string }> = [
  {
    label: 'Out of Ingredient',
    text: 'We are out of an item or milk option in your order — please call us or reply in Telegram so we can substitute it.'
  },
  {
    label: 'Drink Question',
    text: 'We have a quick question about your drink customization — please call the pickup counter or check Telegram.'
  },
  {
    label: 'Short Delay',
    text: 'Our espresso bar is experiencing a brief rush — your drinks will be ready in a few extra minutes.'
  }
];

function formatTelHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

function CustomerContactChips({ order }: { order: OrderDto }) {
  if (!order.contactPhone && !order.customerTelegramUsername) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {order.contactPhone ? (
        <a
          href={formatTelHref(order.contactPhone)}
          aria-label={`Call ${order.pickupName} at ${order.contactPhone}`}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[0.75rem] font-semibold transition-colors hover:opacity-85 sm:min-h-[36px] sm:px-3 sm:py-1"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--accent-primary)'
          }}
        >
          <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="tabular-nums">{order.contactPhone}</span>
        </a>
      ) : null}
      {order.customerTelegramUsername ? (
        <a
          href={`https://t.me/${order.customerTelegramUsername}`}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Message @${order.customerTelegramUsername} on Telegram`}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[0.75rem] font-semibold transition-colors hover:opacity-85 sm:min-h-[36px] sm:px-3 sm:py-1"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)'
          }}
        >
          <Send className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <span>@{order.customerTelegramUsername}</span>
        </a>
      ) : null}
    </div>
  );
}

function PaymentClassificationBadge({ order }: { order: OrderDto }) {
  const receiptSummary = computeOrderReceiptSummary(order);
  const isSandbox =
    order.paymentClassification === 'simulated_sandbox' ||
    order.latestPayment?.provider === 'stripe';

  if (isSandbox) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
        style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
      >
        Sandbox Test (Excluded)
      </span>
    );
  }
  if (receiptSummary.staffBadgeLabel) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
        style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
      >
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span>{receiptSummary.staffBadgeLabel}</span>
      </span>
    );
  }
  if (order.verificationStatus === 'staff_verified') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
        style={{ backgroundColor: 'var(--signal-ready-bg)', color: 'var(--signal-ready)' }}
      >
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span>Verified Real</span>
      </span>
    );
  }
  if (order.verificationStatus === 'provider_evidence_received') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
        style={{ backgroundColor: 'var(--signal-preparing-bg)', color: 'var(--signal-preparing)' }}
      >
        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
        <span>KHQR Evidence · Needs Verify</span>
      </span>
    );
  }
  if (order.verificationStatus === 'rejected' || order.verificationStatus === 'reversed') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
        style={{ backgroundColor: 'var(--signal-danger-bg)', color: 'var(--signal-danger)' }}
      >
        {order.verificationStatus === 'rejected' ? 'Rejected' : 'Reversed'}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
      style={{ backgroundColor: 'var(--signal-preparing-bg)', color: 'var(--signal-preparing)' }}
    >
      Unverified
    </span>
  );
}

export function StaffOrdersPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const inRouter = useInRouterContext();
  const staffBranch = useOptionalStaffBranch();
  const activeBranchId = staffBranch?.activeBranchId ?? '';
  const isBranchLocked = staffBranch?.isLocked ?? false;
  const activeBranch = staffBranch?.activeBranch ?? null;
  const [showAllBranches, setShowAllBranches] = useState(false);

  const [viewMode, setViewMode] = useState<'active' | 'pending' | 'exceptions' | 'history'>('active');
  const [historyLayout, setHistoryLayout] = useState<'list' | 'cards'>('list');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [mobileColumn, setMobileColumn] = useState<ActiveColumn>('paid');
  const [cancelTarget, setCancelTarget] = useState<OrderDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [alertTarget, setAlertTarget] = useState<OrderDto | null>(null);
  const [alertMessage, setAlertMessage] = useState('');
  const [verifyPickupTarget, setVerifyPickupTarget] = useState<OrderDto | null>(null);
  const [pickupCodeInput, setPickupCodeInput] = useState('');
  const [refundTarget, setRefundTarget] = useState<OrderDto | null>(null);
  const [refundAmountUsd, setRefundAmountUsd] = useState('');
  const [refundMethod, setRefundMethod] = useState<'cash' | 'cutluy_khqr'>('cash');
  const [refundReason, setRefundReason] = useState('');
  const [refundRef, setRefundRef] = useState('');
  const [receiptTarget, setReceiptTarget] = useState<OrderDto | null>(null);

  const statusFilter =
    viewMode === 'active'
      ? undefined
      : viewMode === 'pending'
        ? 'pending_payment'
        : viewMode === 'exceptions'
          ? 'exceptions'
          : 'completed,canceled';

  const ordersQuery = useQuery({
    queryKey: ['staff-orders', viewMode],
    queryFn: async () => (await api.staffOrders.list(statusFilter)).orders,
    refetchInterval: viewMode === 'active' ? 5_000 : false
  });

  const verifyPaymentMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.staffOrders.verifyPayment(orderId, { note: 'Verified by staff on order board' }),
    onSuccess: (res) => {
      showToast(`Order ${res.order.orderNumber} payment verified as real revenue.`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to verify payment.', 'error');
    }
  });

  const manualPaymentMutation = useMutation({
    mutationFn: ({ orderId, method }: { orderId: string; method: 'cash' }) =>
      api.staffOrders.recordManualPayment(orderId, {
        method,
        note: `Recorded manual ${method} payment`
      }),
    onSuccess: (res) => {
      showToast(`Order ${res.order.orderNumber} paid (${res.verification.method}).`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to record payment.', 'error');
    }
  });

  const correctPaymentMutation = useMutation({
    mutationFn: ({ orderId, action, note }: { orderId: string; action: 'reject' | 'reverse'; note: string }) =>
      api.staffOrders.correctPayment(orderId, { action, note }),
    onSuccess: (res) => {
      showToast(`Payment verification updated (${res.verification.verificationStatus}).`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to correct payment.', 'error');
    }
  });

  const transitionMutation = useMutation({
    mutationFn: (payload: {
      orderId: string;
      status: Extract<OrderStatus, 'preparing' | 'ready_for_pickup' | 'completed' | 'canceled'>;
      cancelReason?: string;
    }) =>
      api.staffOrders.updateStatus(payload.orderId, {
        status: payload.status,
        ...(payload.cancelReason ? { cancelReason: payload.cancelReason } : {})
      }),
    onSuccess: (res) => {
      showToast(`Order ${res.order.orderNumber} updated`);
      setCancelTarget(null);
      setCancelReason('');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('staff_order_transition');
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to update order status.',
        'error'
      );
    }
  });

  const acceptMutation = useMutation({
    mutationFn: (orderId: string) => api.staffOrders.accept(orderId),
    onSuccess: (res) => {
      showToast(`Order ${res.order.orderNumber} accepted for preparation`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to accept order.', 'error');
    }
  });

  const verifyPickupMutation = useMutation({
    mutationFn: ({ orderId, code }: { orderId: string; code: string }) =>
      api.staffOrders.verifyPickup(orderId, { code }),
    onSuccess: (res) => {
      showToast(`Order ${res.order.orderNumber} pickup verified and completed`);
      setVerifyPickupTarget(null);
      setPickupCodeInput('');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Pickup code verification failed.', 'error');
    }
  });

  const extendPickupMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.staffOrders.extendPickup(orderId, {
        additionalMinutes: 20,
        reason: 'Staff extended pickup window (+20 min)',
        reissueCode: true
      }),
    onSuccess: (res) => {
      showToast(`Pickup window extended for ${res.order.orderNumber}`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to extend deadline.', 'error');
    }
  });

  const noShowMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.staffOrders.markNoShow(orderId, { note: 'Uncollected past pickup deadline' }),
    onSuccess: (res) => {
      showToast(`Order ${res.order.orderNumber} flagged as no-show`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to mark no-show.', 'error');
    }
  });

  const refundMutation = useMutation({
    mutationFn: (payload: {
      orderId: string;
      amountCents: number;
      refundMethod: 'cash' | 'cutluy_khqr';
      externalReference?: string;
      reason: string;
    }) =>
      api.staffOrders.createRefund(payload.orderId, {
        amountCents: payload.amountCents,
        refundMethod: payload.refundMethod,
        externalReference: payload.externalReference,
        reason: payload.reason,
        verifyImmediately: true
      }),
    onSuccess: (res) => {
      showToast(`Refund ${res.refund.refundNumber} verified and recorded`);
      setRefundTarget(null);
      setRefundReason('');
      setRefundRef('');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-reconciliation'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to record refund.', 'error');
    }
  });

  const resolveExceptionMutation = useMutation({
    mutationFn: ({ orderId, exceptionId }: { orderId: string; exceptionId: string }) =>
      api.staffOrders.resolveException(orderId, exceptionId, {
        resolutionNote: 'Resolved on staff operations board'
      }),
    onSuccess: () => {
      showToast('Exception marked resolved');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to resolve exception.', 'error');
    }
  });

  const invoiceMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.staffOrders.generateInvoice(orderId, { documentType: 'tax_invoice' }),
    onSuccess: (res) => {
      showToast(`Invoice ${res.invoice.invoiceNumber} issued`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to issue invoice.', 'error');
    }
  });

  const alertMutation = useMutation({
    mutationFn: (payload: { orderId: string; message: string }) =>
      api.staffOrders.sendAlert(payload.orderId, { message: payload.message }),
    onSuccess: (res) => {
      const sentParts: string[] = [];
      if (res.channels.telegramSent) sentParts.push('Telegram');
      if (res.channels.emailSent) sentParts.push('Email');
      const suffix =
        sentParts.length > 0 ? ` via ${sentParts.join(' & ')}` : ' on live order page';
      showToast(`Alert sent for ${res.order.orderNumber}${suffix}`);
      setAlertTarget(null);
      setAlertMessage('');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to send customer alert.',
        'error'
      );
    }
  });

  const rawOrders = ordersQuery.data ?? [];
  const orders =
    (isBranchLocked || !showAllBranches) && activeBranchId
      ? rawOrders.filter((o) => !o.pickupLocationId || o.pickupLocationId === activeBranchId)
      : rawOrders;
  const historyScroll = useInfiniteScroll(orders, {
    initialCount: 20,
    step: 20,
    resetKey: `${viewMode}:${historyLayout}:${showAllBranches ? 'all' : activeBranchId}`
  });

  if (ordersQuery.isLoading) {
    return <StaffOrdersSkeleton />;
  }

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
              Live Pickup Queue
            </h1>
            {activeBranch && (!showAllBranches || isBranchLocked) ? (
              <span
                className="rounded-full px-3 py-0.5 text-[0.75rem] font-semibold"
                style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
              >
                {activeBranch.name}
              </span>
            ) : null}
          </div>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Orders refresh every 5 seconds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full border p-0.5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            aria-label="Workspace view switcher"
          >
            <span
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold"
              style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
            >
              <span>Live Orders</span>
            </span>
            {inRouter ? (
              <Link
                to="../kds"
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-colors hover:opacity-90"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Barista KDS</span>
              </Link>
            ) : (
              <a
                href="/staff/kds"
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[0.75rem] font-semibold transition-colors hover:opacity-90"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Barista KDS</span>
              </a>
            )}
          </div>
          {!isBranchLocked && (staffBranch?.branches.length ?? 0) > 1 ? (
            <button
              type="button"
              onClick={() => setShowAllBranches((v) => !v)}
              className="min-h-[34px] rounded-full border px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
              style={{
                borderColor: showAllBranches ? 'var(--accent-primary)' : 'var(--border-subtle)',
                backgroundColor: showAllBranches ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                color: showAllBranches ? 'var(--accent-primary)' : 'var(--text-secondary)'
              }}
            >
              {showAllBranches ? 'Showing All Branches' : 'Active Branch Only'}
            </button>
          ) : null}
          <div
            className="inline-flex rounded-full p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'active'}
              onClick={() => setViewMode('active')}
              className="min-h-[36px] rounded-full px-3.5 text-[0.875rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
              style={{
                backgroundColor: viewMode === 'active' ? 'var(--bg-surface)' : 'transparent'
              }}
            >
              Active Queue
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'pending'}
              onClick={() => setViewMode('pending')}
              className="min-h-[36px] rounded-full px-3.5 text-[0.875rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
              style={{
                backgroundColor: viewMode === 'pending' ? 'var(--bg-surface)' : 'transparent'
              }}
            >
              Cash / Unpaid
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'exceptions'}
              onClick={() => setViewMode('exceptions')}
              className="min-h-[36px] rounded-full px-3.5 text-[0.875rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
              style={{
                backgroundColor: viewMode === 'exceptions' ? 'var(--bg-surface)' : 'transparent'
              }}
            >
              Exceptions
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'history'}
              onClick={() => setViewMode('history')}
              className="min-h-[36px] rounded-full px-3.5 text-[0.875rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
              style={{
                backgroundColor: viewMode === 'history' ? 'var(--bg-surface)' : 'transparent'
              }}
            >
              Past Orders
            </button>
          </div>

          {viewMode === 'history' ? (
            <div
              className="inline-flex rounded-full p-1"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
              role="group"
              aria-label="Past orders layout"
            >
              <button
                type="button"
                aria-pressed={historyLayout === 'list'}
                onClick={() => setHistoryLayout('list')}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
                style={{
                  backgroundColor: historyLayout === 'list' ? 'var(--bg-surface)' : 'transparent',
                  color: historyLayout === 'list' ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                <span>List</span>
              </button>
              <button
                type="button"
                aria-pressed={historyLayout === 'cards'}
                onClick={() => setHistoryLayout('cards')}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
                style={{
                  backgroundColor: historyLayout === 'cards' ? 'var(--bg-surface)' : 'transparent',
                  color: historyLayout === 'cards' ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cards</span>
              </button>
            </div>
          ) : null}

          <Button
            size="sm"
            variant="secondary"
            onClick={() => void ordersQuery.refetch()}
            loading={ordersQuery.isFetching}
          >
            {!ordersQuery.isFetching ? (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            ) : null}
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {ordersQuery.isError ? (
        <ErrorBanner
          title="Unable to load staff order queue"
          message={ordersQuery.error instanceof Error ? ordersQuery.error.message : 'Please retry.'}
        />
      ) : null}

      {viewMode === 'active' ? (
        <>
          {/* Mobile Column Selector */}
          <div className="grid grid-cols-3 gap-2 lg:hidden">
            {COLUMNS.map((col) => {
              const count = orders.filter((o) => o.status === col.status).length;
              const selected = mobileColumn === col.status;
              return (
                <button
                  key={col.status}
                  type="button"
                  onClick={() => setMobileColumn(col.status)}
                  className="min-h-[44px] rounded-full px-3 py-1.5 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                    color: selected ? 'var(--on-accent)' : 'var(--text-primary)'
                  }}
                >
                  {col.title} ({count})
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {COLUMNS.map((col) => {
              const colOrders = orders.filter((o) => o.status === col.status);
              const hiddenOnMobile = mobileColumn !== col.status ? 'hidden lg:block' : '';

              return (
                <section key={col.status} className={`space-y-3 ${hiddenOnMobile}`}>
                  <div className="flex items-center justify-between">
                    <h2 className="text-[1rem] font-semibold">{col.title}</h2>
                    <span
                      key={colOrders.length}
                      className="animate-pop tabular-nums rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      {colOrders.length}
                    </span>
                  </div>

                  {colOrders.length === 0 ? (
                    <div
                      className="rounded-2xl border border-dashed p-6 text-center text-[0.875rem]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      No orders in {col.title.toLowerCase()}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {colOrders.map((order, idx) => (
                        <div
                          key={order.id}
                          className="animate-card-reveal surface-card space-y-3 rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-0.5"
                          style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                        >
                          <div className="flex items-center justify-between gap-2 text-[0.8125rem]">
                            <div className="min-w-0">
                              <div className="truncate font-medium" style={{ color: 'var(--text-secondary)' }}>
                                {order.pickupName} ·{' '}
                                {order.sourcePlatform === 'telegram' ? 'Telegram' : 'Web'}
                              </div>
                              {order.pickupLocationName ? (
                                <div className="truncate text-[0.75rem]" style={{ color: 'var(--accent-primary)' }}>
                                  {order.pickupLocationName}
                                </div>
                              ) : null}
                            </div>
                            <span
                              className="tabular-nums shrink-0 font-medium"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {formatElapsed(order.paidAt ?? order.createdAt)}
                            </span>
                          </div>

                          <CustomerContactChips order={order} />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <PaymentClassificationBadge order={order} />
                              {order.handoffStatus === 'customer_acknowledged' ? (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                                  style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                                >
                                  Customer at Counter
                                </span>
                              ) : null}
                              {order.handoffStatus === 'no_show' ? (
                                <span
                                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                                  style={{ backgroundColor: 'var(--signal-danger-bg)', color: 'var(--signal-danger)' }}
                                >
                                  No-Show
                                </span>
                              ) : null}
                            </div>
                            {(() => {
                              const s = computeOrderReceiptSummary(order);
                              return s.checkoutCurrency === 'KHR' && s.khrTotalRiel !== null ? (
                                <span className="tabular-nums text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                  {formatMoney(s.khrTotalRiel, 'KHR')}
                                </span>
                              ) : null;
                            })()}
                          </div>

                          {(() => {
                            const s = computeOrderReceiptSummary(order);
                            if (
                              s.passCoveredCents <= 0 &&
                              s.loyaltyDiscountCents <= 0 &&
                              s.unattributedLegacyBenefitCents <= 0
                            ) {
                              return null;
                            }
                            return (
                              <div
                                className="rounded-xl px-2.5 py-1.5 text-[0.75rem] space-y-0.5"
                                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--accent-primary)' }}
                              >
                                {s.passCoveredCents > 0 ? (
                                  <div className="flex justify-between font-medium">
                                    <span>Pass coverage</span>
                                    <span className="tabular-nums">-{formatUsdCents(s.passCoveredCents)}</span>
                                  </div>
                                ) : null}
                                {s.loyaltyDiscountCents > 0 ? (
                                  <div className="flex justify-between font-medium">
                                    <span>Loyalty discount</span>
                                    <span className="tabular-nums">-{formatUsdCents(s.loyaltyDiscountCents)}</span>
                                  </div>
                                ) : null}
                                {s.unattributedLegacyBenefitCents > 0 ? (
                                  <div className="flex justify-between font-medium">
                                    <span>Pass / reward credit</span>
                                    <span className="tabular-nums">
                                      -{formatUsdCents(s.unattributedLegacyBenefitCents)}
                                    </span>
                                  </div>
                                ) : null}
                              </div>
                            );
                          })()}

                          <CupTicket
                            orderNumber={order.orderNumber}
                            totalCents={order.totalCents}
                            compact
                            lines={order.items.map((item) => ({
                              id: item.id,
                              name: item.productName,
                              quantity: item.quantity,
                              unitTotalCents: item.unitTotalCents,
                              bundleNameSnapshot: item.bundleNameSnapshot ?? null,
                              bundleSlotNameSnapshot: item.bundleSlotNameSnapshot ?? null,
                              modifiers: item.options.map((o) => o.optionLabel),
                              specialInstructions: item.specialInstructions
                            }))}
                          />

                          <div className="flex flex-col gap-2">
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                variant="secondary"
                                size="sm"
                                className="w-full"
                                onClick={() => setReceiptTarget(order)}
                              >
                                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>View Receipt</span>
                              </Button>
                              {inRouter ? (
                                <Link
                                  to={`../kds?q=${encodeURIComponent(order.orderNumber)}`}
                                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors hover:opacity-90"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    backgroundColor: 'var(--bg-subtle)',
                                    color: 'var(--text-primary)'
                                  }}
                                >
                                  <Flame className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                                  <span>Barista KDS</span>
                                </Link>
                              ) : (
                                <a
                                  href={`/staff/kds?q=${encodeURIComponent(order.orderNumber)}`}
                                  className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors hover:opacity-90"
                                  style={{
                                    borderColor: 'var(--border-subtle)',
                                    backgroundColor: 'var(--bg-subtle)',
                                    color: 'var(--text-primary)'
                                  }}
                                >
                                  <Flame className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                                  <span>Barista KDS</span>
                                </a>
                              )}
                            </div>
                            {order.acceptanceStatus === 'pending_acceptance' ? (
                              <Button
                                size="sm"
                                className="w-full"
                                loading={acceptMutation.isPending && acceptMutation.variables === order.id}
                                onClick={() => acceptMutation.mutate(order.id)}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Accept Order</span>
                              </Button>
                            ) : null}

                            {order.paymentClassification !== 'simulated_sandbox' &&
                            order.latestPayment?.provider !== 'stripe' &&
                            order.verificationStatus !== 'staff_verified' ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                className="w-full"
                                loading={
                                  verifyPaymentMutation.isPending &&
                                  verifyPaymentMutation.variables === order.id
                                }
                                onClick={() => verifyPaymentMutation.mutate(order.id)}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Verify Real Payment</span>
                              </Button>
                            ) : null}

                            {col.status === 'ready_for_pickup' ? (
                              <>
                                <Button
                                  className="w-full"
                                  onClick={() => {
                                    setVerifyPickupTarget(order);
                                    setPickupCodeInput('');
                                  }}
                                >
                                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                                  <span>Verify Pickup Code…</span>
                                </Button>
                                <div className="grid grid-cols-2 gap-2">
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={extendPickupMutation.isPending && extendPickupMutation.variables === order.id}
                                    onClick={() => extendPickupMutation.mutate(order.id)}
                                  >
                                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Extend +20m</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={noShowMutation.isPending && noShowMutation.variables === order.id}
                                    onClick={() => noShowMutation.mutate(order.id)}
                                  >
                                    <span>Mark No-Show</span>
                                  </Button>
                                </div>
                              </>
                            ) : (
                              <Button
                                className="w-full"
                                loading={
                                  transitionMutation.isPending &&
                                  transitionMutation.variables?.orderId === order.id
                                }
                                onClick={() =>
                                  transitionMutation.mutate({
                                    orderId: order.id,
                                    status: col.nextStatus
                                  })
                                }
                              >
                                {col.actionLabel}
                              </Button>
                            )}

                            <Button
                              variant="secondary"
                              size="sm"
                              className="w-full"
                              onClick={() => {
                                setAlertTarget(order);
                                setAlertMessage('');
                              }}
                            >
                              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Alert Customer…</span>
                            </Button>

                            {col.canCancel ? (
                              <Button
                                variant="destructive"
                                size="sm"
                                className="w-full"
                                onClick={() => {
                                  setCancelTarget(order);
                                  setCancelReason('');
                                }}
                              >
                                Cancel Order…
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      ) : viewMode === 'exceptions' ? (
        orders.length === 0 ? (
          <EmptyState
            title="No unresolved exceptions"
            message="Modified orders, branch disruptions, no-shows, and pending refunds appear here until resolved."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {orders.map((order) => (
              <div key={order.id} className="surface-card space-y-3 rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono-ticket text-[1rem] font-bold">{order.orderNumber}</div>
                    <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {order.pickupName} · {order.pickupLocationName ?? 'Main Branch'} · Exception:{' '}
                      <strong>{order.exceptionStatus?.replace(/_/g, ' ')}</strong>
                    </div>
                  </div>
                  <OrderStatusBadge status={order.status} />
                </div>

                {(order.exceptions ?? []).map((ex) => (
                  <div
                    key={ex.id}
                    className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[0.8125rem]"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <div>
                      <span className="font-semibold uppercase">{ex.exceptionType.replace('_', ' ')}:</span>{' '}
                      {ex.reason} ({ex.status})
                    </div>
                    {ex.status === 'open' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          resolveExceptionMutation.mutate({ orderId: order.id, exceptionId: ex.id })
                        }
                      >
                        Resolve
                      </Button>
                    ) : null}
                  </div>
                ))}

                <div className="flex flex-wrap gap-2">
                  {order.paymentClassification === 'real_external' &&
                  order.verificationStatus === 'staff_verified' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRefundTarget(order);
                        setRefundAmountUsd(
                          (((order.remainingVerifiedAmountCents ?? order.totalCents) / 100)).toFixed(2)
                        );
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Verify Refund…</span>
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => invoiceMutation.mutate(order.id)}
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Issue Tax Invoice</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : viewMode === 'pending' ? (
        orders.length === 0 ? (
          <EmptyState
            title="No unpaid / pending cash orders"
            message="Pending pickup orders awaiting Cash appear here."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {orders.map((order) => (
              <div
                key={order.id}
                className="surface-card space-y-3 rounded-2xl p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono-ticket text-[1rem] font-bold">{order.orderNumber}</div>
                    <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {order.pickupName} · {order.pickupLocationName ?? 'Main Branch'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="tabular-nums font-bold" style={{ color: 'var(--price-accent)' }}>
                      {formatUsdCents(order.totalCents)}
                    </div>
                    {(() => {
                      const s = computeOrderReceiptSummary(order);
                      return s.checkoutCurrency === 'KHR' && s.khrTotalRiel !== null ? (
                        <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {formatMoney(s.khrTotalRiel, 'KHR')}
                        </div>
                      ) : null;
                    })()}
                  </div>
                </div>
                <PaymentClassificationBadge order={order} />
                {order.paymentClassification !== 'simulated_sandbox' ? (
                  <div className="flex flex-wrap gap-2">
                    {order.acceptanceStatus === 'pending_acceptance' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => acceptMutation.mutate(order.id)}
                        loading={acceptMutation.isPending && acceptMutation.variables === order.id}
                      >
                        Accept for Prep
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      onClick={() =>
                        manualPaymentMutation.mutate({ orderId: order.id, method: 'cash' })
                      }
                      loading={manualPaymentMutation.isPending}
                    >
                      Record Cash Paid
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )
      ) : orders.length === 0 ? (
        <EmptyState
          title="No completed or canceled orders yet"
          message="Orders move here once picked up or canceled."
        />
      ) : historyLayout === 'list' ? (
        <div
          className="surface-card divide-y overflow-hidden rounded-3xl"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Desktop Table Header */}
          <div
            className="hidden grid-cols-12 items-center gap-3 px-5 py-3 text-[0.75rem] font-semibold uppercase tracking-wider md:grid"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            <div className="col-span-2">Order</div>
            <div className="col-span-2">Customer</div>
            <div className="col-span-3">Items</div>
            <div className="col-span-2">Date</div>
            <div className="col-span-2">Status</div>
            <div className="col-span-1 text-right">Total</div>
          </div>

          {historyScroll.visibleItems.map((order) => {
            const expanded = expandedOrderId === order.id;
            const totalCups = order.items.reduce((sum, item) => sum + item.quantity, 0);
            const itemsPreview = order.items
              .map((item) => `${item.quantity}× ${item.productName}`)
              .join(', ');
            const dateStr = new Date(order.createdAt).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            });

            return (
              <div key={order.id} style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setExpandedOrderId(expanded ? null : order.id)}
                  aria-expanded={expanded}
                  className="grid w-full grid-cols-1 items-center gap-2 px-4 py-3.5 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02] cursor-pointer md:grid-cols-12 md:gap-3 md:px-5"
                >
                  <div className="flex items-center justify-between md:col-span-2">
                    <span className="font-mono-ticket text-[0.9375rem] font-bold">
                      {order.orderNumber}
                    </span>
                    <div className="md:hidden">
                      <OrderStatusBadge status={order.status} />
                    </div>
                  </div>

                  <div className="truncate text-[0.875rem] font-medium md:col-span-2">
                    {order.pickupName}
                    <span
                      className="ml-1.5 text-[0.75rem]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      ({order.sourcePlatform === 'telegram' ? 'TG' : 'Web'})
                    </span>
                  </div>

                  <div
                    className="truncate text-[0.8125rem] md:col-span-3"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {totalCups} {totalCups === 1 ? 'cup' : 'cups'} · {itemsPreview}
                  </div>

                  <div
                    className="text-[0.8125rem] md:col-span-2"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {dateStr}
                  </div>

                  <div className="hidden md:col-span-2 md:block">
                    <OrderStatusBadge status={order.status} />
                  </div>

                  <div className="flex items-center justify-between gap-1.5 md:col-span-1 md:justify-end">
                    <span
                      className="tabular-nums text-[0.9375rem] font-bold"
                      style={{ color: 'var(--price-accent)' }}
                    >
                      {formatUsdCents(order.totalCents)}
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                        expanded ? 'rotate-180' : ''
                      }`}
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                  </div>
                </button>

                {expanded ? (
                  <div
                    className="animate-section-reveal space-y-2.5 px-4 pb-4 pt-1 md:px-5"
                    style={{ backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <div className="space-y-1.5 pt-2">
                      <CustomerContactChips order={order} />
                      {order.items.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-baseline justify-between gap-2 text-[0.875rem]"
                        >
                          <div>
                            <span className="font-semibold">
                              {item.quantity}× {item.productName}
                            </span>
                            {item.options.length > 0 ? (
                              <span
                                className="ml-2 text-[0.8125rem]"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {item.options.map((o) => o.optionLabel).join(' · ')}
                              </span>
                            ) : null}
                            {item.specialInstructions ? (
                              <span
                                className="ml-2 rounded px-1.5 py-0.5 text-[0.75rem]"
                                style={{ backgroundColor: 'var(--bg-subtle)' }}
                              >
                                Note: {item.specialInstructions}
                              </span>
                            ) : null}
                          </div>
                          <span className="tabular-nums text-[0.8125rem] font-medium">
                            {formatUsdCents(item.lineTotalCents)}
                          </span>
                        </div>
                      ))}
                    </div>
                    {order.cancelReason ? (
                      <p className="text-[0.8125rem] font-medium" style={{ color: 'var(--signal-danger)' }}>
                        Canceled reason: {order.cancelReason}
                      </p>
                    ) : null}
                    {(() => {
                      const summary = computeOrderReceiptSummary(order);
                      return (
                        <div
                          className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="flex flex-wrap items-center gap-2 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {summary.passCoveredCents > 0 ? (
                              <span
                                className="rounded-full px-2 py-0.5 font-medium"
                                style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                              >
                                Pass −{formatUsdCents(summary.passCoveredCents)}
                              </span>
                            ) : null}
                            {summary.loyaltyDiscountCents > 0 ? (
                              <span
                                className="rounded-full px-2 py-0.5 font-medium"
                                style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                              >
                                Points −{formatUsdCents(summary.loyaltyDiscountCents)}
                              </span>
                            ) : null}
                            <span>
                              Due: {formatUsdCents(summary.netTotalCents)}
                              {summary.checkoutCurrency === 'KHR' && summary.khrTotalRiel !== null
                                ? ` (${formatMoney(summary.khrTotalRiel, 'KHR')})`
                                : ''}
                            </span>
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setReceiptTarget(order)}
                          >
                            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Receipt</span>
                          </Button>
                        </div>
                      );
                    })()}
                  </div>
                ) : null}
              </div>
            );
          })}
          <InfiniteScrollSentinel
            hasMore={historyScroll.hasMore}
            remainingCount={historyScroll.remainingCount}
            sentinelRef={historyScroll.sentinelRef}
            onLoadMore={historyScroll.loadMore}
            itemLabel="orders"
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {historyScroll.visibleItems.map((order, idx) => {
            const totalCups = order.items.reduce((sum, i) => sum + i.quantity, 0);
            const dateStr = new Date(order.createdAt).toLocaleString(undefined, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            });
            return (
              <article
                key={order.id}
                className="animate-card-reveal surface-card flex flex-col justify-between gap-4 rounded-3xl p-5 transition-transform duration-200 hover:-translate-y-0.5"
                style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
              >
                <div className="space-y-3.5">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-ticket text-[1.0625rem] font-extrabold tracking-tight">
                          {order.orderNumber}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          {order.sourcePlatform === 'telegram' ? 'Telegram' : 'Web'}
                        </span>
                      </div>
                      <div
                        className="mt-0.5 text-[0.8125rem]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {order.pickupName} · {dateStr}
                      </div>
                    </div>
                    <OrderStatusBadge status={order.status} />
                  </div>

                  <CustomerContactChips order={order} />

                  {/* Clean Itemized List (no nested box) */}
                  <div className="space-y-2.5">
                    {order.items.map((item) => (
                      <div key={item.id} className="space-y-0.5">
                        <div className="flex items-baseline justify-between gap-2 text-[0.875rem]">
                          <span className="font-semibold">
                            <span className="tabular-nums mr-1">{item.quantity}×</span>
                            {item.productName}
                          </span>
                          <span
                            className="tabular-nums shrink-0 text-[0.8125rem] font-medium"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {formatUsdCents(item.lineTotalCents)}
                          </span>
                        </div>
                        {item.options.length > 0 ? (
                          <p
                            className="text-[0.75rem] leading-snug"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {item.options.map((o) => o.optionLabel).join(' · ')}
                          </p>
                        ) : null}
                        {item.specialInstructions ? (
                          <p
                            className="mt-1 inline-block rounded-lg px-2 py-0.5 text-[0.75rem] font-medium"
                            style={{ backgroundColor: 'var(--bg-subtle)' }}
                          >
                            Note: {item.specialInstructions}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {order.cancelReason ? (
                    <div
                      className="rounded-2xl px-3 py-2 text-[0.8125rem] font-medium"
                      style={{
                        backgroundColor: 'var(--signal-danger-bg)',
                        color: 'var(--signal-danger)'
                      }}
                    >
                      Canceled: {order.cancelReason}
                    </div>
                  ) : null}
                </div>

                    {/* Card Footer */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2">
                    <PaymentClassificationBadge order={order} />
                    {order.paymentClassification !== 'simulated_sandbox' &&
                    order.latestPayment?.provider !== 'stripe' &&
                    order.verificationStatus === 'provider_evidence_received' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => verifyPaymentMutation.mutate(order.id)}
                      >
                        Verify Real
                      </Button>
                    ) : null}
                    {order.paymentClassification !== 'simulated_sandbox' &&
                    order.verificationStatus === 'staff_verified' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          correctPaymentMutation.mutate({
                            orderId: order.id,
                            action: 'reverse',
                            note: 'Staff reversed verification'
                          })
                        }
                      >
                        Reverse
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setReceiptTarget(order)}
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Receipt</span>
                    </Button>
                  </div>
                  <div className="text-right">
                    <span
                      className="tabular-nums text-[1.0625rem] font-extrabold"
                      style={{ color: 'var(--price-accent)' }}
                    >
                      {formatUsdCents(order.totalCents)}
                    </span>
                    {(() => {
                      const s = computeOrderReceiptSummary(order);
                      return s.checkoutCurrency === 'KHR' && s.khrTotalRiel !== null ? (
                        <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {formatMoney(s.khrTotalRiel, 'KHR')}
                        </div>
                      ) : null;
                    })()}
                  </div>
                </div>
              </article>
            );
          })}
          </div>
          <InfiniteScrollSentinel
            hasMore={historyScroll.hasMore}
            remainingCount={historyScroll.remainingCount}
            sentinelRef={historyScroll.sentinelRef}
            onLoadMore={historyScroll.loadMore}
            itemLabel="orders"
          />
        </div>
      )}

      {/* Cancel Order Confirmation Modal */}
      <ModalDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title={cancelTarget ? `Cancel Order ${cancelTarget.orderNumber}?` : 'Cancel Order'}
        description="This immediately stops preparation and notifies Telegram customers if alerts are enabled."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!cancelTarget || !cancelReason.trim()) return;
            transitionMutation.mutate({
              orderId: cancelTarget.id,
              status: 'canceled',
              cancelReason: cancelReason.trim()
            });
          }}
          className="space-y-4"
        >
            {cancelTarget &&
            evaluateOrderCancellationPolicy({
              status: cancelTarget.status,
              preparationStatus: cancelTarget.preparationStatus
            }).requiresManagerApproval ? (
              <div
                className="rounded-xl border p-3 text-[0.8125rem] font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                Manager approval required once preparation has started. Staff without approval cannot bypass this policy.
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="cancel-reason-input" className="block text-[0.875rem] font-semibold">
              Reason for Cancellation
            </label>
            <input
              id="cancel-reason-input"
              type="text"
              required
              maxLength={300}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Out of oat milk / customer requested cancel"
              className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCancelTarget(null)}
            >
              Keep Order
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={!cancelReason.trim()}
              loading={transitionMutation.isPending}
              loadingLabel="Canceling…"
            >
              Confirm Cancel Order
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Alert Customer Modal */}
      <ModalDialog
        open={Boolean(alertTarget)}
        onOpenChange={(open) => {
          if (!open) setAlertTarget(null);
        }}
        title={alertTarget ? `Alert Customer — ${alertTarget.orderNumber}` : 'Alert Customer'}
        description={
          alertTarget
            ? `Reach ${alertTarget.pickupName} directly by phone or send an immediate message via Telegram & Email.`
            : undefined
        }
      >
        {alertTarget ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!alertMessage.trim()) return;
              alertMutation.mutate({
                orderId: alertTarget.id,
                message: alertMessage.trim()
              });
            }}
            className="space-y-4"
          >
            {alertTarget.contactPhone ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)'
                }}
              >
                <div>
                  <div className="text-[0.75rem] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                    Direct Call
                  </div>
                  <div className="tabular-nums text-[0.9375rem] font-bold">
                    {alertTarget.contactPhone}
                  </div>
                </div>
                <a
                  href={formatTelHref(alertTarget.contactPhone)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-4 text-[0.875rem] font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--on-accent)'
                  }}
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  <span>Call Customer</span>
                </a>
              </div>
            ) : null}

            <div className="space-y-2">
              <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Quick Presets
              </div>
              <div className="flex flex-wrap gap-2">
                {ALERT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setAlertMessage(preset.text)}
                    className="min-h-[44px] rounded-full border px-3.5 py-1.5 text-[0.8125rem] font-semibold transition-colors hover:opacity-85 cursor-pointer sm:min-h-[36px] sm:px-3 sm:py-1"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="order-alert-message" className="block text-[0.875rem] font-semibold">
                Message to Customer
              </label>
              <textarea
                id="order-alert-message"
                rows={3}
                required
                maxLength={400}
                value={alertMessage}
                onChange={(e) => setAlertMessage(e.target.value)}
                placeholder="Explain the issue or question clearly…"
                className="w-full rounded-xl border p-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
              <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                Delivery:{' '}
                {[
                  alertTarget.customerAllowsTelegramDm ? 'Telegram DM' : null,
                  alertTarget.customerEmail ? `Email (${alertTarget.customerEmail})` : null,
                  'Live Order Tracker'
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setAlertTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={alertMessage.trim().length < 3}
                loading={alertMutation.isPending}
                loadingLabel="Sending Alert…"
              >
                Send Alert
              </Button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      {/* Verify Pickup Code Modal */}
      <ModalDialog
        open={Boolean(verifyPickupTarget)}
        onOpenChange={(open) => {
          if (!open) setVerifyPickupTarget(null);
        }}
        title={
          verifyPickupTarget
            ? `Verify Pickup — ${verifyPickupTarget.orderNumber}`
            : 'Verify Pickup'
        }
        description="Enter the customer's 6-digit Pickup PIN or scan their Pickup QR token to complete handoff."
      >
        {verifyPickupTarget ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!pickupCodeInput.trim()) return;
              verifyPickupMutation.mutate({
                orderId: verifyPickupTarget.id,
                code: pickupCodeInput.trim()
              });
            }}
            className="space-y-4"
          >
            {verifyPickupTarget.paymentClassification === 'real_external' &&
            verifyPickupTarget.verificationStatus !== 'staff_verified' ? (
              <div
                className="rounded-xl border p-3 text-[0.8125rem] font-medium"
                style={{
                  backgroundColor: 'var(--signal-danger-bg)',
                  borderColor: 'var(--signal-danger)',
                  color: 'var(--signal-danger)'
                }}
              >
                Real payment is not yet staff-verified. Verify cash or KHQR settlement before completing handoff.
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor="verify-pickup-code-input" className="block text-[0.875rem] font-semibold">
                Pickup PIN or QR Code
              </label>
              <input
                id="verify-pickup-code-input"
                type="text"
                required
                value={pickupCodeInput}
                onChange={(e) => setPickupCodeInput(e.target.value)}
                placeholder="e.g. 482910 or KC-PICKUP:..."
                className="min-h-[44px] w-full rounded-xl border px-3.5 font-mono-ticket text-[1rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setVerifyPickupTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!pickupCodeInput.trim()}
                loading={verifyPickupMutation.isPending}
              >
                Confirm Handoff
              </Button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      {/* Verify Refund Modal */}
      <ModalDialog
        open={Boolean(refundTarget)}
        onOpenChange={(open) => {
          if (!open) setRefundTarget(null);
        }}
        title={refundTarget ? `Record Verified Refund — ${refundTarget.orderNumber}` : 'Record Refund'}
        description="Log and verify a real refund or external reversal against this order."
      >
        {refundTarget ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cents = Math.round(Number(refundAmountUsd || '0') * 100);
              if (!refundReason.trim() || cents <= 0) return;
              refundMutation.mutate({
                orderId: refundTarget.id,
                amountCents: cents,
                refundMethod,
                externalReference: refundRef.trim() || undefined,
                reason: refundReason.trim()
              });
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[0.8125rem] font-semibold" htmlFor="refund-method-select">
                  Refund Method
                </label>
                <AnimatedSelect
                  id="refund-method-select"
                  aria-label="Refund Method"
                  value={refundMethod}
                  onChange={(val) =>
                    setRefundMethod(val as 'cash' | 'cutluy_khqr')
                  }
                  options={[
                    { value: 'cash', label: 'Cash Drawer Refund' },
                    { value: 'cutluy_khqr', label: 'CutLuy KHQR Reversal' }
                  ]}
                  className="mt-1"
                />
              </div>
              <div>
                <label className="block text-[0.8125rem] font-semibold" htmlFor="refund-amount-input">
                  Amount (USD)
                </label>
                <input
                  id="refund-amount-input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={refundAmountUsd}
                  onChange={(e) => setRefundAmountUsd(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
            </div>
            <input
              type="text"
              placeholder="External bank/KHQR reference (optional)"
              value={refundRef}
              onChange={(e) => setRefundRef(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              required
              minLength={3}
              placeholder="Refund reason (e.g. customer canceled during prep)"
              value={refundReason}
              onChange={(e) => setRefundReason(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setRefundTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={refundReason.trim().length < 3} loading={refundMutation.isPending}>
                Verify & Complete Refund
              </Button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
      {/* Staff Receipt Preview Modal */}
      <ModalDialog
        open={Boolean(receiptTarget)}
        onOpenChange={(open) => {
          if (!open) setReceiptTarget(null);
        }}
        title={receiptTarget ? `Order Receipt · #${receiptTarget.orderNumber}` : 'Order Receipt'}
      >
        {receiptTarget ? <ReceiptPrinter order={receiptTarget} /> : null}
      </ModalDialog>
    </div>
  );
}
