import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Clock, Coffee, ReceiptText } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  computeOrderReceiptSummary,
  formatMoney,
  formatUsdCents,
  type OrderDto,
  type OrderStatus
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { OrdersPageSkeleton } from '../../design-system/PageSkeletons.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { usePlatform } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';

const ACTIVE_STATUSES = new Set<OrderStatus>([
  'pending_payment',
  'paid',
  'preparing',
  'ready_for_pickup'
]);

const STEP_INDEX: Record<OrderStatus, number> = {
  pending_payment: 0,
  paid: 1,
  preparing: 2,
  ready_for_pickup: 3,
  completed: 4,
  canceled: 0
};

export function OrdersPage() {
  const navigate = useNavigate();
  const { isTelegram } = usePlatform();
  const { t } = useI18n();
  const { customer, isLoading: authLoading } = useCustomerAuth();
  const [tab, setTab] = useState<'all' | 'active' | 'past'>('all');

  const ordersQuery = useQuery({
    queryKey: ['orders'],
    queryFn: async () => (await api.orders.list()).orders,
    enabled: Boolean(customer)
  });

  const orders = ordersQuery.data ?? [];
  const active = useMemo(
    () => orders.filter((o) => ACTIVE_STATUSES.has(o.status)),
    [orders]
  );
  const past = useMemo(
    () => orders.filter((o) => !ACTIVE_STATUSES.has(o.status)),
    [orders]
  );
  const pastScroll = useInfiniteScroll(past, {
    initialCount: 12,
    step: 12,
    resetKey: tab
  });

  if (authLoading) {
    return <OrdersPageSkeleton />;
  }

  if (!customer && !isTelegram) {
    return (
      <EmptyState
        title="Sign in to track your orders"
        message="View live pickup status, digital receipts, and past coffee orders from your account."
        action={
          <Button
            onClick={() =>
              navigate(buildMerchantPath('/auth?redirect=/orders', getActiveMerchantSlug()))
            }
          >
            Sign In
          </Button>
        }
      />
    );
  }

  if (ordersQuery.isLoading) {
    return <OrdersPageSkeleton />;
  }

  if (ordersQuery.isError || !ordersQuery.data) {
    return (
      <ErrorBanner
        title="Unable to load orders"
        message={ordersQuery.error instanceof Error ? ordersQuery.error.message : 'Please try again.'}
      />
    );
  }

  if (orders.length === 0) {
    return (
      <EmptyState
        title="No orders yet"
        message="Your confirmed pickup tickets and thermal receipts will appear here as soon as you place an order."
        action={
          <Button
            onClick={() => navigate(buildMerchantPath('/', getActiveMerchantSlug()))}
          >
            Browse Menu
          </Button>
        }
      />
    );
  }

  const showActive = tab === 'all' || tab === 'active';
  const showPast = tab === 'all' || tab === 'past';

  return (
    <div className="w-full space-y-6">
      {/* Header + Segmented Pill Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">{t('orders.title')}</h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {t('orders.subtitle')}
          </p>
        </div>

        <div
          className="inline-flex rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
          role="tablist"
          aria-label="Filter orders"
        >
          {(
            [
              { key: 'all', label: `${t('orders.filter.all')} (${orders.length})` },
              { key: 'active', label: `${t('orders.filter.active')} (${active.length})` },
              { key: 'past', label: `${t('orders.filter.past')} (${past.length})` }
            ] as const
          ).map((item) => {
            const selected = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(item.key)}
                className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                style={{
                  backgroundColor: selected ? 'var(--bg-surface)' : 'transparent',
                  color: selected ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Orders Section */}
      {showActive && active.length > 0 ? (
        <section className="animate-tab-panel space-y-3.5" aria-label="Active orders">
          <h2 className="text-[0.8125rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            In Progress
          </h2>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {active.map((order, idx) => (
              <ActiveOrderCard key={order.id} order={order} index={idx} />
            ))}
          </div>
        </section>
      ) : showActive && tab === 'active' ? (
        <EmptyState
          title="No active pickup orders"
          message="Start a new coffee order and track it live right here."
          action={
            <Button
              onClick={() => navigate(buildMerchantPath('/', getActiveMerchantSlug()))}
            >
              Order Coffee
            </Button>
          }
        />
      ) : null}

      {/* Past Orders Section */}
      {showPast && past.length > 0 ? (
        <section className="space-y-3" aria-label="Past orders">
          <h2 className="text-[0.8125rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Past Orders
          </h2>
          <div
            className="surface-card divide-y overflow-hidden rounded-3xl"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {pastScroll.visibleItems.map((order) => (
              <PastOrderRow key={order.id} order={order} />
            ))}
          </div>
          <InfiniteScrollSentinel
            hasMore={pastScroll.hasMore}
            remainingCount={pastScroll.remainingCount}
            sentinelRef={pastScroll.sentinelRef}
            onLoadMore={pastScroll.loadMore}
            itemLabel="orders"
          />
        </section>
      ) : showPast && tab === 'past' ? (
        <EmptyState
          title="No past orders yet"
          message="Completed and canceled orders will appear here."
        />
      ) : null}
    </div>
  );
}

