import * as maplibregl from 'maplibre-gl';
import type { StripeCheckoutElementsSdkOptions } from '@stripe/stripe-js';
import {
  CheckoutElementsProvider,
  PaymentElement,
  useCheckoutElements
} from '@stripe/react-stripe-js/checkout';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Banknote,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  MapPin,
  Phone,
  QrCode,
  RefreshCw,
  ShieldAlert,
  Tag,
  Ticket
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  convertUsdCentsToKhrRiel,
  estimateOrderPrepMinutes,
  formatEtaMinutesRange,
  formatMoney,
  formatUsdCents,
  type CutluyPaymentResponseDto,
  type DeliveryQuoteDto,
  type FulfillmentMode,
  type OrderDto,
  type PaymentIntentResponseDto,
  type StripeCheckoutSessionResponseDto,
  type SupportedCurrency
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { CupTicket } from '../../design-system/CupTicket.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { CheckoutPageSkeleton } from '../../design-system/PageSkeletons.js';
import { SandboxNotice } from '../../design-system/SandboxNotice.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';
import { encodeQrMatrix } from '../../lib/qrcode.js';
import { getStripeAppearance, getStripePromise } from '../../lib/stripe.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { ensureMapLibreWorker, OPENFREEMAP_STYLE_URL } from '../map/openFreeMap.js';
import { PickupLocationPickerModal } from '../map/PickupLocationPickerModal.js';
import {
  DeliveryAddressPickerModal,
  type SelectedDeliveryAddressDraft
} from '../delivery/DeliveryAddressPickerModal.js';

function DeliveryLocationMiniMap({
  lat,
  lng,
  label
}: {
  lat: number;
  lng: number;
  label?: string;
}) {
  const [mapContainer, setMapContainer] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mapContainer) return;
    let map: maplibregl.Map | null = null;
    try {
      ensureMapLibreWorker();
      map = new maplibregl.Map({
        container: mapContainer,
        style: OPENFREEMAP_STYLE_URL,
        center: [lng, lat],
        zoom: 15.2,
        interactive: false,
        attributionControl: false
      });
      map.on('load', () => {
        map?.resize();
      });
      const pinEl = document.createElement('div');
      pinEl.style.width = '24px';
      pinEl.style.height = '24px';
      pinEl.style.borderRadius = '9999px';
      pinEl.style.backgroundColor = '#D96B1B';
      pinEl.style.border = '3px solid #FFFFFF';
      pinEl.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.32)';
      new maplibregl.Marker({ element: pinEl }).setLngLat([lng, lat]).addTo(map);
    } catch {
      return;
    }

    return () => {
      map?.remove();
    };
  }, [mapContainer, lat, lng]);

  return (
    <div
      className="relative overflow-hidden rounded-xl border"
      style={{
        borderColor: 'var(--border-subtle)',
        backgroundColor: 'var(--bg-subtle)'
      }}
    >
      <div
        ref={setMapContainer}
        className="h-36 w-full"
        aria-label={label ? `Map pin for ${label}` : 'Delivery location map preview'}
      />
      <div
        className="pointer-events-none absolute bottom-2 right-2 rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold backdrop-blur-md"
        style={{
          backgroundColor: 'rgba(17, 24, 39, 0.72)',
          color: '#FFFFFF'
        }}
      >
        {lat.toFixed(5)}, {lng.toFixed(5)}
      </div>
    </div>
  );
}

