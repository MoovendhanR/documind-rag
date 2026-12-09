import { can, type Permission, type Role } from '@documind/shared';
import type { NextFunction, Request, Response } from 'express';
import type { Config } from '../config';
import type { Db } from '../db';
import { forbidden, unauthorized } from '../lib/errors';
import { verifyAccessToken } from './tokens';

export interface AuthContext {
  userId: string;
  tenantId: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
    requestId: string;
  }
}

export function authenticate(db: Db, config: Config) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthorized();

    let claims;
    try {
      claims = verifyAccessToken(config.jwtSecret, header.slice(7));
    } catch {
      throw unauthorized('Your session has expired');
    }

    const { rows } = await db.query<{ role: Role }>('select role from memberships where tenant_id = $1 and user_id = $2', [
      claims.tenantId,
      claims.userId,
    ]);
    if (!rows[0]) throw unauthorized('You no longer have access to this workspace');

    req.auth = { ...claims, role: rows[0].role };
    next();
  };
}

export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) throw unauthorized();
    if (!can(req.auth.role, permission)) throw forbidden();
    next();
  };
}

/** For handlers that run after authenticate(): the auth context is guaranteed to be set. */
export function authOf(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
