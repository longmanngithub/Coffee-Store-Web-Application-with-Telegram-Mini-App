import type { HTMLAttributes } from 'react';
import { SkeletonBlock, SkeletonMedia, SkeletonScope, SkeletonText } from './ReactiveSkeleton.js';

export function Skeleton({
  className = '',
  style,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton-shimmer ${className}`}
      style={style}
      {...rest}
    />
  );
}

/** Matches MenuPage: pickup header + search/map, promo banner, combo showcase, All/Drinks/Food segmented pill, category chips, borderless 5-col grid */
export function MenuPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading menu"
      className="w-full min-w-0 max-w-full space-y-6 overflow-x-clip"
    >
      {/* Top Pickup Location & Desktop Search Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-5">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3 w-56 max-w-full rounded-full" />
            <Skeleton className="h-6 w-64 max-w-full rounded-xl" />
          </div>
          <Skeleton className="h-10 w-10 shrink-0 rounded-full md:hidden" />
        </div>
        <div className="flex items-center gap-2.5 md:w-[380px] lg:w-[420px] md:shrink-0">
          <Skeleton className="h-11 flex-1 rounded-full" />
          <Skeleton className="hidden h-11 w-11 shrink-0 rounded-full md:block" />
        </div>
      </div>

      {/* Promo Banner Carousel */}
      <div className="space-y-2.5">
        <Skeleton className="aspect-[2.3/1] w-full rounded-3xl sm:aspect-[3.2/1] lg:aspect-[3.6/1]" />
        <div className="flex justify-center gap-1.5">
          <Skeleton className="h-1.5 w-6 rounded-full" />
          <Skeleton className="h-1.5 w-1.5 rounded-full" />
          <Skeleton className="h-1.5 w-1.5 rounded-full" />
        </div>
      </div>

      {/* Combo Deals Carousel */}
      <div className="space-y-2.5">
        <Skeleton className="h-36 w-full rounded-3xl sm:h-40" />
        <div className="flex justify-center gap-1.5">
          <Skeleton className="h-1.5 w-5 rounded-full" />
          <Skeleton className="h-1.5 w-1.5 rounded-full" />
        </div>
      </div>

      {/* Drinks vs Food Segmented Switcher & Category Chips */}
      <div className="space-y-3.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
          <Skeleton className="h-6 w-20 rounded-lg" />
          <div
            className="grid w-full grid-cols-3 gap-1 rounded-full p-1 sm:inline-flex sm:w-auto"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <Skeleton className="h-8 w-full rounded-full sm:w-20" />
            <Skeleton className="h-8 w-full rounded-full sm:w-24" />
            <Skeleton className="h-8 w-full rounded-full sm:w-20" />
          </div>
        </div>
        <div className="flex gap-2 overflow-hidden pb-1">
          {[88, 108, 96, 88, 104, 92].map((w, i) => (
            <Skeleton
              key={i}
              className="h-9 shrink-0 rounded-full"
              style={{ width: `${w}px` }}
            />
          ))}
        </div>
      </div>

      {/* Borderless Minimal Menu Grid (Drinks section + items) */}
      <div className="space-y-3.5">
        <div
          className="flex items-center justify-between border-b pb-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Skeleton className="h-6 w-28 rounded-lg" />
          <Skeleton className="h-4 w-16 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div key={idx} className="flex flex-col">
              <Skeleton className="aspect-square w-full rounded-2xl" />
              <div className="mt-2.5 space-y-2">
                <Skeleton className="h-4 w-4/5 rounded-md" />
                <Skeleton className="h-4 w-14 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Matches DrinkDetailPage: Back link + 12-col split (sticky image left, title/favorite/summary/price/option groups right) */
export function DrinkDetailSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading drink details"
      className="space-y-5 pb-28 md:pb-6"
    >
      <Skeleton className="h-5 w-28 rounded-full" />

      <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
        {/* Image Column */}
        <div className="md:col-span-5">
          <Skeleton className="aspect-[4/3] w-full rounded-3xl sm:aspect-[4/4.4]" />
        </div>

        {/* Configuration Column */}
        <div className="space-y-6 md:col-span-7">
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="h-6 w-28 rounded-full" />
            </div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <Skeleton className="h-8 w-3/5 rounded-xl" />
              <Skeleton className="h-9 w-32 rounded-full" />
            </div>
            <div className="space-y-2">
              <Skeleton className="h-4 w-full rounded-md" />
              <Skeleton className="h-4 w-5/6 rounded-md" />
            </div>
            {/* Live Cup Summary Strip */}
            <Skeleton className="h-14 w-full rounded-2xl" />
            {/* Price & Quantity */}
            <div className="flex items-center justify-between pt-1">
              <Skeleton className="h-7 w-20 rounded-lg" />
              <Skeleton className="h-10 w-28 rounded-full" />
            </div>
          </div>

          {/* Option Groups */}
          <div className="space-y-6">
            <div className="space-y-2.5">
              <Skeleton className="h-5 w-32 rounded-lg" />
              <div className="grid grid-cols-2 gap-3">
                <Skeleton className="h-[52px] rounded-2xl" />
                <Skeleton className="h-[52px] rounded-2xl" />
              </div>
            </div>
            <div className="space-y-2.5">
              <Skeleton className="h-5 w-28 rounded-lg" />
              <div className="grid grid-cols-3 gap-2.5">
                <Skeleton className="h-[60px] rounded-2xl" />
                <Skeleton className="h-[60px] rounded-2xl" />
                <Skeleton className="h-[60px] rounded-2xl" />
              </div>
            </div>
            <div className="space-y-2.5">
              <Skeleton className="h-5 w-36 rounded-lg" />
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <Skeleton className="h-12 rounded-2xl" />
                <Skeleton className="h-12 rounded-2xl" />
                <Skeleton className="h-12 rounded-2xl" />
              </div>
            </div>
            <div className="space-y-2">
              <Skeleton className="h-5 w-36 rounded-lg" />
              <Skeleton className="h-20 w-full rounded-2xl" />
            </div>
          </div>

          <div className="flex justify-end">
            <Skeleton className="h-12 w-48 rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches ComboDetailPage: top back + branch pill, lg:grid-cols-12 (hero combo banner left, step slot builders + add combo bar right) */
export function ComboDetailSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading combo deal"
      className="space-y-6 pb-8"
    >
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-9 w-24 rounded-full" />
        <Skeleton className="h-7 w-32 rounded-full" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5">
          <div className="surface-card overflow-hidden rounded-3xl">
            <Skeleton className="h-64 w-full rounded-3xl sm:h-80" />
          </div>
        </div>

        <div className="space-y-5 lg:col-span-7">
          {[0, 1].map((slotIdx) => (
            <div
              key={slotIdx}
              className="surface-card space-y-3 rounded-3xl border p-4 sm:p-5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-1.5">
                  <Skeleton className="h-3 w-20 rounded-full" />
                  <Skeleton className="h-5 w-44 rounded-lg" />
                </div>
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {[0, 1].map((itemIdx) => (
                  <div
                    key={itemIdx}
                    className="flex items-center gap-3 rounded-2xl border p-3"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Skeleton className="h-12 w-12 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-32 rounded-md" />
                      <Skeleton className="h-3 w-20 rounded-md" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div
            className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-3xl border p-4 sm:p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-1.5">
              <Skeleton className="h-7 w-24 rounded-lg" />
              <Skeleton className="h-3.5 w-36 rounded-md" />
            </div>
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-28 rounded-full" />
              <Skeleton className="h-11 w-40 rounded-full" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches CartPage: Header + 12-col split (pickup bar + unified divide-y items card left, sticky order summary right) */
export function CartPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading bag"
      className="w-full space-y-6"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-36 rounded-xl" />
          <Skeleton className="h-4 w-44 rounded-md" />
        </div>
        <Skeleton className="h-9 w-28 rounded-full" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <Skeleton className="h-14 w-full rounded-2xl" />
          <div
            className="surface-card divide-y overflow-hidden rounded-3xl"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex items-start gap-4 p-4 sm:p-5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Skeleton className="h-20 w-20 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-5 w-44 rounded-lg" />
                    <Skeleton className="h-5 w-14 rounded-lg" />
                  </div>
                  <Skeleton className="h-3.5 w-3/4 rounded-md" />
                  <div className="flex items-center justify-between pt-2">
                    <Skeleton className="h-9 w-24 rounded-full" />
                    <div className="flex gap-2">
                      <Skeleton className="h-8 w-16 rounded-full" />
                      <Skeleton className="h-8 w-8 rounded-full" />
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className="surface-card space-y-4 rounded-3xl p-5">
            <Skeleton className="h-5 w-36 rounded-lg" />
            <div className="space-y-2.5 border-y py-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex justify-between">
                <Skeleton className="h-4 w-28 rounded-md" />
                <Skeleton className="h-4 w-14 rounded-md" />
              </div>
              <div className="flex justify-between">
                <Skeleton className="h-4 w-24 rounded-md" />
                <Skeleton className="h-4 w-12 rounded-md" />
              </div>
            </div>
            <div className="flex justify-between">
              <Skeleton className="h-5 w-20 rounded-md" />
              <Skeleton className="h-6 w-16 rounded-md" />
            </div>
            <Skeleton className="h-12 w-full rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches CheckoutPage: Back link, heading, Pickup/Delivery toggle, notice banner, 12-col split */
export function CheckoutPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading checkout"
      className="w-full space-y-6"
    >
      <Skeleton className="h-5 w-28 rounded-full" />
      <Skeleton className="h-8 w-52 rounded-xl" />

      {/* Pickup vs Delivery Toggle */}
      <div
        className="grid grid-cols-2 gap-2 rounded-full border p-1.5"
        style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-subtle)' }}
      >
        <Skeleton className="h-11 rounded-full" />
        <Skeleton className="h-11 rounded-full" />
      </div>

      <Skeleton className="h-16 w-full rounded-2xl" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-5 lg:col-span-7">
          {/* Pickup / Delivery Location Card */}
          <div className="surface-card space-y-2.5 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-48 rounded-lg" />
                <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-8 w-20 rounded-full" />
            </div>
          </div>

          {/* Contact Details + Payment Card */}
          <div className="surface-card space-y-4 rounded-2xl p-5">
            <div className="space-y-2">
              <Skeleton className="h-4 w-40 rounded-md" />
              <Skeleton className="h-11 w-full rounded-xl" />
            </div>
            <div className="space-y-2 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <Skeleton className="h-4 w-44 rounded-md" />
              <Skeleton className="h-11 w-full rounded-xl" />
              <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
            </div>
            <div className="grid grid-cols-2 gap-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <Skeleton className="h-14 rounded-2xl" />
              <Skeleton className="h-14 rounded-2xl" />
            </div>
          </div>
          <Skeleton className="h-12 w-full rounded-full" />
        </div>

        <div className="space-y-4 lg:col-span-5">
          <div className="surface-card space-y-3 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-28 rounded-lg" />
                <Skeleton className="h-3.5 w-36 rounded-md" />
              </div>
              <Skeleton className="h-6 w-16 rounded-lg" />
            </div>
            <div className="space-y-2.5 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex justify-between">
                <Skeleton className="h-4 w-40 rounded-md" />
                <Skeleton className="h-4 w-14 rounded-md" />
              </div>
              <div className="flex justify-between">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-4 w-14 rounded-md" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches OrdersPage: Header + All/Active/Past tabs, 2-col active order cards, divided past orders list */
export function OrdersPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading orders"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-36 rounded-xl" />
          <Skeleton className="h-4 w-64 rounded-md" />
        </div>
        <div
          className="inline-flex gap-1.5 rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <Skeleton className="h-8 w-16 rounded-full" />
          <Skeleton className="h-8 w-20 rounded-full" />
          <Skeleton className="h-8 w-16 rounded-full" />
        </div>
      </div>

      {/* Active Orders Section */}
      <div className="space-y-3.5">
        <Skeleton className="h-3.5 w-24 rounded-full" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="surface-card space-y-4 rounded-3xl p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-1.5">
                  <Skeleton className="h-6 w-24 rounded-lg" />
                  <Skeleton className="h-3.5 w-44 rounded-md" />
                </div>
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                <Skeleton className="h-1.5 rounded-full" />
                <Skeleton className="h-1.5 rounded-full" />
                <Skeleton className="h-1.5 rounded-full" />
                <Skeleton className="h-1.5 rounded-full" />
              </div>
              <div
                className="flex items-center justify-between border-t pt-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Skeleton className="h-4 w-36 rounded-md" />
                <Skeleton className="h-5 w-14 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Past Orders Section */}
      <div className="space-y-3">
        <Skeleton className="h-3.5 w-24 rounded-full" />
        <div
          className="surface-card divide-y overflow-hidden rounded-3xl"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-4 p-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-28 rounded-lg" />
                <Skeleton className="h-3.5 w-52 rounded-md" />
              </div>
              <div className="flex items-center gap-3">
                <Skeleton className="h-5 w-14 rounded-md" />
                <Skeleton className="h-6 w-20 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Matches OrderDetailPage: Mobile full-viewport map + anchored bottom sheet; Desktop 2-col [440px_1fr] split */
export function OrderDetailSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading order tracker" className="w-full">
      {/* Mobile (<768px): Full-viewport map backdrop + floating pills + bottom sheet */}
      <div
        className="relative h-[calc(100dvh-3.5rem-var(--safe-top))] w-full overflow-hidden md:hidden"
        style={{ backgroundColor: 'var(--bg-subtle)' }}
      >
        <Skeleton className="h-full w-full rounded-none" />
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between px-4 pt-3.5">
          <Skeleton className="h-10 w-10 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-full" />
        </div>
        <div
          className="surface-card absolute inset-x-0 bottom-0 mx-auto max-w-xl space-y-4 rounded-t-[28px] p-5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="mx-auto h-1 w-10 rounded-full opacity-40" style={{ backgroundColor: 'var(--text-secondary)' }} />
          <div className="surface-card flex items-center justify-between gap-4 rounded-l-[24px] rounded-r-[48px] py-4 pl-5 pr-4">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-7 w-32 rounded-xl" />
              <Skeleton className="h-4 w-40 rounded-md" />
              <Skeleton className="h-3.5 w-48 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-16 w-16 shrink-0 rounded-full" />
          </div>
          <div className="space-y-3">
            {[0, 1, 2].map((r) => (
              <div key={r} className="flex justify-between gap-4">
                <Skeleton className="h-4 w-24 rounded-md" />
                <Skeleton className="h-4 w-32 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop (>=768px): 2-col split */}
      <div className="mx-auto hidden w-full max-w-5xl px-4 py-5 md:grid md:grid-cols-[440px_1fr] md:gap-6">
        <div className="space-y-4">
          <div className="surface-card flex items-center justify-between gap-4 rounded-l-[24px] rounded-r-[48px] py-4 pl-5 pr-4">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-8 w-36 rounded-xl" />
              <Skeleton className="h-4 w-40 rounded-md" />
              <Skeleton className="h-3.5 w-52 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-20 w-20 shrink-0 rounded-full" />
          </div>

          <div className="surface-card space-y-4 rounded-[24px] p-5">
            <Skeleton className="h-6 w-32 rounded-lg" />
            <div className="space-y-3.5">
              {[0, 1, 2, 3, 4].map((row) => (
                <div key={row} className="flex items-center justify-between gap-4">
                  <Skeleton className="h-4 w-24 rounded-md" />
                  <Skeleton className="h-4 w-32 rounded-md" />
                </div>
              ))}
            </div>
            <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
              {[0, 1].map((item) => (
                <div key={item} className="flex items-center gap-3">
                  <Skeleton className="h-12 w-12 shrink-0 rounded-xl" />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-40 rounded-md" />
                    <Skeleton className="h-3 w-28 rounded-md" />
                  </div>
                  <Skeleton className="h-4 w-12 rounded-md" />
                </div>
              ))}
            </div>
            <Skeleton className="h-11 w-full rounded-full" />
          </div>
        </div>

        <div className="relative h-[560px] overflow-hidden rounded-[28px]">
          <Skeleton className="h-full w-full rounded-[28px]" />
        </div>
      </div>
    </div>
  );
}

/** Matches StoreMapPage: Full-bleed viewport map canvas with floating search bar, GPS/branch controls, and dark bottom sheet */
export function StoreMapSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading store map"
      className="relative h-[calc(100dvh-3.5rem-var(--safe-top))] w-full overflow-hidden"
    >
      <Skeleton className="h-full w-full rounded-none" />

      {/* Floating Search Pill */}
      <div className="pointer-events-none absolute inset-x-3 top-3 z-20 sm:left-5 sm:right-auto sm:top-5 sm:w-[400px]">
        <Skeleton className="h-12 w-full rounded-full" />
      </div>

      {/* Floating Map Controls */}
      <div className="pointer-events-none absolute right-3 top-[4.75rem] z-10 flex flex-col gap-2.5 sm:right-5 sm:top-5">
        <Skeleton className="h-11 w-11 rounded-full" />
        <Skeleton className="h-11 w-11 rounded-full" />
      </div>

      {/* Floating Store Detail Sheet */}
      <div className="pointer-events-none absolute inset-x-3 bottom-[calc(5.75rem+var(--safe-bottom))] z-10 md:bottom-6 md:left-5 md:right-auto md:w-[400px]">
        <div className="surface-card space-y-3.5 rounded-3xl p-4 sm:p-5">
          <div className="flex items-start gap-3.5">
            <Skeleton className="h-12 w-12 shrink-0 rounded-2xl" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-5 w-40 rounded-lg" />
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
              <Skeleton className="h-3.5 w-56 max-w-full rounded-md" />
              <Skeleton className="h-3 w-36 rounded-md" />
            </div>
          </div>
          <div className="flex gap-2.5">
            <Skeleton className="h-10 flex-1 rounded-full" />
            <Skeleton className="h-10 w-32 rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches AuthPage: centered outer title + max-w-[400px] surface card with 2-tab Sign In/Create Account + inputs + social options */
export function AuthPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading authentication"
      className="mx-auto max-w-[400px] space-y-6 py-4"
    >
      <div className="flex flex-col items-center space-y-2 text-center">
        <Skeleton className="h-8 w-36 rounded-xl" />
        <Skeleton className="h-4 w-64 max-w-full rounded-md" />
      </div>

      <div className="surface-card space-y-5 rounded-2xl p-5 sm:p-6">
        <div
          className="grid grid-cols-2 gap-1.5 rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <Skeleton className="h-9 rounded-full" />
          <Skeleton className="h-9 rounded-full" />
        </div>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-14 rounded-md" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-20 rounded-md" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-11 w-full rounded-full" />
        <div className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <Skeleton className="h-10 w-full rounded-full" />
          <Skeleton className="h-10 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Matches ForgotPasswordPage & ResetPasswordPage: centered max-w-md rounded-2xl card without Sign In/Up tabs */
export function AuthCenteredCardSkeleton({ label = 'Loading account recovery' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="surface-card mx-auto max-w-md space-y-5 rounded-2xl p-6"
    >
      <Skeleton className="h-5 w-28 rounded-full" />
      <div className="space-y-2">
        <Skeleton className="h-7 w-48 rounded-xl" />
        <Skeleton className="h-4 w-full rounded-md" />
      </div>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-20 rounded-md" />
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
        <Skeleton className="h-11 w-full rounded-full" />
      </div>
    </div>
  );
}

/** Matches LegalPage: max-w-3xl, top Back link + locale pill, bordered icon header, open prose sections, footer pills */
export function LegalPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading legal information"
      className="mx-auto w-full max-w-3xl space-y-6 pb-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Skeleton className="h-8 w-44 rounded-full" />
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>

      <div className="space-y-3 border-b pb-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <Skeleton className="h-11 w-11 rounded-2xl" />
        <Skeleton className="h-8 w-64 rounded-xl" />
        <Skeleton className="h-4 w-full rounded-md" />
        <Skeleton className="h-6 w-48 rounded-full" />
      </div>

      <div className="space-y-6">
        {[0, 1, 2].map((s) => (
          <div key={s} className="space-y-2">
            <Skeleton className="h-5 w-56 rounded-lg" />
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-11/12 rounded-md" />
            <Skeleton className="h-4 w-4/5 rounded-md" />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 border-t pt-5" style={{ borderColor: 'var(--border-subtle)' }}>
        <Skeleton className="h-8 w-32 rounded-full" />
        <Skeleton className="h-8 w-28 rounded-full" />
        <Skeleton className="h-8 w-36 rounded-full" />
      </div>
    </div>
  );
}

/** Matches StorefrontCmsPage: max-w-3xl, Back to Menu, brand eyebrow + h1 + summary, stacked story surface cards */
export function StorefrontCmsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading storefront page"
      className="mx-auto w-full max-w-3xl space-y-6"
    >
      <div className="space-y-2.5">
        <Skeleton className="h-5 w-28 rounded-full" />
        <Skeleton className="h-3.5 w-28 rounded-full" />
        <Skeleton className="h-8 w-72 max-w-full rounded-xl" />
        <Skeleton className="h-4 w-5/6 rounded-md" />
      </div>

      <div className="space-y-4">
        {[0, 1].map((idx) => (
          <div key={idx} className="surface-card space-y-3 rounded-3xl p-5 sm:p-6">
            <Skeleton className="h-52 w-full rounded-2xl" />
            <Skeleton className="h-6 w-52 rounded-lg" />
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-11/12 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffLoginPage: min-h-dvh centered card with BrandMark + store link + heading + email/password */
export function StaffLoginSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff sign in"
      className="flex min-h-dvh items-center justify-center p-4"
    >
      <div className="surface-card w-full max-w-md space-y-5 rounded-2xl p-6">
        <div className="flex items-center justify-between">
          <Skeleton className="h-8 w-36 rounded-xl" />
          <Skeleton className="h-4 w-24 rounded-md" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-7 w-56 rounded-xl" />
          <Skeleton className="h-4 w-full rounded-md" />
        </div>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-20 rounded-md" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-24 rounded-md" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
          <Skeleton className="h-11 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Matches StaffDriverOnboardPage: min-h-dvh centered onboarding card */
export function StaffDriverOnboardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading driver onboarding"
      className="flex min-h-dvh items-center justify-center p-4"
    >
      <div
        className="surface-card w-full max-w-md space-y-5 rounded-3xl border p-6 text-center"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex justify-center">
          <Skeleton className="h-9 w-40 rounded-xl" />
        </div>
        <div className="flex flex-col items-center space-y-3 py-2">
          <Skeleton className="h-9 w-9 rounded-full" />
          <Skeleton className="h-6 w-44 rounded-lg" />
          <Skeleton className="h-4 w-64 max-w-full rounded-md" />
        </div>
      </div>
    </div>
  );
}

/** Matches BranchKioskPage: isolated max-w-4xl rounded-[28px] punch terminal with clock header */
export function BranchKioskSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading branch kiosk"
      className="min-h-dvh px-4 py-6 sm:px-8 sm:py-8"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <div className="mx-auto max-w-4xl">
        <div
          className="surface-card overflow-hidden rounded-[28px] border shadow-sm"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-4 border-b px-6 py-5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
          >
            <div className="flex items-center gap-3.5">
              <Skeleton className="h-10 w-32 rounded-xl" />
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-28 rounded-full" />
                <Skeleton className="h-6 w-48 rounded-lg" />
              </div>
            </div>
            <div className="flex items-center gap-4">
              <div className="space-y-1.5 text-right">
                <Skeleton className="ml-auto h-6 w-28 rounded-lg" />
                <Skeleton className="h-3.5 w-36 rounded-md" />
              </div>
              <Skeleton className="h-10 w-28 rounded-full" />
            </div>
          </div>
          <div className="space-y-5 p-5 sm:p-7">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Skeleton className="h-32 rounded-2xl" />
              <Skeleton className="h-32 rounded-2xl" />
            </div>
            <Skeleton className="h-48 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches StaffDashboardPage: Full-width Header + perspective/branch bar, 4 KPI cards, 2 notice cards, chart + breakdown row */
export function StaffDashboardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading dashboard"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-44 rounded-xl" />
          <Skeleton className="h-4 w-72 max-w-full rounded-md" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-9 w-44 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-full" />
        </div>
      </div>

      {/* Period Preset & Branch Selector Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex gap-1.5 rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <Skeleton className="h-7 w-16 rounded-full" />
          <Skeleton className="h-7 w-16 rounded-full" />
          <Skeleton className="h-7 w-20 rounded-full" />
        </div>
        <Skeleton className="h-9 w-52 rounded-full" />
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface-card space-y-3 rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-9 w-9 rounded-2xl" />
            </div>
            <Skeleton className="h-8 w-28 rounded-xl" />
            <Skeleton className="h-3.5 w-36 rounded-md" />
          </div>
        ))}
      </div>

      {/* Classification Notice Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Skeleton className="h-16 rounded-2xl" />
        <Skeleton className="h-16 rounded-2xl" />
      </div>

      {/* Chart + Breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="surface-card space-y-4 rounded-3xl p-5 lg:col-span-8">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-40 rounded-lg" />
            <Skeleton className="h-8 w-36 rounded-full" />
          </div>
          <div className="flex h-52 items-end gap-3 pt-4">
            {[45, 72, 58, 90, 64, 82, 52].map((pct, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-2">
                <Skeleton className="w-full rounded-t-xl" style={{ height: `${pct}%` }} />
                <Skeleton className="h-3 w-8 rounded-md" />
              </div>
            ))}
          </div>
        </div>
        <div className="surface-card space-y-4 rounded-3xl p-5 lg:col-span-4">
          <Skeleton className="h-5 w-36 rounded-lg" />
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-1.5">
                <div className="flex justify-between">
                  <Skeleton className="h-3.5 w-24 rounded-md" />
                  <Skeleton className="h-3.5 w-10 rounded-md" />
                </div>
                <Skeleton className="h-2 w-full rounded-full" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches StaffOrdersPage: Full-width Header + switcher/tabs, mobile column selector, 3-col Kanban board */
export function StaffOrdersSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff order queue"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-48 rounded-xl" />
          <Skeleton className="h-4 w-52 rounded-md" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-9 w-44 rounded-full" />
          <Skeleton className="h-10 w-64 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-full" />
        </div>
      </div>

      {/* Mobile 3-col selector */}
      <div className="grid grid-cols-3 gap-2 lg:hidden">
        <Skeleton className="h-11 rounded-xl" />
        <Skeleton className="h-11 rounded-xl" />
        <Skeleton className="h-11 rounded-xl" />
      </div>

      {/* 3-Column Bar Board */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {[0, 1, 2].map((col) => (
          <div key={col} className={`space-y-3 ${col > 0 ? 'hidden lg:block' : ''}`}>
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-28 rounded-lg" />
              <Skeleton className="h-6 w-8 rounded-full" />
            </div>
            {[0, 1].map((card) => (
              <div key={card} className="surface-card space-y-3 rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-6 w-20 rounded-lg" />
                  <Skeleton className="h-4 w-16 rounded-md" />
                </div>
                <Skeleton className="h-4 w-36 rounded-md" />
                <div className="space-y-2 border-y py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  <Skeleton className="h-4 w-4/5 rounded-md" />
                  <Skeleton className="h-3.5 w-3/5 rounded-md" />
                </div>
                <div className="flex gap-2">
                  <Skeleton className="h-10 flex-1 rounded-full" />
                  <Skeleton className="h-10 w-20 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffPosPage: Header + branch selector, 2 sub-tabs, xl:grid-cols-12 (7-col touch product grid, 5-col counter ticket) */
export function StaffPosSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading counter POS"
      className="w-full space-y-6"
    >
      {showHeader ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-8 w-64 rounded-xl" />
              <Skeleton className="h-4 w-96 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-10 w-60 rounded-full" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-10 w-36 rounded-full" />
            <Skeleton className="h-10 w-52 rounded-full" />
          </div>
        </>
      ) : null}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
        <div className="space-y-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Skeleton className="h-6 w-32 rounded-lg" />
              <Skeleton className="h-6 w-16 rounded-full" />
            </div>
            <Skeleton className="h-11 w-full rounded-full sm:w-64" />
          </div>
          <div className="flex gap-2 overflow-hidden">
            <Skeleton className="h-10 w-24 rounded-full" />
            <Skeleton className="h-10 w-28 rounded-full" />
            <Skeleton className="h-10 w-24 rounded-full" />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="surface-card space-y-2.5 rounded-2xl border p-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Skeleton className="aspect-[4/3] w-full rounded-xl" />
                <div className="flex items-end justify-between gap-2">
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-4 w-4/5 rounded-md" />
                    <Skeleton className="h-3 w-1/2 rounded-md" />
                  </div>
                  <Skeleton className="h-11 w-11 shrink-0 rounded-xl" />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div
          className="surface-card space-y-4 rounded-3xl border p-5 xl:col-span-5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <Skeleton className="h-6 w-32 rounded-lg" />
            <Skeleton className="h-6 w-28 rounded-full" />
          </div>
          <div className="space-y-3 border-y py-4" style={{ borderColor: 'var(--border-subtle)' }}>
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-12 w-full rounded-xl" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Skeleton className="h-11 rounded-xl" />
            <Skeleton className="h-11 rounded-xl" />
          </div>
          <Skeleton className="h-12 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Matches StaffAvailabilityPage: Header + branch/tabs/search, 4-col summary strip, notice bar, 2-col toggle cards */
export function StaffAvailabilitySkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading availability"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-36 rounded-xl" />
          <Skeleton className="h-4 w-80 max-w-full rounded-md" />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Skeleton className="h-10 w-52 rounded-xl" />
          <Skeleton className="h-10 w-40 rounded-full" />
          <Skeleton className="h-10 w-52 rounded-full" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
            <Skeleton className="h-3.5 w-20 rounded-md" />
            <Skeleton className="h-7 w-12 rounded-lg" />
          </div>
        ))}
      </div>

      <Skeleton className="h-10 w-full rounded-2xl" />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="surface-card flex items-center justify-between gap-3 rounded-2xl p-4"
          >
            <div className="flex min-w-0 items-center gap-3">
              <Skeleton className="h-12 w-12 shrink-0 rounded-xl" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-36 rounded-md" />
                <Skeleton className="h-3.5 w-24 rounded-md" />
              </div>
            </div>
            <Skeleton className="h-8 w-24 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffMenuPage: Header + 5 sub-tabs + metrics + search/layout toggle + 3-col product cards (or table rows) */
export function StaffMenuSkeleton({
  showHeader = true,
  layout = 'grid'
}: {
  showHeader?: boolean;
  layout?: 'grid' | 'list';
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading menu editor"
      className="w-full space-y-6"
    >
      {showHeader ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-8 w-44 rounded-xl" />
              <Skeleton className="h-4 w-80 max-w-full rounded-md" />
            </div>
            <Skeleton className="h-10 w-32 rounded-full" />
          </div>
          <div className="flex flex-wrap gap-2">
            {[92, 168, 148, 136, 112].map((w, idx) => (
              <Skeleton key={idx} className="h-10 rounded-full" style={{ width: `${w}px` }} />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
                <Skeleton className="h-3.5 w-24 rounded-md" />
                <Skeleton className="h-7 w-14 rounded-lg" />
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Skeleton className="h-10 w-full rounded-full lg:max-w-lg" />
            <Skeleton className="h-9 w-36 rounded-full" />
          </div>
          <div className="flex gap-2 overflow-hidden">
            {[72, 108, 96, 88].map((w, i) => (
              <Skeleton key={i} className="h-8 shrink-0 rounded-full" style={{ width: `${w}px` }} />
            ))}
          </div>
        </>
      ) : null}

      {layout === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="surface-card flex flex-col justify-between gap-3.5 rounded-3xl border p-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-start gap-3.5">
                <Skeleton className="h-20 w-20 shrink-0 rounded-2xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-5 w-40 rounded-md" />
                  <Skeleton className="h-3.5 w-24 rounded-full" />
                  <Skeleton className="h-4 w-16 rounded-md" />
                </div>
              </div>
              <div className="flex gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <Skeleton className="h-8 flex-1 rounded-full" />
                <Skeleton className="h-8 w-20 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div
          className="surface-card divide-y overflow-hidden rounded-3xl"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="hidden grid-cols-12 items-center gap-4 px-5 py-3 md:grid"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <Skeleton className="col-span-5 h-3.5 w-20 rounded-md" />
            <Skeleton className="col-span-2 h-3.5 w-16 rounded-md" />
            <Skeleton className="col-span-2 h-3.5 w-24 rounded-md" />
            <Skeleton className="col-span-1 ml-auto h-3.5 w-12 rounded-md" />
            <Skeleton className="col-span-2 ml-auto h-3.5 w-14 rounded-md" />
          </div>
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-1 items-center gap-3 p-4 md:grid-cols-12 md:gap-4 md:px-5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-3.5 md:col-span-5">
                <Skeleton className="h-14 w-14 shrink-0 rounded-xl" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-40 rounded-md" />
                  <Skeleton className="h-3.5 w-56 max-w-full rounded-md" />
                </div>
              </div>
              <div className="hidden md:col-span-2 md:block">
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
              <div className="hidden md:col-span-2 md:block">
                <Skeleton className="h-4 w-24 rounded-md" />
              </div>
              <div className="hidden md:col-span-1 md:flex md:justify-end">
                <Skeleton className="h-4 w-12 rounded-md" />
              </div>
              <div className="flex justify-end gap-2 md:col-span-2">
                <Skeleton className="h-8 w-16 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Matches StaffUsersPage: Full-width Header, 4 KPI cards, filter toolbar, desktop table / mobile cards */
export function StaffUsersSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading users directory"
      className="w-full space-y-5"
    >
      {showHeader ? (
        <>
          <div className="space-y-2">
            <Skeleton className="h-8 w-44 rounded-xl" />
            <Skeleton className="h-4 w-72 max-w-full rounded-md" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
                <Skeleton className="h-3.5 w-24 rounded-md" />
                <Skeleton className="h-7 w-14 rounded-lg" />
              </div>
            ))}
          </div>
          <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
            <Skeleton className="h-10 min-w-[220px] flex-1 rounded-full" />
            <Skeleton className="h-10 w-64 rounded-full" />
          </div>
        </>
      ) : null}

      {/* Desktop table rows */}
      <div
        className="surface-card hidden divide-y overflow-hidden rounded-3xl md:block"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="grid grid-cols-12 items-center gap-4 px-5 py-3.5"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <Skeleton className="col-span-3 h-3.5 w-16 rounded-md" />
          <Skeleton className="col-span-3 h-3.5 w-20 rounded-md" />
          <Skeleton className="col-span-2 h-3.5 w-20 rounded-md" />
          <Skeleton className="col-span-1 ml-auto h-3.5 w-12 rounded-md" />
          <Skeleton className="col-span-2 ml-auto h-3.5 w-16 rounded-md" />
          <Skeleton className="col-span-1 ml-auto h-3.5 w-12 rounded-md" />
        </div>
        {[0, 1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="grid grid-cols-12 items-center gap-4 px-5 py-3.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="col-span-3 flex items-center gap-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-28 rounded-md" />
                <Skeleton className="h-3 w-20 rounded-md" />
              </div>
            </div>
            <Skeleton className="col-span-3 h-4 w-40 rounded-md" />
            <div className="col-span-2 flex gap-1.5">
              <Skeleton className="h-6 w-14 rounded-full" />
              <Skeleton className="h-6 w-16 rounded-full" />
            </div>
            <Skeleton className="col-span-1 ml-auto h-4 w-8 rounded-md" />
            <Skeleton className="col-span-2 ml-auto h-4 w-16 rounded-md" />
            <Skeleton className="col-span-1 ml-auto h-8 w-16 rounded-full" />
          </div>
        ))}
      </div>

      {/* Mobile stacked cards */}
      <div className="space-y-3 md:hidden">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface-card space-y-3 rounded-2xl p-4">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-3 w-44 rounded-md" />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="h-4 w-16 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffTeamPage: Header + Add Staff CTA, 3-col KPI cards, Search/Status filter card, 5-col table / mobile cards */
export function StaffTeamSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff team accounts"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-44 rounded-xl" />
          <Skeleton className="h-4 w-80 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-10 w-40 rounded-full" />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
            <Skeleton className="h-3.5 w-24 rounded-md" />
            <Skeleton className="h-7 w-12 rounded-lg" />
          </div>
        ))}
      </div>

      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <Skeleton className="h-10 min-w-[220px] flex-1 rounded-full" />
        <Skeleton className="h-10 w-64 rounded-full" />
      </div>

      <div
        className="surface-card hidden divide-y overflow-hidden rounded-3xl md:block"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="grid grid-cols-12 items-center gap-4 px-5 py-3.5"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <Skeleton className="col-span-4 h-3.5 w-24 rounded-md" />
          <Skeleton className="col-span-2 h-3.5 w-14 rounded-md" />
          <Skeleton className="col-span-2 h-3.5 w-24 rounded-md" />
          <Skeleton className="col-span-2 h-3.5 w-14 rounded-md" />
          <Skeleton className="col-span-2 ml-auto h-3.5 w-16 rounded-md" />
        </div>
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="grid grid-cols-12 items-center gap-4 px-5 py-3.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="col-span-4 flex items-center gap-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-3 w-40 rounded-md" />
              </div>
            </div>
            <Skeleton className="col-span-2 h-6 w-20 rounded-full" />
            <Skeleton className="col-span-2 h-6 w-24 rounded-full" />
            <Skeleton className="col-span-2 h-6 w-16 rounded-full" />
            <div className="col-span-2 flex justify-end gap-2">
              <Skeleton className="h-8 w-16 rounded-full" />
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-3 md:hidden">
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface-card space-y-3 rounded-2xl p-4">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-3 w-44 rounded-md" />
              </div>
            </div>
            <div className="flex justify-between">
              <Skeleton className="h-6 w-20 rounded-full" />
              <Skeleton className="h-8 w-16 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffUsersPage customer detail modal */
export function StaffUserDetailSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading customer profile"
      className="space-y-5 py-2"
    >
      <div
        className="grid grid-cols-1 gap-3 rounded-2xl border p-4 sm:grid-cols-2"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
      >
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-3 w-20 rounded-md" />
            <Skeleton className="h-4 w-40 rounded-md" />
          </div>
        ))}
      </div>
      <div className="space-y-2.5">
        <Skeleton className="h-4 w-32 rounded-md" />
        {[0, 1].map((i) => (
          <div key={i} className="surface-card flex items-center justify-between rounded-2xl p-3.5">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-24 rounded-md" />
              <Skeleton className="h-3.5 w-44 rounded-md" />
            </div>
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffLoyaltyPage: Header + branch/status/refresh pills, 4 metric cards, 4 sub-tabs, filter strip, verification cards */
export function StaffLoyaltySkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading loyalty management"
      className="w-full space-y-6"
    >
      {showHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-8 w-52 rounded-xl" />
            <Skeleton className="h-4 w-96 max-w-full rounded-md" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Skeleton className="h-9 w-36 rounded-full" />
            <Skeleton className="h-9 w-28 rounded-full" />
            <Skeleton className="h-9 w-24 rounded-full" />
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
            <Skeleton className="h-3.5 w-28 rounded-md" />
            <Skeleton className="h-7 w-12 rounded-lg" />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {[168, 128, 116, 152].map((w, i) => (
          <Skeleton key={i} className="h-10 rounded-full" style={{ width: `${w}px` }} />
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {[92, 92, 92, 68].map((w, i) => (
          <Skeleton key={i} className="h-9 rounded-full" style={{ width: `${w}px` }} />
        ))}
      </div>

      <div className="space-y-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4"
          >
            <div className="space-y-1.5">
              <Skeleton className="h-5 w-44 rounded-md" />
              <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-9 w-28 rounded-full" />
              <Skeleton className="h-9 w-24 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffDriverWorkspacePage: top bar + GPS pill + 3-mode radio group, lg:grid-cols-12 (active runs left, safety/fleet right) */
export function StaffDriverWorkspaceSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading driver workspace"
      className="w-full space-y-6"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-64 max-w-full rounded-xl" />
          <div className="flex items-center gap-2">
            <Skeleton className="h-6 w-28 rounded-full" />
            <Skeleton className="h-4 w-36 rounded-md" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-11 w-64 rounded-full" />
          <Skeleton className="h-11 w-24 rounded-full" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <Skeleton className="h-6 w-44 rounded-lg" />
          {[0, 1].map((i) => (
            <div
              key={i}
              className="surface-card space-y-4 rounded-3xl border p-5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between">
                <Skeleton className="h-6 w-28 rounded-lg" />
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
              <Skeleton className="h-4 w-72 max-w-full rounded-md" />
              <Skeleton className="h-12 w-full rounded-2xl" />
              <div className="flex gap-2">
                <Skeleton className="h-10 flex-1 rounded-full" />
                <Skeleton className="h-10 w-28 rounded-full" />
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-4 lg:col-span-5">
          <div
            className="surface-card space-y-4 rounded-3xl border p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Skeleton className="h-6 w-44 rounded-lg" />
            <Skeleton className="h-10 w-full rounded-xl" />
            <Skeleton className="h-10 w-full rounded-xl" />
            <Skeleton className="h-10 w-full rounded-full" />
          </div>
          <div
            className="surface-card space-y-3 rounded-3xl border p-5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Skeleton className="h-5 w-40 rounded-lg" />
            <Skeleton className="h-16 w-full rounded-2xl" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches StaffSettingsPage: Full-width Header, 6-pane toolbar, 12-col Bento grid (Brand+Integrations left, Payments/Ops right), Branches grid */
export function StaffSettingsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading store settings"
      className="w-full space-y-6"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-8 w-52 rounded-xl" />
            <Skeleton className="h-4 w-80 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-8 w-28 rounded-full" />
        </div>
        <div
          className="flex items-center gap-1.5 overflow-hidden rounded-2xl p-1.5"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          {[104, 136, 144, 148, 112, 118].map((w, i) => (
            <Skeleton
              key={i}
              className="h-9 shrink-0 rounded-xl"
              style={{ width: `${w}px` }}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-6 lg:col-span-7">
          <div className="surface-card space-y-4 rounded-3xl p-5">
            <div className="flex items-center justify-between border-b pb-4" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="space-y-1.5">
                <Skeleton className="h-5 w-36 rounded-lg" />
                <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-9 w-32 rounded-full" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Skeleton className="h-11 rounded-xl" />
              <Skeleton className="h-11 rounded-xl" />
            </div>
            <div className="flex justify-end">
              <Skeleton className="h-10 w-36 rounded-full" />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <div className="surface-card space-y-3 rounded-3xl p-5">
              <Skeleton className="h-5 w-36 rounded-lg" />
              <Skeleton className="h-3.5 w-48 rounded-md" />
              <Skeleton className="h-2.5 w-full rounded-full" />
            </div>
            <div className="surface-card space-y-3 rounded-3xl p-5">
              <Skeleton className="h-5 w-32 rounded-lg" />
              <Skeleton className="h-3.5 w-48 rounded-md" />
              <Skeleton className="h-9 w-36 rounded-full" />
            </div>
          </div>
        </div>

        <div className="surface-card space-y-4 rounded-3xl p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <Skeleton className="h-5 w-32 rounded-lg" />
            <Skeleton className="h-9 w-28 rounded-full" />
          </div>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-3 rounded-2xl border p-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-32 rounded-md" />
                <Skeleton className="h-3.5 w-40 rounded-md" />
              </div>
              <Skeleton className="h-8 w-20 rounded-full" />
            </div>
          ))}
        </div>
      </div>

      {/* Branches directory */}
      <div className="surface-card space-y-4 rounded-3xl p-5">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-48 rounded-lg" />
          <Skeleton className="h-4 w-32 rounded-md" />
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between gap-3 rounded-2xl border p-4"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-44 rounded-md" />
                <Skeleton className="h-3.5 w-60 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-8 w-20 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Matches StaffShell: Desktop w-[72px] collapsed icon rail + mobile top bar + full-width main area */
export function StaffShellSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff portal"
      className="min-h-dvh md:flex"
    >
      {/* Desktop Collapsed Icon-Rail Sidebar */}
      <aside
        className="hidden w-[72px] shrink-0 flex-col items-center justify-between border-r py-4 md:flex md:h-dvh"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div className="flex flex-col items-center gap-4">
          <Skeleton className="h-8 w-8 rounded-xl" />
          <Skeleton className="h-9 w-9 rounded-xl" />
          <div className="mt-2 flex flex-col items-center gap-2">
            {[0, 1, 2, 3, 4, 5].map((item) => (
              <Skeleton key={item} className="h-9 w-9 rounded-full" />
            ))}
          </div>
        </div>
        <div className="flex flex-col items-center gap-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <Skeleton className="h-8 w-8 rounded-full" />
          <Skeleton className="h-8 w-8 rounded-full" />
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          className="space-y-3 border-b px-4 py-3 md:hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div className="flex items-center justify-between">
            <Skeleton className="h-7 w-32 rounded-lg" />
            <Skeleton className="h-8 w-20 rounded-full" />
          </div>
          <div className="flex gap-2 overflow-hidden">
            <Skeleton className="h-8 w-24 shrink-0 rounded-full" />
            <Skeleton className="h-8 w-24 shrink-0 rounded-full" />
            <Skeleton className="h-8 w-24 shrink-0 rounded-full" />
          </div>
        </div>
        <main className="flex-1 p-4 sm:p-6 md:pl-8 lg:p-8 lg:pl-10">
          <StaffDashboardSkeleton />
        </main>
      </div>
    </div>
  );
}

/** Matches StaffInventoryPage: full-width header, branch/actions, 4 KPI cards, 6 segmented tabs, stock ledger */
export function StaffInventorySkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading inventory operations"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-64 rounded-xl" />
          <Skeleton className="h-4 w-96 max-w-full rounded-md" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-10 w-52 rounded-full" />
          <Skeleton className="h-10 w-40 rounded-full" />
          <Skeleton className="h-10 w-36 rounded-full" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
            <Skeleton className="h-3.5 w-24 rounded-md" />
            <Skeleton className="h-7 w-24 rounded-lg" />
            <Skeleton className="h-3.5 w-36 rounded-md" />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {[120, 168, 108, 136, 104, 180].map((w, i) => (
          <Skeleton key={i} className="h-10 rounded-full" style={{ width: `${w}px` }} />
        ))}
      </div>

      <div className="surface-card space-y-3 rounded-3xl p-5">
        <Skeleton className="h-5 w-48 rounded-lg" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

/** Reactive layout skeleton matching LoyaltyPage (Header + tier pill, 3 Apple Wallet cards, tabs & 2-col pass plans) */
export function LoyaltyPageSkeleton() {
  return (
    <SkeletonScope loading label="Loading rewards" className="mx-auto w-full max-w-5xl space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonText widthClass="w-56" heightClass="h-8" />
          <SkeletonText widthClass="w-80 max-w-full" heightClass="h-4" />
        </div>
        <SkeletonBlock skeletonClassName="h-8 w-32 rounded-full" />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface-card flex h-44 flex-col justify-between rounded-[24px] p-5">
            <div className="flex items-center justify-between">
              <SkeletonText widthClass="w-24" heightClass="h-5" />
              <SkeletonText widthClass="w-20" heightClass="h-4" />
            </div>
            <SkeletonText widthClass="w-36" heightClass="h-9" />
            <SkeletonText widthClass="w-40" heightClass="h-4" />
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <SkeletonBlock skeletonClassName="h-9 w-28 rounded-full" />
        <SkeletonBlock skeletonClassName="h-9 w-28 rounded-full" />
        <SkeletonBlock skeletonClassName="h-9 w-24 rounded-full" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="surface-card space-y-3 rounded-[24px] p-5">
            <SkeletonMedia className="h-5 w-44 rounded-lg" />
            <SkeletonText lines={2} />
            <SkeletonBlock skeletonClassName="h-10 w-full rounded-full" />
          </div>
        ))}
      </div>
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffRolesPage (metric strip + master-detail roles workspace) */
export function StaffRolesSkeleton() {
  return (
    <SkeletonScope loading label="Loading roles and permissions" className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonText widthClass="w-52" heightClass="h-7" />
          <SkeletonText widthClass="w-96 max-w-full" heightClass="h-4" />
        </div>
        <div className="flex gap-2">
          <SkeletonBlock skeletonClassName="h-10 w-32 rounded-full" />
          <SkeletonBlock skeletonClassName="h-10 w-32 rounded-full" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} skeletonClassName="h-24 w-full rounded-3xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[290px_1fr]">
        <div className="surface-card space-y-2.5 rounded-3xl p-4">
          <SkeletonBlock skeletonClassName="h-9 w-full rounded-full" />
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} skeletonClassName="h-11 w-full rounded-full" />
          ))}
        </div>
        <div className="surface-card space-y-4 rounded-3xl p-6">
          <SkeletonBlock skeletonClassName="h-12 w-72 rounded-2xl" />
          <SkeletonBlock skeletonClassName="h-10 w-full rounded-full" />
          {[0, 1, 2, 3].map((i) => (
            <SkeletonBlock key={i} skeletonClassName="h-16 w-full rounded-2xl" />
          ))}
        </div>
      </div>
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffKdsPage (switcher/branch/load header, stage filter strip + search, 3-col SLA ticket lanes) */
export function StaffKdsSkeleton() {
  return (
    <SkeletonScope loading label="Loading kitchen display" className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonText widthClass="w-40" heightClass="h-7" />
          <SkeletonText widthClass="w-80 max-w-full" heightClass="h-4" />
        </div>
        <div className="flex flex-wrap gap-2">
          <SkeletonBlock skeletonClassName="h-9 w-44 rounded-full" />
          <SkeletonBlock skeletonClassName="h-9 w-44 rounded-full" />
          <SkeletonBlock skeletonClassName="h-9 w-28 rounded-full" />
          <SkeletonBlock skeletonClassName="h-9 w-24 rounded-full" />
        </div>
      </div>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SkeletonBlock skeletonClassName="h-11 w-full rounded-full lg:w-[420px]" />
        <div className="flex gap-2">
          <SkeletonBlock skeletonClassName="h-10 w-48 rounded-full" />
          <SkeletonBlock skeletonClassName="h-10 w-36 rounded-full" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((col) => (
          <div key={col} className="space-y-3">
            <SkeletonText widthClass="w-32" heightClass="h-5" />
            {[0, 1].map((card) => (
              <div
                key={card}
                className="surface-card overflow-hidden rounded-3xl border"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <SkeletonBlock skeletonClassName="h-1 w-full rounded-none" />
                <div className="space-y-3 p-4">
                  <div className="flex items-center justify-between">
                    <SkeletonText widthClass="w-24" heightClass="h-5" />
                    <SkeletonBlock skeletonClassName="h-7 w-16 rounded-full" />
                  </div>
                  <SkeletonText widthClass="w-4/5" heightClass="h-4" />
                  <SkeletonBlock skeletonClassName="h-10 w-full rounded-full" />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffDeliveryDispatchPage (header/tabs when showHeader, full-bleed rounded-3xl fleet map canvas + HUD) */
export function StaffDeliverySkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <SkeletonScope loading label="Loading delivery dispatch" className="w-full space-y-6">
      {showHeader ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <SkeletonText widthClass="w-56" heightClass="h-7" />
              <SkeletonText widthClass="w-72 max-w-full" heightClass="h-4" />
            </div>
            <SkeletonBlock skeletonClassName="h-10 w-60 rounded-full" />
          </div>
          <div className="flex flex-wrap gap-2">
            {[140, 128, 124].map((w, i) => (
              <SkeletonBlock key={i} skeletonClassName="h-11 rounded-full" style={{ width: `${w}px` }} />
            ))}
          </div>
        </>
      ) : null}
      <div
        className="relative h-[calc(100dvh-13rem)] min-h-[600px] w-full overflow-hidden rounded-3xl border"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <SkeletonBlock skeletonClassName="h-full w-full rounded-3xl" />
        <div className="pointer-events-none absolute left-3 top-3 flex gap-2">
          <SkeletonBlock skeletonClassName="h-9 w-24 rounded-full" />
          <SkeletonBlock skeletonClassName="h-9 w-28 rounded-full" />
          <SkeletonBlock skeletonClassName="h-9 w-24 rounded-full" />
        </div>
      </div>
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffReportsPage (toolbar & domain tabs when showHeader, KPI strip & chart cards for panels) */
export function StaffReportsSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <SkeletonScope loading label="Loading reports" className="w-full space-y-6">
      {showHeader ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <SkeletonText widthClass="w-56" heightClass="h-7" />
              <SkeletonText widthClass="w-80 max-w-full" heightClass="h-4" />
            </div>
            <SkeletonBlock skeletonClassName="h-10 w-36 rounded-full" />
          </div>
          <SkeletonBlock skeletonClassName="h-20 w-full rounded-3xl" />
          <div className="flex flex-wrap gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
            {[112, 128, 152, 136, 112].map((w, i) => (
              <SkeletonBlock key={i} skeletonClassName="h-10 rounded-full" style={{ width: `${w}px` }} />
            ))}
          </div>
        </>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} skeletonClassName="h-24 w-full rounded-3xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SkeletonBlock skeletonClassName="h-64 w-full rounded-3xl" />
        <SkeletonBlock skeletonClassName="h-64 w-full rounded-3xl" />
      </div>
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffOperationsPage (branch selector, ops sub-tabs, cards) */
export function StaffOperationsSkeleton() {
  return (
    <SkeletonScope loading label="Loading staff operations" className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonText widthClass="w-52" heightClass="h-7" />
          <SkeletonText widthClass="w-80 max-w-full" heightClass="h-4" />
        </div>
        <SkeletonBlock skeletonClassName="h-10 w-56 rounded-full" />
      </div>
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <SkeletonBlock key={i} skeletonClassName="h-10 w-32 rounded-full" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SkeletonBlock skeletonClassName="h-56 w-full rounded-3xl" />
        <SkeletonBlock skeletonClassName="h-56 w-full rounded-3xl" />
      </div>
    </SkeletonScope>
  );
}

/** Matches StaffAuditLogsPage: Header + 4 KPI cards + filter bar + Users/Team-aligned table/cards */
export function StaffAuditLogsSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading audit logs"
      className="w-full space-y-6"
    >
      {showHeader ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-8 w-52 rounded-xl" />
              <Skeleton className="h-4 w-96 max-w-full rounded-md" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Skeleton className="h-9 w-28 rounded-full" />
              <Skeleton className="h-9 w-24 rounded-full" />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="surface-card space-y-3 rounded-3xl p-5">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3.5 w-24 rounded-md" />
                  <Skeleton className="h-9 w-9 rounded-2xl" />
                </div>
                <Skeleton className="h-7 w-16 rounded-lg" />
                <Skeleton className="h-3 w-36 rounded-md" />
              </div>
            ))}
          </div>

          <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
            <Skeleton className="h-10 min-w-[220px] flex-1 rounded-full" />
            <Skeleton className="h-10 w-64 rounded-full" />
          </div>
        </>
      ) : null}

      <div className="surface-card hidden overflow-hidden rounded-3xl md:block">
        <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center justify-between gap-4 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-32 rounded-md" />
                  <Skeleton className="h-3 w-40 rounded-md" />
                </div>
              </div>
              <Skeleton className="h-6 w-36 rounded-full" />
              <Skeleton className="h-4 w-28 rounded-md" />
              <Skeleton className="h-8 w-20 rounded-full" />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3 md:hidden">
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface-card space-y-3 rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-32 rounded-full" />
              <Skeleton className="h-4 w-24 rounded-md" />
            </div>
            <Skeleton className="h-4 w-44 rounded-md" />
            <Skeleton className="h-8 w-24 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffIntegrationsPage: Header + actions, 3-col provider cards grid, masked credentials registry table */
export function StaffIntegrationsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading integrations vault"
      className="w-full space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-56 rounded-xl" />
          <Skeleton className="h-4 w-96 max-w-full rounded-md" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-8 w-24 rounded-full" />
          <Skeleton className="h-9 w-36 rounded-full" />
          <Skeleton className="h-9 w-28 rounded-full" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="surface-card space-y-4 rounded-3xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 shrink-0 rounded-2xl" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-32 rounded-md" />
                  <Skeleton className="h-3 w-24 rounded-md" />
                </div>
              </div>
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
            <Skeleton className="h-10 w-full rounded-xl" />
            <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <Skeleton className="h-4 w-28 rounded-md" />
              <div className="flex gap-2">
                <Skeleton className="h-8 w-16 rounded-full" />
                <Skeleton className="h-8 w-16 rounded-full" />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="surface-card space-y-3 rounded-3xl p-5">
        <Skeleton className="h-5 w-48 rounded-lg" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-12 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

/** Compact inline row placeholder used in drawers, modals, and card lists during async fetches */
export function InlineListSkeleton({
  rows = 3,
  rowHeightClass = 'h-14',
  label = 'Loading list'
}: {
  rows?: number;
  rowHeightClass?: string;
  label?: string;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-2.5 py-1">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className={`${rowHeightClass} w-full rounded-2xl`} />
      ))}
    </div>
  );
}
