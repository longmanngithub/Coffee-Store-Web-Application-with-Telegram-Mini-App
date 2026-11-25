import { ChevronLeft, ChevronRight, Coffee } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { CategoryDto, ProductSummaryDto, PromoBannerDto } from '@coffee/shared';
import { buildMerchantPath, getActiveMerchantSlug } from '../../lib/tenantPath';

interface BannerSlideConfig {
  id: string;
  imageSrc: string | null;
  alt: string;
  subtitle?: string;
  ctaLabel: string;
  ctaAriaLabel: string;
  theme: 'espresso' | 'cream';
  action: { type: 'category'; categorySlug: string } | { type: 'link'; to: string };
}

function sanitizeBannerText(value: string | null | undefined): string {
  if (!value) {
    return '';
  }
  return value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, '')
    .trim();
}

function sanitizeSafeLinkTarget(target: string): string {
  const trimmed = target.trim();
  if (
    (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) ||
    /^https?:\/\//i.test(trimmed)
  ) {
    return trimmed;
  }
  return '/';
}

const AUTO_ADVANCE_MS = 6000;

const CTA_CLASS_BY_THEME: Record<BannerSlideConfig['theme'], string> = {
  espresso:
    'bg-[#3B2314] text-[#FAF4EC] hover:bg-[#2B180D] active:bg-[#211209] focus-visible:outline-[#3B2314]',
  cream:
    'bg-[#F5EBDC] text-[#3B2314] hover:bg-[#ECE0CD] active:bg-[#E2D1B8] focus-visible:outline-[#F5EBDC]'
};

function BannerImage({
  src,
  alt,
  loading,
  theme
}: {
  src: string | null;
  alt: string;
  loading: 'eager' | 'lazy';
  theme: 'espresso' | 'cream';
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={alt}
        className="block h-full w-full object-cover transition-transform duration-700 ease-out group-hover/carousel:scale-[1.015]"
        loading={loading}
        decoding="async"
        fetchPriority={loading === 'eager' ? 'high' : 'low'}
        onError={() => setFailed(true)}
      />
    );
  }

  const isCream = theme === 'cream';
  return (
    <div
      className="flex h-full w-full flex-col justify-between p-6 sm:p-10"
      style={{
        background: isCream
          ? 'linear-gradient(135deg, #2D1B12 0%, #4A2E1E 60%, #63402B 100%)'
          : 'linear-gradient(135deg, #E8E2D5 0%, #F5F1E8 55%, #DCE5DC 100%)',
        color: isCream ? '#FAF4EC' : '#1C1915'
      }}
      role="img"
      aria-label={alt}
    >
      <div className="flex items-center gap-2 text-[0.75rem] font-semibold uppercase tracking-widest opacity-80">
        <Coffee className="h-4 w-4" aria-hidden="true" />
        <span>Kampot Coffee</span>
      </div>
      <div className="max-w-lg pb-10 sm:pb-14">
        <p className="font-display text-[1.125rem] font-bold leading-snug sm:text-[1.625rem]">
          {alt}
        </p>
      </div>
    </div>
  );
}

