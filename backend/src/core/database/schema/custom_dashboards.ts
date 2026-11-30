import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Custom dashboards: self-contained HTML pages a member builds on Claude / ChatGPT (or by hand)
 * and runs inside Leadhood. Data comes from the read-only MCP tools through the dashboard bridge.
 */
export const customDashboards = pgTable(
  'custom_dashboards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 160 }).notNull(),
    description: text('description'),
    /** Theme icon name (dashboard-icons.ts). Null = from a leading emoji in the name, else the default. */
    icon: varchar('icon', { length: 40 }),
    html: text('html').notNull(),
    /** claude | chatgpt | other — where the page was built (for the shim + UI hints). */
    source: varchar('source', { length: 24 }).notNull().default('other'),
    /** Roles that may open it. Empty = every member. owner/admin always can. */
    visibleToRoles: jsonb('visible_to_roles')
      .$type<string[]>()
      .notNull()
      .default([]),
    /** Members who may open it (one agent, or a few). Either list matching is enough; both empty = every member. */
    visibleToUserIds: jsonb('visible_to_user_ids')
      .$type<string[]>()
      .notNull()
      .default([]),
    pinned: boolean('pinned').notNull().default(false),
    /** Owner's folder for the list page (null = ungrouped). Free text; groups are just the names in use. */
    groupName: varchar('group_name', { length: 60 }),
    /** Also listed in the mobile app (off = web only). */
    showInApp: boolean('show_in_app').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [index('custom_dashboards_org_idx').on(table.organizationId)],
);

/** Every saved HTML, so an edit can be undone. */
export const customDashboardVersions = pgTable(
  'custom_dashboard_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dashboardId: uuid('dashboard_id')
      .notNull()
      .references(() => customDashboards.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    html: text('html').notNull(),
    note: varchar('note', { length: 255 }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('custom_dashboard_versions_uidx').on(
      table.dashboardId,
      table.version,
    ),
  ],
);

/** Small shared key-value store a dashboard page reads/writes (e.g. a rate master). */
export const customDashboardData = pgTable(
  'custom_dashboard_data',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    dashboardId: uuid('dashboard_id')
      .notNull()
      .references(() => customDashboards.id, { onDelete: 'cascade' }),
    collection: varchar('collection', { length: 120 }).notNull(),
    docId: varchar('doc_id', { length: 200 }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('custom_dashboard_data_uidx').on(
      table.dashboardId,
      table.collection,
      table.docId,
    ),
  ],
);
