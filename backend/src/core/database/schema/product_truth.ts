import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { productCategories, products } from './products.js';
import { users } from './users.js';

/**
 * Product truth cards (discovery engine v2, package D1; modules/products/truth-card).
 *
 * - `product_attribute_defs`: which facts a product of an org (optionally one category) has, with
 *   the allowed values. Per business; a business type adds them from a preset (natural stone…).
 * - `product_truth_cards`: one per product; status, photo kinds, the SQL-filterable summary
 *   (facets / measures jsonb + price and stock columns) for hard filters.
 * - `product_truth_values`: one row per product and fact: value, standing (feed / ai / confirmed),
 *   confidence, who and when, and the review state.
 * - `product_truth_jobs`: background extraction runs (resumable, budget, dry run).
 *
 * Row-level security on all four (migration 0457): a session sees only rows of the org in
 * `app.current_org_id`. Read through TruthCardRepository (it sets the org per transaction).
 */

export type TruthAttrType =
  | 'select'
  | 'multi'
  | 'text'
  | 'list'
  | 'number'
  | 'boolean';
/** How a fact is filled: from the product feed, read from photos, or by a person only. */
export type TruthAttrFill = 'feed' | 'vision' | 'feed_vision' | 'person';
export type TruthStanding = 'feed' | 'ai' | 'confirmed';
export type TruthReviewReason =
  | 'low_confidence'
  | 'conflict'
  | 'staff_suggestion';

