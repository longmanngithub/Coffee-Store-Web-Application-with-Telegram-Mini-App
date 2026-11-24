import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, ClipboardCheck, Shield } from 'lucide-react';
import { useState } from 'react';
import {
  PERFORMANCE_REVIEW_TYPES,
  PERFORMANCE_REVIEW_VISIBILITIES,
  SKILL_PROFICIENCY_LEVELS,
  TRAINING_CATEGORIES,
  type PerformanceReviewType,
  type PerformanceReviewVisibility,
  type SkillProficiencyLevel,
  type TrainingCategory
} from '@coffee/shared';
import { SectionCard } from '../../../design-system/Feedback.js';
import { useToast } from '../../../design-system/ToastContext.js';
import { api } from '../../../lib/apiClient.js';
import { OpsStatusBadge, formatOpsError } from './opsShared.js';

export function TrainingTab({ activeBranchId }: { activeBranchId: string }) {
  const { showToast } = useToast();
  const qc = useQueryClient();

  const rosterQuery = useQuery({
    queryKey: ['staff-ops-roster', activeBranchId],
    queryFn: () => api.staffOps.listRoster(activeBranchId),
    enabled: Boolean(activeBranchId)
  });
  const modulesQuery = useQuery({
    queryKey: ['staff-ops-training-modules'],
    queryFn: () => api.staffOps.listTrainingModules()
  });
  const assignmentsQuery = useQuery({
    queryKey: ['staff-ops-training-assignments', activeBranchId],
    queryFn: () => api.staffOps.listTrainingAssignments({ branchId: activeBranchId }),
    enabled: Boolean(activeBranchId)
  });

  const roster = rosterQuery.data?.roster ?? [];
  const modules = modulesQuery.data?.modules ?? [];
  const assignments = assignmentsQuery.data?.assignments ?? [];

  const [selectedMemberId, setSelectedMemberId] = useState('');
  const targetMemberId = selectedMemberId || roster[0]?.membershipId || '';

  const skillsQuery = useQuery({
    queryKey: ['staff-ops-skills', targetMemberId],
    queryFn: () => api.staffOps.listSkills(targetMemberId || undefined),
    enabled: Boolean(targetMemberId)
  });
  const goalsQuery = useQuery({
    queryKey: ['staff-ops-goals', targetMemberId],
    queryFn: () => api.staffOps.listGoals(targetMemberId || undefined),
    enabled: Boolean(targetMemberId)
  });
  const reviewsQuery = useQuery({
    queryKey: ['staff-ops-reviews', targetMemberId],
    queryFn: () => api.staffOps.listPerformanceReviews(targetMemberId || undefined),
    enabled: Boolean(targetMemberId)
  });
  const contextQuery = useQuery({
    queryKey: ['staff-ops-staff-context', targetMemberId],
    queryFn: () => api.staffOps.getStaffOperationalContext(targetMemberId),
    enabled: Boolean(targetMemberId)
  });

  const invalidateTraining = () => {
    void qc.invalidateQueries({ queryKey: ['staff-ops-training-modules'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-training-assignments'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-skills'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-goals'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-reviews'] });
    void qc.invalidateQueries({ queryKey: ['staff-ops-my-training'] });
  };

  // New module form
  const [modCode, setModCode] = useState('espresso_calibration');
  const [modTitle, setModTitle] = useState('Espresso Grinder Calibration & Extraction');
  const [modCategory, setModCategory] = useState<TrainingCategory>('espresso_craft');
  const [modValidityDays, setModValidityDays] = useState('180');

  const createModMutation = useMutation({
    mutationFn: () =>
      api.staffOps.upsertTrainingModule({
        code: modCode.trim(),
        title: modTitle.trim(),
        category: modCategory,
        isMandatory: true,
        validityDays: modValidityDays ? Number(modValidityDays) : null
      }),
    onSuccess: (res) => {
      showToast(`Saved training module ${res.module.title}.`);
      invalidateTraining();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Assign module
  const [assignModuleId, setAssignModuleId] = useState('');
  const [assignExpires, setAssignExpires] = useState('');
  const effectiveModuleId = assignModuleId || modules[0]?.id || '';

  const assignMutation = useMutation({
    mutationFn: () =>
      api.staffOps.assignTraining({
        membershipId: targetMemberId,
        moduleId: effectiveModuleId,
        expiresAt: assignExpires ? new Date(`${assignExpires}T23:59:00+07:00`).toISOString() : null
      }),
    onSuccess: () => {
      showToast('Assigned training module.');
      invalidateTraining();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const completeAssignMutation = useMutation({
    mutationFn: (assignmentId: string) =>
      api.staffOps.updateTrainingAssignment(assignmentId, { status: 'completed' }),
    onSuccess: () => {
      showToast('Marked training assignment completed & certified.');
      invalidateTraining();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Skill & Goal
  const [skillCode, setSkillCode] = useState('milk_steaming');
  const [skillName, setSkillName] = useState('Microfoam Texture & Temp Control');
  const [proficiency, setProficiency] = useState<SkillProficiencyLevel>('proficient');

  const saveSkillMutation = useMutation({
    mutationFn: () =>
      api.staffOps.upsertSkill({
        membershipId: targetMemberId,
        skillCode: skillCode.trim(),
        skillName: skillName.trim(),
        proficiency
      }),
    onSuccess: () => {
      showToast('Saved staff skill proficiency.');
      invalidateTraining();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const [goalTitle, setGoalTitle] = useState('');
  const saveGoalMutation = useMutation({
    mutationFn: () =>
      api.staffOps.upsertGoal({
        membershipId: targetMemberId,
        title: goalTitle.trim(),
        status: 'active'
      }),
    onSuccess: () => {
      showToast('Added staff coaching goal.');
      setGoalTitle('');
      invalidateTraining();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  // Evaluation / Feedback
  const [reviewType, setReviewType] = useState<PerformanceReviewType>('coaching_feedback');
  const [visibility, setVisibility] = useState<PerformanceReviewVisibility>('shared_with_staff');
  const [reviewSummary, setReviewSummary] = useState('');

  const createReviewMutation = useMutation({
    mutationFn: () =>
      api.staffOps.createPerformanceReview({
        membershipId: targetMemberId,
        branchId: activeBranchId,
        reviewType,
        visibility,
        summary: reviewSummary.trim(),
        includeOperationalContext: true
      }),
    onSuccess: () => {
      showToast(`Recorded ${visibility === 'manager_only_confidential' ? 'confidential evaluation' : 'shared feedback'}.`);
      setReviewSummary('');
      invalidateTraining();
    },
    onError: (err) => showToast(formatOpsError(err), 'error')
  });

  const opContext = contextQuery.data?.context;
  const reviews = reviewsQuery.data?.reviews ?? [];
  const skills = skillsQuery.data?.skills ?? [];
  const goals = goalsQuery.data?.goals ?? [];

  return (
    <div className="space-y-6">
      {/* Staff Member Selector & Read-Only Operational Context */}
      <SectionCard title="Staff Focus & Read-Only Operational Context">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label htmlFor="tp-staff-select" className="mb-1 block text-[0.75rem] font-semibold">
              Staff Member
            </label>
            <select
              id="tp-staff-select"
              value={targetMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            >
              {roster.map((m) => (
                <option key={m.membershipId} value={m.membershipId}>
                  {m.displayName} ({m.roleKey})
                </option>
              ))}
            </select>
          </div>
          {opContext ? (
            <div
              className="rounded-2xl border p-3.5 text-[0.8125rem] space-y-1"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              <div className="font-semibold">
                Context ({opContext.periodStart}–{opContext.periodEnd})
              </div>
              <div className="tabular-nums">
                Shifts worked: {opContext.shiftsWorked} ({opContext.onTimeShiftCount} on-time,{' '}
                {opContext.lateShiftCount} late) · KDS completed: {opContext.kdsTicketsCompleted} ·
                Checklists: {opContext.checklistsCompleted}
              </div>
              <div className="text-[0.75rem]" style={{ color: 'var(--text-secondary)' }}>
                {opContext.disclaimer}
              </div>
            </div>
          ) : null}
        </div>
      </SectionCard>

      {/* Training Modules & Assignments */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Training Catalog & Assign Certification">
          <form
            className="space-y-3 pb-3 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              createModMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                aria-label="Training module code"
                value={modCode}
                onChange={(e) => setModCode(e.target.value)}
                placeholder="food_safety"
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <select
                aria-label="Training category"
                value={modCategory}
                onChange={(e) => setModCategory(e.target.value as TrainingCategory)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {TRAINING_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                aria-label="Training module title"
                value={modTitle}
                onChange={(e) => setModTitle(e.target.value)}
                className="sm:col-span-2 min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <input
                type="number"
                aria-label="Validity days"
                value={modValidityDays}
                onChange={(e) => setModValidityDays(e.target.value)}
                placeholder="Validity days"
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              Save Training Module
            </button>
          </form>

          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              assignMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                aria-label="Module to assign"
                value={effectiveModuleId}
                onChange={(e) => setAssignModuleId(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
              <input
                type="date"
                aria-label="Certification expiry date"
                value={assignExpires}
                onChange={(e) => setAssignExpires(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem] tabular-nums"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
            </div>
            <button
              type="submit"
              disabled={!targetMemberId || !effectiveModuleId}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <Award className="h-4 w-4" aria-hidden="true" />
              <span>Assign to Staff</span>
            </button>
          </form>
        </SectionCard>

        <SectionCard title="Branch Training & Certification Status">
          <div className="space-y-2.5">
            {assignments.map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3 text-[0.8125rem]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="font-semibold">
                    {a.staffName} · {a.moduleTitle}
                  </div>
                  <div className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                    Status: {a.status}
                    {a.expiresAt ? ` · Expires ${a.expiresAt.slice(0, 10)}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {a.isExpired ? (
                    <OpsStatusBadge tone="danger" label="Expired" />
                  ) : a.isExpiringSoon ? (
                    <OpsStatusBadge tone="preparing" label="Expiring Soon" />
                  ) : (
                    <OpsStatusBadge tone={a.status === 'completed' ? 'ready' : 'neutral'} label={a.status} />
                  )}
                  {a.status !== 'completed' ? (
                    <button
                      type="button"
                      onClick={() => completeAssignMutation.mutate(a.id)}
                      className="min-h-[44px] rounded-xl border px-3 text-[0.8125rem] font-semibold cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
                    >
                      Mark Certified
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      {/* Skills, Goals & Manager Feedback / Confidential Evaluations */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SectionCard title="Skills & Coaching Goals">
          <form
            className="space-y-2 pb-3 border-b"
            style={{ borderColor: 'var(--border-subtle)' }}
            onSubmit={(e) => {
              e.preventDefault();
              saveSkillMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                aria-label="Skill code"
                value={skillCode}
                onChange={(e) => setSkillCode(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <input
                type="text"
                aria-label="Skill name"
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              />
              <select
                aria-label="Skill proficiency"
                value={proficiency}
                onChange={(e) => setProficiency(e.target.value as SkillProficiencyLevel)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {SKILL_PROFICIENCY_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={!targetMemberId}
              className="min-h-[44px] rounded-xl border px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
            >
              Record Skill Level
            </button>
          </form>

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveGoalMutation.mutate();
            }}
          >
            <input
              type="text"
              aria-label="New coaching goal"
              value={goalTitle}
              onChange={(e) => setGoalTitle(e.target.value)}
              placeholder="New goal (e.g. Zero milk waste this week)"
              className="min-h-[44px] flex-1 rounded-xl border px-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <button
              type="submit"
              disabled={!targetMemberId || goalTitle.trim().length < 2}
              className="min-h-[44px] rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              Add Goal
            </button>
          </form>

          <div className="space-y-1.5 text-[0.8125rem]">
            {skills.map((s) => (
              <div key={s.id} className="flex justify-between rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>{s.skillName}</span>
                <strong>{s.proficiency.replace(/_/g, ' ')}</strong>
              </div>
            ))}
            {goals.map((g) => (
              <div key={g.id} className="flex justify-between rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <span>{g.title}</span>
                <OpsStatusBadge tone={g.status === 'achieved' ? 'ready' : 'accent'} label={g.status} />
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard title="Manager Evaluations & Coaching Notes">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              createReviewMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                aria-label="Evaluation type"
                value={reviewType}
                onChange={(e) => setReviewType(e.target.value as PerformanceReviewType)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {PERFORMANCE_REVIEW_TYPES.map((rt) => (
                  <option key={rt} value={rt}>
                    {rt.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
              <select
                aria-label="Evaluation visibility"
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as PerformanceReviewVisibility)}
                className="min-h-[44px] rounded-xl border px-3 text-[0.875rem]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
              >
                {PERFORMANCE_REVIEW_VISIBILITIES.map((vis) => (
                  <option key={vis} value={vis}>
                    {vis === 'manager_only_confidential'
                      ? 'Manager-Only Confidential'
                      : 'Shared with Staff'}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={3}
              required
              minLength={5}
              aria-label="Evaluation summary"
              value={reviewSummary}
              onChange={(e) => setReviewSummary(e.target.value)}
              placeholder="Write coaching feedback or confidential manager evaluation..."
              className="w-full rounded-xl border p-3 text-[0.875rem]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-canvas)' }}
            />
            <button
              type="submit"
              disabled={!targetMemberId || reviewSummary.trim().length < 5}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-[0.875rem] font-semibold cursor-pointer"
              style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--on-accent, #ffffff)' }}
            >
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              <span>Save Evaluation</span>
            </button>
          </form>

          <div className="space-y-2">
            {reviews.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl border p-3 text-[0.8125rem] space-y-1.5"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-subtle)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {r.reviewType.replace(/_/g, ' ')} · {r.staffName}
                  </span>
                  <OpsStatusBadge
                    tone={r.visibility === 'manager_only_confidential' ? 'danger' : 'ready'}
                    label={
                      r.visibility === 'manager_only_confidential'
                        ? 'Manager-Only Confidential'
                        : 'Shared with Staff'
                    }
                  />
                </div>
                <p>{r.summary}</p>
                {r.visibility === 'manager_only_confidential' ? (
                  <div className="inline-flex items-center gap-1 text-[0.75rem]" style={{ color: 'var(--signal-danger)' }}>
                    <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Hidden from barista self-portal</span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
