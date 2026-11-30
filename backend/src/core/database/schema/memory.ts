import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';

/**
 * Agent memory v2 (docs/agent-memory/PLAN.md, migrations 0360–0364). Value sets for scope_kind,
 * mem_type, provenance and block labels live in modules/memory/contracts.ts (the schema never
 * imports a module). `tsv` is a generated tsvector column written in the migration only.
 */

const tz = (name: string) => timestamp(name, { withTimezone: true });
const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });

export type MemorySourceRefJson = { kind: string; id?: string; table?: string };

export const memoryFacts = pgTable(
  'memory_facts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    /** org | member | employee | lead | vendor */
    scopeKind: text('scope_kind').notNull(),
    scopeId: uuid('scope_id').notNull(),
    /** semantic | episodic | procedural */
    memType: text('mem_type').default('semantic').notNull(),
    slotKey: text('slot_key'),
    text: text('text').notNull(),
    embedding: vector('embedding', { dimensions: 3072 }),
    importance: real('importance').default(0.5).notNull(),
    confidence: real('confidence').default(0.7).notNull(),
    /** owner | staff | customer | vendor | self | system */
    provenance: text('provenance').default('self').notNull(),
    trusted: boolean('trusted').default(false).notNull(),
    pinned: boolean('pinned').default(false).notNull(),
    validFrom: tz('valid_from').defaultNow().notNull(),
    validTo: tz('valid_to'),
    supersededBy: uuid('superseded_by'),
    sourceRefs: jsonb('source_refs').$type<MemorySourceRefJson[]>().default([]).notNull(),
    usedCount: integer('used_count').default(0).notNull(),
    lastUsedAt: tz('last_used_at'),
    version: integer('version').default(1).notNull(),
    createdBy: uuid('created_by'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
    archivedAt: tz('archived_at'),
    deletedAt: tz('deleted_at'),
    /** verified | stated | inferred | statistical (migration 0451, chat brain v3 P5). */
    factClass: text('fact_class').default('inferred'),
    /** When the fact must be checked again (prices, stock, freight). */
    reviewAt: tz('review_at'),
    /** Customer-file section of a lead fact: identity | project | taste | shown | objection | promise | relationship | state | other. */
    topic: text('topic'),
  },
  (t) => [
    index('memory_facts_scope_live_idx')
      .on(t.organizationId, t.scopeKind, t.scopeId)
      .where(sql`${t.validTo} IS NULL AND ${t.deletedAt} IS NULL`),
    uniqueIndex('memory_facts_slot_live_uidx')
      .on(t.organizationId, t.scopeKind, t.scopeId, t.slotKey)
      .where(sql`${t.slotKey} IS NOT NULL AND ${t.validTo} IS NULL AND ${t.deletedAt} IS NULL`),
    index('memory_facts_scope_all_idx').on(t.organizationId, t.scopeKind, t.scopeId, t.createdAt),
    index('memory_facts_review_idx')
      .on(t.organizationId, t.reviewAt)
      .where(sql`${t.reviewAt} IS NOT NULL AND ${t.validTo} IS NULL AND ${t.deletedAt} IS NULL`),
    // HNSW on the halfvec cast lives in migration 0451 only (drizzle cannot express the cast).
  ],
);

export const memoryFactVersions = pgTable(
  'memory_fact_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    factId: uuid('fact_id')
      .notNull()
      .references(() => memoryFacts.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    text: text('text').notNull(),
    changedBy: uuid('changed_by'),
    /** create | edit | supersede | archive | delete | restore */
    change: text('change').default('edit').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [index('memory_fact_versions_fact_idx').on(t.organizationId, t.factId, t.version)],
);

export const memoryLinks = pgTable(
  'memory_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    fromFact: uuid('from_fact')
      .notNull()
      .references(() => memoryFacts.id, { onDelete: 'cascade' }),
    toFact: uuid('to_fact').references(() => memoryFacts.id, { onDelete: 'cascade' }),
    /** lead | product | member, when the link points at an entity instead of a fact. */
    entityKind: text('entity_kind'),
    entityId: uuid('entity_id'),
    relation: text('relation').default('related').notNull(),
    weight: real('weight').default(1).notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('memory_links_from_idx').on(t.organizationId, t.fromFact),
    index('memory_links_to_idx').on(t.organizationId, t.toFact),
    index('memory_links_entity_idx').on(t.organizationId, t.entityKind, t.entityId),
  ],
);

