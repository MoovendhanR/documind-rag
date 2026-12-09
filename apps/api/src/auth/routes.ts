import { googleLoginSchema, loginSchema, registerSchema } from '@documind/shared';
import bcrypt from 'bcryptjs';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { audit } from '../lib/audit';
import { conflict, notFound, unauthorized } from '../lib/errors';
import { authenticate, authOf } from './middleware';
import { createSession, defaultTenantId, getSessionUser, revokeSession, rotateSession, type Session } from './session';

export const REFRESH_COOKIE = 'documind_rt';

// Compared against when the email doesn't exist, so failed logins take the same time either way.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export function authRoutes(deps: AppDeps): Router {
  const { db, config } = deps;
  const router = Router();

  // The refresh token lives in an httpOnly cookie scoped to /auth: JavaScript can't read it,
  // and the browser never sends it to the rest of the API.
  const setRefreshCookie = (res: Response, session: Session) =>
    res.cookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure: config.isProd,
      sameSite: 'strict',
      path: '/auth',
      expires: session.refreshExpiresAt,
    });

  const respond = async (res: Response, session: Session, userId: string, tenantId: string, status = 200) => {
    setRefreshCookie(res, session);
    res.status(status).json({ accessToken: session.accessToken, user: await getSessionUser(db, userId, tenantId) });
  };

  router.post('/register', async (req, res) => {
    const input = registerSchema.parse(req.body);
    const passwordHash = await bcrypt.hash(input.password, 10);
    const created = await db.tx(async (q) => {
      const exists = await q.query('select 1 from users where email = $1', [input.email]);
      if (exists.rows[0]) throw conflict('An account with this email already exists');
      const user = await q.query<{ id: string }>(
        'insert into users (email, name, password_hash) values ($1, $2, $3) returning id',
        [input.email, input.name, passwordHash],
      );
      const tenant = await q.query<{ id: string }>('insert into tenants (name) values ($1) returning id', [input.workspaceName]);
      const userId = user.rows[0]!.id;
      const tenantId = tenant.rows[0]!.id;
      await q.query(`insert into memberships (tenant_id, user_id, role) values ($1, $2, 'owner')`, [tenantId, userId]);
      return { userId, tenantId, session: await createSession(q, config, userId, tenantId) };
    });
    await audit(db, { tenantId: created.tenantId, actorId: created.userId, action: 'auth.registered', entityType: 'user', entityId: created.userId });
    await respond(res, created.session, created.userId, created.tenantId, 201);
  });

  router.post('/login', async (req, res) => {
    const input = loginSchema.parse(req.body);
    const { rows } = await db.query<{ id: string; password_hash: string | null }>(
      'select id, password_hash from users where email = $1',
      [input.email],
    );
    const user = rows[0];
    const ok = await bcrypt.compare(input.password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !user.password_hash || !ok) throw unauthorized('Incorrect email or password');

    const tenantId = await defaultTenantId(db, user.id);
    if (!tenantId) throw unauthorized('Your account is not part of any workspace');
    const session = await createSession(db, config, user.id, tenantId);
    await audit(db, { tenantId, actorId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id });
    await respond(res, session, user.id, tenantId);
  });

  // "Sign in with Google": the browser gets an OIDC ID token from Google; we verify its signature and
  // audience, then find, link or create the account.
  router.post('/google', async (req, res) => {
    if (!deps.verifyGoogleToken) throw notFound('Google sign-in is not configured');
    const input = googleLoginSchema.parse(req.body);
    const profile = await deps.verifyGoogleToken(input.credential).catch(() => {
      throw unauthorized('Google sign-in failed');
    });

    const result = await db.tx(async (q) => {
      let userId = (await q.query<{ id: string }>('select id from users where google_sub = $1', [profile.sub])).rows[0]?.id;
      if (!userId && profile.emailVerified) {
        // Link to an existing password account only when Google has verified the email.
        userId = (
          await q.query<{ id: string }>('update users set google_sub = $2 where email = $1 and google_sub is null returning id', [
            profile.email,
            profile.sub,
          ])
        ).rows[0]?.id;
      }
      let tenantId = userId ? await defaultTenantId(q, userId) : null;
      if (!userId) {
        userId = (
          await q.query<{ id: string }>('insert into users (email, name, google_sub) values ($1, $2, $3) returning id', [
            profile.email,
            profile.name,
            profile.sub,
          ])
        ).rows[0]!.id;
      }
      if (!tenantId) {
        const name = input.workspaceName ?? `${profile.name}'s workspace`;
        tenantId = (await q.query<{ id: string }>('insert into tenants (name) values ($1) returning id', [name])).rows[0]!.id;
        await q.query(`insert into memberships (tenant_id, user_id, role) values ($1, $2, 'owner')`, [tenantId, userId]);
      }
      return { userId, tenantId, session: await createSession(q, config, userId, tenantId) };
    });
    await audit(db, { tenantId: result.tenantId, actorId: result.userId, action: 'auth.login_google', entityType: 'user', entityId: result.userId });
    await respond(res, result.session, result.userId, result.tenantId);
  });

  router.post('/refresh', async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!token) throw unauthorized();
    const { session, userId, tenantId } = await rotateSession(db, config, token);
    await respond(res, session, userId, tenantId);
  });

  router.post('/logout', async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (token) await revokeSession(db, token);
    res.clearCookie(REFRESH_COOKIE, { path: '/auth' });
    res.status(204).end();
  });

  router.get('/me', authenticate(db, config), async (req, res) => {
    const { userId, tenantId } = authOf(req);
    const { rows } = await db.query<{ id: string; name: string; role: string }>(
      `select t.id, t.name, m.role from memberships m join tenants t on t.id = m.tenant_id
       where m.user_id = $1 order by m.created_at`,
      [userId],
    );
    res.json({ user: await getSessionUser(db, userId, tenantId), workspaces: rows });
  });

  // Members can belong to several workspaces; switching issues a session scoped to the chosen one.
  router.post('/switch', authenticate(db, config), async (req, res) => {
    const { userId } = authOf(req);
    const { tenantId } = z.object({ tenantId: z.string().uuid() }).parse(req.body);
    const member = await db.query('select 1 from memberships where tenant_id = $1 and user_id = $2', [tenantId, userId]);
    if (!member.rows[0]) throw notFound('Workspace not found');
    const old = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (old) await revokeSession(db, old);
    await respond(res, await createSession(db, config, userId, tenantId), userId, tenantId);
  });

  return router;
}
