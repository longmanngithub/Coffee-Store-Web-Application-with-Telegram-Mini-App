import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Banknote,
  Calculator,
  CheckCircle2,
  Lock,
  Plus,
  QrCode,
  Receipt,
  ShieldAlert
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatUsdCents,
  type ProductSummaryDto,
  type SupportedCurrency
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';

export function StaffPosPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'pos' | 'registers'>('pos');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [pickupName, setPickupName] = useState('Walk-in Guest');
  const [contactPhone, setContactPhone] = useState('');
  const [checkoutCurrency, setCheckoutCurrency] = useState<SupportedCurrency>('USD');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'external_khqr' | 'unpaid_hold'>('cash');
  const [externalRef, setExternalRef] = useState('');
  const [selectedRegisterSessionId, setSelectedRegisterSessionId] = useState('');
  const [posCheckoutError, setPosCheckoutError] = useState<string | null>(null);
  const [cartLines, setCartLines] = useState<Array<{ product: ProductSummaryDto; quantity: number }>>([]);

  // Register controls
  const [registerCode, setRegisterCode] = useState('REG-1');
  const [openingFloatUsd, setOpeningFloatUsd] = useState('50.00');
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

  const branches = locationsQuery.data?.locations ?? [];
  const activeBranchId = selectedBranchId || branches.find((b) => b.isDefault)?.id || branches[0]?.id || '';
  useInventoryLiveSync(true, activeBranchId || null);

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
        ...(externalRef.trim() ? { externalReference: externalRef.trim() } : {}),
        items: cartLines.map((l) => ({
          productId: l.product.id,
          quantity: l.quantity
        }))
      }),
    onSuccess: (res) => {
      setPosCheckoutError(null);
      showToast(`Counter order ${res.order.orderNumber} created (${res.receipt.receiptNumber})`);
      setCartLines([]);
      setExternalRef('');
      void qc.invalidateQueries({ queryKey: ['staff-orders'] });
      void qc.invalidateQueries({ queryKey: ['staff-kds'] });
      void qc.invalidateQueries({ queryKey: ['staff-registers'] });
      void qc.invalidateQueries({ queryKey: ['staff-reconciliation'] });
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('staff_pos_order');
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

  const products = useMemo(
    () => (menuQuery.data?.products ?? []).filter((p) => p.isAvailable).slice(0, 24),
    [menuQuery.data?.products]
  );

  const estimatedTotalCents = useMemo(
    () =>
      cartLines.reduce(
        (sum, l) => sum + (l.product.scheduledPriceCents ?? l.product.basePriceCents) * l.quantity,
        0
      ),
    [cartLines]
  );

  const sessions = sessionsQuery.data?.sessions ?? [];
  const openSessions = sessions.filter((s) => s.status === 'open');
  const openSession =
    openSessions.find((s) => s.id === selectedRegisterSessionId) ?? openSessions[0];
  const activeOpenSession = openSession;
  const recon = reconciliationQuery.data?.reconciliation;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
            Counter POS & Cash Registers
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Enter walk-in orders, manage register floats, close drawers, and reconcile verified revenue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select branch for POS"
            value={activeBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="min-h-[40px] rounded-xl border px-3 text-[0.875rem] font-medium"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-full p-1" style={{ backgroundColor: 'var(--bg-subtle)' }} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'pos'}
              onClick={() => setTab('pos')}
              className="min-h-[36px] rounded-full px-3.5 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: tab === 'pos' ? 'var(--bg-surface)' : 'transparent' }}
            >
              Counter POS
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'registers'}
              onClick={() => setTab('registers')}
              className="min-h-[36px] rounded-full px-3.5 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: tab === 'registers' ? 'var(--bg-surface)' : 'transparent' }}
            >
              Registers & Reconciliation
            </button>
          </div>
        </div>
      </div>

      {tab === 'pos' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Quick Product Grid */}
          <section className="space-y-3 lg:col-span-7">
            <h2 className="text-[1rem] font-bold">Branch Menu</h2>
            {menuQuery.isError ? (
              <ErrorBanner title="Menu unavailable" message="Unable to load branch catalog." />
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {products.map((p) => {
                  const unitPrice = p.scheduledPriceCents ?? p.basePriceCents;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setCartLines((prev) => {
                          const idx = prev.findIndex((i) => i.product.id === p.id);
                          if (idx >= 0) {
                            return prev.map((item, i) =>
                              i === idx ? { ...item, quantity: item.quantity + 1 } : item
                            );
                          }
                          return [...prev, { product: p, quantity: 1 }];
                        })
                      }
                      className="surface-card flex items-center justify-between gap-3 rounded-2xl border p-3.5 text-left transition-transform active:scale-[0.98] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[0.9375rem] font-bold">{p.name}</div>
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {p.categoryName}
                        </div>
                      </div>
                      <span className="tabular-nums shrink-0 text-[0.9375rem] font-extrabold" style={{ color: 'var(--price-accent)' }}>
                        {formatUsdCents(unitPrice)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Counter Ticket & Settlement */}
          <section className="surface-card space-y-4 rounded-3xl border p-5 lg:col-span-5" style={{ borderColor: 'var(--border-subtle)' }}>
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
                Tap drinks or food items on the left to add them to this counter ticket.
              </p>
            ) : (
              <div className="space-y-2 border-y py-3" style={{ borderColor: 'var(--border-subtle)' }}>
                {cartLines.map((line) => (
                  <div key={line.product.id} className="flex items-center justify-between gap-2 text-[0.875rem]">
                    <div className="font-semibold">
                      {line.quantity}× {line.product.name}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums">
                        {formatUsdCents(
                          (line.product.scheduledPriceCents ?? line.product.basePriceCents) * line.quantity
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCartLines((prev) =>
                            prev
                              .map((l) =>
                                l.product.id === line.product.id
                                  ? { ...l, quantity: l.quantity - 1 }
                                  : l
                              )
                              .filter((l) => l.quantity > 0)
                          )
                        }
                        className="rounded-lg border px-2 py-0.5 text-[0.75rem] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        -1
                      </button>
                    </div>
                  </div>
                ))}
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

              <div className="flex flex-wrap gap-2">
                {(['cash', 'external_khqr', 'unpaid_hold'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setPaymentMethod(m);
                      setPosCheckoutError(null);
                    }}
                    className="min-h-[38px] rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                    style={{
                      backgroundColor: paymentMethod === m ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: paymentMethod === m ? 'var(--on-accent)' : 'var(--text-primary)'
                    }}
                  >
                    {m === 'cash' ? 'Cash' : m === 'external_khqr' ? 'External KHQR' : 'Pay Later Hold'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setCheckoutCurrency((c) => (c === 'USD' ? 'KHR' : 'USD'))}
                  className="ml-auto min-h-[38px] rounded-xl border px-3 text-[0.8125rem] font-bold cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {checkoutCurrency}
                </button>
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
                  <select
                    id="pos-register-select"
                    aria-label="Select open register session"
                    value={activeOpenSession?.id ?? ''}
                    onChange={(e) => {
                      setSelectedRegisterSessionId(e.target.value);
                      setPosCheckoutError(null);
                    }}
                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    {openSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.registerCode} — Expected {formatUsdCents(s.expectedCashCents)}
                      </option>
                    ))}
                  </select>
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

              {paymentMethod === 'external_khqr' ? (
                <input
                  type="text"
                  placeholder="Bank / KHQR reference (optional)"
                  value={externalRef}
                  onChange={(e) => setExternalRef(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                />
              ) : null}

              <div className="flex items-center justify-between pt-1 text-[1.0625rem] font-extrabold">
                <span>Estimated Total</span>
                <span className="tabular-nums" style={{ color: 'var(--price-accent)' }}>
                  {formatUsdCents(estimatedTotalCents)}
                </span>
              </div>

              <Button
                className="w-full"
                disabled={cartLines.length === 0 || !activeBranchId}
                loading={createPosOrderMutation.isPending}
                onClick={() => createPosOrderMutation.mutate()}
              >
                <Receipt className="h-4 w-4" aria-hidden="true" />
                <span>Place Counter Order</span>
              </Button>
            </div>
          </section>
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
                <select
                  aria-label="Cash movement type"
                  value={movementType}
                  onChange={(e) =>
                    setMovementType(e.target.value as 'paid_in' | 'paid_out' | 'drop_to_safe')
                  }
                  className="min-h-[40px] rounded-xl border px-3 text-[0.875rem]"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  <option value="paid_in">Paid In</option>
                  <option value="paid_out">Paid Out</option>
                  <option value="drop_to_safe">Safe Drop</option>
                </select>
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
    </div>
  );
}
