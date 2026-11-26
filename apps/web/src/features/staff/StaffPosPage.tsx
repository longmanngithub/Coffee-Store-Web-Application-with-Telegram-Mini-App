import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Fuse from 'fuse.js';
import {
  Banknote,
  Calculator,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  Plus,
  QrCode,
  Receipt,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  convertUsdCentsToKhrRiel,
  formatUsdCents,
  type CutluyPaymentResponseDto,
  type OrderDto,
  type OrderReceiptInvoiceDto,
  type ProductSummaryDto,
  type SupportedCurrency
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { InlineListSkeleton, Skeleton } from '../../design-system/PageSkeletons.js';
import { QuantityStepper } from '../../design-system/QuantityStepper.js';
import { ReceiptPrinter } from '../../design-system/ReceiptPrinter.js';
import { StaffPageHeader, StaffSubTabs } from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';
import { encodeQrMatrix } from '../../lib/qrcode.js';
import {
  DrinkConfiguratorPanel,
  computeDrinkConfiguration,
  computeVisibleGroups,
  getInitialSelections,
  getServingBadgeLabel,
  isFoodProduct,
  nextSelectionsOnOptionClick
} from '../menu/DrinkConfiguratorPanel.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';

const FOOD_CATEGORY_SLUGS = new Set([
  'croissants-viennoiserie',
  'bakery-cakes',
  'savory-grab-go',
  'breakfast-hot',
  'lunch-sandwiches',
  'sweet-treats',
  'oatmeal-yogurt-bowls'
]);

function isFoodCategorySlug(slug: string): boolean {
  return FOOD_CATEGORY_SLUGS.has(slug);
}

type PosPaymentMethod = 'cash' | 'cutluy_khqr' | 'unpaid_hold';

interface PosCartLine {
  lineKey: string;
  product: ProductSummaryDto;
  quantity: number;
  optionValueIds?: string[];
  optionQuantities?: Record<string, number>;
  selectedSummary?: string;
  unitTotalCents?: number;
  specialInstructions?: string;
}

export function StaffPosPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const branchCtx = useOptionalStaffBranch();

  const [tab, setTab] = useState<'pos' | 'registers'>('pos');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [menuKind, setMenuKind] = useState<'all' | 'drinks' | 'food'>('all');
  const [selectedCategorySlug, setSelectedCategorySlug] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [pickupName, setPickupName] = useState('Walk-in Guest');
  const [contactPhone, setContactPhone] = useState('');
  const [checkoutCurrency, setCheckoutCurrency] = useState<SupportedCurrency>('USD');
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>('cash');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [selectedRegisterSessionId, setSelectedRegisterSessionId] = useState('');
  const [posCheckoutError, setPosCheckoutError] = useState<string | null>(null);
  const [cartLines, setCartLines] = useState<PosCartLine[]>([]);

  // Customization, CutLuy & Receipt modals
  const [customizingTarget, setCustomizingTarget] = useState<{
    product: ProductSummaryDto;
    lineKey?: string;
    initialOptionIds?: string[];
    initialQuantity?: number;
    initialInstructions?: string;
  } | null>(null);
  const [cutluyModal, setCutluyModal] = useState<{
    order: OrderDto;
    receipt: OrderReceiptInvoiceDto;
    payment: CutluyPaymentResponseDto;
  } | null>(null);
  const [receiptModal, setReceiptModal] = useState<{
    order: OrderDto;
    cashTender?: {
      receivedCents: number;
      changeDueCents: number;
      receivedMinor: number;
      changeDueMinor: number;
      currency: SupportedCurrency;
    } | null;
  } | null>(null);

  // Register controls & initial gate prompt
  const [registerCode, setRegisterCode] = useState('REG-1');
  const [openingFloatUsd, setOpeningFloatUsd] = useState('50.00');
  const [registerGateDismissed, setRegisterGateDismissed] = useState(false);
  const [manualOpenRegisterDialog, setManualOpenRegisterDialog] = useState(false);
  const [movementType, setMovementType] = useState<'paid_in' | 'paid_out' | 'drop_to_safe'>('paid_in');
  const [movementAmountUsd, setMovementAmountUsd] = useState('10.00');
  const [movementReason, setMovementReason] = useState('');
  const [closeSessionId, setCloseSessionId] = useState<string | null>(null);
  const [countedCashUsd, setCountedCashUsd] = useState('');
  const [closeNote, setCloseNote] = useState('');
  const [approveSessionId, setApproveSessionId] = useState<string | null>(null);
  const [approvalNote, setApprovalNote] = useState('');

  const locationsQuery = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.locations.list()
  });

  const branches =
    branchCtx && branchCtx.branches.length > 0
      ? branchCtx.branches
      : (locationsQuery.data?.locations ?? []);
  const activeBranchId =
    branchCtx?.activeBranchId ||
    selectedBranchId ||
    branches.find((b) => b.isDefault)?.id ||
    branches[0]?.id ||
    '';
  useInventoryLiveSync(true, activeBranchId || null);

  useEffect(() => {
    setRegisterGateDismissed(false);
  }, [activeBranchId]);

  const menuQuery = useQuery({
    queryKey: ['menu', activeBranchId],
    queryFn: () => api.menu.list({ branchId: activeBranchId || undefined }),
    enabled: Boolean(activeBranchId)
  });

  const sessionsQuery = useQuery({
    queryKey: ['staff-registers', activeBranchId],
    queryFn: () => api.staffRegisters.listSessions(activeBranchId || undefined),
    enabled: Boolean(activeBranchId)
  });

  const reconciliationQuery = useQuery({
    queryKey: ['staff-reconciliation', activeBranchId],
    queryFn: () => api.staffPos.reconciliation(activeBranchId || undefined),
    enabled: Boolean(activeBranchId)
  });

  const cutluyPollQuery = useQuery({
    queryKey: ['pos-cutluy-status', cutluyModal?.order.id],
    queryFn: () => api.staffPos.getCutluyStatus(cutluyModal!.order.id),
    enabled: Boolean(cutluyModal?.order.id),
    refetchInterval: cutluyModal ? 2500 : false
  });

  useEffect(() => {
    if (!cutluyModal || !cutluyPollQuery.data) return;
    if (cutluyPollQuery.data.order.status === 'paid') {
      const paidOrder = cutluyPollQuery.data.order;
      setCutluyModal(null);
      setReceiptModal({ order: paidOrder, cashTender: null });
      showToast(`CutLuy KHQR confirmed for ${paidOrder.orderNumber}`);
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      void qc.invalidateQueries({ queryKey: ['staff-reconciliation'] });
      invalidateInventoryAndAvailabilityQueries(qc);
    }
  }, [cutluyModal, cutluyPollQuery.data, qc, showToast]);

  const parsedCashTender = useMemo(() => {
    if (paymentMethod !== 'cash' || !cashReceivedInput.trim()) return null;
    const rawNum = Number(cashReceivedInput);
    if (!Number.isFinite(rawNum) || rawNum < 0) return null;
    if (checkoutCurrency === 'KHR') {
      return { minor: Math.round(rawNum), cents: undefined };
    }
    return { minor: undefined, cents: Math.round(rawNum * 100) };
  }, [cashReceivedInput, checkoutCurrency, paymentMethod]);

  const createPosOrderMutation = useMutation({
    mutationFn: () =>
      api.staffPos.createOrder({
        branchId: activeBranchId,
        pickupName: pickupName.trim() || 'Walk-in Guest',
        ...(contactPhone.trim() ? { contactPhone: contactPhone.trim() } : {}),
        checkoutCurrency,
        paymentMethod,
        ...(paymentMethod === 'cash' && activeOpenSession
          ? { registerSessionId: activeOpenSession.id }
          : {}),
        ...(parsedCashTender?.cents !== undefined ? { cashReceivedCents: parsedCashTender.cents } : {}),
        ...(parsedCashTender?.minor !== undefined ? { cashReceivedMinor: parsedCashTender.minor } : {}),
        items: cartLines.map((l) => ({
          productId: l.product.id,
          quantity: l.quantity,
          ...(l.optionValueIds && l.optionValueIds.length > 0
            ? { optionValueIds: l.optionValueIds }
            : {}),
          ...(l.optionQuantities && Object.keys(l.optionQuantities).length > 0
            ? { optionQuantities: l.optionQuantities }
            : {}),
          ...(l.specialInstructions ? { specialInstructions: l.specialInstructions } : {})
        }))
      }),
    onSuccess: (res) => {
      setPosCheckoutError(null);
      showToast(`Counter order ${res.order.orderNumber} created (${res.receipt.receiptNumber})`);
      setCartLines([]);
      setCashReceivedInput('');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
      void qc.invalidateQueries({ queryKey: ['staff-reconciliation'] });
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('staff_pos_order');
      if (res.cutluyPayment) {
        setCutluyModal({
          order: res.order,
          receipt: res.receipt,
          payment: res.cutluyPayment
        });
      } else if (res.order.status === 'paid') {
        setReceiptModal({
          order: res.order,
          cashTender: res.cashTender ?? null
        });
      }
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to place POS order.';
      setPosCheckoutError(msg);
      showToast(msg, 'error');
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
    }
  });

  const openSessionMutation = useMutation({
    mutationFn: () =>
      api.staffRegisters.openSession({
        branchId: activeBranchId,
        registerCode: registerCode.trim() || 'REG-1',
        openingFloatCents: Math.max(0, Math.round(Number(openingFloatUsd || '0') * 100)),
        note: 'Counter shift opened'
      }),
    onSuccess: () => {
      showToast('Cash register session opened');
      setManualOpenRegisterDialog(false);
      setRegisterGateDismissed(false);
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to open register.', 'error');
    }
  });

  const movementMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.staffRegisters.addMovement(sessionId, {
        movementType,
        amountCents: Math.max(1, Math.round(Number(movementAmountUsd || '0') * 100)),
        reason: movementReason.trim()
      }),
    onSuccess: () => {
      showToast('Cash movement recorded');
      setMovementReason('');
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to record movement.', 'error');
    }
  });

  const closeSessionMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.staffRegisters.closeSession(sessionId, {
        countedCashCents: Math.max(0, Math.round(Number(countedCashUsd || '0') * 100)),
        closeNote: closeNote.trim() || undefined
      }),
    onSuccess: (res) => {
      showToast(
        res.session.discrepancyCents === 0
          ? 'Register closed — balanced'
          : `Register closed with discrepancy (${formatUsdCents(res.session.discrepancyCents ?? 0)})`
      );
      setCloseSessionId(null);
      setCountedCashUsd('');
      setCloseNote('');
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to close register.', 'error');
    }
  });

  const approveDiscrepancyMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.staffRegisters.approveDiscrepancy(sessionId, {
        approvalNote: approvalNote.trim()
      }),
    onSuccess: () => {
      showToast('Register discrepancy approved');
      setApproveSessionId(null);
      setApprovalNote('');
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to approve discrepancy.', 'error');
    }
  });

  const allProducts = useMemo(
    () => (menuQuery.data?.products ?? []).filter((p) => p.isAvailable),
    [menuQuery.data?.products]
  );

  const visibleCategories = useMemo(() => {
    const cats = menuQuery.data?.categories ?? [];
    if (menuKind === 'drinks') return cats.filter((c) => !isFoodCategorySlug(c.slug));
    if (menuKind === 'food') return cats.filter((c) => isFoodCategorySlug(c.slug));
    return cats;
  }, [menuKind, menuQuery.data?.categories]);

  const fuse = useMemo(
    () =>
      new Fuse(allProducts, {
        keys: ['name', 'categoryName', 'description'],
        threshold: 0.35
      }),
    [allProducts]
  );

  const products = useMemo(() => {
    const trimmed = searchQuery.trim();
    const searched = trimmed ? fuse.search(trimmed).map((r) => r.item) : allProducts;
    return searched.filter((p) => {
      if (menuKind === 'drinks' && isFoodCategorySlug(p.categorySlug)) return false;
      if (menuKind === 'food' && !isFoodCategorySlug(p.categorySlug)) return false;
      if (selectedCategorySlug !== 'all' && p.categorySlug !== selectedCategorySlug) return false;
      return true;
    });
  }, [allProducts, fuse, menuKind, searchQuery, selectedCategorySlug]);

  const estimatedTotalCents = useMemo(
    () =>
      cartLines.reduce(
        (sum, l) =>
          sum + (l.unitTotalCents ?? l.product.scheduledPriceCents ?? l.product.basePriceCents) * l.quantity,
        0
      ),
    [cartLines]
  );

  const exchangeRateKhr = 4100;
  const estimatedTotalKhr = useMemo(
    () => convertUsdCentsToKhrRiel(estimatedTotalCents, exchangeRateKhr, 100),
    [estimatedTotalCents]
  );

  const cashComparison = useMemo(() => {
    if (!parsedCashTender) return null;
    if (checkoutCurrency === 'KHR' && parsedCashTender.minor !== undefined) {
      const diff = parsedCashTender.minor - estimatedTotalKhr;
      return {
        isShort: diff < 0,
        displayDiff: `${Math.abs(diff).toLocaleString()} ៛`,
        shortfallAmount: Math.abs(diff)
      };
    }
    if (parsedCashTender.cents !== undefined) {
      const diff = parsedCashTender.cents - estimatedTotalCents;
      return {
        isShort: diff < 0,
        displayDiff: formatUsdCents(Math.abs(diff)),
        shortfallAmount: Math.abs(diff)
      };
    }
    return null;
  }, [checkoutCurrency, estimatedTotalCents, estimatedTotalKhr, parsedCashTender]);

  function addQuickItemToCart(product: ProductSummaryDto) {
    setCartLines((prev) => {
      const idx = prev.findIndex((i) => i.lineKey === product.id);
      if (idx >= 0) {
        return prev.map((item, i) =>
          i === idx ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { lineKey: product.id, product, quantity: 1 }];
    });
  }

  function upsertCustomizedLine(params: {
    product: ProductSummaryDto;
    lineKey?: string;
    quantity?: number;
    optionValueIds: string[];
    selectedSummary: string;
    unitTotalCents: number;
    specialInstructions: string;
  }) {
    const trimmedNotes = params.specialInstructions.trim();
    const sortedIds = [...params.optionValueIds].sort();
    const qtyToAdd = Math.max(1, params.quantity ?? 1);
    const computedKey = `${params.product.id}::${sortedIds.join(',')}::${trimmedNotes}`;

    setCartLines((prev) => {
      if (params.lineKey) {
        const existingIdx = prev.findIndex((l) => l.lineKey === params.lineKey);
        if (existingIdx >= 0) {
          return prev.map((item, idx) =>
            idx === existingIdx
              ? {
                  ...item,
                  lineKey: computedKey,
                  quantity: qtyToAdd,
                  optionValueIds: sortedIds,
                  selectedSummary: params.selectedSummary,
                  unitTotalCents: params.unitTotalCents,
                  specialInstructions: trimmedNotes || undefined
                }
              : item
          );
        }
      }
      const sameIdx = prev.findIndex((l) => l.lineKey === computedKey);
      if (sameIdx >= 0) {
        return prev.map((item, idx) =>
          idx === sameIdx ? { ...item, quantity: item.quantity + qtyToAdd } : item
        );
      }
      return [
        ...prev,
        {
          lineKey: computedKey,
          product: params.product,
          quantity: qtyToAdd,
          optionValueIds: sortedIds,
          selectedSummary: params.selectedSummary,
          unitTotalCents: params.unitTotalCents,
          specialInstructions: trimmedNotes || undefined
        }
      ];
    });
    setCustomizingTarget(null);
  }

  const sessions = sessionsQuery.data?.sessions ?? [];
  const openSessions = sessions.filter((s) => s.status === 'open');
  const openSession =
    openSessions.find((s) => s.id === selectedRegisterSessionId) ?? openSessions[0];
  const activeOpenSession = openSession;
  const recon = reconciliationQuery.data?.reconciliation;
  const shouldShowOpenRegisterPrompt =
    manualOpenRegisterDialog ||
    (tab === 'pos' &&
      Boolean(activeBranchId) &&
      !sessionsQuery.isLoading &&
      !sessionsQuery.isError &&
      openSessions.length === 0 &&
      !registerGateDismissed);

  return (
    <div className="w-full space-y-6">
      <StaffPageHeader
        title="Counter POS &amp; Cash Registers"
        subtitle="Enter walk-in orders with drink/food customization, CutLuy KHQR scan-to-pay, cash change calculation, and register reconciliation."
        actions={
          branches.length > 0 ? (
            <div className="min-w-[240px]">
              <AnimatedSelect
                aria-label="Select branch for POS"
                size="sm"
                disabled={Boolean(branchCtx?.isLocked)}
                value={activeBranchId}
                onChange={setSelectedBranchId}
                options={branches.map((b) => ({ value: b.id, label: b.name }))}
              />
            </div>
          ) : null
        }
      />

      <StaffSubTabs
        ariaLabel="Counter POS sections"
        activeTab={tab}
        onChange={setTab}
        tabs={[
          { id: 'pos', label: 'Counter POS', icon: Receipt },
          { id: 'registers', label: 'Registers & Reconciliation', icon: Calculator }
        ]}
      />

      {tab === 'pos' ? (
        <div className="space-y-4">
          {!sessionsQuery.isLoading && openSessions.length === 0 ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
              style={{
                backgroundColor: 'var(--signal-preparing-bg)',
                borderColor: 'var(--signal-preparing)',
                color: 'var(--text-primary)'
              }}
            >
              <div className="min-w-0 text-[0.875rem]">
                <span className="font-bold">Register Not Opened:</span>{' '}
                <span style={{ color: 'var(--text-secondary)' }}>
                  Open a shift cash register before taking cash orders at the counter.
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                className="min-h-[40px] shrink-0"
                onClick={() => setManualOpenRegisterDialog(true)}
              >
                Open Register
              </Button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
            {/* Image-Forward Touch-First Product Grid */}
            <section className="space-y-4 xl:col-span-7">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex shrink-0 items-center gap-2.5">
                  <h2 className="whitespace-nowrap text-[1.0625rem] font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                    Branch Menu
                  </h2>
                  <span
                    className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[0.75rem] font-semibold tabular-nums"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {products.length} items
                  </span>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search drinks or food…"
                    aria-label="Search POS catalog"
                    className="min-h-[44px] w-full rounded-full border pl-10 pr-9 text-[0.875rem]"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      aria-label="Clear POS search"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div
                  className="no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full p-1"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  {(
                    [
                      { id: 'all', label: `All (${allProducts.length})` },
                      {
                        id: 'drinks',
                        label: `Drinks (${allProducts.filter((p) => !isFoodCategorySlug(p.categorySlug)).length})`
                      },
                      {
                        id: 'food',
                        label: `Food (${allProducts.filter((p) => isFoodCategorySlug(p.categorySlug)).length})`
                      }
                    ] as const
                  ).map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      onClick={() => {
                        setMenuKind(k.id);
                        setSelectedCategorySlug('all');
                      }}
                      className="min-h-[40px] shrink-0 whitespace-nowrap rounded-full px-3.5 text-[0.8125rem] font-semibold transition-all duration-150 cursor-pointer active:scale-[0.98]"
                      style={{
                        backgroundColor: menuKind === k.id ? 'var(--bg-surface)' : 'transparent',
                        color: menuKind === k.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                        boxShadow: menuKind === k.id ? 'var(--shadow-card)' : 'none'
                      }}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {visibleCategories.length > 0 ? (
              <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategorySlug('all')}
                  className="min-h-[44px] shrink-0 rounded-full px-4 text-[0.8125rem] font-semibold cursor-pointer active:scale-[0.97]"
                  style={{
                    backgroundColor:
                      selectedCategorySlug === 'all' ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                    color: selectedCategorySlug === 'all' ? 'var(--on-accent)' : 'var(--text-primary)'
                  }}
                >
                  All Categories
                </button>
                {visibleCategories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategorySlug(cat.slug)}
                    className="min-h-[44px] shrink-0 rounded-full px-4 text-[0.8125rem] font-semibold cursor-pointer active:scale-[0.97]"
                    style={{
                      backgroundColor:
                        selectedCategorySlug === cat.slug
                          ? 'var(--accent-primary)'
                          : 'var(--bg-subtle)',
                      color:
                        selectedCategorySlug === cat.slug ? 'var(--on-accent)' : 'var(--text-primary)'
                    }}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>
            ) : null}

            {menuQuery.isLoading ? (
              <div
                role="status"
                aria-busy="true"
                aria-label="Loading branch menu"
                className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-4"
              >
                {Array.from({ length: 8 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="surface-card space-y-2.5 rounded-2xl border p-2.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Skeleton className="aspect-[4/3] w-full rounded-xl" />
                    <div className="flex items-end justify-between gap-2">
                      <div className="flex-1 space-y-1.5">
                        <Skeleton className="h-4 w-4/5 rounded-md" />
                        <Skeleton className="h-3 w-1/2 rounded-md" />
                      </div>
                      <Skeleton className="h-11 w-11 shrink-0 rounded-xl" />
                    </div>
                  </div>
                ))}
              </div>
            ) : menuQuery.isError ? (
              <ErrorBanner title="Menu unavailable" message="Unable to load branch catalog." />
            ) : products.length === 0 ? (
              <EmptyState
                title="No matching menu items"
                message="Try clearing the search query or switching categories."
              />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-4">
                {products.map((p) => {
                  const unitPrice = p.scheduledPriceCents ?? p.basePriceCents;
                  return (
                    <div
                      key={p.id}
                      className="surface-card group relative flex flex-col overflow-hidden rounded-2xl border p-2.5 transition-all hover:shadow-md"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <button
                        type="button"
                        aria-label={`Customize ${p.name}`}
                        data-testid={`customize-${p.id}`}
                        onClick={() => setCustomizingTarget({ product: p })}
                        className="flex flex-1 flex-col text-left transition-transform active:scale-[0.98] cursor-pointer"
                      >
                        <div className="relative w-full overflow-hidden rounded-xl">
                          <DrinkImage
                            src={p.imagePath}
                            alt={p.name}
                            className="aspect-[4/3] w-full rounded-xl"
                          />
                          <span
                            className="pointer-events-none absolute bottom-2 left-2 rounded-full px-2.5 py-0.5 text-[0.75rem] font-extrabold tabular-nums backdrop-blur-md shadow-sm"
                            style={{
                              backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
                              color: 'var(--price-accent)'
                            }}
                          >
                            {formatUsdCents(unitPrice)}
                          </span>
                        </div>
                        <div className="mt-2.5 min-w-0 pr-12">
                          <div className="line-clamp-2 text-[0.9375rem] font-bold leading-snug">
                            {p.name}
                          </div>
                          <div
                            className="mt-0.5 truncate text-[0.75rem]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {p.categoryName}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        aria-label={`Quick add ${p.name}`}
                        title={`Quick add ${p.name} to ticket`}
                        onClick={() => addQuickItemToCart(p)}
                        className="absolute bottom-2.5 right-2.5 flex min-h-[44px] min-w-[44px] flex-col items-center justify-center rounded-xl border font-bold shadow-sm transition-all hover:scale-[1.03] active:scale-95 cursor-pointer"
                        style={{
                          borderColor: 'var(--accent-primary)',
                          backgroundColor: 'var(--accent-tint)',
                          color: 'var(--accent-primary)'
                        }}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        <span className="text-[0.625rem] leading-none">1×</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Sticky Counter Ticket & Settlement */}
          <section
            className="surface-card h-fit space-y-4 rounded-3xl border p-5 xl:sticky xl:top-6 xl:col-span-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[1.0625rem] font-bold">Counter Ticket</h2>
              {openSession ? (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                  style={{ backgroundColor: 'var(--signal-ready-bg)', color: 'var(--signal-ready)' }}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{openSession.registerCode} Open</span>
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                  style={{ backgroundColor: 'var(--signal-preparing-bg)', color: 'var(--signal-preparing)' }}
                >
                  No Register Open
                </span>
              )}
            </div>

            {cartLines.length === 0 ? (
              <p className="py-6 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                Tap drinks or food items on the left to add them, or click Customize for milk, ice, or sugar options.
              </p>
            ) : (
              <div className="space-y-2.5 border-y py-3" style={{ borderColor: 'var(--border-subtle)' }}>
                {cartLines.map((line) => {
                  const unitCents =
                    line.unitTotalCents ?? line.product.scheduledPriceCents ?? line.product.basePriceCents;
                  return (
                    <div key={line.lineKey} className="flex items-start justify-between gap-2 text-[0.875rem]">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold">
                          {line.quantity}× {line.product.name}
                        </div>
                        {line.selectedSummary ? (
                          <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {line.selectedSummary}
                          </div>
                        ) : null}
                        {line.specialInstructions ? (
                          <div className="text-[0.75rem] italic" style={{ color: 'var(--text-secondary)' }}>
                            Note: {line.specialInstructions}
                          </div>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="tabular-nums font-semibold">
                          {formatUsdCents(unitCents * line.quantity)}
                        </span>
                        <button
                          type="button"
                          title={`Customize ${line.product.name}`}
                          onClick={() =>
                            setCustomizingTarget({
                              product: line.product,
                              lineKey: line.lineKey,
                              initialOptionIds: line.optionValueIds,
                              initialQuantity: line.quantity,
                              initialInstructions: line.specialInstructions
                            })
                          }
                          className="flex h-10 w-10 items-center justify-center rounded-xl border cursor-pointer active:scale-95"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCartLines((prev) =>
                              prev
                                .map((l) =>
                                  l.lineKey === line.lineKey
                                    ? { ...l, quantity: l.quantity - 1 }
                                    : l
                                )
                                .filter((l) => l.quantity > 0)
                            )
                          }
                          className="min-h-[40px] min-w-[40px] rounded-xl border px-2.5 text-[0.8125rem] font-semibold cursor-pointer active:scale-95"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          -1
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  aria-label="Customer name"
                  placeholder="Customer name"
                  value={pickupName}
                  onChange={(e) => setPickupName(e.target.value)}
                  className="min-h-[42px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
                <input
                  type="tel"
                  aria-label="Phone optional"
                  placeholder="Phone (optional)"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  className="min-h-[42px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Tender Currency
                </span>
                <div className="inline-flex rounded-full border p-0.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}>
                  {(['USD', 'KHR'] as const).map((curr) => (
                    <button
                      key={curr}
                      type="button"
                      onClick={() => {
                        setCheckoutCurrency(curr);
                        setCashReceivedInput('');
                      }}
                      className="rounded-full px-3 py-1 text-[0.75rem] font-bold cursor-pointer"
                      style={{
                        backgroundColor: checkoutCurrency === curr ? 'var(--accent-primary)' : 'transparent',
                        color: checkoutCurrency === curr ? 'var(--on-accent)' : 'var(--text-secondary)'
                      }}
                    >
                      {curr}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    { id: 'cash', label: 'Cash', icon: Banknote },
                    { id: 'cutluy_khqr', label: 'CutLuy KHQR', icon: QrCode },
                    { id: 'unpaid_hold', label: 'Hold Order', icon: Lock }
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = paymentMethod === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(m.id);
                        setPosCheckoutError(null);
                      }}
                      className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full border px-3 text-[0.8125rem] font-semibold cursor-pointer active:scale-[0.98]"
                      style={{
                        backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        color: active ? 'var(--on-accent)' : 'var(--text-primary)'
                      }}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              {paymentMethod === 'cash' && openSessions.length > 0 ? (
                <div className="space-y-1">
                  <label
                    htmlFor="pos-register-select"
                    className="block text-[0.75rem] font-semibold"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Active Cash Register Session
                  </label>
                  <AnimatedSelect
                    id="pos-register-select"
                    aria-label="Select open register session"
                    size="sm"
                    value={activeOpenSession?.id ?? ''}
                    onChange={(val) => {
                      setSelectedRegisterSessionId(val);
                      setPosCheckoutError(null);
                    }}
                    options={openSessions.map((s) => ({
                      value: s.id,
                      label: `${s.registerCode} — Expected ${formatUsdCents(s.expectedCashCents)}`
                    }))}
                  />
                </div>
              ) : null}

              {paymentMethod === 'cash' ? (
                <div
                  className="space-y-2 rounded-2xl border p-3"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center justify-between text-[0.75rem] font-semibold">
                    <label htmlFor="pos-cash-received">
                      Amount Received ({checkoutCurrency})
                    </label>
                    {cashReceivedInput ? (
                      <button
                        type="button"
                        onClick={() => setCashReceivedInput('')}
                        className="text-[0.75rem] underline cursor-pointer"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                  <input
                    id="pos-cash-received"
                    type="number"
                    min="0"
                    step={checkoutCurrency === 'KHR' ? '100' : '0.01'}
                    placeholder={
                      checkoutCurrency === 'KHR'
                        ? `e.g. ${estimatedTotalKhr}`
                        : `e.g. ${(estimatedTotalCents / 100).toFixed(2)}`
                    }
                    value={cashReceivedInput}
                    onChange={(e) => {
                      setCashReceivedInput(e.target.value);
                      setPosCheckoutError(null);
                    }}
                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] font-semibold tabular-nums"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {checkoutCurrency === 'USD'
                      ? [
                          { label: 'Exact', val: (estimatedTotalCents / 100).toFixed(2) },
                          { label: '$5', val: '5.00' },
                          { label: '$10', val: '10.00' },
                          { label: '$20', val: '20.00' },
                          { label: '$50', val: '50.00' }
                        ].map((q) => (
                          <button
                            key={q.label}
                            type="button"
                            onClick={() => setCashReceivedInput(q.val)}
                            className="min-h-[38px] rounded-full border px-3.5 py-1.5 text-[0.75rem] font-bold cursor-pointer active:scale-95"
                            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                          >
                            {q.label}
                          </button>
                        ))
                      : [
                          { label: 'Exact', val: String(estimatedTotalKhr) },
                          { label: '20,000 ៛', val: '20000' },
                          { label: '50,000 ៛', val: '50000' },
                          { label: '100,000 ៛', val: '100000' }
                        ].map((q) => (
                          <button
                            key={q.label}
                            type="button"
                            onClick={() => setCashReceivedInput(q.val)}
                            className="min-h-[38px] rounded-full border px-3.5 py-1.5 text-[0.75rem] font-bold cursor-pointer active:scale-95"
                            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                          >
                            {q.label}
                          </button>
                        ))}
                  </div>
                  {cashComparison ? (
                    <div
                      className="flex items-center justify-between rounded-xl px-2.5 py-2 text-[0.8125rem] font-bold tabular-nums"
                      style={{
                        backgroundColor: cashComparison.isShort
                          ? 'var(--signal-danger-bg)'
                          : 'var(--signal-ready-bg)',
                        color: cashComparison.isShort
                          ? 'var(--signal-danger)'
                          : 'var(--signal-ready)'
                      }}
                    >
                      <span>{cashComparison.isShort ? 'Short by' : 'Change Due'}</span>
                      <span>{cashComparison.displayDiff}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {paymentMethod === 'cash' && openSessions.length === 0 ? (
                <div
                  role="alert"
                  className="rounded-xl border px-3 py-2 text-[0.8125rem] font-medium"
                  style={{
                    backgroundColor: 'var(--signal-preparing-bg)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--signal-preparing)'
                  }}
                >
                  No open register session at this branch. Open a cash register on Registers & Reconciliation before completing cash sales.
                </div>
              ) : null}

              {posCheckoutError ? (
                <ErrorBanner title="Cannot complete counter order" message={posCheckoutError} />
              ) : null}

              <div className="flex items-center justify-between pt-1 text-[1.0625rem] font-extrabold">
                <span>Estimated Total</span>
                <span className="tabular-nums" style={{ color: 'var(--price-accent)' }}>
                  {checkoutCurrency === 'KHR'
                    ? `${estimatedTotalKhr.toLocaleString()} ៛ (${formatUsdCents(estimatedTotalCents)})`
                    : formatUsdCents(estimatedTotalCents)}
                </span>
              </div>

              <Button
                className="min-h-[50px] w-full text-[0.9375rem] font-bold"
                disabled={cartLines.length === 0 || !activeBranchId || Boolean(cashComparison?.isShort)}
                loading={createPosOrderMutation.isPending}
                onClick={() => createPosOrderMutation.mutate()}
              >
                <Receipt className="h-4 w-4" aria-hidden="true" />
                <span>
                  {paymentMethod === 'cutluy_khqr'
                    ? 'Generate CutLuy KHQR'
                    : 'Place Counter Order'}
                </span>
              </Button>
            </div>
          </section>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Reconciliation Summary */}
          {recon ? (
            <div className="space-y-3">
              {recon.ambiguousLegacyPassSettlementsCount && recon.ambiguousLegacyPassSettlementsCount > 0 ? (
                <div
                  className="rounded-xl border px-3.5 py-2.5 text-[0.8125rem] font-medium"
                  style={{
                    backgroundColor: 'var(--signal-preparing-bg)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--signal-preparing)'
                  }}
                >
                  {recon.ambiguousLegacyPassSettlementsCount} legacy verified pass settlement(s) require manual finance review.
                </div>
              ) : null}
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="surface-card rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    Verified Cash (Drinks + Passes)
                  </div>
                  <div className="mt-1 tabular-nums text-[1.25rem] font-extrabold">
                    {formatUsdCents(recon.verifiedCashCents)}
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Drinks {formatUsdCents(recon.drinkSalesCashCents ?? recon.verifiedCashCents)} · Passes{' '}
                    {formatUsdCents(recon.prepaidPassCashCents ?? 0)}
                  </div>
                </div>
                <div className="surface-card rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    Verified KHQR (External + CutLuy)
                  </div>
                  <div className="mt-1 tabular-nums text-[1.25rem] font-extrabold">
                    {formatUsdCents(recon.verifiedExternalKhqrCents + recon.verifiedCutluyKhqrCents)}
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Drinks{' '}
                    {formatUsdCents(
                      (recon.drinkSalesExternalKhqrCents ?? recon.verifiedExternalKhqrCents) +
                        (recon.drinkSalesCutluyKhqrCents ?? recon.verifiedCutluyKhqrCents)
                    )}{' '}
                    · Passes{' '}
                    {formatUsdCents(
                      (recon.prepaidPassExternalKhqrCents ?? 0) + (recon.prepaidPassCutluyKhqrCents ?? 0)
                    )}
                  </div>
                </div>
                <div className="surface-card rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    Prepaid Pass Collections &amp; Refunds
                  </div>
                  <div className="mt-1 tabular-nums text-[1.25rem] font-extrabold">
                    {formatUsdCents(recon.netPrepaidPassCents ?? 0)}
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Gross {formatUsdCents(recon.prepaidPassVerifiedCents ?? 0)} · Refunded{' '}
                    {formatUsdCents(recon.prepaidPassRefundedCents ?? 0)}
                  </div>
                </div>
                <div className="surface-card rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    Net Real Revenue (After Refunds)
                  </div>
                  <div className="mt-1 tabular-nums text-[1.25rem] font-extrabold" style={{ color: 'var(--accent-primary)' }}>
                    {formatUsdCents(recon.netVerifiedRealRevenueCents)}
                  </div>
                  <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    Refunded: {formatUsdCents(recon.refundedRealCents)} · Sandbox excluded:{' '}
                    {formatUsdCents(recon.excludedSandboxCents)} · {recon.excludedSandboxCount} test order(s) isolated
                  </div>
                </div>
              </section>
            </div>
          ) : null}

          {/* Open New Register Session */}
          {!openSession ? (
            <section className="surface-card space-y-3 rounded-2xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <h2 className="text-[1rem] font-bold">Open Cash Register Session</h2>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-[0.75rem] font-semibold" htmlFor="reg-code">
                    Register Code
                  </label>
                  <input
                    id="reg-code"
                    type="text"
                    value={registerCode}
                    onChange={(e) => setRegisterCode(e.target.value)}
                    className="mt-1 min-h-[42px] rounded-xl border px-3 text-[0.875rem]"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                <div>
                  <label className="block text-[0.75rem] font-semibold" htmlFor="reg-float">
                    Opening Float (USD)
                  </label>
                  <input
                    id="reg-float"
                    type="number"
                    step="0.01"
                    min="0"
                    value={openingFloatUsd}
                    onChange={(e) => setOpeningFloatUsd(e.target.value)}
                    className="mt-1 min-h-[42px] rounded-xl border px-3 text-[0.875rem]"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                <Button onClick={() => openSessionMutation.mutate()} loading={openSessionMutation.isPending}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Open Register</span>
                </Button>
              </div>
            </section>
          ) : (
            <section className="surface-card space-y-4 rounded-2xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[1rem] font-bold">
                    Active Register: {openSession.registerCode} ({openSession.branchName})
                  </h2>
                  <p className="tabular-nums text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                    Opening Float: {formatUsdCents(openSession.openingFloatCents)} · Expected Cash:{' '}
                    <strong style={{ color: 'var(--text-primary)' }}>
                      {formatUsdCents(openSession.expectedCashCents)}
                    </strong>
                  </p>
                </div>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCloseSessionId(openSession.id);
                    setCountedCashUsd((openSession.expectedCashCents / 100).toFixed(2));
                  }}
                >
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  <span>Close Register…</span>
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <AnimatedSelect
                  aria-label="Cash movement type"
                  size="sm"
                  value={movementType}
                  onChange={(val) =>
                    setMovementType(val as 'paid_in' | 'paid_out' | 'drop_to_safe')
                  }
                  options={[
                    { value: 'paid_in', label: 'Paid In' },
                    { value: 'paid_out', label: 'Paid Out' },
                    { value: 'drop_to_safe', label: 'Safe Drop' }
                  ]}
                />
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="Amount USD"
                  value={movementAmountUsd}
                  onChange={(e) => setMovementAmountUsd(e.target.value)}
                  className="min-h-[40px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
                <input
                  type="text"
                  placeholder="Reason (e.g. ice delivery)"
                  value={movementReason}
                  onChange={(e) => setMovementReason(e.target.value)}
                  className="min-h-[40px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
                <Button
                  size="sm"
                  disabled={movementReason.trim().length < 3}
                  loading={movementMutation.isPending}
                  onClick={() => movementMutation.mutate(openSession.id)}
                >
                  <Banknote className="h-4 w-4" aria-hidden="true" />
                  <span>Record Movement</span>
                </Button>
              </div>
            </section>
          )}

          {/* Register Session History */}
          {sessions.length === 0 ? (
            <EmptyState
              title="No register sessions yet"
              message="Open a branch register session above to track floats, cash sales, and drawer closes."
            />
          ) : (
            <div className="space-y-3">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="flex items-center gap-2 font-bold">
                      <Calculator className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {s.registerCode} · {s.branchName}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                        style={{ backgroundColor: 'var(--bg-subtle)' }}
                      >
                        {s.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="mt-1 tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      Expected: {formatUsdCents(s.expectedCashCents)}
                      {s.countedCashCents !== null
                        ? ` · Counted: ${formatUsdCents(s.countedCashCents)} · Discrepancy: ${formatUsdCents(s.discrepancyCents ?? 0)}`
                        : ''}
                      {` · Movements: ${s.movements.length}`}
                    </div>
                  </div>
                  {s.status === 'closed_discrepancy_pending' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setApproveSessionId(s.id)}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Approve Discrepancy…</span>
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* POS Drink / Food Customizer Modal */}
      <PosItemCustomizerModal
        target={customizingTarget}
        branchId={activeBranchId}
        onClose={() => setCustomizingTarget(null)}
        onSave={upsertCustomizedLine}
      />

      {/* CutLuy KHQR Scan-to-Pay Modal */}
      <ModalDialog
        open={Boolean(cutluyModal)}
        onOpenChange={(open) => {
          if (!open) setCutluyModal(null);
        }}
        title={cutluyModal ? `Scan CutLuy KHQR — ${cutluyModal.order.orderNumber}` : 'CutLuy KHQR'}
        description="Customer scans with ABA, ACLEDA, Wing, or Bakong to complete payment."
      >
        {cutluyModal ? (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-3">
              <PosKhqrCodeGraphic
                qrString={cutluyModal.payment.qrString}
                currency={checkoutCurrency}
              />
              <div className="text-center">
                <div className="text-[1.25rem] font-extrabold tabular-nums">
                  {formatUsdCents(cutluyModal.order.totalCents)}
                </div>
                <div
                  className="mt-1 inline-flex items-center gap-1.5 text-[0.8125rem]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Waiting for KHQR settlement confirmation…</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              {cutluyModal.payment.checkoutUrl ? (
                <a
                  href={cutluyModal.payment.checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-4 text-[0.8125rem] font-semibold"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open CutLuy</span>
                </a>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCutluyModal(null)}
              >
                Leave Pending
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>

      {/* POS Receipt & Cash Change Summary Modal */}
      <ModalDialog
        open={Boolean(receiptModal)}
        onOpenChange={(open) => {
          if (!open) setReceiptModal(null);
        }}
        title={receiptModal ? `Paid Receipt — ${receiptModal.order.orderNumber}` : 'Receipt'}
        maxWidthClass="max-w-lg"
      >
        {receiptModal ? (
          <div className="space-y-4">
            {receiptModal.cashTender ? (
              <div
                className="grid grid-cols-2 gap-3 rounded-2xl border p-3.5 text-[0.875rem]"
                style={{
                  backgroundColor: 'var(--signal-ready-bg)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--signal-ready)'
                }}
              >
                <div>
                  <div className="text-[0.75rem] opacity-80">Cash Received</div>
                  <div className="font-extrabold tabular-nums">
                    {receiptModal.cashTender.currency === 'KHR'
                      ? `${receiptModal.cashTender.receivedMinor.toLocaleString()} ៛`
                      : formatUsdCents(receiptModal.cashTender.receivedCents)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[0.75rem] opacity-80">Change Due</div>
                  <div className="text-[1.125rem] font-extrabold tabular-nums">
                    {receiptModal.cashTender.currency === 'KHR'
                      ? `${receiptModal.cashTender.changeDueMinor.toLocaleString()} ៛`
                      : formatUsdCents(receiptModal.cashTender.changeDueCents)}
                  </div>
                </div>
              </div>
            ) : null}

            <ReceiptPrinter order={receiptModal.order} autoAnimate />

            <div className="flex justify-end">
              <Button type="button" onClick={() => setReceiptModal(null)}>
                Done
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>

      {/* Close Register Modal */}
      <ModalDialog
        open={Boolean(closeSessionId)}
        onOpenChange={(open) => {
          if (!open) setCloseSessionId(null);
        }}
        title="Close Cash Register"
        description="Count physical cash in the drawer to reconcile against expected cash."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!closeSessionId) return;
            closeSessionMutation.mutate(closeSessionId);
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-[0.875rem] font-semibold" htmlFor="counted-cash-input">
              Counted Cash (USD)
            </label>
            <input
              id="counted-cash-input"
              type="number"
              step="0.01"
              min="0"
              required
              value={countedCashUsd}
              onChange={(e) => setCountedCashUsd(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="block text-[0.875rem] font-semibold" htmlFor="close-note-input">
              Close Note
            </label>
            <input
              id="close-note-input"
              type="text"
              value={closeNote}
              onChange={(e) => setCloseNote(e.target.value)}
              placeholder="Shift close notes"
              className="mt-1 min-h-[44px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCloseSessionId(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={closeSessionMutation.isPending}>
              Confirm Close
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Approve Discrepancy Modal */}
      <ModalDialog
        open={Boolean(approveSessionId)}
        onOpenChange={(open) => {
          if (!open) setApproveSessionId(null);
        }}
        title="Approve Register Discrepancy"
        description="Manager sign-off for non-zero cash drawer variance."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!approveSessionId || approvalNote.trim().length < 3) return;
            approveDiscrepancyMutation.mutate(approveSessionId);
          }}
          className="space-y-4"
        >
          <input
            type="text"
            required
            minLength={3}
            placeholder="Manager approval reason (e.g. verified change error)"
            value={approvalNote}
            onChange={(e) => setApprovalNote(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setApproveSessionId(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={approvalNote.trim().length < 3} loading={approveDiscrepancyMutation.isPending}>
              Approve Variance
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Initial Open Register Prompt (when no open register exists) */}
      <ModalDialog
        open={shouldShowOpenRegisterPrompt}
        onOpenChange={(open) => {
          if (!open) {
            setManualOpenRegisterDialog(false);
            setRegisterGateDismissed(true);
          }
        }}
        title="Open Shift Cash Register"
        description="Start a shift register session with your opening drawer float before accepting walk-in cash orders."
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            openSessionMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="pos-gate-register-code" className="mb-1 block text-[0.75rem] font-semibold">
                Register Code
              </label>
              <input
                id="pos-gate-register-code"
                type="text"
                required
                value={registerCode}
                onChange={(e) => setRegisterCode(e.target.value)}
                placeholder="REG-1"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.9375rem] font-semibold"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div>
              <label htmlFor="pos-gate-opening-float" className="mb-1 block text-[0.75rem] font-semibold">
                Opening Float (USD)
              </label>
              <input
                id="pos-gate-opening-float"
                type="number"
                min="0"
                step="0.01"
                value={openingFloatUsd}
                onChange={(e) => setOpeningFloatUsd(e.target.value)}
                placeholder="50.00"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.9375rem] font-semibold tabular-nums"
                style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {['0.00', '50.00', '100.00', '200.00'].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setOpeningFloatUsd(preset)}
                className="min-h-[38px] rounded-full border px-3.5 text-[0.75rem] font-bold cursor-pointer"
                style={{
                  borderColor: openingFloatUsd === preset ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: openingFloatUsd === preset ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                  color: openingFloatUsd === preset ? 'var(--accent-primary)' : 'var(--text-primary)'
                }}
              >
                ${preset}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2.5 pt-2">
            <Button
              type="submit"
              className="min-h-[48px] w-full justify-center"
              loading={openSessionMutation.isPending}
              loadingLabel="Opening Register…"
            >
              Open Register &amp; Start Selling
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-[44px] w-full justify-center"
              onClick={() => {
                setManualOpenRegisterDialog(false);
                setRegisterGateDismissed(true);
              }}
            >
              Continue Without Register
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

function PosKhqrCodeGraphic({
  qrString,
  currency
}: {
  qrString: string;
  currency: SupportedCurrency;
}) {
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
        className="flex h-52 w-52 items-center justify-center rounded-2xl border p-4 text-center text-[0.8125rem]"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)'
        }}
      >
        QR string unavailable
      </div>
    );
  }

  const quiet = 4;
  const viewSize = matrix.length + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < matrix.length; r++) {
    const row = matrix[r]!;
    for (let c = 0; c < row.length; c++) {
      if (row[c]) paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }

  return (
    <div className="inline-flex flex-col items-center rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-sm">
      <div className="mb-2 flex w-full items-center justify-between border-b border-[#F3F4F6] pb-2">
        <span className="rounded-md bg-[#E1232E] px-2 py-0.5 text-[0.6875rem] font-extrabold tracking-wider text-white">
          KHQR
        </span>
        <span className="text-[0.6875rem] font-semibold text-[#4B5563]">
          CutLuy · {currency}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${viewSize} ${viewSize}`}
        className="h-48 w-48"
        shapeRendering="crispEdges"
        role="img"
        aria-label="CutLuy KHQR payment QR code"
      >
        <rect width={viewSize} height={viewSize} fill="#FFFFFF" />
        <path d={paths.join('')} fill="#111827" />
      </svg>
    </div>
  );
}

function PosItemCustomizerModal({
  target,
  branchId,
  onClose,
  onSave
}: {
  target: {
    product: ProductSummaryDto;
    lineKey?: string;
    initialOptionIds?: string[];
    initialQuantity?: number;
    initialInstructions?: string;
  } | null;
  branchId: string;
  onClose: () => void;
  onSave: (params: {
    product: ProductSummaryDto;
    lineKey?: string;
    quantity?: number;
    optionValueIds: string[];
    selectedSummary: string;
    unitTotalCents: number;
    specialInstructions: string;
  }) => void;
}) {
  const detailQuery = useQuery({
    queryKey: ['pos-product-detail', target?.product.slug, branchId],
    queryFn: async () =>
      (await api.menu.detail(target!.product.slug, branchId ? { branchId } : undefined)).product,
    enabled: Boolean(target?.product.slug)
  });

  const [selections, setSelections] = useState<Map<string, string[]>>(() => new Map());
  const [optionQuantities, setOptionQuantities] = useState<Map<string, number>>(() => new Map());
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState('');

  const detail = detailQuery.data;

  useEffect(() => {
    if (!target) return;
    setNotes(target.initialInstructions ?? '');
    setQuantity(Math.max(1, target.initialQuantity ?? 1));
    setOptionQuantities(new Map());
    if (!detail) {
      setSelections(new Map());
      return;
    }
    if (target.initialOptionIds && target.initialOptionIds.length > 0) {
      const selectedSet = new Set(target.initialOptionIds);
      const map = new Map<string, string[]>();
      for (const grp of detail.optionGroups) {
        const picked = grp.values.filter((v) => selectedSet.has(v.id)).map((v) => v.id);
        if (picked.length > 0 || grp.selectionType === 'multi') {
          map.set(grp.id, picked);
        }
      }
      setSelections(map);
      return;
    }
    setSelections(getInitialSelections(detail));
  }, [detail, target]);

  const { visibleGroups } = useMemo(
    () => computeVisibleGroups(detail, selections),
    [detail, selections]
  );

  const basePriceOverride =
    detail?.scheduledPriceCents ??
    target?.product.scheduledPriceCents ??
    target?.product.basePriceCents;

  const { selectedOptionIds, unitTotalCents, lineTotalCents, summaryLabels } = useMemo(
    () =>
      computeDrinkConfiguration({
        product: detail,
        visibleGroups,
        selections,
        optionQuantities,
        quantity,
        basePriceOverrideCents: basePriceOverride
      }),
    [detail, visibleGroups, selections, optionQuantities, quantity, basePriceOverride]
  );

  return (
    <ModalDialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={target ? target.product.name : 'Customize Item'}
      maxWidthClass="max-w-2xl"
    >
      {target ? (
        <div className="space-y-4">
          {/* Compact Drink / Food Preview Header + Quantity Stepper */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <DrinkImage
                src={detail?.imagePath ?? target.product.imagePath}
                alt={target.product.name}
                className="h-16 w-16 shrink-0 rounded-xl"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  <span>{target.product.categoryName}</span>
                  {detail ? (
                    <>
                      <span>·</span>
                      <span>
                        {isFoodProduct(detail)
                          ? detail.temperatureMode === 'iced_only'
                            ? 'Chilled'
                            : 'Warm'
                          : getServingBadgeLabel(detail.temperatureMode)}
                      </span>
                    </>
                  ) : null}
                </div>
                <div
                  className="mt-0.5 tabular-nums text-[1.125rem] font-extrabold"
                  style={{ color: 'var(--price-accent)' }}
                >
                  {formatUsdCents(unitTotalCents)}
                </div>
                {summaryLabels.length > 0 ? (
                  <p className="mt-0.5 truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {summaryLabels.join(' · ')}
                  </p>
                ) : null}
              </div>
            </div>
            <QuantityStepper value={quantity} max={20} onChange={setQuantity} />
          </div>

          {detailQuery.isLoading ? (
            <InlineListSkeleton
              rows={3}
              rowHeightClass="h-14"
              label="Loading customization options"
            />
          ) : (
            <div className="max-h-[52vh] overflow-y-auto pr-1">
              <DrinkConfiguratorPanel
                visibleGroups={visibleGroups}
                selections={selections}
                optionQuantities={optionQuantities}
                note={notes}
                noteInputId="pos-item-notes"
                notePlaceholder="Optional note (e.g. light ice, extra hot foam)…"
                onOptionClick={(group, valueId) => {
                  if (group.selectionType === 'multi') {
                    const currentlySelected = (selections.get(group.id) ?? []).includes(valueId);
                    if (currentlySelected) {
                      setOptionQuantities((prev) => {
                        const next = new Map(prev);
                        next.delete(valueId);
                        return next;
                      });
                    }
                  }
                  setSelections((prev) => nextSelectionsOnOptionClick(prev, detail, group, valueId));
                }}
                onOptionQuantityChange={(optionValueId, delta, maxQty) => {
                  setOptionQuantities((prev) => {
                    const next = new Map(prev);
                    const current = next.get(optionValueId) ?? 1;
                    const updated = Math.max(1, Math.min(maxQty, current + delta));
                    if (updated <= 1) next.delete(optionValueId);
                    else next.set(optionValueId, updated);
                    return next;
                  });
                }}
                onNoteChange={setNotes}
              />
            </div>
          )}

          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t pt-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                Line Total ({quantity}×)
              </div>
              <div
                className="text-[1.25rem] font-extrabold tabular-nums"
                style={{ color: 'var(--price-accent)' }}
              >
                {formatUsdCents(lineTotalCents)}
              </div>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" className="min-h-[48px]" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="button"
                className="min-h-[48px] px-5"
                onClick={() =>
                  onSave({
                    product: target.product,
                    lineKey: target.lineKey,
                    quantity,
                    optionValueIds: selectedOptionIds,
                    selectedSummary: summaryLabels.join(' · '),
                    unitTotalCents,
                    specialInstructions: notes
                  })
                }
              >
                {target.lineKey
                  ? `Update Ticket Item · ${formatUsdCents(lineTotalCents)}`
                  : `Add to Ticket · ${formatUsdCents(lineTotalCents)}`}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  );
}
