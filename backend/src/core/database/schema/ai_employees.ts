import {
  pgTable,
  uuid,
  text,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
  boolean,
  real,
  integer,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';

/**
 * AI Employees (docs/ai-agent/brief-and-ai-employees-spec.md, Part B): named AI staff an owner hires,
 * each with a job, a boss, people it looks after, scheduled duties and its own thread per person.
 * Migration 0303 (additive, IF NOT EXISTS).
 */

/** icon + colour; face / personality: modules/agent-identity/employee-character.util.ts (defaults when missing). */
export type AiEmployeeAvatar = { icon: string; color: string; face?: Record<string, unknown>; personality?: Record<string, unknown> };
export type AiEmployeeWatches = {
  userIds: string[];
  teamIds: string[];
  /**
   * v2: org-wide READ access to leads whose chat the AI bot answered (bot audit roles). Reads only:
   * the policy gate never lets it widen a write, and an employee with it never gets T3 / T4.
   */
  aiBotChats?: boolean;
};
export type AiEmployeeDutyKind = 'check_in' | 'audit' | 'report' | 'task';
export type AiEmployeeDuty = {
  id: string;
  kind: AiEmployeeDutyKind;
  /** HH:MM in the org time zone. */
  at: string;
  /** mon … sun */
  days: string[];
  on: boolean;
  /** The job text of a `task` duty. */
  text?: string | null;
};
/** `read` is always on. suggest = writes held for the boss; act = low-risk writes on its own. */
export type AiEmployeeTools = {
  /** Old v1 switches, still in stored rows: nothing reads them (the v2 grants decide). */
  suggest?: boolean;
  act?: boolean;
  /** v2: the tool pack it is offered (engine/tool-packs.ts TOOL_PACK_KEYS); absent = by template. */
  pack?: string | null;
};

export const aiEmployees = pgTable(
  'ai_employees',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    title: text('title').default('').notNull(),
    avatar: jsonb('avatar')
      .$type<AiEmployeeAvatar>()
      .default({ icon: 'robot', color: 'primary' })
      .notNull(),
    /** Free-text job description (its system prompt). */
    job: text('job').default('').notNull(),
    reportsTo: jsonb('reports_to').$type<string[]>().default([]).notNull(),
    watches: jsonb('watches')
      .$type<AiEmployeeWatches>()
      .default({ userIds: [], teamIds: [] })
      .notNull(),
    duties: jsonb('duties').$type<AiEmployeeDuty[]>().default([]).notNull(),
    tools: jsonb('tools')
      .$type<AiEmployeeTools>()
      .default({ suggest: true, act: false })
      .notNull(),
    /** Always false: customer contact goes through the v2 gate (T3), never this flag. */
    customerContact: boolean('customer_contact').default(false).notNull(),
    dailyBudgetUsd: real('daily_budget_usd').default(0.2).notNull(),
    /** active | paused */
    status: text('status').default('active').notNull(),
    /** The template it was hired from (sales_supervisor | followup_desk | quality_auditor | blank). */
    template: text('template'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    // v2 (migration 0306, docs/ai-agent/ai-employees-v2-plan.md). Value sets: modules/ai-employees/contracts.ts.
    /** watcher | assistant | manager | act_like_me | bot_quality. */
    preset: text('preset'),
    /** shadow | live (migration 0368 moved the last old rows to shadow). */
    phase: text('phase').default('shadow').notNull(),
    shadowUntil: timestamp('shadow_until', { withTimezone: true }),
    /** The member whose id fills actor.userId for FKs; the employee pauses if they leave or are demoted. */
    sponsorUserId: uuid('sponsor_user_id'),
    /** Kill switch: set by Pause / Stop all, checked before every step and tool call. */
    stoppedAt: timestamp('stopped_at', { withTimezone: true }),
    /** v2 soft delete (journal rows outlive the employee). */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [
    index('ai_employees_org_idx').on(t.organizationId, t.deletedAt),
    index('ai_employees_sponsor_idx').on(t.organizationId, t.sponsorUserId),
  ],
);

/** One employee's thread with one person. Same block format as assistant_messages. */
export const aiEmployeeMessages = pgTable(
  'ai_employee_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => aiEmployees.id, { onDelete: 'cascade' }),
    /** The person the thread is with. */
    userId: uuid('user_id').notNull(),
    /** user = the person; assistant = the AI employee. */
    role: text('role').notNull(),
    /** chat | check_in | audit | report | task */
    kind: text('kind').default('chat').notNull(),
    text: text('text').default('').notNull(),
    blocks: jsonb('blocks').$type<unknown[]>().default([]).notNull(),
    llm: jsonb('llm').$type<unknown[] | null>(),
    runId: uuid('run_id'),
    /** When the person saw it (employee messages only); null = unread badge. */
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('ai_employee_messages_thread_idx').on(
      t.organizationId,
      t.employeeId,
      t.userId,
      t.createdAt,
    ),
    index('ai_employee_messages_user_idx').on(
      t.organizationId,
      t.userId,
      t.readAt,
    ),
  ],
);

export type AiEmployeeRunOutcome = {
  /** One short line for lists. */
  summary?: string;
  /** Findings / report body. */
  text?: string;
  /** Watched members the run covered. */
  members?: Array<{ userId: string; name: string; note?: string }>;
  /** Writes done on its own (act). */
  actions?: Array<{ tool: string; summary: string; ok: boolean }>;
  /** Writes held for the boss (suggest). */
  held?: Array<{ actionId: string; tool: string; summary: string }>;
  /** Why it stopped early (budget, paused…). */
  stopped?: string | null;
  /** A scheduled duty that ran late (catch-up after an outage): minutes after its time. */
  lateMinutes?: number;
  /** When a late or skipped duty should have run. */
  scheduledAt?: string;
  skipped?: Array<{ userId: string; reason: string }>;
};

/** One duty run: audit trail + the source of reports. */
export const aiEmployeeRuns = pgTable(
  'ai_employee_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => aiEmployees.id, { onDelete: 'cascade' }),
    dutyId: text('duty_id'),
    dutyKind: text('duty_kind').notNull(),
    /** schedule | manual */
    trigger: text('trigger').default('schedule').notNull(),
    triggeredBy: uuid('triggered_by'),
    /** running | done | failed | budget */
    status: text('status').default('running').notNull(),
    costUsd: real('cost_usd').default(0).notNull(),
    outcome: jsonb('outcome')
      .$type<AiEmployeeRunOutcome>()
      .default({})
      .notNull(),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    // v2 (migration 0306). v2 also uses trigger = event | wakeup | chat and status = queued |
    // waiting_approval | stopped (plain text columns, see contracts.ts).
    /** The ai_employee_triggers row that started it (unique: one run per trigger). */
    triggerId: uuid('trigger_id'),
    wakeupId: uuid('wakeup_id'),
    parentRunId: uuid('parent_run_id'),
    /** Hops from a human or schedule cause; depth >= 2 is dropped by the dispatcher. */
    depth: integer('depth').default(0).notNull(),
    /** trusted | customer_woken */
    profile: text('profile').default('trusted').notNull(),
    /** First time a tool result carried customer- or vendor-written text. */
    taintedAt: timestamp('tainted_at', { withTimezone: true }),
    checkpoint: jsonb('checkpoint').$type<Record<string, unknown> | null>(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    resumeCount: integer('resume_count').default(0).notNull(),
    stepsUsed: integer('steps_used').default(0).notNull(),
    tokensUsed: integer('tokens_used').default(0).notNull(),
  },
  (t) => [
    index('ai_employee_runs_employee_idx').on(
      t.organizationId,
      t.employeeId,
      t.startedAt,
    ),
    uniqueIndex('ai_employee_runs_trigger_uq')
      .on(t.triggerId)
      .where(sql`${t.triggerId} IS NOT NULL`),
    index('ai_employee_runs_status_idx').on(t.status, t.heartbeatAt),
  ],
);
