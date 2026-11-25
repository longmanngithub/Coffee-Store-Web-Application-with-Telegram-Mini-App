import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const SYNC_CHANNEL_NAME = 'kampot-inventory-sync';
const SYNC_STORAGE_KEY = 'kampot:inventory-sync:ts';
const FALLBACK_VERSION_POLL_MS = 15_000;
const REFRESH_THROTTLE_MS = 1500;
const VISIBILITY_STALE_MS = 60_000;

function isJsdomEnvironment(): boolean {
  return typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent ?? '');
}

function canUseBroadcastChannel(): boolean {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return false;
  }
  // Vitest's jsdom environment replaces global Event, causing Node's BroadcastChannel dispatch to fail instanceof checks.
  if (isJsdomEnvironment()) {
    return false;
  }
  return true;
}

const INVENTORY_AND_AVAILABILITY_QUERY_KEYS = [
  ['menu'],
  ['product'],
  ['product-serving-preview'],
  ['bundles'],
  ['cart'],
  ['staff-menu'],
  ['staff-availability-pilot'],
  ['staff-inventory-ledger'],
  ['staff-inventory-locations'],
  ['staff-inventory-suppliers'],
  ['staff-inventory-suggestions'],
  ['staff-inventory-pos'],
  ['staff-inventory-transfers'],
  ['staff-inventory-batches'],
  ['staff-inventory-waste'],
  ['staff-inventory-counts'],
  ['staff-inventory-cost-adj'],
  ['staff-inventory-usage-report'],
  ['staff-equipment-overview']
] as const;

export function invalidateInventoryAndAvailabilityQueries(qc: QueryClient): void {
  for (const queryKey of INVENTORY_AND_AVAILABILITY_QUERY_KEYS) {
    void qc.invalidateQueries({ queryKey: [...queryKey] });
  }
}

export function broadcastInventoryAndAvailabilityChange(source = 'mutation'): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.dispatchEvent(new CustomEvent(SYNC_CHANNEL_NAME, { detail: { source, at: Date.now() } }));
  } catch {
    // Ignore CustomEvent failure
  }
  try {
    window.localStorage?.setItem(SYNC_STORAGE_KEY, `${Date.now()}:${source}`);
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
  if (!canUseBroadcastChannel()) {
    return;
  }
  try {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.postMessage({ type: 'inventory_updated', source, at: Date.now() });
    channel.close();
  } catch {
    // Ignore BroadcastChannel restriction in constrained WebViews
  }
}

interface SyncRegistryEntry {
  refCount: number;
  clients: Set<QueryClient>;
  cleanup: () => void;
}

const activeSyncEntries = new Map<string, SyncRegistryEntry>();
let lastRefreshAtMs = 0;

function throttledInvalidate(clients: Iterable<QueryClient>): void {
  const now = Date.now();
  if (now - lastRefreshAtMs < REFRESH_THROTTLE_MS) {
    return;
  }
  lastRefreshAtMs = now;
  for (const client of clients) {
    invalidateInventoryAndAvailabilityQueries(client);
  }
}

