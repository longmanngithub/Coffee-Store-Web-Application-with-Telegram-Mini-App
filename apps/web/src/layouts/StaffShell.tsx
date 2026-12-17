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
  Plug,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Truck,
  UserCog,
  Users,
  UtensilsCrossed,
  type LucideIcon
} from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

const SIDEBAR_SCROLL_STORAGE_KEY = 'kampot-staff-sidebar-scroll';
let savedSidebarScrollTop = 0;

function formatRoleBadgeLabel(
  staff: {
    role: string;
    roleKey?: string;
    roleName?: string;
  },
  t: (key: string) => string
): string {
  switch (staff.roleKey) {
    case 'merchant_owner':
      return t('staff.role.owner');
    case 'branch_manager':
      return t('staff.role.manager');
    case 'cashier':
      return t('staff.role.cashier');
    case 'barista':
      return t('staff.role.barista');
    case 'accountant':
      return t('staff.role.accountant');
    case 'dispatcher':
      return t('staff.role.dispatcher');
    case 'driver':
      return t('staff.role.driver');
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
  return staff.role === 'admin' ? t('staff.role.owner') : t('staff.role.barista');
}

function formatCompactBranchName(name: string): string {
  const stripped = name.replace(/^Kampot Coffee\s*[—–-]\s*/i, '').trim();
  return stripped || name;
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

  const [sidebarHovered, setSidebarHovered] = useState(false);
  const asideRef = useRef<HTMLElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const restoringSidebarScrollRef = useRef(false);

  const hasOpenCombobox = () =>
    Boolean(asideRef.current?.querySelector('[role="combobox"][aria-expanded="true"]'));

  useLayoutEffect(() => {
    const el = sidebarScrollRef.current;
    if (!el) return;
    let target = savedSidebarScrollTop;
    try {
      const stored = window.sessionStorage.getItem(SIDEBAR_SCROLL_STORAGE_KEY);
      if (stored !== null && Number.isFinite(Number(stored))) {
        target = Number(stored);
      }
    } catch {
      // ignore storage access issues
    }
    if (target > 0) {
      restoringSidebarScrollRef.current = true;
      el.scrollTop = target;
      const timer = setTimeout(() => {
        restoringSidebarScrollRef.current = false;
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [location.pathname, staff?.id]);

  useEffect(() => {
    setExplicitMerchantSlug(merchantSlug);
  }, [merchantSlug]);

  useEffect(() => {
    if (!sidebarHovered) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as HTMLElement | null;
      if (
        asideRef.current?.contains(target) ||
        target?.closest?.('[data-animated-select-portal="true"]')
      ) {
        return;
      }
      setSidebarHovered(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [sidebarHovered]);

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
  const canViewAuditLogs = hasStaffPermission(staff, 'audit.read');
  const canViewIntegrations = hasAnyStaffPermission(staff, [
    'merchant.integrations.manage',
    'merchant.integrations.read'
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
        ...(canViewAuditLogs
          ? [{ to: toStaff('/audit'), label: t('staff.nav.audit_logs'), icon: ShieldCheck }]
          : []),
        ...(canViewIntegrations
          ? [{ to: toStaff('/integrations'), label: t('staff.nav.integrations'), icon: Plug }]
          : []),
        ...(canViewSettings
          ? [{ to: toStaff('/settings'), label: t('staff.nav.settings'), icon: Settings }]
          : [])
      ]
    }
  ].filter((g) => g.items.length > 0);

  const allNavItems = navGroups.flatMap((g) => g.items);
  const roleLabel = formatRoleBadgeLabel(staff, t);
  const expanded = sidebarHovered;

  return (
    <div className="min-h-dvh w-full overflow-x-clip md:flex">
      {/* Desktop Hover-to-Expand Sidebar Rail (Stockly pattern) — fixed 72px placeholder avoids layout shift */}
      <div
        className="relative hidden w-[72px] shrink-0 md:block"
        onMouseLeave={() => {
          if (!hasOpenCombobox()) {
            setSidebarHovered(false);
          }
        }}
      >
        <aside
          ref={asideRef}
          aria-label="Workspace sidebar"
          data-expanded={expanded ? 'true' : 'false'}
          onMouseEnter={() => setSidebarHovered(true)}
          onFocusCapture={() => setSidebarHovered(true)}
          onBlurCapture={(e) => {
            if (
              !e.currentTarget.contains(e.relatedTarget as Node | null) &&
              !hasOpenCombobox()
            ) {
              setSidebarHovered(false);
            }
          }}
          className={`fixed bottom-0 left-0 top-0 z-40 flex flex-col justify-between overflow-hidden border-r backdrop-blur-md transition-[width,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            expanded
              ? 'w-[276px] shadow-[12px_0_36px_rgba(0,0,0,0.22)]'
              : 'w-[72px]'
          }`}
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)'
          }}
        >
          <div
            ref={sidebarScrollRef}
            onScroll={(e) => {
              if (restoringSidebarScrollRef.current) return;
              const top = e.currentTarget.scrollTop;
              savedSidebarScrollTop = top;
              try {
                window.sessionStorage.setItem(SIDEBAR_SCROLL_STORAGE_KEY, String(top));
              } catch {
                // ignore storage errors
              }
            }}
            className="no-scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-4 space-y-3"
          >
            {/* Brand Header — fixed height & fixed logo X coordinate for zero hover shift */}
            <div className="border-b pb-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex h-9 items-center overflow-hidden">
                <Link
                  to={toStaff('/dashboard')}
                  onClick={() => setSidebarHovered(false)}
                  className="flex h-9 min-w-0 flex-1 items-center pl-[10px]"
                >
                  <BrandMark
                    storeName="Kampot Coffee"
                    compact
                    labelClassName={`whitespace-nowrap transition-opacity duration-150 ${
                      expanded ? 'opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                  />
                </Link>
                <span
                  title={staff.roleName ?? staff.roleKey ?? staff.role}
                  className={`mr-1 shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-bold tracking-wide transition-opacity duration-150 ${
                    expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                  }`}
                  style={{
                    backgroundColor: 'var(--accent-tint)',
                    color: 'var(--accent-primary)'
                  }}
                >
                  {roleLabel}
                </span>
              </div>
            </div>

            {/* Branch Workspace Selector — single unified pill (no nested borders) & fixed h-10 height */}
            {branches.length > 0 ? (
              <div
                className="flex h-10 w-full items-center overflow-hidden rounded-full border transition-colors duration-150"
                style={{
                  borderColor: isLocked ? 'var(--signal-preparing)' : 'var(--border-subtle)',
                  backgroundColor: isLocked ? 'var(--signal-preparing-bg)' : 'var(--bg-canvas)'
                }}
              >
                <span
                  title={`${roleLabel}${activeBranch ? ` · ${formatCompactBranchName(activeBranch.name)}` : ''}`}
                  className="flex h-10 w-[45px] shrink-0 items-center justify-center"
                  style={{
                    color: isLocked ? 'var(--signal-preparing)' : 'var(--accent-primary)'
                  }}
                >
                  {isLocked ? (
                    <Lock className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <MapPin className="h-4 w-4" aria-hidden="true" />
                  )}
                </span>
                <div
                  className={`flex min-w-0 flex-1 items-center gap-1 pr-1.5 transition-opacity duration-150 ${
                    expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                  }`}
                >
                  {isLocked ? (
                    <span
                      className="min-w-0 flex-1 truncate px-1 text-[0.8125rem] font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                      title={activeBranch?.name ?? 'Assigned Branch'}
                    >
                      {activeBranch ? formatCompactBranchName(activeBranch.name) : 'Assigned Branch'}
                    </span>
                  ) : (
                    <div className="min-w-0 flex-1">
                      <AnimatedSelect
                        size="sm"
                        variant="ghost"
                        searchable
                        menuWidthClass="w-[244px]"
                        searchPlaceholder="Find branch…"
                        aria-label="Workspace active branch"
                        value={activeBranchId}
                        onChange={setActiveBranchId}
                        options={branches.map((b) => ({
                          value: b.id,
                          label: formatCompactBranchName(b.name),
                          description: b.district
                        }))}
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={isRoleLocked}
                    onClick={toggleWorkspaceLock}
                    aria-label={
                      isRoleLocked
                        ? 'Assigned to this branch by admin'
                        : isLocked
                          ? 'Unlock workspace branch'
                          : 'Pin workspace to active branch'
                    }
                    title={
                      isRoleLocked
                        ? 'Assigned to this branch by admin'
                        : isLocked
                          ? 'Unlock workspace branch'
                          : 'Pin workspace to active branch'
                    }
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/10 disabled:cursor-default disabled:opacity-60"
                    style={{
                      backgroundColor: isLocked ? 'var(--bg-surface)' : 'transparent',
                      color: isLocked ? 'var(--signal-preparing)' : 'var(--text-secondary)'
                    }}
                  >
                    {isLocked ? (
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            ) : null}

            {/* Hover-to-Expand Navigation Groups — fixed w-[47px] icon rail prevents any hover movement */}
            <nav aria-label="Staff navigation" className="space-y-3">
              {navGroups.map((group, groupIndex) => (
                <div key={group.id} className="space-y-1">
                  <div className="relative flex h-6 items-center overflow-hidden px-3.5">
                    <span
                      className={`whitespace-nowrap text-[0.6875rem] font-bold uppercase tracking-[0.09em] transition-opacity duration-150 ${
                        expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                      }`}
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {group.title}
                    </span>
                    {!expanded && groupIndex > 0 ? (
                      <span
                        className="pointer-events-none absolute inset-x-3.5 h-px"
                        style={{ backgroundColor: 'var(--border-subtle)' }}
                      />
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          onClick={() => setSidebarHovered(false)}
                          title={!expanded ? item.label : undefined}
                          className="group flex h-10 w-full items-center overflow-hidden rounded-full text-[0.875rem] transition-colors duration-150 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] active:scale-[0.985]"
                          style={({ isActive }) => ({
                            backgroundColor: isActive ? 'var(--accent-tint)' : 'transparent',
                            color: isActive ? 'var(--accent-primary)' : 'var(--text-primary)',
                            opacity: isActive ? 1 : 0.86,
                            fontWeight: isActive ? 700 : 500
                          })}
                        >
                          <span className="flex h-10 w-[47px] shrink-0 items-center justify-center">
                            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                          </span>
                          <span
                            className={`min-w-0 flex-1 truncate whitespace-nowrap pr-3 transition-opacity duration-150 ${
                              expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                            }`}
                          >
                            {item.label}
                          </span>
                        </NavLink>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </div>

          {/* Compact 2-Row Footer — optimizes vertical nav space with zero hover shift */}
          <div
            className="shrink-0 space-y-1.5 border-t px-3 py-2.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Link
              to={toStore}
              onClick={() => setSidebarHovered(false)}
              title={!expanded ? t('staff.storefront_link') : undefined}
              className="flex h-9 w-full items-center overflow-hidden rounded-full text-[0.8125rem] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: 'var(--accent-primary)' }}
            >
              <span className="flex h-9 w-[47px] shrink-0 items-center justify-center">
                <Store className="h-4 w-4 shrink-0" aria-hidden="true" />
              </span>
              <span
                className={`min-w-0 flex-1 truncate whitespace-nowrap pr-3 transition-opacity duration-150 ${
                  expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                {t('staff.storefront_link')}
              </span>
            </Link>

            <div className="relative flex h-11 w-full items-center overflow-hidden rounded-full transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
              <button
                type="button"
                onClick={() => {
                  setSelfName(staff.displayName);
                  setSelfAvatarUrl(staff.avatarUrl ?? '');
                  setProfileModalOpen(true);
                }}
                className="flex h-11 w-full min-w-[47px] items-center overflow-hidden rounded-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                title="Edit your profile picture and display name"
              >
                <span className="flex h-11 w-[47px] shrink-0 items-center justify-center">
                  <UserAvatar name={staff.displayName || staff.email || 'S'} src={staff.avatarUrl} size="sm" />
                </span>
                <div
                  className={`min-w-0 flex-1 pr-[78px] transition-opacity duration-150 ${
                    expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                  }`}
                >
                  <div className="truncate whitespace-nowrap text-[0.8125rem] font-semibold leading-tight" style={{ color: 'var(--text-primary)' }}>
                    {staff.displayName}
                  </div>
                  <div className="truncate whitespace-nowrap text-[0.6875rem] leading-tight" style={{ color: 'var(--text-secondary)' }}>
                    {staff.email}
                  </div>
                </div>
              </button>

              <div
                className={`absolute right-1.5 top-1/2 z-10 flex -translate-y-1/2 items-center gap-1 transition-opacity duration-150 ${
                  expanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                <button
                  type="button"
                  onClick={toggleLocale}
                  aria-label="Switch language"
                  title={locale === 'en' ? 'Switch to Khmer (ខ្មែរ)' : 'Switch to English (EN)'}
                  className="inline-flex h-7 items-center justify-center rounded-full border px-2 text-[0.6875rem] font-bold transition-colors hover:bg-black/10 dark:hover:bg-white/15 cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-canvas)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  {locale === 'en' ? 'KH' : 'EN'}
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  aria-label={t('staff.sign_out')}
                  title={t('staff.sign_out')}
                  className="flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-black/10 dark:hover:bg-white/15 cursor-pointer"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </aside>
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
        title={t('staff.profile.title')}
        description={t('staff.profile.description')}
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
              {t('staff.profile.save')}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
