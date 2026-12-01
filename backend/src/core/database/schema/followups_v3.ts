import {
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';
import { users } from './users.js';

/**
 * Chat brain v3, package P14 (modules/followups/context-v3). Migration 0467. Row-level security on
 * `app.current_org_id` (set per transaction by context-v3/followups-v3-db.util.ts `withOrg`).
 */
const tz = (name: string) => timestamp(name, { withTimezone: true });

export const leadLostReasons = pgTable(
  'lead_lost_reasons',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    reason: varchar('reason', { length: 40 }).notNull(),
    detail: text('detail'),
    source: varchar('source', { length: 16 }).notNull(),
    confidence: varchar('confidence', { length: 8 }),
    snapshot: jsonb('snapshot')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    lostAt: tz('lost_at').notNull(),
    sourceRef: text('source_ref'),
    model: varchar('model', { length: 64 }),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 })
      .default('0')
      .notNull(),
    confirmedBy: uuid('confirmed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    confirmedAt: tz('confirmed_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('lead_lost_reasons_lead_uq').on(t.leadId),
    index('lead_lost_reasons_org_reason_idx').on(
      t.organizationId,
      t.reason,
      t.lostAt,
    ),
  ],
);

export const winbackMarketChanges = pgTable(
  'winback_market_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 24 }).notNull(),
    city: varchar('city', { length: 120 }).notNull(),
    note: text('note').notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('winback_market_changes_org_idx').on(t.organizationId, t.createdAt),
  ],
);

export const winbackProposals = pgTable(
  'winback_proposals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    lostReason: varchar('lost_reason', { length: 40 }).notNull(),
    changeKind: varchar('change_kind', { length: 24 }).notNull(),
    reasonText: text('reason_text').notNull(),
    evidence: jsonb('evidence')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    message: text('message').notNull(),
    status: varchar('status', { length: 16 }).default('proposed').notNull(),
    skipReason: text('skip_reason'),
    followupId: uuid('followup_id'),
    decidedBy: uuid('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedAt: tz('decided_at'),
    dayKey: varchar('day_key', { length: 10 }).notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 })
      .default('0')
      .notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('winback_proposals_open_lead_uq')
      .on(t.leadId)
      .where(sql`${t.status} IN ('proposed', 'approved', 'queued')`),
    index('winback_proposals_org_status_idx').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index('winback_proposals_org_day_idx').on(t.organizationId, t.dayKey),
  ],
);

export const followupV3Events = pgTable(
  'followup_v3_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    kind: varchar('kind', { length: 24 }).notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 })
      .default('0')
      .notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('followup_v3_events_dedupe_uq').on(
      t.organizationId,
      t.dedupeKey,
    ),
    index('followup_v3_events_org_kind_idx').on(
      t.organizationId,
      t.kind,
      t.createdAt,
    ),
    index('followup_v3_events_lead_idx').on(t.leadId, t.createdAt),
  ],
);
