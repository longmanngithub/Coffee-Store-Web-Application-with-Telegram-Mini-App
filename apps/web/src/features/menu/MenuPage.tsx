import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  Clock,
  Coffee,
  CupSoda,
  Flame,
  MapPin,
  Plus,
  Search,
  Snowflake,
  X
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents, type ProductSummaryDto } from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { usePickupLocation } from '../map/PickupLocationContext.js';
import { PickupLocationPickerModal } from '../map/PickupLocationPickerModal.js';
import { PromoBanner } from './PromoBanner.js';

function getCategoryIcon(slug: string) {
  if (slug.includes('espresso')) return Flame;
  if (slug.includes('cold')) return Snowflake;
  if (slug.includes('milk') || slug.includes('signature')) return CupSoda;
  return Coffee;
}

export function MenuPage() {
  const { locations, selectedLocation } = usePickupLocation();
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const menuSectionRef = useRef<HTMLElement | null>(null);

  const menuQuery = useQuery({
    queryKey: ['menu'],
    queryFn: () => api.menu.list()
  });

  const allProducts = menuQuery.data?.products ?? [];

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allProducts.filter((p) => {
      if (selectedCategory !== 'all' && p.categorySlug !== selectedCategory) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });
  }, [allProducts, selectedCategory, searchTerm]);

  if (menuQuery.isLoading) {
    return (
      <div className="space-y-6">
        <div
          className="h-14 animate-pulse rounded-2xl"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        />
        <div
          className="h-52 animate-pulse rounded-3xl"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="space-y-2.5">
              <div
                className="aspect-square animate-pulse rounded-2xl"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              />
              <div
                className="h-4 w-3/4 animate-pulse rounded"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              />
            </div>
          ))}
        </div>
      </div>
    );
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

  const { store, categories } = menuQuery.data;
  const isDefaultView = selectedCategory === 'all' && searchTerm.trim().length === 0;
  const activeBranchName = selectedLocation?.name ?? store.pickupAddress;
  const activeHours = selectedLocation?.operatingHoursText ?? store.operatingHoursText;
  const activeDistrict = selectedLocation?.district;

  return (
    <div className="space-y-6">
      {/* Top Pickup Location Bar */}
      <section aria-label="Store pickup information" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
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
            to="/map"
            aria-label="Open Phnom Penh pickup location map"
            title="View Phnom Penh branches on map"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform duration-150 hover:scale-105 active:scale-95"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--on-accent)'
            }}
          >
            <MapPin className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        {/* Minimal Pill Search Bar */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search Kampot Coffee drinks…"
            aria-label="Search drinks"
            className="min-h-[46px] w-full rounded-full pl-11 pr-10 text-[0.9375rem] transition-colors"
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

      {/* Redesigned Full-Bleed Banner Carousel */}
      {isDefaultView ? (
        <PromoBanner
          categories={categories}
          products={allProducts}
          onSelectCategory={(slug) => {
            setSelectedCategory(slug);
            setSearchTerm('');
            menuSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
        />
      ) : null}

      {/* Category Filter Strip */}
      <section aria-label="Drink categories" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[1.0625rem] font-bold tracking-tight">Category</h2>
          {selectedCategory !== 'all' ? (
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className="text-[0.8125rem] font-semibold cursor-pointer hover:underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              See All
            </button>
          ) : null}
        </div>

        <div
          className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Drink categories"
        >
          <CategoryPill
            active={selectedCategory === 'all'}
            onClick={() => setSelectedCategory('all')}
            icon={Coffee}
          >
            All
          </CategoryPill>
          {categories.map((cat) => (
            <CategoryPill
              key={cat.id}
              active={selectedCategory === cat.slug}
              onClick={() => setSelectedCategory(cat.slug)}
              icon={getCategoryIcon(cat.slug)}
            >
              {cat.name}
            </CategoryPill>
          ))}
        </div>
      </section>

      {/* Borderless Minimal Drink Grid */}
      <section ref={menuSectionRef} id="coffee-menu" aria-label="Coffee menu" className="space-y-3.5 scroll-mt-20">
        <div className="flex items-center justify-between">
          <h2 className="text-[1.0625rem] font-bold tracking-tight">
            {selectedCategory === 'all'
              ? searchTerm.trim()
                ? `Results for "${searchTerm.trim()}"`
                : 'Menu'
              : categories.find((c) => c.slug === selectedCategory)?.name ?? 'Menu'}
          </h2>
          <span className="text-[0.8125rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
            {filteredProducts.length} {filteredProducts.length === 1 ? 'drink' : 'drinks'}
          </span>
        </div>

        {filteredProducts.length === 0 ? (
          <EmptyState
            title="No drinks match your filter"
            message="Try another category or clear your search to see the full Kampot Coffee menu."
          />
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
            {filteredProducts.map((product, idx) => (
              <ProductGridItem key={product.id} product={product} index={idx} />
            ))}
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

function ProductGridItem({
  product,
  index
}: {
  product: ProductSummaryDto;
  index: number;
}) {
  return (
    <Link
      to={`/drink/${product.slug}`}
      className="animate-card-reveal group flex flex-col rounded-2xl transition-transform duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.98] focus-visible:rounded-2xl"
      style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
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
          {!product.isAvailable ? (
            <div className="mt-1">
              <SoldOutBadge />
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
}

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
