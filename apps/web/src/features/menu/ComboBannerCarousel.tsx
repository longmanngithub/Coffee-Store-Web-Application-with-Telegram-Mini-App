import { ChevronLeft, ChevronRight, Coffee } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { formatUsdCents, type ProductBundleDto } from '@coffee/shared';

const AUTO_ADVANCE_MS = 6500;

export function ComboBannerCarousel({
  bundles,
  toTenant,
  branchName
}: {
  bundles: ProductBundleDto[];
  toTenant: (path: string) => string;
  branchName?: string;
}) {
  const visibleBundles = bundles.filter((b) => b.isActive);
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeSlide >= visibleBundles.length) {
      setActiveSlide(0);
    }
  }, [activeSlide, visibleBundles.length]);

  const goNext = useCallback(() => {
    if (visibleBundles.length <= 1) return;
    setActiveSlide((prev) => (prev + 1) % visibleBundles.length);
  }, [visibleBundles.length]);

  const goPrev = useCallback(() => {
    if (visibleBundles.length <= 1) return;
    setActiveSlide((prev) => (prev - 1 + visibleBundles.length) % visibleBundles.length);
  }, [visibleBundles.length]);

  useEffect(() => {
    if (paused || visibleBundles.length <= 1) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const timer = window.setInterval(goNext, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [paused, visibleBundles.length, goNext]);

  if (visibleBundles.length === 0) return null;

  const safeActiveSlide = activeSlide % visibleBundles.length;

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Combo deals showcase"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onTouchStart={(e) => {
        touchStartXRef.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const startX = touchStartXRef.current;
        const endX = e.changedTouches[0]?.clientX ?? null;
        touchStartXRef.current = null;
        if (startX === null || endX === null) return;
        const delta = endX - startX;
        if (Math.abs(delta) > 40) {
          if (delta < 0) goNext();
          else goPrev();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          goNext();
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goPrev();
        }
      }}
      className="space-y-3"
    >
      <div
        className="group/carousel relative overflow-hidden rounded-3xl border shadow-sm"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)'
        }}
      >
        <div
          className="flex transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            transform: `translate3d(-${safeActiveSlide * 100}%, 0, 0)`
          }}
        >
          {visibleBundles.map((bundle, idx) => {
            const isActive = idx === safeActiveSlide;
            const imgSrc = bundle.imagePath ?? null;
            const defaultItems = bundle.slots.map(
              (slot) => slot.items.find((it) => it.isDefault) ?? slot.items[0]
            );
            const bDefaultSum = defaultItems.reduce(
              (sum, def) => sum + (def ? def.basePriceCents + def.surchargeCents : 0),
              0
            );
            const defaultPairingSummary = defaultItems
              .map((def) => def?.productName)
              .filter((name): name is string => Boolean(name))
              .join(' + ');
            const bSavings = Math.max(0, bDefaultSum - bundle.bundlePriceCents);
            const bAvail = bundle.isAvailableNow !== false;
            const isCreamTheme = Boolean(imgSrc) || idx % 2 === 0;
            const ctaClasses = isCreamTheme
              ? 'bg-[#F5EBDC] text-[#3B2314] hover:bg-[#ECE0CD] active:bg-[#E2D1B8] focus-visible:outline-[#F5EBDC]'
              : 'bg-[#3B2314] text-[#FAF4EC] hover:bg-[#2B180D] active:bg-[#211209] focus-visible:outline-[#3B2314]';

            return (
              <div key={bundle.id} className="w-full shrink-0">
                <div className="relative aspect-[16/7] w-full overflow-hidden">
                  {imgSrc ? (
                    <>
                      <img
                        src={imgSrc}
                        alt={bundle.name}
                        className="block h-full w-full object-cover transition-transform duration-700 ease-out group-hover/carousel:scale-[1.015]"
                        loading={idx === 0 ? 'eager' : 'lazy'}
                        decoding="async"
                        fetchPriority={idx === 0 ? 'high' : 'low'}
                      />
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(95deg, rgba(16, 11, 8, 0.84) 0%, rgba(16, 11, 8, 0.56) 46%, rgba(16, 11, 8, 0.08) 100%)'
                        }}
                      />
                    </>
                  ) : (
                    <div
                      className="h-full w-full"
                      style={{
                        background: isCreamTheme
                          ? 'linear-gradient(135deg, #2D1B12 0%, #4A2E1E 60%, #63402B 100%)'
                          : 'linear-gradient(135deg, #E8E2D5 0%, #F5F1E8 55%, #DCE5DC 100%)'
                      }}
                      role="img"
                      aria-label={bundle.name}
                    />
                  )}

                  {/* Top-left frosted info pill — mirrors PromoBanner badge */}
                  <div className="pointer-events-none absolute left-4 top-4 sm:left-8 sm:top-6 z-10 flex max-w-[82%] flex-wrap items-center gap-2">
                    <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                      Combo · {formatUsdCents(bundle.bundlePriceCents)}
                      {bSavings > 0 ? ` (Save ${formatUsdCents(bSavings)})` : ''}
                    </span>
                    {!imgSrc ? (
                      <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-black/35 px-3 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-white/90 backdrop-blur-sm">
                        <Coffee className="h-3 w-3" aria-hidden="true" />
                        <span>Kampot Combo Deal</span>
                      </span>
                    ) : null}
                    {!bAvail ? (
                      <span className="rounded-full bg-red-600/85 px-3 py-1 text-xs font-semibold text-white backdrop-blur-sm">
                        Unavailable{branchName ? ` at ${branchName}` : ''}
                      </span>
                    ) : null}
                  </div>

                  {/* Readable left editorial title, pairing summary & description overlay */}
                  <div
                    className="pointer-events-none absolute bottom-14 left-4 right-4 z-10 max-w-md sm:bottom-[5.25rem] sm:left-8 sm:max-w-lg"
                    style={{ color: isCreamTheme ? '#FAF4EC' : '#1C1915' }}
                  >
                    <h3 className="font-display text-[1.0625rem] font-bold leading-tight drop-shadow-sm sm:text-[1.75rem]">
                      {bundle.name}
                    </h3>
                    {defaultPairingSummary ? (
                      <p className="mt-1 hidden text-[0.75rem] font-semibold uppercase tracking-wider opacity-90 sm:block">
                        {defaultPairingSummary}
                      </p>
                    ) : null}
                    {bundle.description ? (
                      <p className="mt-1 line-clamp-1 text-xs opacity-85 sm:line-clamp-2 sm:text-sm">
                        {bundle.description}
                      </p>
                    ) : null}
                  </div>

                  {/* Bottom-left pill CTA — mirrors PromoBanner CTA position & styling */}
                  <Link
                    to={toTenant(`/combo/${bundle.slug}`)}
                    tabIndex={isActive ? 0 : -1}
                    aria-hidden={!isActive}
                    aria-label={`${bAvail ? 'Order combo' : 'View combo'}: ${bundle.name}`}
                    className={`absolute bottom-4 left-4 sm:bottom-8 sm:left-8 z-10 inline-flex items-center gap-1.5 rounded-full font-semibold tracking-tight transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 shadow-[0_6px_18px_rgba(24,14,8,0.22)] px-4 py-1.5 text-xs sm:px-6 sm:py-2.5 sm:text-base ${ctaClasses} ${
                      !bAvail ? 'opacity-80' : ''
                    }`}
                  >
                    <span>{bAvail ? 'Order Combo' : 'View Details'}</span>
                    <ChevronRight className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop hover navigation arrows — identical to PromoBanner */}
        {visibleBundles.length > 1 ? (
          <>
            <button
              type="button"
              onClick={() => {
                setPaused(true);
                goPrev();
              }}
              aria-label="Previous combo deal"
              className="hidden sm:flex absolute left-3 top-1/2 z-20 h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white opacity-0 transition-opacity duration-150 hover:bg-black/60 group-hover/carousel:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                setPaused(true);
                goNext();
              }}
              aria-label="Next combo deal"
              className="hidden sm:flex absolute right-3 top-1/2 z-20 h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white opacity-0 transition-opacity duration-150 hover:bg-black/60 group-hover/carousel:opacity-100 focus-visible:opacity-100 cursor-pointer"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </>
        ) : null}
      </div>

      {/* Pagination Dots — identical to PromoBanner */}
      {visibleBundles.length > 1 ? (
        <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Combo deal slides">
          {visibleBundles.map((bundle, idx) => {
            const selected = idx === safeActiveSlide;
            return (
              <button
                key={bundle.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={`Show combo ${idx + 1}: ${bundle.name}`}
                onClick={() => {
                  setActiveSlide(idx);
                  setPaused(true);
                }}
                className="h-2 rounded-full transition-all duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] cursor-pointer"
                style={{
                  width: selected ? '22px' : '8px',
                  backgroundColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)'
                }}
              />
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
