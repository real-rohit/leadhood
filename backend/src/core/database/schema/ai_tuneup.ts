import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/** ai_tuneup_runs.status */
export type AiTuneupRunStatus = 'open' | 'done' | 'skipped';

/** ai_tuneup_tasks.status */
export type AiTuneupTaskStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'nothing_to_do';

export type AiTuneupTaskKind = 'always_on' | 'rotating';

export type AiTuneupDoneBy = 'user' | 'agent' | 'system';

/** One health-strip tile, 7 days vs the 7 before. */
export interface AiTuneupHealthTile {
  key: string;
  value: number | null;
  previous: number | null;
  unit: 'usd' | 'pct' | 'count' | 'per1k' | 'usd_per_reply';
  /** Which way is good: 'down' = lower is better. */
  direction: 'up' | 'down';
  status: 'ok' | 'watch' | 'act' | 'na';
  /** Set when the number cannot be computed yet (e.g. "available after R2"). */
  note?: string;
  extra?: Record<string, number | string | null>;
}

export interface AiTuneupHealthSnapshot {
  tiles?: AiTuneupHealthTile[];
  /** Raw usage aggregates written by the nightly job (scalar columns only). */
  usage?: Record<string, unknown>;
  /** Which R2 scalar columns existed on ai_usage_logs when this was computed. */
  usageColumns?: string[];
}

/** Stored findings of one task (computed from SQL, never an LLM). */
export interface AiTuneupFindings {
  computedAt: string;
  severity: 'ok' | 'watch' | 'act';
  nothingToDo: boolean;
  summary: string[];
  numbers: Record<string, number | null>;
  /** Each item carries a stable `id` and an English `label` (plus `choices` when per-item). */
  items: Array<Record<string, unknown>>;
  progress?: { done: number; target: number };
  /**
   * false = the task's owner question does not apply this week (no snapshot, pace in the watch
   * band, nothing to approve): the web hides the question and complete() needs no decision.
   */
  decisionNeeded?: boolean;
  /** Number keys that will only exist once roadmap R2 is on master. */
  unavailable?: string[];
  /** Nightly tasks: when the scheduler last wrote these findings. */
  nightly?: boolean;
}

export interface AiTuneupDecision {
  choiceKey: string;
  note?: string | null;
  items?: Array<{ id: string; choiceKey: string }>;
  byUserId: string | null;
  via: 'web' | 'mcp';
  at: string;
}

export interface AiTuneupResult {
  summary: string;
  /** Server-filled from mcp_audit_logs when an MCP agent completed the task. */
  mcpCalls: Array<{ tool: string; count: number }>;
  at: string;
}

export const aiTuneupRuns = pgTable(
  'ai_tuneup_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Monday of the week in the org timezone (YYYY-MM-DD). */
    weekStart: date('week_start').notNull(),
    /** 1..4 rotation slot. */
    weekNo: smallint('week_no').notNull(),
    status: varchar('status', { length: 12 }).$type<AiTuneupRunStatus>().default('open').notNull(),
    health: jsonb('health').$type<AiTuneupHealthSnapshot>().default({}).notNull(),
    healthComputedAt: timestamp('health_computed_at', { withTimezone: true }),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    agentRuns: integer('agent_runs').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ai_tuneup_runs_org_week_uidx').on(table.organizationId, table.weekStart)],
);

export const aiTuneupTasks = pgTable(
  'ai_tuneup_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => aiTuneupRuns.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 40 }).notNull(),
    kind: varchar('kind', { length: 10 }).$type<AiTuneupTaskKind>().notNull(),
    position: smallint('position').notNull(),
    status: varchar('status', { length: 16 }).$type<AiTuneupTaskStatus>().default('pending').notNull(),
    findings: jsonb('findings').$type<Partial<AiTuneupFindings>>().default({}).notNull(),
    decision: jsonb('decision').$type<AiTuneupDecision | null>(),
    result: jsonb('result').$type<AiTuneupResult | null>(),
    /** Set by run_ai_tuneup_task / refresh; window start for the server-filled mcpCalls. */
    runStartedAt: timestamp('run_started_at', { withTimezone: true }),
    doneBy: varchar('done_by', { length: 8 }).$type<AiTuneupDoneBy>(),
    doneAt: timestamp('done_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ai_tuneup_tasks_run_key_uidx').on(table.runId, table.key),
    index('ai_tuneup_tasks_org_created_idx').on(table.organizationId, table.createdAt),
  ],
);

export type AiTuneupRun = typeof aiTuneupRuns.$inferSelect;
export type AiTuneupTask = typeof aiTuneupTasks.$inferSelect;
