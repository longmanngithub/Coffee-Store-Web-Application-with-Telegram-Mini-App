import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, LayoutGrid, ListChecks, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  ALLERGEN_TAGS,
  ALLERGEN_TAG_LABELS,
  DIETARY_TAGS,
  DIETARY_TAG_LABELS,
  RECIPE_UNITS,
  formatUsdCents,
  hasPermission,
  TEMPERATURE_MODES,
  type AllergenTag,
  type CategoryDto,
  type DietaryTag,
  type OptionGroupDto,
  type RecipeUnit,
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
import { useI18n } from '../../lib/i18n.js';
import { ImageUploadField } from './ImageUploadField.js';
import {
  CatalogBannersPanel,
  CatalogCsvPanel,
  CatalogReorderPanel
} from './StaffCatalogTools.js';
import {
  CommerceCombosAndCollectionsPanel,
  CommerceMediaLibraryPanel,
  CommercePricingAndPromosPanel
} from './StaffCommerceTools.js';
import {
  getRealWorldDefaultValueId,
  isGroupLockedByTemp,
  OptionCatalogEditor,
  type GroupBindingDraft,
  type StaffOptionGroup
} from './OptionCatalogEditor.js';
import { useStaffAuth } from './StaffAuthContext.js';
import {
  StaffMetricCard,
  StaffPageHeader,
  StaffSubTabs
} from '../../design-system/StaffLayoutPrimitives.js';

type StaffMenuProduct = StaffMenuResponse['products'][number];

