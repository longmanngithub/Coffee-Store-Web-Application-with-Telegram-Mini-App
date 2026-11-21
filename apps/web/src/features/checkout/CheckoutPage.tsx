import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Loader2, MapPin, Phone } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  estimateOrderPrepMinutes,
  formatEtaMinutesRange,
  formatUsdCents,
  type OrderDto,
  type PaymentIntentResponseDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { CupTicket } from '../../design-system/CupTicket.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { SandboxNotice } from '../../design-system/SandboxNotice.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { getStripeAppearance, getStripePromise } from '../../lib/stripe.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { PickupLocationPickerModal } from '../map/PickupLocationPickerModal.js';

function StripePaymentForm({
  order,
  onSuccessSubmitted,
  onCancelUnpaid,
  onRequestFreshIntent,
  retryingIntent
}: {
  order: OrderDto;
  onSuccessSubmitted: () => void;
  onCancelUnpaid: () => void;
  onRequestFreshIntent: () => void;
  retryingIntent: boolean;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const { adapter } = usePlatform();
  const [submitting, setSubmitting] = useState(false);
  const [elementReady, setElementReady] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const paymentElementOptions = useMemo(
    () => ({
      layout: {
        type: 'accordion' as const,
        defaultCollapsed: false,
        radios: true,
        spacedAccordionItems: true
      }
    }),
    []
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;

    setSubmitting(true);
    setPaymentError(null);

    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: 'if_required'
      });

      if (result.error) {
        adapter.triggerHaptic('error');
        setPaymentError(result.error.message ?? 'Simulated payment was declined. Please try again.');
      } else if (
        result.paymentIntent?.status === 'succeeded' ||
        result.paymentIntent?.status === 'processing'
      ) {
        adapter.triggerHaptic('success');
        onSuccessSubmitted();
      } else {
        setPaymentError('Payment requires additional confirmation or was canceled.');
      }
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to confirm simulated payment.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {paymentError ? (
        <ErrorBanner
          title="Simulated payment did not complete"
          message={paymentError}
          action={
            <Button
              size="sm"
              variant="secondary"
              loading={retryingIntent}
              onClick={onRequestFreshIntent}
            >
              Retry with New Payment Session
            </Button>
          }
        />
      ) : null}

      <div
        className="surface-card relative z-10 isolate rounded-3xl p-4 sm:p-5"
      >
        {!elementReady ? (
          <div
            className="mb-3 flex items-center gap-2 text-[0.875rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading payment methods…</span>
          </div>
        ) : null}
        <PaymentElement
          options={paymentElementOptions}
          onReady={() => setElementReady(true)}
          onLoadError={(e) =>
            setPaymentError(
              e.error?.message ?? 'Unable to load Stripe payment options. Please retry.'
            )
          }
        />
      </div>

      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Button
          type="submit"
          className="flex-1 rounded-full"
          disabled={!stripe || !elements || !elementReady}
          loading={submitting}
          loadingLabel="Processing Sandbox Payment…"
        >
          Pay {formatUsdCents(order.totalCents)} (Sandbox)
        </Button>
        <Button type="button" variant="secondary" className="rounded-full" onClick={onCancelUnpaid}>
          Cancel Unpaid Order
        </Button>
      </div>
    </form>
  );
}

const PHONE_REGEX = /^[+\d][\d\s()-]{5,31}$/;

