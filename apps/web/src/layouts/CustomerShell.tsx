import { useQuery } from '@tanstack/react-query';
import { Coffee, ReceiptText, ShoppingBag, User } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { BrandMark } from '../design-system/BrandMark.js';
import { ErrorBanner } from '../design-system/Feedback.js';
import { Button } from '../design-system/Button.js';
import { StoreOpenBadge } from '../design-system/StatusBadge.js';
import { useCustomerAuth } from '../features/auth/CustomerAuthContext.js';
import { api } from '../lib/apiClient.js';
import { usePlatform } from '../platform/context.js';

export function CustomerShell() {
  const { isTelegram } = usePlatform();
  const { customer, authError, refreshCustomer } = useCustomerAuth();

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: async () => (await api.store.get()).store,
    staleTime: 30_000
  });

  const cartQuery = useQuery({
    queryKey: ['cart'],
    queryFn: async () => (await api.cart.get()).cart,
    enabled: Boolean(customer)
  });

  const store = storeQuery.data;
  const cartCount = cartQuery.data?.totalItemsCount ?? 0;

  return (
    <div
      className="flex min-h-dvh flex-col"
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
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="shrink-0 rounded-lg focus-visible:outline-2">
            <BrandMark storeName={store?.storeName ?? 'Coffee'} compact />
          </Link>

          {/* Desktop Navigation (>=768px) */}
          <nav aria-label="Main navigation" className="hidden items-center gap-2 md:flex">
            <DesktopNavLink to="/" end>
              Menu
            </DesktopNavLink>
            <DesktopNavLink to="/orders">Orders</DesktopNavLink>
            <DesktopNavLink to="/cart">
              <span className="inline-flex items-center gap-1.5">
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                <span>Cart</span>
                {cartCount > 0 ? (
                  <span
                    className="tabular-nums rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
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
              <DesktopNavLink to="/auth">
                {customer ? customer.displayName.split(' ')[0] : 'Sign In'}
              </DesktopNavLink>
            ) : null}
          </nav>

          <div className="flex items-center gap-2">
            {store ? <StoreOpenBadge isOpen={store.isOpen} /> : null}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-5 sm:px-6 md:pb-12">
        {authError ? (
          <div className="mb-5">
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
        <Outlet />
      </main>

      {/* Desktop Footer (Standalone Web only — never in Telegram Mini App) */}
      {!isTelegram ? (
        <footer
          className="hidden border-t py-6 md:block"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 text-[0.8125rem]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <div>
              {store ? `${store.storeName} · ${store.pickupAddress} · ${store.operatingHoursText}` : 'Coffee'}
            </div>
            <Link
              to="/staff/orders"
              className="font-medium underline-offset-4 hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              Staff Portal
            </Link>
          </div>
        </footer>
      ) : null}

      {/* Mobile & Telegram Compact Bottom Tab Bar (<768px only) */}
      <nav
        aria-label="Mobile navigation"
        className="chrome-bar-bottom fixed inset-x-0 bottom-0 z-30 border-t md:hidden"
        style={{
          borderColor: 'var(--border-subtle)',
          paddingBottom: 'var(--safe-bottom)'
        }}
      >
        <div className={`grid ${isTelegram ? 'grid-cols-3' : 'grid-cols-4'} h-14`}>
          <MobileTabLink to="/" end icon={Coffee} label="Menu" />
          <MobileTabLink
            to="/cart"
            icon={ShoppingBag}
            label="Cart"
            badge={cartCount > 0 ? cartCount : undefined}
          />
          <MobileTabLink to="/orders" icon={ReceiptText} label="Orders" />
          {!isTelegram ? (
            <MobileTabLink
              to="/auth"
              icon={User}
              label={customer ? 'Account' : 'Sign In'}
            />
          ) : null}
        </div>
      </nav>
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
      className="inline-flex min-h-[38px] items-center rounded-xl px-3.5 py-1.5 text-[0.9375rem] font-medium transition-colors"
      style={({ isActive }) => ({
        backgroundColor: isActive ? 'var(--bg-subtle)' : 'transparent',
        color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)'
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
  label,
  badge
}: {
  to: string;
  end?: boolean;
  icon: typeof Coffee;
  label: string;
  badge?: number;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      className="relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[0.75rem] font-medium"
      style={({ isActive }) => ({
        color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)'
      })}
    >
      {({ isActive }) => (
        <>
          <span className="relative">
            <Icon className="h-5 w-5" strokeWidth={isActive ? 2.2 : 1.75} aria-hidden="true" />
            {badge !== undefined ? (
              <span
                className="tabular-nums absolute -right-3 -top-1.5 min-w-[18px] rounded-full px-1 text-center text-[0.6875rem] font-semibold leading-[18px]"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent)'
                }}
              >
                {badge}
              </span>
            ) : null}
          </span>
          <span>{label}</span>
        </>
      )}
    </NavLink>
  );
}
