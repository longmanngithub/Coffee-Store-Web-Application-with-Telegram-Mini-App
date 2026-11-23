import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  DollarSign,
  Globe,
  QrCode,
  Send,
  TrendingUp
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents } from '@coffee/shared';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { StaffDashboardSkeleton } from '../../design-system/PageSkeletons.js';
import { OrderStatusBadge, StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { useStaffAuth } from './StaffAuthContext.js';

const PAID_OR_DONE = new Set(['paid', 'preparing', 'ready_for_pickup', 'completed']);
const ACTIVE_QUEUE = new Set(['paid', 'preparing', 'ready_for_pickup']);

interface DayBucket {
  key: string;
  label: string;
  dateLabel: string;
  isToday: boolean;
  revenueCents: number;
  orderCount: number;
}

export function StaffDashboardPage() {
  const { staff } = useStaffAuth();
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  const ordersQuery = useQuery({
    queryKey: ['staff-orders', 'dashboard-all'],
    queryFn: async () => (await api.staffOrders.list('all')).orders
  });

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    select: (data) => data.store,
    staleTime: 30_000
  });

  const menuQuery = useQuery({
    queryKey: ['menu'],
    queryFn: () => api.menu.list(),
    staleTime: 60_000
  });

  const cutluyUsageQuery = useQuery({
    queryKey: ['cutluy-usage'],
    queryFn: () => api.payments.cutluyUsage(),
    staleTime: 30_000
  });

  const orders = ordersQuery.data ?? [];
  const store = storeQuery.data;

  const metrics = useMemo(() => {
    const verifiedRealOrders = orders.filter(
      (o) =>
        PAID_OR_DONE.has(o.status) &&
        o.paymentClassification === 'real_external' &&
        o.verificationStatus === 'staff_verified'
    );
    const awaitingVerificationOrders = orders.filter(
      (o) =>
        PAID_OR_DONE.has(o.status) &&
        o.paymentClassification !== 'simulated_sandbox' &&
        o.verificationStatus !== 'staff_verified' &&
        o.verificationStatus !== 'rejected' &&
        o.verificationStatus !== 'reversed'
    );
    const sandboxOrders = orders.filter((o) => o.paymentClassification === 'simulated_sandbox');

    const totalRevenueCents = verifiedRealOrders.reduce((sum, o) => sum + o.totalCents, 0);
    const awaitingVerificationCents = awaitingVerificationOrders.reduce(
      (sum, o) => sum + o.totalCents,
      0
    );
    const sandboxTotalCents = sandboxOrders.reduce((sum, o) => sum + o.totalCents, 0);
    const activeCount = orders.filter((o) => ACTIVE_QUEUE.has(o.status)).length;
    const completedCount = orders.filter((o) => o.status === 'completed').length;
    const canceledCount = orders.filter((o) => o.status === 'canceled').length;
    const avgOrderCents =
      verifiedRealOrders.length > 0
        ? Math.round(totalRevenueCents / verifiedRealOrders.length)
        : 0;

    // Today's metrics (Verified real revenue only)
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayPaid = verifiedRealOrders.filter((o) => new Date(o.createdAt) >= todayStart);
    const todayRevenueCents = todayPaid.reduce((sum, o) => sum + o.totalCents, 0);

    // 7-day trend buckets
    const buckets: DayBucket[] = [];
    const bucketByKey = new Map<string, DayBucket>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const label = d.toLocaleDateString(undefined, { weekday: 'short' });
      const dateLabel = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const bucket: DayBucket = {
        key,
        label,
        dateLabel,
        isToday: i === 0,
        revenueCents: 0,
        orderCount: 0
      };
      buckets.push(bucket);
      bucketByKey.set(key, bucket);
    }

    for (const order of verifiedRealOrders) {
      const d = new Date(order.createdAt);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const bucket = bucketByKey.get(key);
      if (bucket) {
        bucket.revenueCents += order.totalCents;
        bucket.orderCount += 1;
      }
    }

    // Channel split
    const telegramCount = orders.filter((o) => o.sourcePlatform === 'telegram').length;
    const webCount = orders.length - telegramCount;

    // Status breakdown
    const breakdown = {
      paid: orders.filter((o) => o.status === 'paid').length,
      preparing: orders.filter((o) => o.status === 'preparing').length,
      ready_for_pickup: orders.filter((o) => o.status === 'ready_for_pickup').length,
      completed: completedCount,
      canceled: canceledCount
    };

    // Top selling drinks (verified real orders only)
    const drinkCounts = new Map<string, { name: string; cups: number; revenueCents: number }>();
    for (const order of verifiedRealOrders) {
      for (const item of order.items) {
        const key = item.productName;
        const current = drinkCounts.get(key) ?? { name: key, cups: 0, revenueCents: 0 };
        current.cups += item.quantity;
        current.revenueCents += item.lineTotalCents;
        drinkCounts.set(key, current);
      }
    }
    const topDrinks = Array.from(drinkCounts.values())
      .sort((a, b) => b.cups - a.cups)
      .slice(0, 5);

    return {
      totalOrders: orders.length,
      totalRevenueCents,
      todayRevenueCents,
      todayOrdersCount: todayPaid.length,
      awaitingVerificationCount: awaitingVerificationOrders.length,
      awaitingVerificationCents,
      sandboxCount: sandboxOrders.length,
      sandboxTotalCents,
      activeCount,
      completedCount,
      canceledCount,
      avgOrderCents,
      buckets,
      telegramCount,
      webCount,
      breakdown,
      topDrinks
    };
  }, [orders]);

  const totalProducts = menuQuery.data?.products.length ?? 0;
  const soldOutProducts = menuQuery.data?.products.filter((p) => !p.isAvailable).length ?? 0;

  if (ordersQuery.isLoading) {
    return <StaffDashboardSkeleton />;
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            Dashboard
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Welcome back, {staff?.displayName}. Live revenue, order trends, and bar performance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {store ? <StoreOpenBadge isOpen={store.isOpen} /> : null}
          <Link
            to={buildMerchantPath('/staff/orders', getActiveMerchantSlug())}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 py-1.5 text-[0.875rem] font-semibold transition-opacity hover:opacity-95"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--on-accent)'
            }}
          >
            <span>Open Live Queue</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {ordersQuery.isError ? (
        <ErrorBanner
          title="Unable to load dashboard metrics"
          message={ordersQuery.error instanceof Error ? ordersQuery.error.message : 'Please retry.'}
        />
      ) : null}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          index={0}
          label="Verified Real Revenue"
          value={formatUsdCents(metrics.totalRevenueCents)}
          sublabel={`Today: ${formatUsdCents(metrics.todayRevenueCents)} (${metrics.todayOrdersCount} verified)`}
          icon={DollarSign}
          accent="var(--accent-primary)"
        />
        <KpiCard
          index={1}
          label="Active Queue"
          value={String(metrics.activeCount)}
          sublabel={`${metrics.breakdown.paid} confirmed · ${metrics.breakdown.preparing} preparing`}
          icon={ClipboardList}
          accent="var(--price-accent)"
        />
        <KpiCard
          index={2}
          label="Completed Pickups"
          value={String(metrics.completedCount)}
          sublabel={`${metrics.canceledCount} canceled overall`}
          icon={CheckCircle2}
          accent="var(--accent-primary)"
        />
        <KpiCard
          index={3}
          label="Avg Verified Order"
          value={formatUsdCents(metrics.avgOrderCents)}
          sublabel={`${totalProducts} drinks · ${soldOutProducts} sold out`}
          icon={TrendingUp}
        />
      </div>

      {/* Payment Classification Separation Notice (Real vs Evidence Pending vs Sandbox Excluded) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          className="surface-card rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="font-semibold">Awaiting Staff Verification</div>
          <div className="tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {metrics.awaitingVerificationCount} order(s) ·{' '}
            {formatUsdCents(metrics.awaitingVerificationCents)} (excluded from real revenue until
            verified)
          </div>
        </div>
        <div
          className="surface-card rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="font-semibold">Stripe Sandbox Test Orders</div>
          <div className="tabular-nums mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            {metrics.sandboxCount} test order(s) · {formatUsdCents(metrics.sandboxTotalCents)}{' '}
            simulated (permanently excluded from real revenue)
          </div>
        </div>
      </div>

      {/* CutLuy KHQR Quota Strip */}
      {cutluyUsageQuery.data?.configured ? (
        <section className="animate-section-reveal surface-card flex flex-wrap items-center justify-between gap-4 rounded-3xl px-5 py-4">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              <QrCode className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 text-[0.9375rem] font-bold">
                <span>CutLuy KHQR Quota</span>
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  {cutluyUsageQuery.data.plan ?? 'free'}
                </span>
              </div>
              <p className="tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                {cutluyUsageQuery.data.used ?? 0} of {cutluyUsageQuery.data.limit ?? 50} transactions used ·{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {cutluyUsageQuery.data.remaining ?? 0} remaining
                </strong>{' '}
                this 30-day cycle
              </p>
            </div>
          </div>
          {staff?.role === 'admin' ? (
            <Link
              to={buildMerchantPath('/staff/settings', getActiveMerchantSlug())}
              className="text-[0.8125rem] font-semibold hover:underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              Payment Settings
            </Link>
          ) : null}
        </section>
      ) : null}

      {/* Charts Row: 7-Day Trend Chart + Order Status Donut */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* 7-Day Revenue / Orders Chart */}
        <section className="animate-section-reveal surface-card flex flex-col justify-between gap-5 rounded-3xl p-5 lg:col-span-8">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[1rem] font-bold tracking-tight">7-Day Performance</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  {hoveredDayIdx !== null && metrics.buckets[hoveredDayIdx]
                    ? `${metrics.buckets[hoveredDayIdx]!.dateLabel}: ${formatUsdCents(
                        metrics.buckets[hoveredDayIdx]!.revenueCents
                      )} · ${metrics.buckets[hoveredDayIdx]!.orderCount} ${
                        metrics.buckets[hoveredDayIdx]!.orderCount === 1 ? 'order' : 'orders'
                      }`
                    : 'Hover or tap any column to inspect daily volume'}
                </p>
              </div>

              <div
                className="inline-flex rounded-full p-1"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
                role="group"
                aria-label="Chart metric"
              >
                <button
                  type="button"
                  aria-pressed={chartMetric === 'revenue'}
                  onClick={() => setChartMetric('revenue')}
                  className="min-h-[30px] rounded-full px-3 text-[0.75rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
                  style={{
                    backgroundColor: chartMetric === 'revenue' ? 'var(--bg-surface)' : 'transparent',
                    color: chartMetric === 'revenue' ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                >
                  Revenue
                </button>
                <button
                  type="button"
                  aria-pressed={chartMetric === 'orders'}
                  onClick={() => setChartMetric('orders')}
                  className="min-h-[30px] rounded-full px-3 text-[0.75rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
                  style={{
                    backgroundColor: chartMetric === 'orders' ? 'var(--bg-surface)' : 'transparent',
                    color: chartMetric === 'orders' ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                >
                  Orders
                </button>
              </div>
            </div>

            <SevenDaySummaryStrip buckets={metrics.buckets} metric={chartMetric} />
          </div>

          <SevenDayBarChart
            buckets={metrics.buckets}
            metric={chartMetric}
            hoveredIdx={hoveredDayIdx}
            onHover={setHoveredDayIdx}
          />
        </section>

        {/* Order Status Donut + Channel Split */}
        <section className="animate-section-reveal surface-card flex flex-col justify-between gap-5 rounded-3xl p-5 lg:col-span-4">
          <div className="space-y-4">
            <h2 className="text-[1rem] font-bold tracking-tight">Order Status Mix</h2>
            <StatusDonutChart
              completed={metrics.completedCount}
              active={metrics.activeCount}
              canceled={metrics.canceledCount}
            />
          </div>

          {/* Channel Split */}
          <div
            className="space-y-2.5 border-t pt-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between text-[0.8125rem] font-semibold">
              <span>Order Channels</span>
              <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {metrics.totalOrders} total
              </span>
            </div>
            <div
              className="flex h-2.5 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div
                className="transition-all duration-500 ease-out"
                style={{
                  width: `${
                    metrics.totalOrders > 0
                      ? Math.round((metrics.telegramCount / metrics.totalOrders) * 100)
                      : 50
                  }%`,
                  backgroundColor: 'var(--accent-primary)'
                }}
              />
              <div
                className="transition-all duration-500 ease-out"
                style={{
                  width: `${
                    metrics.totalOrders > 0
                      ? Math.round((metrics.webCount / metrics.totalOrders) * 100)
                      : 50
                  }%`,
                  backgroundColor: 'var(--price-accent)'
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[0.75rem]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Send className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                Telegram ({metrics.telegramCount})
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Globe className="h-3 w-3" style={{ color: 'var(--price-accent)' }} aria-hidden="true" />
                Web ({metrics.webCount})
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Bottom Row: Top Selling Drinks + Recent Orders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Top Selling Drinks */}
        <section className="animate-section-reveal surface-card space-y-4 rounded-3xl p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-[1rem] font-bold tracking-tight">Top Selling Drinks</h2>
            {staff?.role === 'admin' ? (
              <Link
                to={buildMerchantPath('/staff/menu', getActiveMerchantSlug())}
                className="text-[0.8125rem] font-semibold hover:underline"
                style={{ color: 'var(--accent-primary)' }}
              >
                Manage Menu
              </Link>
            ) : null}
          </div>

          {metrics.topDrinks.length === 0 ? (
            <p className="py-6 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              Drink sales will appear here once paid orders come in.
            </p>
          ) : (
            <div className="space-y-3.5">
              {metrics.topDrinks.map((drink, idx) => {
                const maxCups = metrics.topDrinks[0]?.cups ?? 1;
                const pct = Math.max(8, Math.round((drink.cups / maxCups) * 100));
                return (
                  <div key={drink.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[0.875rem]">
                      <div className="flex items-center gap-2 font-semibold">
                        <span
                          className="tabular-nums flex h-6 w-6 items-center justify-center rounded-full text-[0.75rem] font-bold"
                          style={{
                            backgroundColor: idx === 0 ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                            color: idx === 0 ? 'var(--accent-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {idx + 1}
                        </span>
                        <span>{drink.name}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className="tabular-nums text-[0.8125rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {drink.cups} {drink.cups === 1 ? 'cup' : 'cups'}
                        </span>
                        <span
                          className="tabular-nums font-bold"
                          style={{ color: 'var(--price-accent)' }}
                        >
                          {formatUsdCents(drink.revenueCents)}
                        </span>
                      </div>
                    </div>
                    <div
                      className="h-2 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all duration-500 ease-out"
                        style={{
                          width: `${pct}%`,
                          backgroundColor: 'var(--accent-primary)'
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent Orders Feed */}
        <section className="animate-section-reveal surface-card overflow-hidden rounded-3xl lg:col-span-6">
          <div
            className="flex items-center justify-between border-b px-5 py-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h2 className="text-[1rem] font-bold tracking-tight">Recent Orders</h2>
            <Link
              to={buildMerchantPath('/staff/orders', getActiveMerchantSlug())}
              className="text-[0.8125rem] font-semibold hover:underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              View All
            </Link>
          </div>

          {orders.length === 0 ? (
            <div
              className="p-6 text-center text-[0.875rem]"
              style={{ color: 'var(--text-secondary)' }}
            >
              No orders recorded yet.
            </div>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {orders.slice(0, 5).map((order) => (
                <div
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-ticket text-[0.875rem] font-bold">
                        {order.orderNumber}
                      </span>
                      <span className="truncate text-[0.875rem] font-medium">
                        {order.pickupName}
                      </span>
                    </div>
                    <div
                      className="truncate text-[0.75rem]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {order.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <OrderStatusBadge status={order.status} />
                    <span
                      className="tabular-nums text-[0.875rem] font-bold"
                      style={{ color: 'var(--price-accent)' }}
                    >
                      {formatUsdCents(order.totalCents)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function SevenDaySummaryStrip({
  buckets,
  metric
}: {
  buckets: DayBucket[];
  metric: 'revenue' | 'orders';
}) {
  const values = buckets.map((b) => (metric === 'revenue' ? b.revenueCents : b.orderCount));
  const total = values.reduce((sum, v) => sum + v, 0);
  const avg = Math.round(total / Math.max(1, buckets.length));

  let peakIdx = 0;
  for (let i = 1; i < values.length; i++) {
    if ((values[i] ?? 0) > (values[peakIdx] ?? 0)) {
      peakIdx = i;
    }
  }
  const peakVal = values[peakIdx] ?? 0;
  const peakBucket = buckets[peakIdx];

  const formatMetric = (v: number) =>
    metric === 'revenue' ? formatUsdCents(v) : `${v} ${v === 1 ? 'order' : 'orders'}`;

  return (
    <div
      className="grid grid-cols-3 gap-2 rounded-2xl border px-3.5 py-2.5"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        borderColor: 'var(--border-subtle)'
      }}
    >
      <div>
        <div className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
          7-Day Total
        </div>
        <div className="tabular-nums text-[0.9375rem] font-bold">{formatMetric(total)}</div>
      </div>
      <div>
        <div className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Daily Avg
        </div>
        <div className="tabular-nums text-[0.9375rem] font-bold">{formatMetric(avg)}</div>
      </div>
      <div>
        <div className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
          Peak Day
        </div>
        <div className="tabular-nums truncate text-[0.9375rem] font-bold">
          {peakVal > 0 && peakBucket
            ? `${peakBucket.label} (${metric === 'revenue' ? formatUsdCents(peakVal) : peakVal})`
            : '—'}
        </div>
      </div>
    </div>
  );
}

function computeNiceMaxTick(maxVal: number, metric: 'revenue' | 'orders'): number {
  if (metric === 'orders') {
    if (maxVal <= 4) return 4;
    return Math.ceil(maxVal / 4) * 4;
  }
  const dollars = maxVal / 100;
  if (dollars <= 20) return 2000;
  const stepDollars = Math.ceil(dollars / 4 / 5) * 5;
  return stepDollars * 4 * 100;
}

function SevenDayBarChart({
  buckets,
  metric,
  hoveredIdx,
  onHover
}: {
  buckets: DayBucket[];
  metric: 'revenue' | 'orders';
  hoveredIdx: number | null;
  onHover: (idx: number | null) => void;
}) {
  const values = buckets.map((b) => (metric === 'revenue' ? b.revenueCents : b.orderCount));
  const rawMax = Math.max(0, ...values);
  const maxTick = computeNiceMaxTick(rawMax, metric);
  const ticks = [maxTick, maxTick * 0.75, maxTick * 0.5, maxTick * 0.25, 0];

  const formatAxisTick = (v: number) =>
    metric === 'revenue' ? `$${Math.round(v / 100)}` : String(Math.round(v));

  return (
    <div
      className="flex flex-1 flex-col justify-end pt-1"
      role="img"
      aria-label={`7-day ${metric} bar chart`}
    >
      <div className="flex items-stretch gap-2.5 sm:gap-3">
        {/* Y-Axis Labels */}
        <div
          className="tabular-nums flex flex-col justify-between pb-8 pt-6 text-right text-[0.6875rem] font-medium"
          style={{ color: 'var(--text-secondary)' }}
          aria-hidden="true"
        >
          {ticks.map((tick) => (
            <span key={tick} className="leading-none">
              {formatAxisTick(tick)}
            </span>
          ))}
        </div>

        {/* Full-Width Interactive 7-Column Plot */}
        <div className="relative flex-1">
          {/* Edge-to-edge Horizontal Guide Lines */}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-8 top-6 flex flex-col justify-between"
            aria-hidden="true"
          >
            {ticks.map((tick) => (
              <div
                key={tick}
                className={tick === 0 ? 'w-full border-b' : 'w-full border-b border-dashed'}
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            ))}
          </div>

          <div className="relative z-10 grid h-[235px] grid-cols-7 gap-1.5 sm:gap-3">
            {buckets.map((bucket, idx) => {
              const val = values[idx] ?? 0;
              const pct = maxTick > 0 && val > 0 ? Math.max(6, Math.round((val / maxTick) * 100)) : 0;
              const isHovered = hoveredIdx === idx;
              const dimmed = hoveredIdx !== null && !isHovered;
              const barColor =
                val === 0
                  ? 'var(--border-subtle)'
                  : metric === 'revenue'
                    ? 'var(--accent-primary)'
                    : 'var(--price-accent)';
              const displayVal =
                metric === 'revenue'
                  ? val > 0
                    ? formatUsdCents(val)
                    : '$0'
                  : String(val);

              return (
                <button
                  key={bucket.key}
                  type="button"
                  onMouseEnter={() => onHover(idx)}
                  onMouseLeave={() => onHover(null)}
                  onFocus={() => onHover(idx)}
                  onBlur={() => onHover(null)}
                  onClick={() => onHover(isHovered ? null : idx)}
                  className="group flex h-full flex-col justify-end rounded-2xl px-0.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03] cursor-pointer"
                  aria-label={`${bucket.dateLabel}: ${displayVal}`}
                >
                  {/* Value & Bar Track */}
                  <div className="flex w-full flex-1 flex-col items-center justify-end pb-0 pt-6">
                    <div
                      className="tabular-nums mb-1.5 text-[0.6875rem] font-semibold transition-colors sm:text-[0.75rem]"
                      style={{
                        color: isHovered || val > 0 ? 'var(--text-primary)' : 'var(--text-secondary)',
                        opacity: dimmed ? 0.45 : 1
                      }}
                    >
                      {displayVal}
                    </div>
                    <div className="flex w-full flex-1 items-end justify-center">
                      <div
                        className="w-full max-w-[44px] transition-all duration-500 ease-out"
                        style={{
                          height: pct > 0 ? `${pct}%` : '4px',
                          borderRadius: pct > 0 ? '10px 10px 4px 4px' : '9999px',
                          backgroundColor: barColor,
                          opacity: dimmed ? 0.4 : 1
                        }}
                      />
                    </div>
                  </div>

                  {/* X-Axis Day Label */}
                  <div className="flex h-8 flex-col items-center justify-center pt-1">
                    <span
                      className="text-[0.75rem] leading-tight"
                      style={{
                        fontWeight: bucket.isToday || isHovered ? 700 : 500,
                        color: bucket.isToday || isHovered ? 'var(--text-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      {bucket.isToday ? 'Today' : bucket.label}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusDonutChart({
  completed,
  active,
  canceled
}: {
  completed: number;
  active: number;
  canceled: number;
}) {
  const total = completed + active + canceled;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;

  const segments = [
    { label: 'Completed', count: completed, color: 'var(--accent-primary)' },
    { label: 'Active', count: active, color: 'var(--price-accent)' },
    { label: 'Canceled', count: canceled, color: 'var(--signal-danger)' }
  ];

  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col">
      <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
        <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90" role="img" aria-label="Order status donut chart">
          <circle
            cx="66"
            cy="66"
            r={radius}
            fill="none"
            stroke="var(--bg-subtle)"
            strokeWidth="16"
          />
          {total > 0
            ? segments.map((seg) => {
                if (seg.count === 0) return null;
                const dash = (seg.count / total) * circumference;
                const currentOffset = offset;
                offset += dash;
                return (
                  <circle
                    key={seg.label}
                    cx="66"
                    cy="66"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="16"
                    strokeDasharray={`${dash} ${circumference - dash}`}
                    strokeDashoffset={-currentOffset}
                    strokeLinecap="butt"
                    className="transition-all duration-500 ease-out"
                  />
                );
              })
            : null}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="tabular-nums text-[1.375rem] font-extrabold leading-none">{total}</span>
          <span className="mt-0.5 text-[0.6875rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
            Orders
          </span>
        </div>
      </div>

      <div className="w-full space-y-2">
        {segments.map((seg) => {
          const pct = total > 0 ? Math.round((seg.count / total) * 100) : 0;
          return (
            <div key={seg.label} className="flex items-center justify-between text-[0.8125rem]">
              <span className="inline-flex items-center gap-2 font-medium">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: seg.color }}
                  aria-hidden="true"
                />
                {seg.label}
              </span>
              <span className="tabular-nums font-semibold">
                {seg.count}{' '}
                <span style={{ color: 'var(--text-secondary)' }}>({pct}%)</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function KpiCard({
  index = 0,
  label,
  value,
  sublabel,
  icon: Icon,
  accent
}: {
  index?: number;
  label: string;
  value: string;
  sublabel: string;
  icon: typeof DollarSign;
  accent?: string;
}) {
  return (
    <div
      className="animate-card-reveal surface-card rounded-3xl p-5 transition-transform duration-200 hover:-translate-y-0.5"
      style={{ animationDelay: `${index * 45}ms` }}
    >
      <div className="flex items-center justify-between">
        <span className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        <span
          className="flex h-9 w-9 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'var(--accent-tint)',
            color: accent ?? 'var(--accent-primary)'
          }}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <div
        className="tabular-nums mt-3 text-[1.625rem] font-extrabold tracking-tight"
        style={{ color: accent ?? 'var(--text-primary)' }}
      >
        {value}
      </div>
      <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        {sublabel}
      </div>
    </div>
  );
}
