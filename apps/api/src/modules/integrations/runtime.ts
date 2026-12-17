import { Redis } from 'ioredis';
import type {
  IntegrationCredentialRowDto,
  IntegrationProviderItemDto,
  IntegrationSourceType,
  IntegrationStatusType,
  MaskedSecretFieldDto
} from '@coffee/shared';
import { KAMPOT_MERCHANT_ID } from '../../db/merchantsSchema.js';
import {
  envFallback,
  findProviderSpec,
  INTEGRATION_CATALOG,
  type EnvSourceMap,
  type IntegrationProviderKey,
  type IntegrationProviderSpec
} from './catalog.js';
import type { IntegrationStore, StoredIntegrationProvider } from './store.js';
import { maskSecret } from './vaultCrypto.js';

export interface ResolvedIntegrationConfig {
  provider: IntegrationProviderKey;
  enabled: boolean;
  source: IntegrationSourceType;
  status: IntegrationStatusType;
  publicConfig: Record<string, string>;
  secrets: Record<string, string>;
  stored: StoredIntegrationProvider | null;
}

export interface IntegrationVersionTracker {
  getVersion(merchantId: string): Promise<string>;
  bumpVersion(merchantId: string): Promise<void>;
  close?(): Promise<void>;
}

export class MemoryVersionTracker implements IntegrationVersionTracker {
  private readonly versions = new Map<string, number>();

  async getVersion(merchantId: string): Promise<string> {
    return String(this.versions.get(merchantId) ?? 0);
  }

  async bumpVersion(merchantId: string): Promise<void> {
    this.versions.set(merchantId, (this.versions.get(merchantId) ?? 0) + 1);
  }
}

export class RedisVersionTracker implements IntegrationVersionTracker {
  private readonly client: Redis;
  private readonly keyPrefix: string;

  constructor(redisUrl: string, keyPrefix = 'kampot:rl') {
    this.keyPrefix = keyPrefix;
    this.client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      enableOfflineQueue: false
    });
    this.client.on('error', () => {
      // Fail-open on transient Redis outages; local TTL still expires cache every 5s.
    });
  }

  private redisKey(merchantId: string): string {
    return `${this.keyPrefix}:integrations:ver:${merchantId}`;
  }

  async getVersion(merchantId: string): Promise<string> {
    try {
      if (this.client.status === 'wait') {
        await this.client.connect();
      }
      const val = await this.client.get(this.redisKey(merchantId));
      return val ?? '0';
    } catch {
      return '0';
    }
  }

  async bumpVersion(merchantId: string): Promise<void> {
    try {
      if (this.client.status === 'wait') {
        await this.client.connect();
      }
      await this.client.incr(this.redisKey(merchantId));
    } catch {
      // Best effort cross-instance invalidation.
    }
  }

  async close(): Promise<void> {
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }
}

interface CacheEntry {
  expiresAt: number;
  version: string;
  value: ResolvedIntegrationConfig;
}

export interface IntegrationRuntimeResolverOptions {
  store: IntegrationStore;
  envSource?: EnvSourceMap;
  cacheTtlMs?: number;
  versionTracker?: IntegrationVersionTracker;
  defaultMerchantId?: string;
}

/**
 * Modular runtime configuration resolver.
 * Precedence: Vault override > injected envSource fallback > unset.
 * Never touches global process.env directly unless explicitly passed as envSource.
 */
