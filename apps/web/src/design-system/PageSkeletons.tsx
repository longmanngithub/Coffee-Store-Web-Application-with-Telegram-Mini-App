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

/** Matches MenuPage: pickup header + search, promo banner, All/Drinks/Food switcher, category chips, 5-col grid */
export function MenuPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading menu"
      className="w-full space-y-6"
    >
      {/* Top Pickup Location & Desktop Search Header */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-5">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3 w-52 max-w-full rounded-full" />
            <Skeleton className="h-6 w-64 max-w-full rounded-xl" />
          </div>
          <Skeleton className="h-10 w-10 shrink-0 rounded-full md:hidden" />
        </div>
        <div className="flex items-center gap-2.5 md:w-[380px] lg:w-[420px] md:shrink-0">
          <Skeleton className="h-11 flex-1 rounded-full" />
          <Skeleton className="hidden h-11 w-24 shrink-0 rounded-full md:block" />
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

      {/* Segmented All / Drinks / Food + Category Chips */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex items-center gap-1.5 rounded-full p-1.5"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
          >
            <Skeleton className="h-8 w-20 rounded-full" />
            <Skeleton className="h-8 w-24 rounded-full" />
            <Skeleton className="h-8 w-20 rounded-full" />
          </div>
          <Skeleton className="h-4 w-28 rounded-full" />
        </div>
        <div className="flex gap-2 overflow-hidden">
          {[72, 108, 96, 88, 104, 92].map((w, i) => (
            <Skeleton
              key={i}
              className="h-9 shrink-0 rounded-full"
              style={{ width: `${w}px` }}
            />
          ))}
        </div>
      </div>

      {/* Section Title + Product Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-40 rounded-xl" />
          <Skeleton className="h-4 w-16 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="surface-card flex flex-col overflow-hidden rounded-2xl p-2.5 space-y-2.5"
            >
              <Skeleton className="aspect-square w-full rounded-xl" />
              <div className="space-y-1.5 px-1">
                <Skeleton className="h-4 w-4/5 rounded-md" />
                <Skeleton className="h-3 w-full rounded-md" />
              </div>
              <div className="mt-auto flex items-center justify-between px-1 pt-1">
                <Skeleton className="h-4 w-12 rounded-md" />
                <Skeleton className="h-8 w-8 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Matches DrinkDetailPage: Back link + 12-col split (sticky image left, title/badges/price/option groups right) */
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
          <Skeleton className="aspect-square w-full rounded-3xl sm:aspect-[4/4.4]" />
        </div>

        {/* Configuration Column */}
        <div className="space-y-7 md:col-span-7">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Skeleton className="h-6 w-24 rounded-full" />
              <Skeleton className="h-6 w-28 rounded-full" />
            </div>
            <Skeleton className="h-8 w-3/4 rounded-xl" />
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
                <Skeleton className="h-14 rounded-2xl" />
                <Skeleton className="h-14 rounded-2xl" />
              </div>
            </div>
            <div className="space-y-2.5">
              <Skeleton className="h-5 w-28 rounded-lg" />
              <div className="grid grid-cols-3 gap-2.5">
                <Skeleton className="h-16 rounded-2xl" />
                <Skeleton className="h-16 rounded-2xl" />
                <Skeleton className="h-16 rounded-2xl" />
              </div>
            </div>
            <div className="space-y-2.5">
              <Skeleton className="h-5 w-36 rounded-lg" />
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-10 w-24 rounded-full" />
                <Skeleton className="h-10 w-28 rounded-full" />
                <Skeleton className="h-10 w-24 rounded-full" />
                <Skeleton className="h-10 w-32 rounded-full" />
              </div>
            </div>
          </div>

          <Skeleton className="h-12 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Matches CartPage: Header + 12-col split (pickup bar & item cards left, sticky order summary right) */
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
          {[0, 1].map((i) => (
            <div
              key={i}
              className="surface-card flex items-start gap-4 rounded-2xl p-4"
            >
              <Skeleton className="h-20 w-20 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Skeleton className="h-5 w-40 rounded-lg" />
                  <Skeleton className="h-5 w-14 rounded-lg" />
                </div>
                <Skeleton className="h-3.5 w-3/4 rounded-md" />
                <div className="flex items-center justify-between pt-2">
                  <Skeleton className="h-9 w-24 rounded-full" />
                  <Skeleton className="h-8 w-16 rounded-full" />
                </div>
              </div>
            </div>
          ))}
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

/** Matches CheckoutPage: Back link, heading, notice banner, 12-col split (pickup & payment left, CupTicket right) */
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
      <Skeleton className="h-16 w-full rounded-2xl" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-5 lg:col-span-7">
          {/* Pickup Counter Summary */}
          <div className="surface-card space-y-2.5 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-2 flex-1">
                <Skeleton className="h-5 w-48 rounded-lg" />
                <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
              </div>
              <Skeleton className="h-7 w-20 rounded-full" />
            </div>
          </div>

          {/* Pickup Form / Payment Card */}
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
          </div>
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
          <Skeleton className="h-12 w-full rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Matches OrdersPage: Header + All/Active/Past tabs, 2-col active order cards, past orders list */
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
              <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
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
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="surface-card flex items-center justify-between gap-4 rounded-2xl p-4"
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
  );
}

/** Matches OrderDetailPage: 2-col desktop split (440px status card + order details left, interactive map right) */
export function OrderDetailSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading order tracker"
      className="mx-auto w-full max-w-5xl space-y-4 px-4 py-5 md:grid md:grid-cols-[440px_1fr] md:gap-6 md:space-y-0"
    >
      <div className="space-y-4">
        {/* Status Card with Circular Ring */}
        <div className="surface-card flex items-center justify-between gap-4 rounded-l-[24px] rounded-r-[48px] py-4 pl-5 pr-4">
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-8 w-36 rounded-xl" />
            <Skeleton className="h-4 w-40 rounded-md" />
            <Skeleton className="h-3.5 w-52 max-w-full rounded-md" />
          </div>
          <Skeleton className="h-20 w-20 shrink-0 rounded-full" />
        </div>

        {/* Order Details DL */}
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

      {/* Desktop Map Panel */}
      <div className="hidden md:block">
        <div className="relative h-[560px] overflow-hidden rounded-[28px]">
          <Skeleton className="h-full w-full rounded-[28px]" />
        </div>
      </div>
    </div>
  );
}

