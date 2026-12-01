import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  boolean,
  text,
  date,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Meta 360 WS4: a campaign made in Leadhood. `spec` is what the owner chose (objective, budget,
 * audience, creative); the Meta ids are filled when it is created on Meta (always PAUSED first).
 * status: draft → created (on Meta, paused) → published (running) | failed | archived.
 */
export const metaCampaignDrafts = pgTable(
  'meta_campaign_drafts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    /** whatsapp | instant_form | messenger | instagram_dm | catalog */
    objective: varchar('objective', { length: 24 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('draft'),
    spec: jsonb('spec').$type<Record<string, any>>().notNull().default({}),
    metaCampaignId: varchar('meta_campaign_id', { length: 64 }),
    metaAdsetId: varchar('meta_adset_id', { length: 64 }),
    metaCreativeId: varchar('meta_creative_id', { length: 64 }),
    metaAdId: varchar('meta_ad_id', { length: 64 }),
    currency: varchar('currency', { length: 8 }),
    error: text('error'),
    createdBy: uuid('created_by'),
    publishedBy: uuid('published_by'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('meta_campaign_drafts_org_idx').on(table.organizationId, table.updatedAt),
    index('meta_campaign_drafts_campaign_idx').on(table.organizationId, table.metaCampaignId),
  ],
);

/**
 * One optimiser recommendation per ad / ad set, kind and day: pause a loser, raise the budget of a
 * winner, refresh a tired creative. status: open → applied | dismissed | expired | failed.
 */
export const metaAdRecommendations = pgTable(
  'meta_ad_recommendations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    /** campaign | adset | ad */
    level: varchar('level', { length: 16 }).notNull(),
    objectId: varchar('object_id', { length: 64 }).notNull(),
    objectName: varchar('object_name', { length: 512 }),
    /** pause | raise_budget | refresh_creative | switch_goal (M1 goal proposal, never auto-applied) */
    kind: varchar('kind', { length: 24 }).notNull(),
    reason: varchar('reason', { length: 32 }).notNull(),
    /** One English line for people and AI clients. */
    detail: text('detail').notNull().default(''),
    metrics: jsonb('metrics').$type<Record<string, any>>().notNull().default({}),
    /** What applying it changes, e.g. { status: 'PAUSED' } or { budgetLevel, budgetObjectId, dailyBudget }. */
    proposed: jsonb('proposed').$type<Record<string, any>>().notNull().default({}),
    status: varchar('status', { length: 16 }).notNull().default('open'),
    auto: boolean('auto').notNull().default(false),
    appliedChangeId: uuid('applied_change_id'),
    appliedBy: uuid('applied_by'),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('meta_ad_recommendations_day_uidx').on(
      table.organizationId,
      table.objectId,
      table.kind,
      table.day,
    ),
    index('meta_ad_recommendations_org_status_idx').on(table.organizationId, table.status, table.createdAt),
    index('meta_ad_recommendations_org_kind_idx').on(table.organizationId, table.kind, table.status),
  ],
);

/**
 * Every change Leadhood made on a Meta campaign, ad set or ad (pause, resume, budget, publish), with
 * the values before and after so it can be undone.
 */
export const metaAdChanges = pgTable(
  'meta_ad_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    recommendationId: uuid('recommendation_id'),
    draftId: uuid('draft_id'),
    level: varchar('level', { length: 16 }).notNull(),
    objectId: varchar('object_id', { length: 64 }).notNull(),
    objectName: varchar('object_name', { length: 512 }),
    /** pause | resume | set_budget | publish | goal_copy (M1) | boost (M1, a boosted post) */
    action: varchar('action', { length: 24 }).notNull(),
    before: jsonb('before').$type<Record<string, any>>().notNull().default({}),
    after: jsonb('after').$type<Record<string, any>>().notNull().default({}),
    /** web | mcp | auto */
    source: varchar('source', { length: 16 }).notNull().default('web'),
    actorUserId: uuid('actor_user_id'),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    undoneBy: uuid('undone_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('meta_ad_changes_org_created_idx').on(table.organizationId, table.createdAt),
    index('meta_ad_changes_object_idx').on(table.organizationId, table.objectId),
    index('meta_ad_changes_object_action_idx').on(table.organizationId, table.objectId, table.action, table.createdAt),
  ],
);

export type MetaCampaignDraftRow = typeof metaCampaignDrafts.$inferSelect;
export type MetaAdRecommendationRow = typeof metaAdRecommendations.$inferSelect;
export type MetaAdChangeRow = typeof metaAdChanges.$inferSelect;
