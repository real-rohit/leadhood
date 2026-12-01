import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  index,
  integer,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';

/** Who did it (ledger column actor_kind). */
export const ledgerActorKinds = [
  'customer',
  'ai',
  'staff',
  'owner',
  'system',
] as const;
export type LedgerActorKind = (typeof ledgerActorKinds)[number];

/**
 * Append-only log of everything that happens in one AI orchestration turn:
 * inbound/outbound messages, classification results, tool calls, gate decisions,
 * and state transitions. `lead_state` (once it exists) is a reduction over this log.
 *
 * This is Phase 0 of the AI orchestration redesign (see ai-orchestration-redesign/02-plan.md
 * at the repo root) — it exists so real conversations can be replayed later via
 * `orchestration_simulate` to test config/engine changes before they go live, and so the
 * new turn loop can be compared against the old one on identical inputs during cutover.
 * Purely additive: does not change any existing behavior.
 */
export const conversationEventTypeEnum = [
  'inbound_message',
  'outbound_message',
  'classification',
  'tool_call',
  'gate_decision',
  'state_transition',
  // AI orchestration redesign §10l — old-vs-new comparison, logged in parallel with the live turn,
  // never read by or fed back into it. Exactly what this table's own header comment above says it's
  // for: "so the new turn loop can be compared against the old one on identical inputs during
  // cutover" — this starts accumulating that comparison data now, since conversation_events had zero
  // real rows anywhere (this branch has never been deployed) and §7 item 8 was blocked on it.
  'shadow_comparison',
  // Chat brain v3 P1: the experience ledger (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.1).
  // Written by modules/ledger (LedgerService.append) only; never edited (append-only trigger, migration 0448).
  'human_reply',
  'owner_correction',
  'training_instruction',
  'training_example',
  'tool_result',
  'guard_hit',
  'outcome',
  'handoff',
  'takeover',
  // Chat brain v3 P9: a governed learning decision (candidate approved / rejected, version made, rollback).
  // Points at learning_candidates / agent_versions through source_ref.
  'learning_change',
  /** A canonical row (e.g. a hard-deleted lead) is gone; the ledger keeps this marker instead. */
  'tombstone',
  // Chat brain v3 P3 (modules/policy): a price we offered, and the customer's ask / counter-offer.
  'offer',
  'counter_offer',
  // Chat brain v3 P13 (modules/learning/bandit): which approved alternative a chat got, with the bucket and
  // the serving probabilities. Points at move_choices through source_ref.
  'move_choice',
] as const;
export type ConversationEventType = (typeof conversationEventTypeEnum)[number];

export const conversationEvents = pgTable(
  'conversation_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    eventType: varchar('event_type', { length: 32 })
      .$type<ConversationEventType>()
      .notNull(),
    payload: jsonb('payload')
      .$type<Record<string, any>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    // ── Experience ledger columns (migration 0448). Nullable: rows from before 0448 stay valid. ──
    actorKind: varchar('actor_kind', { length: 16 }).$type<LedgerActorKind>(),
    actorId: uuid('actor_id'),
    channel: varchar('channel', { length: 32 }),
    /** "<table>:<id>" of the canonical record; payloads hold references, not copies of long text. */
    sourceRef: text('source_ref'),
    agentVersionId: uuid('agent_version_id'),
    turnId: text('turn_id'),
    /** sha256 of the row content (modules/ledger/ledger-hash.util.ts). */
    hash: text('hash'),
    /** One event per moment: a repeat append with the same key (per org) writes nothing. */
    dedupeKey: text('dedupe_key'),
  },
  (table) => [
    index('conversation_events_org_lead_idx').on(
      table.organizationId,
      table.leadId,
      table.createdAt,
    ),
    index('conversation_events_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('conversation_events_conversation_idx').on(table.conversationId),
    index('conversation_events_org_type_created_idx').on(
      table.organizationId,
      table.eventType,
      table.createdAt,
    ),
    index('conversation_events_turn_idx')
      .on(table.turnId)
      .where(sql`${table.turnId} IS NOT NULL`),
    uniqueIndex('conversation_events_dedupe_uq')
      .on(table.organizationId, table.dedupeKey)
      .where(sql`${table.dedupeKey} IS NOT NULL`),
  ],
);

/**
 * Ledger outbox (migration 0448): LedgerService.append writes here first, then moves the row into
 * conversation_events and deletes it. Rows left behind by a crash are delivered by the drain job.
 */
export const ledgerOutbox = pgTable(
  'ledger_outbox',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    dedupeKey: text('dedupe_key').notNull(),
    event: jsonb('event').$type<Record<string, any>>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('ledger_outbox_dedupe_uq').on(
      table.organizationId,
      table.dedupeKey,
    ),
    index('ledger_outbox_created_idx').on(table.createdAt),
  ],
);
