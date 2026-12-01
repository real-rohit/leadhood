import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  boolean,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { whatsappInstances } from './whatsapp.js';

/**
 * Template offers (§10ak) — the new-architecture replacement for "DoubleTick template →
 * process_template_triggers → process goal text". When a customer replies to a broadcast
 * template, the matching active offer's brief (stock, prices, how to answer) is given to the AI
 * as authorized facts. No process/goal engine involved.
 */
export const templateOffers = pgTable(
  'template_offers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** NULL = applies to this template on every WhatsApp number of the org. */
    whatsappInstanceId: uuid('whatsapp_instance_id').references(
      () => whatsappInstances.id,
      { onDelete: 'cascade' },
    ),
    templateName: varchar('template_name', { length: 255 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    /** Verified facts + answering instructions, written by the business. */
    brief: text('brief').notNull(),
    /** Optional catalog products this offer is about. */
    productIds: jsonb('product_ids').$type<string[]>().notNull().default([]),
    isActive: boolean('is_active').notNull().default(true),
    /** After this, the offer is ignored — stale prices are never quoted. */
    validUntil: timestamp('valid_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('template_offers_org_template_idx').on(table.organizationId, table.templateName),
    // One offer per template per number, and one org-wide (NULL instance) offer per template.
    uniqueIndex('template_offers_org_instance_template_uidx')
      .on(table.organizationId, table.whatsappInstanceId, table.templateName)
      .where(sql`${table.whatsappInstanceId} IS NOT NULL`),
    uniqueIndex('template_offers_org_template_all_numbers_uidx')
      .on(table.organizationId, table.templateName)
      .where(sql`${table.whatsappInstanceId} IS NULL`),
  ],
);
