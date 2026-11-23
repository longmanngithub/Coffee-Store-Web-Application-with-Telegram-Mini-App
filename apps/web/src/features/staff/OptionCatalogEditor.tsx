import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  formatUsdDelta,
  type OptionSelectionType,
  type OptionValueDto,
  type TemperatureMode
} from '@coffee/shared';
import { Button } from '../../design-system/Button.js';
import { useToast } from '../../design-system/ToastContext.js';
import { api, ApiClientError, type StaffMenuResponse } from '../../lib/apiClient.js';

export type StaffOptionGroup = StaffMenuResponse['optionGroups'][number];

export interface GroupBindingDraft {
  enabled: boolean;
  isRequired: boolean;
  defaultOptionValueId: string | null;
}

const REAL_WORLD_DEFAULT_CODES: Record<string, string> = {
  temperature: 'hot',
  size: 'regular',
  milk: 'whole',
  sweetness: '50',
  ice_level: 'regular'
};

export function getRealWorldDefaultValueId(
  group: StaffOptionGroup,
  preferredCode?: string
): string | null {
  if (group.selectionType === 'multi') return null;
  const targetCode = preferredCode ?? REAL_WORLD_DEFAULT_CODES[group.code];
  if (targetCode) {
    const matched = group.values.find((v) => v.code === targetCode);
    if (matched) return matched.id;
  }
  return group.values.find((v) => v.isAvailable)?.id ?? group.values[0]?.id ?? null;
}

export function isGroupLockedByTemp(groupCode: string, mode?: TemperatureMode): boolean {
  if (!mode) return false;
  if (mode === 'hot_only') {
    return groupCode === 'temperature' || groupCode === 'ice_level';
  }
  if (mode === 'iced_only') {
    return groupCode === 'temperature';
  }
  return false;
}

function parsePriceDeltaCents(dollarsText: string): number {
  const num = Number(dollarsText);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error('Enter a valid non-negative USD upcharge.');
  }
  return Math.round(num * 100);
}

function BinaryOptionSwitch({
  checked,
  label,
  onToggle
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-[0.8125rem] font-semibold transition-colors cursor-pointer sm:min-h-[36px]"
      style={{
        backgroundColor: checked ? 'var(--accent-tint)' : 'var(--bg-canvas)',
        borderColor: checked ? 'var(--accent-primary)' : 'var(--border-subtle)',
        color: checked ? 'var(--accent-primary)' : 'var(--text-secondary)'
      }}
    >
      <span
        className="h-2 w-2 rounded-full"
        style={{ backgroundColor: checked ? 'var(--accent-primary)' : 'var(--text-secondary)' }}
        aria-hidden="true"
      />
      <span>{label}</span>
    </button>
  );
}

