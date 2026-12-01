import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Meta engine (package M4, migration 0477): one row per run of the daily loop. Row-level security
 * (FORCE): read and write inside withOrg (modules/sales/sales-db.util.ts).
 */
export const metaEngineRuns = pgTable(
  'meta_engine_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    /** daily | manual | mcp */
    trigger: varchar('trigger', { length: 16 }).notNull(),
    dryRun: boolean('dry_run').notNull().default(false),
    /** off | propose | apply, at the time of the run */
    mode: varchar('mode', { length: 16 }).notNull(),
    /** running | done | failed */
    status: varchar('status', { length: 16 }).notNull().default('running'),
    picture: jsonb('picture').$type<Record<string, any>>().notNull().default({}),
    decisions: jsonb('decisions').$type<Record<string, any>[]>().notNull().default([]),
    notes: jsonb('notes').$type<Record<string, any>[]>().notNull().default([]),
    applied: integer('applied').notNull().default(0),
    proposed: integer('proposed').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    error: text('error'),
    actorUserId: uuid('actor_user_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [index('meta_engine_runs_org_started_idx').on(table.organizationId, table.startedAt)],
);

export type MetaEngineRunRow = typeof metaEngineRuns.$inferSelect;
