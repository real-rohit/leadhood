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
  date,
  numeric,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';

export const metaAdsConnections = pgTable(
  'meta_ads_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' })
      .unique(),
    enabled: boolean('enabled').notNull().default(false),
    adAccountId: varchar('ad_account_id', { length: 64 }),
    accessToken: text('access_token'),
    pageId: varchar('page_id', { length: 64 }),
    syncIntervalMinutes: integer('sync_interval_minutes')
      .notNull()
      .default(60),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    status: varchar('status', { length: 32 }).notNull().default('disconnected'),
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('meta_ads_connections_org_idx').on(table.organizationId),
  ],
);

export const metaAdAttributions = pgTable(
  'meta_ad_attributions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    metaLeadId: varchar('meta_lead_id', { length: 64 }),
    formId: varchar('form_id', { length: 64 }),
    adId: varchar('ad_id', { length: 64 }),
    adName: varchar('ad_name', { length: 512 }),
    campaignId: varchar('campaign_id', { length: 64 }),
    campaignName: varchar('campaign_name', { length: 512 }),
    adsetId: varchar('adset_id', { length: 64 }),
    adsetName: varchar('adset_name', { length: 512 }),
    phone: varchar('phone', { length: 50 }),
    source: varchar('source', { length: 32 }).notNull().default('lead_ads'),
    createdTime: timestamp('created_time', { withTimezone: true }),
    rawPayload: jsonb('raw_payload')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /** Page the lead form belongs to (leadgen webhook / poll). */
    pageId: varchar('page_id', { length: 64 }),
    /** Lead quality for CAPI and reports: duplicate, invalidPhone, test, organic, internalPhone, noContact. */
    qualityFlags: jsonb('quality_flags')
      .$type<Record<string, boolean>>()
      .default({})
      .notNull(),
    /** Form lead → CRM lead result: created | merged | skipped. Null = only matched by the old poll. */
    ingestStatus: varchar('ingest_status', { length: 24 }),
    ingestReason: varchar('ingest_reason', { length: 64 }),
    /** webhook | poll | backfill */
    ingestSource: varchar('ingest_source', { length: 16 }),
    ingestedAt: timestamp('ingested_at', { withTimezone: true }),
    /** Lead form auto-reply: queued | skipped | failed. */
    autoReplyStatus: varchar('auto_reply_status', { length: 24 }),
    autoReplyError: text('auto_reply_error'),
    /**
     * Extra facts kept apart from Meta's raw payload: `messaging` { channel, pageId, userId } for a
     * Messenger / Instagram ad chat, `web` { fbc, fbp, fbclid, utm…, url, userAgent, ip } for a
     * website lead, `quality` { test, duplicate, spam } lead-quality flags.
     */
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('meta_ad_attributions_org_meta_lead_uidx').on(
      table.organizationId,
      table.metaLeadId,
    ),
    index('meta_ad_attributions_org_idx').on(table.organizationId),
    index('meta_ad_attributions_lead_idx').on(table.leadId),
    index('meta_ad_attributions_ad_idx').on(table.organizationId, table.adId),
    index('meta_ad_attributions_campaign_idx').on(
      table.organizationId,
      table.campaignId,
    ),
    index('meta_ad_attributions_phone_idx').on(
      table.organizationId,
      table.phone,
    ),
    index('meta_ad_attributions_created_time_idx').on(
      table.organizationId,
      table.createdTime,
    ),
  ],
);

export const metaAdInsightsDaily = pgTable(
  'meta_ad_insights_daily',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    date: date('date').notNull(),
    level: varchar('level', { length: 16 }).notNull(),
    objectId: varchar('object_id', { length: 64 }).notNull(),
    objectName: varchar('object_name', { length: 512 }),
    spend: numeric('spend', { precision: 14, scale: 2 }).notNull().default('0'),
    impressions: integer('impressions').notNull().default(0),
    clicks: integer('clicks').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('meta_ad_insights_daily_uidx').on(
      table.organizationId,
      table.date,
      table.level,
      table.objectId,
    ),
    index('meta_ad_insights_daily_org_date_idx').on(
      table.organizationId,
      table.date,
    ),
  ],
);

