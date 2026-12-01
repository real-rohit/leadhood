import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { customDashboards } from './custom_dashboards.js';

/**
 * Custom widgets (Widget Studio): small sandboxed HTML cards a business makes with AI (in the app
 * or from its own AI over MCP). They sit on the Desktop home, on a desk, or inside a dashboard,
 * and read / write data through the same bridge as custom dashboards (vq.call / vq.subscribe).
 */
export const customWidgets = pgTable(
  'custom_widgets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 80 }).notNull(),
    description: text('description'),
    /** Theme icon name (dashboard-icons.ts). */
    icon: varchar('icon', { length: 40 }),
    /** Accent: one of WIDGET_COLORS (a design-token family, never a hex). */
    color: varchar('color', { length: 24 }).notNull().default('navy'),
    html: text('html').notNull(),
    /** Sizes it supports, from small | medium | large | xlarge (the Desktop widget grid). */
    sizes: jsonb('sizes').$type<string[]>().notNull().default(['small', 'medium']),
    defaultSize: varchar('default_size', { length: 12 }).notNull().default('small'),
    /** MCP tools the widget calls (shown to the owner; the bridge still checks the viewer's role). */
    tools: jsonb('tools').$type<string[]>().notNull().default([]),
    /** The plain-words description it was generated from (last generation). */
    prompt: text('prompt'),
    /** draft = only Widget Studio sees it; published = in the gallery for the people it is for. */
    status: varchar('status', { length: 12 }).notNull().default('draft'),
    visibleToRoles: jsonb('visible_to_roles').$type<string[]>().notNull().default([]),
    visibleToUserIds: jsonb('visible_to_user_ids').$type<string[]>().notNull().default([]),
    /** Made from this dashboard ("make widgets from this dashboard" / the backfill). */
    sourceDashboardId: uuid('source_dashboard_id').references(() => customDashboards.id, {
      onDelete: 'set null',
    }),
    /** Stable key of the piece of the dashboard it came from (idempotent backfill). */
    sourceKey: varchar('source_key', { length: 80 }),
    version: integer('version').notNull().default(1),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('custom_widgets_org_idx').on(table.organizationId),
    index('custom_widgets_source_idx').on(table.sourceDashboardId),
  ],
);

/** Every saved HTML, so an edit or a regeneration can be undone. */
export const customWidgetVersions = pgTable(
  'custom_widget_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    widgetId: uuid('widget_id')
      .notNull()
      .references(() => customWidgets.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    html: text('html').notNull(),
    sizes: jsonb('sizes').$type<string[]>(),
    tools: jsonb('tools').$type<string[]>(),
    prompt: text('prompt'),
    note: varchar('note', { length: 255 }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('custom_widget_versions_uidx').on(table.widgetId, table.version)],
);
