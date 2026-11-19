import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import type { CustomerDto } from '@coffee/shared';
import { api, ApiClientError, setTelegramSessionToken } from '../../lib/apiClient.js';
import { usePlatform } from '../../platform/context.js';

interface CustomerAuthContextValue {
  customer: CustomerDto | null;
  isLoading: boolean;
  authError: string | null;
  login: (payload: { email: string; password: string }) => Promise<CustomerDto>;
  register: (payload: {
    email: string;
    password: string;
    displayName: string;
    phone?: string;
  }) => Promise<CustomerDto>;
  logout: () => Promise<void>;
  refreshCustomer: () => Promise<void>;
  markWriteAccessGranted: () => void;
}

const CustomerAuthContext = createContext<CustomerAuthContextValue | null>(null);

export function CustomerAuthProvider({ children }: { children: ReactNode }) {
  const { adapter, isTelegram } = usePlatform();
  const qc = useQueryClient();
  const [customer, setCustomer] = useState<CustomerDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const bootstrap = useCallback(async () => {
    setIsLoading(true);
    setAuthError(null);
    try {
      if (isTelegram) {
        const res = await api.auth.telegramVerify(adapter.initData);
        setTelegramSessionToken(res.sessionToken);
        setCustomer(res.customer);
      } else {
        setTelegramSessionToken(null);
        const res = await api.auth.me();
        setCustomer(res.customer);
      }
    } catch (err) {
      setTelegramSessionToken(null);
      setCustomer(null);
      if (isTelegram) {
        setAuthError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to verify Telegram Mini App session.'
        );
      }
    } finally {
      setIsLoading(false);
    }
  }, [adapter.initData, isTelegram]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      const res = await api.auth.webLogin(payload);
      setCustomer(res.customer);
      await qc.invalidateQueries({ queryKey: ['cart'] });
      await qc.invalidateQueries({ queryKey: ['orders'] });
      return res.customer;
    },
    [qc]
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      displayName: string;
      phone?: string;
    }) => {
      const res = await api.auth.webRegister(payload);
      setCustomer(res.customer);
      await qc.invalidateQueries({ queryKey: ['cart'] });
      await qc.invalidateQueries({ queryKey: ['orders'] });
      return res.customer;
    },
    [qc]
  );

  const logout = useCallback(async () => {
    await api.auth.webLogout();
    setCustomer(null);
    qc.removeQueries({ queryKey: ['cart'] });
    qc.removeQueries({ queryKey: ['orders'] });
  }, [qc]);

  const markWriteAccessGranted = useCallback(() => {
    setCustomer((prev) => (prev ? { ...prev, allowsWriteToPm: true } : prev));
  }, []);

  const value = useMemo<CustomerAuthContextValue>(
    () => ({
      customer,
      isLoading,
      authError,
      login,
      register,
      logout,
      refreshCustomer: bootstrap,
      markWriteAccessGranted
    }),
    [customer, isLoading, authError, login, register, logout, bootstrap, markWriteAccessGranted]
  );

  return <CustomerAuthContext.Provider value={value}>{children}</CustomerAuthContext.Provider>;
}

export function useCustomerAuth(): CustomerAuthContextValue {
  const ctx = useContext(CustomerAuthContext);
  if (!ctx) {
    throw new Error('useCustomerAuth must be used inside CustomerAuthProvider');
  }
  return ctx;
}
