import { and, asc, eq, inArray, lt, sql } from 'drizzle-orm';
import {
  conversationEvents,
  ledgerOutbox,
} from '../../core/database/schema/orchestration_events.js';
import { orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import {
  LEDGER_LEGACY_TYPES,
  resolveLedgerSettings,
  type LedgerEventInput,
} from './contracts.js';
import { buildLedgerRow, type LedgerRow } from './ledger-row.util.js';
import { currentAiCallContext } from '../ai/services/ai-call-context.js';

/**
 * The ledger's write path as plain functions on a drizzle handle, so code without Nest DI (the AI mistake
 * helpers, a transaction) can append. LedgerService wraps these.
 *
 * 1. enqueue: one row into ledger_outbox (inside the caller's transaction when `db` is one).
 * 2. deliver: copy outbox rows into conversation_events (dedupe key makes a repeat a no-op), then delete
 *    them from the outbox. A crash between 1 and 2 leaves the row in the outbox for the drain job.
 */

/** Is the org's ledger on? Errors read as off (never break the caller). */
export async function ledgerEnabled(
  db: any,
  organizationId: string,
): Promise<boolean> {
  try {
    const settings = await orgSettingsCached(db, organizationId);
    return resolveLedgerSettings(settings?.ledger).enabled;
  } catch {
    return false;
  }
}

/**
 * Queue one event. Returns the outbox id, or null when nothing was queued (the type is new and the
 * org's ledger is off, or the same dedupe key is already queued). Never throws.
 */
export async function enqueueLedgerEvent(
  db: any,
  event: LedgerEventInput,
  opts: { enabled?: boolean } = {},
): Promise<string | null> {
  try {
    if (!event?.organizationId || !event.type) return null;
    const enabled =
      opts.enabled ?? (await ledgerEnabled(db, event.organizationId));
    const legacy = LEDGER_LEGACY_TYPES.includes(event.type);
    if (!enabled && !legacy) return null;
    // Inside an AI turn the call context knows the turn (and often the lead and chat).
    const ctx = currentAiCallContext();
    const sameOrg = ctx?.organizationId === event.organizationId;
    const row = buildLedgerRow(
      {
        ...event,
        turnId: event.turnId ?? (sameOrg ? ctx?.turnId : null) ?? null,
        leadId: event.leadId ?? (sameOrg ? ctx?.leadId : null) ?? null,
        conversationId:
          event.conversationId ??
          (sameOrg ? ctx?.conversationId : null) ??
          null,
      },
      !enabled,
    );
    const [queued] = await db
      .insert(ledgerOutbox)
      .values({
        organizationId: row.organizationId,
        dedupeKey: row.dedupeKey,
        event: row,
      })
      .onConflictDoNothing()
      .returning({ id: ledgerOutbox.id });
    return queued?.id ?? null;
  } catch {
    return null;
  }
}

const isFkError = (err: unknown) =>
  String((err as any)?.code ?? (err as any)?.cause?.code ?? '') === '23503';

function toInsert(r: LedgerRow, dropLinks: boolean) {
  return {
    organizationId: r.organizationId,
    leadId: dropLinks ? null : r.leadId,
    conversationId: dropLinks ? null : r.conversationId,
    eventType: r.eventType as any,
    payload:
      dropLinks && (r.leadId || r.conversationId)
        ? { ...r.payload, _leadId: r.leadId, _conversationId: r.conversationId }
        : r.payload,
    actorKind: r.actorKind as any,
    actorId: r.actorId,
    channel: r.channel,
    sourceRef: r.sourceRef,
    agentVersionId: r.agentVersionId,
    turnId: r.turnId,
    hash: r.hash,
    dedupeKey: r.dedupeKey,
    createdAt: new Date(r.createdAt),
  };
}

/** Move one outbox row into the ledger. True when the row is done (written now or already there). */
async function deliverRow(db: any, id: string, r: LedgerRow): Promise<boolean> {
  try {
    await db
      .insert(conversationEvents)
      .values(toInsert(r, false))
      .onConflictDoNothing();
  } catch (err) {
    // The lead or chat was hard-deleted between queue and delivery: keep the event, ids in the payload.
    if (!isFkError(err)) throw err;
    await db
      .insert(conversationEvents)
      .values(toInsert(r, true))
      .onConflictDoNothing();
  }
  await db.delete(ledgerOutbox).where(eq(ledgerOutbox.id, id));
  return true;
}

/** Deliver specific outbox rows now (the fast path right after enqueue). Never throws. */
export async function deliverLedgerOutbox(
  db: any,
  ids: string[],
): Promise<number> {
  if (!ids.length) return 0;
  let done = 0;
  try {
    const rows = await db
      .select({ id: ledgerOutbox.id, event: ledgerOutbox.event })
      .from(ledgerOutbox)
      .where(inArray(ledgerOutbox.id, ids));
    for (const row of rows) {
      try {
        if (await deliverRow(db, row.id, row.event as LedgerRow)) done++;
      } catch (err) {
        await markFailed(db, row.id, err);
      }
    }
  } catch {
    // the drain job retries
  }
  return done;
}

async function markFailed(db: any, id: string, err: unknown) {
  await db
    .update(ledgerOutbox)
    .set({
      attempts: sql`${ledgerOutbox.attempts} + 1`,
      lastError: String((err as Error)?.message || err).slice(0, 500),
    })
    .where(eq(ledgerOutbox.id, id))
    .catch(() => undefined);
}

/**
 * Drain job: rows older than `minAgeMs` (the fast path had its chance) in age order, one batch,
 * `FOR UPDATE SKIP LOCKED` so two backends never deliver the same row twice at once.
 */
export async function drainLedgerOutbox(
  db: any,
  opts: { batch?: number; minAgeMs?: number; maxAttempts?: number } = {},
): Promise<{ delivered: number; failed: number }> {
  const batch = opts.batch ?? 200;
  const cutoff = new Date(Date.now() - (opts.minAgeMs ?? 5_000));
  const maxAttempts = opts.maxAttempts ?? 20;
  let delivered = 0;
  let failed = 0;
  await db.transaction(async (tx: any) => {
    const rows = await tx
      .select({ id: ledgerOutbox.id, event: ledgerOutbox.event })
      .from(ledgerOutbox)
      .where(
        and(
          lt(ledgerOutbox.createdAt, cutoff),
          lt(ledgerOutbox.attempts, maxAttempts),
        ),
      )
      .orderBy(asc(ledgerOutbox.createdAt))
      .limit(batch)
      .for('update', { skipLocked: true });
    for (const row of rows) {
      try {
        await tx.transaction(async (sp: any) =>
          deliverRow(sp, row.id, row.event as LedgerRow),
        );
        delivered++;
      } catch (err) {
        failed++;
        await markFailed(tx, row.id, err);
      }
    }
  });
  return { delivered, failed };
}

/** enqueue + deliver in one call, for code without Nest DI. Never throws. */
export async function appendLedgerEvent(
  db: any,
  event: LedgerEventInput,
): Promise<void> {
  const id = await enqueueLedgerEvent(db, event);
  if (id) await deliverLedgerOutbox(db, [id]);
}

/** AI mistake sources that are a code limit catching a reply (the rest are people correcting the AI). */
const GUARD_SOURCES = new Set([
  'validate_block',
  'post_send_check',
  'rule_watch',
]);
/** Sources that come from a person fixing what the AI said or did. */
const CORRECTION_SOURCES = new Set([
  'agent_takeover',
  'coach',
  'segment_correction',
  'manual',
]);

/**
 * guard_hit / owner_correction for one ai_mistakes row (the canonical record). The description and
 * evidence stay in ai_mistakes; the event only points at it. Other sources (galti_zero audits) are
 * not ledger events. Never throws.
 */
export async function appendMistakeToLedger(
  db: any,
  m: {
    id: string;
    organizationId: string;
    conversationId?: string | null;
    messageId?: string | null;
    source?: string | null;
    kind?: string | null;
    clusterKey?: string | null;
  },
): Promise<void> {
  const source = String(m?.source ?? '');
  const type = GUARD_SOURCES.has(source)
    ? 'guard_hit'
    : CORRECTION_SOURCES.has(source)
      ? 'owner_correction'
      : null;
  if (!type || !m?.id) return;
  await appendLedgerEvent(db, {
    organizationId: m.organizationId,
    type,
    conversationId: m.conversationId ?? null,
    actorKind:
      type === 'guard_hit'
        ? 'system'
        : source === 'agent_takeover'
          ? 'staff'
          : 'owner',
    sourceRef: `ai_mistakes:${m.id}`,
    payload: {
      mistakeId: m.id,
      source,
      kind: m.kind ?? null,
      clusterKey: m.clusterKey ?? null,
      messageId: m.messageId ?? null,
    },
    dedupeKey: `${type}:ai_mistakes:${m.id}`,
  });
}
