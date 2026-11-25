import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router';
import {
  AuthPageSkeleton,
  StaffAvailabilitySkeleton,
  StaffDashboardSkeleton,
  StaffInventorySkeleton,
  StaffMenuSkeleton,
  StaffOrdersSkeleton,
  StaffSettingsSkeleton,
  StaffUsersSkeleton
} from '../../design-system/PageSkeletons.js';
import { StaffShell } from '../../layouts/StaffShell.js';
import { StaffAuthProvider } from './StaffAuthContext.js';
import { StaffBranchProvider } from './StaffBranchContext.js';

const LazyStaffLoginPage = lazy(async () => {
  const mod = await import('./StaffLoginPage.js');
  return { default: mod.StaffLoginPage };
});

const LazyStaffDashboardPage = lazy(async () => {
  const mod = await import('./StaffDashboardPage.js');
  return { default: mod.StaffDashboardPage };
});

const LazyStaffOrdersPage = lazy(async () => {
  const mod = await import('./StaffOrdersPage.js');
  return { default: mod.StaffOrdersPage };
});

const LazyStaffKdsPage = lazy(async () => {
  const mod = await import('./StaffKdsPage.js');
  return { default: mod.StaffKdsPage };
});

const LazyStaffPosPage = lazy(async () => {
  const mod = await import('./StaffPosPage.js');
  return { default: mod.StaffPosPage };
});

const LazyStaffAvailabilityPage = lazy(async () => {
  const mod = await import('./StaffAvailabilityPage.js');
  return { default: mod.StaffAvailabilityPage };
});

const LazyStaffInventoryPage = lazy(async () => {
  const mod = await import('./StaffInventoryPage.js');
  return { default: mod.StaffInventoryPage };
});

const LazyStaffMenuPage = lazy(async () => {
  const mod = await import('./StaffMenuPage.js');
  return { default: mod.StaffMenuPage };
});

const LazyStaffUsersPage = lazy(async () => {
  const mod = await import('./StaffUsersPage.js');
  return { default: mod.StaffUsersPage };
});

const LazyStaffRolesPage = lazy(async () => {
  const mod = await import('./StaffRolesPage.js');
  return { default: mod.StaffRolesPage };
});

const LazyStaffSettingsPage = lazy(async () => {
  const mod = await import('./StaffSettingsPage.js');
  return { default: mod.StaffSettingsPage };
});

const LazyStaffLoyaltyPage = lazy(async () => {
  const mod = await import('./StaffLoyaltyPage.js');
  return { default: mod.StaffLoyaltyPage };
});

const LazyStaffOperationsPage = lazy(async () => {
  const mod = await import('./StaffOperationsPage.js');
  return { default: mod.StaffOperationsPage };
});

const LazyStaffReportsPage = lazy(async () => {
  const mod = await import('./StaffReportsPage.js');
  return { default: mod.StaffReportsPage };
});

const LazyStaffDeliveryDispatchPage = lazy(async () => {
  const mod = await import('./StaffDeliveryDispatchPage.js');
  return { default: mod.StaffDeliveryDispatchPage };
});

const LazyStaffDriverWorkspacePage = lazy(async () => {
  const mod = await import('./StaffDriverWorkspacePage.js');
  return { default: mod.StaffDriverWorkspacePage };
});

const LazyBranchKioskPage = lazy(async () => {
  const mod = await import('./BranchKioskPage.js');
  return { default: mod.BranchKioskPage };
});

function withStaffLazy(node: ReactNode, fallback: ReactNode) {
  return <Suspense fallback={fallback}>{node}</Suspense>;
}

export function StaffPortalRoutes() {
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  if (merchantSlug && merchantSlug.toLowerCase() !== 'kampot-coffee') {
    return <Navigate to="/staff/dashboard" replace />;
  }

  return (
    <Routes>
      {/* Dedicated paired-tablet punch-only screen: isolated from StaffAuthProvider & StaffShell */}
      <Route
        path="kiosk"
        element={withStaffLazy(<LazyBranchKioskPage />, <StaffInventorySkeleton />)}
      />
      <Route
        path="*"
        element={
          <StaffAuthProvider>
            <Routes>
              <Route path="login" element={withStaffLazy(<LazyStaffLoginPage />, <AuthPageSkeleton />)} />
              <Route
                element={
                  <StaffBranchProvider>
                    <StaffShell />
                  </StaffBranchProvider>
                }
              >
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={withStaffLazy(<LazyStaffDashboardPage />, <StaffDashboardSkeleton />)} />
                <Route path="orders" element={withStaffLazy(<LazyStaffOrdersPage />, <StaffOrdersSkeleton />)} />
                <Route path="kds" element={withStaffLazy(<LazyStaffKdsPage />, <StaffOrdersSkeleton />)} />
                <Route path="pos" element={withStaffLazy(<LazyStaffPosPage />, <StaffOrdersSkeleton />)} />
                <Route path="availability" element={withStaffLazy(<LazyStaffAvailabilityPage />, <StaffAvailabilitySkeleton />)} />
                <Route path="inventory" element={withStaffLazy(<LazyStaffInventoryPage />, <StaffInventorySkeleton />)} />
                <Route path="loyalty" element={withStaffLazy(<LazyStaffLoyaltyPage />, <StaffSettingsSkeleton />)} />
                <Route path="operations" element={withStaffLazy(<LazyStaffOperationsPage />, <StaffInventorySkeleton />)} />
                <Route path="delivery" element={withStaffLazy(<LazyStaffDeliveryDispatchPage />, <StaffDashboardSkeleton />)} />
                <Route path="driver" element={withStaffLazy(<LazyStaffDriverWorkspacePage />, <StaffOrdersSkeleton />)} />
                <Route path="reports" element={withStaffLazy(<LazyStaffReportsPage />, <StaffDashboardSkeleton />)} />
                <Route path="menu" element={withStaffLazy(<LazyStaffMenuPage />, <StaffMenuSkeleton />)} />
                <Route path="users" element={withStaffLazy(<LazyStaffUsersPage />, <StaffUsersSkeleton />)} />
                <Route path="roles" element={withStaffLazy(<LazyStaffRolesPage />, <StaffUsersSkeleton />)} />
                <Route path="settings" element={withStaffLazy(<LazyStaffSettingsPage />, <StaffSettingsSkeleton />)} />
              </Route>
            </Routes>
          </StaffAuthProvider>
        }
      />
    </Routes>
  );
}
