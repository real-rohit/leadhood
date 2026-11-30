import {
  pgTable,
  bigint,
  uuid,
  varchar,
  text,
  decimal,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  index,
  integer,
  uniqueIndex,
  vector,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { productMediaLink, productMediaList } from './product-media-columns.js';

/** local = CRM-managed; external_mirror = synced from Meili/EasyStone */
export type ProductSource = 'local' | 'external_mirror';
export type ProductEmbedStatus = 'pending' | 'ready' | 'failed' | 'skipped';

export const productCategories = pgTable(
  'product_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull(),
    description: text('description'),
    /** Other names for this category, normalised lower-case (category-alias.util.ts). */
    aliases: jsonb('aliases').$type<string[]>().default([]).notNull(),
    /** HSN/HS code and GST % used on proforma invoices; products in the category inherit them. */
    hsnCode: varchar('hsn_code', { length: 8 }),
    taxRatePct: decimal('tax_rate_pct', { precision: 5, scale: 2 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('product_categories_org_idx').on(table.organizationId),
    index('product_categories_slug_idx').on(table.slug),
  ],
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 50 }).notNull(), // 'product' | 'service'
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull(),
    description: text('description'),
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'set null',
    }),
    basePrice: decimal('base_price', { precision: 12, scale: 2 }).notNull(),
    pricingType: varchar('pricing_type', { length: 50 }).notNull(), // 'fixed' | 'recurring' | 'unit'
    unit: varchar('unit', { length: 50 }).default('pcs'), // 'pcs', 'kg', 'hour', etc.
    currency: varchar('currency', { length: 10 }).default('INR').notNull(),
    /** HSN/HS code and GST % for proforma invoices; empty = take the category's. */
    hsnCode: varchar('hsn_code', { length: 8 }),
    taxRatePct: decimal('tax_rate_pct', { precision: 5, scale: 2 }),
    /** Saved as keys, read as links — see product-media-columns.ts */
    images: productMediaList('images').default([]).notNull(),
    /** Video URLs for WhatsApp share — not embedded */
    videos: productMediaList('videos').default([]).notNull(),
    metadata: jsonb('metadata')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    source: varchar('source', { length: 32 })
      .$type<ProductSource>()
      .default('local')
      .notNull(),
    /** Meili/EasyStone document id when source=external_mirror */
    externalId: varchar('external_id', { length: 128 }),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    embedStatus: varchar('embed_status', { length: 32 })
      .$type<ProductEmbedStatus>()
      .default('pending')
      .notNull(),
    embedError: text('embed_error'),
    /** When the product last went inactive/deleted — starts the media purge clock. */
    deactivatedAt: timestamp('deactivated_at', { withTimezone: true }),
    /** Set once the inactive-product media purge has run; cleared on reactivation. */
    mediaPurgedAt: timestamp('media_purged_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('products_org_idx').on(table.organizationId),
    index('products_category_idx').on(table.categoryId),
    index('products_slug_idx').on(table.slug),
    index('products_is_active_idx').on(table.isActive),
    index('products_source_idx').on(table.source),
    index('products_embed_status_idx').on(table.embedStatus),
    uniqueIndex('products_org_external_id_uidx').on(
      table.organizationId,
      table.externalId,
    ),
  ],
);

/**
 * Product vectors for catalog discovery.
 * Prefer Gemini Embedding 2 image vectors (3072-d); fallback = vision caption
 * + text embed in the same column.
 */
export const productEmbeddings = pgTable(
  'product_embeddings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** image, image:N, text, label:<labelId> (a labelled customer photo), patch:<photo>:<n>. */
    kind: varchar('kind', { length: 64 }).notNull().default('image'),
    imageUrl: productMediaLink('image_url'),
    embedding: vector('embedding', { dimensions: 3072 }),
    /** Model that made the vector (migration 0373); null = made before models were recorded. */
    model: varchar('model', { length: 64 }),
    /**
     * Vector format (D0, migration 0454): `f2` = text embedded with the document prefix, queries with
     * the query prefix. Null = before D0 (text vectors then carried the query prefix).
     */
    modelVersion: varchar('model_version', { length: 32 }),
    /** sha256 of the title + text a text vector was made from (D0); null for photo vectors. */
    contentHash: varchar('content_hash', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('product_embeddings_org_idx').on(table.organizationId),
    index('product_embeddings_product_idx').on(table.productId),
    uniqueIndex('product_embeddings_product_kind_uidx').on(
      table.productId,
      table.kind,
    ),
  ],
);

/**
 * product-discovery #6: one profile per stone variety ("Statuario"), shared by all its lots — a short
 * description + search tags, AI-written from a photo or edited by the owner. Keyed by
 * products.variety_key (generated column, migration 0127; read via raw SQL only).
 */
export const productVarietyProfiles = pgTable(
  'product_variety_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    varietyKey: text('variety_key').notNull(),
    varietyName: text('variety_name').notNull(),
    description: text('description').notNull().default(''),
    tags: jsonb('tags').$type<string[]>().default([]).notNull(),
    /** 'ai' | 'edited' — edited profiles are never overwritten automatically. */
    source: varchar('source', { length: 16 }).notNull().default('ai'),
    sourceProductId: uuid('source_product_id'),
    sourceImageUrl: productMediaLink('source_image_url'),
    model: varchar('model', { length: 64 }),
    generatedAt: timestamp('generated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('product_variety_profiles_org_key_uidx').on(
      table.organizationId,
      table.varietyKey,
    ),
  ],
);

