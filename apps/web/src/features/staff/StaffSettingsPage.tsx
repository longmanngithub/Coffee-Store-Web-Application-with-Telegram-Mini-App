import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  LayoutGrid,
  MapPin,
  Pencil,
  QrCode,
  Search,
  Store,
  UserPlus,
  Users,
  X
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PickupLocationDto, StaffRole } from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox, ToggleSwitch } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { Skeleton, StaffSettingsSkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import { StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

type SettingsPane = 'all' | 'brand' | 'integrations' | 'staff' | 'branches';

export function StaffSettingsPage() {
  const { staff } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get()
  });

  const usersQuery = useQuery({
    queryKey: ['staff-users'],
    queryFn: async () => (await api.staffUsers.list()).users,
    enabled: staff?.role === 'admin'
  });

  const cutluyUsageQuery = useQuery({
    queryKey: ['cutluy-usage'],
    queryFn: () => api.payments.cutluyUsage(),
    enabled: staff?.role === 'admin',
    staleTime: 30_000
  });

  const [activePane, setActivePane] = useState<SettingsPane>('all');
  const [branchSearch, setBranchSearch] = useState('');
  const [branchDistrictFilter, setBranchDistrictFilter] = useState('all');
  const [branchStatusFilter, setBranchStatusFilter] = useState<'all' | 'open' | 'closed'>('all');

  const [storeName, setStoreName] = useState('');
  const [tagline, setTagline] = useState('');
  const [isOpen, setIsOpen] = useState(true);

  const [newStaffOpen, setNewStaffOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<StaffRole>('staff');
  const [newPassword, setNewPassword] = useState('');
  const [newScopeMode, setNewScopeMode] = useState<'all_branches' | 'selected_branches'>('all_branches');
  const [newBranchIds, setNewBranchIds] = useState<string[]>([]);
  const [newStaffError, setNewStaffError] = useState<string | null>(null);
  const [editingStaffBranch, setEditingStaffBranch] = useState<{
    id: string;
    displayName: string;
    branchScopeMode: 'all_branches' | 'selected_branches';
    branchIds: string[];
  } | null>(null);
  const [staffBranchFilter, setStaffBranchFilter] = useState('');
  const [disableTarget, setDisableTarget] = useState<{ id: string; displayName: string } | null>(
    null
  );
  const [confirmPauseOpen, setConfirmPauseOpen] = useState(false);

  const [editingLocation, setEditingLocation] = useState<PickupLocationDto | null>(null);
  const [branchName, setBranchName] = useState('');
  const [branchDistrict, setBranchDistrict] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [branchHours, setBranchHours] = useState('');
  const [branchInstructions, setBranchInstructions] = useState('');
  const [branchIsOpen, setBranchIsOpen] = useState(true);
  const [branchError, setBranchError] = useState<string | null>(null);

  useEffect(() => {
    const s = storeQuery.data?.store;
    if (s) {
      setStoreName(s.storeName);
      setTagline(s.tagline);
      setIsOpen(s.isOpen);
    }
  }, [storeQuery.data?.store]);

  const locations = storeQuery.data?.locations ?? [];
  const districts = useMemo(() => {
    const set = new Set<string>();
    for (const loc of locations) {
      if (loc.district) set.add(loc.district);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [locations]);

  const filteredLocations = useMemo(() => {
    const q = branchSearch.trim().toLowerCase();
    return locations.filter((loc) => {
      if (branchDistrictFilter !== 'all' && loc.district !== branchDistrictFilter) return false;
      if (branchStatusFilter === 'open' && !loc.isOpen) return false;
      if (branchStatusFilter === 'closed' && loc.isOpen) return false;
      if (!q) return true;
      return (
        loc.name.toLowerCase().includes(q) ||
        loc.district.toLowerCase().includes(q) ||
        loc.address.toLowerCase().includes(q)
      );
    });
  }, [locations, branchSearch, branchDistrictFilter, branchStatusFilter]);

  const openBranchCount = useMemo(() => locations.filter((l) => l.isOpen).length, [locations]);

  const branchesScroll = useInfiniteScroll(filteredLocations, {
    initialCount: 16,
    step: 16,
    resetKey: `${activePane}:${branchDistrictFilter}:${branchStatusFilter}:${branchSearch.trim().toLowerCase()}`
  });

  const updateStoreMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.store.update>[0]) => api.store.update(payload),
    onSuccess: (res) => {
      qc.setQueryData(
        ['store'],
        (prev: { store: typeof res.store; locations: PickupLocationDto[] } | undefined) => ({
          store: res.store,
          locations: prev?.locations ?? []
        })
      );
      showToast('Store settings saved');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Save failed.', 'error');
    }
  });

  const toggleLocationMutation = useMutation({
    mutationFn: ({ id, isOpen: nextOpen }: { id: string; isOpen: boolean }) =>
      api.locations.update(id, { isOpen: nextOpen }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['store'] });
      showToast(`${res.location.name} is now ${res.location.isOpen ? 'Open' : 'Closed'}`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update location.', 'error');
    }
  });

  const updateLocationMutation = useMutation({
    mutationFn: ({
      id,
      payload
    }: {
      id: string;
      payload: Parameters<typeof api.locations.update>[1];
    }) => api.locations.update(id, payload),
    onSuccess: (res) => {
      setEditingLocation(null);
      setBranchError(null);
      void qc.invalidateQueries({ queryKey: ['store'] });
      showToast(`Saved ${res.location.name}`);
    },
    onError: (err) => {
      setBranchError(err instanceof ApiClientError ? err.message : 'Unable to save branch.');
    }
  });

  function openEditBranch(loc: PickupLocationDto) {
    setEditingLocation(loc);
    setBranchName(loc.name);
    setBranchDistrict(loc.district);
    setBranchAddress(loc.address);
    setBranchHours(loc.operatingHoursText);
    setBranchInstructions(loc.pickupInstructions);
    setBranchIsOpen(loc.isOpen);
    setBranchError(null);
  }

  const syncTelegramCommandsMutation = useMutation({
    mutationFn: () => api.staffTelegram.syncCommands(),
    onSuccess: (res) => {
      showToast(`Synced ${res.commands.length} Telegram Bot commands`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Telegram sync failed.', 'error');
    }
  });

  const createStaffMutation = useMutation({
    mutationFn: () =>
      api.staffUsers.create({
        email: newEmail.trim(),
        displayName: newName.trim(),
        role: newRole,
        password: newPassword,
        branchScopeMode: newScopeMode,
        branchIds: newScopeMode === 'selected_branches' ? newBranchIds : []
      }),
    onSuccess: () => {
      showToast('Staff account created');
      setNewStaffOpen(false);
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setNewScopeMode('all_branches');
      setNewBranchIds([]);
      setNewStaffError(null);
      void qc.invalidateQueries({ queryKey: ['staff-users'] });
      void qc.invalidateQueries({ queryKey: ['staff-roles'] });
    },
    onError: (err) => {
      setNewStaffError(err instanceof ApiClientError ? err.message : 'Unable to create user.');
    }
  });

  const updateStaffMutation = useMutation({
    mutationFn: ({
      id,
      ...payload
    }: {
      id: string;
      isActive?: boolean;
      branchScopeMode?: 'all_branches' | 'selected_branches';
      branchIds?: string[];
    }) => api.staffUsers.update(id, payload),
    onSuccess: () => {
      setDisableTarget(null);
      setEditingStaffBranch(null);
      showToast('Staff account updated');
      void qc.invalidateQueries({ queryKey: ['staff-users'] });
      void qc.invalidateQueries({ queryKey: ['staff-roles'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update user.', 'error');
    }
  });

  if (staff?.role !== 'admin') {
    return (
      <ErrorBanner
        title="Administrator access required"
        message="Only Admin accounts can modify store settings or manage staff accounts."
      />
    );
  }

  if (storeQuery.isLoading) {
    return <StaffSettingsSkeleton />;
  }

  const panes: Array<{ key: SettingsPane; label: string; icon: typeof Store }> = [
    { key: 'all', label: 'All Settings', icon: LayoutGrid },
    { key: 'brand', label: 'Brand & Ordering', icon: Store },
    { key: 'integrations', label: 'CutLuy & Bot', icon: QrCode },
    { key: 'staff', label: `Staff (${usersQuery.data?.length ?? 0})`, icon: Users },
    { key: 'branches', label: `Branches (${locations.length})`, icon: MapPin }
  ];

  const brandSection = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        updateStoreMutation.mutate({
          storeName: storeName.trim(),
          tagline: tagline.trim(),
          isOpen
        });
      }}
      className="surface-card space-y-4 rounded-3xl p-5"
    >
      <div
        className="flex flex-wrap items-center justify-between gap-4 border-b pb-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div>
          <div className="font-semibold">Storewide Ordering</div>
          <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            {isOpen
              ? 'Active. Individual branch Open/Closed status controls checkout availability.'
              : 'Paused. Checkout is temporarily disabled across every branch on Web and Telegram.'}
          </div>
        </div>
        <Button
          type="button"
          variant={isOpen ? 'destructive' : 'primary'}
          size="sm"
          onClick={() => {
            if (isOpen) {
              setConfirmPauseOpen(true);
            } else {
              setIsOpen(true);
              updateStoreMutation.mutate({ isOpen: true });
            }
          }}
        >
          {isOpen ? 'Pause All Ordering' : 'Resume Ordering'}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="store-name" className="block text-[0.8125rem] font-semibold">
            Brand Name
          </label>
          <input
            id="store-name"
            type="text"
            required
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="store-tagline" className="block text-[0.8125rem] font-semibold">
            Storefront Tagline
          </label>
          <input
            id="store-tagline"
            type="text"
            required
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          type="submit"
          loading={updateStoreMutation.isPending}
          loadingLabel="Saving…"
        >
          Save Brand Settings
        </Button>
      </div>
    </form>
  );

  const integrationsSection = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
      {/* CutLuy KHQR 30-Day Quota */}
      <section className="surface-card flex flex-col justify-between space-y-3 rounded-3xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              <QrCode className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[1rem] font-semibold">CutLuy KHQR Payment Quota</h2>
              <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                Real Bakong KHQR (USD) transactions alongside Stripe Sandbox.
              </p>
            </div>
          </div>
          {cutluyUsageQuery.data?.configured ? (
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold uppercase"
              style={{
                backgroundColor: 'var(--accent-tint)',
                color: 'var(--accent-primary)'
              }}
            >
              {cutluyUsageQuery.data.plan ?? 'free'} plan
            </span>
          ) : (
            <span
              className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                color: 'var(--text-secondary)'
              }}
            >
              Not configured
            </span>
          )}
        </div>

        {cutluyUsageQuery.isLoading ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-4 w-36 rounded-md" />
              <Skeleton className="h-3.5 w-24 rounded-md" />
            </div>
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        ) : cutluyUsageQuery.isError ? (
          <p className="text-[0.8125rem]" style={{ color: 'var(--signal-danger)' }}>
            Unable to read CutLuy /v1/usage quota right now.
          </p>
        ) : cutluyUsageQuery.data?.configured ? (
          (() => {
            const limit = Math.max(1, cutluyUsageQuery.data.limit ?? 50);
            const used = Math.max(0, cutluyUsageQuery.data.used ?? 0);
            const remaining = Math.max(0, cutluyUsageQuery.data.remaining ?? limit - used);
            const pct = Math.min(100, Math.round((used / limit) * 100));
            const startLabel = cutluyUsageQuery.data.periodStart
              ? new Date(cutluyUsageQuery.data.periodStart).toLocaleDateString()
              : null;
            const endLabel = cutluyUsageQuery.data.periodEnd
              ? new Date(cutluyUsageQuery.data.periodEnd).toLocaleDateString()
              : null;

            return (
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8125rem]">
                  <span className="tabular-nums font-semibold">
                    {used} / {limit} used ({remaining} remaining)
                  </span>
                  {startLabel && endLabel ? (
                    <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                      {startLabel} – {endLabel}
                    </span>
                  ) : null}
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${pct}%`,
                      backgroundColor:
                        remaining <= 5 ? 'var(--signal-danger)' : 'var(--accent-primary)'
                    }}
                  />
                </div>
                {remaining === 0 ? (
                  <p className="text-[0.8125rem]" style={{ color: 'var(--signal-preparing)' }}>
                    Free-tier quota reached — customers are guided to Stripe Sandbox automatically.
                  </p>
                ) : null}
              </div>
            );
          })()
        ) : (
          <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            Set <code>CUTLUY_API_KEY</code> and <code>CUTLUY_WEBHOOK_SECRET</code> in environment variables to enable live CutLuy KHQR payments.
          </p>
        )}
      </section>

      {/* Telegram Bot Commands Sync */}
      <section className="surface-card flex flex-col justify-between gap-4 rounded-3xl p-5">
        <div className="flex items-start gap-3">
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl"
            style={{
              backgroundColor: 'var(--accent-tint)',
              color: 'var(--accent-primary)'
            }}
          >
            <Bot className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-[1rem] font-semibold">Kampot Coffee Telegram Bot Commands</h2>
            <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Register /start, /menu, /orders, /status, /locations, /hours, and /help with Telegram Bot API.
            </p>
          </div>
        </div>
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="secondary"
            loading={syncTelegramCommandsMutation.isPending}
            loadingLabel="Syncing…"
            onClick={() => syncTelegramCommandsMutation.mutate()}
          >
            Sync Bot Commands
          </Button>
        </div>
      </section>
    </div>
  );

  const staffSection = (
    <section className="surface-card flex flex-col space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <h2 className="text-[1.0625rem] font-semibold">Staff Accounts</h2>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setNewStaffOpen(true)}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          <span>Add Staff Member</span>
        </Button>
      </div>

      <div className="max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
        {usersQuery.data?.map((u, idx) => (
          <div
            key={u.id}
            className="animate-card-reveal flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
            style={{
              animationDelay: `${Math.min(idx, 8) * 35}ms`,
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)'
            }}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-semibold">{u.displayName}</span>
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  {u.roleName ?? (u.roleKey ? u.role : 'Unassigned')}
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                  style={{
                    backgroundColor:
                      u.branchScopeMode === 'selected_branches'
                        ? 'var(--signal-preparing-bg)'
                        : 'var(--accent-tint)',
                    color:
                      u.branchScopeMode === 'selected_branches'
                        ? 'var(--signal-preparing)'
                        : 'var(--accent-primary)'
                  }}
                >
                  {u.branchScopeMode === 'selected_branches'
                    ? `Locked (${u.branchIds?.length ?? 0} branch${(u.branchIds?.length ?? 0) === 1 ? '' : 'es'})`
                    : 'All branches'}
                </span>
                {!u.isActive ? (
                  <span className="text-[0.75rem] font-semibold" style={{ color: 'var(--signal-danger)' }}>
                    Disabled
                  </span>
                ) : null}
              </div>
              <div className="truncate text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                {u.email}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setStaffBranchFilter('');
                  setEditingStaffBranch({
                    id: u.id,
                    displayName: u.displayName,
                    branchScopeMode: u.branchScopeMode ?? 'all_branches',
                    branchIds: [...(u.branchIds ?? [])]
                  });
                }}
              >
                Branches
              </Button>
              {u.id !== staff.id ? (
                <Button
                  size="sm"
                  variant={u.isActive ? 'secondary' : 'primary'}
                  onClick={() => {
                    if (u.isActive) {
                      setDisableTarget({ id: u.id, displayName: u.displayName });
                    } else {
                      updateStaffMutation.mutate({ id: u.id, isActive: true });
                    }
                  }}
                >
                  {u.isActive ? 'Disable' : 'Activate'}
                </Button>
              ) : (
                <span className="text-[0.75rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Current session
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );

  const branchesSection = (
    <section className="surface-card space-y-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <MapPin className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <h2 className="text-[1.125rem] font-semibold">Branches &amp; Pickup Counters</h2>
          <span
            className="tabular-nums rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)'
            }}
          >
            {openBranchCount} / {locations.length} open
          </span>
        </div>

        <span className="tabular-nums text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
          Showing {filteredLocations.length} of {locations.length} branches
        </span>
      </div>

      {/* Instant Branch Search & Filters */}
      <div className="flex flex-col gap-2.5 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={branchSearch}
            onChange={(e) => setBranchSearch(e.target.value)}
            placeholder="Search branches by name, district, or street…"
            aria-label="Search branches"
            className="min-h-[40px] w-full rounded-full pl-10 pr-9 text-[0.875rem]"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-primary)'
            }}
          />
          {branchSearch ? (
            <button
              type="button"
              onClick={() => setBranchSearch('')}
              aria-label="Clear branch search"
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full p-1"
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            role="group"
            aria-label="Branch status filter"
          >
            {(['all', 'open', 'closed'] as const).map((statusKey) => {
              const selected = branchStatusFilter === statusKey;
              return (
                <button
                  key={statusKey}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setBranchStatusFilter(statusKey)}
                  className="min-h-[32px] rounded-full px-3 text-[0.75rem] font-semibold capitalize transition-colors cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--bg-surface)' : 'transparent',
                    color: selected ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {statusKey}
                </button>
              );
            })}
          </div>

          <div className="w-44">
            <SelectField
              aria-label="Filter by district"
              value={branchDistrictFilter}
              onChange={(e) => setBranchDistrictFilter(e.target.value)}
            >
              <option value="all">All Districts ({districts.length})</option>
              {districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </SelectField>
          </div>
        </div>
      </div>

      {!isOpen ? (
        <div
          className="rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{
            backgroundColor: 'var(--signal-danger-bg)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--signal-danger)'
          }}
        >
          Storewide ordering is paused — all branches are temporarily unavailable at checkout until resumed above.
        </div>
      ) : null}

      <div
        className={
          activePane === 'all'
            ? 'max-h-[460px] overflow-y-auto pr-1'
            : undefined
        }
      >
        {filteredLocations.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed p-6 text-center text-[0.875rem]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            No branches match your search or filter.
          </div>
        ) : (
          <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {branchesScroll.visibleItems.map((loc, idx) => (
              <div
                key={loc.id}
                className="animate-card-reveal flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                style={{
                  animationDelay: `${Math.min(idx, 10) * 25}ms`,
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)'
                }}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold">{loc.name}</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
                      style={{
                        backgroundColor: loc.isOpen
                          ? 'var(--signal-ready-bg)'
                          : 'var(--signal-danger-bg)',
                        color: loc.isOpen ? 'var(--signal-ready)' : 'var(--signal-danger)'
                      }}
                    >
                      {loc.isOpen ? 'Open' : 'Closed'}
                    </span>
                  </div>
                  <div className="line-clamp-2 text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                    {loc.district} · {loc.address} · {loc.operatingHoursText}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openEditBranch(loc)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </Button>
                  <Button
                    size="sm"
                    variant={loc.isOpen ? 'secondary' : 'primary'}
                    loading={
                      toggleLocationMutation.isPending &&
                      toggleLocationMutation.variables?.id === loc.id
                    }
                    onClick={() =>
                      toggleLocationMutation.mutate({ id: loc.id, isOpen: !loc.isOpen })
                    }
                  >
                    {loc.isOpen ? 'Close Branch' : 'Open Branch'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <InfiniteScrollSentinel
            hasMore={branchesScroll.hasMore}
            remainingCount={branchesScroll.remainingCount}
            sentinelRef={branchesScroll.sentinelRef}
            onLoadMore={branchesScroll.loadMore}
            itemLabel="branches"
          />
          </>
        )}
      </div>
    </section>
  );

  return (
    <div className="w-full space-y-6">
      {/* Header & Sticky Apple-Style Settings Toolbar */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-[1.625rem] font-extrabold tracking-tight">
              Store Settings &amp; Team
            </h1>
            <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
              Manage brand identity, CutLuy KHQR quota, Telegram Bot, staff accounts, and branches.
            </p>
          </div>
          <StoreOpenBadge isOpen={isOpen} />
        </div>

        {/* Non-scrolling Segmented Pane Switcher */}
        <div
          role="tablist"
          aria-label="Settings sections"
          className="no-scrollbar flex items-center gap-1.5 overflow-x-auto rounded-2xl p-1.5"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
        >
          {panes.map((pane) => {
            const Icon = pane.icon;
            const selected = activePane === pane.key;
            return (
              <button
                key={pane.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActivePane(pane.key)}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-[0.8125rem] font-semibold transition-all duration-200 active:scale-95 cursor-pointer"
                style={{
                  backgroundColor: selected ? 'var(--bg-surface)' : 'transparent',
                  color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: selected ? 'var(--shadow-card)' : 'none'
                }}
              >
                <Icon
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: selected ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
                  aria-hidden="true"
                />
                <span>{pane.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Pane Content */}
      {activePane === 'all' ? (
        <div key="all" className="animate-tab-panel space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="space-y-6 lg:col-span-7">
              {brandSection}
              {integrationsSection}
            </div>
            <div className="lg:col-span-5">{staffSection}</div>
          </div>
          {branchesSection}
        </div>
      ) : activePane === 'brand' ? (
        <div key="brand" className="animate-tab-panel">
          {brandSection}
        </div>
      ) : activePane === 'integrations' ? (
        <div key="integrations" className="animate-tab-panel">
          {integrationsSection}
        </div>
      ) : activePane === 'staff' ? (
        <div key="staff" className="animate-tab-panel">
          {staffSection}
        </div>
      ) : (
        <div key="branches" className="animate-tab-panel">
          {branchesSection}
        </div>
      )}

      <ModalDialog
        open={confirmPauseOpen}
        onOpenChange={setConfirmPauseOpen}
        title="Pause All Ordering?"
        description="This immediately pauses checkout across every Kampot Coffee branch on both Web and Telegram. Customers will not be able to place new pickup orders until you resume ordering."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setConfirmPauseOpen(false)}>
            Keep Ordering Open
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={updateStoreMutation.isPending}
            loadingLabel="Pausing…"
            onClick={() => {
              setIsOpen(false);
              setConfirmPauseOpen(false);
              updateStoreMutation.mutate({ isOpen: false });
            }}
          >
            Confirm Pause All
          </Button>
        </div>
      </ModalDialog>

      <ModalDialog
        open={Boolean(disableTarget)}
        onOpenChange={(open) => {
          if (!open) setDisableTarget(null);
        }}
        title={disableTarget ? `Disable ${disableTarget.displayName}?` : 'Disable Staff Account'}
        description="This immediately prevents the staff member from signing in to the staff portal. You can reactivate them anytime."
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={() => setDisableTarget(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={updateStaffMutation.isPending}
            loadingLabel="Disabling…"
            onClick={() => {
              if (disableTarget) {
                updateStaffMutation.mutate({ id: disableTarget.id, isActive: false });
              }
            }}
          >
            Confirm Disable
          </Button>
        </div>
      </ModalDialog>

      <ModalDialog
        open={newStaffOpen}
        onOpenChange={setNewStaffOpen}
        title="Add Staff Member"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createStaffMutation.mutate();
          }}
          className="space-y-4"
        >
          {newStaffError ? <ErrorBanner message={newStaffError} /> : null}

          <div className="space-y-1">
            <label htmlFor="new-staff-name" className="block text-[0.8125rem] font-semibold">
              Display Name
            </label>
            <input
              id="new-staff-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="new-staff-email" className="block text-[0.8125rem] font-semibold">
              Email
            </label>
            <input
              id="new-staff-email"
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="new-staff-role" className="block text-[0.8125rem] font-semibold">
                Role
              </label>
              <SelectField
                id="new-staff-role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as StaffRole)}
              >
                <option value="staff">Barista (Staff)</option>
                <option value="admin">Admin (Owner)</option>
              </SelectField>
            </div>

            <div className="space-y-1">
              <label htmlFor="new-staff-pw" className="block text-[0.8125rem] font-semibold">
                Password
              </label>
              <input
                id="new-staff-pw"
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 10 chars, upper/lower/number/symbol"
                className="h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-[0.8125rem] font-semibold">Branch Assignment</label>
            <AnimatedSelect
              aria-label="New staff branch assignment"
              value={newScopeMode}
              onChange={(v) => setNewScopeMode(v as 'all_branches' | 'selected_branches')}
              options={[
                { value: 'all_branches', label: 'All Branches' },
                { value: 'selected_branches', label: 'Lock to Specific Branch(es)' }
              ]}
            />
            {newScopeMode === 'selected_branches' ? (
              <div
                className="max-h-36 space-y-1.5 overflow-y-auto rounded-xl border p-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {locations.map((loc) => (
                  <Checkbox
                    key={loc.id}
                    checked={newBranchIds.includes(loc.id)}
                    label={loc.name}
                    onChange={(checked) =>
                      setNewBranchIds((prev) =>
                        checked ? [...prev, loc.id] : prev.filter((id) => id !== loc.id)
                      )
                    }
                  />
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setNewStaffOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={newScopeMode === 'selected_branches' && newBranchIds.length === 0}
              loading={createStaffMutation.isPending}
              loadingLabel="Creating…"
            >
              Create Account
            </Button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(editingStaffBranch)}
        onOpenChange={(open) => {
          if (!open) setEditingStaffBranch(null);
        }}
        title={
          editingStaffBranch
            ? `Branch Lock · ${editingStaffBranch.displayName}`
            : 'Branch Assignment'
        }
        description="Assign this staff account to specific branch(es) or allow access across all branches."
      >
        {editingStaffBranch ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-[0.8125rem] font-semibold">Access Mode</label>
              <AnimatedSelect
                aria-label="Staff branch access mode"
                value={editingStaffBranch.branchScopeMode}
                onChange={(v) =>
                  setEditingStaffBranch((prev) =>
                    prev
                      ? { ...prev, branchScopeMode: v as 'all_branches' | 'selected_branches' }
                      : null
                  )
                }
                options={[
                  { value: 'all_branches', label: 'All Branches (Unlocked)' },
                  { value: 'selected_branches', label: 'Locked to Specific Branch(es)' }
                ]}
              />
            </div>

            {editingStaffBranch.branchScopeMode === 'selected_branches' ? (
              <div className="space-y-2">
                <input
                  type="search"
                  value={staffBranchFilter}
                  onChange={(e) => setStaffBranchFilter(e.target.value)}
                  placeholder="Filter branches…"
                  aria-label="Filter branches"
                  className="min-h-[38px] w-full rounded-xl border px-3 text-[0.8125rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
                <div
                  className="max-h-52 space-y-1.5 overflow-y-auto rounded-xl border p-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {locations
                    .filter((loc) =>
                      staffBranchFilter.trim()
                        ? loc.name.toLowerCase().includes(staffBranchFilter.trim().toLowerCase()) ||
                          loc.district.toLowerCase().includes(staffBranchFilter.trim().toLowerCase())
                        : true
                    )
                    .map((loc) => (
                      <Checkbox
                        key={loc.id}
                        checked={editingStaffBranch.branchIds.includes(loc.id)}
                        label={loc.name}
                        description={loc.district}
                        onChange={(checked) =>
                          setEditingStaffBranch((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  branchIds: checked
                                    ? [...prev.branchIds, loc.id]
                                    : prev.branchIds.filter((id) => id !== loc.id)
                                }
                              : null
                          )
                        }
                      />
                    ))}
                </div>
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditingStaffBranch(null)}>
                Cancel
              </Button>
              <Button
                loading={updateStaffMutation.isPending}
                disabled={
                  editingStaffBranch.branchScopeMode === 'selected_branches' &&
                  editingStaffBranch.branchIds.length === 0
                }
                onClick={() =>
                  updateStaffMutation.mutate({
                    id: editingStaffBranch.id,
                    branchScopeMode: editingStaffBranch.branchScopeMode,
                    branchIds:
                      editingStaffBranch.branchScopeMode === 'selected_branches'
                        ? editingStaffBranch.branchIds
                        : []
                  })
                }
              >
                Save Branch Access
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={Boolean(editingLocation)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingLocation(null);
            setBranchError(null);
          }
        }}
        title={editingLocation ? `Edit ${editingLocation.name}` : 'Edit Branch'}
        description="Update branch details, operating hours, and counter pickup instructions."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingLocation) return;
            updateLocationMutation.mutate({
              id: editingLocation.id,
              payload: {
                name: branchName.trim(),
                district: branchDistrict.trim(),
                address: branchAddress.trim(),
                operatingHoursText: branchHours.trim(),
                pickupInstructions: branchInstructions.trim(),
                isOpen: branchIsOpen
              }
            });
          }}
          className="space-y-4"
        >
          {branchError ? <ErrorBanner message={branchError} /> : null}

          <div className="space-y-1">
            <label htmlFor="branch-name" className="block text-[0.8125rem] font-semibold">
              Branch Name
            </label>
            <input
              id="branch-name"
              type="text"
              required
              maxLength={120}
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="branch-district" className="block text-[0.8125rem] font-semibold">
                District
              </label>
              <input
                id="branch-district"
                type="text"
                required
                maxLength={80}
                value={branchDistrict}
                onChange={(e) => setBranchDistrict(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="branch-hours" className="block text-[0.8125rem] font-semibold">
                Operating Hours
              </label>
              <input
                id="branch-hours"
                type="text"
                required
                maxLength={120}
                value={branchHours}
                onChange={(e) => setBranchHours(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="branch-address" className="block text-[0.8125rem] font-semibold">
              Address
            </label>
            <input
              id="branch-address"
              type="text"
              required
              maxLength={250}
              value={branchAddress}
              onChange={(e) => setBranchAddress(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="branch-instructions" className="block text-[0.8125rem] font-semibold">
              Pickup Instructions
            </label>
            <textarea
              id="branch-instructions"
              rows={2}
              required
              maxLength={400}
              value={branchInstructions}
              onChange={(e) => setBranchInstructions(e.target.value)}
              className="w-full rounded-xl border p-3 text-[0.9375rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <ToggleSwitch
            checked={branchIsOpen}
            onChange={setBranchIsOpen}
            label="Branch is open for pickup orders"
          />

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditingLocation(null);
                setBranchError(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              loading={updateLocationMutation.isPending}
              loadingLabel="Saving…"
            >
              Save Branch
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
