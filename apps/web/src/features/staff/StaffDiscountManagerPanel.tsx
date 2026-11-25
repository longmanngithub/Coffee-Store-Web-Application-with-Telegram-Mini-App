import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BadgePercent,
  CalendarClock,
  Check,
  Coffee,
  DollarSign,
  Edit3,
  Gift,
  Layers,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  UtensilsCrossed
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatUsdCents,
  type DiscountScopeType,
  type DiscountType,
  type MenuDiscountDto,
  type PickupLocationDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { CustomTimePicker } from '../../design-system/DateTimeField.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox, ToggleSwitch } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffMetricCard } from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';

const WEEKDAY_LABELS = [
  { day: 0, short: 'Sun' },
  { day: 1, short: 'Mon' },
  { day: 2, short: 'Tue' },
  { day: 3, short: 'Wed' },
  { day: 4, short: 'Thu' },
  { day: 5, short: 'Fri' },
  { day: 6, short: 'Sat' }
];

export interface DiscountProductRef {
  id: string;
  name: string;
  categoryName?: string;
  imagePath?: string | null;
  basePriceCents?: number;
}

export interface DiscountCategoryRef {
  id: string;
  name: string;
}

function computePreviewPriceCents(
  baseCents: number,
  discountType: DiscountType,
  percentVal: number,
  fixedCents: number
): number {
  if (discountType === 'percentage') {
    const pct = Math.max(0, Math.min(100, percentVal));
    return Math.max(0, Math.round(baseCents * (1 - pct / 100)));
  }
  if (discountType === 'fixed_amount') {
    return Math.max(0, baseCents - Math.max(0, fixedCents));
  }
  return baseCents;
}

