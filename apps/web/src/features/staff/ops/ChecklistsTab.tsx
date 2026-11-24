import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellRing,
  Camera,
  CheckSquare,
  ClipboardList,
  Eye,
  FilePlus2,
  GitBranch,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  CHECKLIST_RECURRENCE_RULES,
  CHECKLIST_TYPES,
  type ChecklistRecurrenceRule,
  type ChecklistTemplateItemDef,
  type ChecklistType
} from '@coffee/shared';
import { EmptyState, SectionCard } from '../../../design-system/Feedback.js';
import { ModalDialog } from '../../../design-system/ModalDialog.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { api } from '../../../lib/apiClient.js';
import { useI18n } from '../../../lib/i18n.js';
import { OpsStatusBadge, formatBranchIctTime, formatOpsError } from './opsShared.js';

function PrivateEvidencePreview({
  evidenceUrl,
  label
}: {
  evidenceUrl: string;
  label: string;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  const handleTogglePreview = async () => {
    if (showPreview) {
      setShowPreview(false);
      return;
    }
    setLoadError(null);
    if (!objectUrl) {
      try {
        const blobUrl = await api.staffOps.fetchChecklistEvidenceObjectUrl(evidenceUrl);
        setObjectUrl(blobUrl);
      } catch (err) {
        setLoadError(formatOpsError(err));
        return;
      }
    }
    setShowPreview(true);
  };

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-1.5">
        <OpsStatusBadge tone="ready" label="Private Evidence" />
        <button
          type="button"
          onClick={() => void handleTogglePreview()}
          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
        >
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{showPreview ? 'Hide' : `View (${label})`}</span>
        </button>
      </div>
      {loadError ? (
        <span className="text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
          {loadError}
        </span>
      ) : null}
      {showPreview && objectUrl ? (
        <img
          src={objectUrl}
          alt={`Private checklist evidence for ${label}`}
          className="h-24 w-24 rounded-xl border object-cover"
          style={{ borderColor: 'var(--border-subtle)' }}
        />
      ) : null}
    </div>
  );
}