export const memoryBlocks = pgTable(
  'memory_blocks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    scopeKind: text('scope_kind').notNull(),
    scopeId: uuid('scope_id').notNull(),
    /** persona | business | working | summary */
    label: text('label').notNull(),
    text: text('text').default('').notNull(),
    charCap: integer('char_cap').default(1200).notNull(),
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('memory_blocks_scope_label_uidx').on(t.organizationId, t.scopeKind, t.scopeId, t.label)],
);

export const memoryIngestCursors = pgTable(
  'memory_ingest_cursors',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    scopeKind: text('scope_kind').notNull(),
    scopeId: uuid('scope_id').notNull(),
    /** assistant_messages | messages | calls | onboarding */
    source: text('source').notNull(),
    /** Last row read: its created_at (rows are read strictly after it). */
    lastAt: tz('last_at'),
    lastId: text('last_id'),
    pendingCount: integer('pending_count').default(0).notNull(),
    dirtyAt: tz('dirty_at'),
    lastRunAt: tz('last_run_at'),
    lastError: text('last_error'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('memory_ingest_cursors_uidx').on(t.organizationId, t.scopeKind, t.scopeId, t.source),
    index('memory_ingest_cursors_dirty_idx').on(t.dirtyAt).where(sql`${t.dirtyAt} IS NOT NULL`),
  ],
);

/** Agent-led onboarding (migration 0365): one live session per owner per org. */
export const onboardingSessions = pgTable(
  'onboarding_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    userId: uuid('user_id').notNull(),
    currentStep: text('current_step'),
    /** Step id → field → value: answers not written yet. */
    draft: jsonb('draft').$type<Record<string, Record<string, string>>>().default({}).notNull(),
    /** A change waiting for the owner's yes: { step, field, before, after, returnTo }. */
    pendingConfirm: jsonb('pending_confirm').$type<Record<string, unknown> | null>(),
    /** Recent turns for the chat panel (capped). */
    transcript: jsonb('transcript').$type<{ role: string; text: string; at: string }[]>().default([]).notNull(),
    channel: text('channel').default('web').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('onboarding_sessions_user_uidx').on(t.organizationId, t.userId)],
);

export const onboardingChanges = pgTable(
  'onboarding_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => onboardingSessions.id, { onDelete: 'cascade' }),
    step: text('step').notNull(),
    field: text('field').notNull(),
    before: text('before'),
    after: text('after'),
    changedBy: uuid('changed_by').notNull(),
    channel: text('channel').default('web').notNull(),
    undoneAt: tz('undone_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [index('onboarding_changes_session_idx').on(t.organizationId, t.sessionId, t.createdAt)],
);

/**
 * Buyer-mind state per lead (migration 0451, chat brain v3 P5): need, taste, budget signal, decision
 * maker, timeline, objections, hidden concern, temperature, trust, next small yes. Each field keeps its
 * standing (stated / inferred / confirmed). Written by the quiet-chat job, never in the customer turn.
 * Shape: modules/memory/customer-file/customer-file.contracts.ts (BuyerMindState).
 */
export const leadBuyerStates = pgTable(
  'lead_buyer_states',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    leadId: uuid('lead_id').notNull(),
    state: jsonb('state').$type<Record<string, unknown>>().default({}).notNull(),
    version: integer('version').default(0).notNull(),
    sourceLastMessageAt: tz('source_last_message_at'),
    computedAt: tz('computed_at'),
    model: text('model'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    lastError: text('last_error'),
    updatedBy: uuid('updated_by'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('lead_buyer_states_lead_uidx').on(t.organizationId, t.leadId),
    index('lead_buyer_states_computed_idx').on(t.organizationId, t.computedAt),
  ],
);