export function StaffDiscountManagerPanel({
  products,
  categories,
  locations = []
}: {
  products: DiscountProductRef[];
  categories: DiscountCategoryRef[];
  locations?: PickupLocationDto[];
}) {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const discountsQuery = useQuery({
    queryKey: ['staff-discounts'],
    queryFn: () => api.staffDiscounts.list()
  });

  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused'>('all');
  const [listSearch, setListSearch] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerMode, setTriggerMode] = useState<'auto' | 'code'>('auto');
  const [code, setCode] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('percentage');
  const [scopeType, setScopeType] = useState<DiscountScopeType>('product_batch');
  const [percentText, setPercentText] = useState('15');
  const [fixedDollars, setFixedDollars] = useState('1.00');
  const [buyQty, setBuyQty] = useState('1');
  const [getQty, setGetQty] = useState('1');
  const [getPercentText, setGetPercentText] = useState('100');
  const [targetCategoryIds, setTargetCategoryIds] = useState<string[]>([]);
  const [targetProductIds, setTargetProductIds] = useState<string[]>([]);
  const [branchMode, setBranchMode] = useState<'all' | 'selected'>('all');
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);
  const [pickerCategoryFilter, setPickerCategoryFilter] = useState<string>('all');
  const [minOrderDollars, setMinOrderDollars] = useState('0');
  const [maxDiscountDollars, setMaxDiscountDollars] = useState('');
  const [enableSchedule, setEnableSchedule] = useState(false);
  const [dailyStartTime, setDailyStartTime] = useState('14:00');
  const [dailyEndTime, setDailyEndTime] = useState('17:00');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([]);
  const [priority, setPriority] = useState('10');
  const [isStackable, setIsStackable] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [prodSearch, setProdSearch] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  function resetForm() {
    setEditingId(null);
    setName('');
    setDescription('');
    setTriggerMode('auto');
    setCode('');
    setDiscountType('percentage');
    setScopeType('product_batch');
    setPercentText('15');
    setFixedDollars('1.00');
    setBuyQty('1');
    setGetQty('1');
    setGetPercentText('100');
    setTargetCategoryIds([]);
    setTargetProductIds([]);
    setBranchMode('all');
    setSelectedBranchIds([]);
    setPickerCategoryFilter('all');
    setMinOrderDollars('0');
    setMaxDiscountDollars('');
    setEnableSchedule(false);
    setDailyStartTime('14:00');
    setDailyEndTime('17:00');
    setDaysOfWeek([]);
    setPriority('10');
    setIsStackable(false);
    setIsActive(true);
    setProdSearch('');
    setFormError(null);
  }

  function openNewBuilder() {
    resetForm();
    setBuilderOpen(true);
  }

  function loadForEdit(d: MenuDiscountDto) {
    setEditingId(d.id);
    setName(d.name);
    setDescription(d.description);
    setTriggerMode(d.code ? 'code' : 'auto');
    setCode(d.code ?? '');
    setDiscountType(d.discountType);
    setScopeType(d.scopeType);
    setPercentText(String(Math.round((d.valueBps || 0) / 100)));
    setFixedDollars(((d.valueCents || 0) / 100).toFixed(2));
    setBuyQty(String(d.buyQuantity ?? 1));
    setGetQty(String(d.getQuantity ?? 1));
    setGetPercentText(String(Math.round((d.getDiscountBps ?? 10000) / 100)));
    setTargetCategoryIds([...(d.targetCategoryIds ?? [])]);
    setTargetProductIds([...(d.targetProductIds ?? [])]);
    setBranchMode(d.branchIds && d.branchIds.length > 0 ? 'selected' : 'all');
    setSelectedBranchIds([...(d.branchIds ?? [])]);
    setPickerCategoryFilter('all');
    setMinOrderDollars(((d.minOrderCents ?? 0) / 100).toFixed(2));
    setMaxDiscountDollars(
      d.maxDiscountCents != null ? (d.maxDiscountCents / 100).toFixed(2) : ''
    );
    const hasSched =
      Boolean(d.dailyStartTime || d.dailyEndTime) || (d.daysOfWeek?.length ?? 0) > 0;
    setEnableSchedule(hasSched);
    setDailyStartTime(d.dailyStartTime ?? '14:00');
    setDailyEndTime(d.dailyEndTime ?? '17:00');
    setDaysOfWeek([...(d.daysOfWeek ?? [])]);
    setPriority(String(d.priority ?? 10));
    setIsStackable(d.isStackable);
    setIsActive(d.isActive);
    setFormError(null);
    setBuilderOpen(true);
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error('Enter a clear discount campaign name.');
      if (triggerMode === 'code' && !code.trim()) {
        throw new Error('Enter a promo code or switch trigger to Automatic.');
      }
      const valueBps = Math.max(
        0,
        Math.min(10000, Math.round(Number(percentText || '0') * 100))
      );
      const valueCents = Math.max(0, Math.round(Number(fixedDollars || '0') * 100));
      const minOrderCents = Math.max(0, Math.round(Number(minOrderDollars || '0') * 100));
      const maxDiscountCents = maxDiscountDollars.trim()
        ? Math.max(0, Math.round(Number(maxDiscountDollars) * 100))
        : null;

      if (discountType === 'percentage' && (valueBps <= 0 || valueBps > 10000)) {
        throw new Error('Percentage must be between 1% and 100%.');
      }
      if (discountType === 'fixed_amount' && valueCents <= 0) {
        throw new Error('Fixed discount amount must be greater than $0.00.');
      }
      if (scopeType === 'category' && targetCategoryIds.length === 0) {
        throw new Error('Select at least one menu category.');
      }
      if (scopeType === 'product_batch' && targetProductIds.length === 0) {
        throw new Error('Select at least one drink or food item.');
      }
      if (branchMode === 'selected' && selectedBranchIds.length === 0) {
        throw new Error('Select at least one branch or switch to All Branches.');
      }

      const payload: Record<string, unknown> = {
        name: name.trim(),
        description: description.trim(),
        code: triggerMode === 'code' && code.trim() ? code.trim().toUpperCase() : null,
        discountType,
        scopeType,
        targetCategoryIds: scopeType === 'category' ? targetCategoryIds : [],
        targetProductIds: scopeType === 'product_batch' ? targetProductIds : [],
        branchIds: branchMode === 'selected' ? selectedBranchIds : null,
        valueBps,
        valueCents,
        ...(discountType === 'buy_x_get_y'
          ? {
              buyQuantity: Math.max(1, Number.parseInt(buyQty || '1', 10) || 1),
              getQuantity: Math.max(1, Number.parseInt(getQty || '1', 10) || 1),
              getDiscountBps: Math.max(
                100,
                Math.min(10000, Math.round(Number(getPercentText || '100') * 100))
              )
            }
          : {}),
        minOrderCents,
        maxDiscountCents,
        priority: Math.max(0, Math.min(1000, Number.parseInt(priority || '10', 10) || 10)),
        isStackable,
        isActive,
        daysOfWeek: enableSchedule && daysOfWeek.length > 0 ? daysOfWeek : null,
        dailyStartTime: enableSchedule && dailyStartTime.trim() ? dailyStartTime.trim() : null,
        dailyEndTime: enableSchedule && dailyEndTime.trim() ? dailyEndTime.trim() : null
      };

      if (editingId) {
        return api.staffDiscounts.update(editingId, payload);
      }
      return api.staffDiscounts.create(payload);
    },
    onSuccess: () => {
      setFormError(null);
      setBuilderOpen(false);
      showToast(editingId ? 'Discount updated' : 'Discount campaign created');
      resetForm();
      void qc.invalidateQueries({ queryKey: ['staff-discounts'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      void qc.invalidateQueries({ queryKey: ['cart'] });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError || err instanceof Error
          ? err.message
          : 'Unable to save discount.'
      );
    }
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive: next }: { id: string; isActive: boolean }) =>
      api.staffDiscounts.update(id, { isActive: next }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-discounts'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      void qc.invalidateQueries({ queryKey: ['cart'] });
      showToast('Discount status updated');
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.staffDiscounts.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['staff-discounts'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      showToast('Discount deleted');
    }
  });

  const discounts = discountsQuery.data?.discounts ?? [];
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const locationById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const distinctPickerCategories = useMemo(() => {
    const names = new Set<string>();
    for (const p of products) {
      if (p.categoryName) names.add(p.categoryName);
    }
    return Array.from(names).sort();
  }, [products]);

  const filteredPickerProducts = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (pickerCategoryFilter !== 'all' && p.categoryName !== pickerCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) || (p.categoryName ?? '').toLowerCase().includes(q)
      );
    });
  }, [products, prodSearch, pickerCategoryFilter]);

  const filteredDiscounts = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return discounts.filter((d) => {
      if (statusFilter === 'active' && !d.isActive) return false;
      if (statusFilter === 'paused' && d.isActive) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.code ?? '').toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q)
      );
    });
  }, [discounts, statusFilter, listSearch]);

  const activeCount = discounts.filter((d) => d.isActive).length;
  const scheduledCount = discounts.filter((d) => Boolean(d.dailyStartTime || d.daysOfWeek?.length)).length;

  const percentNum = Number(percentText || '0') || 0;
  const fixedCentsNum = Math.max(0, Math.round((Number(fixedDollars || '0') || 0) * 100));

  const plainEnglishSummary = useMemo(() => {
    const offerText =
      discountType === 'percentage'
        ? `${percentNum || 0}% off`
        : discountType === 'fixed_amount'
          ? `${formatUsdCents(fixedCentsNum)} off`
          : `Buy ${buyQty || 1}, Get ${getQty || 1} at ${getPercentText || 100}% off`;

    const scopeText =
      scopeType === 'product_batch'
        ? targetProductIds.length > 0
          ? `${targetProductIds.length} selected menu item${targetProductIds.length === 1 ? '' : 's'}`
          : 'specific menu items (none selected yet)'
        : scopeType === 'category'
          ? targetCategoryIds.length > 0
            ? `${targetCategoryIds.length} categor${targetCategoryIds.length === 1 ? 'y' : 'ies'}`
            : 'categories (none selected yet)'
          : scopeType === 'all_menu'
            ? 'all menu items'
            : 'the entire order subtotal';

    const triggerText =
      triggerMode === 'code'
        ? `when customer applies code "${(code || 'CODE').toUpperCase()}"`
        : 'automatically at menu & checkout';

    const windowText =
      enableSchedule && dailyStartTime && dailyEndTime
        ? ` between ${dailyStartTime}–${dailyEndTime}`
        : '';

    return `${offerText} on ${scopeText}, applied ${triggerText}${windowText}.`;
  }, [
    discountType,
    percentNum,
    fixedCentsNum,
    buyQty,
    getQty,
    getPercentText,
    scopeType,
    targetProductIds.length,
    targetCategoryIds.length,
    triggerMode,
    code,
    enableSchedule,
    dailyStartTime,
    dailyEndTime
  ]);

  return (
    <section className="surface-card space-y-5 rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
            style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
          >
            <BadgePercent className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-[1.125rem] font-bold tracking-tight">
              Menu Discounts &amp; Promotions
            </h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Target specific drinks, categories, happy hours, BOGO deals, or promo codes with live menu pricing.
            </p>
          </div>
        </div>
        <Button onClick={openNewBuilder}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Discount</span>
        </Button>
      </div>

      {/* Quick Campaign Overview Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StaffMetricCard label="Total Campaigns" value={String(discounts.length)} />
        <StaffMetricCard
          label="Live on Menu"
          value={String(activeCount)}
          accentColor="var(--accent-primary)"
        />
        <StaffMetricCard label="Happy Hour / Scheduled" value={String(scheduledCount)} />
      </div>

      {/* Search & Status Pills */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={listSearch}
            onChange={(e) => setListSearch(e.target.value)}
            placeholder="Search campaigns or promo codes…"
            aria-label="Search discount campaigns"
            className="min-h-[40px] w-full rounded-full border pr-3.5 pl-9 text-[0.8125rem]"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          />
        </div>
        <div
          className="inline-flex rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
          role="group"
          aria-label="Filter campaigns by status"
        >
          {(
            [
              { id: 'all', label: `All (${discounts.length})` },
              { id: 'active', label: `Active (${activeCount})` },
              { id: 'paused', label: `Paused (${discounts.length - activeCount})` }
            ] as const
          ).map((f) => {
            const active = statusFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(f.id)}
                className="min-h-[32px] rounded-full px-3.5 text-[0.75rem] font-semibold transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: active ? 'var(--shadow-card)' : 'none'
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Campaigns Grid */}
      {filteredDiscounts.length === 0 ? (
        <EmptyState
          title={discounts.length === 0 ? 'No discount campaigns yet' : 'No matching discounts'}
          message={
            discounts.length === 0
              ? 'Click "New Discount" above to launch item-level offers, Happy Hour windows, or promo codes.'
              : 'Try clearing the search box or switching status filter.'
          }
          action={
            discounts.length === 0 ? (
              <Button size="sm" onClick={openNewBuilder}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create First Discount</span>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {filteredDiscounts.map((d) => {
            const offerBadge =
              d.discountType === 'percentage'
                ? `${Math.round(d.valueBps / 100)}% OFF`
                : d.discountType === 'fixed_amount'
                  ? `${formatUsdCents(d.valueCents)} OFF`
                  : `Buy ${d.buyQuantity ?? 1} Get ${d.getQuantity ?? 1}`;

            const targetNames =
              d.scopeType === 'product_batch'
                ? d.targetProductIds
                    .map((id) => productById.get(id)?.name)
                    .filter((v): v is string => Boolean(v))
                : d.scopeType === 'category'
                  ? d.targetCategoryIds
                      .map((id) => categoryById.get(id)?.name)
                      .filter((v): v is string => Boolean(v))
                  : [];

            return (
              <div
                key={d.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border p-4 transition-colors"
                style={{
                  borderColor: d.isActive ? 'var(--accent-primary)' : 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-canvas)'
                }}
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[0.9375rem] font-bold">{d.name}</span>
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold"
                          style={{
                            backgroundColor: 'var(--accent-tint)',
                            color: 'var(--accent-primary)'
                          }}
                        >
                          {offerBadge}
                        </span>
                        {d.code ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[0.6875rem] font-bold"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          >
                            <Tag className="h-3 w-3" aria-hidden="true" />
                            <span>{d.code}</span>
                          </span>
                        ) : null}
                      </div>
                      {d.description ? (
                        <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                          {d.description}
                        </p>
                      ) : null}
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        toggleActiveMutation.mutate({ id: d.id, isActive: !d.isActive })
                      }
                      className="rounded-full px-2.5 py-1 text-[0.6875rem] font-bold uppercase cursor-pointer"
                      style={{
                        backgroundColor: d.isActive
                          ? 'var(--signal-ready-bg)'
                          : 'var(--bg-subtle)',
                        color: d.isActive ? 'var(--signal-ready)' : 'var(--text-secondary)'
                      }}
                    >
                      {d.isActive ? 'Active' : 'Paused'}
                    </button>
                  </div>

                  {/* Scope & Schedule Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem]">
                    <span
                      className="rounded-lg px-2 py-0.5 font-semibold"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      {d.scopeType === 'product_batch'
                        ? `${d.targetProductIds.length} Specific Items`
                        : d.scopeType === 'category'
                          ? `${d.targetCategoryIds.length} Categories`
                          : d.scopeType === 'all_menu'
                            ? 'Entire Menu'
                            : 'Order Subtotal'}
                    </span>
                    <span
                      className="rounded-lg px-2 py-0.5 font-semibold"
                      style={{
                        backgroundColor:
                          d.branchIds && d.branchIds.length > 0
                            ? 'var(--signal-preparing-bg)'
                            : 'var(--accent-tint)',
                        color:
                          d.branchIds && d.branchIds.length > 0
                            ? 'var(--signal-preparing)'
                            : 'var(--accent-primary)'
                      }}
                    >
                      {d.branchIds && d.branchIds.length > 0
                        ? d.branchIds
                            .map((id) => locationById.get(id)?.name ?? id.slice(0, 6))
                            .join(', ')
                        : 'All Branches'}
                    </span>
                    {d.dailyStartTime || d.dailyEndTime ? (
                      <span
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-medium"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        <CalendarClock className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {d.dailyStartTime ?? '00:00'}–{d.dailyEndTime ?? '23:59'}
                        </span>
                      </span>
                    ) : null}
                    {d.minOrderCents > 0 ? (
                      <span
                        className="rounded-lg px-2 py-0.5 font-medium"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        Min {formatUsdCents(d.minOrderCents)}
                      </span>
                    ) : null}
                  </div>

                  {targetNames.length > 0 ? (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {targetNames.slice(0, 4).map((tName) => (
                        <span
                          key={tName}
                          className="rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: 'var(--bg-surface)'
                          }}
                        >
                          {tName}
                        </span>
                      ))}
                      {targetNames.length > 4 ? (
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-medium"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          +{targetNames.length - 4} more
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div
                  className="flex items-center justify-end gap-1.5 border-t pt-2.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Button size="sm" variant="secondary" onClick={() => loadForEdit(d)}>
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Delete ${d.name}`}
                    onClick={() => deleteMutation.mutate(d.id)}
                  >
                    <Trash2
                      className="h-3.5 w-3.5"
                      style={{ color: 'var(--signal-danger)' }}
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Visual Discount Campaign Builder Popup Modal */}
      <ModalDialog
        open={builderOpen}
        onOpenChange={(open) => {
          setBuilderOpen(open);
          if (!open) resetForm();
        }}
        title={editingId ? `Edit Discount · ${name || 'Campaign'}` : 'Create Discount Campaign'}
        description="Choose what items or categories to discount, pick your offer, and preview live pricing before publishing."
        maxWidthClass="max-w-3xl"
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          {formError ? <ErrorBanner title="Check discount settings" message={formError} /> : null}

          {/* Live Plain-English Summary */}
          <div
            className="flex items-start gap-2.5 rounded-2xl border p-3.5 text-[0.8125rem]"
            style={{
              backgroundColor: 'var(--accent-tint)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            <Sparkles
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--accent-primary)' }}
              aria-hidden="true"
            />
            <div>
              <span className="font-bold">Live Preview: </span>
              <span>{plainEnglishSummary}</span>
            </div>
          </div>

          {/* Step 1: Basics & Trigger */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Campaign Name</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Afternoon Iced Coffee Happy Hour"
                  className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                />
              </label>

              <div className="space-y-1">
                <span className="block text-[0.8125rem] font-semibold">How Customers Get It</span>
                <div className="grid grid-cols-2 gap-1.5 rounded-full p-1" style={{ backgroundColor: 'var(--bg-subtle)' }}>
                  <button
                    type="button"
                    onClick={() => setTriggerMode('auto')}
                    className="min-h-[34px] rounded-full text-[0.8125rem] font-semibold cursor-pointer"
                    style={{
                      backgroundColor: triggerMode === 'auto' ? 'var(--bg-surface)' : 'transparent',
                      color:
                        triggerMode === 'auto' ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: triggerMode === 'auto' ? 'var(--shadow-card)' : 'none'
                    }}
                  >
                    Automatic
                  </button>
                  <button
                    type="button"
                    onClick={() => setTriggerMode('code')}
                    className="min-h-[34px] rounded-full text-[0.8125rem] font-semibold cursor-pointer"
                    style={{
                      backgroundColor: triggerMode === 'code' ? 'var(--bg-surface)' : 'transparent',
                      color:
                        triggerMode === 'code' ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: triggerMode === 'code' ? 'var(--shadow-card)' : 'none'
                    }}
                  >
                    Promo Code
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-[0.8125rem] font-semibold">
                <span>Customer Badge Subtitle (optional)</span>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Shown under campaign details"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                />
              </label>

              {triggerMode === 'code' ? (
                <label className="block space-y-1 text-[0.8125rem] font-semibold">
                  <span>Promo Code</span>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="e.g. KAMPOT15"
                    className="min-h-[40px] w-full rounded-xl border px-3 font-mono text-[0.875rem] uppercase"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  />
                </label>
              ) : (
                <div className="flex items-end pb-1">
                  <ToggleSwitch
                    checked={isActive}
                    onChange={setIsActive}
                    label="Publish live immediately"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Step 2: Discount Value Cards */}
          <div className="space-y-2.5">
            <span className="block text-[0.8125rem] font-bold">Discount Offer</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    type: 'percentage',
                    title: 'Percentage Off',
                    sub: 'e.g. 15% off item price',
                    Icon: BadgePercent
                  },
                  {
                    type: 'fixed_amount',
                    title: 'Fixed USD Off',
                    sub: 'e.g. $1.00 off per item',
                    Icon: DollarSign
                  },
                  {
                    type: 'buy_x_get_y',
                    title: 'Buy X Get Y',
                    sub: 'e.g. Buy 1 Get 1 Free',
                    Icon: Gift
                  }
                ] as const
              ).map(({ type, title, sub, Icon }) => {
                const selected = discountType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setDiscountType(type)}
                    className="flex items-start gap-2.5 rounded-2xl border p-3 text-left transition-all cursor-pointer"
                    style={{
                      borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                      backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-canvas)'
                    }}
                  >
                    <Icon
                      className="mt-0.5 h-4 w-4 shrink-0"
                      style={{
                        color: selected ? 'var(--accent-primary)' : 'var(--text-secondary)'
                      }}
                      aria-hidden="true"
                    />
                    <div>
                      <div className="text-[0.8125rem] font-bold">{title}</div>
                      <div className="text-[0.6875rem]" style={{ color: 'var(--text-secondary)' }}>
                        {sub}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {discountType === 'percentage' ? (
              <label className="block max-w-xs space-y-1 text-[0.8125rem] font-semibold">
                <span>Discount Percentage (%)</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={percentText}
                  onChange={(e) => setPercentText(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                />
              </label>
            ) : discountType === 'fixed_amount' ? (
              <label className="block max-w-xs space-y-1 text-[0.8125rem] font-semibold">
                <span>Discount Amount (USD)</span>
                <input
                  type="number"
                  min="0.05"
                  step="0.05"
                  value={fixedDollars}
                  onChange={(e) => setFixedDollars(e.target.value)}
                  className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                />
              </label>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                <label className="block space-y-1 text-[0.75rem] font-semibold">
                  <span>Buy Qty</span>
                  <input
                    type="number"
                    min="1"
                    value={buyQty}
                    onChange={(e) => setBuyQty(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  />
                </label>
                <label className="block space-y-1 text-[0.75rem] font-semibold">
                  <span>Get Qty</span>
                  <input
                    type="number"
                    min="1"
                    value={getQty}
                    onChange={(e) => setGetQty(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  />
                </label>
                <label className="block space-y-1 text-[0.75rem] font-semibold">
                  <span>Get % Off</span>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={getPercentText}
                    onChange={(e) => setGetPercentText(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  />
                </label>
              </div>
            )}
          </div>

          {/* Step 3: What Items Are Discounted */}
          <div className="space-y-3">
            <span className="block text-[0.8125rem] font-bold">Applies To</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  { scope: 'product_batch', label: 'Specific Items', Icon: Coffee },
                  { scope: 'category', label: 'Categories', Icon: Layers },
                  { scope: 'all_menu', label: 'Entire Menu', Icon: UtensilsCrossed },
                  { scope: 'order_subtotal', label: 'Order Subtotal', Icon: DollarSign }
                ] as const
              ).map(({ scope, label, Icon }) => {
                const selected = scopeType === scope;
                return (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setScopeType(scope)}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-semibold transition-all cursor-pointer"
                    style={{
                      borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                      backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                      color: selected ? 'var(--accent-primary)' : 'var(--text-primary)'
                    }}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {scopeType === 'category' ? (
              <div
                className="space-y-2 rounded-2xl border p-3.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="flex items-center justify-between text-[0.75rem]">
                  <span className="font-semibold">
                    Select Categories ({targetCategoryIds.length} picked)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="font-semibold underline cursor-pointer"
                      style={{ color: 'var(--accent-primary)' }}
                      onClick={() => setTargetCategoryIds(categories.map((c) => c.id))}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="font-semibold underline cursor-pointer"
                      style={{ color: 'var(--text-secondary)' }}
                      onClick={() => setTargetCategoryIds([])}
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {categories.map((c) => {
                    const checked = targetCategoryIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setTargetCategoryIds((prev) =>
                            checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                          )
                        }
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-[0.75rem] font-semibold cursor-pointer"
                        style={{
                          borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: checked ? 'var(--accent-primary)' : 'var(--bg-surface)',
                          color: checked ? 'var(--on-accent)' : 'var(--text-primary)'
                        }}
                      >
                        {checked ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                        <span>{c.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {scopeType === 'product_batch' ? (
              <div
                className="space-y-3 rounded-2xl border p-3.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2"
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={prodSearch}
                      onChange={(e) => setProdSearch(e.target.value)}
                      placeholder="Search any drink or food item…"
                      className="min-h-[38px] w-full rounded-full border pr-3.5 pl-9 text-[0.8125rem]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    />
                  </div>
                  <div className="flex items-center gap-2 text-[0.75rem]">
                    <span className="font-semibold tabular-nums">
                      {targetProductIds.length} selected
                    </span>
                    <button
                      type="button"
                      className="font-semibold underline cursor-pointer"
                      style={{ color: 'var(--accent-primary)' }}
                      onClick={() =>
                        setTargetProductIds((prev) =>
                          Array.from(
                            new Set([...prev, ...filteredPickerProducts.map((p) => p.id)])
                          )
                        )
                      }
                    >
                      Select Visible ({filteredPickerProducts.length})
                    </button>
                    <button
                      type="button"
                      className="font-semibold underline cursor-pointer"
                      style={{ color: 'var(--text-secondary)' }}
                      onClick={() => setTargetProductIds([])}
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Category Quick Filter Pills inside Picker */}
                {distinctPickerCategories.length > 0 ? (
                  <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {['all', ...distinctPickerCategories].map((cat) => {
                      const active = pickerCategoryFilter === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setPickerCategoryFilter(cat)}
                          className="min-h-[28px] shrink-0 rounded-full border px-2.5 text-[0.6875rem] font-semibold cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-surface)',
                            color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {cat === 'all' ? 'All Items' : cat}
                        </button>
                      );
                    })}
                  </div>
                ) : null}

                {/* Visual Drink / Item Cards with Thumbnail + Live Price Preview */}
                <div className="grid max-h-60 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {filteredPickerProducts.map((p) => {
                    const checked = targetProductIds.includes(p.id);
                    const baseCents = p.basePriceCents ?? 0;
                    const newCents = computePreviewPriceCents(
                      baseCents,
                      discountType,
                      percentNum,
                      fixedCentsNum
                    );
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setTargetProductIds((prev) =>
                            checked ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                          )
                        }
                        className="flex items-center gap-2.5 rounded-xl border p-2 text-left transition-all cursor-pointer"
                        style={{
                          borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: checked ? 'var(--accent-tint)' : 'var(--bg-surface)'
                        }}
                      >
                        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg">
                          <DrinkImage
                            src={p.imagePath ?? null}
                            alt={p.name}
                            className="h-10 w-10 rounded-lg"
                            compact
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[0.8125rem] font-semibold">{p.name}</div>
                          <div className="flex items-center gap-1.5 text-[0.6875rem] tabular-nums">
                            {p.categoryName ? (
                              <span style={{ color: 'var(--text-secondary)' }}>
                                {p.categoryName}
                              </span>
                            ) : null}
                            {baseCents > 0 ? (
                              discountType !== 'buy_x_get_y' && newCents < baseCents ? (
                                <span>
                                  <span
                                    className="line-through"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {formatUsdCents(baseCents)}
                                  </span>{' '}
                                  <strong style={{ color: 'var(--price-accent)' }}>
                                    {formatUsdCents(newCents)}
                                  </strong>
                                </span>
                              ) : (
                                <span style={{ color: 'var(--text-secondary)' }}>
                                  {formatUsdCents(baseCents)}
                                </span>
                              )
                            ) : null}
                          </div>
                        </div>
                        <span
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border"
                          style={{
                            borderColor: checked
                              ? 'var(--accent-primary)'
                              : 'var(--border-subtle)',
                            backgroundColor: checked ? 'var(--accent-primary)' : 'transparent',
                            color: 'var(--on-accent)'
                          }}
                        >
                          {checked ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          {/* Step 4: Branch Scope */}
          {locations.length > 0 ? (
            <div
              className="space-y-2.5 rounded-2xl border p-3.5"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[0.8125rem] font-bold">Branch Availability</span>
                <div className="inline-flex rounded-full p-0.5" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                  {(
                    [
                      { id: 'all', label: 'All Branches' },
                      { id: 'selected', label: 'Specific Branches' }
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBranchMode(opt.id)}
                      className="rounded-full px-3 py-1 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                      style={{
                        backgroundColor:
                          branchMode === opt.id ? 'var(--accent-primary)' : 'transparent',
                        color:
                          branchMode === opt.id ? 'var(--on-accent)' : 'var(--text-secondary)'
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {branchMode === 'selected' ? (
                <div className="flex flex-wrap gap-1.5">
                  {locations.map((loc) => {
                    const checked = selectedBranchIds.includes(loc.id);
                    return (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() =>
                          setSelectedBranchIds((prev) =>
                            checked ? prev.filter((id) => id !== loc.id) : [...prev, loc.id]
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                        style={{
                          borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: checked ? 'var(--accent-tint)' : 'var(--bg-surface)',
                          color: checked ? 'var(--accent-primary)' : 'var(--text-primary)'
                        }}
                      >
                        {checked ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                        <span>{loc.name}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Applies automatically at every Kampot Coffee branch.
                </p>
              )}
            </div>
          ) : null}

          {/* Step 5: Schedule & Rules */}
          <div className="space-y-3 rounded-2xl border p-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <ToggleSwitch
              checked={enableSchedule}
              onChange={setEnableSchedule}
              label="Schedule Happy Hour / Specific Days"
            />
            {enableSchedule ? (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>Start Time (ICT)</span>
                    <CustomTimePicker
                      aria-label="Start Time ICT"
                      value={dailyStartTime}
                      onChange={setDailyStartTime}
                    />
                  </div>
                  <div className="block space-y-1 text-[0.75rem] font-semibold">
                    <span>End Time (ICT)</span>
                    <CustomTimePicker
                      aria-label="End Time ICT"
                      value={dailyEndTime}
                      onChange={setDailyEndTime}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_LABELS.map((w) => {
                    const active = daysOfWeek.includes(w.day);
                    return (
                      <button
                        key={w.day}
                        type="button"
                        onClick={() =>
                          setDaysOfWeek((prev) =>
                            active ? prev.filter((d) => d !== w.day) : [...prev, w.day]
                          )
                        }
                        className="min-h-[30px] rounded-full border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                        style={{
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                          backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-canvas)',
                          color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                        }}
                      >
                        {w.short}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-2.5 border-t pt-3 sm:grid-cols-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <label className="block space-y-1 text-[0.75rem] font-semibold">
                <span>Min Order (USD)</span>
                <input
                  type="number"
                  min="0"
                  step="0.50"
                  value={minOrderDollars}
                  onChange={(e) => setMinOrderDollars(e.target.value)}
                  className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem] tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                />
              </label>
              <label className="block space-y-1 text-[0.75rem] font-semibold">
                <span>Max Cap (USD, optional)</span>
                <input
                  type="number"
                  min="0"
                  step="0.50"
                  placeholder="No cap"
                  value={maxDiscountDollars}
                  onChange={(e) => setMaxDiscountDollars(e.target.value)}
                  className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem] tabular-nums"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                />
              </label>
              <div className="flex items-end pb-1">
                <Checkbox
                  checked={isStackable}
                  onChange={setIsStackable}
                  label="Stack with other promos"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setBuilderOpen(false);
                resetForm();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saveMutation.isPending}>
              {editingId ? 'Save Discount Changes' : 'Publish Discount'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