/** Matches StoreMapPage: Full-height interactive map canvas with search pill & bottom branch card */
export function StoreMapSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading store map"
      className="relative h-[calc(100dvh-11rem)] min-h-[460px] w-full overflow-hidden rounded-3xl"
    >
      <Skeleton className="h-full w-full rounded-3xl" />
      <div className="pointer-events-none absolute inset-x-4 top-4 flex items-center gap-2 sm:max-w-md">
        <Skeleton className="h-11 flex-1 rounded-full" />
        <Skeleton className="h-11 w-11 rounded-full" />
      </div>
      <div className="pointer-events-none absolute inset-x-4 bottom-4 sm:max-w-md">
        <div className="surface-card space-y-2.5 rounded-3xl p-4">
          <Skeleton className="h-5 w-48 rounded-lg" />
          <Skeleton className="h-3.5 w-64 max-w-full rounded-md" />
          <div className="flex gap-2 pt-1">
            <Skeleton className="h-9 flex-1 rounded-full" />
            <Skeleton className="h-9 w-28 rounded-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** Matches AuthPage / ForgotPasswordPage / ResetPasswordPage */
export function AuthPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading authentication"
      className="mx-auto w-full max-w-md py-4"
    >
      <div className="surface-card space-y-5 rounded-3xl p-6">
        <div className="flex flex-col items-center space-y-2.5">
          <Skeleton className="h-12 w-12 rounded-2xl" />
          <Skeleton className="h-7 w-44 rounded-xl" />
          <Skeleton className="h-4 w-56 rounded-md" />
        </div>
        <div
          className="grid grid-cols-2 gap-1.5 rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          <Skeleton className="h-9 rounded-full" />
          <Skeleton className="h-9 rounded-full" />
        </div>
        <div className="space-y-3.5">
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-16 rounded-md" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-20 rounded-md" />
            <Skeleton className="h-11 w-full rounded-xl" />
          </div>
        </div>
        <Skeleton className="h-12 w-full rounded-full" />
      </div>
    </div>
  );
}

