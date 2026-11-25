import crypto from 'node:crypto';
import type { FastifyRateLimitStoreCtor } from '@fastify/rate-limit';
import { Redis } from 'ioredis';

export interface RateLimitStoreDiagnostics {
  backend: 'redis' | 'memory';
  storeErrorsTotal: number;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  lastErrorScope: string | null;
}

export interface SharedRateLimitStore {
  readonly backend: 'redis' | 'memory';
  incrementWindow(
    scope: string,
    keyMaterial: string,
    windowMs: number,
    options?: { nowMs?: number }
  ): Promise<{ current: number; ttlMs: number }>;
  consumeOneTime(
    scope: string,
    tokenMaterial: string,
    ttlMs: number,
    options?: { nowMs?: number }
  ): Promise<boolean>;
  checkLockout(
    scope: string,
    keyMaterial: string,
    options?: { nowMs?: number }
  ): Promise<{ locked: false } | { locked: true; retryAfterSeconds: number }>;
  recordFailure(
    scope: string,
    keyMaterial: string,
    config: { maxFailures: number; windowMs: number; lockoutDurationMs: number },
    options?: { nowMs?: number }
  ): Promise<{ locked: boolean; failures: number; retryAfterSeconds: number }>;
  clearFailures(scope: string, keyMaterial: string): Promise<void>;
  ping(): Promise<{ ok: boolean; latencyMs: number; errorCode?: string }>;
  waitUntilReady?(timeoutMs?: number): Promise<void>;
  getDiagnostics(): RateLimitStoreDiagnostics;
  recordStoreError(scope: string, err: unknown): void;
  close(): Promise<void>;
}

/**
 * Produces a fixed-length opaque digest for rate-limit and lockout scopes so
 * raw credentials, auth tokens, IPs, or email addresses never appear in Redis keys.
 */
export function hashScopeKey(rawMaterial: string): string {
  return crypto.createHash('sha256').update(rawMaterial).digest('hex').slice(0, 32);
}

function sanitizeErrorCode(err: unknown): string {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0 && code.length <= 40) {
      return code;
    }
    const name = (err as { name?: unknown }).name;
    if (typeof name === 'string' && name.length > 0 && name.length <= 40) {
      return name;
    }
  }
  return 'STORE_ERROR';
}

const INCR_WINDOW_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  return { current, tonumber(ARGV[1]) }
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

const RECORD_FAILURE_LUA = `
local failures = redis.call('INCR', KEYS[1])
if failures == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
else
  local fttl = redis.call('PTTL', KEYS[1])
  if fttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
  end
end
local locked = 0
local lockTtl = 0
if failures >= tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  locked = 1
  lockTtl = tonumber(ARGV[3])
end
return { failures, locked, lockTtl }
`;

export class RedisRateLimitStore implements SharedRateLimitStore {
  readonly backend = 'redis' as const;
  private readonly client: Redis;
  private readonly keyPrefix: string;
  private readonly ownsClient: boolean;
  private readonly readyTimeoutMs: number;
  private readyPromise: Promise<void> | null = null;
  private storeErrorsTotal = 0;
  private lastErrorAt: string | null = null;
  private lastErrorCode: string | null = null;
  private lastErrorScope: string | null = null;

