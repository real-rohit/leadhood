import {
  pgTable,
  uuid,
  timestamp,
  varchar,
  text,
  decimal,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';

/**
 * Thin person record for polished Customers list + stable identity by phone.
 * Deals live on `leads`; purchase history on `customer_purchases` (defined in leads.ts
 * to avoid circular schema imports).
 */
export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    phone: varchar('phone', { length: 50 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }),
    company: varchar('company', { length: 255 }),
    firstWonAt: timestamp('first_won_at', { withTimezone: true }),
    lastWonAt: timestamp('last_won_at', { withTimezone: true }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('customers_org_phone_uidx')
      .on(table.organizationId, table.phone)
      .where(sql`${table.deletedAt} IS NULL`),
    index('customers_org_last_won_idx').on(
      table.organizationId,
      table.lastWonAt,
    ),
    index('customers_org_name_idx').on(table.organizationId, table.name),
  ],
);

export interface CustomerPurchaseProduct {
  productId?: string | null;
  name?: string | null;
  quantity?: number | null;
  [key: string]: unknown;
}
