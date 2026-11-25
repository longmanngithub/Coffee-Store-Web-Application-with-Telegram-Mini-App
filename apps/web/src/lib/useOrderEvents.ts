import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getTelegramSessionToken, resolveClientMerchantSlug } from './apiClient.js';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface OrderRealtimePayload {
  type: 'order.created' | 'order.updated';
  orderId: string;
  orderNumber: string;
  customerId: string;
  status: string;
  updatedAt: string;
}

export type SseConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline';

export interface StaffOrderStreamSnapshot {
  status: SseConnectionStatus;
  lastEventAt: string | null;
  lastEvent: OrderRealtimePayload | null;
}

const staffStreamListeners = new Set<() => void>();
let staffStreamSnapshot: StaffOrderStreamSnapshot = {
  status: 'idle',
  lastEventAt: null,
  lastEvent: null
};

function updateStaffStreamSnapshot(patch: Partial<StaffOrderStreamSnapshot>): void {
  staffStreamSnapshot = {
    ...staffStreamSnapshot,
    ...patch
  };
  for (const listener of staffStreamListeners) {
    listener();
  }
}

function subscribeStaffStreamSnapshot(listener: () => void): () => void {
  staffStreamListeners.add(listener);
  return () => {
    staffStreamListeners.delete(listener);
  };
}

function getStaffStreamSnapshot(): StaffOrderStreamSnapshot {
  return staffStreamSnapshot;
}

export function useStaffOrderStreamState(): StaffOrderStreamSnapshot {
  return useSyncExternalStore(
    subscribeStaffStreamSnapshot,
    getStaffStreamSnapshot,
    getStaffStreamSnapshot
  );
}

function useSseStream(
  path: string,
  enabled: boolean,
  includeBearer: boolean,
  onOrderEvent: (payload: OrderRealtimePayload) => void,
  onConnected?: () => void,
  onStatusChange?: (status: SseConnectionStatus) => void
): void {
  const onEventRef = useRef(onOrderEvent);
  onEventRef.current = onOrderEvent;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const onStatusRef = useRef(onStatusChange);
  onStatusRef.current = onStatusChange;

  useEffect(() => {
    if (!enabled || typeof fetch !== 'function') {
      onStatusRef.current?.('idle');
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let backoffMs = 1500;

    const scheduleReconnect = () => {
      if (cancelled) return;
      onStatusRef.current?.('reconnecting');
      reconnectTimer = window.setTimeout(() => {
        void connect();
      }, backoffMs);
      backoffMs = Math.min(backoffMs * 2, 15_000);
    };

    const connect = async () => {
      if (cancelled) return;
      onStatusRef.current?.('connecting');
      activeController = new AbortController();

      const headers: Record<string, string> = {
        Accept: 'text/event-stream'
      };
      if (includeBearer) {
        const token = getTelegramSessionToken();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      try {
        const response = await fetch(`${API_BASE}${path}`, {
          method: 'GET',
          headers,
          credentials: 'include',
          cache: 'no-store',
          signal: activeController.signal
        });

        if (response.status === 401 || response.status === 403) {
          onStatusRef.current?.('offline');
          return;
        }

        if (!response.ok || !response.body) {
          scheduleReconnect();
          return;
        }

        backoffMs = 1500;
        onStatusRef.current?.('connected');
        onConnectedRef.current?.();

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        try {
          while (!cancelled) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split('\n\n');
            buffer = frames.pop() ?? '';

            for (const frame of frames) {
              if (!frame.trim() || frame.startsWith(':')) continue;

              let eventName = 'message';
              const dataLines: string[] = [];

              for (const line of frame.split('\n')) {
                if (line.startsWith('event:')) {
                  eventName = line.slice(6).trim();
                } else if (line.startsWith('data:')) {
                  dataLines.push(line.slice(5).trim());
                }
              }

              if (
                (eventName === 'order.created' || eventName === 'order.updated') &&
                dataLines.length > 0
              ) {
                try {
                  const payload = JSON.parse(dataLines.join('\n')) as OrderRealtimePayload;
                  onEventRef.current(payload);
                } catch {
                  // Ignore malformed JSON frames.
                }
              }
            }
          }
        } finally {
          void reader.cancel().catch(() => {});
        }

        if (!cancelled) {
          scheduleReconnect();
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        scheduleReconnect();
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      activeController?.abort();
      onStatusRef.current?.('idle');
    };
  }, [enabled, includeBearer, path]);
}

export function useCustomerOrderStream(enabled: boolean): void {
  const queryClient = useQueryClient();
  const slug = resolveClientMerchantSlug();

  useSseStream(`/api/orders/stream?merchantSlug=${encodeURIComponent(slug)}`, enabled, true, (payload) => {
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    if (payload.orderId) {
      void queryClient.invalidateQueries({ queryKey: ['order', payload.orderId] });
    }
    if (payload.status === 'paid') {
      void queryClient.invalidateQueries({ queryKey: ['cart'] });
    }
  });
}

export function useStaffOrderStream(enabled: boolean): void {
  const queryClient = useQueryClient();
  const slug = resolveClientMerchantSlug();
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const invalidateStaffQueries = () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-kds'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-capacity'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-registers'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-reports', 'overview'] });
      void queryClient.invalidateQueries({ queryKey: ['cutluy-usage'] });
    }, 400);
  };

  useSseStream(
    `/api/staff/orders/stream?merchantSlug=${encodeURIComponent(slug)}`,
    enabled,
    false,
    (payload) => {
      updateStaffStreamSnapshot({
        status: 'connected',
        lastEventAt: new Date().toISOString(),
        lastEvent: payload
      });
      invalidateStaffQueries();
    },
    () => {
      updateStaffStreamSnapshot({ status: 'connected' });
      invalidateStaffQueries();
    },
    (status) => {
      updateStaffStreamSnapshot({ status });
    }
  );
}
