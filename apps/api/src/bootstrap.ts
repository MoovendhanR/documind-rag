import { OAuth2Client } from 'google-auth-library';
import type { AppDeps, GoogleProfile } from './app';
import type { Config } from './config';
import { migrate, } from './db/migrate';
import { openDb } from './db';
import { createBullQueue, createInlineQueue } from './ingest/queue';
import { logger } from './lib/logger';
import { createLlmProvider } from './llm';

/** Wires real dependencies from config. Tests build AppDeps themselves with in-memory versions. */
export async function bootstrap(config: Config): Promise<AppDeps> {
  const db = await openDb(config);
  const applied = await migrate(db);
  if (applied.length) logger.info({ applied }, 'database migrated');

  const llm = createLlmProvider(config.llm);
  const queue = config.redisUrl
    ? createBullQueue(config.redisUrl)
    : createInlineQueue({ db, llm, redactPii: config.redactDocumentPii });

  let verifyGoogleToken: AppDeps['verifyGoogleToken'];
  if (config.googleClientId) {
    const client = new OAuth2Client(config.googleClientId);
    verifyGoogleToken = async (credential): Promise<GoogleProfile> => {
      const ticket = await client.verifyIdToken({ idToken: credential, audience: config.googleClientId });
      const p = ticket.getPayload();
      if (!p?.sub || !p.email) throw new Error('Google token has no subject or email');
      return { sub: p.sub, email: p.email.toLowerCase(), name: p.name ?? p.email, emailVerified: Boolean(p.email_verified) };
    };
  }

  logger.info(
    { llm: llm.name, database: config.databaseUrl ? 'postgres' : 'pglite', queue: config.redisUrl ? 'bullmq' : 'inline' },
    'dependencies ready',
  );
  return { config, db, llm, queue, verifyGoogleToken };
}
