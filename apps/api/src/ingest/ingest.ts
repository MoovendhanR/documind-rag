import { toVector, withTenant, type Db } from '../db';
import { auditIn } from '../lib/audit';
import { logger } from '../lib/logger';
import { ingestJobs } from '../lib/metrics';
import { redactPii } from '../lib/redact';
import type { LlmProvider } from '../llm';
import { chunkPages } from '../rag/chunker';
import { parseDocument } from './parse';

export interface IngestJob {
  documentId: string;
  tenantId: string;
}

export interface IngestDeps {
  db: Db;
  llm: LlmProvider;
  redactPii: boolean;
}

const EMBED_BATCH = 32;

/**
 * Parse → chunk → embed → store. Safe to retry: old chunks for the document are replaced in the
 * same transaction that marks it ready, so a failed attempt never leaves half-indexed data.
 */
export async function ingestDocument({ db, llm, redactPii: shouldRedact }: IngestDeps, job: IngestJob): Promise<number> {
  const { documentId, tenantId } = job;
  const log = logger.child({ documentId, tenantId });

  const file = await withTenant(db, tenantId, async (q) => {
    await q.query(`update documents set status = 'processing', error = null, updated_at = now()
                   where id = $1 and tenant_id = $2`, [documentId, tenantId]);
    const { rows } = await q.query<{ content: Uint8Array; mime_type: string }>(
      `select f.content, d.mime_type from document_files f
       join documents d on d.id = f.document_id
       where f.document_id = $1 and f.tenant_id = $2`,
      [documentId, tenantId],
    );
    return rows[0];
  });
  if (!file) {
    log.warn('document no longer exists; skipping');
    return 0;
  }

  try {
    const pages = await parseDocument(file.content, file.mime_type);
    const chunks = chunkPages(
      pages.map((p) => ({ ...p, text: shouldRedact ? redactPii(p.text) : p.text })),
    );
    if (chunks.length === 0) throw new Error('No readable text found. Scanned PDFs need OCR first.');

    const embeddings: number[][] = [];
    for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
      embeddings.push(...(await llm.embed(chunks.slice(i, i + EMBED_BATCH).map((c) => c.content), 'document')));
    }

    await withTenant(db, tenantId, async (q) => {
      await q.query('delete from chunks where document_id = $1 and tenant_id = $2', [documentId, tenantId]);
      for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
        const batch = chunks.slice(i, i + EMBED_BATCH);
        const values: string[] = [];
        const params: unknown[] = [];
        batch.forEach((c, j) => {
          const p = params.length;
          values.push(`($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4}, $${p + 5}, $${p + 6}::vector)`);
          params.push(tenantId, documentId, c.ordinal, c.page, c.content, toVector(embeddings[i + j]!));
        });
        await q.query(
          `insert into chunks (tenant_id, document_id, ordinal, page, content, embedding) values ${values.join(', ')}`,
          params,
        );
      }
      await q.query(
        `update documents set status = 'ready', chunk_count = $3, updated_at = now() where id = $1 and tenant_id = $2`,
        [documentId, tenantId, chunks.length],
      );
      await auditIn(q, {
        tenantId,
        actorId: null,
        action: 'document.indexed',
        entityType: 'document',
        entityId: documentId,
        metadata: { chunks: chunks.length, pages: pages.length },
      });
    });

    ingestJobs.inc({ result: 'success' });
    log.info({ chunks: chunks.length }, 'document indexed');
    return chunks.length;
  } catch (err) {
    ingestJobs.inc({ result: 'failure' });
    const message = err instanceof Error ? err.message : String(err);
    await withTenant(db, tenantId, (q) =>
      q.query(`update documents set status = 'failed', error = $3, updated_at = now() where id = $1 and tenant_id = $2`, [
        documentId,
        tenantId,
        message.slice(0, 500),
      ]),
    );
    log.error({ err }, 'document indexing failed');
    throw err;
  }
}
