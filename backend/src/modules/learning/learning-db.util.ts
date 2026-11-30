import { sql } from 'drizzle-orm';
import { auditLogs } from '../../core/database/schema/audit_logs.js';
import { appendLedgerEvent } from '../ledger/ledger-outbox.util.js';
import type { LearningActor } from './contracts.js';

/**
 * Every read and write of the learning tables runs inside `withOrg`: a transaction with
 * `app.current_org_id` set, so the row-level security policies of migration 0452 let the session see
 * only this org's rows (a second wall behind the org filter each query also carries).
 * Inside an existing transaction it is a savepoint and the setting applies to the outer transaction.
 */
export async function withOrg<T>(
  db: any,
  organizationId: string,
  fn: (tx: any) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx: any) => {
    await tx.execute(
      sql`select set_config('app.current_org_id', ${organizationId}, true)`,
    );
    return fn(tx);
  });
}

/**
 * One governed learning decision: an audit_logs row (when a person did it; audit_logs needs a user)
 * and a `learning_change` ledger event (written when the org's ledger is on). Never throws.
 */
export async function logLearningChange(
  db: any,
  actor: Pick<LearningActor, 'organizationId' | 'userId' | 'kind' | 'role'>,
  change: {
    action: string;
    resource:
      | 'learning_candidate'
      | 'playbook_item'
      | 'agent_version'
      | 'learning_conflict'
      | 'learning_settings';
    resourceId: string;
    details?: Record<string, unknown>;
    agentVersionId?: string | null;
  },
): Promise<void> {
  if (actor.userId && actor.kind !== 'ai') {
    try {
      await db.insert(auditLogs).values({
        organizationId: actor.organizationId,
        userId: actor.userId,
        action: `learning.${change.action}`,
        resource: `${change.resource}:${change.resourceId}`,
        metadata: {
          ...(change.details ?? {}),
          actorKind: actor.kind,
          role: actor.role,
        },
      });
    } catch {
      /* the decision itself already committed; a failed audit row must not undo it */
    }
  }
  const table =
    change.resource === 'agent_version'
      ? 'agent_versions'
      : change.resource === 'playbook_item'
        ? 'playbook_items'
        : change.resource === 'learning_conflict'
          ? 'learning_conflicts'
          : change.resource === 'learning_settings'
            ? 'organizations'
            : 'learning_candidates';
  await appendLedgerEvent(db, {
    organizationId: actor.organizationId,
    type: 'learning_change',
    actorKind: actor.kind,
    actorId: actor.userId,
    sourceRef: `${table}:${change.resourceId}`,
    agentVersionId: change.agentVersionId ?? null,
    payload: { action: change.action, ...(smallScalars(change.details) ?? {}) },
    dedupeKey: `learning_change:${change.action}:${change.resourceId}:${Date.now()}`,
  });
}

/** Ledger payloads hold ids and small scalars only. */
function smallScalars(
  d?: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!d) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v == null || typeof v === 'number' || typeof v === 'boolean')
      out[k] = v;
    else if (typeof v === 'string' && v.length <= 80) out[k] = v;
  }
  return out;
}
