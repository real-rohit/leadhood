import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  boolean,
  integer,
  index,
  jsonb,
  vector,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Marketing library: photos/videos with a name + description that the AI can
 * pick from and send to customers in followups and live replies.
 * Files live in the public products bucket under products/{org}/marketing/.
 */
export const marketingMaterials = pgTable(
  'marketing_materials',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description').notNull().default(''),
    mediaType: varchar('media_type', { length: 16 })
      .$type<'image' | 'video'>()
      .notNull(),
    url: text('url').notNull(),
    storageKey: varchar('storage_key', { length: 512 }),
    fileName: varchar('file_name', { length: 255 }),
    mimeType: varchar('mime_type', { length: 100 }),
    fileSize: integer('file_size'),
    /** Optional hints that steer the AI, e.g. "new lead", "Italian marble". */
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    isActive: boolean('is_active').notNull().default(true),
    sendCount: integer('send_count').notNull().default(0),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
    embedding: vector('embedding', { dimensions: 3072 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('marketing_materials_org_active_idx').on(
      table.organizationId,
      table.isActive,
    ),
  ],
);

export type MarketingMaterial = typeof marketingMaterials.$inferSelect;
