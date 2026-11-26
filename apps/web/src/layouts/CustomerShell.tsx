import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Home, MapPin, ReceiptText, ShoppingBag, User } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useParams } from 'react-router';
import { BrandMark } from '../design-system/BrandMark.js';
import { Button } from '../design-system/Button.js';
import { ErrorBanner } from '../design-system/Feedback.js';
import { UserAvatar } from '../design-system/MediaPlaceholders.js';
import { StoreOpenBadge } from '../design-system/StatusBadge.js';
import { useCustomerAuth } from '../features/auth/CustomerAuthContext.js';
import { useOptionalPickupLocation } from '../features/map/PickupLocationContext.js';
import { api, setExplicitMerchantSlug } from '../lib/apiClient.js';
import { useI18n } from '../lib/i18n.js';
import { buildMerchantPath } from '../lib/tenantPath.js';
import { useCustomerOrderStream } from '../lib/useOrderEvents.js';
import { usePlatform } from '../platform/context.js';

type MobileTabKey = 'home' | 'orders' | 'cart' | 'account';

function getActiveMobileTab(pathname: string): MobileTabKey | null {
  const normalized = pathname.replace(/^\/m\/[a-z0-9-]+/i, '') || '/';
  if (normalized === '/' || normalized.startsWith('/drink/')) return 'home';
  if (normalized === '/orders' || normalized.startsWith('/orders/')) return 'orders';
  if (normalized === '/cart' || normalized.startsWith('/checkout')) return 'cart';
  if (normalized === '/auth') return 'account';
  return null;
}

