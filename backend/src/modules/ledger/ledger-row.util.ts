import { createHash, randomUUID } from 'node:crypto';
import type { LedgerEventInput } from './contracts.js';

/** The conversation_events row a ledger event becomes (createdAt as ISO so it survives the outbox jsonb). */
export interface LedgerRow {
  organizationId: string;
  leadId: string | null;
  conversationId: string | null;
  eventType: string;
  payload: Record<string, unknown>;
  actorKind: string | null;
  actorId: string | null;
  channel: string | null;
  sourceRef: string | null;
  agentVersionId: string | null;
  turnId: string | null;
  dedupeKey: string;
  createdAt: string;
  hash: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown): string | null =>
  typeof v === 'string' && UUID_RE.test(v) ? v : null;
const strOrNull = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;

/** Keys sorted at every level, so the same content always hashes the same. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

/**
 * sha256 over everything a reader relies on. A row edited behind the trigger no longer matches.
 * lead_id / conversation_id are left out on purpose: a hard-deleted lead or chat sets them to NULL
 * (the one change the trigger allows), and that must not make the evidence look tampered with.
 */
export function ledgerHash(r: Omit<LedgerRow, 'hash'>): string {
  return createHash('sha256')
    .update(
      stableStringify({
        o: r.organizationId,
        t: r.eventType,
        p: r.payload,
        ak: r.actorKind,
        ai: r.actorId,
        ch: r.channel,
        sr: r.sourceRef,
        av: r.agentVersionId,
        tu: r.turnId,
        d: r.dedupeKey,
        at: new Date(r.createdAt).toISOString(),
      }),
    )
    .digest('hex');
}

/**
 * Validated row for one event. `useLegacyPayload` = the org's ledger is off: pre-P1 message events keep
 * their old payload so nothing a reader sees changes.
 */
export function buildLedgerRow(
  e: LedgerEventInput,
  useLegacyPayload: boolean,
  now: Date = new Date(),
): LedgerRow {
  const at = e.at ? new Date(e.at) : now;
  const createdAt = Number.isNaN(at.getTime())
    ? now.toISOString()
    : at.toISOString();
  const sourceRef = strOrNull(e.sourceRef, 200);
  const payload =
    useLegacyPayload && e.legacyPayload ? e.legacyPayload : (e.payload ?? {});
  const dedupeKey =
    strOrNull(e.dedupeKey, 300) ??
    (sourceRef ? `${e.type}:${sourceRef}` : `${e.type}:${randomUUID()}`);
  const base: Omit<LedgerRow, 'hash'> = {
    organizationId: e.organizationId,
    leadId: uuidOrNull(e.leadId),
    conversationId: uuidOrNull(e.conversationId),
    eventType: e.type,
    payload,
    actorKind: e.actorKind ?? null,
    actorId: uuidOrNull(e.actorId),
    channel: strOrNull(e.channel, 32),
    sourceRef,
    agentVersionId: uuidOrNull(e.agentVersionId),
    turnId: strOrNull(e.turnId, 100),
    dedupeKey,
    createdAt,
  };
  return { ...base, hash: ledgerHash(base) };
}

/** Does a stored row still match its hash? null when the row has none (written before P1). */
export function ledgerHashOk(row: {
  organizationId: string;
  leadId: string | null;
  conversationId: string | null;
  eventType: string;
  payload: Record<string, unknown> | null;
  actorKind: string | null;
  actorId: string | null;
  channel: string | null;
  sourceRef: string | null;
  agentVersionId: string | null;
  turnId: string | null;
  dedupeKey: string | null;
  createdAt: Date | string;
  hash: string | null;
}): boolean | null {
  if (!row.hash || !row.dedupeKey) return null;
  return (
    ledgerHash({
      organizationId: row.organizationId,
      leadId: row.leadId,
      conversationId: row.conversationId,
      eventType: row.eventType,
      payload: row.payload ?? {},
      actorKind: row.actorKind,
      actorId: row.actorId,
      channel: row.channel,
      sourceRef: row.sourceRef,
      agentVersionId: row.agentVersionId,
      turnId: row.turnId,
      dedupeKey: row.dedupeKey,
      createdAt: new Date(row.createdAt).toISOString(),
    }) === row.hash
  );
}

/** Short preview of free text for a payload (never the whole message). */
export const clipText = (s: unknown, n = 120): string | null =>
  typeof s === 'string' && s.trim()
    ? s.trim().length > n
      ? `${s.trim().slice(0, n - 1)}…`
      : s.trim()
    : null;
