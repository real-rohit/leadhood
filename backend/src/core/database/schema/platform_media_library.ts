import {
  bigint,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
  vector,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Platform media library (migration 0442): one platform copy of every AI clip Leadhood makes from a
 * text prompt (Studio b-roll). Only Super Admin sees it. A Studio slot that needs a clip the library
 * already has reuses the stored file; the org pays the credits the clip cost when it was first made.
 * Clips made from a customer's photo / reference image, avatar clips and own-key clips never land here.
 */
export const platformMediaLibrary = pgTable(
  'platform_media_library',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: varchar('kind', { length: 20 }).notNull().default('video_clip'),
    status: varchar('status', { length: 20 }).notNull().default('active'),
    sourceOrgId: uuid('source_org_id').references(() => organizations.id, { onDelete: 'set null' }),
    sourceProjectId: uuid('source_project_id'),
    source: varchar('source', { length: 40 }).notNull().default('studio_broll'),
    provider: varchar('provider', { length: 40 }).notNull(),
    model: varchar('model', { length: 120 }).notNull(),
    prompt: text('prompt').notNull(),
    promptKey: varchar('prompt_key', { length: 64 }).notNull(),
    tags: jsonb('tags').$type<string[]>().notNull().default([]),
    aspect: varchar('aspect', { length: 10 }).notNull(),
    seconds: numeric('seconds', { precision: 8, scale: 2 }).notNull(),
    fileKey: text('file_key').notNull(),
    mimeType: varchar('mime_type', { length: 60 }).notNull().default('video/mp4'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    embedding: vector('embedding', { dimensions: 3072 }),
    costUsd: numeric('cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    credits: numeric('credits', { precision: 14, scale: 4 }).notNull().default('0'),
    useCount: integer('use_count').notNull().default(0),
    creditsEarned: numeric('credits_earned', { precision: 14, scale: 4 }).notNull().default('0'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('platform_media_library_find_idx').on(t.status, t.kind, t.aspect),
    index('platform_media_library_key_idx').on(t.promptKey),
    index('platform_media_library_created_idx').on(t.createdAt),
  ],
);

/** One reuse of a library clip by an org (what it was charged and how close the match was). */
export const platformMediaLibraryUses = pgTable(
  'platform_media_library_uses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => platformMediaLibrary.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id'),
    prompt: text('prompt'),
    similarity: numeric('similarity', { precision: 6, scale: 4 }),
    credits: numeric('credits', { precision: 14, scale: 4 }).notNull().default('0'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('platform_media_library_uses_item_idx').on(t.itemId, t.createdAt),
    index('platform_media_library_uses_org_idx').on(t.organizationId, t.createdAt),
  ],
);

export type PlatformMediaLibraryRow = typeof platformMediaLibrary.$inferSelect;
