import { askSchema, type ChatEvent } from '@documind/shared';
import { Router } from 'express';
import type { AppDeps } from '../app';
import { authOf, requirePermission } from '../auth/middleware';
import { withTenant } from '../db';
import { auditIn } from '../lib/audit';
import { logger } from '../lib/logger';
import { questionsAsked } from '../lib/metrics';
import { redactPii } from '../lib/redact';
import { buildMessages, NOT_FOUND_ANSWER, scoreAnswer, toCitations } from '../rag/prompt';
import { retrieve } from '../rag/retrieve';

export function chatRoutes({ db, llm, config }: AppDeps): Router {
  const router = Router();

  /**
   * Answers a question over Server-Sent Events: first the sources, then the answer token by token,
   * then a final event with the saved answer's id, confidence and review status.
   */
  router.post('/', requirePermission('chat:ask'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const input = askSchema.parse(req.body);
    // PII never leaves for the model provider, and isn't stored in the answer history.
    const question = config.redactDocumentPii ? redactPii(input.question) : input.question;

    // Retrieval happens before the stream opens, so failures here still return a normal JSON error.
    const [queryEmbedding] = await llm.embed([question], 'query');
    const chunks = await withTenant(db, tenantId, (q) =>
      retrieve(q, { tenantId, queryEmbedding: queryEmbedding!, queryText: question, documentIds: input.documentIds }),
    );
    const citations = toCitations(chunks);

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // stop nginx buffering the stream
    });
    const send = (event: ChatEvent) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

    // Stop paying for tokens as soon as the user closes the tab or presses stop.
    const abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });

    try {
      send({ type: 'sources', citations });

      let answer = '';
      if (chunks.length === 0) {
        answer = NOT_FOUND_ANSWER;
        send({ type: 'token', text: answer });
      } else {
        for await (const text of llm.streamChat(buildMessages(question, chunks), abort.signal)) {
          answer += text;
          send({ type: 'token', text });
        }
      }
      if (abort.signal.aborted) return;

      const { confidence, status } = scoreAnswer(answer, chunks, config.reviewThreshold);
      const answerId = await withTenant(db, tenantId, async (q) => {
        const { rows } = await q.query<{ id: string }>(
          `insert into answers (tenant_id, asked_by, question, answer, citations, confidence, status)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [tenantId, userId, question, answer, JSON.stringify(citations), confidence, status],
        );
        const id = rows[0]!.id;
        await auditIn(q, {
          tenantId,
          actorId: userId,
          action: 'question.answered',
          entityType: 'answer',
          entityId: id,
          metadata: { status, confidence, sources: citations.length },
        });
        return id;
      });

      questionsAsked.inc({ status });
      send({ type: 'done', answerId, confidence, status });
    } catch (err) {
      if (abort.signal.aborted) return;
      logger.error({ err, requestId: req.requestId }, 'chat stream failed');
      send({ type: 'error', message: 'Something went wrong while answering. Please try again.' });
    } finally {
      res.end();
    }
  });

  return router;
}
