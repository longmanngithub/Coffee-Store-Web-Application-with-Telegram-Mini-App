import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  CreditCard,
  ExternalLink,
  MapPin,
  Navigation,
  PackageCheck,
  XCircle
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatUsdCents, type OrderStatus } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ReceiptPrinter } from '../../design-system/ReceiptPrinter.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api } from '../../lib/apiClient.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';

const PICKUP_STEPS: Array<{
  key: OrderStatus;
  label: string;
  Icon: typeof Clock;
}> = [
  { key: 'paid', label: 'Confirmed', Icon: CheckCircle2 },
  { key: 'preparing', label: 'Preparing', Icon: Coffee },
  { key: 'ready_for_pickup', label: 'Ready', Icon: PackageCheck },
  { key: 'completed', label: 'Picked Up', Icon: Check }
];

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit'
  });
}

function splitLegacyPickupAddress(raw: string): { title: string; address: string } {
  const idx = raw.indexOf(',');
  if (idx > 0) {
    return {
      title: raw.slice(0, idx).trim(),
      address: raw.slice(idx + 1).trim()
    };
  }
  return { title: 'Kampot Coffee', address: raw };
}

export function OrderDetailPage() {
  const { orderId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { adapter, isTelegram } = usePlatform();
  const { customer, markWriteAccessGranted } = useCustomerAuth();
  const { locations } = usePickupLocation();
  const { showToast } = useToast();
  const [enablingAlerts, setEnablingAlerts] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const justPlaced = searchParams.get('placed') === '1';

  usePlatformBackButton(true, () => navigate('/orders'));

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    select: (data) => data.store
  });

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: async () => (await api.orders.get(orderId)).order,
    enabled: Boolean(orderId && customer)
  });

  const activeEtaStatus =
    orderQuery.data?.status === 'paid' || orderQuery.data?.status === 'preparing';

  useEffect(() => {
    if (!activeEtaStatus) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeEtaStatus]);

  async function handleEnableTelegramAlerts() {
    setEnablingAlerts(true);
    try {
      const granted = await adapter.requestWriteAccess();
      if (granted) {
        await api.auth.telegramWriteAccess();
        markWriteAccessGranted();
        showToast('Telegram pickup notifications enabled');
      } else {
        showToast('Telegram message permission was not granted', 'error');
      }
    } finally {
      setEnablingAlerts(false);
    }
  }

  if (orderQuery.isLoading) {
    return (
      <div
        className="h-72 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (orderQuery.isError || !orderQuery.data) {
    return (
      <ErrorBanner
        title="Order not found"
        message={orderQuery.error instanceof Error ? orderQuery.error.message : 'Unable to load order.'}
      />
    );
  }

  const order = orderQuery.data;
  const store = storeQuery.data;
  const totalDrinks = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const currentStepIdx = PICKUP_STEPS.findIndex((s) => s.key === order.status);
  const progressPct =
    currentStepIdx <= 0 ? 0 : Math.min(100, (currentStepIdx / (PICKUP_STEPS.length - 1)) * 100);
  const topAccentColor =
    order.status === 'paid' || order.status === 'ready_for_pickup'
      ? 'var(--accent-primary)'
      : order.status === 'pending_payment' || order.status === 'preparing'
        ? 'var(--signal-preparing)'
        : order.status === 'canceled'
          ? 'var(--signal-danger)'
          : 'var(--border-subtle)';

  const remainingMinutes = order.estimatedReadyAt
    ? Math.max(1, Math.ceil((new Date(order.estimatedReadyAt).getTime() - nowMs) / 60_000))
    : (order.estimatedPrepMinutes ?? 5);
  const readyTimeLabel = order.estimatedReadyAt ? formatShortTime(order.estimatedReadyAt) : null;

  const matchedBranch =
    locations.find((l) => l.id === order.pickupLocationId) ??
    locations.find((l) => l.name === order.pickupLocationName) ??
    locations.find((l) => l.isDefault) ??
    locations[0] ??
    null;

  const legacyParsed = store?.pickupAddress ? splitLegacyPickupAddress(store.pickupAddress) : null;
  const branchTitle =
    order.pickupLocationName ?? matchedBranch?.name ?? legacyParsed?.title ?? store?.storeName ?? 'Kampot Coffee';
  const branchAddress =
    order.pickupLocationAddress ?? matchedBranch?.address ?? legacyParsed?.address ?? '';
  const branchHours = matchedBranch?.operatingHoursText ?? store?.operatingHoursText;
  const branchInstructions = matchedBranch?.pickupInstructions ?? store?.pickupInstructions;
  const osmUrl = matchedBranch
    ? `https://www.openstreetmap.org/?mlat=${matchedBranch.latitude}&mlon=${matchedBranch.longitude}#map=17/${matchedBranch.latitude}/${matchedBranch.longitude}`
    : null;

  const showTelegramAlertPrompt =
    isTelegram &&
    customer &&
    !customer.allowsWriteToPm &&
    (order.status === 'paid' || order.status === 'preparing');

  const eventTimeByStatus = new Map<string, string>();
  for (const ev of order.statusEvents ?? []) {
    if (!eventTimeByStatus.has(ev.toStatus)) {
      eventTimeByStatus.set(ev.toStatus, formatShortTime(ev.createdAt));
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {!isTelegram ? (
        <Link
          to="/orders"
          className="no-print inline-flex min-h-[36px] items-center gap-1.5 text-[0.9375rem] font-medium hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Orders</span>
        </Link>
      ) : null}

      {/* Unified Live Status, ETA & Progress Hero Card */}
      <section
        className="no-print surface-card overflow-hidden rounded-[28px]"
        aria-label="Order status and estimated pickup time"
      >
        <div
          className="h-[3px] w-full"
          style={{ backgroundColor: topAccentColor }}
          aria-hidden="true"
        />

        <div className="px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div
                className="text-[0.6875rem] font-semibold uppercase tracking-[0.08em]"
                style={{ color: 'var(--text-secondary)' }}
              >
                Pickup Order
              </div>
              <h1 className="font-display mt-0.5 text-[1.5rem] font-extrabold leading-tight tracking-tight sm:text-[1.75rem]">
                <span className="font-mono-ticket">{order.orderNumber}</span>
              </h1>
              <p className="mt-1 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                For{' '}
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {order.pickupName}
                </span>{' '}
                · {totalDrinks} {totalDrinks === 1 ? 'drink' : 'drinks'}
              </p>
            </div>
            <div className="shrink-0 pt-0.5">
              <OrderStatusBadge status={order.status} />
            </div>
          </div>
        </div>

        {/* Focal Status / ETA Band */}
        {order.status === 'canceled' ? (
          <div
            className="border-t px-5 py-4 sm:px-6"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--signal-danger-bg)'
            }}
          >
            <div className="flex items-start gap-3">
              <XCircle
                className="mt-0.5 h-5 w-5 shrink-0"
                style={{ color: 'var(--signal-danger)' }}
                aria-hidden="true"
              />
              <div>
                <div
                  className="text-[0.9375rem] font-bold"
                  style={{ color: 'var(--signal-danger)' }}
                >
                  Order Canceled
                </div>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-primary)' }}>
                  {order.cancelReason ?? 'This order was canceled.'}
                </p>
              </div>
            </div>
          </div>
        ) : order.status === 'pending_payment' ? (
          <div
            className="border-t px-5 py-5 sm:px-6"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-start gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                style={{
                  backgroundColor: 'var(--signal-preparing-bg)',
                  color: 'var(--signal-preparing)'
                }}
              >
                <CreditCard className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div
                  className="text-[0.9375rem] font-bold leading-snug"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Complete Payment to Start Brewing
                </div>
                <p
                  className="mt-0.5 text-[0.8125rem] leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Confirm payment so our baristas receive your cup ticket.
                </p>
              </div>
            </div>

            <div
              className="mt-4 flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div>
                <div
                  className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Amount Due
                </div>
                <div
                  className="mt-0.5 tabular-nums text-[0.9375rem] font-extrabold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {formatUsdCents(order.totalCents)}
                </div>
              </div>
              <div
                className="h-7 w-px shrink-0"
                style={{ backgroundColor: 'var(--border-subtle)' }}
                aria-hidden="true"
              />
              <div className="text-right">
                <div
                  className="text-[0.6875rem] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Est. Prep
                </div>
                <div
                  className="mt-0.5 inline-flex items-center justify-end gap-1 tabular-nums text-[0.8125rem] font-semibold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <Clock
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  />
                  <span>~{order.estimatedPrepMinutes ?? 5} min after payment</span>
                </div>
              </div>
            </div>

            <Button
              className="mt-4 w-full"
              onClick={() => navigate(`/checkout?orderId=${order.id}`)}
            >
              Complete Payment
            </Button>
            <p
              className="mt-2 text-center text-[0.75rem]"
              style={{ color: 'var(--text-secondary)' }}
            >
              Stripe sandbox checkout · No real charge
            </p>
          </div>
        ) : order.status === 'paid' || order.status === 'preparing' ? (
          <div
            className="border-t px-5 py-5 sm:px-6"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-end justify-between gap-4">
              <div>
                <div
                  className="inline-flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor:
                        order.status === 'preparing'
                          ? 'var(--signal-preparing)'
                          : 'var(--accent-primary)'
                    }}
                    aria-hidden="true"
                  />
                  <span>
                    {order.status === 'preparing' ? 'Now Crafting' : 'Estimated Pickup'}
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
                  <span className="font-display text-[2rem] font-extrabold leading-none tracking-tight sm:text-[2.25rem]">
                    {remainingMinutes}
                  </span>
                  <span
                    className="text-[0.9375rem] font-semibold"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {remainingMinutes === 1 ? 'min' : 'mins'}
                  </span>
                </div>
              </div>

              {readyTimeLabel ? (
                <div className="shrink-0 text-right">
                  <div
                    className="text-[0.6875rem] font-semibold uppercase tracking-[0.08em]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Est. Ready
                  </div>
                  <div
                    className="mt-1.5 tabular-nums text-[1.125rem] font-bold leading-none"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {readyTimeLabel}
                  </div>
                </div>
              ) : null}
            </div>

            <p
              className="mt-2.5 text-[0.8125rem] leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {order.status === 'preparing'
                ? 'Your barista is crafting your drinks right now.'
                : 'Ticket queued at the espresso bar counter.'}
            </p>
          </div>
        ) : order.status === 'ready_for_pickup' ? (
          <div
            className="border-t px-5 py-5 sm:px-6"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--signal-ready-bg)'
            }}
          >
            <div className="flex items-center gap-3.5">
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent)'
                }}
              >
                <PackageCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <div
                  className="text-[0.6875rem] font-semibold uppercase tracking-[0.08em]"
                  style={{ color: 'var(--signal-ready)' }}
                >
                  Ready Now
                </div>
                <div className="text-[1rem] font-extrabold">Waiting at the Pickup Counter</div>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-primary)' }}>
                  Show ticket <span className="font-mono-ticket font-bold">{order.orderNumber}</span> to your barista.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="border-t px-5 py-4 sm:px-6"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-[0.9375rem] font-bold">Picked Up — Enjoy!</div>
                  <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    Thank you for visiting Kampot Coffee.
                  </p>
                </div>
              </div>
              <span
                className="shrink-0 tabular-nums text-[0.8125rem] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                {formatShortTime(order.updatedAt)}
              </span>
            </div>
          </div>
        )}

        {/* Connected 4-Stage Progress Stepper Band */}
        {order.status !== 'canceled' && order.status !== 'pending_payment' ? (
          <div
            className="border-t px-5 py-4 sm:px-6"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="relative">
              {/* Connector track */}
              <div
                className="pointer-events-none absolute left-[12.5%] right-[12.5%] top-[15px] h-[3px] rounded-full"
                style={{ backgroundColor: 'color-mix(in srgb, var(--text-secondary) 22%, transparent)' }}
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full transition-all duration-700 ease-out"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: 'var(--accent-primary)'
                  }}
                />
              </div>

              <ol className="relative z-10 grid grid-cols-4 gap-1.5">
                {PICKUP_STEPS.map((step, idx) => {
                  const reached = currentStepIdx >= idx;
                  const isPast = currentStepIdx > idx;
                  const isCurrent = currentStepIdx === idx && order.status !== 'completed';
                  const StepIcon = isPast ? Check : step.Icon;
                  const stepTime = eventTimeByStatus.get(step.key);

                  return (
                    <li key={step.key} className="flex flex-col items-center text-center">
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-full border-[1.5px] transition-all duration-500"
                        style={{
                          backgroundColor: reached ? 'var(--accent-primary)' : 'var(--bg-surface)',
                          borderColor: reached
                            ? 'var(--accent-primary)'
                            : 'color-mix(in srgb, var(--text-secondary) 28%, transparent)',
                          color: reached ? 'var(--on-accent)' : 'var(--text-secondary)',
                          boxShadow: isCurrent ? '0 0 0 4px var(--accent-tint)' : undefined
                        }}
                      >
                        <StepIcon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span
                        className="mt-1.5 text-[0.75rem] font-semibold leading-tight transition-colors duration-300"
                        style={{ color: reached ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                      >
                        {step.label}
                      </span>
                      <span
                        className="min-h-[1rem] tabular-nums text-[0.6875rem] leading-tight"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {reached && stepTime ? stepTime : ''}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        ) : null}
      </section>

      {/* Optional Telegram Ready-for-Pickup DM Permission */}
      {showTelegramAlertPrompt ? (
        <div
          className="no-print surface-card flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <Bell
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--accent-primary)' }}
              aria-hidden="true"
            />
            <div>
              <div className="text-[0.9375rem] font-semibold">
                Get a Telegram alert when your drink is ready
              </div>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Allow our bot to message you when order {order.orderNumber} hits the counter.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={enablingAlerts}
            onClick={() => void handleEnableTelegramAlerts()}
          >
            Enable Pickup Alerts
          </Button>
        </div>
      ) : null}

      {/* Redesigned Pickup Location Card */}
      {store || branchTitle ? (
        <section className="no-print surface-card rounded-[28px] p-4 sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                <MapPin className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-[0.9375rem] font-bold">{branchTitle}</div>
                {branchAddress ? (
                  <p className="text-[0.8125rem] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {branchAddress}
                  </p>
                ) : null}
                {branchHours ? (
                  <div
                    className="inline-flex items-center gap-1 text-[0.75rem] font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{branchHours}</span>
                  </div>
                ) : null}
                {branchInstructions ? (
                  <p className="text-[0.75rem] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {branchInstructions}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
              {osmUrl ? (
                <a
                  href={osmUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90 sm:flex-none"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Directions</span>
                  <ExternalLink className="h-3 w-3 opacity-75" aria-hidden="true" />
                </a>
              ) : null}
              <Link
                to="/map"
                className="inline-flex min-h-[36px] flex-1 items-center justify-center rounded-full px-3.5 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90 sm:flex-none"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                View Map
              </Link>
            </div>
          </div>
        </section>
      ) : null}

      {/* Thermal Receipt & Printing Animation */}
      <ReceiptPrinter
        order={order}
        store={store}
        autoAnimate={justPlaced || order.status === 'paid'}
      />
    </div>
  );
}