/** Matches LegalPage: tab strip + prose sections */
export function LegalPageSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading legal information"
      className="mx-auto w-full max-w-4xl space-y-5"
    >
      <div className="flex gap-2">
        <Skeleton className="h-9 w-36 rounded-full" />
        <Skeleton className="h-9 w-28 rounded-full" />
        <Skeleton className="h-9 w-32 rounded-full" />
      </div>
      <div className="surface-card space-y-5 rounded-3xl p-6">
        <Skeleton className="h-8 w-64 rounded-xl" />
        {[0, 1, 2].map((s) => (
          <div key={s} className="space-y-2">
            <Skeleton className="h-5 w-44 rounded-lg" />
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-11/12 rounded-md" />
            <Skeleton className="h-4 w-4/5 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matches StaffDashboardPage: Header, 4 KPI cards, chart + breakdown row */
export function StaffDashboardSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading dashboard"
      className="mx-auto w-full max-w-6xl space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-36 rounded-xl" />
          <Skeleton className="h-4 w-72 max-w-full rounded-md" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-8 w-28 rounded-full" />
          <Skeleton className="h-10 w-36 rounded-full" />
        </div>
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

/** Matches StaffOrdersPage: Header + tabs, mobile column selector, 3-col Kanban board */
export function StaffOrdersSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff order queue"
      className="mx-auto w-full max-w-6xl space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-48 rounded-xl" />
          <Skeleton className="h-4 w-52 rounded-md" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-10 w-52 rounded-full" />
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

/** Matches StaffAvailabilityPage: Header + tabs/search, summary strip, 2-col availability toggle cards */
export function StaffAvailabilitySkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading availability"
      className="mx-auto w-full max-w-6xl space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-8 w-36 rounded-xl" />
          <Skeleton className="h-4 w-80 max-w-full rounded-md" />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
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

/** Matches StaffMenuPage: Header + actions, filter bar, 12-col table rows */
export function StaffMenuSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading menu editor"
      className="mx-auto w-full max-w-6xl space-y-5"
    >
      {showHeader ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <Skeleton className="h-8 w-44 rounded-xl" />
              <Skeleton className="h-4 w-72 max-w-full rounded-md" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-10 w-28 rounded-full" />
              <Skeleton className="h-10 w-32 rounded-full" />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-2">
              <Skeleton className="h-9 w-20 rounded-full" />
              <Skeleton className="h-9 w-28 rounded-full" />
              <Skeleton className="h-9 w-24 rounded-full" />
            </div>
            <Skeleton className="h-10 w-56 rounded-full" />
          </div>
        </>
      ) : null}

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
    </div>
  );
}

