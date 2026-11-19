import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Bell, Check, MapPin } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { OrderStatus } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ReceiptPrinter } from '../../design-system/ReceiptPrinter.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api } from '../../lib/apiClient.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';

const PICKUP_STEPS: Array<{ key: OrderStatus; label: string }> = [
  { key: 'paid', label: 'Confirmed' },
  { key: 'preparing', label: 'Preparing' },
  { key: 'ready_for_pickup', label: 'Ready' },
  { key: 'completed', label: 'Picked Up' }
];

export function OrderDetailPage() {
  const { orderId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { adapter, isTelegram } = usePlatform();
  const { customer, markWriteAccessGranted } = useCustomerAuth();
  const { showToast } = useToast();
  const [enablingAlerts, setEnablingAlerts] = useState(false);

  const justPlaced = searchParams.get('placed') === '1';

  usePlatformBackButton(true, () => navigate('/orders'));

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: async () => (await api.store.get()).store
  });

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: async () => (await api.orders.get(orderId)).order,
    enabled: Boolean(orderId && customer)
  });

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
  const currentStepIdx = PICKUP_STEPS.findIndex((s) => s.key === order.status);
  const showTelegramAlertPrompt =
    isTelegram &&
    customer &&
    !customer.allowsWriteToPm &&
    (order.status === 'paid' || order.status === 'preparing');

  return (
    <div className="mx-auto max-w-2xl space-y-6">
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

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.75rem] font-semibold tracking-tight">
            Order <span className="font-mono-ticket">{order.orderNumber}</span>
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Pickup for {order.pickupName}
          </p>
        </div>
        <OrderStatusBadge status={order.status} />
      </div>

      {/* Pickup Progress Timeline */}
      {order.status === 'canceled' ? (
        <div className="no-print">
          <ErrorBanner
            title="Order Canceled"
            message={order.cancelReason ?? 'This order was canceled.'}
          />
        </div>
      ) : order.status === 'pending_payment' ? (
        <div className="no-print surface-card space-y-3 rounded-2xl p-4">
          <div className="font-semibold">Awaiting Stripe Sandbox Payment</div>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Complete simulated checkout so our baristas receive your cup ticket.
          </p>
          <Button onClick={() => navigate(`/checkout?orderId=${order.id}`)}>
            Complete Simulated Payment
          </Button>
        </div>
      ) : (
        <section
          className="no-print surface-card rounded-2xl p-4"
          aria-label="Pickup status progress"
        >
          <ol className="grid grid-cols-4 gap-2">
            {PICKUP_STEPS.map((step, idx) => {
              const reached = currentStepIdx >= idx;
              return (
                <li key={step.key} className="flex flex-col items-center text-center gap-1.5">
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-full border text-[0.8125rem] font-semibold"
                    style={{
                      backgroundColor: reached ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                      borderColor: reached ? 'var(--accent-primary)' : 'var(--border-subtle)',
                      color: reached ? 'var(--on-accent)' : 'var(--text-secondary)'
                    }}
                  >
                    {reached ? <Check className="h-4 w-4" aria-hidden="true" /> : idx + 1}
                  </span>
                  <span
                    className="text-[0.75rem] font-medium"
                    style={{ color: reached ? 'var(--text-primary)' : 'var(--text-secondary)' }}
                  >
                    {step.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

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

      {/* Pickup Counter Info */}
      {store ? (
        <section className="no-print surface-card rounded-2xl p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <MapPin
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--accent-primary)' }}
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold">{store.pickupAddress}</div>
                <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  {store.pickupInstructions}
                </p>
              </div>
            </div>
            <Link
              to="/map"
              className="shrink-0 rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              View Map
            </Link>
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
