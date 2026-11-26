import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Coffee,
  Copy,
  CreditCard,
  Crosshair,
  ExternalLink,
  MapPin,
  Navigation,
  QrCode,
  ReceiptText
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { computeOrderReceiptSummary, formatMoney, formatUsdCents, type OrderStatus } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { OrderDetailSkeleton } from '../../design-system/PageSkeletons.js';
import { ReceiptPrinter } from '../../design-system/ReceiptPrinter.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { encodeQrMatrix } from '../../lib/qrcode.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { usePlatform, usePlatformBackButton } from '../../platform/context.js';
import { useCustomerAuth } from '../auth/CustomerAuthContext.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { OrderDeliveryMap } from './OrderDeliveryMap.js';
import { OrderPickupMap } from './OrderPickupMap.js';
import { OrderStatusRing } from './OrderStatusArtwork.js';
import { ReorderActionButton } from './ReorderAction.js';
import { SlideToConfirmPickup } from './SlideToConfirmPickup.js';

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatOrderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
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

function getStatusCardCopy(
  status: OrderStatus,
  remainingMinutes: number,
  orderNumber: string,
  updatedAt: string,
  cancelReason: string | null,
  delivery?: {
    isDeliveryOrder: boolean;
    deliveryStatus: string | null;
    driverFirstName?: string | null;
    vehicleLabel?: string | null;
    dropoffLabel?: string | null;
    failureReason?: string | null;
  }
): { primary: string; title: string; subtitle: string } {
  const minLow = Math.max(1, remainingMinutes);
  const minHigh = minLow + 3;

  if (status === 'pending_payment') {
    return {
      primary: 'Pay now',
      title: 'Awaiting payment',
      subtitle: 'Complete payment so our baristas receive your cup ticket.'
    };
  }

  if (status === 'canceled') {
    return {
      primary: 'Canceled',
      title: 'Order canceled',
      subtitle: cancelReason ?? 'This order was canceled.'
    };
  }

  if (delivery?.isDeliveryOrder) {
    const driverText = delivery.driverFirstName
      ? `${delivery.driverFirstName}${delivery.vehicleLabel ? ` · ${delivery.vehicleLabel}` : ''}`
      : 'your courier';
    const destText = delivery.dropoffLabel || 'your dropoff pin';

    switch (delivery.deliveryStatus) {
      case 'delivered':
        return {
          primary: 'Delivered',
          title: `Completed at ${formatShortTime(updatedAt)}`,
          subtitle: `Delivered to ${destText}. Enjoy your coffee!`
        };
      case 'arrived':
        return {
          primary: 'Arriving now',
          title: 'Driver is outside',
          subtitle: `${driverText} is at ${destText}. Share your delivery PIN to collect.`
        };
      case 'en_route':
        return {
          primary: `${minLow} — ${minHigh} mins`,
          title: 'On the way to you',
          subtitle: `${driverText} is heading toward ${destText}.`
        };
      case 'collected':
        return {
          primary: `${minLow} — ${minHigh} mins`,
          title: 'Picked up by driver',
          subtitle: `${driverText} collected #${orderNumber} from the branch.`
        };
      case 'assigned':
        return {
          primary: `${minLow} — ${minHigh} mins`,
          title: 'Driver assigned',
          subtitle: `${driverText} is heading to the branch to collect #${orderNumber}.`
        };
      case 'failed_attempt':
      case 'redelivery_scheduled':
      case 'returning_to_branch':
      case 'returned_to_branch':
        return {
          primary: delivery.deliveryStatus.replace(/_/g, ' '),
          title: 'Delivery update',
          subtitle:
            delivery.failureReason ??
            'Contact the store or check your delivery PIN for handoff instructions.'
        };
      case 'pending_dispatch':
      default:
        return status === 'preparing'
          ? {
              primary: `${minLow} — ${minHigh} mins`,
              title: 'Preparing for delivery',
              subtitle: `Our baristas are crafting #${orderNumber}; dispatch begins once ready.`
            }
          : {
              primary: `${minLow} — ${minHigh} mins`,
              title: 'Order confirmed · Awaiting dispatch',
              subtitle: `Queued for preparation & delivery to ${destText}.`
            };
    }
  }

  switch (status) {
    case 'paid':
      return {
        primary: `${minLow} — ${minHigh} mins`,
        title: 'Order confirmed',
        subtitle: 'Your cup ticket is queued at the espresso bar counter.'
      };
    case 'preparing':
      return {
        primary: `${minLow} — ${minHigh} mins`,
        title: 'Preparing your order',
        subtitle: `When it's ready, pick up at the counter with #${orderNumber}.`
      };
    case 'ready_for_pickup':
      return {
        primary: 'Ready now',
        title: 'Waiting at the counter',
        subtitle: `Show order #${orderNumber} to your barista to collect.`
      };
    case 'completed':
      return {
        primary: 'Picked up',
        title: `Completed at ${formatShortTime(updatedAt)}`,
        subtitle: 'Thank you for ordering from Kampot Coffee!'
      };
  }
}

const SHEET_TOP_OFFSET = 84;

