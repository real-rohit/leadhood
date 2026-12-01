import { pgTable, uuid, varchar, text, timestamp, integer, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/** A party on a tax invoice (seller = Leadhood's legal entity, buyer = the paying workspace). */
export type InvoiceParty = {
  name: string;
  address?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
  email?: string | null;
  phone?: string | null;
};

/** GST tax invoices for Leadhood's own payments: plans, custom plans, AI top-ups (migration 0385). */
export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** VIQ/2026-27/0001 */
    number: varchar('number', { length: 32 }).notNull(),
    /** 2026-27 */
    financialYear: varchar('financial_year', { length: 7 }).notNull(),
    seq: integer('seq').notNull(),
    /** plan | custom | topup */
    kind: varchar('kind', { length: 12 }).notNull(),
    razorpayPaymentId: varchar('razorpay_payment_id', { length: 64 }).notNull(),
    description: text('description').notNull(),
    sac: varchar('sac', { length: 8 }).notNull(),
    taxablePaise: integer('taxable_paise').notNull(),
    cgstPaise: integer('cgst_paise').notNull().default(0),
    sgstPaise: integer('sgst_paise').notNull().default(0),
    igstPaise: integer('igst_paise').notNull().default(0),
    totalPaise: integer('total_paise').notNull(),
    /** INR | USD (migration 0448). The *_paise columns hold the smallest unit of this currency; a USD invoice has no GST. */
    currency: varchar('currency', { length: 3 }).notNull().default('INR'),
    seller: jsonb('seller').$type<InvoiceParty>().notNull(),
    buyer: jsonb('buyer').$type<InvoiceParty>().notNull(),
    pdfKey: text('pdf_key'),
    emailTo: text('email_to'),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    whatsappSentAt: timestamp('whatsapp_sent_at', { withTimezone: true }),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('billing_invoices_payment_uq').on(t.razorpayPaymentId),
    uniqueIndex('billing_invoices_number_uq').on(t.number),
    index('billing_invoices_org_idx').on(t.organizationId, t.issuedAt),
  ],
);
