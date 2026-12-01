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
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { evaluations } from './ai_eval.js';
import { learningCandidates } from './learning.js';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Reflector, lesson tests and simulated customers (chat brain v3, package P12, migration 0460).
 * Row-level security on all three (app.current_org_id), like the P9 learning tables.
 */

/** One weekly (or on-demand) reflector run, or one briefing-improvement run. */
export const reflectorRuns = pgTable(
  'reflector_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** reflector | briefing */
    kind: varchar('kind', { length: 20 }).default('reflector').notNull(),
    /** Dry run: report and lesson tests only, no candidate written. */
    dryRun: boolean('dry_run').default(true).notNull(),
    /** running | done | failed */
    status: varchar('status', { length: 20 }).default('running').notNull(),
    segmentFilter: jsonb('segment_filter').$type<Record<string, any> | null>(),
    settings: jsonb('settings')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /** Counts, segments, hypotheses and observations of the run. */
    summary: jsonb('summary')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /** The owner report (what customers asked for). Never a behaviour or policy change. */
    report: jsonb('report').$type<Record<string, any> | null>(),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 })
      .default('0')
      .notNull(),
    error: text('error'),
    startedById: uuid('started_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedVia: varchar('started_via', { length: 10 }).default('web').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('reflector_runs_org_created_idx').on(t.organizationId, t.createdAt),
  ],
);

/** A lesson under test: a won/lost pattern or a proposed briefing edit, with its probe results. */
export const lessonHypotheses = pgTable(
  'lesson_hypotheses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => reflectorRuns.id, {
      onDelete: 'cascade',
    }),
    /** pattern (won vs lost) | briefing_edit */
    kind: varchar('kind', { length: 20 }).default('pattern').notNull(),
    signature: varchar('signature', { length: 64 }).notNull(),
    behaviourKey: varchar('behaviour_key', { length: 60 }),
    polarity: varchar('polarity', { length: 10 }),
    segment: jsonb('segment')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /** The scope after the probes (narrowed when a part of the segment reverses). */
    scope: jsonb('scope').$type<Record<string, any> | null>(),
    /** Correlation statement with counts and sample size. */
    statement: text('statement').notNull(),
    move: text('move'),
    comparison: jsonb('comparison').$type<Record<string, any> | null>(),
    sampleSize: integer('sample_size').default(0).notNull(),
    evidence: jsonb('evidence')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /** Transfer, falsification and regression probe results. */
    lessonTests: jsonb('lesson_tests').$type<Record<string, any> | null>(),
    /** keep | narrow | reject | pending */
    verdict: varchar('verdict', { length: 16 }).default('pending').notNull(),
    /** testing | awaiting_regression | kept | narrowed | rejected | candidate_created */
    status: varchar('status', { length: 24 }).default('testing').notNull(),
    reasons: jsonb('reasons').$type<string[]>().default([]).notNull(),
    regressionEvaluationId: uuid('regression_evaluation_id').references(
      () => evaluations.id,
      { onDelete: 'set null' },
    ),
    baselineEvaluationId: uuid('baseline_evaluation_id').references(
      () => evaluations.id,
      { onDelete: 'set null' },
    ),
    candidateId: uuid('candidate_id').references(() => learningCandidates.id, {
      onDelete: 'set null',
    }),
    /** Briefing edits: before / after text and before / after replies on the failed scenarios. */
    briefingEdit: jsonb('briefing_edit').$type<Record<string, any> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('lesson_hypotheses_org_status_idx').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index('lesson_hypotheses_org_signature_idx').on(
      t.organizationId,
      t.signature,
    ),
    index('lesson_hypotheses_run_idx').on(t.runId),
    index('lesson_hypotheses_candidate_idx').on(
      t.organizationId,
      t.candidateId,
    ),
  ],
);

/** One simulated-customer conversation against a reply path, graded as a whole. */
export const simRuns = pgTable(
  'sim_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    persona: varchar('persona', { length: 40 }).notNull(),
    replyPath: varchar('reply_path', { length: 60 }).notNull(),
    /** running | done | failed */
    status: varchar('status', { length: 20 }).default('running').notNull(),
    turns: integer('turns').default(0).notNull(),
    stopReason: varchar('stop_reason', { length: 40 }),
    transcript: jsonb('transcript').$type<any[]>().default([]).notNull(),
    grade: jsonb('grade').$type<Record<string, any> | null>(),
    score: real('score'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 4 })
      .default('0')
      .notNull(),
    error: text('error'),
    startedById: uuid('started_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    startedVia: varchar('started_via', { length: 10 }).default('web').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('sim_runs_org_created_idx').on(t.organizationId, t.createdAt)],
);
