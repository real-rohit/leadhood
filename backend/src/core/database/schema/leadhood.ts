import { pgTable, uuid, varchar, text, timestamp, index, uniqueIndex, jsonb, integer, boolean, bigserial } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { prospectCompanies, prospectLists } from './prospecting.js';
import { leads } from './leads.js';

/**
 * Leadhood (hackathon edition): Scrapingdog response cache, per-call usage, buying signals per
 * company, the hunt agent's step log, and monitors (saved hunts that re-run on a schedule).
 */

/** Scrapingdog answers by endpoint + params (sha256, never includes the API key). Shared by all orgs. */
export const scrapingdogCache = pgTable(
  'scrapingdog_cache',
  {
    key: varchar('key', { length: 64 }).primaryKey(),
    endpoint: varchar('endpoint', { length: 40 }).notNull(),
    params: jsonb('params').$type<Record<string, string>>().notNull().default({}),
    /** JSON text or HTML. */
    body: text('body').notNull(),
    contentType: varchar('content_type', { length: 120 }).notNull(),
    hits: integer('hits').notNull().default(0),
    /** Pinned rows (the demo hunts) never expire. */
    pinned: boolean('pinned').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('scrapingdog_cache_endpoint_idx').on(t.endpoint)],
);

/** One Scrapingdog call (network or cache), for the usage panel. */
export const scrapingdogCalls = pgTable(
  'scrapingdog_calls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
    listId: uuid('list_id').references(() => prospectLists.id, { onDelete: 'set null' }),
    endpoint: varchar('endpoint', { length: 40 }).notNull(),
    credits: integer('credits').notNull().default(0),
    cached: boolean('cached').notNull().default(false),
    ok: boolean('ok').notNull().default(true),
    errorCode: varchar('error_code', { length: 20 }),
    durationMs: integer('duration_ms').notNull().default(0),
    /** Which app made the call: hunts, lead_enrich, website_check, review_watch. */
    feature: varchar('feature', { length: 32 }).notNull().default('hunts'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('scrapingdog_calls_org_idx').on(t.organizationId, t.createdAt),
    index('scrapingdog_calls_list_idx').on(t.listId),
  ],
);

export type SignalType =
  | 'hiring'
  | 'funding'
  | 'expansion'
  | 'news'
  | 'weak_website'
  | 'no_website'
  | 'not_in_search'
  | 'not_in_ai_answers'
  | 'reviews_pain'
  | 'low_rating'
  | 'growing_reviews'
  | 'company_size'
  | 'competitor_pain';

/** A buying signal: every intent-score point is one of these, with where it came from. */
export const prospectSignals = pgTable(
  'prospect_signals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => prospectLists.id, { onDelete: 'cascade' }),
    /** null = about the hunt as a whole (e.g. a competitor's unhappy customers). */
    companyId: uuid('company_id').references(() => prospectCompanies.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 24 }).$type<SignalType>().notNull(),
    text: text('text').notNull(),
    sourceUrl: text('source_url'),
    /** The Scrapingdog endpoint that found it. */
    endpoint: varchar('endpoint', { length: 40 }).notNull(),
    points: integer('points').notNull().default(0),
    /** Same signal found twice in a run counts once. */
    dedupeKey: varchar('dedupe_key', { length: 200 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('prospect_signals_company_idx').on(t.companyId),
    index('prospect_signals_list_idx').on(t.listId),
    uniqueIndex('prospect_signals_dedupe_uidx').on(t.listId, t.dedupeKey),
  ],
);

export type HuntEventKind = 'plan' | 'thought' | 'tool' | 'tool_result' | 'company' | 'signal' | 'error' | 'done';

/** The hunt agent's steps, in order, streamed to the screen. */
export const huntEvents = pgTable(
  'hunt_events',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    listId: uuid('list_id')
      .notNull()
      .references(() => prospectLists.id, { onDelete: 'cascade' }),
    runId: uuid('run_id'),
    kind: varchar('kind', { length: 16 }).$type<HuntEventKind>().notNull(),
    /** The tool (Scrapingdog endpoint) for tool / tool_result. */
    tool: varchar('tool', { length: 40 }),
    text: text('text').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('hunt_events_list_idx').on(t.listId, t.seq)],
);

/** A saved hunt that re-runs on a schedule and alerts on new companies above a score. */
export const huntMonitors = pgTable(
  'hunt_monitors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => prospectLists.id, { onDelete: 'cascade' })
      .unique(),
    everyHours: integer('every_hours').notNull().default(24),
    minScore: integer('min_score').notNull().default(40),
    enabled: boolean('enabled').notNull().default(true),
    /** Who gets the in-app notification and email. */
    notifyUserId: uuid('notify_user_id').references(() => users.id, { onDelete: 'set null' }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
    lastNewCount: integer('last_new_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('hunt_monitors_due_idx').on(t.enabled, t.nextRunAt)],
);

/** Leads & Pipeline: a lead checked on Scrapingdog (Maps, website, reviews, jobs, news, search). */
export const leadEnrichments = pgTable(
  'lead_enrichments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'cascade' }),
    company: varchar('company', { length: 300 }),
    city: varchar('city', { length: 120 }),
    score: integer('score').notNull().default(0),
    place: jsonb('place').$type<Record<string, unknown> | null>(),
    signals: jsonb('signals').$type<Array<Record<string, unknown>>>().notNull().default([]),
    audit: jsonb('audit').$type<Record<string, unknown> | null>(),
    credits: integer('credits').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('lead_enrichments_lead_uidx').on(t.leadId)],
);

/** Customers → Review watch: your own Google listing and competitors', checked on Scrapingdog. */
export const reviewWatches = pgTable(
  'review_watches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    label: varchar('label', { length: 200 }).notNull(),
    query: varchar('query', { length: 300 }).notNull(),
    kind: varchar('kind', { length: 16 }).notNull().default('competitor'),
    country: varchar('country', { length: 2 }).notNull().default('in'),
    dataId: varchar('data_id', { length: 120 }),
    place: jsonb('place').$type<Record<string, unknown> | null>(),
    last: jsonb('last').$type<Record<string, unknown> | null>(),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('review_watches_org_idx').on(t.organizationId)],
);
