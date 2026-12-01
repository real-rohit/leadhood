import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import type {
  FollowupCampaignFilterSpec,
  FollowupCampaignLeadQuery,
} from './leads.js';

/**
 * Email marketing (docs/email/tenant-domains-email-marketing-plan.md §B), migration 0373.
 * Templates and campaigns are lists of typed blocks (modules/email-marketing/utils/email-blocks.util.ts),
 * stored as JSON and normalised on every write, like site pages.
 */
export type EmailBlock = { id: string; type: string } & Record<string, unknown>;

export type EmailAudienceSource = 'filter' | 'segment' | 'tag' | 'csv' | 'prospect_list';
/** standard = to leads / opted-in contacts; cold = to a Prospecting list, with the cold rules. */
export type EmailCampaignKind = 'standard' | 'cold';
/** A cold campaign's follow-up: sent afterDays after the previous mail when the person has not replied. */
export type EmailFollowupStep = { afterDays: number; subject: string; blocks: EmailBlock[] };
export type EmailConsentMode = 'opt_out' | 'opt_in_only';
export type EmailCampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'sending'
  | 'paused'
  | 'sent'
  | 'cancelled'
  | 'failed';
/** `sending` = claimed by a worker batch right now. */
export type EmailRecipientStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';
export type EmailEventType =
  | 'open'
  | 'click'
  | 'unsubscribe'
  | 'bounce'
  | 'complaint'
  | 'reply';

/** Per-org sender settings: footer identity (business name + postal address) and the send rate. */
export const emailMarketingSettings = pgTable('email_marketing_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  businessName: varchar('business_name', { length: 255 }),
  /** Physical / postal address printed in every campaign footer (anti-spam law). */
  postalAddress: text('postal_address'),
  footerNote: text('footer_note'),
  defaultFromAddressId: uuid('default_from_address_id'),
  /** Org-wide cap across all its campaigns. */
  sendRatePerMinute: integer('send_rate_per_minute').notNull().default(60),
  consentMode: varchar('consent_mode', { length: 16 })
    .$type<EmailConsentMode>()
    .notNull()
    .default('opt_out'),
  /** Cold email (Prospecting lists) is on for this org. Needs the owner's lawful-basis confirmation. */
  coldEnabled: boolean('cold_enabled').notNull().default(false),
  /** Who confirmed the org has a lawful basis to email its prospect lists, and when. */
  coldConfirmedBy: uuid('cold_confirmed_by'),
  coldConfirmedAt: timestamp('cold_confirmed_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const emailTemplates = pgTable(
  'email_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    subject: varchar('subject', { length: 255 }).notNull().default(''),
    preheader: varchar('preheader', { length: 255 }).notNull().default(''),
    blocks: jsonb('blocks').$type<EmailBlock[]>().notNull().default([]),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('email_templates_org_idx').on(t.organizationId)],
);

export const emailAudiences = pgTable(
  'email_audiences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    source: varchar('source', { length: 16 })
      .$type<EmailAudienceSource>()
      .notNull()
      .default('filter'),
    /** Classic lead list query (segmentId / tag / stage …), as follow-up campaigns store it. */
    leadQuery: jsonb('lead_query')
      .$type<FollowupCampaignLeadQuery>()
      .notNull()
      .default({}),
    filterSpec: jsonb('filter_spec')
      .$type<FollowupCampaignFilterSpec | null>()
      .default(null),
    /** Null = the org setting. */
    consentMode: varchar('consent_mode', { length: 16 }).$type<EmailConsentMode>(),
    /** prospect_list audiences: the Prospecting list (people with a usable email). Cold campaigns only. */
    prospectListId: uuid('prospect_list_id'),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('email_audiences_org_idx').on(t.organizationId)],
);