export function ChecklistsTab({
  activeBranchId,
  canManageChecklists
}: {
  activeBranchId: string;
  canManageChecklists: boolean;
}) {
  const { locale, t } = useI18n();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const templatesQuery = useQuery({
    queryKey: ['staff-ops-checklist-templates', activeBranchId],
    queryFn: () => api.staffOps.listChecklistTemplates(activeBranchId),
    enabled: Boolean(activeBranchId)
  });

  const runsQuery = useQuery({
    queryKey: ['staff-ops-checklist-runs', activeBranchId],
    queryFn: () => api.staffOps.listChecklistRuns({ branchId: activeBranchId }),
    enabled: Boolean(activeBranchId)
  });

  const alertsQuery = useQuery({
    queryKey: ['staff-ops-alerts', activeBranchId],
    queryFn: () => api.staffOps.listOperationalAlerts({ branchId: activeBranchId }),
    enabled: Boolean(activeBranchId)
  });

  const evidenceMigrationQuery = useQuery({
    queryKey: ['staff-ops-evidence-migration', activeBranchId],
    queryFn: () =>
      typeof api.staffOps.getEvidenceMigrationStatus === 'function'
        ? api.staffOps.getEvidenceMigrationStatus(activeBranchId)
        : Promise.resolve({
            totalPrivateEvidenceCount: 0,
            dbPrivateCount: 0,
            supabasePrivateCount: 0,
            legacyPublicPendingRevocationCount: 0,
            sharedReferenceReviewCount: 0,
            unassignedOrAmbiguousCount: 0,
            incompleteOrFailedCount: 0,
            pendingLegacyPublicAssets: [],
            sharedReferenceAssets: [],
            branchReviewAssets: []
          }),
    enabled: Boolean(activeBranchId) && canManageChecklists
  });

  const templates = templatesQuery.data?.templates ?? [];
  const runs = runsQuery.data?.runs ?? [];
  const alerts = alertsQuery.data?.alerts ?? [];
  const unreadAlerts = alertsQuery.data?.unreadCount ?? 0;
  const migrationStatus = evidenceMigrationQuery.data;

  const invalidateChecklists = () => {
    void qc.invalidateQueries({ queryKey: ['staff-ops-checklist-templates'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-checklist-runs'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-alerts'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-evidence-migration'] });
  };

  // Editable SOP Template Builder (no hardcoded single-item or fixed schedule restrictions)
  const [tplCode, setTplCode] = useState('opening_espresso_sop');
  const [tplTitle, setTplTitle] = useState('Opening Espresso Station SOP');
  const [tplTitleKm, setTplTitleKm] = useState('SOP បើកហាងម៉ាស៊ីនកាហ្វេ');
  const [tplType, setTplType] = useState<ChecklistType>('opening');
  const [tplRecurrence, setTplRecurrence] = useState<ChecklistRecurrenceRule>('daily_open');
  const [tplDueTime, setTplDueTime] = useState('07:30');
  const [tplReqAck, setTplReqAck] = useState(true);
  const [tplReqReview, setTplReqReview] = useState(true);
  const [tplSopEn, setTplSopEn] = useState(
    '1. Purge boiler & check 9-bar pressure.\n2. Sanitize steam wand & dial in grinder.'
  );
  const [tplSopKm, setTplSopKm] = useState(
    '១. ពិនិត្យសម្ពាធម៉ាស៊ីន 9-bar និងកម្តៅ។\n២. សម្អាតក្បាលចំហុយ និងកំណត់ម៉ាស៊ីនកិន។'
  );
  const [tplItems, setTplItems] = useState<ChecklistTemplateItemDef[]>([
    {
      itemKey: 'step_1',
      label: 'Verify 9-bar pressure & temperature',
      labelKm: 'ពិនិត្យសម្ពាធ 9-bar និងសីតុណ្ហភាព',
      requiresEvidence: false,
      sortOrder: 1
    }
  ]);

  const addBuilderItem = () => {
    const idx = tplItems.length + 1;
    setTplItems((prev) => [
      ...prev,
      {
        itemKey: `step_${idx}`,
        label: '',
        labelKm: '',
        requiresEvidence: false,
        sortOrder: idx
      }
    ]);
  };

  const updateBuilderItem = (
    idx: number,
    patch: Partial<ChecklistTemplateItemDef>
  ) => {
    setTplItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
  };

  const removeBuilderItem = (idx: number) => {
    setTplItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  const createTplMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createChecklistTemplate({
        branchId: activeBranchId,
        code: tplCode.trim(),
        title: tplTitle.trim(),
        titleKm: tplTitleKm.trim() || null,
        checklistType: tplType,
        recurrenceRule: tplRecurrence,
        dueTimeLocal: tplDueTime,
        requiresAcknowledgment: tplReqAck,
        requiresManagerReview: tplReqReview,
        sopBodyEn: tplSopEn.trim(),
        sopBodyKm: tplSopKm.trim() || null,
        items: tplItems
          .filter((it) => it.label.trim().length >= 2)
          .map((it, idx) => ({
            itemKey: it.itemKey.trim() || `step_${idx + 1}`,
            label: it.label.trim(),
            labelKm: it.labelKm?.trim() || null,
            requiresEvidence: Boolean(it.requiresEvidence),
            sortOrder: idx + 1
          }))
      }),
    onSuccess: (res) => {
      showToast(`Created SOP template ${res.template.title} (v1).`);
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const publishV2Mutation = useMutation({
    mutationFn: (tplId: string) => {
      const tpl = templates.find((x) => x.id === tplId);
      const nextVer = (tpl?.latestVersion?.versionNumber ?? 1) + 1;
      return api.staffOps.publishChecklistVersion(tplId, {
        sopBodyEn: `${tpl?.latestVersion?.sopBodyEn ?? 'SOP'}\nRevised v${nextVer}: Verify grinder hopper hygiene.`,
        sopBodyKm: tpl?.latestVersion?.sopBodyKm ?? null,
        items: [
          ...(tpl?.latestVersion?.items ?? []),
          {
            itemKey: `v${nextVer}_sanitize`,
            label: `SOP v${nextVer} hopper & tray sanitation`,
            labelKm: `ការសម្អាតធុងកាហ្វេ v${nextVer}`,
            requiresEvidence: false,
            sortOrder: 99
          }
        ]
      });
    },
    onSuccess: (res) => {
      showToast(`Published v${res.template.latestVersion?.versionNumber ?? 2} of ${res.template.title}.`);
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const [selectedTplId, setSelectedTplId] = useState('');
  const launchTplId = selectedTplId || templates[0]?.id || '';

  const launchRunMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createChecklistRun({
        branchId: activeBranchId,
        templateId: launchTplId
      }),
    onSuccess: (res) => {
      showToast(`Started checklist run (v${res.run.templateVersionNumber}).`);
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const generateDueMutation = useMutation({
    mutationFn: () => api.staffOps.generateDueChecklists({ branchId: activeBranchId }),
    onSuccess: (res) => {
      showToast(
        `Generated ${res.createdCount} due SOP run(s) (${res.existingSkippedCount} already present).`
      );
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const checkMissedMutation = useMutation({
    mutationFn: () => api.staffOps.checkMissedChecklists({ branchId: activeBranchId }),
    onSuccess: (res) => {
      showToast(
        `Checked missed tasks: ${res.flaggedCount} overdue run(s), ${res.alertsCreatedCount ?? 0} alert(s) sent.`
      );
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const migrateLegacyEvidenceMutation = useMutation({
    mutationFn: () => api.staffOps.migrateLegacyChecklistEvidence({ branchId: activeBranchId }),
    onSuccess: (res) => {
      showToast(
        `Migrated ${res.migratedCount} legacy photo(s), revoked ${res.revokedCount}, shared kept intact for review: ${res.sharedSkippedCount} (${res.failedCount} failed).`
      );
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const markAlertReadMutation = useMutation({
    mutationFn: (alertId: string) => api.staffOps.markOperationalAlertRead(alertId),
    onSuccess: () => invalidateChecklists(),
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const ackMutation = useMutation({
    mutationFn: (runId: string) => api.staffOps.acknowledgeChecklistRun(runId),
    onSuccess: () => {
      showToast('SOP acknowledged.');
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const toggleItemMutation = useMutation({
    mutationFn: (p: { runId: string; itemKey: string; isCompleted: boolean }) =>
      api.staffOps.updateChecklistRunItem(p.runId, p.itemKey, { isCompleted: p.isCompleted }),
    onSuccess: () => invalidateChecklists(),
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const uploadEvidenceMutation = useMutation({
    mutationFn: (p: { runId: string; itemKey: string; dataUrl: string }) =>
      api.staffOps.uploadChecklistEvidence(p.runId, {
        itemKey: p.itemKey,
        title: `Checklist evidence ${p.itemKey}`,
        altText: `Uploaded evidence for ${p.itemKey}`,
        imagePath: p.dataUrl
      }),
    onSuccess: () => {
      showToast('Attached private branch photo evidence.');
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const completeMutation = useMutation({
    mutationFn: (runId: string) => api.staffOps.completeChecklistRun(runId),
    onSuccess: () => {
      showToast('Checklist completed and submitted.');
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const reviewMutation = useMutation({
    mutationFn: (p: { runId: string; decision: 'approve' | 'flag' }) =>
      api.staffOps.reviewChecklistRun(p.runId, {
        decision: p.decision,
        reviewNote: p.decision === 'approve' ? 'Verified on floor inspection.' : 'Needs follow-up.'
      }),
    onSuccess: (_, p) => {
      showToast(`Checklist ${p.decision === 'approve' ? 'approved' : 'flagged'}.`);
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const [reopeningRunId, setReopeningRunId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState('');

  const reopenMutation = useMutation({
    mutationFn: () =>
      api.staffOps.reopenChecklistRun(reopeningRunId!, { reason: reopenReason.trim() }),
    onSuccess: () => {
      showToast('Checklist run reopened with original review audit preserved.');
      setReopeningRunId(null);
      setReopenReason('');
      invalidateChecklists();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const handleEvidenceFile = (runId: string, itemKey: string, file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        uploadEvidenceMutation.mutate({ runId, itemKey, dataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="space-y-6">
      {/* Staff-Visible Branch Manager Missed SOP Alerts */}
      {alerts.length > 0 ? (
        <SectionCard title={`${t('ops.checklists.missed_alerts')} (${unreadAlerts} unread)`}>
          <div className="space-y-2">
            {alerts.slice(0, 6).map((alert) => (
              <div
                key={alert.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                style={{
                  borderColor: alert.readAt ? 'var(--border-subtle)' : 'var(--signal-danger)',
                  backgroundColor: alert.readAt ? 'var(--bg-subtle)' : 'var(--signal-danger-bg)'
                }}
              >
                <div className="space-y-0.5">
                  <div className="font-semibold">{alert.title}</div>
                  <div>{locale === 'km' && alert.messageKm ? alert.messageKm : alert.message}</div>
                </div>
                {!alert.readAt ? (
                  <button
                    type="button"
                    onClick={() => markAlertReadMutation.mutate(alert.id)}
                    className="min-h-[38px] rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}
                  >
                    Mark Read
                  </button>
                ) : (
                  <OpsStatusBadge tone="neutral" label="Read" />
                )}
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {/* Branch-Scoped Legacy Checklist Evidence Migration */}
      {canManageChecklists &&
      migrationStatus &&
      (migrationStatus.legacyPublicPendingRevocationCount > 0 ||
        migrationStatus.sharedReferenceReviewCount > 0 ||
        migrationStatus.incompleteOrFailedCount > 0 ||
        migrationStatus.unassignedOrAmbiguousCount > 0) ? (
        <SectionCard title="Private Evidence Migration Status (Branch-Scoped)">
          <div className="space-y-3 text-[0.8125rem]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                Pending legacy public photos:{' '}
                <strong>{migrationStatus.legacyPublicPendingRevocationCount}</strong>
                {migrationStatus.sharedReferenceReviewCount > 0
                  ? ` · Shared with catalog (kept intact): ${migrationStatus.sharedReferenceReviewCount}`
                  : ''}
                {migrationStatus.unassignedOrAmbiguousCount > 0
                  ? ` · Needs branch assignment: ${migrationStatus.unassignedOrAmbiguousCount}`
                  : ''}
              </div>
              {migrationStatus.legacyPublicPendingRevocationCount > 0 ? (
                <button
                  type="button"
                  disabled={migrateLegacyEvidenceMutation.isPending}
                  onClick={() => migrateLegacyEvidenceMutation.mutate()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy to Private &amp; Revoke Legacy URLs</span>
                </button>
              ) : null}
            </div>
            {migrationStatus.pendingLegacyPublicAssets.map((a) => (
              <div
                key={a.assetId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="min-w-0">
                  <div className="font-semibold">
                    Asset {a.assetId.slice(0, 8)} · Step: {a.migrationStep}
                  </div>
                  {a.migrationError ? (
                    <div style={{ color: 'var(--signal-danger)' }}>{a.migrationError}</div>
                  ) : null}
                </div>
                <OpsStatusBadge
                  tone={a.publicAccessRevoked ? 'ready' : 'preparing'}
                  label={a.publicAccessRevoked ? 'Revoked' : 'Pending Revocation'}
                />
              </div>
            ))}
            {migrationStatus.sharedReferenceAssets.map((a) => (
              <div
                key={a.assetId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-2.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold">
                    Asset {a.assetId.slice(0, 8)} · Private copy migrated; public object retained for live references
                  </div>
                  <div style={{ color: 'var(--text-secondary)' }}>
                    Referenced by:{' '}
                    {a.sharedReferences.map((r) => `${r.sourceType}:${r.label}`).join(', ')}
                  </div>
                </div>
                <OpsStatusBadge tone="preparing" label="Shared Ref Kept (Review)" />
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {/* Start Run, Recurring Due Generation & Missed Checklists Sweep */}
      <SectionCard title="Daily Operating Checklists">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Checklist template to start"
              value={launchTplId}
              onChange={(e) => setSelectedTplId(e.target.value)}
              className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {locale === 'km' && tpl.titleKm ? tpl.titleKm : tpl.title} (v
                  {tpl.latestVersion?.versionNumber ?? 1})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!activeBranchId || !launchTplId || launchRunMutation.isPending}
              onClick={() => launchRunMutation.mutate()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <ClipboardList className="h-4 w-4" aria-hidden="true" />
              <span>Start Checklist Run</span>
            </button>
          </div>

          {canManageChecklists ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!activeBranchId || generateDueMutation.isPending}
                onClick={() => generateDueMutation.mutate()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[0.8125rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>{t('ops.checklists.generate_due')}</span>
              </button>
              <button
                type="button"
                disabled={!activeBranchId || checkMissedMutation.isPending}
                onClick={() => checkMissedMutation.mutate()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[0.8125rem] font-semibold cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <BellRing className="h-4 w-4" aria-hidden="true" />
                <span>Check Missed Deadlines</span>
              </button>
            </div>
          ) : null}
        </div>
      </SectionCard>

      {/* Active & Historical Checklist Runs */}
      {runs.length === 0 ? (
        <EmptyState
          title="No Checklist Runs Yet"
          message="Generate due recurring SOPs or start a manual checklist run above."
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {runs.map((run) => {
            const isLockedAfterCompleteOrReview = [
              'completed',
              'reviewed_approved',
              'reviewed_flagged'
            ].includes(run.status);
            const isReopenable = ['completed', 'reviewed_approved', 'reviewed_flagged'].includes(
              run.status
            );
            const sopBody =
              locale === 'km' && run.sopBodyKmSnapshot
                ? run.sopBodyKmSnapshot
                : run.sopBodyEnSnapshot;

            return (
              <section key={run.id} className="surface-card rounded-3xl p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-[1rem]">
                      <span>
                        {locale === 'km' && run.templateTitleKm
                          ? run.templateTitleKm
                          : run.templateTitle}
                      </span>
                      <OpsStatusBadge tone="accent" label={`SOP v${run.templateVersionNumber}`} />
                      {run.recurrenceSlotKey ? (
                        <OpsStatusBadge tone="neutral" label="Scheduled" />
                      ) : null}
                    </div>
                    <div
                      className="text-[0.75rem] tabular-nums"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {run.localRunDate} · Due {formatBranchIctTime(run.dueAt)}
                      {run.reopenCount > 0 ? ` · Reopened ${run.reopenCount}x` : ''}
                    </div>
                  </div>
                  <OpsStatusBadge
                    tone={
                      run.status === 'reviewed_approved' || run.status === 'completed'
                        ? 'ready'
                        : run.status === 'missed' || run.status === 'reviewed_flagged'
                          ? 'danger'
                          : 'preparing'
                    }
                    label={run.status.replace(/_/g, ' ')}
                  />
                </div>

                <div
                  className="rounded-xl border p-3 text-[0.8125rem] whitespace-pre-line"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  {sopBody}
                </div>

                {!run.acknowledgedAt && !isLockedAfterCompleteOrReview ? (
                  <button
                    type="button"
                    onClick={() => ackMutation.mutate(run.id)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[0.8125rem] font-semibold cursor-pointer"
                    style={{ borderColor: 'var(--accent-primary)', color: 'var(--accent-primary)' }}
                  >
                    <CheckSquare className="h-4 w-4" aria-hidden="true" />
                    <span>Acknowledge SOP Instructions</span>
                  </button>
                ) : null}

                <div className="space-y-2">
                  {run.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[0.8125rem]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <label className="inline-flex min-h-[44px] items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.isCompleted}
                          disabled={isLockedAfterCompleteOrReview}
                          onChange={(e) =>
                            toggleItemMutation.mutate({
                              runId: run.id,
                              itemKey: item.itemKey,
                              isCompleted: e.target.checked
                            })
                          }
                        />
                        <span>
                          {locale === 'km' && item.labelKmSnapshot
                            ? item.labelKmSnapshot
                            : item.labelSnapshot}
                          {item.requiresEvidence ? ' (Photo required)' : ''}
                        </span>
                      </label>
                      <div className="flex items-center gap-2">
                        {item.evidenceUrl ? (
                          <PrivateEvidencePreview
                            evidenceUrl={item.evidenceUrl}
                            label={item.itemKey}
                          />
                        ) : !isLockedAfterCompleteOrReview ? (
                          <label
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-2.5 text-[0.75rem] font-semibold cursor-pointer"
                            style={{
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--bg-subtle)'
                            }}
                          >
                            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Photo</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={(e) =>
                                handleEvidenceFile(run.id, item.itemKey, e.target.files?.[0])
                              }
                            />
                          </label>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {!isLockedAfterCompleteOrReview ? (
                    <button
                      type="button"
                      disabled={completeMutation.isPending}
                      onClick={() => completeMutation.mutate(run.id)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.8125rem] font-semibold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--accent-primary)',
                        color: 'var(--on-accent, #ffffff)'
                      }}
                    >
                      <CheckSquare className="h-4 w-4" aria-hidden="true" />
                      <span>{t('ops.complete_checklist')}</span>
                    </button>
                  ) : null}

                  {canManageChecklists && run.status === 'completed' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => reviewMutation.mutate({ runId: run.id, decision: 'approve' })}
                        className="min-h-[44px] rounded-xl px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                        style={{ backgroundColor: 'var(--signal-ready)', color: '#ffffff' }}
                      >
                        Approve Run
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewMutation.mutate({ runId: run.id, decision: 'flag' })}
                        className="min-h-[44px] rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                        style={{
                          borderColor: 'var(--signal-danger)',
                          color: 'var(--signal-danger)'
                        }}
                      >
                        Flag Issues
                      </button>
                    </>
                  ) : null}

                  {canManageChecklists && isReopenable ? (
                    <button
                      type="button"
                      onClick={() => setReopeningRunId(run.id)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-[0.8125rem] font-semibold cursor-pointer"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-subtle)'
                      }}
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>{t('ops.checklists.reopen')}</span>
                    </button>
                  ) : null}
                </div>

                {run.reviews && run.reviews.length > 0 ? (
                  <div
                    className="rounded-xl border p-2.5 text-[0.75rem] space-y-1"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--bg-subtle)'
                    }}
                  >
                    <div className="flex items-center gap-1.5 font-semibold">
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Review &amp; Reopen Audit History</span>
                    </div>
                    {run.reviews.map((rv) => (
                      <div key={rv.id} style={{ color: 'var(--text-secondary)' }}>
                        <strong>{rv.reviewAction.toUpperCase()}</strong> ({rv.previousStatus} →{' '}
                        {rv.nextStatus}) · {formatBranchIctTime(rv.createdAt)}
                        {rv.note ? ` — "${rv.note}"` : ''}
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {/* Manager SOP Template Authoring & Versioning */}
      {canManageChecklists ? (
        <SectionCard title="SOP Templates & Versioning">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              createTplMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div>
                <label htmlFor="tpl-code-input" className="mb-1 block text-[0.75rem] font-semibold">
                  Template code
                </label>
                <input
                  id="tpl-code-input"
                  type="text"
                  aria-label="Template code"
                  value={tplCode}
                  onChange={(e) => setTplCode(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
              <div>
                <label htmlFor="tpl-title-input" className="mb-1 block text-[0.75rem] font-semibold">
                  Template title
                </label>
                <input
                  id="tpl-title-input"
                  type="text"
                  aria-label="Template title"
                  value={tplTitle}
                  onChange={(e) => setTplTitle(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
              <div>
                <label htmlFor="tpl-title-km-input" className="mb-1 block text-[0.75rem] font-semibold">
                  Khmer Title (ភាសាខ្មែរ)
                </label>
                <input
                  id="tpl-title-km-input"
                  type="text"
                  aria-label="Khmer template title"
                  value={tplTitleKm}
                  onChange={(e) => setTplTitleKm(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <div>
                <label htmlFor="tpl-type-select" className="mb-1 block text-[0.75rem] font-semibold">
                  Checklist type
                </label>
                <select
                  id="tpl-type-select"
                  aria-label="Checklist type"
                  value={tplType}
                  onChange={(e) => setTplType(e.target.value as ChecklistType)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  {CHECKLIST_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {ct.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-recurrence-select" className="mb-1 block text-[0.75rem] font-semibold">
                  Recurrence schedule
                </label>
                <select
                  id="tpl-recurrence-select"
                  aria-label="Recurrence schedule"
                  value={tplRecurrence}
                  onChange={(e) => setTplRecurrence(e.target.value as ChecklistRecurrenceRule)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                >
                  {CHECKLIST_RECURRENCE_RULES.map((rule) => (
                    <option key={rule} value={rule}>
                      {rule.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="tpl-due-time" className="mb-1 block text-[0.75rem] font-semibold">
                  Due Time (ICT)
                </label>
                <input
                  id="tpl-due-time"
                  type="time"
                  aria-label="Due Time ICT"
                  value={tplDueTime}
                  onChange={(e) => setTplDueTime(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem] tabular-nums"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
              <div className="flex flex-col justify-end gap-1 pb-1 text-[0.8125rem]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tplReqAck}
                    onChange={(e) => setTplReqAck(e.target.checked)}
                  />
                  <span>Require SOP acknowledgment</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tplReqReview}
                    onChange={(e) => setTplReqReview(e.target.checked)}
                  />
                  <span>Require manager review</span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="tpl-sop-en" className="mb-1 block text-[0.75rem] font-semibold">
                  SOP Instructions (English)
                </label>
                <textarea
                  id="tpl-sop-en"
                  rows={2}
                  aria-label="SOP instructions"
                  value={tplSopEn}
                  onChange={(e) => setTplSopEn(e.target.value)}
                  className="w-full rounded-xl border p-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
              <div>
                <label htmlFor="tpl-sop-km" className="mb-1 block text-[0.75rem] font-semibold">
                  SOP Instructions (Khmer / ខ្មែរ)
                </label>
                <textarea
                  id="tpl-sop-km"
                  rows={2}
                  aria-label="Khmer SOP instructions"
                  value={tplSopKm}
                  onChange={(e) => setTplSopKm(e.target.value)}
                  className="w-full rounded-xl border p-3 text-[0.875rem]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                />
              </div>
            </div>

            {/* Multi-item Checklist Builder */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[0.8125rem] font-semibold">
                  Checklist Items ({tplItems.length})
                </span>
                <button
                  type="button"
                  onClick={addBuilderItem}
                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-3 text-[0.75rem] font-semibold cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Checklist Item</span>
                </button>
              </div>
              {tplItems.map((it, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 gap-2 rounded-2xl border p-3 sm:grid-cols-12"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <input
                    type="text"
                    aria-label={idx === 0 ? 'First checklist item label' : `Checklist item ${idx + 1} EN`}
                    value={it.label}
                    onChange={(e) => updateBuilderItem(idx, { label: e.target.value })}
                    placeholder="Item label (EN)"
                    className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] sm:col-span-5"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <input
                    type="text"
                    aria-label={`Checklist item ${idx + 1} KM`}
                    value={it.labelKm ?? ''}
                    onChange={(e) => updateBuilderItem(idx, { labelKm: e.target.value })}
                    placeholder="Item label (Khmer)"
                    className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] sm:col-span-4"
                    style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
                  />
                  <label className="inline-flex min-h-[44px] items-center gap-1.5 text-[0.75rem] font-semibold cursor-pointer sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={it.requiresEvidence}
                      onChange={(e) =>
                        updateBuilderItem(idx, { requiresEvidence: e.target.checked })
                      }
                    />
                    <span>Photo Req.</span>
                  </label>
                  <button
                    type="button"
                    aria-label={`Remove item ${idx + 1}`}
                    onClick={() => removeBuilderItem(idx)}
                    disabled={tplItems.length <= 1}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border px-2 cursor-pointer disabled:opacity-40 sm:col-span-1"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={!activeBranchId || createTplMutation.isPending}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <FilePlus2 className="h-4 w-4" aria-hidden="true" />
              <span>Create Versioned SOP Template</span>
            </button>
          </form>

          <div className="space-y-2 pt-3">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span>
                  <strong>{locale === 'km' && tpl.titleKm ? tpl.titleKm : tpl.title}</strong> ·{' '}
                  {tpl.recurrenceRule} · {tpl.dueTimeLocal} ICT · v
                  {tpl.latestVersion?.versionNumber ?? 1} ({tpl.versionsCount} version(s))
                </span>
                <button
                  type="button"
                  onClick={() => publishV2Mutation.mutate(tpl.id)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                >
                  <GitBranch className="h-4 w-4" aria-hidden="true" />
                  <span>Publish Next Version</span>
                </button>
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {/* Reopen Reviewed Checklist Dialog */}
      <ModalDialog
        open={Boolean(reopeningRunId)}
        onOpenChange={(open) => {
          if (!open) setReopeningRunId(null);
        }}
        title={t('ops.checklists.reopen')}
        description="Preserves the original approval/flag record in the immutable review history while allowing corrections."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            reopenMutation.mutate();
          }}
        >
          <div>
            <label htmlFor="reopen-reason-input" className="mb-1 block text-[0.8125rem] font-semibold">
              Mandatory Reopen Reason
            </label>
            <input
              id="reopen-reason-input"
              type="text"
              required
              minLength={5}
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="Explain why completed/reviewed run needs correction..."
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReopeningRunId(null)}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={reopenMutation.isPending || reopenReason.trim().length < 5}
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              Confirm Reopen
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
