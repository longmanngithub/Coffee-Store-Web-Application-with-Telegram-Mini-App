import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, MapPin, Pencil, QrCode, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PickupLocationDto, StaffRole } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { SelectField } from '../../design-system/SelectField.js';
import { StoreOpenBadge } from '../../design-system/StatusBadge.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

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

  const [storeName, setStoreName] = useState('');
  const [tagline, setTagline] = useState('');
  const [isOpen, setIsOpen] = useState(true);

  const [newStaffOpen, setNewStaffOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<StaffRole>('staff');
  const [newPassword, setNewPassword] = useState('');
  const [newStaffError, setNewStaffError] = useState<string | null>(null);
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

  const updateStoreMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.store.update>[0]) => api.store.update(payload),
    onSuccess: (res) => {
      qc.setQueryData(['store'], (prev: { store: typeof res.store; locations: PickupLocationDto[] } | undefined) => ({
        store: res.store,
        locations: prev?.locations ?? []
      }));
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
        password: newPassword
      }),
    onSuccess: () => {
      showToast('Staff account created');
      setNewStaffOpen(false);
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setNewStaffError(null);
      void qc.invalidateQueries({ queryKey: ['staff-users'] });
    },
    onError: (err) => {
      setNewStaffError(err instanceof ApiClientError ? err.message : 'Unable to create user.');
    }
  });

  const updateStaffMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.staffUsers.update(id, { isActive }),
    onSuccess: () => {
      setDisableTarget(null);
      showToast('Staff account updated');
      void qc.invalidateQueries({ queryKey: ['staff-users'] });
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

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
          Store Settings & Team
        </h1>
        <StoreOpenBadge isOpen={isOpen} />
      </div>

      {/* Brand & Storewide Ordering */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          updateStoreMutation.mutate({
            storeName: storeName.trim(),
            tagline: tagline.trim(),
            isOpen
          });
        }}
        className="animate-section-reveal surface-card space-y-4 rounded-2xl p-5"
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

      {/* Branches & Pickup Counters */}
      <section className="animate-section-reveal space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
            <h2 className="text-[1.125rem] font-semibold">Branches &amp; Pickup Counters</h2>
          </div>
          <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
            {storeQuery.data?.locations.length ?? 0} branches
          </span>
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

        <div className="space-y-2.5">
          {storeQuery.data?.locations.map((loc, idx) => (
            <div
              key={loc.id}
              className="animate-card-reveal surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-0.5"
              style={{ animationDelay: `${idx * 40}ms` }}
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{loc.name}</span>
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
                <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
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
      </section>

      {/* Telegram Bot Commands Sync */}
      <section className="animate-section-reveal surface-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div className="flex items-start gap-3">
          <Bot className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
          <div>
            <h2 className="text-[1rem] font-semibold">Kampot Coffee Telegram Bot Commands</h2>
            <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Register /start, /menu, /orders, /status, /locations, /hours, and /help with Telegram Bot API.
            </p>
          </div>
        </div>
        <Button
          size="sm"
          variant="secondary"
          loading={syncTelegramCommandsMutation.isPending}
          loadingLabel="Syncing…"
          onClick={() => syncTelegramCommandsMutation.mutate()}
        >
          Sync Bot Commands
        </Button>
      </section>

      {/* CutLuy KHQR 30-Day Quota */}
      <section className="animate-section-reveal surface-card space-y-3 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <QrCode className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--accent-primary)' }} aria-hidden="true" />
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
          <div className="h-12 animate-pulse rounded-xl" style={{ backgroundColor: 'var(--bg-subtle)' }} />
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
                    <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      30-day cycle: {startLabel} – {endLabel}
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
                    Free-tier quota reached — customers are guided to Stripe Sandbox automatically at checkout.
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

      {/* Staff Accounts */}
      <section className="animate-section-reveal space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[1.125rem] font-semibold">Staff Accounts</h2>
          <Button size="sm" variant="secondary" onClick={() => setNewStaffOpen(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Add Staff Member</span>
          </Button>
        </div>

        <div className="space-y-2.5">
          {usersQuery.data?.map((u, idx) => (
            <div
              key={u.id}
              className="animate-card-reveal surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-0.5"
              style={{ animationDelay: `${idx * 40}ms` }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{u.displayName}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold uppercase"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    {u.role}
                  </span>
                  {!u.isActive ? (
                    <span className="text-[0.75rem] font-semibold" style={{ color: 'var(--signal-danger)' }}>
                      Disabled
                    </span>
                  ) : null}
                </div>
                <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  {u.email}
                </div>
              </div>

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
                <span className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                  Current session
                </span>
              )}
            </div>
          ))}
        </div>
      </section>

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
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min 8 characters"
                className="h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setNewStaffOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={createStaffMutation.isPending}
              loadingLabel="Creating…"
            >
              Create Account
            </Button>
          </div>
        </form>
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

          <label className="flex items-center gap-2.5 text-[0.875rem] font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={branchIsOpen}
              onChange={(e) => setBranchIsOpen(e.target.checked)}
              className="h-4 w-4 accent-[#007A3D]"
            />
            <span>Branch is open for pickup orders</span>
          </label>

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
