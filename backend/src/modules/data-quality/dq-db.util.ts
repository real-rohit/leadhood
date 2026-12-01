import { ForbiddenException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DQ_ADMIN_ROLES, type DqViewer } from './contracts.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' && UUID_RE.test(v);

type Db = { transaction: <T>(fn: (tx: any) => Promise<T>) => Promise<T> };

/**
 * Every read and write of the dq_* tables runs here: a transaction that first sets
 * `app.current_org_id` (row-level security of migration 0470). Queries also filter by organization_id.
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

export function rowsOf<T = Record<string, unknown>>(result: unknown): T[] {
  return (result as { rows?: T[] })?.rows ?? (result as T[]) ?? [];
}

/** Data health is an owner / admin task (it shows every lead of the org and changes org data). */
export function assertDqAdmin(v: DqViewer): void {
  if (!DQ_ADMIN_ROLES.includes(v.role))
    throw new ForbiddenException(
      'Only the owner or an admin can use data health',
    );
}

/** A uuid[] / text[] literal parameter (drizzle would spread a JS array into a row). */
export function pgArray(values: string[], type: 'uuid' | 'text' = 'text') {
  const lit = `{${values.map((v) => `"${String(v).replace(/(["\\])/g, '\\$1')}"`).join(',')}}`;
  return type === 'uuid' ? sql`${lit}::uuid[]` : sql`${lit}::text[]`;
}
