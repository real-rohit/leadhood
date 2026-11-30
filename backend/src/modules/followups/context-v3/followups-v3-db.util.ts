import { sql } from 'drizzle-orm';
import { followupV3Events } from '../../../core/database/schema/followups_v3.js';

/**
 * Every read and write of the P14 tables runs inside `withOrg`: a transaction with app.current_org_id set,
 * so the row-level security policies of migration 0467 show only this org's rows (a second wall behind the
 * org filter each query also carries).
 */
export async function withOrg<T = any>(
  db: any,
  organizationId: string,
  fn: (tx: any) => Promise<T> | T,
): Promise<T> {
  return db.transaction(async (tx: any) => {
    await tx.execute(
      sql`select set_config('app.current_org_id', ${organizationId}, true)`,
    );
    return fn(tx);
  });
}

/** Record one P14 action; false when the same dedupe key was already recorded (do it once). */
export async function recordOnce(
  db: any,
  e: {
    organizationId: string;
    kind: string;
    dedupeKey: string;
    leadId?: string | null;
    conversationId?: string | null;
    payload?: Record<string, unknown>;
    costUsd?: number;
  },
): Promise<boolean> {
  return withOrg(db, e.organizationId, async (tx) => {
    const rows = await tx
      .insert(followupV3Events)
      .values({
        organizationId: e.organizationId,
        kind: e.kind,
        dedupeKey: e.dedupeKey.slice(0, 300),
        leadId: e.leadId ?? null,
        conversationId: e.conversationId ?? null,
        payload: e.payload ?? {},
        costUsd: String(e.costUsd ?? 0),
      })
      .onConflictDoNothing()
      .returning({ id: followupV3Events.id });
    return rows.length > 0;
  });
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** USD of one Claude call from its usage (per million tokens; cache reads at a tenth). */
export function claudeCostUsd(
  model: string,
  usage:
    | { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number }
    | null
    | undefined,
): number {
  const m = String(model || '').toLowerCase();
  const [inp, out] = m.includes('haiku')
    ? [1, 5]
    : m.includes('opus')
      ? [5, 25]
      : [3, 15];
  const u = usage || {};
  return (
    ((u.inputTokens || 0) * inp +
      (u.outputTokens || 0) * out +
      (u.cacheReadTokens || 0) * inp * 0.1) /
    1_000_000
  );
}
