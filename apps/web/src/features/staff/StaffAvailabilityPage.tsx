import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  calculateProductServingAvailability,
  formatUsdCents,
  type ProductSummaryDto,
  type StaffProductServingAvailabilityDto
} from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { StaffAvailabilitySkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';
import {
  broadcastInventoryAndAvailabilityChange,
  invalidateInventoryAndAvailabilityQueries,
  useInventoryLiveSync
} from '../../lib/inventorySync.js';

function getServingBadgeStyle(status: StaffProductServingAvailabilityDto['servingStatus']): {
  bg: string;
  color: string;
} {
  switch (status) {
    case 'confirmed':
      return { bg: 'var(--accent-tint)', color: 'var(--accent-primary)' };
    case 'out_of_stock':
      return { bg: 'var(--signal-danger-bg)', color: 'var(--signal-danger)' };
    case 'untracked_ingredients':
    case 'missing_recipe':
      return { bg: 'var(--signal-preparing-bg)', color: 'var(--signal-preparing)' };
    default:
      return { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  }
}

export function StaffAvailabilityPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const staffBranch = useOptionalStaffBranch();
  const accessibleBranches = staffBranch?.branches ?? [];
  const workspaceBranchId = staffBranch?.activeBranchId ?? '';
  const isBranchLocked = staffBranch?.isLocked ?? false;
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [filterMode, setFilterMode] = useState<'all' | 'sold_out'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const effectiveBranchId = isBranchLocked ? workspaceBranchId : selectedBranchId;
  const activeBranchParam =
    effectiveBranchId === 'all' || !effectiveBranchId ? undefined : effectiveBranchId;
  useInventoryLiveSync(true, activeBranchParam);

  const staffMenuQuery = useQuery({
    queryKey: ['staff-menu', activeBranchParam ?? 'all'],
    queryFn: () => api.staffMenu.list(activeBranchParam),
    refetchInterval: 10_000
  });

  const pilotBranchOverviewQuery = useQuery({
    queryKey: ['staff-availability-pilot', activeBranchParam ?? 'none'],
    queryFn: () => api.staffAvailability.pilotOverview(activeBranchParam),
    enabled: Boolean(activeBranchParam),
    refetchInterval: 10_000
  });

  const toggleProductMutation = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      api.staffMenu.toggleProduct(id, isAvailable),
    onSuccess: (res) => {
      showToast(
        `${res.product.name} marked ${res.product.isAvailable ? 'In Stock' : 'Sold Out'}`
      );
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('staff_toggle_product');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const toggleOptionMutation = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      api.staffMenu.toggleOptionValue(id, isAvailable),
    onSuccess: (res) => {
      showToast(
        `${res.optionValue.label} marked ${res.optionValue.isAvailable ? 'In Stock' : 'Sold Out'}`
      );
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('staff_toggle_option');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const locations = useMemo(
    () =>
      [...(staffMenuQuery.data?.locations ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
    [staffMenuQuery.data?.locations]
  );

  const selectedBranch = useMemo(
    () => locations.find((l) => l.id === selectedBranchId) ?? null,
    [locations, selectedBranchId]
  );

  const setBranchOverrideMutation = useMutation({
    mutationFn: ({
      locationId,
      productId,
      productName,
      isAvailable
    }: {
      locationId: string;
      productId: string;
      productName: string;
      isAvailable: boolean | null;
    }) =>
      api.staffMenu
        .setBranchProductOverride(locationId, productId, { isAvailable })
        .then((res) => ({ ...res, productName })),
    onSuccess: (res) => {
      const hidden = res.override.isAvailable === false;
      showToast(
        `${res.productName} ${hidden ? 'hidden' : 'offered'} at ${selectedBranch?.name ?? 'branch'}`
      );
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('staff_branch_override');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const activeProducts = useMemo(
    () => (staffMenuQuery.data?.products ?? []).filter((p) => !p.isArchived),
    [staffMenuQuery.data?.products]
  );

  const overrideMap = useMemo(() => {
    const map = new Map<string, boolean | null>();
    if (!selectedBranch) return map;
    for (const ov of staffMenuQuery.data?.branchOverrides ?? []) {
      if (ov.branchId === selectedBranch.id) {
        map.set(ov.productId, ov.isAvailable);
      }
    }
    return map;
  }, [staffMenuQuery.data?.branchOverrides, selectedBranch]);

  const servingsByProductId = useMemo(() => {
    const map = new Map<string, StaffProductServingAvailabilityDto>();
    for (const s of pilotBranchOverviewQuery.data?.overview.productServings ?? []) {
      map.set(s.productId, s);
    }
    const ingredients = pilotBranchOverviewQuery.data?.overview.ingredients ?? [];
    for (const product of activeProducts as Array<ProductSummaryDto & { recipeItems?: Array<{ id: string; productId: string; optionValueId: string | null; ingredientCode: string; ingredientName: string; unit: string; quantityPerUnit: number; sortOrder: number }> }>) {
      if (product.servingAvailability) {
        map.set(product.id, product.servingAvailability);
        continue;
      }
      if (map.has(product.id) || !selectedBranch) {
        continue;
      }
      const computed = calculateProductServingAvailability({
        productId: product.id,
        productSlug: product.slug,
        productName: product.name,
        categoryName: product.categoryName,
        recipeItems: product.recipeItems ?? [],
        ingredientStocks: ingredients,
        hasBranchContext: true
      });
      map.set(product.id, computed);
    }
    return map;
  }, [activeProducts, pilotBranchOverviewQuery.data?.overview, selectedBranch]);

  const productItems = useMemo(() => {
    return activeProducts.map((product) => {
      const branchOverride = selectedBranch ? (overrideMap.get(product.id) ?? null) : null;
      const isHiddenAtBranch = selectedBranch !== null && branchOverride === false;
      const isEffectiveAvailable = product.isAvailable && !isHiddenAtBranch;
      const servingInfo = servingsByProductId.get(product.id) ?? product.servingAvailability ?? null;
      return {
        product,
        isHiddenAtBranch,
        isEffectiveAvailable,
        servingInfo
      };
    });
  }, [activeProducts, selectedBranch, overrideMap, servingsByProductId]);

  const modifierGroups = useMemo(
    () =>
      (staffMenuQuery.data?.optionGroups ?? []).filter(
        (g) => g.code === 'milk' || g.code === 'addon'
      ),
    [staffMenuQuery.data?.optionGroups]
  );

  const q = searchTerm.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    return productItems.filter(({ product, isEffectiveAvailable }) => {
      if (filterMode === 'sold_out' && isEffectiveAvailable) return false;
      if (!q) return true;
      return (
        product.name.toLowerCase().includes(q) ||
        product.categoryName.toLowerCase().includes(q)
      );
    });
  }, [productItems, filterMode, q]);

  const productsScroll = useInfiniteScroll(filteredProducts, {
    initialCount: 24,
    step: 24,
    resetKey: `${selectedBranchId}:${filterMode}:${q}`
  });

  const filteredModifierGroups = useMemo(() => {
    return modifierGroups
      .map((grp) => ({
        ...grp,
        values: grp.values.filter((val) => {
          if (filterMode === 'sold_out' && val.isAvailable) return false;
          if (!q) return true;
          return (
            val.label.toLowerCase().includes(q) ||
            grp.name.toLowerCase().includes(q)
          );
        })
      }))
      .filter((grp) => grp.values.length > 0);
  }, [modifierGroups, filterMode, q]);

  const summary = useMemo(() => {
    const drinksInStock = productItems.filter((item) => item.isEffectiveAvailable).length;
    const drinksSoldOut = productItems.length - drinksInStock;
    const allModifiers = modifierGroups.flatMap((g) => g.values);
    const modsInStock = allModifiers.filter((v) => v.isAvailable).length;
    const modsSoldOut = allModifiers.length - modsInStock;
    return { drinksInStock, drinksSoldOut, modsInStock, modsSoldOut };
  }, [productItems, modifierGroups]);

  if (staffMenuQuery.isLoading) {
    return <StaffAvailabilitySkeleton />;
  }

  if (staffMenuQuery.isError || !staffMenuQuery.data) {
    return <ErrorBanner message="Unable to load menu availability." />;
  }

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            Availability
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            {selectedBranch
              ? `Showing branch menu visibility for ${selectedBranch.name}. Modifier options apply globally.`
              : 'Flip switches to immediately hide or restock drinks, milks, and add-ons.'}
          </p>
        </div>

        {/* Branch Selector + Filter Pill + Search */}
        <div className="flex flex-wrap items-center gap-2.5">
          {locations.length > 0 ? (
            <div className="w-full sm:w-56">
              <SelectField
                aria-label="Branch scope"
                disabled={isBranchLocked}
                value={effectiveBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
              >
                {!isBranchLocked ? <option value="all">All Branches (Global Menu)</option> : null}
                {(isBranchLocked ? accessibleBranches : locations).map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </SelectField>
            </div>
          ) : null}

          <div
            className="inline-flex rounded-full p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="tablist"
            aria-label="Filter availability"
          >
            <button
              type="button"
              role="tab"
              aria-selected={filterMode === 'all'}
              onClick={() => setFilterMode('all')}
              className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
              style={{
                backgroundColor: filterMode === 'all' ? 'var(--bg-surface)' : 'transparent',
                color: filterMode === 'all' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              All
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filterMode === 'sold_out'}
              onClick={() => setFilterMode('sold_out')}
              className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
              style={{
                backgroundColor: filterMode === 'sold_out' ? 'var(--bg-surface)' : 'transparent',
                color: filterMode === 'sold_out' ? 'var(--text-primary)' : 'var(--text-secondary)'
              }}
            >
              {selectedBranch ? 'Unavailable' : 'Sold Out'} ({summary.drinksSoldOut + summary.modsSoldOut})
            </button>
          </div>

          <div className="relative w-full sm:w-56">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search drinks or milks…"
              aria-label="Search availability items"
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
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <SummaryMetric
          index={0}
          label={selectedBranch ? 'Offered at Branch' : 'Drinks In Stock'}
          value={summary.drinksInStock}
          accent="var(--accent-primary)"
        />
        <SummaryMetric
          index={1}
          label={selectedBranch ? 'Hidden / Sold Out' : 'Drinks Sold Out'}
          value={summary.drinksSoldOut}
          accent={summary.drinksSoldOut > 0 ? 'var(--signal-danger)' : undefined}
        />
        <SummaryMetric index={2} label="Options In Stock" value={summary.modsInStock} accent="var(--accent-primary)" />
        <SummaryMetric
          index={3}
          label="Options Sold Out"
          value={summary.modsSoldOut}
          accent={summary.modsSoldOut > 0 ? 'var(--signal-danger)' : undefined}
        />
      </div>

      {filteredProducts.length === 0 && filteredModifierGroups.length === 0 ? (
        <EmptyState
          title={
            filterMode === 'sold_out'
              ? selectedBranch
                ? 'Everything is offered at this branch'
                : 'Everything is in stock'
              : 'No matching items'
          }
          message={
            filterMode === 'sold_out'
              ? 'All drinks, milks, and add-ons are currently available for customers.'
              : 'Try clearing your search to see all menu items.'
          }
        />
      ) : null}

      {/* Serving Count Authority Notice */}
      <div
        className="rounded-2xl border px-4 py-2.5 text-[0.8125rem] flex flex-wrap items-center justify-between gap-2"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)'
        }}
      >
        <span>
          Servings remaining and limiting ingredients are computed from eligible unreserved branch lots. On-screen counts are estimates until checkout reserves stock.
        </span>
      </div>

      {/* Coffee Drinks Section */}
      {filteredProducts.length > 0 ? (
        <section className="animate-section-reveal space-y-3" aria-label="Coffee drinks availability">
          <h2 className="text-[0.8125rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Coffee Drinks ({filteredProducts.length})
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {productsScroll.visibleItems.map(({ product, isHiddenAtBranch, isEffectiveAvailable, servingInfo }) => {
              const badgeStyle = servingInfo ? getServingBadgeStyle(servingInfo.servingStatus) : null;
              const isBusyGlobal =
                toggleProductMutation.isPending &&
                toggleProductMutation.variables?.id === product.id;
              const isBusyBranch =
                setBranchOverrideMutation.isPending &&
                setBranchOverrideMutation.variables?.productId === product.id;
              const isBusy = selectedBranch ? isBusyBranch : isBusyGlobal;
              const statusLabel = selectedBranch
                ? !product.isAvailable
                  ? 'Sold Out (Global)'
                  : isHiddenAtBranch
                    ? 'Hidden at Branch'
                    : 'Offered'
                : product.isAvailable
                  ? 'In Stock'
                  : 'Sold Out';

              return (
                <div
                  key={product.id}
                  className="surface-card flex items-center justify-between gap-4 rounded-2xl px-4 py-3.5 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.015] sm:px-5"
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <DrinkImage
                      src={product.imagePath}
                      alt={product.name}
                      className={`h-12 w-12 shrink-0 rounded-xl transition-opacity ${
                        isEffectiveAvailable ? '' : 'opacity-50 grayscale'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[0.9375rem] font-bold">{product.name}</span>
                        {!product.isAvailable ? (
                          <SoldOutBadge />
                        ) : isHiddenAtBranch ? (
                          <span
                            className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-secondary)'
                            }}
                          >
                            Hidden at Branch
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {product.categoryName} ·{' '}
                        <span className="tabular-nums font-semibold" style={{ color: 'var(--price-accent)' }}>
                          {formatUsdCents(product.basePriceCents)}
                        </span>
                      </div>
                      {servingInfo && badgeStyle ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold tabular-nums"
                            style={{
                              backgroundColor: badgeStyle.bg,
                              color: badgeStyle.color
                            }}
                          >
                            {servingInfo.statusSummary}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span
                      className="hidden text-[0.8125rem] font-semibold sm:inline"
                      style={{
                        color: isEffectiveAvailable
                          ? 'var(--accent-primary)'
                          : !product.isAvailable
                            ? 'var(--signal-danger)'
                            : 'var(--text-secondary)'
                      }}
                    >
                      {statusLabel}
                    </span>
                    <AvailabilitySwitch
                      checked={isEffectiveAvailable}
                      disabled={isBusy || (selectedBranch !== null && !product.isAvailable)}
                      label={
                        selectedBranch
                          ? `Toggle ${product.name} availability at ${selectedBranch.name}`
                          : `Toggle ${product.name} availability`
                      }
                      onChange={() => {
                        if (selectedBranch) {
                          setBranchOverrideMutation.mutate({
                            locationId: selectedBranch.id,
                            productId: product.id,
                            productName: product.name,
                            isAvailable: isHiddenAtBranch ? null : false
                          });
                        } else {
                          toggleProductMutation.mutate({
                            id: product.id,
                            isAvailable: !product.isAvailable
                          });
                        }
                      }}
                    />
                  </div>
                </div>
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
        </section>
      ) : null}

      {/* Milk & Add-On Modifier Sections */}
      {filteredModifierGroups.length > 0 ? (
        <div className="animate-section-reveal grid grid-cols-1 gap-6 lg:grid-cols-2">
          {filteredModifierGroups.map((group) => (
            <section key={group.id} className="space-y-3" aria-label={`${group.name} availability`}>
              <h2
                className="text-[0.8125rem] font-bold uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                {group.name} Options ({group.values.length})
              </h2>
              <div
                className="surface-card divide-y overflow-hidden rounded-3xl"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {group.values.map((val) => {
                  const isBusy =
                    toggleOptionMutation.isPending &&
                    toggleOptionMutation.variables?.id === val.id;

                  return (
                    <div
                      key={val.id}
                      className="flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.015] sm:px-5"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="truncate text-[0.9375rem] font-semibold"
                            style={{
                              opacity: val.isAvailable ? 1 : 0.6
                            }}
                          >
                            {val.label}
                          </span>
                          {!val.isAvailable ? <SoldOutBadge /> : null}
                        </div>
                        {val.priceDeltaCents > 0 ? (
                          <span
                            className="tabular-nums text-[0.75rem]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            +{formatUsdCents(val.priceDeltaCents)}
                          </span>
                        ) : null}
                      </div>

                      <AvailabilitySwitch
                        checked={val.isAvailable}
                        disabled={isBusy}
                        label={`Toggle ${val.label} availability`}
                        onChange={() =>
                          toggleOptionMutation.mutate({
                            id: val.id,
                            isAvailable: !val.isAvailable
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : null}

      {selectedBranch ? <PilotAvailabilityPanel branchId={selectedBranch.id} /> : null}
    </div>
  );
}

function PilotAvailabilityPanel({ branchId }: { branchId: string }) {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const pilotQuery = useQuery({
    queryKey: ['staff-availability-pilot', branchId],
    queryFn: () => api.staffAvailability.pilotOverview(branchId)
  });

  const eqMutation = useMutation({
    mutationFn: (payload: {
      equipmentCode: string;
      equipmentName: string;
      isOperational: boolean;
    }) => api.staffAvailability.setEquipment({ branchId, ...payload }),
    onSuccess: (res) => {
      showToast(
        `${res.equipment.equipmentName} marked ${res.equipment.isOperational ? 'Operational' : 'Offline'}`
      );
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('pilot_equipment');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const stockMutation = useMutation({
    mutationFn: (payload: {
      ingredientCode: string;
      ingredientName: string;
      onHandQuantity: number;
      reservedQuantity: number;
    }) => api.staffAvailability.setIngredientStock({ branchId, ...payload }),
    onSuccess: (res) => {
      showToast(`${res.ingredient.ingredientName} stock updated`);
      invalidateInventoryAndAvailabilityQueries(qc);
      broadcastInventoryAndAvailabilityChange('pilot_ingredient');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const overview = pilotQuery.data?.overview;
  if (!overview) return null;

  return (
    <section
      className="surface-card space-y-4 rounded-3xl p-4 sm:p-5"
      aria-label="Pilot availability engine controls"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[0.9375rem] font-bold">
            Pilot Availability Engine (Equipment &amp; Ingredient Stock)
          </h2>
          <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
            {overview.openDependencies[0]}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/staff/inventory"
            className="inline-flex min-h-[38px] items-center rounded-full border px-3.5 text-[0.75rem] font-semibold no-underline"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            Open Inventory &amp; Stock Console
          </Link>
          <button
            type="button"
            onClick={() => {
              const existing = overview.equipment.find((e) => e.equipmentCode === 'espresso_machine');
              eqMutation.mutate({
                equipmentCode: 'espresso_machine',
                equipmentName: 'Primary Espresso Machine',
                isOperational: existing ? !existing.isOperational : false
              });
            }}
            className="min-h-[38px] rounded-full border px-3.5 text-[0.75rem] font-semibold cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            Toggle Espresso Machine Pilot
          </button>
        </div>
      </div>

      {overview.equipment.length > 0 || overview.ingredients.length > 0 ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {overview.equipment.map((eq) => (
            <div
              key={eq.id}
              className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="font-semibold flex flex-wrap items-center gap-2">
                  <span>{eq.equipmentName}</span>
                  {eq.maintenanceRestrictionActive ? (
                    <span
                      className="rounded-full px-2 py-0.5 text-[0.6875rem] font-bold"
                      style={{
                        backgroundColor: 'var(--signal-danger-bg)',
                        color: 'var(--signal-danger)'
                      }}
                    >
                      Out of Service (Maintenance)
                    </span>
                  ) : null}
                </div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {eq.maintenanceRestrictionActive
                    ? eq.maintenanceRestrictionReason || 'Locked by active repair ticket'
                    : eq.isStale
                      ? 'Telemetry Stale (fail-closed)'
                      : eq.isOperational
                        ? 'Operational'
                        : 'Offline — blocks dependent drinks'}
                  {eq.readinessSource ? ` · Source: ${eq.readinessSource}` : ''}
                  {eq.manualOverrideActive ? ' (Manual Override)' : ''}
                </div>
                {eq.maintenanceRestrictionActive ? (
                  <Link
                    to="../operations?tab=maintenance"
                    className="mt-1 inline-block text-[0.75rem] font-semibold underline"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Manage repair ticket in Daily Ops
                  </Link>
                ) : null}
              </div>
              <AvailabilitySwitch
                checked={eq.isOperational}
                disabled={eqMutation.isPending || Boolean(eq.maintenanceRestrictionActive)}
                label={`Toggle ${eq.equipmentName}`}
                onChange={() =>
                  eqMutation.mutate({
                    equipmentCode: eq.equipmentCode,
                    equipmentName: eq.equipmentName,
                    isOperational: !eq.isOperational
                  })
                }
              />
            </div>
          ))}
          {overview.ingredients.map((ing) => (
            <div
              key={ing.id}
              className="flex items-center justify-between rounded-2xl border px-3.5 py-2.5 text-[0.8125rem]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="font-semibold">{ing.ingredientName}</div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Available: {ing.availableQuantity} {ing.unit} (On hand {ing.onHandQuantity} − Reserved {ing.reservedQuantity})
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  stockMutation.mutate({
                    ingredientCode: ing.ingredientCode,
                    ingredientName: ing.ingredientName,
                    onHandQuantity: ing.availableQuantity > 0 ? ing.reservedQuantity : ing.reservedQuantity + 500,
                    reservedQuantity: ing.reservedQuantity
                  })
                }
                className="rounded-full border px-3 py-1 text-[0.75rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {ing.availableQuantity > 0 ? 'Deplete Pilot' : 'Restock Pilot'}
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function AvailabilitySwitch({
  checked,
  disabled,
  label,
  onChange
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50"
      style={{
        backgroundColor: checked ? 'var(--accent-primary)' : 'var(--bg-subtle)'
      }}
    >
      <span
        className={`h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] ${
          checked ? 'translate-x-6' : 'translate-x-0'
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

function SummaryMetric({
  index = 0,
  label,
  value,
  accent
}: {
  index?: number;
  label: string;
  value: number;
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
        key={value}
        className="animate-pop tabular-nums mt-1 inline-block text-[1.375rem] font-extrabold tracking-tight"
        style={{ color: accent ?? 'var(--text-primary)' }}
      >
        {value}
      </div>
    </div>
  );
}
