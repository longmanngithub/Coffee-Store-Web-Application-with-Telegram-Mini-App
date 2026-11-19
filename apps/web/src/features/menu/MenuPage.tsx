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
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents, type ProductSummaryDto } from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { SoldOutBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { usePlatform } from '../../platform/context.js';

function getCategoryIcon(slug: string) {
  if (slug.includes('espresso')) return Flame;
  if (slug.includes('cold')) return Snowflake;
  if (slug.includes('milk') || slug.includes('signature')) return CupSoda;
  return Coffee;
}

interface PromoSlide {
  id: string;
  eyebrow: string;
  subtitle: string;
  headline: string;
  slug: string;
  imagePath: string | null;
  lightBg: string;
  darkBg: string;
  eyebrowColorLight: string;
  eyebrowColorDark: string;
  headlineColorLight: string;
  headlineColorDark: string;
}

export function MenuPage() {
  const { colorScheme } = usePlatform();
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [activeSlide, setActiveSlide] = useState(0);
  const [carouselPaused, setCarouselPaused] = useState(false);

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

  const promoSlides = useMemo<PromoSlide[]>(() => {
    if (allProducts.length === 0) return [];
    const pick1 =
      allProducts.find((p) => p.slug === 'iced-brown-sugar-espresso') ?? allProducts[0]!;
    const pick2 =
      allProducts.find((p) => p.slug === 'spanish-latte') ?? allProducts[1] ?? pick1;
    const pick3 =
      allProducts.find((p) => p.slug === 'cold-brew') ?? allProducts[2] ?? pick1;

    return [
      {
        id: 'slide-1',
        eyebrow: 'New!',
        subtitle: `${pick1.name} Series`,
        headline: 'IN FULL BLOOM',
        slug: pick1.slug,
        imagePath: pick1.imagePath,
        lightBg: 'linear-gradient(125deg, #FDE8F3 0%, #FDF2F8 52%, #FCE0EE 100%)',
        darkBg: 'linear-gradient(125deg, #2D1824 0%, #241620 55%, #341A29 100%)',
        eyebrowColorLight: '#007A3D',
        eyebrowColorDark: '#5CE09B',
        headlineColorLight: '#8E1159',
        headlineColorDark: '#F9A8D4'
      },
      {
        id: 'slide-2',
        eyebrow: 'Barista Pick',
        subtitle: `Silky ${pick2.name}`,
        headline: 'SIGNATURE CRAFT',
        slug: pick2.slug,
        imagePath: pick2.imagePath,
        lightBg: 'linear-gradient(125deg, #E7F5EC 0%, #F3FAF6 55%, #DCF0E4 100%)',
        darkBg: 'linear-gradient(125deg, #13281E 0%, #172E23 55%, #11241B 100%)',
        eyebrowColorLight: '#D96B1B',
        eyebrowColorDark: '#F4A259',
        headlineColorLight: '#005F2E',
        headlineColorDark: '#6EE7B7'
      },
      {
        id: 'slide-3',
        eyebrow: '18-Hour Steep',
        subtitle: `${pick3.name} Collection`,
        headline: 'SMOOTH & CHILLED',
        slug: pick3.slug,
        imagePath: pick3.imagePath,
        lightBg: 'linear-gradient(125deg, #FEF1E2 0%, #FFF8F0 55%, #FCE7D0 100%)',
        darkBg: 'linear-gradient(125deg, #2A2016 0%, #231B13 55%, #302418 100%)',
        eyebrowColorLight: '#007A3D',
        eyebrowColorDark: '#5CE09B',
        headlineColorLight: '#9A4409',
        headlineColorDark: '#FDBA74'
      }
    ];
  }, [allProducts]);

  useEffect(() => {
    if (promoSlides.length <= 1 || carouselPaused) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % promoSlides.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [promoSlides.length, carouselPaused]);

  if (menuQuery.isLoading) {
    return (
      <div className="space-y-6">
        <div
          className="h-14 animate-pulse rounded-2xl"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        />
        <div
          className="h-44 animate-pulse rounded-3xl"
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
  const currentSlide = promoSlides[activeSlide] ?? promoSlides[0];
  const isDark = colorScheme === 'dark';

  return (
    <div className="space-y-6">
      {/* Top Pickup Location Bar */}
      <section aria-label="Store pickup information" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <Link
            to="/map"
            className="group min-w-0 flex-1 rounded-2xl py-0.5 transition-opacity hover:opacity-85"
          >
            <div
              className="flex items-center gap-1.5 text-[0.75rem] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>Pickup at</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {store.operatingHoursText}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <h1 className="truncate text-[1.0625rem] font-bold tracking-tight sm:text-[1.25rem]">
                {store.pickupAddress}
              </h1>
              <ChevronDown
                className="h-4 w-4 shrink-0 transition-transform group-hover:translate-y-0.5"
                style={{ color: 'var(--accent-primary)' }}
                aria-hidden="true"
              />
            </div>
          </Link>

          <Link
            to="/map"
            aria-label="Open pickup location map"
            title="View on OpenStreetMap"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full shadow-sm transition-transform active:scale-95"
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
            placeholder="Can we get your order?"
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
            The bar is currently closed for pickup orders. You can still browse our menu.
          </div>
        ) : null}
      </section>

      {/* Editorial Promo Carousel (Screenshot 2 style) */}
      {isDefaultView && currentSlide ? (
        <section
          aria-label="Featured seasonal drinks"
          onMouseEnter={() => setCarouselPaused(true)}
          onMouseLeave={() => setCarouselPaused(false)}
          className="space-y-3"
        >
          <Link
            to={`/drink/${currentSlide.slug}`}
            className="group relative flex items-center gap-4 overflow-hidden rounded-3xl px-5 py-5 transition-all sm:gap-8 sm:px-8 sm:py-6"
            style={{
              background: isDark ? currentSlide.darkBg : currentSlide.lightBg
            }}
          >
            {/* Left Product Visual */}
            <div className="relative z-10 h-28 w-28 shrink-0 overflow-hidden rounded-2xl shadow-md sm:h-36 sm:w-36">
              {currentSlide.imagePath ? (
                <img
                  src={currentSlide.imagePath}
                  alt={currentSlide.subtitle}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <div
                  className="flex h-full w-full items-center justify-center"
                  style={{ backgroundColor: 'var(--bg-product-tile)' }}
                >
                  <Coffee className="h-10 w-10 opacity-40" aria-hidden="true" />
                </div>
              )}
            </div>

            {/* Right Editorial Copy + Emerald CTA */}
            <div className="relative z-10 min-w-0 flex-1 space-y-1">
              <div
                className="text-[0.9375rem] italic font-semibold tracking-tight sm:text-[1.0625rem]"
                style={{
                  fontFamily: 'var(--font-serif)',
                  color: isDark ? currentSlide.eyebrowColorDark : currentSlide.eyebrowColorLight
                }}
              >
                {currentSlide.eyebrow}
              </div>
              <div
                className="truncate text-[0.9375rem] font-bold leading-snug sm:text-[1.125rem]"
                style={{
                  color: isDark ? currentSlide.headlineColorDark : currentSlide.headlineColorLight
                }}
              >
                {currentSlide.subtitle}
              </div>
              <h2
                className="text-[1.375rem] font-extrabold leading-none tracking-tight sm:text-[2rem]"
                style={{
                  fontFamily: 'var(--font-serif)',
                  color: isDark ? currentSlide.headlineColorDark : currentSlide.headlineColorLight
                }}
              >
                {currentSlide.headline}
              </h2>
              <div className="pt-2">
                <span
                  className="inline-flex items-center rounded-full px-4 py-1.5 text-[0.75rem] font-bold shadow-sm transition-transform group-hover:scale-[1.03] sm:text-[0.8125rem]"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--on-accent)'
                  }}
                >
                  See Details
                </span>
              </div>
            </div>
          </Link>

          {/* Pagination Dots */}
          <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Featured slides">
            {promoSlides.map((slide, idx) => {
              const selected = idx === activeSlide;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={`Show featured slide ${idx + 1}`}
                  onClick={() => {
                    setActiveSlide(idx);
                    setCarouselPaused(true);
                  }}
                  className="h-2 rounded-full transition-all cursor-pointer"
                  style={{
                    width: selected ? '18px' : '8px',
                    backgroundColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)'
                  }}
                />
              );
            })}
          </div>
        </section>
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

      {/* Borderless Minimal Drink Grid (Screenshot 4 style) */}
      <section aria-label="Coffee menu" className="space-y-3.5">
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
            message="Try another category or clear your search to see the full coffee menu."
          />
        ) : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">
            {filteredProducts.map((product) => (
              <ProductGridItem key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ProductGridItem({ product }: { product: ProductSummaryDto }) {
  return (
    <Link
      to={`/drink/${product.slug}`}
      className="group flex flex-col focus-visible:rounded-2xl"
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
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform group-hover:scale-105 active:scale-95"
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
      className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-[0.875rem] font-semibold transition-colors cursor-pointer"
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
