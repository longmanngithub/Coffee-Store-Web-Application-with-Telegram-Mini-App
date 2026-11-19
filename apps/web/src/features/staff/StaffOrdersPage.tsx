import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { OrderDto, OrderStatus } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { CupTicket } from '../../design-system/CupTicket.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';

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
    canCancel: false
  }
];

export function StaffOrdersPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [viewMode, setViewMode] = useState<'active' | 'history'>('active');
  const [mobileColumn, setMobileColumn] = useState<ActiveColumn>('paid');
  const [cancelTarget, setCancelTarget] = useState<OrderDto | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const statusFilter = viewMode === 'active' ? undefined : 'completed,canceled';

  const ordersQuery = useQuery({
    queryKey: ['staff-orders', viewMode],
    queryFn: async () => (await api.staffOrders.list(statusFilter)).orders,
    refetchInterval: viewMode === 'active' ? 5000 : false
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
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to update order status.',
        'error'
      );
    }
  });

  const orders = ordersQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
            Live Pickup Queue
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Orders refresh every 5 seconds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'active'}
              onClick={() => setViewMode('active')}
              className="min-h-[36px] rounded-lg px-3 text-[0.875rem] font-semibold cursor-pointer"
              style={{
                backgroundColor: viewMode === 'active' ? 'var(--bg-surface)' : 'transparent'
              }}
            >
              Active Queue
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'history'}
              onClick={() => setViewMode('history')}
              className="min-h-[36px] rounded-lg px-3 text-[0.875rem] font-semibold cursor-pointer"
              style={{
                backgroundColor: viewMode === 'history' ? 'var(--bg-surface)' : 'transparent'
              }}
            >
              Past Orders
            </button>
          </div>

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
                  className="min-h-[44px] rounded-xl px-2 py-1.5 text-[0.8125rem] font-semibold cursor-pointer"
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
                      className="tabular-nums rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold"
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
                      {colOrders.map((order) => (
                        <div key={order.id} className="surface-card space-y-3 rounded-2xl p-4">
                          <div className="flex items-center justify-between text-[0.8125rem]">
                            <span style={{ color: 'var(--text-secondary)' }}>
                              {order.pickupName} ·{' '}
                              {order.sourcePlatform === 'telegram' ? 'Telegram' : 'Web'}
                            </span>
                            <span
                              className="tabular-nums font-medium"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {formatElapsed(order.paidAt ?? order.createdAt)}
                            </span>
                          </div>

                          <CupTicket
                            orderNumber={order.orderNumber}
                            totalCents={order.totalCents}
                            compact
                            lines={order.items.map((item) => ({
                              id: item.id,
                              name: item.productName,
                              quantity: item.quantity,
                              unitTotalCents: item.unitTotalCents,
                              modifiers: item.options.map((o) => o.optionLabel),
                              specialInstructions: item.specialInstructions
                            }))}
                          />

                          <div className="flex flex-col gap-2">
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
      ) : orders.length === 0 ? (
        <EmptyState
          title="No completed or canceled orders yet"
          message="Orders move here once picked up or canceled."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {orders.map((order) => (
            <div key={order.id} className="surface-card space-y-3 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  {order.pickupName} · {new Date(order.createdAt).toLocaleString()}
                </span>
                <OrderStatusBadge status={order.status} />
              </div>
              <CupTicket
                orderNumber={order.orderNumber}
                totalCents={order.totalCents}
                compact
                lines={order.items.map((item) => ({
                  id: item.id,
                  name: item.productName,
                  quantity: item.quantity,
                  unitTotalCents: item.unitTotalCents,
                  modifiers: item.options.map((o) => o.optionLabel),
                  specialInstructions: item.specialInstructions
                }))}
              />
              {order.cancelReason ? (
                <p className="text-[0.8125rem]" style={{ color: 'var(--signal-danger)' }}>
                  Canceled reason: {order.cancelReason}
                </p>
              ) : null}
            </div>
          ))}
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
    </div>
  );
}
