import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  boolean,
  integer,
  text,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { whatsappInstances } from './whatsapp.js';
import { leads, leadStages } from './leads.js';
import { users } from './users.js';

export const indiamartConnections = pgTable(
  'indiamart_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' })
      .unique(),
    enabled: boolean('enabled').notNull().default(false),
    apiKey: varchar('api_key', { length: 512 }),
    webhookToken: varchar('webhook_token', { length: 255 }).notNull().unique(),
    lastPullAt: timestamp('last_pull_at', { withTimezone: true }),
    pullIntervalMinutes: integer('pull_interval_minutes').notNull().default(10),
    acceptedQueryTypes: jsonb('accepted_query_types')
      .$type<string[]>()
      .default(['W', 'B', 'P', 'BIZ', 'WA']),
    defaultStageId: uuid('default_stage_id').references(() => leadStages.id, {
      onDelete: 'set null',
    }),
    welcomeEnabled: boolean('welcome_enabled').notNull().default(false),
    welcomeWhatsappInstanceId: uuid('welcome_whatsapp_instance_id').references(
      () => whatsappInstances.id,
      { onDelete: 'set null' },
    ),
    welcomeMessageText: text('welcome_message_text'),
    welcomeTemplateName: varchar('welcome_template_name', { length: 255 }),
    welcomeTemplateLanguage: varchar('welcome_template_language', {
      length: 16,
    }),
    welcomeTemplateBodyVars: jsonb('welcome_template_body_vars')
      .$type<string[]>()
      .default([]),
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('indiamart_connections_org_idx').on(table.organizationId),
    index('indiamart_connections_webhook_token_idx').on(table.webhookToken),
  ],
);

export const indiamartLeads = pgTable(
  'indiamart_leads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    uniqueQueryId: varchar('unique_query_id', { length: 64 }).notNull(),
    queryType: varchar('query_type', { length: 16 }),
    payload: jsonb('payload').$type<Record<string, any>>().notNull().default({}),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    welcomeStatus: varchar('welcome_status', { length: 32 })
      .notNull()
      .default('skipped'),
    welcomeError: text('welcome_error'),
    source: varchar('source', { length: 32 }).notNull().default('push'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('indiamart_leads_org_query_uidx').on(
      table.organizationId,
      table.uniqueQueryId,
    ),
    index('indiamart_leads_org_idx').on(table.organizationId),
    index('indiamart_leads_lead_id_idx').on(table.leadId),
  ],
);

export type BuyLeadVerdict = 'buy' | 'skip';
/** decided → (buying → bought | failed); skipped decisions stay decided. */
export type BuyLeadStatus = 'decided' | 'buying' | 'bought' | 'failed';

/**
 * IndiaMART BuyLead buying (Leadhood Capture extension, modules/indiamart/buylead.service.ts):
 * one row per BuyLead card judged for an org — the card as read, the verdict (owner's filters or
 * the AI) and, once bought, who bought it and the lead it became after the CRM pull (type B).
 */
export const indiamartBuyleadDecisions = pgTable(
  'indiamart_buylead_decisions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The extension's key for the card (no offer id is shown on the page). */
    cardKey: varchar('card_key', { length: 200 }).notNull(),
    title: varchar('title', { length: 300 }).notNull(),
    city: varchar('city', { length: 120 }),
    state: varchar('state', { length: 120 }),
    /** The whole card as read (details, buyer info). */
    card: jsonb('card').$type<Record<string, unknown>>().notNull(),
    verdict: varchar('verdict', { length: 8 }).$type<BuyLeadVerdict>().notNull(),
    reason: text('reason'),
    /** filter = the owner's filters; ai = the AI. */
    decidedBy: varchar('decided_by', { length: 8 }).notNull(),
    status: varchar('status', { length: 12 }).$type<BuyLeadStatus>().notNull().default('decided'),
    /** auto = bought by the extension on its own; approve = a person pressed Buy. */
    buyMode: varchar('buy_mode', { length: 8 }),
    boughtById: uuid('bought_by_id').references(() => users.id, { onDelete: 'set null' }),
    buyingAt: timestamp('buying_at', { withTimezone: true }),
    boughtAt: timestamp('bought_at', { withTimezone: true }),
    failReason: text('fail_reason'),
    /** The CRM lead the bought BuyLead became (matched when the pull brings it in). */
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    matchedAt: timestamp('matched_at', { withTimezone: true }),
    /** A person approved buying this pick (web, app or the extension); the extension buys it next time it is on the page. */
    approvedById: uuid('approved_by_id').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('im_buylead_decisions_org_key_uidx').on(table.organizationId, table.cardKey),
    index('im_buylead_decisions_org_status_idx').on(table.organizationId, table.status, table.boughtAt),
    index('im_buylead_decisions_org_created_idx').on(table.organizationId, table.createdAt),
    index('im_buylead_decisions_org_approved_idx').on(table.organizationId, table.approvedAt),
  ],
);
