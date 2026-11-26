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
import { CustomDateTimePicker } from '../../design-system/DateTimeField.js';
import { Skeleton } from '../../design-system/PageSkeletons.js';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GripVertical,
  Megaphone,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import Papa from 'papaparse';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatUsdCents,
  hasPermission,
  type PromoBannerDto,
  type TemperatureMode
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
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
  nameKh?: string;
  descriptionKh?: string;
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

    const nameKh = String(raw.nameKh ?? '').trim();
    const descriptionKh = String(raw.descriptionKh ?? '').trim();

    rows.push({
      slug,
      name,
      description,
      categorySlug,
      ...(categoryName ? { categoryName } : {}),
      basePriceCents: priceRaw,
      temperatureMode: normalizeTemperatureMode(String(raw.temperatureMode ?? '').trim()),
      isAvailable: normalizeBoolean(raw.isAvailable, true),
      ...(nameKh ? { nameKh } : {}),
      ...(descriptionKh ? { descriptionKh } : {})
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
      nameKh: r.nameKh ?? '',
      descriptionKh: r.descriptionKh ?? ''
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
          className="rounded-full border p-1.5 text-xs disabled:opacity-40 cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onMove(index, index + 1)}
          disabled={index >= total - 1}
          aria-label={`Move ${label} down`}
          className="rounded-full border p-1.5 text-xs disabled:opacity-40 cursor-pointer"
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

  const [bannerModalOpen, setBannerModalOpen] = useState(false);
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
  const [bannerSlugTouched, setBannerSlugTouched] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const bannersQuery = useQuery({
    queryKey: ['staff-banners'],
    queryFn: () => api.staffMenu.listBanners(),
    enabled: canManageBanners
  });

  function resetBannerForm() {
    setEditingBannerId(null);
    setBannerSlug('');
    setBannerSlugTouched(false);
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

  function openNewBannerModal() {
    resetBannerForm();
    setBannerModalOpen(true);
  }

  function loadBannerForEdit(b: PromoBannerDto) {
    setEditingBannerId(b.id);
    setBannerSlug(b.slug);
    setBannerSlugTouched(true);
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
    setBannerModalOpen(true);
  }

  const saveBannerMutation = useMutation({
    mutationFn: async () => {
      const normalizedSlug = bannerSlug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const fallbackSlug = bannerAlt
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const effectiveSlug =
        normalizedSlug.length >= 2
          ? normalizedSlug
          : fallbackSlug.length >= 2
            ? fallbackSlug
            : `banner-${Date.now()}`;
      const payload = {
        slug: effectiveSlug,
        alt: bannerAlt.trim(),
        subtitle: bannerSubtitle.trim() || null,
        ctaLabel: bannerCtaLabel.trim(),
        ctaAriaLabel: bannerCtaAriaLabel.trim() || bannerCtaLabel.trim(),
        theme: bannerTheme,
        actionType: bannerActionType,
        actionTarget: bannerActionTarget.trim() || categories[0]?.slug || 'all',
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
      setBannerModalOpen(false);
      resetBannerForm();
      void qc.invalidateQueries({ queryKey: ['staff-banners'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      void qc.invalidateQueries({ queryKey: ['storefront'] });
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : 'Unable to save promo banner.';
      setBannerError(msg);
      showToast(msg, 'error');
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

  const banners = bannersQuery.data?.banners ?? [];

  return (
    <section className="surface-card space-y-5 rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Megaphone className="h-5 w-5" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <div>
            <h2 className="text-[1.0625rem] font-bold">Hero Promo Banners ({banners.length})</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Visual storefront carousel slides shown at the top of the Menu page.
            </p>
          </div>
        </div>
        <Button size="sm" onClick={openNewBannerModal}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Banner</span>
        </Button>
      </div>

      {bannerError ? <ErrorBanner message={bannerError} /> : null}

      {bannersQuery.isLoading ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading promo banners"
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-3xl" />
          ))}
        </div>
      ) : banners.length === 0 ? (
        <EmptyState
          title="No custom promo banners yet"
          message="Create a hero promo slide to highlight seasonal drinks or new branches."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {banners.map((b) => (
            <div
              key={b.id}
              className="flex flex-col justify-between gap-3 overflow-hidden rounded-2xl border p-3.5"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              <div className="space-y-2.5">
                <div
                  className="relative aspect-[16/7] w-full overflow-hidden rounded-xl border"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  {b.imagePath ? (
                    <img
                      src={b.imagePath}
                      alt={b.alt}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center p-4 text-center text-xs font-semibold opacity-70">
                      {b.alt}
                    </div>
                  )}
                  <span
                    className="absolute right-2 top-2 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold uppercase"
                    style={{
                      backgroundColor: b.isActive
                        ? 'var(--signal-ready-bg)'
                        : 'var(--bg-surface)',
                      color: b.isActive ? 'var(--signal-ready)' : 'var(--text-secondary)'
                    }}
                  >
                    {b.isActive ? 'Active' : 'Hidden'}
                  </span>
                </div>
                <div>
                  <p className="truncate text-[0.9375rem] font-bold">{b.alt}</p>
                  <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                    CTA: “{b.ctaLabel}” → {b.actionType}:{b.actionTarget} · /{b.slug}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <Button size="sm" variant="secondary" onClick={() => loadBannerForEdit(b)}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={deleteBannerMutation.isPending}
                  onClick={() => deleteBannerMutation.mutate(b.id)}
                  aria-label={`Delete banner ${b.slug}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ModalDialog
        open={bannerModalOpen}
        onOpenChange={(open) => {
          setBannerModalOpen(open);
          if (!open) resetBannerForm();
        }}
        title={editingBannerId ? `Edit Promo Banner · ${bannerAlt || bannerSlug}` : 'New Hero Promo Banner'}
        description="Configure banner image, headline, button label, and destination link."
        maxWidthClass="max-w-2xl"
      >
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            setBannerError(null);
            saveBannerMutation.mutate();
          }}
        >
          {bannerError ? (
            <div className="sm:col-span-2">
              <ErrorBanner message={bannerError} />
            </div>
          ) : null}

          <div className="sm:col-span-2 space-y-3">
            <div
              className="relative aspect-[16/7] max-h-40 w-full overflow-hidden rounded-2xl border shadow-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              {bannerImagePath ? (
                <>
                  <img
                    src={bannerImagePath}
                    alt={bannerAlt || 'Hero banner preview'}
                    className="h-full w-full object-cover"
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(20,14,10,0.22) 0%, rgba(20,14,10,0.55) 100%)'
                    }}
                  />
                </>
              ) : (
                <div
                  className="flex h-full w-full flex-col justify-end p-4"
                  style={{
                    background:
                      bannerTheme === 'cream'
                        ? 'linear-gradient(135deg, #2D1B12 0%, #4A2E1E 60%, #63402B 100%)'
                        : 'linear-gradient(135deg, #E8E2D5 0%, #F5F1E8 55%, #DCE5DC 100%)',
                    color: bannerTheme === 'cream' ? '#FAF4EC' : '#1C1915'
                  }}
                >
                  <p className="max-w-md pb-8 font-display text-sm font-bold leading-snug">
                    {bannerAlt.trim() || 'Hero Promo Banner Headline'}
                  </p>
                </div>
              )}
              {bannerSubtitle.trim() ? (
                <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/55 px-2.5 py-0.5 text-[0.6875rem] font-medium text-white backdrop-blur-sm">
                  {bannerSubtitle.trim()}
                </span>
              ) : null}
              <span
                className={`pointer-events-none absolute bottom-3 left-3 inline-flex items-center rounded-full px-3.5 py-1 text-xs font-semibold shadow ${
                  bannerTheme === 'cream'
                    ? 'bg-[#F5EBDC] text-[#3B2314]'
                    : 'bg-[#3B2314] text-[#FAF4EC]'
                }`}
              >
                {bannerCtaLabel.trim() || 'Order now'}
              </span>
            </div>

            <ImageUploadField
              label="Hero Banner Photo"
              aspectMode="banner"
              value={bannerImagePath}
              drinkName={bannerAlt || bannerSlug || 'Banner'}
              onChange={setBannerImagePath}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Headline / Alt Text</label>
            <input
              required
              value={bannerAlt}
              onChange={(e) => {
                const v = e.target.value;
                setBannerAlt(v);
                if (!editingBannerId && !bannerSlugTouched) {
                  setBannerSlug(
                    v
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-+|-+$/g, '')
                  );
                }
              }}
              placeholder="Matcha Season in Kampot"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Banner Slug</label>
            <input
              required
              value={bannerSlug}
              onChange={(e) => {
                setBannerSlugTouched(true);
                setBannerSlug(e.target.value);
              }}
              placeholder="khmer-new-year-matcha"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Optional Badge Subtitle</label>
            <input
              value={bannerSubtitle}
              onChange={(e) => setBannerSubtitle(e.target.value)}
              placeholder="Limited April Roast"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Button Label (CTA)</label>
            <input
              required
              value={bannerCtaLabel}
              onChange={(e) => setBannerCtaLabel(e.target.value)}
              placeholder="Explore Matcha"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Action Type</label>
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
            <label className="mb-1 block text-xs font-semibold">Banner Theme</label>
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

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold">Target Category Slug or URL</label>
            <input
              required
              value={bannerActionTarget}
              onChange={(e) => setBannerActionTarget(e.target.value)}
              placeholder="signature-coffee"
              className="min-h-[40px] w-full rounded-xl border px-3 text-sm"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Schedule Start (optional)</label>
            <CustomDateTimePicker
              aria-label="Schedule Start"
              value={bannerStartsAt}
              onChange={setBannerStartsAt}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Schedule End (optional)</label>
            <CustomDateTimePicker
              aria-label="Schedule End"
              value={bannerEndsAt}
              onChange={setBannerEndsAt}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 sm:col-span-2">
            <Checkbox
              checked={bannerIsActive}
              onChange={setBannerIsActive}
              label="Active on storefront"
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setBannerModalOpen(false);
                  resetBannerForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" loading={saveBannerMutation.isPending}>
                {editingBannerId ? 'Save Banner' : 'Publish Banner'}
              </Button>
            </div>
          </div>
        </form>
      </ModalDialog>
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
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawEditorOpen, setRawEditorOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  function loadCsvFile(file: File | undefined | null) {
    if (!file) return;
    setCsvFileName(file.name);
    setImportError(null);
    void file.text().then((text) => setCsvInput(text));
  }

  function handleDownloadTemplate() {
    const sample =
      'slug,name,description,categorySlug,categoryName,basePriceCents,temperatureMode,isAvailable,nameKh,descriptionKh\n' +
      'kampot-palm-latte,Kampot Palm Sugar Latte,Silky espresso sweetened with toasted Kampot palm sugar.,signature-coffee,Signature Coffee,475,hot_and_iced,true,ឡាតេស្ករត្នោតកំពត,កាហ្វេអេសប្រេសូជាមួយស្ករត្នោតកំពត\n';
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'kampot-catalog-template.csv';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    showToast('Downloaded sample CSV template');
  }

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
    <section className="surface-card space-y-5 rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[1.0625rem] font-bold">CSV Catalog Import &amp; Export</h2>
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Bulk create or update menu items and Khmer translations in three guided steps.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={handleDownloadTemplate}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sample Template</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleExportCsv()}
            disabled={disabled || exporting}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{exporting ? 'Exporting…' : 'Export Current Catalog'}</span>
          </Button>
        </div>
      </div>

      {importError ? <ErrorBanner message={importError} /> : null}

      {/* Visual Step Bar */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { step: '1', label: 'Drop or Upload CSV', done: Boolean(csvInput.trim()) },
          { step: '2', label: 'Validate Rows', done: parsedCsv.rows.length > 0 && parsedCsv.errors.length === 0 },
          { step: '3', label: 'Review & Apply', done: importMutation.isSuccess }
        ].map((item) => (
          <div
            key={item.step}
            className="flex items-center gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold"
            style={{
              borderColor: item.done ? 'var(--accent-primary)' : 'var(--border-subtle)',
              backgroundColor: item.done ? 'var(--accent-tint)' : 'var(--bg-subtle)',
              color: item.done ? 'var(--accent-primary)' : 'var(--text-secondary)'
            }}
          >
            <span
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold"
              style={{
                backgroundColor: item.done ? 'var(--accent-primary)' : 'var(--bg-surface)',
                color: item.done ? 'var(--on-accent, #ffffff)' : 'var(--text-primary)'
              }}
            >
              {item.done ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : item.step}
            </span>
            <span className="truncate">{item.label}</span>
          </div>
        ))}
      </div>

      {/* Modern Drag & Drop Zone + Validation Card */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingCsv(true);
          }}
          onDragLeave={() => setIsDraggingCsv(false)}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDraggingCsv(false);
            loadCsvFile(e.dataTransfer?.files?.[0]);
          }}
          className={`relative flex flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed p-6 text-center transition-all duration-200 lg:col-span-7 ${
            isDraggingCsv ? 'scale-[1.01] shadow-md' : ''
          }`}
          style={{
            borderColor: isDraggingCsv
              ? 'var(--accent-primary)'
              : csvInput.trim()
                ? 'var(--accent-primary)'
                : 'var(--border-subtle)',
            backgroundColor: isDraggingCsv ? 'var(--accent-tint)' : 'var(--bg-subtle)'
          }}
        >
          <input
            ref={csvFileInputRef}
            id="catalog-csv-upload"
            type="file"
            accept=".csv,text/csv"
            aria-label="Upload CSV file"
            onChange={(e) => loadCsvFile(e.target.files?.[0])}
            className="sr-only"
          />

          <span
            className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border shadow-sm"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)', color: 'var(--accent-primary)' }}
          >
            <FileSpreadsheet className="h-6 w-6" aria-hidden="true" />
          </span>

          <div className="space-y-1">
            <p className="text-[0.9375rem] font-bold">
              {csvFileName
                ? `Loaded: ${csvFileName}`
                : isDraggingCsv
                  ? 'Drop your CSV file to stage menu rows'
                  : 'Drag & drop your .csv menu file here'}
            </p>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Rows upsert safely by unique <code>slug</code>. Columns: slug, name, description, categorySlug, basePriceCents.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => csvFileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Browse .csv File</span>
            </Button>
            <button
              type="button"
              onClick={() => setRawEditorOpen((v) => !v)}
              className="min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-colors cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }}
            >
              {rawEditorOpen ? 'Hide Raw Editor' : 'Paste / Edit Raw CSV'}
            </button>
          </div>
        </div>

        <div
          className="flex flex-col justify-between space-y-4 rounded-3xl border p-5 lg:col-span-5"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
        >
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              Validation Summary
            </div>
            <p className="font-display text-[1.125rem] font-bold">
              {parsedCsv.rows.length > 0
                ? `${parsedCsv.rows.length} ready for upsert`
                : 'No file staged yet'}
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {parsedCsv.errors.length > 0
                ? `${parsedCsv.errors.length} row issue(s) need attention below before importing.`
                : 'Optional Khmer localization: nameKh & descriptionKh (stored for KH locale only).'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            {csvInput ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setCsvInput('');
                  setCsvFileName(null);
                  setImportError(null);
                  if (csvFileInputRef.current) csvFileInputRef.current.value = '';
                }}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </Button>
            ) : null}
            <Button
              size="sm"
              className="flex-1"
              disabled={parsedCsv.rows.length === 0 || importMutation.isPending}
              onClick={() => importMutation.mutate(parsedCsv.rows)}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {importMutation.isPending ? 'Importing…' : `Import ${parsedCsv.rows.length} Item${parsedCsv.rows.length === 1 ? '' : 's'}`}
              </span>
            </Button>
          </div>
        </div>
      </div>

      {rawEditorOpen ? (
        <textarea
          rows={6}
          value={csvInput}
          onChange={(e) => {
            setCsvInput(e.target.value);
            if (!e.target.value.trim()) setCsvFileName(null);
          }}
          placeholder="slug,name,description,categorySlug,categoryName,basePriceCents,temperatureMode,isAvailable,nameKh,descriptionKh"
          className="w-full rounded-2xl border p-3.5 font-mono text-xs"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)'
          }}
        />
      ) : null}

      {parsedCsv.errors.length > 0 ? (
        <div
          className="rounded-2xl border p-3.5 text-xs"
          style={{
            borderColor: 'var(--signal-danger)',
            backgroundColor: 'var(--signal-danger-bg)'
          }}
        >
          <p className="font-semibold">Row Validation Warnings:</p>
          <ul className="mt-1 list-disc pl-4">
            {parsedCsv.errors.slice(0, 6).map((msg, i) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {parsedCsv.rows.length > 0 ? (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            <span>Preview Staged Rows ({parsedCsv.rows.length})</span>
            {parsedCsv.rows.length > 20 ? <span>Showing first 20</span> : null}
          </div>
          <div className="max-h-72 overflow-auto rounded-2xl border" style={{ borderColor: 'var(--border-subtle)' }}>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}>
                  <th className="px-3.5 py-2.5 font-semibold">Slug</th>
                  <th className="px-3.5 py-2.5 font-semibold">English Name</th>
                  <th className="px-3.5 py-2.5 font-semibold">Category</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold">Price</th>
                  <th className="px-3.5 py-2.5 font-semibold">Mode &amp; Locale</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {parsedCsv.rows.slice(0, 20).map((row) => (
                  <tr key={row.slug}>
                    <td className="px-3.5 py-2 font-mono">{row.slug}</td>
                    <td className="px-3.5 py-2 font-semibold">{row.name}</td>
                    <td className="px-3.5 py-2">{row.categorySlug}</td>
                    <td className="px-3.5 py-2 text-right font-bold tabular-nums">{formatUsdCents(row.basePriceCents)}</td>
                    <td className="px-3.5 py-2">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span>{row.temperatureMode.replace(/_/g, ' ')}</span>
                        {row.nameKh ? (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[0.625rem] font-bold"
                            style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                          >
                            +KH
                          </span>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