export class IntegrationRuntimeResolver {
  readonly store: IntegrationStore;
  private readonly envSource?: EnvSourceMap;
  private readonly cacheTtlMs: number;
  private readonly versionTracker: IntegrationVersionTracker;
  readonly defaultMerchantId: string;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options: IntegrationRuntimeResolverOptions) {
    this.store = options.store;
    this.envSource = options.envSource;
    this.cacheTtlMs = options.cacheTtlMs ?? 5_000;
    this.versionTracker = options.versionTracker ?? new MemoryVersionTracker();
    this.defaultMerchantId = options.defaultMerchantId ?? KAMPOT_MERCHANT_ID;
  }

  async close(): Promise<void> {
    await this.versionTracker.close?.();
  }

  private cacheKey(merchantId: string, provider: string): string {
    return `${merchantId}:${provider}`;
  }

  async invalidate(merchantId: string, provider?: string): Promise<void> {
    if (provider) {
      this.cache.delete(this.cacheKey(merchantId, provider));
    } else {
      for (const key of this.cache.keys()) {
        if (key.startsWith(`${merchantId}:`)) {
          this.cache.delete(key);
        }
      }
    }
    await this.versionTracker.bumpVersion(merchantId);
  }

  resolveStateFromStored(
    spec: IntegrationProviderSpec,
    stored: StoredIntegrationProvider | null
  ): ResolvedIntegrationConfig {
    const { pub: envPub, sec: envSec, hasExplicitEnv } = envFallback(spec, this.envSource);
    const pub: Record<string, string> = { ...envPub };
    const sec: Record<string, string> = { ...envSec };

    if (stored && stored.hasVaultRow) {
      for (const [k, v] of Object.entries(stored.publicConfig)) {
        const trimmed = v.trim();
        if (trimmed.length > 0) {
          pub[k] = trimmed;
        }
      }
      for (const [k, v] of Object.entries(stored.secrets)) {
        if (v.trim().length > 0) {
          sec[k] = v;
        }
      }
      const status = computeProviderStatus(spec, stored.enabled, pub, sec, stored);
      return {
        provider: spec.provider,
        enabled: stored.enabled,
        source: 'vault',
        status,
        publicConfig: pub,
        secrets: sec,
        stored
      };
    }

    const enabledFromEnv = computeEnvEnabled(spec, envPub, envSec, hasExplicitEnv);
    const source: IntegrationSourceType = hasExplicitEnv ? 'env' : 'unset';
    const status = computeProviderStatus(spec, enabledFromEnv, pub, sec, stored);

    return {
      provider: spec.provider,
      enabled: enabledFromEnv,
      source,
      status,
      publicConfig: pub,
      secrets: sec,
      stored
    };
  }

  async resolveProvider(
    provider: IntegrationProviderKey,
    merchantId = this.defaultMerchantId
  ): Promise<ResolvedIntegrationConfig> {
    const spec = findProviderSpec(provider);
    if (!spec) {
      throw new Error(`Unknown integration provider: ${provider}`);
    }

    const now = Date.now();
    const key = this.cacheKey(merchantId, provider);
    const version = await this.versionTracker.getVersion(merchantId);
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now && cached.version === version) {
      return cached.value;
    }

    const stored = await this.store.getProvider(merchantId, provider);
    const resolved = this.resolveStateFromStored(spec, stored);
    this.cache.set(key, {
      expiresAt: now + this.cacheTtlMs,
      version,
      value: resolved
    });
    return resolved;
  }

  /**
   * Synchronous best-effort cache peek (falling back to envSource) for legacy sync predicates.
   */
  peekProviderSync(
    provider: IntegrationProviderKey,
    merchantId = this.defaultMerchantId
  ): ResolvedIntegrationConfig {
    const cached = this.cache.get(this.cacheKey(merchantId, provider));
    if (cached) {
      return cached.value;
    }
    const spec = findProviderSpec(provider)!;
    return this.resolveStateFromStored(spec, null);
  }

  async listProviderViews(merchantId = this.defaultMerchantId): Promise<IntegrationProviderItemDto[]> {
    const storedMap = await this.store.listProviders(merchantId);
    const views: IntegrationProviderItemDto[] = [];

    for (const spec of INTEGRATION_CATALOG) {
      const stored = storedMap.get(spec.provider) ?? null;
      const resolved = this.resolveStateFromStored(spec, stored);
      const { sec: envSec } = envFallback(spec, this.envSource);

      const secretFields: MaskedSecretFieldDto[] = spec.secretFields.map((field) => {
        const val = resolved.secrets[field.key] ?? '';
        let fieldSource: IntegrationSourceType = 'unset';
        if (stored && (stored.secrets[field.key] ?? '').trim().length > 0) {
          fieldSource = 'vault';
        } else if ((envSec[field.key] ?? '').trim().length > 0) {
          fieldSource = 'env';
        }
        return {
          key: field.key,
          label: field.label,
          envKey: field.envKey,
          placeholder: field.placeholder,
          required: field.required,
          maskedValue: maskSecret(val),
          hasValue: val.trim().length > 0,
          source: fieldSource
        };
      });

      views.push({
        provider: spec.provider,
        name: spec.name,
        category: spec.category,
        description: spec.description,
        enabled: resolved.enabled,
        status: resolved.status,
        source: resolved.source,
        publicFields: spec.publicFields,
        publicConfig: resolved.publicConfig,
        secretFields,
        lastTestedAt: stored?.lastTestedAt ? stored.lastTestedAt.toISOString() : null,
        lastTestOk: stored?.lastTestOk ?? null,
        lastTestMessage: stored?.lastTestMessage ?? '',
        updatedBy: stored?.updatedBy ?? '',
        updatedAt: stored?.updatedAt ? stored.updatedAt.toISOString() : null
      });
    }

    return views;
  }

  async listCredentialRows(
    merchantId = this.defaultMerchantId
  ): Promise<IntegrationCredentialRowDto[]> {
    const storedMap = await this.store.listProviders(merchantId);
    const rows: IntegrationCredentialRowDto[] = [];

    for (const spec of INTEGRATION_CATALOG) {
      const stored = storedMap.get(spec.provider) ?? null;
      const resolved = this.resolveStateFromStored(spec, stored);
      const { pub: envPub, sec: envSec } = envFallback(spec, this.envSource);

      for (const field of spec.publicFields) {
        if (field.key === 'sandbox_only') continue;
        const val = resolved.publicConfig[field.key] ?? '';
        let src: IntegrationSourceType = 'unset';
        if (stored && (stored.publicConfig[field.key] ?? '').trim().length > 0) {
          src = 'vault';
        } else if ((envPub[field.key] ?? '').trim().length > 0 && readNonDefaultEnv(spec, field.key, this.envSource)) {
          src = 'env';
        }
        rows.push({
          envKey: field.envKey,
          provider: spec.provider,
          providerName: spec.name,
          fieldKey: field.key,
          label: field.label,
          isSecret: false,
          maskedValue: val,
          hasValue: val.trim().length > 0,
          source: src
        });
      }

      for (const field of spec.secretFields) {
        const val = resolved.secrets[field.key] ?? '';
        let src: IntegrationSourceType = 'unset';
        if (stored && (stored.secrets[field.key] ?? '').trim().length > 0) {
          src = 'vault';
        } else if ((envSec[field.key] ?? '').trim().length > 0) {
          src = 'env';
        }
        rows.push({
          envKey: field.envKey,
          provider: spec.provider,
          providerName: spec.name,
          fieldKey: field.key,
          label: field.label,
          isSecret: true,
          maskedValue: maskSecret(val),
          hasValue: val.trim().length > 0,
          source: src
        });
      }
    }

    return rows;
  }
}

