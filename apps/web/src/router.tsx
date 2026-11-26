import { lazy, Suspense, useLayoutEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import {
  AuthCenteredCardSkeleton,
  AuthPageSkeleton,
  CartPageSkeleton,
  CheckoutPageSkeleton,
  ComboDetailSkeleton,
  DrinkDetailSkeleton,
  LegalPageSkeleton,
  LoyaltyPageSkeleton,
  OrderDetailSkeleton,
  OrdersPageSkeleton,
  StaffShellSkeleton,
  StorefrontCmsSkeleton,
  StoreMapSkeleton
} from './design-system/PageSkeletons.js';
import { MenuPage } from './features/menu/MenuPage.js';
import { CustomerShell } from './layouts/CustomerShell.js';

const LazyDrinkDetailPage = lazy(async () => {
  const mod = await import('./features/menu/DrinkDetailPage.js');
  return { default: mod.DrinkDetailPage };
});

const LazyComboDetailPage = lazy(async () => {
  const mod = await import('./features/menu/ComboDetailPage.js');
  return { default: mod.ComboDetailPage };
});

const LazyCartPage = lazy(async () => {
  const mod = await import('./features/cart/CartPage.js');
  return { default: mod.CartPage };
});

const LazyCheckoutPage = lazy(async () => {
  const mod = await import('./features/checkout/CheckoutPage.js');
  return { default: mod.CheckoutPage };
});

const LazyOrdersPage = lazy(async () => {
  const mod = await import('./features/orders/OrdersPage.js');
  return { default: mod.OrdersPage };
});

const LazyOrderDetailPage = lazy(async () => {
  const mod = await import('./features/orders/OrderDetailPage.js');
  return { default: mod.OrderDetailPage };
});

const LazyStoreMapPage = lazy(async () => {
  const mod = await import('./features/map/StoreMapPage.js');
  return { default: mod.StoreMapPage };
});

const LazyAuthPage = lazy(async () => {
  const mod = await import('./features/auth/AuthPage.js');
  return { default: mod.AuthPage };
});

const LazyForgotPasswordPage = lazy(async () => {
  const mod = await import('./features/auth/ForgotPasswordPage.js');
  return { default: mod.ForgotPasswordPage };
});

const LazyResetPasswordPage = lazy(async () => {
  const mod = await import('./features/auth/ResetPasswordPage.js');
  return { default: mod.ResetPasswordPage };
});

const LazyLegalPage = lazy(async () => {
  const mod = await import('./features/legal/LegalPage.js');
  return { default: mod.LegalPage };
});

const LazyStorefrontCmsPage = lazy(async () => {
  const mod = await import('./features/menu/StorefrontCmsPage.js');
  return { default: mod.StorefrontCmsPage };
});

const LazyStaffPortal = lazy(async () => {
  const mod = await import('./features/staff/StaffPortalRoutes.js');
  return { default: mod.StaffPortalRoutes };
});

function ScrollToTop() {
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [pathname]);

  return null;
}

function withLazy(node: ReactNode, fallback: ReactNode) {
  return <Suspense fallback={fallback}>{node}</Suspense>;
}

const LazyLoyaltyPage = lazy(async () => {
  const mod = await import('./features/loyalty/LoyaltyPage.js');
  return { default: mod.LoyaltyPage };
});

function renderCustomerOutletRoutes() {
  return (
    <>
      <Route index element={<MenuPage />} />
      <Route path="discover" element={<Navigate to="/" replace />} />
      <Route path="drink/:slug" element={withLazy(<LazyDrinkDetailPage />, <DrinkDetailSkeleton />)} />
      <Route path="combo/:slug" element={withLazy(<LazyComboDetailPage />, <ComboDetailSkeleton />)} />
      <Route path="combos/:slug" element={withLazy(<LazyComboDetailPage />, <ComboDetailSkeleton />)} />
      <Route path="cart" element={withLazy(<LazyCartPage />, <CartPageSkeleton />)} />
      <Route path="checkout" element={withLazy(<LazyCheckoutPage />, <CheckoutPageSkeleton />)} />
      <Route path="orders" element={withLazy(<LazyOrdersPage />, <OrdersPageSkeleton />)} />
      <Route path="orders/:orderId" element={withLazy(<LazyOrderDetailPage />, <OrderDetailSkeleton />)} />
      <Route path="favorites" element={<Navigate to="../auth?tab=favorites" replace />} />
      <Route path="rewards" element={withLazy(<LazyLoyaltyPage />, <LoyaltyPageSkeleton />)} />
      <Route path="map" element={withLazy(<LazyStoreMapPage />, <StoreMapSkeleton />)} />
      <Route path="auth" element={withLazy(<LazyAuthPage />, <AuthPageSkeleton />)} />
      <Route
        path="auth/forgot-password"
        element={withLazy(<LazyForgotPasswordPage />, <AuthCenteredCardSkeleton label="Loading forgot password" />)}
      />
      <Route
        path="auth/reset-password"
        element={withLazy(<LazyResetPasswordPage />, <AuthCenteredCardSkeleton label="Loading password reset" />)}
      />
      <Route path="pages/:slug" element={withLazy(<LazyStorefrontCmsPage />, <StorefrontCmsSkeleton />)} />
      <Route path="legal" element={<Navigate to="../legal/terms" replace />} />
      <Route path="legal/terms" element={withLazy(<LazyLegalPage kind="terms" />, <LegalPageSkeleton />)} />
      <Route path="legal/privacy" element={withLazy(<LazyLegalPage kind="privacy" />, <LegalPageSkeleton />)} />
      <Route path="legal/compliance" element={withLazy(<LazyLegalPage kind="compliance" />, <LegalPageSkeleton />)} />
    </>
  );
}

export function AppRoutes() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route element={<CustomerShell />}>{renderCustomerOutletRoutes()}</Route>
        <Route path="/m/:merchantSlug" element={<CustomerShell />}>
          {renderCustomerOutletRoutes()}
        </Route>

        <Route
          path="/staff/*"
          element={
            <Suspense fallback={<StaffShellSkeleton />}>
              <LazyStaffPortal />
            </Suspense>
          }
        />
        <Route
          path="/m/:merchantSlug/staff/*"
          element={
            <Suspense fallback={<StaffShellSkeleton />}>
              <LazyStaffPortal />
            </Suspense>
          }
        />
        <Route path="/kiosk" element={<Navigate to="/staff/kiosk" replace />} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
