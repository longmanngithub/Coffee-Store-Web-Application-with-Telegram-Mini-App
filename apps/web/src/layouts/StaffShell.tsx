import {
  Award,
  BarChart3,
  Boxes,
  Calculator,
  CalendarClock,
  ClipboardList,
  Flame,
  LayoutDashboard,
  Lock,
  LockOpen,
  LogOut,
  MapPin,
  Navigation,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  SlidersHorizontal,
  Truck,
  Users,
  UtensilsCrossed,
  type LucideIcon
} from 'lucide-react';
import { hasPermission } from '@coffee/shared';
import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useParams } from 'react-router';
import { AnimatedSelect } from '../design-system/AnimatedSelect.js';
import { BrandMark } from '../design-system/BrandMark.js';
import { Button } from '../design-system/Button.js';
import { StaffShellSkeleton } from '../design-system/PageSkeletons.js';
import { useStaffAuth } from '../features/staff/StaffAuthContext.js';
import { useOptionalStaffBranch } from '../features/staff/StaffBranchContext.js';
import { canStaffAccessReports } from '../features/staff/reportingUiHelpers.js';
import { setExplicitMerchantSlug } from '../lib/apiClient.js';
import { useI18n } from '../lib/i18n.js';
import { buildMerchantPath } from '../lib/tenantPath.js';
import { useStaffOrderStream } from '../lib/useOrderEvents.js';

const SIDEBAR_COLLAPSED_KEY = 'kampot_staff_sidebar_collapsed';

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

interface NavGroup {
  id: string;
  title: string;
  items: Array<{ to: string; label: string; icon: LucideIcon }>;
}

