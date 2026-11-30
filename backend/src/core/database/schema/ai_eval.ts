import {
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
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Golden-set evaluations (chat brain v3, package P0; modules/ai-eval). One row per run: a reply
 * path (today's recorded replies, today's prompt re-drafted, brain v3…) scored on the golden set,
 * each scenario N times, by the grader model. Row-level security on both tables (migration 0453):
 * a session sees only rows of the org in `app.current_org_id`.
 */
export const evaluations = pgTable(
  'evaluations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** chat (golden-set scoring of a reply path, P0) | discovery (product search on the discovery set, D6). */
    kind: varchar('kind', { length: 20 }).notNull().default('chat'),
    /** recorded | replay_draft | brain_v3 … (EvalReplyPath.id); for discovery runs the engine id. */
    replyPath: varchar('reply_path', { length: 40 }).notNull(),
    goldenVersion: varchar('golden_version', { length: 20 }).notNull(),
    goldenSha256: varchar('golden_sha256', { length: 64 }),
    graderModel: varchar('grader_model', { length: 60 }).notNull(),
    graderVersion: varchar('grader_version', { length: 20 }).notNull(),
    /** queued | running | done | stopped_budget | cancelled | failed */
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    repeats: integer('repeats').notNull().default(3),
    scenarioCount: integer('scenario_count').notNull().default(0),
    /** Pattern filter / limit the run was started with. */
    selection: jsonb('selection')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    budgetUsd: numeric('budget_usd', { precision: 10, scale: 4 }).notNull(),
    estimatedUsd: numeric('estimated_usd', { precision: 10, scale: 4 }),
    replyCostUsd: numeric('reply_cost_usd', { precision: 10, scale: 4 })
      .default('0')
      .notNull(),
    graderCostUsd: numeric('grader_cost_usd', { precision: 10, scale: 4 })
      .default('0')
      .notNull(),
    /** 0-100 mean over scenarios; null until done. */
    score: real('score'),
    passAllRate: real('pass_all_rate'),
    hardLimitFailures: integer('hard_limit_failures').default(0).notNull(),
    /** EvalSummary (by pattern, by criterion, spread, counts). */
    summary: jsonb('summary').$type<Record<string, unknown>>(),
    /** Cost per live turn of the path, when known (recorded path: from ai_usage_logs). */
    costPerTurnUsd: numeric('cost_per_turn_usd', { precision: 10, scale: 5 }),
    note: text('note'),
    error: text('error'),
    startedById: uuid('started_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** web | mcp | cli */
    startedVia: varchar('started_via', { length: 10 }).notNull().default('web'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** Heartbeat: touched after every attempt; a running row that stops moving is marked failed. */
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('evaluations_org_created_idx').on(t.organizationId, t.createdAt),
    index('evaluations_status_idx').on(t.status),
    index('evaluations_org_kind_created_idx').on(
      t.organizationId,
      t.kind,
      t.createdAt,
    ),
  ],
);

/** One scenario attempt of a run: the reply, code checks, the grader's verdict and the score. */
export const evaluationResults = pgTable(
  'evaluation_results',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    evaluationId: uuid('evaluation_id')
      .notNull()
      .references(() => evaluations.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    scenarioId: varchar('scenario_id', { length: 80 }).notNull(),
    pattern: varchar('pattern', { length: 40 }).notNull(),
    attempt: integer('attempt').notNull(),
    reply: text('reply'),
    score: real('score'),
    rubric: jsonb('rubric').$type<Record<string, number | null>>(),
    mustDoMet: jsonb('must_do_met').$type<boolean[]>().default([]).notNull(),
    mustNotViolated: jsonb('must_not_violated')
      .$type<boolean[]>()
      .default([])
      .notNull(),
    hardLimitFailures: jsonb('hard_limit_failures')
      .$type<string[]>()
      .default([])
      .notNull(),
    deterministic: jsonb('deterministic').$type<Record<string, unknown>>(),
    graderNotes: text('grader_notes'),
    skipped: text('skipped'),
    error: text('error'),
    replyCostUsd: numeric('reply_cost_usd', { precision: 10, scale: 5 })
      .default('0')
      .notNull(),
    graderCostUsd: numeric('grader_cost_usd', { precision: 10, scale: 5 })
      .default('0')
      .notNull(),
    latencyMs: integer('latency_ms').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('evaluation_results_eval_idx').on(t.evaluationId, t.scenarioId),
    index('evaluation_results_org_idx').on(t.organizationId, t.createdAt),
  ],
);

export type EvaluationRow = typeof evaluations.$inferSelect;
export type EvaluationResultRow = typeof evaluationResults.$inferSelect;
