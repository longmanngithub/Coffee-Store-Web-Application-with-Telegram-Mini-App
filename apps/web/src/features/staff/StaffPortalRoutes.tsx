import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useParams } from 'react-router';
import type { Domain1Permission } from '@coffee/shared';
import { EmptyState } from '../../design-system/Feedback.js';
import {
  BranchKioskSkeleton,
  StaffAuditLogsSkeleton,
  StaffAvailabilitySkeleton,
  StaffDashboardSkeleton,
  StaffDeliverySkeleton,
  StaffDriverOnboardSkeleton,
  StaffDriverWorkspaceSkeleton,
  StaffIntegrationsSkeleton,
  StaffInventorySkeleton,
  StaffKdsSkeleton,
  StaffLoginSkeleton,
  StaffLoyaltySkeleton,
  StaffMenuSkeleton,
  StaffOperationsSkeleton,
  StaffOrdersSkeleton,
  StaffPosSkeleton,
  StaffReportsSkeleton,
  StaffRolesSkeleton,
  StaffSettingsSkeleton,
  StaffTeamSkeleton,
  StaffUsersSkeleton
} from '../../design-system/PageSkeletons.js';
import { StaffShell } from '../../layouts/StaffShell.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { StaffAuthProvider, useStaffAuth } from './StaffAuthContext.js';
import { StaffBranchProvider } from './StaffBranchContext.js';
import { hasAnyStaffPermission } from './reportingUiHelpers.js';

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

const LazyStaffTeamPage = lazy(async () => {
  const mod = await import('./StaffTeamPage.js');
  return { default: mod.StaffTeamPage };
});

const LazyStaffRolesPage = lazy(async () => {
  const mod = await import('./StaffRolesPage.js');
  return { default: mod.StaffRolesPage };
});

const LazyStaffSettingsPage = lazy(async () => {
  const mod = await import('./StaffSettingsPage.js');
  return { default: mod.StaffSettingsPage };
});

const LazyStaffIntegrationsPage = lazy(async () => {
  const mod = await import('./StaffIntegrationsPage.js');
  return { default: mod.StaffIntegrationsPage };
});

