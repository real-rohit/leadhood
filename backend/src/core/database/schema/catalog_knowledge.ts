import {
  index,
  jsonb,
  pgTable,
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
 * Catalog knowledge (chat brain v3, package D2; modules/products/catalog-knowledge). Per business:
 * names it does not stock and how to answer them, what customers call things, and which product
 * kinds suit which use. Only `status = 'approved'` rows reach the AI (CatalogKnowledgeLookupService).
 * Row-level security on all four tables (migration 0455).
 */

/** do_not_have | do_not_have_offer_substitute | can_source */
export type CatalogAnswerMode =
  'do_not_have' | 'do_not_have_offer_substitute' | 'can_source';
/** draft | approved | rejected */
export type CatalogKnowledgeStatus = 'draft' | 'approved' | 'rejected';
/** seed (one-off draft list) | learned (refresh job from repeated misses) | person (typed by staff) */
export type CatalogKnowledgeSource = 'seed' | 'learned' | 'person';
/** product | variety | category | not_stocked */
export type CatalogAliasTargetKind =
  'product' | 'variety' | 'category' | 'not_stocked';
/** spelling | hinglish | sound_alike | trade_name | other */
export type CatalogAliasForm =
  'spelling' | 'hinglish' | 'sound_alike' | 'trade_name' | 'other';
/** suits | suits_with_care | not_suited */
export type CatalogFitVerdict = 'suits' | 'suits_with_care' | 'not_suited';

const standing = () => ({
  status: varchar('status', { length: 16 })
    .$type<CatalogKnowledgeStatus>()
    .notNull()
    .default('draft'),
  source: varchar('source', { length: 16 })
    .$type<CatalogKnowledgeSource>()
    .notNull()
    .default('person'),
  createdById: uuid('created_by_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  approvedById: uuid('approved_by_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** A name customers ask for that the business does not stock, and how the AI answers it. */
export const catalogKnowledgeEntries = pgTable(
  'catalog_knowledge_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    /** Normalised name (catalog-knowledge-match.util.ts normalizeKey). Unique per org. */
    nameKey: text('name_key').notNull(),
    /** Short factual description of what it is (shown to staff, may be told to customers). */
    whatItIs: text('what_it_is'),
    answerMode: varchar('answer_mode', { length: 32 })
      .$type<CatalogAnswerMode>()
      .notNull()
      .default('do_not_have'),
    /** Stocked products a person approved as the closest look (used only in the substitute mode). */
    substituteProductIds: jsonb('substitute_product_ids')
      .$type<string[]>()
      .notNull()
      .default([]),
    /** Or an attribute description of the substitute ("grey Indian granite, plain look"). */
    substituteDescription: text('substitute_description'),
    /** How the substitute differs from what was asked ("ours is granite, harder, with a speckled look"). */
    difference: text('difference'),
    /** Asks, customers, sample queries that led to the draft. */
    evidence: jsonb('evidence')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    ...standing(),
  },
  (t) => [
    uniqueIndex('catalog_knowledge_entries_org_key_uidx').on(
      t.organizationId,
      t.nameKey,
    ),
    index('catalog_knowledge_entries_org_status_idx').on(
      t.organizationId,
      t.status,
    ),
  ],
);

/** Another name or spelling customers use, and what it means in this catalog. */
export const catalogKnowledgeAliases = pgTable(
  'catalog_knowledge_aliases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    alias: varchar('alias', { length: 120 }).notNull(),
    aliasKey: text('alias_key').notNull(),
    /** Spelling-insensitive key (doubled letters, Hinglish vowel and consonant spellings folded). */
    looseKey: text('loose_key').notNull(),
    /** Sound-alike key (consonant skeleton); used only for long enough words. */
    soundKey: text('sound_key').notNull(),
    targetKind: varchar('target_kind', { length: 16 })
      .$type<CatalogAliasTargetKind>()
      .notNull(),
    targetProductId: uuid('target_product_id').references(() => products.id, {
      onDelete: 'cascade',
    }),
    targetVarietyKey: text('target_variety_key'),
    targetVarietyName: varchar('target_variety_name', { length: 160 }),
    targetCategoryId: uuid('target_category_id').references(
      () => productCategories.id,
      { onDelete: 'cascade' },
    ),
    targetEntryId: uuid('target_entry_id').references(
      () => catalogKnowledgeEntries.id,
      { onDelete: 'cascade' },
    ),
    form: varchar('form', { length: 16 })
      .$type<CatalogAliasForm>()
      .notNull()
      .default('spelling'),
    evidence: jsonb('evidence')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    note: text('note'),
    ...standing(),
  },
  (t) => [
    uniqueIndex('catalog_knowledge_aliases_org_key_uidx').on(
      t.organizationId,
      t.aliasKey,
    ),
    index('catalog_knowledge_aliases_org_status_idx').on(
      t.organizationId,
      t.status,
    ),
    index('catalog_knowledge_aliases_entry_idx').on(t.targetEntryId),
  ],
);

/** Which product kind suits which use ("Polished marble" × "Kitchen counter" = suits with care). */
export const catalogFitRules = pgTable(
  'catalog_fit_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productKind: varchar('product_kind', { length: 120 }).notNull(),
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'set null',
    }),
    useCase: varchar('use_case', { length: 120 }).notNull(),
    verdict: varchar('verdict', { length: 16 })
      .$type<CatalogFitVerdict>()
      .notNull()
      .default('suits'),
    thicknessNote: varchar('thickness_note', { length: 120 }),
    notes: text('notes'),
    ...standing(),
  },
  (t) => [
    index('catalog_fit_rules_org_status_idx').on(t.organizationId, t.status),
  ],
);

/** Every create / edit / approve / reject / delete, with before and after. */
export const catalogKnowledgeAudit = pgTable(
  'catalog_knowledge_audit',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** entry | alias | fit_rule */
    itemKind: varchar('item_kind', { length: 16 }).notNull(),
    itemId: uuid('item_id').notNull(),
    /** create | update | approve | reject | delete */
    action: varchar('action', { length: 24 }).notNull(),
    actorId: uuid('actor_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** web | mcp | job | seed */
    via: varchar('via', { length: 10 }).notNull().default('web'),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('catalog_knowledge_audit_item_idx').on(
      t.organizationId,
      t.itemKind,
      t.itemId,
      t.createdAt,
    ),
  ],
);

export type CatalogKnowledgeEntryRow =
  typeof catalogKnowledgeEntries.$inferSelect;
export type CatalogKnowledgeAliasRow =
  typeof catalogKnowledgeAliases.$inferSelect;
export type CatalogFitRuleRow = typeof catalogFitRules.$inferSelect;
