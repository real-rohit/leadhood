import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { conversations } from './conversations.js';
import { products } from './products.js';

/**
 * Teach product search (chat brain v3, package D5; migration 0472). Every table has FORCE row-level
 * security on app.current_org_id: read and write through DiscoveryFeedbackRepository.
 */

/** A shown lot as stored with the search (name and first photo, for the feedback card). */
export interface ShownLot {
  productId: string;
  name: string;
  photo: string | null;
  verdict: string;
}

/** What engine v2 showed in a chat (one row per search with source ai_chat). */
export const discoveryFeedbackSearches = pgTable(
  'discovery_feedback_searches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'cascade',
    }),
    query: text('query').notNull().default(''),
    askedFor: text('asked_for').notNull().default(''),
    /** Normalised request words (see request-key.util.ts): what pairs are matched on. */
    requestKey: text('request_key').notNull().default(''),
    /** The requirement lines (English) the engine read. */
    requirement: jsonb('requirement').$type<string[]>().notNull().default([]),
    /** Name-like words the catalog did not know (term constraints): alias candidates. */
    terms: jsonb('terms').$type<string[]>().notNull().default([]),
    /** Must-have facet constraints the customer said: { key, values }. */
    musts: jsonb('musts')
      .$type<Array<{ key: string; values: string[] }>>()
      .notNull()
      .default([]),
    answerType: varchar('answer_type', { length: 32 }).notNull(),
    shownIds: jsonb('shown_ids').$type<string[]>().notNull().default([]),
    shown: jsonb('shown').$type<ShownLot[]>().notNull().default([]),
    /** Last customer lines before the search (for the queue's chat context and test cases). */
    context: jsonb('context')
      .$type<Array<{ who: 'customer' | 'business'; text: string }>>()
      .notNull()
      .default([]),
    /** The customer photo searched with (D4 photo-verdict hook): { storageKey?, url?, mimeType?, mediaId? }. */
    photoRef: jsonb('photo_ref').$type<{
      storageKey?: string;
      url?: string;
      mimeType?: string;
      mediaId?: string;
    } | null>(),
    /** What the correction step changed for this search (null = nothing). */
    step: jsonb('step').$type<Record<string, unknown> | null>(),
    signalsScannedAt: timestamp('signals_scanned_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('discovery_feedback_searches_conv_idx').on(
      t.organizationId,
      t.conversationId,
      t.createdAt,
    ),
    index('discovery_feedback_searches_scan_idx').on(
      t.organizationId,
      t.signalsScannedAt,
      t.createdAt,
    ),
  ],
);

/** right | wrong (it is this one) | not_have (we do not have this) | not_request (not a product request) */
export type FeedbackVerdict = 'right' | 'wrong' | 'not_have' | 'not_request';

export const discoveryFeedback = pgTable(
  'discovery_feedback',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    searchId: uuid('search_id').references(() => discoveryFeedbackSearches.id, {
      onDelete: 'set null',
    }),
    messageId: uuid('message_id'),
    conversationId: uuid('conversation_id'),
    verdict: varchar('verdict', { length: 24 })
      .$type<FeedbackVerdict>()
      .notNull(),
    correctProductId: uuid('correct_product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    wrongProductIds: jsonb('wrong_product_ids')
      .$type<string[]>()
      .notNull()
      .default([]),
    /** Optional: what was wrong on a lot's card ({ productId, key, value }). */
    attributeFix: jsonb('attribute_fix').$type<{
      productId: string;
      key: string;
      value: unknown;
    } | null>(),
    note: text('note'),
    givenBy: uuid('given_by'),
    givenRole: varchar('given_role', { length: 24 }),
    via: varchar('via', { length: 16 }).notNull().default('web'),
    /** true = applied without approval (the giver's role is in the auto-apply list). */
    applied: boolean('applied').notNull().default(false),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('discovery_feedback_org_created_idx').on(
      t.organizationId,
      t.createdAt,
    ),
    index('discovery_feedback_msg_idx').on(t.organizationId, t.messageId),
  ],
);

export type PairPolarity = 'positive' | 'negative';
export type PairStatus = 'pending' | 'active' | 'rejected' | 'undone';
/** feedback (one tap) | signal (automatic, confirmed by a person) | teach (owner taught in words) */
export type PairSource = 'feedback' | 'signal' | 'teach';

/** request ↔ lot: positive = the right lot for this request; negative = shown, and wrong. */
export const discoveryFeedbackPairs = pgTable(
  'discovery_feedback_pairs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    requestKey: text('request_key').notNull(),
    requestText: text('request_text').notNull().default(''),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    polarity: varchar('polarity', { length: 12 })
      .$type<PairPolarity>()
      .notNull(),
    status: varchar('status', { length: 16 })
      .$type<PairStatus>()
      .notNull()
      .default('pending'),
    source: varchar('source', { length: 16 }).$type<PairSource>().notNull(),
    feedbackId: uuid('feedback_id').references(() => discoveryFeedback.id, {
      onDelete: 'set null',
    }),
    proposalId: uuid('proposal_id'),
    createdBy: uuid('created_by'),
    createdRole: varchar('created_role', { length: 24 }),
    approvedBy: uuid('approved_by'),
    approvedRole: varchar('approved_role', { length: 24 }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('discovery_feedback_pairs_active_idx').on(
      t.organizationId,
      t.status,
      t.requestKey,
    ),
  ],
);

