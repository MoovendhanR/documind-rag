import type { AuditLogDto } from '@documind/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { authOf, requirePermission } from '../auth/middleware';
import { withTenant } from '../db';

const query = z.object({
  action: z.string().max(60).optional(),
  // Keyset pagination: pass the smallest id from the previous page to get older entries.
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export function auditRoutes({ db }: AppDeps): Router {
  const router = Router();

  router.get('/', requirePermission('audit:read'), async (req, res) => {
    const { tenantId } = authOf(req);
    const { action, before, limit } = query.parse(req.query);
    const rows = await withTenant(db, tenantId, async (q) =>
      (
        await q.query<{
          id: string | number;
          actor: string | null;
          action: string;
          entity_type: string;
          entity_id: string | null;
          metadata: Record<string, unknown> | string;
          created_at: Date;
        }>(
          `select l.id, u.name as actor, l.action, l.entity_type, l.entity_id, l.metadata, l.created_at
           from audit_logs l left join users u on u.id = l.actor_id
           where l.tenant_id = $1
             and ($2::text is null or l.action like $2 || '%')
             and ($3::bigint is null or l.id < $3)
           order by l.id desc
           limit $4`,
          [tenantId, action ?? null, before ?? null, limit],
        )
      ).rows,
    );
    const entries: AuditLogDto[] = rows.map((r) => ({
      id: String(r.id),
      actor: r.actor,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata,
      createdAt: new Date(r.created_at).toISOString(),
    }));
    res.json(entries);
  });

  return router;
}