function ActiveOrderCard({ order, index }: { order: OrderDto; index: number }) {
  const step = STEP_INDEX[order.status];
  const dateLabel = new Date(order.createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return (
    <Link
      to={buildMerchantPath(`/orders/${order.id}`, getActiveMerchantSlug())}
      className="animate-card-reveal surface-card group block space-y-4 rounded-3xl p-5 transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99]"
      style={{ animationDelay: `${Math.min(index, 6) * 45}ms` }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono-ticket text-[1.125rem] font-extrabold tracking-tight">
              {order.orderNumber}
            </span>
            <OrderStatusBadge status={order.status} />
            {(order.status === 'paid' || order.status === 'preparing') && order.estimatedPrepMinutes ? (
              <span
                className="tabular-nums rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                Est. ~{order.estimatedPrepMinutes} min
              </span>
            ) : null}
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5 text-[0.8125rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{dateLabel}</span>
            <span>·</span>
            <span>Pickup for {order.pickupName}</span>
            {order.pickupLocationName ? (
              <>
                <span>·</span>
                <span>{order.pickupLocationName}</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="text-right">
          <span
            className="tabular-nums text-[1.125rem] font-extrabold"
            style={{ color: 'var(--price-accent)' }}
          >
            {formatUsdCents(order.totalCents)}
          </span>
          {(() => {
            const summary = computeOrderReceiptSummary(order);
            return summary.checkoutCurrency === 'KHR' && summary.khrTotalRiel !== null ? (
              <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {formatMoney(summary.khrTotalRiel, 'KHR')}
              </div>
            ) : null;
          })()}
        </div>
      </div>

      {/* 4-segment visual progress bar */}
      {order.status !== 'pending_payment' ? (
        <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
          {[1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="h-1.5 rounded-full transition-colors"
              style={{
                backgroundColor:
                  step >= idx ? 'var(--accent-primary)' : 'var(--bg-subtle)'
              }}
            />
          ))}
        </div>
      ) : null}

      {/* Drink Preview Pills */}
      <div className="flex flex-wrap gap-1.5">
        {order.items.map((item) => (
          <span
            key={item.id}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.8125rem] font-medium"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            <Coffee className="h-3.5 w-3.5 opacity-65" aria-hidden="true" />
            <span>
              {item.quantity}× {item.productName}
            </span>
          </span>
        ))}
      </div>

      <div
        className="flex items-center justify-between pt-1 text-[0.8125rem] font-semibold"
        style={{ color: 'var(--accent-primary)' }}
      >
        <span className="inline-flex items-center gap-1.5">
          <ReceiptText className="h-4 w-4" aria-hidden="true" />
          <span>
            {order.status === 'pending_payment'
              ? 'Complete Payment'
              : 'Track Live & View Receipt'}
          </span>
        </span>
        <ChevronRight
          className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </div>
    </Link>
  );
}

function PastOrderRow({ order }: { order: OrderDto }) {
  const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const itemsPreview = order.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ');
  const dateLabel = new Date(order.createdAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <Link
        to={buildMerchantPath(`/orders/${order.id}`, getActiveMerchantSlug())}
        className="min-w-0 flex-1 space-y-1"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-ticket text-[0.9375rem] font-bold">
            {order.orderNumber}
          </span>
          <OrderStatusBadge status={order.status} />
        </div>
        <p className="truncate text-[0.875rem] font-medium">{itemsPreview}</p>
        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
          {itemCount} {itemCount === 1 ? 'drink' : 'drinks'} · {dateLabel}
          {order.pickupLocationName ? ` · ${order.pickupLocationName}` : ''}
        </div>
      </Link>

      <div className="flex shrink-0 items-center gap-2.5">
        <Link
          to={buildMerchantPath(`/orders/${order.id}`, getActiveMerchantSlug())}
          className="inline-flex items-center gap-1"
          aria-label={`View receipt for ${order.orderNumber}`}
        >
          <div className="text-right">
            <span
              className="tabular-nums text-[0.9375rem] font-extrabold"
              style={{ color: 'var(--price-accent)' }}
            >
              {formatUsdCents(order.totalCents)}
            </span>
            {(() => {
              const summary = computeOrderReceiptSummary(order);
              return summary.checkoutCurrency === 'KHR' && summary.khrTotalRiel !== null ? (
                <div className="tabular-nums text-[0.6875rem]" style={{ color: 'var(--text-secondary)' }}>
                  {formatMoney(summary.khrTotalRiel, 'KHR')}
                </div>
              ) : null;
            })()}
          </div>
          <ChevronRight
            className="h-4 w-4"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
        </Link>
      </div>
    </div>
  );
}
