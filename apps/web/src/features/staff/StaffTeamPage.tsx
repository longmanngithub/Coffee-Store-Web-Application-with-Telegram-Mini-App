import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Pencil, Search, Shield, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { StaffRole, StaffUserDto } from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { UserAvatar } from '../../design-system/MediaPlaceholders.js';
import { PageTransition } from '../../design-system/MotionPrimitives.js';
import { StaffSettingsSkeleton } from '../../design-system/PageSkeletons.js';
import { SelectField } from '../../design-system/SelectField.js';
import { StaffMetricCard, StaffPageHeader } from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { InfiniteScrollSentinel, useInfiniteScroll } from '../../hooks/useInfiniteScroll.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { ImageUploadField } from './ImageUploadField.js';
import { useStaffAuth } from './StaffAuthContext.js';

function StaffAvatar({ user }: { user: StaffUserDto }) {
  return <UserAvatar name={user.displayName || user.email} src={user.avatarUrl} size="sm" />;
}

export function StaffTeamPage() {
  const { staff, refresh: refreshSelf } = useStaffAuth();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const usersQuery = useQuery({
    queryKey: ['staff-users'],
    queryFn: async () => (await api.staffUsers.list()).users,
    enabled: staff?.role === 'admin'
  });

  const storeQuery = useQuery({
    queryKey: ['store'],
    queryFn: () => api.store.get(),
    staleTime: 60_000
  });

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [newStaffOpen, setNewStaffOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<StaffRole>('staff');
  const [newPassword, setNewPassword] = useState('');
  const [newAvatarUrl, setNewAvatarUrl] = useState('');
  const [newScopeMode, setNewScopeMode] = useState<'all_branches' | 'selected_branches'>(
    'all_branches'
  );
  const [newBranchIds, setNewBranchIds] = useState<string[]>([]);
  const [newBranchSearch, setNewBranchSearch] = useState('');
  const [newStaffError, setNewStaffError] = useState<string | null>(null);

  const [editingStaffProfile, setEditingStaffProfile] = useState<{
    id: string;
    displayName: string;
    email: string;
    avatarUrl: string;
  } | null>(null);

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

  const createStaffMutation = useMutation({
    mutationFn: () =>
      api.staffUsers.create({
        email: newEmail.trim(),
        displayName: newName.trim(),
        role: newRole,
        password: newPassword,
        ...(newAvatarUrl.trim() ? { avatarUrl: newAvatarUrl.trim() } : {}),
        branchScopeMode: newScopeMode,
        branchIds: newScopeMode === 'selected_branches' ? newBranchIds : []
      }),
    onSuccess: () => {
      showToast('Staff account created');
      setNewStaffOpen(false);
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setNewAvatarUrl('');
      setNewScopeMode('all_branches');
      setNewBranchIds([]);
      setNewBranchSearch('');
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
      displayName?: string;
      avatarUrl?: string | null;
      isActive?: boolean;
      branchScopeMode?: 'all_branches' | 'selected_branches';
      branchIds?: string[];
    }) => api.staffUsers.update(id, payload),
    onSuccess: (_data, variables) => {
      setDisableTarget(null);
      setEditingStaffBranch(null);
      setEditingStaffProfile(null);
      showToast('Staff account updated');
      void qc.invalidateQueries({ queryKey: ['staff-users'] });
      void qc.invalidateQueries({ queryKey: ['staff-roles'] });
      if (variables.id === staff?.id) {
        void refreshSelf();
      }
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update user.', 'error');
    }
  });

  const users = usersQuery.data ?? [];
  const locations = storeQuery.data?.locations ?? [];

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'active' && !u.isActive) return false;
      if (statusFilter === 'disabled' && u.isActive) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.roleName ?? u.roleKey ?? u.role).toLowerCase().includes(q)
      );
    });
  }, [users, search, statusFilter]);

  const usersScroll = useInfiniteScroll(filteredUsers, {
    initialCount: 15,
    step: 15,
    resetKey: `${search.trim()}:${statusFilter}`
  });

  if (staff?.role !== 'admin') {
    return (
      <ErrorBanner
        title="Administrator access required"
        message="Only Admin accounts can manage staff accounts and branch scopes."
      />
    );
  }

  if (usersQuery.isLoading) {
    return <StaffSettingsSkeleton />;
  }

  const activeCount = users.filter((u) => u.isActive).length;
  const scopedCount = users.filter((u) => u.branchScopeMode === 'selected_branches').length;

  return (
    <PageTransition className="w-full space-y-6">
      <StaffPageHeader
        title="Staff Accounts"
        subtitle="Create staff logins, manage profile photos, assign branch access locks, and control account status."
        actions={
          <Button size="sm" onClick={() => setNewStaffOpen(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Add Staff Member</span>
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StaffMetricCard label="Total Staff" value={String(users.length)} />
        <StaffMetricCard
          label="Active Accounts"
          value={String(activeCount)}
          accentColor="var(--accent-primary)"
        />
        <StaffMetricCard
          label="Branch-Locked"
          value={String(scopedCount)}
          hint="Scoped to assigned cafes"
        />
      </div>

      {/* Search & Status Filters */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--text-secondary)' }}
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, email, or role…"
            aria-label="Search staff accounts"
            className="min-h-[42px] w-full rounded-full border pr-4 pl-10 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div
          className="inline-flex rounded-full p-1"
          style={{ backgroundColor: 'var(--bg-subtle)' }}
          role="group"
          aria-label="Filter staff status"
        >
          {(
            [
              { id: 'all', label: `All (${users.length})` },
              { id: 'active', label: `Active (${activeCount})` },
              { id: 'disabled', label: `Disabled (${users.length - activeCount})` }
            ] as const
          ).map((pill) => {
            const selected = statusFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setStatusFilter(pill.id)}
                className="min-h-[34px] rounded-full px-3.5 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                style={{
                  backgroundColor: selected ? 'var(--bg-surface)' : 'transparent',
                  color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                  boxShadow: selected ? 'var(--shadow-card)' : 'none'
                }}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {filteredUsers.length === 0 ? (
        <EmptyState
          title="No matching staff members"
          message="Adjust your search filter or add a new staff member."
        />
      ) : (
        <>
          {/* Desktop List View (aligned with Customers table layout) */}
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
                    <th className="px-5 py-3.5">Staff Member</th>
                    <th className="px-4 py-3.5">Role</th>
                    <th className="px-4 py-3.5">Branch Scope</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {usersScroll.visibleItems.map((u) => (
                    <tr
                      key={u.id}
                      className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <StaffAvatar user={u} />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold">{u.displayName}</span>
                              {u.id === staff.id ? (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold"
                                  style={{
                                    backgroundColor: 'var(--accent-tint)',
                                    color: 'var(--accent-primary)'
                                  }}
                                >
                                  You
                                </span>
                              ) : null}
                            </div>
                            <div
                              className="truncate text-[0.75rem]"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {u.email}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                          style={{ backgroundColor: 'var(--bg-subtle)' }}
                        >
                          <Shield className="h-3 w-3" aria-hidden="true" />
                          <span>{u.roleName ?? (u.roleKey ? u.role : 'Unassigned')}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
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
                          <MapPin className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {u.branchScopeMode === 'selected_branches'
                              ? `${u.branchIds?.length ?? 0} branch${(u.branchIds?.length ?? 0) === 1 ? '' : 'es'}`
                              : 'All branches'}
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                          style={{
                            backgroundColor: u.isActive
                              ? 'var(--signal-ready-bg)'
                              : 'var(--signal-danger-bg)',
                            color: u.isActive ? 'var(--signal-ready)' : 'var(--signal-danger)'
                          }}
                        >
                          {u.isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setEditingStaffProfile({
                                id: u.id,
                                displayName: u.displayName,
                                email: u.email,
                                avatarUrl: u.avatarUrl ?? ''
                              })
                            }
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Profile</span>
                          </Button>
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
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Branches</span>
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
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile List */}
          <div className="space-y-3 md:hidden">
            {usersScroll.visibleItems.map((u) => (
              <div key={u.id} className="surface-card space-y-3 rounded-2xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <StaffAvatar user={u} />
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{u.displayName}</div>
                      <div
                        className="truncate text-[0.75rem]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {u.email}
                      </div>
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold"
                    style={{
                      backgroundColor: u.isActive
                        ? 'var(--signal-ready-bg)'
                        : 'var(--signal-danger-bg)',
                      color: u.isActive ? 'var(--signal-ready)' : 'var(--signal-danger)'
                    }}
                  >
                    {u.isActive ? 'Active' : 'Disabled'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[0.75rem]">
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <Shield className="h-3 w-3" aria-hidden="true" />
                    <span>{u.roleName ?? u.roleKey ?? u.role}</span>
                  </span>
                  <span
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold"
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
                    <MapPin className="h-3 w-3" aria-hidden="true" />
                    <span>
                      {u.branchScopeMode === 'selected_branches'
                        ? `${u.branchIds?.length ?? 0} branch(es)`
                        : 'All branches'}
                    </span>
                  </span>
                </div>

                <div
                  className="flex flex-wrap justify-end gap-2 border-t pt-2.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setEditingStaffProfile({
                        id: u.id,
                        displayName: u.displayName,
                        email: u.email,
                        avatarUrl: u.avatarUrl ?? ''
                      })
                    }
                  >
                    Profile
                  </Button>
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
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <InfiniteScrollSentinel
            hasMore={usersScroll.hasMore}
            remainingCount={usersScroll.remainingCount}
            sentinelRef={usersScroll.sentinelRef}
            onLoadMore={usersScroll.loadMore}
            itemLabel="staff accounts"
          />
        </>
      )}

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
        description="Provision a portal account with profile photo, role access, and branch assignment."
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createStaffMutation.mutate();
          }}
          className="space-y-4"
        >
          {newStaffError ? <ErrorBanner message={newStaffError} /> : null}

          <ImageUploadField
            label="Profile Picture (optional)"
            value={newAvatarUrl}
            onChange={setNewAvatarUrl}
          />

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
              <div className="space-y-2">
                <input
                  type="search"
                  value={newBranchSearch}
                  onChange={(e) => setNewBranchSearch(e.target.value)}
                  placeholder="Filter branches…"
                  className="min-h-[38px] w-full rounded-full border px-4 text-[0.8125rem]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)'
                  }}
                />
                <div
                  className="max-h-36 space-y-1.5 overflow-y-auto rounded-xl border p-2.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {locations
                    .filter((loc) =>
                      newBranchSearch.trim()
                        ? loc.name.toLowerCase().includes(newBranchSearch.trim().toLowerCase()) ||
                          loc.district.toLowerCase().includes(newBranchSearch.trim().toLowerCase())
                        : true
                    )
                    .map((loc) => (
                      <Checkbox
                        key={loc.id}
                        checked={newBranchIds.includes(loc.id)}
                        label={loc.name}
                        description={loc.district}
                        onChange={(checked) =>
                          setNewBranchIds((prev) =>
                            checked ? [...prev, loc.id] : prev.filter((id) => id !== loc.id)
                          )
                        }
                      />
                    ))}
                </div>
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
        open={Boolean(editingStaffProfile)}
        onOpenChange={(open) => {
          if (!open) setEditingStaffProfile(null);
        }}
        title={
          editingStaffProfile
            ? `Edit Profile · ${editingStaffProfile.displayName}`
            : 'Edit Staff Profile'
        }
        description="Update staff display name and profile picture."
      >
        {editingStaffProfile ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              updateStaffMutation.mutate({
                id: editingStaffProfile.id,
                displayName: editingStaffProfile.displayName.trim(),
                avatarUrl: editingStaffProfile.avatarUrl.trim() || ''
              });
            }}
          >
            <ImageUploadField
              label="Profile Picture"
              value={editingStaffProfile.avatarUrl}
              onChange={(url) =>
                setEditingStaffProfile((prev) => (prev ? { ...prev, avatarUrl: url } : null))
              }
            />
            <label className="block space-y-1 text-[0.8125rem] font-semibold">
              <span>Display Name</span>
              <input
                type="text"
                required
                value={editingStaffProfile.displayName}
                onChange={(e) =>
                  setEditingStaffProfile((prev) =>
                    prev ? { ...prev, displayName: e.target.value } : null
                  )
                }
                className="h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </label>
            <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
              Account email: {editingStaffProfile.email}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditingStaffProfile(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!editingStaffProfile.displayName.trim()}
                loading={updateStaffMutation.isPending}
              >
                Save Profile
              </Button>
            </div>
          </form>
        ) : null}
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
                  className="min-h-[38px] w-full rounded-full border px-4 text-[0.8125rem]"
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
    </PageTransition>
  );
}
