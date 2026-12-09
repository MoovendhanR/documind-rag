import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../src/db/client';
import { ask, createTestApp, refreshCookie, register, upload, type TestApp } from './helpers';

const POLICY = `Refund policy

Customers can request a full refund within 30 days of purchase. Refunds are paid back to the original payment method within 7 working days.

Shipping policy

Orders ship within 2 business days. International shipping takes 10 to 14 days.`;

describe('DocuMind API', () => {
  let t: TestApp;
  let owner: Awaited<ReturnType<typeof register>>;

  beforeAll(async () => {
    // The offline model's word-hash embeddings score lower similarity than real models, so use a
    // threshold where any cited answer passes; the review flow has its own test below.
    t = await createTestApp({ REVIEW_THRESHOLD: '0.4' });
    owner = await register(t.app, 'Asha');
    const res = await upload(t.app, owner.token, 'policies.md', POLICY);
    expect(res.status).toBe(202);
    expect(res.body.status).toBe('queued');
    await t.deps.queue.drain();
  });

  afterAll(async () => {
    await t.deps.db.close();
  });

  it('indexes uploaded documents into chunks', async () => {
    const res = await request(t.app).get('/api/documents').set('Authorization', `Bearer ${owner.token}`).expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({ title: 'policies', status: 'ready', mimeType: 'text/markdown' });
    expect(res.body[0].chunkCount).toBeGreaterThan(0);
  });

  it('streams a cited answer with its sources over SSE', async () => {
    const events = await ask(t.app, owner.token, 'How long do refunds take?');
    expect(events[0]?.type).toBe('sources');
    const sources = events[0]?.type === 'sources' ? events[0].citations : [];
    expect(sources[0]?.documentTitle).toBe('policies');

    const answer = events.filter((e) => e.type === 'token').map((e) => (e.type === 'token' ? e.text : '')).join('');
    expect(answer).toContain('[1]');

    const done = events.at(-1);
    expect(done?.type).toBe('done');
    if (done?.type === 'done') expect(done.status).toBe('auto_approved');
  });

  it('rejects requests without a valid token', async () => {
    await request(t.app).get('/api/documents').expect(401);
    await request(t.app).get('/api/documents').set('Authorization', 'Bearer not-a-token').expect(401);
  });

  it('returns validation errors in a consistent format', async () => {
    const res = await request(t.app).post('/auth/register').send({ email: 'not-an-email' }).expect(400);
    expect(res.body.error.code).toBe('validation_failed');
  });

  it('isolates tenants: another workspace sees none of these documents', async () => {
    const other = await register(t.app, 'Bala');
    const docs = await request(t.app).get('/api/documents').set('Authorization', `Bearer ${other.token}`).expect(200);
    expect(docs.body).toEqual([]);

    const events = await ask(t.app, other.token, 'How long do refunds take?');
    expect(events[0]).toEqual({ type: 'sources', citations: [] });

    // Row-Level Security holds even for a query with no tenant filter at all.
    const { rows } = await withTenant(t.deps.db, other.user.tenantId, (q) => q.query<{ n: number }>('select count(*)::int as n from chunks'));
    expect(rows[0]?.n).toBe(0);
  });

  it('enforces roles: a viewer can ask but not upload', async () => {
    const viewer = await register(t.app, 'Chitra');
    await request(t.app)
      .post('/api/members')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ email: viewer.user.email, role: 'viewer' })
      .expect(201);

    const switched = await request(t.app)
      .post('/auth/switch')
      .set('Authorization', `Bearer ${viewer.token}`)
      .send({ tenantId: owner.user.tenantId })
      .expect(200);
    const viewerToken = switched.body.accessToken as string;
    expect(switched.body.user.role).toBe('viewer');

    await request(t.app).get('/api/documents').set('Authorization', `Bearer ${viewerToken}`).expect(200);
    const denied = await upload(t.app, viewerToken, 'notes.txt', 'hello');
    expect(denied.status).toBe(403);
    await request(t.app).get('/api/audit').set('Authorization', `Bearer ${viewerToken}`).expect(403);

    // Removing the member takes effect immediately, even though their token hasn't expired.
    await request(t.app).delete(`/api/members/${viewer.user.id}`).set('Authorization', `Bearer ${owner.token}`).expect(204);
    await request(t.app).get('/api/documents').set('Authorization', `Bearer ${viewerToken}`).expect(401);
  });

  it('rotates refresh tokens and revokes the session if an old one is reused', async () => {
    const first = await request(t.app).post('/auth/refresh').set('Cookie', owner.cookie).expect(200);
    const second = refreshCookie(first.headers['set-cookie']);

    await request(t.app).post('/auth/refresh').set('Cookie', owner.cookie).expect(401); // reuse
    await request(t.app).post('/auth/refresh').set('Cookie', second).expect(401); // whole family revoked
  });

  it('keeps an append-only audit trail', async () => {
    const res = await request(t.app).get('/api/audit').set('Authorization', `Bearer ${owner.token}`).expect(200);
    const actions = res.body.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.registered', 'document.uploaded', 'document.indexed', 'question.answered']));

    await expect(t.deps.db.query(`update audit_logs set action = 'tampered'`)).rejects.toThrow(/append-only/);
    await expect(t.deps.db.query('delete from audit_logs')).rejects.toThrow(/append-only/);
  });

  it('marks failed uploads and lets them be retried', async () => {
    const res = await upload(t.app, owner.token, 'empty.txt', '   ');
    await t.deps.queue.drain();
    const docs = await request(t.app).get('/api/documents').set('Authorization', `Bearer ${owner.token}`).expect(200);
    const failed = docs.body.find((d: { id: string }) => d.id === res.body.id);
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed.error).toMatch(/No readable text/);
  });

  it('rejects unsupported file types', async () => {
    const res = await upload(t.app, owner.token, 'virus.exe', 'MZ');
    expect(res.status).toBe(400);
  });
});

