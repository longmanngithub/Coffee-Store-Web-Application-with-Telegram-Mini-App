import { adminClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { ApiClientError } from './apiClient.js';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

function resolveAuthBaseUrl(): string {
  if (API_BASE) {
    return API_BASE;
  }
  if (typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null') {
    return window.location.origin;
  }
  return 'http://localhost:5173';
}

export const authClient = createAuthClient({
  baseURL: resolveAuthBaseUrl(),
  fetchOptions: {
    credentials: 'include'
  },
  plugins: [adminClient()]
});

export function toApiClientError(
  error: { status?: number; code?: string; message?: string } | null | undefined,
  fallbackMessage: string
): ApiClientError {
  return new ApiClientError(
    error?.status ?? 400,
    error?.code ?? 'AUTH_ERROR',
    error?.message || fallbackMessage
  );
}
