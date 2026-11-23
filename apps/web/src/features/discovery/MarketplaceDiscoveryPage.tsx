import { useQuery } from '@tanstack/react-query';
import {
  Compass,
  MapPin,
  Search,
  Sparkles,
  Store,
  Truck,
  X
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  DIETARY_TAG_LABELS,
  DIETARY_TAGS,
  formatUsdCents,
  type DietaryTag
} from '@coffee/shared';
import { DrinkImage } from '../../design-system/DrinkImage.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';

export function MarketplaceDiscoveryPage() {
  const { locale } = useI18n();
  const [searchInput, setSearchInput] = useState('');
  const [openNow, setOpenNow] = useState(false);
  const [serviceMode, setServiceMode] = useState<'pickup' | 'delivery'>('pickup');
  const [dietaryTag, setDietaryTag] = useState<DietaryTag | ''>('');

  const merchantsQuery = useQuery({
    queryKey: ['discovery-merchants', locale, searchInput, openNow, serviceMode],
    queryFn: () =>
      api.discovery.merchants({
        ...(searchInput.trim() ? { q: searchInput.trim() } : {}),
        ...(openNow ? { openNow: true } : {}),
        serviceMode
      })
  });

  const productsQuery = useQuery({
    queryKey: ['discovery-products', locale, searchInput, dietaryTag],
    queryFn: () =>
      api.discovery.products({
        ...(searchInput.trim() ? { q: searchInput.trim() } : {}),
        ...(dietaryTag ? { dietaryTag } : {})
      }),
    enabled: serviceMode === 'pickup'
  });

  const merchants = merchantsQuery.data?.merchants ?? [];
  const discoveryNotice = merchantsQuery.data?.notice;
  const products = serviceMode === 'pickup' ? (productsQuery.data?.products ?? []) : [];

  return (
    <div className="w-full space-y-6">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-2 text-[0.75rem] font-bold uppercase tracking-wider" style={{ color: 'var(--accent-primary)' }}>
          <Compass className="h-4 w-4" aria-hidden="true" />
          <span>Shared Marketplace Discovery</span>
        </div>
        <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
          Discover Merchants &amp; Drinks
        </h1>
        <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
          Search approved coffee businesses and live branch-validated drinks in English or Khmer.
        </p>
      </div>

      {/* Filters & Search Bar */}
      <div className="surface-card space-y-3 rounded-3xl p-4 sm:p-5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search coffee shops, matcha, កាហ្វេ, Chamkarmon…"
            aria-label="Search marketplace merchants and drinks"
            className="min-h-[44px] w-full rounded-full pl-11 pr-10 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-primary)'
            }}
          />
          {searchInput ? (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={serviceMode === 'pickup'}
            onClick={() => setServiceMode('pickup')}
            className="min-h-[38px] rounded-full border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
            style={{
              borderColor: serviceMode === 'pickup' ? 'var(--accent-primary)' : 'var(--border-subtle)',
              backgroundColor: serviceMode === 'pickup' ? 'var(--accent-tint)' : 'var(--bg-canvas)',
              color: serviceMode === 'pickup' ? 'var(--accent-primary)' : 'var(--text-primary)'
            }}
          >
            Pickup Available
          </button>
          <button
            type="button"
            aria-pressed={serviceMode === 'delivery'}
            onClick={() => setServiceMode('delivery')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
            style={{
              borderColor: serviceMode === 'delivery' ? 'var(--accent-primary)' : 'var(--border-subtle)',
              backgroundColor: serviceMode === 'delivery' ? 'var(--accent-tint)' : 'var(--bg-canvas)',
              color: serviceMode === 'delivery' ? 'var(--accent-primary)' : 'var(--text-primary)'
            }}
          >
            <Truck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delivery</span>
          </button>
          <button
            type="button"
            aria-pressed={openNow}
            onClick={() => setOpenNow((v) => !v)}
            className="min-h-[38px] rounded-full border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
            style={{
              borderColor: openNow ? 'var(--accent-primary)' : 'var(--border-subtle)',
              backgroundColor: openNow ? 'var(--accent-tint)' : 'var(--bg-canvas)',
              color: openNow ? 'var(--accent-primary)' : 'var(--text-primary)'
            }}
          >
            Open Now
          </button>

          <select
            aria-label="Filter by dietary preference"
            value={dietaryTag}
            onChange={(e) => setDietaryTag(e.target.value as DietaryTag | '')}
            className="min-h-[38px] rounded-full border px-3.5 text-[0.8125rem] font-semibold"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          >
            <option value="">All Dietary Tags</option>
            {DIETARY_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {DIETARY_TAG_LABELS[tag][locale]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {discoveryNotice ? (
        <ErrorBanner title="Delivery availability" message={discoveryNotice} />
      ) : null}

      {/* Approved Active Merchants */}
      <section className="space-y-3" aria-label="Discovered merchants">
        <div className="flex items-center justify-between">
          <h2 className="text-[1rem] font-bold tracking-tight">
            Approved Merchants ({merchants.length})
          </h2>
        </div>

        {merchants.length === 0 ? (
          <EmptyState
            title="No matching merchants"
            message="Adjust your filters or switch to Pickup to browse approved specialty coffee businesses."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {merchants.map((m) => (
              <Link
                key={m.merchantId}
                to={m.merchantSlug === 'kampot-coffee' ? '/' : `/m/${m.merchantSlug}`}
                className="surface-card block space-y-3 rounded-3xl p-4 transition-transform hover:-translate-y-0.5 sm:p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Store className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                      <h3 className="text-[1rem] font-bold">{m.name}</h3>
                    </div>
                    <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {m.tagline}
                    </p>
                  </div>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                    style={{
                      backgroundColor: m.isOpen ? 'var(--accent-tint)' : 'var(--bg-subtle)',
                      color: m.isOpen ? 'var(--accent-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {m.isOpen ? 'Open for Pickup' : 'Closed'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {m.nearestBranch ? (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{m.nearestBranch.name}</span>
                    </span>
                  ) : null}
                  <span>·</span>
                  <span>{m.activeProductsCount} drinks</span>
                  <span>·</span>
                  <span>
                    {m.ratingStatus === 'not_yet_rated' ? 'Not yet rated' : `${m.rating} ★`}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    <Sparkles className="h-3 w-3" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span>Score {m.rankingScore}</span>
                  </span>
                  {m.rankingFactors.map((f) => (
                    <span
                      key={f.key}
                      className="rounded-full px-2 py-0.5 text-[0.6875rem]"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      {f.label} (+{f.points})
                    </span>
                  ))}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Discovered Products */}
      {serviceMode === 'pickup' && products.length > 0 ? (
        <section className="space-y-3" aria-label="Discovered menu items">
          <h2 className="text-[1rem] font-bold tracking-tight">
            Menu Items ({products.length})
          </h2>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {products.slice(0, 18).map((entry) => (
              <Link
                key={`${entry.merchantId}:${entry.product.id}`}
                to={
                  entry.merchantSlug === 'kampot-coffee'
                    ? `/drink/${entry.product.slug}`
                    : `/m/${entry.merchantSlug}/drink/${entry.product.slug}`
                }
                className="surface-card flex items-start gap-3.5 rounded-2xl p-3.5 transition-transform hover:-translate-y-0.5"
              >
                <DrinkImage
                  src={entry.product.imagePath}
                  alt={entry.product.name}
                  className="h-16 w-16 shrink-0 rounded-xl"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate text-[0.9375rem] font-bold">{entry.product.name}</h3>
                    <span
                      className="tabular-nums shrink-0 text-[0.875rem] font-bold"
                      style={{ color: 'var(--price-accent)' }}
                    >
                      {formatUsdCents(entry.product.basePriceCents)}
                    </span>
                  </div>
                  <p className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {entry.merchantName}
                    {entry.nearestBranchName ? ` · ${entry.nearestBranchName}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {entry.rankingFactors.map((f) => (
                      <span
                        key={f.key}
                        className="rounded-full px-2 py-0.5 text-[0.6875rem]"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)'
                        }}
                      >
                        {f.label}
                      </span>
                    ))}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

