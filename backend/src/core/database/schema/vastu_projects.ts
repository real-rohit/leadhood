import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  index,
  jsonb,
  text,
  uniqueIndex,
  doublePrecision,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/** Card data for the projects list; recomputed by the client on every save. */
export type VastuSummary = {
  facing?: number | null;
  zone?: string | null;
  score?: number | null;
  issues?: number | null;
  sqft?: number | null;
  bhk?: number | null;
};

/**
 * Vastu Map drafts (opt-in module, organizations.settings.enabledModules.vastu).
 * `state` is the whole editor state without image bytes; images live in storage
 * under vastu/{org}/{project}/ and are referenced by key.
 */
export const vastuProjects = pgTable(
  'vastu_projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 160 }).notNull(),
    /** 'have' = uploaded plan, 'build' = generated from a drawn plot. */
    flow: varchar('flow', { length: 16 }).$type<'have' | 'build'>().notNull(),
    status: varchar('status', { length: 16 })
      .$type<'draft' | 'final'>()
      .notNull()
      .default('draft'),
    state: jsonb('state').$type<Record<string, unknown>>().notNull().default({}),
    summary: jsonb('summary').$type<VastuSummary>().notNull().default({}),
    planImageKey: varchar('plan_image_key', { length: 512 }),
    floorImageKeys: jsonb('floor_image_keys').$type<string[]>().notNull().default([]),
    thumbnailKey: varchar('thumbnail_key', { length: 512 }),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    /** Optimistic lock: every save sends the version it started from. */
    version: integer('version').notNull().default(1),
    /** Public read-only link (/vastu/view/{token}); null = not shared. */
    shareToken: text('share_token'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('vastu_projects_org_list_idx').on(
      table.organizationId,
      table.deletedAt,
      table.updatedAt,
    ),
    uniqueIndex('vastu_projects_share_token_idx').on(table.shareToken),
  ],
);

export type VastuProject = typeof vastuProjects.$inferSelect;
