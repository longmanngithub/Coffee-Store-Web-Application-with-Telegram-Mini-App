import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Clock,
  DollarSign,
  Wrench
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { hasPermission } from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { Button } from '../../design-system/Button.js';
import { EmptyState } from '../../design-system/Feedback.js';
import { PageTransition } from '../../design-system/MotionPrimitives.js';
import { StaffOperationsSkeleton } from '../../design-system/PageSkeletons.js';
import { StaffPageHeader, StaffSubTabs } from '../../design-system/StaffLayoutPrimitives.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api } from '../../lib/apiClient.js';
import { useI18n } from '../../lib/i18n.js';
import { useStaffAuth } from './StaffAuthContext.js';
import { useOptionalStaffBranch } from './StaffBranchContext.js';
import { ChecklistsTab } from './ops/ChecklistsTab.js';
import { MaintenanceTab } from './ops/MaintenanceTab.js';
import { MyShiftAndKioskTab } from './ops/MyShiftAndKioskTab.js';
import { SchedulesTab } from './ops/SchedulesTab.js';
import { TimesheetsAndTipsTab } from './ops/TimesheetsAndTipsTab.js';
import { TrainingTab } from './ops/TrainingTab.js';

type OpsTabKey = 'my_shift' | 'schedules' | 'timesheets_tips' | 'training' | 'checklists' | 'maintenance';