  constructor(options: {
    redisUrl?: string;
    client?: Redis;
    keyPrefix?: string;
    readyTimeoutMs?: number;
    logger?: { warn: (obj: unknown, msg?: string) => void };
  }) {
    this.keyPrefix = (options.keyPrefix ?? 'kampot:rl').replace(/:+$/, '');
    if (options.client) {
      this.client = options.client;
      this.ownsClient = false;
    } else {
      if (!options.redisUrl) {
        throw new Error('RedisRateLimitStore requires redisUrl or an existing Redis client.');
      }
      this.client = new Redis(options.redisUrl, {
        connectTimeout: 2000,
        commandTimeout: 2000,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        lazyConnect: Boolean(process.env.VERCEL),
        retryStrategy: (times) => Math.min(times * 250, 30_000)
      });
      this.ownsClient = true;
    }

    const clientConnectTimeout = Number(
      (this.client.options as { connectTimeout?: number } | undefined)?.connectTimeout ?? 2000
    );
    const defaultReadyTimeout = Number.isFinite(clientConnectTimeout) && clientConnectTimeout > 0
      ? Math.min(3000, Math.max(250, clientConnectTimeout + 100))
      : 2000;
    this.readyTimeoutMs =
      options.readyTimeoutMs !== undefined
        ? Math.min(Math.max(100, Math.floor(options.readyTimeoutMs)), 15_000)
        : defaultReadyTimeout;

    this.client.on('error', (err) => {
      this.recordStoreError('redis_client', err);
      options.logger?.warn({ code: sanitizeErrorCode(err) }, 'Redis rate-limit client error');
    });
  }

