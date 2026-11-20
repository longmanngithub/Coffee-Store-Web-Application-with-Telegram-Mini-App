import { useQuery } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  Link2,
  MailCheck,
  Search,
  Send,
  ShoppingBag,
  Users,
  X
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  formatUsdCents,
  type AdminCustomerDto,
  type AdminCustomerPlatformFilter,
  type AuthMethodType
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { OrderStatusBadge } from '../../design-system/StatusBadge.js';
import { api } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

const PAGE_LIMIT = 25;

const PLATFORM_FILTERS: Array<{ value: AdminCustomerPlatformFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'web', label: 'Web' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'linked', label: 'Linked' }
];

const AUTH_METHOD_LABELS: Record<AuthMethodType, string> = {
  email: 'Email',
  google: 'Google',
  facebook: 'Facebook',
  telegram: 'Telegram'
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function AuthMethodBadges({ methods }: { methods: AuthMethodType[] }) {
  if (methods.length === 0) {
    return (
      <span className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        —
      </span>
    );
  }

  return (
    <div className="flex flex-wrap gap-1.5">
      {methods.map((method) => {
        const isTg = method === 'telegram';
        return (
          <span
            key={method}
            className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
            style={{
              backgroundColor: isTg ? 'var(--accent-tint)' : 'var(--bg-subtle)',
              color: isTg ? 'var(--accent-primary)' : 'var(--text-primary)'
            }}
          >
            {AUTH_METHOD_LABELS[method]}
          </span>
        );
      })}
    </div>
  );
}

function UserAvatar({ user }: { user: AdminCustomerDto }) {
  if (user.image) {
    return (
      <img
        src={user.image}
        alt={user.displayName}
        className="h-9 w-9 shrink-0 rounded-full object-cover"
      />
    );
  }
  return (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[0.75rem] font-bold"
      style={{
        backgroundColor: 'var(--accent-tint)',
        color: 'var(--accent-primary)'
      }}
      aria-hidden="true"
    >
      {getInitials(user.displayName)}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  sublabel,
  icon: Icon,
  accent
}: {
  label: string;
  value: number;
  sublabel: string;
  icon: typeof Users;
  accent?: string;
}) {
  return (
    <div className="surface-card rounded-3xl p-5">
      <div className="flex items-center justify-between">
        <span className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          {label}
        </span>
        <span
          className="flex h-9 w-9 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: accent ?? 'var(--text-primary)'
          }}
        >
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </div>
      <div className="tabular-nums mt-2 text-[1.75rem] font-extrabold tracking-tight">{value}</div>
      <div className="mt-1 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
        {sublabel}
      </div>
    </div>
  );
}

