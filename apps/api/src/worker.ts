import 'dotenv/config';
import { Worker } from 'bullmq';
import { loadConfig } from './config';
import { openDb } from './db';
import { migrate } from './db/migrate';
import { ingestDocument, type IngestJob } from './ingest/ingest';
import { INGEST_QUEUE, redisConnection } from './ingest/queue';
import { logger } from './lib/logger';
import { createLlmProvider } from './llm';

// Separate process that indexes uploads from the Redis queue, so heavy PDF parsing and
// embedding calls never slow down the API. Scale it independently of the API.
const config = loadConfig();
if (!config.redisUrl) {
  logger.error('REDIS_URL is not set. Without Redis, the API processes uploads itself and no worker is needed.');
  process.exit(1);
}
if (!config.databaseUrl) {
  logger.error('DATABASE_URL is required: the worker and API must share one Postgres database.');
  process.exit(1);
}

const db = await openDb(config);
await migrate(db);
const llm = createLlmProvider(config.llm);
const connection = redisConnection(config.redisUrl);

const worker = new Worker<IngestJob>(
  INGEST_QUEUE,
  async (job) => {
    const chunks = await ingestDocument({ db, llm, redactPii: config.redactDocumentPii }, job.data);
    return { chunks };
  },
  { connection, concurrency: 2 },
);

worker.on('completed', (job, result) => logger.info({ jobId: job.id, ...result }, 'job completed'));
worker.on('failed', (job, err) => logger.warn({ jobId: job?.id, attempt: job?.attemptsMade, err: err.message }, 'job failed'));
logger.info({ llm: llm.name }, 'ingestion worker started');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await worker.close(); // lets the current job finish
    connection.disconnect();
    await db.close();
    process.exit(0);
  });
}
