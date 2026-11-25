import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  GripVertical,
  Megaphone,
  Plus,
  Trash2,
  Upload
} from 'lucide-react';
import Papa from 'papaparse';
import { useEffect, useMemo, useState } from 'react';
import {
  hasPermission,
  type PromoBannerDto,
  type TemperatureMode
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { ImageUploadField } from './ImageUploadField.js';
import { useStaffAuth } from './StaffAuthContext.js';

export interface CatalogToolCategoryItem {
  id: string;
  slug: string;
  name: string;
  sortOrder?: number;
}

export interface CatalogToolProductItem {
  id: string;
  slug: string;
  name: string;
  categoryName?: string;
  basePriceCents: number;
  sortOrder?: number;
}

export interface CatalogCsvRow {
  slug: string;
  name: string;
  description: string;
  categorySlug: string;
  categoryName?: string;
  basePriceCents: number;
  temperatureMode: TemperatureMode;
  isAvailable: boolean;
  nameKm?: string;
  descriptionKm?: string;
}

function normalizeTemperatureMode(raw: unknown): TemperatureMode {
  if (raw === 'hot_only' || raw === 'iced_only' || raw === 'hot_and_iced') {
    return raw;
  }
  return 'hot_and_iced';
}

function normalizeBoolean(raw: unknown, fallback = true): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  }
  return fallback;
}

export function parseCatalogCsvText(csvText: string): {
  rows: CatalogCsvRow[];
  errors: string[];
} {
  const parsed = Papa.parse<Record<string, unknown>>(csvText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (header) => header.trim()
  });

  const errors: string[] = parsed.errors.map(
    (err) => `Row ${typeof err.row === 'number' ? err.row + 1 : '?'}: ${err.message}`
  );
  const rows: CatalogCsvRow[] = [];

  for (let i = 0; i < parsed.data.length; i++) {
    const raw = parsed.data[i] ?? {};
    const slug = String(raw.slug ?? '').trim().toLowerCase();
    const name = String(raw.name ?? '').trim();
    const description = String(raw.description ?? '').trim();
    const categorySlug = String(raw.categorySlug ?? '').trim().toLowerCase();
    const categoryName = String(raw.categoryName ?? '').trim();
    const priceRaw = Number(raw.basePriceCents);

    if (!slug || !/^[a-z0-9-]+$/.test(slug)) {
      errors.push(`Row ${i + 1}: invalid or missing slug "${slug}".`);
      continue;
    }
    if (!name || !description) {
      errors.push(`Row ${i + 1} (${slug}): name and description are required.`);
      continue;
    }
    if (!categorySlug || !/^[a-z0-9-]+$/.test(categorySlug)) {
      errors.push(`Row ${i + 1} (${slug}): invalid categorySlug "${categorySlug}".`);
      continue;
    }
    if (!Number.isInteger(priceRaw) || priceRaw < 0) {
      errors.push(`Row ${i + 1} (${slug}): basePriceCents must be a non-negative integer.`);
      continue;
    }

    const nameKm = String(raw.nameKm ?? '').trim();
    const descriptionKm = String(raw.descriptionKm ?? '').trim();

    rows.push({
      slug,
      name,
      description,
      categorySlug,
      ...(categoryName ? { categoryName } : {}),
      basePriceCents: priceRaw,
      temperatureMode: normalizeTemperatureMode(String(raw.temperatureMode ?? '').trim()),
      isAvailable: normalizeBoolean(raw.isAvailable, true),
      ...(nameKm ? { nameKm } : {}),
      ...(descriptionKm ? { descriptionKm } : {})
    });
  }

  return { rows, errors };
}