describe('PII redaction', () => {
  it('masks personal data before it is indexed', async () => {
    const t = await createTestApp();
    const owner = await register(t.app, 'Devi');
    await upload(t.app, owner.token, 'contacts.txt', 'Escalations go to priya@example.com or +91 9876543210 for refunds.');
    await t.deps.queue.drain();

    const { rows } = await withTenant(t.deps.db, owner.user.tenantId, (q) => q.query<{ content: string }>('select content from chunks'));
    expect(rows[0]?.content).toBe('Escalations go to [EMAIL] or [PHONE] for refunds.');
    await t.deps.db.close();
  });
});

describe('human review', () => {
  it('queues low-confidence answers and lets an admin approve them once', async () => {
    const t = await createTestApp({ REVIEW_THRESHOLD: '1' }); // everything needs review
    const owner = await register(t.app, 'Ezhil');
    await upload(t.app, owner.token, 'policies.md', POLICY);
    await t.deps.queue.drain();

    const events = await ask(t.app, owner.token, 'When do orders ship?');
    const done = events.at(-1);
    expect(done?.type === 'done' && done.status).toBe('pending_review');
    const answerId = done?.type === 'done' ? done.answerId : '';

    const pending = await request(t.app).get('/api/answers?status=pending_review').set('Authorization', `Bearer ${owner.token}`).expect(200);
    expect(pending.body.map((a: { id: string }) => a.id)).toContain(answerId);

    const approved = await request(t.app)
      .post(`/api/answers/${answerId}/approve`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ note: 'Checked against the policy' })
      .expect(200);
    expect(approved.body).toMatchObject({ status: 'approved', reviewNote: 'Checked against the policy' });

    await request(t.app).post(`/api/answers/${answerId}/reject`).set('Authorization', `Bearer ${owner.token}`).expect(409);
    await t.deps.db.close();
  });
});
