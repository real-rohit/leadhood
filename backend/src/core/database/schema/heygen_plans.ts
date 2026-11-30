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
import { products } from './products.js';
import { marketingOffers } from './marketing_growth.js';
import { marketingVideos } from './marketing_videos.js';

export type HeygenPlanTopicSource = 'new_products' | 'tag' | 'topics' | 'offers';
export type HeygenPlanApprovalMode = 'approve' | 'auto';
export type HeygenPlanAspect = '9:16' | '16:9' | '1:1';
export type HeygenPlanLanguage = 'hinglish' | 'hindi' | 'english';
export type HeygenDraftStatus = 'pending' | 'approved' | 'rejected' | 'made' | 'failed';

/**
 * Automatic HeyGen avatar video plan (one per org): on the chosen days at the chosen time the
 * worker picks topics, writes scripts with the owner's instructions and saves drafts. The owner
 * approves each draft, or in 'auto' mode the video is made right away.
 */
export const heygenVideoPlans = pgTable(
  'heygen_video_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** 0 = Sunday … 6 = Saturday. */
    days: jsonb('days').$type<number[]>().notNull().default([1, 3, 5]),
    /** 'HH:mm' wall time in the plan's time zone. */
    time: varchar('time', { length: 5 }).notNull().default('10:00'),
    /** null = the organization's time zone. */
    timezone: varchar('timezone', { length: 64 }),
    videosPerRun: integer('videos_per_run').notNull().default(1),
    topicSource: varchar('topic_source', { length: 16 })
      .$type<HeygenPlanTopicSource>()
      .notNull()
      .default('new_products'),
    /** topicSource 'tag': products whose category, name or photo tags match this word. */
    tag: varchar('tag', { length: 80 }),
    /** topicSource 'topics': the owner's own topics, used in turn. */
    topics: jsonb('topics').$type<string[]>().notNull().default([]),
    /** Next topic to use from `topics` (wraps around). */
    topicCursor: integer('topic_cursor').notNull().default(0),
    lookId: varchar('look_id', { length: 200 }),
    /** null = the avatar's own voice. */
    voiceId: varchar('voice_id', { length: 200 }),
    language: varchar('language', { length: 16 })
      .$type<HeygenPlanLanguage>()
      .notNull()
      .default('hinglish'),
    seconds: integer('seconds').notNull().default(30),
    aspect: varchar('aspect', { length: 8 }).$type<HeygenPlanAspect>().notNull().default('9:16'),
    titlePrefix: varchar('title_prefix', { length: 40 }),
    /** The owner's own style rules for the script writer (max 2000 characters). */
    instructions: text('instructions'),
    approvalMode: varchar('approval_mode', { length: 8 })
      .$type<HeygenPlanApprovalMode>()
      .notNull()
      .default('approve'),
    /** Videos made from this plan per calendar month (org time zone), never more. */
    monthlyMaxVideos: integer('monthly_max_videos').notNull().default(8),
    /** Last time drafts were written for a slot (the claim that stops double runs). */
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastRunError: text('last_run_error'),
    /** 'auto' videos are made with this member's HeyGen access. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('heygen_video_plans_org_uq').on(table.organizationId)],
);

/** One script the plan wrote: waits for approval, then becomes a HeyGen video. */
export const heygenVideoDrafts = pgTable(
  'heygen_video_drafts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').references(() => heygenVideoPlans.id, { onDelete: 'set null' }),
    topicSource: varchar('topic_source', { length: 16 }).$type<HeygenPlanTopicSource>().notNull(),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'set null' }),
    offerId: uuid('offer_id').references(() => marketingOffers.id, { onDelete: 'set null' }),
    /** Product name, offer title or the owner's topic text. */
    topic: text('topic').notNull(),
    title: varchar('title', { length: 120 }).notNull(),
    script: text('script').notNull(),
    estimatedSeconds: integer('estimated_seconds').notNull().default(0),
    /** Numbers in the script not found in the CRM data: check before approving. */
    unverifiedNumbers: jsonb('unverified_numbers').$type<string[]>().notNull().default([]),
    status: varchar('status', { length: 12 }).$type<HeygenDraftStatus>().notNull().default('pending'),
    marketingVideoId: uuid('marketing_video_id').references(() => marketingVideos.id, {
      onDelete: 'set null',
    }),
    error: text('error'),
    /** null = written by the plan worker. */
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('heygen_video_drafts_org_status_idx').on(table.organizationId, table.status, table.createdAt),
    index('heygen_video_drafts_org_product_idx').on(table.organizationId, table.productId),
    index('heygen_video_drafts_org_offer_idx').on(table.organizationId, table.offerId),
  ],
);
