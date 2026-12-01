import { pgTable, uuid, varchar, timestamp, integer, smallint, index, jsonb, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';

export type PitchStatus = 'draft' | 'live' | 'archived';

/** Page look; every key optional. */
export type PitchTheme = {
  /** Accent color as #rrggbb. */
  accent?: string;
};

/** One section of the page; fields depend on `type` (see modules/pitches/pitch-blocks.ts). */
export type PitchBlock = { id: string; type: string; [field: string]: unknown };

/**
 * Digital pitches (opt-in module, organizations.settings.enabledModules.pitches): one sales page
 * per client, shared at /pitch/{slug}: its own HTML page, or else made of blocks. Only `live`
 * pitches open without login.
 */
export const pitches = pgTable(
  'pitches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Public link part: client name + random suffix, unique across organizations. */
    slug: varchar('slug', { length: 80 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    clientName: varchar('client_name', { length: 160 }).notNull(),
    businessType: varchar('business_type', { length: 120 }),
    status: varchar('status', { length: 16 }).$type<PitchStatus>().notNull().default('draft'),
    theme: jsonb('theme').$type<PitchTheme>().notNull().default({}),
    blocks: jsonb('blocks').$type<PitchBlock[]>().notNull().default([]),
    /** A whole HTML page (built on Claude, ChatGPT…); when set it is shown instead of the blocks. */
    html: text('html'),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** Opens of the public link by people who are not signed in (one per visitor per 30 minutes). */
    viewCount: integer('view_count').notNull().default(0),
    firstViewedAt: timestamp('first_viewed_at', { withTimezone: true }),
    lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('pitches_slug_idx').on(table.slug),
    index('pitches_org_list_idx').on(table.organizationId, table.deletedAt, table.updatedAt),
  ],
);

export type Pitch = typeof pitches.$inferSelect;

/** Reading time per section of one visit: key → label, active ms, place on the page. */
export type PitchSessionSections = Record<string, { label: string; ms: number; o: number }>;
export type PitchSessionClick = { label: string; section: string | null; t: number };

/**
 * One visit to a public pitch link (signed-in team members are not tracked). The page sends
 * running totals every few seconds, so each beacon overwrites the visit's numbers.
 */
export const pitchSessions = pgTable(
  'pitch_sessions',
  {
    /** Made by the visitor's browser. */
    id: uuid('id').primaryKey(),
    pitchId: uuid('pitch_id')
      .notNull()
      .references(() => pitches.id, { onDelete: 'cascade' }),
    /** Random id kept in the visitor's browser: the same person across visits. */
    visitorId: varchar('visitor_id', { length: 40 }).notNull(),
    device: varchar('device', { length: 16 }),
    referrer: varchar('referrer', { length: 200 }),
    /** Time the page was on screen with the visitor active (idle over 30 s does not count). */
    activeMs: integer('active_ms').notNull().default(0),
    /** Deepest scroll, 0–100. */
    maxScroll: smallint('max_scroll').notNull().default(0),
    sections: jsonb('sections').$type<PitchSessionSections>().notNull().default({}),
    clicks: jsonb('clicks').$type<PitchSessionClick[]>().notNull().default([]),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('pitch_sessions_pitch_idx').on(table.pitchId, table.startedAt)],
);

export type PitchSession = typeof pitchSessions.$inferSelect;
