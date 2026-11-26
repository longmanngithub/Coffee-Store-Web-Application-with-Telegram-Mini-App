import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CustomDatePicker } from '../../design-system/DateTimeField.js';
import {
  AlertTriangle,
  ArrowRightLeft,
  Boxes,
  ChefHat,
  ClipboardCheck,
  Coffee,
  DollarSign,
  Factory,
  FlaskConical,
  Info,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Truck
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ALLERGEN_TAGS,
  INVENTORY_ITEM_TYPES,
  INVENTORY_WASTE_REASONS,
  RECIPE_RULE_TYPES,
  RECIPE_UNITS,
  calculateProductServingAvailability,
  formatUsdCents,
  type BranchIngredientStockDto,
  type InventoryItemDto,
  type InventoryItemType,
  type InventoryValuationMethod,
  type InventoryWasteReason,
  type PurchaseOrderDto,
  type PurchaseReceiptQualityStatus,
  type RecipeRuleType,
  type RecipeUnit,
  type StockTransferDto
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox, ToggleSwitch } from '../../design-system/FormControls.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../design-system/InfiniteScrollList.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { PageTransition } from '../../design-system/MotionPrimitives.js';
import { Skeleton, StaffInventorySkeleton } from '../../design-system/PageSkeletons.js';
import {
  StaffMetricCard,
  StaffPageHeader,
  StaffSubTabs
} from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError, type StaffMenuResponse } from '../../lib/apiClient.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';
import { ImageUploadField } from './ImageUploadField.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';

type InventoryTab =
  | 'stock'
  | 'recipes'
  | 'batches'
  | 'procurement'
  | 'transfers'
  | 'counts_waste';

/** 1 USD = 100 cents = 1,000,000 micro-cents (10,000 micro-cents per cent). */
function microCentsToUsdNumber(microCents: number): number {
  return microCents / 1_000_000;
}

