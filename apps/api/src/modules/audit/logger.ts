import type { AppDb } from '../../db/client.js';
import { auditLogs } from '../../db/platformTenancySchema.js';

export interface AuditLogInput {
  merchantId?: string | null;
  branchId?: string | null;
  actorUserId?: string | null;
  actorType: 'platform_operator' | 'merchant_staff' | 'customer' | 'webhook' | 'system';
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

/** Persist an immutable security/administration audit event. */
export async function recordAuditLog(db: AppDb, entry: AuditLogInput): Promise<void> {
  await db.insert(auditLogs).values({
    merchantId: entry.merchantId ?? null,
    branchId: entry.branchId ?? null,
    actorUserId: entry.actorUserId ?? null,
    actorType: entry.actorType,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    metadataJson: entry.metadata ?? {}
  });
}
