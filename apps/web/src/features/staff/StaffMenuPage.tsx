import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatUsdCents,
  TEMPERATURE_MODES,
  type ProductSummaryDto,
  type TemperatureMode
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

function formatTemperatureLabel(mode: TemperatureMode): string {
  switch (mode) {
    case 'hot_only':
      return 'Hot only';
    case 'iced_only':
      return 'Iced only';
    case 'hot_and_iced':
      return 'Hot · Iced';
  }
}

export function StaffMenuPage() {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const staffMenuQuery = useQuery({
    queryKey: ['staff-menu'],
    queryFn: () => api.staffMenu.list()
  });

  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductSummaryDto | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ProductSummaryDto | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceDollars, setPriceDollars] = useState('4.50');
  const [temperatureMode, setTemperatureMode] = useState<TemperatureMode>('hot_and_iced');
  const [imagePath, setImagePath] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  const data = staffMenuQuery.data;

  const filteredProducts = useMemo(() => {
    const list = data?.products ?? [];
    const q = searchTerm.trim().toLowerCase();
    return list.filter((p) => {
      if (selectedCategory !== 'all' && p.categorySlug !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });
  }, [data?.products, selectedCategory, searchTerm]);

  const stats = useMemo(() => {
    const list = (data?.products ?? []).filter((p) => !p.isArchived);
    const available = list.filter((p) => p.isAvailable).length;
    const soldOut = list.length - available;
    const avgPriceCents =
      list.length > 0
        ? Math.round(list.reduce((sum, p) => sum + p.basePriceCents, 0) / list.length)
        : 0;
    return { total: list.length, available, soldOut, avgPriceCents };
  }, [data?.products]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const basePriceCents = Math.round(Number(priceDollars) * 100);
      if (!Number.isFinite(basePriceCents) || basePriceCents < 0) {
        throw new Error('Enter a valid non-negative USD price.');
      }

      if (editing) {
        return api.staffMenu.updateProduct(editing.id, {
          categoryId,
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          imagePath: imagePath.trim() || null,
          basePriceCents,
          temperatureMode
        });
      }

      const bindings =
        data?.optionGroups
          .filter((g) => selectedGroupIds.includes(g.id))
          .map((g, idx) => ({
            optionGroupId: g.id,
            isRequired: g.isRequired,
            defaultOptionValueId: g.values[0]?.id ?? null,
            sortOrder: idx + 1
          })) ?? [];

      return api.staffMenu.createProduct({
        categoryId,
        slug: slug.trim(),
        name: name.trim(),
        description: description.trim(),
        imagePath: imagePath.trim() || null,
        basePriceCents,
        temperatureMode,
        optionGroupBindings: bindings
      });
    },
    onSuccess: () => {
      showToast(editing ? 'Drink updated' : 'Drink created');
      setModalOpen(false);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setFormError(
        err instanceof ApiClientError || err instanceof Error ? err.message : 'Save failed.'
      );
    }
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.staffMenu.archiveProduct(id),
    onSuccess: () => {
      showToast('Drink archived from menu');
      setArchiveTarget(null);
      setModalOpen(false);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : 'Unable to archive drink.');
    }
  });

  if (staff?.role !== 'admin') {
    return (
      <ErrorBanner
        title="Administrator access required"
        message="Only Admin accounts can add, edit, or reprice menu drinks."
      />
    );
  }

  function openCreateModal() {
    if (!data) return;
    setEditing(null);
    setName('');
    setSlug('');
    setDescription('');
    setCategoryId(data.categories[0]?.id ?? '');
    setPriceDollars('4.50');
    setTemperatureMode('hot_and_iced');
    setImagePath('/assets/drinks/');
    setSelectedGroupIds(data.optionGroups.map((g) => g.id));
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(product: ProductSummaryDto) {
    setEditing(product);
    setName(product.name);
    setSlug(product.slug);
    setDescription(product.description);
    setCategoryId(product.categoryId);
    setPriceDollars((product.basePriceCents / 100).toFixed(2));
    setTemperatureMode(product.temperatureMode);
    setImagePath(product.imagePath ?? '');
    setFormError(null);
    setModalOpen(true);
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            Menu & Pricing
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Manage prepared coffee beverages, USD prices, and drink artwork.
          </p>
        </div>

        <Button className="rounded-full" onClick={openCreateModal} disabled={!data}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Drink</span>
        </Button>
      </div>

      {/* Summary Metrics Strip */}
      {data ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatMiniCard label="Active Drinks" value={String(stats.total)} />
          <StatMiniCard
            label="In Stock"
            value={String(stats.available)}
            accent="var(--accent-primary)"
          />
          <StatMiniCard
            label="Sold Out"
            value={String(stats.soldOut)}
            accent={stats.soldOut > 0 ? 'var(--signal-danger)' : undefined}
          />
          <StatMiniCard
            label="Avg Base Price"
            value={formatUsdCents(stats.avgPriceCents)}
            accent="var(--price-accent)"
          />
        </div>
      ) : null}

      {/* Filter & Search Bar */}
      {data ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
            <FilterChip
              active={selectedCategory === 'all'}
              onClick={() => setSelectedCategory('all')}
            >
              All ({data.products.length})
            </FilterChip>
            {data.categories.map((cat) => (
              <FilterChip
                key={cat.id}
                active={selectedCategory === cat.slug}
                onClick={() => setSelectedCategory(cat.slug)}
              >
                {cat.name}
              </FilterChip>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search menu…"
              aria-label="Search menu items"
              className="min-h-[40px] w-full rounded-full pl-10 pr-8 text-[0.875rem]"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-primary)'
              }}
            />
            {searchTerm ? (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {staffMenuQuery.isLoading ? (
        <div
          className="h-64 animate-pulse rounded-3xl"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        />
      ) : null}

      {/* Redesigned Clean Grouped Menu Table/List */}
      {data ? (
        filteredProducts.length === 0 ? (
          <EmptyState
            title="No drinks match your filter"
            message="Try another category or clear your search."
          />
        ) : (
          <div
            className="surface-card divide-y overflow-hidden rounded-3xl"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="hidden grid-cols-12 items-center gap-4 px-5 py-3 text-[0.75rem] font-semibold uppercase tracking-wider md:grid"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              <div className="col-span-5">Drink</div>
              <div className="col-span-2">Category</div>
              <div className="col-span-2">Serving</div>
              <div className="col-span-1 text-right">Price</div>
              <div className="col-span-2 text-right">Action</div>
            </div>

            {filteredProducts.map((product) => (
              <div
                key={product.id}
                className="grid grid-cols-1 items-center gap-3 p-4 md:grid-cols-12 md:gap-4 md:px-5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex min-w-0 items-center gap-3.5 md:col-span-5">
                  <DrinkImage
                    src={product.imagePath}
                    alt={product.name}
                    className="h-14 w-14 shrink-0 rounded-xl"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[0.9375rem] font-bold">{product.name}</span>
                      {!product.isAvailable ? <SoldOutBadge /> : null}
                      {product.isArchived ? (
                        <span
                          className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                          style={{ backgroundColor: 'var(--bg-subtle)' }}
                        >
                          Archived
                        </span>
                      ) : null}
                    </div>
                    <p
                      className="mt-0.5 line-clamp-1 text-[0.8125rem]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {product.description}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 md:col-span-2">
                  <span
                    className="rounded-full px-2.5 py-1 text-[0.75rem] font-semibold"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    {product.categoryName}
                  </span>
                </div>

                <div className="text-[0.8125rem] md:col-span-2" style={{ color: 'var(--text-secondary)' }}>
                  {formatTemperatureLabel(product.temperatureMode)}
                </div>

                <div className="flex items-center justify-between md:col-span-3 md:justify-end md:gap-4">
                  <span
                    className="tabular-nums text-[1rem] font-extrabold"
                    style={{ color: 'var(--price-accent)' }}
                  >
                    {formatUsdCents(product.basePriceCents)}
                  </span>

                  <Button
                    size="sm"
                    variant="secondary"
                    className="rounded-full"
                    onClick={() => openEditModal(product)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      <ModalDialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? `Edit ${editing.name}` : 'Add Prepared Coffee Drink'}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-4"
        >
          {formError ? <ErrorBanner message={formError} /> : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="drink-name" className="block text-[0.8125rem] font-semibold">
                Name
              </label>
              <input
                id="drink-name"
                type="text"
                required
                value={name}
                onChange={(e) => {
                  const v = e.target.value;
                  setName(v);
                  if (!editing) {
                    setSlug(
                      v
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/(^-|-$)/g, '')
                    );
                  }
                }}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="drink-slug" className="block text-[0.8125rem] font-semibold">
                Slug
              </label>
              <input
                id="drink-slug"
                type="text"
                required
                pattern="[a-z0-9-]+"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="drink-desc" className="block text-[0.8125rem] font-semibold">
              Description
            </label>
            <textarea
              id="drink-desc"
              rows={2}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border p-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label htmlFor="drink-cat" className="block text-[0.8125rem] font-semibold">
                Category
              </label>
              <select
                id="drink-cat"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                {data?.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="drink-price" className="block text-[0.8125rem] font-semibold">
                Price (USD)
              </label>
              <input
                id="drink-price"
                type="number"
                step="0.05"
                min="0"
                required
                value={priceDollars}
                onChange={(e) => setPriceDollars(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="drink-temp" className="block text-[0.8125rem] font-semibold">
                Temperature
              </label>
              <select
                id="drink-temp"
                value={temperatureMode}
                onChange={(e) => setTemperatureMode(e.target.value as TemperatureMode)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                {TEMPERATURE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {formatTemperatureLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="drink-img" className="block text-[0.8125rem] font-semibold">
              Image Path (under apps/web/public)
            </label>
            <input
              id="drink-img"
              type="text"
              value={imagePath}
              onChange={(e) => setImagePath(e.target.value)}
              placeholder="/assets/drinks/caffe-latte.webp"
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          {!editing && data ? (
            <fieldset className="space-y-2">
              <legend className="text-[0.8125rem] font-semibold">Enabled Option Groups</legend>
              <div className="flex flex-wrap gap-2">
                {data.optionGroups.map((grp) => {
                  const checked = selectedGroupIds.includes(grp.id);
                  return (
                    <label
                      key={grp.id}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-[0.8125rem] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedGroupIds((prev) =>
                            checked ? prev.filter((id) => id !== grp.id) : [...prev, grp.id]
                          )
                        }
                      />
                      <span>{grp.name}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {editing && !editing.isArchived ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => setArchiveTarget(editing)}
              >
                Archive Drink
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={saveMutation.isPending} loadingLabel="Saving…">
                Save Changes
              </Button>
            </div>
          </div>
        </form>
      </ModalDialog>

      {/* Confirm Archive Drink Modal */}
      <ModalDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
        title={archiveTarget ? `Archive ${archiveTarget.name}?` : 'Archive Drink'}
        description="Archived drinks are hidden from customers and cannot be ordered. Existing order history is preserved."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setArchiveTarget(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={archiveMutation.isPending}
            loadingLabel="Archiving…"
            onClick={() => {
              if (archiveTarget) archiveMutation.mutate(archiveTarget.id);
            }}
          >
            Confirm Archive
          </Button>
        </div>
      </ModalDialog>
    </div>
  );
}

function StatMiniCard({
  label,
  value,
  accent
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="surface-card rounded-2xl p-4">
      <div className="text-[0.75rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </div>
      <div
        className="tabular-nums mt-1 text-[1.375rem] font-extrabold tracking-tight"
        style={{ color: accent ?? 'var(--text-primary)' }}
      >
        {value}
      </div>
    </div>
  );
}

function FilterChip({
  active,
  onClick,
  children
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-[36px] shrink-0 rounded-full px-3.5 py-1.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
      style={{
        backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-subtle)',
        color: active ? 'var(--on-accent)' : 'var(--text-primary)'
      }}
    >
      {children}
    </button>
  );
}
