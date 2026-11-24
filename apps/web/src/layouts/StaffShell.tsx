import {
  Award,
  BarChart3,
  Boxes,
  Calculator,
  CalendarClock,
  ClipboardList,
  Flame,
  LayoutDashboard,
  LogOut,
  Navigation,
  Settings,
  Shield,
  SlidersHorizontal,
  Truck,
  Users,
  UtensilsCrossed
} from 'lucide-react';
import { hasPermission } from '@coffee/shared';
import { useEffect } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useParams } from 'react-router';
import { BrandMark } from '../design-system/BrandMark.js';
import { Button } from '../design-system/Button.js';
import { StaffShellSkeleton } from '../design-system/PageSkeletons.js';
import { useStaffAuth } from '../features/staff/StaffAuthContext.js';
import { canStaffAccessReports } from '../features/staff/reportingUiHelpers.js';
import { setExplicitMerchantSlug } from '../lib/apiClient.js';
import { useI18n } from '../lib/i18n.js';
import { buildMerchantPath } from '../lib/tenantPath.js';
import { useStaffOrderStream } from '../lib/useOrderEvents.js';

function formatRoleBadgeLabel(staff: {
  role: string;
  roleKey?: string;
  roleName?: string;
}): string {
  switch (staff.roleKey) {
    case 'merchant_owner':
      return 'Owner';
    case 'branch_manager':
      return 'Manager';
    case 'cashier':
      return 'Cashier';
    case 'barista':
      return 'Barista';
    case 'accountant':
      return 'Accountant';
    case 'dispatcher':
      return 'Dispatcher';
    case 'driver':
      return 'Driver';
    default:
      break;
  }
  if (staff.roleName?.trim()) {
    return staff.roleName.trim();
  }
  if (staff.roleKey?.trim()) {
    return staff.roleKey
      .split('_')
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ');
  }
  return staff.role === 'admin' ? 'Owner' : 'Barista';
}

