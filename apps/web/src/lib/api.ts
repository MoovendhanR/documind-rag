import type { SessionUser } from '@documind/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface AuthResponse {
  accessToken: string;
  user: SessionUser;
}

// The access token lives only in memory (not localStorage), so injected scripts can't steal it from
// storage. On page load it's recovered with the httpOnly refresh cookie.
let accessToken: string | null = null;
let onSessionChange: (user: SessionUser | null) => void = () => {};

export function setSession(auth: AuthResponse | null) {
  accessToken = auth?.accessToken ?? null;
  onSessionChange(auth?.user ?? null);
}

export function onSession(listener: (user: SessionUser | null) => void) {
  onSessionChange = listener;
}

export function authHeader(): Record<string, string> {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

// Several requests can fail with 401 at once; they all wait for a single refresh call.
let refreshing: Promise<boolean> | null = null;

export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch('/auth/refresh', { method: 'POST' })
    .then(async (res) => {
      if (!res.ok) {
        setSession(null);
        return false;
      }
      setSession((await res.json()) as AuthResponse);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(authHeader())) headers.set(k, v);
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json');

  const res = await fetch(path, { ...init, headers });
  if (res.status === 401 && retry && path.startsWith('/api/') && (await refreshSession())) {
    return request<T>(path, init, false);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
    throw new ApiError(res.status, body?.error?.message ?? res.statusText, body?.error?.code);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: (path: string) => request<void>(path, { method: 'DELETE' }),
};