  /**
   * Shared single-flight readiness wait so concurrent cold-start requests wait
   * together within a bounded timeout instead of failing immediately with
   * "Stream isn't writeable" while ioredis finishes its initial handshake.
   */
  async waitUntilReady(timeoutMs = this.readyTimeoutMs): Promise<void> {
    if (this.client.status === 'ready') {
      return;
    }
    if (this.client.status === 'end') {
      const err = new Error('Redis rate-limit store connection is closed');
      (err as { code?: string }).code = 'REDIS_CLOSED';
      throw err;
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    const boundedMs = Math.min(Math.max(50, Math.floor(timeoutMs)), 15_000);
    const pending = new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        this.client.off('ready', onReady);
        this.client.off('end', onEnd);
      };

      const finishOk = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const finishErr = (code: string, message: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        const err = new Error(message);
        (err as { code?: string }).code = code;
        reject(err);
      };

      const onReady = () => finishOk();
      const onEnd = () => finishErr('REDIS_CLOSED', 'Redis connection closed before becoming ready');

      this.client.on('ready', onReady);
      this.client.on('end', onEnd);

      timer = setTimeout(() => {
        finishErr('REDIS_READY_TIMEOUT', `Redis client did not become ready within ${boundedMs}ms`);
      }, boundedMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }

      if (this.client.status === 'ready') {
        finishOk();
        return;
      }
      if (this.client.status === 'end') {
        finishErr('REDIS_CLOSED', 'Redis rate-limit store connection is closed');
        return;
      }
      if (this.client.status === 'wait') {
        void this.client.connect().catch(() => {
          // Connection failures surface via 'error'/'end' or bounded timeout
        });
      }
    }).finally(() => {
      if (this.readyPromise === pending) {
        this.readyPromise = null;
      }
    });

    this.readyPromise = pending;
    return pending;
  }

  private buildKey(kind: string, scope: string, material: string): string {
    const safeScope = scope.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${this.keyPrefix}:${kind}:${safeScope}:${hashScopeKey(material)}`;
  }

  recordStoreError(scope: string, err: unknown): void {
    this.storeErrorsTotal += 1;
    this.lastErrorAt = new Date().toISOString();
    this.lastErrorCode = sanitizeErrorCode(err);
    this.lastErrorScope = scope;
  }

  getDiagnostics(): RateLimitStoreDiagnostics {
    return {
      backend: this.backend,
      storeErrorsTotal: this.storeErrorsTotal,
      lastErrorAt: this.lastErrorAt,
      lastErrorCode: this.lastErrorCode,
      lastErrorScope: this.lastErrorScope
    };
  }

  async incrementWindow(
    scope: string,
    keyMaterial: string,
    windowMs: number
  ): Promise<{ current: number; ttlMs: number }> {
    await this.waitUntilReady();
    const safeWindowMs = Math.max(1000, Math.floor(windowMs));
    const key = this.buildKey('win', scope, keyMaterial);
    const result = (await this.client.eval(INCR_WINDOW_LUA, 1, key, String(safeWindowMs))) as [
      number | string,
      number | string
    ];
    return {
      current: Number(result[0] ?? 1),
      ttlMs: Math.max(1, Number(result[1] ?? safeWindowMs))
    };
  }

  async consumeOneTime(scope: string, tokenMaterial: string, ttlMs: number): Promise<boolean> {
    await this.waitUntilReady();
    const safeTtlMs = Math.max(60_000, Math.floor(ttlMs));
    const key = this.buildKey('once', scope, tokenMaterial);
    const result = await this.client.set(key, '1', 'PX', safeTtlMs, 'NX');
    return result === 'OK';
  }

  async checkLockout(
    scope: string,
    keyMaterial: string
  ): Promise<{ locked: false } | { locked: true; retryAfterSeconds: number }> {
    await this.waitUntilReady();
    const lockKey = this.buildKey('lock', scope, keyMaterial);
    const pttl = await this.client.pttl(lockKey);
    if (pttl > 0) {
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil(pttl / 1000))
      };
    }
    return { locked: false };
  }

  async recordFailure(
    scope: string,
    keyMaterial: string,
    config: { maxFailures: number; windowMs: number; lockoutDurationMs: number }
  ): Promise<{ locked: boolean; failures: number; retryAfterSeconds: number }> {
    await this.waitUntilReady();
    const failKey = this.buildKey('fail', scope, keyMaterial);
    const lockKey = this.buildKey('lock', scope, keyMaterial);
    const safeWindowMs = Math.max(1000, Math.floor(config.windowMs));
    const safeLockMs = Math.max(1000, Math.floor(config.lockoutDurationMs));
    const res = (await this.client.eval(
      RECORD_FAILURE_LUA,
      2,
      failKey,
      lockKey,
      String(safeWindowMs),
      String(config.maxFailures),
      String(safeLockMs)
    )) as [number | string, number | string, number | string];

    const failures = Number(res[0] ?? 1);
    const locked = Number(res[1] ?? 0) === 1;
    const lockTtlMs = Number(res[2] ?? 0);
    return {
      failures,
      locked,
      retryAfterSeconds: locked ? Math.max(1, Math.ceil(lockTtlMs / 1000)) : 0
    };
  }

  async clearFailures(scope: string, keyMaterial: string): Promise<void> {
    await this.waitUntilReady();
    const failKey = this.buildKey('fail', scope, keyMaterial);
    const lockKey = this.buildKey('lock', scope, keyMaterial);
    await this.client.del(failKey, lockKey);
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number; errorCode?: string }> {
    const t0 = performance.now();
    try {
      await this.waitUntilReady();
      const pong = await this.client.ping();
      return {
        ok: pong === 'PONG',
        latencyMs: Math.round((performance.now() - t0) * 100) / 100
      };
    } catch (err) {
      this.recordStoreError('ping', err);
      return {
        ok: false,
        latencyMs: Math.round((performance.now() - t0) * 100) / 100,
        errorCode: sanitizeErrorCode(err)
      };
    }
  }

  async close(): Promise<void> {
    if (this.ownsClient) {
      await this.client.quit().catch(() => {
        this.client.disconnect();
      });
    }
  }
}

interface MemoryWindowEntry {
  count: number;
  resetAt: number;
}

interface MemoryFailureEntry {
  failures: number;
  firstFailureAt: number;
  windowExpiresAt: number;
  lockedUntil: number | null;
}

const MEMORY_PRUNE_INTERVAL_MS = 10_000;
const MEMORY_MAX_ENTRIES = 10_000;

function evictOldestIfOverCap<V>(map: Map<string, V>, maxEntries: number): void {
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export class MemoryRateLimitStore implements SharedRateLimitStore {
  readonly backend = 'memory' as const;
  private readonly windows = new Map<string, MemoryWindowEntry>();
  private readonly failures = new Map<string, MemoryFailureEntry>();
  private readonly consumed = new Map<string, number>();
  private lastPruneAt = 0;
  private storeErrorsTotal = 0;
  private lastErrorAt: string | null = null;
  private lastErrorCode: string | null = null;
  private lastErrorScope: string | null = null;

  private prune(now: number): void {
    const dueByTime = now - this.lastPruneAt >= MEMORY_PRUNE_INTERVAL_MS;
    const overSoftLimit =
      this.windows.size > 5000 || this.failures.size > 5000 || this.consumed.size > 5000;
    if (!dueByTime && !overSoftLimit) {
      return;
    }
    this.lastPruneAt = now;

    for (const [k, v] of this.windows) {
      if (v.resetAt <= now) this.windows.delete(k);
    }
    for (const [k, v] of this.failures) {
      if (
        (v.lockedUntil !== null && v.lockedUntil <= now) ||
        (v.lockedUntil === null && v.windowExpiresAt <= now)
      ) {
        this.failures.delete(k);
      }
    }
    for (const [k, expiresAt] of this.consumed) {
      if (expiresAt <= now) this.consumed.delete(k);
    }

    evictOldestIfOverCap(this.windows, MEMORY_MAX_ENTRIES);
    evictOldestIfOverCap(this.failures, MEMORY_MAX_ENTRIES);
    evictOldestIfOverCap(this.consumed, MEMORY_MAX_ENTRIES);
  }

  recordStoreError(scope: string, err: unknown): void {
    this.storeErrorsTotal += 1;
    this.lastErrorAt = new Date().toISOString();
    this.lastErrorCode = sanitizeErrorCode(err);
    this.lastErrorScope = scope;
  }

  getDiagnostics(): RateLimitStoreDiagnostics {
    return {
      backend: this.backend,
      storeErrorsTotal: this.storeErrorsTotal,
      lastErrorAt: this.lastErrorAt,
      lastErrorCode: this.lastErrorCode,
      lastErrorScope: this.lastErrorScope
    };
  }

  async incrementWindow(
    scope: string,
    keyMaterial: string,
    windowMs: number,
    options?: { nowMs?: number }
  ): Promise<{ current: number; ttlMs: number }> {
    const now = options?.nowMs ?? Date.now();
    this.prune(now);
    const key = `${scope}:${hashScopeKey(keyMaterial)}`;
    const existing = this.windows.get(key);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + windowMs;
      this.windows.set(key, { count: 1, resetAt });
      return { current: 1, ttlMs: windowMs };
    }
    existing.count += 1;
    return {
      current: existing.count,
      ttlMs: Math.max(1, existing.resetAt - now)
    };
  }

  async consumeOneTime(
    scope: string,
    tokenMaterial: string,
    ttlMs: number,
    options?: { nowMs?: number }
  ): Promise<boolean> {
    const now = options?.nowMs ?? Date.now();
    this.prune(now);
    const key = `${scope}:${hashScopeKey(tokenMaterial)}`;
    const existingExpiry = this.consumed.get(key);
    if (existingExpiry !== undefined && existingExpiry > now) {
      return false;
    }
    this.consumed.set(key, now + Math.max(60_000, ttlMs));
    return true;
  }

  async checkLockout(
    scope: string,
    keyMaterial: string,
    options?: { nowMs?: number }
  ): Promise<{ locked: false } | { locked: true; retryAfterSeconds: number }> {
    const now = options?.nowMs ?? Date.now();
    const key = `${scope}:${hashScopeKey(keyMaterial)}`;
    const record = this.failures.get(key);
    if (!record || record.lockedUntil === null) {
      return { locked: false };
    }
    if (record.lockedUntil > now) {
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((record.lockedUntil - now) / 1000))
      };
    }
    this.failures.delete(key);
    return { locked: false };
  }

  async recordFailure(
    scope: string,
    keyMaterial: string,
    config: { maxFailures: number; windowMs: number; lockoutDurationMs: number },
    options?: { nowMs?: number }
  ): Promise<{ locked: boolean; failures: number; retryAfterSeconds: number }> {
    const now = options?.nowMs ?? Date.now();
    this.prune(now);
    const key = `${scope}:${hashScopeKey(keyMaterial)}`;
    const existing = this.failures.get(key);
    if (!existing || now - existing.firstFailureAt > config.windowMs) {
      const locked = 1 >= config.maxFailures;
      this.failures.set(key, {
        failures: 1,
        firstFailureAt: now,
        windowExpiresAt: now + config.windowMs,
        lockedUntil: locked ? now + config.lockoutDurationMs : null
      });
      evictOldestIfOverCap(this.failures, MEMORY_MAX_ENTRIES);
      return {
        failures: 1,
        locked,
        retryAfterSeconds: locked ? Math.max(1, Math.ceil(config.lockoutDurationMs / 1000)) : 0
      };
    }

    existing.failures += 1;
    existing.windowExpiresAt = Math.max(existing.windowExpiresAt, now + config.windowMs);
    if (existing.failures >= config.maxFailures) {
      existing.lockedUntil = now + config.lockoutDurationMs;
      return {
        failures: existing.failures,
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil(config.lockoutDurationMs / 1000))
      };
    }

    return { failures: existing.failures, locked: false, retryAfterSeconds: 0 };
  }

  async clearFailures(scope: string, keyMaterial: string): Promise<void> {
    const key = `${scope}:${hashScopeKey(keyMaterial)}`;
    this.failures.delete(key);
  }

  async ping(): Promise<{ ok: boolean; latencyMs: number }> {
    return { ok: true, latencyMs: 0 };
  }

  async close(): Promise<void> {
    this.windows.clear();
    this.failures.clear();
    this.consumed.clear();
  }
}

export function createFastifyRateLimitStoreClass(
  sharedStore: SharedRateLimitStore,
  options: {
    failOpen: boolean;
    logger?: { warn: (obj: unknown, msg?: string) => void };
  }
): FastifyRateLimitStoreCtor {
  return class FastifySharedRateLimitStore {
    private readonly timeWindowMs: number;
    private readonly routeScope: string;

    constructor(storeOptions: Record<string, unknown>) {
      const rawWindow = storeOptions.timeWindow;
      this.timeWindowMs =
        typeof rawWindow === 'number' && Number.isFinite(rawWindow) && rawWindow > 0
          ? rawWindow
          : 60_000;
      const rawRoute = storeOptions.routeScope;
      this.routeScope = typeof rawRoute === 'string' && rawRoute.length > 0 ? rawRoute : 'global';
    }

    incr(
      key: string,
      callback: (error: Error | null, result?: { current: number; ttl: number }) => void
    ): void {
      sharedStore
        .incrementWindow(`http:${this.routeScope}`, key, this.timeWindowMs)
        .then((res) => {
          callback(null, { current: res.current, ttl: res.ttlMs });
        })
        .catch((err) => {
          sharedStore.recordStoreError(`http:${this.routeScope}`, err);
          options.logger?.warn(
            { scope: this.routeScope, code: sanitizeErrorCode(err), failOpen: options.failOpen },
            'Fastify rate-limit store error'
          );
          if (options.failOpen) {
            callback(null, { current: 1, ttl: this.timeWindowMs });
            return;
          }
          callback(err instanceof Error ? err : new Error('Rate-limit store unavailable'));
        });
    }

    child(routeOptions: { path?: string; prefix?: string } & Record<string, unknown>) {
      const routeScope = `${routeOptions.prefix ?? ''}${routeOptions.path ?? 'route'}`;
      return new FastifySharedRateLimitStore({
        timeWindow:
          typeof (routeOptions.config as { rateLimit?: { timeWindow?: unknown } } | undefined)
            ?.rateLimit?.timeWindow === 'number'
            ? (routeOptions.config as { rateLimit?: { timeWindow?: number } }).rateLimit!.timeWindow
            : this.timeWindowMs,
        routeScope
      });
    }
  } as unknown as FastifyRateLimitStoreCtor;
}
