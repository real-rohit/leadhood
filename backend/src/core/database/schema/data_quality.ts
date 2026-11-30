import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { leads } from './leads.js';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Clean data (package S4, modules/data-quality), migration 0470.
 *
 * - `dq_value_items`: controlled lists per org (`kind` = city, customer_type, lead_source, or a list another
 *   package adds such as lost_reason): canonical label, spelling variants, region / country, "other" escape.
 * - `dq_lead_values`: one normalised value per lead and list with the raw text and its standing.
 * - `dq_proposals`: structured items found in free text (sale, payment, dispatch, visit, complaint), each
 *   waiting for a person; confirming one runs the proper service (S1 for sales).
 * - `dq_runs`: resolver and structuring runs with counts and model spend.
 */
export type DqItemStatus = 'active' | 'proposed' | 'retired';
export type DqItemOrigin = 'built_in' | 'data' | 'model' | 'person';
export type DqStanding = 'said' | 'inferred' | 'confirmed';
export type DqMethod = 'code' | 'fuzzy' | 'model' | 'derived' | 'person';
export type DqProposalKind =
  'sale' | 'payment' | 'dispatch' | 'visit' | 'complaint';
export type DqProposalStatus = 'pending' | 'confirmed' | 'rejected' | 'failed';
export type DqSourceType =
  'lead_note' | 'call_summary' | 'group_message' | 'photo' | 'voice_note';

export const dqValueItems = pgTable(
  'dq_value_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    key: varchar('key', { length: 120 }).notNull(),
    label: varchar('label', { length: 200 }).notNull(),
    aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
    region: varchar('region', { length: 120 }),
    country: varchar('country', { length: 2 }),
    isOther: boolean('is_other').notNull().default(false),
    status: varchar('status', { length: 16 })
      .$type<DqItemStatus>()
      .notNull()
      .default('active'),
    origin: varchar('origin', { length: 16 })
      .$type<DqItemOrigin>()
      .notNull()
      .default('person'),
    sort: integer('sort').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('dq_value_items_org_kind_key_uq').on(
      t.organizationId,
      t.kind,
      t.key,
    ),
  ],
);

export const dqLeadValues = pgTable(
  'dq_lead_values',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).notNull(),
    itemKey: varchar('item_key', { length: 120 }),
    otherText: varchar('other_text', { length: 200 }),
    rawText: varchar('raw_text', { length: 300 }),
    standing: varchar('standing', { length: 16 }).$type<DqStanding>().notNull(),
    method: varchar('method', { length: 16 }).$type<DqMethod>().notNull(),
    confidence: real('confidence'),
    decidedBy: uuid('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({ name: 'dq_lead_values_pk', columns: [t.leadId, t.kind] }),
    index('dq_lead_values_org_kind_item_idx').on(
      t.organizationId,
      t.kind,
      t.itemKey,
    ),
  ],
);

export const dqRuns = pgTable(
  'dq_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    job: varchar('job', { length: 24 })
      .$type<'resolver' | 'structuring'>()
      .notNull(),
    dryRun: boolean('dry_run').notNull().default(false),
    status: varchar('status', { length: 16 })
      .$type<'running' | 'done' | 'failed'>()
      .notNull()
      .default('running'),
    counts: jsonb('counts')
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    startedBy: uuid('started_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('dq_runs_org_job_idx').on(t.organizationId, t.job, t.startedAt),
  ],
);

export const dqProposals = pgTable(
  'dq_proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 24 }).$type<DqProposalKind>().notNull(),
    status: varchar('status', { length: 16 })
      .$type<DqProposalStatus>()
      .notNull()
      .default('pending'),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    customerName: varchar('customer_name', { length: 255 }),
    sourceType: varchar('source_type', { length: 24 })
      .$type<DqSourceType>()
      .notNull(),
    sourceRef: varchar('source_ref', { length: 160 }).notNull(),
    summary: text('summary').notNull(),
    evidence: text('evidence'),
    payload: jsonb('payload')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    confidence: real('confidence'),
    runId: uuid('run_id').references(() => dqRuns.id, { onDelete: 'set null' }),
    decidedBy: uuid('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('dq_proposals_org_source_kind_uq').on(
      t.organizationId,
      t.sourceType,
      t.sourceRef,
      t.kind,
    ),
    index('dq_proposals_org_status_idx').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
  ],
);
