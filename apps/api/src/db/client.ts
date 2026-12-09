import pg from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs a script of several statements with no parameters (used for migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Runs fn inside one transaction; rolls back if it throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Production: a real PostgreSQL server (Neon, Supabase, RDS, Docker) with the pgvector extension. */
export function createPgDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10 });
  const run = async <T>(c: pg.Pool | pg.PoolClient, text: string, params?: unknown[]) =>
    (await c.query(text, params as unknown[])) as unknown as { rows: T[] };
  return {
    query: (text, params) => run(pool, text, params),
    exec: async (sql) => {
      await pool.query(sql);
    },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const result = await fn({
          query: (text, params) => run(client, text, params),
          exec: async (sql) => {
            await client.query(sql);
          },
        });
        await client.query('commit');
        return result;
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/**
 * Local dev and tests: PGlite runs real Postgres (with pgvector) in WebAssembly, in-process.
 * Pass no dataDir for an in-memory database.
 */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { vector } = await import('@electric-sql/pglite/vector');
  if (dataDir) (await import('node:fs')).mkdirSync(dataDir, { recursive: true });
  const db = await PGlite.create({ dataDir, extensions: { vector } });
  const wrap = (q: {
    query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }>;
    exec: (sql: string) => Promise<unknown>;
  }): Queryable => ({
    query: async <T>(text: string, params?: unknown[]) => (await q.query(text, params)) as { rows: T[] },
    exec: async (sql) => {
      await q.exec(sql);
    },
  });
  return {
    ...wrap(db),
    tx: (fn) => db.transaction((tx) => fn(wrap(tx))),
    close: () => db.close(),
  };
}

/**
 * Runs fn as the restricted `documind_app` role with the tenant set for this transaction only.
 * Row-Level Security policies then hide every other tenant's rows, as a second line of defence
 * behind the explicit tenant_id filters in each query.
 */
export function withTenant<T>(db: Db, tenantId: string, fn: (q: Queryable) => Promise<T>): Promise<T> {
  return db.tx(async (q) => {
    await q.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await q.query('set local role documind_app');
    return fn(q);
  });
}

/** pgvector literal for a query parameter, e.g. '[0.1,0.2]' (cast with ::vector in SQL). */
export function toVector(values: number[]): string {
  return `[${values.join(',')}]`;
}
