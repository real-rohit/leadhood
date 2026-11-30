import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import { sitePages, sites, type SiteDomainState } from './sites.js';

/** Field kinds a website form can ask for. */
export type SiteFormFieldType =
  | 'text'
  | 'textarea'
  | 'email'
  | 'phone'
  | 'number'
  | 'select'
  | 'checkbox'
  | 'date';

/**
 * Where an answer goes on the lead: a lead column, the message, a Lead Field (`field:<key>`),
 * or nowhere ('none': kept on the submission and in the lead's website answers).
 */
export type SiteFormFieldMap =
  | 'name'
  | 'phone'
  | 'email'
  | 'company'
  | 'message'
  | 'none'
  | `field:${string}`;

export interface SiteFormField {
  /** Stable key of the answer (letters, numbers, underscores). */
  key: string;
  label: string;
  type: SiteFormFieldType;
  required: boolean;
  placeholder?: string;
  help?: string;
  /** For 'select'. */
  options?: string[];
  mapTo: SiteFormFieldMap;
}

export interface SiteFormSettings {
  submitLabel?: string;
  /** Shown after sending (the tenant's own words). */
  thankYouMessage?: string;
  /** Instead of the message, open this address (http(s) URL or a site path). */
  redirectUrl?: string;
}

export interface SiteFormRouting {
  /** Lead source of new leads (default 'website'). */
  source?: string;
  /** Free label kept on the lead ("Diwali hoarding"), e.g. for routing rules and reports. */
  sourceLabel?: string;
  tags?: string[];
  stageId?: string;
  /** 'rules' (default): the org's Lead Routing Rules decide; 'agent': always this agent. */
  assign?: 'rules' | 'agent';
  agentId?: string;
  autoWhatsapp?: { enabled: boolean; text?: string };
  autoEmail?: { enabled: boolean; subject?: string; text?: string };
}

/** A lead form on the org's website (several per site), placed on pages with a `form` block. */
export const siteForms = pgTable(
  'site_forms',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<'active' | 'archived'>()
      .notNull()
      .default('active'),
    fields: jsonb('fields').$type<SiteFormField[]>().notNull().default([]),
    settings: jsonb('settings').$type<SiteFormSettings>().notNull().default({}),
    routing: jsonb('routing').$type<SiteFormRouting>().notNull().default({}),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('site_forms_site_idx').on(table.siteId)],
);

export interface SiteFormUtm {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

/** One sent form (spam is dropped, never stored). */
export const siteFormSubmissions = pgTable(
  'site_form_submissions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    formId: uuid('form_id').references(() => siteForms.id, {
      onDelete: 'set null',
    }),
    pageId: uuid('page_id').references(() => sitePages.id, {
      onDelete: 'set null',
    }),
    path: varchar('path', { length: 200 }).notNull().default('/'),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    /** new: a lead was made; existing: the phone/email already had a lead. */
    outcome: varchar('outcome', { length: 16 })
      .$type<'new' | 'existing'>()
      .notNull()
      .default('new'),
    answers: jsonb('answers')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    utm: jsonb('utm').$type<SiteFormUtm>().notNull().default({}),
    /** Auto replies sent (whatsapp / email) or why not. */
    replies: jsonb('replies')
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    host: varchar('host', { length: 255 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('site_form_submissions_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('site_form_submissions_form_created_idx').on(
      table.formId,
      table.createdAt,
    ),
  ],
);

/**
 * More domains for the org's site, beyond sites.custom_domain (its main one). A domain can open
 * one landing page at its root (offer.company.com → /diwali-offer).
 */
export const siteDomains = pgTable(
  'site_domains',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    siteId: uuid('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    domain: varchar('domain', { length: 255 }).notNull().unique(),
    state: jsonb('state').$type<SiteDomainState>().notNull().default({}),
    pageId: uuid('page_id').references(() => sitePages.id, {
      onDelete: 'set null',
    }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('site_domains_site_idx').on(table.siteId)],
);

export type SiteFormRow = typeof siteForms.$inferSelect;
export type SiteFormSubmissionRow = typeof siteFormSubmissions.$inferSelect;
export type SiteDomainRow = typeof siteDomains.$inferSelect;
