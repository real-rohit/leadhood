import {
  pgTable,
  uuid,
  varchar,
  text,
  decimal,
  boolean,
  timestamp,
  jsonb,
  integer,
  date,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import type {
  DocumentKind,
  DocumentSettingsValue,
  DocumentTemplateConfig,
  ProformaData,
  ProformaSnapshot,
  ProformaStatus,
  ProformaTotals,
  PackingTotals,
} from '../../../modules/documents/document.types.js';

/** Seller profile printed on every PI / packing list (one row per org, owner/admin edits). */
export const orgDocumentSettings = pgTable('org_document_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  value: jsonb('value').$type<DocumentSettingsValue>().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

/** "Domestic PI", "Export PI", "Packing list" … each org builds its own. */
export const documentTemplates = pgTable(
  'document_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).$type<DocumentKind>().notNull().default('proforma'),
    name: varchar('name', { length: 120 }).notNull(),
    isDefault: boolean('is_default').default(false).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    config: jsonb('config').$type<DocumentTemplateConfig>().notNull(),
    version: integer('version').default(1).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('document_templates_org_idx').on(t.organizationId, t.kind)],
);

/** Atomic counter per template series and financial year. */
export const documentNumberSeries = pgTable(
  'document_number_series',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    seriesKey: varchar('series_key', { length: 120 }).notNull(),
    period: varchar('period', { length: 16 }).notNull(),
    lastNumber: integer('last_number').default(0).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.seriesKey, t.period] })],
);

export const proformaInvoices = pgTable(
  'proforma_invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    templateId: uuid('template_id').references(() => documentTemplates.id, {
      onDelete: 'set null',
    }),
    kind: varchar('kind', { length: 32 }).$type<DocumentKind>().notNull().default('proforma'),
    /** Packing list → the PI it belongs to. */
    sourceProformaId: uuid('source_proforma_id'),
    /** Null while draft; given on first generate and kept across revisions' own numbers. */
    number: varchar('number', { length: 80 }),
    status: varchar('status', { length: 32 }).$type<ProformaStatus>().notNull().default('draft'),
    version: integer('version').default(1).notNull(),
    /** The version this one replaced. */
    parentId: uuid('parent_id'),
    currency: varchar('currency', { length: 8 }).notNull().default('INR'),
    issueDate: date('issue_date'),
    validUntil: date('valid_until'),
    data: jsonb('data').$type<ProformaData>().notNull(),
    totals: jsonb('totals').$type<ProformaTotals | PackingTotals>(),
    grandTotal: decimal('grand_total', { precision: 16, scale: 2 }).default('0').notNull(),
    receivedTotal: decimal('received_total', { precision: 16, scale: 2 }).default('0').notNull(),
    snapshot: jsonb('snapshot').$type<ProformaSnapshot>(),
    pdfKey: text('pdf_key'),
    /** Random token for the buyer's public view / accept link. */
    publicToken: varchar('public_token', { length: 64 }),
    approvalReasons: jsonb('approval_reasons').$type<string[]>().default([]).notNull(),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    viewedAt: timestamp('viewed_at', { withTimezone: true }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    /** link | po_upload | agent */
    acceptedVia: varchar('accepted_via', { length: 32 }),
    acceptedByName: varchar('accepted_by_name', { length: 255 }),
    poKey: text('po_key'),
    statusNote: text('status_note'),
    chainSubmissionId: uuid('chain_submission_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('proforma_invoices_org_idx').on(t.organizationId, t.createdAt),
    index('proforma_invoices_lead_idx').on(t.leadId),
    index('proforma_invoices_status_idx').on(t.organizationId, t.status),
    uniqueIndex('proforma_invoices_public_token_idx').on(t.publicToken),
  ],
);

export const proformaPayments = pgTable(
  'proforma_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    proformaId: uuid('proforma_id')
      .notNull()
      .references(() => proformaInvoices.id, { onDelete: 'cascade' }),
    amount: decimal('amount', { precision: 16, scale: 2 }).notNull(),
    receivedOn: date('received_on').notNull(),
    /** bank | upi | cash | cheque | tt | other */
    mode: varchar('mode', { length: 32 }).notNull().default('bank'),
    reference: varchar('reference', { length: 255 }),
    note: text('note'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('proforma_payments_pi_idx').on(t.proformaId)],
);

/** Platform-wide HSN/SAC directory, imported from the GST portal's Excel download. */
export const hsnMaster = pgTable(
  'hsn_master',
  {
    code: varchar('code', { length: 8 }).primaryKey(),
    description: text('description').notNull(),
    /** hsn (goods) | sac (services) */
    kind: varchar('kind', { length: 8 }).notNull().default('hsn'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
);

/** The org's own GST rate per HSN code. Rates are never fetched automatically. */
export const orgHsnRates = pgTable(
  'org_hsn_rates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 8 }).notNull(),
    description: text('description'),
    taxRatePct: decimal('tax_rate_pct', { precision: 5, scale: 2 }).notNull(),
    effectiveFrom: date('effective_from').notNull(),
    note: text('note'),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('org_hsn_rates_unique').on(t.organizationId, t.code, t.effectiveFrom),
  ],
);