export function OrderDetailPage() {
  const { orderId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { adapter, isTelegram, safeArea } = usePlatform();
  const { customer, markWriteAccessGranted } = useCustomerAuth();
  const { locations } = usePickupLocation();
  const { showToast } = useToast();
  const { locale, t } = useI18n();

  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVis = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const [enablingAlerts, setEnablingAlerts] = useState(false);
  const [copiedOrderNumber, setCopiedOrderNumber] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [addressExpanded, setAddressExpanded] = useState(false);
  const [itemsExpanded, setItemsExpanded] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : false
  );

  // Mobile pull-down sheet state: false = order details open, true = pulled down to view map
  const [sheetCollapsed, setSheetCollapsed] = useState(false);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [recenterSignal, setRecenterSignal] = useState(0);
  const [collapseTravelPx, setCollapseTravelPx] = useState(320);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragHeaderRef = useRef<HTMLDivElement | null>(null);
  const sheetScrollRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startTime: number;
    startCollapsed: boolean;
    moved: boolean;
  } | null>(null);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const justPlaced = searchParams.get('placed') === '1';

  usePlatformBackButton(true, () => navigate(buildMerchantPath('/orders', getActiveMerchantSlug())));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const storeQuery = useQuery({
    queryKey: ['store', getActiveMerchantSlug() ?? 'kampot-coffee', locale],
    queryFn: () => api.store.get(),
    select: (data) => data.store
  });

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: async () => (await api.orders.get(orderId)).order,
    enabled: Boolean(orderId && customer)
  });

  const stripeReconciledOrderRef = useRef<string | null>(null);
  useEffect(() => {
    const ord = orderQuery.data;
    if (
      !ord ||
      ord.status !== 'pending_payment' ||
      (!justPlaced && ord.latestPayment?.provider !== 'stripe') ||
      typeof api.orders?.confirmStripe !== 'function' ||
      stripeReconciledOrderRef.current === ord.id
    ) {
      return;
    }
    stripeReconciledOrderRef.current = ord.id;
    let cancelled = false;
    void api.orders
      .confirmStripe(ord.id)
      .then((res) => {
        if (cancelled) return;
        if (res.confirmed) {
          qc.setQueryData(['order', ord.id], res.order);
          void qc.invalidateQueries({ queryKey: ['cart'] });
          void qc.invalidateQueries({ queryKey: ['orders'] });
        }
      })
      .catch(() => {
        // Leave pending_payment intact if Stripe is unreachable or unpaid.
      });
    return () => {
      cancelled = true;
    };
  }, [orderQuery.data, justPlaced, qc]);

  const isDeliveryOrder = orderQuery.data?.fulfillmentMode === 'delivery';
  const isDeliveryTerminal =
    orderQuery.data?.status === 'completed' || orderQuery.data?.status === 'canceled';

  const deliveryTrackingQuery = useQuery({
    queryKey: ['order-delivery-tracking', orderId],
    queryFn: () => api.delivery.orderTracking(orderId),
    enabled: Boolean(orderId && customer && isDeliveryOrder),
    refetchInterval:
      pageVisible && isDeliveryOrder && !isDeliveryTerminal ? 20_000 : false
  });

  const confirmPickupMutation = useMutation({
    mutationFn: () => api.orders.confirmPickup(orderId),
    onSuccess: (res) => {
      adapter.triggerHaptic('success');
      qc.setQueryData(['order', orderId], res.order);
      void qc.invalidateQueries({ queryKey: ['orders'] });
      showToast('Pickup code ready — show PIN or QR to your barista to complete pickup.');
    },
    onError: (err) => {
      adapter.triggerHaptic('error');
      showToast(
        err instanceof ApiClientError ? err.message : 'Unable to confirm pickup readiness.',
        'error'
      );
    }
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

  // Open the printed receipt popup automatically right after checkout placement
  useEffect(() => {
    if (
      justPlaced &&
      orderQuery.data &&
      orderQuery.data.status !== 'pending_payment' &&
      orderQuery.data.status !== 'canceled'
    ) {
      setReceiptOpen(true);
    }
  }, [justPlaced, orderQuery.data?.id, orderQuery.data?.status]);

  const mobileSheetTopOffset =
    isDeliveryOrder && deliveryTrackingQuery.data ? 116 : SHEET_TOP_OFFSET;

  // Compute max downward travel on mobile so the status card peeks cleanly above the bottom safe area (and floating pickup bar when ready)
  const computeCollapseTravelPx = useCallback(() => {
    const h =
      containerRef.current?.clientHeight ??
      Math.max(480, window.innerHeight - 56 - safeArea.top);
    const headerH = dragHeaderRef.current?.offsetHeight ?? 180;
    const bottomSafe = Math.max(safeArea.bottom, 16);
    const readyBarOffset =
      !isDeliveryOrder && orderQuery.data?.status === 'ready_for_pickup' ? 84 : 14;
    return Math.max(120, h - mobileSheetTopOffset - headerH - bottomSafe - readyBarOffset);
  }, [isDeliveryOrder, mobileSheetTopOffset, orderQuery.data?.status, safeArea.bottom, safeArea.top]);

  useLayoutEffect(() => {
    if (isDesktop) return;
    const update = () => {
      setCollapseTravelPx(computeCollapseTravelPx());
    };
    update();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }

    const observer = new ResizeObserver(update);
    if (containerRef.current) observer.observe(containerRef.current);
    if (dragHeaderRef.current) observer.observe(dragHeaderRef.current);
    return () => observer.disconnect();
  }, [isDesktop, computeCollapseTravelPx, orderQuery.data?.id]);

  function handleHandlePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (isDesktop) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button, a')) return;

    const startCollapsed = sheetCollapsed;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    dragStateRef.current = {
      pointerId,
      startY,
      startTime: Date.now(),
      startCollapsed,
      moved: false
    };
    setIsDragging(true);
    setDragOffsetPx(0);

    const handleWindowMove = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;

      const dy = ev.clientY - drag.startY;
      if (Math.abs(dy) > 10) {
        drag.moved = true;
      }

      const travel = computeCollapseTravelPx();
      setCollapseTravelPx(travel);
      if (!drag.startCollapsed) {
        const clamped = dy < 0 ? Math.max(-28, dy * 0.25) : Math.min(travel + 28, dy);
        setDragOffsetPx(clamped);
      } else {
        const clamped = dy > 0 ? Math.min(28, dy * 0.25) : Math.max(-(travel + 28), dy);
        setDragOffsetPx(clamped);
      }
    };

    const cleanupDragListeners = () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowEnd);
      window.removeEventListener('pointercancel', handleWindowEnd);
      if (dragCleanupRef.current === cleanupDragListeners) {
        dragCleanupRef.current = null;
      }
    };

    const handleWindowEnd = (ev: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== ev.pointerId) return;

      cleanupDragListeners();

      const dy = ev.clientY - drag.startY;
      const dt = Math.max(1, Date.now() - drag.startTime);
      const velocity = dy / dt;
      const threshold = 36;

      if (!drag.moved) {
        setSheetCollapsed((prev) => !prev);
      } else if (!drag.startCollapsed && (dy > threshold || velocity > 0.35)) {
        setSheetCollapsed(true);
        if (sheetScrollRef.current) sheetScrollRef.current.scrollTop = 0;
      } else if (drag.startCollapsed && (dy < -threshold || velocity < -0.35)) {
        setSheetCollapsed(false);
      }

      dragStateRef.current = null;
      setIsDragging(false);
      setDragOffsetPx(0);
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanupDragListeners;
    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowEnd);
    window.addEventListener('pointercancel', handleWindowEnd);
  }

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

  async function handleCopyOrderNumber(orderNumber: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(orderNumber);
      }
      setCopiedOrderNumber(true);
      showToast(`Copied #${orderNumber}`);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedOrderNumber(false);
      }, 2000);
    } catch {
      showToast('Unable to copy order number', 'error');
    }
  }

  const pickupQrToken = orderQuery.data?.pickupCredential?.qrToken ?? null;
  const pickupQrMatrix = useMemo(() => {
    if (!pickupQrToken) return null;
    try {
      return encodeQrMatrix(pickupQrToken);
    } catch {
      return null;
    }
  }, [pickupQrToken]);

  if (orderQuery.isLoading) {
    return <OrderDetailSkeleton />;
  }

  if (orderQuery.isError || !orderQuery.data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-5">
        <ErrorBanner
          title="Order not found"
          message={orderQuery.error instanceof Error ? orderQuery.error.message : 'Unable to load order.'}
        />
      </div>
    );
  }

  const order = orderQuery.data;
  const store = storeQuery.data;
  const totalDrinks = order.items.reduce((sum, item) => sum + item.quantity, 0);

  const remainingMinutes = order.estimatedReadyAt
    ? Math.max(1, Math.ceil((new Date(order.estimatedReadyAt).getTime() - nowMs) / 60_000))
    : (order.estimatedPrepMinutes ?? 5);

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
  const hasMapCoords = Boolean(
    matchedBranch &&
      Number.isFinite(matchedBranch.latitude) &&
      Number.isFinite(matchedBranch.longitude)
  );
  const osmUrl = hasMapCoords && matchedBranch
    ? `https://www.openstreetmap.org/?mlat=${matchedBranch.latitude}&mlon=${matchedBranch.longitude}#map=17/${matchedBranch.latitude}/${matchedBranch.longitude}`
    : null;

  const showTelegramAlertPrompt =
    isTelegram &&
    customer &&
    !customer.allowsWriteToPm &&
    (order.status === 'paid' || order.status === 'preparing');

  const baristaAlerts = (order.statusEvents ?? []).filter((ev) =>
    ev.note?.startsWith('Barista Alert:')
  );
  const latestBaristaAlert =
    baristaAlerts.length > 0 ? baristaAlerts[baristaAlerts.length - 1] : null;

  const rawDeliveryStatus =
    order.deliveryAssignment?.status ?? order.deliveryStatus ?? (order.status === 'completed' ? 'delivered' : 'pending_dispatch');
  const deliveryDropoffSummary = order.deliveryAddressSnapshot
    ? `${order.deliveryAddressSnapshot.label} — ${order.deliveryAddressSnapshot.addressLine}`
    : null;

  const cardCopy = getStatusCardCopy(
    order.status,
    remainingMinutes,
    order.orderNumber,
    order.updatedAt,
    order.cancelReason,
    {
      isDeliveryOrder,
      deliveryStatus: rawDeliveryStatus,
      driverFirstName: deliveryTrackingQuery.data?.driverFirstName ?? null,
      vehicleLabel: deliveryTrackingQuery.data?.vehicleLabel ?? null,
      dropoffLabel: deliveryDropoffSummary,
      failureReason: order.deliveryAssignment?.failureReason ?? null
    }
  );
  const placedDateLabel = formatOrderDate(order.paidAt ?? order.createdAt);
  const receiptSummary = computeOrderReceiptSummary(order);
  const paymentStripLabel = receiptSummary.orderDetailPaymentStripLabel;

  const baseTranslatePx = sheetCollapsed ? collapseTravelPx : 0;
  const currentTranslatePx = Math.max(-28, baseTranslatePx + dragOffsetPx);

  const mapCenterOffsetLat = isDesktop ? 0 : sheetCollapsed ? -0.0005 : -0.0022;
  const mapZoom = isDesktop || sheetCollapsed ? 16 : 15;

  const statusCardNode = (
    <div
      className="animate-card-reveal flex items-center justify-between gap-4 rounded-l-[24px] rounded-r-[48px] border py-4 pl-5 pr-3.5 transition-shadow duration-300 sm:py-4.5 sm:pl-6 sm:pr-4"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
        boxShadow: isDesktop
          ? 'var(--shadow-card)'
          : '0 10px 28px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.06)'
      }}
    >
      <div
        key={`${order.status}:${isDeliveryOrder ? rawDeliveryStatus : 'pickup'}`}
        className="animate-section-reveal min-w-0 flex-1"
      >
        <div className="font-display tabular-nums text-[1.625rem] font-extrabold leading-[1.1] tracking-tight sm:text-[1.875rem]">
          {cardCopy.primary}
        </div>
        <div
          className="mt-2 text-[0.9375rem] font-bold leading-snug"
          style={{
            color:
              order.status === 'canceled'
                ? 'var(--signal-danger)'
                : order.status === 'ready_for_pickup' || rawDeliveryStatus === 'delivered'
                  ? 'var(--signal-ready)'
                  : 'var(--text-primary)'
          }}
        >
          {cardCopy.title}
        </div>
        <p
          className="mt-0.5 text-[0.8125rem] leading-snug"
          style={{ color: 'var(--text-secondary)' }}
        >
          {cardCopy.subtitle}
        </p>
      </div>

      <OrderStatusRing
        status={order.status}
        isDelivery={isDeliveryOrder}
        deliveryStatus={rawDeliveryStatus}
      />
    </div>
  );

  const orderDetailsContentNode = (
    <div className="space-y-4">
      {/* Verified Delivery PIN Card */}
      {isDeliveryOrder &&
      !['completed', 'canceled'].includes(order.status) &&
      (order.deliveryPinCode ||
        order.deliveryPinStatus === 'locked' ||
        order.deliveryPinStatus === 'expired') ? (
        <section
          aria-label={t('delivery.handoff_pin')}
          className="surface-card rounded-[20px] border p-4 space-y-2"
          style={{ borderColor: 'var(--accent-primary)' }}
        >
          <div className="flex items-center gap-1.5 text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
            <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('delivery.handoff_pin')}</span>
          </div>
          {order.deliveryPinStatus === 'locked' ? (
            <p className="text-[0.875rem] font-semibold" style={{ color: 'var(--signal-danger)' }}>
              {t('delivery.pin_locked_notice')}
            </p>
          ) : order.deliveryPinStatus === 'expired' ? (
            <p className="text-[0.875rem] font-semibold" style={{ color: 'var(--signal-preparing)' }}>
              {t('delivery.pin_expired_notice')}
            </p>
          ) : (
            <>
              <div
                data-testid="delivery-handoff-pin"
                className="mt-1 font-mono-ticket tabular-nums text-[1.75rem] font-extrabold tracking-[0.18em]"
              >
                {order.deliveryPinCode}
              </div>
              <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                Single-use customer PIN — share this code with your Kampot Coffee driver at handoff (works even if GPS tracking is offline).
              </p>
              {order.deliveryPinExpiresAt ? (
                <p className="tabular-nums text-[0.6875rem]" style={{ color: 'var(--text-secondary)' }}>
                  Valid until {formatShortTime(order.deliveryPinExpiresAt)}
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {/* Verified Pickup PIN & QR Card */}
      {!isDeliveryOrder && order.pickupCredential && order.status === 'ready_for_pickup' ? (
        <section
          aria-label="Pickup verification code"
          className="surface-card rounded-[20px] border p-4 space-y-3"
          style={{ borderColor: 'var(--accent-primary)' }}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Counter Pickup Code</span>
              </div>
              <div className="mt-1 font-mono-ticket tabular-nums text-[1.75rem] font-extrabold tracking-[0.18em]">
                {order.pickupCredential.pinCode ?? '------'}
              </div>
              <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {order.handoffStatus === 'customer_acknowledged'
                  ? 'Shown at counter — awaiting barista scan to complete handoff.'
                  : 'Present this PIN or QR to staff at the pickup counter.'}
              </p>
              <p className="mt-1 tabular-nums text-[0.6875rem]" style={{ color: 'var(--text-secondary)' }}>
                Valid until{' '}
                {formatShortTime(
                  order.pickupCredential.extendedUntilAt ?? order.pickupCredential.expiresAt
                )}
              </p>
            </div>
            {pickupQrMatrix ? (
              <svg
                viewBox={`0 0 ${pickupQrMatrix.length} ${pickupQrMatrix.length}`}
                className="h-24 w-24 shrink-0 rounded-xl bg-white p-1.5 shadow-sm"
                role="img"
                aria-label={`Pickup QR code for order ${order.orderNumber}`}
              >
                {pickupQrMatrix.map((row, r) =>
                  row.map((dark, c) =>
                    dark ? (
                      <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#141C17" />
                    ) : null
                  )
                )}
              </svg>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Active Order Exception / Refund Notice */}
      {order.exceptionStatus && order.exceptionStatus !== 'none' ? (
        <section
          role="status"
          aria-label="Order operational status notice"
          className="rounded-[20px] border p-3.5 text-[0.8125rem]"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div className="font-bold capitalize">
            Order Update: {order.exceptionStatus.replace(/_/g, ' ')}
          </div>
          {order.exceptions && order.exceptions[0] ? (
            <p className="mt-0.5" style={{ color: 'var(--text-secondary)' }}>
              {order.exceptions[0].reason}
            </p>
          ) : null}
        </section>
      ) : null}

      {/* Cash on Delivery Status Banner */}
      {order.isCod ? (
        <section
          role="status"
          aria-label="Cash on Delivery payment status"
          className="rounded-[20px] border p-4 text-[0.875rem]"
          style={{
            backgroundColor:
              order.codStatus === 'handed_over_verified'
                ? 'var(--signal-ready-bg)'
                : 'var(--accent-tint)',
            borderColor:
              order.codStatus === 'handed_over_verified'
                ? 'var(--signal-ready)'
                : 'var(--accent-primary)'
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold">
              Cash on Delivery · {formatUsdCents(order.totalCents)} due at door
            </span>
            <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-[0.75rem] font-semibold text-[#18221D]">
              {order.codStatus === 'handed_over_verified'
                ? 'Cash Handover Verified'
                : order.codStatus === 'collected_by_driver'
                  ? 'Collected by Driver'
                  : 'Pay Cash on Arrival'}
            </span>
          </div>
          <p className="mt-1 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            {order.codStatus === 'handed_over_verified'
              ? 'Driver handed over the collected cash to the branch register and it was verified.'
              : order.codStatus === 'collected_by_driver'
                ? 'Your driver confirmed cash collection upon PIN verification.'
                : 'Please prepare cash for your driver and share your 4-digit delivery PIN at handoff.'}
          </p>
        </section>
      ) : null}

      {/* Pending Payment Action Card */}
      {order.status === 'pending_payment' ? (
        <section className="surface-card rounded-[20px] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div
                className="text-[0.75rem] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Amount due
              </div>
              <div className="tabular-nums text-[1.125rem] font-extrabold">
                {formatUsdCents(order.totalCents)}
              </div>
            </div>
            <div className="text-right">
              <div
                className="text-[0.75rem] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                Est. prep
              </div>
              <div className="inline-flex items-center gap-1 tabular-nums text-[0.8125rem] font-semibold">
                <Clock className="h-3.5 w-3.5" style={{ color: 'var(--text-secondary)' }} aria-hidden="true" />
                <span>~{order.estimatedPrepMinutes ?? 5} min</span>
              </div>
            </div>
          </div>
          <Button
            className="mt-3.5 w-full"
            onClick={() => navigate(buildMerchantPath(`/checkout?orderId=${order.id}`, getActiveMerchantSlug()))}
          >
            Complete Payment · {formatUsdCents(order.totalCents)}
          </Button>
          <p
            className="mt-2 text-center text-[0.75rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            CutLuy KHQR (Real USD) or Stripe Sandbox available at checkout
          </p>
        </section>
      ) : null}

      {/* Barista Issue Alert Banner */}
      {latestBaristaAlert && latestBaristaAlert.note ? (
        <section
          role="status"
          aria-label="Message from your barista"
          className="rounded-[20px] border p-4 space-y-1.5"
          style={{
            backgroundColor: 'var(--signal-preparing-bg)',
            borderColor: 'var(--signal-preparing)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[0.875rem] font-bold" style={{ color: 'var(--signal-preparing)' }}>
              <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Message from Your Barista</span>
            </div>
            <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              {formatShortTime(latestBaristaAlert.createdAt)}
            </span>
          </div>
          <p className="text-[0.9375rem] leading-snug">
            {latestBaristaAlert.note.replace(/^Barista Alert:\s*/i, '')}
          </p>
        </section>
      ) : null}

      {/* Optional Telegram Pickup Alerts Banner */}
      {showTelegramAlertPrompt ? (
        <div className="surface-card flex flex-col gap-3 rounded-[20px] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[0.875rem] font-bold">
                Get notified when your coffee is ready
              </div>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Allow our Telegram bot to message you for #{order.orderNumber}.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={enablingAlerts}
            onClick={() => void handleEnableTelegramAlerts()}
          >
            Enable Alerts
          </Button>
        </div>
      ) : null}

      {/* Foodpanda Order Details (flat, no card background) */}
      <section className="overflow-hidden" aria-label="Order details">
        <div className="px-1 pt-1 pb-4">
          <h1 className="font-display text-[1.1875rem] font-extrabold tracking-tight">
            Order details
          </h1>

          <dl className="mt-4 space-y-4 text-[0.875rem]">
            {/* Order number row with Foodpanda-style light pill */}
            <div className="flex items-center justify-between gap-3">
              <dt style={{ color: 'var(--text-secondary)' }}>Order number</dt>
              <dd>
                <button
                  type="button"
                  onClick={() => void handleCopyOrderNumber(order.orderNumber)}
                  aria-label={`Copy order number ${order.orderNumber}`}
                  className="font-mono-ticket inline-flex min-h-[30px] items-center gap-1.5 rounded-full px-3 py-1 text-[0.75rem] font-bold transition-opacity cursor-pointer hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {copiedOrderNumber ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>#{order.orderNumber}</span>
                </button>
              </dd>
            </div>

            {/* Order from */}
            <div className="space-y-1">
              <dt style={{ color: 'var(--text-secondary)' }}>Order from</dt>
              <dd>
                <button
                  type="button"
                  onClick={() => {
                    if (isDesktop) {
                      setRecenterSignal((n) => n + 1);
                    } else {
                      setSheetCollapsed(true);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-left font-bold underline underline-offset-4 transition-opacity cursor-pointer hover:opacity-80"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <span>{branchTitle}</span>
                </button>
              </dd>
            </div>

            {/* Delivery / Pickup address row with expandable More toggle */}
            {isDeliveryOrder && order.deliveryAddressSnapshot ? (
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-4">
                  <dt className="shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    Delivery address
                  </dt>
                  <dd className="min-w-0 text-right">
                    <span
                      className={addressExpanded ? 'block font-medium' : 'block truncate font-medium'}
                    >
                      {order.deliveryAddressSnapshot.label} — {order.deliveryAddressSnapshot.addressLine}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAddressExpanded((v) => !v)}
                      className="mt-0.5 inline-flex items-center gap-1 text-[0.8125rem] font-bold cursor-pointer"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <span>{addressExpanded ? 'Less' : 'More'}</span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${addressExpanded ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </dd>
                </div>

                <div
                  className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
                  style={{
                    gridTemplateRows: addressExpanded ? '1fr' : '0fr',
                    opacity: addressExpanded ? 1 : 0
                  }}
                >
                  <div className="overflow-hidden">
                    <div
                      className="mt-1 space-y-1.5 rounded-2xl p-3 text-[0.8125rem]"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      {order.deliveryAddressSnapshot.landmark ? (
                        <div style={{ color: 'var(--text-secondary)' }}>
                          Landmark: {order.deliveryAddressSnapshot.landmark}
                        </div>
                      ) : null}
                      {order.deliveryAddressSnapshot.deliveryInstructions ? (
                        <div style={{ color: 'var(--text-secondary)' }}>
                          Instructions: {order.deliveryAddressSnapshot.deliveryInstructions}
                        </div>
                      ) : null}
                      <div style={{ color: 'var(--text-secondary)' }}>
                        {order.deliveryAddressSnapshot.feeRuleDescription} (
                        {order.deliveryAddressSnapshot.distanceKm.toFixed(2)} km straight-line)
                      </div>
                      {deliveryTrackingQuery.data?.driverFirstName ? (
                        <div style={{ color: 'var(--text-primary)' }} className="font-medium">
                          Courier: {deliveryTrackingQuery.data.driverFirstName}
                          {deliveryTrackingQuery.data.vehicleLabel
                            ? ` · ${deliveryTrackingQuery.data.vehicleLabel}`
                            : ''}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            ) : branchAddress ? (
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-4">
                  <dt className="shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    Pickup address
                  </dt>
                  <dd className="min-w-0 text-right">
                    <span
                      className={addressExpanded ? 'block font-medium' : 'block truncate font-medium'}
                    >
                      {branchAddress}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAddressExpanded((v) => !v)}
                      className="mt-0.5 inline-flex items-center gap-1 text-[0.8125rem] font-bold cursor-pointer"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <span>{addressExpanded ? 'Less' : 'More'}</span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${addressExpanded ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </dd>
                </div>

                <div
                  className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
                  style={{
                    gridTemplateRows: addressExpanded ? '1fr' : '0fr',
                    opacity: addressExpanded ? 1 : 0
                  }}
                >
                  <div className="overflow-hidden">
                    <div
                      className="mt-1 space-y-2 rounded-2xl p-3 text-[0.8125rem]"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      {branchHours ? (
                        <div className="flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
                          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{branchHours}</span>
                        </div>
                      ) : null}
                      {branchInstructions ? (
                        <p style={{ color: 'var(--text-secondary)' }}>{branchInstructions}</p>
                      ) : null}
                      <div className="flex items-center gap-2 pt-1">
                        {osmUrl ? (
                          <a
                            href={osmUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 py-1 text-[0.75rem] font-semibold transition-transform active:scale-95"
                            style={{
                              backgroundColor: 'var(--accent-primary)',
                              color: 'var(--on-accent)'
                            }}
                          >
                            <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Directions</span>
                            <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
                          </a>
                        ) : null}
                        <Link
          to={buildMerchantPath('/map', getActiveMerchantSlug())}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3.5 py-1 text-[0.75rem] font-semibold transition-transform active:scale-95"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        >
                          <MapPin className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                          <span>Full Map</span>
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Deliver to / Pickup for */}
            <div className="flex items-baseline justify-between gap-4">
              <dt style={{ color: 'var(--text-secondary)' }}>
                {isDeliveryOrder ? 'Deliver to' : 'Pickup for'}
              </dt>
              <dd className="text-right font-medium">
                {(isDeliveryOrder ? order.deliveryAddressSnapshot?.recipientName : null) || order.pickupName} ·{' '}
                <span className="tabular-nums">{placedDateLabel}</span>
              </dd>
            </div>

            {/* Contact phone */}
            {order.contactPhone ? (
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <dt className="shrink-0" style={{ color: 'var(--text-secondary)' }}>Contact phone</dt>
                <dd className="min-w-0 truncate tabular-nums text-right font-medium">{order.contactPhone}</dd>
              </div>
            ) : null}

            {isDeliveryOrder ? (
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <dt className="shrink-0" style={{ color: 'var(--text-secondary)' }}>{t('delivery.fee')}</dt>
                <dd className="shrink-0 tabular-nums text-right font-medium">
                  {receiptSummary.deliveryFeeCents > 0
                    ? formatUsdCents(receiptSummary.deliveryFeeCents)
                    : 'Free ($0.00)'}
                </dd>
              </div>
            ) : null}

            {/* Total (incl. tax) */}
            <div className="flex min-w-0 items-baseline justify-between gap-3 pt-1">
              <dt className="shrink-0" style={{ color: 'var(--text-secondary)' }}>Total (incl. tax)</dt>
              <dd className="shrink-0 tabular-nums text-[0.9375rem] font-extrabold">
                {formatUsdCents(receiptSummary.netTotalCents)}
                {receiptSummary.checkoutCurrency === 'KHR' && receiptSummary.khrTotalRiel !== null
                  ? ` (${formatMoney(receiptSummary.khrTotalRiel, 'KHR')})`
                  : ''}
              </dd>
            </div>
          </dl>
        </div>

        {/* Foodpanda Collapsible "View details (N items)" Section */}
        <div className="border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => setItemsExpanded((v) => !v)}
            aria-expanded={itemsExpanded}
            className="flex w-full items-center justify-between gap-3 px-1 py-4 text-left transition-colors cursor-pointer hover:opacity-85"
          >
            <span className="text-[0.9375rem] font-bold">
              View details{' '}
              <span className="font-normal" style={{ color: 'var(--text-secondary)' }}>
                ({totalDrinks} {totalDrinks === 1 ? 'item' : 'items'})
              </span>
            </span>
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${itemsExpanded ? 'rotate-180' : ''}`}
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
          </button>

          <div
            className="grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
            style={{
              gridTemplateRows: itemsExpanded ? '1fr' : '0fr',
              opacity: itemsExpanded ? 1 : 0
            }}
          >
            <div className="overflow-hidden">
              <div className="px-1 pb-2">
                <div
                  className="divide-y border-t"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {order.items.map((item, idx) => (
                    <div
                      key={item.id}
                      className="animate-section-reveal flex items-start gap-3 py-3.5"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        animationDelay: `${Math.min(idx, 6) * 45}ms`
                      }}
                    >
                      <span
                        className="mt-0.5 flex h-7 min-w-[28px] shrink-0 items-center justify-center rounded-lg px-1.5 tabular-nums text-[0.75rem] font-extrabold"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--accent-primary)'
                        }}
                      >
                        {item.quantity}x
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="text-[0.9375rem] font-bold leading-snug">
                          {item.productName}
                        </div>
                        {item.options.length > 0 ? (
                          <p
                            className="mt-0.5 text-[0.8125rem] leading-snug"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {item.options.map((o) => o.optionLabel).join(' · ')}
                          </p>
                        ) : null}
                        {item.specialInstructions ? (
                          <p
                            className="mt-1.5 inline-block rounded-lg px-2.5 py-1 text-[0.75rem] font-medium"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          >
                            Note: {item.specialInstructions}
                          </p>
                        ) : null}
                      </div>

                      <span className="shrink-0 tabular-nums text-[0.9375rem] font-semibold">
                        {formatUsdCents(item.lineTotalCents)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Price Breakdown */}
                <div
                  className="space-y-2 border-t pt-3.5 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-secondary)' }}>Subtotal</span>
                    <span className="tabular-nums font-medium">
                      {formatUsdCents(receiptSummary.subtotalCents)}
                    </span>
                  </div>
                  {receiptSummary.discountCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--accent-primary)' }}>Discount</span>
                      <span className="tabular-nums font-medium" style={{ color: 'var(--accent-primary)' }}>
                        -{formatUsdCents(receiptSummary.discountCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.serviceChargeCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--text-secondary)' }}>Service charge</span>
                      <span className="tabular-nums font-medium">
                        +{formatUsdCents(receiptSummary.serviceChargeCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.exclusiveTaxCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--text-secondary)' }}>Tax (exclusive)</span>
                      <span className="tabular-nums font-medium">
                        +{formatUsdCents(receiptSummary.exclusiveTaxCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.inclusiveTaxCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--text-secondary)' }}>Incl. tax included</span>
                      <span className="tabular-nums font-medium">
                        {formatUsdCents(receiptSummary.inclusiveTaxCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.tipCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--text-secondary)' }}>Barista tip</span>
                      <span className="tabular-nums font-medium">
                        +{formatUsdCents(receiptSummary.tipCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.passCoveredCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--accent-primary)' }}>
                        Pass coverage
                        {receiptSummary.passDrinksCovered
                          ? ` (${receiptSummary.passDrinksCovered} drink)`
                          : ''}
                      </span>
                      <span className="tabular-nums font-medium" style={{ color: 'var(--accent-primary)' }}>
                        -{formatUsdCents(receiptSummary.passCoveredCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.loyaltyDiscountCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--accent-primary)' }}>
                        Loyalty points discount
                        {receiptSummary.redeemedPoints ? ` (${receiptSummary.redeemedPoints} pts)` : ''}
                      </span>
                      <span className="tabular-nums font-medium" style={{ color: 'var(--accent-primary)' }}>
                        -{formatUsdCents(receiptSummary.loyaltyDiscountCents)}
                      </span>
                    </div>
                  ) : null}
                  {receiptSummary.unattributedLegacyBenefitCents > 0 ? (
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--accent-primary)' }}>Pass / reward credit</span>
                      <span className="tabular-nums font-medium" style={{ color: 'var(--accent-primary)' }}>
                        -{formatUsdCents(receiptSummary.unattributedLegacyBenefitCents)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between">
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {isDeliveryOrder ? 'Delivery fee' : 'Pickup fee'}
                    </span>
                    <span className="tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      {isDeliveryOrder
                        ? receiptSummary.deliveryFeeCents > 0
                          ? formatUsdCents(receiptSummary.deliveryFeeCents)
                          : 'Free'
                        : 'Free'}
                    </span>
                  </div>
                  <div
                    className="flex items-center justify-between border-t pt-2 font-bold"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <span>Total</span>
                    <span className="tabular-nums">
                      {formatUsdCents(receiptSummary.netTotalCents)}
                      {receiptSummary.checkoutCurrency === 'KHR' && receiptSummary.khrTotalRiel !== null
                        ? ` (${formatMoney(receiptSummary.khrTotalRiel, 'KHR')})`
                        : ''}
                    </span>
                  </div>
                </div>

                {/* Paid With Strip */}
                <div
                  className="mt-3.5 flex min-w-0 items-center justify-between gap-2 rounded-2xl px-3.5 py-3 text-[0.8125rem]"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="flex min-w-0 items-center gap-2 font-semibold">
                    <CreditCard
                      className="h-4 w-4 shrink-0"
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{paymentStripLabel}</span>
                  </div>
                  <span className="shrink-0 tabular-nums font-bold">
                    {formatUsdCents(receiptSummary.netTotalCents)}
                    {receiptSummary.checkoutCurrency === 'KHR' && receiptSummary.khrTotalRiel !== null
                      ? ` (${formatMoney(receiptSummary.khrTotalRiel, 'KHR')})`
                      : ''}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Order Again CTA */}
      <div className="w-full pt-1">
        <ReorderActionButton order={order} fullWidth />
      </div>
    </div>
  );

  return (
    <>
      {isDesktop ? (
        /* DESKTOP (>=768px): Split-Screen Left Order Panel + Right Interactive Live Map */
        <div
          className="no-print grid h-[calc(100dvh-3.5rem-var(--safe-top))] w-full grid-cols-[420px_1fr] overflow-hidden lg:grid-cols-[468px_1fr]"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            height: 'var(--viewport-content-height, calc(100dvh - 3.5rem - var(--safe-top)))'
          }}
        >
          {/* Left Order Details Panel */}
          <aside
            className="fp-panel-enter flex h-full flex-col overflow-hidden border-r"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div className="flex-1 overflow-y-auto px-6 py-5">
              {/* Desktop Panel Top Bar */}
              <div className="mb-4 flex items-center justify-between gap-3">
                <Link
                  to={buildMerchantPath('/orders', getActiveMerchantSlug())}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[0.875rem] font-semibold transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Orders</span>
                </Link>

                <button
                  type="button"
                  onClick={() => setReceiptOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-4 py-1.5 text-[0.875rem] font-bold transition-transform cursor-pointer hover:opacity-90 active:scale-95"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <ReceiptText
                    className="h-4 w-4"
                    style={{ color: 'var(--accent-primary)' }}
                    aria-hidden="true"
                  />
                  <span>Receipt</span>
                </button>
              </div>

              {/* Foodpanda Status Card */}
              <div className="mb-5">{statusCardNode}</div>

              {/* Order Details Stack */}
              <div className="pb-6">{orderDetailsContentNode}</div>
            </div>

            {!isDeliveryOrder && order.status === 'ready_for_pickup' ? (
              <div
                className="chrome-bar-bottom shrink-0 border-t px-6 py-3.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <SlideToConfirmPickup
                  compact
                  orderNumber={order.orderNumber}
                  loading={confirmPickupMutation.isPending}
                  onConfirm={() => confirmPickupMutation.mutate()}
                />
              </div>
            ) : null}
          </aside>

          {/* Right Full-Height Interactive Map Pane */}
          <div
            className="relative h-full w-full overflow-hidden"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            {isDeliveryOrder && deliveryTrackingQuery.data ? (
              <OrderDeliveryMap
                tracking={deliveryTrackingQuery.data}
                refreshing={deliveryTrackingQuery.isFetching}
                overlayTopClass="left-5 top-5"
                onManualRefresh={() => void deliveryTrackingQuery.refetch()}
              />
            ) : hasMapCoords && matchedBranch ? (
              <OrderPickupMap
                latitude={matchedBranch.latitude}
                longitude={matchedBranch.longitude}
                branchName={branchTitle}
                centerOffsetLat={mapCenterOffsetLat}
                zoom={mapZoom}
                recenterSignal={recenterSignal}
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center p-8 text-center"
                style={{
                  background:
                    'radial-gradient(circle at 50% 45%, var(--accent-tint), transparent 60%), var(--bg-subtle)'
                }}
              >
                <div className="max-w-xs space-y-2">
                  <MapPin
                    className="mx-auto h-8 w-8"
                    style={{ color: 'var(--accent-primary)' }}
                    aria-hidden="true"
                  />
                  <div className="text-[1rem] font-bold">{branchTitle}</div>
                  {branchAddress ? (
                    <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                      {branchAddress}
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            {/* Floating Recenter Button */}
            {hasMapCoords ? (
              <button
                type="button"
                onClick={() => setRecenterSignal((n) => n + 1)}
                aria-label="Recenter map on pickup branch"
                className="chrome-bar-bottom absolute right-5 top-5 z-20 flex h-10 w-10 items-center justify-center rounded-xl border shadow-md transition-transform cursor-pointer hover:opacity-95 active:scale-95"
                style={{
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <Crosshair className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}

            {/* Floating Pickup Branch Summary Bar Over Map Bottom */}
            <div
              className="animate-card-reveal chrome-bar-bottom absolute inset-x-5 bottom-5 z-20 mx-auto flex max-w-lg items-center justify-between gap-4 rounded-2xl border px-4 py-3 shadow-lg"
              style={{
                borderColor: 'var(--border-subtle)',
                animationDelay: '120ms'
              }}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[0.875rem] font-bold">{branchTitle}</div>
                  {branchAddress ? (
                    <div
                      className="truncate text-[0.75rem]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {branchAddress}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {osmUrl ? (
                  <a
                    href={osmUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--accent-primary)',
                      color: 'var(--on-accent)'
                    }}
                  >
                    <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Directions</span>
                    <ExternalLink className="h-3 w-3 opacity-80" aria-hidden="true" />
                  </a>
                ) : null}
                <Link
                  to={buildMerchantPath('/map', getActiveMerchantSlug())}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-opacity hover:opacity-90"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <span>Full Map</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* MOBILE (<768px): Full-Viewport Interactive Map + Pull-Down Order Detail Sheet */
        <div
          ref={containerRef}
          className="no-print relative h-[calc(100dvh-3.5rem-var(--safe-top))] w-full overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            height: 'var(--viewport-content-height, calc(100dvh - 3.5rem - var(--safe-top)))'
          }}
        >
          {/* Full-Viewport Interactive Map Behind the Order Detail Sheet */}
          <div className="absolute inset-0 z-0">
            {isDeliveryOrder && deliveryTrackingQuery.data ? (
              <OrderDeliveryMap
                tracking={deliveryTrackingQuery.data}
                refreshing={deliveryTrackingQuery.isFetching}
                overlayTopClass="left-4 top-[64px]"
                onManualRefresh={() => void deliveryTrackingQuery.refetch()}
              />
            ) : hasMapCoords && matchedBranch ? (
              <OrderPickupMap
                latitude={matchedBranch.latitude}
                longitude={matchedBranch.longitude}
                branchName={branchTitle}
                centerOffsetLat={mapCenterOffsetLat}
                zoom={mapZoom}
                recenterSignal={recenterSignal}
              />
            ) : (
              <div
                className="h-full w-full"
                style={{
                  background:
                    'radial-gradient(circle at 30% 25%, var(--accent-tint), transparent 60%), var(--bg-subtle)'
                }}
              />
            )}
          </div>

          {/* Top Floating Controls Over the Map (Back + Receipt) */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 mx-auto flex max-w-xl items-center justify-between gap-3 px-4 pt-3.5">
            {!isTelegram ? (
              <Link
                to={buildMerchantPath('/orders', getActiveMerchantSlug())}
                aria-label="Back to orders"
                className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full border shadow-md transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </Link>
            ) : (
              <span />
            )}

            <div className="pointer-events-auto flex items-center gap-2">
              {sheetCollapsed && hasMapCoords ? (
                <button
                  type="button"
                  onClick={() => setRecenterSignal((n) => n + 1)}
                  aria-label="Recenter map on pickup branch"
                  className="flex h-[38px] w-[38px] items-center justify-center rounded-full border shadow-md transition-transform cursor-pointer active:scale-95"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <Crosshair className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setReceiptOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-4 py-1.5 text-[0.875rem] font-bold shadow-md transition-transform cursor-pointer hover:opacity-95 active:scale-95"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <ReceiptText
                  className="h-4 w-4"
                  style={{ color: 'var(--accent-primary)' }}
                  aria-hidden="true"
                />
                <span>Receipt</span>
              </button>
            </div>
          </div>

          {/* Draggable Pull-Down Order Detail Sheet */}
          <div
            className={`fp-sheet-enter absolute inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-xl flex-col overflow-hidden ${
              isDragging
                ? ''
                : 'transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none'
            }`}
            style={{
              top: `${mobileSheetTopOffset}px`,
              transform: `translate3d(0, ${currentTranslatePx}px, 0)`
            }}
          >
            {/* Drag Handle + Floating Foodpanda Status Card (Drag Zone) */}
            <div
              ref={dragHeaderRef}
              onPointerDown={handleHandlePointerDown}
              className="shrink-0 touch-none select-none px-4 pb-3 pt-1 cursor-grab active:cursor-grabbing"
              role="region"
              aria-label="Drag handle to pull down order details and view map"
            >
              <div className="mb-2 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => setSheetCollapsed((prev) => !prev)}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded-full border px-3 py-0.5 text-[0.6875rem] font-semibold shadow-sm transition-transform cursor-pointer active:scale-95"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  {sheetCollapsed ? (
                    <>
                      <ChevronUp className="fp-chevron-nudge h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pull up for order details</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="fp-chevron-nudge h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pull down to view map</span>
                    </>
                  )}
                </button>
              </div>

              {statusCardNode}
            </div>

            {/* Sheet Card Container with Fixed Non-Scrolling Grabber + Inner Scrollable Body */}
            <div
              onPointerDown={sheetCollapsed ? handleHandlePointerDown : undefined}
              className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-[28px] border-t shadow-[0_-8px_28px_rgba(0,0,0,0.08)] transition-opacity duration-200 ${
                sheetCollapsed && !isDragging
                  ? 'pointer-events-none opacity-0'
                  : 'opacity-100'
              }`}
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)'
              }}
            >
              {/* Fixed top sheet grabber bar */}
              <div
                onPointerDown={handleHandlePointerDown}
                className="shrink-0 touch-none pt-2.5 pb-1.5 cursor-grab active:cursor-grabbing"
                aria-hidden="true"
              >
                <div className="mx-auto flex w-16 justify-center py-1">
                  <span
                    className="h-1 w-10 rounded-full"
                    style={{ backgroundColor: 'var(--border-subtle)' }}
                  />
                </div>
              </div>

              <div
                ref={sheetScrollRef}
                className="w-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-1"
                style={{
                  paddingBottom:
                    !isDeliveryOrder && order.status === 'ready_for_pickup'
                      ? 'calc(6.5rem + var(--safe-bottom))'
                      : 'calc(1.75rem + var(--safe-bottom))'
                }}
              >
                {orderDetailsContentNode}
              </div>
            </div>
          </div>

          {/* Floating Bottom Slide-to-Confirm Pickup Bar (Thumb-reachable whether sheet is expanded or collapsed) */}
          {!isDeliveryOrder && order.status === 'ready_for_pickup' ? (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 z-30 mx-auto max-w-xl px-4 pt-3"
              style={{ paddingBottom: 'calc(0.875rem + var(--safe-bottom))' }}
            >
              <div
                className="chrome-bar-bottom pointer-events-auto rounded-full border p-1.5 shadow-xl"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <SlideToConfirmPickup
                  compact
                  orderNumber={order.orderNumber}
                  loading={confirmPickupMutation.isPending}
                  onConfirm={() => confirmPickupMutation.mutate()}
                />
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Thermal Receipt Popup with Printing Animation */}
      <ModalDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        title={`Receipt · #${order.orderNumber}`}
        description={
          isDeliveryOrder
            ? 'Digital receipt for your Kampot Coffee delivery order.'
            : 'Show this digital ticket at the pickup counter.'
        }
        maxWidthClass="max-w-md"
      >
        <ReceiptPrinter order={order} store={store} autoAnimate />
      </ModalDialog>
    </>
  );
}
