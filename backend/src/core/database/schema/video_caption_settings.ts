import {
  boolean,
  integer,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Animated captions on HeyGen videos: one row per org. No row = the defaults below (automatic
 * captions on, bold pop, bottom, logo top right, no monthly limit).
 */
export const videoCaptionSettings = pgTable('video_caption_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  autoCaptions: boolean('auto_captions').notNull().default(true),
  /** bold_pop | clean_line | karaoke */
  style: varchar('style', { length: 16 }).notNull().default('bold_pop'),
  /** bottom | middle */
  position: varchar('position', { length: 8 }).notNull().default('bottom'),
  showLogo: boolean('show_logo').notNull().default(true),
  /** top_right | top_left */
  logoCorner: varchar('logo_corner', { length: 12 }).notNull().default('top_right'),
  /** null = no limit; 1..500 when set. */
  monthlyLimit: integer('monthly_limit'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
