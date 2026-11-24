import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Factory,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  Truck,
  Wrench
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  INVENTORY_ITEM_TYPES,
  INVENTORY_WASTE_REASONS,
  RECIPE_UNITS,
  formatUsdCents,
  type EquipmentSimulationScenario,
  type InventoryItemType,
  type InventoryValuationMethod,
  type InventoryWasteReason,
  type PurchaseOrderDto,
  type PurchaseReceiptQualityStatus,
  type RecipeUnit,
  type StockTransferDto
} from '@coffee/shared';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { StaffInventorySkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';

type InventoryTab =
  | 'stock'
  | 'batches'
  | 'procurement'
  | 'transfers'
  | 'counts_waste'
  | 'equipment';

function formatMicroCents(microCents: number): string {
  const usdCents = microCents / 10_000;
  return `$${(usdCents / 100).toFixed(4)}`;
}

export function StaffInventoryPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<InventoryTab>('stock');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [servingsSearch, setServingsSearch] = useState('');

  const branchesQuery = useQuery({
    queryKey: ['staff-branches'],
    queryFn: () => api.locations.list()
  });
  const locationsQuery = useQuery({
    queryKey: ['staff-inventory-locations'],
    queryFn: () => api.staffInventory.listLocations()
  });

  const branches = branchesQuery.data?.locations ?? [];
  const activeBranchId = selectedBranchId || branches[0]?.id || '';
  useInventoryLiveSync(true, activeBranchId || null);

  useEffect(() => {
    if (!selectedBranchId && branches[0]?.id) {
      setSelectedBranchId(branches[0].id);
    }
  }, [branches, selectedBranchId]);

  const ledgerQuery = useQuery({
    queryKey: ['staff-inventory-ledger', activeBranchId],
    queryFn: () => api.staffInventory.getBranchLedger(activeBranchId),
    enabled: Boolean(activeBranchId),
    refetchInterval: 10_000
  });

  const invalidateAllInventory = () => {
    invalidateInventoryAndAvailabilityQueries(qc);
    broadcastInventoryAndAvailabilityChange('staff_inventory');
  };

  // Stock & Lot Receive Form
  const [lotItemCode, setLotItemCode] = useState('espresso_beans');
  const [lotItemName, setLotItemName] = useState('Kampot Espresso Beans');
  const [lotItemType, setLotItemType] = useState<InventoryItemType>('ingredient');
  const [lotUnit, setLotUnit] = useState<RecipeUnit>('g');
  const [lotNumber, setLotNumber] = useState('LOT-STG-001');
  const [lotQty, setLotQty] = useState('500');
  const [lotUnitCostMicro, setLotUnitCostMicro] = useState('320000');
  const [lotExpiresAt, setLotExpiresAt] = useState('');

  const receiveLotMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.receiveManualLot({
        branchId: activeBranchId,
        itemCode: lotItemCode.trim(),
        itemName: lotItemName.trim(),
        itemType: lotItemType,
        unit: lotUnit,
        lotNumber: lotNumber.trim(),
        quantity: Number(lotQty),
        unitCostMicroCents: Number(lotUnitCostMicro) || 0,
        expiresAt: lotExpiresAt ? new Date(lotExpiresAt).toISOString() : null
      }),
    onSuccess: (res) => {
      showToast(`Received lot ${res.lot.lotNumber} (${res.lot.quantityOnHand} ${res.lot.unit}).`);
      invalidateAllInventory();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Could not receive lot.', 'error');
    }
  });

  const lotStatusMutation = useMutation({
    mutationFn: ({ lotId, status, reason }: { lotId: string; status: 'available' | 'quarantined'; reason: string }) =>
      api.staffInventory.updateLotStatus(lotId, { status, reason }),
    onSuccess: (res) => {
      showToast(`Lot ${res.lot.lotNumber} marked ${res.lot.status}.`);
      invalidateAllInventory();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Failed to update lot status.', 'error');
    }
  });

  const expireUnpaidMutation = useMutation({
    mutationFn: () => api.staffInventory.expireAbandonedUnpaid(activeBranchId || undefined),
    onSuccess: (res) => {
      showToast(
        res.expiredCount > 0
          ? `Released stock from ${res.expiredCount} expired unpaid order(s).`
          : 'No abandoned unpaid orders ready to expire.'
      );
      invalidateAllInventory();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Expiry sweep failed.', 'error');
    }
  });

  const updatePolicyMutation = useMutation({
    mutationFn: (payload: { valuationMethod?: InventoryValuationMethod }) =>
      api.staffInventory.updatePolicy(payload),
    onSuccess: (res) => {
      showToast(`Valuation policy switched to ${res.policy.valuationMethod.toUpperCase()}.`);
      invalidateAllInventory();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Policy update failed.', 'error');
    }
  });

  const ledger = ledgerQuery.data;
  const inventoryLocations = locationsQuery.data?.locations ?? [];
  const filteredProductServings = useMemo(() => {
    const list = ledger?.productServings ?? [];
    const q = servingsSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.productName.toLowerCase().includes(q) ||
        (s.limitingIngredientName ?? '').toLowerCase().includes(q) ||
        s.statusSummary.toLowerCase().includes(q)
    );
  }, [ledger?.productServings, servingsSearch]);

  if (branchesQuery.isLoading || (activeBranchId && ledgerQuery.isLoading)) {
    return <StaffInventorySkeleton />;
  }

  if (branchesQuery.isError) {
    return (
      <ErrorBanner
        message={
          branchesQuery.error instanceof Error
            ? branchesQuery.error.message
            : 'Unable to load branch inventory context.'
        }
        action={
          <button
            type="button"
            onClick={() => void branchesQuery.refetch()}
            className="rounded-xl border px-3 py-1.5 text-[0.8125rem] font-semibold cursor-pointer"
          >
            Retry
          </button>
        }
      />
    );
  }

  const tabs: Array<{ id: InventoryTab; label: string; icon: typeof Boxes }> = [
    { id: 'stock', label: 'Stock & Lots', icon: Boxes },
    { id: 'batches', label: 'Batch Prep', icon: Factory },
    { id: 'procurement', label: 'Suppliers & POs', icon: PackageCheck },
    { id: 'transfers', label: 'Warehouses & Transfers', icon: Truck },
    { id: 'counts_waste', label: 'Counts, Waste & Costing', icon: ClipboardCheck },
    { id: 'equipment', label: 'Equipment & Telemetry', icon: Activity }
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[1.5rem] font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Inventory, Procurement &amp; Equipment
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            FEFO lot ledger, central warehouse transfers, manual procurement review, yield &amp; telemetry readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {branches.length > 0 ? (
            <div className="min-w-[240px]">
              <SelectField
                aria-label="Active Branch"
                value={activeBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </SelectField>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => expireUnpaidMutation.mutate()}
            disabled={expireUnpaidMutation.isPending}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Release Expired Unpaid
          </button>
        </div>
      </header>

      {/* Policy & Reconciliation Summary Strip */}
      {ledger ? (
        <section
          aria-label="Inventory health summary"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <div className="surface-card rounded-2xl p-4">
            <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Tracked Stockroom Items
            </div>
            <div className="mt-1 text-[1.35rem] font-extrabold tabular-nums">
              {ledger.stocks.length}
            </div>
            <div className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              {ledger.lots.filter((l) => l.effectiveStatus === 'available').length} eligible FEFO lots
            </div>
          </div>

          <div className="surface-card rounded-2xl p-4">
            <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Valuation Policy
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-[1.125rem] font-extrabold uppercase">
                {ledger.policy.valuationMethod === 'weighted_average' ? 'Weighted Avg' : 'FIFO'}
              </span>
              <button
                type="button"
                onClick={() =>
                  updatePolicyMutation.mutate({
                    valuationMethod: ledger.policy.valuationMethod === 'fifo' ? 'weighted_average' : 'fifo'
                  })
                }
                disabled={updatePolicyMutation.isPending}
                className="min-h-[30px] rounded-full border px-2.5 text-[0.7rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                Switch to {ledger.policy.valuationMethod === 'fifo' ? 'Weighted Avg' : 'FIFO'}
              </button>
            </div>
            <div className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              {ledger.policy.valuationPolicyStatus.replace(/_/g, ' ')}
            </div>
          </div>

          <div className="surface-card rounded-2xl p-4">
            <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Unpaid Expiry Window
            </div>
            <div className="mt-1 text-[1.35rem] font-extrabold tabular-nums">
              {ledger.policy.unpaidOrderExpiryMinutes ? `${ledger.policy.unpaidOrderExpiryMinutes} min` : 'Disabled'}
            </div>
            <div className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              Auto-releases unpaid reservations
            </div>
          </div>

          <div className="surface-card rounded-2xl p-4">
            <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Ledger Reconciliation
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-[1.125rem] font-extrabold">
              {ledger.reconciliation.discrepanciesCount === 0 ? (
                <>
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700">0 Discrepancies</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
                  <span className="text-amber-700">
                    {ledger.reconciliation.discrepanciesCount} Discrepancies
                  </span>
                </>
              )}
            </div>
            <div className="mt-0.5 text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              {ledger.reconciliation.totalLotsChecked} lots verified vs movements
            </div>
          </div>
        </section>
      ) : null}

      {/* Accessible Tab Switcher */}
      <div
        role="tablist"
        aria-label="Inventory operations sections"
        className="flex gap-2 overflow-x-auto pb-1"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-2xl border px-4 text-[0.875rem] font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--accent)' : 'var(--bg-surface)',
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                color: active ? '#fff' : 'var(--text-primary)'
              }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Stock & Lots */}
      {activeTab === 'stock' && ledger ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            {/* Receive Manual Lot Form */}
            <section className="surface-card rounded-3xl p-5 space-y-4">
              <h2 className="text-[1.0625rem] font-bold">Receive Stock Lot</h2>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  receiveLotMutation.mutate();
                }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Item Code</span>
                    <input
                      value={lotItemCode}
                      onChange={(e) => setLotItemCode(e.target.value)}
                      required
                      className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    />
                  </label>
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Lot Number</span>
                    <input
                      value={lotNumber}
                      onChange={(e) => setLotNumber(e.target.value)}
                      required
                      className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    />
                  </label>
                </div>

                <label className="block space-y-1 text-[0.75rem] font-semibold">
                  <span>Item Name</span>
                  <input
                    value={lotItemName}
                    onChange={(e) => setLotItemName(e.target.value)}
                    required
                    className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  />
                </label>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Type</span>
                    <select
                      value={lotItemType}
                      onChange={(e) => setLotItemType(e.target.value as InventoryItemType)}
                      className="min-h-[44px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    >
                      {INVENTORY_ITEM_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Unit</span>
                    <select
                      value={lotUnit}
                      onChange={(e) => setLotUnit(e.target.value as RecipeUnit)}
                      className="min-h-[44px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    >
                      {RECIPE_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Quantity</span>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={lotQty}
                      onChange={(e) => setLotQty(e.target.value)}
                      required
                      className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Unit Cost (micro-cents)</span>
                    <input
                      type="number"
                      min="0"
                      value={lotUnitCostMicro}
                      onChange={(e) => setLotUnitCostMicro(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    />
                  </label>
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Expires At (optional)</span>
                    <input
                      type="date"
                      value={lotExpiresAt}
                      onChange={(e) => setLotExpiresAt(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={receiveLotMutation.isPending}
                  className="min-h-[44px] w-full rounded-xl px-4 text-[0.875rem] font-bold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {receiveLotMutation.isPending ? 'Recording Lot...' : 'Receive Into Branch Stockroom'}
                </button>
              </form>
            </section>

            {/* Branch On-Hand / Reserved / Available Summary & Active Lots */}
            <section className="surface-card rounded-3xl p-5 space-y-5 xl:col-span-2">
              <div>
                <h2 className="text-[1.0625rem] font-bold">On-Hand, Reserved &amp; Available Balances</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  FEFO picking prioritizes earliest valid expiry, excluding expired &amp; quarantined lots.
                </p>
              </div>

              {ledger.stocks.length === 0 ? (
                <EmptyState
                  title="No lots received at this branch yet"
                  message="Receive a stock lot or dispatch a warehouse transfer to begin tracking."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[0.8125rem]">
                    <thead>
                      <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                        <th className="py-2 pr-3 font-semibold">Item</th>
                        <th className="py-2 pr-3 font-semibold text-right">On Hand</th>
                        <th className="py-2 pr-3 font-semibold text-right">Reserved</th>
                        <th className="py-2 font-semibold text-right">Available</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledger.stocks.map((st) => (
                        <tr key={st.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                          <td className="py-2.5 pr-3">
                            <div className="font-semibold">{st.ingredientName}</div>
                            <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                              <code>{st.ingredientCode}</code> · {st.unit}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                            {st.onHandQuantity} {st.unit}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                            {st.reservedQuantity} {st.unit}
                          </td>
                          <td className="py-2.5 text-right font-bold tabular-nums text-emerald-700">
                            {st.availableQuantity} {st.unit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

                <h3 className="text-[0.9375rem] font-bold">Makeable Servings Now (Estimated Until Checkout Reserves)</h3>
                {(ledger.productServings?.length ?? 0) > 0 ? (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        Calculated per recipe item from eligible unreserved lots (`floor(available / needed)`).
                      </p>
                      <input
                        type="search"
                        value={servingsSearch}
                        onChange={(e) => setServingsSearch(e.target.value)}
                        placeholder="Filter menu item or ingredient…"
                        aria-label="Filter makeable servings"
                        className="min-h-[36px] rounded-xl border px-3 text-[0.8125rem]"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                      />
                    </div>
                    <div className="max-h-72 overflow-y-auto rounded-2xl border divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {filteredProductServings.map((ps) => (
                        <div key={ps.productId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[0.8125rem]" style={{ borderColor: 'var(--border-subtle)' }}>
                          <div>
                            <span className="font-semibold">{ps.productName}</span>
                            {ps.categoryName ? (
                              <span className="ml-2 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                {ps.categoryName}
                              </span>
                            ) : null}
                          </div>
                          <span
                            className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold tabular-nums"
                            style={{
                              backgroundColor:
                                ps.servingStatus === 'confirmed'
                                  ? 'rgba(16,185,129,0.14)'
                                  : ps.servingStatus === 'out_of_stock'
                                    ? 'rgba(239,68,68,0.14)'
                                    : 'rgba(245,158,11,0.18)',
                              color:
                                ps.servingStatus === 'confirmed'
                                  ? '#047857'
                                  : ps.servingStatus === 'out_of_stock'
                                    ? '#b91c1c'
                                    : '#b45309'
                            }}
                          >
                            {ps.statusSummary}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

              {/* Lot FEFO Table */}
              <div className="space-y-3 pt-2">
                <h3 className="text-[0.9375rem] font-bold">Lots (FEFO Priority Order)</h3>
                {ledger.lots.length === 0 ? (
                  <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    No lot records yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {ledger.lots.map((lot) => (
                      <div
                        key={lot.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 text-[0.8125rem]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold">{lot.lotNumber}</span>
                            <span
                              className="rounded-full px-2 py-0.5 text-[0.7rem] font-bold uppercase"
                              style={{
                                backgroundColor:
                                  lot.effectiveStatus === 'available'
                                    ? 'rgba(16,185,129,0.14)'
                                    : lot.effectiveStatus === 'quarantined'
                                      ? 'rgba(245,158,11,0.18)'
                                      : 'rgba(239,68,68,0.14)',
                                color:
                                  lot.effectiveStatus === 'available'
                                    ? '#047857'
                                    : lot.effectiveStatus === 'quarantined'
                                      ? '#b45309'
                                      : '#b91c1c'
                              }}
                            >
                              {lot.effectiveStatus}
                            </span>
                            <span style={{ color: 'var(--text-secondary)' }}>{lot.itemCode}</span>
                          </div>
                          <div className="text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                            Avail: {lot.availableQuantity} / On hand: {lot.quantityOnHand} {lot.unit} · Cost:{' '}
                            {formatMicroCents(lot.unitCostMicroCents)}/{lot.unit}
                            {lot.expiresAt ? ` · Exp: ${lot.expiresAt.slice(0, 10)}` : ' · No expiry'}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {lot.status !== 'quarantined' && lot.quantityOnHand > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                lotStatusMutation.mutate({
                                  lotId: lot.id,
                                  status: 'quarantined',
                                  reason: 'Staff quality hold inspection'
                                })
                              }
                              className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                              style={{ borderColor: 'var(--border-subtle)' }}
                            >
                              Quarantine
                            </button>
                          ) : null}
                          {lot.status === 'quarantined' ? (
                            <button
                              type="button"
                              onClick={() =>
                                lotStatusMutation.mutate({
                                  lotId: lot.id,
                                  status: 'available',
                                  reason: 'Released after QC pass'
                                })
                              }
                              className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                              style={{ borderColor: 'var(--border-subtle)' }}
                            >
                              Release QC
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      ) : null}

      {/* TAB 2: Batch Prep */}
      {activeTab === 'batches' && activeBranchId ? (
        <BatchPrepTab
          branchId={activeBranchId}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 3: Suppliers & Purchasing */}
      {activeTab === 'procurement' && activeBranchId ? (
        <ProcurementTab
          branchId={activeBranchId}
          locations={inventoryLocations}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 4: Warehouses & Transfers */}
      {activeTab === 'transfers' && activeBranchId ? (
        <TransfersTab
          branchId={activeBranchId}
          locations={inventoryLocations}
          lots={ledger?.lots ?? []}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 5: Counts, Waste & Costing */}
      {activeTab === 'counts_waste' && activeBranchId ? (
        <CountsWasteCostingTab
          branchId={activeBranchId}
          lots={ledger?.lots ?? []}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 6: Equipment & Telemetry */}
      {activeTab === 'equipment' && activeBranchId ? (
        <EquipmentTelemetryTab
          branchId={activeBranchId}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-panels
// ---------------------------------------------------------------------------

function BatchPrepTab({
  branchId,
  onChanged,
  showToast
}: {
  branchId: string;
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const batchesQuery = useQuery({
    queryKey: ['staff-inventory-batches', branchId],
    queryFn: () => api.staffInventory.listBatches({ branchId })
  });

  const [outputItemCode, setOutputItemCode] = useState('cold_brew_concentrate');
  const [outputItemName, setOutputItemName] = useState('Kampot Cold Brew Concentrate');
  const [outputUnit, setOutputUnit] = useState<RecipeUnit>('ml');
  const [outputLotNumber, setOutputLotNumber] = useState('CB-BATCH-STG');
  const [expectedOutput, setExpectedOutput] = useState('1000');
  const [actualOutput, setActualOutput] = useState('920');
  const [inputItemCode, setInputItemCode] = useState('espresso_beans');
  const [inputQty, setInputQty] = useState('100');

  const createBatchMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createBatch({
        branchId,
        outputItemCode: outputItemCode.trim(),
        outputItemName: outputItemName.trim(),
        outputUnit,
        outputLotNumber: outputLotNumber.trim(),
        expectedOutputQuantity: Number(expectedOutput),
        actualOutputQuantity: Number(actualOutput),
        inputs: [{ itemCode: inputItemCode.trim(), quantityUsed: Number(inputQty) }]
      }),
    onSuccess: (res) => {
      showToast(`Prepared ${res.batch.batchNumber} (${res.batch.yieldPct}% yield).`);
      onChanged();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Batch creation failed.', 'error');
    }
  });

  const batches = batchesQuery.data?.batches ?? [];

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <section className="surface-card rounded-3xl p-5 space-y-4">
        <h2 className="text-[1.0625rem] font-bold">Record Prepared Batch</h2>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createBatchMutation.mutate();
          }}
        >
          <label className="block space-y-1 text-[0.75rem] font-semibold">
            <span>Output Item Code</span>
            <input
              value={outputItemCode}
              onChange={(e) => setOutputItemCode(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>
          <label className="block space-y-1 text-[0.75rem] font-semibold">
            <span>Output Item Name</span>
            <input
              value={outputItemName}
              onChange={(e) => setOutputItemName(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.75rem] font-semibold">
              <span>Output Lot</span>
              <input
                value={outputLotNumber}
                onChange={(e) => setOutputLotNumber(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <label className="block space-y-1 text-[0.75rem] font-semibold">
              <span>Unit</span>
              <select
                value={outputUnit}
                onChange={(e) => setOutputUnit(e.target.value as RecipeUnit)}
                className="min-h-[44px] w-full rounded-xl border px-2.5 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                {RECIPE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.75rem] font-semibold">
              <span>Expected Output</span>
              <input
                type="number"
                step="any"
                value={expectedOutput}
                onChange={(e) => setExpectedOutput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <label className="block space-y-1 text-[0.75rem] font-semibold">
              <span>Actual Output</span>
              <input
                type="number"
                step="any"
                value={actualOutput}
                onChange={(e) => setActualOutput(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.75rem] font-semibold">
              <span>Input Item Code</span>
              <input
                value={inputItemCode}
                onChange={(e) => setInputItemCode(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <label className="block space-y-1 text-[0.75rem] font-semibold">
              <span>Input Qty Used</span>
              <input
                type="number"
                step="any"
                value={inputQty}
                onChange={(e) => setInputQty(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={createBatchMutation.isPending}
            className="min-h-[44px] w-full rounded-xl px-4 text-[0.875rem] font-bold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {createBatchMutation.isPending ? 'Producing...' : 'Record Batch Output'}
          </button>
        </form>
      </section>

      <section className="surface-card rounded-3xl p-5 space-y-3 xl:col-span-2">
        <h2 className="text-[1.0625rem] font-bold">Prepared Batches &amp; Yield Ledger</h2>
        {batches.length === 0 ? (
          <EmptyState title="No prepared batches recorded" message="Record cold brew or house syrup preparation to track yield and cost roll-ups." />
        ) : (
          <div className="space-y-3">
            {batches.map((b) => (
              <div
                key={b.id}
                className="rounded-2xl border p-4 text-[0.8125rem] space-y-1.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold">
                    {b.batchNumber} · {b.outputItemName} ({b.outputLotNumber})
                  </div>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[0.75rem] font-bold text-emerald-800 tabular-nums">
                    Yield {b.yieldPct}%
                  </span>
                </div>
                <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  Output: {b.actualOutputQuantity} / {b.expectedOutputQuantity} {b.outputUnit} · Input Cost:{' '}
                  {formatUsdCents(b.totalInputCostCents)} · Rolled Unit Cost:{' '}
                  {formatMicroCents(b.outputUnitCostMicroCents)}/{b.outputUnit}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ProcurementTab({
  branchId,
  locations,
  onChanged,
  showToast
}: {
  branchId: string;
  locations: Array<{ id: string; locationType: string; name: string; branchId: string | null }>;
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const suppliersQuery = useQuery({
    queryKey: ['staff-inventory-suppliers'],
    queryFn: () => api.staffInventory.listSuppliers()
  });
  const suggestionsQuery = useQuery({
    queryKey: ['staff-inventory-suggestions', branchId],
    queryFn: () => api.staffInventory.replenishmentSuggestions({ branchId })
  });
  const posQuery = useQuery({
    queryKey: ['staff-inventory-pos'],
    queryFn: () => api.staffInventory.listPurchaseOrders()
  });

  const [supCode, setSupCode] = useState('SUP-KAMPOT-ROAST');
  const [supName, setSupName] = useState('Kampot Highland Roasters');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poDestLocId, setPoDestLocId] = useState('');
  const [poItemCode, setPoItemCode] = useState('espresso_beans');
  const [poQty, setPoQty] = useState('1000');
  const [poUnitCostMicro, setPoUnitCostMicro] = useState('320000');

  // Receiving modal/inline state keyed by PO id
  const [rcptQty, setRcptQty] = useState<Record<string, string>>({});
  const [rcptRejQty, setRcptRejQty] = useState<Record<string, string>>({});
  const [rcptLot, setRcptLot] = useState<Record<string, string>>({});
  const [rcptQuality, setRcptQuality] = useState<Record<string, PurchaseReceiptQualityStatus>>({});

  const suppliers = suppliersQuery.data?.suppliers ?? [];
  const effectiveSupplierId = poSupplierId || suppliers[0]?.id || '';
  const effectiveDestLocId =
    poDestLocId || locations.find((l) => l.branchId === branchId)?.id || locations[0]?.id || '';

  const createSupplierMutation = useMutation({
    mutationFn: () => api.staffInventory.createSupplier({ code: supCode.trim(), name: supName.trim() }),
    onSuccess: (res) => {
      showToast(`Supplier ${res.supplier.name} added.`);
      setPoSupplierId(res.supplier.id);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Failed.', 'error')
  });

  const createPoMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createPurchaseOrder({
        supplierId: effectiveSupplierId,
        destinationLocationId: effectiveDestLocId,
        lines: [
          {
            itemCode: poItemCode.trim(),
            orderedQuantity: Number(poQty),
            unitCostMicroCents: Number(poUnitCostMicro) || 0
          }
        ]
      }),
    onSuccess: (res) => {
      showToast(`Created PO ${res.purchaseOrder.poNumber}. Review before submitting.`);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Could not create PO.', 'error')
  });

  const submitPoMutation = useMutation({
    mutationFn: (poId: string) => api.staffInventory.submitPurchaseOrder(poId),
    onSuccess: (res) => {
      showToast(`Submitted ${res.purchaseOrder.poNumber} for approval.`);
      onChanged();
    }
  });

  const approvePoMutation = useMutation({
    mutationFn: (poId: string) => api.staffInventory.approvePurchaseOrder(poId),
    onSuccess: (res) => {
      showToast(`Approved ${res.purchaseOrder.poNumber}.`);
      onChanged();
    }
  });

  const receivePoMutation = useMutation({
    mutationFn: (po: PurchaseOrderDto) => {
      const line = po.lines[0]!;
      return api.staffInventory.receivePurchaseOrder(po.id, {
        idempotencyKey: `ui-rcpt-${po.id}-${po.receipts.length + 1}-${Date.now()}`,
        lines: [
          {
            poLineId: line.id,
            receivedQuantity: Number(rcptQty[po.id] ?? line.remainingQuantity),
            rejectedQuantity: Number(rcptRejQty[po.id] ?? 0),
            qualityStatus: rcptQuality[po.id] ?? 'accepted',
            lotNumber: rcptLot[po.id]?.trim() || `${po.poNumber}-L${po.receipts.length + 1}`
          }
        ]
      });
    },
    onSuccess: (res) => {
      showToast(`Received delivery onto ${res.purchaseOrder.poNumber} (${res.purchaseOrder.status}).`);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Receiving failed.', 'error')
  });

  const suggestions = suggestionsQuery.data?.suggestions ?? [];
  const purchaseOrders = posQuery.data?.purchaseOrders ?? [];

  return (
    <div className="space-y-6">
      {/* Manual Ordering Notice + Replenishment Suggestions */}
      <section className="surface-card rounded-3xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[1.0625rem] font-bold">Replenishment Suggestions (Manual Review)</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Low-stock recommendations only — staff manually review and place purchase orders (no auto-ordering or external messages).
            </p>
          </div>
        </div>
        {suggestions.length === 0 ? (
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            All items are currently above configured reorder points.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {suggestions.map((s) => (
              <div
                key={`${s.locationId}-${s.itemCode}`}
                className="flex items-center justify-between gap-3 rounded-2xl border p-3.5 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="font-bold">{s.itemName}</div>
                  <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    Avail: {s.availableQuantity} {s.unit} · Reorder @ {s.reorderPoint} · Par {s.parLevel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPoItemCode(s.itemCode);
                    setPoQty(String(s.suggestedOrderQuantity));
                    setPoDestLocId(s.locationId);
                  }}
                  className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Draft PO (+{s.suggestedOrderQuantity} {s.unit})
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Create Supplier & Draft PO */}
        <div className="space-y-5">
          <section className="surface-card rounded-3xl p-5 space-y-3">
            <h2 className="text-[1.0625rem] font-bold">Register Supplier</h2>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                createSupplierMutation.mutate();
              }}
            >
              <input
                value={supCode}
                onChange={(e) => setSupCode(e.target.value)}
                placeholder="Supplier code"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
              <input
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Supplier name"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
              <button
                type="submit"
                disabled={createSupplierMutation.isPending}
                className="min-h-[44px] w-full rounded-xl border px-4 text-[0.875rem] font-bold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                Save Supplier
              </button>
            </form>
          </section>

          <section className="surface-card rounded-3xl p-5 space-y-3">
            <h2 className="text-[1.0625rem] font-bold">Raise Purchase Order</h2>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                createPoMutation.mutate();
              }}
            >
              <label className="block space-y-1 text-[0.75rem] font-semibold">
                <span>Supplier</span>
                <select
                  value={effectiveSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-[0.75rem] font-semibold">
                <span>Destination Warehouse / Stockroom</span>
                <select
                  value={effectiveDestLocId}
                  onChange={(e) => setPoDestLocId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <input
                  value={poItemCode}
                  onChange={(e) => setPoItemCode(e.target.value)}
                  placeholder="Item code"
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
                <input
                  type="number"
                  step="any"
                  value={poQty}
                  onChange={(e) => setPoQty(e.target.value)}
                  placeholder="Order qty"
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </div>
              <input
                type="number"
                value={poUnitCostMicro}
                onChange={(e) => setPoUnitCostMicro(e.target.value)}
                placeholder="Unit cost micro-cents"
                className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
              <button
                type="submit"
                disabled={createPoMutation.isPending || !effectiveSupplierId}
                className="min-h-[44px] w-full rounded-xl px-4 text-[0.875rem] font-bold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                Create Draft PO
              </button>
            </form>
          </section>
        </div>

        {/* Purchase Orders List */}
        <section className="surface-card rounded-3xl p-5 space-y-4 xl:col-span-2">
          <h2 className="text-[1.0625rem] font-bold">Purchase Orders &amp; Partial Receiving</h2>
          {purchaseOrders.length === 0 ? (
            <EmptyState title="No purchase orders yet" message="Create a draft PO after registering a supplier." />
          ) : (
            <div className="space-y-3">
              {purchaseOrders.map((po) => {
                const line = po.lines[0];
                return (
                  <div
                    key={po.id}
                    className="rounded-2xl border p-4 text-[0.8125rem] space-y-3"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold">{po.poNumber}</span> · {po.supplierName} →{' '}
                        {po.destinationLocationName}
                      </div>
                      <span className="rounded-full border px-2.5 py-0.5 text-[0.7rem] font-bold uppercase">
                        {po.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                    {line ? (
                      <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {line.itemCode}: Ordered {line.orderedQuantity} {line.unit} · Received {line.receivedQuantity} · Rejected{' '}
                        {line.rejectedQuantity} · Remaining {line.remainingQuantity}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      {po.status === 'draft' ? (
                        <button
                          type="button"
                          onClick={() => submitPoMutation.mutate(po.id)}
                          className="min-h-[38px] rounded-xl border px-3 font-semibold cursor-pointer"
                        >
                          Submit for Approval
                        </button>
                      ) : null}
                      {po.status === 'submitted' ? (
                        <button
                          type="button"
                          onClick={() => approvePoMutation.mutate(po.id)}
                          className="min-h-[38px] rounded-xl px-3 font-semibold text-white cursor-pointer"
                          style={{ backgroundColor: 'var(--accent)' }}
                        >
                          Approve PO
                        </button>
                      ) : null}
                      {(po.status === 'approved' || po.status === 'partially_received') && line && line.remainingQuantity > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            step="any"
                            aria-label={`Receive quantity for ${po.poNumber}`}
                            placeholder="Recv qty"
                            value={rcptQty[po.id] ?? String(line.remainingQuantity)}
                            onChange={(e) => setRcptQty((p) => ({ ...p, [po.id]: e.target.value }))}
                            className="min-h-[38px] w-24 rounded-xl border px-2.5 tabular-nums"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          />
                          <input
                            type="number"
                            step="any"
                            aria-label={`Rejected quantity for ${po.poNumber}`}
                            placeholder="Rej"
                            value={rcptRejQty[po.id] ?? '0'}
                            onChange={(e) => setRcptRejQty((p) => ({ ...p, [po.id]: e.target.value }))}
                            className="min-h-[38px] w-20 rounded-xl border px-2.5 tabular-nums"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          />
                          <input
                            aria-label={`Lot number for ${po.poNumber}`}
                            placeholder="Lot #"
                            value={rcptLot[po.id] ?? ''}
                            onChange={(e) => setRcptLot((p) => ({ ...p, [po.id]: e.target.value }))}
                            className="min-h-[38px] w-32 rounded-xl border px-2.5"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          />
                          <select
                            value={rcptQuality[po.id] ?? 'accepted'}
                            onChange={(e) =>
                              setRcptQuality((p) => ({ ...p, [po.id]: e.target.value as PurchaseReceiptQualityStatus }))
                            }
                            className="min-h-[38px] rounded-xl border px-2"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <option value="accepted">accepted</option>
                            <option value="quarantined">quarantined</option>
                            <option value="rejected">rejected</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => receivePoMutation.mutate(po)}
                            className="min-h-[38px] rounded-xl px-3 font-semibold text-white cursor-pointer"
                            style={{ backgroundColor: 'var(--accent)' }}
                          >
                            Receive Delivery
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function TransfersTab({
  branchId,
  locations,
  lots,
  onChanged,
  showToast
}: {
  branchId: string;
  locations: Array<{ id: string; locationType: string; name: string; branchId: string | null }>;
  lots: Array<{ id: string; itemCode: string; lotNumber: string; availableQuantity: number; locationId: string }>;
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const transfersQuery = useQuery({
    queryKey: ['staff-inventory-transfers', branchId],
    queryFn: () => api.staffInventory.listTransfers()
  });

  const [sourceLocId, setSourceLocId] = useState('');
  const [destLocId, setDestLocId] = useState('');
  const [sourceLotId, setSourceLotId] = useState('');
  const [reqQty, setReqQty] = useState('100');

  const effectiveSourceId = sourceLocId || locations[0]?.id || '';
  const effectiveDestId =
    destLocId || locations.find((l) => l.branchId === branchId)?.id || locations[1]?.id || '';
  const selectedLot = lots.find((l) => l.id === sourceLotId) ?? lots[0];

  const createTrMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createTransfer({
        sourceLocationId: effectiveSourceId,
        destinationLocationId: effectiveDestId,
        lines: [
          {
            itemCode: selectedLot?.itemCode ?? 'espresso_beans',
            sourceLotId: selectedLot?.id ?? sourceLotId,
            requestedQuantity: Number(reqQty)
          }
        ]
      }),
    onSuccess: (res) => {
      showToast(`Requested transfer ${res.transfer.transferNumber}.`);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Transfer request failed.', 'error')
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.staffInventory.approveTransfer(id),
    onSuccess: () => {
      showToast('Transfer approved.');
      onChanged();
    }
  });
  const dispatchMutation = useMutation({
    mutationFn: (id: string) => api.staffInventory.dispatchTransfer(id),
    onSuccess: () => {
      showToast('Transfer dispatched (stock now in transit).');
      onChanged();
    }
  });
  const receiveMutation = useMutation({
    mutationFn: (tr: StockTransferDto) =>
      api.staffInventory.receiveTransfer(tr.id, {
        idempotencyKey: `ui-tr-rcpt-${tr.id}-${Date.now()}`,
        lines: tr.lines.map((l) => ({
          transferLineId: l.id,
          receivedQuantity: l.inTransitQuantity
        }))
      }),
    onSuccess: () => {
      showToast('Transfer received at destination preserving lot, expiry & cost.');
      onChanged();
    }
  });

  const transfers = transfersQuery.data?.transfers ?? [];

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <section className="surface-card rounded-3xl p-5 space-y-3">
        <h2 className="text-[1.0625rem] font-bold">Request Warehouse / Branch Transfer</h2>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createTrMutation.mutate();
          }}
        >
          <label className="block space-y-1 text-[0.75rem] font-semibold">
            <span>Source Location</span>
            <select
              value={effectiveSourceId}
              onChange={(e) => setSourceLocId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.locationType})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-[0.75rem] font-semibold">
            <span>Destination Location</span>
            <select
              value={effectiveDestId}
              onChange={(e) => setDestLocId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.locationType})
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-[0.75rem] font-semibold">
            <span>Source Lot</span>
            <select
              value={selectedLot?.id ?? ''}
              onChange={(e) => setSourceLotId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              {lots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lotNumber} · {l.itemCode} ({l.availableQuantity} avail)
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-[0.75rem] font-semibold">
            <span>Quantity</span>
            <input
              type="number"
              step="any"
              value={reqQty}
              onChange={(e) => setReqQty(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>
          <button
            type="submit"
            disabled={createTrMutation.isPending || !selectedLot}
            className="min-h-[44px] w-full rounded-xl px-4 text-[0.875rem] font-bold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            Request Stock Transfer
          </button>
        </form>
      </section>

      <section className="surface-card rounded-3xl p-5 space-y-3 xl:col-span-2">
        <h2 className="text-[1.0625rem] font-bold">Active Transfers &amp; In-Transit Stock</h2>
        {transfers.length === 0 ? (
          <EmptyState title="No transfers recorded" message="Dispatch stock between Central Warehouse and branch stockrooms." />
        ) : (
          <div className="space-y-3">
            {transfers.map((tr) => (
              <div
                key={tr.id}
                className="rounded-2xl border p-4 text-[0.8125rem] space-y-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold">
                    {tr.transferNumber}: {tr.sourceLocationName} → {tr.destinationLocationName}
                  </div>
                  <span className="rounded-full border px-2.5 py-0.5 text-[0.7rem] font-bold uppercase">
                    {tr.status.replace(/_/g, ' ')}
                  </span>
                </div>
                {tr.lines.map((l) => (
                  <div key={l.id} className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    {l.lotNumberSnapshot} ({l.itemCode}): Req {l.requestedQuantity} {l.unit} · In Transit{' '}
                    {l.inTransitQuantity} · Received {l.receivedQuantity}
                  </div>
                ))}
                <div className="flex flex-wrap gap-2 pt-1">
                  {tr.status === 'requested' ? (
                    <button
                      type="button"
                      onClick={() => approveMutation.mutate(tr.id)}
                      className="min-h-[38px] rounded-xl border px-3 font-semibold cursor-pointer"
                    >
                      Approve
                    </button>
                  ) : null}
                  {tr.status === 'approved' ? (
                    <button
                      type="button"
                      onClick={() => dispatchMutation.mutate(tr.id)}
                      className="min-h-[38px] rounded-xl px-3 font-semibold text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      Dispatch In Transit
                    </button>
                  ) : null}
                  {tr.status === 'in_transit' || tr.status === 'partially_received' ? (
                    <button
                      type="button"
                      onClick={() => receiveMutation.mutate(tr)}
                      className="min-h-[38px] rounded-xl px-3 font-semibold text-white cursor-pointer"
                      style={{ backgroundColor: '#047857' }}
                    >
                      Receive Transfer
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function CountsWasteCostingTab({
  branchId,
  lots,
  onChanged,
  showToast
}: {
  branchId: string;
  lots: Array<{ id: string; itemCode: string; lotNumber: string; quantityOnHand: number }>;
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const countsQuery = useQuery({
    queryKey: ['staff-inventory-counts', branchId],
    queryFn: () => api.staffInventory.listCounts({ branchId })
  });
  const wasteQuery = useQuery({
    queryKey: ['staff-inventory-waste', branchId],
    queryFn: () => api.staffInventory.listWaste({ branchId })
  });
  const usageQuery = useQuery({
    queryKey: ['staff-inventory-usage-report', branchId],
    queryFn: () => api.staffInventory.usageAndYieldReport(branchId)
  });

  const [countItemCode, setCountItemCode] = useState('espresso_beans');
  const [countQty, setCountQty] = useState('100');

  const [wasteItemCode, setWasteItemCode] = useState('espresso_beans');
  const [wasteReason, setWasteReason] = useState<InventoryWasteReason>('preparation_waste');
  const [wasteQty, setWasteQty] = useState('10');
  const [alreadyConsumed, setAlreadyConsumed] = useState(false);

  const [costItemCode, setCostItemCode] = useState('espresso_beans');
  const [costMicroCents, setCostMicroCents] = useState('350000');
  const [costReason, setCostReason] = useState('Supplier freight cost adjustment');

  const createCountMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createCount({
        branchId,
        lines: [{ itemCode: countItemCode.trim(), countedQuantity: Number(countQty) }]
      }),
    onSuccess: (res) => {
      showToast(`Count ${res.count.countNumber} submitted for manager approval.`);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Count failed.', 'error')
  });

  const approveCountMutation = useMutation({
    mutationFn: ({ countId, decision }: { countId: string; decision: 'approve' | 'reject' }) =>
      api.staffInventory.approveCount(countId, { decision }),
    onSuccess: (res) => {
      showToast(`Count ${res.count.countNumber} ${res.count.status}.`);
      onChanged();
    }
  });

  const recordWasteMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.recordWaste({
        branchId,
        itemCode: wasteItemCode.trim(),
        reason: wasteReason,
        quantity: Number(wasteQty),
        alreadyDeductedFromStock: alreadyConsumed
      }),
    onSuccess: () => {
      showToast('Waste record logged.');
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Waste log failed.', 'error')
  });

  const costAdjMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createCostAdjustment({
        itemCode: costItemCode.trim(),
        newUnitCostMicroCents: Number(costMicroCents),
        reason: costReason.trim()
      }),
    onSuccess: () => {
      showToast('Cost adjustment recorded without mutating historical transactions.');
      onChanged();
    }
  });

  void lots;
  const counts = countsQuery.data?.counts ?? [];
  const wasteRecords = wasteQuery.data?.wasteRecords ?? [];
  const report = usageQuery.data?.report;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Physical Counts */}
        <section className="surface-card rounded-3xl p-5 space-y-4">
          <h2 className="text-[1.0625rem] font-bold">Physical Stock Counts &amp; Manager Approval</h2>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              createCountMutation.mutate();
            }}
          >
            <input
              value={countItemCode}
              onChange={(e) => setCountItemCode(e.target.value)}
              placeholder="Item code"
              className="min-h-[44px] flex-1 rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
            <input
              type="number"
              step="any"
              value={countQty}
              onChange={(e) => setCountQty(e.target.value)}
              placeholder="Counted qty"
              className="min-h-[44px] w-28 rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-bold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              Submit Count
            </button>
          </form>

          <div className="space-y-2">
            {counts.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="font-bold">
                    {c.countNumber} · <span className="uppercase">{c.status}</span>
                  </div>
                  {c.lines.map((l) => (
                    <div key={l.id} className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {l.itemCode}: Expected {l.expectedQuantity} vs Counted {l.countedQuantity} (Var{' '}
                      {l.varianceQuantity > 0 ? `+${l.varianceQuantity}` : l.varianceQuantity})
                    </div>
                  ))}
                </div>
                {c.status === 'submitted' ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => approveCountMutation.mutate({ countId: c.id, decision: 'approve' })}
                      className="min-h-[36px] rounded-xl bg-emerald-700 px-3 text-[0.75rem] font-semibold text-white cursor-pointer"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => approveCountMutation.mutate({ countId: c.id, decision: 'reject' })}
                      className="min-h-[36px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                    >
                      Reject
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>

        {/* Waste & Spoilage */}
        <section className="surface-card rounded-3xl p-5 space-y-4">
          <h2 className="text-[1.0625rem] font-bold">Waste &amp; Spoilage</h2>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              recordWasteMutation.mutate();
            }}
          >
            <div className="grid grid-cols-3 gap-2">
              <input
                value={wasteItemCode}
                onChange={(e) => setWasteItemCode(e.target.value)}
                placeholder="Item code"
                className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
              <select
                value={wasteReason}
                onChange={(e) => setWasteReason(e.target.value as InventoryWasteReason)}
                className="min-h-[44px] rounded-xl border px-2 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                {INVENTORY_WASTE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="any"
                value={wasteQty}
                onChange={(e) => setWasteQty(e.target.value)}
                placeholder="Qty"
                className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </div>
            <label className="flex items-center gap-2 text-[0.8125rem] cursor-pointer">
              <input
                type="checkbox"
                checked={alreadyConsumed}
                onChange={(e) => setAlreadyConsumed(e.target.checked)}
              />
              <span>Already deducted on order/batch (log waste cost without double-deducting stock)</span>
            </label>
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl border px-4 text-[0.875rem] font-bold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              Record Waste Event
            </button>
          </form>

          <div className="space-y-2">
            {wasteRecords.slice(0, 6).map((w) => (
              <div
                key={w.id}
                className="flex items-center justify-between rounded-xl border px-3 py-2 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <span className="font-semibold">{w.itemCode}</span> · {w.reason.replace(/_/g, ' ')} (
                  {w.quantity} {w.unit})
                  {w.alreadyDeductedFromStock ? ' · already deducted' : ''}
                </div>
                <div className="font-bold tabular-nums">{formatUsdCents(w.totalCostCents)}</div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Cost Adjustment & Expected vs Actual Usage Report */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="surface-card rounded-3xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" aria-hidden="true" />
            <h2 className="text-[1.0625rem] font-bold">Historical Cost Correction (Additive)</h2>
          </div>
          <form
            className="space-y-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              costAdjMutation.mutate();
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <input
                value={costItemCode}
                onChange={(e) => setCostItemCode(e.target.value)}
                placeholder="Item code"
                className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
              <input
                type="number"
                value={costMicroCents}
                onChange={(e) => setCostMicroCents(e.target.value)}
                placeholder="Unit cost micro-cents"
                className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </div>
            <input
              value={costReason}
              onChange={(e) => setCostReason(e.target.value)}
              placeholder="Audit reason"
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl border px-4 text-[0.875rem] font-bold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              Record Cost Adjustment
            </button>
          </form>
        </section>

        <section className="surface-card rounded-3xl p-5 space-y-3">
          <h2 className="text-[1.0625rem] font-bold">Expected vs Actual Usage &amp; Batch Yield</h2>
          {report ? (
            <div className="space-y-2 text-[0.8125rem]">
              {report.expectedIngredientUsage.slice(0, 6).map((u) => (
                <div key={u.itemCode} className="flex justify-between tabular-nums">
                  <span className="font-semibold">{u.itemCode}</span>
                  <span>
                    Expected {u.expectedQuantity} {u.unit} · Consumed {u.consumedQuantity} · Wasted{' '}
                    {u.wastedQuantity}
                  </span>
                </div>
              ))}
              {report.expectedIngredientUsage.length === 0 ? (
                <p style={{ color: 'var(--text-secondary)' }}>No order consumption recorded yet.</p>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function EquipmentTelemetryTab({
  branchId,
  onChanged,
  showToast
}: {
  branchId: string;
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const overviewQuery = useQuery({
    queryKey: ['staff-equipment-overview', branchId],
    queryFn: () => api.staffEquipment.getOverview(branchId)
  });

  const simulateMutation = useMutation({
    mutationFn: ({
      equipmentCode,
      scenario
    }: {
      equipmentCode: string;
      scenario: EquipmentSimulationScenario;
    }) =>
      api.staffEquipment.simulate({
        branchId,
        equipmentCode,
        scenario
      }),
    onSuccess: (res) => {
      showToast(`Simulated "${res.scenario}" (${res.processingOutcome}).`);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Simulation failed.', 'error')
  });

  const overrideMutation = useMutation({
    mutationFn: ({
      equipmentCode,
      manualOverrideActive,
      isOperational,
      reason
    }: {
      equipmentCode: string;
      manualOverrideActive: boolean;
      isOperational?: boolean;
      reason?: string;
    }) =>
      api.staffEquipment.setManualOverride({
        branchId,
        equipmentCode,
        manualOverrideActive,
        isOperational,
        reason
      }),
    onSuccess: () => {
      showToast('Equipment manual override updated.');
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Override failed.', 'error')
  });

  const overview = overviewQuery.data?.overview;
  const scenarios: EquipmentSimulationScenario[] = [
    'outage',
    'degraded',
    'stale',
    'duplicate',
    'out_of_order',
    'recovery'
  ];

  const equipmentList =
    overview?.equipment && overview.equipment.length > 0
      ? overview.equipment
      : [
          {
            id: 'default-espresso',
            merchantId: '',
            branchId,
            equipmentCode: 'espresso_machine',
            equipmentName: 'Primary Espresso Machine',
            isOperational: true,
            note: null,
            updatedAt: new Date().toISOString(),
            operationalStatus: 'operational' as const,
            readinessSource: 'telemetry' as const,
            manualOverrideActive: false,
            manualOverrideOperational: null,
            manualOverrideReason: null,
            manualOverrideAt: null,
            lastTelemetryStatus: null,
            lastTelemetryAt: null,
            lastSequenceNum: 0,
            staleAfterSeconds: 300,
            isStale: false,
            staleReason: null,
            affectedProducts: []
          }
        ];

  return (
    <div className="space-y-6">
      {/* Unverified Hardware Banner */}
      <div
        role="note"
        className="flex items-start gap-3 rounded-2xl border p-4 text-[0.8125rem]"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-subtle)'
        }}
      >
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
        <div>
          <div className="font-bold">Telemetry Simulator Mode — Live Hardware Unverified</div>
          <p style={{ color: 'var(--text-secondary)' }}>
            Software ingestion, deduplication, out-of-order rejection, stale fail-closed gating, and manual
            override precedence are verified using fixtures and this simulator. Live physical espresso &amp; ice
            machine telemetry remains unverified until hardware probes are connected.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {equipmentList.map((eq) => (
          <section key={eq.equipmentCode} className="surface-card rounded-3xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-[1.0625rem] font-bold flex items-center gap-2">
                  <Wrench className="h-4 w-4" aria-hidden="true" />
                  {eq.equipmentName}
                </h2>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  <code>{eq.equipmentCode}</code> · Source: <strong>{eq.readinessSource}</strong> · Seq #
                  {eq.lastSequenceNum}
                </div>
              </div>

              <span
                className="rounded-full px-3 py-1 text-[0.75rem] font-bold uppercase"
                style={{
                  backgroundColor: eq.maintenanceRestrictionActive
                    ? 'var(--signal-danger-bg)'
                    : eq.isOperational
                      ? 'var(--signal-ready-bg)'
                      : 'var(--signal-danger-bg)',
                  color: eq.maintenanceRestrictionActive
                    ? 'var(--signal-danger)'
                    : eq.isOperational
                      ? 'var(--signal-ready)'
                      : 'var(--signal-danger)'
                }}
              >
                {eq.maintenanceRestrictionActive
                  ? 'Out of Service (Maintenance)'
                  : eq.isStale
                    ? 'Stale Fail-Closed'
                    : eq.operationalStatus}
              </span>
            </div>

            <div className="text-[0.8125rem] space-y-1" style={{ color: 'var(--text-secondary)' }}>
              <div>
                Last telemetry: {eq.lastTelemetryStatus ?? 'none'}{' '}
                {eq.lastTelemetryAt ? `(${new Date(eq.lastTelemetryAt).toLocaleString()})` : ''}
              </div>
              {eq.maintenanceRestrictionActive ? (
                <div
                  className="rounded-xl border px-3 py-2 font-semibold space-y-1"
                  style={{
                    borderColor: 'var(--signal-danger)',
                    backgroundColor: 'var(--signal-danger-bg)',
                    color: 'var(--signal-danger)'
                  }}
                >
                  <div>
                    Maintenance lockout active:{' '}
                    {eq.maintenanceRestrictionReason || 'Open out-of-service repair ticket'}
                  </div>
                  <Link
                    to="../operations?tab=maintenance"
                    className="inline-block underline"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Manage repair ticket in Daily Ops
                  </Link>
                </div>
              ) : null}
              {eq.staleReason ? <div className="text-amber-700 font-medium">{eq.staleReason}</div> : null}
              {eq.manualOverrideActive ? (
                <div className="font-semibold text-indigo-700">
                  Manual override active ({eq.manualOverrideOperational ? 'Forced Operational' : 'Forced Offline'}):{' '}
                  {eq.manualOverrideReason}
                </div>
              ) : null}
              {eq.affectedProducts && eq.affectedProducts.length > 0 ? (
                <div>
                  Blocks {eq.affectedProducts.length} product(s) when unavailable:{' '}
                  {eq.affectedProducts.slice(0, 3).map((p) => p.name).join(', ')}
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <div className="text-[0.75rem] font-bold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                Local Telemetry Simulator
              </div>
              <div className="flex flex-wrap gap-2">
                {scenarios.map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    disabled={simulateMutation.isPending}
                    onClick={() => simulateMutation.mutate({ equipmentCode: eq.equipmentCode, scenario: sc })}
                    className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold capitalize cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  >
                    Simulate {sc.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-[0.75rem] font-bold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
                Authorized Manual Override (Precedes Telemetry)
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={Boolean(eq.maintenanceRestrictionActive)}
                  title={
                    eq.maintenanceRestrictionActive
                      ? 'Close active repair ticket before restoring service'
                      : undefined
                  }
                  onClick={() =>
                    overrideMutation.mutate({
                      equipmentCode: eq.equipmentCode,
                      manualOverrideActive: true,
                      isOperational: true,
                      reason: 'Staff confirmed backup unit operational'
                    })
                  }
                  className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer disabled:opacity-50"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Force Operational
                </button>
                <button
                  type="button"
                  onClick={() =>
                    overrideMutation.mutate({
                      equipmentCode: eq.equipmentCode,
                      manualOverrideActive: true,
                      isOperational: false,
                      reason: 'Manual maintenance lockout'
                    })
                  }
                  className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Force Offline
                </button>
                {eq.manualOverrideActive ? (
                  <button
                    type="button"
                    onClick={() =>
                      overrideMutation.mutate({
                        equipmentCode: eq.equipmentCode,
                        manualOverrideActive: false
                      })
                    }
                    className="min-h-[38px] rounded-xl px-3 text-[0.75rem] font-semibold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    Clear Override (Follow Telemetry)
                  </button>
                ) : null}
              </div>
            </div>
          </section>
        ))}
      </div>

      {/* Recent Telemetry Events */}
      {overview && overview.recentEvents.length > 0 ? (
        <section className="surface-card rounded-3xl p-5 space-y-3">
          <h2 className="text-[1.0625rem] font-bold">Recent Telemetry Event Log</h2>
          <div className="space-y-2 text-[0.8125rem]">
            {overview.recentEvents.slice(0, 10).map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <code>{ev.equipmentCode}</code> · <strong>{ev.operationalStatus}</strong> · seq #{ev.sequenceNum} ·{' '}
                  <code>{ev.eventId}</code>
                </div>
                <span className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {ev.processingOutcome}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
