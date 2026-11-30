import { pgTable, uuid, varchar, timestamp, integer, boolean, text, index, jsonb, uniqueIndex, bigserial } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';

/**
 * One row per capture session the Leadhood Capture extension reports: what it read and saved on a
 * site, which extension version ran, and whether the site's reader stopped finding what it needs
 * (the site changed its page). Feeds the Web capture page's health lights and activity list.
 */
export const captureRuns = pgTable(
  'capture_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** stonecontact | indiamart | ... */
    site: varchar('site', { length: 40 }).notNull(),
    /**
     * vendor | lead | buylead | list, or ai_read / ai_recipe (AI page reads and recipe proposals, capped
     * per day), or agent_chat (one agent panel chat message; `error` holds what was answered, e.g.
     * "action:list.capture", never the message text; left out of Capture health).
     */
    kind: varchar('kind', { length: 12 }).notNull(),
    extensionVersion: varchar('extension_version', { length: 20 }),
    read: integer('read').notNull().default(0),
    saved: integer('saved').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    /** The reader could not find the fields it needs on a page it should understand. */
    readerBroken: boolean('reader_broken').notNull().default(false),
    url: varchar('url', { length: 500 }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('capture_runs_org_created_idx').on(table.organizationId, table.createdAt)],
);

export type CaptureRun = typeof captureRuns.$inferSelect;

/**
 * Sites the Leadhood Capture extension reads by recipe (no code): where a supplier's name, phone and
 * products are on the site's pages. The built-in readers (StoneContact, IndiaMART) stay in the
 * extension; recipes add other directories, per organization.
 */
export const captureSources = pgTable(
  'capture_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 40 }).notNull(),
    label: varchar('label', { length: 60 }).notNull(),
    /** active | off */
    status: varchar('status', { length: 8 }).notNull().default('active'),
    recipe: jsonb('recipe').$type<Record<string, unknown>>().notNull(),
    /** Goes up each time the recipe changes, so the extension knows to reload it. */
    recipeVersion: integer('recipe_version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('capture_sources_org_key_uidx').on(table.organizationId, table.key)],
);

export type CaptureSource = typeof captureSources.$inferSelect;

/**
 * Data sets: rows the extension reads from list pages by a list recipe (for example the CPWD list of
 * enlisted contractors). Kept apart from leads: a row becomes a lead only when it has a phone and the
 * owner imports it.
 */
export const captureDatasets = pgTable(
  'capture_datasets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The recipe key the rows came from (or a name the person gave). */
    key: varchar('key', { length: 40 }).notNull(),
    label: varchar('label', { length: 80 }).notNull(),
    site: varchar('site', { length: 120 }),
    columns: jsonb('columns').$type<string[]>().notNull().default([]),
    rowCount: integer('row_count').notNull().default(0),
    lastUrl: varchar('last_url', { length: 500 }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('capture_datasets_org_key_uidx').on(table.organizationId, table.key)],
);

export type CaptureDataset = typeof captureDatasets.$inferSelect;

/** One row of a data set; row_key (a hash of its key columns) keeps the same row from being saved twice. */
export const captureDatasetRows = pgTable(
  'capture_dataset_rows',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    datasetId: uuid('dataset_id')
      .notNull()
      .references(() => captureDatasets.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Save order: rows keep the order the site listed them in. */
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    rowKey: varchar('row_key', { length: 64 }).notNull(),
    data: jsonb('data').$type<Record<string, string>>().notNull(),
    /** The lead made from this row, once imported. */
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** The detail page this row links to (recipe detail block); null = no detail step. */
    detailUrl: text('detail_url'),
    /** When the detail columns were read, or the read gave up (then detailError says why). */
    detailAt: timestamp('detail_at', { withTimezone: true }),
    detailError: varchar('detail_error', { length: 120 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('capture_dataset_rows_key_uidx').on(table.datasetId, table.rowKey),
    index('capture_dataset_rows_need_detail')
      .on(table.datasetId)
      .where(sql`${table.detailAt} IS NULL AND ${table.detailUrl} IS NOT NULL`),
  ],
);
