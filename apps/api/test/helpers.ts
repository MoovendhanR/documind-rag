import type { ChatEvent } from '@documind/shared';
import request from 'supertest';
import { createApp, type AppDeps } from '../src/app';
import { loadConfig } from '../src/config';
import { createPgliteDb } from '../src/db/client';
import { migrate } from '../src/db/migrate';
import { createInlineQueue } from '../src/ingest/queue';
import { createFakeProvider } from '../src/llm/fake';

/** A full app on an in-memory Postgres + pgvector, the offline model and the in-process queue. */
export async function createTestApp(env: Record<string, string> = {}) {
  const config = loadConfig({ NODE_ENV: 'test', ...env });
  const db = await createPgliteDb();
  await migrate(db);
  const llm = createFakeProvider();
  const queue = createInlineQueue({ db, llm, redactPii: config.redactDocumentPii });
  const deps: AppDeps = { config, db, llm, queue };
  return { app: createApp(deps), deps };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

let counter = 0;

export async function register(app: TestApp['app'], name = 'Asha') {
  counter += 1;
  const res = await request(app)
    .post('/auth/register')
    .send({ name, email: `${name.toLowerCase()}${counter}@example.com`, password: 'correct horse battery', workspaceName: `${name} Co` })
    .expect(201);
  return {
    token: res.body.accessToken as string,
    user: res.body.user as { id: string; email: string; tenantId: string; role: string },
    cookie: refreshCookie(res.headers['set-cookie']),
  };
}

export function refreshCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const cookie = list.find((c) => c.startsWith('documind_rt='));
  if (!cookie) throw new Error('no refresh cookie set');
  return cookie.split(';')[0]!;
}

export async function upload(app: TestApp['app'], token: string, filename: string, text: string) {
  return request(app).post('/api/documents').set('Authorization', `Bearer ${token}`).attach('file', Buffer.from(text), filename);
}

/** Parses an SSE response body into its events. */
export function parseSse(body: string): ChatEvent[] {
  return body
    .split('\n\n')
    .map((block) => block.split('\n').find((line) => line.startsWith('data: ')))
    .filter((line): line is string => Boolean(line))
    .map((line) => JSON.parse(line.slice(6)) as ChatEvent);
}

export async function ask(app: TestApp['app'], token: string, question: string) {
  const res = await request(app).post('/api/chat').set('Authorization', `Bearer ${token}`).send({ question }).expect(200);
  return parseSse(res.text);
}