/** Conversions API events sent to Meta: one per lead, channel and milestone (orders: one per order). */
export const metaCapiEvents = pgTable(
  'meta_capi_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    channel: varchar('channel', { length: 16 }).notNull(),
    /** lead | qualified | visit | purchase | lost, or checkout:<order> / purchase:<order> / payment:<id>. */
    milestone: varchar('milestone', { length: 96 }).notNull(),
    eventName: varchar('event_name', { length: 64 }).notNull(),
    eventTime: timestamp('event_time', { withTimezone: true }).notNull(),
    /** Value sent with the event (PI total / payment amount), in `currency`. */
    value: numeric('value', { precision: 16, scale: 2 }),
    currency: varchar('currency', { length: 8 }),
    status: varchar('status', { length: 16 }).notNull().default('sent'),
    attempts: integer('attempts').notNull().default(1),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** M0: the sales-ledger sale behind a Purchase (null for stage / PI events). */
    saleId: uuid('sale_id'),
    /** M0: the lead whose ad click the event used, when it is not this lead (same person). */
    originLeadId: uuid('origin_lead_id'),
    /** M0: the event_id sent to Meta (stable per sale / per person-click and stage). */
    eventId: varchar('event_id', { length: 160 }),
    /** M0: exact | estimated, for a Purchase from the sales ledger. */
    valueStanding: varchar('value_standing', { length: 16 }),
    /** M0: identifier kinds sent with the event (lead_id, ctwa_clid, ph, em, fn, ln, external_id, country…), never values. */
    matchKeys: jsonb('match_keys').$type<string[]>().default([]).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('meta_capi_events_lead_uidx').on(
      table.organizationId,
      table.leadId,
      table.channel,
      table.milestone,
    ),
    index('meta_capi_events_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);

/**
 * M0: which ad click a lead's outcomes are reported to Meta with (one row per lead). own = its own
 * attribution; linked = another lead of the same person (rule says how it was found); click_unknown =
 * an ad chat that came without a click id (counted, not sendable by click id). Migration 0471, RLS.
 */
export type MetaSignalAttributionKind = 'own' | 'linked' | 'click_unknown';
export type MetaSignalLinkRule = 'same_lead' | 'merged' | 'previous_deal' | 'same_customer' | 'same_phone';
export const metaSignalAttribution = pgTable(
  'meta_signal_attribution',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).$type<MetaSignalAttributionKind>().notNull(),
    rule: varchar('rule', { length: 24 }).$type<MetaSignalLinkRule>(),
    originLeadId: uuid('origin_lead_id').references(() => leads.id, { onDelete: 'set null' }),
    originAttributionId: uuid('origin_attribution_id').references(() => metaAdAttributions.id, {
      onDelete: 'set null',
    }),
    clickAt: timestamp('click_at', { withTimezone: true }),
    adId: varchar('ad_id', { length: 64 }),
    reason: varchar('reason', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('meta_signal_attribution_lead_uq').on(table.organizationId, table.leadId),
    index('meta_signal_attribution_org_kind_idx').on(table.organizationId, table.kind),
    index('meta_signal_attribution_origin_idx').on(table.originLeadId),
  ],
);

/** Meta 360 C7: what the owner wants said to leads of one campaign / ad set / ad. */
export type MetaAdPlaybookLevel = 'campaign' | 'adset' | 'ad';
export const META_AD_PLAYBOOK_LEVELS: MetaAdPlaybookLevel[] = ['campaign', 'adset', 'ad'];

export const metaAdPlaybooks = pgTable(
  'meta_ad_playbooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    level: varchar('level', { length: 16 }).$type<MetaAdPlaybookLevel>().notNull(),
    /** Meta campaign / ad set / ad id. */
    objectId: varchar('object_id', { length: 64 }).notNull(),
    objectName: varchar('object_name', { length: 512 }),
    /** What the ad sells, in the owner's words. */
    product: varchar('product', { length: 300 }),
    offer: text('offer'),
    priceRange: varchar('price_range', { length: 300 }),
    /** How to talk to these leads: first reply, questions to ask, what to push. */
    playbook: text('playbook'),
    enabled: boolean('enabled').notNull().default(true),
    createdById: uuid('created_by_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('meta_ad_playbooks_org_object_uidx').on(
      table.organizationId,
      table.level,
      table.objectId,
    ),
  ],
);

export type MetaAdLeadBand = 'hot' | 'warm' | 'cold';
/** One line of "why this score": a stable key (for the app's own wording), points and English text. */
export type MetaAdLeadScoreReason = { key: string; points: number; text: string };

/** Meta 360 C7: hot / warm / cold score of an ad lead, from ad + chat signals. One row per lead. */
export const metaAdLeadScores = pgTable(
  'meta_ad_lead_scores',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    score: integer('score').notNull().default(0),
    band: varchar('band', { length: 8 }).$type<MetaAdLeadBand>().notNull().default('cold'),
    reasons: jsonb('reasons').$type<MetaAdLeadScoreReason[]>().default([]).notNull(),
    signals: jsonb('signals').$type<Record<string, any>>().default({}).notNull(),
    /** First time the lead became hot: routing rules and the "HighIntent" event fire once from it. */
    hotAt: timestamp('hot_at', { withTimezone: true }),
    computedAt: timestamp('computed_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('meta_ad_lead_scores_lead_uidx').on(table.leadId),
    index('meta_ad_lead_scores_org_band_idx').on(table.organizationId, table.band, table.score),
  ],
);
