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
import { authClient, toApiClientError } from '../../lib/authClient.js';
import { usePlatform } from '../../platform/context.js';

interface CustomerAuthContextValue {
  customer: CustomerDto | null;
  isLoading: boolean;
  authError: string | null;
  login: (payload: { email: string; password: string }) => Promise<CustomerDto>;
  continueAsGuest: (payload?: { displayName?: string; phone?: string }) => Promise<CustomerDto>;
  register: (payload: {
    email: string;
    password: string;
    displayName: string;
    phone?: string;
  }) => Promise<CustomerDto>;
  signInWithSocial: (provider: 'google' | 'facebook', redirectTo?: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  logout: () => Promise<void>;
  refreshCustomer: () => Promise<void>;
  applyLinkedCustomer: (next: CustomerDto) => Promise<void>;
  updateProfile: (payload: { displayName?: string; phone?: string | null; image?: string | null }) => Promise<CustomerDto>;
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

  const continueAsGuest = useCallback(
    async (payload?: { displayName?: string; phone?: string }) => {
      const res = await api.auth.guest({
        displayName: payload?.displayName?.trim() || 'Guest',
        ...(payload?.phone ? { phone: payload.phone } : {})
      });
      setTelegramSessionToken(null);
      setCustomer(res.customer);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['cart'] }),
        qc.invalidateQueries({ queryKey: ['orders'] })
      ]);
      return res.customer;
    },
    [qc]
  );

  const login = useCallback(
    async (payload: { email: string; password: string }) => {
      const res = await authClient.signIn.email({
        email: payload.email.trim(),
        password: payload.password
      });
      if (res.error) {
        throw toApiClientError(res.error, 'Incorrect email or password.');
      }

      const meRes = await api.auth.me();
      setCustomer(meRes.customer);
      await qc.invalidateQueries({ queryKey: ['cart'] });
      await qc.invalidateQueries({ queryKey: ['orders'] });
      return meRes.customer;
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
      const callbackURL =
        typeof window !== 'undefined' ? `${window.location.origin}/auth?verified=1` : '/auth?verified=1';
      const signUpPayload: Record<string, unknown> = {
        email: payload.email.trim(),
        password: payload.password,
        name: payload.displayName.trim(),
        callbackURL
      };
      if (payload.phone) {
        signUpPayload.phone = payload.phone.trim();
      }

      const res = await authClient.signUp.email(
        signUpPayload as Parameters<typeof authClient.signUp.email>[0]
      );
      if (res.error) {
        throw toApiClientError(res.error, 'Unable to create account.');
      }

      const meRes = await api.auth.me();
      setCustomer(meRes.customer);
      await qc.invalidateQueries({ queryKey: ['cart'] });
      await qc.invalidateQueries({ queryKey: ['orders'] });
      return meRes.customer;
    },
    [qc]
  );

  const signInWithSocial = useCallback(
    async (provider: 'google' | 'facebook', redirectTo = '/') => {
      const safePath = redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/';
      const callbackURL =
        typeof window !== 'undefined' ? `${window.location.origin}${safePath}` : safePath;
      const res = await authClient.signIn.social({
        provider,
        callbackURL
      });
      if (res.error) {
        throw toApiClientError(res.error, `Unable to continue with ${provider}.`);
      }
    },
    []
  );

  const resendVerificationEmail = useCallback(async () => {
    if (!customer?.email) {
      throw new ApiClientError(400, 'EMAIL_REQUIRED', 'No email address associated with this account.');
    }
    const callbackURL =
      typeof window !== 'undefined' ? `${window.location.origin}/auth?verified=1` : '/auth?verified=1';
    const res = await authClient.sendVerificationEmail({
      email: customer.email,
      callbackURL
    });
    if (res.error) {
      throw toApiClientError(res.error, 'Unable to send verification email.');
    }
  }, [customer?.email]);

  const logout = useCallback(async () => {
    await Promise.all([
      authClient.signOut().catch(() => {}),
      api.auth.telegramWebLogout().catch(() => {})
    ]);
    setCustomer(null);
    qc.removeQueries({ queryKey: ['cart'] });
    qc.removeQueries({ queryKey: ['orders'] });
  }, [qc]);

  const applyLinkedCustomer = useCallback(
    async (next: CustomerDto) => {
      setCustomer(next);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['cart'] }),
        qc.invalidateQueries({ queryKey: ['orders'] })
      ]);
    },
    [qc]
  );

  const updateProfile = useCallback(
    async (payload: { displayName?: string; phone?: string | null; image?: string | null }) => {
      const res = await api.auth.updateProfile(payload);
      setCustomer(res.customer);
      return res.customer;
    },
    []
  );

  const markWriteAccessGranted = useCallback(() => {
    setCustomer((prev) => (prev ? { ...prev, allowsWriteToPm: true } : prev));
  }, []);

  const value = useMemo<CustomerAuthContextValue>(
    () => ({
      customer,
      isLoading,
      authError,
      login,
      continueAsGuest,
      register,
      signInWithSocial,
      resendVerificationEmail,
      logout,
      refreshCustomer: bootstrap,
      applyLinkedCustomer,
      updateProfile,
      markWriteAccessGranted
    }),
    [
      customer,
      isLoading,
      authError,
      login,
      continueAsGuest,
      register,
      signInWithSocial,
      resendVerificationEmail,
      logout,
      bootstrap,
      applyLinkedCustomer,
      updateProfile,
      markWriteAccessGranted
    ]
  );

  return <CustomerAuthContext.Provider value={value}>{children}</CustomerAuthContext.Provider>;
}

export function useOptionalCustomerAuth(): CustomerAuthContextValue | null {
  return useContext(CustomerAuthContext);
}

export function useCustomerAuth(): CustomerAuthContextValue {
  const ctx = useContext(CustomerAuthContext);
  if (!ctx) {
    throw new Error('useCustomerAuth must be used inside CustomerAuthProvider');
  }
  return ctx;
}
