import { integer, jsonb, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export interface VideoMusicTrack {
  id: string;
  name: string;
  /** Storage key of the audio file. */
  key: string;
  /** Looks this track suits (VIDEO_LOOKS ids); empty = any look. */
  looks: string[];
  seconds: number | null;
  /** Where it came from: upload | openverse | freesound. */
  source?: string;
  /** cc0 / pdm for library imports; 'own' for an upload the org vouches for. */
  license?: string | null;
  creator?: string | null;
  /** The track's page (license proof). */
  pageUrl?: string | null;
}

export interface VideoMusicSettings {
  enabled?: boolean;
  /** 0.05–1, music loudness under the video. */
  volume?: number;
  tracks?: VideoMusicTrack[];
  /** Round-robin pointer so videos don't all get the same track. */
  next?: number;
  /** Optional Freesound API key (write-only) for a bigger CC0 music search. */
  freesoundKey?: string | null;
}

/**
 * Product video design (looks): one row per org. No row = every look, rotating, so automatic
 * videos never look the same twice in a row; "single" uses one look for every video.
 */
export const videoDesignSettings = pgTable('video_design_settings', {
  organizationId: uuid('organization_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** Looks to use (VIDEO_LOOKS ids), in rotation order. */
  looks: jsonb('looks').$type<string[]>().notNull().default([]),
  /** smart (match the content, else rotate) | rotate | single */
  mode: varchar('mode', { length: 8 }).notNull().default('smart'),
  /** The look every video uses when mode = single. */
  singleLook: varchar('single_look', { length: 24 }),
  /** "My brand" look colours (#rrggbb); empty = website brand colours, toned down. */
  brandBg1: varchar('brand_bg1', { length: 7 }),
  brandBg2: varchar('brand_bg2', { length: 7 }),
  brandAccent: varchar('brand_accent', { length: 7 }),
  /** Card behind the logo in videos: colour (#rrggbb) and transparency 0–100 (100 = no card, default). */
  logoCardColor: varchar('logo_card_color', { length: 7 }).notNull().default('#ffffff'),
  logoCardTransparency: integer('logo_card_transparency').notNull().default(100),
  /** WhatsApp number on the video end card / CTA (digits); null = owner's connected number, then website's. */
  ctaWhatsappNumber: varchar('cta_whatsapp_number', { length: 20 }),
  /** Rotation pointer (next look = looks[nextIndex % looks.length]). */
  nextIndex: integer('next_index').notNull().default(0),
  /** Background music for product videos: on/off, volume and the org's uploaded tracks. */
  music: jsonb('music').$type<VideoMusicSettings>().notNull().default({}),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
