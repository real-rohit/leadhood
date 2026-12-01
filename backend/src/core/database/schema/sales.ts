import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { customers } from './customers.js';
import { leads } from './leads.js';
import { opsForms } from './operations.js';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Sales ledger (package S1, modules/sales). One row per sale, not per lead.
 *
 * - `sales`: a sale with its lead (null = unlinked, S2 links it), customer, date, value and how sure
 *   the value is, items, salesperson, status and where it came from. Unique per source record so a
 *   proforma, trade deal or form entry is never counted twice.
 * - `sale_form_mappings`: per form, whether the owner marked it "records a sale" and which questions
 *   hold the customer, phone, items, quantity, rate, amount, date and salesperson.
 *
 * `customer_purchases` and `leads.value` stay as they were and are kept in step from here, so their
 * readers (lead funnel, Meta events, customer page) keep working.
 */

export const SALE_SOURCES = [
  'form_entry',
  'proforma',
  'trade_deal',
  'manual',
  'import',
] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

export const SALE_STATUSES = [
  'booked',
  'dispatched',
  'paid',
  'cancelled',
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const SALE_VALUE_STANDINGS = ['exact', 'estimated', 'missing'] as const;
export type SaleValueStanding = (typeof SALE_VALUE_STANDINGS)[number];

/** linked = has a lead; unlinked = waits for S2 (or a person) to link it. */
export type SaleLinkState = 'linked' | 'unlinked';

/** none = nothing to do; proposed = waiting for a person to mark the lead Won; applied; dismissed. */
export type SaleWinState = 'none' | 'proposed' | 'applied' | 'dismissed';

export interface SaleItem {
  productId?: string | null;
  /** Product or lot name as written. */
  name?: string | null;
  /** Lot / block / batch reference. */
  lotRef?: string | null;
  /** Product family (category) for grouping. */
  family?: string | null;
  quantity?: number | null;
  unit?: string | null;
  rate?: number | null;
  amount?: number | null;
}

export const sales = pgTable(
  'sales',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    linkState: varchar('link_state', { length: 16 })
      .$type<SaleLinkState>()
      .notNull()
      .default('unlinked'),
    saleDate: date('sale_date').notNull(),
    value: numeric('value', { precision: 16, scale: 2 }),
    currency: varchar('currency', { length: 8 }).notNull().default('INR'),
    valueStanding: varchar('value_standing', { length: 16 })
      .$type<SaleValueStanding>()
      .notNull()
      .default('missing'),
    paidAmount: numeric('paid_amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0'),
    items: jsonb('items').$type<SaleItem[]>().notNull().default([]),
    /** First item's family, kept for grouping totals. */
    productFamily: varchar('product_family', { length: 160 }),
    salespersonId: uuid('salesperson_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Salesperson as written in the source when it is not a member. */
    salespersonName: varchar('salesperson_name', { length: 255 }),
    status: varchar('status', { length: 16 })
      .$type<SaleStatus>()
      .notNull()
      .default('booked'),
    source: varchar('source', { length: 16 }).$type<SaleSource>().notNull(),
    /** Id of the source record (proforma, trade deal, form entry, lead for "mark as customer"). */
    sourceId: varchar('source_id', { length: 160 }).notNull(),
    customerName: varchar('customer_name', { length: 255 }),
    customerPhone: varchar('customer_phone', { length: 50 }),
    city: varchar('city', { length: 120 }),
    notes: text('notes'),
    winState: varchar('win_state', { length: 16 })
      .$type<SaleWinState>()
      .notNull()
      .default('none'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('sales_org_source_uq').on(
      t.organizationId,
      t.source,
      t.sourceId,
    ),
    index('sales_org_date_idx').on(t.organizationId, t.saleDate),
    index('sales_lead_idx').on(t.leadId),
    index('sales_customer_idx').on(t.customerId),
    index('sales_org_unlinked_idx')
      .on(t.organizationId, t.saleDate)
      .where(sql`${t.linkState} = 'unlinked'`),
    // S3 (0469): the confirm list and reminder.
    index('sales_org_to_confirm_idx')
      .on(t.organizationId, t.salespersonId, t.saleDate)
      .where(
        sql`${t.status} <> 'cancelled' AND ${t.valueStanding} IN ('estimated', 'missing')`,
      ),
  ],
);

/** Which question of a form holds each part of a sale (question keys). */
export interface SaleFormMapping {
  customerName?: string | null;
  phone?: string | null;
  product?: string | null;
  lotRef?: string | null;
  family?: string | null;
  quantity?: string | null;
  unit?: string | null;
  /** Fixed unit when no question holds it (e.g. "sqft"). */
  fixedUnit?: string | null;
  rate?: string | null;
  amount?: string | null;
  /** Question holding the currency (S3); else `fixedCurrency`, else the org default. */
  currency?: string | null;
  /** Currency of every entry when no question holds it (S3, e.g. "INR"). */
  fixedCurrency?: string | null;
  date?: string | null;
  salesperson?: string | null;
  city?: string | null;
  notes?: string | null;
  /** Status a new entry of this form gets (a dispatch form = dispatched). */
  status?: SaleStatus | null;
}

export const saleFormMappings = pgTable(
  'sale_form_mappings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id, { onDelete: 'cascade' }),
    recordsSale: boolean('records_sale').notNull().default(false),
    mapping: jsonb('mapping').$type<SaleFormMapping>().notNull().default({}),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('sale_form_mappings_org_form_uq').on(
      t.organizationId,
      t.formId,
    ),
  ],
);

export type SaleRow = typeof sales.$inferSelect;
export type SaleFormMappingRow = typeof saleFormMappings.$inferSelect;