export function CustomerShell() {
  const { isTelegram } = usePlatform();
  const { customer, authError, refreshCustomer } = useCustomerAuth();
  const { locale, toggleLocale, t } = useI18n();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const isForeignMerchant = Boolean(merchantSlug && merchantSlug.toLowerCase() !== 'kampot-coffee');
  const queryClient = useQueryClient();
  const location = useLocation();
  const normalizedPath = location.pathname.replace(/^\/m\/[a-z0-9-]+/i, '') || '/';
  const isMapRoute = normalizedPath === '/map';
  const isOrderDetailRoute = /^\/orders\/[^/]+$/.test(normalizedPath);
  const isFullBleedRoute = isMapRoute || isOrderDetailRoute;
  const activeMobileTab = getActiveMobileTab(location.pathname);

  const prevMerchantSlugRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (isForeignMerchant) return;
    setExplicitMerchantSlug(merchantSlug);
    if (prevMerchantSlugRef.current !== undefined && prevMerchantSlugRef.current !== merchantSlug) {
      void queryClient.invalidateQueries({ queryKey: ['store'] });
      void queryClient.invalidateQueries({ queryKey: ['menu'] });
      void queryClient.invalidateQueries({ queryKey: ['cart'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
    }
    prevMerchantSlugRef.current = merchantSlug;
  }, [merchantSlug, isForeignMerchant, queryClient]);

  const toTenant = (p: string) => buildMerchantPath(p, merchantSlug);

  useCustomerOrderStream(Boolean(customer) && !isForeignMerchant);

  const dockRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<MobileTabKey, HTMLAnchorElement | null>>({
    home: null,
    orders: null,
    cart: null,
    account: null
  });
  const [pillRect, setPillRect] = useState<{ left: number; width: number } | null>(null);
  const [hasAnimatedOnce, setHasAnimatedOnce] = useState(false);

  const measureActivePill = useCallback(() => {
    const dockEl = dockRef.current;
    if (!dockEl || !activeMobileTab) {
      setPillRect(null);
      return;
    }
    const targetEl = tabRefs.current[activeMobileTab];
    if (!targetEl) {
      setPillRect(null);
      return;
    }
    const nextLeft = targetEl.offsetLeft;
    const nextWidth = targetEl.offsetWidth;
    setPillRect((prev) =>
      prev && prev.left === nextLeft && prev.width === nextWidth
        ? prev
        : { left: nextLeft, width: nextWidth }
    );
  }, [activeMobileTab]);

  useLayoutEffect(() => {
    measureActivePill();
    if (!hasAnimatedOnce && activeMobileTab) {
      const raf = window.requestAnimationFrame(() => setHasAnimatedOnce(true));
      return () => window.cancelAnimationFrame(raf);
    }
  }, [activeMobileTab, hasAnimatedOnce, measureActivePill]);

  useLayoutEffect(() => {
    const dockEl = dockRef.current;
    if (!dockEl || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measureActivePill());
    observer.observe(dockEl);
    return () => observer.disconnect();
  }, [measureActivePill]);

  const activeKey = merchantSlug ?? 'kampot-coffee';
  const branchId = useOptionalPickupLocation()?.selectedLocation?.id;
  const storeQuery = useQuery({
    queryKey: ['store', activeKey, locale],
    queryFn: () => api.store.get(),
    select: (data) => data.store,
    enabled: !isForeignMerchant,
    staleTime: 30_000
  });

  const cartQuery = useQuery({
    queryKey: ['cart', activeKey, branchId ?? null],
    queryFn: async () => (await api.cart.get(branchId ? { branchId } : undefined)).cart,
    enabled: Boolean(customer) && !isForeignMerchant
  });

  if (isForeignMerchant) {
    return <Navigate to="/" replace />;
  }

  const store = storeQuery.data;
  const cartCount = cartQuery.data?.totalItemsCount ?? 0;

  return (
    <div
      className="flex min-h-dvh max-w-full flex-col overflow-x-clip"
      style={{
        paddingLeft: 'var(--safe-left)',
        paddingRight: 'var(--safe-right)'
      }}
    >
      {/* Top Bar */}
      <header
        className="chrome-bar-top sticky top-0 z-30 border-b"
        style={{
          borderColor: 'var(--border-subtle)',
          paddingTop: 'var(--safe-top)'
        }}
      >
        <div className="mx-auto flex h-14 max-w-6xl min-w-0 items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <Link to={toTenant('/')} className="min-w-0 shrink-0 rounded-xl focus-visible:outline-2">
            <BrandMark storeName={store?.storeName ?? 'Kampot Coffee'} compact />
          </Link>

          {/* Desktop Navigation (>=768px) */}
          <nav aria-label="Main navigation" className="hidden items-center gap-1 md:flex">
            <DesktopNavLink to={toTenant('/')} end>
              {t('nav.menu')}
            </DesktopNavLink>
            <DesktopNavLink to={toTenant('/orders')}>{t('nav.orders')}</DesktopNavLink>
            <DesktopNavLink to={toTenant('/map')}>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-4 w-4" aria-hidden="true" />
                <span>{t('nav.map')}</span>
              </span>
            </DesktopNavLink>
            <DesktopNavLink to={toTenant('/cart')}>
              <span className="inline-flex items-center gap-1.5">
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                <span>{t('nav.cart')}</span>
                {cartCount > 0 ? (
                  <span
                    key={cartCount}
                    className="animate-pop tabular-nums rounded-full px-2 py-0.5 text-[0.75rem] font-bold"
                    style={{
                      backgroundColor: 'var(--accent-primary)',
                      color: 'var(--on-accent)'
                    }}
                  >
                    {cartCount}
                  </span>
                ) : null}
              </span>
            </DesktopNavLink>
            {!isTelegram ? (
              <DesktopNavLink to={toTenant('/auth')}>
                {customer ? (
                  <span className="inline-flex items-center gap-2">
                    <UserAvatar
                      name={customer.displayName}
                      src={customer.image}
                      fallbackSrc={
                        customer.platform === 'web' && customer.image?.startsWith('https://')
                          ? '/api/auth/profile/avatar'
                          : undefined
                      }
                      size="sm"
                      className="!h-6 !w-6 !text-[0.6875rem]"
                    />
                    <span>{customer.displayName.split(' ')[0]}</span>
                  </span>
                ) : (
                  t('auth.sign_in')
                )}
              </DesktopNavLink>
            ) : null}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleLocale}
              aria-label="Switch language"
              className="rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold transition-colors"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-primary)'
              }}
            >
              {locale === 'en' ? 'KH · ខ្មែរ' : 'EN'}
            </button>
            {store ? <StoreOpenBadge isOpen={store.isOpen} /> : null}
          </div>
        </div>
      </header>

      {/* Main Content — edge-to-edge on /map & /orders/:orderId, padded container elsewhere */}
      <main
        className={
          isFullBleedRoute
            ? 'relative w-full min-w-0 max-w-full flex-1 overflow-hidden'
            : 'mx-auto w-full min-w-0 max-w-6xl flex-1 overflow-x-clip px-4 pb-[calc(7.5rem+var(--safe-bottom))] pt-5 sm:px-6 md:pb-14'
        }
      >
        {authError ? (
          <div
            className={
              isFullBleedRoute
                ? 'pointer-events-none absolute inset-x-4 top-3 z-30 [&>*]:pointer-events-auto'
                : 'mb-5'
            }
          >
            <ErrorBanner
              title="Telegram verification failed"
              message={authError}
              action={
                <Button size="sm" variant="secondary" onClick={() => void refreshCustomer()}>
                  Retry Verification
                </Button>
              }
            />
          </div>
        ) : null}
        {isFullBleedRoute ? (
          <Outlet />
        ) : (
          <div key={location.pathname} className="animate-page-enter">
            <Outlet />
          </div>
        )}
      </main>

      {/* Mobile & Telegram Concentric Floating Dock with Pop-Out Map Button (<768px, hidden on order detail) */}
      {!isOrderDetailRoute ? (
      <nav
        aria-label="Mobile navigation"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pt-5 md:hidden"
        style={{
          paddingBottom: 'calc(0.625rem + var(--safe-bottom))'
        }}
      >
        <div
          ref={dockRef}
          className="chrome-bar-bottom pointer-events-auto relative mx-auto grid h-14 w-full max-w-[344px] grid-cols-[1fr_1fr_72px_1fr_1fr] items-center gap-1 rounded-full border p-1.5"
          style={{
            borderColor: 'var(--border-subtle)',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.18), 0 1px 2px rgba(0, 0, 0, 0.08)'
          }}
        >
          {/* Concentric Sliding Active Indicator */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-1.5 bottom-1.5 left-0 rounded-full motion-reduce:transition-none ${
              hasAnimatedOnce
                ? 'transition-[transform,width,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]'
                : 'transition-opacity duration-200'
            }`}
            style={{
              width: pillRect ? `${pillRect.width}px` : 0,
              transform: pillRect
                ? `translate3d(${pillRect.left}px, 0, 0) scale(1)`
                : 'translate3d(0, 0, 0) scale(0.88)',
              opacity: pillRect ? 1 : 0,
              backgroundColor: 'var(--accent-tint)'
            }}
          />

          <MobileTabLink
            to={toTenant('/')}
            end
            icon={Home}
            label={t('nav.menu')}
            active={activeMobileTab === 'home'}
            linkRef={(el) => {
              tabRefs.current.home = el;
            }}
          />
          <MobileTabLink
            to={toTenant('/orders')}
            icon={ReceiptText}
            label={t('nav.orders')}
            active={activeMobileTab === 'orders'}
            linkRef={(el) => {
              tabRefs.current.orders = el;
            }}
          />

          {/* Pop-Out Circular Center Map Button (absolutely positioned so it never shifts sibling tabs) */}
          <div className="relative flex h-11 items-center justify-center">
            <NavLink
              to={toTenant('/map')}
              aria-label="View Store Map"
              title="Store Map"
              className="absolute -top-4 flex h-[54px] w-[54px] items-center justify-center rounded-full border-2 transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-95 motion-reduce:transition-none"
              style={({ isActive }) => ({
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--on-accent)',
                borderColor: 'var(--bg-surface)',
                transform: isActive ? 'scale(1.06)' : 'scale(1)',
                boxShadow: isActive
                  ? '0 0 0 2px var(--accent-primary), 0 4px 12px rgba(0, 0, 0, 0.14)'
                  : '0 4px 12px rgba(0, 0, 0, 0.14)'
              })}
            >
              <MapPin className="h-6 w-6" strokeWidth={2.25} aria-hidden="true" />
              <span className="sr-only">{t('nav.map')}</span>
            </NavLink>
          </div>

          <MobileTabLink
            to={toTenant('/cart')}
            icon={ShoppingBag}
            label={t('nav.cart')}
            active={activeMobileTab === 'cart'}
            badge={cartCount > 0 ? cartCount : undefined}
            linkRef={(el) => {
              tabRefs.current.cart = el;
            }}
          />
          <MobileTabLink
            to={toTenant('/auth')}
            icon={User}
            avatarName={customer?.displayName}
            avatarSrc={customer?.image}
            avatarFallbackSrc={
              customer?.platform === 'web' && customer.image?.startsWith('https://')
                ? '/api/auth/profile/avatar'
                : undefined
            }
            label={isTelegram || customer ? t('nav.account') : t('auth.sign_in')}
            active={activeMobileTab === 'account'}
            linkRef={(el) => {
              tabRefs.current.account = el;
            }}
          />
        </div>
      </nav>
      ) : null}
    </div>
  );
}

function DesktopNavLink({
  to,
  end,
  children
}: {
  to: string;
  end?: boolean;
  children: React.ReactNode;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className="inline-flex min-h-[38px] items-center rounded-full px-4 py-1.5 text-[0.875rem] font-semibold transition-colors"
      style={({ isActive }) => ({
        backgroundColor: isActive ? 'var(--accent-tint)' : 'transparent',
        color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)'
      })}
    >
      {children}
    </NavLink>
  );
}

function MobileTabLink({
  to,
  end,
  icon: Icon,
  avatarName,
  avatarSrc,
  avatarFallbackSrc,
  label,
  active,
  badge,
  linkRef
}: {
  to: string;
  end?: boolean;
  icon: typeof Home;
  avatarName?: string;
  avatarSrc?: string | null;
  avatarFallbackSrc?: string;
  label: string;
  active: boolean;
  badge?: number;
  linkRef: (el: HTMLAnchorElement | null) => void;
}) {
  return (
    <NavLink
      ref={linkRef}
      to={to}
      end={end}
      aria-label={label}
      title={label}
      className="relative z-10 flex h-11 w-full items-center justify-center rounded-full transition-colors duration-200 active:scale-95"
      style={{
        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)'
      }}
    >
      <span
        className="relative flex items-center justify-center transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
        style={{ transform: active ? 'scale(1.08)' : 'scale(1)' }}
      >
        {avatarSrc ? (
          <UserAvatar
            name={avatarName || label}
            src={avatarSrc}
            fallbackSrc={avatarFallbackSrc}
            size="sm"
            className={`!h-6 !w-6 !text-[0.6875rem] ${active ? 'ring-2 ring-[var(--accent-primary)]' : ''}`}
          />
        ) : (
          <Icon className="h-5 w-5" strokeWidth={active ? 2.25 : 1.85} aria-hidden="true" />
        )}
        {badge !== undefined ? (
          <span
            key={badge}
            className="animate-pop tabular-nums absolute -right-2.5 -top-2 min-w-[17px] rounded-full px-1 text-center text-[0.625rem] font-bold leading-[17px]"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--on-accent)'
            }}
          >
            {badge}
          </span>
        ) : null}
      </span>
      <span className="sr-only">{label}</span>
    </NavLink>
  );
}
