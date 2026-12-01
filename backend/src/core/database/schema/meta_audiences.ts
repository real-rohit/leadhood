import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  boolean,
  integer,
  bigint,
  text,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Package M2 (migration 0474): the audiences Leadhood keeps on the Meta ad account. Read and written only
 * inside `withOrg` (row-level security on `app.current_org_id`), and every query also filters by org.
 */
export type MetaAudienceKind = 'seed' | 'exclusion' | 'lookalike';
/** off = switched off; too_small = under Meta's minimum, nothing sent; ready = counted, not on Meta yet; active = on Meta; error. */
export type MetaAudienceState =
  'off' | 'too_small' | 'ready' | 'active' | 'error';

export const metaAudiences = pgTable(
  'meta_audiences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 80 }).notNull(),
    kind: varchar('kind', { length: 16 }).$type<MetaAudienceKind>().notNull(),
    sourceKey: varchar('source_key', { length: 80 }),
    metaAudienceId: varchar('meta_audience_id', { length: 40 }),
    name: varchar('name', { length: 200 }),
    isValueBased: boolean('is_value_based').notNull().default(false),
    /** People the rule picks today (after exclusions and opt-outs). */
    peopleCount: integer('people_count').notNull().default(0),
    /** People on the Meta audience now, by our member table. */
    uploadedCount: integer('uploaded_count').notNull().default(0),
    /** Meta's answer to the last upload: rows received / rows it could not read. */
    lastReceived: integer('last_received'),
    lastInvalid: integer('last_invalid'),
    /** Meta's own size estimate (approximate_count_lower_bound / upper_bound). */
    approxLower: bigint('approx_lower', { mode: 'number' }),
    approxUpper: bigint('approx_upper', { mode: 'number' }),
    metaStatus: jsonb('meta_status')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    /** Ad sets using it: [{ id, name, status }]. */
    usedIn: jsonb('used_in')
      .$type<Array<{ id: string; name: string; status: string | null }>>()
      .notNull()
      .default([]),
    /** Lookalike: { ratio, countries, sourceIsValueBased }. */
    spec: jsonb('spec').$type<Record<string, unknown>>().notNull().default({}),
    seedSizeAtCreation: integer('seed_size_at_creation'),
    /** Seed members added + removed since this lookalike was made. */
    changedSinceCreation: integer('changed_since_creation')
      .notNull()
      .default(0),
    /** Older Meta ids of a lookalike that was made again (still used by older ad sets). */
    previousIds: jsonb('previous_ids')
      .$type<Array<{ id: string; replacedAt: string; reason: string }>>()
      .notNull()
      .default([]),
    state: varchar('state', { length: 16 })
      .$type<MetaAudienceState>()
      .notNull()
      .default('off'),
    lastError: text('last_error'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdOnMetaAt: timestamp('created_on_meta_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex('meta_audiences_org_key_uq').on(t.organizationId, t.key)],
);

export const metaAudienceMembers = pgTable(
  'meta_audience_members',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    audienceKey: varchar('audience_key', { length: 80 }).notNull(),
    /** external_id of the person (sha256 of org + person key): never readable. */
    personHash: varchar('person_hash', { length: 64 }).notNull(),
    rowHash: varchar('row_hash', { length: 64 }).notNull(),
    /** The row as sent: hashed identifiers in schema order (+ value for a value-based list). */
    payload: jsonb('payload').$type<Array<string | number>>().notNull(),
    addedAt: timestamp('added_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    primaryKey({
      name: 'meta_audience_members_pk',
      columns: [t.organizationId, t.audienceKey, t.personHash],
    }),
  ],
);

export const metaAudienceSyncs = pgTable(
  'meta_audience_syncs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    trigger: varchar('trigger', { length: 16 }).notNull(),
    dryRun: boolean('dry_run').notNull().default(false),
    status: varchar('status', { length: 16 })
      .$type<'running' | 'done' | 'failed'>()
      .notNull()
      .default('running'),
    summary: jsonb('summary')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('meta_audience_syncs_org_started_idx').on(
      t.organizationId,
      t.startedAt,
    ),
  ],
);
