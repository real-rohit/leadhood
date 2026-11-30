import { pgTable, uuid, varchar, timestamp, integer, boolean, text, index, jsonb } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Daily jobs that replay a saved capture recipe (docs/extension/build-plan.md Phase 4). A schedule reads
 * list pages (kind list), the detail pages a data set still waits for (detail) or looks up phones for
 * rows without one (lookup). Results go into data sets only; turning rows into leads always needs
 * Approve (decision D6). Nothing runs while the org switch settings.captureSchedules.scheduleOn is off.
 */
export const captureSchedules = pgTable(
  'capture_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Whose Chrome runs it (via browser), and who made it. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    name: varchar('name', { length: 80 }).notNull(),
    /** list | detail | lookup */
    kind: varchar('kind', { length: 8 }).notNull(),
    recipeKey: varchar('recipe_key', { length: 40 }),
    datasetKey: varchar('dataset_key', { length: 40 }),
    urls: jsonb('urls').$type<string[]>().notNull().default([]),
    maxPages: integer('max_pages').notNull().default(5),
    /** browser = the person's Chrome through the device queue; server = a public page Leadhood reads itself. */
    via: varchar('via', { length: 8 }).notNull().default('browser'),
    /** daily | weekdays (Mon–Sat) | hours */
    every: varchar('every', { length: 10 }).notNull().default('daily'),
    /** HH:MM, India time */
    atTime: varchar('at_time', { length: 5 }).notNull().default('06:00'),
    everyHours: integer('every_hours'),
    active: boolean('active').notNull().default(true),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastRunId: uuid('last_run_id'),
    lastStatus: varchar('last_status', { length: 16 }),
    /** Set when a run found the reader broken; cleared by the next good run. One repair try per break. */
    brokenAt: timestamp('broken_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('capture_schedules_due_idx').on(table.active, table.nextRunAt),
    index('capture_schedules_org_idx').on(table.organizationId),
  ],
);

export type CaptureSchedule = typeof captureSchedules.$inferSelect;

/** One run of a schedule: what it read, what it saved, and why it stopped. */
export const captureScheduleRuns = pgTable(
  'capture_schedule_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    scheduleId: uuid('schedule_id')
      .notNull()
      .references(() => captureSchedules.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    deviceId: uuid('device_id'),
    /** schedule | manual */
    trigger: varchar('trigger', { length: 8 }).notNull().default('schedule'),
    via: varchar('via', { length: 8 }).notNull().default('browser'),
    /** queued | waiting_device | running | done | failed | broken | missed | skipped */
    status: varchar('status', { length: 16 }).notNull().default('queued'),
    datasetKey: varchar('dataset_key', { length: 40 }),
    pages: integer('pages').notNull().default(0),
    rowsRead: integer('rows_read').notNull().default(0),
    added: integer('added').notNull().default(0),
    alreadySaved: integer('already_saved').notNull().default(0),
    detailMerged: integer('detail_merged').notNull().default(0),
    emptyColumns: jsonb('empty_columns').$type<string[]>().notNull().default([]),
    /** Rows read on the first page of each address (the row-count check). */
    firstPageRows: jsonb('first_page_rows').$type<number[]>().notNull().default([]),
    /** Device command idem keys this run is waiting for. */
    commands: jsonb('commands').$type<string[]>().notNull().default([]),
    /** The one repair try on a broken reader: {tried, fixed, stillMissing, error?}. */
    repair: jsonb('repair').$type<Record<string, unknown>>(),
    note: varchar('note', { length: 40 }),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** A run nobody's Chrome picked up by then is missed (created + 6 h). */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('capture_schedule_runs_org_idx').on(table.organizationId, table.createdAt),
    index('capture_schedule_runs_sched_idx').on(table.scheduleId, table.createdAt),
    index('capture_schedule_runs_open_idx')
      .on(table.expiresAt)
      .where(sql`${table.status} IN ('queued','waiting_device','running')`),
  ],
);

export type CaptureScheduleRun = typeof captureScheduleRuns.$inferSelect;
