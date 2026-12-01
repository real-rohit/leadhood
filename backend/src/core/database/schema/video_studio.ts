import {
  bigint,
  boolean,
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
import { users } from './users.js';
import { marketingMaterials } from './marketing_materials.js';
import { marketingVideos } from './marketing_videos.js';

/** AI + Human Video Studio (migration 0317). Types: modules/video-studio/studio.types.ts */
export const studioProjects = pgTable(
  'studio_projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: varchar('title', { length: 200 }).notNull(),
    status: varchar('status', { length: 30 }).notNull().default('draft'),
    mode: varchar('mode', { length: 20 }).notNull().default('on_camera'),
    voice: jsonb('voice'),
    /** Avatar videos: the presenter (migration 0379), { kind: 'stock', stockId } | { kind: 'saved', avatarId }. */
    avatar: jsonb('avatar'),
    aspect: varchar('aspect', { length: 10 }).notNull().default('9:16'),
    language: varchar('language', { length: 10 }).notNull().default('en'),
    source: jsonb('source').notNull().default({}),
    script: jsonb('script'),
    settings: jsonb('settings').notNull().default({}),
    timeline: jsonb('timeline'),
    timelineMeta: jsonb('timeline_meta').notNull().default({}),
    bestTakePlan: jsonb('best_take_plan'),
    step: varchar('step', { length: 30 }),
    progress: integer('progress').notNull().default(0),
    error: text('error'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    videoId: uuid('video_id').references(() => marketingVideos.id, {
      onDelete: 'set null',
    }),
    materialId: uuid('material_id').references(() => marketingMaterials.id, {
      onDelete: 'set null',
    }),
    socialPostId: uuid('social_post_id'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('studio_projects_org_idx').on(t.organizationId, t.createdAt)],
);

export const studioTakes = pgTable(
  'studio_takes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => studioProjects.id, { onDelete: 'cascade' }),
    takeNumber: integer('take_number').notNull(),
    status: varchar('status', { length: 30 }).notNull().default('uploading'),
    storageKey: varchar('storage_key', { length: 500 }),
    proxyKey: varchar('proxy_key', { length: 500 }),
    mimeType: varchar('mime_type', { length: 80 }),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    durationSec: numeric('duration_sec', { precision: 10, scale: 3 }),
    width: integer('width'),
    height: integer('height'),
    device: varchar('device', { length: 20 }),
    checks: jsonb('checks').notNull().default({}),
    transcript: jsonb('transcript'),
    score: jsonb('score'),
    error: text('error'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_takes_project_take_uq').on(t.projectId, t.takeNumber),
  ],
);

export const studioUploads = pgTable(
  'studio_uploads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    takeId: uuid('take_id')
      .notNull()
      .references(() => studioTakes.id, { onDelete: 'cascade' }),
    storageKey: varchar('storage_key', { length: 500 }).notNull(),
    s3UploadId: varchar('s3_upload_id', { length: 500 }).notNull(),
    parts: jsonb('parts').notNull().default([]),
    totalBytes: bigint('total_bytes', { mode: 'number' }),
    receivedBytes: bigint('received_bytes', { mode: 'number' })
      .notNull()
      .default(0),
    status: varchar('status', { length: 20 }).notNull().default('open'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('studio_uploads_take_idx').on(t.takeId)],
);

export const studioAssets = pgTable(
  'studio_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => studioProjects.id, { onDelete: 'cascade' }),
    slotId: varchar('slot_id', { length: 60 }),
    kind: varchar('kind', { length: 30 }).notNull(),
    status: varchar('status', { length: 20 }).notNull().default('planned'),
    productId: uuid('product_id'),
    sourceUrl: text('source_url'),
    storageKey: varchar('storage_key', { length: 500 }),
    prompt: text('prompt'),
    provider: varchar('provider', { length: 30 }),
    model: varchar('model', { length: 120 }),
    providerOperation: varchar('provider_operation', { length: 300 }),
    durationSec: numeric('duration_sec', { precision: 10, scale: 3 }),
    estimatedCostUsd: numeric('estimated_cost_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    dryRun: boolean('dry_run').notNull().default(false),
    meta: jsonb('meta').notNull().default({}),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index('studio_assets_project_idx').on(t.projectId)],
);

export const studioVoices = pgTable(
  'studio_voices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: varchar('provider', { length: 30 })
      .notNull()
      .default('elevenlabs'),
    providerVoiceId: varchar('provider_voice_id', { length: 200 }),
    name: varchar('name', { length: 120 }).notNull(),
    status: varchar('status', { length: 20 })
      .notNull()
      .default('sample_uploaded'),
    sampleKey: varchar('sample_key', { length: 500 }),
    sampleSeconds: numeric('sample_seconds', { precision: 10, scale: 3 }),
    checks: jsonb('checks').notNull().default({}),
    consentAt: timestamp('consent_at', { withTimezone: true }).notNull(),
    consentText: text('consent_text').notNull(),
    dryRun: boolean('dry_run').notNull().default(false),
    /** The member's default voice (migration 0379): one per member, used when a video has none picked. */
    isDefault: boolean('is_default').notNull().default(false),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('studio_voices_org_user_idx').on(t.organizationId, t.userId)],
);

/**
 * Members' saved avatars (migration 0379): a named stock presenter, a selfie ("photo", with the
 * eye / mouth points) or a VRM model. Several per member, one default each; any member of the org
 * may pick one for a video. Files sit under the private `studio/{org}/avatars/` prefix.
 */
export const studioAvatars = pgTable(
  'studio_avatars',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    kind: varchar('kind', { length: 20 }).notNull().default('stock'),
    stockId: varchar('stock_id', { length: 40 }),
    fileKey: varchar('file_key', { length: 500 }),
    mimeType: varchar('mime_type', { length: 80 }),
    sizeBytes: integer('size_bytes'),
    landmarks: jsonb('landmarks').notNull().default({}),
    isDefault: boolean('is_default').notNull().default(false),
    consentAt: timestamp('consent_at', { withTimezone: true }),
    /** FR-29 (migration 0440): the consent record of the person shown (photo / 3D avatars). */
    consentId: uuid('consent_id').references(() => studioConsents.id, {
      onDelete: 'set null',
    }),
    /** FR-23 (migration 0440): the member it was moved from, and when ("Take it in my name"). */
    transferredFrom: uuid('transferred_from').references(() => users.id, {
      onDelete: 'set null',
    }),
    transferredAt: timestamp('transferred_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('studio_avatars_org_user_idx').on(t.organizationId, t.userId)],
);

/**
 * FR-29 (migration 0440): consent of a real person before an avatar / digital twin of them is
 * made. Who agreed (person name), for what (purpose), when, who recorded it, and the consent
 * file (a photo of the signed form, or a short video / voice note of the person saying yes)
 * under the private `studio/{org}/consents/` prefix. Carried along when an avatar changes owner.
 */
export const studioConsents = pgTable(
  'studio_consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** avatar | twin | voice */
    subjectKind: varchar('subject_kind', { length: 20 }).notNull().default('avatar'),
    personName: varchar('person_name', { length: 120 }).notNull(),
    purpose: text('purpose').notNull(),
    consentedAt: timestamp('consented_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    recordedBy: uuid('recorded_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** The consent file (storage key) + type; required before the consent can be used. */
    assetKey: varchar('asset_key', { length: 500 }),
    assetMime: varchar('asset_mime', { length: 80 }),
    assetBytes: integer('asset_bytes'),
    /** What it was used for: { avatarIds: [], twinIds: [], transfers: [{ from, to, at, by }] }. */
    meta: jsonb('meta').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('studio_consents_org_idx').on(t.organizationId, t.createdAt)],
);

/**
 * FR-28 (migration 0440): provenance of every labelled Studio export. id = the generation id
 * written into the MP4 metadata; sha256 of the file as stored; which parts were AI-made.
 */
export const studioGenerations = pgTable(
  'studio_generations',
  {
    id: uuid('id').primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => studioProjects.id, {
      onDelete: 'set null',
    }),
    /** marketing_videos.id of the render (the "render id"). */
    videoId: uuid('video_id').references(() => marketingVideos.id, {
      onDelete: 'set null',
    }),
    materialId: uuid('material_id').references(() => marketingMaterials.id, {
      onDelete: 'set null',
    }),
    tool: varchar('tool', { length: 80 }).notNull(),
    aiParts: jsonb('ai_parts').notNull().default([]),
    labelled: boolean('labelled').notNull().default(true),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    storageKey: varchar('storage_key', { length: 500 }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_generations_org_idx').on(t.organizationId, t.createdAt),
    index('studio_generations_sha_idx').on(t.sha256),
  ],
);

/**
 * Google Flow jobs (migration 0368): one clip or picture made in Flow by the member's own Chrome
 * (Leadhood Capture). A batch waits for the person's OK in the Chrome panel (it spends their Google
 * AI plan credits), then the extension runs one job at a time per device and uploads the file.
 * Types and value sets: modules/video-studio/flow/studio-flow.util.ts.
 */
export const studioFlowJobs = pgTable(
  'studio_flow_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The member whose Chrome (and Google account) makes it. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid('device_id'),
    projectId: uuid('project_id').references(() => studioProjects.id, {
      onDelete: 'set null',
    }),
    assetId: uuid('asset_id'),
    batchId: uuid('batch_id').notNull(),
    kind: varchar('kind', { length: 10 }).notNull().default('video'),
    mode: varchar('mode', { length: 16 }).notNull().default('text'),
    model: varchar('model', { length: 60 }).notNull(),
    aspect: varchar('aspect', { length: 10 }).notNull().default('9:16'),
    seconds: integer('seconds').notNull().default(8),
    prompt: text('prompt').notNull(),
    /** [{ key, role: 'ingredient' | 'first' | 'last' }]: storage keys the extension downloads. */
    refs: jsonb('refs').notNull().default([]),
    status: varchar('status', { length: 20 })
      .notNull()
      .default('awaiting_confirm'),
    /** The step the extension is on (open, mode, prompt, generate, wait, download, upload). */
    step: varchar('step', { length: 30 }),
    /** What the extension did, newest last (at most 60 lines). */
    log: jsonb('log').notNull().default([]),
    error: text('error'),
    errorCode: varchar('error_code', { length: 40 }),
    resultKey: varchar('result_key', { length: 500 }),
    resultMime: varchar('result_mime', { length: 60 }),
    resultBytes: bigint('result_bytes', { mode: 'number' }),
    /** The Nano Banana thumbnail made after the clip (settings.flow.thumbnails). */
    thumbKey: varchar('thumb_key', { length: 500 }),
    attempts: integer('attempts').notNull().default(0),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_flow_jobs_org_user_idx').on(t.organizationId, t.userId, t.createdAt),
    index('studio_flow_jobs_device_status_idx').on(t.deviceId, t.status),
    index('studio_flow_jobs_batch_idx').on(t.batchId),
  ],
);

/** Video skills (migration 0376): one type of video. Types: modules/video-studio/skills/studio-skill.types.ts */
export const studioSkills = pgTable(
  'studio_skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 120 }).notNull(),
    slug: varchar('slug', { length: 80 }).notNull(),
    description: text('description').notNull().default(''),
    /** zip | markdown | manual | ai | starter (copied from a starter). */
    source: varchar('source', { length: 20 }).notNull().default('manual'),
    instructions: text('instructions').notNull().default(''),
    outputSteps: jsonb('output_steps').notNull().default([]),
    promptTemplates: jsonb('prompt_templates').notNull().default([]),
    brandRules: jsonb('brand_rules').notNull().default([]),
    qaChecklist: jsonb('qa_checklist').notNull().default([]),
    varietyRules: jsonb('variety_rules').notNull().default([]),
    docs: jsonb('docs').notNull().default([]),
    assets: jsonb('assets').notNull().default([]),
    learnedRules: jsonb('learned_rules').notNull().default([]),
    /** "Auto edit with a skill" settings (migration 0479); null = the defaults. */
    autoEdit: jsonb('auto_edit'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('studio_skills_org_idx').on(t.organizationId, t.updatedAt)],
);

/** What each approved video used per skill, so the next one picks something else. */
export const studioSkillVariety = pgTable(
  'studio_skill_variety',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** A studio_skills id, or `starter:<slug>`. */
    skillKey: varchar('skill_key', { length: 100 }).notNull(),
    projectId: uuid('project_id').references(() => studioProjects.id, {
      onDelete: 'set null',
    }),
    versionId: uuid('version_id'),
    picks: jsonb('picks').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_skill_variety_org_skill_idx').on(
      t.organizationId,
      t.skillKey,
      t.createdAt,
    ),
  ],
);

