import crypto from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import type { IntegrationAuditEventDto } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import {
  integrationAuditEvents,
  integrationProviderConfigs
} from '../../db/platformTenancySchema.js';
import type { VaultCrypto } from './vaultCrypto.js';

export interface StoredIntegrationProvider {
  merchantId: string;
  provider: string;
  enabled: boolean;
  publicConfig: Record<string, string>;
  secrets: Record<string, string>;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
  lastTestMessage: string;
  updatedBy: string;
  updatedAt: Date;
  hasVaultRow: boolean;
}

export interface IntegrationStore {
  getProvider(merchantId: string, provider: string): Promise<StoredIntegrationProvider | null>;
  listProviders(merchantId: string): Promise<Map<string, StoredIntegrationProvider>>;
  upsertProvider(params: {
    merchantId: string;
    provider: string;
    enabled: boolean;
    publicConfig: Record<string, string>;
    secrets: Record<string, string>;
    actor: string;
  }): Promise<void>;
  deleteProvider(merchantId: string, provider: string, actor: string): Promise<void>;
  recordTestResult(params: {
    merchantId: string;
    provider: string;
    ok: boolean;
    message: string;
    actor: string;
  }): Promise<void>;
  recordAudit(params: {
    merchantId: string;
    actor: string;
    action: string;
    provider: string;
    detail?: Record<string, unknown>;
  }): Promise<void>;
  listAudit(merchantId: string, limit?: number): Promise<IntegrationAuditEventDto[]>;
}

export class PostgresIntegrationStore implements IntegrationStore {
  constructor(
    private readonly db: AppDb,
    private readonly vault: VaultCrypto
  ) {}

  async getProvider(
    merchantId: string,
    provider: string
  ): Promise<StoredIntegrationProvider | null> {
    const [row] = await this.db
      .select()
      .from(integrationProviderConfigs)
      .where(
        and(
          eq(integrationProviderConfigs.merchantId, merchantId),
          eq(integrationProviderConfigs.provider, provider)
        )
      )
      .limit(1);

    if (!row) {
      return null;
    }

    const secrets = this.vault.decryptSecrets(
      merchantId,
      provider,
      row.encryptedSecrets,
      row.nonce
    );

    return {
      merchantId: row.merchantId,
      provider: row.provider,
      enabled: row.enabled,
      publicConfig: { ...(row.publicConfig ?? {}) },
      secrets,
      lastTestedAt: row.lastTestedAt ?? null,
      lastTestOk: row.lastTestOk ?? null,
      lastTestMessage: row.lastTestMessage ?? '',
      updatedBy: row.updatedBy ?? '',
      updatedAt: row.updatedAt,
      hasVaultRow: true
    };
  }

  async listProviders(merchantId: string): Promise<Map<string, StoredIntegrationProvider>> {
    const rows = await this.db
      .select()
      .from(integrationProviderConfigs)
      .where(eq(integrationProviderConfigs.merchantId, merchantId));

    const out = new Map<string, StoredIntegrationProvider>();
    for (const row of rows) {
      let secrets: Record<string, string> = {};
      try {
        secrets = this.vault.decryptSecrets(
          merchantId,
          row.provider,
          row.encryptedSecrets,
          row.nonce
        );
      } catch {
        secrets = {};
      }
      out.set(row.provider, {
        merchantId: row.merchantId,
        provider: row.provider,
        enabled: row.enabled,
        publicConfig: { ...(row.publicConfig ?? {}) },
        secrets,
        lastTestedAt: row.lastTestedAt ?? null,
        lastTestOk: row.lastTestOk ?? null,
        lastTestMessage: row.lastTestMessage ?? '',
        updatedBy: row.updatedBy ?? '',
        updatedAt: row.updatedAt,
        hasVaultRow: true
      });
    }
    return out;
  }

  async upsertProvider(params: {
    merchantId: string;
    provider: string;
    enabled: boolean;
    publicConfig: Record<string, string>;
    secrets: Record<string, string>;
    actor: string;
  }): Promise<void> {
    const { encryptedSecrets, nonce } = this.vault.encryptSecrets(
      params.merchantId,
      params.provider,
      params.secrets
    );
    const now = new Date();

    await this.db
      .insert(integrationProviderConfigs)
      .values({
        merchantId: params.merchantId,
        provider: params.provider,
        enabled: params.enabled,
        publicConfig: params.publicConfig,
        encryptedSecrets,
        nonce,
        keyVersion: 1,
        updatedBy: params.actor,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: [integrationProviderConfigs.merchantId, integrationProviderConfigs.provider],
        set: {
          enabled: params.enabled,
          publicConfig: params.publicConfig,
          encryptedSecrets,
          nonce,
          updatedBy: params.actor,
          updatedAt: now
        }
      });

    await this.recordAudit({
      merchantId: params.merchantId,
      actor: params.actor,
      action: 'integration.updated',
      provider: params.provider,
      detail: { enabled: params.enabled }
    });
  }

  async deleteProvider(merchantId: string, provider: string, actor: string): Promise<void> {
    await this.db
      .delete(integrationProviderConfigs)
      .where(
        and(
          eq(integrationProviderConfigs.merchantId, merchantId),
          eq(integrationProviderConfigs.provider, provider)
        )
      );

    await this.recordAudit({
      merchantId,
      actor,
      action: 'integration.deleted',
      provider,
      detail: {}
    });
  }

