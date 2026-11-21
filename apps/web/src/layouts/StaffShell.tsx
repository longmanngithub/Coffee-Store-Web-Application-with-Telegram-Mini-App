import {
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Settings,
  SlidersHorizontal,
  Users,
  UtensilsCrossed
} from 'lucide-react';
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { BrandMark } from '../design-system/BrandMark.js';
import { Button } from '../design-system/Button.js';
import { useStaffAuth } from '../features/staff/StaffAuthContext.js';
import { useStaffOrderStream } from '../lib/useOrderEvents.js';

export function StaffShell() {
  const { staff, isLoading, logout } = useStaffAuth();
  const location = useLocation();
  useStaffOrderStream(Boolean(staff));

  if (isLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-[0.9375rem]">
        Loading Staff Portal…
      </div>
    );
  }

  if (!staff) {
    return <Navigate to="/staff/login" replace />;
  }

  const navItems = [
    { to: '/staff/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/staff/orders', label: 'Live Orders', icon: ClipboardList },
    { to: '/staff/availability', label: 'Availability', icon: SlidersHorizontal },
    ...(staff.role === 'admin'
      ? [
          { to: '/staff/menu', label: 'Menu & Pricing', icon: UtensilsCrossed },
          { to: '/staff/users', label: 'Users', icon: Users },
          { to: '/staff/settings', label: 'Store Settings', icon: Settings }
        ]
      : [])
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
            <Link to="/staff/orders">
              <BrandMark storeName="Kampot Coffee" compact />
            </Link>
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold uppercase tracking-wide"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              {staff.role === 'admin' ? 'Admin' : 'Barista'}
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
              to="/"
              className="text-[0.8125rem] font-medium underline-offset-4 hover:underline"
              style={{ color: 'var(--accent-primary)' }}
            >
              View Customer Storefront
            </Link>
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
      <div className="flex flex-1 flex-col">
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
          className="flex-1 p-4 sm:p-6 lg:p-8"
          style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom))' }}
        >
          <div key={location.pathname} className="animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
