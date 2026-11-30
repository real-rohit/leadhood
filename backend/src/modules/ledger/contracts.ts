import type {
  ConversationEventType,
  LedgerActorKind,
} from '../../core/database/schema/orchestration_events.js';

export type { LedgerActorKind };
export type LedgerEventType = ConversationEventType;

/**
 * One ledger event (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.1). What happened,
 * before anyone interprets it; never an instruction.
 *
 * Payload rule: ids and small scalars only. Long text (messages, notes, prompts) stays in its canonical
 * table and is reached through `sourceRef`.
 */
export interface LedgerEventInput {
  organizationId: string;
  type: LedgerEventType;
  leadId?: string | null;
  conversationId?: string | null;
  actorKind?: LedgerActorKind | null;
  actorId?: string | null;
  channel?: string | null;
  /** "<table>:<id>" of the canonical record, e.g. "messages:9f…". */
  sourceRef?: string | null;
  agentVersionId?: string | null;
  turnId?: string | null;
  payload?: Record<string, unknown>;
  /**
   * Payload written instead while the org's ledger is off. Only the two events that existed before
   * P1 (inbound_message, outbound_message) set it, so their rows stay exactly what they were.
   */
  legacyPayload?: Record<string, unknown>;
  /** One event per moment. Default: "<type>:<sourceRef>" when there is a sourceRef, else none. */
  dedupeKey?: string | null;
  /** Event time; default now. */
  at?: Date | string | null;
}

/** Event types written before P1 by inline inserts; they keep being written while the ledger is off. */
export const LEDGER_LEGACY_TYPES: readonly LedgerEventType[] = [
  'inbound_message',
  'outbound_message',
  'classification',
  'gate_decision',
  'state_transition',
  'shadow_comparison',
  'tombstone',
];

/** Types written only while the org's ledger is on (settings.ledger.enabled). */
export const LEDGER_NEW_TYPES: readonly LedgerEventType[] = [
  'human_reply',
  'owner_correction',
  'training_instruction',
  'training_example',
  'tool_call',
  'tool_result',
  'guard_hit',
  'outcome',
  'handoff',
  'takeover',
  'learning_change',
  'offer',
  'counter_offer',
];

/** Raised in-process by DomainEventsService for every business moment, before its own flag check. */
export const LEDGER_DOMAIN_EVENT = 'ledger.domain_event';

// ───────────────────────────── Settings ─────────────────────────────

/** organizations.settings.ledger */
export interface LedgerSettings {
  /** Write the new event types and keep message events as references only. Default off. */
  enabled: boolean;
  /** Keep raw events this many months, then archive (owner question 4; proposed 24). */
  retentionMonths: number;
  /** Nightly archive job; off by default and a dry-run stub until the R2 archive is built. */
  archiveEnabled: boolean;
}

export const LEDGER_RETENTION_MIN = 6;
export const LEDGER_RETENTION_MAX = 120;
export const LEDGER_RETENTION_DEFAULT = 24;

export const LEDGER_DEFAULTS: LedgerSettings = {
  enabled: false,
  retentionMonths: LEDGER_RETENTION_DEFAULT,
  archiveEnabled: false,
};

export function resolveLedgerSettings(raw: unknown): LedgerSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const months = Number(o.retentionMonths);
  return {
    enabled: o.enabled === true,
    retentionMonths: Number.isFinite(months)
      ? Math.min(
          LEDGER_RETENTION_MAX,
          Math.max(LEDGER_RETENTION_MIN, Math.round(months)),
        )
      : LEDGER_RETENTION_DEFAULT,
    archiveEnabled: o.archiveEnabled === true,
  };
}

// ───────────────────────────── Read side ─────────────────────────────

export interface LedgerTimelineFilters {
  types?: string[];
  actorKinds?: string[];
  since?: string;
  until?: string;
  /** Cursor: only events older than this ISO time. */
  before?: string;
  limit?: number;
}

export interface LedgerTimelineItem {
  id: string;
  at: string;
  type: string;
  actorKind: string | null;
  actorId: string | null;
  channel: string | null;
  sourceRef: string | null;
  turnId: string | null;
  agentVersionId: string | null;
  conversationId: string | null;
  payload: Record<string, unknown>;
  /** null = row from before P1 (no hash); false = the row no longer matches its hash. */
  hashOk: boolean | null;
}

export interface LedgerViewer {
  organizationId: string;
  userId: string;
  role: string;
}
