import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { AuthPage } from './features/auth/AuthPage.js';
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage.js';
import { ResetPasswordPage } from './features/auth/ResetPasswordPage.js';
import { CartPage } from './features/cart/CartPage.js';
import { LegalPage } from './features/legal/LegalPage.js';
import { StoreMapPage } from './features/map/StoreMapPage.js';
import { DrinkDetailPage } from './features/menu/DrinkDetailPage.js';
import { MenuPage } from './features/menu/MenuPage.js';
import { OrderDetailPage } from './features/orders/OrderDetailPage.js';
import { OrdersPage } from './features/orders/OrdersPage.js';
import { CustomerShell } from './layouts/CustomerShell.js';

const LazyCheckoutPage = lazy(async () => {
  const mod = await import('./features/checkout/CheckoutPage.js');
  return { default: mod.CheckoutPage };
});

const LazyStaffPortal = lazy(async () => {
  const mod = await import('./features/staff/StaffPortalRoutes.js');
  return { default: mod.StaffPortalRoutes };
});

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<CustomerShell />}>
        <Route index element={<MenuPage />} />
        <Route path="drink/:slug" element={<DrinkDetailPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route
          path="checkout"
          element={
            <Suspense
              fallback={
                <div
                  className="mx-auto h-64 max-w-2xl animate-pulse rounded-2xl"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                />
              }
            >
              <LazyCheckoutPage />
            </Suspense>
          }
        />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="orders/:orderId" element={<OrderDetailPage />} />
        <Route path="map" element={<StoreMapPage />} />
        <Route path="auth" element={<AuthPage />} />
        <Route path="auth/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="auth/reset-password" element={<ResetPasswordPage />} />
        <Route path="legal" element={<Navigate to="/legal/terms" replace />} />
        <Route path="legal/terms" element={<LegalPage kind="terms" />} />
        <Route path="legal/privacy" element={<LegalPage kind="privacy" />} />
        <Route path="legal/compliance" element={<LegalPage kind="compliance" />} />
      </Route>

      <Route
        path="/staff/*"
        element={
          <Suspense
            fallback={
              <div className="flex min-h-dvh items-center justify-center p-6 text-[0.9375rem]">
                Loading Staff Portal…
              </div>
            }
          >
            <LazyStaffPortal />
          </Suspense>
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
