import crypto from 'node:crypto';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { ZodError } from 'zod';
import { authenticate } from './auth/middleware';
import { authRoutes } from './auth/routes';
import type { Config } from './config';
import type { Db } from './db';
import type { IngestQueue } from './ingest/queue';
import { HttpError } from './lib/errors';
import { logger } from './lib/logger';
import { httpDuration, httpRequests, registry } from './lib/metrics';
import type { LlmProvider } from './llm';
import { answerRoutes } from './routes/answers';
import { auditRoutes } from './routes/audit';
import { chatRoutes } from './routes/chat';
import { documentRoutes } from './routes/documents';
import { memberRoutes } from './routes/members';

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export interface AppDeps {
  config: Config;
  db: Db;
  llm: LlmProvider;
  queue: IngestQueue;
  /** Present only when GOOGLE_CLIENT_ID is configured. */
  verifyGoogleToken?: (credential: string) => Promise<GoogleProfile>;
}

export function createApp(deps: AppDeps) {
  const { config, db } = deps;
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Google Identity Services loads its button script and iframe from accounts.google.com.
          'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
          'frame-src': ["'self'", 'https://accounts.google.com/gsi/'],
          'connect-src': ["'self'", 'https://accounts.google.com/gsi/'],
          'style-src': ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
        },
      },
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Request id + one structured log line and metrics per request.
  app.use((req: Request, res: Response, next: NextFunction) => {
    req.requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
    res.setHeader('x-request-id', req.requestId);
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : 'unmatched';
      httpRequests.inc({ method: req.method, route, status: String(res.statusCode) });
      end({ method: req.method, route });
      logger.info(
        { requestId: req.requestId, method: req.method, route, status: res.statusCode, tenantId: req.auth?.tenantId },
        'request',
      );
    });
    next();
  });

  const limiter = (windowMs: number, limit: number) =>
    rateLimit({ windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, skip: () => config.nodeEnv === 'test' });

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  // Scraped by Prometheus. In production, expose it only on the internal network.
  app.get('/metrics', async (_req, res) => {
    res.type(registry.contentType).send(await registry.metrics());
  });

  app.use('/auth', limiter(15 * 60_000, 50), authRoutes(deps));

  const api = express.Router();
  api.use(authenticate(db, config));
  api.use('/documents', documentRoutes(deps));
  api.use('/chat', limiter(60_000, 20), chatRoutes(deps));
  api.use('/answers', answerRoutes(deps));
  api.use('/members', memberRoutes(deps));
  api.use('/audit', auditRoutes(deps));
  app.use('/api', api);

  if (config.webDistDir) {
    const dir = path.resolve(config.webDistDir);
    app.use('/assets', express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(dir, { index: false }));
    // Client-side routes (/documents, /review, ...) all load the single-page app.
    app.get(/^\/(?!api\/|auth\/|assets\/).*/, (_req, res) => {
      res.sendFile(path.join(dir, 'index.html'));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Not found' } });
  });

  // One error format for the whole API: { error: { code, message, details? } }.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: { code: 'validation_failed', message: 'Some fields are invalid', details: err.flatten() } });
      return;
    }
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({ error: { code: err.code.toLowerCase(), message: tooBig ? 'File is too large' : err.message } });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    logger.error({ err, requestId: req.requestId }, 'unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong' } });
  });

  return app;
}
