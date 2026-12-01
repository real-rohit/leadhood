import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Chats, leads and tasks hidden because their phone is one of the org's own numbers (member,
 * WhatsApp or extra number). One row per hidden item, so the hide can be traced and undone: when
 * the number is no longer on any org list, the items it hid come back (restored_at is set).
 */
export const orgPhoneHiddenItems = pgTable(
  'org_phone_hidden_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** conversation | lead | task */
    entityType: varchar('entity_type', { length: 16 }).notNull(),
    entityId: uuid('entity_id').notNull(),
    /** The org number that matched: 10 digits (any country) or the full number with country code. */
    phoneKey: varchar('phone_key', { length: 20 }).notNull(),
    /** Leads only: is_open before the hide. */
    wasOpen: boolean('was_open'),
    /** What made it an org number: member number, WhatsApp number, extra number, cleanup. */
    source: varchar('source', { length: 32 }),
    hiddenById: uuid('hidden_by_id').references(() => users.id, { onDelete: 'set null' }),
    /** Same value written to the item's deleted_at, so a later manual delete is never undone. */
    hiddenAt: timestamp('hidden_at', { withTimezone: true }).notNull(),
    restoredAt: timestamp('restored_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('org_phone_hidden_items_open_idx')
      .on(table.organizationId, table.phoneKey)
      .where(sql`${table.restoredAt} IS NULL`),
  ],
);
