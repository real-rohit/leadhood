import {
  pgTable,
  uuid,
  varchar,
  text,
  jsonb,
  numeric,
  real,
  integer,
  timestamp,
  index,
  uniqueIndex,
  vector,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { users } from './users.js';
import { productCategories, products } from './products.js';

/**
 * Vendors / suppliers (docs/future-plans/vendor-segment-audit-2026-10-12.md §5, Phase 2).
 *
 * A vendor is a lead whose customer type runs in `collect` mode (segment_playbooks.mode): someone who
 * wants to SELL to the business, not buy from it. The AI never pitches to them; it records what they
 * offer here so the owner can see who sells what and call a vendor when a customer asks for a
 * product the catalog does not have (product_demand_misses / lead_enquiries).
 *
 * Matching is the SAME engine product discovery uses (product-embedding.service.ts hybridSearchByText):
 * full-text (`search_vector`, generated in migration 0151) + pg_trgm fuzzy name match + the catalog's
 * text embedding model (`embedding`), fused with Reciprocal Rank Fusion. Nothing industry-specific
 * is hard-coded; an offering's catalog link comes from that search, not from word lists.
 */

export type VendorKind = 'goods' | 'service' | 'other';
export type VendorOfferingStatus = 'ai_draft' | 'confirmed' | 'rejected';

export interface VendorMediaRef {
  url?: string;
  storageKey?: string;
  mediaType?: string;
  messageId?: string;
}

/** Vendor suite (docs/vendors/vendor-suite-plan.md, contracts in docs/vendors/contracts.md). */
export type VendorProfileStatus = 'active' | 'needs_check' | 'suggested_remove' | 'removed';
export type VendorVerdict =
  | 'goods_vendor'
  | 'service_vendor'
  | 'buyer'
  | 'auto_reply'
  | 'spam'
  | 'peer_business'
  | 'unclear';
export type VendorVerdictSource = 'rule' | 'ai' | 'human';
export type VendorProfileSource =
  | 'chat'
  | 'label'
  | 'customer_type'
  | 'group'
  | 'capture'
  | 'import'
  | 'manual';
export type VendorCatalogueStatus = 'none' | 'requested' | 'received';
export type VendorEvidenceKind = 'message' | 'call' | 'pdf' | 'website' | 'group' | 'manual';
/** Where an offering's facts came from. ref = message id / call event id / catalogue id + page / url. */
export interface VendorOfferingEvidence {
  kind: VendorEvidenceKind;
  ref?: string | null;
  excerpt?: string | null;
}
export type VendorOfferingSource = 'chat' | 'call' | 'pdf' | 'website' | 'group' | 'capture' | 'manual' | 'ai';
export type VendorMediaSource = 'chat' | 'group' | 'catalogue_pdf' | 'website' | 'upload';
export type VendorMediaLabelStatus = 'ai' | 'edited';
export type VendorCatalogueKind = 'pdf' | 'website' | 'images';
export type VendorCatalogueRunStatus = 'queued' | 'reading' | 'done' | 'failed';
export type VendorCatalogueSource = 'chat' | 'group' | 'upload' | 'link';
export type VendorOutreachGoal = 'catalogue' | 'rates' | 'custom';
export type VendorOutreachStatus = 'active' | 'done' | 'cancelled';

export const vendorProfiles = pgTable(
  'vendor_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The lead/chat this vendor came in on — one profile per lead. */
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    company: varchar('company', { length: 255 }),
    contactName: varchar('contact_name', { length: 255 }),
    city: varchar('city', { length: 255 }),
    state: varchar('state', { length: 255 }),
    country: varchar('country', { length: 100 }),
    phone: varchar('phone', { length: 50 }),
    website: text('website'),
    /** goods = sells products; service = transport, design, marketing…; other. */
    vendorKind: varchar('vendor_kind', { length: 16 })
      .$type<VendorKind>()
      .default('goods')
      .notNull(),
    notes: text('notes'),
    /** Photos / price lists / catalogues the vendor sent that are not tied to one offering. */
    mediaRefs: jsonb('media_refs').$type<VendorMediaRef[]>().default([]).notNull(),
    lastContactAt: timestamp('last_contact_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    /** Lifecycle. AI only ever SUGGESTS removal (suggested_remove); a person sets removed. */
    status: varchar('status', { length: 24 })
      .$type<VendorProfileStatus>()
      .default('active')
      .notNull(),
    /** Vendor check result (VendorVerdictService). null = not checked yet. */
    verdict: varchar('verdict', { length: 24 }).$type<VendorVerdict>(),
    verdictConfidence: real('verdict_confidence'),
    /** One line with the evidence ("Only auto-reply text 'Thank you for contacting…' ×4"). */
    verdictReason: text('verdict_reason'),
    verdictAt: timestamp('verdict_at', { withTimezone: true }),
    verdictSource: varchar('verdict_source', { length: 16 }).$type<VendorVerdictSource>(),
    /** How this profile was created. null on rows made before migration 0281. */
    source: varchar('source', { length: 24 }).$type<VendorProfileSource>(),
    /** Profiler one-liner ("Sells Alaska Gold, Kashmir White slabs; Kishangarh; rates from ₹…"). */
    aiSummary: text('ai_summary'),
    /** Set when a person edits ai_summary; the profiler then never overwrites it. */
    aiSummaryEditedAt: timestamp('ai_summary_edited_at', { withTimezone: true }),
    aiCategories: jsonb('ai_categories').$type<string[]>(),
    profiledAt: timestamp('profiled_at', { withTimezone: true }),
    profileAttempts: integer('profile_attempts').default(0).notNull(),
    profileError: text('profile_error'),
    /** Set when this profile was merged into another (same phone); the row stays as status removed. */
    mergedIntoId: uuid('merged_into_id').references((): AnyPgColumn => vendorProfiles.id, {
      onDelete: 'set null',
    }),
    /** The AI asked this vendor for missing rates (migration 0389): when, and how many times (stops at 3). */
    rateAskAt: timestamp('rate_ask_at', { withTimezone: true }),
    rateAskCount: integer('rate_ask_count').default(0).notNull(),
    catalogueStatus: varchar('catalogue_status', { length: 16 })
      .$type<VendorCatalogueStatus>()
      .default('none')
      .notNull(),
    catalogueReceivedAt: timestamp('catalogue_received_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('vendor_profiles_org_lead_uidx').on(table.organizationId, table.leadId),
    index('vendor_profiles_org_kind_idx').on(table.organizationId, table.vendorKind),
    index('vendor_profiles_org_status_idx').on(table.organizationId, table.status),
    index('vendor_profiles_merged_into_idx').on(table.mergedIntoId),
  ],
);

export const vendorOfferings = pgTable(
  'vendor_offerings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendorProfiles.id, { onDelete: 'cascade' }),
    /** What the vendor called it. */
    rawName: text('raw_name').notNull(),
    /** Lowercased, punctuation-free form of rawName — the unique key per vendor. */
    normalizedKey: text('normalized_key').notNull(),
    /**
     * Catalog link found by the product hybrid search (name + semantic). Set only when the match is
     * lexically grounded (a keyword/fuzzy-name hit, not a vector-only hit) — see VendorsService.
     */
    catalogProductId: uuid('catalog_product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    catalogMatchScore: real('catalog_match_score'),
    varietyKey: text('variety_key'),
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'set null',
    }),
    categoryLabel: varchar('category_label', { length: 120 }),
    grade: varchar('grade', { length: 64 }),
    sizes: text('sizes'),
    /** Any dimension / spec the industry uses (thickness, gauge, capacity…). */
    thickness: varchar('thickness', { length: 128 }),
    quantity: text('quantity'),
    rate: numeric('rate', { precision: 14, scale: 2 }),
    rateUnit: varchar('rate_unit', { length: 32 }),
    currency: varchar('currency', { length: 8 }),
    notes: text('notes'),
    sourceMessageId: uuid('source_message_id'),
    mediaRefs: jsonb('media_refs').$type<VendorMediaRef[]>().default([]).notNull(),
    /** Classifier/extractor confidence 0–1 when the AI recorded it. */
    confidence: real('confidence'),
    status: varchar('status', { length: 16 })
      .$type<VendorOfferingStatus>()
      .default('ai_draft')
      .notNull(),
    /** Text vector of rawName + notes + category in the catalog's embedding space (same model as products). */
    embedding: vector('embedding', { dimensions: 3072 }),
    embeddedAt: timestamp('embedded_at', { withTimezone: true }),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** When the rate was quoted (message / call time), so "rate is N days old" can be shown. */
    quotedAt: timestamp('quoted_at', { withTimezone: true }),
    evidence: jsonb('evidence').$type<VendorOfferingEvidence[]>().default([]).notNull(),
    source: varchar('source', { length: 24 }).$type<VendorOfferingSource>(),
    /** Self-heal link + embed tries; the sweep stops at 3 (no retrying forever). */
    enrichAttempts: integer('enrich_attempts').default(0).notNull(),
    enrichError: text('enrich_error'),
    /** Margin last applied when this product was published to our catalog (migration 0372). */
    marginPct: numeric('margin_pct', { precision: 6, scale: 2 }),
    marginFixed: numeric('margin_fixed', { precision: 14, scale: 2 }),
    /** The vendor rate the catalog price was made from; a different rate later = "price changed". */
    catalogCost: numeric('catalog_cost', { precision: 14, scale: 2 }),
    catalogPublishedAt: timestamp('catalog_published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('vendor_offerings_vendor_key_uidx').on(table.vendorId, table.normalizedKey),
    index('vendor_offerings_org_key_idx').on(table.organizationId, table.normalizedKey),
    index('vendor_offerings_org_variety_idx').on(table.organizationId, table.varietyKey),
    index('vendor_offerings_org_status_idx').on(table.organizationId, table.status),
  ],
);

/** A catalogue the vendor sent or we added: a PDF, a website link, or a batch of images. */
export const vendorCatalogues = pgTable(
  'vendor_catalogues',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendorProfiles.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).$type<VendorCatalogueKind>().notNull(),
    storageKey: text('storage_key'),
    /** Website link, or the original media URL. */
    url: text('url'),
    fileName: varchar('file_name', { length: 255 }),
    status: varchar('status', { length: 16 })
      .$type<VendorCatalogueRunStatus>()
      .default('queued')
      .notNull(),
    pages: integer('pages'),
    productsFound: integer('products_found'),
    photosFound: integer('photos_found'),
    error: text('error'),
    source: varchar('source', { length: 16 }).$type<VendorCatalogueSource>(),
    /** message id / group message id / url. */
    sourceRef: text('source_ref'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (table) => [
    index('vendor_catalogues_org_vendor_idx').on(table.organizationId, table.vendorId),
    index('vendor_catalogues_org_status_idx').on(table.organizationId, table.status),
  ],
);

/**
 * Vendor photo library: every photo a vendor sent (chat, group, PDF page, website) or we uploaded,
 * described by the org photo read model and embedded with gemini-embedding-2 (same 3072-d space as
 * product_embeddings), so customer photos can be matched to vendor photos.
 */
export const vendorMedia = pgTable(
  'vendor_media',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    vendorId: uuid('vendor_id')
      .notNull()
      .references(() => vendorProfiles.id, { onDelete: 'cascade' }),
    offeringId: uuid('offering_id').references(() => vendorOfferings.id, { onDelete: 'set null' }),
    catalogueId: uuid('catalogue_id').references(() => vendorCatalogues.id, { onDelete: 'set null' }),
    /** Private bucket key (preferred). Read back through StorageService. */
    storageKey: text('storage_key'),
    url: text('url'),
    mimeType: varchar('mime_type', { length: 100 }),
    width: integer('width'),
    height: integer('height'),
    fileSize: integer('file_size'),
    /** sha256 hex of the bytes; unique per vendor so a re-send / re-record never duplicates. */
    contentHash: varchar('content_hash', { length: 64 }),
    source: varchar('source', { length: 16 }).$type<VendorMediaSource>().notNull(),
    /** message id / group message id / url. */
    sourceRef: text('source_ref'),
    pageNumber: integer('page_number'),
    aiCaption: text('ai_caption'),
    aiProductName: text('ai_product_name'),
    aiTags: jsonb('ai_tags').$type<string[]>(),
    /** Edited by a person; wins over ai_product_name / ai_caption. */
    productName: text('product_name'),
    caption: text('caption'),
    labelStatus: varchar('label_status', { length: 16 })
      .$type<VendorMediaLabelStatus>()
      .default('ai')
      .notNull(),
    embedding: vector('embedding', { dimensions: 3072 }),
    embeddedAt: timestamp('embedded_at', { withTimezone: true }),
    embedAttempts: integer('embed_attempts').default(0).notNull(),
    embedError: text('embed_error'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('vendor_media_vendor_hash_uidx').on(table.vendorId, table.contentHash),
    index('vendor_media_org_vendor_idx').on(table.organizationId, table.vendorId),
    index('vendor_media_org_embedded_idx').on(table.organizationId, table.embeddedAt),
    index('vendor_media_offering_idx').on(table.offeringId),
  ],
);

/**
 * Outreach campaign ("Ask for catalogue"): one vendor_outreach task per vendor, split evenly over
 * the assignees. Tasks link back via tasks.metadata.campaignId (task_type 'vendor_outreach').
 */
export const vendorOutreachCampaigns = pgTable(
  'vendor_outreach_campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 200 }).notNull(),
    goal: varchar('goal', { length: 16 }).$type<VendorOutreachGoal>().default('catalogue').notNull(),
    messageTemplate: text('message_template'),
    assigneeIds: jsonb('assignee_ids').$type<string[]>().default([]).notNull(),
    vendorIds: jsonb('vendor_ids').$type<string[]>().default([]).notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }),
    status: varchar('status', { length: 16 })
      .$type<VendorOutreachStatus>()
      .default('active')
      .notNull(),
    /** "Refresh catalogue every N days" (e.g. 90). null = no repeat. */
    repeatDays: integer('repeat_days'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('vendor_outreach_campaigns_org_status_idx').on(table.organizationId, table.status)],
);
