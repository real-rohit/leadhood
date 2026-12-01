import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  numeric,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { evaluations } from './ai_eval.js';

/**
 * Chat brain v3, package P9: the learning core (docs/ai/continuous-learning-memory-architecture-2026-11.md
 * §2.4, §3 – §6). Migration 0452. Every table is org-scoped and has row-level security on
 * `app.current_org_id` (set per transaction by modules/learning/learning-db.util.ts `withOrg`).
 *
 * Names: the spec's `approvals` and `conflicts` are `learning_approvals` and `learning_conflicts` here, so
 * they do not read as the app-wide approval requests (modules/approvals).
 */

export const PLAYBOOK_KINDS = [
  'style',
  'qualification',
  'objection_move',
  'followup_timing',
  'example_chat',
] as const;
export type PlaybookKind = (typeof PLAYBOOK_KINDS)[number];

export const PLAYBOOK_STATUSES = [
  'candidate',
  'pending_approval',
  'shadow',
  'active',
  'rejected',
  'superseded',
  'expired',
] as const;
export type PlaybookStatus = (typeof PLAYBOOK_STATUSES)[number];

/** Where a learning input came from (owner Train actions, live-chat learning, import, legacy queue). */
export const LEARNING_SOURCES = [
  'owner_instruction',
  'corrected_reply',
  'example_chat',
  'explained_mistake',
  'stated_fact',
  'ai_inferred',
  'coaching',
  'legacy_review',
  'seed_import',
] as const;
export type LearningSource = (typeof LEARNING_SOURCES)[number];

/** What the classifier says an input is (§3.1). */
export const LEARNING_CLASSES = [
  'fact',
  'style',
  'approach',
  'policy',
  /** F5: an exact before / after change of the briefing or one handbook topic (never from the classifier). */
  'briefing_edit',
] as const;
export type LearningClass = (typeof LEARNING_CLASSES)[number];
/** What the teaching classifier may answer (a briefing edit is proposed with its exact text instead). */
export const CLASSIFIER_CLASSES = ['fact', 'style', 'approach', 'policy'] as const;

export const CANDIDATE_STATUSES = [
  /** Saved, waiting for an approver. */
  'pending_approval',
  /** "Later": still waiting, with a review date. */
  'deferred',
  'approved',
  'rejected',
  /** Replaced by a newer candidate (edit) or folded into another. */
  'superseded',
  /** Blocked by an open conflict (learning_conflicts) until the owner answers. */
  'conflict',
] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

export const AGENT_VERSION_STATUSES = [
  'draft',
  'shadow',
  'live',
  'retired',
] as const;
export type AgentVersionStatus = (typeof AGENT_VERSION_STATUSES)[number];

/** Actor kinds as in the ledger (customer / ai / staff / owner / system). */
export type LearningActorKind =
  'customer' | 'ai' | 'staff' | 'owner' | 'system';

