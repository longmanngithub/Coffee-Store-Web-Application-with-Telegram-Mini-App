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
import { useMemo, useState } from 'react';
import {
  hasPermission,
  type PromoBannerDto,
  type TemperatureMode
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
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

export function StaffCatalogTools({
  categories,
  products,
  disabled = false
}: {
  categories: CatalogToolCategoryItem[];
  products: CatalogToolProductItem[];
  disabled?: boolean;
}) {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canImportExport =
    hasPermission(staff?.permissions, 'catalog.import_export', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);
  const canReorder = hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);
  const canManageBanners =
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey);

  // CSV Import state
  const [importOpen, setImportOpen] = useState(false);
  const [csvInput, setCsvInput] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Drag-and-drop Reorder state
  const [reorderOpen, setReorderOpen] = useState(false);
  const [reorderKind, setReorderKind] = useState<'products' | 'categories'>('products');
  const [orderedProducts, setOrderedProducts] = useState<CatalogToolProductItem[]>([]);
  const [orderedCategories, setOrderedCategories] = useState<CatalogToolCategoryItem[]>([]);
  const [reorderError, setReorderError] = useState<string | null>(null);

  // Promo Banners state
  const [bannersOpen, setBannersOpen] = useState(false);
  const [editingBannerId, setEditingBannerId] = useState<string | null>(null);
  const [bannerSlug, setBannerSlug] = useState('');
  const [bannerAlt, setBannerAlt] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerCtaLabel, setBannerCtaLabel] = useState('Order now');
  const [bannerCtaAriaLabel, setBannerCtaAriaLabel] = useState('Order featured menu item');
  const [bannerTheme, setBannerTheme] = useState<'espresso' | 'cream'>('espresso');
  const [bannerActionType, setBannerActionType] = useState<'category' | 'link'>('category');
  const [bannerActionTarget, setBannerActionTarget] = useState('');
  const [bannerImagePath, setBannerImagePath] = useState('');
  const [bannerStartsAt, setBannerStartsAt] = useState('');
  const [bannerEndsAt, setBannerEndsAt] = useState('');
  const [bannerIsActive, setBannerIsActive] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const parsedCsv = useMemo(() => {
    if (!csvInput.trim()) return { rows: [], errors: [] };
    return parseCatalogCsvText(csvInput);
  }, [csvInput]);

  const bannersQuery = useQuery({
    queryKey: ['staff-banners'],
    queryFn: () => api.staffMenu.listBanners(),
    enabled: bannersOpen && canManageBanners
  });

  const importMutation = useMutation({
    mutationFn: (rows: CatalogCsvRow[]) => api.staffMenu.importCatalog(rows),
    onSuccess: (res) => {
      showToast(`Imported ${res.createdCount} created, ${res.updatedCount} updated`);
      setImportOpen(false);
      setCsvInput('');
      setImportError(null);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setImportError(err instanceof ApiClientError ? err.message : 'Unable to import CSV rows.');
    }
  });

  const reorderMutation = useMutation({
    mutationFn: (payload: { kind: 'categories' | 'products' | 'banners'; orderedIds: string[] }) =>
      api.staffMenu.reorder(payload),
    onSuccess: () => {
      showToast('Menu display order saved');
      setReorderOpen(false);
      setReorderError(null);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setReorderError(err instanceof ApiClientError ? err.message : 'Unable to save order.');
    }
  });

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

  function openReorderModal() {
    setOrderedProducts(
      [...products].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    );
    setOrderedCategories(
      [...categories].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name))
    );
    setReorderError(null);
    setReorderOpen(true);
  }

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

  if (!canImportExport && !canReorder && !canManageBanners) {
    return null;
  }

  const activeItems = reorderKind === 'products' ? orderedProducts : orderedCategories;

  return (
    <>
      {canReorder ? (
        <Button
          variant="secondary"
          className="rounded-full"
          onClick={openReorderModal}
          disabled={disabled}
        >
          <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
          <span>Reorder</span>
        </Button>
      ) : null}

      {canManageBanners ? (
        <Button
          variant="secondary"
          className="rounded-full"
          onClick={() => {
            resetBannerForm();
            setBannersOpen(true);
          }}
          disabled={disabled}
        >
          <Megaphone className="h-4 w-4" aria-hidden="true" />
          <span>Banners</span>
        </Button>
      ) : null}

      {canImportExport ? (
        <>
          <Button
            variant="secondary"
            className="rounded-full"
            onClick={() => void handleExportCsv()}
            disabled={disabled || exporting}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
          </Button>
          <Button
            variant="secondary"
            className="rounded-full"
            onClick={() => {
              setImportError(null);
              setImportOpen(true);
            }}
            disabled={disabled}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Import CSV</span>
          </Button>
        </>
      ) : null}

      {/* Bulk CSV Import Modal */}
      <ModalDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        title="Import Catalog CSV"
        description="Upload or paste bilingual catalog rows exported from Kampot Coffee CSV format."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          {importError ? <ErrorBanner message={importError} /> : null}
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
                backgroundColor: 'var(--bg-subtle)',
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

          {parsedCsv.rows.length > 0 ? (
            <p className="text-sm font-medium">
              Ready to upsert {parsedCsv.rows.length} product rows.
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={parsedCsv.rows.length === 0 || importMutation.isPending}
              onClick={() => importMutation.mutate(parsedCsv.rows)}
            >
              {importMutation.isPending ? 'Importing...' : `Import ${parsedCsv.rows.length} rows`}
            </Button>
          </div>
        </div>
      </ModalDialog>

      {/* Drag-and-drop Reorder Modal */}
      <ModalDialog
        open={reorderOpen}
        onOpenChange={setReorderOpen}
        title="Reorder Menu Items"
        description="Drag handles or use the arrow buttons to update storefront display sequence."
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-4">
          {reorderError ? <ErrorBanner message={reorderError} /> : null}

          <div className="flex gap-2 border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setReorderKind('products')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer ${
                reorderKind === 'products' ? 'bg-black/10 dark:bg-white/10' : ''
              }`}
            >
              Products ({orderedProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setReorderKind('categories')}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium cursor-pointer ${
                reorderKind === 'categories' ? 'bg-black/10 dark:bg-white/10' : ''
              }`}
            >
              Categories ({orderedCategories.length})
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

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReorderOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={activeItems.length === 0 || reorderMutation.isPending}
              onClick={() =>
                reorderMutation.mutate({
                  kind: reorderKind,
                  orderedIds: activeItems.map((i) => i.id)
                })
              }
            >
              {reorderMutation.isPending ? 'Saving...' : 'Save display order'}
            </Button>
          </div>
        </div>
      </ModalDialog>

      {/* Storefront Promo Banners Modal */}
      <ModalDialog
        open={bannersOpen}
        onOpenChange={setBannersOpen}
        title="Storefront Promo Banners"
        description="Manage merchant-scoped hero carousel slides with optional active schedules."
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-5">
          {bannerError ? <ErrorBanner message={bannerError} /> : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide">
                Existing Banners ({bannersQuery.data?.banners.length ?? 0})
              </h3>
              {editingBannerId ? (
                <button
                  type="button"
                  onClick={resetBannerForm}
                  className="text-xs font-medium underline cursor-pointer"
                >
                  New banner instead
                </button>
              ) : null}
            </div>

            {bannersQuery.isLoading ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                Loading banners...
              </p>
            ) : (bannersQuery.data?.banners ?? []).length === 0 ? (
              <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                No custom promo banners yet. Create one below.
              </p>
            ) : (
              <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                {(bannersQuery.data?.banners ?? []).map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {b.alt}{' '}
                        <span className="font-mono text-xs opacity-70">({b.slug})</span>
                      </p>
                      <p className="truncate text-xs" style={{ color: 'var(--text-secondary)' }}>
                        CTA: {b.ctaLabel} · Target: {b.actionType}:{b.actionTarget} ·{' '}
                        {b.isActive ? 'Active' : 'Hidden'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button variant="secondary" onClick={() => loadBannerForEdit(b)}>
                        Edit
                      </Button>
                      <Button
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
            className="grid gap-3 rounded-2xl border p-4 sm:grid-cols-2"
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
                className="w-full rounded-xl border px-3 py-2 text-sm"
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
                className="w-full rounded-xl border px-3 py-2 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Optional Badge Subtitle</label>
              <input
                value={bannerSubtitle}
                onChange={(e) => setBannerSubtitle(e.target.value)}
                placeholder="Limited April Roast"
                className="w-full rounded-xl border px-3 py-2 text-sm"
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
                className="w-full rounded-xl border px-3 py-2 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Action Type & Theme</label>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={bannerActionType}
                  onChange={(e) => setBannerActionType(e.target.value as 'category' | 'link')}
                  className="rounded-xl border px-2.5 py-2 text-sm"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)'
                  }}
                >
                  <option value="category">Category filter</option>
                  <option value="link">Internal link</option>
                </select>
                <select
                  value={bannerTheme}
                  onChange={(e) => setBannerTheme(e.target.value as 'espresso' | 'cream')}
                  className="rounded-xl border px-2.5 py-2 text-sm"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)'
                  }}
                >
                  <option value="espresso">Espresso dark CTA</option>
                  <option value="cream">Cream light CTA</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Target Category Slug or URL</label>
              <input
                required
                value={bannerActionTarget}
                onChange={(e) => setBannerActionTarget(e.target.value)}
                placeholder="signature-coffee"
                className="w-full rounded-xl border px-3 py-2 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Schedule Start (optional)</label>
              <input
                type="datetime-local"
                value={bannerStartsAt}
                onChange={(e) => setBannerStartsAt(e.target.value)}
                className="w-full rounded-xl border px-3 py-2 text-sm"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium">Schedule End (optional)</label>
              <input
                type="datetime-local"
                value={bannerEndsAt}
                onChange={(e) => setBannerEndsAt(e.target.value)}
                className="w-full rounded-xl border px-3 py-2 text-sm"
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

            <div className="flex items-center justify-between gap-2 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={bannerIsActive}
                  onChange={(e) => setBannerIsActive(e.target.checked)}
                />
                <span>Active on storefront</span>
              </label>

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
      </ModalDialog>
    </>
  );
}