  async recordTestResult(params: {
    merchantId: string;
    provider: string;
    ok: boolean;
    message: string;
    actor: string;
  }): Promise<void> {
    const now = new Date();
    const existing = await this.db
      .select({ id: integrationProviderConfigs.id })
      .from(integrationProviderConfigs)
      .where(
        and(
          eq(integrationProviderConfigs.merchantId, params.merchantId),
          eq(integrationProviderConfigs.provider, params.provider)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      await this.db
        .update(integrationProviderConfigs)
        .set({
          lastTestedAt: now,
          lastTestOk: params.ok,
          lastTestMessage: params.message
        })
        .where(eq(integrationProviderConfigs.id, existing[0]!.id));
    }

    await this.recordAudit({
      merchantId: params.merchantId,
      actor: params.actor,
      action: 'integration.tested',
      provider: params.provider,
      detail: { ok: params.ok, message: params.message }
    });
  }

  async recordAudit(params: {
    merchantId: string;
    actor: string;
    action: string;
    provider: string;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.insert(integrationAuditEvents).values({
      merchantId: params.merchantId,
      actor: params.actor,
      action: params.action,
      provider: params.provider,
      detail: params.detail ?? {}
    });
  }

  async listAudit(merchantId: string, limit = 50): Promise<IntegrationAuditEventDto[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const rows = await this.db
      .select()
      .from(integrationAuditEvents)
      .where(eq(integrationAuditEvents.merchantId, merchantId))
      .orderBy(desc(integrationAuditEvents.createdAt))
      .limit(safeLimit);

    return rows.map((row) => ({
      id: row.id,
      actor: row.actor,
      action: row.action,
      provider: row.provider,
      detail: row.detail ?? {},
      createdAt: row.createdAt.toISOString()
    }));
  }
}

/**
 * In-memory IntegrationStore adapter for isolated unit tests without Postgres.
 */
export class MemoryIntegrationStore implements IntegrationStore {
  private readonly rows = new Map<string, StoredIntegrationProvider>();
  private readonly audits: Array<{ merchantId: string; event: IntegrationAuditEventDto }> = [];

  private key(merchantId: string, provider: string): string {
    return `${merchantId}:${provider}`;
  }

  async getProvider(
    merchantId: string,
    provider: string
  ): Promise<StoredIntegrationProvider | null> {
    const found = this.rows.get(this.key(merchantId, provider));
    if (!found) return null;
    return {
      ...found,
      publicConfig: { ...found.publicConfig },
      secrets: { ...found.secrets }
    };
  }

  async listProviders(merchantId: string): Promise<Map<string, StoredIntegrationProvider>> {
    const out = new Map<string, StoredIntegrationProvider>();
    for (const row of this.rows.values()) {
      if (row.merchantId === merchantId) {
        out.set(row.provider, {
          ...row,
          publicConfig: { ...row.publicConfig },
          secrets: { ...row.secrets }
        });
      }
    }
    return out;
  }

  async upsertProvider(params: {
    merchantId: string;
    provider: string;
    enabled: boolean;
    publicConfig: Record<string, string>;
    secrets: Record<string, string>;
    actor: string;
  }): Promise<void> {
    const k = this.key(params.merchantId, params.provider);
    const existing = this.rows.get(k);
    this.rows.set(k, {
      merchantId: params.merchantId,
      provider: params.provider,
      enabled: params.enabled,
      publicConfig: { ...params.publicConfig },
      secrets: { ...params.secrets },
      lastTestedAt: existing?.lastTestedAt ?? null,
      lastTestOk: existing?.lastTestOk ?? null,
      lastTestMessage: existing?.lastTestMessage ?? '',
      updatedBy: params.actor,
      updatedAt: new Date(),
      hasVaultRow: true
    });
    await this.recordAudit({
      merchantId: params.merchantId,
      actor: params.actor,
      action: 'integration.updated',
      provider: params.provider,
      detail: { enabled: params.enabled }
    });
  }

  async deleteProvider(merchantId: string, provider: string, actor: string): Promise<void> {
    this.rows.delete(this.key(merchantId, provider));
    await this.recordAudit({
      merchantId,
      actor,
      action: 'integration.deleted',
      provider,
      detail: {}
    });
  }

  async recordTestResult(params: {
    merchantId: string;
    provider: string;
    ok: boolean;
    message: string;
    actor: string;
  }): Promise<void> {
    const existing = this.rows.get(this.key(params.merchantId, params.provider));
    if (existing) {
      existing.lastTestedAt = new Date();
      existing.lastTestOk = params.ok;
      existing.lastTestMessage = params.message;
    }
    await this.recordAudit({
      merchantId: params.merchantId,
      actor: params.actor,
      action: 'integration.tested',
      provider: params.provider,
      detail: { ok: params.ok, message: params.message }
    });
  }

  async recordAudit(params: {
    merchantId: string;
    actor: string;
    action: string;
    provider: string;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    this.audits.push({
      merchantId: params.merchantId,
      event: {
        id: crypto.randomUUID(),
        actor: params.actor,
        action: params.action,
        provider: params.provider,
        detail: params.detail ?? {},
        createdAt: new Date().toISOString()
      }
    });
  }

  async listAudit(merchantId: string, limit = 50): Promise<IntegrationAuditEventDto[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    return this.audits
      .filter((entry) => entry.merchantId === merchantId)
      .slice(-safeLimit)
      .reverse()
      .map((entry) => entry.event);
  }
}
