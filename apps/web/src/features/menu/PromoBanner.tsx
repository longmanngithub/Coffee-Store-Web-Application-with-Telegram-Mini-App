import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { CategoryDto, ProductSummaryDto } from '@coffee/shared';

interface BannerSlideConfig {
  id: string;
  imageSrc: string;
  alt: string;
  ctaLabel: string;
  ctaAriaLabel: string;
  theme: 'espresso' | 'cream';
  action: { type: 'category'; categorySlug: string } | { type: 'link'; to: string };
}

const AUTO_ADVANCE_MS = 6000;

const CTA_CLASS_BY_THEME: Record<BannerSlideConfig['theme'], string> = {
  espresso:
    'bg-[#3B2314] text-[#FAF4EC] hover:bg-[#2B180D] active:bg-[#211209] focus-visible:outline-[#3B2314]',
  cream:
    'bg-[#F5EBDC] text-[#3B2314] hover:bg-[#ECE0CD] active:bg-[#E2D1B8] focus-visible:outline-[#F5EBDC]'
};

export function PromoBanner({
  categories,
  products,
  onSelectCategory
}: {
  categories: CategoryDto[];
  products: ProductSummaryDto[];
  onSelectCategory: (slug: string) => void;
}) {
  const [activeSlide, setActiveSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartXRef = useRef<number | null>(null);

  const slides = useMemo<BannerSlideConfig[]>(() => {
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
        imageSrc: '/assets/banners/banner-1.webp',
        alt: 'Kampot Coffee — Your morning, made better. Rich, balanced coffee crafted to start your day right.',
        ctaLabel: 'Order Now',
        ctaAriaLabel: 'Order Now — browse Kampot Coffee menu',
        theme: 'espresso',
        action: { type: 'category', categorySlug: 'all' }
      },
      {
        id: 'banner-iced-coffee',
        imageSrc: '/assets/banners/banner-2.webp',
        alt: 'Kampot Coffee — Iced coffee, anytime. A refreshing blend of rich espresso and smooth, creamy milk.',
        ctaLabel: 'Explore Iced Drinks',
        ctaAriaLabel: 'Explore Iced Drinks category',
        theme: 'espresso',
        action: { type: 'category', categorySlug: icedCategory?.slug ?? 'all' }
      },
      {
        id: 'banner-chocolate-mocha',
        imageSrc: '/assets/banners/banner-3.webp',
        alt: 'Kampot Coffee — Chocolate meets coffee. Rich espresso and velvety chocolate, finished with a smooth, creamy layer.',
        ctaLabel: 'View Mocha',
        ctaAriaLabel: mochaProduct
          ? `View ${mochaProduct.name} product page`
          : 'View Kampot Coffee menu',
        theme: 'cream',
        action: mochaProduct
          ? { type: 'link', to: `/drink/${mochaProduct.slug}` }
          : { type: 'category', categorySlug: 'all' }
      }
    ];
  }, [categories, products]);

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
          className="flex transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{
            transform: `translate3d(-${activeSlide * 100}%, 0, 0)`
          }}
        >
          {slides.map((slide, idx) => {
            const isActive = idx === activeSlide;
            return (
              <div key={slide.id} className="w-full shrink-0">
                {/* Preserve exact 16:7 composition without cropping embedded text */}
                <div className="relative aspect-[16/7] w-full overflow-hidden">
                  <img
                    src={slide.imageSrc}
                    alt={slide.alt}
                    className="block h-full w-full object-cover"
                    loading={idx === 0 ? 'eager' : 'lazy'}
                  />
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
          const selected = idx === activeSlide;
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
              className="h-2 rounded-full transition-all duration-200 cursor-pointer"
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
