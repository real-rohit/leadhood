import { pgTable, uuid, varchar, timestamp, integer, index, uniqueIndex, jsonb } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import { catalogs } from './products.js';

/** Per-product running totals of one visit. */
export type CatalogSessionProducts = Record<string, { ms: number; opens: number; media: number }>;
export type CatalogSessionActions = { share?: number; print?: number };

/**
 * One tracked link per send (Inbox, MCP, manual). The token in `?r=` ties a visit to the lead,
 * conversation and sender it was sent to. The plain `/catalog/<slug>` link stays anonymous.
 */
export const catalogShareLinks = pgTable(
  'catalog_share_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    catalogId: uuid('catalog_id')
      .notNull()
      .references(() => catalogs.id, { onDelete: 'cascade' }),
    token: varchar('token', { length: 24 }).notNull(),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    conversationId: uuid('conversation_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** inbox | mcp | manual */
    source: varchar('source', { length: 16 }).notNull().default('inbox'),
    /** Visits through this link. */
    openCount: integer('open_count').notNull().default(0),
    firstOpenedAt: timestamp('first_opened_at', { withTimezone: true }),
    lastOpenedAt: timestamp('last_opened_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('catalog_share_links_token_idx').on(table.token),
    index('catalog_share_links_catalog_idx').on(table.catalogId, table.createdAt),
    index('catalog_share_links_lead_idx').on(table.leadId),
  ],
);

/** One row per catalogue visit; every beacon overwrites the running totals (no per-event rows). */
export const catalogSessions = pgTable(
  'catalog_sessions',
  {
    /** Made by the visitor's browser. */
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    catalogId: uuid('catalog_id')
      .notNull()
      .references(() => catalogs.id, { onDelete: 'cascade' }),
    shareLinkId: uuid('share_link_id').references(() => catalogShareLinks.id, { onDelete: 'set null' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    /** The lead timeline row kept up to date for this visit. */
    leadActivityId: uuid('lead_activity_id'),
    visitorId: varchar('visitor_id', { length: 40 }).notNull(),
    device: varchar('device', { length: 16 }),
    referrer: varchar('referrer', { length: 200 }),
    activeMs: integer('active_ms').notNull().default(0),
    products: jsonb('products').$type<CatalogSessionProducts>().notNull().default({}),
    searches: jsonb('searches').$type<string[]>().notNull().default([]),
    categories: jsonb('categories').$type<string[]>().notNull().default([]),
    actions: jsonb('actions').$type<CatalogSessionActions>().notNull().default({}),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('catalog_sessions_catalog_idx').on(table.catalogId, table.startedAt),
    index('catalog_sessions_lead_idx').on(table.leadId, table.startedAt),
    index('catalog_sessions_org_idx').on(table.organizationId, table.startedAt),
  ],
);

export type CatalogShareLink = typeof catalogShareLinks.$inferSelect;
export type CatalogSession = typeof catalogSessions.$inferSelect;