interface RecipeItemDraft {
  ingredientName: string;
  ingredientCode: string;
  quantityPerUnit: string;
  unit: RecipeUnit;
}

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
  const { locale } = useI18n();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const staffMenuQuery = useQuery({
    queryKey: ['staff-menu'],
    queryFn: () => api.staffMenu.list()
  });

  const [menuTab, setMenuTab] = useState<
    'items' | 'options' | 'banners_combos' | 'pricing_promos' | 'import_media'
  >('items');
  const [itemsLayout, setItemsLayout] = useState<'grid' | 'list'>('grid');
  const [bannersCombosSubTab, setBannersCombosSubTab] = useState<'banners' | 'combos'>('combos');
  const [importMediaSubTab, setImportMediaSubTab] = useState<'csv' | 'media'>('csv');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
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
  const [hiddenBranchIds, setHiddenBranchIds] = useState<Set<string>>(() => new Set());
  const [branchVisibilityOpen, setBranchVisibilityOpen] = useState(false);
  const [branchFilter, setBranchFilter] = useState('');
  const [allergens, setAllergens] = useState<AllergenTag[]>([]);
  const [dietaryTags, setDietaryTags] = useState<DietaryTag[]>([]);
  const [allergenClaimStatus, setAllergenClaimStatus] = useState<'unreviewed' | 'merchant_verified'>(
    'unreviewed'
  );
  const [availableFromTime, setAvailableFromTime] = useState('');
  const [availableUntilTime, setAvailableUntilTime] = useState('');
  const [recipeItems, setRecipeItems] = useState<RecipeItemDraft[]>([]);
  const [allergensWindowOpen, setAllergensWindowOpen] = useState(false);
  const [recipeSectionOpen, setRecipeSectionOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const data = staffMenuQuery.data;

  const activeLocations = useMemo(
    () => [...(data?.locations ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [data?.locations]
  );

  const hiddenBranchIdsByProductId = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const ov of data?.branchOverrides ?? []) {
      if (ov.isAvailable === false) {
        let set = map.get(ov.productId);
        if (!set) {
          set = new Set<string>();
          map.set(ov.productId, set);
        }
        set.add(ov.branchId);
      }
    }
    return map;
  }, [data?.branchOverrides]);

  const canManageBranchOverrides =
    staff?.role === 'admin' ||
    hasPermission(staff?.permissions, 'merchant.branches.overrides', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.write', staff?.roleKey) ||
    hasPermission(staff?.permissions, 'catalog.availability.toggle', staff?.roleKey);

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

      const trimmedFrom = availableFromTime.trim();
      const trimmedUntil = availableUntilTime.trim();
      if (Boolean(trimmedFrom) !== Boolean(trimmedUntil)) {
        throw new Error(
          'Provide both Available From and Available Until times (HH:MM), or leave both blank.'
        );
      }

      const normalizedRecipeItems = recipeItems
        .filter((r) => r.ingredientName.trim() && Number(r.quantityPerUnit) > 0)
        .map((r, idx) => ({
          ingredientCode:
            r.ingredientCode.trim() ||
            r.ingredientName
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_+|_+$/g, '') ||
            `ingredient_${idx + 1}`,
          ingredientName: r.ingredientName.trim(),
          unit: r.unit,
          quantityPerUnit: Number(r.quantityPerUnit),
          sortOrder: idx + 1
        }));

      const shouldSendAllergens =
        allergens.length > 0 || (editing?.allergens?.length ?? 0) > 0;
      const shouldSendDietary =
        dietaryTags.length > 0 || (editing?.dietaryTags?.length ?? 0) > 0;
      const shouldSendWindow =
        Boolean(trimmedFrom || trimmedUntil) ||
        Boolean(editing?.availableFromTime || editing?.availableUntilTime);
      const shouldSendRecipes =
        normalizedRecipeItems.length > 0 || (editing?.recipeItems?.length ?? 0) > 0;

      const shouldSendClaimStatus =
        allergenClaimStatus === 'merchant_verified' ||
        editing?.allergenClaimStatus === 'merchant_verified';

      const payload = {
        categoryId,
        slug: slug.trim(),
        name: name.trim(),
        description: description.trim(),
        imagePath: sanitizedImagePath,
        basePriceCents,
        temperatureMode,
        isAvailable,
        optionGroupBindings,
        ...(shouldSendAllergens ? { allergens } : {}),
        ...(shouldSendDietary ? { dietaryTags } : {}),
        ...(shouldSendClaimStatus ? { allergenClaimStatus } : {}),
        ...(shouldSendWindow
          ? {
              availableFromTime: trimmedFrom || null,
              availableUntilTime: trimmedUntil || null
            }
          : {}),
        ...(shouldSendRecipes ? { recipeItems: normalizedRecipeItems } : {})
      };

      const saved = editing
        ? await api.staffMenu.updateProduct(editing.id, payload)
        : await api.staffMenu.createProduct(payload);

      const initialHidden = editing
        ? (hiddenBranchIdsByProductId.get(editing.id) ?? new Set<string>())
        : new Set<string>();
      const changedLocations = activeLocations.filter(
        (loc) => hiddenBranchIds.has(loc.id) !== initialHidden.has(loc.id)
      );
      if (canManageBranchOverrides && changedLocations.length > 0) {
        await Promise.all(
          changedLocations.map((loc) =>
            api.staffMenu.setBranchProductOverride(loc.id, saved.product.id, {
              isAvailable: hiddenBranchIds.has(loc.id) ? false : null
            })
          )
        );
      }

      return saved;
    },
    onSuccess: () => {
      showToast(editing ? 'Drink updated' : 'Drink created');
      setModalOpen(false);
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
      void qc.invalidateQueries({ queryKey: ['product'] });
      void qc.invalidateQueries({ queryKey: ['cart'] });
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
    setHiddenBranchIds(new Set());
    setBranchVisibilityOpen(false);
    setBranchFilter('');
    setAllergens([]);
    setDietaryTags([]);
    setAllergenClaimStatus('unreviewed');
    setAvailableFromTime('');
    setAvailableUntilTime('');
    setRecipeItems([]);
    setAllergensWindowOpen(false);
    setRecipeSectionOpen(false);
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
    setHiddenBranchIds(new Set(hiddenBranchIdsByProductId.get(product.id) ?? []));
    setBranchVisibilityOpen(false);
    setBranchFilter('');
    setAllergens([...(product.allergens ?? [])]);
    setDietaryTags([...(product.dietaryTags ?? [])]);
    setAllergenClaimStatus(product.allergenClaimStatus ?? 'unreviewed');
    setAvailableFromTime(product.availableFromTime ?? '');
    setAvailableUntilTime(product.availableUntilTime ?? '');
    setRecipeItems(
      (product.recipeItems ?? []).map((item) => ({
        ingredientName: item.ingredientName,
        ingredientCode: item.ingredientCode,
        quantityPerUnit: String(item.quantityPerUnit),
        unit: item.unit
      }))
    );
    setAllergensWindowOpen(false);
    setRecipeSectionOpen(false);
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
    <div className="w-full space-y-6">
      <StaffPageHeader
        title="Menu & Pricing"
        subtitle="Manage drinks and food items, custom option groups, promo banners, combo deals, and media assets."
        actions={
          <Button className="rounded-full" onClick={openCreateModal} disabled={!data}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add Drink</span>
          </Button>
        }
      />

      <StaffSubTabs
        ariaLabel="Menu and pricing sections"
        activeTab={menuTab}
        onChange={setMenuTab}
        tabs={[
          { id: 'items', label: 'Items', badge: data ? stats.total : undefined },
          {
            id: 'options',
            label: 'Options & Categories',
            badge: data ? data.optionGroups.length + data.categories.length : undefined
          },
          { id: 'banners_combos', label: 'Banners & Combos' },
          { id: 'pricing_promos', label: 'Pricing & Promos' },
          { id: 'import_media', label: 'CSV & Media' }
        ]}
      />

      {menuTab === 'items' ? (
        <div className="space-y-6">
          {/* Summary Metrics Strip */}
          {data ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StaffMetricCard label="Active Drinks" value={String(stats.total)} />
              <StaffMetricCard
                label="In Stock"
                value={String(stats.available)}
                accentColor="var(--accent-primary)"
              />
              <StaffMetricCard
                label="Sold Out"
                value={String(stats.soldOut)}
                accentColor={stats.soldOut > 0 ? 'var(--signal-danger)' : undefined}
              />
              <StaffMetricCard
                label="Avg Base Price"
                value={formatUsdCents(stats.avgPriceCents)}
                accentColor="var(--price-accent)"
              />
            </div>
          ) : null}

      {/* Filter & Search Bar */}
      {data ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-lg lg:flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--text-secondary)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search drinks, pastries, descriptions, or categories…"
                aria-label="Search menu items"
                className="min-h-[42px] w-full rounded-full border pl-10 pr-9 text-[0.875rem] transition-colors focus:border-[var(--accent-primary)] focus:outline-none"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-surface)',
                  color: 'var(--text-primary)'
                }}
              />
              {searchTerm ? (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 sm:justify-end">
              <span className="text-[0.75rem] font-medium tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                {filteredProducts.length} item{filteredProducts.length === 1 ? '' : 's'}
              </span>
              <div
                className="inline-flex shrink-0 rounded-full border p-1"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setItemsLayout('grid')}
                  aria-label="Card grid view"
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: itemsLayout === 'grid' ? 'var(--accent-primary)' : 'transparent',
                    color: itemsLayout === 'grid' ? 'var(--on-accent)' : 'var(--text-secondary)'
                  }}
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setItemsLayout('list')}
                  aria-label="Compact list view"
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: itemsLayout === 'list' ? 'var(--accent-primary)' : 'transparent',
                    color: itemsLayout === 'list' ? 'var(--on-accent)' : 'var(--text-secondary)'
                  }}
                >
                  <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>List</span>
                </button>
              </div>
            </div>
          </div>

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
        </div>
      ) : null}

      {staffMenuQuery.isLoading ? <StaffMenuSkeleton showHeader={false} layout={itemsLayout} /> : null}

      {/* Menu Cards / List */}
      {data ? (
        filteredProducts.length === 0 ? (
          <EmptyState
            title="No drinks match your filter"
            message="Try another category or clear your search."
          />
        ) : itemsLayout === 'grid' ? (
          <div className="animate-section-reveal space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {productsScroll.visibleItems.map((product) => {
                const boundGroups = product.optionGroups ?? [];
                const milkGrp = boundGroups.find((g) => g.code === 'milk');
                const defaultMilk = milkGrp?.values.find((v) => v.id === milkGrp.defaultOptionValueId);
                const hiddenCount = hiddenBranchIdsByProductId.get(product.id)?.size ?? 0;

                return (
                  <article
                    key={product.id}
                    className="surface-card flex flex-col justify-between gap-3.5 rounded-3xl border p-4 transition-all hover:border-[var(--accent-primary)] hover:shadow-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start gap-3.5">
                        <DrinkImage
                          src={product.imagePath}
                          alt={product.name}
                          className="h-20 w-20 shrink-0 rounded-2xl"
                          compact
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="line-clamp-2 text-[0.9375rem] font-bold leading-snug">
                              {product.name}
                            </h3>
                            <span
                              className="shrink-0 tabular-nums text-[0.9375rem] font-extrabold"
                              style={{ color: 'var(--price-accent)' }}
                            >
                              {formatUsdCents(product.basePriceCents)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] font-semibold">
                            <span
                              className="rounded-full px-2 py-0.5"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            >
                              {product.categoryName}
                            </span>
                            <span
                              className="rounded-full px-2 py-0.5"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-secondary)'
                              }}
                            >
                              {formatTemperatureLabel(product.temperatureMode)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <p
                        className="line-clamp-2 text-[0.8125rem] leading-relaxed"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {product.description}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                        {!product.isAvailable ? <SoldOutBadge /> : null}
                        {boundGroups.length > 0 ? (
                          <span
                            className="rounded-full px-2 py-0.5 font-medium"
                            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {boundGroups.length} option{boundGroups.length === 1 ? '' : 's'}
                          </span>
                        ) : null}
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
                        {hiddenCount > 0 ? (
                          <span
                            className="rounded-full px-2 py-0.5 font-semibold"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-secondary)'
                            }}
                          >
                            Hidden at {hiddenCount} branch{hiddenCount === 1 ? '' : 'es'}
                          </span>
                        ) : null}
                        {product.isArchived ? (
                          <span
                            className="rounded-full px-2 py-0.5 font-semibold"
                            style={{ backgroundColor: 'var(--bg-subtle)' }}
                          >
                            Archived
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between gap-2 border-t pt-3"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <span
                        className="inline-flex items-center gap-1 text-[0.75rem] font-semibold"
                        style={{
                          color: product.isAvailable ? 'var(--signal-ready)' : 'var(--signal-danger)'
                        }}
                      >
                        {product.isAvailable ? 'Available' : 'Sold Out'}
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
                  </article>
                );
              })}
            </div>
            <InfiniteScrollSentinel
              hasMore={productsScroll.hasMore}
              remainingCount={productsScroll.remainingCount}
              sentinelRef={productsScroll.sentinelRef}
              onLoadMore={productsScroll.loadMore}
              itemLabel="items"
            />
          </div>
        ) : (
          <div
            className="animate-section-reveal surface-card overflow-hidden rounded-3xl border"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="hidden grid-cols-12 items-center gap-4 border-b px-5 py-3 text-[0.6875rem] font-bold uppercase tracking-wider md:grid"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              <div className="col-span-5">Item</div>
              <div className="col-span-2">Category</div>
              <div className="col-span-2">Customization</div>
              <div className="col-span-1">Status</div>
              <div className="col-span-2 text-right">Price &amp; Action</div>
            </div>

            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {productsScroll.visibleItems.map((product) => {
                const boundGroups = product.optionGroups ?? [];
                const milkGrp = boundGroups.find((g) => g.code === 'milk');
                const defaultMilk = milkGrp?.values.find((v) => v.id === milkGrp.defaultOptionValueId);
                const hiddenCount = hiddenBranchIdsByProductId.get(product.id)?.size ?? 0;

                return (
                  <div
                    key={product.id}
                    className="grid grid-cols-1 items-center gap-3 p-4 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02] md:grid-cols-12 md:gap-4 md:px-5 md:py-3.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex min-w-0 items-center gap-3.5 md:col-span-5">
                      <DrinkImage
                        src={product.imagePath}
                        alt={product.name}
                        className="h-12 w-12 shrink-0 rounded-xl"
                        compact
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[0.9375rem] font-bold">{product.name}</span>
                          {hiddenCount > 0 ? (
                            <span
                              className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-secondary)'
                              }}
                            >
                              Hidden · {hiddenCount}b
                            </span>
                          ) : null}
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

                    <div className="flex flex-wrap items-center gap-1.5 md:col-span-2">
                      <span
                        className="rounded-full border px-2.5 py-0.5 text-[0.75rem] font-semibold"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          backgroundColor: 'var(--bg-canvas)',
                          color: 'var(--text-primary)'
                        }}
                      >
                        {product.categoryName}
                      </span>
                    </div>

                    <div className="space-y-1 text-[0.8125rem] md:col-span-2">
                      <div className="font-medium" style={{ color: 'var(--text-primary)' }}>
                        {formatTemperatureLabel(product.temperatureMode)}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[0.6875rem]">
                        {boundGroups.length > 0 ? (
                          <span
                            className="rounded-full px-2 py-0.5 font-medium"
                            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                          >
                            {boundGroups.length} option{boundGroups.length === 1 ? '' : 's'}
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-secondary)' }}>Standard</span>
                        )}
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
                    </div>

                    <div className="md:col-span-1">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold"
                        style={{
                          backgroundColor: product.isAvailable
                            ? 'var(--signal-ready-bg)'
                            : 'var(--signal-danger-bg)',
                          color: product.isAvailable
                            ? 'var(--signal-ready)'
                            : 'var(--signal-danger)'
                        }}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor: product.isAvailable
                              ? 'var(--signal-ready)'
                              : 'var(--signal-danger)'
                          }}
                          aria-hidden="true"
                        />
                        <span>{product.isAvailable ? 'In Stock' : 'Sold Out'}</span>
                      </span>
                    </div>

                    <div className="flex items-center justify-between md:col-span-2 md:justify-end md:gap-3">
                      <span
                        className="tabular-nums text-[0.9375rem] font-extrabold"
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
            </div>
            <div className="border-t p-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <InfiniteScrollSentinel
                hasMore={productsScroll.hasMore}
                remainingCount={productsScroll.remainingCount}
                sentinelRef={productsScroll.sentinelRef}
                onLoadMore={productsScroll.loadMore}
                itemLabel="items"
              />
            </div>
          </div>
        )
      ) : null}
        </div>
      ) : null}

      {menuTab === 'options' && data ? (
        <div className="space-y-6">
          <div className="surface-card rounded-3xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-[1.125rem] font-bold tracking-tight">
                  Option Groups &amp; Categories
                </h2>
                <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Add, rename, reprice, or remove option groups, drink choices, and menu categories.
                </p>
              </div>
              <div
                role="tablist"
                aria-label="Global option manager sections"
                className="relative grid w-full max-w-sm grid-cols-2 rounded-full p-1"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-full transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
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
                  className="relative z-10 min-h-[40px] rounded-full px-3 text-[0.8125rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer"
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
                  className="relative z-10 min-h-[40px] rounded-full px-3 text-[0.8125rem] font-semibold transition-colors duration-150 active:scale-[0.98] cursor-pointer"
                  style={{
                    color:
                      optionsModalTab === 'categories'
                        ? 'var(--text-primary)'
                        : 'var(--text-secondary)'
                  }}
                >
                  Categories ({data.categories.length})
                </button>
              </div>
            </div>

            {optionsModalTab === 'groups' ? (
              <div key="panel-groups" className="animate-tab-panel">
                <OptionCatalogEditor mode="global" optionGroups={data.optionGroups} />
              </div>
            ) : (
              <div key="panel-categories" className="animate-tab-panel space-y-3">
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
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
                              active items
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
                              className="flex h-10 w-10 items-center justify-center rounded-xl transition-all duration-150 active:scale-[0.94] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${cat.name}`}
                              onClick={() => deleteCategoryMutation.mutate(cat.id)}
                              className="flex h-10 w-10 items-center justify-center rounded-xl transition-all duration-150 active:scale-[0.94] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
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
            )}
          </div>

          <CatalogReorderPanel categories={data.categories} products={data.products} />
        </div>
      ) : null}

      {menuTab === 'banners_combos' && data ? (
        <div className="space-y-5">
          <div
            className="inline-flex rounded-full border p-1"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            role="tablist"
            aria-label="Banners and Combos views"
          >
            {(
              [
                { id: 'combos', label: 'Combo Deals' },
                { id: 'banners', label: 'Hero Promo Banners' }
              ] as const
            ).map((st) => {
              const active = bannersCombosSubTab === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setBannersCombosSubTab(st.id)}
                  className="min-h-[38px] rounded-full px-4 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                    color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                  }}
                >
                  {st.label}
                </button>
              );
            })}
          </div>

          {bannersCombosSubTab === 'combos' ? (
            <CommerceCombosAndCollectionsPanel products={data.products} />
          ) : (
            <CatalogBannersPanel categories={data.categories} />
          )}
        </div>
      ) : null}

      {menuTab === 'pricing_promos' && data ? (
        <CommercePricingAndPromosPanel
          products={data.products}
          categories={data.categories}
          locations={activeLocations}
        />
      ) : null}

      {menuTab === 'import_media' && data ? (
        <div className="space-y-5">
          <div
            className="inline-flex rounded-full border p-1"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            role="tablist"
            aria-label="CSV and Media Library views"
          >
            {(
              [
                { id: 'csv', label: 'CSV Bulk Import & Export' },
                { id: 'media', label: 'Media Library' }
              ] as const
            ).map((st) => {
              const active = importMediaSubTab === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setImportMediaSubTab(st.id)}
                  className="min-h-[38px] rounded-full px-4 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                    color: active ? 'var(--on-accent)' : 'var(--text-secondary)'
                  }}
                >
                  {st.label}
                </button>
              );
            })}
          </div>

          {importMediaSubTab === 'csv' ? (
            <CatalogCsvPanel />
          ) : (
            <CommerceMediaLibraryPanel />
          )}
        </div>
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

                {activeLocations.length > 0 && canManageBranchOverrides ? (
                  <div
                    className="rounded-2xl border overflow-hidden"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)'
                    }}
                  >
                    <button
                      type="button"
                      aria-expanded={branchVisibilityOpen}
                      onClick={() => setBranchVisibilityOpen((prev) => !prev)}
                      className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.015] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[0.875rem] font-semibold">
                          Branch Menu Visibility
                        </div>
                        <div
                          className="text-[0.75rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {hiddenBranchIds.size === 0
                            ? `Offered at all ${activeLocations.length} branches`
                            : `Offered at ${activeLocations.length - hiddenBranchIds.size} of ${activeLocations.length} branches (${hiddenBranchIds.size} hidden)`}
                        </div>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                          branchVisibilityOpen ? 'rotate-180' : ''
                        }`}
                        style={{ color: 'var(--text-secondary)' }}
                        aria-hidden="true"
                      />
                    </button>

                    {branchVisibilityOpen ? (
                      <div
                        className="space-y-3 border-t p-3.5"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <p
                          className="text-[0.75rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Hide a drink at specific branches without duplicating the product row.
                        </p>

                        {activeLocations.length > 6 ? (
                          <input
                            type="search"
                            value={branchFilter}
                            onChange={(e) => setBranchFilter(e.target.value)}
                            placeholder="Filter branches…"
                            aria-label="Filter branches"
                            className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          />
                        ) : null}

                        <div
                          className="max-h-52 divide-y overflow-y-auto rounded-xl border"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          {activeLocations
                            .filter((loc) => {
                              const fq = branchFilter.trim().toLowerCase();
                              return !fq || loc.name.toLowerCase().includes(fq);
                            })
                            .map((loc) => {
                              const offered = !hiddenBranchIds.has(loc.id);
                              return (
                                <div
                                  key={loc.id}
                                  className="flex min-h-[44px] items-center justify-between gap-3 px-3 py-2"
                                  style={{ borderColor: 'var(--border-subtle)' }}
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-[0.8125rem] font-semibold">
                                      {loc.name}
                                    </div>
                                    <div
                                      className="truncate text-[0.75rem]"
                                      style={{ color: 'var(--text-secondary)' }}
                                    >
                                      {offered ? 'Offered' : 'Hidden at branch'}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={offered}
                                    aria-label={`Offer drink at ${loc.name}`}
                                    onClick={() =>
                                      setHiddenBranchIds((prev) => {
                                        const next = new Set(prev);
                                        if (next.has(loc.id)) {
                                          next.delete(loc.id);
                                        } else {
                                          next.add(loc.id);
                                        }
                                        return next;
                                      })
                                    }
                                    className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors cursor-pointer"
                                    style={{
                                      backgroundColor: offered
                                        ? 'var(--accent-primary)'
                                        : 'var(--bg-subtle)'
                                    }}
                                  >
                                    <span
                                      className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                                        offered ? 'translate-x-5' : 'translate-x-0'
                                      }`}
                                      aria-hidden="true"
                                    />
                                  </button>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Allergens, Dietary & Serving Window */}
                <div
                  className="rounded-2xl border overflow-hidden"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={allergensWindowOpen}
                    onClick={() => setAllergensWindowOpen((prev) => !prev)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.015] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[0.875rem] font-semibold">
                        Allergens, Dietary &amp; Serving Window
                      </div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {[
                          allergens.length > 0 ? `${allergens.length} allergen(s)` : null,
                          dietaryTags.length > 0 ? `${dietaryTags.length} dietary` : null,
                          availableFromTime && availableUntilTime
                            ? `${availableFromTime}–${availableUntilTime} ICT`
                            : null
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'No allergens or daypart window restrictions'}
                      </div>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                        allergensWindowOpen ? 'rotate-180' : ''
                      }`}
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                  </button>

                  {allergensWindowOpen ? (
                    <div
                      className="space-y-4 border-t p-3.5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="space-y-1.5">
                        <div className="text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                          Allergens
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {ALLERGEN_TAGS.map((tag) => {
                            const selected = allergens.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                aria-pressed={selected}
                                onClick={() =>
                                  setAllergens((prev) =>
                                    prev.includes(tag)
                                      ? prev.filter((t) => t !== tag)
                                      : [...prev, tag]
                                  )
                                }
                                className="min-h-[36px] rounded-full border px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                                style={{
                                  backgroundColor: selected
                                    ? 'var(--signal-danger-bg)'
                                    : 'var(--bg-surface)',
                                  borderColor: selected
                                    ? 'var(--signal-danger)'
                                    : 'var(--border-subtle)',
                                  color: selected
                                    ? 'var(--signal-danger)'
                                    : 'var(--text-primary)'
                                }}
                              >
                                {ALLERGEN_TAG_LABELS[tag][locale]}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[0.75rem] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                          Dietary Tags
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {DIETARY_TAGS.map((tag) => {
                            const selected = dietaryTags.includes(tag);
                            return (
                              <button
                                key={tag}
                                type="button"
                                aria-pressed={selected}
                                onClick={() =>
                                  setDietaryTags((prev) =>
                                    prev.includes(tag)
                                      ? prev.filter((t) => t !== tag)
                                      : [...prev, tag]
                                  )
                                }
                                className="min-h-[36px] rounded-full border px-3 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                                style={{
                                  backgroundColor: selected
                                    ? 'var(--accent-tint)'
                                    : 'var(--bg-surface)',
                                  borderColor: selected
                                    ? 'var(--accent-primary)'
                                    : 'var(--border-subtle)',
                                  color: selected
                                    ? 'var(--accent-primary)'
                                    : 'var(--text-primary)'
                                }}
                              >
                                {DIETARY_TAG_LABELS[tag][locale]}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}>
                        <div className="min-w-0">
                          <div className="text-[0.8125rem] font-semibold">
                            Mark allergen &amp; dietary claim as Merchant-Verified
                          </div>
                          <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                            Verifies this drink and its bound modifier allergen claims for customers.
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={allergenClaimStatus === 'merchant_verified'}
                          aria-label="Mark allergen claim as Merchant-Verified"
                          onClick={() =>
                            setAllergenClaimStatus((prev) =>
                              prev === 'merchant_verified' ? 'unreviewed' : 'merchant_verified'
                            )
                          }
                          className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors cursor-pointer"
                          style={{
                            backgroundColor:
                              allergenClaimStatus === 'merchant_verified'
                                ? 'var(--accent-primary)'
                                : 'var(--bg-subtle)'
                          }}
                        >
                          <span
                            className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                              allergenClaimStatus === 'merchant_verified' ? 'translate-x-5' : 'translate-x-0'
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label
                            htmlFor="drink-window-from"
                            className="block text-[0.75rem] font-semibold"
                          >
                            Available From (HH:MM ICT)
                          </label>
                          <input
                            id="drink-window-from"
                            type="text"
                            placeholder="06:30"
                            value={availableFromTime}
                            onChange={(e) => setAvailableFromTime(e.target.value)}
                            className="tabular-nums min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="drink-window-until"
                            className="block text-[0.75rem] font-semibold"
                          >
                            Available Until (HH:MM ICT)
                          </label>
                          <input
                            id="drink-window-until"
                            type="text"
                            placeholder="11:00"
                            value={availableUntilTime}
                            onChange={(e) => setAvailableUntilTime(e.target.value)}
                            className="tabular-nums min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Recipe Ingredients (BOM) */}
                <div
                  className="rounded-2xl border overflow-hidden"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)'
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={recipeSectionOpen}
                    onClick={() => setRecipeSectionOpen((prev) => !prev)}
                    className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.015] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[0.875rem] font-semibold">
                        Recipe Ingredients (BOM)
                      </div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {recipeItems.length > 0
                          ? `${recipeItems.length} ingredient line(s) mapped`
                          : 'Optional bill of materials per drink'}
                      </div>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                        recipeSectionOpen ? 'rotate-180' : ''
                      }`}
                      style={{ color: 'var(--text-secondary)' }}
                      aria-hidden="true"
                    />
                  </button>

                  {recipeSectionOpen ? (
                    <div
                      className="space-y-3 border-t p-3.5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {recipeItems.map((row, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-1 gap-2 rounded-xl border p-2.5 sm:grid-cols-12 sm:items-end"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)'
                          }}
                        >
                          <div className="space-y-1 sm:col-span-5">
                            <label
                              htmlFor={`recipe-name-${idx}`}
                              className="block text-[0.75rem] font-semibold"
                            >
                              Ingredient
                            </label>
                            <input
                              id={`recipe-name-${idx}`}
                              type="text"
                              placeholder="e.g. Kampot Espresso Beans"
                              value={row.ingredientName}
                              onChange={(e) => {
                                const val = e.target.value;
                                setRecipeItems((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, ingredientName: val } : item
                                  )
                                );
                              }}
                              className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                              style={{
                                backgroundColor: 'var(--bg-canvas)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-3">
                            <label
                              htmlFor={`recipe-qty-${idx}`}
                              className="block text-[0.75rem] font-semibold"
                            >
                              Quantity
                            </label>
                            <input
                              id={`recipe-qty-${idx}`}
                              type="number"
                              min="0.1"
                              step="0.5"
                              value={row.quantityPerUnit}
                              onChange={(e) => {
                                const val = e.target.value;
                                setRecipeItems((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, quantityPerUnit: val } : item
                                  )
                                );
                              }}
                              className="tabular-nums min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                              style={{
                                backgroundColor: 'var(--bg-canvas)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            />
                          </div>
                          <div className="space-y-1 sm:col-span-3">
                            <label
                              htmlFor={`recipe-unit-${idx}`}
                              className="block text-[0.75rem] font-semibold"
                            >
                              Unit
                            </label>
                            <AnimatedSelect
                              id={`recipe-unit-${idx}`}
                              size="sm"
                              aria-label={`Recipe unit ${idx + 1}`}
                              value={row.unit}
                              onChange={(val) => {
                                const unit = val as RecipeUnit;
                                setRecipeItems((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, unit } : item
                                  )
                                );
                              }}
                              options={RECIPE_UNITS.map((unitOption) => ({
                                value: unitOption,
                                label: unitOption
                              }))}
                            />
                          </div>
                          <div className="flex justify-end sm:col-span-1">
                            <button
                              type="button"
                              aria-label={`Remove ingredient ${idx + 1}`}
                              onClick={() =>
                                setRecipeItems((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                              style={{ color: 'var(--signal-danger)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      ))}

                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setRecipeItems((prev) => [
                            ...prev,
                            {
                              ingredientName: '',
                              ingredientCode: '',
                              quantityPerUnit: '18',
                              unit: 'g'
                            }
                          ])
                        }
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add Ingredient</span>
                      </Button>
                    </div>
                  ) : null}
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