/**
 * pair (right / wrong lot for a request) | alias (a name customers use) | not_stocked (we do not have
 * it) | truth_value (a card value looks wrong) | miss (the result was a miss) | evidence (a shown lot led
 * to a visit, proforma or sale)
 */
export type ProposalKind =
  'pair' | 'alias' | 'not_stocked' | 'truth_value' | 'miss' | 'evidence';
export type ProposalStatus = 'pending' | 'approved' | 'rejected' | 'undone';
/** feedback | signal (automatic from the ledger and the chat) | teach (owner in words / MCP) */
export type ProposalOrigin = 'feedback' | 'signal' | 'teach';

export const discoveryFeedbackProposals = pgTable(
  'discovery_feedback_proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 24 }).$type<ProposalKind>().notNull(),
    status: varchar('status', { length: 16 })
      .$type<ProposalStatus>()
      .notNull()
      .default('pending'),
    origin: varchar('origin', { length: 16 }).$type<ProposalOrigin>().notNull(),
    /** Automatic signals: staff_sent_other | customer_rejected | asked_again | outcome. */
    signal: varchar('signal', { length: 32 }),
    title: text('title').notNull().default(''),
    requestKey: text('request_key').notNull().default(''),
    requestText: text('request_text').notNull().default(''),
    payload: jsonb('payload')
      .$type<Record<string, any>>()
      .notNull()
      .default({}),
    /** Chat lines, counts, what was shown: why this is proposed. */
    evidence: jsonb('evidence')
      .$type<Record<string, any>>()
      .notNull()
      .default({}),
    /** What changed because of this (filled when applied). */
    effect: jsonb('effect').$type<Record<string, any>>().notNull().default({}),
    dedupeKey: text('dedupe_key'),
    feedbackId: uuid('feedback_id').references(() => discoveryFeedback.id, {
      onDelete: 'set null',
    }),
    searchId: uuid('search_id').references(() => discoveryFeedbackSearches.id, {
      onDelete: 'set null',
    }),
    conversationId: uuid('conversation_id'),
    proposedBy: uuid('proposed_by'),
    proposedRole: varchar('proposed_role', { length: 24 }),
    decidedBy: uuid('decided_by'),
    decidedRole: varchar('decided_role', { length: 24 }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionNote: text('decision_note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('discovery_feedback_proposals_org_status_idx').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    uniqueIndex('discovery_feedback_proposals_dedupe_uq')
      .on(t.organizationId, t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
  ],
);

/** A permanent discovery test case (D6 DiscoveryCase JSON) made from an accepted correction. */
export const discoveryFeedbackCases = pgTable(
  'discovery_feedback_cases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    caseId: varchar('case_id', { length: 80 }).notNull(),
    proposalId: uuid('proposal_id').references(
      () => discoveryFeedbackProposals.id,
      {
        onDelete: 'set null',
      },
    ),
    feedbackId: uuid('feedback_id').references(() => discoveryFeedback.id, {
      onDelete: 'set null',
    }),
    caseJson: jsonb('case_json').$type<Record<string, any>>().notNull(),
    /** The golden version file this case was first written to (null = not exported yet). */
    exportedVersion: varchar('exported_version', { length: 24 }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('discovery_feedback_cases_case_uq').on(
      t.organizationId,
      t.caseId,
    ),
  ],
);

export const discoveryFeedbackAudit = pgTable(
  'discovery_feedback_audit',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** feedback | pair | proposal | case */
    itemKind: varchar('item_kind', { length: 16 }).notNull(),
    itemId: uuid('item_id').notNull(),
    action: varchar('action', { length: 24 }).notNull(),
    actorId: uuid('actor_id'),
    actorRole: varchar('actor_role', { length: 24 }),
    via: varchar('via', { length: 16 }).notNull(),
    detail: jsonb('detail')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('discovery_feedback_audit_item_idx').on(
      t.organizationId,
      t.itemKind,
      t.itemId,
      t.createdAt,
    ),
  ],
);

export type DiscoveryFeedbackSearchRow =
  typeof discoveryFeedbackSearches.$inferSelect;
export type DiscoveryFeedbackRow = typeof discoveryFeedback.$inferSelect;
export type DiscoveryFeedbackPairRow =
  typeof discoveryFeedbackPairs.$inferSelect;
export type DiscoveryFeedbackProposalRow =
  typeof discoveryFeedbackProposals.$inferSelect;
export type DiscoveryFeedbackCaseRow =
  typeof discoveryFeedbackCases.$inferSelect;