/** CSV-imported contacts of a `csv` audience (not leads). */
export const emailAudienceContacts = pgTable(
  'email_audience_contacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    audienceId: uuid('audience_id')
      .notNull()
      .references(() => emailAudiences.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: varchar('email', { length: 254 }).notNull(),
    name: varchar('name', { length: 255 }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    fields: jsonb('fields').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('email_audience_contacts_uq').on(t.audienceId, t.email),
    index('email_audience_contacts_org_idx').on(t.organizationId),
  ],
);

/**
 * Marketing consent per address: `unsubscribed` blocks every campaign of the org;
 * `subscribed` is the explicit opt-in that `opt_in_only` audiences need.
 */
export const emailContactPreferences = pgTable(
  'email_contact_preferences',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: varchar('email', { length: 254 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<'subscribed' | 'unsubscribed'>()
      .notNull(),
    /** csv_import | unsubscribe_link | one_click | manual | mcp … */
    source: varchar('source', { length: 32 }).notNull().default('manual'),
    campaignId: uuid('campaign_id'),
    reason: text('reason'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex('email_contact_preferences_uq').on(t.organizationId, t.email)],
);

export const emailCampaigns = pgTable(
  'email_campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<EmailCampaignStatus>()
      .notNull()
      .default('draft'),
    kind: varchar('kind', { length: 12 }).$type<EmailCampaignKind>().notNull().default('standard'),
    /** Cold campaigns: up to 2 follow-ups after the first mail. */
    steps: jsonb('steps').$type<EmailFollowupStep[]>().notNull().default([]),
    /** The goal the owner (or the AI) wrote it for. */
    goal: text('goal'),
    templateId: uuid('template_id').references(() => emailTemplates.id, {
      onDelete: 'set null',
    }),
    subject: varchar('subject', { length: 255 }).notNull().default(''),
    preheader: varchar('preheader', { length: 255 }).notNull().default(''),
    blocks: jsonb('blocks').$type<EmailBlock[]>().notNull().default([]),
    audienceId: uuid('audience_id').references(() => emailAudiences.id, {
      onDelete: 'set null',
    }),
    fromAddressId: uuid('from_address_id'),
    fromName: varchar('from_name', { length: 255 }),
    replyTo: varchar('reply_to', { length: 254 }),
    /** Links in the sent body, in order; click redirects only go to these. */
    links: jsonb('links').$type<string[]>().notNull().default([]),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    lastTestAt: timestamp('last_test_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** AI Employees v2: the employee that drafted it. Plain id. */
    createdByEmployeeId: uuid('created_by_employee_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('email_campaigns_org_idx').on(t.organizationId, t.createdAt),
    index('email_campaigns_status_idx').on(t.status),
  ],
);

export const emailCampaignRecipients = pgTable(
  'email_campaign_recipients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => emailCampaigns.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    email: varchar('email', { length: 254 }).notNull(),
    name: varchar('name', { length: 255 }),
    mergeData: jsonb('merge_data').$type<Record<string, string>>().notNull().default({}),
    /** Random id in the open pixel, click and unsubscribe links. */
    token: varchar('token', { length: 48 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<EmailRecipientStatus>()
      .notNull()
      .default('pending'),
    skipReason: varchar('skip_reason', { length: 32 }),
    error: text('error'),
    messageId: varchar('message_id', { length: 255 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    openCount: integer('open_count').notNull().default(0),
    clickedAt: timestamp('clicked_at', { withTimezone: true }),
    clickCount: integer('click_count').notNull().default(0),
    unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
    bouncedAt: timestamp('bounced_at', { withTimezone: true }),
    repliedAt: timestamp('replied_at', { withTimezone: true }),
    /** Cold campaigns: 0 = the first mail, 1–2 = follow-ups. */
    step: integer('step').notNull().default(0),
    /** Cold campaigns: when the next follow-up is due (null = none). */
    nextStepAt: timestamp('next_step_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('email_campaign_recipients_uq').on(t.campaignId, t.email),
    uniqueIndex('email_campaign_recipients_token_uq').on(t.token),
    index('email_campaign_recipients_status_idx').on(t.campaignId, t.status),
    index('email_campaign_recipients_org_sent_idx').on(t.organizationId, t.sentAt),
    index('email_campaign_recipients_message_idx').on(t.messageId),
  ],
);

export const emailCampaignEvents = pgTable(
  'email_campaign_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => emailCampaigns.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').references(() => emailCampaignRecipients.id, {
      onDelete: 'cascade',
    }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 16 }).$type<EmailEventType>().notNull(),
    url: text('url'),
    /** Apple Mail privacy / security scanners pre-fetch: counted apart. */
    machine: boolean('machine').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('email_campaign_events_campaign_idx').on(t.campaignId, t.type)],
);