export const playbookItems = pgTable(
  'playbook_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).$type<PlaybookKind>().notNull(),
    // Structured trigger ("when"). NULL = any. Matched exactly (case-insensitive), never by vectors.
    whenCustomerType: varchar('when_customer_type', { length: 80 }),
    whenProductFamily: varchar('when_product_family', { length: 80 }),
    whenStage: varchar('when_stage', { length: 80 }),
    whenObjection: varchar('when_objection', { length: 80 }),
    whenChannel: varchar('when_channel', { length: 32 }),
    /** The behavior, one or two sentences ("do"). */
    doText: text('do_text').notNull(),
    /** A real chat that shows it: "conversations:<id>" or "messages:<id>". */
    exampleRef: text('example_ref'),
    /** org | product | channel | team | segment */
    scope: varchar('scope', { length: 16 }).default('org').notNull(),
    scopeRef: varchar('scope_ref', { length: 120 }),
    source: varchar('source', { length: 32 }).$type<LearningSource>().notNull(),
    sourceActorKind: varchar('source_actor_kind', {
      length: 16,
    }).$type<LearningActorKind>(),
    sourceActorId: uuid('source_actor_id'),
    /** Conflict order level 1 (law) … 6 (customer request); see learning-rules.util.ts. */
    authority: integer('authority').notNull(),
    /** 1 wording, 2 selling approach, 3 commercial promise. */
    riskTier: integer('risk_tier').notNull(),
    status: varchar('status', { length: 20 })
      .$type<PlaybookStatus>()
      .default('candidate')
      .notNull(),
    version: integer('version').default(1).notNull(),
    supersedesId: uuid('supersedes_id'),
    /** Same-idea signature (trigger + behavior), shared with learning_candidates.signature. */
    signature: varchar('signature', { length: 64 }).notNull(),
    candidateId: uuid('candidate_id'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    reviewAt: timestamp('review_at', { withTimezone: true }),
    helpedCount: integer('helped_count').default(0).notNull(),
    hurtCount: integer('hurt_count').default(0).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('playbook_items_org_status_idx').on(t.organizationId, t.status),
    index('playbook_items_org_trigger_idx').on(
      t.organizationId,
      t.kind,
      t.whenCustomerType,
      t.whenProductFamily,
      t.whenStage,
      t.whenObjection,
      t.whenChannel,
    ),
    index('playbook_items_org_signature_idx').on(t.organizationId, t.signature),
  ],
);

export const learningCandidates = pgTable(
  'learning_candidates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    source: varchar('source', { length: 32 }).$type<LearningSource>().notNull(),
    /** What the person or job gave, as written (instruction, explanation, corrected reply text). */
    inputText: text('input_text').notNull(),
    /** What the classifier understood (shown to the person before saving). */
    understood: jsonb('understood')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    learningClass: varchar('learning_class', { length: 16 })
      .$type<LearningClass>()
      .notNull(),
    /** The proposed playbook item / fact / policy change: kind, when, do, scope, supersedesId. */
    proposal: jsonb('proposal')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    riskTier: integer('risk_tier').notNull(),
    authority: integer('authority').notNull(),
    status: varchar('status', { length: 20 })
      .$type<CandidateStatus>()
      .default('pending_approval')
      .notNull(),
    signature: varchar('signature', { length: 64 }).notNull(),
    proposerKind: varchar('proposer_kind', { length: 16 })
      .$type<LearningActorKind>()
      .notNull(),
    proposerId: uuid('proposer_id'),
    proposerRole: varchar('proposer_role', { length: 32 }),
    /** The rejected candidate this one re-proposes with new evidence. */
    previousRejectedId: uuid('previous_rejected_id'),
    /** ai_learning_reviews row this was mapped from (read-only mapping; the old row is never changed). */
    legacyReviewId: uuid('legacy_review_id'),
    appliedItemId: uuid('applied_item_id'),
    appliedVersionId: uuid('applied_version_id'),
    /** Plain-words reason for a system decision (blocked by authority, duplicate, cap…). */
    note: text('note'),
    reviewAt: timestamp('review_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('learning_candidates_org_status_idx').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index('learning_candidates_org_signature_idx').on(
      t.organizationId,
      t.signature,
    ),
    uniqueIndex('learning_candidates_legacy_uq')
      .on(t.organizationId, t.legacyReviewId)
      .where(sql`${t.legacyReviewId} IS NOT NULL`),
  ],
);

/** candidate / fact / item / version → ledger events, conversations, messages, mistakes (many-to-many). */
export const evidenceLinks = pgTable(
  'evidence_links',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** candidate | fact | item | version */
    subjectKind: varchar('subject_kind', { length: 16 }).notNull(),
    subjectId: uuid('subject_id').notNull(),
    /** ledger_event | conversation | message | episode | ai_mistake | legacy_review | coaching_session | evaluation */
    evidenceKind: varchar('evidence_kind', { length: 24 }).notNull(),
    evidenceId: text('evidence_id').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('evidence_links_uq').on(
      t.organizationId,
      t.subjectKind,
      t.subjectId,
      t.evidenceKind,
      t.evidenceId,
    ),
    index('evidence_links_evidence_idx').on(
      t.organizationId,
      t.evidenceKind,
      t.evidenceId,
    ),
  ],
);