export function StaffShell() {
  const { staff, isLoading, logout } = useStaffAuth();
  const { locale, toggleLocale, t } = useI18n();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const location = useLocation();
  useStaffOrderStream(Boolean(staff) && (!merchantSlug || merchantSlug.toLowerCase() === 'kampot-coffee'));

  useEffect(() => {
    setExplicitMerchantSlug(merchantSlug);
  }, [merchantSlug]);

  if (merchantSlug && merchantSlug.toLowerCase() !== 'kampot-coffee') {
    return <Navigate to="/staff/dashboard" replace />;
  }

  const toStaff = (sub: string) => buildMerchantPath(`/staff${sub}`, merchantSlug);
  const toStore = buildMerchantPath('/', merchantSlug);

  if (isLoading) {
    return <StaffShellSkeleton />;
  }

  if (!staff) {
    return <Navigate to={toStaff('/login')} replace />;
  }

  const isOwnerOrAdmin = staff.role === 'admin' || staff.roleKey === 'merchant_owner';
  const canViewMenu =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'catalog.write', staff.roleKey) ||
    hasPermission(staff.permissions, 'catalog.modifiers.write', staff.roleKey) ||
    hasPermission(staff.permissions, 'catalog.import_export', staff.roleKey) ||
    hasPermission(staff.permissions, 'catalog.promotions.manage', staff.roleKey);
  const canViewUsers =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'customers.read', staff.roleKey);
  const canViewRoles =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'merchant.roles.read', staff.roleKey) ||
    hasPermission(staff.permissions, 'merchant.team.manage', staff.roleKey);
  const canViewSettings =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'merchant.settings.read', staff.roleKey) ||
    hasPermission(staff.permissions, 'merchant.branches.manage', staff.roleKey) ||
    hasPermission(staff.permissions, 'merchant.team.read', staff.roleKey);
  const canViewOperations =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'ops.self.access', staff.roleKey) ||
    hasPermission(staff.permissions, 'ops.schedules.manage', staff.roleKey) ||
    hasPermission(staff.permissions, 'ops.payroll.manage', staff.roleKey) ||
    hasPermission(staff.permissions, 'ops.training.manage', staff.roleKey) ||
    hasPermission(staff.permissions, 'ops.checklists.manage', staff.roleKey) ||
    hasPermission(staff.permissions, 'ops.maintenance.manage', staff.roleKey);
  const canViewReports = canStaffAccessReports(staff);
  const canViewDeliveryDispatch =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'delivery.dispatch.read', staff.roleKey) ||
    hasPermission(staff.permissions, 'delivery.config.manage', staff.roleKey) ||
    hasPermission(staff.permissions, 'delivery.fleet.read', staff.roleKey);
  const canViewDriverWorkspace =
    isOwnerOrAdmin ||
    hasPermission(staff.permissions, 'delivery.driver.access', staff.roleKey);

  const navItems = [
    { to: toStaff('/dashboard'), label: 'Dashboard', icon: LayoutDashboard },
    ...(canViewReports
      ? [{ to: toStaff('/reports'), label: t('staff.reports'), icon: BarChart3 }]
      : []),
    { to: toStaff('/orders'), label: 'Live Orders', icon: ClipboardList },
    { to: toStaff('/kds'), label: 'Barista KDS', icon: Flame },
    { to: toStaff('/pos'), label: 'Counter POS', icon: Calculator },
    ...(canViewDeliveryDispatch
      ? [{ to: toStaff('/delivery'), label: t('delivery.nav_dispatch'), icon: Truck }]
      : []),
    ...(canViewDriverWorkspace
      ? [{ to: toStaff('/driver'), label: t('delivery.nav_driver'), icon: Navigation }]
      : []),
    { to: toStaff('/availability'), label: 'Availability', icon: SlidersHorizontal },
    { to: toStaff('/inventory'), label: 'Inventory & Ops', icon: Boxes },
    { to: toStaff('/loyalty'), label: 'Loyalty & Passes', icon: Award },
    ...(canViewOperations
      ? [{ to: toStaff('/operations'), label: t('staff.operations'), icon: CalendarClock }]
      : []),
    ...(canViewMenu ? [{ to: toStaff('/menu'), label: 'Menu & Pricing', icon: UtensilsCrossed }] : []),
    ...(canViewUsers ? [{ to: toStaff('/users'), label: 'Users', icon: Users }] : []),
    ...(canViewRoles ? [{ to: toStaff('/roles'), label: 'Roles & Permissions', icon: Shield }] : []),
    ...(canViewSettings ? [{ to: toStaff('/settings'), label: 'Store Settings', icon: Settings }] : [])
  ];

  return (
    <div className="min-h-dvh md:flex">
      {/* Desktop Sidebar */}
      <aside
        className="hidden w-64 shrink-0 flex-col justify-between border-r p-5 md:sticky md:top-0 md:flex md:h-dvh md:overflow-y-auto"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <Link to={toStaff('/orders')} className="min-w-0 truncate">
              <BrandMark storeName={merchantSlug ?? 'Kampot Coffee'} compact />
            </Link>
            <span
              title={staff.roleName ?? staff.roleKey ?? staff.role}
              className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold tracking-wide"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              {formatRoleBadgeLabel(staff)}
            </span>
          </div>

          <nav aria-label="Staff navigation" className="mt-6 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className="flex min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-[0.9375rem] font-medium transition-all duration-200 hover:translate-x-0.5 active:scale-[0.98]"
                  style={({ isActive }) => ({
                    backgroundColor: isActive ? 'var(--bg-subtle)' : 'transparent',
                    color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)'
                  })}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="text-[0.8125rem]">
            <div className="font-semibold">{staff.displayName}</div>
            <div style={{ color: 'var(--text-secondary)' }}>{staff.email}</div>
          </div>
          <div className="flex flex-col gap-2">
            <Link
              to={toStore}
              className="text-[0.8125rem] font-medium underline-offset-4 hover:underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              View Customer Storefront
            </Link>
            <Button
              variant="secondary"
              size="sm"
              onClick={toggleLocale}
              className="w-full justify-start"
            >
              <span>{locale === 'en' ? 'ភាសាខ្មែរ (KM)' : 'English (EN)'}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void logout()}
              className="w-full justify-start"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </Button>
          </div>
        </div>
      </aside>

      {/* Mobile Staff Top Header */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className="border-b px-4 py-3 md:hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            paddingTop: 'calc(0.75rem + var(--safe-top))'
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <BrandMark storeName="Kampot Staff" compact />
            <Button size="sm" variant="secondary" onClick={() => void logout()}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </Button>
          </div>
          <nav aria-label="Staff navigation" className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95"
                  style={({ isActive }) => ({
                    backgroundColor: isActive ? 'var(--accent-primary)' : 'var(--bg-subtle)',
                    color: isActive ? 'var(--on-accent)' : 'var(--text-primary)'
                  })}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </header>

        <main
          className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8"
          style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom))' }}
        >
          <div key={location.pathname} className="mx-auto w-full max-w-6xl animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
