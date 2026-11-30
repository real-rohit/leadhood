import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  index,
  integer,
  numeric,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { conversations } from './conversations.js';

/** Chat brain v3 (P4): how a turn ran. */
export const BRAIN_V3_TURN_MODES = ['shadow', 'live'] as const;
export type BrainV3TurnMode = (typeof BRAIN_V3_TURN_MODES)[number];

/**
 * drafted = shadow draft saved (never sent); sent = live reply sent; handover = the turn ended in a
 * hand-over to a person; blocked = guards still failed after the one corrective retry; error = the
 * loop failed (live: the old path answered instead); aborted = a newer customer message arrived.
 */
export const BRAIN_V3_TURN_STATUSES = [
  'drafted',
  'sent',
  'handover',
  'blocked',
  'error',
  'aborted',
] as const;
export type BrainV3TurnStatus = (typeof BRAIN_V3_TURN_STATUSES)[number];

/**
 * One row per chat brain v3 turn (migration 0450). Shadow mode: the draft sits here beside the real
 * reply (real_message_id, filled when the old path's reply is found) and is never sent. Live mode:
 * the reply v3 sent (reply_message_id) and its decision trace. Org-scoped like every table.
 */
export const brainV3Turns = pgTable(
  'brain_v3_turns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id'),
    /** ai_usage_logs.turn_id of the same customer turn (old path and v3 share it). */
    turnId: text('turn_id'),
    mode: varchar('mode', { length: 16 }).$type<BrainV3TurnMode>().notNull(),
    status: varchar('status', { length: 16 })
      .$type<BrainV3TurnStatus>()
      .notNull(),
    /** Newest customer message the turn answered. */
    customerMessageId: uuid('customer_message_id'),
    /** Live: the message v3 sent. */
    replyMessageId: uuid('reply_message_id'),
    /** Shadow: the old path's reply to the same customer message, when found. */
    realMessageId: uuid('real_message_id'),
    /** { messages: string[], stage, move, photoProductIds, handover, handoverReason } */
    draft: jsonb('draft').$type<Record<string, any>>().notNull().default({}),
    /** Prompt sizes, cache hits, tools, guard results, rounds (see brain-v3/README.md). */
    trace: jsonb('trace').$type<Record<string, any>>().notNull().default({}),
    versionId: text('version_id'),
    model: varchar('model', { length: 64 }),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
    latencyMs: integer('latency_ms'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('brain_v3_turns_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('brain_v3_turns_org_conv_created_idx').on(
      table.organizationId,
      table.conversationId,
      table.createdAt,
    ),
    index('brain_v3_turns_turn_idx').on(table.turnId),
  ],
);

/** Chat brain v3 (P6): where a review pair came from. */
export const BRAIN_V3_PAIR_SOURCES = ['shadow', 'replay', 'playground'] as const;
export type BrainV3PairSource = (typeof BRAIN_V3_PAIR_SOURCES)[number];

/**
 * One blind-review pair (migration 0461): today's reply and the v3 draft for the same customer turn.
 * No FK to conversations (replayed chats may not exist in this database); org-scoped like every table.
 */
export const brainV3Pairs = pgTable(
  'brain_v3_pairs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    source: varchar('source', { length: 16 })
      .$type<BrainV3PairSource>()
      .notNull(),
    turnRowId: uuid('turn_row_id').references(() => brainV3Turns.id, {
      onDelete: 'set null',
    }),
    conversationRef: text('conversation_ref'),
    customerMessageRef: text('customer_message_ref'),
    customerText: text('customer_text').notNull().default(''),
    /** Last lines before the turn: [{ role: 'customer' | 'ai' | 'staff', text }]. */
    context: jsonb('context')
      .$type<Array<{ role: string; text: string }>>()
      .notNull()
      .default([]),
    oldReply: text('old_reply').notNull().default(''),
    /** Who wrote today's reply: ai or staff. */
    oldBy: varchar('old_by', { length: 16 }).notNull().default('ai'),
    v3Reply: text('v3_reply').notNull().default(''),
    v3Status: varchar('v3_status', { length: 16 }),
    /** Rounds, tools, gate checks, hand-over (no prompt text). */
    v3Summary: jsonb('v3_summary')
      .$type<Record<string, any>>()
      .notNull()
      .default({}),
    patterns: text('patterns').array().notNull().default([]),
    versionId: text('version_id'),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }),
    turnAt: timestamp('turn_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('brain_v3_pairs_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);

/** One person's blind vote on a pair (left / right as shown to them, mapped to old / v3). */
export const brainV3Votes = pgTable(
  'brain_v3_votes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    pairId: uuid('pair_id')
      .notNull()
      .references(() => brainV3Pairs.id, { onDelete: 'cascade' }),
    voterId: uuid('voter_id').notNull(),
    leftSide: varchar('left_side', { length: 8 }).notNull(),
    choice: varchar('choice', { length: 16 }).notNull(),
    winner: varchar('winner', { length: 16 }).notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('brain_v3_votes_org_idx').on(table.organizationId, table.createdAt),
  ],
);