export function CheckoutPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { adapter, isTelegram, colorScheme } = usePlatform();
  const { customer, isLoading: authLoading, refreshCustomer } = useCustomerAuth();
  const { selectedLocation } = usePickupLocation();
  const { showToast } = useToast();
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  usePlatformBackButton(true, () => navigate('/cart'));

  const existingOrderId = searchParams.get('orderId');

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    select: (data) => data.store
  });

  const cartQuery = useQuery({
    queryKey: ['cart'],
    queryFn: async () => (await api.cart.get()).cart,
    enabled: Boolean(customer) && !existingOrderId
  });

  const existingOrderQuery = useQuery({
    queryKey: ['order', existingOrderId],
    queryFn: async () => (await api.orders.get(existingOrderId!)).order,
    enabled: Boolean(customer && existingOrderId)
  });

  const [pickupName, setPickupName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [importingPhone, setImportingPhone] = useState(false);
  const [activeOrder, setActiveOrder] = useState<OrderDto | null>(null);
  const [paymentSession, setPaymentSession] = useState<PaymentIntentResponseDto | null>(null);
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);
  const [webhookSlow, setWebhookSlow] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  useEffect(() => {
    if (customer?.displayName && !pickupName) {
      setPickupName(customer.displayName);
    }
  }, [customer?.displayName, pickupName]);

  useEffect(() => {
    if (customer?.phone && !contactPhone) {
      setContactPhone(customer.phone);
    }
  }, [customer?.phone, contactPhone]);

  useEffect(() => {
    if (existingOrderQuery.data) {
      setActiveOrder(existingOrderQuery.data);
      if (existingOrderQuery.data.status === 'paid') {
        navigate(`/orders/${existingOrderQuery.data.id}`, { replace: true });
      }
    }
  }, [existingOrderQuery.data, navigate]);

  const { validation: stripeKeyStatus, stripePromise } = useMemo(() => getStripePromise(), []);

  const elementsOptions = useMemo(() => {
    if (!paymentSession?.clientSecret) return null;
    return {
      clientSecret: paymentSession.clientSecret,
      appearance: getStripeAppearance(colorScheme)
    };
  }, [paymentSession?.clientSecret, colorScheme]);

  const createPaymentIntentMutation = useMutation({
    mutationFn: (orderId: string) => api.orders.createPaymentIntent(orderId),
    onSuccess: (piRes) => {
      setPaymentSession(piRes);
      setCheckoutError(null);
    },
    onError: (err) => {
      setCheckoutError(
        err instanceof ApiClientError ? err.message : 'Unable to start simulated checkout.'
      );
    }
  });

  const createOrderMutation = useMutation({
    mutationFn: () =>
      api.orders.create({
        pickupName: pickupName.trim(),
        contactPhone: contactPhone.trim(),
        ...(selectedLocation ? { pickupLocationId: selectedLocation.id } : {})
      }),
    onSuccess: (res) => {
      setActiveOrder(res.order);
      setSearchParams({ orderId: res.order.id }, { replace: true });
      setCheckoutError(null);
      void refreshCustomer();
    },
    onError: (err) => {
      setCheckoutError(
        err instanceof ApiClientError ? err.message : 'Unable to create pickup order.'
      );
    }
  });

  async function handleShareTelegramPhone() {
    setImportingPhone(true);
    try {
      const res = await adapter.requestContact();
      if (res.phoneNumber) {
        setContactPhone(res.phoneNumber);
        adapter.triggerHaptic('success');
        showToast('Phone number imported from Telegram');
      } else if (res.shared) {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        const me = await api.auth.me().catch(() => null);
        if (me?.customer.phone) {
          setContactPhone(me.customer.phone);
          adapter.triggerHaptic('success');
          showToast('Phone number synced from Telegram');
        }
      } else {
        showToast('Contact sharing was canceled', 'error');
      }
    } finally {
      setImportingPhone(false);
    }
  }

  const trimmedPhone = contactPhone.trim();
  const isPhoneValid = PHONE_REGEX.test(trimmedPhone);
  const showPhoneHintError = trimmedPhone.length > 0 && !isPhoneValid;

  const cancelOrderMutation = useMutation({
    mutationFn: (orderId: string) => api.orders.cancelUnpaid(orderId),
    onSuccess: () => {
      setConfirmCancelOpen(false);
      showToast('Unpaid order canceled');
      void qc.invalidateQueries({ queryKey: ['orders'] });
      navigate('/cart');
    },
    onError: (err) => {
      setCheckoutError(
        err instanceof ApiClientError ? err.message : 'Unable to cancel order.'
      );
    }
  });

  // Automatically request PaymentIntent when entering/resuming a pending_payment order.
  useEffect(() => {
    if (
      activeOrder &&
      activeOrder.status === 'pending_payment' &&
      !paymentSession &&
      !createPaymentIntentMutation.isPending &&
      !createPaymentIntentMutation.isError &&
      stripeKeyStatus.status === 'ready'
    ) {
      createPaymentIntentMutation.mutate(activeOrder.id);
    }
  }, [activeOrder, paymentSession, createPaymentIntentMutation, stripeKeyStatus.status]);

  // Poll order status until verified Stripe webhook marks order as 'paid'.
  useEffect(() => {
    if (!awaitingWebhook || !activeOrder) return;

    let cancelled = false;
    const slowTimer = window.setTimeout(() => {
      if (!cancelled) setWebhookSlow(true);
    }, 10_000);

    const poll = async () => {
      try {
        const res = await api.orders.get(activeOrder.id);
        if (cancelled) return;
        if (res.order.status === 'paid') {
          await qc.invalidateQueries({ queryKey: ['cart'] });
          await qc.invalidateQueries({ queryKey: ['orders'] });
          qc.setQueryData(['order', activeOrder.id], res.order);
          navigate(`/orders/${activeOrder.id}?placed=1`, { replace: true });
        }
      } catch {
        // Keep polling gracefully on transient network hiccup.
      }
    };

    void poll();
    const interval = window.setInterval(() => void poll(), 1500);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.clearTimeout(slowTimer);
    };
  }, [awaitingWebhook, activeOrder, navigate, qc]);

  if (authLoading) {
    return (
      <div
        className="h-64 animate-pulse rounded-2xl"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  if (!customer && !isTelegram) {
    return (
      <EmptyState
        title="Sign in to check out"
        message="Please sign in to place your coffee pickup order."
        action={
          <Button onClick={() => navigate('/auth?redirect=/checkout')}>Sign In</Button>
        }
      />
    );
  }

  if (awaitingWebhook && activeOrder) {
    return (
      <div className="surface-card mx-auto max-w-lg space-y-4 rounded-2xl p-6 text-center">
        <Loader2
          className="mx-auto h-8 w-8 animate-spin"
          style={{ color: 'var(--accent-primary)' }}
          aria-hidden="true"
        />
        <h1 className="font-display text-[1.375rem] font-semibold">
          Confirming Sandbox Payment…
        </h1>
        <p className="text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
          Waiting for Stripe webhook verification for order{' '}
          <span className="font-mono-ticket font-semibold">{activeOrder.orderNumber}</span>.
        </p>
        {webhookSlow ? (
          <div className="space-y-3 pt-2">
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Webhook delivery is taking slightly longer than usual (in local dev, confirm{' '}
              <code>stripe listen --forward-to localhost:3001/api/webhooks/stripe</code> is running).
            </p>
            <Button
              variant="secondary"
              onClick={() => navigate(`/orders/${activeOrder.id}`)}
            >
              View Order Status
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const store = storeQuery.data;
  const cart = cartQuery.data;

  if (!activeOrder && !existingOrderId && cart && cart.items.length === 0) {
    return (
      <EmptyState
        title="Nothing to check out yet"
        message="Add a coffee to your cart before starting checkout."
        action={<Button onClick={() => navigate('/')}>Browse Menu</Button>}
      />
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {!isTelegram ? (
        <Link
          to="/cart"
          className="inline-flex min-h-[36px] items-center gap-1.5 text-[0.9375rem] font-medium hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Cart</span>
        </Link>
      ) : null}

      <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
        {activeOrder ? `Pay Order ${activeOrder.orderNumber}` : 'Pickup Checkout'}
      </h1>

      <SandboxNotice />

      {checkoutError ? <ErrorBanner message={checkoutError} /> : null}

      {/* Pickup Counter Summary */}
      {store || selectedLocation ? (
        <section className="surface-card rounded-2xl p-4 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <MapPin
                className="mt-0.5 h-4 w-4 shrink-0"
                style={{ color: 'var(--accent-primary)' }}
                aria-hidden="true"
              />
              <div>
                <div className="font-semibold">
                  {activeOrder
                    ? (activeOrder.pickupLocationName ?? store?.storeName ?? 'Kampot Coffee')
                    : (selectedLocation?.name ?? store?.pickupAddress)}
                </div>
                <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  {activeOrder
                    ? (activeOrder.pickupLocationAddress ?? store?.pickupAddress)
                    : (selectedLocation?.address ?? store?.pickupInstructions)}
                </p>
                {!activeOrder && selectedLocation ? (
                  <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {selectedLocation.pickupInstructions}
                  </p>
                ) : null}
                {!activeOrder && cart ? (
                  <p
                    className="tabular-nums mt-1 text-[0.75rem] font-semibold"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Est. pickup time: ~{formatEtaMinutesRange(estimateOrderPrepMinutes(cart.totalItemsCount))}
                  </p>
                ) : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!activeOrder ? (
                <button
                  type="button"
                  onClick={() => setLocationPickerOpen(true)}
                  className="rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  Change
                </button>
              ) : null}
              <Link
                to="/map"
                className="rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90"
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

      {/* Step 1: Review Cart & Confirm Pickup Name + Contact Phone */}
      {!activeOrder && cart ? (
        <div className="space-y-5">
          <div className="surface-card rounded-2xl p-4 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="pickup-name" className="block text-[0.9375rem] font-semibold">
                Name for Pickup Counter
              </label>
              <input
                id="pickup-name"
                type="text"
                maxLength={80}
                required
                autoComplete="name"
                value={pickupName}
                onChange={(e) => setPickupName(e.target.value)}
                placeholder="Your name"
                className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="space-y-1.5 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="contact-phone" className="block text-[0.9375rem] font-semibold">
                  Contact Phone Number
                </label>
                {isTelegram ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={importingPhone}
                    loadingLabel="Sharing…"
                    onClick={() => void handleShareTelegramPhone()}
                  >
                    <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Use Telegram Phone</span>
                  </Button>
                ) : null}
              </div>
              <input
                id="contact-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                maxLength={32}
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+855 12 345 678"
                aria-invalid={showPhoneHintError || undefined}
                className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: showPhoneHintError ? 'var(--signal-danger)' : 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
              <p
                className="text-[0.8125rem]"
                style={{ color: showPhoneHintError ? 'var(--signal-danger)' : 'var(--text-secondary)' }}
              >
                {showPhoneHintError
                  ? 'Enter at least 6 digits (e.g. +855 12 345 678).'
                  : 'Required so your barista can call you if an item is unavailable.'}
              </p>
            </div>
          </div>

          <CupTicket
            subtitle="Order Summary"
            totalCents={cart.subtotalCents}
            lines={cart.items.map((item) => ({
              id: item.id,
              name: item.productName,
              quantity: item.quantity,
              unitTotalCents: item.unitTotalCents,
              lineTotalCents: item.lineTotalCents,
              modifiers: item.options.map((o) =>
                o.groupCode === 'addon' ? `+${o.label}` : o.label
              ),
              specialInstructions: item.specialInstructions
            }))}
          />

          <Button
            className="w-full"
            disabled={
              !pickupName.trim() ||
              !isPhoneValid ||
              !store?.isOpen ||
              (selectedLocation ? !selectedLocation.isOpen : false)
            }
            loading={createOrderMutation.isPending}
            loadingLabel="Preparing Sandbox Checkout…"
            onClick={() => createOrderMutation.mutate()}
          >
            Continue to Simulated Payment · {formatUsdCents(cart.subtotalCents)}
          </Button>

          <p
            className="text-center text-[0.75rem] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            By placing an order, you agree to our{' '}
            <Link to="/legal/terms" className="font-semibold underline underline-offset-4">
              Terms &amp; Conditions
            </Link>
            ,{' '}
            <Link to="/legal/privacy" className="font-semibold underline underline-offset-4">
              Privacy Policy
            </Link>
            , and{' '}
            <Link to="/legal/compliance" className="font-semibold underline underline-offset-4">
              Allergen Notice
            </Link>
            .
          </p>
        </div>
      ) : null}

      {/* Step 2: Stripe Sandbox Payment Element */}
      {activeOrder ? (
        <div className="space-y-5">
          <CupTicket
            orderNumber={activeOrder.orderNumber}
            subtitle={`Pickup for ${activeOrder.pickupName}`}
            totalCents={activeOrder.totalCents}
            lines={activeOrder.items.map((item) => ({
              id: item.id,
              name: item.productName,
              quantity: item.quantity,
              unitTotalCents: item.unitTotalCents,
              lineTotalCents: item.lineTotalCents,
              modifiers: item.options.map((o) => o.optionLabel),
              specialInstructions: item.specialInstructions
            }))}
          />

          {stripeKeyStatus.status === 'blocked_live_key' ? (
            <ErrorBanner
              title="Live Stripe Key Blocked"
              message="VITE_STRIPE_PUBLISHABLE_KEY starts with pk_live_. Only Stripe Sandbox pk_test_ keys are permitted."
            />
          ) : stripeKeyStatus.status === 'placeholder' ? (
            <ErrorBanner
              title="Stripe Sandbox Key Required"
              message="Set a real Stripe Sandbox publishable key (pk_test_...), secret key (sk_test_...), and webhook secret (whsec_...) in .env to render the interactive Stripe Payment Element."
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setConfirmCancelOpen(true)}
                >
                  Cancel Unpaid Order
                </Button>
              }
            />
          ) : paymentSession && stripePromise && elementsOptions ? (
            <Elements
              key={paymentSession.clientSecret}
              stripe={stripePromise}
              options={elementsOptions}
            >
              <StripePaymentForm
                order={activeOrder}
                onSuccessSubmitted={() => setAwaitingWebhook(true)}
                onCancelUnpaid={() => setConfirmCancelOpen(true)}
                onRequestFreshIntent={() => createPaymentIntentMutation.mutate(activeOrder.id)}
                retryingIntent={createPaymentIntentMutation.isPending}
              />
            </Elements>
          ) : (
            <div className="surface-card flex items-center gap-3 rounded-2xl p-4 text-[0.9375rem]">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Initializing Stripe Sandbox Payment Element…</span>
            </div>
          )}
        </div>
      ) : null}

      {/* Confirm Cancel Unpaid Order Modal */}
      <ModalDialog
        open={confirmCancelOpen && Boolean(activeOrder)}
        onOpenChange={setConfirmCancelOpen}
        title={activeOrder ? `Cancel Order ${activeOrder.orderNumber}?` : 'Cancel Unpaid Order'}
        description="This cancels the unpaid checkout session and returns you to your bag."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setConfirmCancelOpen(false)}>
            Keep Order
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={cancelOrderMutation.isPending}
            loadingLabel="Canceling…"
            onClick={() => {
              if (activeOrder) cancelOrderMutation.mutate(activeOrder.id);
            }}
          >
            Confirm Cancel
          </Button>
        </div>
      </ModalDialog>
      <PickupLocationPickerModal
        open={locationPickerOpen}
        onOpenChange={setLocationPickerOpen}
      />
    </div>
  );
}
