import { withTenant, type Db, type Queryable } from '../db';
import { logger } from './logger';

export interface AuditEntry {
  tenantId: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

const INSERT = `insert into audit_logs (tenant_id, actor_id, action, entity_type, entity_id, metadata)
                values ($1, $2, $3, $4, $5, $6)`;

const params = (e: AuditEntry) => [
  e.tenantId,
  e.actorId,
  e.action,
  e.entityType,
  e.entityId ?? null,
  JSON.stringify(e.metadata ?? {}),
];

/** Writes inside an existing tenant transaction, so the change and its audit row commit together. */
export async function auditIn(q: Queryable, entry: AuditEntry): Promise<void> {
  await q.query(INSERT, params(entry));
}

/** Writes in its own transaction. An audit failure is logged rather than failing the user's request. */
export async function audit(db: Db, entry: AuditEntry): Promise<void> {
  try {
    await withTenant(db, entry.tenantId, (q) => auditIn(q, entry));
  } catch (err) {
    logger.error({ err, action: entry.action }, 'audit write failed');
  }
}
