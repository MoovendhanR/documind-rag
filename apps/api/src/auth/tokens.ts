import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const ISSUER = 'documind';

export interface AccessClaims {
  userId: string;
  tenantId: string;
}

/** Short-lived JWT. The role is NOT in the token: it's read from the database on every request,
 *  so removing a member or changing a role takes effect immediately. */
export function signAccessToken(secret: string, ttlSeconds: number, { userId, tenantId }: AccessClaims): string {
  return jwt.sign({ tid: tenantId }, secret, {
    subject: userId,
    issuer: ISSUER,
    algorithm: 'HS256',
    expiresIn: ttlSeconds,
  });
}

export function verifyAccessToken(secret: string, token: string): AccessClaims {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'], issuer: ISSUER }) as jwt.JwtPayload;
  if (!payload.sub || typeof payload.tid !== 'string') throw new Error('malformed token');
  return { userId: payload.sub, tenantId: payload.tid };
}

/** Opaque random refresh token; only its SHA-256 hash is stored. */
export function newRefreshToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}
