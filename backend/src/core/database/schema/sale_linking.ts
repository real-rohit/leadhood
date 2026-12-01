import {
  index,
  jsonb,
  numeric,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { leads } from './leads.js';
import { organizations } from './organizations.js';
import { sales } from './sales.js';
import { users } from './users.js';

/**
 * Link every sale (package S2, modules/sales/linking), migration 0468.
 *
 * - `sale_link_proposals`: for an unlinked sale (or an old sale-form entry with no sale yet, from the
 *   backfill), the leads the matcher found, with confidence and reasons, and the decision.
 * - `lead_merges`: each merge of two leads of one person, with every moved row id, so it can be undone.
 *
 * Both have row-level security (FORCE); every query runs in `withOrg`.
 */

/** sale = a row of `sales`; form_entry = an `ops_form_submissions` row of a sale form (backfill). */
export type SaleLinkSubjectType = 'sale' | 'form_entry';
/** open = waiting; linked; dismissed (kept unlinked); not_sale (not a customer sale); superseded. */
export type SaleLinkStatus =
  'open' | 'linked' | 'dismissed' | 'not_sale' | 'superseded';
/** live = a new sale; backfill = an old record (proposal only); group = asked in the group. */
export type SaleLinkOrigin = 'live' | 'backfill' | 'group';
export type SaleLinkMethod = 'phone' | 'name' | 'none';
export type SaleLinkBand = 'high' | 'medium' | 'low' | 'none';

/** Why a candidate scored as it did: a code (translated on screen) and its values. */
export interface SaleLinkReason {
  code:
    | 'phone'
    | 'phone_shared'
    | 'phone_differs'
    | 'name_exact'
    | 'name_close'
    | 'name_partial'
    | 'city'
    | 'city_differs'
    | 'salesperson'
    | 'product_chat'
    | 'recent_chat'
    | 'recent_visit'
    | 'won_customer'
    | 'ai_tiebreak';
  /** Values for the sentence, e.g. { name, city, lot, days }. */
  params?: Record<string, string | number>;
  /** The same sentence in English (MCP and logs). */
  text: string;
  weight: number;
}

export interface SaleLinkCandidate {
  leadId: string;
  name: string | null;
  phone: string | null;
  city: string | null;
  stage: string | null;
  stageKind: string | null;
  assignedUserId: string | null;
  confidence: number;
  reasons: SaleLinkReason[];
}

export const saleLinkProposals = pgTable(
  'sale_link_proposals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subjectType: varchar('subject_type', { length: 16 })
      .$type<SaleLinkSubjectType>()
      .notNull(),
    subjectId: uuid('subject_id').notNull(),
    saleId: uuid('sale_id').references(() => sales.id, {
      onDelete: 'cascade',
    }),
    formId: uuid('form_id'),
    status: varchar('status', { length: 16 })
      .$type<SaleLinkStatus>()
      .notNull()
      .default('open'),
    origin: varchar('origin', { length: 16 })
      .$type<SaleLinkOrigin>()
      .notNull()
      .default('live'),
    method: varchar('method', { length: 16 })
      .$type<SaleLinkMethod>()
      .notNull()
      .default('none'),
    band: varchar('band', { length: 8 })
      .$type<SaleLinkBand>()
      .notNull()
      .default('none'),
    confidence: numeric('confidence', { precision: 4, scale: 3 }),
    bestLeadId: uuid('best_lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    candidates: jsonb('candidates')
      .$type<SaleLinkCandidate[]>()
      .notNull()
      .default([]),
    tieBreak: jsonb('tie_break').$type<Record<string, unknown> | null>(),
    groupAsk: jsonb('group_ask').$type<Record<string, unknown> | null>(),
    decidedLeadId: uuid('decided_lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    decidedBy: uuid('decided_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    /** auto | person | group | bulk | created_lead | not_sale | dismissed */
    decision: varchar('decision', { length: 24 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('sale_link_proposals_subject_uq').on(
      t.organizationId,
      t.subjectType,
      t.subjectId,
    ),
    index('sale_link_proposals_open_idx').on(
      t.organizationId,
      t.status,
      t.band,
    ),
    index('sale_link_proposals_sale_idx').on(t.saleId),
  ],
);

/** Table → ids of the rows moved from the merged lead to the survivor (undo puts them back). */
export type LeadMergeMoved = Record<string, string[]>;

export const leadMerges = pgTable(
  'lead_merges',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    survivorLeadId: uuid('survivor_lead_id').notNull(),
    mergedLeadId: uuid('merged_lead_id').notNull(),
    /** done | undone */
    status: varchar('status', { length: 16 }).notNull().default('done'),
    reason: varchar('reason', { length: 500 }),
    moved: jsonb('moved').$type<LeadMergeMoved>().notNull().default({}),
    /** The two leads' fields before the merge (survivor fields filled from the merged lead come back). */
    snapshot: jsonb('snapshot')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    mergedBy: uuid('merged_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    undoneBy: uuid('undone_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('lead_merges_org_idx').on(t.organizationId, t.createdAt),
    index('lead_merges_merged_idx').on(t.mergedLeadId),
  ],
);
