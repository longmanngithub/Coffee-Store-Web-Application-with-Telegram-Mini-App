import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  CornerDownRight,
  Info,
  Plus,
  Search,
  Trash2,
  UserPlus
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  MERCHANT_PERMISSION_CATALOG,
  ROLE_COLORS,
  buildMerchantPermissionTree,
  hasPermission,
  resolveEffectivePermissions,
  type Domain1Permission,
  type MerchantRoleDto
} from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState, ErrorBanner } from '../../design-system/Feedback.js';
import { Checkbox } from '../../design-system/FormControls.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
import { StaffUsersSkeleton } from '../../design-system/PageSkeletons.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { buildMerchantPath } from '../../lib/tenantPath.js';
import { useStaffAuth } from './StaffAuthContext.js';

type RoleEditorTab = 'display' | 'permissions' | 'members';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'R';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

function BranchScopePicker({
  locations,
  scopeMode,
  selectedBranchIds,
  onScopeModeChange,
  onBranchIdsChange
}: {
  locations: Array<{ id: string; name: string; district: string }>;
  scopeMode: 'all_branches' | 'selected_branches';
  selectedBranchIds: string[];
  onScopeModeChange: (nextMode: 'all_branches' | 'selected_branches') => void;
  onBranchIdsChange: (nextIds: string[]) => void;
}) {
  const [filterText, setFilterText] = useState('');
  const filteredLocations = locations.filter((loc) =>
    filterText.trim()
      ? loc.name.toLowerCase().includes(filterText.trim().toLowerCase()) ||
        loc.district.toLowerCase().includes(filterText.trim().toLowerCase())
      : true
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="text-[0.8125rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
          Access Mode
        </div>
        <div
          role="radiogroup"
          aria-label="Branch access mode"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        >
          {[
            {
              value: 'all_branches' as const,
              title: 'All Merchant Branches',
              subtitle: 'Access every store location'
            },
            {
              value: 'selected_branches' as const,
              title: 'Locked to Specific Branches',
              subtitle: 'Restrict account to checked stores'
            }
          ].map((opt) => {
            const selected = scopeMode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onScopeModeChange(opt.value)}
                className="flex flex-col items-start rounded-2xl border p-3.5 text-left transition-all cursor-pointer"
                style={{
                  backgroundColor: selected ? 'var(--accent-tint)' : 'var(--bg-canvas)',
                  borderColor: selected ? 'var(--accent-primary)' : 'var(--border-subtle)'
                }}
              >
                <span
                  className="text-[0.875rem] font-semibold"
                  style={{
                    color: selected ? 'var(--accent-primary)' : 'var(--text-primary)'
                  }}
                >
                  {opt.title}
                </span>
                <span className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                  {opt.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {scopeMode === 'selected_branches' ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[0.8125rem] font-semibold">Assigned Branches</span>
              <span
                className="rounded-full px-2 py-0.5 text-[0.6875rem] font-bold"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)'
                }}
              >
                {selectedBranchIds.length} of {locations.length}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[0.75rem] font-semibold">
              <button
                type="button"
                onClick={() => onBranchIdsChange(locations.map((l) => l.id))}
                className="rounded-lg px-2.5 py-1 hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--accent-primary)' }}
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => onBranchIdsChange([])}
                className="rounded-lg px-2.5 py-1 hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--text-secondary)' }}
              >
                Clear
              </button>
            </div>
          </div>

          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Search branch name or district…"
            aria-label="Filter branches"
            className="min-h-[40px] w-full rounded-xl border px-3.5 text-[0.875rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />

          <div
            className="max-h-60 divide-y overflow-y-auto rounded-2xl border"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-canvas)'
            }}
          >
            {filteredLocations.length === 0 ? (
              <div className="px-4 py-6 text-center text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                No matching branches.
              </div>
            ) : (
              filteredLocations.map((loc) => {
                const checked = selectedBranchIds.includes(loc.id);
                return (
                  <div
                    key={loc.id}
                    className="px-4 py-3 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Checkbox
                      className="w-full"
                      checked={checked}
                      label={loc.name}
                      description={loc.district}
                      onChange={(nextChecked) => {
                        onBranchIdsChange(
                          nextChecked
                            ? [...selectedBranchIds, loc.id]
                            : selectedBranchIds.filter((id) => id !== loc.id)
                        );
                      }}
                    />
                  </div>
                );
              })
            )}
          </div>
          {selectedBranchIds.length === 0 ? (
            <p className="text-[0.75rem] font-medium" style={{ color: 'var(--signal-danger)' }}>
              Select at least 1 branch to lock this team member.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function StaffRolesPage() {
  const { staff } = useStaffAuth();
  const { merchantSlug = null } = useParams<{ merchantSlug?: string }>();
  const qc = useQueryClient();
  const { showToast } = useToast();

  const canManageRoles = hasPermission(staff?.permissions, 'merchant.roles.manage', staff?.roleKey);
  const canReadRoles =
    canManageRoles ||
    hasPermission(staff?.permissions, 'merchant.roles.read', staff?.roleKey) ||
    staff?.role === 'admin';

  const rolesQuery = useQuery({
    queryKey: ['staff-roles', merchantSlug ?? 'kampot-coffee'],
    queryFn: () => api.staffUsers.roles(),
    enabled: canReadRoles
  });

  const staffUsersQuery = useQuery({
    queryKey: ['staff-users', merchantSlug ?? 'kampot-coffee'],
    queryFn: () => api.staffUsers.list(),
    enabled: canReadRoles
  });

  const storeQuery = useQuery({
    queryKey: ['store', merchantSlug ?? 'kampot-coffee'],
    queryFn: () => api.store.get()
  });

  const roles = rolesQuery.data?.roles ?? [];
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<RoleEditorTab>('permissions');
  const [memberSearch, setMemberSearch] = useState('');

  // Editable draft for the currently selected role
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftColor, setDraftColor] = useState<string>(ROLE_COLORS[6]);
  const [draftPermissions, setDraftPermissions] = useState<Set<Domain1Permission>>(new Set());

  // Create Custom Role Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [createColor, setCreateColor] = useState<string>(ROLE_COLORS[6]);
  const [createSeedPerms, setCreateSeedPerms] = useState<Domain1Permission[]>([
    'orders.read',
    'catalog.read'
  ]);

  // Add Member Modal
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addMode, setAddMode] = useState<'existing' | 'new'>('existing');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteScopeMode, setInviteScopeMode] = useState<'all_branches' | 'selected_branches'>(
    'all_branches'
  );
  const [inviteBranchIds, setInviteBranchIds] = useState<string[]>([]);

  // Confirmation & Branch Access Edit dialogs
  const [confirmDeleteRoleOpen, setConfirmDeleteRoleOpen] = useState(false);
  const [memberToRemove, setMemberToRemove] = useState<{
    roleId: string;
    membershipId: string;
    displayName: string;
    email: string;
  } | null>(null);
  const [editingBranchUser, setEditingBranchUser] = useState<{
    userId: string;
    displayName: string;
    email: string;
    branchScopeMode: 'all_branches' | 'selected_branches';
    branchIds: string[];
  } | null>(null);

  useEffect(() => {
    if (roles.length === 0) return;
    if (!selectedRoleId || !roles.some((r) => r.id === selectedRoleId)) {
      setSelectedRoleId(roles[0]!.id);
    }
  }, [roles, selectedRoleId]);

  const selectedRole: MerchantRoleDto | null = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId]
  );

  useEffect(() => {
    if (!selectedRole) return;
    setDraftName(selectedRole.name);
    setDraftDescription(selectedRole.description ?? '');
    setDraftColor(selectedRole.color || ROLE_COLORS[6]);
    setDraftPermissions(new Set(selectedRole.permissions));
  }, [selectedRole]);

  const isDirty = useMemo(() => {
    if (!selectedRole) return false;
    if (draftName.trim() !== selectedRole.name) return true;
    if (draftDescription.trim() !== (selectedRole.description ?? '')) return true;
    if (draftColor.toUpperCase() !== (selectedRole.color || ROLE_COLORS[6]).toUpperCase()) {
      return true;
    }
    if (!selectedRole.isSystem) {
      if (draftPermissions.size !== selectedRole.permissions.length) return true;
      for (const p of selectedRole.permissions) {
        if (!draftPermissions.has(p)) return true;
      }
    }
    return false;
  }, [selectedRole, draftName, draftDescription, draftColor, draftPermissions]);

  const saveRoleMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRole) throw new Error('No role selected.');
      return api.staffUsers.updateRole(selectedRole.id, {
        name: draftName.trim(),
        description: draftDescription.trim(),
        color: draftColor,
        ...(selectedRole.isSystem
          ? {}
          : { permissions: Array.from(draftPermissions) })
      });
    },
    onSuccess: async (res) => {
      showToast(`Saved changes to ${res.role.name}.`);
      await qc.invalidateQueries({ queryKey: ['staff-roles'] });
      await qc.invalidateQueries({ queryKey: ['staff-users'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to save role.', 'error');
    }
  });

  const createRoleMutation = useMutation({
    mutationFn: () =>
      api.staffUsers.createRole({
        name: createName.trim(),
        description: createDesc.trim(),
        color: createColor,
        permissions: createSeedPerms
      }),
    onSuccess: async (res) => {
      showToast(`Created custom role "${res.role.name}".`);
      setCreateOpen(false);
      setCreateName('');
      setCreateDesc('');
      setSelectedRoleId(res.role.id);
      setActiveTab('permissions');
      await qc.invalidateQueries({ queryKey: ['staff-roles'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to create role.', 'error');
    }
  });

  const deleteRoleMutation = useMutation({
    mutationFn: (roleId: string) => api.staffUsers.deleteRole(roleId),
    onSuccess: async () => {
      showToast('Custom role deleted.');
      setSelectedRoleId(null);
      await qc.invalidateQueries({ queryKey: ['staff-roles'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to delete role.', 'error');
    }
  });

  const assignMemberMutation = useMutation({
    mutationFn: async () => {
      if (!selectedRole) throw new Error('No role selected.');
      if (addMode === 'existing') {
        return api.staffUsers.assignRoleMember(selectedRole.id, {
          userId: selectedUserId
        });
      }
      return api.staffUsers.assignRoleMember(selectedRole.id, {
        displayName: inviteName.trim(),
        email: inviteEmail.trim().toLowerCase(),
        password: invitePassword,
        branchScopeMode: inviteScopeMode,
        branchIds: inviteScopeMode === 'selected_branches' ? inviteBranchIds : []
      });
    },
    onSuccess: async () => {
      showToast(`Member assigned to ${selectedRole?.name ?? 'role'}.`);
      setAddMemberOpen(false);
      setInviteName('');
      setInviteEmail('');
      setInvitePassword('');
      setSelectedUserId('');
      await qc.invalidateQueries({ queryKey: ['staff-roles'] });
      await qc.invalidateQueries({ queryKey: ['staff-users'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to assign member.', 'error');
    }
  });

  const removeMemberMutation = useMutation({
    mutationFn: ({ roleId, membershipId }: { roleId: string; membershipId: string }) =>
      api.staffUsers.removeRoleMember(roleId, membershipId),
    onSuccess: async () => {
      showToast('Removed member from role.');
      await qc.invalidateQueries({ queryKey: ['staff-roles'] });
      await qc.invalidateQueries({ queryKey: ['staff-users'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to remove member.', 'error');
    }
  });

  const updateMemberBranchScopeMutation = useMutation({
    mutationFn: async () => {
      if (!editingBranchUser) throw new Error('No staff member selected.');
      return api.staffUsers.update(editingBranchUser.userId, {
        branchScopeMode: editingBranchUser.branchScopeMode,
        branchIds:
          editingBranchUser.branchScopeMode === 'selected_branches'
            ? editingBranchUser.branchIds
            : []
      });
    },
    onSuccess: async () => {
      showToast('Updated branch access lock.');
      setEditingBranchUser(null);
      await qc.invalidateQueries({ queryKey: ['staff-roles'] });
      await qc.invalidateQueries({ queryKey: ['staff-users'] });
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update branch access.', 'error');
    }
  });

  const merchantPermSet = useMemo(
    () => new Set(MERCHANT_PERMISSION_CATALOG.map((p) => p.key)),
    []
  );

  const permissionTitleMap = useMemo(
    () => new Map(MERCHANT_PERMISSION_CATALOG.map((p) => [p.key, p.title])),
    []
  );

  const effectiveDraftPermissions = useMemo(
    () =>
      resolveEffectivePermissions(
        draftPermissions,
        selectedRole?.isSystem ? selectedRole.roleKey : undefined
      ),
    [draftPermissions, selectedRole?.isSystem, selectedRole?.roleKey]
  );

  const groupedCatalog = useMemo(() => {
    return buildMerchantPermissionTree().map((cat) => {
      const grantedCount = cat.items.filter((node) =>
        effectiveDraftPermissions.has(node.permission.key)
      ).length;
      return { ...cat, grantedCount };
    });
  }, [effectiveDraftPermissions]);

  const totalMerchantPerms = MERCHANT_PERMISSION_CATALOG.length;
  const totalGrantedOnDraft = Array.from(effectiveDraftPermissions).filter((p) =>
    merchantPermSet.has(p)
  ).length;

  const filteredMembers = useMemo(() => {
    const members = selectedRole?.members ?? [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => m.displayName.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
    );
  }, [selectedRole?.members, memberSearch]);

  const assignableExistingStaff = useMemo(() => {
    const list = staffUsersQuery.data?.users ?? [];
    if (!selectedRole) return list.filter((u) => u.isActive);
    return list.filter((u) => u.isActive && u.roleKey !== selectedRole.roleKey);
  }, [staffUsersQuery.data?.users, selectedRole]);

  const togglePerm = (key: Domain1Permission) => {
    if (!canManageRoles || selectedRole?.isSystem) return;
    setDraftPermissions((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  if (!canReadRoles) {
    return (
      <EmptyState
        title="Permission required"
        message="Your current role does not have permission to view Roles & Permissions."
      />
    );
  }

  if (rolesQuery.isLoading) {
    return <StaffUsersSkeleton />;
  }

  if (rolesQuery.isError) {
    return <ErrorBanner message="Unable to load Roles & Permissions for this merchant." />;
  }

  return (
    <div className="w-full space-y-6">
      {/* Breadcrumb + Header + Save Changes */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-[0.75rem] font-medium" style={{ color: 'var(--text-secondary)' }}>
            <Link to={buildMerchantPath('/staff/dashboard', merchantSlug)} className="hover:underline">
              Dashboard
            </Link>
            <span>/</span>
            <span style={{ color: 'var(--text-primary)' }} className="font-semibold">
              Roles &amp; Permissions
            </span>
          </div>
          <h1 className="font-display text-[1.75rem] font-extrabold tracking-tight">
            Roles &amp; Permissions
          </h1>
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Configure who can do what across the merchant workspace and pickup branches.
          </p>
        </div>

        <Button
          onClick={() => void saveRoleMutation.mutateAsync()}
          disabled={!canManageRoles || !selectedRole || !isDirty || saveRoleMutation.isPending}
          className="rounded-xl px-5"
        >
          {saveRoleMutation.isPending ? 'Saving...' : 'Save changes'}
        </Button>
      </div>

      {/* Main Split View: Roles Sidebar + Detail Tabs */}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[260px_1fr]">
        {/* Left Role Selector Card */}
        <aside className="surface-card rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between px-1 text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            <span>ROLES</span>
            <span className="tabular-nums">{roles.length}</span>
          </div>

          <div className="space-y-1">
            {roles.map((role) => {
              const active = role.id === selectedRole?.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => setSelectedRoleId(role.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-[0.875rem] transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent-tint)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    fontWeight: active ? 700 : 500
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: role.color || '#3B82F6' }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{role.name}</span>
                  </span>
                  <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                    {role.memberCount ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          {canManageRoles ? (
            <Button
              variant="secondary"
              className="w-full rounded-xl"
              onClick={() => {
                setCreateName('');
                setCreateDesc('');
                setCreateColor(ROLE_COLORS[6]);
                setCreateSeedPerms(['orders.read', 'catalog.read']);
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create role</span>
            </Button>
          ) : null}
        </aside>

        {/* Right Detail Panel */}
        {selectedRole ? (
          <section className="surface-card overflow-hidden rounded-2xl">
            {/* Selected Role Banner + Tabs */}
            <div className="border-b px-6 pt-6" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[1rem] font-extrabold text-white shadow-sm"
                    style={{ backgroundColor: draftColor }}
                    aria-hidden="true"
                  >
                    {(draftName || selectedRole.name).slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <div
                      className="text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      EDIT ROLE · {selectedRole.isSystem ? 'SYSTEM' : 'CUSTOM'}
                    </div>
                    <h2 className="text-[1.1875rem] font-bold tracking-tight">
                      {draftName || selectedRole.name}
                    </h2>
                    <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      {selectedRole.memberCount ?? 0}{' '}
                      {(selectedRole.memberCount ?? 0) === 1 ? 'member' : 'members'} ·{' '}
                      {totalGrantedOnDraft} of {totalMerchantPerms} permissions granted
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex items-center gap-6" role="tablist" aria-label="Role editor tabs">
                {(['display', 'permissions', 'members'] as const).map((tabKey) => {
                  const selected = activeTab === tabKey;
                  const label =
                    tabKey === 'display'
                      ? 'Display'
                      : tabKey === 'permissions'
                        ? 'Permissions'
                        : 'Members';
                  return (
                    <button
                      key={tabKey}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveTab(tabKey)}
                      className="relative pb-3 text-[0.875rem] font-semibold transition-colors cursor-pointer"
                      style={{
                        color: selected ? 'var(--text-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      {label}
                      {selected ? (
                        <span
                          className="absolute inset-x-0 bottom-0 h-0.5 rounded-full"
                          style={{ backgroundColor: 'var(--text-primary)' }}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tab Contents */}
            <div className="p-6">
              {activeTab === 'display' ? (
                <div className="space-y-5">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="role-display-name"
                      className="block text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      ROLE NAME
                    </label>
                    <input
                      id="role-display-name"
                      type="text"
                      value={draftName}
                      disabled={!canManageRoles}
                      onChange={(e) => setDraftName(e.target.value)}
                      className="w-full rounded-xl border px-3.5 py-2.5 text-[0.9375rem]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="role-display-desc"
                      className="block text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      DESCRIPTION
                    </label>
                    <input
                      id="role-display-desc"
                      type="text"
                      value={draftDescription}
                      disabled={!canManageRoles}
                      onChange={(e) => setDraftDescription(e.target.value)}
                      placeholder="Short summary of what this role handles..."
                      className="w-full rounded-xl border px-3.5 py-2.5 text-[0.9375rem]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)'
                      }}
                    />
                  </div>

                  <div className="space-y-2">
                    <div
                      className="text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      ROLE COLOR
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      {ROLE_COLORS.map((hex) => {
                        const active = draftColor.toUpperCase() === hex.toUpperCase();
                        return (
                          <button
                            key={hex}
                            type="button"
                            disabled={!canManageRoles}
                            aria-label={`Select color ${hex}`}
                            onClick={() => setDraftColor(hex)}
                            className={`h-8 w-8 rounded-full transition-transform cursor-pointer ${
                              active ? 'scale-110 ring-2 ring-offset-2' : 'hover:scale-105'
                            }`}
                            style={{
                              backgroundColor: hex,
                              outlineColor: 'var(--text-primary)'
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div
                      className="text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      PREVIEW
                    </div>
                    <div
                      className="flex items-center gap-3 rounded-xl border p-3.5"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-canvas)'
                      }}
                    >
                      <div
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[0.875rem] font-extrabold text-white"
                        style={{ backgroundColor: draftColor }}
                        aria-hidden="true"
                      >
                        {(draftName || selectedRole.name).slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[0.9375rem] font-bold">
                          {draftName || selectedRole.name}
                        </div>
                        <div className="truncate text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                          {draftDescription || `${selectedRole.roleKey} role`}
                        </div>
                      </div>
                    </div>
                  </div>

                  {!selectedRole.isSystem && canManageRoles ? (
                    <div className="flex justify-end pt-2">
                      <Button
                        variant="secondary"
                        disabled={deleteRoleMutation.isPending}
                        onClick={() => setConfirmDeleteRoleOpen(true)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        <span>Delete custom role</span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {activeTab === 'permissions' ? (
                <div className="space-y-5">
                  {selectedRole.isSystem ? (
                    <div
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[0.8125rem]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-canvas)',
                        color: 'var(--text-secondary)'
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>
                          This is a system role — its permissions are fixed. You can still change
                          its display color and members.
                        </span>
                      </div>
                      {canManageRoles ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setCreateName(`${selectedRole.name} Custom`);
                            setCreateDesc(`Customized copy of ${selectedRole.name}`);
                            setCreateColor(selectedRole.color || ROLE_COLORS[6]);
                            setCreateSeedPerms([...selectedRole.permissions]);
                            setCreateOpen(true);
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Duplicate as custom role</span>
                        </Button>
                      ) : null}
                    </div>
                  ) : null}

                  <div
                    className="rounded-xl border px-4 py-2.5 text-[0.8125rem] font-medium tabular-nums"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)'
                    }}
                  >
                    <strong style={{ color: 'var(--text-primary)' }}>{totalGrantedOnDraft}</strong> /{' '}
                    {totalMerchantPerms} permissions granted
                  </div>

                  <div className="space-y-6">
                    {groupedCatalog.map((group) => (
                      <div key={group.key} className="space-y-2.5">
                        <div className="flex items-center justify-between px-1 text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
                          <span>{group.label}</span>
                          <span className="tabular-nums">
                            {group.grantedCount} / {group.items.length}
                          </span>
                        </div>

                        <div
                          className="divide-y overflow-hidden rounded-2xl border"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          {group.items.map((node) => {
                            const perm = node.permission;
                            const directChecked = draftPermissions.has(perm.key);
                            const checked = effectiveDraftPermissions.has(perm.key);
                            const impliedByParent = Boolean(
                              node.parentKey && checked && !directChecked
                            );
                            const parentTitle = node.parentKey
                              ? permissionTitleMap.get(node.parentKey) ?? node.parentKey
                              : null;
                            const disabled =
                              !canManageRoles || selectedRole.isSystem || impliedByParent;
                            const indentClass =
                              node.depth === 2
                                ? 'pl-16 pr-4 py-3 sm:pl-20 bg-black/[0.015] dark:bg-white/[0.015]'
                                : node.depth === 1
                                  ? 'pl-10 pr-4 py-3 sm:pl-12 bg-black/[0.015] dark:bg-white/[0.015]'
                                  : 'px-4 py-3.5';
                            return (
                              <label
                                key={perm.key}
                                data-perm-depth={node.depth}
                                className={`flex items-start gap-3.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.025] ${indentClass}`}
                                style={{ borderColor: 'var(--border-subtle)' }}
                              >
                                {node.depth > 0 ? (
                                  <CornerDownRight
                                    className="mt-1.5 h-3.5 w-3.5 shrink-0 opacity-60"
                                    style={{ color: 'var(--text-secondary)' }}
                                    aria-hidden="true"
                                  />
                                ) : null}
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={checked}
                                  aria-label={perm.title}
                                  disabled={disabled}
                                  onClick={() => togglePerm(perm.key)}
                                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                                    disabled ? 'cursor-not-allowed opacity-65' : 'cursor-pointer'
                                  }`}
                                  style={{
                                    backgroundColor: checked
                                      ? 'var(--accent-primary)'
                                      : 'var(--border-subtle)'
                                  }}
                                >
                                  <span
                                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
                                      checked ? 'translate-x-5' : 'translate-x-0'
                                    }`}
                                  />
                                </button>

                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[0.875rem] font-semibold">
                                      {perm.title}
                                    </span>
                                    {impliedByParent && parentTitle ? (
                                      <span
                                        className="rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium"
                                        style={{
                                          borderColor: 'var(--border-subtle)',
                                          backgroundColor: 'var(--bg-subtle)',
                                          color: 'var(--text-secondary)'
                                        }}
                                      >
                                        Included via {parentTitle}
                                      </span>
                                    ) : null}
                                  </div>
                                  <p
                                    className="text-[0.8125rem]"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {perm.description}
                                  </p>
                                  <div
                                    className="mt-0.5 font-mono text-[0.6875rem]"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {perm.key}
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeTab === 'members' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
                      {selectedRole.members?.length ?? 0}{' '}
                      {(selectedRole.members?.length ?? 0) === 1 ? 'member holds' : 'members hold'}{' '}
                      this role.
                    </p>
                    {canManageRoles ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setAddMode(
                            assignableExistingStaff.length > 0 ? 'existing' : 'new'
                          );
                          setSelectedUserId(assignableExistingStaff[0]?.id ?? '');
                          setAddMemberOpen(true);
                        }}
                      >
                        <UserPlus className="h-4 w-4" aria-hidden="true" />
                        <span>Add member</span>
                      </Button>
                    ) : null}
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="role-members-search"
                      className="block text-[0.6875rem] font-bold uppercase tracking-wider"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      SEARCH MEMBERS
                    </label>
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2"
                        style={{ color: 'var(--text-secondary)' }}
                        aria-hidden="true"
                      />
                      <input
                        id="role-members-search"
                        type="search"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder="Search by name or email..."
                        className="w-full rounded-xl border py-2.5 pl-10 pr-3.5 text-[0.875rem]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      />
                    </div>
                  </div>

                  <div
                    className="divide-y overflow-hidden rounded-2xl border"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {filteredMembers.length === 0 ? (
                      <div
                        className="px-4 py-6 text-center text-[0.875rem]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        No members match your filter in this role.
                      </div>
                    ) : (
                      filteredMembers.map((member) => {
                        const isSelf = member.userId === staff?.id;
                        return (
                          <div
                            key={member.membershipId}
                            className="flex items-center justify-between gap-3 px-4 py-3"
                            style={{ borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <div
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[0.75rem] font-bold text-white"
                                style={{ backgroundColor: selectedRole.color || '#3B82F6' }}
                                aria-hidden="true"
                              >
                                {getInitials(member.displayName)}
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-[0.875rem] font-semibold">
                                  {member.displayName}
                                  {isSelf ? ' (You)' : ''}
                                </div>
                                <div
                                  className="truncate text-[0.75rem]"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  {member.email} ·{' '}
                                  {member.branchScopeMode === 'all_branches'
                                    ? 'All branches'
                                    : `${member.branchIds.length} selected branch(es)`}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-3">
                              {canManageRoles && member.userId ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!member.userId) return;
                                    setEditingBranchUser({
                                      userId: member.userId,
                                      displayName: member.displayName,
                                      email: member.email ?? '',
                                      branchScopeMode: member.branchScopeMode,
                                      branchIds: [...member.branchIds]
                                    });
                                  }}
                                  className="text-[0.8125rem] font-semibold hover:underline cursor-pointer"
                                  style={{ color: 'var(--accent-primary)' }}
                                >
                                  {member.branchScopeMode === 'selected_branches'
                                    ? 'Edit Branch Lock'
                                    : 'Assign Branches'}
                                </button>
                              ) : null}
                              {canManageRoles && !isSelf ? (
                                <button
                                  type="button"
                                  disabled={removeMemberMutation.isPending}
                                  onClick={() =>
                                    setMemberToRemove({
                                      roleId: selectedRole.id,
                                      membershipId: member.membershipId,
                                      displayName: member.displayName,
                                      email: member.email
                                    })
                                  }
                                  className="text-[0.8125rem] font-semibold hover:underline cursor-pointer"
                                  style={{ color: 'var(--signal-danger)' }}
                                >
                                  Remove
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div
                      className="px-4 py-2 text-center text-[0.75rem]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Showing {filteredMembers.length} of {selectedRole.members?.length ?? 0}{' '}
                      members
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {/* Create Custom Role Modal */}
      <ModalDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Create Custom Role"
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="new-role-name" className="block text-[0.8125rem] font-semibold">
              Role Name
            </label>
            <input
              id="new-role-name"
              type="text"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="e.g. Shift Supervisor"
              className="w-full rounded-xl border px-3 py-2 text-[0.875rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="new-role-desc" className="block text-[0.8125rem] font-semibold">
              Description
            </label>
            <input
              id="new-role-desc"
              type="text"
              value={createDesc}
              onChange={(e) => setCreateDesc(e.target.value)}
              placeholder="What this team role is responsible for"
              className="w-full rounded-xl border px-3 py-2 text-[0.875rem]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)'
              }}
            />
          </div>

          <div className="space-y-2">
            <div className="text-[0.8125rem] font-semibold">Badge Color</div>
            <div className="flex flex-wrap gap-2">
              {ROLE_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setCreateColor(hex)}
                  aria-label={`New role color ${hex}`}
                  className={`h-7 w-7 rounded-full cursor-pointer ${
                    createColor === hex ? 'ring-2 ring-offset-2' : ''
                  }`}
                  style={{ backgroundColor: hex, outlineColor: 'var(--text-primary)' }}
                />
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={createName.trim().length < 2 || createRoleMutation.isPending}
              onClick={() => void createRoleMutation.mutateAsync()}
            >
              {createRoleMutation.isPending ? 'Creating...' : 'Create Role'}
            </Button>
          </div>
        </div>
      </ModalDialog>

      {/* Add / Assign Role Member Modal */}
      <ModalDialog
        open={addMemberOpen}
        onOpenChange={setAddMemberOpen}
        title={`Add Member to ${selectedRole?.name ?? 'Role'}`}
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={addMode === 'existing' ? 'primary' : 'secondary'}
              disabled={assignableExistingStaff.length === 0}
              onClick={() => setAddMode('existing')}
            >
              Existing Staff
            </Button>
            <Button
              size="sm"
              variant={addMode === 'new' ? 'primary' : 'secondary'}
              onClick={() => setAddMode('new')}
            >
              Invite New Staff
            </Button>
          </div>

          {addMode === 'existing' ? (
            <div className="space-y-1.5">
              <label htmlFor="existing-staff-select" className="block text-[0.8125rem] font-semibold">
                Select Team Member
              </label>
              <AnimatedSelect
                id="existing-staff-select"
                searchable
                aria-label="Select Team Member"
                value={selectedUserId}
                onChange={setSelectedUserId}
                options={assignableExistingStaff.map((u) => ({
                  value: u.id,
                  label: `${u.displayName} (${u.email}) — currently ${u.roleKey ?? u.role}`
                }))}
              />
            </div>
          ) : (
            <div className="space-y-3">
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Display Name"
                className="w-full rounded-xl border px-3 py-2 text-[0.875rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
              <input
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="staff@merchant.com"
                className="w-full rounded-xl border px-3 py-2 text-[0.875rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
              <input
                type="password"
                value={invitePassword}
                onChange={(e) => setInvitePassword(e.target.value)}
                placeholder="Temporary password (min 8 chars)"
                className="w-full rounded-xl border px-3 py-2 text-[0.875rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
              <BranchScopePicker
                locations={storeQuery.data?.locations ?? []}
                scopeMode={inviteScopeMode}
                selectedBranchIds={inviteBranchIds}
                onScopeModeChange={setInviteScopeMode}
                onBranchIdsChange={setInviteBranchIds}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAddMemberOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={
                assignMemberMutation.isPending ||
                (addMode === 'existing' ? !selectedUserId : !inviteEmail || !inviteName || invitePassword.length < 8)
              }
              onClick={() => void assignMemberMutation.mutateAsync()}
            >
              {assignMemberMutation.isPending ? 'Saving...' : 'Assign Member'}
            </Button>
          </div>
        </div>
      </ModalDialog>

      {/* Edit Team Member Branch Access Lock */}
      <ModalDialog
        open={Boolean(editingBranchUser)}
        onOpenChange={(open) => {
          if (!open) setEditingBranchUser(null);
        }}
        title={
          editingBranchUser
            ? `Branch Assignment · ${editingBranchUser.displayName}`
            : 'Branch Assignment'
        }
        description="Lock this team member to specific branches or grant access across all Kampot Coffee branches."
      >
        {editingBranchUser ? (
          <div className="space-y-5">
            <BranchScopePicker
              locations={storeQuery.data?.locations ?? []}
              scopeMode={editingBranchUser.branchScopeMode}
              selectedBranchIds={editingBranchUser.branchIds}
              onScopeModeChange={(nextMode) =>
                setEditingBranchUser((prev) =>
                  prev ? { ...prev, branchScopeMode: nextMode } : null
                )
              }
              onBranchIdsChange={(nextIds) =>
                setEditingBranchUser((prev) =>
                  prev ? { ...prev, branchIds: nextIds } : null
                )
              }
            />

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setEditingBranchUser(null)}>
                Cancel
              </Button>
              <Button
                loading={updateMemberBranchScopeMutation.isPending}
                disabled={
                  editingBranchUser.branchScopeMode === 'selected_branches' &&
                  editingBranchUser.branchIds.length === 0
                }
                onClick={() => updateMemberBranchScopeMutation.mutate()}
              >
                Save Branch Access
              </Button>
            </div>
          </div>
        ) : null}
      </ModalDialog>

      <ModalDialog
        open={confirmDeleteRoleOpen && Boolean(selectedRole && !selectedRole.isSystem)}
        onOpenChange={(open) => setConfirmDeleteRoleOpen(open)}
        title="Delete custom role"
        description={`Are you sure you want to delete "${selectedRole?.name ?? 'this role'}"?`}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            This action cannot be undone. Any custom permissions configured on this role will be removed.
            {(selectedRole?.memberCount ?? 0) > 0
              ? ' Remove or reassign all assigned members before deleting this role.'
              : ''}
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              disabled={deleteRoleMutation.isPending}
              onClick={() => setConfirmDeleteRoleOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={deleteRoleMutation.isPending}
              loadingLabel="Deleting..."
              onClick={async () => {
                if (!selectedRole) return;
                try {
                  await deleteRoleMutation.mutateAsync(selectedRole.id);
                  setConfirmDeleteRoleOpen(false);
                } catch {
                  // Error toast handled by deleteRoleMutation
                }
              }}
            >
              Delete role
            </Button>
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={Boolean(memberToRemove)}
        onOpenChange={(open) => {
          if (!open) setMemberToRemove(null);
        }}
        title="Remove member"
        description={`Remove ${memberToRemove?.displayName ?? 'this member'} from ${selectedRole?.name ?? 'this role'}?`}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          {memberToRemove ? (
            <div
              className="rounded-xl border px-3.5 py-2.5 text-[0.8125rem]"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-canvas)'
              }}
            >
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                {memberToRemove.displayName}
              </div>
              <div style={{ color: 'var(--text-secondary)' }}>{memberToRemove.email}</div>
            </div>
          ) : null}
          <p className="text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            They will immediately lose the permissions granted by this role across the merchant workspace.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              disabled={removeMemberMutation.isPending}
              onClick={() => setMemberToRemove(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={removeMemberMutation.isPending}
              loadingLabel="Removing..."
              onClick={async () => {
                if (!memberToRemove) return;
                try {
                  await removeMemberMutation.mutateAsync({
                    roleId: memberToRemove.roleId,
                    membershipId: memberToRemove.membershipId
                  });
                  setMemberToRemove(null);
                } catch {
                  // Error toast handled by removeMemberMutation
                }
              }}
            >
              Remove member
            </Button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