export function StaffOperationsPage() {
  const { staff } = useStaffAuth();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();

  const branchesQuery = useQuery({
    queryKey: ['staff-locations'],
    queryFn: () => api.locations.list()
  });

  const permissions = staff?.permissions ?? [];
  const canSelfAccess =
    hasPermission(permissions, 'ops.self.access') ||
    hasPermission(permissions, 'ops.schedules.manage') ||
    hasPermission(permissions, 'ops.payroll.manage') ||
    hasPermission(permissions, 'ops.training.manage') ||
    hasPermission(permissions, 'ops.checklists.manage') ||
    hasPermission(permissions, 'ops.maintenance.manage');
  const canManageSchedules = hasPermission(permissions, 'ops.schedules.manage');
  const canManagePayroll = hasPermission(permissions, 'ops.payroll.manage');
  const canManageTraining = hasPermission(permissions, 'ops.training.manage');
  const canManageChecklists = hasPermission(permissions, 'ops.checklists.manage');
  const canManageMaintenance = hasPermission(permissions, 'ops.maintenance.manage');

  const accessibleBranches = useMemo(() => {
    const all = branchesQuery.data?.locations ?? [];
    if (!staff || staff.branchScopeMode !== 'selected_branches') return all;
    const allowed = new Set(staff.branchIds ?? []);
    return all.filter((b) => allowed.has(b.id));
  }, [branchesQuery.data?.locations, staff]);

  const staffBranch = useOptionalStaffBranch();
  const workspaceBranchId = staffBranch?.activeBranchId ?? '';
  const isBranchLocked = staffBranch?.isLocked ?? false;
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const activeBranchId = isBranchLocked
    ? workspaceBranchId
    : selectedBranchId || workspaceBranchId || accessibleBranches[0]?.id || '';

  useEffect(() => {
    if (!selectedBranchId && accessibleBranches[0]?.id) {
      setSelectedBranchId(accessibleBranches[0].id);
    }
  }, [accessibleBranches, selectedBranchId]);

  const tabs = useMemo(() => {
    const list: Array<{ id: OpsTabKey; label: string; icon: typeof Clock }> = [];
    if (canSelfAccess) {
      list.push({ id: 'my_shift', label: t('ops.tab.my_shift'), icon: Clock });
    }
    if (canManageSchedules) {
      list.push({ id: 'schedules', label: t('ops.tab.schedules'), icon: CalendarClock });
    }
    if (canManagePayroll) {
      list.push({ id: 'timesheets_tips', label: t('ops.tab.timesheets_tips'), icon: DollarSign });
    }
    if (canManageTraining) {
      list.push({ id: 'training', label: t('ops.tab.training'), icon: Award });
    }
    if (canSelfAccess || canManageChecklists) {
      list.push({ id: 'checklists', label: t('ops.tab.checklists'), icon: CheckSquare });
    }
    if (canManageMaintenance) {
      list.push({ id: 'maintenance', label: t('ops.tab.maintenance'), icon: Wrench });
    }
    return list;
  }, [
    canSelfAccess,
    canManageSchedules,
    canManagePayroll,
    canManageTraining,
    canManageChecklists,
    canManageMaintenance,
    t
  ]);

  const requestedTab = searchParams.get('tab') as OpsTabKey | null;
  const activeTab: OpsTabKey =
    requestedTab && tabs.some((tb) => tb.id === requestedTab)
      ? requestedTab
      : tabs[0]?.id ?? 'my_shift';

  const qc = useQueryClient();
  const { showToast } = useToast();
  const signoffQuery = useQuery({
    queryKey: ['staff-ops-signoff'],
    queryFn: () =>
      api.staffOps.getSignoff().catch(() => ({
        signoff: { status: 'staging' as const, signedOffAt: null, signedOffBy: null }
      })),
    retry: false
  });
  const approveSignoffMutation = useMutation({
    mutationFn: () => api.staffOps.updateSignoff({ status: 'approved' }),
    onSuccess: (res) => {
      qc.setQueryData(['staff-ops-signoff'], res);
      void qc.invalidateQueries({ queryKey: ['staff-ops-signoff'] });
      void qc.invalidateQueries({ queryKey: ['staff-ops-policy'] });
      showToast('HR & Finance sign-off recorded. Live operations enabled.');
    },
    onError: (err) => {
      showToast(err instanceof Error ? err.message : 'Unable to record sign-off', 'error');
    }
  });
  const isOpsApproved = signoffQuery.data?.signoff.status === 'approved';
  const canSignOffOps = canManagePayroll || canManageSchedules;

  if (branchesQuery.isLoading) {
    return <StaffOperationsSkeleton />;
  }

  if (!canSelfAccess || tabs.length === 0) {
    return (
      <EmptyState
        title="Operations Access Restricted"
        message="Your current role does not include staff daily operations permissions."
      />
    );
  }

  return (
    <PageTransition className="min-w-0 space-y-6">
      <StaffPageHeader
        title={t('ops.title')}
        subtitle="Scheduling, branch attendance, payroll exports, checklists & equipment maintenance."
        actions={
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2.5 sm:w-auto">
            {isOpsApproved ? (
              <span
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-[0.75rem] font-semibold"
                style={{
                  backgroundColor: 'var(--signal-ready-bg)',
                  color: 'var(--signal-ready)'
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>HR &amp; Finance Live</span>
              </span>
            ) : null}
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
              <label
                htmlFor="ops-branch-selector"
                className="shrink-0 text-[0.8125rem] font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                Branch
              </label>
              <div className="min-w-[220px] flex-1 sm:flex-initial">
                <AnimatedSelect
                  id="ops-branch-selector"
                  searchable
                  disabled={isBranchLocked}
                  aria-label="Branch"
                  value={activeBranchId}
                  onChange={(val) => {
                    setSelectedBranchId(val);
                    staffBranch?.setActiveBranchId(val);
                  }}
                  options={accessibleBranches.map((b) => ({ value: b.id, label: b.name }))}
                />
              </div>
            </div>
          </div>
        }
      />

      {!isOpsApproved ? (
        <div
          role="note"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-[0.8125rem]"
          style={{
            borderColor: 'var(--signal-preparing)',
            backgroundColor: 'var(--signal-preparing-bg)',
            color: 'var(--text-primary)'
          }}
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--signal-preparing)' }}
              aria-hidden="true"
            />
            <span>{t('ops.staging_banner')}</span>
          </div>
          {canSignOffOps ? (
            <Button
              type="button"
              size="sm"
              loading={approveSignoffMutation.isPending}
              onClick={() => approveSignoffMutation.mutate()}
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Approve HR &amp; Finance Go-Live</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      <StaffSubTabs
        tabs={tabs}
        activeTab={activeTab}
        onChange={(id) => setSearchParams({ tab: id })}
        ariaLabel={t('ops.title')}
      />

      {activeTab === 'my_shift' ? <MyShiftAndKioskTab activeBranchId={activeBranchId} /> : null}
      {activeTab === 'schedules' && canManageSchedules ? (
        <SchedulesTab activeBranchId={activeBranchId} />
      ) : null}
      {activeTab === 'timesheets_tips' && canManagePayroll ? (
        <TimesheetsAndTipsTab activeBranchId={activeBranchId} />
      ) : null}
      {activeTab === 'training' && canManageTraining ? (
        <TrainingTab activeBranchId={activeBranchId} />
      ) : null}
      {activeTab === 'checklists' ? (
        <ChecklistsTab activeBranchId={activeBranchId} canManageChecklists={canManageChecklists} />
      ) : null}
      {activeTab === 'maintenance' && canManageMaintenance ? (
        <MaintenanceTab activeBranchId={activeBranchId} />
      ) : null}
    </PageTransition>
  );
}
