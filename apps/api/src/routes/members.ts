import { addMemberSchema, updateMemberSchema, type Role } from '@documind/shared';
import { Router } from 'express';
import type { AppDeps } from '../app';
import { authOf, requirePermission } from '../auth/middleware';
import { audit } from '../lib/audit';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';

export function memberRoutes({ db }: AppDeps): Router {
  const router = Router();

  router.get('/', requirePermission('documents:read'), async (req, res) => {
    const { tenantId } = authOf(req);
    const { rows } = await db.query<{ user_id: string; name: string; email: string; role: Role; created_at: Date }>(
      `select m.user_id, u.name, u.email, m.role, m.created_at from memberships m join users u on u.id = m.user_id
       where m.tenant_id = $1 order by m.created_at`,
      [tenantId],
    );
    res.json(rows.map((r) => ({ userId: r.user_id, name: r.name, email: r.email, role: r.role, joinedAt: new Date(r.created_at).toISOString() })));
  });

  router.post('/', requirePermission('members:manage'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const { email, role } = addMemberSchema.parse(req.body);
    const user = (await db.query<{ id: string }>('select id from users where email = $1', [email])).rows[0];
    if (!user) throw notFound('No DocuMind account uses this email yet. Ask them to sign up first.');
    const added = await db.query(
      'insert into memberships (tenant_id, user_id, role) values ($1, $2, $3) on conflict do nothing returning user_id',
      [tenantId, user.id, role],
    );
    if (!added.rows[0]) throw conflict('This person is already a member');
    await audit(db, { tenantId, actorId: userId, action: 'member.added', entityType: 'user', entityId: user.id, metadata: { role } });
    res.status(201).json({ userId: user.id, role });
  });

  router.patch('/:userId', requirePermission('members:manage'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const target = String(req.params.userId);
    const { role } = updateMemberSchema.parse(req.body);
    if (target === userId) throw badRequest('You cannot change your own role');
    const { rows } = await db.query<{ role: Role }>(
      `update memberships set role = $3 where tenant_id = $1 and user_id = $2 and role <> 'owner' returning role`,
      [tenantId, target, role],
    );
    if (!rows[0]) throw forbidden('Member not found, or they are the workspace owner');
    await audit(db, { tenantId, actorId: userId, action: 'member.role_changed', entityType: 'user', entityId: target, metadata: { role } });
    res.json({ userId: target, role });
  });

  router.delete('/:userId', requirePermission('members:manage'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const target = String(req.params.userId);
    if (target === userId) throw badRequest('You cannot remove yourself');
    const { rows } = await db.query(
      `delete from memberships where tenant_id = $1 and user_id = $2 and role <> 'owner' returning user_id`,
      [tenantId, target],
    );
    if (!rows[0]) throw forbidden('Member not found, or they are the workspace owner');
    // End their sessions in this workspace right away.
    await db.query('update refresh_tokens set revoked_at = now() where tenant_id = $1 and user_id = $2 and revoked_at is null', [tenantId, target]);
    await audit(db, { tenantId, actorId: userId, action: 'member.removed', entityType: 'user', entityId: target });
    res.status(204).end();
  });

  return router;
}
