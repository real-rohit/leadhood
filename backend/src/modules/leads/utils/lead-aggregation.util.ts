import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../../core/database/database.service.js';

export type LeadAggregationDb = Pick<
  DatabaseService['db'],
  'select' | 'execute'
>;

export function isSharedMemoryExhaustion(error: unknown): boolean {
  let current: any = error;
  for (let depth = 0; current && depth < 5; depth++, current = current.cause) {
    if (current.code === '53100') return true;
  }
  return false;
}

/** Docker PostgreSQL may have only 64 MB of /dev/shm. Retry that specific
 * failure without parallel query workers, scoped to a read-only transaction.
 * This never changes database-wide settings or saved customer data.
 */
export async function readLeadAggregation<T>(
  db: DatabaseService['db'],
  read: (queryDb: LeadAggregationDb) => Promise<T>,
): Promise<T> {
  try {
    return await read(db);
  } catch (error) {
    if (!isSharedMemoryExhaustion(error)) throw error;
    return db.transaction(
      async (tx) => {
        await tx.execute(sql`SET LOCAL max_parallel_workers_per_gather = 0`);
        return read(tx);
      },
      { accessMode: 'read only' },
    );
  }
}

/** Bound large insight requests instead of submitting 16–64 scans at once. */
export async function mapLeadAggregations<T, R>(
  rows: T[],
  read: (row: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(rows.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(2, rows.length) }, async () => {
      while (next < rows.length) {
        const index = next++;
        results[index] = await read(rows[index]);
      }
    }),
  );
  return results;
}