function formatUsdFromMicroCents(microCents: number): string {
  const val = microCentsToUsdNumber(microCents);
  if (val === 0) return '$0.00';
  if (val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(2)}`;
}

function usdToMicroCents(usdText: string): number {
  const num = Number.parseFloat(usdText || '0');
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 1_000_000);
}

interface IngredientPickerOption {
  itemCode: string;
  name: string;
  unit: RecipeUnit;
  itemType: InventoryItemType;
  defaultUnitCostMicroCents: number;
  availableQuantity?: number;
}

function mergeCatalogIngredients(
  catalogItems: InventoryItemDto[],
  stocks: BranchIngredientStockDto[]
): IngredientPickerOption[] {
  const map = new Map<string, IngredientPickerOption>();
  for (const it of catalogItems) {
    map.set(it.itemCode, {
      itemCode: it.itemCode,
      name: it.name,
      unit: it.baseUnit,
      itemType: it.itemType,
      defaultUnitCostMicroCents: it.weightedAvgCostMicroCents || it.defaultUnitCostMicroCents || 0
    });
  }
  for (const st of stocks) {
    const existing = map.get(st.ingredientCode);
    if (existing) {
      existing.availableQuantity = st.availableQuantity;
    } else {
      map.set(st.ingredientCode, {
        itemCode: st.ingredientCode,
        name: st.ingredientName,
        unit: st.unit,
        itemType: 'ingredient',
        defaultUnitCostMicroCents: 0,
        availableQuantity: st.availableQuantity
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function IngredientThumb({
  itemCode,
  name,
  imagePath,
  itemType = 'ingredient',
  size = 'md'
}: {
  itemCode: string;
  name: string;
  imagePath?: string | null;
  itemType?: InventoryItemType;
  size?: 'sm' | 'md';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const dim = size === 'sm' ? 'h-7 w-7 rounded-lg' : 'h-10 w-10 rounded-xl';
  const iconDim = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const safeCode = itemCode.replace(/[^a-zA-Z0-9_-]/g, '_');
  const resolvedSrc = imagePath?.trim() || (safeCode ? `/images/ingredients/${safeCode}.webp` : '');

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedSrc]);

  if (!imgFailed && resolvedSrc) {
    return (
      <img
        src={resolvedSrc}
        alt={name}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className={`${dim} shrink-0 border object-cover`}
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
      />
    );
  }

  const Icon = itemType === 'packaging' ? Package : itemType === 'prepared_item' ? FlaskConical : Coffee;
  const toneBg =
    itemType === 'packaging'
      ? 'var(--bg-subtle)'
      : itemType === 'prepared_item'
        ? 'var(--signal-preparing-bg)'
        : 'var(--accent-tint)';
  const toneFg =
    itemType === 'packaging'
      ? 'var(--text-secondary)'
      : itemType === 'prepared_item'
        ? 'var(--signal-preparing)'
        : 'var(--accent-primary)';

  return (
    <span
      className={`${dim} inline-flex shrink-0 items-center justify-center border`}
      style={{ borderColor: 'var(--border-subtle)', backgroundColor: toneBg, color: toneFg }}
      aria-hidden="true"
    >
      <Icon className={iconDim} />
    </span>
  );
}

export function StaffInventoryPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const branchCtx = useOptionalStaffBranch();

  const [activeTab, setActiveTab] = useState<InventoryTab>('stock');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const [servingsSearch, setServingsSearch] = useState('');
  const [receiveDrawerOpen, setReceiveDrawerOpen] = useState(false);

  const branchesQuery = useQuery({
    queryKey: ['staff-branches'],
    queryFn: () => api.locations.list()
  });
  const locationsQuery = useQuery({
    queryKey: ['staff-inventory-locations'],
    queryFn: () => api.staffInventory.listLocations()
  });
  const catalogItemsQuery = useQuery({
    queryKey: ['staff-inventory-items'],
    queryFn: () => api.staffInventory.listItems()
  });

  const branches =
    branchCtx && branchCtx.branches.length > 0
      ? branchCtx.branches
      : (branchesQuery.data?.locations ?? []);
  const activeBranchId = branchCtx?.activeBranchId || selectedBranchId || branches[0]?.id || '';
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
  const menuImagesQuery = useQuery({
    queryKey: ['staff-menu-recipes', activeBranchId],
    queryFn: () => api.staffMenu.list(activeBranchId),
    enabled: Boolean(activeBranchId)
  });

  const invalidateAllInventory = () => {
    invalidateInventoryAndAvailabilityQueries(qc);
    broadcastInventoryAndAvailabilityChange('staff_inventory');
  };

  const ledger = ledgerQuery.data;
  const lotsScroll = useInfiniteScroll(ledger?.lots ?? [], {
    initialCount: 25,
    step: 25,
    resetKey: activeBranchId
  });
  const inventoryLocations = locationsQuery.data?.locations ?? [];
  const ingredientOptions = useMemo(
    () => mergeCatalogIngredients(catalogItemsQuery.data?.items ?? [], ledger?.stocks ?? []),
    [catalogItemsQuery.data?.items, ledger?.stocks]
  );
  const itemTypeByCode = useMemo(
    () => new Map(ingredientOptions.map((item) => [item.itemCode, item.itemType] as const)),
    [ingredientOptions]
  );
  const itemMetaByCode = useMemo(() => {
    const map = new Map<string, InventoryItemDto>();
    for (const item of catalogItemsQuery.data?.items ?? []) {
      map.set(item.itemCode, item);
    }
    for (const item of ledger?.items ?? []) {
      map.set(item.itemCode, item);
    }
    return map;
  }, [catalogItemsQuery.data?.items, ledger?.items]);
  const productById = useMemo(
    () => new Map((menuImagesQuery.data?.products ?? []).map((p) => [p.id, p] as const)),
    [menuImagesQuery.data?.products]
  );

  // Edit Ingredient Property & Image Modal State
  const [editingItemDraft, setEditingItemDraft] = useState<{
    itemCode: string;
    name: string;
    nameKh: string;
    itemType: InventoryItemType;
    baseUnit: RecipeUnit;
    reorderPoint: string;
    parLevel: string;
    defaultUnitUsd: string;
    imagePath: string;
    notes: string;
    allergenTags: string[];
    isLotTracked: boolean;
    isActive: boolean;
  } | null>(null);

  const saveIngredientMutation = useMutation({
    mutationFn: () => {
      if (!editingItemDraft) throw new Error('No ingredient selected.');
      return api.staffInventory.upsertItem({
        itemCode: editingItemDraft.itemCode,
        name: editingItemDraft.name.trim(),
        nameKh: editingItemDraft.nameKh.trim() || null,
        itemType: editingItemDraft.itemType,
        baseUnit: editingItemDraft.baseUnit,
        reorderPoint: Math.max(0, Number(editingItemDraft.reorderPoint) || 0),
        parLevel: Math.max(0, Number(editingItemDraft.parLevel) || 0),
        defaultUnitCostMicroCents: usdToMicroCents(editingItemDraft.defaultUnitUsd),
        imagePath: editingItemDraft.imagePath.trim() || '',
        notes: editingItemDraft.notes.trim(),
        allergenTags: editingItemDraft.allergenTags,
        isLotTracked: editingItemDraft.isLotTracked,
        isActive: editingItemDraft.isActive
      });
    },
    onSuccess: () => {
      showToast('Ingredient properties & photo saved');
      setEditingItemDraft(null);
      void qc.invalidateQueries({ queryKey: ['staff-inventory-items'] });
      invalidateAllInventory();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to save ingredient.', 'error');
    }
  });

  function openIngredientEditor(code: string, fallbackName: string, fallbackUnit: RecipeUnit) {
    const meta = itemMetaByCode.get(code);
    setEditingItemDraft({
      itemCode: code,
      name: meta?.name ?? fallbackName,
      nameKh: meta?.nameKh ?? '',
      itemType: meta?.itemType ?? itemTypeByCode.get(code) ?? 'ingredient',
      baseUnit: meta?.baseUnit ?? fallbackUnit,
      reorderPoint: String(meta?.reorderPoint ?? 0),
      parLevel: String(meta?.parLevel ?? 0),
      defaultUnitUsd: microCentsToUsdNumber(
        meta?.defaultUnitCostMicroCents ?? meta?.weightedAvgCostMicroCents ?? 0
      ).toFixed(4),
      imagePath: meta?.imagePath ?? '',
      notes: meta?.notes ?? '',
      allergenTags: [...(meta?.allergenTags ?? [])],
      isLotTracked: meta?.isLotTracked ?? true,
      isActive: meta?.isActive ?? true
    });
  }

  // Receive Lot Slide-over Form State (USD instead of micro-cents)
  const [createNewCatalogItem, setCreateNewCatalogItem] = useState(false);
  const [lotItemCode, setLotItemCode] = useState('');
  const [lotItemName, setLotItemName] = useState('');
  const [lotItemType, setLotItemType] = useState<InventoryItemType>('ingredient');
  const [lotUnit, setLotUnit] = useState<RecipeUnit>('g');
  const [lotNumber, setLotNumber] = useState('');
  const [lotQty, setLotQty] = useState('1000');
  const [lotCostMode, setLotCostMode] = useState<'total' | 'unit'>('total');
  const [lotTotalUsd, setLotTotalUsd] = useState('24.00');
  const [lotUnitUsd, setLotUnitUsd] = useState('0.024');
  const [lotExpiresAt, setLotExpiresAt] = useState('');

  useEffect(() => {
    if (!createNewCatalogItem && !lotItemCode && ingredientOptions.length > 0) {
      const first = ingredientOptions[0]!;
      setLotItemCode(first.itemCode);
      setLotItemName(first.name);
      setLotUnit(first.unit);
      setLotItemType(first.itemType);
      if (first.defaultUnitCostMicroCents > 0) {
        setLotUnitUsd(microCentsToUsdNumber(first.defaultUnitCostMicroCents).toFixed(4));
      }
    }
  }, [createNewCatalogItem, lotItemCode, ingredientOptions]);

  function handleSelectLotIngredient(code: string) {
    setLotItemCode(code);
    const match = ingredientOptions.find((i) => i.itemCode === code);
    if (match) {
      setLotItemName(match.name);
      setLotUnit(match.unit);
      setLotItemType(match.itemType);
      if (match.defaultUnitCostMicroCents > 0) {
        const unitUsd = microCentsToUsdNumber(match.defaultUnitCostMicroCents);
        setLotUnitUsd(unitUsd.toFixed(4));
        const q = Number.parseFloat(lotQty || '0');
        if (q > 0) setLotTotalUsd((unitUsd * q).toFixed(2));
      }
    }
  }

  const computedLotUnitMicro = useMemo(() => {
    const qtyNum = Math.max(0.0001, Number.parseFloat(lotQty || '1') || 1);
    if (lotCostMode === 'total') {
      const totalUsd = Number.parseFloat(lotTotalUsd || '0') || 0;
      return Math.round((totalUsd / qtyNum) * 1_000_000);
    }
    return usdToMicroCents(lotUnitUsd);
  }, [lotCostMode, lotQty, lotTotalUsd, lotUnitUsd]);

  const receiveLotMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.receiveManualLot({
        branchId: activeBranchId,
        itemCode: lotItemCode.trim(),
        itemName: lotItemName.trim() || lotItemCode.trim(),
        itemType: lotItemType,
        unit: lotUnit,
        lotNumber:
          lotNumber.trim() || `LOT-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
        quantity: Number(lotQty),
        unitCostMicroCents: computedLotUnitMicro,
        expiresAt: lotExpiresAt ? new Date(lotExpiresAt).toISOString() : null
      }),
    onSuccess: (res) => {
      showToast(`Received lot ${res.lot.lotNumber} (${res.lot.quantityOnHand} ${res.lot.unit}).`);
      setReceiveDrawerOpen(false);
      setLotNumber('');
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
          <Button size="sm" variant="secondary" onClick={() => void branchesQuery.refetch()}>
            Retry
          </Button>
        }
      />
    );
  }

  const tabs: Array<{ id: InventoryTab; label: string; icon: typeof Boxes }> = [
    { id: 'stock', label: 'Stock & Lots', icon: Boxes },
    { id: 'recipes', label: 'BoM Recipes & Servings', icon: ChefHat },
    { id: 'batches', label: 'Batch Prep', icon: Factory },
    { id: 'procurement', label: 'Suppliers & POs', icon: PackageCheck },
    { id: 'transfers', label: 'Transfers', icon: Truck },
    { id: 'counts_waste', label: 'Counts, Waste & Costing', icon: ClipboardCheck }
  ];

  return (
    <PageTransition className="w-full space-y-6">
      <StaffPageHeader
        title="Inventory &amp; Stock Operations"
        subtitle="FEFO lot ledger, modifier-aware Bill of Materials, USD costing, multi-line procurement, and transfers."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {branches.length > 0 ? (
              <div className="min-w-[220px]">
                <AnimatedSelect
                  aria-label="Active Branch"
                  size="sm"
                  searchable
                  disabled={Boolean(branchCtx?.isLocked)}
                  value={activeBranchId}
                  onChange={(val) => {
                    setSelectedBranchId(val);
                    branchCtx?.setActiveBranchId(val);
                  }}
                  options={branches.map((b) => ({
                    value: b.id,
                    label: b.name
                  }))}
                />
              </div>
            ) : null}

            <Button
              size="sm"
              variant="secondary"
              loading={expireUnpaidMutation.isPending}
              onClick={() => expireUnpaidMutation.mutate()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Release Expired Holds</span>
            </Button>

            <Button
              size="sm"
              className="rounded-full"
              onClick={() => setReceiveDrawerOpen(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Receive Stock Lot</span>
            </Button>
          </div>
        }
      />

      {/* Policy & Reconciliation Summary Strip */}
      {ledger ? (
        <section aria-label="Inventory health summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StaffMetricCard
            label="Tracked Ingredients"
            value={String(ledger.stocks.length)}
            hint={`${ledger.lots.filter((l) => l.effectiveStatus === 'available').length} active FEFO lots · ${ledger.reconciliation.discrepanciesCount} Discrepancies`}
          />
          <div className="surface-card rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="text-[0.75rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
              Valuation Policy
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="text-[1.125rem] font-extrabold uppercase">
                {ledger.policy.valuationMethod === 'weighted_average' ? 'Weighted Avg' : 'FIFO'}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={updatePolicyMutation.isPending}
                onClick={() =>
                  updatePolicyMutation.mutate({
                    valuationMethod: ledger.policy.valuationMethod === 'fifo' ? 'weighted_average' : 'fifo'
                  })
                }
              >
                Switch
              </Button>
            </div>
          </div>
          <StaffMetricCard
            label="Total Stock Value"
            value={formatUsdCents(
              Math.round(
                ledger.lots
                  .filter((l) => l.quantityOnHand > 0)
                  .reduce((sum, l) => sum + (l.quantityOnHand * l.unitCostMicroCents) / 10_000, 0)
              )
            )}
            accentColor="var(--price-accent)"
          />
          <StaffMetricCard
            label="Quarantined / Hold Lots"
            value={String(ledger.lots.filter((l) => l.effectiveStatus === 'quarantined').length)}
            accentColor={
              ledger.lots.some((l) => l.effectiveStatus === 'quarantined')
                ? 'var(--signal-preparing)'
                : undefined
            }
          />
        </section>
      ) : null}

      <StaffSubTabs
        ariaLabel="Inventory workflow tabs"
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={tabs.map((t) => ({ id: t.id, label: t.label }))}
      />

      {/* TAB 1: Stock & Lots */}
      {activeTab === 'stock' && ledger ? (
        <div key="tab-stock" className="animate-tab-panel space-y-6">
          <section className="surface-card space-y-5 rounded-3xl border p-5 sm:p-6" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[1.0625rem] font-bold">On-Hand, Reserved &amp; Available Balances</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  FEFO picks earliest valid expiry first, automatically skipping expired or quarantined lots.
                </p>
              </div>
              <Button size="sm" onClick={() => setReceiveDrawerOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Receive Stock Lot</span>
              </Button>
            </div>

            {ledger.stocks.length === 0 ? (
              <EmptyState
                title="No lots received at this branch yet"
                message="Use Receive Stock Lot or dispatch a warehouse transfer to populate this branch."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[0.8125rem]">
                  <thead>
                    <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                      <th className="py-2.5 pr-3 font-semibold">Ingredient</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">On Hand</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Reserved</th>
                      <th className="py-2.5 pr-3 text-right font-semibold">Available</th>
                      <th className="py-2.5 text-right font-semibold">Customize</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.stocks.map((st) => {
                      const meta = itemMetaByCode.get(st.ingredientCode);
                      return (
                        <tr key={st.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                          <td className="py-3 pr-3">
                            <div className="flex items-center gap-3">
                              <IngredientThumb
                                itemCode={st.ingredientCode}
                                name={st.ingredientName}
                                imagePath={st.imagePath ?? meta?.imagePath}
                                itemType={st.itemType ?? meta?.itemType ?? itemTypeByCode.get(st.ingredientCode) ?? 'ingredient'}
                              />
                              <div className="min-w-0">
                                <div className="truncate font-semibold">{st.ingredientName}</div>
                                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                  {st.ingredientCode} · {st.unit}
                                  {(st.parLevel ?? meta?.parLevel) ? ` · Par ${st.parLevel ?? meta?.parLevel}` : ''}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 pr-3 text-right font-semibold tabular-nums">
                            {st.onHandQuantity} {st.unit}
                          </td>
                          <td className="py-3 pr-3 text-right tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                            {st.reservedQuantity} {st.unit}
                          </td>
                          <td className="py-3 pr-3 text-right font-bold tabular-nums" style={{ color: 'var(--signal-ready)' }}>
                            {st.availableQuantity} {st.unit}
                          </td>
                          <td className="py-3 text-right">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openIngredientEditor(st.ingredientCode, st.ingredientName, st.unit)}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Edit</span>
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Makeable Servings Live Preview + Lot FEFO Ledger */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {(ledger.productServings?.length ?? 0) > 0 ? (
              <section className="surface-card space-y-3 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[1rem] font-bold">Makeable Servings Now</h3>
                    <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Derived live from branch BoM recipes and unreserved FEFO lots.
                    </p>
                  </div>
                  <input
                    type="search"
                    value={servingsSearch}
                    onChange={(e) => setServingsSearch(e.target.value)}
                    placeholder="Filter menu item…"
                    className="min-h-[38px] rounded-full border px-4 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  />
                </div>
                <div className="max-h-80 divide-y overflow-y-auto rounded-2xl border" style={{ borderColor: 'var(--border-subtle)' }}>
                  {filteredProductServings.map((ps) => {
                    const productMeta = productById.get(ps.productId);
                    return (
                      <div key={ps.productId} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-[0.8125rem]" style={{ borderColor: 'var(--border-subtle)' }}>
                        <div className="flex min-w-0 items-center gap-2.5">
                          <DrinkImage
                            src={productMeta?.imagePath ?? null}
                            alt={ps.productName}
                            className="h-9 w-9 shrink-0 rounded-xl"
                            compact
                          />
                          <div className="min-w-0">
                            <span className="block truncate font-semibold">{ps.productName}</span>
                            {ps.categoryName ? (
                              <span className="block text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                {ps.categoryName}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold tabular-nums"
                        style={{
                          backgroundColor:
                            ps.servingStatus === 'confirmed'
                              ? 'var(--signal-ready-bg)'
                              : ps.servingStatus === 'out_of_stock'
                                ? 'var(--signal-danger-bg)'
                                : 'var(--signal-preparing-bg)',
                          color:
                            ps.servingStatus === 'confirmed'
                              ? 'var(--signal-ready)'
                              : ps.servingStatus === 'out_of_stock'
                                ? 'var(--signal-danger)'
                                : 'var(--signal-preparing)'
                        }}
                      >
                        {ps.statusSummary}
                      </span>
                    </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

            <section className="surface-card space-y-3 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
              <h3 className="text-[1rem] font-bold">Active Lots (FEFO Priority)</h3>
              {ledger.lots.length === 0 ? (
                <EmptyState
                  title="No lot records yet"
                  message="Receive inventory into this branch stockroom to track batch expiries and FEFO consumption."
                />
              ) : (
                <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                  {lotsScroll.visibleItems.map((lot) => (
                    <div
                      key={lot.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3.5 text-[0.8125rem]"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <IngredientThumb
                          itemCode={lot.itemCode}
                          name={lot.itemName ?? lot.itemCode}
                          imagePath={itemMetaByCode.get(lot.itemCode)?.imagePath}
                          itemType={itemTypeByCode.get(lot.itemCode) ?? 'ingredient'}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold">{lot.itemName}</span>
                          <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {lot.lotNumber}
                          </span>
                          <span
                            className="rounded-full px-2 py-0.5 text-[0.6875rem] font-bold uppercase"
                            style={{
                              backgroundColor:
                                lot.effectiveStatus === 'available'
                                  ? 'var(--signal-ready-bg)'
                                  : lot.effectiveStatus === 'quarantined'
                                    ? 'var(--signal-preparing-bg)'
                                    : 'var(--signal-danger-bg)',
                              color:
                                lot.effectiveStatus === 'available'
                                  ? 'var(--signal-ready)'
                                  : lot.effectiveStatus === 'quarantined'
                                    ? 'var(--signal-preparing)'
                                    : 'var(--signal-danger)'
                            }}
                          >
                            {lot.effectiveStatus}
                          </span>
                        </div>
                        <div className="text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          Avail {lot.availableQuantity} / {lot.quantityOnHand} {lot.unit} · Cost{' '}
                          {formatUsdFromMicroCents(lot.unitCostMicroCents)}/{lot.unit}
                          {lot.expiresAt ? ` · Exp ${lot.expiresAt.slice(0, 10)}` : ' · No expiry'}
                        </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {lot.status !== 'quarantined' && lot.quantityOnHand > 0 ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              lotStatusMutation.mutate({
                                lotId: lot.id,
                                status: 'quarantined',
                                reason: 'Staff quality hold inspection'
                              })
                            }
                          >
                            Quarantine
                          </Button>
                        ) : lot.status === 'quarantined' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              lotStatusMutation.mutate({
                                lotId: lot.id,
                                status: 'available',
                                reason: 'Released after QC pass'
                              })
                            }
                          >
                            Release QC
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  <InfiniteScrollSentinel
                    hasMore={lotsScroll.hasMore}
                    remainingCount={lotsScroll.remainingCount}
                    sentinelRef={lotsScroll.sentinelRef}
                    onLoadMore={lotsScroll.loadMore}
                    itemLabel="lots"
                  />
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {/* Receive Lot Modal (USD Costing + Searchable Picker) */}
      <ModalDialog
        open={receiveDrawerOpen}
        onOpenChange={setReceiveDrawerOpen}
        title="Receive Stock Lot"
        description="Log incoming ingredients or packaging in USD with automatic unit cost calculation."
        maxWidthClass="max-w-xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            receiveLotMutation.mutate();
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              Ingredient Selection
            </span>
            <button
              type="button"
              onClick={() => {
                setCreateNewCatalogItem((prev) => !prev);
                if (!createNewCatalogItem) {
                  setLotItemCode('');
                  setLotItemName('');
                }
              }}
              className="text-[0.75rem] font-semibold underline cursor-pointer"
              style={{ color: 'var(--accent-primary)' }}
            >
              {createNewCatalogItem ? 'Pick Existing Ingredient' : '+ Create New Ingredient'}
            </button>
          </div>

          {!createNewCatalogItem && ingredientOptions.length > 0 ? (
            <div className="space-y-1">
              <label className="block text-[0.8125rem] font-semibold">Search Ingredient</label>
              <AnimatedSelect
                searchable
                aria-label="Select catalog ingredient"
                value={lotItemCode}
                onChange={handleSelectLotIngredient}
                options={ingredientOptions.map((opt) => ({
                  value: opt.itemCode,
                  label: `${opt.name} (${opt.unit})${opt.availableQuantity !== undefined ? ` · ${opt.availableQuantity} on hand` : ''}`
                }))}
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Ingredient Name</span>
                <input
                  required
                  value={lotItemName}
                  onChange={(e) => {
                    const v = e.target.value;
                    setLotItemName(v);
                    if (!lotItemCode || createNewCatalogItem) {
                      setLotItemCode(
                        v
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '_')
                          .replace(/^_+|_+$/g, '')
                      );
                    }
                  }}
                  placeholder="Oat Milk 1L"
                  className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Catalog Code</span>
                <input
                  required
                  value={lotItemCode}
                  onChange={(e) => setLotItemCode(e.target.value)}
                  placeholder="oat_milk"
                  className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <span className="block text-[0.8125rem] font-semibold">Type</span>
              <AnimatedSelect
                aria-label="Item type"
                size="sm"
                value={lotItemType}
                onChange={(val) => setLotItemType(val as InventoryItemType)}
                options={INVENTORY_ITEM_TYPES.map((t) => ({ value: t, label: t }))}
              />
            </div>
            <div className="space-y-1">
              <span className="block text-[0.8125rem] font-semibold">Unit</span>
              <AnimatedSelect
                aria-label="Unit"
                size="sm"
                value={lotUnit}
                onChange={(val) => setLotUnit(val as RecipeUnit)}
                options={RECIPE_UNITS.map((u) => ({ value: u, label: u }))}
              />
            </div>
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Qty ({lotUnit})</span>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={lotQty}
                onChange={(e) => setLotQty(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
          </div>

          <div className="space-y-2 rounded-2xl border p-3.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.8125rem] font-semibold">Cost Entry (USD)</span>
              <div className="inline-flex rounded-full p-0.5" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                {(['total', 'unit'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setLotCostMode(m)}
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold cursor-pointer"
                    style={{
                      backgroundColor: lotCostMode === m ? 'var(--accent-primary)' : 'transparent',
                      color: lotCostMode === m ? 'var(--on-accent)' : 'var(--text-secondary)'
                    }}
                  >
                    {m === 'total' ? 'Total Spend' : `Per ${lotUnit}`}
                  </button>
                ))}
              </div>
            </div>
            {lotCostMode === 'total' ? (
              <label className="block space-y-1 text-[0.75rem] font-medium">
                <span>Total Invoice Amount (USD)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={lotTotalUsd}
                  onChange={(e) => setLotTotalUsd(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
            ) : (
              <label className="block space-y-1 text-[0.75rem] font-medium">
                <span>Cost Per {lotUnit} (USD)</span>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  required
                  value={lotUnitUsd}
                  onChange={(e) => setLotUnitUsd(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </label>
            )}
            <p className="text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
              Effective Cost: <strong>{formatUsdFromMicroCents(computedLotUnitMicro)}/{lotUnit}</strong>
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Lot # (blank = auto)</span>
              <input
                value={lotNumber}
                onChange={(e) => setLotNumber(e.target.value)}
                placeholder="LOT-2026-01"
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <div className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Expiry Date</span>
              <CustomDatePicker
                aria-label="Expiry Date"
                value={lotExpiresAt}
                onChange={setLotExpiresAt}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setReceiveDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={receiveLotMutation.isPending}>
              Receive Into Stockroom
            </Button>
          </div>
        </form>
      </ModalDialog>

      {/* Edit Ingredient Properties & Picture Modal */}
      <ModalDialog
        open={Boolean(editingItemDraft)}
        onOpenChange={(open) => {
          if (!open) setEditingItemDraft(null);
        }}
        title={
          editingItemDraft
            ? `Customize Ingredient · ${editingItemDraft.name}`
            : 'Customize Ingredient'
        }
        description="Customize stock properties, par/reorder thresholds, USD unit cost, allergens, and photo."
        maxWidthClass="max-w-xl"
      >
        {editingItemDraft ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveIngredientMutation.mutate();
            }}
          >
            <ImageUploadField
              label="Ingredient Photo"
              drinkName={editingItemDraft.name}
              value={editingItemDraft.imagePath}
              onChange={(url) =>
                setEditingItemDraft((prev) => (prev ? { ...prev, imagePath: url } : null))
              }
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Ingredient Name (EN)</span>
                <input
                  required
                  value={editingItemDraft.name}
                  onChange={(e) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, name: e.target.value } : null
                    )
                  }
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Khmer Name (optional)</span>
                <input
                  value={editingItemDraft.nameKh}
                  onChange={(e) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, nameKh: e.target.value } : null
                    )
                  }
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="col-span-2 sm:col-span-1 space-y-1">
                <span className="block text-[0.75rem] font-semibold">Type</span>
                <AnimatedSelect
                  size="sm"
                  aria-label="Edit ingredient type"
                  value={editingItemDraft.itemType}
                  onChange={(v) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, itemType: v as InventoryItemType } : null
                    )
                  }
                  options={INVENTORY_ITEM_TYPES.map((t) => ({ value: t, label: t }))}
                />
              </div>
              <div className="col-span-2 sm:col-span-1 space-y-1">
                <span className="block text-[0.75rem] font-semibold">Base Unit</span>
                <AnimatedSelect
                  size="sm"
                  aria-label="Edit ingredient base unit"
                  value={editingItemDraft.baseUnit}
                  onChange={(v) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, baseUnit: v as RecipeUnit } : null
                    )
                  }
                  options={RECIPE_UNITS.map((u) => ({ value: u, label: u }))}
                />
              </div>
              <label className="block space-y-1 text-[0.75rem] font-semibold">
                <span>Reorder Point</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={editingItemDraft.reorderPoint}
                  onChange={(e) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, reorderPoint: e.target.value } : null
                    )
                  }
                  className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
              <label className="block space-y-1 text-[0.75rem] font-semibold">
                <span>Par Level</span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={editingItemDraft.parLevel}
                  onChange={(e) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, parLevel: e.target.value } : null
                    )
                  }
                  className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Default Unit Cost (USD per {editingItemDraft.baseUnit})</span>
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={editingItemDraft.defaultUnitUsd}
                  onChange={(e) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, defaultUnitUsd: e.target.value } : null
                    )
                  }
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Storage / Handling Notes</span>
                <input
                  value={editingItemDraft.notes}
                  onChange={(e) =>
                    setEditingItemDraft((prev) =>
                      prev ? { ...prev, notes: e.target.value } : null
                    )
                  }
                  placeholder="Keep refrigerated 2–4°C, 7d shelf life open"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[0.75rem] font-semibold">Allergen Tags</span>
              <div className="flex flex-wrap gap-1.5">
                {ALLERGEN_TAGS.map((tag) => {
                  const active = editingItemDraft.allergenTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setEditingItemDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                allergenTags: active
                                  ? prev.allergenTags.filter((t) => t !== tag)
                                  : [...prev.allergenTags, tag]
                              }
                            : null
                        )
                      }
                      className="rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold uppercase cursor-pointer"
                      style={{
                        borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap gap-5 pt-1">
              <ToggleSwitch
                checked={editingItemDraft.isLotTracked}
                onChange={(checked) =>
                  setEditingItemDraft((prev) => (prev ? { ...prev, isLotTracked: checked } : null))
                }
                label="FEFO Lot Tracked"
              />
              <ToggleSwitch
                checked={editingItemDraft.isActive}
                onChange={(checked) =>
                  setEditingItemDraft((prev) => (prev ? { ...prev, isActive: checked } : null))
                }
                label="Active Catalog Item"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setEditingItemDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saveIngredientMutation.isPending}>
                Save Ingredient
              </Button>
            </div>
          </form>
        ) : null}
      </ModalDialog>

      {/* TAB 2: Modifier-Aware BoM Recipes */}
      {activeTab === 'recipes' && activeBranchId ? (
        <RecipesAvailabilityTab
          branchId={activeBranchId}
          stocks={ledger?.stocks ?? []}
          ingredientOptions={ingredientOptions}
          itemMetaByCode={itemMetaByCode}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 3: Batch Prep */}
      {activeTab === 'batches' && activeBranchId ? (
        <BatchPrepTab
          branchId={activeBranchId}
          ingredientOptions={ingredientOptions}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 4: Suppliers & POs */}
      {activeTab === 'procurement' && activeBranchId ? (
        <ProcurementTab
          branchId={activeBranchId}
          locations={inventoryLocations}
          ingredientOptions={ingredientOptions}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 5: Warehouses & Transfers */}
      {activeTab === 'transfers' && activeBranchId ? (
        <TransfersTab
          branchId={activeBranchId}
          locations={inventoryLocations}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}

      {/* TAB 6: Counts, Waste & Costing */}
      {activeTab === 'counts_waste' && activeBranchId ? (
        <CountsWasteCostingTab
          branchId={activeBranchId}
          ingredientOptions={ingredientOptions}
          onChanged={invalidateAllInventory}
          showToast={showToast}
        />
      ) : null}
    </PageTransition>
  );
}

// ============================================================================
// Batch Prep Tab (Multi-line Inputs + Slide-over Drawer)
// ============================================================================

function BatchPrepTab({
  branchId,
  ingredientOptions,
  onChanged,
  showToast
}: {
  branchId: string;
  ingredientOptions: IngredientPickerOption[];
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const batchesQuery = useQuery({
    queryKey: ['staff-inventory-batches', branchId],
    queryFn: () => api.staffInventory.listBatches({ branchId })
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [outputItemCode, setOutputItemCode] = useState('cold_brew_concentrate');
  const [outputItemName, setOutputItemName] = useState('Kampot Cold Brew Concentrate');
  const [outputUnit, setOutputUnit] = useState<RecipeUnit>('ml');
  const [outputLotNumber, setOutputLotNumber] = useState('CB-BATCH-01');
  const [expectedOutput, setExpectedOutput] = useState('1000');
  const [actualOutput, setActualOutput] = useState('920');
  const [inputLines, setInputLines] = useState<Array<{ itemCode: string; quantityUsed: string }>>(() => [
    { itemCode: ingredientOptions[0]?.itemCode ?? 'espresso_beans', quantityUsed: '100' }
  ]);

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
        inputs: inputLines
          .filter((l) => l.itemCode && Number(l.quantityUsed) > 0)
          .map((l) => ({ itemCode: l.itemCode.trim(), quantityUsed: Number(l.quantityUsed) }))
      }),
    onSuccess: (res) => {
      showToast(`Prepared ${res.batch.batchNumber} (${res.batch.yieldPct}% yield).`);
      setDrawerOpen(false);
      onChanged();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Batch creation failed.', 'error');
    }
  });

  const batches = batchesQuery.data?.batches ?? [];

  return (
    <div key="tab-batches" className="animate-tab-panel space-y-4">
      <section className="surface-card space-y-4 rounded-3xl border p-5 sm:p-6" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[1.0625rem] font-bold">Prepared Batches &amp; Yield Ledger</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Convert raw roasted beans or syrup inputs into tracked branch batches with USD cost roll-ups.
            </p>
          </div>
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Run Batch Prep</span>
          </Button>
        </div>

        {batches.length === 0 ? (
          <EmptyState title="No prepared batches recorded" message="Record cold brew or house syrup preparation to track yield and cost roll-ups." />
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {batches.map((b) => (
              <div
                key={b.id}
                className="space-y-1.5 rounded-2xl border p-4 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold">
                    {b.batchNumber} · {b.outputItemName}
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-bold tabular-nums"
                    style={{ backgroundColor: 'var(--signal-ready-bg)', color: 'var(--signal-ready)' }}
                  >
                    Yield {b.yieldPct}%
                  </span>
                </div>
                <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  Lot {b.outputLotNumber} · {b.actualOutputQuantity} / {b.expectedOutputQuantity} {b.outputUnit}
                </div>
                <div className="tabular-nums font-medium">
                  Input Cost {formatUsdCents(b.totalInputCostCents)} · Rolled{' '}
                  {formatUsdFromMicroCents(b.outputUnitCostMicroCents)}/{b.outputUnit}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ModalDialog
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="Run Batch Prep"
        description="Select one or more raw ingredients to roll into an in-house prepared lot."
        maxWidthClass="max-w-2xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createBatchMutation.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Output Product Name</span>
              <input
                required
                value={outputItemName}
                onChange={(e) => setOutputItemName(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Output Code</span>
              <input
                required
                value={outputItemCode}
                onChange={(e) => setOutputItemCode(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Batch Lot #</span>
              <input
                required
                value={outputLotNumber}
                onChange={(e) => setOutputLotNumber(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <div className="space-y-1">
              <span className="block text-[0.8125rem] font-semibold">Output Unit</span>
              <AnimatedSelect
                size="sm"
                aria-label="Output unit"
                value={outputUnit}
                onChange={(val) => setOutputUnit(val as RecipeUnit)}
                options={RECIPE_UNITS.map((u) => ({ value: u, label: u }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Expected Output ({outputUnit})</span>
              <input
                type="number"
                step="any"
                required
                value={expectedOutput}
                onChange={(e) => setExpectedOutput(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Actual Output ({outputUnit})</span>
              <input
                type="number"
                step="any"
                required
                value={actualOutput}
                onChange={(e) => setActualOutput(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
          </div>

          <div className="space-y-2.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between">
              <span className="text-[0.8125rem] font-bold">Raw Inputs Consumed</span>
              <button
                type="button"
                onClick={() =>
                  setInputLines((prev) => [
                    ...prev,
                    { itemCode: ingredientOptions[0]?.itemCode ?? 'espresso_beans', quantityUsed: '50' }
                  ])
                }
                className="text-[0.75rem] font-semibold underline cursor-pointer"
                style={{ color: 'var(--accent-primary)' }}
              >
                + Add Ingredient
              </button>
            </div>
            {inputLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 items-center gap-2">
                <div className="col-span-7">
                  <AnimatedSelect
                    searchable
                    size="sm"
                    aria-label={`Batch input ${idx + 1}`}
                    value={line.itemCode}
                    onChange={(v) =>
                      setInputLines((prev) =>
                        prev.map((row, rIdx) => (rIdx === idx ? { ...row, itemCode: v } : row))
                      )
                    }
                    options={ingredientOptions.map((o) => ({
                      value: o.itemCode,
                      label: `${o.name} (${o.unit})`
                    }))}
                  />
                </div>
                <div className="col-span-4">
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={line.quantityUsed}
                    onChange={(e) =>
                      setInputLines((prev) =>
                        prev.map((row, rIdx) =>
                          rIdx === idx ? { ...row, quantityUsed: e.target.value } : row
                        )
                      )
                    }
                    className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem] tabular-nums"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  />
                </div>
                <div className="col-span-1 flex justify-end">
                  {inputLines.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setInputLines((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                      className="text-[var(--signal-danger)] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createBatchMutation.isPending}>
              Record Batch Output
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

// ============================================================================
// Procurement Tab (USD Costs + Multi-line PO + Multi-line Receiving Drawer)
// ============================================================================

interface PoDraftLine {
  itemCode: string;
  orderedQuantity: string;
  totalUsd: string;
}

function ProcurementTab({
  branchId,
  locations,
  ingredientOptions,
  onChanged,
  showToast
}: {
  branchId: string;
  locations: Array<{ id: string; locationType: string; name: string; branchId: string | null }>;
  ingredientOptions: IngredientPickerOption[];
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

  const [poDrawerOpen, setPoDrawerOpen] = useState(false);
  const [supplierDrawerOpen, setSupplierDrawerOpen] = useState(false);
  const [receivingPo, setReceivingPo] = useState<PurchaseOrderDto | null>(null);

  const [supCode, setSupCode] = useState('');
  const [supName, setSupName] = useState('');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poDestLocId, setPoDestLocId] = useState('');
  const [poLines, setPoLines] = useState<PoDraftLine[]>(() => [
    {
      itemCode: ingredientOptions[0]?.itemCode ?? 'espresso_beans',
      orderedQuantity: '1000',
      totalUsd: '32.00'
    }
  ]);

  const [rcptLines, setRcptLines] = useState<
    Record<string, { qty: string; rejected: string; lotNumber: string; quality: PurchaseReceiptQualityStatus }>
  >({});

  const suppliers = suppliersQuery.data?.suppliers ?? [];
  const effectiveSupplierId = poSupplierId || suppliers[0]?.id || '';
  const effectiveDestLocId =
    poDestLocId || locations.find((l) => l.branchId === branchId)?.id || locations[0]?.id || '';

  const createSupplierMutation = useMutation({
    mutationFn: () => api.staffInventory.createSupplier({ code: supCode.trim(), name: supName.trim() }),
    onSuccess: (res) => {
      showToast(`Supplier ${res.supplier.name} added.`);
      setPoSupplierId(res.supplier.id);
      setSupCode('');
      setSupName('');
      setSupplierDrawerOpen(false);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Failed.', 'error')
  });

  const createPoMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createPurchaseOrder({
        supplierId: effectiveSupplierId,
        destinationLocationId: effectiveDestLocId,
        lines: poLines
          .filter((l) => l.itemCode && Number(l.orderedQuantity) > 0)
          .map((l) => {
            const qty = Number(l.orderedQuantity);
            const totalUsd = Number.parseFloat(l.totalUsd || '0') || 0;
            return {
              itemCode: l.itemCode,
              orderedQuantity: qty,
              unitCostMicroCents: Math.round((totalUsd / Math.max(0.0001, qty)) * 1_000_000)
            };
          })
      }),
    onSuccess: (res) => {
      showToast(`Created PO ${res.purchaseOrder.poNumber}.`);
      setPoDrawerOpen(false);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Could not create PO.', 'error')
  });

  const submitPoMutation = useMutation({
    mutationFn: (poId: string) => api.staffInventory.submitPurchaseOrder(poId),
    onSuccess: (res) => {
      showToast(`Submitted ${res.purchaseOrder.poNumber}.`);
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
    mutationFn: (po: PurchaseOrderDto) =>
      api.staffInventory.receivePurchaseOrder(po.id, {
        idempotencyKey: `ui-rcpt-${po.id}-${po.receipts.length + 1}-${Date.now()}`,
        lines: po.lines
          .filter((l) => l.remainingQuantity > 0)
          .map((line) => {
            const draft = rcptLines[line.id];
            return {
              poLineId: line.id,
              receivedQuantity: Number(draft?.qty ?? line.remainingQuantity),
              rejectedQuantity: Number(draft?.rejected ?? 0),
              qualityStatus: draft?.quality ?? 'accepted',
              lotNumber:
                draft?.lotNumber?.trim() || `${po.poNumber}-L${po.receipts.length + 1}`
            };
          })
      }),
    onSuccess: (res) => {
      showToast(`Received delivery onto ${res.purchaseOrder.poNumber} (${res.purchaseOrder.status}).`);
      setReceivingPo(null);
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Receiving failed.', 'error')
  });

  const suggestions = suggestionsQuery.data?.suggestions ?? [];
  const purchaseOrders = posQuery.data?.purchaseOrders ?? [];

  function openReceiveDrawer(po: PurchaseOrderDto) {
    const initial: Record<
      string,
      { qty: string; rejected: string; lotNumber: string; quality: PurchaseReceiptQualityStatus }
    > = {};
    for (const line of po.lines) {
      initial[line.id] = {
        qty: String(line.remainingQuantity),
        rejected: '0',
        lotNumber: `${po.poNumber}-L${po.receipts.length + 1}`,
        quality: 'accepted'
      };
    }
    setRcptLines(initial);
    setReceivingPo(po);
  }

  return (
    <div key="tab-procurement" className="animate-tab-panel space-y-6">
      <section className="surface-card space-y-3 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[1.0625rem] font-bold">Replenishment Suggestions</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Low-stock alerts based on branch par levels · Manual Draft → Approve (no auto-ordering or external messages).
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setSupplierDrawerOpen(true)}>
              + Add Supplier
            </Button>
            <Button size="sm" onClick={() => setPoDrawerOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New Purchase Order</span>
            </Button>
          </div>
        </div>

        {suggestions.length === 0 ? (
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            All ingredients are above reorder points.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {suggestions.map((s) => (
              <div
                key={`${s.locationId}-${s.itemCode}`}
                className="flex items-center justify-between gap-3 rounded-2xl border p-3.5 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <IngredientThumb itemCode={s.itemCode} name={s.itemName} />
                  <div className="min-w-0">
                    <div className="truncate font-bold">{s.itemName}</div>
                    <div className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Avail {s.availableQuantity} {s.unit} · Reorder @ {s.reorderPoint}
                    </div>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setPoLines([
                      {
                        itemCode: s.itemCode,
                        orderedQuantity: String(s.suggestedOrderQuantity),
                        totalUsd: '25.00'
                      }
                    ]);
                    setPoDestLocId(s.locationId);
                    setPoDrawerOpen(true);
                  }}
                >
                  Draft PO (+{s.suggestedOrderQuantity})
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="surface-card space-y-4 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <h2 className="text-[1.0625rem] font-bold">Purchase Orders ({purchaseOrders.length})</h2>
        {purchaseOrders.length === 0 ? (
          <EmptyState title="No purchase orders yet" message="Create a purchase order to order stock from your suppliers." />
        ) : (
          <div className="space-y-3">
            {purchaseOrders.map((po) => {
              const hasOpenQty = po.lines.some((l) => l.remainingQuantity > 0);
              return (
                <div
                  key={po.id}
                  className="space-y-3 rounded-2xl border p-4 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold">{po.poNumber}</span> · {po.supplierName} →{' '}
                      {po.destinationLocationName}
                    </div>
                    <span className="rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase">
                      {po.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {po.lines.map((line) => (
                      <div key={line.id} className="flex flex-wrap justify-between gap-2 tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        <span>
                          <strong>{line.itemCode}</strong>: Ordered {line.orderedQuantity} {line.unit} · Received{' '}
                          {line.receivedQuantity} · Remaining {line.remainingQuantity}
                        </span>
                        <span>{formatUsdFromMicroCents(line.unitCostMicroCents)}/{line.unit}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {po.status === 'draft' ? (
                      <Button size="sm" variant="secondary" onClick={() => submitPoMutation.mutate(po.id)}>
                        Submit for Approval
                      </Button>
                    ) : null}
                    {po.status === 'submitted' ? (
                      <Button size="sm" onClick={() => approvePoMutation.mutate(po.id)}>
                        Approve PO
                      </Button>
                    ) : null}
                    {(po.status === 'approved' || po.status === 'partially_received') && hasOpenQty ? (
                      <Button size="sm" onClick={() => openReceiveDrawer(po)}>
                        Receive Delivery
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ModalDialog open={supplierDrawerOpen} onOpenChange={setSupplierDrawerOpen} title="Register Supplier" maxWidthClass="max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createSupplierMutation.mutate();
          }}
        >
          <label className="block space-y-1 text-[0.8125rem] font-semibold">
            <span>Supplier Name</span>
            <input
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="Kampot Highland Roasters"
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>
          <label className="block space-y-1 text-[0.8125rem] font-semibold">
            <span>Supplier Code</span>
            <input
              required
              value={supCode}
              onChange={(e) => setSupCode(e.target.value.toUpperCase())}
              placeholder="SUP-KAMPOT-ROAST"
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSupplierDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createSupplierMutation.isPending}>
              Save Supplier
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={poDrawerOpen}
        onOpenChange={setPoDrawerOpen}
        title="New Purchase Order"
        description="Build a multi-line supplier PO in USD."
        maxWidthClass="max-w-2xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createPoMutation.mutate();
          }}
        >
          <div className="space-y-1">
            <label className="block text-[0.8125rem] font-semibold">Supplier</label>
            <AnimatedSelect
              searchable
              aria-label="Supplier"
              value={effectiveSupplierId}
              onChange={setPoSupplierId}
              options={suppliers.map((s) => ({ value: s.id, label: `${s.name} (${s.code})` }))}
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[0.8125rem] font-semibold">Destination Location</label>
            <AnimatedSelect
              searchable
              aria-label="Destination location"
              value={effectiveDestLocId}
              onChange={setPoDestLocId}
              options={locations.map((l) => ({ value: l.id, label: l.name }))}
            />
          </div>

          <div className="space-y-2.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between">
              <span className="text-[0.8125rem] font-bold">Order Lines</span>
              <button
                type="button"
                onClick={() =>
                  setPoLines((prev) => [
                    ...prev,
                    {
                      itemCode: ingredientOptions[0]?.itemCode ?? 'espresso_beans',
                      orderedQuantity: '500',
                      totalUsd: '16.00'
                    }
                  ])
                }
                className="text-[0.75rem] font-semibold underline cursor-pointer"
                style={{ color: 'var(--accent-primary)' }}
              >
                + Add Line
              </button>
            </div>
            {poLines.map((line, idx) => (
              <div key={idx} className="space-y-2 rounded-2xl border p-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1">
                    <AnimatedSelect
                      searchable
                      size="sm"
                      aria-label={`PO line item ${idx + 1}`}
                      value={line.itemCode}
                      onChange={(v) =>
                        setPoLines((prev) =>
                          prev.map((row, rIdx) => (rIdx === idx ? { ...row, itemCode: v } : row))
                        )
                      }
                      options={ingredientOptions.map((o) => ({
                        value: o.itemCode,
                        label: `${o.name} (${o.unit})`
                      }))}
                    />
                  </div>
                  {poLines.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setPoLines((prev) => prev.filter((_, rIdx) => rIdx !== idx))}
                      className="text-[var(--signal-danger)] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Quantity</span>
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      value={line.orderedQuantity}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx ? { ...row, orderedQuantity: e.target.value } : row
                          )
                        )
                      }
                      className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem] tabular-nums"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </label>
                  <label className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Line Total (USD)</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={line.totalUsd}
                      onChange={(e) =>
                        setPoLines((prev) =>
                          prev.map((row, rIdx) =>
                            rIdx === idx ? { ...row, totalUsd: e.target.value } : row
                          )
                        )
                      }
                      className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem] tabular-nums"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setPoDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!effectiveSupplierId} loading={createPoMutation.isPending}>
              Create Draft PO
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(receivingPo)}
        onOpenChange={(open) => {
          if (!open) setReceivingPo(null);
        }}
        title={receivingPo ? `Receive ${receivingPo.poNumber}` : 'Receive PO'}
        description="Log received & rejected quantities and assign destination lot numbers."
        maxWidthClass="max-w-2xl"
      >
        {receivingPo ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              receivePoMutation.mutate(receivingPo);
            }}
          >
            {receivingPo.lines
              .filter((l) => l.remainingQuantity > 0)
              .map((line) => {
                const draft = rcptLines[line.id] ?? {
                  qty: String(line.remainingQuantity),
                  rejected: '0',
                  lotNumber: `${receivingPo.poNumber}-L1`,
                  quality: 'accepted' as PurchaseReceiptQualityStatus
                };
                return (
                  <div
                    key={line.id}
                    className="space-y-2.5 rounded-2xl border p-3.5 text-[0.8125rem]"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <div className="font-bold">
                      {line.itemCode} · Remaining {line.remainingQuantity} {line.unit}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1 text-[0.75rem]">
                        <span>Accepted Qty</span>
                        <input
                          type="number"
                          step="any"
                          value={draft.qty}
                          onChange={(e) =>
                            setRcptLines((prev) => ({
                              ...prev,
                              [line.id]: { ...draft, qty: e.target.value }
                            }))
                          }
                          className="min-h-[38px] w-full rounded-xl border px-2.5 tabular-nums"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                        />
                      </label>
                      <label className="space-y-1 text-[0.75rem]">
                        <span>Rejected Qty</span>
                        <input
                          type="number"
                          step="any"
                          value={draft.rejected}
                          onChange={(e) =>
                            setRcptLines((prev) => ({
                              ...prev,
                              [line.id]: { ...draft, rejected: e.target.value }
                            }))
                          }
                          className="min-h-[38px] w-full rounded-xl border px-2.5 tabular-nums"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1 text-[0.75rem]">
                        <span>Lot #</span>
                        <input
                          value={draft.lotNumber}
                          onChange={(e) =>
                            setRcptLines((prev) => ({
                              ...prev,
                              [line.id]: { ...draft, lotNumber: e.target.value }
                            }))
                          }
                          className="min-h-[38px] w-full rounded-xl border px-2.5"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                        />
                      </label>
                      <div className="space-y-1 text-[0.75rem]">
                        <span>QC Status</span>
                        <AnimatedSelect
                          size="sm"
                          aria-label={`Quality status for ${line.itemCode}`}
                          value={draft.quality}
                          onChange={(v) =>
                            setRcptLines((prev) => ({
                              ...prev,
                              [line.id]: { ...draft, quality: v as PurchaseReceiptQualityStatus }
                            }))
                          }
                          options={[
                            { value: 'accepted', label: 'Accepted' },
                            { value: 'partial', label: 'Partial' },
                            { value: 'quarantined', label: 'Quarantine' },
                            { value: 'rejected', label: 'Rejected' }
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReceivingPo(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={receivePoMutation.isPending}>
                Confirm Goods Receipt
              </Button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </div>
  );
}

// ============================================================================
// Transfers Tab (Fixed: Queries Actual Source Location Lots!)
// ============================================================================

function TransfersTab({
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
  const transfersQuery = useQuery({
    queryKey: ['staff-inventory-transfers', branchId],
    queryFn: () => api.staffInventory.listTransfers()
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sourceLocId, setSourceLocId] = useState('');
  const [destLocId, setDestLocId] = useState('');
  const [sourceLotId, setSourceLotId] = useState('');
  const [reqQty, setReqQty] = useState('100');

  const effectiveSourceId =
    sourceLocId ||
    locations.find((l) => l.locationType === 'central_warehouse')?.id ||
    locations[0]?.id ||
    '';
  const effectiveDestId =
    destLocId ||
    locations.find((l) => l.branchId === branchId)?.id ||
    locations.find((l) => l.id !== effectiveSourceId)?.id ||
    '';

  const sourceLotsQuery = useQuery({
    queryKey: ['staff-inventory-location-lots', effectiveSourceId],
    queryFn: () => api.staffInventory.listLocationLots(effectiveSourceId),
    enabled: Boolean(effectiveSourceId)
  });

  const sourceLots = (sourceLotsQuery.data?.lots ?? []).filter((l) => l.availableQuantity > 0);
  const selectedLot = sourceLots.find((l) => l.id === sourceLotId) ?? sourceLots[0];

  const createTrMutation = useMutation({
    mutationFn: () => {
      if (!selectedLot) throw new Error('Select a source lot with available quantity.');
      return api.staffInventory.createTransfer({
        sourceLocationId: effectiveSourceId,
        destinationLocationId: effectiveDestId,
        lines: [
          {
            itemCode: selectedLot.itemCode,
            sourceLotId: selectedLot.id,
            requestedQuantity: Number(reqQty)
          }
        ]
      });
    },
    onSuccess: (res) => {
      showToast(`Requested transfer ${res.transfer.transferNumber}.`);
      setDrawerOpen(false);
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
      showToast('Transfer dispatched (in transit).');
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
      showToast('Transfer received preserving lot, expiry & cost.');
      onChanged();
    }
  });

  const transfers = transfersQuery.data?.transfers ?? [];

  return (
    <div key="tab-transfers" className="animate-tab-panel space-y-4">
      <section className="surface-card space-y-4 rounded-3xl border p-5 sm:p-6" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[1.0625rem] font-bold">Warehouse &amp; Inter-Branch Transfers</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Move FEFO lots cleanly from Central Warehouse or another stockroom into your branch.
            </p>
          </div>
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
            <span>Request Stock Transfer</span>
          </Button>
        </div>

        {transfers.length === 0 ? (
          <EmptyState title="No transfers recorded" message="Dispatch stock between Central Warehouse and branch stockrooms." />
        ) : (
          <div className="space-y-3">
            {transfers.map((tr) => (
              <div
                key={tr.id}
                className="space-y-2 rounded-2xl border p-4 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold">
                    {tr.transferNumber}: {tr.sourceLocationName} → {tr.destinationLocationName}
                  </div>
                  <span className="rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase">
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
                    <Button size="sm" variant="secondary" onClick={() => approveMutation.mutate(tr.id)}>
                      Approve
                    </Button>
                  ) : null}
                  {tr.status === 'approved' ? (
                    <Button size="sm" onClick={() => dispatchMutation.mutate(tr.id)}>
                      Dispatch In Transit
                    </Button>
                  ) : null}
                  {tr.status === 'in_transit' || tr.status === 'partially_received' ? (
                    <Button size="sm" onClick={() => receiveMutation.mutate(tr)}>
                      Receive Transfer
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ModalDialog
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="Request Stock Transfer"
        description="Lots displayed below come directly from the selected Source Location."
        maxWidthClass="max-w-xl"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createTrMutation.mutate();
          }}
        >
          <div className="space-y-1">
            <label className="block text-[0.8125rem] font-semibold">Source Location</label>
            <AnimatedSelect
              searchable
              aria-label="Transfer source location"
              value={effectiveSourceId}
              onChange={(v) => {
                setSourceLocId(v);
                setSourceLotId('');
              }}
              options={locations.map((l) => ({
                value: l.id,
                label: `${l.name} (${l.locationType.replace(/_/g, ' ')})`
              }))}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[0.8125rem] font-semibold">Destination Location</label>
            <AnimatedSelect
              searchable
              aria-label="Transfer destination location"
              value={effectiveDestId}
              onChange={setDestLocId}
              options={locations
                .filter((l) => l.id !== effectiveSourceId)
                .map((l) => ({
                  value: l.id,
                  label: `${l.name} (${l.locationType.replace(/_/g, ' ')})`
                }))}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[0.8125rem] font-semibold">
              Available Lot at Source {sourceLotsQuery.isLoading ? '(loading…)' : `(${sourceLots.length})`}
            </label>
            {sourceLots.length === 0 ? (
              <p className="rounded-xl border p-3 text-[0.8125rem]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                No available lots found at this source location.
              </p>
            ) : (
              <>
                <AnimatedSelect
                  searchable
                  aria-label="Transfer source lot"
                  value={selectedLot?.id ?? ''}
                  onChange={setSourceLotId}
                  options={sourceLots.map((l) => ({
                    value: l.id,
                    label: `${l.itemName} · #${l.lotNumber} (${l.availableQuantity} ${l.unit} avail)`
                  }))}
                />
                <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Showing {sourceLots.length} active FEFO lot{sourceLots.length === 1 ? '' : 's'} currently in stock at this source location. Use New Purchase Order to order any catalog ingredient.
                </p>
              </>
            )}
          </div>

          <label className="block space-y-1 text-[0.8125rem] font-semibold">
            <span>Transfer Quantity {selectedLot ? `(${selectedLot.unit})` : ''}</span>
            <input
              type="number"
              step="any"
              min="0.01"
              max={selectedLot?.availableQuantity}
              required
              value={reqQty}
              onChange={(e) => setReqQty(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setDrawerOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!selectedLot} loading={createTrMutation.isPending}>
              Request Transfer
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

// ============================================================================
// Counts, Waste & USD Costing Tab
// ============================================================================

function CountsWasteCostingTab({
  branchId,
  ingredientOptions,
  onChanged,
  showToast
}: {
  branchId: string;
  ingredientOptions: IngredientPickerOption[];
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

  const defaultCode = ingredientOptions[0]?.itemCode ?? 'espresso_beans';
  const [countItemCode, setCountItemCode] = useState(defaultCode);
  const [countQty, setCountQty] = useState('100');

  const [wasteItemCode, setWasteItemCode] = useState(defaultCode);
  const [wasteReason, setWasteReason] = useState<InventoryWasteReason>('preparation_waste');
  const [wasteQty, setWasteQty] = useState('10');
  const [alreadyConsumed, setAlreadyConsumed] = useState(false);

  const [costItemCode, setCostItemCode] = useState(defaultCode);
  const [costUsdPerUnit, setCostUsdPerUnit] = useState('0.035');
  const [costReason, setCostReason] = useState('Supplier price revision');

  const createCountMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createCount({
        branchId,
        lines: [{ itemCode: countItemCode.trim(), countedQuantity: Number(countQty) }]
      }),
    onSuccess: (res) => {
      showToast(`Count ${res.count.countNumber} submitted for approval.`);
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
      showToast('Waste event recorded.');
      onChanged();
    },
    onError: (err) => showToast(err instanceof ApiClientError ? err.message : 'Waste log failed.', 'error')
  });

  const costAdjMutation = useMutation({
    mutationFn: () =>
      api.staffInventory.createCostAdjustment({
        itemCode: costItemCode.trim(),
        newUnitCostMicroCents: usdToMicroCents(costUsdPerUnit),
        reason: costReason.trim()
      }),
    onSuccess: () => {
      showToast('Additive cost correction logged in USD.');
      onChanged();
    }
  });

  const [subTab, setSubTab] = useState<'counts' | 'waste' | 'costing'>('counts');
  const counts = countsQuery.data?.counts ?? [];
  const wasteRecords = wasteQuery.data?.wasteRecords ?? [];
  const report = usageQuery.data?.report;

  return (
    <div key="tab-counts" className="animate-tab-panel space-y-5">
      <div
        className="inline-flex flex-wrap gap-1 rounded-full border p-1"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        role="tablist"
        aria-label="Counts, Waste and Costing views"
      >
        {(
          [
            { id: 'counts', label: `Cycle Counts (${counts.length})` },
            { id: 'waste', label: `Waste & Spoilage (${wasteRecords.length})` },
            { id: 'costing', label: 'USD Costing & Usage' }
          ] as const
        ).map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(t.id)}
              className="min-h-[38px] rounded-full px-4 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === 'counts' ? (
        <section className="surface-card space-y-4 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[1.0625rem] font-bold">Physical Stock Counts</h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Submit physical counts and review stock variances before posting adjustments.
              </p>
            </div>
          </div>

          <form
            className="flex flex-wrap items-end gap-2 rounded-2xl border p-3.5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              createCountMutation.mutate();
            }}
          >
            <div className="min-w-[220px] flex-1 space-y-1">
              <label className="text-[0.75rem] font-semibold">Ingredient</label>
              <AnimatedSelect
                searchable
                size="sm"
                aria-label="Physical count ingredient"
                value={countItemCode}
                onChange={setCountItemCode}
                options={ingredientOptions.map((o) => ({ value: o.itemCode, label: `${o.name} (${o.unit})` }))}
              />
            </div>
            <label className="space-y-1 text-[0.75rem] font-semibold">
              <span>Counted Qty</span>
              <input
                type="number"
                step="any"
                value={countQty}
                onChange={(e) => setCountQty(e.target.value)}
                className="min-h-[40px] w-32 rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </label>
            <Button type="submit" size="sm" loading={createCountMutation.isPending}>
              Submit Count
            </Button>
          </form>

          {counts.length === 0 ? (
            <EmptyState
              title="No physical counts submitted"
              message="Log an ingredient count above to reconcile expected vs counted stock."
            />
          ) : (
            <div className="divide-y rounded-2xl border overflow-hidden" style={{ borderColor: 'var(--border-subtle)' }}>
              {counts.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-bold">
                      <span>{c.countNumber}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[0.6875rem] uppercase"
                        style={{
                          backgroundColor:
                            c.status === 'approved'
                              ? 'var(--signal-ready-bg)'
                              : c.status === 'rejected'
                                ? 'var(--signal-danger-bg)'
                                : 'var(--signal-preparing-bg)',
                          color:
                            c.status === 'approved'
                              ? 'var(--signal-ready)'
                              : c.status === 'rejected'
                                ? 'var(--signal-danger)'
                                : 'var(--signal-preparing)'
                        }}
                      >
                        {c.status}
                      </span>
                    </div>
                    {c.lines.map((l) => (
                      <div key={l.id} className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                        {l.itemCode}: Expected {l.expectedQuantity} vs Counted {l.countedQuantity} (Variance{' '}
                        {l.varianceQuantity > 0 ? `+${l.varianceQuantity}` : l.varianceQuantity})
                      </div>
                    ))}
                  </div>
                  {c.status === 'submitted' ? (
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={() => approveCountMutation.mutate({ countId: c.id, decision: 'approve' })}>
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => approveCountMutation.mutate({ countId: c.id, decision: 'reject' })}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {subTab === 'waste' ? (
        <section className="surface-card space-y-4 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h2 className="text-[1.0625rem] font-bold">Waste &amp; Spoilage Log</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Log expired stock, preparation spills, or QC rejects with FIFO cost impact.
            </p>
          </div>
          <form
            className="space-y-3 rounded-2xl border p-3.5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              recordWasteMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <AnimatedSelect
                searchable
                size="sm"
                aria-label="Waste ingredient"
                value={wasteItemCode}
                onChange={setWasteItemCode}
                options={ingredientOptions.map((o) => ({ value: o.itemCode, label: `${o.name} (${o.unit})` }))}
              />
              <AnimatedSelect
                size="sm"
                aria-label="Waste reason"
                value={wasteReason}
                onChange={(val) => setWasteReason(val as InventoryWasteReason)}
                options={INVENTORY_WASTE_REASONS.map((r) => ({
                  value: r,
                  label: r.replace(/_/g, ' ')
                }))}
              />
              <input
                type="number"
                step="any"
                value={wasteQty}
                onChange={(e) => setWasteQty(e.target.value)}
                placeholder="Qty"
                className="min-h-[40px] rounded-xl border px-3 text-[0.8125rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Checkbox
                checked={alreadyConsumed}
                onChange={setAlreadyConsumed}
                label="Already deducted on order/batch (cost-only entry)"
              />
              <Button type="submit" size="sm" loading={recordWasteMutation.isPending}>
                Record Waste Event
              </Button>
            </div>
          </form>

          {wasteRecords.length === 0 ? (
            <EmptyState
              title="No waste events logged"
              message="Recorded spoilage or calibration waste appears here with USD cost attribution."
            />
          ) : (
            <div className="divide-y rounded-2xl border overflow-hidden" style={{ borderColor: 'var(--border-subtle)' }}>
              {wasteRecords.map((w) => (
                <div
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[0.8125rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div>
                    <span className="font-bold">{w.itemCode}</span> ·{' '}
                    <span className="capitalize">{w.reason.replace(/_/g, ' ')}</span> ({w.quantity}{' '}
                    {w.unit})
                  </div>
                  <div className="font-bold tabular-nums">{formatUsdCents(w.totalCostCents)}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {subTab === 'costing' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="surface-card space-y-3 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-2">
              <DollarSign className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <h2 className="text-[1.0625rem] font-bold">Unit Cost Correction (USD)</h2>
            </div>
            <form
              className="space-y-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                costAdjMutation.mutate();
              }}
            >
              <div className="grid grid-cols-2 gap-2">
                <AnimatedSelect
                  searchable
                  size="sm"
                  aria-label="Cost adjustment ingredient"
                  value={costItemCode}
                  onChange={setCostItemCode}
                  options={ingredientOptions.map((o) => ({ value: o.itemCode, label: `${o.name} (${o.unit})` }))}
                />
                <input
                  type="number"
                  step="0.0001"
                  min="0"
                  value={costUsdPerUnit}
                  onChange={(e) => setCostUsdPerUnit(e.target.value)}
                  placeholder="New unit cost (USD)"
                  className="min-h-[40px] rounded-xl border px-3 text-[0.8125rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                />
              </div>
              <input
                value={costReason}
                onChange={(e) => setCostReason(e.target.value)}
                placeholder="Audit reason"
                className="min-h-[40px] w-full rounded-xl border px-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
              <Button type="submit" size="sm" variant="secondary" loading={costAdjMutation.isPending}>
                Record Cost Adjustment
              </Button>
            </form>
          </section>

          <section className="surface-card space-y-3 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
            <h2 className="text-[1.0625rem] font-bold">Expected vs Actual Usage</h2>
            {report ? (
              <div className="divide-y rounded-2xl border overflow-hidden text-[0.8125rem]" style={{ borderColor: 'var(--border-subtle)' }}>
                {report.expectedIngredientUsage.slice(0, 12).map((u) => (
                  <div
                    key={u.itemCode}
                    className="flex justify-between px-3.5 py-2.5 tabular-nums"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  >
                    <span className="font-semibold">{u.itemCode}</span>
                    <span>
                      Exp {u.expectedQuantity} {u.unit} · Used {u.consumedQuantity} · Waste {u.wastedQuantity}
                    </span>
                  </div>
                ))}
                {report.expectedIngredientUsage.length === 0 ? (
                  <EmptyState
                    title="No order consumption recorded yet"
                    message="Theoretical ingredient usage will populate as prepared orders are completed at this branch."
                  />
                ) : null}
              </div>
            ) : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================================
// Modifier-Aware BoM Recipe Editor Tab
// ============================================================================

interface RecipeRowDraft {
  ingredientCode: string;
  ingredientName: string;
  unit: RecipeUnit;
  quantityPerUnit: string;
  ruleType: RecipeRuleType;
  optionValueId: string;
  ingredientSlot: string;
  scaleFactor: string;
}

type StaffMenuProductRow = StaffMenuResponse['products'][number];

function RecipesAvailabilityTab({
  branchId,
  stocks,
  ingredientOptions,
  itemMetaByCode,
  onChanged,
  showToast
}: {
  branchId: string;
  stocks: BranchIngredientStockDto[];
  ingredientOptions: IngredientPickerOption[];
  itemMetaByCode: Map<string, InventoryItemDto>;
  onChanged: () => void;
  showToast: (msg: string, tone?: 'error' | 'neutral') => void;
}) {
  const qc = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'low_or_out' | 'configured' | 'unconfigured'>('all');
  const [detailRowProductId, setDetailRowProductId] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<StaffMenuProductRow | null>(null);
  const [draftRows, setDraftRows] = useState<RecipeRowDraft[]>([]);

  const menuQuery = useQuery({
    queryKey: ['staff-menu-recipes', branchId],
    queryFn: () => api.staffMenu.list(branchId),
    enabled: Boolean(branchId)
  });

  const saveRecipeMutation = useMutation({
    mutationFn: ({
      productId,
      recipeItems
    }: {
      productId: string;
      recipeItems: Array<{
        ingredientCode: string;
        ingredientName: string;
        unit: RecipeUnit;
        quantityPerUnit: number;
        optionValueId?: string | null;
        ruleType?: RecipeRuleType;
        ingredientSlot?: string | null;
        scaleFactor?: number | null;
        sortOrder: number;
      }>;
    }) => api.staffMenu.updateProduct(productId, { recipeItems }),
    onSuccess: () => {
      showToast('BoM recipe saved and branch serving capacity updated.');
      setEditingProduct(null);
      void qc.invalidateQueries({ queryKey: ['staff-menu-recipes', branchId] });
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      onChanged();
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Could not save recipe.', 'error');
    }
  });

  const products = useMemo(
    () => (menuQuery.data?.products ?? []).filter((p) => !p.isArchived),
    [menuQuery.data?.products]
  );

  const computedRows = useMemo(() => {
    return products.map((product) => {
      const recipeItems = product.recipeItems ?? [];
      const availability = calculateProductServingAvailability({
        productId: product.id,
        productSlug: product.slug,
        productName: product.name,
        categoryName: product.categoryName,
        recipeItems: recipeItems.map((r) => ({
          ingredientCode: r.ingredientCode,
          ingredientName: r.ingredientName,
          unit: r.unit,
          quantityPerUnit: r.quantityPerUnit,
          optionValueId: r.optionValueId ?? null
        })),
        ingredientStocks: stocks,
        hasBranchContext: true
      });
      return { product, recipeItems, availability };
    });
  }, [products, stocks]);

  const metrics = useMemo(() => {
    let configured = 0;
    let sellable = 0;
    let lowStock = 0;
    let soldOut = 0;
    for (const row of computedRows) {
      if (row.recipeItems.length > 0) configured += 1;
      const max = row.availability.servingsRemaining;
      if (max === 0) {
        soldOut += 1;
      } else {
        sellable += 1;
        if (max !== null && max > 0 && max < 10) lowStock += 1;
      }
    }
    return { configured, sellable, lowStock, soldOut };
  }, [computedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return computedRows.filter(({ product, recipeItems, availability }) => {
      if (q) {
        const matches =
          product.name.toLowerCase().includes(q) ||
          product.categoryName.toLowerCase().includes(q) ||
          recipeItems.some(
            (r) =>
              r.ingredientCode.toLowerCase().includes(q) ||
              r.ingredientName.toLowerCase().includes(q)
          );
        if (!matches) return false;
      }
      if (filterMode === 'low_or_out') return availability.servingsRemaining !== null && availability.servingsRemaining < 10;
      if (filterMode === 'configured') return recipeItems.length > 0;
      if (filterMode === 'unconfigured') return recipeItems.length === 0;
      return true;
    });
  }, [computedRows, filterMode, searchTerm]);

  const modalPreviewAvailability = useMemo(() => {
    if (!editingProduct) return null;
    const baseItems = draftRows
      .filter((r) => !r.optionValueId && r.ingredientCode && Number(r.quantityPerUnit) > 0)
      .map((r) => ({
        ingredientCode: r.ingredientCode.trim(),
        ingredientName: r.ingredientName.trim() || r.ingredientCode.trim(),
        unit: r.unit,
        quantityPerUnit: Number(r.quantityPerUnit),
        optionValueId: null
      }));
    return calculateProductServingAvailability({
      productId: editingProduct.id,
      productSlug: editingProduct.slug,
      productName: editingProduct.name,
      categoryName: editingProduct.categoryName,
      recipeItems: baseItems,
      ingredientStocks: stocks,
      hasBranchContext: true
    });
  }, [draftRows, editingProduct, stocks]);

  function openRecipeModal(product: StaffMenuProductRow) {
    setEditingProduct(product);
    setDraftRows(
      (product.recipeItems ?? []).map((r) => ({
        ingredientCode: r.ingredientCode,
        ingredientName: r.ingredientName,
        unit: r.unit,
        quantityPerUnit: String(r.quantityPerUnit),
        ruleType: r.ruleType ?? 'add',
        optionValueId: r.optionValueId ?? '',
        ingredientSlot: r.ingredientSlot ?? '',
        scaleFactor: r.scaleFactor !== null && r.scaleFactor !== undefined ? String(r.scaleFactor) : ''
      }))
    );
  }

  const productOptionValueChoices = useMemo(() => {
    if (!editingProduct) return [];
    const list: Array<{ value: string; label: string }> = [{ value: '', label: 'Base Recipe (Always)' }];
    for (const grp of editingProduct.optionGroups ?? []) {
      for (const val of grp.values) {
        list.push({ value: val.id, label: `Option: ${grp.name} -> ${val.label}` });
      }
    }
    return list;
  }, [editingProduct]);

  return (
    <div key="tab-recipes" className="animate-tab-panel space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StaffMetricCard label="Tracked BoM Recipes" value={String(metrics.configured)} />
        <StaffMetricCard label="Sellable Items" value={String(metrics.sellable)} accentColor="var(--accent-primary)" />
        <StaffMetricCard
          label="Low Stock (<10)"
          value={String(metrics.lowStock)}
          accentColor={metrics.lowStock > 0 ? 'var(--signal-warning)' : undefined}
        />
        <StaffMetricCard
          label="Sold Out by Stock"
          value={String(metrics.soldOut)}
          accentColor={metrics.soldOut > 0 ? 'var(--signal-danger)' : undefined}
        />
      </div>

      <section className="surface-card space-y-4 rounded-3xl border p-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-[1.0625rem] font-bold">Drink &amp; Food Bill of Materials</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Attach base ingredients and option-linked rules (milk swaps, cup sizes, hot/iced, sweetness scaling).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
                <Search
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--text-secondary)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Filter menu or ingredient…"
                className="min-h-[38px] w-full rounded-full border pr-3.5 pl-9 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </div>
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'low_or_out', label: 'Low / Out' },
                { id: 'configured', label: 'With BoM' },
                { id: 'unconfigured', label: 'Needs BoM' }
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterMode(f.id)}
                className="min-h-[36px] rounded-full px-3 text-[0.75rem] font-semibold cursor-pointer"
                style={{
                  backgroundColor: filterMode === f.id ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                  color: filterMode === f.id ? 'var(--on-accent)' : 'var(--text-primary)'
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {menuQuery.isLoading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading menu recipes"
            className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3"
          >
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-36 w-full rounded-3xl" />
            ))}
          </div>
        ) : filteredRows.length === 0 ? (
          <EmptyState title="No items match your recipe filter" message="Switch filter pills or edit a drink recipe." />
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {filteredRows.map(({ product, recipeItems, availability }) => {
              const max = availability.servingsRemaining;
              const modifierRuleCount = recipeItems.filter((r) => r.optionValueId).length;
              const isSoldOut = max === 0;
              const isLow = max !== null && max > 0 && max < 10;
              return (
                <div
                  key={product.id}
                  onClick={() => setDetailRowProductId(product.id)}
                  className="surface-card flex flex-col justify-between gap-3 rounded-2xl border p-4 text-left transition-all hover:border-[var(--accent-primary)] hover:shadow-sm cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)'
                  }}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <DrinkImage
                          src={product.imagePath ?? null}
                          alt={product.name}
                          className="h-12 w-12 shrink-0 rounded-xl"
                          compact
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[0.9375rem] font-bold">{product.name}</div>
                          <div className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {product.categoryName} · {formatUsdCents(product.basePriceCents)}
                          </div>
                        </div>
                      </div>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold tabular-nums"
                        style={{
                          backgroundColor: isSoldOut
                            ? 'var(--signal-danger-bg)'
                            : isLow
                              ? 'var(--signal-preparing-bg)'
                              : 'var(--signal-ready-bg)',
                          color: isSoldOut
                            ? 'var(--signal-danger)'
                            : isLow
                              ? 'var(--signal-preparing)'
                              : 'var(--signal-ready)'
                        }}
                      >
                        {max === null ? 'Unbounded' : max === 0 ? 'Sold Out (0)' : `${max} left`}
                      </span>
                    </div>

                    {recipeItems.length === 0 ? (
                      <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        No BoM rules linked yet
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {availability.ingredientBreakdowns.map((ing) => (
                          <span
                            key={`${ing.ingredientCode}-${ing.unit}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[0.75rem]"
                            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                          >
                            <IngredientThumb
                              itemCode={ing.ingredientCode}
                              name={ing.ingredientName}
                              imagePath={itemMetaByCode.get(ing.ingredientCode)?.imagePath}
                              size="sm"
                            />
                            <span className="truncate">
                              {ing.ingredientName}: {ing.requiredPerServing} {ing.unit}
                            </span>
                          </span>
                        ))}
                        {modifierRuleCount > 0 ? (
                          <span
                            className="rounded-lg px-2 py-0.5 text-[0.75rem] font-semibold"
                            style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                          >
                            +{modifierRuleCount} modifier rule{modifierRuleCount === 1 ? '' : 's'}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 border-t pt-2.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDetailRowProductId(product.id);
                      }}
                      className="inline-flex items-center gap-1 text-[0.75rem] font-medium cursor-pointer hover:underline"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>View Full BoM</span>
                    </button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        openRecipeModal(product);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit BoM</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Full-Detail BoM Popup on Card Click */}
      {(() => {
        const detailRow = detailRowProductId
          ? computedRows.find((r) => r.product.id === detailRowProductId) ?? null
          : null;
        return (
          <ModalDialog
            open={Boolean(detailRow)}
            onOpenChange={(open) => {
              if (!open) setDetailRowProductId(null);
            }}
            title={detailRow ? `${detailRow.product.name} · Full BoM Detail` : 'Full BoM Detail'}
            description="Complete base recipe, per-serving USD ingredient cost, live branch stock, and modifier override rules."
            maxWidthClass="max-w-2xl"
          >
            {detailRow ? (
              <div className="space-y-4">
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div className="flex items-center gap-3">
                    <DrinkImage
                      src={detailRow.product.imagePath ?? null}
                      alt={detailRow.product.name}
                      className="h-14 w-14 rounded-2xl"
                      compact
                    />
                    <div>
                      <div className="text-[1rem] font-bold">{detailRow.product.name}</div>
                      <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {detailRow.product.categoryName} · {formatUsdCents(detailRow.product.basePriceCents)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Branch Makeable
                    </div>
                    <div className="text-[1.125rem] font-extrabold tabular-nums">
                      {detailRow.availability.servingsRemaining === null
                        ? 'Unbounded'
                        : `${detailRow.availability.servingsRemaining} servings`}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                    Recipe Rules ({detailRow.recipeItems.length})
                  </div>
                  {detailRow.recipeItems.length === 0 ? (
                    <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      No BoM rules configured yet for this item.
                    </p>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {detailRow.recipeItems.map((rule) => {
                        const meta = itemMetaByCode.get(rule.ingredientCode);
                        const stockRow = stocks.find((s) => s.ingredientCode === rule.ingredientCode);
                        const unitCostMicro =
                          meta?.weightedAvgCostMicroCents || meta?.defaultUnitCostMicroCents || 0;
                        const servingCostMicro = Math.round(unitCostMicro * rule.quantityPerUnit);
                        return (
                          <div
                            key={rule.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3 text-[0.8125rem]"
                            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <IngredientThumb
                                itemCode={rule.ingredientCode}
                                name={rule.ingredientName}
                                imagePath={meta?.imagePath}
                                size="sm"
                              />
                              <div className="min-w-0">
                                <div className="font-semibold">
                                  {rule.ingredientName}
                                  {rule.optionValueId ? (
                                    <span
                                      className="ml-2 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                                      style={{
                                        backgroundColor: 'var(--accent-tint)',
                                        color: 'var(--accent-primary)'
                                      }}
                                    >
                                      Modifier · {(rule.ruleType ?? 'add').replace(/_/g, ' ')}
                                    </span>
                                  ) : (
                                    <span
                                      className="ml-2 rounded-full px-2 py-0.5 text-[0.6875rem]"
                                      style={{
                                        backgroundColor: 'var(--bg-subtle)',
                                        color: 'var(--text-secondary)'
                                      }}
                                    >
                                      Base
                                    </span>
                                  )}
                                </div>
                                <div className="text-[0.75rem] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                                  Uses {rule.quantityPerUnit} {rule.unit}
                                  {rule.scaleFactor ? ` (×${rule.scaleFactor})` : ''} · Stock:{' '}
                                  {stockRow ? `${stockRow.availableQuantity} ${stockRow.unit}` : '—'}
                                  {servingCostMicro > 0
                                    ? ` · Est. ${formatUsdFromMicroCents(servingCostMicro)}/serving`
                                    : ''}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <Button variant="secondary" onClick={() => setDetailRowProductId(null)}>
                    Close
                  </Button>
                  <Button
                    onClick={() => {
                      const prod = detailRow.product;
                      setDetailRowProductId(null);
                      openRecipeModal(prod);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit BoM</span>
                  </Button>
                </div>
              </div>
            ) : null}
          </ModalDialog>
        );
      })()}

      <ModalDialog
        open={Boolean(editingProduct)}
        onOpenChange={(open) => {
          if (!open) setEditingProduct(null);
        }}
        title={editingProduct ? `BoM Recipe: ${editingProduct.name}` : 'Edit Recipe'}
        description="Define base ingredients and option-linked swaps/scales so stock reflects every customer choice."
        maxWidthClass="max-w-3xl"
      >
        {editingProduct ? (
          <div className="space-y-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <span className="font-semibold">Live Base Makeable Estimate:</span>
              <span className="font-extrabold tabular-nums">
                {modalPreviewAvailability?.servingsRemaining === null ||
                modalPreviewAvailability?.servingsRemaining === undefined
                  ? 'No base rules'
                  : `${modalPreviewAvailability.servingsRemaining} servings`}
              </span>
            </div>

            <div className="max-h-[55vh] space-y-2.5 overflow-y-auto pr-1">
              {draftRows.map((row, idx) => (
                <div
                  key={idx}
                  className="space-y-2 rounded-2xl border p-3"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
                    <div className="space-y-1 sm:col-span-5">
                      <span className="block text-[0.75rem] font-semibold">Ingredient</span>
                      <AnimatedSelect
                        searchable
                        size="sm"
                        aria-label={`BoM ingredient ${idx + 1}`}
                        value={row.ingredientCode}
                        onChange={(code) => {
                          const match = ingredientOptions.find((o) => o.itemCode === code);
                          setDraftRows((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    ingredientCode: code,
                                    ingredientName: match?.name ?? code,
                                    unit: match?.unit ?? item.unit
                                  }
                                : item
                            )
                          );
                        }}
                        options={ingredientOptions.map((o) => ({
                          value: o.itemCode,
                          label: `${o.name} (${o.unit})`
                        }))}
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-3">
                      <span className="block text-[0.75rem] font-semibold">Rule Mechanics</span>
                      <AnimatedSelect
                        size="sm"
                        aria-label={`BoM rule type ${idx + 1}`}
                        value={row.ruleType}
                        onChange={(v) =>
                          setDraftRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, ruleType: v as RecipeRuleType } : item))
                          )
                        }
                        options={RECIPE_RULE_TYPES.map((rt) => ({
                          value: rt,
                          label: rt.replace(/_/g, ' ')
                        }))}
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <span className="block text-[0.75rem] font-semibold">
                        {row.ruleType === 'scale_group' ? 'Scale Factor' : `Qty (${row.unit})`}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={row.ruleType === 'scale_group' ? row.scaleFactor || '1' : row.quantityPerUnit}
                        onChange={(e) =>
                          setDraftRows((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? row.ruleType === 'scale_group'
                                  ? { ...item, scaleFactor: e.target.value }
                                  : { ...item, quantityPerUnit: e.target.value }
                                : item
                            )
                          )
                        }
                        className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem] tabular-nums"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                      />
                    </div>
                    <div className="flex justify-end sm:col-span-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setDraftRows((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <span className="block text-[0.6875rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        Trigger Condition (Base or Option Value)
                      </span>
                      <AnimatedSelect
                        searchable
                        size="sm"
                        aria-label={`BoM option trigger ${idx + 1}`}
                        value={row.optionValueId}
                        onChange={(v) =>
                          setDraftRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, optionValueId: v } : item))
                          )
                        }
                        options={productOptionValueChoices}
                      />
                    </div>
                    <label className="block space-y-1">
                      <span className="block text-[0.6875rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                        Ingredient Slot (milk, espresso, sweetener, ice…)
                      </span>
                      <input
                        value={row.ingredientSlot}
                        onChange={(e) =>
                          setDraftRows((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, ingredientSlot: e.target.value } : item))
                          )
                        }
                        placeholder="Optional slot tag (e.g. milk)"
                        className="min-h-[38px] w-full rounded-xl border px-2.5 text-[0.8125rem]"
                        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  const def = ingredientOptions[0];
                  setDraftRows((prev) => [
                    ...prev,
                    {
                      ingredientCode: def?.itemCode ?? 'espresso_beans',
                      ingredientName: def?.name ?? 'Kampot Espresso Beans',
                      unit: def?.unit ?? 'g',
                      quantityPerUnit: def?.unit === 'ml' ? '150' : def?.unit === 'g' ? '18' : '1',
                      ruleType: 'add',
                      optionValueId: '',
                      ingredientSlot: '',
                      scaleFactor: ''
                    }
                  ]);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add BoM Rule Row</span>
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditingProduct(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  loading={saveRecipeMutation.isPending}
                  onClick={() => {
                    const cleaned = draftRows
                      .filter((r) => r.ingredientCode.trim().length > 0)
                      .map((r, sortOrder) => ({
                        ingredientCode: r.ingredientCode.trim(),
                        ingredientName: r.ingredientName.trim() || r.ingredientCode.trim(),
                        unit: r.unit,
                        quantityPerUnit:
                          r.ruleType === 'omit' || r.ruleType === 'scale_group'
                            ? 0
                            : Math.max(0.0001, Number(r.quantityPerUnit) || 0),
                        optionValueId: r.optionValueId ? r.optionValueId : null,
                        ruleType: r.ruleType,
                        ingredientSlot: r.ingredientSlot.trim() || null,
                        scaleFactor:
                          r.ruleType === 'scale_group' && r.scaleFactor
                            ? Number(r.scaleFactor)
                            : null,
                        sortOrder
                      }));
                    saveRecipeMutation.mutate({
                      productId: editingProduct.id,
                      recipeItems: cleaned
                    });
                  }}
                >
                  Save BoM Recipe
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
