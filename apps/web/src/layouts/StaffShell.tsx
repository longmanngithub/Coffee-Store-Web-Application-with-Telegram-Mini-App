import {
  Award,
  BarChart3,
  Boxes,
  Calculator,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Flame,
  LayoutDashboard,
  Lock,
  LockOpen,
  LogOut,
  MapPin,
  Navigation,
  Settings,
  Shield,
  SlidersHorizontal,
  Truck,
  UserCog,
  Users,
  UtensilsCrossed,
  type LucideIcon
} from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useParams } from 'react-router';
import { AnimatedSelect } from '../design-system/AnimatedSelect.js';
import { BrandMark } from '../design-system/BrandMark.js';
import { Button } from '../design-system/Button.js';
import { ModalDialog } from '../design-system/ModalDialog.js';
import { UserAvatar } from '../design-system/MediaPlaceholders.js';
import { StaffShellSkeleton } from '../design-system/PageSkeletons.js';
import { useOptionalToast } from '../design-system/ToastContext.js';
import { ImageUploadField } from '../features/staff/ImageUploadField.js';
import { useStaffAuth } from '../features/staff/StaffAuthContext.js';
import { useOptionalStaffBranch } from '../features/staff/StaffBranchContext.js';
import {
  canStaffAccessReports,
  hasAnyStaffPermission,
  hasStaffPermission
} from '../features/staff/reportingUiHelpers.js';
import { api, ApiClientError, setExplicitMerchantSlug } from '../lib/apiClient.js';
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
  const { staff, isLoading, logout, refresh } = useStaffAuth();
  const toast = useOptionalToast();
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [selfName, setSelfName] = useState('');
  const [selfAvatarUrl, setSelfAvatarUrl] = useState('');

  const updateSelfProfileMutation = useMutation({
    mutationFn: () =>
      api.staffAuth.updateMe({
        displayName: selfName.trim(),
        avatarUrl: selfAvatarUrl.trim() || ''
      }),
    onSuccess: async () => {
      await refresh();
      setProfileModalOpen(false);
      toast?.showToast('Your profile has been updated');
    },
    onError: (err) => {
      toast?.showToast(err instanceof ApiClientError ? err.message : 'Unable to update profile.', 'error');
    }
  });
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

  const canViewOrders = hasAnyStaffPermission(staff, ['orders.read', 'orders.fulfill']);
  const canViewMenu = hasAnyStaffPermission(staff, [
    'catalog.read',
    'catalog.write',
    'catalog.modifiers.write',
    'catalog.import_export',
    'catalog.promotions.manage'
  ]);
  const canViewAvailability = hasAnyStaffPermission(staff, [
    'catalog.availability.toggle',
    'catalog.read',
    'orders.fulfill'
  ]);
  const canViewInventory = hasAnyStaffPermission(staff, [
    'catalog.read',
    'catalog.write',
    'catalog.availability.toggle',
    'merchant.branches.manage',
    'merchant.branches.overrides'
  ]);
  const canViewLoyalty = hasAnyStaffPermission(staff, [
    'customers.read',
    'payments.verify',
    'catalog.promotions.manage',
    'merchant.settings.read'
  ]);
  const canViewUsers = hasStaffPermission(staff, 'customers.read');
  const canViewRoles = hasAnyStaffPermission(staff, [
    'merchant.roles.read',
    'merchant.roles.manage',
    'merchant.team.manage'
  ]);
  const canViewTeam = hasAnyStaffPermission(staff, [
    'merchant.team.read',
    'merchant.team.manage'
  ]);
  const canViewSettings = hasAnyStaffPermission(staff, [
    'merchant.settings.read',
    'merchant.branches.manage'
  ]);
  const canViewOperations = hasAnyStaffPermission(staff, [
    'ops.self.access',
    'ops.schedules.manage',
    'ops.payroll.manage',
    'ops.training.manage',
    'ops.checklists.manage',
    'ops.maintenance.manage'
  ]);
  const canViewReports = canStaffAccessReports(staff);
  const canViewDeliveryDispatch = hasAnyStaffPermission(staff, [
    'delivery.dispatch.read',
    'delivery.config.manage',
    'delivery.fleet.read'
  ]);
  const canViewDriverWorkspace = hasStaffPermission(staff, 'delivery.driver.access');

  const navGroups: NavGroup[] = [
    {
      id: 'overview',
      title: t('staff.nav.overview'),
      items: [
        { to: toStaff('/dashboard'), label: t('staff.nav.dashboard'), icon: LayoutDashboard },
        ...(canViewReports
          ? [{ to: toStaff('/reports'), label: t('staff.reports'), icon: BarChart3 }]
          : [])
      ]
    },
    {
      id: 'operations',
      title: t('staff.nav.live_operations'),
      items: [
        ...(canViewOrders
          ? [
              { to: toStaff('/orders'), label: t('staff.nav.live_orders'), icon: ClipboardList },
              { to: toStaff('/kds'), label: t('staff.nav.kds'), icon: Flame },
              { to: toStaff('/pos'), label: t('staff.nav.pos'), icon: Calculator }
            ]
          : []),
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
      title: t('staff.nav.catalog_stock'),
      items: [
        ...(canViewMenu
          ? [{ to: toStaff('/menu'), label: t('staff.nav.menu_pricing'), icon: UtensilsCrossed }]
          : []),
        ...(canViewAvailability
          ? [{ to: toStaff('/availability'), label: t('staff.nav.availability'), icon: SlidersHorizontal }]
          : []),
        ...(canViewInventory
          ? [{ to: toStaff('/inventory'), label: t('staff.nav.inventory'), icon: Boxes }]
          : []),
        ...(canViewLoyalty
          ? [{ to: toStaff('/loyalty'), label: t('staff.nav.loyalty_passes'), icon: Award }]
          : [])
      ]
    },
    {
      id: 'team',
      title: t('staff.nav.team_store'),
      items: [
        ...(canViewOperations
          ? [{ to: toStaff('/operations'), label: t('staff.operations'), icon: CalendarClock }]
          : []),
        ...(canViewUsers ? [{ to: toStaff('/users'), label: t('staff.nav.customers'), icon: Users }] : []),
        ...(canViewTeam ? [{ to: toStaff('/team'), label: t('staff.nav.staff'), icon: UserCog }] : []),
        ...(canViewRoles
          ? [{ to: toStaff('/roles'), label: t('staff.nav.roles_team'), icon: Shield }]
          : []),
        ...(canViewSettings
          ? [{ to: toStaff('/settings'), label: t('staff.nav.settings'), icon: Settings }]
          : [])
      ]
    }
  ].filter((g) => g.items.length > 0);

  const allNavItems = navGroups.flatMap((g) => g.items);
  const roleLabel = formatRoleBadgeLabel(staff);

  return (
    <div className="min-h-dvh w-full overflow-x-clip md:flex">
      {/* Desktop Animated Collapsible Sidebar + Single Mid-Height Edge Toggle Handle */}
      <div className="relative hidden shrink-0 md:sticky md:top-0 md:flex md:h-dvh">
        <aside
          aria-label="Workspace sidebar"
          aria-hidden={collapsed}
          className={`h-full shrink-0 border-r transition-[width,opacity,transform,padding,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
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
              {/* Brand Header */}
              <div className="flex items-center justify-between gap-2">
                <Link to={toStaff('/dashboard')} className="min-w-0 flex-1">
                  <BrandMark storeName="Kampot Coffee" compact />
                </Link>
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
                          className="group flex min-h-[40px] items-center gap-3 rounded-full px-3.5 py-2 text-[0.875rem] transition-all duration-150 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.985]"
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
            <button
              type="button"
              onClick={() => {
                setSelfName(staff.displayName);
                setSelfAvatarUrl(staff.avatarUrl ?? '');
                setProfileModalOpen(true);
              }}
              className="flex w-full items-center gap-2.5 rounded-full px-2 py-1.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
              title="Edit your profile picture and display name"
            >
              <UserAvatar name={staff.displayName || staff.email || 'S'} src={staff.avatarUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[0.8125rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {staff.displayName}
                </div>
                <div className="truncate text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {staff.email}
                </div>
              </div>
            </button>
            <div className="flex flex-col gap-2">
              <Link
                to={toStore}
                className="inline-flex min-h-[36px] items-center justify-center rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors hover:opacity-90"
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
                  <span>{locale === 'en' ? 'KH · ខ្មែរ' : 'EN'}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void logout()}
                  className="w-full justify-center"
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('staff.sign_out')}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
        </aside>

        {/* Single Vertically Centered Organic Handle (open = recessed < tab, collapsed = protruding > tab) */}
        <button
          type="button"
          onClick={toggleSidebarCollapsed}
          aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Show sidebar (⌘\\)' : 'Hide sidebar (⌘\\)'}
          className={`group absolute top-1/2 z-40 -translate-y-1/2 flex items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] cursor-pointer transition-opacity duration-200 ${
            collapsed
              ? 'left-0 justify-start opacity-35 hover:opacity-100 focus-visible:opacity-100'
              : 'right-0 justify-end opacity-85 hover:opacity-100 focus-visible:opacity-100'
          }`}
          style={{ width: '24px', height: '84px' }}
        >
          <svg
            viewBox="0 0 20 84"
            className="h-[84px] w-[20px] shrink-0 overflow-visible"
            aria-hidden="true"
          >
            {collapsed ? (
              <>
                <path
                  d="M0 0 C0 14 16 18 16 30 L16 54 C16 66 0 70 0 84 Z"
                  fill="var(--bg-surface)"
                />
                <path
                  d="M0.5 0 C0.5 14 16 18 16 30 L16 54 C16 66 0.5 70 0.5 84"
                  fill="none"
                  stroke="var(--border-subtle)"
                  strokeWidth="1"
                />
              </>
            ) : (
              <path
                d="M20 0 C20 14 4 18 4 30 L4 54 C4 66 20 70 20 84 Z"
                fill="var(--bg-canvas)"
              />
            )}
          </svg>
          <span
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 flex items-center justify-center transition-transform duration-150 ${
              collapsed ? 'left-[1px] group-hover:translate-x-[1px]' : 'right-[1px] group-hover:-translate-x-[1px]'
            }`}
            style={{ color: 'var(--text-secondary)' }}
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
            )}
          </span>
        </button>
      </div>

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
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={toggleLocale}
                aria-label="Switch language"
                className="rounded-full border px-2.5 py-1 text-[0.75rem] font-semibold transition-colors cursor-pointer"
                style={{
                  borderColor: 'var(--border-subtle)',
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                {locale === 'en' ? 'KH · ខ្មែរ' : 'EN'}
              </button>
              <Button size="sm" variant="secondary" onClick={() => void logout()}>
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{t('staff.sign_out')}</span>
              </Button>
            </div>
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
          className="min-w-0 w-full flex-1 overflow-x-clip p-4 sm:p-6 md:pl-8 lg:p-8 lg:pl-10"
          style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom))' }}
        >
          <div key={location.pathname} className="w-full animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      <ModalDialog
        open={profileModalOpen}
        onOpenChange={setProfileModalOpen}
        title="My Staff Profile"
        description="Update your display name and portal profile picture."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            updateSelfProfileMutation.mutate();
          }}
        >
          <ImageUploadField
            label="Profile Picture"
            value={selfAvatarUrl}
            onChange={setSelfAvatarUrl}
          />
          <label className="block space-y-1 text-[0.8125rem] font-semibold">
            <span>Display Name</span>
            <input
              type="text"
              required
              value={selfName}
              onChange={(e) => setSelfName(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setProfileModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!selfName.trim()}
              loading={updateSelfProfileMutation.isPending}
            >
              Save Profile
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
