import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import type { PickupLocationDto } from '@coffee/shared';
import { api } from '../../lib/apiClient.js';
import { useStaffAuth } from './StaffAuthContext.js';

interface StaffBranchContextValue {
  allBranches: PickupLocationDto[];
  branches: PickupLocationDto[];
  activeBranchId: string;
  activeBranch: PickupLocationDto | null;
  setActiveBranchId: (branchId: string) => void;
  isLoading: boolean;
  isRoleLocked: boolean;
  isWorkspaceLocked: boolean;
  isLocked: boolean;
  toggleWorkspaceLock: () => void;
}

const StaffBranchContext = createContext<StaffBranchContextValue | null>(null);

export function StaffBranchProvider({ children }: { children: ReactNode }) {
  const { staff } = useStaffAuth();

  const locationsQuery = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.locations.list(),
    staleTime: 60_000
  });

  const allBranches = locationsQuery.data?.locations ?? [];

  const branches = useMemo(() => {
    if (staff?.branchScopeMode === 'selected_branches') {
      const allowed = new Set(staff.branchIds ?? []);
      const filtered = allBranches.filter((b) => allowed.has(b.id));
      return filtered;
    }
    return allBranches;
  }, [allBranches, staff?.branchScopeMode, staff?.branchIds]);

  const storageBranchKey = `kampot_staff_active_branch:${staff?.id ?? 'anon'}`;
  const storageLockKey = `kampot_staff_branch_lock:${staff?.id ?? 'anon'}`;

  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(storageBranchKey) ?? '';
    } catch {
      return '';
    }
  });

  const [isWorkspaceLocked, setIsWorkspaceLocked] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(storageLockKey) === '1';
    } catch {
      return false;
    }
  });

  const isRoleLocked =
    staff?.branchScopeMode === 'selected_branches' && branches.length <= 1;
  const isLocked = isRoleLocked || isWorkspaceLocked;

  const activeBranchId = useMemo(() => {
    if (branches.length === 0) return '';
    if (selectedBranchId && branches.some((b) => b.id === selectedBranchId)) {
      return selectedBranchId;
    }
    return (
      branches.find((b) => b.isDefault)?.id ??
      branches[0]?.id ??
      ''
    );
  }, [branches, selectedBranchId]);

  useEffect(() => {
    if (!activeBranchId) return;
    try {
      window.sessionStorage.setItem(storageBranchKey, activeBranchId);
    } catch {
      // ignore storage errors
    }
  }, [activeBranchId, storageBranchKey]);

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId) ?? null,
    [branches, activeBranchId]
  );

  const setActiveBranchId = useCallback(
    (nextId: string) => {
      if (isLocked) return;
      if (!branches.some((b) => b.id === nextId)) return;
      setSelectedBranchId(nextId);
    },
    [branches, isLocked]
  );

  const toggleWorkspaceLock = useCallback(() => {
    if (isRoleLocked) return;
    setIsWorkspaceLocked((prev) => {
      const next = !prev;
      try {
        window.sessionStorage.setItem(storageLockKey, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, [isRoleLocked, storageLockKey]);

  const value = useMemo<StaffBranchContextValue>(
    () => ({
      allBranches,
      branches,
      activeBranchId,
      activeBranch,
      setActiveBranchId,
      isLoading: locationsQuery.isLoading,
      isRoleLocked,
      isWorkspaceLocked,
      isLocked,
      toggleWorkspaceLock
    }),
    [
      allBranches,
      branches,
      activeBranchId,
      activeBranch,
      setActiveBranchId,
      locationsQuery.isLoading,
      isRoleLocked,
      isWorkspaceLocked,
      isLocked,
      toggleWorkspaceLock
    ]
  );

  return (
    <StaffBranchContext.Provider value={value}>{children}</StaffBranchContext.Provider>
  );
}

export function useOptionalStaffBranch(): StaffBranchContextValue | null {
  return useContext(StaffBranchContext);
}

export function useStaffBranch(): StaffBranchContextValue {
  const ctx = useContext(StaffBranchContext);
  if (!ctx) {
    throw new Error('useStaffBranch must be used inside StaffBranchProvider');
  }
  return ctx;
}
