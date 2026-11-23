import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Plus,
  Tag,
  Trash2
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  formatUsdCents,
  hasPermission,
  type CmsPublishStatus,
  type MediaAssetDto,
  type MediaFolder,
  type PickupLocationDto,
  type ProductBundleDto,
  type StorefrontCollectionDto,
  type StorefrontPageDto
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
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

export function StaffCommerceTools({
  products,
  locations,
  disabled = false
}: {
  products: StaffCommerceProductRef[];
  locations: PickupLocationDto[];
  disabled?: boolean;
}) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const toTenant = (p: string) => buildMerchantPath(p, getActiveMerchantSlug());

  const canManageCatalog =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey);
  const canManagePromos =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'merchant.settings.write', staff?.roleKey) ||
    canManageCatalog;

  // Modals
  const [bundlesOpen, setBundlesOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [cmsOpen, setCmsOpen] = useState(false);

  // -------------------- 1. Bundles & Combos --------------------
  const bundlesQuery = useQuery({
    queryKey: ['staff-bundles'],
    queryFn: () => api.staffBundles.list(),
    enabled: bundlesOpen && canManageCatalog
  });
  const [editingBundleId, setEditingBundleId] = useState<string | null>(null);
  const [bundleName, setBundleName] = useState('');
  const [bundleSlug, setBundleSlug] = useState('');
  const [bundleDesc, setBundleDesc] = useState('');
  const [bundleDollars, setBundleDollars] = useState('5.50');
  const [bundleType, setBundleType] = useState<'configurable' | 'fixed'>('configurable');
  const [bundleActive, setBundleActive] = useState(true);
  const [bundleSlots, setBundleSlots] = useState<BundleSlotDraft[]>([]);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [bundleProdFilter, setBundleProdFilter] = useState('');
  const [colProdFilter, setColProdFilter] = useState('');

  const selectableProducts = products.filter((p) => p.isArchived !== true);
  const filteredBundleProducts = bundleProdFilter.trim()
    ? selectableProducts.filter((p) =>
        `${p.name} ${p.categoryName ?? ''}`.toLowerCase().includes(bundleProdFilter.trim().toLowerCase())
      )
    : selectableProducts;
  const filteredCollectionProducts = colProdFilter.trim()
    ? selectableProducts.filter((p) =>
        `${p.name} ${p.categoryName ?? ''}`.toLowerCase().includes(colProdFilter.trim().toLowerCase())
      )
    : selectableProducts;

  function initNewBundleForm() {
    setEditingBundleId(null);
    setBundleName('');
    setBundleSlug('');
    setBundleDesc('');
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

  // -------------------- 2. Pricing, Scheduled Prices & Promo Codes --------------------
  const [pricingTab, setPricingTab] = useState<'promos' | 'scheduled'>('promos');
  const pricingQuery = useQuery({
    queryKey: ['staff-pricing'],
    queryFn: () => api.staffPricing.get(),
    enabled: pricingOpen && canManagePromos
  });
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [promoDiscountDollars, setPromoDiscountDollars] = useState('1.00');
  const [promoReason, setPromoReason] = useState('Loyalty discount');
  const [promoExpiryHours, setPromoExpiryHours] = useState('48');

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

  const [schedProductId, setSchedProductId] = useState('');
  const [schedBranchId, setSchedBranchId] = useState('');
  const [schedLabel, setSchedLabel] = useState('');
  const [schedDollars, setSchedDollars] = useState('3.50');
  const [schedStartsAt, setSchedStartsAt] = useState(() => defaultWindowIso(-1));
  const [schedEndsAt, setSchedEndsAt] = useState(() => defaultWindowIso(24));

  const createSchedMutation = useMutation({
    mutationFn: async () => {
      const targetProd = schedProductId || products[0]?.id;
      if (!targetProd) throw new Error('Select a drink first.');
      const priceCents = Math.round(Number.parseFloat(schedDollars || '0') * 100);
      if (!Number.isInteger(priceCents) || priceCents < 0) {
        throw new Error('Enter a valid scheduled price.');
      }
      const startIso = new Date(schedStartsAt).toISOString();
      const endIso = new Date(schedEndsAt).toISOString();
      return api.staffPricing.createScheduledPrice({
        productId: targetProd,
        branchId: schedBranchId || null,
        priceCents,
        label: schedLabel.trim(),
        startsAt: startIso,
        endsAt: endIso,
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

  // -------------------- 3. Digital Asset & Media Library --------------------
  const mediaQuery = useQuery({
    queryKey: ['staff-media'],
    queryFn: () => api.staffMedia.list(),
    enabled: mediaOpen && canManageCatalog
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

  // -------------------- 4. Storefront CMS (Collections & Pages) --------------------
  const [cmsTab, setCmsTab] = useState<'collections' | 'pages'>('collections');
  const collectionsQuery = useQuery({
    queryKey: ['staff-storefront-collections'],
    queryFn: () => api.staffStorefront.listCollections(),
    enabled: cmsOpen && canManagePromos
  });
  const pagesQuery = useQuery({
    queryKey: ['staff-storefront-pages'],
    queryFn: () => api.staffStorefront.listPages(),
    enabled: cmsOpen && canManagePromos
  });
  const [cmsError, setCmsError] = useState<string | null>(null);
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [colSlug, setColSlug] = useState('');
  const [colTitle, setColTitle] = useState('');
  const [colSubtitle, setColSubtitle] = useState('');
  const [colStatus, setColStatus] = useState<CmsPublishStatus>('published');
  const [colProductIds, setColProductIds] = useState<string[]>([]);

  function loadCollectionForEdit(col: StorefrontCollectionDto) {
    setEditingColId(col.id);
    setColSlug(col.slug);
    setColTitle(col.title);
    setColSubtitle(col.subtitle ?? '');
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
        status: colStatus,
        productIds: colProductIds
      };
      return editingColId
        ? api.staffStorefront.updateCollection(editingColId, payload)
        : api.staffStorefront.createCollection(payload);
    },
    onSuccess: () => {
      showToast(editingColId ? 'Collection updated' : 'Collection published');
      setEditingColId(null);
      setColSlug('');
      setColTitle('');
      setColSubtitle('');
      setColProductIds([]);
      setCmsError(null);
      void qc.invalidateQueries({ queryKey: ['staff-storefront-collections'] });
      void qc.invalidateQueries({ queryKey: ['storefront'] });
    },
    onError: (err) => {
      setCmsError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save collection.');
    }
  });

  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [pageSlug, setPageSlug] = useState('');
  const [pageTitle, setPageTitle] = useState('');
  const [pageSummary, setPageSummary] = useState('');
  const [pageHeading, setPageHeading] = useState('Featured Story');
  const [pageBody, setPageBody] = useState('');
  const [pageCtaLabel, setPageCtaLabel] = useState('Explore Menu');
  const [pageCtaHref, setPageCtaHref] = useState('/');
  const [pageStatus, setPageStatus] = useState<CmsPublishStatus>('published');

  function loadPageForEdit(pg: StorefrontPageDto) {
    const firstSection = pg.sections[0];
    setEditingPageId(pg.id);
    setPageSlug(pg.slug);
    setPageTitle(pg.title);
    setPageSummary(pg.summary ?? '');
    setPageHeading(firstSection?.heading ?? 'Story');
    setPageBody(firstSection?.body ?? '');
    setPageCtaLabel(firstSection?.ctaLabel ?? 'Explore Menu');
    setPageCtaHref(firstSection?.ctaHref ?? '/');
    setPageStatus(pg.status);
    setCmsError(null);
  }

  const savePageMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        slug: pageSlug.trim() || slugifyInput(pageTitle) || `story-${Date.now()}`,
        title: pageTitle.trim(),
        summary: pageSummary.trim() || null,
        status: pageStatus,
        sections: [
          {
            id: 'main-story',
            kind: 'story',
            heading: pageHeading.trim() || pageTitle.trim(),
            body: pageBody.trim() || pageSummary.trim() || pageTitle.trim(),
            ctaLabel: pageCtaLabel.trim() || null,
            ctaHref: pageCtaHref.trim() || null
          }
        ]
      };
      return editingPageId
        ? api.staffStorefront.updatePage(editingPageId, payload)
        : api.staffStorefront.createPage(payload);
    },
    onSuccess: () => {
      showToast(editingPageId ? 'Storefront page updated' : 'Storefront page published');
      setEditingPageId(null);
      setPageSlug('');
      setPageTitle('');
      setPageSummary('');
      setPageBody('');
      setCmsError(null);
      void qc.invalidateQueries({ queryKey: ['staff-storefront-pages'] });
      void qc.invalidateQueries({ queryKey: ['storefront'] });
    },
    onError: (err) => {
      setCmsError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save page.');
    }
  });

  if (!canManageCatalog && !canManagePromos) {
    return null;
  }

  return (
    <>
      {canManageCatalog ? (
        <Button
          variant="secondary"
          className="rounded-full"
          disabled={disabled}
          onClick={() => {
            initNewBundleForm();
            setBundlesOpen(true);
          }}
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          <span>Combos &amp; Bundles</span>
        </Button>
      ) : null}

      {canManagePromos ? (
        <Button
          variant="secondary"
          className="rounded-full"
          disabled={disabled}
          onClick={() => {
            setPricingError(null);
            if (!schedProductId && products[0]) setSchedProductId(products[0].id);
            setPricingOpen(true);
          }}
        >
          <Tag className="h-4 w-4" aria-hidden="true" />
          <span>Pricing &amp; Promos</span>
        </Button>
      ) : null}

      {canManageCatalog ? (
        <Button
          variant="secondary"
          className="rounded-full"
          disabled={disabled}
          onClick={() => {
            setMediaError(null);
            setReplacingAsset(null);
            setMediaOpen(true);
          }}
        >
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
          <span>Media Library</span>
        </Button>
      ) : null}

      {canManagePromos ? (
        <Button
          variant="secondary"
          className="rounded-full"
          disabled={disabled}
          onClick={() => {
            setCmsError(null);
            setCmsOpen(true);
          }}
        >
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          <span>Collections &amp; CMS</span>
        </Button>
      ) : null}

      {/* 1. Combos & Bundles Modal */}
      <ModalDialog
        open={bundlesOpen}
        onOpenChange={setBundlesOpen}
        title="Combos & Bundles"
        description="Publish multi-item combo deals across Kampot Coffee branches."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-5">
          {bundleError ? <ErrorBanner message={bundleError} /> : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide">
                Configured Combos ({bundlesQuery.data?.bundles.length ?? 0})
              </h3>
              {editingBundleId ? (
                <button
                  type="button"
                  onClick={initNewBundleForm}
                  className="text-xs font-semibold underline cursor-pointer"
                >
                  New combo instead
                </button>
              ) : null}
            </div>
            {(bundlesQuery.data?.bundles ?? []).length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                No combos published yet. Create one below.
              </p>
            ) : (
              <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                {(bundlesQuery.data?.bundles ?? []).map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border-subtle)' }}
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
                ))}
              </div>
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
                  className="w-full rounded-xl border px-3 py-2 text-sm"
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
                  className="w-full rounded-xl border px-3 py-2 text-sm"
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
                  className="w-full rounded-xl border px-3 py-2 text-sm"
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
                  className="w-full rounded-xl border px-3 py-2 text-sm"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                />
              </div>
            </div>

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
                  <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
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

            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={bundleActive}
                  onChange={(e) => setBundleActive(e.target.checked)}
                />
                <span>Published &amp; active on storefront</span>
              </label>
              <Button type="submit" loading={saveBundleMutation.isPending}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{editingBundleId ? 'Save Combo Changes' : 'Publish Combo'}</span>
              </Button>
            </div>
          </form>
        </div>
      </ModalDialog>

      {/* 2. Scheduled Prices & Promo Codes Modal */}
      <ModalDialog
        open={pricingOpen}
        onOpenChange={setPricingOpen}
        title="Pricing & Promo Codes"
        description="Issue single-use checkout adjustment codes and scheduled promotional prices."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          {pricingError ? <ErrorBanner message={pricingError} /> : null}
          <div className="flex gap-2 border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setPricingTab('promos')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer ${
                pricingTab === 'promos' ? 'bg-black/10 dark:bg-white/10' : ''
              }`}
            >
              Promo / Adjustment Codes
            </button>
            <button
              type="button"
              onClick={() => setPricingTab('scheduled')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer ${
                pricingTab === 'scheduled' ? 'bg-black/10 dark:bg-white/10' : ''
              }`}
            >
              Scheduled Prices ({pricingQuery.data?.scheduledPrices.length ?? 0})
            </button>
          </div>

          {pricingTab === 'promos' ? (
            <div className="space-y-4">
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
                    className="w-full rounded-xl border px-3 py-2 text-sm uppercase"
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
                    className="w-full rounded-xl border px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  />
                </div>
                <div className="flex justify-end sm:col-span-2">
                  <Button type="submit" loading={approvePromoMutation.isPending}>
                    Issue Promo Code
                  </Button>
                </div>
              </form>

              <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                {(pricingQuery.data?.approvals ?? []).map((app) => (
                  <div
                    key={app.id}
                    className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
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
            </div>
          ) : (
            <div className="space-y-4">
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
                  <select
                    value={schedProductId || products[0]?.id || ''}
                    onChange={(e) => setSchedProductId(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Branch Scope</label>
                  <select
                    value={schedBranchId}
                    onChange={(e) => setSchedBranchId(e.target.value)}
                    className="w-full rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    <option value="">All Branches</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Promo Label</label>
                  <input
                    required
                    value={schedLabel}
                    onChange={(e) => setSchedLabel(e.target.value)}
                    placeholder="Morning Happy Hour"
                    className="w-full rounded-xl border px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border px-3 py-2 text-sm"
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

              <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                {(pricingQuery.data?.scheduledPrices ?? []).map((sp) => (
                  <div
                    key={sp.id}
                    className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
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
            </div>
          )}
        </div>
      </ModalDialog>

      {/* 3. Digital Asset & Media Library Modal */}
      <ModalDialog
        open={mediaOpen}
        onOpenChange={setMediaOpen}
        title="Digital Asset & Media Library"
        description="Upload optimized WebP images or replace existing storefront assets safely."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          {mediaError ? <ErrorBanner message={mediaError} /> : null}
          <form
            className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2"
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
                className="w-full rounded-xl border px-3 py-2 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Folder</label>
              <select
                value={mediaFolder}
                disabled={Boolean(replacingAsset)}
                onChange={(e) => setMediaFolder(e.target.value as MediaFolder)}
                className="w-full rounded-xl border px-3 py-2 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              >
                <option value="drinks">Drinks</option>
                <option value="foods">Foods</option>
                <option value="banners">Banners</option>
                <option value="logos">Logos</option>
                <option value="gallery">Gallery</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium">Alt Text</label>
              <input
                required
                value={mediaAlt}
                onChange={(e) => setMediaAlt(e.target.value)}
                placeholder="Fresh espresso over ice in Kampot"
                className="w-full rounded-xl border px-3 py-2 text-sm"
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

          <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
            {(mediaQuery.data?.assets ?? []).map((asset) => (
              <div
                key={asset.id}
                className="flex items-center justify-between gap-3 rounded-xl border p-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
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
      </ModalDialog>

      {/* 4. Storefront Collections & CMS Pages Modal */}
      <ModalDialog
        open={cmsOpen}
        onOpenChange={setCmsOpen}
        title="Storefront Collections & CMS"
        description="Curate featured menu collections and publish storefront pages."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          {cmsError ? <ErrorBanner message={cmsError} /> : null}
          <div className="flex gap-2 border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setCmsTab('collections')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer ${
                cmsTab === 'collections' ? 'bg-black/10 dark:bg-white/10' : ''
              }`}
            >
              Featured Collections ({collectionsQuery.data?.collections.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setCmsTab('pages')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer ${
                cmsTab === 'pages' ? 'bg-black/10 dark:bg-white/10' : ''
              }`}
            >
              Published CMS Pages ({pagesQuery.data?.pages.length ?? 0})
            </button>
          </div>

          {cmsTab === 'collections' ? (
            <div className="space-y-4">
              <div className="max-h-36 space-y-2 overflow-y-auto pr-1">
                {(collectionsQuery.data?.collections ?? []).map((col) => (
                  <div
                    key={col.id}
                    className="flex items-center justify-between rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div>
                      <span className="font-semibold">{col.title}</span>{' '}
                      <span className="text-xs opacity-70">({col.productIds.length} items · {col.status})</span>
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
                      className="w-full rounded-xl border px-3 py-2 text-sm"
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
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Subtitle</label>
                    <input
                      value={colSubtitle}
                      onChange={(e) => setColSubtitle(e.target.value)}
                      placeholder="Signature drinks roasted in Kampot"
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Publish Status</label>
                    <select
                      value={colStatus}
                      onChange={(e) => setColStatus(e.target.value as CmsPublishStatus)}
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    >
                      <option value="published">Published</option>
                      <option value="draft">Draft</option>
                    </select>
                  </div>
                </div>
                <div className="space-y-2">
                  <input
                    type="search"
                    value={colProdFilter}
                    onChange={(e) => setColProdFilter(e.target.value)}
                    placeholder="Filter menu items…"
                    className="w-full rounded-lg border px-2.5 py-1.5 text-xs sm:max-w-xs"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  />
                  <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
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
            </div>
          ) : (
            <div className="space-y-4">
              <div className="max-h-36 space-y-2 overflow-y-auto pr-1">
                {(pagesQuery.data?.pages ?? []).map((pg) => (
                  <div
                    key={pg.id}
                    className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0">
                      <span className="font-semibold">{pg.title}</span>{' '}
                      <span className="text-xs opacity-70">(/pages/{pg.slug} · {pg.status})</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {pg.status === 'published' ? (
                        <Link
                          to={toTenant(`/pages/${pg.slug}`)}
                          className="inline-flex items-center gap-1 text-xs font-semibold hover:underline"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          <span>View</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      ) : null}
                      <Button variant="secondary" size="sm" onClick={() => loadPageForEdit(pg)}>
                        Edit
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                className="space-y-3 rounded-2xl border p-4"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  setCmsError(null);
                  savePageMutation.mutate();
                }}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium">Page Title</label>
                    <input
                      required
                      value={pageTitle}
                      onChange={(e) => {
                        setPageTitle(e.target.value);
                        if (!editingPageId) setPageSlug(slugifyInput(e.target.value));
                      }}
                      placeholder="Our Kampot Roastery Story"
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Page Slug (/pages/…)</label>
                    <input
                      required
                      value={pageSlug}
                      onChange={(e) => setPageSlug(e.target.value)}
                      placeholder="kampot-roastery-story"
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Summary</label>
                    <input
                      value={pageSummary}
                      onChange={(e) => setPageSummary(e.target.value)}
                      placeholder="Direct-trade beans roasted daily in Kampot."
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">Publish Status</label>
                    <select
                      value={pageStatus}
                      onChange={(e) => setPageStatus(e.target.value as CmsPublishStatus)}
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    >
                      <option value="published">Published</option>
                      <option value="draft">Draft</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium">Section Body</label>
                    <textarea
                      rows={3}
                      required
                      value={pageBody}
                      onChange={(e) => setPageBody(e.target.value)}
                      placeholder="Tell customers about Kampot Coffee origins, branches, or brewing."
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">CTA Button Label</label>
                    <input
                      value={pageCtaLabel}
                      onChange={(e) => setPageCtaLabel(e.target.value)}
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium">CTA Link (/ or /drink/…)</label>
                    <input
                      value={pageCtaHref}
                      onChange={(e) => setPageCtaHref(e.target.value)}
                      className="w-full rounded-xl border px-3 py-2 text-sm"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" loading={savePageMutation.isPending}>
                    {editingPageId ? 'Save Page' : 'Publish Page'}
                  </Button>
                </div>
              </form>
            </div>
          )}
        </div>
      </ModalDialog>
    </>
  );
}
