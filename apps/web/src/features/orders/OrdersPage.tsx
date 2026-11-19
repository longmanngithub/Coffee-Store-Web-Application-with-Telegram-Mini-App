import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { formatUsdCents, type OrderStatus } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { usePlatform } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';

const ACTIVE_STATUSES = new Set<OrderStatus>([
  'pending_payment',
  'paid',
  'preparing',
  'ready_for_pickup'
]);

export function OrdersPage() {
  const navigate = useNavigate();
  const { isTelegram } = usePlatform();
  const { customer, isLoading: authLoading } = useCustomerAuth();

  const ordersQuery = useQuery({
    queryKey: ['orders'],
    queryFn: async () => (await api.orders.list()).orders,
    enabled: Boolean(customer),
    refetchInterval: customer ? 8000 : false
  });

  if (authLoading) {
    return (
      <div
        className="h-48 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (!customer && !isTelegram) {
    return (
      <EmptyState
        title="Sign in to track your orders"
        message="View live pickup status and past coffee orders from your account."
        action={<Button onClick={() => navigate('/auth?redirect=/orders')}>Sign In</Button>}
      />
    );
  }

  if (ordersQuery.isLoading) {
    return (
      <div
        className="h-64 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (ordersQuery.isError || !ordersQuery.data) {
    return (
      <ErrorBanner
        title="Unable to load orders"
        message={ordersQuery.error instanceof Error ? ordersQuery.error.message : 'Please try again.'}
      />
    );
  }

  const orders = ordersQuery.data;
  if (orders.length === 0) {
    return (
      <EmptyState
        title="No orders yet"
        message="Your confirmed pickup tickets will appear here as soon as you place an order."
        action={<Button onClick={() => navigate('/')}>Browse Menu</Button>}
      />
    );
  }

  const active = orders.filter((o) => ACTIVE_STATUSES.has(o.status));
  const past = orders.filter((o) => !ACTIVE_STATUSES.has(o.status));

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">Orders</h1>

      {active.length > 0 ? (
        <section className="space-y-3" aria-label="Active orders">
          <h2 className="text-[1rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Active Pickup
          </h2>
          <div className="space-y-3">
            {active.map((order) => (
              <OrderRowCard key={order.id} order={order} />
            ))}
          </div>
        </section>
      ) : null}

      {past.length > 0 ? (
        <section className="space-y-3" aria-label="Past orders">
          <h2 className="text-[1rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            Past Orders
          </h2>
          <div className="space-y-3">
            {past.map((order) => (
              <OrderRowCard key={order.id} order={order} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function OrderRowCard({ order }: { order: Awaited<ReturnType<typeof api.orders.list>>['orders'][number] }) {
  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const dateLabel = new Date(order.createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return (
    <Link
      to={`/orders/${order.id}`}
      className="surface-card flex items-center justify-between gap-4 rounded-2xl p-4 transition-colors hover:opacity-95"
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono-ticket text-[1.0625rem] font-semibold">
            {order.orderNumber}
          </span>
          <OrderStatusBadge status={order.status} />
        </div>
        <div className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
          {itemCount} {itemCount === 1 ? 'drink' : 'drinks'} · {dateLabel}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span className="tabular-nums text-[1rem] font-semibold">
          {formatUsdCents(order.totalCents)}
        </span>
        <ChevronRight className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
      </div>
    </Link>
  );
}