export function StaffUsersPage() {
  const { staff } = useStaffAuth();
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [platform, setPlatform] = useState<AdminCustomerPlatformFilter>('all');
  const [offset, setOffset] = useState(0);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const isAdmin = staff?.role === 'admin';

  const usersQuery = useQuery({
    queryKey: ['staff-customers', debouncedSearch, platform, offset],
    queryFn: () =>
      api.staffCustomers.list({
        search: debouncedSearch,
        platform,
        limit: PAGE_LIMIT,
        offset
      }),
    enabled: isAdmin
  });

  const detailQuery = useQuery({
    queryKey: ['staff-customer-detail', selectedUserId],
    queryFn: () => api.staffCustomers.get(selectedUserId!),
    enabled: isAdmin && Boolean(selectedUserId)
  });

  if (!isAdmin) {
    return (
      <ErrorBanner
        title="Administrator access required"
        message="Only Admin accounts can view registered platform users."
      />
    );
  }

  const summary = usersQuery.data?.summary ?? {
    totalCustomers: 0,
    webCount: 0,
    telegramCount: 0,
    linkedCount: 0
  };
  const users = usersQuery.data?.users ?? [];
  const total = usersQuery.data?.total ?? 0;
  const rangeStart = total === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(offset + users.length, total);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
            Registered Users
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            View all customers registered via Better Auth on Web and Telegram Mini App.
          </p>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Total Users"
          value={summary.totalCustomers}
          sublabel="All registered customer profiles"
          icon={Users}
          accent="var(--accent-primary)"
        />
        <SummaryCard
          label="Web Accounts"
          value={summary.webCount}
          sublabel="Authenticated via Better Auth"
          icon={Globe}
          accent="var(--price-accent)"
        />
        <SummaryCard
          label="Telegram Users"
          value={summary.telegramCount}
          sublabel="Authenticated via Mini App"
          icon={Send}
          accent="var(--accent-primary)"
        />
        <SummaryCard
          label="Linked Accounts"
          value={summary.linkedCount}
          sublabel="Synced Web + Telegram profiles"
          icon={Link2}
          accent="var(--signal-ready)"
        />
      </div>

      {/* Search & Platform Filters */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search users"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name, email, or @telegram…"
            className="min-h-[42px] w-full rounded-xl border pl-10 pr-9 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
          {searchInput ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearchInput('')}
              className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div
          className="inline-flex rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
          role="group"
          aria-label="Filter users by platform"
        >
          {PLATFORM_FILTERS.map((f) => {
            const active = platform === f.value;
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPlatform(f.value);
                  setOffset(0);
                }}
                className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {usersQuery.isError ? (
        <ErrorBanner
          title="Unable to load users"
          message={usersQuery.error instanceof Error ? usersQuery.error.message : 'Please retry.'}
        />
      ) : null}

      {usersQuery.isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-20 animate-pulse rounded-2xl"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            />
          ))}
        </div>
      ) : users.length === 0 ? (
        <EmptyState
          title="No matching users"
          message={
            debouncedSearch || platform !== 'all'
              ? 'Try clearing your search or changing the platform filter.'
              : 'Registered customers from Web and Telegram Mini App will appear here.'
          }
        />
      ) : (
        <>
          {/* Desktop Table */}
          <div className="surface-card hidden overflow-hidden rounded-3xl md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[0.875rem]">
                <thead>
                  <tr
                    className="border-b text-[0.75rem] font-semibold uppercase tracking-wide"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <th className="px-5 py-3.5">User</th>
                    <th className="px-4 py-3.5">Contact</th>
                    <th className="px-4 py-3.5">Auth Methods</th>
                    <th className="px-4 py-3.5 text-right">Orders</th>
                    <th className="px-4 py-3.5 text-right">Total Spent</th>
                    <th className="px-4 py-3.5">Joined</th>
                    <th className="px-5 py-3.5 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {users.map((u) => (
                    <tr
                      key={u.id}
                      className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <UserAvatar user={u} />
                          <div className="min-w-0">
                            <div className="truncate font-semibold">{u.displayName}</div>
                            {u.phone ? (
                              <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                                {u.phone}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="space-y-0.5">
                          {u.email ? (
                            <div className="flex items-center gap-1.5">
                              <span className="truncate">{u.email}</span>
                              {u.emailVerified ? (
                                <MailCheck
                                  className="h-3.5 w-3.5 shrink-0"
                                  style={{ color: 'var(--signal-ready)' }}
                                  aria-label="Email verified"
                                />
                              ) : null}
                            </div>
                          ) : null}
                          {u.hasTelegramAccount ? (
                            <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                              {u.telegramUsername
                                ? `@${u.telegramUsername}`
                                : `Telegram #${u.telegramUserId}`}
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <AuthMethodBadges methods={u.authMethods} />
                      </td>
                      <td className="tabular-nums px-4 py-3.5 text-right font-semibold">
                        {u.ordersCount}
                      </td>
                      <td
                        className="tabular-nums px-4 py-3.5 text-right font-bold"
                        style={{ color: 'var(--price-accent)' }}
                      >
                        {formatUsdCents(u.totalSpentCents)}
                      </td>
                      <td
                        className="whitespace-nowrap px-4 py-3.5 text-[0.8125rem]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {formatDateShort(u.createdAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setSelectedUserId(u.id)}
                        >
                          View
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="space-y-3 md:hidden">
            {users.map((u) => (
              <div key={u.id} className="surface-card space-y-3 rounded-2xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar user={u} />
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{u.displayName}</div>
                      {u.email ? (
                        <div
                          className="truncate text-[0.8125rem]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {u.email}
                        </div>
                      ) : null}
                      {u.hasTelegramAccount ? (
                        <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                          {u.telegramUsername
                            ? `@${u.telegramUsername}`
                            : `Telegram #${u.telegramUserId}`}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setSelectedUserId(u.id)}>
                    View
                  </Button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <AuthMethodBadges methods={u.authMethods} />
                  <div className="tabular-nums text-[0.8125rem] font-semibold">
                    {u.ordersCount} {u.ordersCount === 1 ? 'order' : 'orders'} ·{' '}
                    <span style={{ color: 'var(--price-accent)' }}>
                      {formatUsdCents(u.totalSpentCents)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-[0.8125rem]">
            <span style={{ color: 'var(--text-secondary)' }}>
              Showing {rangeStart}–{rangeEnd} of {total} users
            </span>
            {total > PAGE_LIMIT ? (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Previous</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={offset + PAGE_LIMIT >= total}
                  onClick={() => setOffset(offset + PAGE_LIMIT)}
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}

      {/* Read-Only Customer Profile & Order History Modal */}
      <ModalDialog
        open={Boolean(selectedUserId)}
        onOpenChange={(open) => {
          if (!open) setSelectedUserId(null);
        }}
        title={detailQuery.data?.user.displayName ?? 'Customer Profile'}
        description="Read-only customer registration details and pickup order history."
        maxWidthClass="max-w-2xl"
      >
        {detailQuery.isLoading ? (
          <div className="space-y-3 py-4">
            <div
              className="h-24 animate-pulse rounded-2xl"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            />
            <div
              className="h-32 animate-pulse rounded-2xl"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            />
          </div>
        ) : detailQuery.isError ? (
          <ErrorBanner
            message={
              detailQuery.error instanceof Error
                ? detailQuery.error.message
                : 'Unable to load customer details.'
            }
          />
        ) : detailQuery.data ? (
          <div className="space-y-5">
            <div
              className="grid grid-cols-1 gap-3 rounded-2xl border p-4 text-[0.875rem] sm:grid-cols-2"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Email
                </div>
                <div className="font-medium">
                  {detailQuery.data.user.email
                    ? `${detailQuery.data.user.email}${
                        detailQuery.data.user.emailVerified ? ' (Verified)' : ' (Unverified)'
                      }`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Telegram
                </div>
                <div className="font-medium">
                  {detailQuery.data.user.hasTelegramAccount
                    ? `${
                        detailQuery.data.user.telegramUsername
                          ? `@${detailQuery.data.user.telegramUsername}`
                          : `ID ${detailQuery.data.user.telegramUserId}`
                      } · ${
                        detailQuery.data.user.allowsWriteToPm ? 'DM Allowed' : 'DM Not Granted'
                      }`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Phone
                </div>
                <div className="font-medium">{detailQuery.data.user.phone ?? '—'}</div>
              </div>
              <div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Joined
                </div>
                <div className="font-medium">{formatDateTime(detailQuery.data.user.createdAt)}</div>
              </div>
              <div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Auth Methods
                </div>
                <div className="mt-1">
                  <AuthMethodBadges methods={detailQuery.data.user.authMethods} />
                </div>
              </div>
              <div>
                <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  Lifetime Spend
                </div>
                <div
                  className="tabular-nums text-[1rem] font-bold"
                  style={{ color: 'var(--price-accent)' }}
                >
                  {formatUsdCents(detailQuery.data.user.totalSpentCents)} (
                  {detailQuery.data.user.paidOrdersCount} paid / {detailQuery.data.user.ordersCount}{' '}
                  total)
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[1rem] font-semibold">
                  <ShoppingBag className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
                  <span>Order History</span>
                </h2>
                <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  {detailQuery.data.orders.length}{' '}
                  {detailQuery.data.orders.length === 1 ? 'order' : 'orders'}
                </span>
              </div>

              {detailQuery.data.orders.length === 0 ? (
                <p className="py-4 text-center text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                  No pickup orders placed by this user yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {detailQuery.data.orders.map((order) => (
                    <div
                      key={order.id}
                      className="rounded-2xl border p-3.5 space-y-1.5"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-canvas)'
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-ticket text-[0.875rem] font-bold">
                            {order.orderNumber}
                          </span>
                          <OrderStatusBadge status={order.status} />
                          <span
                            className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                            style={{
                              backgroundColor: 'var(--bg-subtle)',
                              color: 'var(--text-secondary)'
                            }}
                          >
                            {order.sourcePlatform}
                          </span>
                        </div>
                        <span
                          className="tabular-nums text-[0.875rem] font-bold"
                          style={{ color: 'var(--price-accent)' }}
                        >
                          {formatUsdCents(order.totalCents)}
                        </span>
                      </div>
                      <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                        {order.items.map((item) => `${item.quantity}× ${item.productName}`).join(', ')}
                      </div>
                      <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                        {formatDateTime(order.createdAt)}
                        {order.pickupLocationName ? ` · ${order.pickupLocationName}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  );
}
