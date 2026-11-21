import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatUsdCents } from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { StaffAvailabilitySkeleton } from '../../design-system/PageSkeletons.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';

export function StaffAvailabilityPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();

  const [filterMode, setFilterMode] = useState<'all' | 'sold_out'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const staffMenuQuery = useQuery({
    queryKey: ['staff-menu'],
    queryFn: () => api.staffMenu.list()
  });

  const toggleProductMutation = useMutation({
    mutationFn: ({ id, isAvailable }: { id: string; isAvailable: boolean }) =>
      api.staffMenu.toggleProduct(id, isAvailable),
    onSuccess: (res) => {
      showToast(
        `${res.product.name} marked ${res.product.isAvailable ? 'In Stock' : 'Sold Out'}`
      );
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
      void qc.invalidateQueries({ queryKey: ['menu'] });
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
      void qc.invalidateQueries({ queryKey: ['staff-menu'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Update failed.', 'error');
    }
  });

  const activeProducts = useMemo(
    () => (staffMenuQuery.data?.products ?? []).filter((p) => !p.isArchived),
    [staffMenuQuery.data?.products]
  );

  const modifierGroups = useMemo(
    () =>
      (staffMenuQuery.data?.optionGroups ?? []).filter(
        (g) => g.code === 'milk' || g.code === 'addon'
      ),
    [staffMenuQuery.data?.optionGroups]
  );

  const q = searchTerm.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    return activeProducts.filter((p) => {
      if (filterMode === 'sold_out' && p.isAvailable) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, filterMode, q]);

  const productsScroll = useInfiniteScroll(filteredProducts, {
    initialCount: 24,
    step: 24,
    resetKey: `${filterMode}:${q}`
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
    const drinksInStock = activeProducts.filter((p) => p.isAvailable).length;
    const drinksSoldOut = activeProducts.length - drinksInStock;
    const allModifiers = modifierGroups.flatMap((g) => g.values);
    const modsInStock = allModifiers.filter((v) => v.isAvailable).length;
    const modsSoldOut = allModifiers.length - modsInStock;
    return { drinksInStock, drinksSoldOut, modsInStock, modsSoldOut };
  }, [activeProducts, modifierGroups]);

  if (staffMenuQuery.isLoading) {
    return <StaffAvailabilitySkeleton />;
  }

  if (staffMenuQuery.isError || !staffMenuQuery.data) {
    return <ErrorBanner message="Unable to load menu availability." />;
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            Availability
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Flip switches to immediately hide or restock drinks, milks, and add-ons.
          </p>
        </div>

        {/* Filter Pill + Search */}
        <div className="flex flex-wrap items-center gap-2.5">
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
              Sold Out ({summary.drinksSoldOut + summary.modsSoldOut})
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
        <SummaryMetric index={0} label="Drinks In Stock" value={summary.drinksInStock} accent="var(--accent-primary)" />
        <SummaryMetric
          index={1}
          label="Drinks Sold Out"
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
          title={filterMode === 'sold_out' ? 'Everything is in stock' : 'No matching items'}
          message={
            filterMode === 'sold_out'
              ? 'All drinks, milks, and add-ons are currently available for customers.'
              : 'Try clearing your search to see all menu items.'
          }
        />
      ) : null}

      {/* Coffee Drinks Section */}
      {filteredProducts.length > 0 ? (
        <section className="animate-section-reveal space-y-3" aria-label="Coffee drinks availability">
          <h2 className="text-[0.8125rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Coffee Drinks ({filteredProducts.length})
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {productsScroll.visibleItems.map((product) => {
              const isBusy =
                toggleProductMutation.isPending &&
                toggleProductMutation.variables?.id === product.id;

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
                        product.isAvailable ? '' : 'opacity-50 grayscale'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[0.9375rem] font-bold">{product.name}</span>
                        {!product.isAvailable ? <SoldOutBadge /> : null}
                      </div>
                      <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {product.categoryName} ·{' '}
                        <span className="tabular-nums font-semibold" style={{ color: 'var(--price-accent)' }}>
                          {formatUsdCents(product.basePriceCents)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span
                      className="hidden text-[0.8125rem] font-semibold sm:inline"
                      style={{
                        color: product.isAvailable ? 'var(--accent-primary)' : 'var(--signal-danger)'
                      }}
                    >
                      {product.isAvailable ? 'In Stock' : 'Sold Out'}
                    </span>
                    <AvailabilitySwitch
                      checked={product.isAvailable}
                      disabled={isBusy}
                      label={`Toggle ${product.name} availability`}
                      onChange={() =>
                        toggleProductMutation.mutate({
                          id: product.id,
                          isAvailable: !product.isAvailable
                        })
                      }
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
    </div>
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