function acquireSyncSubscription(qc: QueryClient, branchId?: string | null): () => void {
  const key = branchId || '__local__';
  const existing = activeSyncEntries.get(key);
  if (existing) {
    existing.refCount += 1;
    existing.clients.add(qc);
    return () => {
      existing.refCount -= 1;
      if (existing.refCount <= 0) {
        existing.cleanup();
        activeSyncEntries.delete(key);
      }
    };
  }

  const clients = new Set<QueryClient>([qc]);
  const refresh = () => throttledInvalidate(clients);
  const onCustomSync = () => refresh();
  const onStorage = (event: StorageEvent) => {
    if (event.key === SYNC_STORAGE_KEY) {
      refresh();
    }
  };

  let cancelled = false;
  let activeController: AbortController | null = null;
  let reconnectTimer: number | null = null;
  let pollTimer: number | null = null;
  let backoffMs = 1500;
  let sseConnected = false;
  let lastVersion: number | null = null;

  const onVisibility = () => {
    if (
      document.visibilityState === 'visible' &&
      !sseConnected &&
      Date.now() - lastRefreshAtMs > VISIBILITY_STALE_MS
    ) {
      refresh();
    }
  };

  window.addEventListener(SYNC_CHANNEL_NAME, onCustomSync);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', onVisibility);

  let channel: BroadcastChannel | null = null;
  if (canUseBroadcastChannel()) {
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.onmessage = () => refresh();
    } catch {
      channel = null;
    }
  }

  const applyVersion = (nextVersion: unknown, forceRefreshOnEvent = false) => {
    if (typeof nextVersion === 'number' && Number.isFinite(nextVersion)) {
      const advanced = lastVersion === null ? forceRefreshOnEvent : nextVersion > lastVersion;
      lastVersion = Math.max(lastVersion ?? 0, nextVersion);
      if (advanced) {
        refresh();
      }
    } else if (forceRefreshOnEvent) {
      refresh();
    }
  };

  const canStreamFromServer = Boolean(branchId && typeof fetch === 'function' && !isJsdomEnvironment());

  const scheduleReconnect = () => {
    if (cancelled || !canStreamFromServer) return;
    reconnectTimer = window.setTimeout(() => {
      void connectSse();
    }, backoffMs);
    backoffMs = Math.min(backoffMs * 2, 15_000);
  };

  const connectSse = async () => {
    if (cancelled || !branchId || !canStreamFromServer) return;
    activeController = new AbortController();

    try {
      const response = await fetch(
        `${API_BASE}/api/branches/${encodeURIComponent(branchId)}/availability-stream`,
        {
          method: 'GET',
          headers: { Accept: 'text/event-stream' },
          credentials: 'include',
          cache: 'no-store',
          signal: activeController.signal
        }
      );

      if (!response.ok || !response.body) {
        sseConnected = false;
        scheduleReconnect();
        return;
      }

      sseConnected = true;
      backoffMs = 1500;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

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
          if (dataLines.length === 0) continue;
          try {
            const payload = JSON.parse(dataLines.join('\n')) as { version?: number };
            if (eventName === 'connected') {
              const prev = lastVersion;
              if (typeof payload.version === 'number') {
                if (prev !== null && payload.version > prev) {
                  refresh();
                }
                lastVersion = Math.max(prev ?? 0, payload.version);
              }
            } else if (eventName === 'availability.updated') {
              applyVersion(payload.version, true);
            }
          } catch {
            // Ignore malformed SSE payloads.
          }
        }
      }
    } catch {
      // Ignore abort / transient stream disconnect.
    } finally {
      sseConnected = false;
    }

    if (!cancelled) {
      scheduleReconnect();
    }
  };

  if (canStreamFromServer && branchId) {
    void connectSse();
    pollTimer = window.setInterval(() => {
      if (cancelled || sseConnected || document.visibilityState !== 'visible') {
        return;
      }
      void fetch(`${API_BASE}/api/branches/${encodeURIComponent(branchId)}/availability-version`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store'
      })
        .then((res) => (res.ok ? (res.json() as Promise<{ version?: number }>) : null))
        .then((data) => {
          if (data && typeof data.version === 'number') {
            applyVersion(data.version, lastVersion === null ? false : true);
          }
        })
        .catch(() => undefined);
    }, FALLBACK_VERSION_POLL_MS);
  }

  const cleanup = () => {
    cancelled = true;
    activeController?.abort();
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
    }
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
    }
    window.removeEventListener(SYNC_CHANNEL_NAME, onCustomSync);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibility);
    channel?.close();
    clients.clear();
  };

  const entry: SyncRegistryEntry = {
    refCount: 1,
    clients,
    cleanup
  };
  activeSyncEntries.set(key, entry);

  return () => {
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.cleanup();
      activeSyncEntries.delete(key);
    }
  };
}

/**
 * Keeps open customer and staff screens synchronized across tabs, devices,
 * receiving, reservations, cancellations, cycle counts, and lot status updates
 * using a deduplicated ref-counted subscription registry.
 */
export function useInventoryLiveSync(enabled = true, branchId?: string | null): void {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }
    return acquireSyncSubscription(qc, branchId);
  }, [branchId, enabled, qc]);
}