export const productMedia = pgTable(
  'product_media',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    url: productMediaLink('url').notNull(),
    key: varchar('key', { length: 255 }),
    fileName: varchar('file_name', { length: 255 }),
    mimeType: varchar('mime_type', { length: 100 }),
    fileSize: integer('file_size'),
    /**
     * Photo type (product-media-settings.util.ts). 'product' = the product's own photos, also in
     * products.images/videos; any other kind (e.g. 'application') lives only here.
     */
    kind: varchar('kind', { length: 40 }).default('product').notNull(),
    /** Scene / tag hints, lower-case (e.g. kitchen, bathroom). */
    tags: jsonb('tags').$type<string[]>().default([]).notNull(),
    caption: text('caption'),
    aiGenerated: boolean('ai_generated').default(false).notNull(),
    position: integer('position').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('product_media_org_idx').on(table.organizationId),
    index('product_media_product_idx').on(table.productId),
    index('product_media_product_kind_idx').on(table.productId, table.kind),
  ],
);

export type ProductMediaMirrorStatus = 'done' | 'failed';

/**
 * External (Meili/EasyStone) media copied into our storage. One row per
 * product + source URL; products.images/videos carry the mirrored public URL.
 */
export const productMediaMirrors = pgTable(
  'product_media_mirrors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    sourceUrl: text('source_url').notNull(),
    storageKey: text('storage_key').notNull(),
    status: varchar('status', { length: 16 })
      .$type<ProductMediaMirrorStatus>()
      .notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }),
    attempts: integer('attempts').default(0).notNull(),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('product_media_mirrors_org_idx').on(table.organizationId),
    uniqueIndex('product_media_mirrors_product_source_uidx').on(
      table.productId,
      table.sourceUrl,
    ),
  ],
);

export const catalogs = pgTable(
  'catalogs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull(),
    description: text('description'),
    isPublic: boolean('is_public').default(true).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    settings: jsonb('settings')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('catalogs_org_idx').on(table.organizationId),
    index('catalogs_slug_idx').on(table.slug),
  ],
);

export const catalogProducts = pgTable(
  'catalog_products',
  {
    catalogId: uuid('catalog_id')
      .notNull()
      .references(() => catalogs.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    position: integer('position').default(0).notNull(),
    isFeatured: boolean('is_featured').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.catalogId, table.productId] }),
    index('catalog_products_catalog_idx').on(table.catalogId),
    index('catalog_products_product_idx').on(table.productId),
  ],
);

export type ProductMediaGenerationStatus = 'queued' | 'running' | 'done' | 'cancelled';
export type ProductMediaGenerationItemStatus = 'queued' | 'running' | 'done' | 'failed' | 'skipped';

/** One "make photos with AI" request: products × (photo type, scene) items, made in the background. */
export const productMediaGenerationRuns = pgTable(
  'product_media_generation_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdByUserId: uuid('created_by_user_id'),
    /** web | mobile | mcp */
    source: varchar('source', { length: 16 }).default('web').notNull(),
    status: varchar('status', { length: 16 })
      .$type<ProductMediaGenerationStatus>()
      .default('queued')
      .notNull(),
    total: integer('total').default(0).notNull(),
    done: integer('done').default(0).notNull(),
    failed: integer('failed').default(0).notNull(),
    skipped: integer('skipped').default(0).notNull(),
    request: jsonb('request').$type<Record<string, any>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [index('pm_gen_runs_org_created_idx').on(table.organizationId, table.createdAt)],
);

/** One photo to make in a run (product + photo type + optional scene). */
export const productMediaGenerationItems = pgTable(
  'product_media_generation_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => productMediaGenerationRuns.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 40 }).notNull(),
    scene: varchar('scene', { length: 60 }),
    status: varchar('status', { length: 16 })
      .$type<ProductMediaGenerationItemStatus>()
      .default('queued')
      .notNull(),
    mediaId: uuid('media_id'),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('pm_gen_items_run_idx').on(table.runId),
    index('pm_gen_items_org_status_idx').on(table.organizationId, table.status),
  ],
);

/** Who changed what on a product: edits, delete / restore, photos (product page history). */
export const productChangeLog = pgTable(
  'product_change_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    /** web | mobile | mcp | system */
    via: varchar('via', { length: 16 }).default('web').notNull(),
    /** created | updated | deleted | restored | photo_added | photo_removed | photo_changed | cover_changed */
    action: varchar('action', { length: 40 }).notNull(),
    details: jsonb('details').$type<Record<string, any>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('product_change_log_product_idx').on(table.productId, table.createdAt)],
);