export const productAttributeDefs = pgTable(
  'product_attribute_defs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** null = every category of the org. */
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'cascade',
    }),
    /** Stable key, e.g. "base_colour". */
    key: varchar('key', { length: 60 }).notNull(),
    label: varchar('label', { length: 120 }).notNull(),
    type: varchar('type', { length: 20 }).$type<TruthAttrType>().notNull(),
    /** Allowed values for select / multi (canonical, lower case). Empty = any text. */
    allowedValues: jsonb('allowed_values')
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    /** Other spellings → allowed value (e.g. "polish" → "polished"), lower case. */
    synonyms: jsonb('synonyms')
      .$type<Record<string, string>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    unit: varchar('unit', { length: 20 }),
    /** identity | look | spec | stock | price | use | names | media */
    groupKey: varchar('group_key', { length: 20 }).default('spec').notNull(),
    fill: varchar('fill', { length: 20 })
      .$type<TruthAttrFill>()
      .default('person')
      .notNull(),
    /** products.metadata key the feed value is read from (fill feed / feed_vision). */
    feedKey: varchar('feed_key', { length: 80 }),
    /** How the feed value is read: text | number | length_mm | size | money | boolean | stock. */
    feedParse: varchar('feed_parse', { length: 20 }),
    /** Short instruction for the photo reader. */
    visionHint: text('vision_hint'),
    useAsFilter: boolean('use_as_filter').default(false).notNull(),
    useInSearchText: boolean('use_in_search_text').default(true).notNull(),
    /** Shown in the one-line catalog index. */
    useInIndex: boolean('use_in_index').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    /** Preset it came from (natural_stone…), null = added by hand. */
    preset: varchar('preset', { length: 30 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('product_attribute_defs_org_idx').on(t.organizationId, t.sortOrder),
    uniqueIndex('product_attribute_defs_org_cat_key_uq').on(
      t.organizationId,
      sql`coalesce(${t.categoryId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      t.key,
    ),
  ],
);

export const productTruthCards = pgTable(
  'product_truth_cards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    /** empty | filled | needs_review | confirmed */
    status: varchar('status', { length: 20 }).default('empty').notNull(),
    /** Per photo read: { url, kind } (full_slab, close_up, installed…). */
    photoKinds: jsonb('photo_kinds')
      .$type<Array<{ url: string; kind: string }>>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    /** Filterable facts (confirmed or confident only): key → value or values. GIN indexed. */
    facets: jsonb('facets')
      .$type<Record<string, string | string[] | boolean>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    /** Filterable numbers: key → number (thickness_mm, pieces…). */
    measures: jsonb('measures')
      .$type<Record<string, number>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    priceAmount: numeric('price_amount', { precision: 12, scale: 2 }),
    priceOnRequest: boolean('price_on_request').default(false).notNull(),
    inStock: boolean('in_stock'),
    stockQty: numeric('stock_qty', { precision: 12, scale: 2 }),
    /** One line for the catalog index (name, family, colour, pattern, price, stock). */
    indexLine: text('index_line'),
    feedFilledAt: timestamp('feed_filled_at', { withTimezone: true }),
    visionReadAt: timestamp('vision_read_at', { withTimezone: true }),
    visionModel: varchar('vision_model', { length: 60 }),
    visionCostUsd: numeric('vision_cost_usd', { precision: 10, scale: 5 }),
    photosRead: integer('photos_read').default(0).notNull(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('product_truth_cards_product_uq').on(t.productId),
    index('product_truth_cards_org_idx').on(t.organizationId, t.status),
    index('product_truth_cards_facets_gin').using('gin', t.facets),
    index('product_truth_cards_price_idx').on(t.organizationId, t.priceAmount),
  ],
);

export const productTruthValues = pgTable(
  'product_truth_values',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    attrKey: varchar('attr_key', { length: 60 }).notNull(),
    /** string | number | boolean | string[]; null = not known. */
    value: jsonb('value').$type<unknown>(),
    standing: varchar('standing', { length: 20 })
      .$type<TruthStanding>()
      .notNull(),
    /** 0..1; 1 for feed and confirmed values. */
    confidence: real('confidence').default(1).notNull(),
    /** Feed key, model id, or "web" / "mcp" for a person. */
    sourceDetail: varchar('source_detail', { length: 80 }),
    /** What the photo reader said last (kept even when a person confirmed another value). */
    aiValue: jsonb('ai_value').$type<unknown>(),
    aiConfidence: real('ai_confidence'),
    /** A value waiting for a person: staff suggestion, AI value in conflict with the feed. */
    suggestedValue: jsonb('suggested_value').$type<unknown>(),
    suggestedById: uuid('suggested_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    suggestionNote: text('suggestion_note'),
    /** none | pending | resolved */
    reviewStatus: varchar('review_status', { length: 20 })
      .default('none')
      .notNull(),
    reviewReason: varchar('review_reason', { length: 30 }).$type<
      TruthReviewReason | null
    >(),
    setById: uuid('set_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    setAt: timestamp('set_at', { withTimezone: true }).defaultNow().notNull(),
    confirmedById: uuid('confirmed_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('product_truth_values_product_key_uq').on(
      t.productId,
      t.attrKey,
    ),
    index('product_truth_values_review_idx').on(
      t.organizationId,
      t.reviewStatus,
    ),
  ],
);

export const productTruthJobs = pgTable(
  'product_truth_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** queued | running | paused | done | cancelled | failed */
    status: varchar('status', { length: 20 }).default('queued').notNull(),
    dryRun: boolean('dry_run').default(false).notNull(),
    /** { productIds?, categoryId?, onlyMissing?, limit?, feedOnly? } */
    scope: jsonb('scope')
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    model: varchar('model', { length: 60 }),
    total: integer('total').default(0).notNull(),
    processed: integer('processed').default(0).notNull(),
    failed: integer('failed').default(0).notNull(),
    /** Product ids still to do, in order (the resume point). */
    pending: jsonb('pending')
      .$type<string[]>()
      .default(sql`'[]'::jsonb`)
      .notNull(),
    estimatedUsd: numeric('estimated_usd', { precision: 10, scale: 4 }),
    spentUsd: numeric('spent_usd', { precision: 10, scale: 4 })
      .default('0')
      .notNull(),
    budgetUsd: numeric('budget_usd', { precision: 10, scale: 4 }).notNull(),
    /** Counts: values set, sent to review, dropped (not in the allowed list)… and dry-run plan. */
    summary: jsonb('summary')
      .$type<Record<string, unknown>>()
      .default(sql`'{}'::jsonb`)
      .notNull(),
    pauseReason: varchar('pause_reason', { length: 40 }),
    error: text('error'),
    startedById: uuid('started_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedVia: varchar('started_via', { length: 10 }).default('web').notNull(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('product_truth_jobs_org_idx').on(t.organizationId, t.createdAt)],
);

export type ProductAttributeDefRow = typeof productAttributeDefs.$inferSelect;
export type ProductTruthCardRow = typeof productTruthCards.$inferSelect;
export type ProductTruthValueRow = typeof productTruthValues.$inferSelect;
export type ProductTruthJobRow = typeof productTruthJobs.$inferSelect;