/** Matches StaffUsersPage: Header, 4 KPI cards, filter toolbar, desktop table / mobile cards */
export function StaffUsersSkeleton({ showHeader = true }: { showHeader?: boolean }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading users directory"
      className="mx-auto w-full max-w-6xl space-y-5"
    >
      {showHeader ? (
        <>
          <div className="space-y-2">
            <Skeleton className="h-8 w-44 rounded-xl" />
            <Skeleton className="h-4 w-72 max-w-full rounded-md" />
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="surface-card space-y-2 rounded-2xl p-4">
                <Skeleton className="h-3.5 w-24 rounded-md" />
                <Skeleton className="h-7 w-14 rounded-lg" />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Skeleton className="h-10 w-64 rounded-full" />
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

/** Matches StaffSettingsPage: Header, 5-pane toolbar, 12-col Bento grid (Brand+Integrations left, Staff right), Branches grid */
export function StaffSettingsSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading store settings"
      className="mx-auto w-full max-w-6xl space-y-6"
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
          {[96, 128, 112, 88, 108].map((w, i) => (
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

/** Matches StaffShell: Desktop sidebar + mobile top bar + main content area */
export function StaffShellSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading staff portal"
      className="min-h-dvh md:flex"
    >
      {/* Desktop Sidebar */}
      <aside
        className="hidden w-64 shrink-0 flex-col justify-between border-r p-5 md:flex md:h-dvh"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <Skeleton className="h-8 w-36 rounded-xl" />
            <Skeleton className="h-6 w-14 rounded-full" />
          </div>
          <div className="space-y-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-10 w-full rounded-xl" />
            ))}
          </div>
        </div>
        <Skeleton className="h-10 w-full rounded-xl" />
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div
          className="flex h-14 items-center justify-between border-b px-4 md:hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <Skeleton className="h-7 w-32 rounded-lg" />
          <Skeleton className="h-8 w-20 rounded-full" />
        </div>
        <main className="flex-1 p-4 sm:p-6">
          <StaffDashboardSkeleton />
        </main>
      </div>
    </div>
  );
}

/** Matches StaffInventoryPage: header, segmented tabs, KPI cards, and data table */
export function StaffInventorySkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading inventory operations"
      className="space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <Skeleton className="h-7 w-64 rounded-xl" />
          <Skeleton className="h-4 w-96 max-w-full rounded-md" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-44 rounded-xl" />
          <Skeleton className="h-11 w-28 rounded-xl" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-11 w-36 rounded-xl" />
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="surface-card space-y-2 rounded-3xl p-4">
            <Skeleton className="h-3.5 w-24 rounded-md" />
            <Skeleton className="h-7 w-28 rounded-lg" />
            <Skeleton className="h-3.5 w-36 rounded-md" />
          </div>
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

/** Reactive layout skeleton matching LoyaltyPage (Wallet hero cards, pass plans & ledger) */
export function LoyaltyPageSkeleton() {
  return (
    <SkeletonScope loading label="Loading rewards" className="mx-auto w-full max-w-5xl space-y-8">
      <div className="space-y-2">
        <SkeletonText widthClass="w-56" heightClass="h-8" />
        <SkeletonText widthClass="w-80 max-w-full" heightClass="h-4" />
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface-card flex h-44 flex-col justify-between rounded-[24px] p-5">
            <SkeletonText widthClass="w-24" heightClass="h-5" />
            <SkeletonText widthClass="w-36" heightClass="h-9" />
            <SkeletonText widthClass="w-40" heightClass="h-4" />
          </div>
        ))}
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
        <SkeletonBlock skeletonClassName="h-11 w-40 rounded-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} skeletonClassName="h-24 w-full rounded-3xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[290px_1fr]">
        <div className="space-y-2">
          <SkeletonBlock skeletonClassName="h-10 w-full rounded-full" />
          {[0, 1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} skeletonClassName="h-12 w-full rounded-2xl" />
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

/** Reactive layout skeleton matching StaffKdsPage (station stage pills & ticket lanes) */
export function StaffKdsSkeleton() {
  return (
    <SkeletonScope loading label="Loading kitchen display" className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonText widthClass="w-40" heightClass="h-7" />
          <SkeletonText widthClass="w-80 max-w-full" heightClass="h-4" />
        </div>
        <div className="flex gap-2">
          <SkeletonBlock skeletonClassName="h-10 w-44 rounded-full" />
          <SkeletonBlock skeletonClassName="h-10 w-24 rounded-full" />
        </div>
      </div>
      <SkeletonBlock skeletonClassName="h-12 w-full rounded-full" />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {[0, 1, 2].map((col) => (
          <div key={col} className="surface-card space-y-3 rounded-3xl p-4">
            <SkeletonText widthClass="w-32" heightClass="h-5" />
            {[0, 1].map((card) => (
              <SkeletonBlock key={card} skeletonClassName="h-36 w-full rounded-2xl" />
            ))}
          </div>
        ))}
      </div>
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffDeliveryDispatchPage (fleet map & queue canvas) */
export function StaffDeliverySkeleton() {
  return (
    <SkeletonScope loading label="Loading delivery dispatch" className="w-full space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <SkeletonText widthClass="w-56" heightClass="h-7" />
          <SkeletonText widthClass="w-72 max-w-full" heightClass="h-4" />
        </div>
        <SkeletonBlock skeletonClassName="h-10 w-48 rounded-full" />
      </div>
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3].map((i) => (
          <SkeletonBlock key={i} skeletonClassName="h-10 w-28 rounded-full" />
        ))}
      </div>
      <SkeletonBlock skeletonClassName="h-[520px] w-full rounded-3xl" />
    </SkeletonScope>
  );
}

/** Reactive layout skeleton matching StaffReportsPage (filter pills, KPI strip, charts & breakdown) */
export function StaffReportsSkeleton() {
  return (
    <SkeletonScope loading label="Loading reports" className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SkeletonBlock skeletonClassName="h-10 w-80 max-w-full rounded-full" />
        <SkeletonBlock skeletonClassName="h-10 w-36 rounded-full" />
      </div>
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
        <SkeletonBlock skeletonClassName="h-10 w-48 rounded-full" />
      </div>
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2, 3, 4].map((i) => (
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