export function OptionCatalogEditor({
  optionGroups,
  mode,
  temperatureMode,
  groupConfigs,
  onChangeGroupConfig,
  onGroupCreated,
  onGroupDeleted,
  onValueDeleted
}: {
  optionGroups: StaffOptionGroup[];
  mode: 'drink' | 'global';
  temperatureMode?: TemperatureMode;
  groupConfigs?: Record<string, GroupBindingDraft>;
  onChangeGroupConfig?: (groupId: string, next: GroupBindingDraft) => void;
  onGroupCreated?: (group: StaffOptionGroup) => void;
  onGroupDeleted?: (groupId: string) => void;
  onValueDeleted?: (groupId: string, valueId: string) => void;
}) {
  const qc = useQueryClient();
  const { showToast } = useToast();

  // Which option groups are expanded for choice management & default selection
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set());

  // Inline "+ Add Choice" state per group
  const [addingChoiceGroupId, setAddingChoiceGroupId] = useState<string | null>(null);
  const [newChoiceLabel, setNewChoiceLabel] = useState('');
  const [newChoicePriceDollars, setNewChoicePriceDollars] = useState('0.00');
  const [newChoiceMaxQuantity, setNewChoiceMaxQuantity] = useState('1');
  const [newChoiceIcedOnly, setNewChoiceIcedOnly] = useState(false);

  // Inline "Edit Choice" state
  const [editingValueId, setEditingValueId] = useState<string | null>(null);
  const [editChoiceLabel, setEditChoiceLabel] = useState('');
  const [editChoicePriceDollars, setEditChoicePriceDollars] = useState('0.00');
  const [editChoiceMaxQuantity, setEditChoiceMaxQuantity] = useState('1');
  const [editChoiceIcedOnly, setEditChoiceIcedOnly] = useState(false);
  const [editChoiceAvailable, setEditChoiceAvailable] = useState(true);
  const [confirmDeleteValueId, setConfirmDeleteValueId] = useState<string | null>(null);

  // Inline "Edit Group" state
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupType, setEditGroupType] = useState<OptionSelectionType>('single');
  const [editGroupRequired, setEditGroupRequired] = useState(true);
  const [editGroupIcedOnly, setEditGroupIcedOnly] = useState(false);
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);

  // Inline "+ New Option Group" composer state
  const [creatingGroupOpen, setCreatingGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupType, setNewGroupType] = useState<OptionSelectionType>('single');
  const [newGroupRequired, setNewGroupRequired] = useState(true);
  const [newGroupIcedOnly, setNewGroupIcedOnly] = useState(false);

  function invalidateCatalogQueries() {
    void qc.invalidateQueries({ queryKey: ['menu'] });
    void qc.invalidateQueries({ queryKey: ['product'] });
  }

  function updateCachedMenu(updater: (prev: StaffMenuResponse) => StaffMenuResponse) {
    qc.setQueryData<StaffMenuResponse>(['staff-menu'], (prev) => (prev ? updater(prev) : prev));
  }

  const createGroupMutation = useMutation({
    mutationFn: () =>
      api.staffMenu.createOptionGroup({
        name: newGroupName.trim(),
        selectionType: newGroupType,
        isRequired: newGroupType === 'multi' ? false : newGroupRequired,
        onlyWhenIced: newGroupIcedOnly
      }),
    onSuccess: (res) => {
      const created: StaffOptionGroup = { ...res.optionGroup, values: [] };
      updateCachedMenu((prev) => ({
        ...prev,
        optionGroups: [...prev.optionGroups, created]
      }));
      invalidateCatalogQueries();
      onGroupCreated?.(created);
      setCreatingGroupOpen(false);
      setNewGroupName('');
      setNewGroupType('single');
      setNewGroupRequired(true);
      setNewGroupIcedOnly(false);
      setAddingChoiceGroupId(created.id);
      setNewChoiceLabel('');
      setNewChoicePriceDollars('0.00');
      setNewChoiceIcedOnly(false);
      showToast(`Created option group "${created.name}"`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to create group.', 'error');
    }
  });

  const updateGroupMutation = useMutation({
    mutationFn: (groupId: string) =>
      api.staffMenu.updateOptionGroup(groupId, {
        name: editGroupName.trim(),
        selectionType: editGroupType,
        isRequired: editGroupType === 'multi' ? false : editGroupRequired,
        onlyWhenIced: editGroupIcedOnly
      }),
    onSuccess: (res) => {
      updateCachedMenu((prev) => ({
        ...prev,
        optionGroups: prev.optionGroups.map((g) =>
          g.id === res.optionGroup.id ? { ...res.optionGroup, values: g.values } : g
        )
      }));
      invalidateCatalogQueries();
      setEditingGroupId(null);
      showToast(`Updated "${res.optionGroup.name}"`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to update group.', 'error');
    }
  });

  const deleteGroupMutation = useMutation({
    mutationFn: (groupId: string) => api.staffMenu.deleteOptionGroup(groupId),
    onSuccess: (_res, groupId) => {
      updateCachedMenu((prev) => ({
        ...prev,
        optionGroups: prev.optionGroups.filter((g) => g.id !== groupId)
      }));
      invalidateCatalogQueries();
      onGroupDeleted?.(groupId);
      setConfirmDeleteGroupId(null);
      showToast('Option group deleted');
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to delete group.', 'error');
    }
  });

  const createValueMutation = useMutation({
    mutationFn: (groupId: string) => {
      const grp = optionGroups.find((g) => g.id === groupId);
      const parsedMaxQty =
        grp?.selectionType === 'multi'
          ? Math.max(1, Math.min(10, Number.parseInt(newChoiceMaxQuantity, 10) || 1))
          : 1;
      return api.staffMenu.createOptionValue(groupId, {
        label: newChoiceLabel.trim(),
        priceDeltaCents: parsePriceDeltaCents(newChoicePriceDollars),
        onlyWhenIced: newChoiceIcedOnly,
        ...(parsedMaxQty > 1 ? { maxQuantity: parsedMaxQty } : {})
      });
    },
    onSuccess: (res, groupId) => {
      const val = res.optionValue;
      updateCachedMenu((prev) => ({
        ...prev,
        optionGroups: prev.optionGroups.map((g) =>
          g.id === groupId ? { ...g, values: [...g.values, val] } : g
        )
      }));
      if (mode === 'drink' && groupConfigs && onChangeGroupConfig) {
        const grp = optionGroups.find((g) => g.id === groupId);
        const cfg = groupConfigs[groupId];
        if (grp && grp.selectionType === 'single' && cfg && !cfg.defaultOptionValueId) {
          onChangeGroupConfig(groupId, { ...cfg, defaultOptionValueId: val.id });
        }
      }
      invalidateCatalogQueries();
      setNewChoiceLabel('');
      setNewChoicePriceDollars('0.00');
      setNewChoiceMaxQuantity('1');
      setNewChoiceIcedOnly(false);
      setAddingChoiceGroupId(null);
      showToast(`Added choice "${val.label}"`);
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to add choice.',
        'error'
      );
    }
  });

  const updateValueMutation = useMutation({
    mutationFn: (val: OptionValueDto) => {
      const grp = optionGroups.find((g) => g.id === val.optionGroupId);
      const parsedMaxQty =
        grp?.selectionType === 'multi'
          ? Math.max(1, Math.min(10, Number.parseInt(editChoiceMaxQuantity, 10) || 1))
          : undefined;
      return api.staffMenu.updateOptionValue(val.id, {
        label: editChoiceLabel.trim(),
        priceDeltaCents: parsePriceDeltaCents(editChoicePriceDollars),
        onlyWhenIced: editChoiceIcedOnly,
        isAvailable: editChoiceAvailable,
        ...(parsedMaxQty !== undefined ? { maxQuantity: parsedMaxQty } : {})
      });
    },
    onSuccess: (res) => {
      const updated = res.optionValue;
      updateCachedMenu((prev) => ({
        ...prev,
        optionGroups: prev.optionGroups.map((g) =>
          g.id === updated.optionGroupId
            ? { ...g, values: g.values.map((v) => (v.id === updated.id ? updated : v)) }
            : g
        )
      }));
      invalidateCatalogQueries();
      setEditingValueId(null);
      showToast(`Saved "${updated.label}"`);
    },
    onError: (err) => {
      showToast(
        err instanceof ApiClientError || err instanceof Error ? err.message : 'Unable to save choice.',
        'error'
      );
    }
  });

  const deleteValueMutation = useMutation({
    mutationFn: (val: OptionValueDto) => api.staffMenu.deleteOptionValue(val.id),
    onSuccess: (_res, val) => {
      updateCachedMenu((prev) => ({
        ...prev,
        optionGroups: prev.optionGroups.map((g) =>
          g.id === val.optionGroupId
            ? { ...g, values: g.values.filter((v) => v.id !== val.id) }
            : g
        )
      }));
      invalidateCatalogQueries();
      onValueDeleted?.(val.optionGroupId, val.id);
      setConfirmDeleteValueId(null);
      showToast(`Deleted "${val.label}"`);
    },
    onError: (err) => {
      showToast(err instanceof ApiClientError ? err.message : 'Unable to delete choice.', 'error');
    }
  });

  function toggleCollapsed(groupId: string) {
    setCollapsedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function startEditingValue(val: OptionValueDto) {
    setEditingValueId(val.id);
    setEditChoiceLabel(val.label);
    setEditChoicePriceDollars((val.priceDeltaCents / 100).toFixed(2));
    setEditChoiceMaxQuantity(String(val.maxQuantity ?? 1));
    setEditChoiceIcedOnly(val.onlyWhenIced);
    setEditChoiceAvailable(val.isAvailable);
    setConfirmDeleteValueId(null);
  }

  function startEditingGroup(grp: StaffOptionGroup) {
    setEditingGroupId(grp.id);
    setEditGroupName(grp.name);
    setEditGroupType(grp.selectionType);
    setEditGroupRequired(grp.isRequired);
    setEditGroupIcedOnly(grp.onlyWhenIced);
    setConfirmDeleteGroupId(null);
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2.5">
        {optionGroups.map((grp, groupIndex) => {
          const locked = mode === 'drink' && isGroupLockedByTemp(grp.code, temperatureMode);
          const cfg =
            mode === 'drink' && groupConfigs
              ? (groupConfigs[grp.id] ?? {
                  enabled: !locked,
                  isRequired: grp.isRequired,
                  defaultOptionValueId: getRealWorldDefaultValueId(grp)
                })
              : {
                  enabled: true,
                  isRequired: grp.isRequired,
                  defaultOptionValueId: null
                };
          const enabled = mode === 'global' || (!locked && cfg.enabled);
          const isExpanded = enabled && !collapsedGroupIds.has(grp.id);
          const isEditingGroup = editingGroupId === grp.id;
          const isAddingChoice = addingChoiceGroupId === grp.id;
          const isConfirmingGroupDelete = confirmDeleteGroupId === grp.id;
          const defaultChoice =
            mode === 'drink' && grp.selectionType === 'single'
              ? grp.values.find((v) => v.id === cfg.defaultOptionValueId)
              : null;

          return (
            <div
              key={grp.id}
              className="animate-card-reveal rounded-2xl border transition-all duration-200"
              style={{
                backgroundColor: enabled ? 'var(--bg-canvas)' : 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
                opacity: locked ? 0.65 : 1,
                animationDelay: `${Math.min(groupIndex * 35, 175)}ms`
              }}
            >
              {/* Group Card Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  {mode === 'drink' && onChangeGroupConfig ? (
                    <label className="inline-flex min-h-[44px] items-center gap-2.5 text-[0.9375rem] font-bold cursor-pointer sm:min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={enabled}
                        disabled={locked}
                        className="h-5 w-5 accent-[#007A3D]"
                        onChange={() =>
                          onChangeGroupConfig(grp.id, {
                            ...cfg,
                            enabled: !cfg.enabled,
                            defaultOptionValueId:
                              cfg.defaultOptionValueId ?? getRealWorldDefaultValueId(grp)
                          })
                        }
                      />
                      <span className="truncate">{grp.name}</span>
                    </label>
                  ) : (
                    <span className="text-[0.9375rem] font-bold">{grp.name}</span>
                  )}

                  {grp.onlyWhenIced ? (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold"
                      style={{
                        backgroundColor: 'var(--accent-tint)',
                        color: 'var(--accent-primary)'
                      }}
                    >
                      Iced Only
                    </span>
                  ) : null}

                  {defaultChoice && !isExpanded ? (
                    <span className="truncate text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      Default: {defaultChoice.label}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {locked ? (
                    <span
                      className="inline-flex min-h-[36px] items-center gap-1 px-2 text-[0.75rem] font-semibold"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{temperatureMode === 'hot_only' ? 'Hot only' : 'Iced only'}</span>
                    </span>
                  ) : enabled ? (
                    <>
                      {mode === 'drink' && onChangeGroupConfig && grp.selectionType === 'single' ? (
                        <button
                          type="button"
                          onClick={() =>
                            onChangeGroupConfig(grp.id, { ...cfg, isRequired: !cfg.isRequired })
                          }
                          className="min-h-[44px] rounded-full px-3 text-[0.8125rem] font-semibold transition-colors cursor-pointer sm:min-h-[36px]"
                          style={{
                            backgroundColor: cfg.isRequired
                              ? 'var(--accent-tint)'
                              : 'var(--bg-subtle)',
                            color: cfg.isRequired ? 'var(--accent-primary)' : 'var(--text-secondary)'
                          }}
                        >
                          {cfg.isRequired ? 'Required' : 'Optional'}
                        </button>
                      ) : grp.selectionType === 'multi' ? (
                        <span
                          className="inline-flex min-h-[36px] items-center rounded-full px-3 text-[0.75rem] font-semibold"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-secondary)'
                          }}
                        >
                          Multi-select
                        </span>
                      ) : null}

                      <button
                        type="button"
                        aria-label={`Edit ${grp.name} group`}
                        onClick={() =>
                          isEditingGroup ? setEditingGroupId(null) : startEditingGroup(grp)
                        }
                        className="flex h-11 w-11 items-center justify-center rounded-xl transition-all duration-150 active:scale-[0.93] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>

                      {grp.code !== 'temperature' ? (
                        isConfirmingGroupDelete ? (
                          <div className="animate-pop flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              loading={deleteGroupMutation.isPending}
                              onClick={() => deleteGroupMutation.mutate(grp.id)}
                            >
                              Delete
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              onClick={() => setConfirmDeleteGroupId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Delete ${grp.name} group`}
                            onClick={() => setConfirmDeleteGroupId(grp.id)}
                            className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                            style={{ color: 'var(--signal-danger)' }}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )
                      ) : null}

                      <button
                        type="button"
                        aria-label={isExpanded ? `Collapse ${grp.name}` : `Expand ${grp.name}`}
                        aria-expanded={isExpanded}
                        onClick={() => toggleCollapsed(grp.id)}
                        className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              {/* Inline Group Settings Editor */}
              {isEditingGroup ? (
                <div
                  className="animate-disclosure space-y-3 border-t p-3.5"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)'
                  }}
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label htmlFor={`edit-group-name-${grp.id}`} className="block text-[0.8125rem] font-semibold">
                        Group Name
                      </label>
                      <input
                        id={`edit-group-name-${grp.id}`}
                        type="text"
                        value={editGroupName}
                        onChange={(e) => setEditGroupName(e.target.value)}
                        className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)'
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="block text-[0.8125rem] font-semibold">Selection Type</span>
                      <div
                        className="grid grid-cols-2 rounded-xl p-1"
                        style={{ backgroundColor: 'var(--bg-subtle)' }}
                      >
                        {(['single', 'multi'] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setEditGroupType(t)}
                            className="min-h-[36px] rounded-lg px-2 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                            style={{
                              backgroundColor:
                                editGroupType === t ? 'var(--bg-surface)' : 'transparent',
                              color:
                                editGroupType === t
                                  ? 'var(--text-primary)'
                                  : 'var(--text-secondary)'
                            }}
                          >
                            {t === 'single' ? 'Single Choice' : 'Multi-Select'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {editGroupType === 'single' ? (
                        <BinaryOptionSwitch
                          checked={editGroupRequired}
                          label={editGroupRequired ? 'Required by default' : 'Optional by default'}
                          onToggle={() => setEditGroupRequired((v) => !v)}
                        />
                      ) : null}
                      <BinaryOptionSwitch
                        checked={editGroupIcedOnly}
                        label="Iced drinks only"
                        onToggle={() => setEditGroupIcedOnly((v) => !v)}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => setEditingGroupId(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!editGroupName.trim()}
                        loading={updateGroupMutation.isPending}
                        onClick={() => updateGroupMutation.mutate(grp.id)}
                      >
                        Save Group
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Expanded Group Choices Body (smooth open/close accordion) */}
              <div
                className="accordion-panel"
                data-open={isExpanded ? 'true' : 'false'}
                aria-hidden={!isExpanded}
              >
                <div className="min-h-0 overflow-hidden">
                  <div
                    className="space-y-3 border-t p-3.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                  {mode === 'drink' && grp.selectionType === 'single' && grp.values.length > 0 ? (
                    <div className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      Select a choice below to set the default for this drink, or edit/add choices:
                    </div>
                  ) : null}

                  {grp.values.length === 0 ? (
                    <p className="text-[0.8125rem]" style={{ color: 'var(--text-secondary)' }}>
                      No choices in this group yet. Add your first choice below.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {grp.values.map((val) => {
                        const isDef =
                          mode === 'drink' &&
                          grp.selectionType === 'single' &&
                          cfg.defaultOptionValueId === val.id;
                        const isEditingVal = editingValueId === val.id;
                        const isConfirmingValDelete = confirmDeleteValueId === val.id;

                        if (isEditingVal) {
                          return (
                            <div
                              key={val.id}
                              className="animate-disclosure space-y-2.5 rounded-xl border p-3"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--accent-primary)'
                              }}
                            >
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                                <div
                                  className={`space-y-1 ${
                                    grp.selectionType === 'multi' ? 'sm:col-span-5' : 'sm:col-span-7'
                                  }`}
                                >
                                  <label
                                    htmlFor={`edit-choice-label-${val.id}`}
                                    className="block text-[0.75rem] font-semibold"
                                  >
                                    Choice Label
                                  </label>
                                  <input
                                    id={`edit-choice-label-${val.id}`}
                                    type="text"
                                    value={editChoiceLabel}
                                    onChange={(e) => setEditChoiceLabel(e.target.value)}
                                    className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                                    style={{
                                      backgroundColor: 'var(--bg-canvas)',
                                      borderColor: 'var(--border-subtle)',
                                      color: 'var(--text-primary)'
                                    }}
                                  />
                                </div>
                                <div
                                  className={`space-y-1 ${
                                    grp.selectionType === 'multi' ? 'sm:col-span-4' : 'sm:col-span-5'
                                  }`}
                                >
                                  <label
                                    htmlFor={`edit-choice-price-${val.id}`}
                                    className="block text-[0.75rem] font-semibold"
                                  >
                                    Extra Price (USD)
                                  </label>
                                  <input
                                    id={`edit-choice-price-${val.id}`}
                                    type="number"
                                    step="0.05"
                                    min="0"
                                    value={editChoicePriceDollars}
                                    onChange={(e) => setEditChoicePriceDollars(e.target.value)}
                                    className="tabular-nums min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                                    style={{
                                      backgroundColor: 'var(--bg-canvas)',
                                      borderColor: 'var(--border-subtle)',
                                      color: 'var(--text-primary)'
                                    }}
                                  />
                                </div>
                                {grp.selectionType === 'multi' ? (
                                  <div className="space-y-1 sm:col-span-3">
                                    <label
                                      htmlFor={`edit-choice-maxqty-${val.id}`}
                                      className="block text-[0.75rem] font-semibold"
                                    >
                                      Max Qty
                                    </label>
                                    <input
                                      id={`edit-choice-maxqty-${val.id}`}
                                      type="number"
                                      min="1"
                                      max="10"
                                      step="1"
                                      value={editChoiceMaxQuantity}
                                      onChange={(e) => setEditChoiceMaxQuantity(e.target.value)}
                                      className="tabular-nums min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                                      style={{
                                        backgroundColor: 'var(--bg-canvas)',
                                        borderColor: 'var(--border-subtle)',
                                        color: 'var(--text-primary)'
                                      }}
                                    />
                                  </div>
                                ) : null}
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <BinaryOptionSwitch
                                    checked={editChoiceIcedOnly}
                                    label="Iced only"
                                    onToggle={() => setEditChoiceIcedOnly((v) => !v)}
                                  />
                                  <BinaryOptionSwitch
                                    checked={editChoiceAvailable}
                                    label={editChoiceAvailable ? 'In Stock' : 'Sold Out'}
                                    onToggle={() => setEditChoiceAvailable((v) => !v)}
                                  />
                                </div>
                                <div className="flex items-center gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => setEditingValueId(null)}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={!editChoiceLabel.trim()}
                                    loading={updateValueMutation.isPending}
                                    onClick={() => updateValueMutation.mutate(val)}
                                  >
                                    Save Choice
                                  </Button>
                                </div>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={val.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5"
                            style={{
                              backgroundColor: isDef ? 'var(--accent-tint)' : 'var(--bg-surface)',
                              borderColor: isDef ? 'var(--accent-primary)' : 'var(--border-subtle)'
                            }}
                          >
                            {mode === 'drink' && grp.selectionType === 'single' && onChangeGroupConfig ? (
                              <button
                                type="button"
                                aria-pressed={isDef}
                                onClick={() =>
                                  onChangeGroupConfig(grp.id, {
                                    ...cfg,
                                    defaultOptionValueId: val.id
                                  })
                                }
                                className="flex min-h-[44px] flex-1 items-center gap-2 text-left text-[0.875rem] font-semibold cursor-pointer sm:min-h-[36px]"
                                style={{
                                  color: isDef ? 'var(--accent-primary)' : 'var(--text-primary)'
                                }}
                              >
                                <span
                                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all duration-150"
                                  style={{
                                    backgroundColor: isDef ? 'var(--accent-primary)' : 'transparent',
                                    borderColor: isDef
                                      ? 'var(--accent-primary)'
                                      : 'var(--border-subtle)',
                                    color: 'var(--on-accent)',
                                    transform: isDef ? 'scale(1)' : 'scale(0.95)'
                                  }}
                                  aria-hidden="true"
                                >
                                  {isDef ? <Check className="animate-pop h-3 w-3" strokeWidth={3} /> : null}
                                </span>
                                <span className="truncate">{val.label}</span>
                                <span
                                  className="tabular-nums text-[0.8125rem] font-medium"
                                  style={{
                                    color: isDef
                                      ? 'var(--accent-primary)'
                                      : 'var(--text-secondary)'
                                  }}
                                >
                                  {val.priceDeltaCents > 0
                                    ? formatUsdDelta(val.priceDeltaCents)
                                    : 'Included'}
                                </span>
                                {val.onlyWhenIced ? (
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[0.75rem] font-medium"
                                    style={{
                                      backgroundColor: 'var(--bg-subtle)',
                                      color: 'var(--text-secondary)'
                                    }}
                                  >
                                    Iced only
                                  </span>
                                ) : null}
                                {!val.isAvailable ? (
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[0.75rem] font-semibold"
                                    style={{
                                      backgroundColor: 'var(--signal-danger-bg)',
                                      color: 'var(--signal-danger)'
                                    }}
                                  >
                                    Sold out
                                  </span>
                                ) : null}
                              </button>
                            ) : (
                              <div className="flex min-h-[36px] flex-1 flex-wrap items-center gap-2 text-[0.875rem] font-semibold">
                                <span>{val.label}</span>
                                <span
                                  className="tabular-nums text-[0.8125rem] font-medium"
                                  style={{ color: 'var(--text-secondary)' }}
                                >
                                  {val.priceDeltaCents > 0
                                    ? formatUsdDelta(val.priceDeltaCents)
                                    : 'Included'}
                                </span>
                                {val.onlyWhenIced ? (
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[0.75rem] font-medium"
                                    style={{
                                      backgroundColor: 'var(--bg-subtle)',
                                      color: 'var(--text-secondary)'
                                    }}
                                  >
                                    Iced only
                                  </span>
                                ) : null}
                                {grp.selectionType === 'multi' && (val.maxQuantity ?? 1) > 1 ? (
                                  <span
                                    className="rounded-full px-2 py-0.5 text-[0.75rem] font-medium"
                                    style={{
                                      backgroundColor: 'var(--bg-subtle)',
                                      color: 'var(--text-secondary)'
                                    }}
                                  >
                                    Max {val.maxQuantity}×
                                  </span>
                                ) : null}
                              </div>
                            )}

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Edit ${val.label}`}
                                onClick={() => startEditingValue(val)}
                                className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>

                              {grp.code !== 'temperature' ? (
                                isConfirmingValDelete ? (
                                  <div className="flex items-center gap-1">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="destructive"
                                      loading={deleteValueMutation.isPending}
                                      onClick={() => deleteValueMutation.mutate(val)}
                                    >
                                      Confirm
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => setConfirmDeleteValueId(null)}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`Delete ${val.label}`}
                                    onClick={() => setConfirmDeleteValueId(val.id)}
                                    className="flex h-11 w-11 items-center justify-center rounded-xl transition-colors hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer sm:h-9 sm:w-9"
                                    style={{ color: 'var(--signal-danger)' }}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                )
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Inline "+ Add Choice" Composer */}
                  {isAddingChoice ? (
                    <div
                      className="animate-disclosure space-y-3 rounded-xl border p-3"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--accent-primary)'
                      }}
                    >
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                        <div
                          className={`space-y-1 ${
                            grp.selectionType === 'multi' ? 'sm:col-span-5' : 'sm:col-span-7'
                          }`}
                        >
                          <label
                            htmlFor={`new-choice-label-${grp.id}`}
                            className="block text-[0.75rem] font-semibold"
                          >
                            New Choice Name
                          </label>
                          <input
                            id={`new-choice-label-${grp.id}`}
                            type="text"
                            placeholder={`e.g. ${
                              grp.code === 'size'
                                ? 'Extra Large 20 oz'
                                : grp.code === 'milk'
                                  ? 'Coconut Milk'
                                  : grp.code === 'sweetness'
                                    ? '125% Extra Sweet'
                                    : 'Custom choice'
                            }`}
                            value={newChoiceLabel}
                            onChange={(e) => setNewChoiceLabel(e.target.value)}
                            className="min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          />
                        </div>
                        <div
                          className={`space-y-1 ${
                            grp.selectionType === 'multi' ? 'sm:col-span-4' : 'sm:col-span-5'
                          }`}
                        >
                          <label
                            htmlFor={`new-choice-price-${grp.id}`}
                            className="block text-[0.75rem] font-semibold"
                          >
                            Extra Price (USD)
                          </label>
                          <input
                            id={`new-choice-price-${grp.id}`}
                            type="number"
                            step="0.05"
                            min="0"
                            value={newChoicePriceDollars}
                            onChange={(e) => setNewChoicePriceDollars(e.target.value)}
                            className="tabular-nums min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                            style={{
                              backgroundColor: 'var(--bg-canvas)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-primary)'
                            }}
                          />
                        </div>
                        {grp.selectionType === 'multi' ? (
                          <div className="space-y-1 sm:col-span-3">
                            <label
                              htmlFor={`new-choice-maxqty-${grp.id}`}
                              className="block text-[0.75rem] font-semibold"
                            >
                              Max Qty
                            </label>
                            <input
                              id={`new-choice-maxqty-${grp.id}`}
                              type="number"
                              min="1"
                              max="10"
                              step="1"
                              value={newChoiceMaxQuantity}
                              onChange={(e) => setNewChoiceMaxQuantity(e.target.value)}
                              className="tabular-nums min-h-[40px] w-full rounded-xl border px-3 text-[0.875rem]"
                              style={{
                                backgroundColor: 'var(--bg-canvas)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--text-primary)'
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <BinaryOptionSwitch
                          checked={newChoiceIcedOnly}
                          label="Iced drinks only"
                          onToggle={() => setNewChoiceIcedOnly((v) => !v)}
                        />
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setAddingChoiceGroupId(null);
                              setNewChoiceLabel('');
                            }}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!newChoiceLabel.trim()}
                            loading={createValueMutation.isPending}
                            onClick={() => createValueMutation.mutate(grp.id)}
                          >
                            Add Choice
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setAddingChoiceGroupId(grp.id);
                        setNewChoiceLabel('');
                        setNewChoicePriceDollars('0.00');
                        setNewChoiceMaxQuantity('1');
                        setNewChoiceIcedOnly(grp.onlyWhenIced);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Add Choice to {grp.name}</span>
                    </Button>
                  )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* "+ New Option Group" Composer */}
      {creatingGroupOpen ? (
        <div
          className="animate-disclosure space-y-3 rounded-2xl border p-4"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--accent-primary)'
          }}
        >
          <div className="text-[0.9375rem] font-bold">New Option Group</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="new-group-name" className="block text-[0.8125rem] font-semibold">
                Group Name
              </label>
              <input
                id="new-group-name"
                type="text"
                placeholder="e.g. Bean Origin, Toppings, Cup Type"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border px-3 text-[0.875rem]"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)'
                }}
              />
            </div>
            <div className="space-y-1">
              <span className="block text-[0.8125rem] font-semibold">Selection Rule</span>
              <div
                className="grid grid-cols-2 rounded-xl p-1"
                style={{ backgroundColor: 'var(--bg-subtle)' }}
              >
                {(['single', 'multi'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setNewGroupType(t)}
                    className="min-h-[36px] rounded-lg px-2 text-[0.8125rem] font-semibold transition-colors cursor-pointer"
                    style={{
                      backgroundColor: newGroupType === t ? 'var(--bg-surface)' : 'transparent',
                      color: newGroupType === t ? 'var(--text-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {t === 'single' ? 'Single Choice' : 'Multi-Select'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {newGroupType === 'single' ? (
                <BinaryOptionSwitch
                  checked={newGroupRequired}
                  label={newGroupRequired ? 'Required' : 'Optional'}
                  onToggle={() => setNewGroupRequired((v) => !v)}
                />
              ) : null}
              <BinaryOptionSwitch
                checked={newGroupIcedOnly}
                label="Iced drinks only"
                onToggle={() => setNewGroupIcedOnly((v) => !v)}
              />
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setCreatingGroupOpen(false);
                  setNewGroupName('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!newGroupName.trim()}
                loading={createGroupMutation.isPending}
                onClick={() => createGroupMutation.mutate()}
              >
                Create Option Group
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          onClick={() => setCreatingGroupOpen(true)}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New Option Group</span>
        </Button>
      )}
    </div>
  );
}

