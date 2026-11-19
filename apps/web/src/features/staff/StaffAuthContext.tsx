import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import type { StaffUserDto } from '@coffee/shared';
import { api } from '../../lib/apiClient.js';

interface StaffAuthContextValue {
  staff: StaffUserDto | null;
  isLoading: boolean;
  login: (payload: { email: string; password: string }) => Promise<StaffUserDto>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const StaffAuthContext = createContext<StaffAuthContextValue | null>(null);

export function StaffAuthProvider({ children }: { children: ReactNode }) {
  const [staff, setStaff] = useState<StaffUserDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await api.staffAuth.me();
      setStaff(res.staff);
    } catch {
      setStaff(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (payload: { email: string; password: string }) => {
    const res = await api.staffAuth.login(payload);
    setStaff(res.staff);
    return res.staff;
  }, []);

  const logout = useCallback(async () => {
    await api.staffAuth.logout();
    setStaff(null);
  }, []);

  const value = useMemo(
    () => ({ staff, isLoading, login, logout, refresh }),
    [staff, isLoading, login, logout, refresh]
  );

  return <StaffAuthContext.Provider value={value}>{children}</StaffAuthContext.Provider>;
}

export function useStaffAuth(): StaffAuthContextValue {
  const ctx = useContext(StaffAuthContext);
  if (!ctx) {
    throw new Error('useStaffAuth must be used inside StaffAuthProvider');
  }
  return ctx;
}
