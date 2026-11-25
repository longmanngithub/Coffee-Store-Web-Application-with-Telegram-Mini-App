import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { StaffUserDto } from '@coffee/shared';
import { api, ApiClientError } from '../../lib/apiClient.js';
import { authClient, toApiClientError } from '../../lib/authClient.js';

interface StaffAuthContextValue {
  staff: StaffUserDto | null;
  isLoading: boolean;
  login: (payload: { email: string; password: string }) => Promise<StaffUserDto>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const StaffAuthContext = createContext<StaffAuthContextValue | null>(null);

export function StaffAuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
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
    const signInRes = await authClient.signIn.email({
      email: payload.email.trim(),
      password: payload.password
    });
    if (signInRes.error) {
      throw toApiClientError(signInRes.error, 'Incorrect email or password.');
    }

    try {
      qc.clear();
      const res = await api.staffAuth.me();
      setStaff(res.staff);
      return res.staff;
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'MFA_REQUIRED') {
        throw err;
      }
      await authClient.signOut().catch(() => {});
      setStaff(null);
      throw err;
    }
  }, [qc]);

  const logout = useCallback(async () => {
    await authClient.signOut();
    qc.clear();
    setStaff(null);
  }, [qc]);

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
