import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { StaffRole } from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { ErrorBanner } from '../../design-system/Feedback.js';
import { ModalDialog } from '../../design-system/ModalDialog.js';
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
    queryFn: async () => (await api.store.get()).store
  });

  const usersQuery = useQuery({
    queryKey: ['staff-users'],
    queryFn: async () => (await api.staffUsers.list()).users,
    enabled: staff?.role === 'admin'
  });

  const [storeName, setStoreName] = useState('');
  const [tagline, setTagline] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupInstructions, setPickupInstructions] = useState('');
  const [operatingHoursText, setOperatingHoursText] = useState('');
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

  useEffect(() => {
    const s = storeQuery.data;
    if (s) {
      setStoreName(s.storeName);
      setTagline(s.tagline);
      setPickupAddress(s.pickupAddress);
      setPickupInstructions(s.pickupInstructions);
      setOperatingHoursText(s.operatingHoursText);
      setIsOpen(s.isOpen);
    }
  }, [storeQuery.data]);

  const updateStoreMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.store.update>[0]) => api.store.update(payload),
    onSuccess: (res) => {
      qc.setQueryData(['store'], res.store);
      showToast('Store settings saved');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Save failed.', 'error');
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

      {/* Store Info & Master Open Switch */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          updateStoreMutation.mutate({
            storeName: storeName.trim(),
            tagline: tagline.trim(),
            pickupAddress: pickupAddress.trim(),
            pickupInstructions: pickupInstructions.trim(),
            operatingHoursText: operatingHoursText.trim(),
            isOpen
          });
        }}
        className="surface-card space-y-4 rounded-2xl p-5"
      >
        <div className="flex items-center justify-between gap-4 border-b pb-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <div className="font-semibold">Accepting Pickup Orders</div>
            <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
              Turn off to pause checkout across both Telegram and standalone Web.
            </div>
          </div>
          <Button
            type="button"
            variant={isOpen ? 'destructive' : 'primary'}
            size="sm"
            onClick={() => {
              const next = !isOpen;
              setIsOpen(next);
              updateStoreMutation.mutate({ isOpen: next });
            }}
          >
            {isOpen ? 'Close Store' : 'Open Store'}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="store-name" className="block text-[0.8125rem] font-semibold">
              Store Name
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
            <label htmlFor="store-hours" className="block text-[0.8125rem] font-semibold">
              Operating Hours
            </label>
            <input
              id="store-hours"
              type="text"
              required
              value={operatingHoursText}
              onChange={(e) => setOperatingHoursText(e.target.value)}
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
          <label htmlFor="store-tagline" className="block text-[0.8125rem] font-semibold">
            Tagline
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

        <div className="space-y-1">
          <label htmlFor="pickup-addr" className="block text-[0.8125rem] font-semibold">
            Pickup Counter Address
          </label>
          <input
            id="pickup-addr"
            type="text"
            required
            value={pickupAddress}
            onChange={(e) => setPickupAddress(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="pickup-inst" className="block text-[0.8125rem] font-semibold">
            Pickup Instructions
          </label>
          <textarea
            id="pickup-inst"
            rows={2}
            required
            value={pickupInstructions}
            onChange={(e) => setPickupInstructions(e.target.value)}
            className="w-full rounded-xl border p-3 text-[0.9375rem]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)'
            }}
          />
        </div>

        <div className="flex justify-end">
          <Button
            type="submit"
            loading={updateStoreMutation.isPending}
            loadingLabel="Saving…"
          >
            Save Store Settings
          </Button>
        </div>
      </form>

      {/* Staff Accounts */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-[1.125rem] font-semibold">Staff Accounts</h2>
          <Button size="sm" variant="secondary" onClick={() => setNewStaffOpen(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Add Staff Member</span>
          </Button>
        </div>

        <div className="space-y-2.5">
          {usersQuery.data?.map((u) => (
            <div
              key={u.id}
              className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4"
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
              className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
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
              <label htmlFor="new-staff-role" className="block text-[0.8125rem] font-semibold">
                Role
              </label>
              <select
                id="new-staff-role"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as StaffRole)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              >
                <option value="staff">Barista (Staff)</option>
                <option value="admin">Admin (Owner)</option>
              </select>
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
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.9375rem]"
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
    </div>
  );
}
