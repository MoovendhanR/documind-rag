import crypto from 'node:crypto';
import type { Role, SessionUser } from '@documind/shared';
import type { Config } from '../config';
import type { Db, Queryable } from '../db';
import { audit } from '../lib/audit';
import { notFound, unauthorized } from '../lib/errors';
import { logger } from '../lib/logger';
import { hashToken, newRefreshToken, signAccessToken } from './tokens';

export interface Session {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export async function createSession(
  q: Queryable,
  config: Config,
  userId: string,
  tenantId: string,
  familyId: string = crypto.randomUUID(),
): Promise<Session> {
  const refreshToken = newRefreshToken();
  const refreshExpiresAt = new Date(Date.now() + config.refreshTtlDays * 86_400_000);
  await q.query(
    `insert into refresh_tokens (user_id, tenant_id, token_hash, family_id, expires_at) values ($1, $2, $3, $4, $5)`,
    [userId, tenantId, hashToken(refreshToken), familyId, refreshExpiresAt],
  );
  return {
    accessToken: signAccessToken(config.jwtSecret, config.accessTtlSeconds, { userId, tenantId }),
    refreshToken,
    refreshExpiresAt,
  };
}

/**
 * Refresh-token rotation: each token works once. If an already-used token comes back, someone
 * copied it, so the whole login chain (family) is revoked and both parties must sign in again.
 */
export async function rotateSession(db: Db, config: Config, refreshToken: string): Promise<{ session: Session; userId: string; tenantId: string }> {
  const result = await db.tx(async (q) => {
    const { rows } = await q.query<{
      id: string;
      user_id: string;
      tenant_id: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>('select id, user_id, tenant_id, family_id, expires_at, revoked_at from refresh_tokens where token_hash = $1 for update', [
      hashToken(refreshToken),
    ]);
    const row = rows[0];
    if (!row) return { error: 'unknown' as const };
    if (row.revoked_at) {
      await q.query('update refresh_tokens set revoked_at = now() where family_id = $1 and revoked_at is null', [row.family_id]);
      return { error: 'reused' as const, row };
    }
    if (new Date(row.expires_at) < new Date()) return { error: 'expired' as const };

    const member = await q.query('select 1 from memberships where tenant_id = $1 and user_id = $2', [row.tenant_id, row.user_id]);
    if (!member.rows[0]) return { error: 'unknown' as const };

    await q.query('update refresh_tokens set revoked_at = now() where id = $1', [row.id]);
    const session = await createSession(q, config, row.user_id, row.tenant_id, row.family_id);
    return { session, userId: row.user_id, tenantId: row.tenant_id };
  });

  if ('error' in result) {
    if (result.error === 'reused' && result.row) {
      logger.warn({ userId: result.row.user_id }, 'refresh token reuse detected; session family revoked');
      await audit(db, {
        tenantId: result.row.tenant_id,
        actorId: result.row.user_id,
        action: 'auth.refresh_token_reused',
        entityType: 'user',
        entityId: result.row.user_id,
      });
    }
    throw unauthorized();
  }
  return result;
}

export async function revokeSession(db: Db, refreshToken: string): Promise<void> {
  await db.query(
    `update refresh_tokens set revoked_at = now()
     where family_id = (select family_id from refresh_tokens where token_hash = $1) and revoked_at is null`,
    [hashToken(refreshToken)],
  );
}

export async function getSessionUser(q: Queryable, userId: string, tenantId: string): Promise<SessionUser> {
  const { rows } = await q.query<{ id: string; name: string; email: string; tenant_id: string; tenant_name: string; role: Role }>(
    `select u.id, u.name, u.email, t.id as tenant_id, t.name as tenant_name, m.role
     from users u
     join memberships m on m.user_id = u.id and m.tenant_id = $2
     join tenants t on t.id = m.tenant_id
     where u.id = $1`,
    [userId, tenantId],
  );
  const r = rows[0];
  if (!r) throw notFound('Account not found');
  return { id: r.id, name: r.name, email: r.email, tenantId: r.tenant_id, tenantName: r.tenant_name, role: r.role };
}

/** The workspace a user lands in at login: the first one they joined. */
export async function defaultTenantId(q: Queryable, userId: string): Promise<string | null> {
  const { rows } = await q.query<{ tenant_id: string }>(
    'select tenant_id from memberships where user_id = $1 order by created_at limit 1',
    [userId],
  );
  return rows[0]?.tenant_id ?? null;
}
