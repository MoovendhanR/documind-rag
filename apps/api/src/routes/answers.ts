import { ANSWER_STATUSES, can, reviewSchema, type AnswerDto } from '@documind/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { AppDeps } from '../app';
import { authOf, requirePermission } from '../auth/middleware';
import { withTenant } from '../db';
import { auditIn } from '../lib/audit';
import { conflict } from '../lib/errors';

type Row = {
  id: string;
  question: string;
  answer: string;
  citations: AnswerDto['citations'] | string;
  confidence: number;
  status: AnswerDto['status'];
  asked_by: string;
  reviewed_by: string | null;
  review_note: string | null;
  created_at: Date;
};

const toDto = (r: Row): AnswerDto => ({
  id: r.id,
  question: r.question,
  answer: r.answer,
  citations: typeof r.citations === 'string' ? JSON.parse(r.citations) : r.citations,
  confidence: Number(r.confidence),
  status: r.status,
  askedBy: r.asked_by,
  reviewedBy: r.reviewed_by,
  reviewNote: r.review_note,
  createdAt: new Date(r.created_at).toISOString(),
});

const SELECT = `select a.id, a.question, a.answer, a.citations, a.confidence, a.status, a.review_note, a.created_at,
                       coalesce(u.name, 'Deleted user') as asked_by, r.name as reviewed_by
                from answers a
                left join users u on u.id = a.asked_by
                left join users r on r.id = a.reviewed_by`;

const listQuery = z.object({ status: z.enum(ANSWER_STATUSES).optional() });

export function answerRoutes({ db }: AppDeps): Router {
  const router = Router();

  // Reviewers see every answer in the workspace; everyone else sees only their own history.
  router.get('/', requirePermission('chat:ask'), async (req, res) => {
    const { tenantId, userId, role } = authOf(req);
    const { status } = listQuery.parse(req.query);
    const reviewer = can(role, 'answers:review');
    const rows = await withTenant(db, tenantId, async (q) =>
      (
        await q.query<Row>(
          `${SELECT}
           where a.tenant_id = $1
             and ($2::text is null or a.status = $2)
             and ($3::boolean or a.asked_by = $4)
           order by a.created_at desc limit 100`,
          [tenantId, status ?? null, reviewer, userId],
        )
      ).rows,
    );
    res.json(rows.map(toDto));
  });

  for (const decision of ['approve', 'reject'] as const) {
    router.post(`/:id/${decision}`, requirePermission('answers:review'), async (req, res) => {
      const { tenantId, userId } = authOf(req);
      const id = String(req.params.id);
      const { note } = reviewSchema.parse(req.body ?? {});
      const status = decision === 'approve' ? 'approved' : 'rejected';
      const row = await withTenant(db, tenantId, async (q) => {
        // Only pending answers can be decided, and only once.
        const { rows } = await q.query<{ id: string }>(
          `update answers set status = $3, reviewed_by = $4, review_note = $5, reviewed_at = now()
           where id = $1 and tenant_id = $2 and status = 'pending_review' returning id`,
          [id, tenantId, status, userId, note ?? null],
        );
        if (!rows[0]) return null;
        await auditIn(q, { tenantId, actorId: userId, action: `answer.${status}`, entityType: 'answer', entityId: id, metadata: { note } });
        return (await q.query<Row>(`${SELECT} where a.id = $1`, [id])).rows[0]!;
      });
      if (!row) throw conflict('This answer is not waiting for review');
      res.json(toDto(row));
    });
  }

  return router;
}
