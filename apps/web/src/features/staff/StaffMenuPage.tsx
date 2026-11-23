import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  formatUsdCents,
  hasPermission,
  TEMPERATURE_MODES,
  type CategoryDto,
  type OptionGroupDto,
  type TemperatureMode
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffMenuSkeleton } from '../../design-system/PageSkeletons.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError, type StaffMenuResponse } from '../../lib/apiClient.js';
import { ImageUploadField } from './ImageUploadField.js';
import { StaffCatalogTools } from './StaffCatalogTools.js';
import {
  getRealWorldDefaultValueId,
  isGroupLockedByTemp,
  OptionCatalogEditor,
  type GroupBindingDraft,
  type StaffOptionGroup
} from './OptionCatalogEditor.js';
import { useStaffAuth } from './StaffAuthContext.js';

type StaffMenuProduct = StaffMenuResponse['products'][number];

interface RecipePreset {
  id: string;
  label: string;
  hint: string;
  temperatureMode: TemperatureMode;
  enabledGroupCodes: string[];
  defaultValueCodes: Partial<Record<string, string>>;
}

const PRICE_PRESETS = ['3.00', '3.50', '4.50', '4.75', '5.25', '5.50'] as const;

const RECIPE_PRESETS: RecipePreset[] = [
  {
    id: 'espresso-shot',
    label: 'Espresso Shot',
    hint: 'Hot only · 0% · Add-ons',
    temperatureMode: 'hot_only',
    enabledGroupCodes: ['sweetness', 'addon'],
    defaultValueCodes: { sweetness: '0' }
  },
  {
    id: 'black-americano',
    label: 'Black / Americano',
    hint: 'Hot & Iced · No Milk default',
    temperatureMode: 'hot_and_iced',
    enabledGroupCodes: ['temperature', 'size', 'milk', 'sweetness', 'ice_level', 'addon'],
    defaultValueCodes: {
      temperature: 'hot',
      size: 'regular',
      milk: 'no_milk',
      sweetness: '0',
      ice_level: 'regular'
    }
  },
  {
    id: 'classic-milk',
    label: 'Classic Milk Coffee',
    hint: 'Hot & Iced · Whole Milk · 50%',
    temperatureMode: 'hot_and_iced',
    enabledGroupCodes: ['temperature', 'size', 'milk', 'sweetness', 'ice_level', 'addon'],
    defaultValueCodes: {
      temperature: 'hot',
      size: 'regular',
      milk: 'whole',
      sweetness: '50',
      ice_level: 'regular'
    }
  },
  {
    id: 'sweet-signature',
    label: 'Sweet Signature',
    hint: 'Iced default · Whole Milk · 100%',
    temperatureMode: 'hot_and_iced',
    enabledGroupCodes: ['temperature', 'size', 'milk', 'sweetness', 'ice_level', 'addon'],
    defaultValueCodes: {
      temperature: 'iced',
      size: 'regular',
      milk: 'whole',
      sweetness: '100',
      ice_level: 'regular'
    }
  },
  {
    id: 'cold-craft',
    label: 'Cold Craft',
    hint: 'Iced only · Oat Milk · 75%',
    temperatureMode: 'iced_only',
    enabledGroupCodes: ['size', 'milk', 'sweetness', 'ice_level', 'addon'],
    defaultValueCodes: {
      size: 'regular',
      milk: 'oat',
      sweetness: '75',
      ice_level: 'regular'
    }
  }
];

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

function buildPresetDrafts(
  optionGroups: StaffOptionGroup[],
  preset: RecipePreset
): Record<string, GroupBindingDraft> {
  const enabledSet = new Set(preset.enabledGroupCodes);
  const drafts: Record<string, GroupBindingDraft> = {};
  for (const grp of optionGroups) {
    const lockedOff = isGroupLockedByTemp(grp.code, preset.temperatureMode);
    drafts[grp.id] = {
      enabled: !lockedOff && enabledSet.has(grp.code),
      isRequired: grp.isRequired,
      defaultOptionValueId: getRealWorldDefaultValueId(grp, preset.defaultValueCodes[grp.code])
    };
  }
  return drafts;
}