/** Reference videos and their style profile (migration 0376). */
export const studioReferences = pgTable(
  'studio_references',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: varchar('title', { length: 200 }).notNull(),
    source: varchar('source', { length: 10 }).notNull().default('upload'),
    sourceUrl: text('source_url'),
    storageKey: varchar('storage_key', { length: 500 }),
    mimeType: varchar('mime_type', { length: 80 }),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    durationSec: numeric('duration_sec', { precision: 10, scale: 3 }),
    /** uploaded | queued | analyzing | ready | failed */
    status: varchar('status', { length: 20 }).notNull().default('uploaded'),
    stats: jsonb('stats'),
    profile: jsonb('profile'),
    error: text('error'),
    analyzedAt: timestamp('analyzed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('studio_references_org_idx').on(t.organizationId, t.createdAt)],
);

/** Review comments pinned to a time range (and optionally a frame point / track / clip). */
export const studioComments = pgTable(
  'studio_comments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => studioProjects.id, { onDelete: 'cascade' }),
    parentId: uuid('parent_id'),
    authorId: uuid('author_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    versionNumber: integer('version_number'),
    body: text('body').notNull(),
    startMs: integer('start_ms').notNull().default(0),
    endMs: integer('end_ms').notNull().default(0),
    frameX: numeric('frame_x', { precision: 6, scale: 4 }),
    frameY: numeric('frame_y', { precision: 6, scale: 4 }),
    track: varchar('track', { length: 20 }),
    clipId: varchar('clip_id', { length: 60 }),
    status: varchar('status', { length: 12 }).notNull().default('open'),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    appliedInVersion: integer('applied_in_version'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('studio_comments_project_idx').on(t.projectId, t.createdAt)],
);

/** Saved versions (v1, v2, …) of a project's edit. */
export const studioVersions = pgTable(
  'studio_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => studioProjects.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    /** draft | approved */
    status: varchar('status', { length: 12 }).notNull().default('draft'),
    note: text('note'),
    timeline: jsonb('timeline').notNull(),
    timelineMeta: jsonb('timeline_meta').notNull().default({}),
    script: jsonb('script'),
    ops: jsonb('ops').notNull().default([]),
    commentIds: jsonb('comment_ids').notNull().default([]),
    previewKey: varchar('preview_key', { length: 500 }),
    videoId: uuid('video_id'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    approvedBy: uuid('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('studio_versions_project_number_uq').on(t.projectId, t.number),
  ],
);

/**
 * Video translations (migration 0377): one row per target language. A finished video (the final
 * render or the source take) is translated by HeyGen (with lip sync, Connected Apps) or dubbed
 * (voice only), then lands as a new keep-edit project. Types: modules/video-studio/translate/.
 */
export const studioTranslations = pgTable(
  'studio_translations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sourceProjectId: uuid('source_project_id').references(
      () => studioProjects.id,
      { onDelete: 'set null' },
    ),
    /** final (the rendered video) | take (the uploaded video). */
    sourceKind: varchar('source_kind', { length: 10 }).notNull().default('final'),
    sourceKey: varchar('source_key', { length: 500 }).notNull(),
    sourceSeconds: numeric('source_seconds', { precision: 10, scale: 3 })
      .notNull()
      .default('0'),
    sourceLanguage: varchar('source_language', { length: 10 }),
    /** The provider's language name (e.g. "English"). */
    targetLanguage: varchar('target_language', { length: 60 }).notNull(),
    /** Our short code for the new project (e.g. "en"). */
    targetCode: varchar('target_code', { length: 10 }).notNull(),
    /** heygen | elevenlabs | mock */
    provider: varchar('provider', { length: 20 }).notNull(),
    lipSync: boolean('lip_sync').notNull().default(true),
    keepCaptions: boolean('keep_captions').notNull().default(true),
    /** queued | submitting | translating | importing | done | failed */
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    providerJobId: varchar('provider_job_id', { length: 300 }),
    resultKey: varchar('result_key', { length: 500 }),
    resultProjectId: uuid('result_project_id').references(
      () => studioProjects.id,
      { onDelete: 'set null' },
    ),
    estimatedUsd: numeric('estimated_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 })
      .notNull()
      .default('0'),
    dryRun: boolean('dry_run').notNull().default(false),
    polls: integer('polls').notNull().default(0),
    meta: jsonb('meta').notNull().default({}),
    error: text('error'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_translations_org_idx').on(t.organizationId, t.createdAt),
    index('studio_translations_source_idx').on(t.sourceProjectId),
  ],
);

/**
 * The studio agent's chat (migration 0407): one thread per project, one row per message. An
 * assistant turn that changed the project keeps `snapshot` (the project before the change) so
 * "undo" can put it back. Types: modules/video-studio/agent/studio-agent.types.ts
 */
export const studioAgentMessages = pgTable(
  'studio_agent_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => studioProjects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** user | assistant | system */
    role: varchar('role', { length: 12 }).notNull(),
    text: text('text').notNull().default(''),
    steps: jsonb('steps').notNull().default([]),
    plan: jsonb('plan'),
    refresh: jsonb('refresh').notNull().default([]),
    snapshot: jsonb('snapshot'),
    summary: text('summary'),
    /** { kind, params } of a system line (recreated / undone), for the UI's i18n. */
    meta: jsonb('meta').notNull().default({}),
    undone: boolean('undone').notNull().default(false),
    versionNumber: integer('version_number'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('studio_agent_messages_project_idx').on(t.projectId, t.createdAt),
  ],
);
