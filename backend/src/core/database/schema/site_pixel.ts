import { index, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Meta pixel on hosted pages (package M5, migration 0476). Settings per business (no row = off) and
 * our own count of what the pixel fired, with the server copy's status. Both tables have row-level
 * security: read and write them inside `withOrg` (modules/sales/sales-db.util.ts).
 */
export const sitePixelSettings = pgTable('site_pixel_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: uuid('updated_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sitePixelEvents = pgTable(
  'site_pixel_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    pageKind: varchar('page_kind', { length: 16 }).$type<'site' | 'catalog' | 'pitch'>().notNull(),
    pageRef: varchar('page_ref', { length: 255 }).notNull(),
    path: varchar('path', { length: 500 }),
    eventName: varchar('event_name', { length: 32 }).notNull(),
    eventId: varchar('event_id', { length: 80 }).notNull(),
    datasetId: varchar('dataset_id', { length: 32 }),
    contentIds: jsonb('content_ids').$type<string[]>().notNull().default([]),
    fbp: varchar('fbp', { length: 120 }),
    fbc: varchar('fbc', { length: 600 }),
    userAgent: varchar('user_agent', { length: 500 }),
    ip: varchar('ip', { length: 64 }),
    url: varchar('url', { length: 1000 }),
    /** pending → sent / failed / skipped (no server copy); crm = a Lead the CRM's own events send. */
    serverStatus: varchar('server_status', { length: 16 })
      .$type<'pending' | 'sent' | 'failed' | 'skipped' | 'crm'>()
      .notNull()
      .default('pending'),
    serverError: varchar('server_error', { length: 500 }),
    serverAt: timestamp('server_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('site_pixel_events_event_uq').on(t.organizationId, t.eventId),
    index('site_pixel_events_org_time_idx').on(t.organizationId, t.createdAt),
  ],
);