/** One row per AI product search: what was asked, how it was read, what was found. */
export const productSearchLogs = pgTable(
  'product_search_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id'),
    source: varchar('source', { length: 32 }).notNull().default('ai_chat'),
    query: text('query').notNull().default(''),
    args: jsonb('args').$type<Record<string, unknown>>().notNull().default({}),
    intent: jsonb('intent').$type<Record<string, unknown>>().notNull().default({}),
    outcome: varchar('outcome', { length: 32 }).notNull(),
    matchMode: varchar('match_mode', { length: 16 }).notNull(),
    resultCount: integer('result_count').notNull().default(0),
    results: jsonb('results').$type<unknown[]>().notNull().default([]),
    hadPhoto: boolean('had_photo').notNull().default(false),
    tookMs: integer('took_ms').notNull().default(0),
    /** The customer photo searched with ({ storageKey?, url?, mimeType? }), for labelling and replay. */
    imageRef: jsonb('image_ref').$type<{ storageKey?: string; url?: string; mimeType?: string } | null>(),
    /** Every product the engine weighed, best first (shown ones first). */
    candidateIds: jsonb('candidate_ids').$type<string[]>().notNull().default([]),
    labelledAt: timestamp('labelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('product_search_logs_org_created_idx').on(t.organizationId, t.createdAt)],
);

/**
 * "Check AI matches": one verdict per search (migration 0373). Copies what replay needs from the log
 * (logs are kept 30 days). kind photo | text. verdict right | wrong_product | not_have | not_product.
 */
export const productSearchLabels = pgTable(
  'product_search_labels',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    logId: uuid('log_id'),
    kind: varchar('kind', { length: 16 }).notNull(),
    verdict: varchar('verdict', { length: 24 }).notNull(),
    correctProductId: uuid('correct_product_id').references(() => products.id, { onDelete: 'set null' }),
    query: text('query').notNull().default(''),
    args: jsonb('args').$type<Record<string, unknown>>().notNull().default({}),
    imageRef: jsonb('image_ref').$type<{ storageKey?: string; url?: string; mimeType?: string } | null>(),
    shownIds: jsonb('shown_ids').$type<string[]>().notNull().default([]),
    candidateIds: jsonb('candidate_ids').$type<string[]>().notNull().default([]),
    /** Where the correct product was in what the customer got (1 = first), null = not shown. */
    rankShown: integer('rank_shown'),
    queryEmbedding: vector('query_embedding', { dimensions: 3072 }),
    embeddingModel: varchar('embedding_model', { length: 64 }),
    labelledBy: uuid('labelled_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    /** Photo Gallery labels (migration 0374): the customer message and its chat. */
    messageId: uuid('message_id'),
    conversationId: uuid('conversation_id'),
    /** discovery | gallery | review */
    source: varchar('source', { length: 16 }).notNull().default('discovery'),
    labelledRole: varchar('labelled_role', { length: 16 }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by'),
    /** The label that replaced this one when a reviewer changed it. */
    replacedBy: uuid('replaced_by'),
  },
  (t) => [index('product_search_labels_org_created_idx').on(t.organizationId, t.createdAt)],
);

/** Every save of organizations.settings.productDiscovery, newest first, with undo (migration 0373). */
export const productDiscoveryVersions = pgTable(
  'product_discovery_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull(),
    previous: jsonb('previous').$type<Record<string, unknown> | null>(),
    /** web | mcp | suggest | undo */
    source: varchar('source', { length: 24 }).notNull().default('web'),
    note: text('note'),
    changedBy: uuid('changed_by'),
    /** Replay of the labelled searches at save time: { before, after } accuracy. */
    replay: jsonb('replay').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('product_discovery_versions_org_created_idx').on(t.organizationId, t.createdAt)],
);

/**
 * Discovery data repair (D0, migration 0454): one row per re-embed run of an org's product text
 * vectors. Resumable: `cursor` is the last product id done, saved after every batch. `report_before`
 * / `report_after` hold the vector and data counts at start and end. A `done` run on the current
 * `format` is the org's cutover: search then ignores text vectors of the older format.
 */
export const productReembedRuns = pgTable(
  'product_reembed_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** running / stopping / stopped / done / failed */
    status: varchar('status', { length: 16 }).notNull().default('running'),
    format: varchar('format', { length: 32 }).notNull(),
    model: varchar('model', { length: 64 }).notNull(),
    startedBy: uuid('started_by'),
    perMinute: integer('per_minute').notNull().default(30),
    total: integer('total').notNull().default(0),
    done: integer('done').notNull().default(0),
    embedded: integer('embedded').notNull().default(0),
    unchanged: integer('unchanged').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    /** Product ids still to do, in order (fixed at start so a resume does exactly the rest). */
    productIds: jsonb('product_ids').$type<string[]>().default([]).notNull(),
    cursor: integer('cursor').notNull().default(0),
    estimateUsd: decimal('estimate_usd', { precision: 12, scale: 6 })
      .notNull()
      .default('0'),
    spentUsd: decimal('spent_usd', { precision: 12, scale: 6 })
      .notNull()
      .default('0'),
    reportBefore: jsonb('report_before').$type<Record<string, unknown>>(),
    reportAfter: jsonb('report_after').$type<Record<string, unknown>>(),
    lastError: text('last_error'),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('product_reembed_runs_org_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);