/** Who decided what about a candidate (§5): the approver is always stored. */
export const learningApprovals = pgTable(
  'learning_approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id').notNull(),
    /** approved | rejected | deferred | edited | auto_rejected | auto_applied */
    decision: varchar('decision', { length: 20 }).notNull(),
    deciderKind: varchar('decider_kind', { length: 16 })
      .$type<LearningActorKind>()
      .notNull(),
    deciderId: uuid('decider_id'),
    deciderRole: varchar('decider_role', { length: 32 }),
    /** What the approver changed (before / after of the proposal), if anything. */
    edit: jsonb('edit').$type<Record<string, any>>(),
    /** The evaluation (P0 `evaluations` id) the approver saw. */
    evaluationId: uuid('evaluation_id').references(() => evaluations.id, {
      onDelete: 'set null',
    }),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('learning_approvals_org_candidate_idx').on(
      t.organizationId,
      t.candidateId,
    ),
  ],
);

/**
 * A full snapshot of what the brain runs on. Exactly one `live` row per org (partial unique index):
 * the live pointer. Rollout: a live version with rollout_percent < 100 serves that share of
 * conversations (by conversation hash) and `fallback_version_id` serves the rest.
 */
export const agentVersions = pgTable(
  'agent_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    versionNo: integer('version_no').notNull(),
    status: varchar('status', { length: 12 })
      .$type<AgentVersionStatus>()
      .default('draft')
      .notNull(),
    briefing: text('briefing').default('').notNull(),
    /** [{ topic, title, body }] */
    handbook: jsonb('handbook')
      .$type<Array<Record<string, any>>>()
      .default([])
      .notNull(),
    /** [{ key, value }] business facts carried in the snapshot (the memory store keeps the live copy). */
    businessFacts: jsonb('business_facts')
      .$type<Array<Record<string, any>>>()
      .default([])
      .notNull(),
    exampleItemIds: jsonb('example_item_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    activeItemIds: jsonb('active_item_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    policyVersionIds: jsonb('policy_version_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    model: varchar('model', { length: 80 }).notNull(),
    effort: varchar('effort', { length: 16 }).notNull(),
    parentVersionId: uuid('parent_version_id'),
    fallbackVersionId: uuid('fallback_version_id'),
    rolloutPercent: integer('rollout_percent').default(100).notNull(),
    changeSummary: text('change_summary'),
    changeCandidateId: uuid('change_candidate_id'),
    authorKind: varchar('author_kind', { length: 16 })
      .$type<LearningActorKind>()
      .notNull(),
    authorId: uuid('author_id'),
    approverId: uuid('approver_id'),
    evaluationId: uuid('evaluation_id').references(() => evaluations.id, {
      onDelete: 'set null',
    }),
    evalScore: numeric('eval_score', { precision: 6, scale: 2 }),
    wentLiveAt: timestamp('went_live_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('agent_versions_org_no_uq').on(t.organizationId, t.versionNo),
    uniqueIndex('agent_versions_one_live_uq')
      .on(t.organizationId)
      .where(sql`${t.status} = 'live'`),
    uniqueIndex('agent_versions_one_shadow_uq')
      .on(t.organizationId)
      .where(sql`${t.status} = 'shadow'`),
  ],
);

/** Open questions for the owner: two same-level instructions that disagree (§4). */
export const learningConflicts = pgTable(
  'learning_conflicts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    candidateId: uuid('candidate_id').notNull(),
    /** The active item kept live while the question is open. */
    activeItemId: uuid('active_item_id').notNull(),
    question: text('question').notNull(),
    /** open | keep_existing | use_new | both */
    status: varchar('status', { length: 16 }).default('open').notNull(),
    resolvedBy: uuid('resolved_by'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('learning_conflicts_org_status_idx').on(t.organizationId, t.status),
  ],
);