export function serializeCatalogCsvRows(rows: CatalogCsvRow[]): string {
  return Papa.unparse(
    rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      description: r.description,
      categorySlug: r.categorySlug,
      categoryName: r.categoryName ?? '',
      basePriceCents: r.basePriceCents,
      temperatureMode: r.temperatureMode,
      isAvailable: r.isAvailable,
      nameKm: r.nameKm ?? '',
      descriptionKm: r.descriptionKm ?? ''
    }))
  );
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function SortableItemRow({
  id,
  label,
  meta,
  index,
  total,
  onMove
}: {
  id: string;
  label: string;
  meta: string;
  index: number;
  total: number;
  onMove: (from: number, to: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    borderColor: 'var(--border-subtle)',
    backgroundColor: isDragging ? 'var(--bg-subtle)' : 'var(--bg-surface)',
    opacity: isDragging ? 0.85 : 1
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          className="cursor-grab rounded-lg p-1 text-neutral-400 hover:bg-black/5 dark:hover:bg-white/5"
          aria-label={`Drag ${label}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{label}</p>
          <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
            {meta}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => onMove(index, index - 1)}
          disabled={index === 0}
          aria-label={`Move ${label} up`}
          className="rounded-lg border px-2 py-1 text-xs disabled:opacity-40 cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onMove(index, index + 1)}
          disabled={index >= total - 1}
          aria-label={`Move ${label} down`}
          className="rounded-lg border px-2 py-1 text-xs disabled:opacity-40 cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Inline Promo Banners management panel for Menu & Pricing › Banners & Combos sub-tab. */
export function CatalogBannersPanel({ categories }: { categories: CatalogToolCategoryItem[] }) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canManageBanners =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);

  const [editingBannerId, setEditingBannerId] = useState<string | null>(null);
  const [bannerSlug, setBannerSlug] = useState('');
  const [bannerAlt, setBannerAlt] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerCtaLabel, setBannerCtaLabel] = useState('Order now');
  const [bannerCtaAriaLabel, setBannerCtaAriaLabel] = useState('Order featured menu item');
  const [bannerTheme, setBannerTheme] = useState<'espresso' | 'cream'>('espresso');
  const [bannerActionType, setBannerActionType] = useState<'category' | 'link'>('category');
  const [bannerActionTarget, setBannerActionTarget] = useState(categories[0]?.slug ?? 'signature-coffee');
  const [bannerImagePath, setBannerImagePath] = useState('');
  const [bannerStartsAt, setBannerStartsAt] = useState('');
  const [bannerEndsAt, setBannerEndsAt] = useState('');
  const [bannerIsActive, setBannerIsActive] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const bannersQuery = useQuery({
    queryKey: ['staff-banners'],
    queryFn: () => api.staffMenu.listBanners(),
    enabled: canManageBanners
  });

  function resetBannerForm() {
    setEditingBannerId(null);
    setBannerSlug('');
    setBannerAlt('');
    setBannerSubtitle('');
    setBannerCtaLabel('Order now');
    setBannerCtaAriaLabel('Order featured item');
    setBannerTheme('espresso');
    setBannerActionType('category');
    setBannerActionTarget(categories[0]?.slug ?? 'signature-coffee');
    setBannerImagePath('');
    setBannerStartsAt('');
    setBannerEndsAt('');
    setBannerIsActive(true);
    setBannerError(null);
  }

  function loadBannerForEdit(b: PromoBannerDto) {
    setEditingBannerId(b.id);
    setBannerSlug(b.slug);
    setBannerAlt(b.alt);
    setBannerSubtitle(b.subtitle ?? '');
    setBannerCtaLabel(b.ctaLabel);
    setBannerCtaAriaLabel(b.ctaAriaLabel);
    setBannerTheme(b.theme);
    setBannerActionType(b.actionType);
    setBannerActionTarget(b.actionTarget);
    setBannerImagePath(b.imagePath ?? '');
    setBannerStartsAt(toDatetimeLocalValue(b.startsAt));
    setBannerEndsAt(toDatetimeLocalValue(b.endsAt));
    setBannerIsActive(b.isActive ?? true);
    setBannerError(null);
  }

  const saveBannerMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        slug: bannerSlug.trim().toLowerCase(),
        alt: bannerAlt.trim(),
        subtitle: bannerSubtitle.trim() || null,
        ctaLabel: bannerCtaLabel.trim(),
        ctaAriaLabel: bannerCtaAriaLabel.trim() || bannerCtaLabel.trim(),
        theme: bannerTheme,
        actionType: bannerActionType,
        actionTarget: bannerActionTarget.trim(),
        imagePath: bannerImagePath.trim() || null,
        isActive: bannerIsActive,
        startsAt: fromDatetimeLocalValue(bannerStartsAt),
        endsAt: fromDatetimeLocalValue(bannerEndsAt)
      };
      if (editingBannerId) {
        return api.staffMenu.updateBanner(editingBannerId, payload);
      }
      return api.staffMenu.createBanner(payload);
    },
    onSuccess: () => {
      showToast(editingBannerId ? 'Banner updated' : 'Banner created');
      resetBannerForm();
      void qc.invalidateQueries({ queryKey: ['staff-banners'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setBannerError(err instanceof ApiClientError ? err.message : 'Unable to save promo banner.');
    }
  });

  const deleteBannerMutation = useMutation({
    mutationFn: (bannerId: string) => api.staffMenu.deleteBanner(bannerId),
    onSuccess: () => {
      showToast('Banner deleted');
      void qc.invalidateQueries({ queryKey: ['staff-banners'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setBannerError(err instanceof ApiClientError ? err.message : 'Unable to delete banner.');
    }
  });

  if (!canManageBanners) return null;

  return (
    <section className="surface-card space-y-5 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Megaphone className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <div>
            <h2 className="text-[1.0625rem] font-bold">Hero Promo Banners</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Merchant-scoped hero carousel slides with optional active schedules.
            </p>
          </div>
        </div>
        {editingBannerId ? (
          <Button size="sm" variant="secondary" onClick={resetBannerForm}>
            New Banner Instead
          </Button>
        ) : null}
      </div>

      {bannerError ? <ErrorBanner message={bannerError} /> : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-2.5 xl:col-span-5">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
            Active Slides ({bannersQuery.data?.banners.length ?? 0})
          </h3>
          {bannersQuery.isLoading ? (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Loading banners...
            </p>
          ) : (bannersQuery.data?.banners ?? []).length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              No custom promo banners yet. Create one using the form.
            </p>
          ) : (
            <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {(bannersQuery.data?.banners ?? []).map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border p-3"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {b.alt}{' '}
                      <span className="font-mono text-xs font-normal opacity-70">({b.slug})</span>
                    </p>
                    <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                      CTA: {b.ctaLabel} · Target: {b.actionType}:{b.actionTarget} ·{' '}
                      {b.isActive ? 'Active' : 'Hidden'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => loadBannerForEdit(b)}>
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={deleteBannerMutation.isPending}
                      onClick={() => deleteBannerMutation.mutate(b.id)}
                      aria-label={`Delete banner ${b.slug}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2 xl:col-span-7"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
          onSubmit={(e) => {
            e.preventDefault();
            setBannerError(null);
            saveBannerMutation.mutate();
          }}
        >
          <div>
            <label className="mb-1 block text-xs font-medium">Banner Slug</label>
            <input
              required
              value={bannerSlug}
              onChange={(e) => setBannerSlug(e.target.value)}
              placeholder="khmer-new-year-matcha"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Headline / Alt Text</label>
            <input
              required
              value={bannerAlt}
              onChange={(e) => setBannerAlt(e.target.value)}
              placeholder="Matcha Season in Kampot"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Optional Badge Subtitle</label>
            <input
              value={bannerSubtitle}
              onChange={(e) => setBannerSubtitle(e.target.value)}
              placeholder="Limited April Roast"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Button Label (CTA)</label>
            <input
              required
              value={bannerCtaLabel}
              onChange={(e) => setBannerCtaLabel(e.target.value)}
              placeholder="Explore Matcha"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Action Type</label>
            <AnimatedSelect
              size="sm"
              aria-label="Banner action type"
              value={bannerActionType}
              onChange={(v) => setBannerActionType(v as 'category' | 'link')}
              options={[
                { value: 'category', label: 'Category filter' },
                { value: 'link', label: 'Internal link' }
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Banner Theme</label>
            <AnimatedSelect
              size="sm"
              aria-label="Banner theme"
              value={bannerTheme}
              onChange={(v) => setBannerTheme(v as 'espresso' | 'cream')}
              options={[
                { value: 'espresso', label: 'Espresso dark CTA' },
                { value: 'cream', label: 'Cream light CTA' }
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Target Category Slug or URL</label>
            <input
              required
              value={bannerActionTarget}
              onChange={(e) => setBannerActionTarget(e.target.value)}
              placeholder="signature-coffee"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Schedule Start (optional)</label>
            <input
              type="datetime-local"
              value={bannerStartsAt}
              onChange={(e) => setBannerStartsAt(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Schedule End (optional)</label>
            <input
              type="datetime-local"
              value={bannerEndsAt}
              onChange={(e) => setBannerEndsAt(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
            />
          </div>

          <div className="sm:col-span-2">
            <ImageUploadField
              value={bannerImagePath}
              drinkName={bannerAlt || bannerSlug || 'Banner'}
              onChange={setBannerImagePath}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
            <Checkbox
              checked={bannerIsActive}
              onChange={setBannerIsActive}
              label="Active on storefront"
            />
            <Button type="submit" disabled={saveBannerMutation.isPending}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>
                {saveBannerMutation.isPending
                  ? 'Saving...'
                  : editingBannerId
                    ? 'Save banner'
                    : 'Add banner'}
              </span>
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}

/** Inline Drag-and-Drop Reorder panel for Menu & Pricing › Options & Categories sub-tab. */
export function CatalogReorderPanel({
  categories,
  products
}: {
  categories: CatalogToolCategoryItem[];
  products: CatalogToolProductItem[];
}) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canReorder =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);

  const [reorderKind, setReorderKind] = useState<'products' | 'categories'>('categories');
  const [orderedProducts, setOrderedProducts] = useState<CatalogToolProductItem[]>(() =>
    [...products].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
  );
  const [orderedCategories, setOrderedCategories] = useState<CatalogToolCategoryItem[]>(() =>
    [...categories].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
  );
  const [reorderError, setReorderError] = useState<string | null>(null);

  useEffect(() => {
    setOrderedProducts(
      [...products].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    );
  }, [products]);

  useEffect(() => {
    setOrderedCategories(
      [...categories].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    );
  }, [categories]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const reorderMutation = useMutation({
    mutationFn: (payload: { kind: 'categories' | 'products' | 'banners'; orderedIds: string[] }) =>
      api.staffMenu.reorder(payload),
    onSuccess: () => {
      showToast('Menu display order saved');
      setReorderError(null);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setReorderError(err instanceof ApiClientError ? err.message : 'Unable to save order.');
    }
  });

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (reorderKind === 'products') {
      setOrderedProducts((items) => {
        const oldIdx = items.findIndex((i) => i.id === active.id);
        const newIdx = items.findIndex((i) => i.id === over.id);
        return oldIdx >= 0 && newIdx >= 0 ? arrayMove(items, oldIdx, newIdx) : items;
      });
    } else {
      setOrderedCategories((items) => {
        const oldIdx = items.findIndex((i) => i.id === active.id);
        const newIdx = items.findIndex((i) => i.id === over.id);
        return oldIdx >= 0 && newIdx >= 0 ? arrayMove(items, oldIdx, newIdx) : items;
      });
    }
  }

  function handleMoveStep(from: number, to: number) {
    if (reorderKind === 'products') {
      setOrderedProducts((items) => {
        if (to < 0 || to >= items.length) return items;
        return arrayMove(items, from, to);
      });
    } else {
      setOrderedCategories((items) => {
        if (to < 0 || to >= items.length) return items;
        return arrayMove(items, from, to);
      });
    }
  }

  if (!canReorder) return null;

  const activeItems = reorderKind === 'products' ? orderedProducts : orderedCategories;

  return (
    <section className="surface-card space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ArrowUpDown className="h-4.5 w-4.5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <div>
            <h2 className="text-[1.0625rem] font-bold">Storefront Display Order</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Drag handles or arrow buttons to update menu sequence.
            </p>
          </div>
        </div>
        <Button
          size="sm"
          disabled={activeItems.length === 0 || reorderMutation.isPending}
          onClick={() =>
            reorderMutation.mutate({
              kind: reorderKind,
              orderedIds: activeItems.map((i) => i.id)
            })
          }
        >
          {reorderMutation.isPending ? 'Saving...' : 'Save Display Order'}
        </Button>
      </div>

      {reorderError ? <ErrorBanner message={reorderError} /> : null}

      <div className="inline-flex rounded-full p-1" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        <button
          type="button"
          onClick={() => setReorderKind('categories')}
          className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
          style={{
            backgroundColor: reorderKind === 'categories' ? 'var(--bg-surface)' : 'transparent',
            color: reorderKind === 'categories' ? 'var(--text-primary)' : 'var(--text-secondary)'
          }}
        >
          Categories ({orderedCategories.length})
        </button>
        <button
          type="button"
          onClick={() => setReorderKind('products')}
          className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
          style={{
            backgroundColor: reorderKind === 'products' ? 'var(--bg-surface)' : 'transparent',
            color: reorderKind === 'products' ? 'var(--text-primary)' : 'var(--text-secondary)'
          }}
        >
          Products ({orderedProducts.length})
        </button>
      </div>

      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext
            items={activeItems.map((item) => item.id)}
            strategy={verticalListSortingStrategy}
          >
            {activeItems.map((item, idx) => (
              <SortableItemRow
                key={item.id}
                id={item.id}
                label={item.name}
                meta={
                  reorderKind === 'products'
                    ? `${(item as CatalogToolProductItem).categoryName ?? item.slug}`
                    : item.slug
                }
                index={idx}
                total={activeItems.length}
                onMove={handleMoveStep}
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>
    </section>
  );
}

/** Inline CSV Import / Export panel for Menu & Pricing › Import & Media sub-tab. */
export function CatalogCsvPanel({ disabled = false }: { disabled?: boolean }) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canImportExport =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.import_export', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);

  const [csvInput, setCsvInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const parsedCsv = useMemo(() => {
    if (!csvInput.trim()) return { rows: [], errors: [] };
    return parseCatalogCsvText(csvInput);
  }, [csvInput]);

  const importMutation = useMutation({
    mutationFn: (rows: CatalogCsvRow[]) => api.staffMenu.importCatalog(rows),
    onSuccess: (res) => {
      showToast(`Imported ${res.createdCount} created, ${res.updatedCount} updated`);
      setCsvInput('');
      setImportError(null);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setImportError(err instanceof ApiClientError ? err.message : 'Unable to import CSV rows.');
    }
  });

  async function handleExportCsv() {
    setExporting(true);
    try {
      const { rows } = await api.staffMenu.exportCatalog();
      const csv = serializeCatalogCsvRows(rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'catalog-export.csv';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      showToast(`Exported ${rows.length} catalog items`);
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : 'Failed to export catalog CSV.');
    } finally {
      setExporting(false);
    }
  }

  if (!canImportExport) return null;

  return (
    <section className="surface-card space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[1.0625rem] font-bold">CSV Catalog Import &amp; Export</h2>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Bulk upload or export bilingual product rows in Kampot Coffee CSV format.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void handleExportCsv()}
          disabled={disabled || exporting}
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>{exporting ? 'Exporting...' : 'Export Catalog CSV'}</span>
        </Button>
      </div>

      {importError ? <ErrorBanner message={importError} /> : null}

      <div className="space-y-3">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide">
            Upload CSV file
          </label>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              void file.text().then((text) => setCsvInput(text));
            }}
            className="block w-full text-sm"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide">
            CSV Content
          </label>
          <textarea
            rows={6}
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder="slug,name,description,categorySlug,categoryName,basePriceCents,temperatureMode,isAvailable,nameKm,descriptionKm"
            className="w-full rounded-xl border p-3 font-mono text-xs"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          />
        </div>

        {parsedCsv.errors.length > 0 ? (
          <div
            className="rounded-xl border p-3 text-xs"
            style={{
              borderColor: 'var(--signal-danger)',
              backgroundColor: 'var(--signal-danger-bg)'
            }}
          >
            <p className="font-semibold">Validation warnings:</p>
            <ul className="mt-1 list-disc pl-4">
              {parsedCsv.errors.slice(0, 5).map((msg, i) => (
                <li key={i}>{msg}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            {parsedCsv.rows.length > 0
              ? `Ready to upsert ${parsedCsv.rows.length} product row(s).`
              : 'Paste CSV rows or select a .csv file to validate.'}
          </span>
          <Button
            disabled={parsedCsv.rows.length === 0 || importMutation.isPending}
            onClick={() => importMutation.mutate(parsedCsv.rows)}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>
              {importMutation.isPending ? 'Importing...' : `Import ${parsedCsv.rows.length} rows`}
            </span>
          </Button>
        </div>
      </div>
    </section>
  );
}
