import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  Image as ImageIcon,
  Layers,
  Plus,
  Sparkles,
  Tag,
  Trash2
} from 'lucide-react';
import { useState } from 'react';
import {
  formatUsdCents,
  hasPermission,
  type CmsPublishStatus,
  type MediaAssetDto,
  type MediaFolder,
  type PickupLocationDto,
  type ProductBundleDto,
  type StorefrontCollectionDto
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { ImageUploadField } from './ImageUploadField.js';
import { useStaffAuth } from './StaffAuthContext.js';

export interface StaffCommerceProductRef {
  id: string;
  slug: string;
  name: string;
  basePriceCents: number;
  isAvailable?: boolean;
  isArchived?: boolean;
  categoryName?: string;
}

interface BundleSlotItemDraft {
  productId: string;
  isDefault: boolean;
  surchargeCents: number;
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
    return [
      {
        slotCode: 'drink_slot',
        slotName: 'Choose Drink',
        items: firstProd ? [{ productId: firstProd.id, isDefault: true, surchargeCents: 0 }] : []
      },
      ...(secondProd && secondProd.id !== firstProd?.id
        ? [
            {
              slotCode: 'pairing_slot',
              slotName: 'Choose Pairing',
              items: [{ productId: secondProd.id, isDefault: true, surchargeCents: 0 }]
            }
          ]
        : [])
    ];
  });
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [bundleProdFilter, setBundleProdFilter] = useState('');

  const filteredBundleProducts = bundleProdFilter.trim()
    ? selectableProducts.filter((p) =>
        `${p.name} ${p.categoryName ?? ''}`.toLowerCase().includes(bundleProdFilter.trim().toLowerCase())
      )
    : selectableProducts;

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
    setBundleProdFilter('');
    const pool = selectableProducts.filter((p) => p.isAvailable !== false);
    const activePool = pool.length > 0 ? pool : selectableProducts;
    const firstProd = activePool[0];
    const secondProd = activePool[1] ?? activePool[0];
    setBundleSlots([
      {
        slotCode: 'drink_slot',
        slotName: 'Choose Drink',
        items: firstProd ? [{ productId: firstProd.id, isDefault: true, surchargeCents: 0 }] : []
      },
      ...(secondProd && secondProd.id !== firstProd?.id
        ? [
            {
              slotCode: 'pairing_slot',
              slotName: 'Choose Pairing',
              items: [{ productId: secondProd.id, isDefault: true, surchargeCents: 0 }]
            }
          ]
        : [])
    ]);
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
    setBundleSlots(
      b.slots.map((s) => ({
        slotCode: s.slotCode,
        slotName: s.slotName,
        items: s.items.map((it) => ({
          productId: it.productId,
          isDefault: it.isDefault,
          surchargeCents: it.surchargeCents
        }))
      }))
    );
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
            allowModifiers: true,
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
      initNewBundleForm();
      void qc.invalidateQueries({ queryKey: ['staff-bundles'] });
      void qc.invalidateQueries({ queryKey: ['bundles'] });
    },
    onError: (err) => {
      setBundleError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save bundle.');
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

  // -------------------- Featured Collections --------------------
  const collectionsQuery = useQuery({
    queryKey: ['staff-storefront-collections'],
    queryFn: () => api.staffStorefront.listCollections(),
    enabled: canManagePromos
  });
  const [cmsError, setCmsError] = useState<string | null>(null);
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [colSlug, setColSlug] = useState('');
  const [colTitle, setColTitle] = useState('');
  const [colSubtitle, setColSubtitle] = useState('');
  const [colHeroImagePath, setColHeroImagePath] = useState('');
  const [colStatus, setColStatus] = useState<CmsPublishStatus>('published');
  const [colProductIds, setColProductIds] = useState<string[]>([]);
  const [colProdFilter, setColProdFilter] = useState('');

  const filteredCollectionProducts = colProdFilter.trim()
    ? selectableProducts.filter((p) =>
        `${p.name} ${p.categoryName ?? ''}`.toLowerCase().includes(colProdFilter.trim().toLowerCase())
      )
    : selectableProducts;

  function resetCollectionForm() {
    setEditingColId(null);
    setColSlug('');
    setColTitle('');
    setColSubtitle('');
    setColHeroImagePath('');
    setColStatus('published');
    setColProductIds([]);
    setCmsError(null);
  }

  function loadCollectionForEdit(col: StorefrontCollectionDto) {
    setEditingColId(col.id);
    setColSlug(col.slug);
    setColTitle(col.title);
    setColSubtitle(col.subtitle ?? '');
    setColHeroImagePath(col.heroImagePath ?? '');
    setColStatus(col.status);
    setColProductIds(col.productIds);
    setCmsError(null);
  }

  const saveCollectionMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        slug: colSlug.trim() || slugifyInput(colTitle) || `collection-${Date.now()}`,
        title: colTitle.trim(),
        subtitle: colSubtitle.trim() || null,
        heroImagePath: colHeroImagePath.trim() || null,
        status: colStatus,
        productIds: colProductIds
      };
      return editingColId
        ? api.staffStorefront.updateCollection(editingColId, payload)
        : api.staffStorefront.createCollection(payload);
    },
    onSuccess: () => {
      showToast(editingColId ? 'Collection updated' : 'Collection published');
      resetCollectionForm();
      void qc.invalidateQueries({ queryKey: ['staff-storefront-collections'] });
      void qc.invalidateQueries({ queryKey: ['storefront'] });
    },
    onError: (err) => {
      setCmsError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save collection.');
    }
  });

  if (!canManageCatalog && !canManagePromos) return null;

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {/* Featured Collection Banners */}
      {canManagePromos ? (
        <section className="surface-card space-y-4 rounded-3xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <h2 className="text-[1.0625rem] font-bold">Featured Collection Banners</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Curated drink &amp; pastry banner cards displayed on the storefront.
                </p>
              </div>
            </div>
            {editingColId ? (
              <Button size="sm" variant="secondary" onClick={resetCollectionForm}>
                New Collection
              </Button>
            ) : null}
          </div>

          {cmsError ? <ErrorBanner message={cmsError} /> : null}

          <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
            {(collectionsQuery.data?.collections ?? []).map((col) => (
              <div
                key={col.id}
                className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                <div className="min-w-0">
                  <span className="font-semibold">{col.title}</span>{' '}
                  <span className="text-xs opacity-70">
                    ({col.productIds.length} items · {col.status})
                  </span>
                </div>
                <Button variant="secondary" size="sm" onClick={() => loadCollectionForEdit(col)}>
                  Edit
                </Button>
              </div>
            ))}
          </div>

          <form
            className="space-y-3 rounded-2xl border p-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              setCmsError(null);
              saveCollectionMutation.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium">Collection Title</label>
                <input
                  required
                  value={colTitle}
                  onChange={(e) => {
                    setColTitle(e.target.value);
                    if (!editingColId) setColSlug(slugifyInput(e.target.value));
                  }}
                  placeholder="Barista Picks"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Slug</label>
                <input
                  required
                  value={colSlug}
                  onChange={(e) => setColSlug(e.target.value)}
                  placeholder="barista-picks"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Subtitle</label>
                <input
                  value={colSubtitle}
                  onChange={(e) => setColSubtitle(e.target.value)}
                  placeholder="Signature drinks roasted in Kampot"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Publish Status</label>
                <AnimatedSelect
                  size="sm"
                  aria-label="Collection publish status"
                  value={colStatus}
                  onChange={(v) => setColStatus(v as CmsPublishStatus)}
                  options={[
                    { value: 'published', label: 'Published' },
                    { value: 'draft', label: 'Draft' }
                  ]}
                />
              </div>
            </div>

            <ImageUploadField
              value={colHeroImagePath}
              drinkName={colTitle || 'Collection Banner'}
              onChange={setColHeroImagePath}
            />

            <div className="space-y-2">
              <input
                type="search"
                value={colProdFilter}
                onChange={(e) => setColProdFilter(e.target.value)}
                placeholder="Filter menu items…"
                className="w-full rounded-lg border px-2.5 py-1.5 text-xs sm:max-w-xs"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {filteredCollectionProducts.map((prod) => {
                  const selected = colProductIds.includes(prod.id);
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() =>
                        setColProductIds((prev) =>
                          selected ? prev.filter((id) => id !== prod.id) : [...prev, prod.id]
                        )
                      }
                      className="rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer"
                      style={{
                        borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-surface)',
                        color: selected ? 'var(--accent-primary)' : 'var(--text-primary)'
                      }}
                    >
                      {prod.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" loading={saveCollectionMutation.isPending}>
                {editingColId ? 'Save Collection' : 'Publish Collection'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {/* Combo Deal Banners */}
      {canManageCatalog ? (
        <section className="surface-card space-y-4 rounded-3xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
              <div>
                <h2 className="text-[1.0625rem] font-bold">Combo Deal Banners</h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Configurable drink + pairing combo banners across branches.
                </p>
              </div>
            </div>
            {editingBundleId ? (
              <Button size="sm" variant="secondary" onClick={initNewBundleForm}>
                New Combo
              </Button>
            ) : null}
          </div>

          {bundleError ? <ErrorBanner message={bundleError} /> : null}

          <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
            {(bundlesQuery.data?.bundles ?? []).length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                No combos published yet. Create one below.
              </p>
            ) : (
              (bundlesQuery.data?.bundles ?? []).map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {b.name} · {formatUsdCents(b.bundlePriceCents)}
                    </p>
                    <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {b.slots.map((s) => `${s.slotName} (${s.items.length})`).join(' + ')} ·{' '}
                      {b.isActive ? 'Active' : 'Hidden'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button variant="secondary" size="sm" onClick={() => loadBundleForEdit(b)}>
                      Edit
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
              ))
            )}
          </div>

          <form
            className="space-y-4 rounded-2xl border p-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              setBundleError(null);
              saveBundleMutation.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="combo-name" className="mb-1 block text-xs font-medium">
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
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
              <div>
                <label htmlFor="combo-slug" className="mb-1 block text-xs font-medium">
                  Combo Slug
                </label>
                <input
                  id="combo-slug"
                  required
                  value={bundleSlug}
                  onChange={(e) => setBundleSlug(e.target.value)}
                  placeholder="kampot-morning-pairing"
                  className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
              <div>
                <label htmlFor="combo-price" className="mb-1 block text-xs font-medium">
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
                  className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
              <div>
                <label htmlFor="combo-desc" className="mb-1 block text-xs font-medium">
                  Short Description
                </label>
                <input
                  id="combo-desc"
                  value={bundleDesc}
                  onChange={(e) => setBundleDesc(e.target.value)}
                  placeholder="Paired drink & pastry value bundle."
                  className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
            </div>

            <ImageUploadField
              value={bundleImagePath}
              drinkName={bundleName || 'Combo Banner'}
              onChange={setBundleImagePath}
            />

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide">Combo Slots</span>
                <div className="flex items-center gap-3">
                  <input
                    type="search"
                    value={bundleProdFilter}
                    onChange={(e) => setBundleProdFilter(e.target.value)}
                    placeholder="Filter drinks & pastries…"
                    className="rounded-lg border px-2.5 py-1 text-xs"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  />
                  <button
                    type="button"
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
                              ? [{ productId: defaultProd.id, isDefault: true, surchargeCents: 0 }]
                              : []
                          }
                        ];
                      })
                    }
                    className="text-xs font-semibold underline cursor-pointer"
                  >
                    + Add Slot
                  </button>
                </div>
              </div>
              {bundleSlots.map((slot, sIdx) => (
                <div
                  key={`${slot.slotCode}-${sIdx}`}
                  className="space-y-2 rounded-xl border p-3"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                >
                  <div className="flex items-center gap-2">
                    <input
                      value={slot.slotName}
                      onChange={(e) =>
                        setBundleSlots((prev) =>
                          prev.map((s, idx) => (idx === sIdx ? { ...s, slotName: e.target.value } : s))
                        )
                      }
                      placeholder="Slot Name (e.g. Choose Drink)"
                      className="flex-1 rounded-lg border px-2.5 py-1.5 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                    />
                    {bundleSlots.length > 1 ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          setBundleSlots((prev) => prev.filter((_, idx) => idx !== sIdx))
                        }
                      >
                        Remove Slot
                      </Button>
                    ) : null}
                  </div>
                  <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto pr-1">
                    {filteredBundleProducts.map((prod) => {
                      const picked = slot.items.some((it) => it.productId === prod.id);
                      return (
                        <button
                          key={prod.id}
                          type="button"
                          onClick={() =>
                            setBundleSlots((prev) =>
                              prev.map((s, idx) => {
                                if (idx !== sIdx) return s;
                                if (picked) {
                                  const nextItems = s.items.filter((i) => i.productId !== prod.id);
                                  if (nextItems[0]) nextItems[0].isDefault = true;
                                  return { ...s, items: nextItems };
                                }
                                return {
                                  ...s,
                                  items: [
                                    ...s.items,
                                    { productId: prod.id, isDefault: s.items.length === 0, surchargeCents: 0 }
                                  ]
                                };
                              })
                            )
                          }
                          className="rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer"
                          style={{
                            borderColor: picked ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            backgroundColor: picked ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                            color: picked ? 'var(--accent-primary)' : 'var(--text-primary)'
                          }}
                        >
                          {prod.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <Checkbox
                checked={bundleActive}
                onChange={setBundleActive}
                label="Published & active on storefront"
              />
              <Button type="submit" loading={saveBundleMutation.isPending}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{editingBundleId ? 'Save Combo Changes' : 'Publish Combo'}</span>
              </Button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}

/** Inline Scheduled Prices & Promo Codes panel for Menu & Pricing › Pricing & Promos sub-tab. */
export function CommercePricingAndPromosPanel({
  products,
  locations
}: {
  products: StaffCommerceProductRef[];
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
    <div className="space-y-4">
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
              <input
                type="datetime-local"
                required
                value={schedStartsAt}
                onChange={(e) => setSchedStartsAt(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Ends At</label>
              <input
                type="datetime-local"
                required
                value={schedEndsAt}
                onChange={(e) => setSchedEndsAt(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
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

  return (
    <section className="surface-card space-y-4 rounded-3xl p-5">
      <div className="flex items-center gap-2">
        <ImageIcon className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
        <div>
          <h2 className="text-[1.0625rem] font-bold">Digital Asset &amp; Media Library</h2>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Upload optimized WebP images or replace existing storefront assets safely.
          </p>
        </div>
      </div>

      {mediaError ? <ErrorBanner message={mediaError} /> : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <form
          className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2 xl:col-span-6"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
          onSubmit={(e) => {
            e.preventDefault();
            setMediaError(null);
            saveMediaMutation.mutate();
          }}
        >
          <div>
            <label className="mb-1 block text-xs font-medium">Asset Title</label>
            <input
              required={!replacingAsset}
              disabled={Boolean(replacingAsset)}
              value={replacingAsset ? replacingAsset.title : mediaTitle}
              onChange={(e) => setMediaTitle(e.target.value)}
              placeholder="Kampot Iced Latte Hero"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Folder</label>
            <AnimatedSelect
              size="sm"
              aria-label="Media folder"
              value={mediaFolder}
              disabled={Boolean(replacingAsset)}
              onChange={(v) => setMediaFolder(v as MediaFolder)}
              options={[
                { value: 'drinks', label: 'Drinks' },
                { value: 'foods', label: 'Foods' },
                { value: 'banners', label: 'Banners' },
                { value: 'logos', label: 'Logos' },
                { value: 'gallery', label: 'Gallery' }
              ]}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium">Alt Text</label>
            <input
              required
              value={mediaAlt}
              onChange={(e) => setMediaAlt(e.target.value)}
              placeholder="Fresh espresso over ice in Kampot"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>
          <div className="sm:col-span-2">
            <ImageUploadField
              value={mediaImagePath ?? ''}
              drinkName={mediaTitle || 'Media Asset'}
              onChange={(next) => setMediaImagePath(next || null)}
            />
          </div>
          <div className="flex items-center justify-between gap-2 sm:col-span-2">
            {replacingAsset ? (
              <button
                type="button"
                onClick={() => setReplacingAsset(null)}
                className="text-xs font-semibold underline cursor-pointer"
              >
                Cancel replacement
              </button>
            ) : (
              <span />
            )}
            <Button type="submit" loading={saveMediaMutation.isPending}>
              {replacingAsset ? 'Replace Asset' : 'Upload to Library'}
            </Button>
          </div>
        </form>

        <div className="max-h-96 space-y-2 overflow-y-auto pr-1 xl:col-span-6">
          {(mediaQuery.data?.assets ?? []).map((asset) => (
            <div
              key={asset.id}
              className="flex items-center justify-between gap-3 rounded-2xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={asset.variants.thumb ?? asset.originalUrl}
                  alt={asset.altText}
                  className="h-12 w-12 rounded-lg object-cover"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{asset.title}</p>
                  <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {asset.folder} · {asset.referenceCount ?? 0} references
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setReplacingAsset(asset);
                    setMediaAlt(asset.altText);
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
      </div>
    </section>
  );
}
