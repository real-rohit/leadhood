import { index, integer, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './users.js';

/**
 * Platform-wide "How it works" tutorial videos (not per organization). One row is one video for
 * one feature (`featureKey`: a web page key from mcp-hints/hints.ts, or an app screen key),
 * one platform (web = recorded on the web dashboard, app = recorded in the phone app) and one
 * language. Super Admin manages them (web screen or MCP); every signed-in member can watch.
 */
export const guideVideos = pgTable(
  'guide_videos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Web: dashboard route as keyed in mcp-hints/hints.ts (`/dashboard/social/studio`); app: screen key (`app.video-studio`). */
    featureKey: varchar('feature_key', { length: 120 }).notNull(),
    /** web | app */
    platform: varchar('platform', { length: 8 }).notNull(),
    /** One of the 12 app languages (english, hindi, hinglish, russian, …). */
    language: varchar('language', { length: 16 }).notNull(),
    title: varchar('title', { length: 160 }).notNull(),
    description: text('description'),
    /** Chapter slug: overview, create, edit, delete, settings, tips, … (free text, lower-case). */
    chapter: varchar('chapter', { length: 40 }).notNull().default('overview'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Storage key of the MP4 (bucket key under guides/). */
    videoKey: varchar('video_key', { length: 300 }).notNull(),
    /** Storage key of the poster image (optional). */
    posterKey: varchar('poster_key', { length: 300 }),
    durationSeconds: integer('duration_seconds'),
    sizeBytes: integer('size_bytes'),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('guide_videos_feature_idx').on(t.featureKey, t.platform, t.language)],
);

export type GuideVideoRow = typeof guideVideos.$inferSelect;