export function PromoBanner({
  banners,
  categories,
  products,
  onSelectCategory
}: {
  banners?: PromoBannerDto[];
  categories: CategoryDto[];
  products: ProductSummaryDto[];
  onSelectCategory: (slug: string) => void;
}) {
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const slides = useMemo<BannerSlideConfig[]>(() => {
    if (banners && banners.length > 0) {
      return banners.map((b) => {
        const cleanAlt = sanitizeBannerText(b.alt);
        const cleanSubtitle = sanitizeBannerText(b.subtitle);
        const cleanCtaLabel = sanitizeBannerText(b.ctaLabel) || 'View Menu';
        const cleanCtaAriaLabel = sanitizeBannerText(b.ctaAriaLabel) || cleanCtaLabel;
        return {
          id: b.id || b.slug,
          imageSrc: b.imagePath,
          alt: cleanAlt,
          ...(cleanSubtitle ? { subtitle: cleanSubtitle } : {}),
          ctaLabel: cleanCtaLabel,
          ctaAriaLabel: cleanCtaAriaLabel,
          theme: b.theme,
          action:
            b.actionType === 'link'
              ? { type: 'link', to: sanitizeSafeLinkTarget(b.actionTarget) }
              : { type: 'category', categorySlug: b.actionTarget }
        };
      });
    }

    const icedCategory = categories.find(
      (c) =>
        c.slug.includes('cold') ||
        c.slug.includes('iced') ||
        c.name.toLowerCase().includes('cold') ||
        c.name.toLowerCase().includes('iced')
    );

    const mochaProduct = products.find(
      (p) => p.slug === 'caffe-mocha' || p.slug.includes('mocha')
    );

    return [
      {
        id: 'banner-morning-coffee',
        imageSrc: null,
        alt: 'Your morning, made better. Rich, balanced coffee crafted to start your day right.',
        ctaLabel: 'Order Now',
        ctaAriaLabel: 'Order Now — browse Kampot Coffee menu',
        theme: 'espresso',
        action: { type: 'category', categorySlug: 'all' }
      },
      {
        id: 'banner-iced-coffee',
        imageSrc: null,
        alt: 'Iced coffee, anytime. A refreshing blend of rich espresso and smooth, creamy milk.',
        ctaLabel: 'Explore Iced Drinks',
        ctaAriaLabel: 'Explore Iced Drinks category',
        theme: 'espresso',
        action: { type: 'category', categorySlug: icedCategory?.slug ?? 'all' }
      },
      {
        id: 'banner-chocolate-mocha',
        imageSrc: null,
        alt: 'Chocolate meets coffee. Rich espresso and velvety chocolate, finished with a smooth, creamy layer.',
        ctaLabel: 'View Mocha',
        ctaAriaLabel: mochaProduct
          ? `View ${mochaProduct.name} product page`
          : 'View Kampot Coffee menu',
        theme: 'cream',
        action: mochaProduct
          ? { type: 'link', to: buildMerchantPath(`/drink/${mochaProduct.slug}`, getActiveMerchantSlug()) }
          : { type: 'category', categorySlug: 'all' }
      }
    ];
  }, [banners, categories, products]);

  const safeActiveSlide = activeSlide >= slides.length ? 0 : activeSlide;

  const goPrev = useCallback(() => {
    setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length);
  }, [slides.length]);

  const goNext = useCallback(() => {
    setActiveSlide((prev) => (prev + 1) % slides.length);
  }, [slides.length]);

  useEffect(() => {
    if (slides.length <= 1 || paused) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % slides.length);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [slides.length, paused]);

  const renderCta = (slide: BannerSlideConfig, isActive: boolean) => {
    const baseClasses =
      "inline-flex absolute left-[7.5%] bottom-[8.5%] sm:bottom-[10%] z-10 items-center justify-center whitespace-nowrap rounded-full font-semibold shadow-sm transition-[background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 h-7 px-3 text-[0.6875rem] leading-none min-[400px]:h-8 min-[400px]:px-3.5 min-[400px]:text-[0.75rem] sm:h-10 sm:px-5 sm:text-[0.875rem] md:h-11 md:px-6 md:text-[0.9375rem] lg:h-12 lg:px-7 after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1 sm:after:hidden";

    const className = `${baseClasses} ${CTA_CLASS_BY_THEME[slide.theme]}`;

    if (slide.action.type === 'link') {
      if (/^https?:\/\//i.test(slide.action.to)) {
        return (
          <a
            href={slide.action.to}
            target="_blank"
            rel="noopener noreferrer"
            tabIndex={isActive ? 0 : -1}
            aria-hidden={!isActive}
            aria-label={slide.ctaAriaLabel}
            className={className}
          >
            {slide.ctaLabel}
          </a>
        );
      }
      return (
        <Link
          to={slide.action.to}
          tabIndex={isActive ? 0 : -1}
          aria-hidden={!isActive}
          aria-label={slide.ctaAriaLabel}
          className={className}
        >
          {slide.ctaLabel}
        </Link>
      );
    }

    const targetSlug = slide.action.categorySlug;
    return (
      <button
        type="button"
        tabIndex={isActive ? 0 : -1}
        aria-hidden={!isActive}
        aria-label={slide.ctaAriaLabel}
        onClick={() => onSelectCategory(targetSlug)}
        className={`${className} cursor-pointer`}
      >
        {slide.ctaLabel}
      </button>
    );
  };

  return (
    <section
      aria-label="Kampot Coffee featured banners"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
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
      className="space-y-3"
    >
      <div
        className="group/carousel relative overflow-hidden rounded-3xl border shadow-sm"
        style={{
          borderColor: 'var(--border-subtle)',
          backgroundColor: 'var(--bg-surface)'
        }}
      >
        {/* Horizontal sliding track */}
        <div
          className="flex transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            transform: `translate3d(-${safeActiveSlide * 100}%, 0, 0)`
          }}
        >
          {slides.map((slide, idx) => {
            const isActive = idx === safeActiveSlide;
            return (
              <div key={slide.id} className="w-full shrink-0">
                {/* Preserve exact 16:7 composition without cropping embedded text */}
                <div className="relative aspect-[16/7] w-full overflow-hidden">
                  <BannerImage
                    src={slide.imageSrc}
                    alt={slide.alt}
                    theme={slide.theme}
                    loading={idx === 0 ? 'eager' : 'lazy'}
                  />
                  {slide.subtitle ? (
                    <div className="pointer-events-none absolute left-4 top-4 z-10 max-w-[75%] rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                      {slide.subtitle}
                    </div>
                  ) : null}
                  {renderCta(slide, isActive)}
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop hover navigation arrows */}
        <button
          type="button"
          onClick={() => {
            setPaused(true);
            goPrev();
          }}
          aria-label="Previous banner"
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
          aria-label="Next banner"
          className="hidden sm:flex absolute right-3 top-1/2 z-20 h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white opacity-0 transition-opacity duration-150 hover:bg-black/60 group-hover/carousel:opacity-100 focus-visible:opacity-100 cursor-pointer"
        >
          <ChevronRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Pagination Dots */}
      <div className="flex items-center justify-center gap-2" role="tablist" aria-label="Banner slides">
        {slides.map((slide, idx) => {
          const selected = idx === safeActiveSlide;
          return (
            <button
              key={slide.id}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-label={`Show banner ${idx + 1}`}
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
    </section>
  );
}