function readNonDefaultEnv(
  spec: IntegrationProviderSpec,
  fieldKey: string,
  envSource?: EnvSourceMap
): boolean {
  if (!envSource) return false;
  const field = spec.publicFields.find((f) => f.key === fieldKey);
  if (!field) return false;
  const raw = envSource[field.envKey];
  if (raw !== undefined && String(raw).trim().length > 0) return true;
  if (spec.provider === 'stripe' && fieldKey === 'publishable_key') {
    const alt = envSource.STRIPE_PUBLISHABLE_KEY;
    if (alt !== undefined && String(alt).trim().length > 0) return true;
  }
  return false;
}

function computeEnvEnabled(
  spec: IntegrationProviderSpec,
  envPub: Record<string, string>,
  envSec: Record<string, string>,
  hasExplicitEnv: boolean
): boolean {
  if (spec.provider === 'automation_security') {
    return (envPub.keep_alive_enabled ?? 'true') !== 'false' || Object.keys(envSec).length > 0;
  }
  if (spec.provider === 'oauth_social') {
    const hasGoogle = Boolean(envPub.google_client_id && envSec.google_client_secret);
    const hasFacebook = Boolean(envPub.facebook_client_id && envSec.facebook_client_secret);
    return hasGoogle || hasFacebook;
  }
  const hasAnySecret = spec.secretFields.some((f) => (envSec[f.key] ?? '').trim().length > 0);
  return hasAnySecret && hasExplicitEnv;
}

export function computeProviderStatus(
  spec: IntegrationProviderSpec,
  enabled: boolean,
  pub: Record<string, string>,
  sec: Record<string, string>,
  stored: StoredIntegrationProvider | null
): IntegrationStatusType {
  if (spec.provider === 'oauth_social') {
    const hasGoogle = Boolean(pub.google_client_id?.trim() && sec.google_client_secret?.trim());
    const hasFacebook = Boolean(
      pub.facebook_client_id?.trim() && sec.facebook_client_secret?.trim()
    );
    if (!hasGoogle && !hasFacebook) {
      return 'unconfigured';
    }
  } else if (spec.provider === 'automation_security') {
    if (stored && stored.lastTestOk === false) {
      return 'error';
    }
    return enabled && pub.keep_alive_enabled !== 'false' ? 'active' : 'standby';
  } else {
    for (const f of spec.publicFields) {
      if (f.required && !(pub[f.key] ?? '').trim()) {
        return 'unconfigured';
      }
    }
    for (const f of spec.secretFields) {
      if (f.required && !(sec[f.key] ?? '').trim()) {
        return 'unconfigured';
      }
    }
  }

  if (stored && stored.lastTestOk === false) {
    return 'error';
  }
  if (!enabled) {
    return 'standby';
  }
  return 'active';
}
