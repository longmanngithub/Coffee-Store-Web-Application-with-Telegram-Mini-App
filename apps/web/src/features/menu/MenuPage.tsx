import { useQuery } from '@tanstack/react-query';
import {
  CakeSlice,
  ChevronDown,
  Clock,
  Coffee,
  Croissant,
  CupSoda,
  Flame,
  Layers,
  Leaf,
  MapPin,
  Plus,
  Salad,
  Sandwich,
  Search,
  Snowflake,
  Sparkles,
  UtensilsCrossed,
  X,
  Zap
} from 'lucide-react';
import { memo, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import Fuse from 'fuse.js';
import {
  DIETARY_TAG_LABELS,
  formatUsdCents,
  type ProductSummaryDto,
  type StorefrontCollectionDto
} from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { MenuPageSkeleton } from '../../design-system/PageSkeletons.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { useInventoryLiveSync } from '../../lib/inventorySync.js';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { PickupLocationPickerModal } from '../map/PickupLocationPickerModal.js';
import { PromoBanner } from './PromoBanner.js';

const FOOD_CATEGORY_SLUGS = new Set([
  'hot-breakfast',
  'bakery-pastries',
  'lunch-sandwiches',
  'sweet-treats',
  'oatmeal-yogurt-bowls'
]);

function isFoodCategorySlug(slug: string): boolean {
  return FOOD_CATEGORY_SLUGS.has(slug);
}

function getCategoryIcon(slug: string) {
  if (slug.includes('breakfast')) return UtensilsCrossed;
  if (slug.includes('bakery') || slug.includes('pastries')) return Croissant;
  if (slug.includes('lunch') || slug.includes('sandwiches')) return Sandwich;
  if (slug.includes('sweet') || slug.includes('treats')) return CakeSlice;
  if (slug.includes('oatmeal') || slug.includes('yogurt')) return Salad;
  if (slug.includes('espresso') && !slug.includes('shaken')) return Flame;
  if (slug.includes('shaken')) return Zap;
  if (slug.includes('cold') || slug.includes('blended')) return Snowflake;
  if (slug.includes('matcha') || slug.includes('tea')) return Leaf;
  if (slug.includes('botanical')) return Sparkles;
  if (slug.includes('milk') || slug.includes('signature') || slug.includes('mocha')) return CupSoda;
  return Coffee;
}

export function MenuPage() {
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const { locale } = useI18n();
  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);
  const { locations, selectedLocation } = usePickupLocation();
  const branchId = selectedLocation?.id;
  useInventoryLiveSync(true, branchId);
  const [menuKind, setMenuKind] = useState<'all' | 'drinks' | 'food'>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [activeCollection, setActiveCollection] = useState<StorefrontCollectionDto | null>(null);
  const menuSectionRef = useRef<HTMLElement | null>(null);

  const menuQuery = useQuery({
    queryKey: ['menu', merchantSlug ?? 'kampot-coffee', locale, branchId ?? null],
    queryFn: () => api.menu.list(branchId ? { branchId } : undefined)
  });

  const storefrontQuery = useQuery({
    queryKey: ['storefront', merchantSlug ?? 'kampot-coffee', branchId ?? null],
    queryFn: () => api.storefront.get(branchId ? { branchId } : undefined).catch(() => null),
    retry: false
  });

  const bundlesQuery = useQuery({
    queryKey: ['bundles', merchantSlug ?? 'kampot-coffee', branchId ?? null],
    queryFn: () => api.bundles.list(branchId ? { branchId } : undefined).catch(() => null),
    retry: false
  });

  const allProducts = menuQuery.data?.products ?? [];
  const collections = (storefrontQuery.data?.collections ?? []).filter((c) => c.isVisibleNow !== false);
  const bundles = bundlesQuery.data?.bundles ?? [];
  const productById = useMemo(
    () => new Map(allProducts.map((p) => [p.id, p])),
    [allProducts]
  );

  const filteredProducts = useMemo(() => {
    const baseProducts = allProducts.filter((p) => {
      if (menuKind === 'drinks' && isFoodCategorySlug(p.categorySlug)) {
        return false;
      }
      if (menuKind === 'food' && !isFoodCategorySlug(p.categorySlug)) {
        return false;
      }
      if (selectedCategory !== 'all' && p.categorySlug !== selectedCategory) {
        return false;
      }
      return true;
    });

    const q = searchTerm.trim();
    if (!q) {
      return baseProducts;
    }

    const fuse = new Fuse(baseProducts, {
      keys: [
        { name: 'name', weight: 2 },
        { name: 'description', weight: 1 },
        { name: 'categoryName', weight: 1 }
      ],
      threshold: 0.35,
      ignoreLocation: true
    });
    return fuse.search(q).map((match) => match.item);
  }, [allProducts, menuKind, selectedCategory, searchTerm]);

  const { categoryCounts, drinkCount, foodCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let drinks = 0;
    let food = 0;
    for (const p of allProducts) {
      counts.set(p.categorySlug, (counts.get(p.categorySlug) ?? 0) + 1);
      if (isFoodCategorySlug(p.categorySlug)) {
        food += 1;
      } else {
        drinks += 1;
      }
    }
    return { categoryCounts: counts, drinkCount: drinks, foodCount: food };
  }, [allProducts]);

  const { filteredDrinks, filteredFood } = useMemo(() => {
    const drinks: ProductSummaryDto[] = [];
    const food: ProductSummaryDto[] = [];
    for (const p of filteredProducts) {
      if (isFoodCategorySlug(p.categorySlug)) {
        food.push(p);
      } else {
        drinks.push(p);
      }
    }
    return { filteredDrinks: drinks, filteredFood: food };
  }, [filteredProducts]);

  const filterResetKey = `${menuKind}:${selectedCategory}:${searchTerm.trim().toLowerCase()}`;
  const drinksScroll = useInfiniteScroll(filteredDrinks, {
    initialCount: 20,
    step: 20,
    resetKey: filterResetKey
  });
  const foodScroll = useInfiniteScroll(filteredFood, {
    initialCount: 15,
    step: 15,
    resetKey: filterResetKey
  });
  const singleGridScroll = useInfiniteScroll(filteredProducts, {
    initialCount: 24,
    step: 24,
    resetKey: filterResetKey
  });

  if (menuQuery.isLoading) {
    return <MenuPageSkeleton />;
  }

  if (menuQuery.isError || !menuQuery.data) {
    return (
      <ErrorBanner
        title="Unable to load coffee menu"
        message={
          menuQuery.error instanceof Error
            ? menuQuery.error.message
            : 'Please check your connection and try again.'
        }
      />
    );
  }

  const { store, categories, banners } = menuQuery.data;
  const visibleCategories =
    menuKind === 'drinks'
      ? categories.filter((c) => !isFoodCategorySlug(c.slug))
      : menuKind === 'food'
        ? categories.filter((c) => isFoodCategorySlug(c.slug))
        : categories;
  const segmentTotalCount =
    menuKind === 'drinks' ? drinkCount : menuKind === 'food' ? foodCount : allProducts.length;
  const isDefaultView =
    menuKind === 'all' && selectedCategory === 'all' && searchTerm.trim().length === 0;
  const activeBranchName = selectedLocation?.name ?? store.pickupAddress;
  const activeHours = selectedLocation?.operatingHoursText ?? store.operatingHoursText;
  const activeDistrict = selectedLocation?.district;

  function handleMenuKindChange(nextKind: 'all' | 'drinks' | 'food') {
    setMenuKind(nextKind);
    if (selectedCategory !== 'all') {
      const stillValid =
        nextKind === 'all' ||
        (nextKind === 'drinks' && !isFoodCategorySlug(selectedCategory)) ||
        (nextKind === 'food' && isFoodCategorySlug(selectedCategory));
      if (!stillValid) {
        setSelectedCategory('all');
      }
    }
  }

  return (
    <div className="w-full min-w-0 max-w-full space-y-6 overflow-x-clip">
      {/* Top Pickup Location & Desktop Search Header */}
      <section aria-label="Store pickup information" className="space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-5">
          <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setLocationPickerOpen(true)}
              className="group min-w-0 flex-1 rounded-2xl py-0.5 text-left transition-opacity hover:opacity-85 cursor-pointer"
            >
              <div
                className="flex flex-wrap items-center gap-1.5 text-[0.75rem] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>Pickup in Phnom Penh</span>
                {activeDistrict ? (
                  <>
                    <span>·</span>
                    <span style={{ color: 'var(--accent-primary)' }}>{activeDistrict}</span>
                  </>
                ) : null}
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  {activeHours}
                </span>
                {locations.length > 1 ? (
                  <>
                    <span>·</span>
                    <span>{locations.length} branches</span>
                  </>
                ) : null}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5">
                <h1 className="truncate text-[1.0625rem] font-bold tracking-tight sm:text-[1.25rem]">
                  {activeBranchName}
                </h1>
                <ChevronDown
                  className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-y-0.5"
                  style={{ color: 'var(--accent-primary)' }}
                  aria-hidden="true"
                />
              </div>
            </button>

            <Link
              to={toTenant('/map')}
              aria-label="Open Phnom Penh pickup location map"
              title="View Phnom Penh branches on map"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform duration-150 hover:scale-105 active:scale-95 md:hidden"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--on-accent)'
              }}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>

          {/* Search Pill + Desktop Map Pill */}
          <div className="flex items-center gap-2.5 md:w-[380px] lg:w-[420px] md:shrink-0">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--text-secondary)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search Kampot Coffee drinks & food…"
                aria-label="Search drinks"
                className="min-h-[44px] w-full rounded-full pl-11 pr-10 text-[0.9375rem] transition-colors"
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
                  className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <Link
              to={toTenant('/map')}
              aria-label="Open Phnom Penh pickup location map"
              title="View Phnom Penh branches on map"
              className="hidden md:flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform duration-150 hover:scale-105 active:scale-95"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--on-accent)'
              }}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {!store.isOpen ? (
          <div
            role="status"
            className="rounded-2xl px-4 py-3 text-[0.875rem] font-medium"
            style={{
              backgroundColor: 'var(--signal-danger-bg)',
              color: 'var(--signal-danger)'
            }}
          >
            Kampot Coffee is currently closed for pickup orders. You can still browse our menu.
          </div>
        ) : selectedLocation && !selectedLocation.isOpen ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-[0.875rem] font-medium"
            style={{
              backgroundColor: 'var(--signal-preparing-bg)',
              color: 'var(--signal-preparing)'
            }}
          >
            <span>{selectedLocation.name} is temporarily closed. Switch to another Phnom Penh branch to order.</span>
            <button
              type="button"
              onClick={() => setLocationPickerOpen(true)}
              className="font-bold underline cursor-pointer"
            >
              Switch Branch
            </button>
          </div>
        ) : null}
      </section>

      {/* Database-Backed Banner Carousel */}
      {isDefaultView ? (
        <PromoBanner
          banners={banners}
          categories={categories}
          products={allProducts}
          onSelectCategory={(slug) => {
            setMenuKind(
              slug === 'all' ? 'all' : isFoodCategorySlug(slug) ? 'food' : 'drinks'
            );
            setSelectedCategory(slug);
            setSearchTerm('');
            menuSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      ) : null}

      {/* Storefront CMS Collections & Configurable Combo Banners */}
      {isDefaultView && (collections.length > 0 || bundles.length > 0) ? (
        (() => {
          const bothPresent = collections.length > 0 && bundles.length > 0;
          const cardGridClass = bothPresent
            ? 'grid grid-cols-1 gap-3.5'
            : 'grid grid-cols-1 gap-3.5 md:grid-cols-2';
          return (
        <>
        <section
          aria-label="Curated collections and combo deals"
          className={
            bothPresent
              ? 'grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start'
              : 'space-y-5'
          }
        >
          {collections.length > 0 ? (
            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[1rem] font-bold tracking-tight">
                  <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                  <span>Featured Collections</span>
                </h2>
              </div>
              <div className={cardGridClass}>
                {collections.map((col) => {
                  const colProducts =
                    col.products && col.products.length > 0
                      ? col.products
                      : col.productIds
                          .map((id) => productById.get(id))
                          .filter((p): p is ProductSummaryDto => Boolean(p));
                  const coverImage =
                    col.heroImagePath ?? colProducts.find((p) => p.imagePath)?.imagePath ?? null;
                  const itemCount = colProducts.length || col.productIds.length;

                  return (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => setActiveCollection(col)}
                      className="group/banner relative flex min-h-[184px] w-full flex-col justify-between overflow-hidden rounded-3xl border p-5 text-left shadow-sm transition-transform duration-200 hover:-translate-y-0.5 active:scale-[0.99] cursor-pointer sm:min-h-[196px] sm:p-6"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: '#132119'
                      }}
                    >
                      {coverImage ? (
                        <img
                          src={coverImage}
                          alt={col.title}
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover/banner:scale-105"
                        />
                      ) : null}
                      <div
                        aria-hidden="true"
                        className="absolute inset-0"
                        style={{
                          background: coverImage
                            ? 'linear-gradient(120deg, rgba(13, 25, 18, 0.90) 0%, rgba(13, 25, 18, 0.68) 58%, rgba(13, 25, 18, 0.34) 100%)'
                            : 'linear-gradient(135deg, #10261A 0%, #1B3D2A 55%, #007A3D 100%)'
                        }}
                      />

                      {colProducts.length > 0 ? (
                        <div className="pointer-events-none relative z-10 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-white backdrop-blur-sm">
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            <span>Collection · {itemCount} {itemCount === 1 ? 'item' : 'items'}</span>
                          </span>
                          <div className="hidden -space-x-2 sm:flex">
                            {colProducts.slice(0, 3).map((prod) =>
                              prod.imagePath ? (
                                <img
                                  key={prod.id}
                                  src={prod.imagePath}
                                  alt=""
                                  aria-hidden="true"
                                  className="h-8 w-8 rounded-full border-2 border-white/80 object-cover shadow-sm"
                                />
                              ) : null
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="relative z-10 inline-flex w-fit items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-white backdrop-blur-sm">
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          <span>Featured Collection</span>
                        </span>
                      )}

                      <div className="relative z-10 mt-4 flex items-end justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3 className="font-display text-[1.1875rem] font-bold leading-snug text-white sm:text-[1.3125rem]">
                            {col.title}
                          </h3>
                          {col.subtitle ? (
                            <p className="line-clamp-2 text-[0.8125rem] leading-snug text-white/80">
                              {col.subtitle}
                            </p>
                          ) : null}
                        </div>
                        <span className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full bg-white px-3.5 text-[0.75rem] font-bold text-[#142019] shadow-sm transition-transform group-hover/banner:scale-105">
                          Explore
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {bundles.length > 0 ? (
            <div className="min-w-0 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[1rem] font-bold tracking-tight">
                  <Layers className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                  <span>Combo Deals</span>
                </h2>
              </div>
              <div className={cardGridClass}>
                {bundles.map((bundle) => {
                  const defaultFirstProductId = bundle.slots[0]?.items.find((i) => i.isDefault)?.productId
                    ?? bundle.slots[0]?.items[0]?.productId;
                  const fallbackProductImg = defaultFirstProductId
                    ? productById.get(defaultFirstProductId)?.imagePath ?? null
                    : null;
                  const bannerImage = bundle.imagePath ?? fallbackProductImg;

                  return (
                    <div
                      key={bundle.id}
                      className="group/banner relative flex min-h-[184px] w-full flex-col justify-between overflow-hidden rounded-3xl border p-5 shadow-sm sm:min-h-[196px] sm:p-6"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: '#251710'
                      }}
                    >
                      {bannerImage ? (
                        <img
                          src={bannerImage}
                          alt={bundle.name}
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover/banner:scale-105"
                        />
                      ) : null}
                      <div
                        aria-hidden="true"
                        className="absolute inset-0"
                        style={{
                          background: bannerImage
                            ? 'linear-gradient(125deg, rgba(28, 17, 11, 0.92) 0%, rgba(28, 17, 11, 0.70) 56%, rgba(28, 17, 11, 0.38) 100%)'
                            : 'linear-gradient(135deg, #2B180D 0%, #4A2A17 55%, #8A4A1C 100%)'
                        }}
                      />

                      <div className="relative z-10 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-white backdrop-blur-sm">
                          <Layers className="h-3 w-3" aria-hidden="true" />
                          <span className="truncate">
                            {bundle.slots.map((s) => s.slotName).join(' + ')}
                          </span>
                        </span>
                        <span className="shrink-0 rounded-full bg-[#F4974C] px-3 py-1 tabular-nums text-[0.8125rem] font-extrabold text-[#1D120B] shadow-sm">
                          {formatUsdCents(bundle.bundlePriceCents)}
                        </span>
                      </div>

                      <div className="relative z-10 mt-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3 className="font-display text-[1.1875rem] font-bold leading-snug text-white sm:text-[1.3125rem]">
                            {bundle.name}
                          </h3>
                          {bundle.description ? (
                            <p className="line-clamp-2 text-[0.8125rem] leading-snug text-white/80">
                              {bundle.description}
                            </p>
                          ) : null}
                          {!bundle.isAvailableNow && bundle.unavailableReason ? (
                            <p className="text-[0.75rem] font-semibold text-amber-300">
                              {bundle.unavailableReason}
                            </p>
                          ) : null}
                        </div>
                        <Link
                          to={toTenant(`/combo/${bundle.slug}`)}
                          className="inline-flex min-h-[40px] w-full shrink-0 items-center justify-center rounded-full bg-[#FAF4EC] px-4 text-[0.8125rem] font-bold text-[#2B180D] shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98] sm:w-auto"
                        >
                          Configure Combo
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>

          <ModalDialog
            open={Boolean(activeCollection)}
            onOpenChange={(open) => {
              if (!open) setActiveCollection(null);
            }}
            title={activeCollection ? activeCollection.title : 'Collection'}
            description={activeCollection?.subtitle ?? activeCollection?.description ?? undefined}
            maxWidthClass="max-w-xl"
          >
            {activeCollection ? (
              <div className="space-y-2.5">
                {(activeCollection.products && activeCollection.products.length > 0
                  ? activeCollection.products
                  : activeCollection.productIds
                      .map((id) => productById.get(id))
                      .filter((p): p is ProductSummaryDto => Boolean(p))
                ).map((prod) => (
                  <Link
                    key={prod.id}
                    to={toTenant(`/drink/${prod.slug}`)}
                    onClick={() => setActiveCollection(null)}
                    className="flex items-center justify-between gap-3 rounded-2xl border p-3 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-canvas)'
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <DrinkImage
                        src={prod.imagePath}
                        alt={prod.name}
                        className="h-12 w-12 shrink-0 rounded-xl"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-[0.9375rem] font-bold">{prod.name}</div>
                        <div className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {prod.categoryName}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 tabular-nums text-[0.9375rem] font-extrabold" style={{ color: 'var(--price-accent)' }}>
                      {formatUsdCents(prod.scheduledPriceCents ?? prod.basePriceCents)}
                    </span>
                  </Link>
                ))}
              </div>
            ) : null}
          </ModalDialog>
        </>
          );
        })()
      ) : null}

      {/* Drinks vs Food Segmented Switcher & Category Filter Strip */}
      <section aria-label="Menu categories" className="min-w-0 space-y-3.5">
        <div className="flex flex-col items-stretch gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[1.0625rem] font-bold tracking-tight">Menu</h2>
              {selectedCategory !== 'all' ? (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className="text-[0.8125rem] font-semibold cursor-pointer hover:underline sm:hidden"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  See All ({segmentTotalCount})
                </button>
              ) : null}
            </div>
            <div
              role="tablist"
              aria-label="Filter by Drinks or Food"
              className="grid w-full grid-cols-3 items-center rounded-full p-1 sm:inline-flex sm:w-auto"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              {(
                [
                  { id: 'all', label: `All (${allProducts.length})`, icon: Sparkles },
                  { id: 'drinks', label: `Drinks (${drinkCount})`, icon: Coffee },
                  { id: 'food', label: `Food (${foodCount})`, icon: Croissant }
                ] as const
              ).map((seg) => {
                const active = menuKind === seg.id;
                const SegIcon = seg.icon;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleMenuKindChange(seg.id)}
                    className="inline-flex min-h-[34px] min-w-0 items-center justify-center gap-1 rounded-full px-2 py-1 text-[0.75rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer sm:px-3.5 sm:text-[0.8125rem] sm:gap-1.5"
                    style={{
                      backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      boxShadow: active ? '0 1px 3px rgba(0, 0, 0, 0.08)' : 'none'
                    }}
                  >
                    <SegIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{seg.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedCategory !== 'all' ? (
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className="hidden text-[0.8125rem] font-semibold cursor-pointer hover:underline sm:inline-block"
              style={{ color: 'var(--accent-primary)' }}
            >
              See All ({segmentTotalCount})
            </button>
          ) : null}
        </div>

        <div
          className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 md:flex-wrap"
          role="tablist"
          aria-label="Menu categories"
        >
          <CategoryPill
            active={selectedCategory === 'all'}
            onClick={() => setSelectedCategory('all')}
            icon={menuKind === 'food' ? UtensilsCrossed : Coffee}
          >
            All {menuKind === 'drinks' ? 'Drinks' : menuKind === 'food' ? 'Food' : ''} ({segmentTotalCount})
          </CategoryPill>
          {visibleCategories.map((cat) => (
            <CategoryPill
              key={cat.id}
              active={selectedCategory === cat.slug}
              onClick={() => setSelectedCategory(cat.slug)}
              icon={getCategoryIcon(cat.slug)}
            >
              {cat.name}
              {categoryCounts.get(cat.slug) ? ` (${categoryCounts.get(cat.slug)})` : ''}
            </CategoryPill>
          ))}
        </div>
      </section>

      {/* Borderless Minimal Menu Grid (Separated Drinks & Food when viewing All) */}
      <section ref={menuSectionRef} id="coffee-menu" aria-label="Kampot Coffee menu" className="space-y-6 scroll-mt-20">
        {filteredProducts.length === 0 ? (
          <EmptyState
            title="No items match your filter"
            message="Try switching between Drinks and Food, picking another category, or clearing your search."
          />
        ) : menuKind === 'all' && selectedCategory === 'all' ? (
          <div
            key={`split:${searchTerm.trim().toLowerCase()}`}
            className="animate-tab-panel space-y-8"
          >
            {filteredDrinks.length > 0 ? (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center gap-2">
                    <Coffee className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <h2 className="text-[1.125rem] font-bold tracking-tight">Drinks</h2>
                  </div>
                  <span className="tabular-nums text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {filteredDrinks.length} {filteredDrinks.length === 1 ? 'drink' : 'drinks'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {drinksScroll.visibleItems.map((product, idx) => (
                    <ProductGridItem key={product.id} product={product} index={idx} />
                  ))}
                </div>
                <InfiniteScrollSentinel
                  hasMore={drinksScroll.hasMore}
                  remainingCount={drinksScroll.remainingCount}
                  sentinelRef={drinksScroll.sentinelRef}
                  onLoadMore={drinksScroll.loadMore}
                  itemLabel="drinks"
                />
              </div>
            ) : null}

            {filteredFood.length > 0 ? (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <div className="flex items-center gap-2">
                    <Croissant className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <h2 className="text-[1.125rem] font-bold tracking-tight">Food &amp; Bakery</h2>
                  </div>
                  <span className="tabular-nums text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {filteredFood.length} {filteredFood.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {foodScroll.visibleItems.map((product, idx) => (
                    <ProductGridItem key={product.id} product={product} index={idx} />
                  ))}
                </div>
                <InfiniteScrollSentinel
                  hasMore={foodScroll.hasMore}
                  remainingCount={foodScroll.remainingCount}
                  sentinelRef={foodScroll.sentinelRef}
                  onLoadMore={foodScroll.loadMore}
                  itemLabel="items"
                />
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="text-[1.0625rem] font-bold tracking-tight">
                {selectedCategory === 'all'
                  ? searchTerm.trim()
                    ? `Results for "${searchTerm.trim()}"`
                    : menuKind === 'food'
                      ? 'Food & Bakery'
                      : 'Drinks'
                  : categories.find((c) => c.slug === selectedCategory)?.name ?? 'Menu'}
              </h2>
              <span className="tabular-nums text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
              </span>
            </div>

            <div
              key={`${menuKind}:${selectedCategory}:${searchTerm.trim().toLowerCase()}`}
              className="animate-tab-panel grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
            >
              {singleGridScroll.visibleItems.map((product, idx) => (
                <ProductGridItem key={product.id} product={product} index={idx} />
              ))}
            </div>
            <InfiniteScrollSentinel
              hasMore={singleGridScroll.hasMore}
              remainingCount={singleGridScroll.remainingCount}
              sentinelRef={singleGridScroll.sentinelRef}
              onLoadMore={singleGridScroll.loadMore}
              itemLabel={menuKind === 'drinks' ? 'drinks' : 'items'}
            />
          </div>
        )}
      </section>

      <PickupLocationPickerModal
        open={locationPickerOpen}
        onOpenChange={setLocationPickerOpen}
      />
    </div>
  );
}

const ProductGridItem = memo(function ProductGridItem({
  product,
  index
}: {
  product: ProductSummaryDto;
  index: number;
}) {
  const { locale } = useI18n();
  const primaryDietary = product.dietaryTags?.[0];

  return (
    <Link
      to={buildMerchantPath(`/drink/${product.slug}`, getActiveMerchantSlug())}
      className="animate-card-reveal card-interactive group flex flex-col rounded-2xl focus-visible:rounded-2xl"
      style={{ animationDelay: `${Math.min(index, 14) * 24}ms` }}
    >
      <DrinkImage
        src={product.imagePath}
        alt={product.name}
        className="aspect-square w-full"
      />

      <div className="mt-2.5 flex flex-1 flex-col justify-between gap-2">
        <div>
          <h3 className="line-clamp-2 text-[0.9375rem] font-semibold leading-snug">
            {product.name}
          </h3>
          {!product.isAvailable || product.availabilityWindowLabel || primaryDietary ? (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {!product.isAvailable ? <SoldOutBadge /> : null}
              {product.activePriceLabel ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {product.activePriceLabel}
                </span>
              ) : null}
              {product.availabilityWindowLabel ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  {product.availabilityWindowLabel}
                </span>
              ) : null}
              {primaryDietary ? (
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {DIETARY_TAG_LABELS[primaryDietary][locale]}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span
            className="tabular-nums text-[0.9375rem] font-bold sm:text-[1rem]"
            style={{ color: 'var(--price-accent)' }}
          >
            {formatUsdCents(product.basePriceCents)}
          </span>
          <span
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform duration-200 group-hover:scale-105 active:scale-90"
            style={{
              backgroundColor: product.isAvailable ? 'var(--accent-primary)' : 'var(--bg-subtle)',
              color: product.isAvailable ? 'var(--on-accent)' : 'var(--text-secondary)'
            }}
            aria-hidden="true"
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
          </span>
        </div>
      </div>
    </Link>
  );
});

function CategoryPill({
  active,
  onClick,
  icon: Icon,
  children
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Coffee;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-[0.875rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
      style={{
        backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-subtle)',
        color: active ? 'var(--on-accent)' : 'var(--text-primary)'
      }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </button>
  );
}
