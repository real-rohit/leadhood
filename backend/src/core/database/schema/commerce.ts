import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  text,
  decimal,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';

/** One line of a cart. `retailerId` is the id the Meta catalog knows the product by (= CRM product id). */
export interface LeadCartItem {
  retailerId: string;
  /** CRM product, when the catalog id still matches one. */
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number | null;
  currency: string | null;
  unit?: string | null;
}

/** whatsapp_order = the customer pressed "Place order" in WhatsApp; manual = made by the team / AI. */
export type LeadCartSource = 'whatsapp_order' | 'manual';
/** open = waiting for the team; converted = a proforma invoice was made from it; cancelled = dropped. */
export type LeadCartStatus = 'open' | 'converted' | 'cancelled';

/**
 * A customer's order from chat (Meta 360 WS6): the products and quantities the customer picked in the
 * WhatsApp catalog, kept on the lead until the team turns it into a proforma invoice.
 */
export const leadCarts = pgTable(
  'lead_carts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id'),
    source: varchar('source', { length: 24 }).$type<LeadCartSource>().notNull().default('whatsapp_order'),
    status: varchar('status', { length: 24 }).$type<LeadCartStatus>().notNull().default('open'),
    /** WhatsApp message id of the order: one cart per order message. */
    providerMessageId: varchar('provider_message_id', { length: 255 }),
    catalogId: varchar('catalog_id', { length: 64 }),
    items: jsonb('items').$type<LeadCartItem[]>().notNull().default([]),
    /** What the customer typed with the order. */
    note: text('note'),
    currency: varchar('currency', { length: 8 }),
    total: decimal('total', { precision: 16, scale: 2 }).default('0').notNull(),
    /** The proforma invoice made from this cart. */
    proformaId: uuid('proforma_id'),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('lead_carts_lead_idx').on(t.organizationId, t.leadId, t.createdAt),
    index('lead_carts_status_idx').on(t.organizationId, t.status, t.createdAt),
    uniqueIndex('lead_carts_order_message_idx').on(t.organizationId, t.providerMessageId),
  ],
);
