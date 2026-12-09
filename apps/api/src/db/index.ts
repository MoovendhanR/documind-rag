import path from 'node:path';
import type { Config } from '../config';
import { createPgDb, createPgliteDb, type Db } from './client';

export * from './client';

/** Real Postgres when DATABASE_URL is set, otherwise an embedded PGlite database on disk. */
export async function openDb(config: Config): Promise<Db> {
  if (config.databaseUrl) return createPgDb(config.databaseUrl);
  return createPgliteDb(path.resolve('.data', 'pglite'));
}