export function StaffShell() {
  const { staff, isLoading, logout } = useStaffAuth();
  const branchCtx = useOptionalStaffBranch();
  const branches = branchCtx?.branches ?? [];
  const activeBranchId = branchCtx?.activeBranchId ?? '';
  const activeBranch = branchCtx?.activeBranch ?? null;
  const setActiveBranchId = branchCtx?.setActiveBranchId ?? (() => {});
  const isLocked = branchCtx?.isLocked ?? false;
  const isRoleLocked = branchCtx?.isRoleLocked ?? false;
  const toggleWorkspaceLock = branchCtx?.toggleWorkspaceLock ?? (() => {});
  const { locale, toggleLocale, t } = useI18n();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const location = useLocation();
  useStaffOrderStream(Boolean(staff) && (!merchantSlug || merchantSlug.toLowerCase() === 'kampot-coffee'));

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    setExplicitMerchantSlug(merchantSlug);
  }, [merchantSlug]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setCollapsed((prev) => {
          const next = !prev;
          try {
            window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
          } catch {
            // ignore
          }
          return next;
        });
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function toggleSidebarCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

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

  const navGroups: NavGroup[] = [
    {
      id: 'overview',
      title: 'Overview',
      items: [
        { to: toStaff('/dashboard'), label: 'Dashboard', icon: LayoutDashboard },
        ...(canViewReports
          ? [{ to: toStaff('/reports'), label: t('staff.reports'), icon: BarChart3 }]
          : [])
      ]
    },
    {
      id: 'operations',
      title: 'Live Operations',
      items: [
        { to: toStaff('/orders'), label: 'Live Orders', icon: ClipboardList },
        { to: toStaff('/kds'), label: 'Barista KDS', icon: Flame },
        { to: toStaff('/pos'), label: 'Counter POS', icon: Calculator },
        ...(canViewDeliveryDispatch
          ? [{ to: toStaff('/delivery'), label: t('delivery.nav_dispatch'), icon: Truck }]
          : []),
        ...(canViewDriverWorkspace
          ? [{ to: toStaff('/driver'), label: t('delivery.nav_driver'), icon: Navigation }]
          : [])
      ]
    },
    {
      id: 'catalog',
      title: 'Catalog & Stock',
      items: [
        ...(canViewMenu
          ? [{ to: toStaff('/menu'), label: 'Menu & Pricing', icon: UtensilsCrossed }]
          : []),
        { to: toStaff('/availability'), label: 'Availability', icon: SlidersHorizontal },
        { to: toStaff('/inventory'), label: 'Inventory & Stock', icon: Boxes },
        { to: toStaff('/loyalty'), label: 'Loyalty & Passes', icon: Award }
      ]
    },
    {
      id: 'team',
      title: 'Team & Store',
      items: [
        ...(canViewOperations
          ? [{ to: toStaff('/operations'), label: t('staff.operations'), icon: CalendarClock }]
          : []),
        ...(canViewUsers ? [{ to: toStaff('/users'), label: 'Customers', icon: Users }] : []),
        ...(canViewRoles
          ? [{ to: toStaff('/roles'), label: 'Roles & Team', icon: Shield }]
          : []),
        ...(canViewSettings
          ? [{ to: toStaff('/settings'), label: 'Store Settings', icon: Settings }]
          : [])
      ]
    }
  ].filter((g) => g.items.length > 0);

  const allNavItems = navGroups.flatMap((g) => g.items);
  const roleLabel = formatRoleBadgeLabel(staff);

  return (
    <div className="min-h-dvh w-full overflow-x-clip md:flex">
      {/* Desktop Animated Collapsible Sidebar */}
      <aside
        aria-label="Workspace sidebar"
        aria-hidden={collapsed}
        className={`hidden shrink-0 border-r transition-[width,opacity,transform,padding,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] md:sticky md:top-0 md:flex md:h-dvh ${
          collapsed
            ? 'pointer-events-none w-0 -translate-x-4 overflow-hidden border-r-0 p-0 opacity-0'
            : 'w-[276px] translate-x-0 overflow-y-auto p-5 opacity-100'
        }`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)'
        }}
      >
        <div className="flex min-h-full w-[236px] shrink-0 flex-col justify-between">
          <div>
            {/* Unobstructed Brand Header + Collapse Control */}
            <div className="flex items-center justify-between gap-2">
              <Link to={toStaff('/dashboard')} className="min-w-0 flex-1">
                <BrandMark storeName="Kampot Coffee" compact />
              </Link>
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                aria-label="Hide sidebar"
                title="Hide sidebar (⌘\)"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Role & Active Branch Workspace Pill */}
            <div
              className="mt-4 space-y-2.5 rounded-2xl border p-3"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  title={staff.roleName ?? staff.roleKey ?? staff.role}
                  className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[0.6875rem] font-bold tracking-wide"
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {roleLabel}
                </span>
                {branches.length > 0 ? (
                  <button
                    type="button"
                    disabled={isRoleLocked}
                    onClick={toggleWorkspaceLock}
                    title={
                      isRoleLocked
                        ? 'Assigned to this branch by admin'
                        : isLocked
                          ? 'Unlock workspace branch'
                          : 'Lock workspace to active branch'
                    }
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold transition-colors cursor-pointer disabled:cursor-default"
                    style={{
                      backgroundColor: isLocked ? 'var(--signal-preparing-bg)' : 'var(--bg-subtle)',
                      color: isLocked ? 'var(--signal-preparing)' : 'var(--text-secondary)'
                    }}
                  >
                    {isLocked ? (
                      <Lock className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <LockOpen className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{isRoleLocked ? 'Branch Locked' : isLocked ? 'Pinned' : 'Pin Branch'}</span>
                  </button>
                ) : null}
              </div>

              {branches.length > 0 ? (
                isLocked ? (
                  <div
                    className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-[0.8125rem] font-semibold"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-primary)'
                    }}
                  >
                    <MapPin className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                    <span className="truncate">{activeBranch?.name ?? 'Assigned Branch'}</span>
                  </div>
                ) : (
                  <AnimatedSelect
                    size="sm"
                    searchable
                    aria-label="Workspace active branch"
                    value={activeBranchId}
                    onChange={setActiveBranchId}
                    options={branches.map((b) => ({ value: b.id, label: b.name }))}
                  />
                )
              ) : null}
            </div>

            {/* Spacious Apple HIG Navigation Groups */}
            <nav aria-label="Staff navigation" className="mt-7 space-y-6">
              {navGroups.map((group, groupIndex) => (
                <div
                  key={group.id}
                  className={groupIndex > 0 ? 'border-t pt-5' : ''}
                  style={groupIndex > 0 ? { borderColor: 'var(--border-subtle)' } : undefined}
                >
                  <div
                    className="mb-2 px-3 text-[0.6875rem] font-bold uppercase tracking-[0.09em]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {group.title}
                  </div>
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          className="group flex min-h-[42px] items-center gap-3 rounded-xl px-3 py-2 text-[0.875rem] transition-all duration-150 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.985]"
                          style={({ isActive }) => ({
                            backgroundColor: isActive ? 'var(--accent-tint)' : 'transparent',
                            color: isActive ? 'var(--accent-primary)' : 'var(--text-primary)',
                            opacity: isActive ? 1 : 0.86,
                            fontWeight: isActive ? 700 : 500
                          })}
                        >
                          <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                          <span className="truncate">{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>

          {/* Clean Footer Profile & Actions */}
          <div className="mt-7 space-y-3 border-t pt-4 pb-8" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center gap-2.5 px-1">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[0.8125rem] font-bold"
                style={{
                  backgroundColor: 'var(--accent-tint)',
                  color: 'var(--accent-primary)'
                }}
              >
                {(staff.displayName || staff.email || 'S').slice(0, 1).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[0.8125rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {staff.displayName}
                </div>
                <div className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {staff.email}
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Link
                to={toStore}
                className="inline-flex min-h-[36px] items-center justify-center rounded-xl border px-3 text-[0.8125rem] font-semibold transition-colors hover:opacity-90"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-canvas)',
                  color: 'var(--accent-primary)'
                }}
              >
                View Customer Storefront
              </Link>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={toggleLocale}
                  className="w-full justify-center"
                >
                  <span>{locale === 'en' ? 'ភាសាខ្មែរ' : 'English'}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void logout()}
                  className="w-full justify-center"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Sign Out</span>
                </Button>
              </div>
            </div>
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
            <div className="min-w-0">
              <BrandMark storeName="Kampot Staff" compact />
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                  style={{ backgroundColor: 'var(--accent-tint)', color: 'var(--accent-primary)' }}
                >
                  {roleLabel}
                </span>
                {activeBranch ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium"
                    style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
                  >
                    {isLocked ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
                    <span className="max-w-[140px] truncate">{activeBranch.name}</span>
                  </span>
                ) : null}
              </div>
            </div>
            <Button size="sm" variant="secondary" onClick={() => void logout()}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign Out</span>
            </Button>
          </div>
          <nav aria-label="Staff navigation" className="no-scrollbar mt-3 flex gap-2 overflow-x-auto pb-1">
            {allNavItems.map((item) => {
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
          className="min-w-0 w-full flex-1 p-4 sm:p-6 lg:p-8"
          style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom))' }}
        >
          <div key={location.pathname} className="w-full animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Floating Bottom-Left Show Sidebar Pill (desktop when collapsed) */}
      <button
        type="button"
        onClick={toggleSidebarCollapsed}
        aria-label="Show sidebar"
        title="Show sidebar (⌘\)"
        aria-hidden={!collapsed}
        tabIndex={collapsed ? 0 : -1}
        className={`fixed bottom-5 left-5 z-40 hidden min-h-[42px] items-center gap-2 rounded-full border px-4 py-2 text-[0.8125rem] font-semibold backdrop-blur-xl shadow-lg transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.02] active:scale-[0.97] cursor-pointer md:inline-flex ${
          collapsed
            ? 'translate-y-0 scale-100 opacity-100'
            : 'pointer-events-none translate-y-3 scale-95 opacity-0'
        }`}
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-surface) 88%, transparent)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)'
        }}
      >
        <PanelLeftOpen
          className="h-4 w-4 shrink-0"
          style={{ color: 'var(--accent-primary)' }}
          aria-hidden="true"
        />
        <span>Show Sidebar</span>
      </button>
    </div>
  );
}
