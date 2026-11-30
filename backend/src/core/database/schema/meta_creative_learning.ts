import {
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Creative learning (package M3, modules/meta-ads/creative-learning). Migration 0475. Row-level
 * security on `app.current_org_id` (set per transaction by the module's `withOrg`).
 */
const tz = (name: string) => timestamp(name, { withTimezone: true });

/** How a tag is known: Meta / chat referral / Leadhood draft, read by a rule or model, or by a person. */
export type CreativeTagStanding = 'source' | 'ai' | 'person';

export type CreativeTagKey =
  | 'format'
  | 'destination'
  | 'product'
  | 'family'
  | 'hook'
  | 'hookType'
  | 'offer'
  | 'offerType'
  | 'language'
  | 'cta';

export interface CreativeTag {
  value: string | null;
  standing: CreativeTagStanding;
  /** Where it came from: graph, referral, draft, name_rule, text_rule, text_model, vision_model, person. */
  detail: string;
  confidence: number;
  /** Product id when the tag is `product`. */
  ref?: string | null;
  by?: string | null;
  at: string;
}

export type CreativeTags = Partial<Record<CreativeTagKey, CreativeTag>>;

export const metaAdCreatives = pgTable(
  'meta_ad_creatives',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    adId: varchar('ad_id', { length: 64 }).notNull(),
    adName: varchar('ad_name', { length: 512 }),
    adsetId: varchar('adset_id', { length: 64 }),
    adsetName: varchar('adset_name', { length: 512 }),
    campaignId: varchar('campaign_id', { length: 64 }),
    campaignName: varchar('campaign_name', { length: 512 }),
    creativeId: varchar('creative_id', { length: 64 }),
    status: varchar('status', { length: 24 }),
    headline: text('headline'),
    body: text('body'),
    mediaUrl: text('media_url'),
    thumbnailUrl: text('thumbnail_url'),
    /** Same picture or video = same key (Meta image hash / video id, else the media link). */
    mediaKey: varchar('media_key', { length: 128 }),
    /** Hash of the normalised hook + headline: near-identical texts share it. */
    textKey: varchar('text_key', { length: 64 }),
    draftId: uuid('draft_id'),
    tags: jsonb('tags').$type<CreativeTags>().default({}).notNull(),
    /** Which sources filled the row: graph, referral, lead_form, insights, draft. */
    sources: jsonb('sources').$type<string[]>().default([]).notNull(),
    firstSeenAt: tz('first_seen_at'),
    lastSeenAt: tz('last_seen_at'),
    taggedAt: tz('tagged_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('meta_ad_creatives_org_ad_uq').on(t.organizationId, t.adId),
    index('meta_ad_creatives_org_adset_idx').on(t.organizationId, t.adsetId),
  ],
);

export const metaCreativeWeekly = pgTable(
  'meta_creative_weekly',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    adId: varchar('ad_id', { length: 64 }).notNull(),
    weekStart: date('week_start').notNull(),
    spend: numeric('spend', { precision: 14, scale: 2 }).default('0').notNull(),
    impressions: integer('impressions').default(0).notNull(),
    reach: integer('reach'),
    frequency: numeric('frequency', { precision: 8, scale: 3 }),
    clicks: integer('clicks').default(0).notNull(),
    /** graph = Meta's weekly insights (with reach / frequency); insights = summed from the daily rows. */
    source: varchar('source', { length: 16 }).default('insights').notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('meta_creative_weekly_uq').on(
      t.organizationId,
      t.adId,
      t.weekStart,
    ),
  ],
);

export type CreativeProposalKind =
  'new_creative' | 'refresh' | 'pause' | 'variety';
export type CreativeProposalStatus =
  'open' | 'accepted' | 'dismissed' | 'expired';

export const metaCreativeProposals = pgTable(
  'meta_creative_proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    kind: varchar('kind', { length: 16 })
      .$type<CreativeProposalKind>()
      .notNull(),
    subjectKey: varchar('subject_key', { length: 160 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<CreativeProposalStatus>()
      .default('open')
      .notNull(),
    adId: varchar('ad_id', { length: 64 }),
    adsetId: varchar('adset_id', { length: 64 }),
    title: varchar('title', { length: 300 }).notNull(),
    reason: text('reason').notNull(),
    brief: jsonb('brief').$type<Record<string, any>>().default({}).notNull(),
    evidence: jsonb('evidence')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    claims: jsonb('claims').$type<Record<string, any>>().default({}).notNull(),
    /** template, or the model that wrote the copy. */
    writtenBy: varchar('written_by', { length: 64 }),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 })
      .default('0')
      .notNull(),
    draftId: uuid('draft_id'),
    decidedBy: uuid('decided_by'),
    decidedAt: tz('decided_at'),
    decisionNote: text('decision_note'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('meta_creative_proposals_uq').on(
      t.organizationId,
      t.kind,
      t.subjectKey,
      t.weekStart,
    ),
    index('meta_creative_proposals_org_status_idx').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
  ],
);

export const metaCreativeReports = pgTable(
  'meta_creative_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    report: jsonb('report').$type<Record<string, any>>().default({}).notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('meta_creative_reports_uq').on(t.organizationId, t.weekStart),
  ],
);

export const metaCreativeSettings = pgTable('meta_creative_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  settings: jsonb('settings')
    .$type<Record<string, unknown>>()
    .default({})
    .notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: tz('updated_at').defaultNow().notNull(),
});

export type MetaAdCreativeRow = typeof metaAdCreatives.$inferSelect;
export type MetaCreativeWeeklyRow = typeof metaCreativeWeekly.$inferSelect;
export type MetaCreativeProposalRow = typeof metaCreativeProposals.$inferSelect;
