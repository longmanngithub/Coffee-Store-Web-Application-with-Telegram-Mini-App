import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import {
  formatUsdCents,
  TEMPERATURE_MODES,
  type ProductSummaryDto,
  type TemperatureMode
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

export function StaffMenuPage() {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const staffMenuQuery = useQuery({
    queryKey: ['staff-menu'],
    queryFn: () => api.staffMenu.list()
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductSummaryDto | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceDollars, setPriceDollars] = useState('4.50');
  const [temperatureMode, setTemperatureMode] = useState<TemperatureMode>('hot_and_iced');
  const [imagePath, setImagePath] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);

  if (staff?.role !== 'admin') {
    return (
      <ErrorBanner
        title="Administrator access required"
        message="Only Admin accounts can add, edit, or reprice menu drinks."
      />
    );
  }

  const data = staffMenuQuery.data;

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
      setFormError(err instanceof ApiClientError || err instanceof Error ? err.message : 'Save failed.');
    }
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.staffMenu.archiveProduct(id),
    onSuccess: () => {
      showToast('Drink archived from menu');
      setModalOpen(false);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : 'Unable to archive drink.');
    }
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
            Menu & Pricing Editor
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Manage prepared coffee beverages, USD prices, and image asset paths.
          </p>
        </div>

        <Button onClick={openCreateModal} disabled={!data}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Drink</span>
        </Button>
      </div>

      {staffMenuQuery.isLoading ? (
        <div
          className="h-64 animate-pulse rounded-2xl"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        />
      ) : null}

      {data ? (
        <div className="space-y-3">
          {data.products.map((product) => (
            <div
              key={product.id}
              className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{product.name}</span>
                  <span className="tabular-nums font-semibold">
                    {formatUsdCents(product.basePriceCents)}
                  </span>
                  {!product.isAvailable ? <SoldOutBadge /> : null}
                  {product.isArchived ? (
                    <span
                      className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
                      style={{ backgroundColor: 'var(--bg-subtle)' }}
                    >
                      Archived
                    </span>
                  ) : null}
                </div>
                <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  {product.categoryName} · {product.temperatureMode} · <code>{product.slug}</code>
                </div>
              </div>

              <Button size="sm" variant="secondary" onClick={() => openEditModal(product)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit</span>
              </Button>
            </div>
          ))}
        </div>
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
                    {m}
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
                loading={archiveMutation.isPending}
                onClick={() => archiveMutation.mutate(editing.id)}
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
    </div>
  );
}
