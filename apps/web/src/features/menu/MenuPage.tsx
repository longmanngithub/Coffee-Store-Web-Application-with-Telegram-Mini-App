import { useQuery } from '@tanstack/react-query';
import { Clock, MapPin, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents, type TemperatureMode } from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';

function temperatureLabel(mode: TemperatureMode): string {
  switch (mode) {
    case 'hot_only':
      return 'Hot only';
    case 'iced_only':
      return 'Iced only';
    case 'hot_and_iced':
      return 'Hot · Iced';
  }
}

export function MenuPage() {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const menuQuery = useQuery({
    queryKey: ['menu'],
    queryFn: () => api.menu.list()
  });

  const filteredProducts = useMemo(() => {
    const products = menuQuery.data?.products ?? [];
    const q = searchTerm.trim().toLowerCase();
    return products.filter((p) => {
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
  }, [menuQuery.data?.products, selectedCategory, searchTerm]);

  if (menuQuery.isLoading) {
    return (
      <div className="space-y-6">
        <div
          className="h-20 animate-pulse rounded-2xl"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-72 animate-pulse rounded-2xl"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            />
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

  return (
    <div className="space-y-6">
      {/* Compact Store Pickup Strip */}
      <section
        className="surface-card rounded-2xl p-4 sm:p-5"
        aria-label="Store pickup information"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-[1.5rem] font-semibold tracking-tight sm:text-[1.75rem]">
              {store.storeName}
            </h1>
            <p className="mt-0.5 text-[0.9375rem]" style={{ color: 'var(--text-secondary)' }}>
              {store.tagline}
            </p>
          </div>
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{store.pickupAddress}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{store.operatingHoursText}</span>
            </span>
          </div>
        </div>

        {!store.isOpen ? (
          <div
            role="status"
            className="mt-3 rounded-xl px-3.5 py-2.5 text-[0.875rem] font-medium"
            style={{
              backgroundColor: 'var(--signal-danger-bg)',
              color: 'var(--signal-danger)'
            }}
          >
            The bar is currently closed for pickup orders. You can still browse our drinks.
          </div>
        ) : null}
      </section>

      {/* Category Filter + Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="flex items-center gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label="Drink categories"
        >
          <CategoryPill
            active={selectedCategory === 'all'}
            onClick={() => setSelectedCategory('all')}
          >
            All
          </CategoryPill>
          {categories.map((cat) => (
            <CategoryPill
              key={cat.id}
              active={selectedCategory === cat.slug}
              onClick={() => setSelectedCategory(cat.slug)}
            >
              {cat.name}
            </CategoryPill>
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
            placeholder="Search drinks…"
            aria-label="Search drinks"
            className="min-h-[44px] w-full rounded-xl border pl-10 pr-9 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
          {searchTerm ? (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Drink Grid */}
      {filteredProducts.length === 0 ? (
        <EmptyState
          title="No drinks match your filter"
          message="Try another category or clear your search to see the full coffee menu."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredProducts.map((product) => (
            <Link
              key={product.id}
              to={`/drink/${product.slug}`}
              className="surface-card group flex gap-3.5 rounded-2xl p-3.5 transition-transform hover:-translate-y-0.5 sm:flex-col sm:gap-3 sm:p-4"
            >
              <DrinkImage
                src={product.imagePath}
                alt={product.name}
                className="aspect-[4/5] w-24 shrink-0 sm:w-full"
              />
              <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-[1.0625rem] font-semibold leading-snug">
                      {product.name}
                    </h2>
                    <span className="tabular-nums shrink-0 text-[1rem] font-semibold">
                      {formatUsdCents(product.basePriceCents)}
                    </span>
                  </div>
                  <p
                    className="mt-1 line-clamp-2 text-[0.875rem] leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {product.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    {temperatureLabel(product.temperatureMode)}
                  </span>
                  {!product.isAvailable ? <SoldOutBadge /> : null}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function CategoryPill({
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
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className="min-h-[40px] shrink-0 rounded-full px-4 py-1.5 text-[0.875rem] font-semibold transition-colors cursor-pointer"
      style={{
        backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-subtle)',
        color: active ? 'var(--on-accent)' : 'var(--text-primary)'
      }}
    >
      {children}
    </button>
  );
}
