import {
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';
import { users } from './users.js';

/**
 * Chat brain v3, package P7: episodes and background thinking (modules/episodes). Migration 0458.
 * Every table is org-scoped and has row-level security on `app.current_org_id` (set per transaction by
 * modules/episodes/episodes-db.util.ts `withOrg`).
 */

const tz = (name: string) => timestamp(name, { withTimezone: true });

export type EpisodeSituation = {
  customerType?: string | null;
  productFamily?: string | null;
  city?: string | null;
  use?: string | null;
  budgetBand?: string | null;
  jobSizeSqft?: number | null;
  source?: string | null;
  /** Where each value came from: lead record (system) or the chat (model). */
  from?: Record<string, 'lead' | 'chat'>;
};

export type EpisodeMove = { actor: 'ai' | 'staff'; move: string };

export type EpisodeChose = {
  productIds?: string[];
  productNames?: string[];
  /** proforma = from the accepted / paid proforma lines; chat = the model read it from the chat. */
  from?: 'proforma' | 'chat' | null;
};

export type EpisodeQuality = {
  score?: number | null;
  answered?: boolean | null;
  repeated?: boolean | null;
  grounded?: boolean | null;
  note?: string | null;
};

export const episodes = pgTable(
  'episodes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    firstEventId: uuid('first_event_id'),
    lastEventId: uuid('last_event_id'),
    firstMessageId: uuid('first_message_id').notNull(),
    lastMessageId: uuid('last_message_id').notNull(),
    messageCount: integer('message_count').default(0).notNull(),
    startedAt: tz('started_at').notNull(),
    endedAt: tz('ended_at').notNull(),
    closeReason: varchar('close_reason', { length: 16 })
      .$type<'outcome' | 'quiet'>()
      .notNull(),
    situation: jsonb('situation')
      .$type<EpisodeSituation>()
      .default({})
      .notNull(),
    segmentKey: text('segment_key'),
    objections: jsonb('objections').$type<string[]>().default([]).notNull(),
    moves: jsonb('moves').$type<EpisodeMove[]>().default([]).notNull(),
    whoHandled: varchar('who_handled', { length: 8 })
      .$type<'ai' | 'human' | 'both' | 'none'>()
      .notNull(),
    outcome: varchar('outcome', { length: 24 }).notNull(),
    outcomeReason: text('outcome_reason'),
    outcomeAt: tz('outcome_at'),
    chose: jsonb('chose').$type<EpisodeChose>().default({}).notNull(),
    quality: jsonb('quality').$type<EpisodeQuality>().default({}).notNull(),
    agentVersionId: uuid('agent_version_id'),
    summary: text('summary').default('').notNull(),
    embedding: vector('embedding', { dimensions: 3072 }),
    model: text('model'),
    promptTokens: integer('prompt_tokens').default(0).notNull(),
    completionTokens: integer('completion_tokens').default(0).notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 })
      .default('0')
      .notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('episodes_stretch_uidx').on(
      t.organizationId,
      t.conversationId,
      t.firstMessageId,
    ),
    index('episodes_org_lead_idx').on(t.organizationId, t.leadId, t.endedAt),
    index('episodes_org_segment_idx').on(
      t.organizationId,
      t.segmentKey,
      t.outcome,
    ),
    index('episodes_org_conv_idx').on(
      t.organizationId,
      t.conversationId,
      t.endedAt,
    ),
  ],
);

export const EPISODE_LINK_KINDS = [
  'product_family',
  'objection',
  'city',
  'customer_type',
  'use',
  'budget_band',
  'outcome',
] as const;
export type EpisodeLinkKind = (typeof EPISODE_LINK_KINDS)[number];

export const episodeLinks = pgTable(
  'episode_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    episodeId: uuid('episode_id')
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 24 }).$type<EpisodeLinkKind>().notNull(),
    value: text('value').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('episode_links_uidx').on(t.episodeId, t.kind, t.value),
    index('episode_links_org_kind_value_idx').on(
      t.organizationId,
      t.kind,
      t.value,
    ),
  ],
);

export type QuietPrepGrounding = { kind: string; ref: string; text: string };
export type QuietPrepQuestion = {
  question: string;
  answer: string | null;
  grounding: QuietPrepGrounding[];
  /** No grounded answer: a person should answer this one. */
  needsTeam: boolean;
};

export const leadQuietPreps = pgTable(
  'lead_quiet_preps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    sourceLastMessageAt: tz('source_last_message_at'),
    likelyQuestions: jsonb('likely_questions')
      .$type<QuietPrepQuestion[]>()
      .default([])
      .notNull(),
    nextMove: jsonb('next_move')
      .$type<{ move?: string; why?: string }>()
      .default({})
      .notNull(),
    followupAt: tz('followup_at'),
    followupWhy: text('followup_why'),
    customersLikeYou: jsonb('customers_like_you').$type<Record<
      string,
      unknown
    > | null>(),
    status: varchar('status', { length: 16 })
      .$type<'ready' | 'error' | 'empty'>()
      .default('ready')
      .notNull(),
    model: text('model'),
    promptTokens: integer('prompt_tokens').default(0).notNull(),
    completionTokens: integer('completion_tokens').default(0).notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 })
      .default('0')
      .notNull(),
    lastError: text('last_error'),
    computedAt: tz('computed_at'),
    expiresAt: tz('expires_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('lead_quiet_preps_lead_uidx').on(t.organizationId, t.leadId),
    index('lead_quiet_preps_followup_idx').on(t.organizationId, t.followupAt),
  ],
);

export const MORNING_REASON_KINDS = [
  'callback_due',
  'promise_due',
  'validity_ending',
  'matching_lot',
  'prepared_followup',
] as const;
export type MorningReasonKind = (typeof MORNING_REASON_KINDS)[number];
export type MorningReason = {
  kind: MorningReasonKind;
  /** "<table>:<id>" of the record the reason rests on. */
  ref: string;
  at: string | null;
  /** Short English detail from the record (follow-up subject, product name, proforma number). */
  detail: string | null;
};

export const morningActions = pgTable(
  'morning_actions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actionDate: date('action_date').notNull(),
    reasons: jsonb('reasons').$type<MorningReason[]>().default([]).notNull(),
    priority: integer('priority').default(0).notNull(),
    status: varchar('status', { length: 16 })
      .$type<'open' | 'done' | 'dismissed'>()
      .default('open')
      .notNull(),
    doneBy: uuid('done_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    doneAt: tz('done_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('morning_actions_day_uidx').on(
      t.organizationId,
      t.leadId,
      t.actionDate,
    ),
    index('morning_actions_org_day_idx').on(
      t.organizationId,
      t.actionDate,
      t.assignedUserId,
    ),
  ],
);
