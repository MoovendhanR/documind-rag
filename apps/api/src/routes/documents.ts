import type { DocumentDto } from '@documind/shared';
import { Router } from 'express';
import multer from 'multer';
import type { AppDeps } from '../app';
import { authOf, requirePermission } from '../auth/middleware';
import { withTenant } from '../db';
import { auditIn } from '../lib/audit';
import { badRequest, notFound } from '../lib/errors';
import { detectMimeType } from '../ingest/parse';

const SELECT = `select d.id, d.title, d.filename, d.mime_type, d.size_bytes, d.status, d.error, d.chunk_count,
                       d.created_at, coalesce(u.name, 'Deleted user') as uploaded_by
                from documents d left join users u on u.id = d.uploaded_by`;

type Row = {
  id: string;
  title: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: DocumentDto['status'];
  error: string | null;
  chunk_count: number;
  created_at: Date;
  uploaded_by: string;
};

const toDto = (r: Row): DocumentDto => ({
  id: r.id,
  title: r.title,
  filename: r.filename,
  mimeType: r.mime_type,
  sizeBytes: r.size_bytes,
  status: r.status,
  error: r.error,
  chunkCount: r.chunk_count,
  uploadedBy: r.uploaded_by,
  createdAt: new Date(r.created_at).toISOString(),
});

export function documentRoutes({ db, config, queue }: AppDeps): Router {
  const router = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

  router.get('/', requirePermission('documents:read'), async (req, res) => {
    const { tenantId } = authOf(req);
    const rows = await withTenant(db, tenantId, async (q) =>
      (await q.query<Row>(`${SELECT} where d.tenant_id = $1 order by d.created_at desc limit 200`, [tenantId])).rows,
    );
    res.json(rows.map(toDto));
  });

  router.post('/', requirePermission('documents:write'), upload.single('file'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const file = req.file;
    if (!file) throw badRequest('Attach a file in the "file" field');
    const mimeType = detectMimeType(file.originalname, file.mimetype);
    if (!mimeType) throw badRequest('Only PDF, TXT and Markdown files are supported');

    const title = (typeof req.body?.title === 'string' && req.body.title.trim()) || file.originalname.replace(/\.[^.]+$/, '');
    const doc = await withTenant(db, tenantId, async (q) => {
      const { rows } = await q.query<{ id: string }>(
        `insert into documents (tenant_id, uploaded_by, title, filename, mime_type, size_bytes)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [tenantId, userId, title.slice(0, 200), file.originalname.slice(0, 255), mimeType, file.size],
      );
      const id = rows[0]!.id;
      await q.query('insert into document_files (document_id, tenant_id, content) values ($1, $2, $3)', [id, tenantId, file.buffer]);
      await auditIn(q, {
        tenantId,
        actorId: userId,
        action: 'document.uploaded',
        entityType: 'document',
        entityId: id,
        metadata: { filename: file.originalname, sizeBytes: file.size },
      });
      return (await q.query<Row>(`${SELECT} where d.id = $1`, [id])).rows[0]!;
    });

    await queue.enqueue({ documentId: doc.id, tenantId });
    res.status(202).json(toDto(doc));
  });

  router.post('/:id/reprocess', requirePermission('documents:write'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const id = String(req.params.id);
    const found = await withTenant(db, tenantId, async (q) => {
      const { rows } = await q.query(
        `update documents set status = 'queued', error = null, updated_at = now()
         where id = $1 and tenant_id = $2 and status in ('failed', 'ready') returning id`,
        [id, tenantId],
      );
      if (rows[0]) await auditIn(q, { tenantId, actorId: userId, action: 'document.reprocessed', entityType: 'document', entityId: id });
      return Boolean(rows[0]);
    });
    if (!found) throw notFound('Document not found or still processing');
    await queue.enqueue({ documentId: id, tenantId });
    res.status(202).json({ id, status: 'queued' });
  });

  router.delete('/:id', requirePermission('documents:delete'), async (req, res) => {
    const { tenantId, userId } = authOf(req);
    const id = String(req.params.id);
    const deleted = await withTenant(db, tenantId, async (q) => {
      const { rows } = await q.query<{ title: string }>('delete from documents where id = $1 and tenant_id = $2 returning title', [id, tenantId]);
      if (rows[0]) {
        await auditIn(q, { tenantId, actorId: userId, action: 'document.deleted', entityType: 'document', entityId: id, metadata: { title: rows[0].title } });
      }
      return Boolean(rows[0]);
    });
    if (!deleted) throw notFound('Document not found');
    res.status(204).end();
  });

  return router;
}