function StripePaymentForm({
  order,
  customerEmail,
  onSuccessSubmitted,
  onCancelUnpaid,
  onRequestFreshIntent,
  retryingIntent
}: {
  order: OrderDto;
  customerEmail: string | null;
  onSuccessSubmitted: () => void;
  onCancelUnpaid: () => void;
  onRequestFreshIntent: () => void;
  retryingIntent: boolean;
}) {
  const checkoutState = useCheckoutElements();
  const { adapter } = usePlatform();
  const [submitting, setSubmitting] = useState(false);
  const [elementReady, setElementReady] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const paymentElementOptions = useMemo(
    () => ({
      layout: {
        type: 'accordion' as const,
        defaultCollapsed: false,
        radios: 'always' as const,
        spacedAccordionItems: true
      }
    }),
    []
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (checkoutState.type !== 'success') return;

    setSubmitting(true);
    setPaymentError(null);

    const sessionEmail = checkoutState.checkout.email?.trim();
    const trimmedCustomerEmail = customerEmail?.trim();
    const resolvedEmail =
      sessionEmail ||
      (trimmedCustomerEmail && trimmedCustomerEmail.includes('@')
        ? trimmedCustomerEmail
        : `guest+${order.id.slice(0, 8)}@kampotcoffee.com`);

    try {
      const result = await checkoutState.checkout.confirm({
        redirect: 'if_required',
        ...(!sessionEmail ? { email: resolvedEmail } : {})
      });

      if (result.type === 'error') {
        adapter.triggerHaptic('error');
        setPaymentError(result.error.message ?? 'Simulated payment was declined. Please try again.');
      } else {
        adapter.triggerHaptic('success');
        onSuccessSubmitted();
      }
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to confirm simulated payment.');
    } finally {
      setSubmitting(false);
    }
  }

  const effectiveError =
    paymentError ?? (checkoutState.type === 'error' ? checkoutState.error.message : null);
  const canPay = checkoutState.type === 'success' && elementReady;

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      {effectiveError ? (
        <ErrorBanner
          title="Simulated payment did not complete"
          message={effectiveError}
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

      <div className="surface-card relative z-10 isolate rounded-3xl p-4 sm:p-5">
        {checkoutState.type === 'loading' || !elementReady ? (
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
          disabled={!canPay}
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

function KhqrCodeGraphic({ qrString }: { qrString: string }) {
  const matrix = useMemo(() => {
    try {
      return encodeQrMatrix(qrString);
    } catch {
      return null;
    }
  }, [qrString]);

  if (!matrix) {
    return (
      <div
        className="flex h-56 w-56 items-center justify-center rounded-2xl border p-4 text-center text-[0.8125rem]"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)'
        }}
      >
        Unable to render QR graphic. Use the CutLuy checkout button below.
      </div>
    );
  }

  const quiet = 4;
  const viewSize = matrix.length + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r]!;
    for (let c = 0; c < row.length; c++) {
      if (row[c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return (
    <div className="inline-flex flex-col items-center rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
      <div className="mb-2 flex w-full items-center justify-between border-b border-[#F3F4F6] pb-2">
        <span className="rounded-md bg-[#E1232E] px-2 py-0.5 text-[0.6875rem] font-extrabold tracking-wider text-white">
          KHQR
        </span>
        <span className="text-[0.6875rem] font-semibold text-[#4B5563]">
          Bakong · USD
        </span>
      </div>
      <svg
        viewBox={`0 0 ${viewSize} ${viewSize}`}
        className="h-52 w-52 sm:h-56 sm:w-56"
        shapeRendering="crispEdges"
        role="img"
        aria-label="CutLuy Bakong KHQR payment QR code"
      >
        <rect width={viewSize} height={viewSize} fill="#FFFFFF" />
        <path d={paths.join('')} fill="#111827" />
      </svg>
    </div>
  );
}

export function CheckoutPage() {
  const navigate = useNavigate();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const { adapter, isTelegram, colorScheme } = usePlatform();
  const { customer, isLoading: authLoading, continueAsGuest } = useCustomerAuth();
  const { selectedLocation } = usePickupLocation();
  const branchId = selectedLocation?.id;
  useInventoryLiveSync(true, branchId);
  const { t, locale } = useI18n();
  const { showToast } = useToast();
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [fulfillmentMode, setFulfillmentMode] = useState<FulfillmentMode>('pickup');
  const [deliveryAddressModalOpen, setDeliveryAddressModalOpen] = useState(false);
  const [selectedDeliveryDraft, setSelectedDeliveryDraft] =
    useState<SelectedDeliveryAddressDraft | null>(null);
  const [selectedPassId, setSelectedPassId] = useState<string>('');
  const [passDrinksToRedeem, setPassDrinksToRedeem] = useState<number>(1);
  const [redeemPointsInput, setRedeemPointsInput] = useState<number>(0);

  usePlatformBackButton(true, () => navigate(toTenant('/cart')));

  const existingOrderId = searchParams.get('orderId');

  const storeQuery = useQuery({
    queryKey: ['store', merchantSlug ?? 'kampot-coffee'],
    queryFn: () => api.store.get(),
    select: (data) => data.store
  });

  const providersQuery = useQuery({
    queryKey: ['payment-providers'],
    queryFn: () => api.payments.providers(),
    staleTime: 60_000
  });

  const cartQuery = useQuery({
    queryKey: ['cart', merchantSlug ?? 'kampot-coffee', branchId ?? null],
    queryFn: async () => (await api.cart.get(branchId ? { branchId } : undefined)).cart,
    enabled: Boolean(customer) && !existingOrderId
  });

  const [pickupName, setPickupName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [tipCents, setTipCents] = useState<number>(0);
  const [adjustmentCode, setAdjustmentCode] = useState('');
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState('');
  const [promoCodeError, setPromoCodeError] = useState<string | null>(null);
  const [resolvedDeliveryBranchId, setResolvedDeliveryBranchId] = useState<string | null>(null);
  const [checkoutCurrency, setCheckoutCurrency] = useState<SupportedCurrency>('USD');
  const [guestStarting, setGuestStarting] = useState(false);
  const [importingPhone, setImportingPhone] = useState(false);
  const [activeOrder, setActiveOrder] = useState<OrderDto | null>(null);
  const [selectedMethod, setSelectedMethod] = useState<'cutluy' | 'stripe' | 'cod' | null>(null);
  const [paymentSession, setPaymentSession] = useState<
    PaymentIntentResponseDto | StripeCheckoutSessionResponseDto | null
  >(null);
  const [cutluySession, setCutluySession] = useState<CutluyPaymentResponseDto | null>(null);
  const [cutluyError, setCutluyError] = useState<{ code: string; message: string } | null>(null);
  const [awaitingWebhook, setAwaitingWebhook] = useState(false);
  const [webhookSlow, setWebhookSlow] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutErrorCode, setCheckoutErrorCode] = useState<string | null>(null);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const trimmedAdjustmentCode = adjustmentCode.trim();
  const effectiveBranchId =
    fulfillmentMode === 'delivery' && resolvedDeliveryBranchId
      ? resolvedDeliveryBranchId
      : branchId;
  const cartBreakdownQuery = useQuery({
    queryKey: [
      'cart',
      merchantSlug ?? 'kampot-coffee',
      effectiveBranchId ?? null,
      tipCents,
      trimmedAdjustmentCode,
      appliedPromoCode,
      checkoutCurrency
    ],
    queryFn: async () =>
      (
        await api.cart.get({
          ...(effectiveBranchId ? { branchId: effectiveBranchId } : {}),
          ...(tipCents > 0 ? { tipCents } : {}),
          ...(trimmedAdjustmentCode ? { adjustmentCode: trimmedAdjustmentCode } : {}),
          ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
          checkoutCurrency
        })
      ).cart,
    enabled: Boolean(customer) && !existingOrderId
  });
  const resolvedCart = cartBreakdownQuery.data ?? cartQuery.data;

  const loyaltySummaryQuery = useQuery({
    queryKey: ['loyalty-me', customer?.id ?? 'anon'],
    queryFn: async () => (typeof api.loyalty?.me === 'function' ? api.loyalty.me() : null),
    enabled: Boolean(customer) && !existingOrderId && typeof api.loyalty?.me === 'function'
  });

  const activePasses = (loyaltySummaryQuery.data?.passes ?? []).filter(
    (pass) => pass.status === 'active' && pass.availableDrinks > 0
  );

  const redemptionPreviewQuery = useQuery({
    queryKey: [
      'loyalty-redemption-preview',
      effectiveBranchId ?? null,
      selectedPassId || null,
      passDrinksToRedeem,
      redeemPointsInput,
      resolvedCart?.subtotalCents ?? 0,
      resolvedCart?.totalItemsCount ?? 0
    ],
    queryFn: async () => {
      if (typeof api.loyalty?.redemptionPreview !== 'function') return null;
      const res = await api.loyalty.redemptionPreview({
        ...(effectiveBranchId ? { branchId: effectiveBranchId } : {}),
        ...(selectedPassId ? { passId: selectedPassId, passDrinksToRedeem } : {}),
        ...(redeemPointsInput > 0 ? { redeemPoints: redeemPointsInput } : {})
      });
      return res.preview;
    },
    enabled:
      Boolean(customer) &&
      !existingOrderId &&
      Boolean(resolvedCart?.items.length) &&
      Boolean(selectedPassId || redeemPointsInput > 0) &&
      typeof api.loyalty?.redemptionPreview === 'function'
  });
  const loyaltyPreview = redemptionPreviewQuery.data ?? null;

  const codAllowedForOrder =
    activeOrder?.fulfillmentMode === 'delivery' && providersQuery.data?.cod !== false;
  const resolvedMethod: 'cutluy' | 'stripe' | 'cod' =
    selectedMethod && (selectedMethod !== 'cod' || codAllowedForOrder)
      ? selectedMethod
      : activeOrder?.isCod
        ? 'cod'
        : activeOrder?.latestPayment?.provider === 'cutluy'
          ? 'cutluy'
          : activeOrder?.latestPayment?.provider === 'stripe'
            ? 'stripe'
            : providersQuery.data?.cutluy
              ? 'cutluy'
              : 'stripe';

  const existingOrderQuery = useQuery({
    queryKey: ['order', existingOrderId],
    queryFn: async () => (await api.orders.get(existingOrderId!)).order,
    enabled: Boolean(customer && existingOrderId),
    refetchInterval:
      resolvedMethod === 'cutluy' &&
      activeOrder?.status === 'pending_payment' &&
      Boolean(cutluySession)
        ? 2500
        : false
  });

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
        void qc.invalidateQueries({ queryKey: ['cart'] });
        void qc.invalidateQueries({ queryKey: ['orders'] });
        navigate(toTenant(`/orders/${existingOrderQuery.data.id}?placed=1`), { replace: true });
      }
    }
  }, [existingOrderQuery.data, navigate, qc]);

  const { validation: stripeKeyStatus, stripePromise } = useMemo(() => getStripePromise(), []);

  const checkoutOptions = useMemo<StripeCheckoutElementsSdkOptions | null>(() => {
    if (!paymentSession?.clientSecret) return null;
    return {
      clientSecret: paymentSession.clientSecret,
      elementsOptions: {
        appearance: getStripeAppearance(colorScheme)
      }
    };
  }, [paymentSession?.clientSecret, colorScheme]);

  const createPaymentIntentMutation = useMutation({
    mutationFn: async (orderId: string) => {
      if (typeof api.orders.createStripeCheckoutSession === 'function') {
        return api.orders.createStripeCheckoutSession(orderId);
      }
      return api.orders.createPaymentIntent(orderId);
    },
    onSuccess: (sessionRes) => {
      setPaymentSession(sessionRes);
      setCheckoutError(null);
    },
    onError: (err) => {
      setCheckoutError(
        err instanceof ApiClientError ? err.message : 'Unable to start simulated checkout.'
      );
    }
  });

  const createCutluyPaymentMutation = useMutation({
    mutationFn: (orderId: string) => api.orders.createCutluyPayment(orderId),
    onSuccess: (res) => {
      setCutluySession(res);
      setCutluyError(null);
      setCheckoutError(null);
      if (existingOrderId) {
        void qc.invalidateQueries({ queryKey: ['order', existingOrderId] });
      }
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setCutluyError({ code: err.code, message: err.message });
      } else {
        setCutluyError({
          code: 'CUTLUY_UNAVAILABLE',
          message: 'Unable to initialize CutLuy KHQR payment.'
        });
      }
    }
  });

  const applyPromoMutation = useMutation({
    mutationFn: (code: string) =>
      api.cart.applyPromoCode({
        code,
        ...(effectiveBranchId ? { branchId: effectiveBranchId } : {}),
        ...(tipCents > 0 ? { tipCents } : {}),
        checkoutCurrency
      }),
    onSuccess: (res) => {
      setAppliedPromoCode(res.code);
      setPromoCodeInput(res.code);
      setPromoCodeError(null);
      qc.setQueryData(
        [
          'cart',
          merchantSlug ?? 'kampot-coffee',
          effectiveBranchId ?? null,
          tipCents,
          trimmedAdjustmentCode,
          res.code,
          checkoutCurrency
        ],
        res.cart
      );
      showToast(`Promo code ${res.code} applied`);
    },
    onError: (err) => {
      setAppliedPromoCode('');
      setPromoCodeError(err instanceof ApiClientError ? err.message : 'Invalid or expired promo code.');
    }
  });

  const confirmCodMutation = useMutation({
    mutationFn: (orderId: string) => api.payments.confirmCod({ orderId }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['cart'] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      qc.setQueryData(['order', res.order.id], res.order);
      showToast('Cash on Delivery confirmed — kitchen notified!');
      navigate(toTenant(`/orders/${res.order.id}?placed=1`), { replace: true });
    },
    onError: (err) => {
      setCheckoutError(err instanceof ApiClientError ? err.message : 'Unable to confirm Cash on Delivery.');
    }
  });

  const savedAddressesQuery = useQuery({
    queryKey: ['customer-addresses'],
    queryFn: async () => (await api.addresses.list()).addresses,
    enabled: Boolean(customer) && !existingOrderId
  });

  useEffect(() => {
    if (
      fulfillmentMode !== 'delivery' ||
      selectedDeliveryDraft ||
      !savedAddressesQuery.data?.length
    ) {
      return;
    }
    const def =
      savedAddressesQuery.data.find((a) => a.isDefault) ?? savedAddressesQuery.data[0]!;
    setSelectedDeliveryDraft({
      savedAddressId: def.id,
      label: def.label,
      recipientName: def.recipientName ?? '',
      contactPhone: def.contactPhone ?? '',
      addressLine: def.addressLine,
      landmark: def.landmark ?? '',
      deliveryInstructions: def.deliveryInstructions ?? '',
      latitude: def.latitude,
      longitude: def.longitude
    });
  }, [fulfillmentMode, selectedDeliveryDraft, savedAddressesQuery.data]);

  const deliveryQuoteQuery = useQuery({
    queryKey: [
      'delivery-quote',
      selectedDeliveryDraft?.savedAddressId ?? null,
      selectedDeliveryDraft?.latitude ?? null,
      selectedDeliveryDraft?.longitude ?? null,
      selectedDeliveryDraft?.addressLine ?? '',
      selectedLocation?.id ?? null,
      checkoutCurrency,
      tipCents,
      trimmedAdjustmentCode,
      selectedPassId,
      passDrinksToRedeem,
      redeemPointsInput,
      resolvedCart?.subtotalCents ?? 0
    ],
    queryFn: () =>
      api.delivery.quote({
        ...(selectedDeliveryDraft?.savedAddressId
          ? { addressId: selectedDeliveryDraft.savedAddressId }
          : {}),
        ...(selectedDeliveryDraft?.latitude !== undefined
          ? { latitude: selectedDeliveryDraft.latitude }
          : {}),
        ...(selectedDeliveryDraft?.longitude !== undefined
          ? { longitude: selectedDeliveryDraft.longitude }
          : {}),
        ...(selectedDeliveryDraft?.addressLine
          ? { addressLine: selectedDeliveryDraft.addressLine }
          : {}),
        ...(selectedLocation ? { preferredBranchId: selectedLocation.id } : {}),
        checkoutCurrency,
        ...(tipCents > 0 ? { tipCents } : {}),
        ...(trimmedAdjustmentCode ? { adjustmentCode: trimmedAdjustmentCode } : {}),
        ...(selectedPassId ? { passId: selectedPassId, passDrinksToRedeem } : {}),
        ...(redeemPointsInput > 0 ? { redeemPoints: redeemPointsInput } : {})
      }),
    enabled:
      Boolean(customer) &&
      !existingOrderId &&
      fulfillmentMode === 'delivery' &&
      Boolean(resolvedCart && resolvedCart.items.length > 0) &&
      Boolean(selectedDeliveryDraft)
  });

  useEffect(() => {
    if (fulfillmentMode !== 'delivery') {
      setResolvedDeliveryBranchId(null);
      return;
    }
    const nextBranch = deliveryQuoteQuery.data?.eligible ? deliveryQuoteQuery.data.branchId : null;
    setResolvedDeliveryBranchId((prev) => (prev === nextBranch ? prev : nextBranch));
  }, [fulfillmentMode, deliveryQuoteQuery.data?.eligible, deliveryQuoteQuery.data?.branchId]);

  const createOrderMutation = useMutation({
    mutationFn: () => {
      const deliveryQuote = deliveryQuoteQuery.data;
      const baseExpected =
        resolvedCart?.pricingBreakdown?.totalCents ?? resolvedCart?.subtotalCents ?? 0;
      const discountedBase = loyaltyPreview
        ? Math.max(0, baseExpected - loyaltyPreview.passCoveredCents - loyaltyPreview.loyaltyDiscountCents)
        : baseExpected;
      const deliveryFeeAddon =
        fulfillmentMode === 'delivery' && deliveryQuote?.eligible
          ? deliveryQuote.deliveryFeeCents
          : 0;
      const netExpected = discountedBase + deliveryFeeAddon;

      return api.orders.create({
        pickupName: pickupName.trim(),
        contactPhone: contactPhone.trim(),
        fulfillmentMode,
        ...(fulfillmentMode === 'pickup' && selectedLocation
          ? { pickupLocationId: selectedLocation.id }
          : {}),
        ...(fulfillmentMode === 'delivery' &&
        deliveryQuote?.eligible &&
        deliveryQuote.branchId &&
        deliveryQuote.quoteHash &&
        selectedDeliveryDraft?.latitude !== null &&
        selectedDeliveryDraft?.latitude !== undefined &&
        selectedDeliveryDraft?.longitude !== null &&
        selectedDeliveryDraft?.longitude !== undefined
          ? {
              ...(selectedDeliveryDraft.savedAddressId
                ? { savedAddressId: selectedDeliveryDraft.savedAddressId }
                : {}),
              deliveryAddress: {
                label: selectedDeliveryDraft.label || 'Delivery',
                recipientName: selectedDeliveryDraft.recipientName || pickupName.trim(),
                contactPhone: selectedDeliveryDraft.contactPhone || contactPhone.trim(),
                addressLine: selectedDeliveryDraft.addressLine,
                landmark: selectedDeliveryDraft.landmark || null,
                deliveryInstructions: selectedDeliveryDraft.deliveryInstructions || null,
                latitude: selectedDeliveryDraft.latitude,
                longitude: selectedDeliveryDraft.longitude
              },
              expectedQuote: {
                branchId: deliveryQuote.branchId,
                deliveryFeeCents: deliveryQuote.deliveryFeeCents,
                totalCents: deliveryQuote.totalCents,
                quoteHash: deliveryQuote.quoteHash
              }
            }
          : {}),
        checkoutCurrency,
        ...(tipCents > 0 ? { tipCents } : {}),
        ...(trimmedAdjustmentCode ? { adjustmentCode: trimmedAdjustmentCode } : {}),
        ...(appliedPromoCode ? { promoCode: appliedPromoCode } : {}),
        ...(selectedPassId ? { passId: selectedPassId, passDrinksToRedeem } : {}),
        ...(redeemPointsInput > 0 ? { redeemPoints: redeemPointsInput } : {}),
        ...(resolvedCart ? { expectedTotalCents: netExpected } : {})
      });
    },
    onSuccess: (res) => {
      setCheckoutError(null);
      setCheckoutErrorCode(null);
      invalidateInventoryAndAvailabilityQueries(qc);
      void qc.invalidateQueries({ queryKey: ['loyalty-me'] });
      broadcastInventoryAndAvailabilityChange('checkout_order_created');
      if (res.order.status === 'paid') {
        void qc.invalidateQueries({ queryKey: ['cart'] });
        void qc.invalidateQueries({ queryKey: ['orders'] });
        showToast(
          locale === 'kh'
            ? 'បានបញ្ជាក់ការកម្ម៉ង់ដោយ Pass ($0.00) ដោយជោគជ័យ!'
            : 'Pass-covered order ($0.00) confirmed — no cash payment needed!'
        );
        navigate(toTenant(`/orders/${res.order.id}?placed=1`), { replace: true });
        return;
      }
      setActiveOrder(res.order);
      setSearchParams({ orderId: res.order.id }, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) {
        setCheckoutErrorCode(err.code);
        if (err.code === 'PRICE_CHANGED_RECONFIRM' || err.code === 'BUNDLE_SELECTION_INVALID') {
          void qc.invalidateQueries({ queryKey: ['cart'] });
        }
        if (err.code === 'DELIVERY_QUOTE_CHANGED') {
          void qc.invalidateQueries({ queryKey: ['delivery-quote'] });
        }
        setCheckoutError(err.message);
      } else {
        setCheckoutErrorCode(null);
        setCheckoutError('Unable to create order.');
      }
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
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('checkout_cancel_unpaid');
      navigate(toTenant('/cart'));
    },
    onError: (err) => {
      setCheckoutError(
        err instanceof ApiClientError ? err.message : 'Unable to cancel order.'
      );
    }
  });

  // Automatically request Stripe PaymentIntent when Stripe Sandbox is active.
  useEffect(() => {
    if (
      activeOrder &&
      activeOrder.status === 'pending_payment' &&
      resolvedMethod === 'stripe' &&
      !paymentSession &&
      !createPaymentIntentMutation.isPending &&
      !createPaymentIntentMutation.isError &&
      stripeKeyStatus.status === 'ready'
    ) {
      createPaymentIntentMutation.mutate(activeOrder.id);
    }
  }, [
    activeOrder,
    resolvedMethod,
    paymentSession,
    createPaymentIntentMutation,
    stripeKeyStatus.status
  ]);

  // Automatically request CutLuy KHQR payment session when CutLuy KHQR is active.
  useEffect(() => {
    if (
      activeOrder &&
      activeOrder.status === 'pending_payment' &&
      resolvedMethod === 'cutluy' &&
      !providersQuery.isLoading &&
      !cutluySession &&
      !cutluyError &&
      !createCutluyPaymentMutation.isPending
    ) {
      if (providersQuery.data?.cutluy === false) {
        setCutluyError({
          code: 'CUTLUY_NOT_CONFIGURED',
          message:
            'CutLuy KHQR is not configured on this server. You can complete checkout using Stripe Sandbox.'
        });
        return;
      }
      createCutluyPaymentMutation.mutate(activeOrder.id);
    }
  }, [
    activeOrder,
    resolvedMethod,
    providersQuery.isLoading,
    providersQuery.data?.cutluy,
    cutluySession,
    cutluyError,
    createCutluyPaymentMutation
  ]);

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
          navigate(toTenant(`/orders/${activeOrder.id}?placed=1`), { replace: true });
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

  if (authLoading || (existingOrderId && existingOrderQuery.isLoading && !activeOrder)) {
    return <CheckoutPageSkeleton />;
  }

  if (!customer && !isTelegram) {
    return (
      <EmptyState
        title="Sign in or continue as guest"
        message="Sign in to earn order history, or continue as a guest for fast pickup checkout."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => navigate(toTenant('/auth?redirect=/checkout'))}>Sign In</Button>
            <Button
              variant="secondary"
              loading={guestStarting}
              onClick={async () => {
                setGuestStarting(true);
                try {
                  await continueAsGuest({ displayName: 'Guest' });
                  showToast('Guest checkout ready');
                } catch (err) {
                  showToast(
                    err instanceof ApiClientError ? err.message : 'Unable to start guest session.',
                    'error'
                  );
                } finally {
                  setGuestStarting(false);
                }
              }}
            >
              Continue as Guest
            </Button>
          </div>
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
              onClick={() => navigate(toTenant(`/orders/${activeOrder.id}`))}
            >
              View Order Status
            </Button>
          </div>
        ) : null}
      </div>
    );
  }

  const store = storeQuery.data;
  const cart = resolvedCart;
  const hasInvalidCartItems = Boolean(cart?.items.some((i) => !i.isValid));
  const deliveryQuote = fulfillmentMode === 'delivery' ? deliveryQuoteQuery.data ?? null : null;
  const activeDeliveryFeeCents =
    fulfillmentMode === 'delivery' && deliveryQuote?.eligible ? deliveryQuote.deliveryFeeCents : 0;
  const cartBreakdownTotal = cart?.pricingBreakdown?.totalCents ?? cart?.subtotalCents ?? 0;
  const baseAfterLoyalty = loyaltyPreview
    ? Math.max(0, cartBreakdownTotal - loyaltyPreview.passCoveredCents - loyaltyPreview.loyaltyDiscountCents)
    : cartBreakdownTotal;
  const effectiveCartTotal = baseAfterLoyalty + activeDeliveryFeeCents;

  if (!activeOrder && !existingOrderId && cart && cart.items.length === 0) {
    return (
      <EmptyState
        title="Nothing to check out yet"
        message="Add a coffee to your cart before starting checkout."
        action={<Button onClick={() => navigate(toTenant('/'))}>Browse Menu</Button>}
      />
    );
  }

  const summaryTicketNode = activeOrder ? (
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
  ) : cart ? (
    <CupTicket
      subtitle="Order Summary"
      totalCents={effectiveCartTotal}
      lines={cart.items.map((item) => ({
        id: item.id,
        name: item.bundleNameSnapshot ? `${item.productName} (${item.bundleNameSnapshot})` : item.productName,
        quantity: item.quantity,
        unitTotalCents: item.unitTotalCents,
        lineTotalCents: item.lineTotalCents,
        modifiers: item.options.map((o) => (o.groupCode === 'addon' ? `+${o.label}` : o.label)),
        specialInstructions: item.specialInstructions
      }))}
    />
  ) : null;

  return (
    <div className="w-full space-y-6">
      {!isTelegram ? (
        <Link
          to={toTenant('/cart')}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-[0.9375rem] font-medium hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Cart</span>
        </Link>
      ) : null}

      <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
        {activeOrder
          ? `Pay Order ${activeOrder.orderNumber}`
          : fulfillmentMode === 'delivery'
            ? t('delivery.title')
            : 'Pickup Checkout'}
      </h1>

      {!activeOrder ? (
        <div
          role="radiogroup"
          aria-label={t('checkout.fulfillment_mode')}
          className="grid grid-cols-2 gap-2 rounded-full border p-1.5"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          {(['pickup', 'delivery'] as const).map((mode) => {
            const active = fulfillmentMode === mode;
            return (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setFulfillmentMode(mode);
                  setCheckoutError(null);
                  setCheckoutErrorCode(null);
                }}
                className="min-h-[44px] rounded-full px-4 py-2 text-[0.875rem] font-bold transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  boxShadow: active ? 'var(--shadow-card)' : 'none'
                }}
              >
                {mode === 'pickup' ? t('checkout.mode_pickup') : t('checkout.mode_delivery')}
              </button>
            );
          })}
        </div>
      ) : null}

      {activeOrder && resolvedMethod === 'cutluy' ? (
        <div
          className="rounded-2xl border p-3.5 text-[0.875rem]"
          style={{
            backgroundColor: 'var(--accent-tint)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div className="flex items-start gap-2.5">
            <QrCode
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--accent-primary)' }}
              aria-hidden="true"
            />
            <div>
              <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                Real Payment — Bakong KHQR (USD) via CutLuy
              </div>
              <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-primary)' }}>
                Scan the KHQR code with any Cambodian banking app to pay real USD, or switch to Stripe Sandbox below for simulated card testing.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <SandboxNotice />
      )}

      {checkoutError ? (
        <ErrorBanner
          title={
            checkoutErrorCode === 'DELIVERY_QUOTE_CHANGED'
              ? locale === 'kh'
                ? 'ថ្លៃដឹកជញ្ជូន ឬសាខាត្រូវបានកែប្រែ — សូមពិនិត្យ និងបញ្ជាក់ម្តងទៀត'
                : 'Delivery quote updated — review and confirm to place order'
              : checkoutErrorCode === 'PRICE_CHANGED_RECONFIRM'
                ? 'Total updated — review before confirming payment'
                : checkoutErrorCode === 'BUNDLE_SELECTION_INVALID'
                  ? 'Combo configuration changed'
                  : 'Checkout issue'
          }
          message={checkoutError}
          action={
            checkoutErrorCode === 'DELIVERY_QUOTE_CHANGED' ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setCheckoutError(null);
                  setCheckoutErrorCode(null);
                  void deliveryQuoteQuery.refetch();
                }}
              >
                Refresh Quote &amp; Confirm
              </Button>
            ) : checkoutErrorCode === 'BUNDLE_SELECTION_INVALID' ||
              checkoutErrorCode === 'ITEM_UNAVAILABLE' ||
              checkoutErrorCode === 'PRICE_CHANGED_RECONFIRM' ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => navigate(toTenant('/cart'))}
              >
                Review Bag
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {!activeOrder && hasInvalidCartItems ? (
        <ErrorBanner
          title="Some items are unavailable at this branch"
          message="Switch your pickup branch or remove unavailable drinks in your bag before checking out."
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setLocationPickerOpen(true)}
              >
                Switch Branch
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => navigate(toTenant('/cart'))}
              >
                Review Bag
              </Button>
            </div>
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Order Detail Card renders first (top on mobile/Telegram, right sticky column on desktop) when paying an active order */}
        {activeOrder ? (
          <div className="space-y-4 lg:order-2 lg:col-span-5 lg:sticky lg:top-20">
            {summaryTicketNode}
          </div>
        ) : null}

        {/* Left Column: Pickup Counter, Customer Details & Payment Controls */}
        <div className="space-y-5 lg:order-1 lg:col-span-7">
          {/* Branch / Delivery Address Summary */}
          {!activeOrder && fulfillmentMode === 'delivery' ? (
            <section className="surface-card rounded-2xl p-4 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <MapPin
                    className="mt-0.5 h-4 w-4 shrink-0"
                    style={{ color: 'var(--price-accent)' }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold">
                      {selectedDeliveryDraft
                        ? `${selectedDeliveryDraft.label} — ${selectedDeliveryDraft.addressLine}`
                        : 'Select a Phnom Penh delivery address'}
                    </div>
                    {selectedDeliveryDraft?.landmark ? (
                      <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        Landmark: {selectedDeliveryDraft.landmark}
                      </p>
                    ) : null}
                    {selectedDeliveryDraft?.deliveryInstructions ? (
                      <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Note: {selectedDeliveryDraft.deliveryInstructions}
                      </p>
                    ) : null}
                    {selectedDeliveryDraft &&
                    (selectedDeliveryDraft.latitude === null ||
                      selectedDeliveryDraft.longitude === null) ? (
                      <p className="mt-1 text-[0.75rem] font-semibold" style={{ color: 'var(--signal-preparing)' }}>
                        {t('delivery.pin_required_notice')}
                      </p>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeliveryAddressModalOpen(true)}
                  className="min-h-[44px] shrink-0 rounded-full px-3.5 py-1.5 text-[0.75rem] font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {selectedDeliveryDraft ? 'Change / Pin' : 'Add Address'}
                </button>
              </div>

              {savedAddressesQuery.data && savedAddressesQuery.data.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {savedAddressesQuery.data.map((addr) => {
                    const isSelected = selectedDeliveryDraft?.savedAddressId === addr.id;
                    return (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() =>
                          setSelectedDeliveryDraft({
                            savedAddressId: addr.id,
                            label: addr.label,
                            recipientName: addr.recipientName ?? '',
                            contactPhone: addr.contactPhone ?? '',
                            addressLine: addr.addressLine,
                            landmark: addr.landmark ?? '',
                            deliveryInstructions: addr.deliveryInstructions ?? '',
                            latitude: addr.latitude,
                            longitude: addr.longitude
                          })
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-[0.75rem] font-semibold transition-all cursor-pointer"
                        style={{
                          backgroundColor: isSelected ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                          borderColor: isSelected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          color: isSelected ? 'var(--accent-primary)' : 'var(--text-primary)'
                        }}
                      >
                        {isSelected ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                        <span>{addr.label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {selectedDeliveryDraft?.latitude != null && selectedDeliveryDraft?.longitude != null ? (
                <DeliveryLocationMiniMap
                  lat={selectedDeliveryDraft.latitude}
                  lng={selectedDeliveryDraft.longitude}
                  label={selectedDeliveryDraft.label}
                />
              ) : null}

              {deliveryQuoteQuery.isFetching ? (
                <div className="flex items-center gap-2 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Checking branch coverage &amp; delivery fee…</span>
                </div>
              ) : deliveryQuoteQuery.data ? (
                deliveryQuoteQuery.data.eligible ? (
                  <div
                    className="space-y-1.5 rounded-xl border p-3 text-[0.8125rem]"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span>Preparing Branch: {deliveryQuoteQuery.data.branchName}</span>
                      <span style={{ color: 'var(--accent-primary)' }}>
                        {deliveryQuoteQuery.data.deliveryFeeWaived
                          ? 'Free Delivery'
                          : formatUsdCents(deliveryQuoteQuery.data.deliveryFeeCents)}
                      </span>
                    </div>
                    <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {t('delivery.straight_line_notice')}:{' '}
                      {deliveryQuoteQuery.data.distanceKm !== null
                        ? `${deliveryQuoteQuery.data.distanceKm.toFixed(2)} km`
                        : 'N/A'}
                      {deliveryQuoteQuery.data.zoneName
                        ? ` · Zone: ${deliveryQuoteQuery.data.zoneName}`
                        : ''}
                    </div>
                    {deliveryQuoteQuery.data.freeDeliveryThresholdCents !== null &&
                    !deliveryQuoteQuery.data.deliveryFeeWaived ? (
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Free delivery on orders of{' '}
                        {formatUsdCents(deliveryQuoteQuery.data.freeDeliveryThresholdCents)} or more.
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div
                    role="status"
                    className="rounded-xl border p-3 text-[0.8125rem] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--signal-danger)',
                      color: 'var(--signal-danger)'
                    }}
                  >
                    {locale === 'kh'
                      ? (deliveryQuoteQuery.data.reasonMessageKh ??
                        deliveryQuoteQuery.data.reasonMessageEn ??
                        'ទីតាំងនេះមិនអាចដឹកជញ្ជូនបានទេ។')
                      : (deliveryQuoteQuery.data.reasonMessageEn ??
                        'Delivery is not currently available for this location.')}
                  </div>
                )
              ) : null}
            </section>
          ) : store || selectedLocation ? (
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
                        ? activeOrder.fulfillmentMode === 'delivery' && activeOrder.deliveryAddressSnapshot
                          ? `Delivery to ${activeOrder.deliveryAddressSnapshot.label} (${activeOrder.deliveryAddressSnapshot.addressLine})`
                          : (activeOrder.pickupLocationName ?? store?.storeName ?? 'Kampot Coffee')
                        : (selectedLocation?.name ?? store?.pickupAddress)}
                    </div>
                    <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                      {activeOrder
                        ? activeOrder.fulfillmentMode === 'delivery'
                          ? `From ${activeOrder.pickupLocationName ?? 'Kampot Coffee'} · Straight-line ${(activeOrder.deliveryDistanceKm ?? 0).toFixed(2)} km`
                          : (activeOrder.pickupLocationAddress ?? store?.pickupAddress)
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
                      className="min-h-[36px] rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    >
                      Change
                    </button>
                  ) : null}
                  <Link
                    to={toTenant('/map')}
                    className="min-h-[36px] inline-flex items-center rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90"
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

          {/* Step 1: Pickup Name + Contact Phone */}
          {!activeOrder && cart ? (
            <div className="surface-card rounded-2xl p-4 sm:p-5 space-y-4">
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

              <div className="space-y-2 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[0.875rem] font-semibold">Checkout Currency</span>
                  <div className="flex gap-2">
                    {(store?.checkoutCurrencies ?? ['USD', 'KHR']).map((curr) => (
                      <button
                        key={curr}
                        type="button"
                        onClick={() => setCheckoutCurrency(curr)}
                        className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-colors"
                        style={{
                          borderColor:
                            checkoutCurrency === curr
                              ? 'var(--accent-primary)'
                              : 'var(--border-subtle)',
                          backgroundColor:
                            checkoutCurrency === curr ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                          color:
                            checkoutCurrency === curr ? 'var(--on-accent)' : 'var(--text-primary)'
                        }}
                      >
                        {curr === 'KHR' ? 'KHR (៛)' : 'USD ($)'}
                      </button>
                    ))}
                  </div>
                </div>
                {checkoutCurrency === 'KHR' ? (
                  <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Estimated KHR total:{' '}
                    <strong className="tabular-nums">
                      {formatMoney(
                        convertUsdCentsToKhrRiel(
                          effectiveCartTotal,
                          store?.exchangeRateKhrPerUsd ??
                            cart.pricingBreakdown?.exchangeRateKhrPerUsd ??
                            4100,
                          store?.khrRoundingStep ??
                            cart.pricingBreakdown?.khrRoundingStep ??
                            100
                        ),
                        'KHR'
                      )}
                    </strong>{' '}
                    (1 USD = {(store?.exchangeRateKhrPerUsd ?? 4100).toLocaleString()} ៛)
                  </p>
                ) : null}
              </div>

              {/* Optional Tip & Manager Discount Approval Code */}
              <div className="space-y-3 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[0.875rem] font-semibold">Barista Tip (Optional)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {[0, 100, 200, 500].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        aria-pressed={tipCents === amt}
                        onClick={() => setTipCents(amt)}
                        className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                        style={{
                          borderColor:
                            tipCents === amt ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor:
                            tipCents === amt ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                          color: tipCents === amt ? 'var(--on-accent)' : 'var(--text-primary)'
                        }}
                      >
                        {amt === 0 ? 'No tip' : formatUsdCents(amt)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 border-t pt-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  <label htmlFor="promo-code-input" className="block text-[0.8125rem] font-semibold">
                    Promo Code
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Tag
                        className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2"
                        style={{ color: 'var(--text-secondary)' }}
                        aria-hidden="true"
                      />
                      <input
                        id="promo-code-input"
                        type="text"
                        maxLength={40}
                        value={promoCodeInput}
                        onChange={(e) => {
                          setPromoCodeInput(e.target.value.toUpperCase());
                          if (promoCodeError) setPromoCodeError(null);
                        }}
                        placeholder="Enter campaign code (e.g. MORNING15)…"
                        className="min-h-[40px] w-full rounded-xl border pr-3 pl-8.5 text-[0.875rem] uppercase"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      />
                    </div>
                    {appliedPromoCode && appliedPromoCode === promoCodeInput.trim().toUpperCase() ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setAppliedPromoCode('');
                          setPromoCodeInput('');
                          setPromoCodeError(null);
                        }}
                      >
                        Remove
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={!promoCodeInput.trim()}
                        loading={applyPromoMutation.isPending}
                        onClick={() => applyPromoMutation.mutate(promoCodeInput.trim())}
                      >
                        Apply
                      </Button>
                    )}
                  </div>
                  {appliedPromoCode ? (
                    <p className="text-[0.75rem] font-semibold" style={{ color: 'var(--signal-ready)' }}>
                      Promo code {appliedPromoCode} active
                    </p>
                  ) : null}
                  {promoCodeError ? (
                    <p className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
                      {promoCodeError}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-1">
                  <label htmlFor="adjustment-code" className="block text-[0.8125rem] font-semibold">
                    Approved Adjustment Code
                  </label>
                  <input
                    id="adjustment-code"
                    type="text"
                    maxLength={40}
                    value={adjustmentCode}
                    onChange={(e) => setAdjustmentCode(e.target.value.toUpperCase())}
                    placeholder="Optional staff-approved code…"
                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  />
                </div>

                {cart.pricingBreakdown &&
                ((cart.pricingBreakdown.menuDiscountCents ?? 0) > 0 ||
                  cart.pricingBreakdown.manualDiscountCents > 0 ||
                  cart.pricingBreakdown.serviceChargeCents > 0 ||
                  cart.pricingBreakdown.exclusiveTaxCents > 0 ||
                  cart.pricingBreakdown.inclusiveTaxCents > 0 ||
                  cart.pricingBreakdown.tipCents > 0 ||
                  fulfillmentMode === 'delivery') ? (
                  <div
                    className="space-y-1 rounded-xl px-3 py-2.5 text-[0.75rem]"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span>{formatUsdCents(cart.pricingBreakdown.itemsSubtotalCents)}</span>
                    </div>
                    {fulfillmentMode === 'delivery' && deliveryQuote?.eligible ? (
                      <div className="flex justify-between" style={{ color: 'var(--text-primary)' }}>
                        <span>{t('delivery.fee')}</span>
                        <span>
                          {deliveryQuote.deliveryFeeWaived
                            ? 'FREE ($0.00)'
                            : `+${formatUsdCents(deliveryQuote.deliveryFeeCents)}`}
                        </span>
                      </div>
                    ) : null}
                    {(cart.pricingBreakdown.menuDiscountCents ?? 0) > 0 ? (
                      <div className="flex justify-between font-semibold" style={{ color: 'var(--signal-ready)' }}>
                        <span>
                          Menu Discount
                          {cart.pricingBreakdown.appliedMenuDiscounts?.length
                            ? ` (${cart.pricingBreakdown.appliedMenuDiscounts.map((d) => d.name).join(', ')})`
                            : ''}
                        </span>
                        <span>-{formatUsdCents(cart.pricingBreakdown.menuDiscountCents!)}</span>
                      </div>
                    ) : null}
                    {cart.pricingBreakdown.manualDiscountCents > 0 ? (
                      <div className="flex justify-between" style={{ color: 'var(--accent-primary)' }}>
                        <span>Adjustment ({cart.pricingBreakdown.adjustmentCode})</span>
                        <span>-{formatUsdCents(cart.pricingBreakdown.manualDiscountCents)}</span>
                      </div>
                    ) : null}
                    {cart.pricingBreakdown.serviceChargeCents > 0 ? (
                      <div className="flex justify-between">
                        <span>{cart.pricingBreakdown.serviceChargeLabel}</span>
                        <span>+{formatUsdCents(cart.pricingBreakdown.serviceChargeCents)}</span>
                      </div>
                    ) : null}
                    {cart.pricingBreakdown.exclusiveTaxCents > 0 ? (
                      <div className="flex justify-between">
                        <span>Tax (Exclusive)</span>
                        <span>+{formatUsdCents(cart.pricingBreakdown.exclusiveTaxCents)}</span>
                      </div>
                    ) : null}
                    {cart.pricingBreakdown.inclusiveTaxCents > 0 ? (
                      <div className="flex justify-between">
                        <span>Incl. Tax Included</span>
                        <span>{formatUsdCents(cart.pricingBreakdown.inclusiveTaxCents)}</span>
                      </div>
                    ) : null}
                    {cart.pricingBreakdown.tipCents > 0 ? (
                      <div className="flex justify-between">
                        <span>Tip</span>
                        <span>+{formatUsdCents(cart.pricingBreakdown.tipCents)}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {loyaltySummaryQuery.data &&
              (activePasses.length > 0 || loyaltySummaryQuery.data.availablePoints > 0) ? (
                <div
                  className="space-y-3 border-t pt-3.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[0.875rem] font-semibold">
                      <Ticket className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                      <span>{t('loyalty.apply_pass')} &amp; {t('loyalty.redeem_points')}</span>
                    </span>
                    <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {loyaltySummaryQuery.data.availablePoints.toLocaleString()} pts
                    </span>
                  </div>

                  {activePasses.length > 0 ? (
                    <div className="space-y-2">
                      <label htmlFor="checkout-pass-select" className="block text-[0.8125rem] font-medium">
                        {t('loyalty.apply_pass')}
                      </label>
                      <AnimatedSelect
                        id="checkout-pass-select"
                        size="sm"
                        aria-label={t('loyalty.apply_pass')}
                        value={selectedPassId}
                        onChange={setSelectedPassId}
                        options={[
                          { value: '', label: 'No prepaid drink pass' },
                          ...activePasses.map((pass) => ({
                            value: pass.id,
                            label: `${pass.planName} (${pass.availableDrinks} drinks left · cap ${formatUsdCents(pass.termsSnapshot.coveredUnitCapCents)}/drink)`
                          }))
                        ]}
                      />
                      {selectedPassId ? (
                        <div className="flex items-center gap-2 text-[0.8125rem]">
                          <label htmlFor="checkout-pass-drinks" className="font-medium">
                            Drinks to redeem:
                          </label>
                          <input
                            id="checkout-pass-drinks"
                            type="number"
                            min={1}
                            max={Math.max(1, cart.totalItemsCount)}
                            value={passDrinksToRedeem}
                            onChange={(e) =>
                              setPassDrinksToRedeem(Math.max(1, Number(e.target.value) || 1))
                            }
                            className="min-h-[34px] w-20 rounded-lg border px-2 text-[0.8125rem]"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-subtle)'
                            }}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {loyaltySummaryQuery.data.availablePoints >=
                  loyaltySummaryQuery.data.config.minRedeemPoints ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem]">
                      <label htmlFor="checkout-redeem-points" className="font-medium">
                        {t('loyalty.redeem_points')} (min {loyaltySummaryQuery.data.config.minRedeemPoints}):
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="checkout-redeem-points"
                          type="number"
                          min={0}
                          max={loyaltySummaryQuery.data.availablePoints}
                          step={loyaltySummaryQuery.data.config.minRedeemPoints || 10}
                          value={redeemPointsInput}
                          onChange={(e) =>
                            setRedeemPointsInput(Math.max(0, Number(e.target.value) || 0))
                          }
                          className="min-h-[34px] w-24 rounded-lg border px-2 text-[0.8125rem]"
                          style={{
                            backgroundColor: 'var(--bg-canvas)',
                            borderColor: 'var(--border-subtle)'
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setRedeemPointsInput(
                              redeemPointsInput > 0 ? 0 : loyaltySummaryQuery.data!.availablePoints
                            )
                          }
                        >
                          {redeemPointsInput > 0 ? 'Clear' : 'Use Points'}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {loyaltyPreview ? (
                    <div
                      className="space-y-1 rounded-xl border p-3 text-[0.8125rem]"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    >
                      {loyaltyPreview.passCoveredCents > 0 ? (
                        <div className="flex justify-between font-medium" style={{ color: 'var(--accent-primary)' }}>
                          <span>Pass coverage ({loyaltyPreview.passDrinksCovered} drink(s))</span>
                          <span>-{formatUsdCents(loyaltyPreview.passCoveredCents)}</span>
                        </div>
                      ) : null}
                      {loyaltyPreview.modifierAndSizeUpgradeCents > 0 ? (
                        <div className="flex justify-between font-medium">
                          <span>{t('loyalty.upgrade_charge')}</span>
                          <span>+{formatUsdCents(loyaltyPreview.modifierAndSizeUpgradeCents)}</span>
                        </div>
                      ) : null}
                      {loyaltyPreview.loyaltyDiscountCents > 0 ? (
                        <div className="flex justify-between font-medium" style={{ color: 'var(--accent-primary)' }}>
                          <span>Points redeemed ({loyaltyPreview.redeemedPoints} pts)</span>
                          <span>-{formatUsdCents(loyaltyPreview.loyaltyDiscountCents)}</span>
                        </div>
                      ) : null}
                      {loyaltyPreview.passOnlyZeroSale ? (
                        <div className="pt-1 font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          {t('loyalty.zero_sale_ready')}
                        </div>
                      ) : null}
                      {loyaltyPreview.warnings.map((w, i) => (
                        <div key={i} className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
                          {w}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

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
          ) : null}

          {/* Step 2: Payment Method Selector + CutLuy KHQR, Cash on Delivery, or Stripe Sandbox */}
          {activeOrder ? (
            <div className="space-y-5">
              {/* Payment Method Switcher */}
              <div className="space-y-2">
                <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Choose Payment Method
                </div>
                <div
                  className={`grid grid-cols-1 gap-2.5 ${codAllowedForOrder ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}
                  role="radiogroup"
                  aria-label="Payment method"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={resolvedMethod === 'cutluy'}
                    onClick={() => {
                      setSelectedMethod('cutluy');
                      setCheckoutError(null);
                    }}
                    className="flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all cursor-pointer"
                    style={{
                      backgroundColor:
                        resolvedMethod === 'cutluy' ? 'var(--accent-tint)' : 'var(--bg-surface)',
                      borderColor:
                        resolvedMethod === 'cutluy' ? 'var(--accent-primary)' : 'var(--border-subtle)'
                    }}
                  >
                    <QrCode
                      className="mt-0.5 h-5 w-5 shrink-0"
                      style={{
                        color:
                          resolvedMethod === 'cutluy'
                            ? 'var(--accent-primary)'
                            : 'var(--text-secondary)'
                      }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[0.9375rem] font-bold">CutLuy KHQR</span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--accent-primary)'
                          }}
                        >
                          Real USD
                        </span>
                      </div>
                      <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Scan KHQR with ABA, ACLEDA, Wing, or Bakong.
                      </p>
                    </div>
                  </button>

                  {codAllowedForOrder ? (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={resolvedMethod === 'cod'}
                      onClick={() => {
                        setSelectedMethod('cod');
                        setCheckoutError(null);
                      }}
                      className="flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all cursor-pointer"
                      style={{
                        backgroundColor:
                          resolvedMethod === 'cod' ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        borderColor:
                          resolvedMethod === 'cod' ? 'var(--accent-primary)' : 'var(--border-subtle)'
                      }}
                    >
                      <Banknote
                        className="mt-0.5 h-5 w-5 shrink-0"
                        style={{
                          color:
                            resolvedMethod === 'cod'
                              ? 'var(--accent-primary)'
                              : 'var(--text-secondary)'
                        }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[0.9375rem] font-bold">Cash on Delivery</span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--accent-primary)'
                            }}
                          >
                            COD
                          </span>
                        </div>
                        <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          Pay exact cash to your driver upon delivery handoff.
                        </p>
                      </div>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    role="radio"
                    aria-checked={resolvedMethod === 'stripe'}
                    onClick={() => {
                      setSelectedMethod('stripe');
                      setCheckoutError(null);
                    }}
                    className="flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all cursor-pointer"
                    style={{
                      backgroundColor:
                        resolvedMethod === 'stripe' ? 'var(--accent-tint)' : 'var(--bg-surface)',
                      borderColor:
                        resolvedMethod === 'stripe' ? 'var(--accent-primary)' : 'var(--border-subtle)'
                    }}
                  >
                    <CreditCard
                      className="mt-0.5 h-5 w-5 shrink-0"
                      style={{
                        color:
                          resolvedMethod === 'stripe'
                            ? 'var(--accent-primary)'
                            : 'var(--text-secondary)'
                      }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[0.9375rem] font-bold">Stripe Sandbox</span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--accent-primary)'
                          }}
                        >
                          Card
                        </span>
                      </div>
                      <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Card payment via Stripe Sandbox (counted in ledger).
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {resolvedMethod === 'cod' && codAllowedForOrder ? (
                <div className="surface-card space-y-4 rounded-3xl p-5 sm:p-6">
                  <div className="flex items-start gap-3">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
                      style={{
                        backgroundColor: 'var(--accent-tint)',
                        color: 'var(--accent-primary)'
                      }}
                    >
                      <Banknote className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-[1.0625rem] font-bold">Pay Cash on Delivery</h2>
                      <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                        Your order <strong style={{ color: 'var(--text-primary)' }}>{activeOrder.orderNumber}</strong> will enter barista prep &amp; dispatch immediately. Prepare{' '}
                        <strong className="tabular-nums" style={{ color: 'var(--text-primary)' }}>
                          {formatUsdCents(activeOrder.totalCents)}
                        </strong>{' '}
                        to hand to your driver along with your 4-digit PIN.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2.5 sm:flex-row">
                    <Button
                      type="button"
                      className="flex-1 rounded-full"
                      loading={confirmCodMutation.isPending}
                      loadingLabel="Confirming COD Order…"
                      onClick={() => confirmCodMutation.mutate(activeOrder.id)}
                    >
                      Confirm Cash on Delivery · {formatUsdCents(activeOrder.totalCents)}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="rounded-full"
                      onClick={() => setConfirmCancelOpen(true)}
                    >
                      Cancel Unpaid Order
                    </Button>
                  </div>
                </div>
              ) : resolvedMethod === 'cutluy' ? (
                cutluyError ? (
                  <div
                    className="surface-card space-y-3 rounded-2xl border p-5"
                    style={{
                      borderColor:
                        cutluyError.code === 'CUTLUY_QUOTA_EXCEEDED'
                          ? 'var(--signal-preparing)'
                          : 'var(--border-subtle)'
                    }}
                  >
                    <div className="flex items-start gap-3">
                      <ShieldAlert
                        className="mt-0.5 h-5 w-5 shrink-0"
                        style={{ color: 'var(--signal-preparing)' }}
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <h2 className="text-[1rem] font-bold">
                          {cutluyError.code === 'CUTLUY_QUOTA_EXCEEDED'
                            ? 'CutLuy Free-Tier Quota Reached'
                            : cutluyError.code === 'CUTLUY_RATE_LIMITED'
                              ? 'CutLuy Temporarily Busy'
                              : 'CutLuy KHQR Unavailable'}
                        </h2>
                        <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                          {cutluyError.code === 'CUTLUY_QUOTA_EXCEEDED'
                            ? 'Our CutLuy Free tier (50 transactions per 30 days) has reached its monthly limit. You can continue testing or paying with Stripe Sandbox below.'
                            : cutluyError.message}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <Button
                        type="button"
                        onClick={() => {
                          setSelectedMethod('stripe');
                          setCheckoutError(null);
                        }}
                      >
                        Switch to Stripe Sandbox
                      </Button>
                      {cutluyError.code === 'CUTLUY_RATE_LIMITED' ? (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            setCutluyError(null);
                            createCutluyPaymentMutation.mutate(activeOrder.id);
                          }}
                        >
                          Retry KHQR
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setConfirmCancelOpen(true)}
                      >
                        Cancel Unpaid Order
                      </Button>
                    </div>
                  </div>
                ) : cutluySession ? (
                  (() => {
                    const liveStatus =
                      activeOrder.latestPayment?.provider === 'cutluy'
                        ? activeOrder.latestPayment.status
                        : cutluySession.status;
                    const isScanned = liveStatus === 'scanned';
                    const isExpiredOrFailed = liveStatus === 'expired' || liveStatus === 'failed';

                    return (
                      <div className="surface-card space-y-5 rounded-3xl p-5 sm:p-6">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h2 className="text-[1.0625rem] font-bold">Scan KHQR to Pay</h2>
                            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                              Order {activeOrder.orderNumber} · Total{' '}
                              <strong style={{ color: 'var(--text-primary)' }}>
                                {formatUsdCents(activeOrder.totalCents)} USD
                              </strong>
                            </p>
                          </div>
                          <span
                            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.75rem] font-semibold"
                            style={{
                              backgroundColor: isScanned
                                ? 'var(--signal-ready-bg)'
                                : isExpiredOrFailed
                                  ? 'var(--signal-danger-bg)'
                                  : 'var(--bg-subtle)',
                              color: isScanned
                                ? 'var(--signal-ready)'
                                : isExpiredOrFailed
                                  ? 'var(--signal-danger)'
                                  : 'var(--text-secondary)'
                            }}
                          >
                            {isScanned ? (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : !isExpiredOrFailed ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : null}
                            <span>
                              {isScanned
                                ? 'QR Scanned — Confirm in Bank App'
                                : liveStatus === 'expired'
                                  ? 'QR Expired'
                                  : liveStatus === 'failed'
                                    ? 'Payment Failed'
                                    : 'Waiting for Scan…'}
                            </span>
                          </span>
                        </div>

                        {isScanned ? (
                          <div
                            className="rounded-2xl border px-4 py-3 text-[0.8125rem]"
                            style={{
                              backgroundColor: 'var(--signal-preparing-bg)',
                              borderColor: 'var(--signal-preparing)',
                              color: 'var(--text-primary)'
                            }}
                          >
                            <strong>QR code scanned!</strong> Please complete the transfer inside your banking app. Your order will confirm automatically as soon as payment settles.
                          </div>
                        ) : null}

                        {isExpiredOrFailed ? (
                          <div
                            className="rounded-2xl border px-4 py-3 text-[0.8125rem]"
                            style={{
                              backgroundColor: 'var(--signal-danger-bg)',
                              borderColor: 'var(--signal-danger)',
                              color: 'var(--signal-danger)'
                            }}
                          >
                            {liveStatus === 'expired'
                              ? 'This KHQR code expired before payment completed.'
                              : 'This KHQR payment failed.'}{' '}
                            Generate a fresh QR code to try again.
                          </div>
                        ) : null}

                        <div className="flex flex-col items-center justify-center gap-3 py-1">
                          <KhqrCodeGraphic qrString={cutluySession.qrString} />
                          <p className="text-center text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            Open ABA Mobile, ACLEDA, Wing, or Bakong and scan this QR code.
                          </p>
                        </div>

                        <div className="flex flex-col gap-2.5 sm:flex-row">
                          {isExpiredOrFailed ? (
                            <Button
                              type="button"
                              className="flex-1 rounded-full"
                              loading={createCutluyPaymentMutation.isPending}
                              loadingLabel="Generating Fresh KHQR…"
                              onClick={() => {
                                setCutluySession(null);
                                createCutluyPaymentMutation.mutate(activeOrder.id);
                              }}
                            >
                              <RefreshCw className="h-4 w-4" aria-hidden="true" />
                              <span>Generate New KHQR Code</span>
                            </Button>
                          ) : cutluySession.checkoutUrl ? (
                            <Button
                              type="button"
                              className="flex-1 rounded-full"
                              onClick={() => adapter.openExternalLink(cutluySession.checkoutUrl)}
                            >
                              <span>Open CutLuy Checkout Page</span>
                              <ExternalLink className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="secondary"
                            className="rounded-full"
                            onClick={() => setConfirmCancelOpen(true)}
                          >
                            Cancel Unpaid Order
                          </Button>
                        </div>
                      </div>
                    );
                  })()
                ) : (
                  <div className="surface-card flex items-center gap-3 rounded-2xl p-4 text-[0.9375rem]">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Generating CutLuy Bakong KHQR code…</span>
                  </div>
                )
              ) : stripeKeyStatus.status === 'blocked_live_key' ? (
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
              ) : paymentSession && stripePromise && checkoutOptions ? (
                <CheckoutElementsProvider
                  key={paymentSession.clientSecret}
                  stripe={stripePromise}
                  options={checkoutOptions}
                >
                  <StripePaymentForm
                    order={activeOrder}
                    customerEmail={customer?.email ?? null}
                    onSuccessSubmitted={() => setAwaitingWebhook(true)}
                    onCancelUnpaid={() => setConfirmCancelOpen(true)}
                    onRequestFreshIntent={() => createPaymentIntentMutation.mutate(activeOrder.id)}
                    retryingIntent={createPaymentIntentMutation.isPending}
                  />
                </CheckoutElementsProvider>
              ) : (
                <div className="surface-card flex items-center gap-3 rounded-2xl p-4 text-[0.9375rem]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Initializing Stripe Sandbox Payment Element…</span>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Right Column: Sticky Order Summary & Action CTA during Step 1 */}
        {!activeOrder && cart ? (
          <div className="space-y-4 lg:order-2 lg:col-span-5 lg:sticky lg:top-20">
            {summaryTicketNode}

            <Button
              className="w-full"
              disabled={
                !pickupName.trim() ||
                !isPhoneValid ||
                hasInvalidCartItems ||
                !store?.isOpen ||
                (fulfillmentMode === 'pickup'
                  ? (selectedLocation ? !selectedLocation.isOpen : false)
                  : (!deliveryQuote?.eligible ||
                    selectedDeliveryDraft?.latitude === null ||
                    selectedDeliveryDraft?.latitude === undefined ||
                    selectedDeliveryDraft?.longitude === null ||
                    selectedDeliveryDraft?.longitude === undefined))
              }
              loading={createOrderMutation.isPending}
              loadingLabel="Preparing Checkout…"
              onClick={() => createOrderMutation.mutate()}
            >
              {effectiveCartTotal === 0 && loyaltyPreview?.passOnlyZeroSale
                ? loyaltyPreview.passCoveredCents > 0
                  ? `Confirm Pass Order · ${formatUsdCents(0)}`
                  : `Confirm Points Order · ${formatUsdCents(0)}`
                : `Continue to Payment · ${formatUsdCents(effectiveCartTotal)}`}
            </Button>

            <p
              className="text-center text-[0.75rem] leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              By placing an order, you agree to our{' '}
              <Link
                to={toTenant('/legal/terms')}
                className="font-semibold underline underline-offset-4"
              >
                Terms of Service
              </Link>
              ,{' '}
              <Link
                to={toTenant('/legal/privacy')}
                className="font-semibold underline underline-offset-4"
              >
                Privacy Policy
              </Link>
              , and{' '}
              <Link
                to={toTenant('/legal/compliance')}
                className="font-semibold underline underline-offset-4"
              >
                Allergen Notice
              </Link>
              .
            </p>
          </div>
        ) : null}
      </div>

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
      <DeliveryAddressPickerModal
        open={deliveryAddressModalOpen}
        onOpenChange={setDeliveryAddressModalOpen}
        initialValue={selectedDeliveryDraft}
        defaultPhone={contactPhone}
        defaultRecipientName={pickupName}
        onConfirm={(draft) => {
          setSelectedDeliveryDraft(draft);
          setCheckoutError(null);
          setCheckoutErrorCode(null);
        }}
      />
    </div>
  );
}
