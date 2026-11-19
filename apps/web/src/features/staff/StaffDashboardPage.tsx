import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  DollarSign,
  Globe,
  Send,
  TrendingUp
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents } from '@coffee/shared';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { OrderStatusBadge, StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

const PAID_OR_DONE = new Set(['paid', 'preparing', 'ready_for_pickup', 'completed']);
const ACTIVE_QUEUE = new Set(['paid', 'preparing', 'ready_for_pickup']);

interface DayBucket {
  key: string;
  label: string;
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
    queryFn: async () => (await api.store.get()).store,
    staleTime: 30_000
  });

  const menuQuery = useQuery({
    queryKey: ['menu'],
    queryFn: () => api.menu.list(),
    staleTime: 60_000
  });

  const orders = ordersQuery.data ?? [];
  const store = storeQuery.data;

  const metrics = useMemo(() => {
    const paidOrders = orders.filter((o) => PAID_OR_DONE.has(o.status));
    const totalRevenueCents = paidOrders.reduce((sum, o) => sum + o.totalCents, 0);
    const activeCount = orders.filter((o) => ACTIVE_QUEUE.has(o.status)).length;
    const completedCount = orders.filter((o) => o.status === 'completed').length;
    const canceledCount = orders.filter((o) => o.status === 'canceled').length;
    const avgOrderCents =
      paidOrders.length > 0 ? Math.round(totalRevenueCents / paidOrders.length) : 0;

    // Today's metrics
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayPaid = paidOrders.filter((o) => new Date(o.createdAt) >= todayStart);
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
      const bucket: DayBucket = { key, label, revenueCents: 0, orderCount: 0 };
      buckets.push(bucket);
      bucketByKey.set(key, bucket);
    }

    for (const order of paidOrders) {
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

    // Top selling drinks
    const drinkCounts = new Map<string, { name: string; cups: number; revenueCents: number }>();
    for (const order of paidOrders) {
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

  return (
    <div className="mx-auto max-w-6xl space-y-6">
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
            to="/staff/orders"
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
          label="Total Revenue"
          value={formatUsdCents(metrics.totalRevenueCents)}
          sublabel={`Today: ${formatUsdCents(metrics.todayRevenueCents)} (${metrics.todayOrdersCount} orders)`}
          icon={DollarSign}
          accent="var(--accent-primary)"
        />
        <KpiCard
          label="Active Queue"
          value={String(metrics.activeCount)}
          sublabel={`${metrics.breakdown.paid} confirmed · ${metrics.breakdown.preparing} preparing`}
          icon={ClipboardList}
          accent="var(--price-accent)"
        />
        <KpiCard
          label="Completed Pickups"
          value={String(metrics.completedCount)}
          sublabel={`${metrics.canceledCount} canceled overall`}
          icon={CheckCircle2}
          accent="var(--accent-primary)"
        />
        <KpiCard
          label="Avg Order Value"
          value={formatUsdCents(metrics.avgOrderCents)}
          sublabel={`${totalProducts} drinks · ${soldOutProducts} sold out`}
          icon={TrendingUp}
        />
      </div>

      {/* Charts Row: 7-Day Trend Chart + Order Status Donut */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* 7-Day Revenue / Orders Chart */}
        <section className="surface-card space-y-4 rounded-3xl p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[1rem] font-bold tracking-tight">7-Day Performance</h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                {hoveredDayIdx !== null && metrics.buckets[hoveredDayIdx]
                  ? `${metrics.buckets[hoveredDayIdx]!.label}: ${formatUsdCents(
                      metrics.buckets[hoveredDayIdx]!.revenueCents
                    )} · ${metrics.buckets[hoveredDayIdx]!.orderCount} orders`
                  : 'Hover or tap any bar to inspect daily volume'}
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
                className="min-h-[30px] rounded-full px-3 text-[0.75rem] font-semibold cursor-pointer"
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
                className="min-h-[30px] rounded-full px-3 text-[0.75rem] font-semibold cursor-pointer"
                style={{
                  backgroundColor: chartMetric === 'orders' ? 'var(--bg-surface)' : 'transparent',
                  color: chartMetric === 'orders' ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                Orders
              </button>
            </div>
          </div>

          <SevenDayBarChart
            buckets={metrics.buckets}
            metric={chartMetric}
            hoveredIdx={hoveredDayIdx}
            onHover={setHoveredDayIdx}
          />
        </section>

        {/* Order Status Donut + Channel Split */}
        <section className="surface-card flex flex-col justify-between gap-5 rounded-3xl p-5 lg:col-span-4">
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
        <section className="surface-card space-y-4 rounded-3xl p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <h2 className="text-[1rem] font-bold tracking-tight">Top Selling Drinks</h2>
            {staff?.role === 'admin' ? (
              <Link
                to="/staff/menu"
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
                        className="h-full rounded-full transition-all"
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
        <section className="surface-card overflow-hidden rounded-3xl lg:col-span-6">
          <div
            className="flex items-center justify-between border-b px-5 py-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h2 className="text-[1rem] font-bold tracking-tight">Recent Orders</h2>
            <Link
              to="/staff/orders"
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
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5"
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
  const maxVal = Math.max(1, ...values);

  const width = 560;
  const height = 210;
  const padTop = 20;
  const padBottom = 30;
  const plotHeight = height - padTop - padBottom;
  const slotWidth = width / Math.max(1, buckets.length);
  const barWidth = Math.min(38, slotWidth * 0.48);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-52 w-full min-w-[340px]"
        role="img"
        aria-label={`7-day ${metric} bar chart`}
      >
        {/* Subtle horizontal guide lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padTop + plotHeight * (1 - ratio);
          return (
            <line
              key={ratio}
              x1={8}
              x2={width - 8}
              y1={y}
              y2={y}
              stroke="var(--border-subtle)"
              strokeDasharray={ratio === 0 ? undefined : '4 4'}
              strokeWidth={1}
            />
          );
        })}

        {/* Bars & Labels */}
        {buckets.map((bucket, idx) => {
          const val = values[idx] ?? 0;
          const barHeight = val > 0 ? Math.max(8, (val / maxVal) * plotHeight) : 4;
          const x = idx * slotWidth + (slotWidth - barWidth) / 2;
          const y = padTop + plotHeight - barHeight;
          const isHovered = hoveredIdx === idx;
          const displayVal =
            metric === 'revenue'
              ? val > 0
                ? formatUsdCents(val)
                : '$0'
              : String(val);

          return (
            <g
              key={bucket.key}
              className="cursor-pointer"
              onMouseEnter={() => onHover(idx)}
              onMouseLeave={() => onHover(null)}
              onClick={() => onHover(isHovered ? null : idx)}
            >
              {/* Value label above bar */}
              <text
                x={x + barWidth / 2}
                y={Math.max(12, y - 6)}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight={isHovered ? '700' : '600'}
                fill={isHovered ? 'var(--text-primary)' : 'var(--text-secondary)'}
              >
                {displayVal}
              </text>

              {/* Bar */}
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={barHeight}
                rx={barWidth / 2}
                fill={
                  val === 0
                    ? 'var(--bg-subtle)'
                    : metric === 'revenue'
                      ? 'var(--accent-primary)'
                      : 'var(--price-accent)'
                }
                opacity={hoveredIdx === null || isHovered ? 1 : 0.45}
              />

              {/* Day label */}
              <text
                x={x + barWidth / 2}
                y={height - 8}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight={isHovered ? '700' : '500'}
                fill={isHovered ? 'var(--text-primary)' : 'var(--text-secondary)'}
              >
                {bucket.label}
              </text>
            </g>
          );
        })}
      </svg>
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
  label,
  value,
  sublabel,
  icon: Icon,
  accent
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: typeof DollarSign;
  accent?: string;
}) {
  return (
    <div className="surface-card rounded-3xl p-5">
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