const LazyStaffAuditLogsPage = lazy(async () => {
  const mod = await import('./StaffAuditLogsPage.js');
  return { default: mod.StaffAuditLogsPage };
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

const LazyStaffDriverOnboardPage = lazy(async () => {
  const mod = await import('./StaffDriverOnboardPage.js');
  return { default: mod.StaffDriverOnboardPage };
});

const LazyBranchKioskPage = lazy(async () => {
  const mod = await import('./BranchKioskPage.js');
  return { default: mod.BranchKioskPage };
});

function withStaffLazy(node: ReactNode, fallback: ReactNode) {
  return <Suspense fallback={fallback}>{node}</Suspense>;
}

function RequireStaffPermission({
  permissions,
  children
}: {
  permissions: readonly Domain1Permission[];
  children: ReactNode;
}) {
  const { staff } = useStaffAuth();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  if (!hasAnyStaffPermission(staff, permissions)) {
    return (
      <EmptyState
        title="Access Restricted"
        message="Your current role does not have permission to open this workspace section."
        action={
          <Link
            to={buildMerchantPath('/staff/dashboard', merchantSlug)}
            className="inline-flex min-h-[38px] items-center rounded-full px-4 text-[0.875rem] font-semibold"
            style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent)' }}
          >
            Back to Dashboard
          </Link>
        }
      />
    );
  }
  return <>{children}</>;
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
        element={withStaffLazy(<LazyBranchKioskPage />, <BranchKioskSkeleton />)}
      />
      <Route
        path="*"
        element={
          <StaffAuthProvider>
            <Routes>
              <Route path="login" element={withStaffLazy(<LazyStaffLoginPage />, <StaffLoginSkeleton />)} />
              <Route path="driver-onboard" element={withStaffLazy(<LazyStaffDriverOnboardPage />, <StaffDriverOnboardSkeleton />)} />
              <Route
                element={
                  <StaffBranchProvider>
                    <StaffShell />
                  </StaffBranchProvider>
                }
              >
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={withStaffLazy(<LazyStaffDashboardPage />, <StaffDashboardSkeleton />)} />
                <Route
                  path="orders"
                  element={
                    <RequireStaffPermission permissions={['orders.read', 'orders.fulfill']}>
                      {withStaffLazy(<LazyStaffOrdersPage />, <StaffOrdersSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="kds"
                  element={
                    <RequireStaffPermission permissions={['orders.read', 'orders.fulfill']}>
                      {withStaffLazy(<LazyStaffKdsPage />, <StaffKdsSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="pos"
                  element={
                    <RequireStaffPermission permissions={['orders.read', 'orders.fulfill']}>
                      {withStaffLazy(<LazyStaffPosPage />, <StaffPosSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="availability"
                  element={
                    <RequireStaffPermission
                      permissions={['catalog.availability.toggle', 'catalog.read', 'orders.fulfill']}
                    >
                      {withStaffLazy(<LazyStaffAvailabilityPage />, <StaffAvailabilitySkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="inventory"
                  element={
                    <RequireStaffPermission
                      permissions={[
                        'catalog.read',
                        'catalog.write',
                        'catalog.availability.toggle',
                        'merchant.branches.manage',
                        'merchant.branches.overrides'
                      ]}
                    >
                      {withStaffLazy(<LazyStaffInventoryPage />, <StaffInventorySkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="loyalty"
                  element={
                    <RequireStaffPermission
                      permissions={[
                        'customers.read',
                        'payments.verify',
                        'catalog.promotions.manage',
                        'merchant.settings.read'
                      ]}
                    >
                      {withStaffLazy(<LazyStaffLoyaltyPage />, <StaffLoyaltySkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="operations"
                  element={
                    <RequireStaffPermission
                      permissions={[
                        'ops.self.access',
                        'ops.schedules.manage',
                        'ops.payroll.manage',
                        'ops.training.manage',
                        'ops.checklists.manage',
                        'ops.maintenance.manage'
                      ]}
                    >
                      {withStaffLazy(<LazyStaffOperationsPage />, <StaffOperationsSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="delivery"
                  element={
                    <RequireStaffPermission
                      permissions={[
                        'delivery.dispatch.read',
                        'delivery.config.manage',
                        'delivery.fleet.read'
                      ]}
                    >
                      {withStaffLazy(<LazyStaffDeliveryDispatchPage />, <StaffDeliverySkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="driver"
                  element={
                    <RequireStaffPermission permissions={['delivery.driver.access']}>
                      {withStaffLazy(<LazyStaffDriverWorkspacePage />, <StaffDriverWorkspaceSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="reports"
                  element={
                    <RequireStaffPermission
                      permissions={[
                        'reports.revenue.read',
                        'orders.read',
                        'catalog.read',
                        'ops.checklists.manage',
                        'ops.maintenance.manage',
                        'ops.schedules.manage',
                        'delivery.dispatch.read',
                        'delivery.fleet.read'
                      ]}
                    >
                      {withStaffLazy(<LazyStaffReportsPage />, <StaffReportsSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="menu"
                  element={
                    <RequireStaffPermission
                      permissions={[
                        'catalog.read',
                        'catalog.write',
                        'catalog.modifiers.write',
                        'catalog.import_export',
                        'catalog.promotions.manage'
                      ]}
                    >
                      {withStaffLazy(<LazyStaffMenuPage />, <StaffMenuSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="users"
                  element={
                    <RequireStaffPermission permissions={['customers.read']}>
                      {withStaffLazy(<LazyStaffUsersPage />, <StaffUsersSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="team"
                  element={
                    <RequireStaffPermission permissions={['merchant.team.read', 'merchant.team.manage']}>
                      {withStaffLazy(<LazyStaffTeamPage />, <StaffTeamSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="roles"
                  element={
                    <RequireStaffPermission
                      permissions={['merchant.roles.read', 'merchant.roles.manage', 'merchant.team.manage']}
                    >
                      {withStaffLazy(<LazyStaffRolesPage />, <StaffRolesSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="audit"
                  element={
                    <RequireStaffPermission permissions={['audit.read']}>
                      {withStaffLazy(<LazyStaffAuditLogsPage />, <StaffAuditLogsSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="integrations"
                  element={
                    <RequireStaffPermission
                      permissions={['merchant.integrations.manage', 'merchant.integrations.read']}
                    >
                      {withStaffLazy(<LazyStaffIntegrationsPage />, <StaffIntegrationsSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
                <Route
                  path="settings"
                  element={
                    <RequireStaffPermission
                      permissions={['merchant.settings.read', 'merchant.branches.manage']}
                    >
                      {withStaffLazy(<LazyStaffSettingsPage />, <StaffSettingsSkeleton />)}
                    </RequireStaffPermission>
                  }
                />
              </Route>
            </Routes>
          </StaffAuthProvider>
        }
      />
    </Routes>
  );
}
