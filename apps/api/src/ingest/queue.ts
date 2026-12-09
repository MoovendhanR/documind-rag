import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { logger } from '../lib/logger';
import { ingestDocument, type IngestDeps, type IngestJob } from './ingest';

export const INGEST_QUEUE = 'ingest';

/** BullMQ needs maxRetriesPerRequest: null so blocking commands wait instead of erroring. */
export function redisConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

export interface IngestQueue {
  enqueue(job: IngestJob): Promise<void>;
  /** Waits for in-process jobs to finish (inline mode only; used by tests and graceful shutdown). */
  drain(): Promise<void>;
  close(): Promise<void>;
}

/** Production: jobs go to Redis and a separate worker process (src/worker.ts) handles them. */
export function createBullQueue(redisUrl: string): IngestQueue {
  const connection = redisConnection(redisUrl);
  const queue = new Queue<IngestJob>(INGEST_QUEUE, { connection });
  return {
    async enqueue(job) {
      await queue.add('ingest', job, {
        jobId: job.documentId, // re-uploading the same document never creates duplicate jobs
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      });
    },
    drain: async () => {},
    async close() {
      await queue.close();
      connection.disconnect();
    },
  };
}

/** No Redis configured: process jobs in the API process, one at a time, in the background. */
export function createInlineQueue(deps: IngestDeps): IngestQueue {
  let tail: Promise<void> = Promise.resolve();
  return {
    async enqueue(job) {
      tail = tail.then(() =>
        ingestDocument(deps, job).then(
          () => undefined,
          (err) => logger.error({ err, documentId: job.documentId }, 'inline ingestion failed'),
        ),
      );
    },
    drain: () => tail,
    close: () => tail,
  };
}
