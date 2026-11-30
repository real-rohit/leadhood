import { sql } from 'drizzle-orm';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID_RE.test(v);

type Db = { transaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T> };

/**
 * Every read and write of `sales` / `sale_form_mappings` runs here: a transaction that first sets
 * `app.current_org_id` (row-level security of migration 0464). Queries also filter by organization_id,
 * so isolation holds twice. Do not call it inside another sales transaction.
 */
export async function withOrg<T>(
  db: Db,
  organizationId: string,
  fn: (tx: any) => Promise<T>,
): Promise<T> {
  if (!isUuid(organizationId)) throw new Error('organizationId must be a uuid');
  return db.transaction(async (tx: any) => {
    await tx.execute(
      sql`select set_config('app.current_org_id', ${organizationId}, true)`,
    );
    return fn(tx);
  });
}

/** Rows of a raw `execute` result (postgres-js returns the array, node-postgres `{ rows }`). */
export function rowsOf<T = Record<string, unknown>>(result: unknown): T[] {
  return (result as { rows?: T[] })?.rows ?? (result as T[]) ?? [];
}
