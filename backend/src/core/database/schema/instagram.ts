import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  pgEnum,
  jsonb,
  index,
  boolean,
  integer,
  date,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { encryptedToken } from './encrypted-token-column.js';

export const instagramInstanceStatusEnum = pgEnum('instagram_instance_status', [
  'PENDING',
  'CONNECTED',
  'DISCONNECTED',
  'ERROR',
]);

export const instagramInstances = pgTable(
  'instagram_instances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    appId: varchar('app_id', { length: 255 }),
    appSecret: varchar('app_secret', { length: 255 }),
    pageId: varchar('page_id', { length: 255 }),
    instagramAccountId: varchar('instagram_account_id', { length: 255 }),
    /** Encrypted at rest; reads give the plain token (see encrypted-token-column). */
    pageAccessToken: encryptedToken('page_access_token'),
    verifyToken: varchar('verify_token', { length: 255 }),
    status: instagramInstanceStatusEnum('status').notNull().default('PENDING'),
    aiMode: varchar('ai_mode', { length: 50 }).notNull().default('active'),
    followupsEnabled: boolean('followups_enabled').notNull().default(true),
    followupMaxPerHour: integer('followup_max_per_hour'),
    followupMinGapSeconds: integer('followup_min_gap_seconds'),
    followupMaxPerDay: integer('followup_max_per_day'),
    followupStartTime: varchar('followup_start_time', { length: 5 }),
    followupEndTime: varchar('followup_end_time', { length: 5 }),
    followupTimezone: varchar('followup_timezone', { length: 64 }),
    lastConnectedAt: timestamp('last_connected_at', { withTimezone: true }),
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('instagram_instances_org_idx').on(table.organizationId),
    // Webhook routing looks an account up by either id. Not unique: old data may hold one twice.
    index('instagram_instances_page_id_idx').on(table.pageId),
    index('instagram_instances_ig_account_id_idx').on(table.instagramAccountId),
  ],
);

export const instagramWebhookLogs = pgTable(
  'instagram_webhook_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pageId: varchar('page_id', { length: 255 }).notNull(),
    eventType: varchar('event_type', { length: 100 }).notNull(),
    payload: jsonb('payload').notNull(),
    processingStatus: varchar('processing_status', { length: 50 })
      .notNull()
      .default('pending'),
    error: varchar('error', { length: 65535 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('instagram_webhooks_page_id_idx').on(table.pageId),
    index('instagram_webhooks_status_idx').on(table.processingStatus),
  ],
);

/**
 * Instagram insights, synced daily from the Instagram API.
 * One row per account per day (UTC day as Meta reports it).
 */
export const instagramAccountDaily = pgTable(
  'instagram_account_daily',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instagramInstances.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    // Snapshot from /me at sync time (only set for the day the sync ran).
    followersCount: integer('followers_count'),
    followsCount: integer('follows_count'),
    mediaCount: integer('media_count'),
    // Daily totals from /me/insights.
    followerGain: integer('follower_gain'),
    reach: integer('reach'),
    views: integer('views'),
    accountsEngaged: integer('accounts_engaged'),
    totalInteractions: integer('total_interactions'),
    likes: integer('likes'),
    comments: integer('comments'),
    shares: integer('shares'),
    saves: integer('saves'),
    replies: integer('replies'),
    profileLinksTaps: integer('profile_links_taps'),
    raw: jsonb('raw').$type<Record<string, unknown>>().default({}),
    syncedAt: timestamp('synced_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('instagram_account_daily_instance_day_uidx').on(
      table.instanceId,
      table.day,
    ),
    index('instagram_account_daily_org_day_idx').on(
      table.organizationId,
      table.day,
    ),
  ],
);

/** One row per post (reel / photo / carousel) with its latest lifetime insights. */
export const instagramMedia = pgTable(
  'instagram_media',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instagramInstances.id, { onDelete: 'cascade' }),
    mediaId: varchar('media_id', { length: 64 }).notNull(),
    mediaType: varchar('media_type', { length: 32 }),
    productType: varchar('product_type', { length: 32 }),
    caption: text('caption'),
    permalink: varchar('permalink', { length: 1024 }),
    thumbnailUrl: text('thumbnail_url'),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    likes: integer('likes'),
    comments: integer('comments'),
    views: integer('views'),
    reach: integer('reach'),
    shares: integer('shares'),
    saves: integer('saves'),
    totalInteractions: integer('total_interactions'),
    follows: integer('follows'),
    profileVisits: integer('profile_visits'),
    avgWatchTimeMs: integer('avg_watch_time_ms'),
    raw: jsonb('raw').$type<Record<string, unknown>>().default({}),
    syncedAt: timestamp('synced_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('instagram_media_instance_media_uidx').on(
      table.instanceId,
      table.mediaId,
    ),
    index('instagram_media_org_posted_idx').on(
      table.organizationId,
      table.postedAt,
    ),
  ],
);
