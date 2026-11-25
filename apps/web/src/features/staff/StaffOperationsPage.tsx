import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  CalendarClock,
  CheckSquare,
  Clock,
  DollarSign,
  Wrench
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { hasPermission } from '@coffee/shared';
import { AnimatedSelect } from '../../design-system/AnimatedSelect.js';
import { EmptyState } from '../../design-system/Feedback.js';
import { StaffInventorySkeleton } from '../../design-system/PageSkeletons.js';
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

  if (branchesQuery.isLoading) {
    return <StaffInventorySkeleton />;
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
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-[1.625rem] font-semibold tracking-tight">
            {t('ops.title')}
          </h1>
          <p className="mt-1 text-[0.875rem]" style={{ color: 'var(--text-secondary)' }}>
            Scheduling, branch attendance, payroll exports, checklists & equipment maintenance.
          </p>
        </div>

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

      {/* Explicit Staging Fixture Disclaimer */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-[0.8125rem]"
        style={{
          borderColor: 'var(--signal-preparing)',
          backgroundColor: 'var(--signal-preparing-bg)',
          color: 'var(--text-primary)'
        }}
      >
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ color: 'var(--signal-preparing)' }}
          aria-hidden="true"
        />
        <span>{t('ops.staging_banner')}</span>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('ops.title')}>
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSearchParams({ tab: tab.id })}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-2xl border px-4 text-[0.875rem] font-semibold transition-colors cursor-pointer"
              style={{
                borderColor: active ? 'var(--accent-primary)' : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                color: active ? 'var(--on-accent, #ffffff)' : 'var(--text-primary)'
              }}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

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
    </div>
  );
}
