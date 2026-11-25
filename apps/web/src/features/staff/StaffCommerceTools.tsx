import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Coffee,
  Copy,
  Image as ImageIcon,
  Layers,
  Lock,
  Pencil,
  Plus,
  Tag,
  Trash2,
  Unlock
} from 'lucide-react';
import { useState } from 'react';
import {
  formatUsdCents,
  hasPermission,
  type MediaAssetDto,
  type MediaFolder,
  type OptionGroupDto,
  type PickupLocationDto,
  type ProductBundleDto
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { CustomDateTimePicker } from '../../design-system/DateTimeField.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { ImageUploadField } from './ImageUploadField.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { StaffDiscountManagerPanel, type DiscountCategoryRef } from './StaffDiscountManagerPanel.js';

export interface StaffCommerceProductRef {
  id: string;
  slug: string;
  name: string;
  imagePath?: string | null;
  basePriceCents: number;
  isAvailable?: boolean;
  isArchived?: boolean;
  categoryName?: string;
  optionGroups?: OptionGroupDto[];
}

interface BundleSlotItemDraft {
  productId: string;
  isDefault: boolean;
  surchargeCents: number;
  defaultOptionValueIds: string[];
  unlockedOptionGroupIds: string[];
}

interface BundleSlotDraft {
  slotCode: string;
  slotName: string;
  items: BundleSlotItemDraft[];
}

function slugifyInput(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function codeifyInput(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

function defaultWindowIso(offsetHours: number): string {
  const d = new Date(Date.now() + offsetHours * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Inline Featured Collections + Combo Deals Banner Editors for Menu & Pricing › Banners & Combos sub-tab. */
export function CommerceCombosAndCollectionsPanel({
  products
}: {
  products: StaffCommerceProductRef[];
}) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canManageCatalog =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey);
  const canManagePromos =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'merchant.settings.write', staff?.roleKey) ||
    canManageCatalog;

  const selectableProducts = products.filter((p) => p.isArchived !== true);

  // -------------------- Combo Bundles --------------------
  const bundlesQuery = useQuery({
    queryKey: ['staff-bundles'],
    queryFn: () => api.staffBundles.list(),
    enabled: canManageCatalog
  });
  const [bundleModalOpen, setBundleModalOpen] = useState(false);
  const [editingBundleId, setEditingBundleId] = useState<string | null>(null);
  const [bundleName, setBundleName] = useState('');
  const [bundleSlug, setBundleSlug] = useState('');
  const [bundleDesc, setBundleDesc] = useState('');
  const [bundleImagePath, setBundleImagePath] = useState('');
  const [bundleDollars, setBundleDollars] = useState('5.50');
  const [bundleType, setBundleType] = useState<'configurable' | 'fixed'>('configurable');
  const [bundleActive, setBundleActive] = useState(true);
  const [bundleSlots, setBundleSlots] = useState<BundleSlotDraft[]>(() => {
    const pool = selectableProducts.filter((p) => p.isAvailable !== false);
    const activePool = pool.length > 0 ? pool : selectableProducts;
    const firstProd = activePool[0];
    const secondProd = activePool[1] ?? activePool[0];
    const seedDefaults = (p?: StaffCommerceProductRef) =>
      (p?.optionGroups ?? [])
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));
    return [
      {
        slotCode: 'drink_slot',
        slotName: 'Choose Drink',
        items: firstProd
          ? [
              {
                productId: firstProd.id,
                isDefault: true,
                surchargeCents: 0,
                defaultOptionValueIds: seedDefaults(firstProd),
                unlockedOptionGroupIds: []
              }
            ]
          : []
      },
      ...(secondProd && secondProd.id !== firstProd?.id
        ? [
            {
              slotCode: 'pairing_slot',
              slotName: 'Choose Pairing',
              items: [
                {
                  productId: secondProd.id,
                  isDefault: true,
                  surchargeCents: 0,
                  defaultOptionValueIds: seedDefaults(secondProd),
                  unlockedOptionGroupIds: []
                }
              ]
            }
          ]
        : [])
    ];
  });
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [expandedSlotItemKey, setExpandedSlotItemKey] = useState<string | null>(null);
  const [surchargeDrafts, setSurchargeDrafts] = useState<Record<string, string>>({});

  function initNewBundleForm() {
    setEditingBundleId(null);
    setBundleName('');
    setBundleSlug('');
    setBundleDesc('');
    setBundleImagePath('');
    setBundleDollars('5.50');
    setBundleType('configurable');
    setBundleActive(true);
    setBundleError(null);
    setExpandedSlotItemKey(null);
    setSurchargeDrafts({});
    const pool = selectableProducts.filter((p) => p.isAvailable !== false);
    const activePool = pool.length > 0 ? pool : selectableProducts;
    const firstProd = activePool[0];
    const secondProd = activePool[1] ?? activePool[0];
    const seedDefaults = (p?: StaffCommerceProductRef) =>
      (p?.optionGroups ?? [])
        .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
        .filter((v): v is string => Boolean(v));
    setBundleSlots([
      {
        slotCode: 'drink_slot',
        slotName: 'Choose Drink',
        items: firstProd
          ? [
              {
                productId: firstProd.id,
                isDefault: true,
                surchargeCents: 0,
                defaultOptionValueIds: seedDefaults(firstProd),
                unlockedOptionGroupIds: []
              }
            ]
          : []
      },
      ...(secondProd && secondProd.id !== firstProd?.id
        ? [
            {
              slotCode: 'pairing_slot',
              slotName: 'Choose Pairing',
              items: [
                {
                  productId: secondProd.id,
                  isDefault: true,
                  surchargeCents: 0,
                  defaultOptionValueIds: seedDefaults(secondProd),
                  unlockedOptionGroupIds: []
                }
              ]
            }
          ]
        : [])
    ]);
  }

  function openNewBundleModal() {
    initNewBundleForm();
    setBundleModalOpen(true);
  }

  function loadBundleForEdit(b: ProductBundleDto) {
    setEditingBundleId(b.id);
    setBundleName(b.name);
    setBundleSlug(b.slug);
    setBundleDesc(b.description);
    setBundleImagePath(b.imagePath ?? '');
    setBundleDollars((b.bundlePriceCents / 100).toFixed(2));
    setBundleType(b.bundleType);
    setBundleActive(b.isActive);
    setBundleError(null);
    setExpandedSlotItemKey(null);
    setSurchargeDrafts({});
    setBundleSlots(
      b.slots.map((s) => ({
        slotCode: s.slotCode,
        slotName: s.slotName,
        items: s.items.map((it) => ({
          productId: it.productId,
          isDefault: it.isDefault,
          surchargeCents: it.surchargeCents,
          defaultOptionValueIds: it.defaultOptionValueIds ?? [],
          unlockedOptionGroupIds: it.unlockedOptionGroupIds ?? []
        }))
      }))
    );
    setBundleModalOpen(true);
  }

  const saveBundleMutation = useMutation({
    mutationFn: async () => {
      const priceCents = Math.round(Number.parseFloat(bundleDollars || '0') * 100);
      if (!Number.isInteger(priceCents) || priceCents < 0) {
        throw new Error('Enter a valid combo price in USD.');
      }
      if (bundleSlots.length === 0 || bundleSlots.some((s) => s.items.length === 0)) {
        throw new Error('Each combo slot must include at least one product.');
      }
      const payload = {
        slug: bundleSlug.trim() || slugifyInput(bundleName) || `combo-${Date.now()}`,
        name: bundleName.trim(),
        description: bundleDesc.trim(),
        imagePath: bundleImagePath.trim() || null,
        bundleType,
        bundlePriceCents: priceCents,
        isActive: bundleActive,
        slots: bundleSlots.map((slot, sIdx) => ({
          slotCode: codeifyInput(slot.slotCode || slot.slotName, `slot_${sIdx + 1}`),
          slotName: slot.slotName.trim() || `Slot ${sIdx + 1}`,
          minSelect: 1,
          maxSelect: 1,
          sortOrder: sIdx,
          items: slot.items.map((it, iIdx) => ({
            productId: it.productId,
            isDefault: it.isDefault || iIdx === 0,
            surchargeCents: Math.max(0, Math.round(it.surchargeCents)),
            allowModifiers: (it.unlockedOptionGroupIds?.length ?? 0) > 0,
            defaultOptionValueIds: it.defaultOptionValueIds ?? [],
            unlockedOptionGroupIds: it.unlockedOptionGroupIds ?? [],
            sortOrder: iIdx
          }))
        }))
      };
      return editingBundleId
        ? api.staffBundles.update(editingBundleId, payload)
        : api.staffBundles.create(payload);
    },
    onSuccess: () => {
      showToast(editingBundleId ? 'Combo bundle updated' : 'Combo bundle published');
      setBundleModalOpen(false);
      initNewBundleForm();
      void qc.invalidateQueries({ queryKey: ['staff-bundles'] });
      void qc.invalidateQueries({ queryKey: ['bundles'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      void qc.invalidateQueries({ queryKey: ['storefront'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save bundle.';
      setBundleError(msg);
      showToast(msg, 'error');
    }
  });

  const deleteBundleMutation = useMutation({
    mutationFn: (bundleId: string) => api.staffBundles.remove(bundleId),
    onSuccess: () => {
      showToast('Combo bundle removed');
      void qc.invalidateQueries({ queryKey: ['staff-bundles'] });
      void qc.invalidateQueries({ queryKey: ['bundles'] });
    },
    onError: (err) => {
      setBundleError(err instanceof ApiClientError ? err.message : 'Unable to remove bundle.');
    }
  });

  if (!canManageCatalog && !canManagePromos) return null;

  const bundlesList = bundlesQuery.data?.bundles ?? [];

  return (
    <div className="space-y-6">
      {canManageCatalog ? (
        <section className="surface-card space-y-5 rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Layers className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <h2 className="text-[1.0625rem] font-bold">Combo Deals Carousel ({bundlesList.length})</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Predefined drink &amp; pastry pairings with barista presets and locked or unlocked modifiers.
                </p>
              </div>
            </div>
            <Button size="sm" onClick={openNewBundleModal}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New Combo Deal</span>
            </Button>
          </div>

          {bundlesList.length === 0 ? (
            <EmptyState
              title="No combos published yet"
              message="Click New Combo Deal to build a curated drink & pastry pairing for the storefront carousel."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {bundlesList.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border p-4"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="flex items-start gap-3.5">
                    <div
                      className="h-16 w-24 shrink-0 overflow-hidden rounded-xl border"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    >
                      {b.imagePath ? (
                        <img
                          src={b.imagePath}
                          alt={b.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-[0.6875rem] font-bold opacity-60">
                          COMBO
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-[0.9375rem] font-bold">{b.name}</p>
                        <span
                          className="shrink-0 text-[0.9375rem] font-extrabold tabular-nums"
                          style={{ color: 'var(--price-accent)' }}
                        >
                          {formatUsdCents(b.bundlePriceCents)}
                        </span>
                      </div>
                      <p className="line-clamp-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {b.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[0.6875rem]">
                        <span
                          className="rounded-full px-2 py-0.5 font-semibold"
                          style={{
                            backgroundColor: b.isActive
                              ? 'var(--signal-ready-bg)'
                              : 'var(--bg-subtle)',
                            color: b.isActive ? 'var(--signal-ready)' : 'var(--text-secondary)'
                          }}
                        >
                          {b.isActive ? 'Active' : 'Hidden'}
                        </span>
                        {b.slots.map((s) => (
                          <span
                            key={s.id}
                            className="rounded-full px-2 py-0.5 font-medium"
                            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {s.slotName} ({s.items.length})
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center justify-end gap-2 border-t pt-2.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Button variant="secondary" size="sm" onClick={() => loadBundleForEdit(b)}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`Delete combo ${b.name}`}
                      disabled={deleteBundleMutation.isPending}
                      onClick={() => deleteBundleMutation.mutate(b.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <ModalDialog
            open={bundleModalOpen}
            onOpenChange={(open) => {
              setBundleModalOpen(open);
              if (!open) initNewBundleForm();
            }}
            title={editingBundleId ? `Edit Combo Deal · ${bundleName || 'Bundle'}` : 'New Combo Deal'}
            description="Design the storefront banner strip, pick slot items cleanly, and configure optional customizations."
            maxWidthClass="max-w-3xl"
          >
            {(() => {
              const previewPriceCents = Math.max(
                0,
                Math.round((Number.parseFloat(bundleDollars || '0') || 0) * 100)
              );
              const defaultValueSumCents = bundleSlots.reduce((sum, slot) => {
                const defItem = slot.items.find((i) => i.isDefault) ?? slot.items[0];
                if (!defItem) return sum;
                const prod = selectableProducts.find((p) => p.id === defItem.productId);
                return sum + (prod ? prod.basePriceCents + defItem.surchargeCents : 0);
              }, 0);
              const previewSavingsCents = Math.max(0, defaultValueSumCents - previewPriceCents);

              return (
                <form
                  className="space-y-5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setBundleError(null);
                    saveBundleMutation.mutate();
                  }}
                >
                  {bundleError ? <ErrorBanner message={bundleError} /> : null}

                  {/* Live Storefront Banner Preview */}
                  <div
                    className="relative aspect-[16/7] max-h-44 w-full overflow-hidden rounded-2xl border shadow-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {bundleImagePath ? (
                      <>
                        <img
                          src={bundleImagePath}
                          alt={bundleName || 'Combo preview'}
                          className="h-full w-full object-cover"
                        />
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0"
                          style={{
                            background:
                              'linear-gradient(95deg, rgba(16,11,8,0.84) 0%, rgba(16,11,8,0.54) 48%, rgba(16,11,8,0.08) 100%)'
                          }}
                        />
                      </>
                    ) : (
                      <div
                        className="h-full w-full"
                        style={{
                          background: 'linear-gradient(135deg, #2D1B12 0%, #4A2E1E 60%, #63402B 100%)'
                        }}
                      />
                    )}

                    <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-black/55 px-2.5 py-0.5 text-[0.6875rem] font-semibold text-white backdrop-blur-sm">
                        Combo · {formatUsdCents(previewPriceCents)}
                        {previewSavingsCents > 0 ? ` · Save ${formatUsdCents(previewSavingsCents)}` : ''}
                      </span>
                    </div>
                    <div className="pointer-events-none absolute right-3 top-3 hidden items-center gap-1 rounded-full bg-black/45 px-2.5 py-0.5 text-[0.6875rem] font-semibold text-white/90 backdrop-blur-sm sm:inline-flex">
                      <Coffee className="h-3 w-3" aria-hidden="true" />
                      <span>Carousel Preview</span>
                    </div>
                    <div
                      className="pointer-events-none absolute bottom-11 left-3 right-3 max-w-sm"
                      style={{ color: '#FAF4EC' }}
                    >
                      <div className="font-display text-base font-bold leading-snug drop-shadow-sm sm:text-lg">
                        {bundleName.trim() || 'Kampot Morning Pairing'}
                      </div>
                      {bundleDesc.trim() ? (
                        <p className="mt-0.5 line-clamp-1 text-xs opacity-85">{bundleDesc}</p>
                      ) : null}
                    </div>
                    <span className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-[#F5EBDC] px-3.5 py-1 text-xs font-semibold text-[#3B2314] shadow">
                      <span>Order Combo</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </div>

                  {/* Combo Basics & Full-Width Banner Upload */}
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="combo-name" className="mb-1 block text-xs font-semibold">
                          Combo Name
                        </label>
                        <input
                          id="combo-name"
                          required
                          value={bundleName}
                          onChange={(e) => {
                            setBundleName(e.target.value);
                            if (!editingBundleId) setBundleSlug(slugifyInput(e.target.value));
                          }}
                          placeholder="Kampot Morning Pairing"
                          className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                        />
                      </div>
                      <div>
                        <label htmlFor="combo-slug" className="mb-1 block text-xs font-semibold">
                          URL Slug
                        </label>
                        <input
                          id="combo-slug"
                          required
                          value={bundleSlug}
                          onChange={(e) => setBundleSlug(e.target.value)}
                          placeholder="kampot-morning-pairing"
                          className="min-h-[40px] w-full rounded-xl border px-3 font-mono text-xs"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                        />
                      </div>
                      <div>
                        <label htmlFor="combo-price" className="mb-1 block text-xs font-semibold">
                          Bundle Price (USD)
                        </label>
                        <input
                          id="combo-price"
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={bundleDollars}
                          onChange={(e) => setBundleDollars(e.target.value)}
                          className="min-h-[40px] w-full rounded-xl border px-3 text-sm font-bold tabular-nums"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                        />
                      </div>
                      <div>
                        <label htmlFor="combo-desc" className="mb-1 block text-xs font-semibold">
                          Short Description
                        </label>
                        <input
                          id="combo-desc"
                          value={bundleDesc}
                          onChange={(e) => setBundleDesc(e.target.value)}
                          placeholder="Paired drink & pastry value bundle."
                          className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                        />
                      </div>
                    </div>

                    <ImageUploadField
                      label="Combo Banner Photo"
                      aspectMode="banner"
                      value={bundleImagePath}
                      drinkName={bundleName || 'Combo Banner'}
                      onChange={setBundleImagePath}
                    />
                  </div>

                  {/* Structured Combo Slots Builder */}
                  <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                          Combo Slots &amp; Included Items ({bundleSlots.length})
                        </span>
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          Pick items per slot with search, set defaults/surcharges, and keep presets locked or allow customer customization.
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setBundleSlots((prev) => {
                            const pool = selectableProducts.filter((p) => p.isAvailable !== false);
                            const defaultProd = (pool.length > 0 ? pool : selectableProducts)[0];
                            return [
                              ...prev,
                              {
                                slotCode: `slot_${prev.length + 1}`,
                                slotName: `Slot ${prev.length + 1}`,
                                items: defaultProd
                                  ? [
                                      {
                                        productId: defaultProd.id,
                                        isDefault: true,
                                        surchargeCents: 0,
                                        defaultOptionValueIds: (defaultProd.optionGroups ?? [])
                                          .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
                                          .filter((v): v is string => Boolean(v)),
                                        unlockedOptionGroupIds: []
                                      }
                                    ]
                                  : []
                              }
                            ];
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Slot</span>
                      </Button>
                    </div>

                    <div className="space-y-3">
                      {bundleSlots.map((slot, sIdx) => {
                        const existingIds = new Set(slot.items.map((it) => it.productId));
                        const availableToAdd = selectableProducts.filter((p) => !existingIds.has(p.id));

                        return (
                          <div
                            key={`${slot.slotCode}-${sIdx}`}
                            className="space-y-3 rounded-2xl border p-4"
                            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold"
                                style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
                              >
                                {sIdx + 1}
                              </span>
                              <input
                                value={slot.slotName}
                                onChange={(e) =>
                                  setBundleSlots((prev) =>
                                    prev.map((s, idx) => (idx === sIdx ? { ...s, slotName: e.target.value } : s))
                                  )
                                }
                                placeholder="Slot Name (e.g. Choose Drink)"
                                aria-label={`Slot ${sIdx + 1} name`}
                                className="min-h-[38px] flex-1 rounded-xl border px-3 text-sm font-semibold"
                                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                              />
                              <div className="w-full sm:w-64">
                                <AnimatedSelect
                                  size="sm"
                                  searchable
                                  value=""
                                  placeholder={
                                    availableToAdd.length === 0
                                      ? 'All items added'
                                      : '+ Add item to slot…'
                                  }
                                  disabled={availableToAdd.length === 0}
                                  aria-label={`Add item to ${slot.slotName || `Slot ${sIdx + 1}`}`}
                                  onChange={(prodId) => {
                                    const prod = selectableProducts.find((p) => p.id === prodId);
                                    if (!prod) return;
                                    setBundleSlots((prev) =>
                                      prev.map((s, idx) =>
                                        idx !== sIdx
                                          ? s
                                          : {
                                              ...s,
                                              items: [
                                                ...s.items,
                                                {
                                                  productId: prod.id,
                                                  isDefault: s.items.length === 0,
                                                  surchargeCents: 0,
                                                  defaultOptionValueIds: (prod.optionGroups ?? [])
                                                    .map((g) => g.defaultOptionValueId ?? g.values[0]?.id)
                                                    .filter((v): v is string => Boolean(v)),
                                                  unlockedOptionGroupIds: []
                                                }
                                              ]
                                            }
                                      )
                                    );
                                  }}
                                  options={availableToAdd.map((p) => ({
                                    value: p.id,
                                    label: `${p.name} (${formatUsdCents(p.basePriceCents)})`,
                                    description: p.categoryName
                                  }))}
                                />
                              </div>
                              {bundleSlots.length > 1 ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() =>
                                    setBundleSlots((prev) => prev.filter((_, idx) => idx !== sIdx))
                                  }
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Remove Slot</span>
                                </Button>
                              ) : null}
                            </div>

                            {slot.items.length === 0 ? (
                              <p className="rounded-xl border border-dashed p-3 text-center text-xs" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}>
                                Use “+ Add item to slot…” above to include drinks or pastries here.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {slot.items.map((item) => {
                                  const prodRef = selectableProducts.find((p) => p.id === item.productId);
                                  const optionGroups = prodRef?.optionGroups ?? [];
                                  const itemKey = `${sIdx}:${item.productId}`;
                                  const isExpanded = expandedSlotItemKey === itemKey;
                                  const unlockedCount = item.unlockedOptionGroupIds.length;

                                  return (
                                    <div
                                      key={item.productId}
                                      className="rounded-xl border p-3 space-y-2.5"
                                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                                        <div className="flex min-w-0 items-center gap-2.5">
                                          <DrinkImage
                                            src={prodRef?.imagePath ?? null}
                                            alt={prodRef?.name ?? 'Combo item'}
                                            className="h-10 w-10 shrink-0 rounded-xl"
                                            compact
                                          />
                                          <div className="min-w-0">
                                            <div className="truncate text-sm font-bold">
                                              {prodRef?.name ?? 'Unknown Item'}
                                            </div>
                                            <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                              {prodRef?.categoryName ? `${prodRef.categoryName} · ` : ''}
                                              Base {formatUsdCents(prodRef?.basePriceCents ?? 0)}
                                            </div>
                                          </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setBundleSlots((prev) =>
                                                prev.map((sl, slIdx) =>
                                                  slIdx !== sIdx
                                                    ? sl
                                                    : {
                                                        ...sl,
                                                        items: sl.items.map((it) => ({
                                                          ...it,
                                                          isDefault: it.productId === item.productId
                                                        }))
                                                      }
                                                )
                                              )
                                            }
                                            className="inline-flex min-h-[32px] items-center gap-1 rounded-full border px-2.5 text-xs font-semibold cursor-pointer"
                                            style={{
                                              borderColor: item.isDefault
                                                ? 'var(--accent-primary)'
                                                : 'var(--border-subtle)',
                                              backgroundColor: item.isDefault
                                                ? 'var(--accent-tint)'
                                                : 'var(--bg-canvas)',
                                              color: item.isDefault
                                                ? 'var(--accent-primary)'
                                                : 'var(--text-secondary)'
                                            }}
                                          >
                                            {item.isDefault ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                                            <span>{item.isDefault ? 'Default' : 'Set Default'}</span>
                                          </button>

                                          <label className="inline-flex items-center gap-1 rounded-xl border px-2 py-1 text-xs" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}>
                                            <span style={{ color: 'var(--text-secondary)' }}>+$</span>
                                            <input
                                              type="number"
                                              step="0.01"
                                              min="0"
                                              aria-label={`${prodRef?.name ?? 'Item'} surcharge USD`}
                                              value={
                                                surchargeDrafts[itemKey] ??
                                                (item.surchargeCents / 100).toFixed(2)
                                              }
                                              onChange={(e) => {
                                                const raw = e.target.value;
                                                setSurchargeDrafts((prev) => ({
                                                  ...prev,
                                                  [itemKey]: raw
                                                }));
                                                const parsed = Number.parseFloat(raw);
                                                const cents = Number.isFinite(parsed)
                                                  ? Math.max(0, Math.round(parsed * 100))
                                                  : 0;
                                                setBundleSlots((prev) =>
                                                  prev.map((sl, slIdx) =>
                                                    slIdx !== sIdx
                                                      ? sl
                                                      : {
                                                          ...sl,
                                                          items: sl.items.map((it) =>
                                                            it.productId === item.productId
                                                              ? { ...it, surchargeCents: cents }
                                                              : it
                                                          )
                                                        }
                                                  )
                                                );
                                              }}
                                              onBlur={() => {
                                                setSurchargeDrafts((prev) => {
                                                  if (!(itemKey in prev)) return prev;
                                                  const next = { ...prev };
                                                  delete next[itemKey];
                                                  return next;
                                                });
                                              }}
                                              className="w-14 bg-transparent text-right font-semibold tabular-nums focus:outline-none"
                                            />
                                          </label>

                                          {optionGroups.length > 0 ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setExpandedSlotItemKey(isExpanded ? null : itemKey)
                                              }
                                              className="inline-flex min-h-[32px] items-center gap-1 rounded-full border px-2.5 text-xs font-semibold cursor-pointer"
                                              style={{
                                                borderColor:
                                                  unlockedCount > 0 ? 'var(--accent-primary)' : 'var(--border-subtle)',
                                                backgroundColor:
                                                  unlockedCount > 0 ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                                                color:
                                                  unlockedCount > 0 ? 'var(--accent-primary)' : 'var(--text-secondary)'
                                              }}
                                            >
                                              {unlockedCount > 0 ? (
                                                <Unlock className="h-3 w-3" aria-hidden="true" />
                                              ) : (
                                                <Lock className="h-3 w-3" aria-hidden="true" />
                                              )}
                                              <span>
                                                {unlockedCount > 0
                                                  ? `${unlockedCount}/${optionGroups.length} Unlocked`
                                                  : 'All Locked'}
                                              </span>
                                              <ChevronDown
                                                className={`h-3 w-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                                                aria-hidden="true"
                                              />
                                            </button>
                                          ) : null}

                                          <button
                                            type="button"
                                            aria-label={`Remove ${prodRef?.name ?? 'item'} from slot`}
                                            onClick={() =>
                                              setBundleSlots((prev) =>
                                                prev.map((sl, slIdx) => {
                                                  if (slIdx !== sIdx) return sl;
                                                  const nextItems = sl.items.filter(
                                                    (i) => i.productId !== item.productId
                                                  );
                                                  if (nextItems[0] && !nextItems.some((i) => i.isDefault)) {
                                                    nextItems[0] = { ...nextItems[0], isDefault: true };
                                                  }
                                                  return { ...sl, items: nextItems };
                                                })
                                              )
                                            }
                                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border cursor-pointer"
                                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--signal-danger)' }}
                                          >
                                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                          </button>
                                        </div>
                                      </div>

                                      {/* Expandable Barista Preset & Lock Controls */}
                                      {isExpanded && optionGroups.length > 0 ? (
                                        <div
                                          className="space-y-1.5 border-t pt-2.5"
                                          style={{ borderColor: 'var(--border-subtle)' }}
                                        >
                                          {optionGroups.map((grp) => {
                                            const isUnlocked = item.unlockedOptionGroupIds.includes(grp.id);
                                            const currentDefaultId =
                                              item.defaultOptionValueIds.find((vid) =>
                                                grp.values.some((v) => v.id === vid)
                                              ) ??
                                              grp.defaultOptionValueId ??
                                              grp.values[0]?.id ??
                                              '';
                                            return (
                                              <div
                                                key={grp.id}
                                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs"
                                                style={{ backgroundColor: 'var(--bg-subtle)' }}
                                              >
                                                <span className="font-semibold">{grp.name}</span>
                                                <div className="flex items-center gap-2">
                                                  <div className="min-w-[140px]">
                                                    <AnimatedSelect
                                                      size="sm"
                                                      aria-label={`${prodRef?.name ?? 'Item'} ${grp.name} preset`}
                                                      value={currentDefaultId}
                                                      onChange={(chosenId) => {
                                                        setBundleSlots((prev) =>
                                                          prev.map((sl, slIdx) =>
                                                            slIdx !== sIdx
                                                              ? sl
                                                              : {
                                                                  ...sl,
                                                                  items: sl.items.map((it) => {
                                                                    if (it.productId !== item.productId) return it;
                                                                    const grpValIds = new Set(grp.values.map((v) => v.id));
                                                                    const cleaned = it.defaultOptionValueIds.filter(
                                                                      (id) => !grpValIds.has(id)
                                                                    );
                                                                    return {
                                                                      ...it,
                                                                      defaultOptionValueIds: chosenId
                                                                        ? [...cleaned, chosenId]
                                                                        : cleaned
                                                                    };
                                                                  })
                                                                }
                                                          )
                                                        );
                                                      }}
                                                      options={grp.values.map((val) => ({
                                                        value: val.id,
                                                        label: val.label
                                                      }))}
                                                    />
                                                  </div>
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      setBundleSlots((prev) =>
                                                        prev.map((sl, slIdx) =>
                                                          slIdx !== sIdx
                                                            ? sl
                                                            : {
                                                                ...sl,
                                                                items: sl.items.map((it) => {
                                                                  if (it.productId !== item.productId) return it;
                                                                  const nextUnlocked = isUnlocked
                                                                    ? it.unlockedOptionGroupIds.filter((id) => id !== grp.id)
                                                                    : [...it.unlockedOptionGroupIds, grp.id];
                                                                  return { ...it, unlockedOptionGroupIds: nextUnlocked };
                                                                })
                                                              }
                                                        )
                                                      )
                                                    }
                                                    className="inline-flex min-h-[28px] items-center gap-1 rounded-full border px-2.5 text-[0.6875rem] font-semibold cursor-pointer"
                                                    style={{
                                                      borderColor: isUnlocked
                                                        ? 'var(--accent-primary)'
                                                        : 'var(--border-subtle)',
                                                      backgroundColor: isUnlocked
                                                        ? 'var(--accent-tint)'
                                                        : 'var(--bg-surface)',
                                                      color: isUnlocked
                                                        ? 'var(--accent-primary)'
                                                        : 'var(--text-secondary)'
                                                    }}
                                                  >
                                                    {isUnlocked ? (
                                                      <>
                                                        <Unlock className="h-3 w-3" aria-hidden="true" />
                                                        <span>Unlocked</span>
                                                      </>
                                                    ) : (
                                                      <>
                                                        <Lock className="h-3 w-3" aria-hidden="true" />
                                                        <span>Locked</span>
                                                      </>
                                                    )}
                                                  </button>
                                                </div>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      ) : null}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                    <Checkbox
                      checked={bundleActive}
                      onChange={setBundleActive}
                      label="Published & active on storefront"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                          setBundleModalOpen(false);
                          initNewBundleForm();
                        }}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" loading={saveBundleMutation.isPending}>
                        {editingBundleId ? 'Save Combo Changes' : 'Publish Combo'}
                      </Button>
                    </div>
                  </div>
                </form>
              );
            })()}
          </ModalDialog>
        </section>
      ) : null}
    </div>
  );
}

/** Inline Scheduled Prices & Promo Codes panel for Menu & Pricing › Pricing & Promos sub-tab. */
export function CommercePricingAndPromosPanel({
  products,
  categories = [],
  locations
}: {
  products: StaffCommerceProductRef[];
  categories?: DiscountCategoryRef[];
  locations: PickupLocationDto[];
}) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canManagePromos =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'merchant.settings.write', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);

  const pricingQuery = useQuery({
    queryKey: ['staff-pricing'],
    queryFn: () => api.staffPricing.get(),
    enabled: canManagePromos
  });

  const [pricingError, setPricingError] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [promoDiscountDollars, setPromoDiscountDollars] = useState('1.00');
  const [promoReason, setPromoReason] = useState('Loyalty discount');
  const [promoExpiryHours, setPromoExpiryHours] = useState('48');

  const [schedProductId, setSchedProductId] = useState('');
  const [schedBranchId, setSchedBranchId] = useState('');
  const [schedLabel, setSchedLabel] = useState('');
  const [schedDollars, setSchedDollars] = useState('3.50');
  const [schedStartsAt, setSchedStartsAt] = useState(() => defaultWindowIso(-1));
  const [schedEndsAt, setSchedEndsAt] = useState(() => defaultWindowIso(24));

  const approvePromoMutation = useMutation({
    mutationFn: async () => {
      const discountCents = Math.round(Number.parseFloat(promoDiscountDollars || '0') * 100);
      const expiresInHours = Math.max(1, Number.parseInt(promoExpiryHours || '24', 10) || 24);
      if (!Number.isInteger(discountCents) || discountCents <= 0) {
        throw new Error('Enter a discount amount greater than $0.00.');
      }
      return api.staffPricing.approveAdjustment({
        code: promoCode.trim().toUpperCase(),
        discountCents,
        reason: promoReason.trim(),
        expiresInHours
      });
    },
    onSuccess: () => {
      showToast('Promo adjustment code created');
      setPromoCode('');
      setPricingError(null);
      void qc.invalidateQueries({ queryKey: ['staff-pricing'] });
    },
    onError: (err) => {
      setPricingError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to create promo code.');
    }
  });

  const createSchedMutation = useMutation({
    mutationFn: async () => {
      const targetProd = schedProductId || products[0]?.id;
      if (!targetProd) throw new Error('Select a drink first.');
      const priceCents = Math.round(Number.parseFloat(schedDollars || '0') * 100);
      if (!Number.isInteger(priceCents) || priceCents < 0) {
        throw new Error('Enter a valid scheduled price.');
      }
      return api.staffPricing.createScheduledPrice({
        productId: targetProd,
        branchId: schedBranchId || null,
        priceCents,
        label: schedLabel.trim(),
        startsAt: new Date(schedStartsAt).toISOString(),
        endsAt: new Date(schedEndsAt).toISOString(),
        isActive: true
      });
    },
    onSuccess: () => {
      showToast('Scheduled price saved');
      setSchedLabel('');
      setPricingError(null);
      void qc.invalidateQueries({ queryKey: ['staff-pricing'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
    },
    onError: (err) => {
      setPricingError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save scheduled price.');
    }
  });

  const deleteSchedMutation = useMutation({
    mutationFn: (id: string) => api.staffPricing.deleteScheduledPrice(id),
    onSuccess: () => {
      showToast('Scheduled price removed');
      void qc.invalidateQueries({ queryKey: ['staff-pricing'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    }
  });

  if (!canManagePromos) return null;

  return (
    <div className="space-y-6">
      <StaffDiscountManagerPanel
        products={products}
        categories={categories}
        locations={locations}
      />
      {pricingError ? <ErrorBanner message={pricingError} /> : null}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Promo / Adjustment Codes */}
        <section className="surface-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center gap-2">
            <Tag className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <div>
              <h2 className="text-[1.0625rem] font-bold">Promo &amp; Adjustment Codes</h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Issue single-use checkout adjustment codes.
              </p>
            </div>
          </div>

          <form
            className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              setPricingError(null);
              approvePromoMutation.mutate();
            }}
          >
            <div>
              <label htmlFor="promo-code-input" className="mb-1 block text-xs font-medium">
                Promo Code (A-Z, 0-9, -, _)
              </label>
              <input
                id="promo-code-input"
                required
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="KAMPOT100"
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm uppercase"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label htmlFor="promo-discount-input" className="mb-1 block text-xs font-medium">
                Discount (USD)
              </label>
              <input
                id="promo-discount-input"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={promoDiscountDollars}
                onChange={(e) => setPromoDiscountDollars(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label htmlFor="promo-reason-input" className="mb-1 block text-xs font-medium">
                Approval Reason
              </label>
              <input
                id="promo-reason-input"
                required
                value={promoReason}
                onChange={(e) => setPromoReason(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label htmlFor="promo-hours-input" className="mb-1 block text-xs font-medium">
                Valid Hours
              </label>
              <input
                id="promo-hours-input"
                type="number"
                min="1"
                max="720"
                value={promoExpiryHours}
                onChange={(e) => setPromoExpiryHours(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" loading={approvePromoMutation.isPending}>
                Issue Promo Code
              </Button>
            </div>
          </form>

          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {(pricingQuery.data?.approvals ?? []).map((app) => (
              <div
                key={app.id}
                className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div>
                  <span className="font-mono font-bold">{app.code}</span> ·{' '}
                  <span>-{formatUsdCents(app.discountCents)}</span>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {app.reason}
                  </p>
                </div>
                <span className="text-xs font-semibold">
                  {app.consumedOrderId ? 'Redeemed' : 'Active'}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Scheduled Prices */}
        <section className="surface-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <div>
              <h2 className="text-[1.0625rem] font-bold">
                Scheduled Happy-Hour &amp; Branch Prices ({pricingQuery.data?.scheduledPrices.length ?? 0})
              </h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Time-boxed pricing overrides globally or per branch.
              </p>
            </div>
          </div>

          <form
            className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              setPricingError(null);
              createSchedMutation.mutate();
            }}
          >
            <div>
              <label className="mb-1 block text-xs font-medium">Product</label>
              <AnimatedSelect
                size="sm"
                searchable
                aria-label="Scheduled price product"
                value={schedProductId || products[0]?.id || ''}
                onChange={setSchedProductId}
                options={products.map((p) => ({ value: p.id, label: p.name }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Branch Scope</label>
              <AnimatedSelect
                size="sm"
                searchable
                aria-label="Scheduled price branch scope"
                value={schedBranchId}
                onChange={setSchedBranchId}
                options={[
                  { value: '', label: 'All Branches' },
                  ...locations.map((loc) => ({ value: loc.id, label: loc.name }))
                ]}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Promo Label</label>
              <input
                required
                value={schedLabel}
                onChange={(e) => setSchedLabel(e.target.value)}
                placeholder="Morning Happy Hour"
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Scheduled Price (USD)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={schedDollars}
                onChange={(e) => setSchedDollars(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Starts At</label>
              <CustomDateTimePicker
                aria-label="Starts At"
                value={schedStartsAt}
                onChange={setSchedStartsAt}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Ends At</label>
              <CustomDateTimePicker
                aria-label="Ends At"
                value={schedEndsAt}
                onChange={setSchedEndsAt}
              />
            </div>
            <div className="flex justify-end sm:col-span-2">
              <Button type="submit" loading={createSchedMutation.isPending}>
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                <span>Schedule Price</span>
              </Button>
            </div>
          </form>

          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {(pricingQuery.data?.scheduledPrices ?? []).map((sp) => (
              <div
                key={sp.id}
                className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div>
                  <span className="font-semibold">{sp.label}</span> ·{' '}
                  <span>{formatUsdCents(sp.priceCents)}</span>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {sp.branchId ? 'Branch override' : 'All branches'} · Active
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => deleteSchedMutation.mutate(sp.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

/** Inline Digital Asset & Media Library panel for Menu & Pricing › Import & Media sub-tab. */
export function CommerceMediaLibraryPanel() {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canManageCatalog =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey);

  const mediaQuery = useQuery({
    queryKey: ['staff-media'],
    queryFn: () => api.staffMedia.list(),
    enabled: canManageCatalog
  });
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [folderFilter, setFolderFilter] = useState<'all' | MediaFolder>('all');
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaAlt, setMediaAlt] = useState('');
  const [mediaFolder, setMediaFolder] = useState<MediaFolder>('drinks');
  const [mediaImagePath, setMediaImagePath] = useState<string | null>(null);
  const [replacingAsset, setReplacingAsset] = useState<MediaAssetDto | null>(null);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const saveMediaMutation = useMutation({
    mutationFn: async () => {
      if (!mediaImagePath) throw new Error('Upload or select an image first.');
      if (replacingAsset) {
        return api.staffMedia.replace(replacingAsset.id, {
          imagePath: mediaImagePath,
          altText: mediaAlt.trim() || replacingAsset.altText
        });
      }
      return api.staffMedia.upload({
        folder: mediaFolder,
        title: mediaTitle.trim(),
        altText: mediaAlt.trim(),
        imagePath: mediaImagePath
      });
    },
    onSuccess: () => {
      showToast(replacingAsset ? 'Media asset replaced cleanly' : 'Media uploaded to library');
      setMediaTitle('');
      setMediaAlt('');
      setMediaImagePath(null);
      setReplacingAsset(null);
      setMediaModalOpen(false);
      setMediaError(null);
      void qc.invalidateQueries({ queryKey: ['staff-media'] });
    },
    onError: (err) => {
      setMediaError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save media.');
    }
  });

  const deleteMediaMutation = useMutation({
    mutationFn: (assetId: string) => api.staffMedia.remove(assetId),
    onSuccess: () => {
      showToast('Media asset removed');
      void qc.invalidateQueries({ queryKey: ['staff-media'] });
    },
    onError: (err) => {
      setMediaError(err instanceof ApiClientError ? err.message : 'Unable to remove asset.');
    }
  });

  if (!canManageCatalog) return null;

  const assets = mediaQuery.data?.assets ?? [];
  const filteredAssets =
    folderFilter === 'all' ? assets : assets.filter((a) => a.folder === folderFilter);

  return (
    <section className="surface-card space-y-5 rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ImageIcon className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <div>
            <h2 className="text-[1.0625rem] font-bold">Visual Media Library ({assets.length})</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Centralized WebP imagery for drinks, foods, ingredients, and storefront banners.
            </p>
          </div>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setReplacingAsset(null);
            setMediaTitle('');
            setMediaAlt('');
            setMediaImagePath(null);
            setMediaError(null);
            setMediaModalOpen(true);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Upload Image</span>
        </Button>
      </div>

      <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'all', label: 'All Assets' },
            { id: 'drinks', label: 'Drinks' },
            { id: 'foods', label: 'Foods' },
            { id: 'ingredients', label: 'Ingredients' },
            { id: 'banners', label: 'Banners' },
            { id: 'logos', label: 'Logos' },
            { id: 'gallery', label: 'Gallery' }
          ] as const
        ).map((f) => {
          const active = folderFilter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFolderFilter(f.id)}
              className="min-h-[34px] shrink-0 rounded-full border px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
              }}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {mediaError ? <ErrorBanner message={mediaError} /> : null}

      {filteredAssets.length === 0 ? (
        <EmptyState
          title="No images in this folder"
          message="Upload optimized images to reuse across drinks, ingredients, or banners."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredAssets.map((asset) => (
            <div
              key={asset.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div className="flex items-center gap-3">
                <img
                  src={asset.variants.thumb ?? asset.originalUrl}
                  alt={asset.altText}
                  className="h-16 w-16 shrink-0 rounded-xl border object-cover"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{asset.title}</p>
                  <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {asset.folder} · {asset.referenceCount ?? 0} references
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-1.5 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(asset.originalUrl).catch(() => {});
                    showToast('Copied image URL');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy URL</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setReplacingAsset(asset);
                    setMediaAlt(asset.altText);
                    setMediaImagePath(null);
                    setMediaModalOpen(true);
                  }}
                >
                  Replace
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => deleteMediaMutation.mutate(asset.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ModalDialog
        open={mediaModalOpen}
        onOpenChange={setMediaModalOpen}
        title={replacingAsset ? `Replace Asset · ${replacingAsset.title}` : 'Upload Media Asset'}
        description="Images are automatically resized and converted to fast WebP."
        maxWidthClass="max-w-lg"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setMediaError(null);
            saveMediaMutation.mutate();
          }}
        >
          {mediaError ? <ErrorBanner message={mediaError} /> : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-semibold">
              <span>Asset Title</span>
              <input
                required={!replacingAsset}
                disabled={Boolean(replacingAsset)}
                value={replacingAsset ? replacingAsset.title : mediaTitle}
                onChange={(e) => setMediaTitle(e.target.value)}
                placeholder="Kampot Iced Latte Hero"
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              />
            </label>
            <div className="space-y-1">
              <span className="block text-xs font-semibold">Folder</span>
              <AnimatedSelect
                size="sm"
                aria-label="Media folder"
                value={mediaFolder}
                disabled={Boolean(replacingAsset)}
                onChange={(v) => setMediaFolder(v as MediaFolder)}
                options={[
                  { value: 'drinks', label: 'Drinks' },
                  { value: 'foods', label: 'Foods' },
                  { value: 'ingredients', label: 'Ingredients' },
                  { value: 'banners', label: 'Banners' },
                  { value: 'logos', label: 'Logos' },
                  { value: 'gallery', label: 'Gallery' }
                ]}
              />
            </div>
          </div>

          <label className="block space-y-1 text-xs font-semibold">
            <span>Alt Text</span>
            <input
              required
              value={mediaAlt}
              onChange={(e) => setMediaAlt(e.target.value)}
              placeholder="Fresh espresso over ice in Kampot"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </label>

          <ImageUploadField
            value={mediaImagePath ?? ''}
            drinkName={mediaTitle || 'Media Asset'}
            onChange={(next) => setMediaImagePath(next || null)}
          />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setMediaModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saveMediaMutation.isPending}>
              {replacingAsset ? 'Replace Asset' : 'Upload to Library'}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </section>
  );
}