function buildProductDrafts(
  optionGroups: StaffOptionGroup[],
  product: StaffMenuProduct
): Record<string, GroupBindingDraft> {
  const boundById = new Map<string, OptionGroupDto>(
    (product.optionGroups ?? []).map((g) => [g.id, g])
  );
  const hasExplicitBindings = Array.isArray(product.optionGroups);
  const drafts: Record<string, GroupBindingDraft> = {};

  for (const grp of optionGroups) {
    const lockedOff = isGroupLockedByTemp(grp.code, product.temperatureMode);
    const bound = boundById.get(grp.id);
    if (hasExplicitBindings) {
      drafts[grp.id] = {
        enabled: !lockedOff && Boolean(bound),
        isRequired: bound ? bound.isRequired : grp.isRequired,
        defaultOptionValueId:
          bound && grp.selectionType === 'single'
            ? (bound.defaultOptionValueId ?? getRealWorldDefaultValueId(grp))
            : getRealWorldDefaultValueId(grp)
      };
    } else {
      drafts[grp.id] = {
        enabled: !lockedOff,
        isRequired: grp.isRequired,
        defaultOptionValueId: getRealWorldDefaultValueId(grp)
      };
    }
  }
  return drafts;
}

function syncDraftsForTempMode(
  prev: Record<string, GroupBindingDraft>,
  optionGroups: StaffOptionGroup[],
  nextMode: TemperatureMode
): Record<string, GroupBindingDraft> {
  const next: Record<string, GroupBindingDraft> = { ...prev };
  for (const grp of optionGroups) {
    const current = next[grp.id] ?? {
      enabled: false,
      isRequired: grp.isRequired,
      defaultOptionValueId: getRealWorldDefaultValueId(grp)
    };
    if (nextMode === 'hot_only') {
      if (grp.code === 'temperature' || grp.code === 'ice_level') {
        next[grp.id] = { ...current, enabled: false };
      }
    } else if (nextMode === 'iced_only') {
      if (grp.code === 'temperature') {
        next[grp.id] = { ...current, enabled: false };
      } else if (grp.code === 'ice_level') {
        next[grp.id] = {
          ...current,
          enabled: true,
          isRequired: true,
          defaultOptionValueId:
            current.defaultOptionValueId ?? getRealWorldDefaultValueId(grp, 'regular')
        };
      }
    } else {
      if (grp.code === 'temperature') {
        next[grp.id] = {
          ...current,
          enabled: true,
          isRequired: true,
          defaultOptionValueId:
            current.defaultOptionValueId ?? getRealWorldDefaultValueId(grp, 'hot')
        };
      } else if (grp.code === 'ice_level') {
        next[grp.id] = {
          ...current,
          enabled: true,
          isRequired: true,
          defaultOptionValueId:
            current.defaultOptionValueId ?? getRealWorldDefaultValueId(grp, 'regular')
        };
      }
    }
  }
  return next;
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
  const [optionsModalOpen, setOptionsModalOpen] = useState(false);
  const [optionsModalTab, setOptionsModalTab] = useState<'groups' | 'categories'>('groups');
  const [activeSheetTab, setActiveSheetTab] = useState<'details' | 'options'>('details');
  const [slugEditorOpen, setSlugEditorOpen] = useState(false);
  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editCategoryName, setEditCategoryName] = useState('');

  const [editing, setEditing] = useState<StaffMenuProduct | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<StaffMenuProduct | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceDollars, setPriceDollars] = useState('4.50');
  const [temperatureMode, setTemperatureMode] = useState<TemperatureMode>('hot_and_iced');
  const [isAvailable, setIsAvailable] = useState(true);
  const [imagePath, setImagePath] = useState('');
  const [groupConfigs, setGroupConfigs] = useState<Record<string, GroupBindingDraft>>({});
  const [activePresetId, setActivePresetId] = useState<string | null>('classic-milk');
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

  const productsScroll = useInfiniteScroll(filteredProducts, {
    initialCount: 24,
    step: 24,
    resetKey: `${selectedCategory}:${searchTerm.trim().toLowerCase()}`
  });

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

  const enabledGroupsCount = useMemo(() => {
    if (!data) return 0;
    return data.optionGroups.filter(
      (g) => groupConfigs[g.id]?.enabled && !isGroupLockedByTemp(g.code, temperatureMode)
    ).length;
  }, [data, groupConfigs, temperatureMode]);

  const livePreviewSummary = useMemo(() => {
    if (!data) return '';
    const parts: string[] = [];
    if (temperatureMode === 'hot_only') parts.push('Hot');
    if (temperatureMode === 'iced_only') parts.push('Iced');

    let tempDefaultCode = temperatureMode === 'iced_only' ? 'iced' : 'hot';
    const tempGrp = data.optionGroups.find((g) => g.code === 'temperature');
    if (temperatureMode === 'hot_and_iced' && tempGrp && groupConfigs[tempGrp.id]?.enabled) {
      const val = tempGrp.values.find((v) => v.id === groupConfigs[tempGrp.id]?.defaultOptionValueId);
      if (val) tempDefaultCode = val.code;
    }

    let icedNote: string | null = null;
    for (const grp of data.optionGroups) {
      const cfg = groupConfigs[grp.id];
      if (!cfg?.enabled || isGroupLockedByTemp(grp.code, temperatureMode)) continue;
      if (grp.selectionType === 'single') {
        const val = grp.values.find((v) => v.id === cfg.defaultOptionValueId) ?? grp.values[0];
        if (!val) continue;
        if (
          grp.code === 'ice_level' &&
          temperatureMode === 'hot_and_iced' &&
          tempDefaultCode !== 'iced'
        ) {
          icedNote = `when Iced: ${val.label}`;
          continue;
        }
        parts.push(val.label);
      }
    }
    if (icedNote) parts.push(`(${icedNote})`);
    return parts.join(' · ');
  }, [data, groupConfigs, temperatureMode]);

  const previewCents = useMemo(() => {
    const parsed = Math.round(Number(priceDollars) * 100);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [priceDollars]);

  const createCategoryMutation = useMutation({
    mutationFn: () => api.staffMenu.createCategory({ name: newCategoryName.trim() }),
    onSuccess: (res) => {
      qc.setQueryData<StaffMenuResponse>(['staff-menu'], (prev) =>
        prev ? { ...prev, categories: [...prev.categories, res.category] } : prev
      );
      void qc.invalidateQueries({ queryKey: ['menu'] });
      setCategoryId(res.category.id);
      setNewCategoryName('');
      setNewCategoryOpen(false);
      showToast(`Created category "${res.category.name}"`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to create category.', 'error');
    }
  });

  const updateCategoryMutation = useMutation({
    mutationFn: (cat: CategoryDto) =>
      api.staffMenu.updateCategory(cat.id, { name: editCategoryName.trim() }),
    onSuccess: (res) => {
      qc.setQueryData<StaffMenuResponse>(['staff-menu'], (prev) =>
        prev
          ? {
              ...prev,
              categories: prev.categories.map((c) =>
                c.id === res.category.id ? res.category : c
              )
            }
          : prev
      );
      void qc.invalidateQueries({ queryKey: ['menu'] });
      setEditingCategoryId(null);
      showToast(`Renamed category to "${res.category.name}"`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to rename category.', 'error');
    }
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: (catId: string) => api.staffMenu.deleteCategory(catId),
    onSuccess: (_res, catId) => {
      qc.setQueryData<StaffMenuResponse>(['staff-menu'], (prev) => {
        if (!prev) return prev;
        const remaining = prev.categories.filter((c) => c.id !== catId);
        if (categoryId === catId && remaining[0]) {
          setCategoryId(remaining[0].id);
        }
        return { ...prev, categories: remaining };
      });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      showToast('Category deleted');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to delete category.', 'error');
    }
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const basePriceCents = Math.round(Number(priceDollars) * 100);
      if (!Number.isFinite(basePriceCents) || basePriceCents < 0) {
        throw new Error('Enter a valid non-negative USD price.');
      }

      const trimmedImg = imagePath.trim();
      const sanitizedImagePath = trimmedImg === '' ? null : trimmedImg;

      const optionGroupBindings =
        data?.optionGroups
          .filter((g) => groupConfigs[g.id]?.enabled && !isGroupLockedByTemp(g.code, temperatureMode))
          .map((g, idx) => {
            const cfg = groupConfigs[g.id]!;
            return {
              optionGroupId: g.id,
              isRequired: g.selectionType === 'multi' ? false : cfg.isRequired,
              defaultOptionValueId:
                g.selectionType === 'single'
                  ? (cfg.defaultOptionValueId ?? getRealWorldDefaultValueId(g))
                  : null,
              sortOrder: idx + 1
            };
          }) ?? [];

      if (editing) {
        return api.staffMenu.updateProduct(editing.id, {
          categoryId,
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          imagePath: sanitizedImagePath,
          basePriceCents,
          temperatureMode,
          isAvailable,
          optionGroupBindings
        });
      }

      return api.staffMenu.createProduct({
        categoryId,
        slug: slug.trim(),
        name: name.trim(),
        description: description.trim(),
        imagePath: sanitizedImagePath,
        basePriceCents,
        temperatureMode,
        isAvailable,
        optionGroupBindings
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

  const canManageCatalog =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.import_export', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.promotions.manage', staff?.roleKey);

  if (!canManageCatalog) {
    return (
      <ErrorBanner
        title="Administrator access required"
        message="Only Admin accounts can add, edit, or reprice menu drinks."
      />
    );
  }

  function openCreateModal() {
    if (!data) return;
    const defaultPreset = RECIPE_PRESETS.find((p) => p.id === 'classic-milk') ?? RECIPE_PRESETS[0]!;
    setEditing(null);
    setName('');
    setSlug('');
    setDescription('');
    setCategoryId(data.categories[0]?.id ?? '');
    setPriceDollars('4.50');
    setTemperatureMode(defaultPreset.temperatureMode);
    setIsAvailable(true);
    setImagePath('');
    setGroupConfigs(buildPresetDrafts(data.optionGroups, defaultPreset));
    setActivePresetId(defaultPreset.id);
    setActiveSheetTab('details');
    setSlugEditorOpen(false);
    setNewCategoryOpen(false);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(product: StaffMenuProduct) {
    if (!data) return;
    setEditing(product);
    setName(product.name);
    setSlug(product.slug);
    setDescription(product.description);
    setCategoryId(product.categoryId);
    setPriceDollars((product.basePriceCents / 100).toFixed(2));
    setTemperatureMode(product.temperatureMode);
    setIsAvailable(product.isAvailable);
    setImagePath(product.imagePath ?? '');
    setGroupConfigs(buildProductDrafts(data.optionGroups, product));
    setActivePresetId(null);
    setActiveSheetTab('details');
    setSlugEditorOpen(false);
    setNewCategoryOpen(false);
    setFormError(null);
    setModalOpen(true);
  }

  function applyPreset(preset: RecipePreset) {
    if (!data) return;
    setTemperatureMode(preset.temperatureMode);
    setGroupConfigs(buildPresetDrafts(data.optionGroups, preset));
    setActivePresetId(preset.id);
  }

  function handleTemperatureModeChange(nextMode: TemperatureMode) {
    setTemperatureMode(nextMode);
    setActivePresetId(null);
    if (data) {
      setGroupConfigs((prev) => syncDraftsForTempMode(prev, data.optionGroups, nextMode));
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            Menu & Pricing
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Manage coffee drinks, custom option groups, choices, pricing, and drink photos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <StaffCatalogTools
            categories={data?.categories ?? []}
            products={data?.products ?? []}
            disabled={!data}
          />
          <Button
            variant="secondary"
            className="rounded-full"
            onClick={() => {
              setOptionsModalTab('groups');
              setOptionsModalOpen(true);
            }}
            disabled={!data}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Customize Options</span>
          </Button>
          <Button className="rounded-full" onClick={openCreateModal} disabled={!data}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Drink</span>
          </Button>
        </div>
      </div>

      {/* Summary Metrics Strip */}
      {data ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatMiniCard index={0} label="Active Drinks" value={String(stats.total)} />
          <StatMiniCard
            index={1}
            label="In Stock"
            value={String(stats.available)}
            accent="var(--accent-primary)"
          />
          <StatMiniCard
            index={2}
            label="Sold Out"
            value={String(stats.soldOut)}
            accent={stats.soldOut > 0 ? 'var(--signal-danger)' : undefined}
          />
          <StatMiniCard
            index={3}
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

      {staffMenuQuery.isLoading ? <StaffMenuSkeleton showHeader={false} /> : null}

      {/* Menu Table/List */}
      {data ? (
        filteredProducts.length === 0 ? (
          <EmptyState
            title="No drinks match your filter"
            message="Try another category or clear your search."
          />
        ) : (
          <div
            className="animate-section-reveal surface-card divide-y overflow-hidden rounded-3xl"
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
              <div className="col-span-2">Serving & Recipe</div>
              <div className="col-span-1 text-right">Price</div>
              <div className="col-span-2 text-right">Action</div>
            </div>

            {productsScroll.visibleItems.map((product) => {
              const boundGroups = product.optionGroups ?? [];
              const milkGrp = boundGroups.find((g) => g.code === 'milk');
              const defaultMilk = milkGrp?.values.find((v) => v.id === milkGrp.defaultOptionValueId);

              return (
                <div
                  key={product.id}
                  className="grid grid-cols-1 items-center gap-3 p-4 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.015] md:grid-cols-12 md:gap-4 md:px-5"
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
                            className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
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

                  <div
                    className="space-y-1 text-[0.8125rem] md:col-span-2"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      {formatTemperatureLabel(product.temperatureMode)}
                    </div>
                    {boundGroups.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1 text-[0.75rem]">
                        <span
                          className="rounded-full px-2 py-0.5 font-medium"
                          style={{ backgroundColor: 'var(--bg-subtle)' }}
                        >
                          {boundGroups.length} options
                        </span>
                        {defaultMilk ? (
                          <span
                            className="rounded-full px-2 py-0.5 font-medium"
                            style={{
                              backgroundColor: 'var(--accent-tint)',
                              color: 'var(--accent-primary)'
                            }}
                          >
                            {defaultMilk.label}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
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
              );
            })}
            <InfiniteScrollSentinel
              hasMore={productsScroll.hasMore}
              remainingCount={productsScroll.remainingCount}
              sentinelRef={productsScroll.sentinelRef}
              onLoadMore={productsScroll.loadMore}
              itemLabel="items"
            />
          </div>
        )
      ) : null}

      {/* Apple-HIG Redesigned Modular Add / Edit Drink Sheet */}
      <ModalDialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        title={editing ? `Edit ${editing.name}` : 'New Prepared Drink'}
        description="Customize drink details, upload a photo, and tailor option groups and prices."
        maxWidthClass="max-w-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="space-y-5"
        >
          {formError ? <ErrorBanner message={formError} /> : null}

          {/* Top Segmented Control (Apple HIG progressive disclosure) */}
          <div
            role="tablist"
            aria-label="Drink editor sections"
            className="relative grid grid-cols-2 rounded-2xl p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                boxShadow: 'var(--shadow-card)',
                transform: activeSheetTab === 'options' ? 'translateX(100%)' : 'translateX(0%)'
              }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={activeSheetTab === 'details'}
              onClick={() => setActiveSheetTab('details')}
              className="relative z-10 min-h-[44px] rounded-xl px-3 text-[0.875rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer sm:min-h-[38px]"
              style={{
                color:
                  activeSheetTab === 'details' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              Drink &amp; Photo
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSheetTab === 'options'}
              onClick={() => setActiveSheetTab('options')}
              className="relative z-10 min-h-[44px] rounded-xl px-3 text-[0.875rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer sm:min-h-[38px]"
              style={{
                color:
                  activeSheetTab === 'options' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              Options &amp; Choices ({enabledGroupsCount})
            </button>
          </div>

          {/* Tab 1: Drink Details & Direct File Upload */}
          {activeSheetTab === 'details' ? (
            <div key="tab-details" className="animate-tab-panel space-y-5">
              {/* Direct File Uploader */}
              <ImageUploadField value={imagePath} drinkName={name} onChange={setImagePath} />

              {/* Identity & Stock */}
              <section
                className="animate-section-reveal space-y-4 rounded-2xl border p-4"
                style={{ borderColor: 'var(--border-subtle)', animationDelay: '40ms' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="drink-name" className="text-[0.875rem] font-semibold">
                    Drink Name
                  </label>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isAvailable}
                    onClick={() => setIsAvailable((v) => !v)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer sm:min-h-[36px]"
                    style={{
                      backgroundColor: isAvailable
                        ? 'var(--signal-ready-bg)'
                        : 'var(--signal-danger-bg)',
                      color: isAvailable ? 'var(--signal-ready)' : 'var(--signal-danger)'
                    }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: isAvailable
                          ? 'var(--signal-ready)'
                          : 'var(--signal-danger)'
                      }}
                      aria-hidden="true"
                    />
                    <span>{isAvailable ? 'In Stock (Visible)' : 'Sold Out'}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  <input
                    id="drink-name"
                    type="text"
                    required
                    placeholder="e.g. Kampot Sea Salt Latte"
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
                    className="min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      Link: <code className="font-mono-ticket">/drink/{slug || '…'}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSlugEditorOpen((v) => !v)}
                      className="min-h-[36px] text-[0.75rem] font-semibold hover:underline cursor-pointer"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {slugEditorOpen ? 'Hide link slug' : 'Customize link'}
                    </button>
                  </div>

                  {slugEditorOpen ? (
                    <div className="animate-disclosure space-y-1 pt-1">
                      <label htmlFor="drink-slug" className="block text-[0.75rem] font-semibold">
                        URL Slug
                      </label>
                      <input
                        id="drink-slug"
                        type="text"
                        required
                        pattern="[a-z0-9-]+"
                        placeholder="kampot-sea-salt-latte"
                        value={slug}
                        onChange={(e) => setSlug(e.target.value)}
                        className="font-mono-ticket min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      />
                    </div>
                  ) : null}
                </div>

                {/* Category + Inline New Category */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="drink-cat" className="text-[0.875rem] font-semibold">
                      Menu Category
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewCategoryOpen((v) => !v)}
                      className="inline-flex min-h-[36px] items-center gap-1 text-[0.8125rem] font-semibold hover:underline cursor-pointer"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>New Category</span>
                    </button>
                  </div>

                  <AnimatedSelect
                    id="drink-cat"
                    value={categoryId}
                    onChange={setCategoryId}
                    options={(data?.categories ?? []).map((c) => ({
                      value: c.id,
                      label: c.name
                    }))}
                  />

                  {newCategoryOpen ? (
                    <div
                      className="animate-disclosure flex flex-col gap-2 rounded-xl border p-3 sm:flex-row sm:items-center"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        borderColor: 'var(--border-subtle)'
                      }}
                    >
                      <input
                        type="text"
                        aria-label="New category name"
                        placeholder="e.g. Matcha & Tea"
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        className="min-h-[42px] flex-1 rounded-xl border px-3 text-[0.875rem]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      />
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setNewCategoryOpen(false);
                            setNewCategoryName('');
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!newCategoryName.trim()}
                          loading={createCategoryMutation.isPending}
                          onClick={() => createCategoryMutation.mutate()}
                        >
                          Add Category
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Description */}
                <div className="space-y-1.5">
                  <label htmlFor="drink-desc" className="block text-[0.875rem] font-semibold">
                    Tasting Notes &amp; Description
                  </label>
                  <textarea
                    id="drink-desc"
                    rows={2}
                    required
                    placeholder="Describe espresso base, milk texture, and flavor notes…"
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
              </section>

              {/* Base Price & Serving Temperature */}
              <section
                className="space-y-4 rounded-2xl border p-4"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="space-y-2">
                  <label htmlFor="drink-price" className="block text-[0.875rem] font-semibold">
                    Base Price (USD)
                  </label>
                  <input
                    id="drink-price"
                    type="number"
                    step="0.05"
                    min="0"
                    required
                    value={priceDollars}
                    onChange={(e) => setPriceDollars(e.target.value)}
                    className="tabular-nums min-h-[44px] w-full rounded-xl border px-3.5 text-[0.9375rem]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {PRICE_PRESETS.map((presetPrice) => (
                      <button
                        key={presetPrice}
                        type="button"
                        onClick={() => setPriceDollars(presetPrice)}
                        className="tabular-nums min-h-[38px] rounded-full px-3 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                        style={{
                          backgroundColor:
                            priceDollars === presetPrice
                              ? 'var(--accent-primary)'
                              : 'var(--bg-subtle)',
                          color:
                            priceDollars === presetPrice ? 'var(--on-accent)' : 'var(--text-primary)'
                        }}
                      >
                        ${presetPrice}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Apple HIG Equal-Width Text-Only Segmented Control */}
                <div className="space-y-2">
                  <div className="text-[0.875rem] font-semibold">Serving Temperature</div>
                  <div
                    className="relative grid grid-cols-3 rounded-2xl p-1"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                    role="group"
                    aria-label="Serving Temperature"
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        boxShadow: 'var(--shadow-card)',
                        transform: `translateX(${Math.max(0, TEMPERATURE_MODES.indexOf(temperatureMode)) * 100}%)`
                      }}
                    />
                    {TEMPERATURE_MODES.map((m) => {
                      const active = temperatureMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleTemperatureModeChange(m)}
                          className="relative z-10 min-h-[44px] rounded-xl px-2 text-[0.8125rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer sm:min-h-[38px]"
                          style={{
                            color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {formatTemperatureLabel(m)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>
          ) : (
            /* Tab 2: Modular Option Groups, Choices & Prices */
            <div key="tab-options" className="animate-tab-panel space-y-5">
              {/* Quick Recipe Templates */}
              <div className="space-y-2">
                <div
                  className="text-[0.75rem] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Quick Recipe Templates
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {RECIPE_PRESETS.map((preset) => {
                    const active = activePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className="min-h-[44px] rounded-2xl border px-3.5 py-2.5 text-left transition-all cursor-pointer active:scale-[0.98]"
                        style={{
                          backgroundColor: active ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                          borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)'
                        }}
                      >
                        <div
                          className="text-[0.875rem] font-bold"
                          style={{
                            color: active ? 'var(--accent-primary)' : 'var(--text-primary)'
                          }}
                        >
                          {preset.label}
                        </div>
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {preset.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {data ? (
                <OptionCatalogEditor
                  mode="drink"
                  optionGroups={data.optionGroups}
                  temperatureMode={temperatureMode}
                  groupConfigs={groupConfigs}
                  onChangeGroupConfig={(groupId, next) => {
                    setActivePresetId(null);
                    setGroupConfigs((prev) => ({ ...prev, [groupId]: next }));
                  }}
                  onGroupCreated={(created) => {
                    setGroupConfigs((prev) => ({
                      ...prev,
                      [created.id]: {
                        enabled: true,
                        isRequired: created.isRequired,
                        defaultOptionValueId: null
                      }
                    }));
                  }}
                  onGroupDeleted={(groupId) => {
                    setGroupConfigs((prev) => {
                      const next = { ...prev };
                      delete next[groupId];
                      return next;
                    });
                  }}
                  onValueDeleted={(groupId, valueId) => {
                    const grp = data.optionGroups.find((g) => g.id === groupId);
                    const cfg = groupConfigs[groupId];
                    if (grp && cfg && cfg.defaultOptionValueId === valueId) {
                      const nextDefault = grp.values.find((v) => v.id !== valueId)?.id ?? null;
                      setGroupConfigs((prev) => ({
                        ...prev,
                        [groupId]: { ...cfg, defaultOptionValueId: nextDefault }
                      }));
                    }
                  }}
                />
              ) : null}
            </div>
          )}

          {/* Live Customer Cup Ticket Preview Bar + Actions */}
          <div
            className="space-y-3 rounded-2xl border p-4"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div
                  className="text-[0.75rem] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Customer Default Cup Preview
                </div>
                <div
                  key={livePreviewSummary || 'default-preview'}
                  className="animate-pop truncate text-[0.875rem] font-semibold"
                >
                  {name.trim() || 'Untitled Drink'}
                  {livePreviewSummary ? ` · ${livePreviewSummary}` : ''}
                </div>
              </div>
              <div
                key={previewCents}
                className="animate-pop tabular-nums text-[1.125rem] font-extrabold"
                style={{ color: 'var(--price-accent)' }}
              >
                {formatUsdCents(previewCents)}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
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
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={saveMutation.isPending} loadingLabel="Saving…">
                  {editing ? 'Save Drink Changes' : 'Create Drink'}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </ModalDialog>

      {/* Standalone Global Option Groups & Categories Manager */}
      <ModalDialog
        open={optionsModalOpen}
        onOpenChange={setOptionsModalOpen}
        title="Customize Menu Options"
        description="Add, rename, reprice, or remove option groups, drink choices, and categories across your menu."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div
            role="tablist"
            aria-label="Global option manager sections"
            className="relative grid grid-cols-2 rounded-2xl p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xl transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                boxShadow: 'var(--shadow-card)',
                transform:
                  optionsModalTab === 'categories' ? 'translateX(100%)' : 'translateX(0%)'
              }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={optionsModalTab === 'groups'}
              onClick={() => setOptionsModalTab('groups')}
              className="relative z-10 min-h-[44px] rounded-xl px-3 text-[0.875rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer sm:min-h-[38px]"
              style={{
                color:
                  optionsModalTab === 'groups' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              Option Groups &amp; Choices
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={optionsModalTab === 'categories'}
              onClick={() => setOptionsModalTab('categories')}
              className="relative z-10 min-h-[44px] rounded-xl px-3 text-[0.875rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer sm:min-h-[38px]"
              style={{
                color:
                  optionsModalTab === 'categories'
                    ? 'var(--text-primary)'
                    : 'var(--text-secondary)'
              }}
            >
              Categories ({data?.categories.length ?? 0})
            </button>
          </div>

          {optionsModalTab === 'groups' && data ? (
            <div key="modal-groups" className="animate-tab-panel">
              <OptionCatalogEditor mode="global" optionGroups={data.optionGroups} />
            </div>
          ) : data ? (
            <div key="modal-categories" className="animate-tab-panel space-y-3">
              <div className="space-y-2">
                {data.categories.map((cat, idx) => (
                  <div
                    key={cat.id}
                    className="animate-card-reveal flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 transition-all duration-150"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                      animationDelay: `${Math.min(idx * 35, 175)}ms`
                    }}
                  >
                    {editingCategoryId === cat.id ? (
                      <div className="animate-disclosure flex flex-1 flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editCategoryName}
                          onChange={(e) => setEditCategoryName(e.target.value)}
                          className="min-h-[40px] flex-1 rounded-xl border px-3 text-[0.875rem]"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)'
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={!editCategoryName.trim()}
                          loading={updateCategoryMutation.isPending}
                          onClick={() => updateCategoryMutation.mutate(cat)}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => setEditingCategoryId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <div className="text-[0.9375rem] font-semibold">{cat.name}</div>
                          <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            {data.products.filter((p) => p.categoryId === cat.id && !p.isArchived).length}{' '}
                            active drinks
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label={`Rename ${cat.name}`}
                            onClick={() => {
                              setEditingCategoryId(cat.id);
                              setEditCategoryName(cat.name);
                            }}
                            className="flex h-11 w-11 items-center justify-center rounded-xl transition-all duration-150 active:scale-[0.94] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${cat.name}`}
                            onClick={() => deleteCategoryMutation.mutate(cat.id)}
                            className="flex h-11 w-11 items-center justify-center rounded-xl transition-all duration-150 active:scale-[0.94] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                            style={{ color: 'var(--signal-danger)' }}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>

              <div
                className="flex flex-col gap-2 rounded-2xl border p-3.5 sm:flex-row sm:items-center"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)'
                }}
              >
                <input
                  type="text"
                  placeholder="New category name (e.g. Matcha & Tea)"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  className="min-h-[42px] flex-1 rounded-xl border px-3 text-[0.875rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
                <Button
                  type="button"
                  disabled={!newCategoryName.trim()}
                  loading={createCategoryMutation.isPending}
                  onClick={() => createCategoryMutation.mutate()}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Add Category</span>
                </Button>
              </div>
            </div>
          ) : null}
        </div>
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
  index = 0,
  label,
  value,
  accent
}: {
  index?: number;
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div
      className="animate-card-reveal surface-card rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-0.5"
      style={{ animationDelay: `${index * 45}ms` }}
    >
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
      className="min-h-[38px] shrink-0 rounded-full px-3.5 py-1.5 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
      style={{
        backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-subtle)',
        color: active ? 'var(--on-accent)' : 'var(--text-primary)'
      }}
    >
      {children}
    </button>
  );
}
