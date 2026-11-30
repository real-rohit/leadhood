import {
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { marketingMaterials } from './marketing_materials.js';

export type MarketingVideoStatus = 'queued' | 'rendering' | 'done' | 'failed';

/** Options chosen in the video maker; validated by the videos service. */
export interface MarketingVideoOptions {
  productIds?: string[];
  /** Set on a "Make again" copy: the video it replaces (its file leaves automatic picks when done). */
  regeneratedFrom?: string;
  materialIds?: string[];
  headline?: string;
  text?: string;
  ctaText?: string;
  secondsPerScene?: number;
  /** Extra library tags for the finished video (e.g. the Status planner's new-stock tag). */
  extraTags?: string[];
  /** Library name for the finished video; unset = the headline. */
  materialName?: string;
  /** Library description (the Status caption in "description" mode); default is a generic line. */
  materialDescription?: string;
  /** template = 'heygen': a talking-avatar video made on the org's HeyGen account. */
  heygen?: {
    videoId: string;
    lookId: string;
    lookName?: string | null;
    voiceId?: string | null;
    title: string;
    script: string;
    estimatedSeconds: number;
    /** HeyGen refused or never got it: these minutes don't count toward the monthly limit. */
    notCharged?: boolean;
    downloadAttempts?: number;
  };
  /** template = 'heygen_captions': a HeyGen video with animated captions over it. */
  captions?: {
    sourceVideoId: string;
    sourceMaterialId: string;
    style: 'bold_pop' | 'clean_line' | 'karaoke';
    position: 'bottom' | 'middle';
    logo: { show: boolean; corner: 'top_right' | 'top_left' };
    /** The text shown (the script, or the owner's fixed version). */
    text: string;
    /** Word timings Gemini heard; saved so a retry or another style needs no new AI call. */
    words?: Array<{ w: string; start: number; end: number }>;
    matchRatio?: number;
    /** Started by the HeyGen poller, not by the button. */
    auto?: boolean;
  };
  /** template = 'studio': the final render of an AI + Human Video Studio project. */
  studio?: {
    /** studio_projects.id (the Videos tab opens the project from it). */
    projectId: string;
    aspect: string;
  };
}

/**
 * A template video render job. The finished MP4 is stored as a marketing_materials row, so it
 * can be used anywhere the library is (social posts, inbox, follow-ups).
 */
export const marketingVideos = pgTable(
  'marketing_videos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    template: varchar('template', { length: 32 }).notNull(),
    aspect: varchar('aspect', { length: 8 }).notNull(),
    options: jsonb('options')
      .$type<MarketingVideoOptions>()
      .notNull()
      .default({}),
    status: varchar('status', { length: 16 })
      .$type<MarketingVideoStatus>()
      .notNull()
      .default('queued'),
    error: text('error'),
    materialId: uuid('material_id').references(() => marketingMaterials.id, {
      onDelete: 'set null',
    }),
    durationSeconds: numeric('duration_seconds', { precision: 6, scale: 2 }),
    sceneCount: integer('scene_count'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('marketing_videos_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('marketing_videos_status_idx').on(table.status, table.updatedAt),
  ],
);
