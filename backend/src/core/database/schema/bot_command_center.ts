import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { aiEmployees } from './ai_employees.js';

/**
 * Bot Command Center (platform owner only, migration 0446). Threads that branch without limit,
 * agents inside a thread (own personality, job and expiry), and the watchdog's retry log.
 * Agents talk through the AI Employees v2 run engine (one run per message), so budgets, the
 * policy gate, the journal and the reaper all apply.
 */
const tz = (name: string) => timestamp(name, { withTimezone: true });

export const botThreads = pgTable(
  'bot_threads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Null = a top-level thread; else the thread this sub-session branched from. */
    parentThreadId: uuid('parent_thread_id'),
    /** The org whose AI employees answer in this thread. */
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    topic: text('topic').default('').notNull(),
    /** open | archived */
    status: text('status').default('open').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('bot_threads_parent_idx').on(t.parentThreadId),
    index('bot_threads_updated_idx').on(t.status, t.updatedAt),
  ],
);

export const botThreadAgents = pgTable(
  'bot_thread_agents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => botThreads.id, { onDelete: 'cascade' }),
    /** The AI employee whose engine, tools and budget this agent runs on. */
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => aiEmployees.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    personality: text('personality').default('').notNull(),
    responsibility: text('responsibility').default('').notNull(),
    /** Face colour / mood art seed for the UI. */
    look: jsonb('look')
      .$type<{ hue?: string; face?: string }>()
      .default({})
      .notNull(),
    /** Null = permanent. */
    expiresAt: tz('expires_at'),
    /** active | expired | retired */
    status: text('status').default('active').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [index('bot_thread_agents_thread_idx').on(t.threadId, t.status)],
);

export const botThreadMessages = pgTable(
  'bot_thread_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => botThreads.id, { onDelete: 'cascade' }),
    /** Null for the owner's own messages and system lines. */
    agentId: uuid('agent_id'),
    /** owner | agent | system */
    role: text('role').notNull(),
    text: text('text').default('').notNull(),
    /** The engine run that answers (agent messages). */
    runId: uuid('run_id'),
    /** done | pending | failed */
    status: text('status').default('done').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('bot_thread_messages_thread_idx').on(t.threadId, t.createdAt),
    index('bot_thread_messages_run_idx').on(t.runId),
  ],
);

export type BotRetryAttempt = {
  at: string;
  ok: boolean;
  note: string;
  runId?: string | null;
};

/** One stuck or failed AI employee run the watchdog is looking after. */
export const botTaskRetries = pgTable(
  'bot_task_retries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id').notNull(),
    /** The run that got stuck (the first one). */
    runId: uuid('run_id').notNull(),
    /** The newest retry run. */
    lastRunId: uuid('last_run_id'),
    /** usage_limit | credits | crash | stuck | provider | other */
    reason: text('reason').notNull(),
    detail: text('detail').default('').notNull(),
    /** waiting | retrying | recovered | gave_up */
    state: text('state').default('waiting').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    nextAt: tz('next_at'),
    history: jsonb('history').$type<BotRetryAttempt[]>().default([]).notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('bot_task_retries_run_uq').on(t.runId),
    index('bot_task_retries_due_idx').on(t.state, t.nextAt),
  ],
);
