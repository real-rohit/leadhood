import { bigint, bigserial, boolean, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { whatsappGroups } from './whatsapp_groups.js';

/**
 * Support desk (Leadhood workspace): a problem from a tenant's WhatsApp support group that needs a
 * code change. FixBot researches it, the owners approve or reject it (WhatsApp approval group or
 * the web desk), and on approval FixBot fixes and deploys it.
 *
 * status: researching → awaiting_approval → approved → fixing → fixed | blocked;
 *         or rejected / cancelled.
 */
export const supportEscalations = pgTable(
  'support_escalations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    platformOrgId: uuid('platform_org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    tenantOrgId: uuid('tenant_org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
    supportGroupId: uuid('support_group_id').references(() => whatsappGroups.id, { onDelete: 'set null' }),
    reporterName: varchar('reporter_name', { length: 200 }),
    reporterPhone: varchar('reporter_phone', { length: 32 }),
    sourceMessageIds: jsonb('source_message_ids').$type<string[]>().notNull().default([]),
    title: varchar('title', { length: 300 }).notNull(),
    summary: text('summary').notNull(),
    botFindings: text('bot_findings'),
    userImpact: text('user_impact'),
    suggestedPriority: varchar('suggested_priority', { length: 16 }),
    priority: varchar('priority', { length: 16 }),
    status: varchar('status', { length: 24 }).notNull().default('researching'),
    /** FixBot's research: rootCause, solution, files, risk, effort, priorityReason, userImpact. */
    analysis: jsonb('analysis').$type<Record<string, unknown> | null>(),
    /** The approval-group message a YES / NO / question replies to. */
    approvalMessageId: varchar('approval_message_id', { length: 100 }),
    decidedByUserId: uuid('decided_by_user_id'),
    decidedByName: varchar('decided_by_name', { length: 200 }),
    decidedVia: varchar('decided_via', { length: 16 }),
    decisionNote: text('decision_note'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    fixJobId: varchar('fix_job_id', { length: 64 }),
    fixResult: text('fix_result'),
    fixedAt: timestamp('fixed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('support_escalations_status_idx').on(t.status, t.createdAt),
    index('support_escalations_tenant_idx').on(t.tenantOrgId, t.createdAt),
    index('support_escalations_approval_msg_idx').on(t.approvalMessageId),
  ],
);

/** Questions to FixBot before deciding, its answers, and events (approved, rejected, fixed). */
export const supportEscalationNotes = pgTable(
  'support_escalation_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    escalationId: uuid('escalation_id').notNull().references(() => supportEscalations.id, { onDelete: 'cascade' }),
    /** question | answer | event */
    kind: varchar('kind', { length: 16 }).notNull(),
    /** whatsapp | web | bot */
    via: varchar('via', { length: 16 }).notNull(),
    authorUserId: uuid('author_user_id'),
    authorName: varchar('author_name', { length: 200 }),
    body: text('body').notNull(),
    waMessageId: varchar('wa_message_id', { length: 100 }),
    /** question: FixBot has answered it. */
    answered: boolean('answered').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('support_escalation_notes_esc_idx').on(t.escalationId, t.createdAt),
    index('support_escalation_notes_open_idx').on(t.kind, t.answered),
  ],
);

/** FixBot runs (written by FixBot on the owner's PC), shown on the desk. */
export const fixbotJobs = pgTable(
  'fixbot_jobs',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    root: varchar('root', { length: 64 }),
    /** fix | research | answer */
    kind: varchar('kind', { length: 16 }).notNull().default('fix'),
    /** running | fixed | blocked | nothing | failed | stopped */
    status: varchar('status', { length: 16 }).notNull().default('running'),
    topic: text('topic'),
    result: text('result'),
    escalationId: uuid('escalation_id').references(() => supportEscalations.id, { onDelete: 'set null' }),
    messageCount: integer('message_count').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** The job this one resumed (same Claude session chain). */
    parentId: varchar('parent_id', { length: 64 }),
    sessionId: varchar('session_id', { length: 64 }),
    model: varchar('model', { length: 80 }),
    costUsd: numeric('cost_usd', { precision: 12, scale: 4 }).notNull().default('0'),
    tokensIn: bigint('tokens_in', { mode: 'number' }).notNull().default(0),
    tokensOut: bigint('tokens_out', { mode: 'number' }).notNull().default(0),
    eventCount: integer('event_count').notNull().default(0),
    lastEventAt: timestamp('last_event_at', { withTimezone: true }),
  },
  (t) => [index('fixbot_jobs_started_idx').on(t.startedAt), index('fixbot_jobs_root_idx').on(t.root)],
);

/** One step of a FixBot job (thinking, tool call, tool result, reply…), pushed from the owner's PC with secrets removed. */
export const fixbotEvents = pgTable(
  'fixbot_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    jobId: varchar('job_id', { length: 64 }).notNull(),
    seq: integer('seq').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    /** start | thinking | text | tool_use | tool_result | limit | result */
    kind: varchar('kind', { length: 24 }).notNull(),
    tool: varchar('tool', { length: 120 }),
    title: text('title'),
    body: text('body'),
    model: varchar('model', { length: 80 }),
    tokens: integer('tokens'),
    /** Helper agent (subagent) that made this step; null = FixBot itself. */
    agent: varchar('agent', { length: 80 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('fixbot_events_job_seq_uq').on(t.jobId, t.seq), index('fixbot_events_at_idx').on(t.at)],
);

/** Commands from the Bot Command Center to FixBot (message a job, retry, stop); FixBot takes them each tick. */
export const fixbotCommands = pgTable(
  'fixbot_commands',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** message | retry | stop */
    kind: varchar('kind', { length: 16 }).notNull(),
    root: varchar('root', { length: 64 }),
    jobId: varchar('job_id', { length: 64 }),
    body: text('body'),
    /** pending | taken | done | failed */
    status: varchar('status', { length: 16 }).notNull().default('pending'),
    result: text('result'),
    createdBy: uuid('created_by'),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    takenAt: timestamp('taken_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [index('fixbot_commands_status_idx').on(t.status, t.createdAt), index('fixbot_commands_root_idx').on(t.root, t.createdAt)],
);

/** Checks FixBot runs later (made by FixBot itself or by the owner on the calendar). */
export const fixbotSchedules = pgTable(
  'fixbot_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    root: varchar('root', { length: 64 }),
    title: text('title').notNull(),
    instruction: text('instruction').notNull(),
    runAt: timestamp('run_at', { withTimezone: true }).notNull(),
    repeatMinutes: integer('repeat_minutes'),
    /** scheduled | fired | cancelled */
    status: varchar('status', { length: 16 }).notNull().default('scheduled'),
    /** bot | owner */
    createdVia: varchar('created_via', { length: 16 }).notNull().default('owner'),
    createdByName: text('created_by_name'),
    firedJobId: varchar('fired_job_id', { length: 64 }),
    firedAt: timestamp('fired_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('fixbot_schedules_due_idx').on(t.status, t.runAt)],
);

/**
 * A FixBot conversation (thread). Its id is the job chain's root; a WhatsApp issue makes one, the
 * owner can start one on the web. `parent_id` + `fork_job_id`: a branch forked from that job's session.
 */
export const fixbotThreads = pgTable(
  'fixbot_threads',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    parentId: varchar('parent_id', { length: 64 }),
    forkJobId: varchar('fork_job_id', { length: 64 }),
    title: text('title'),
    /** whatsapp | web | desk | schedule */
    createdVia: varchar('created_via', { length: 16 }).notNull().default('whatsapp'),
    /** open | closed */
    status: varchar('status', { length: 16 }).notNull().default('open'),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('fixbot_threads_parent_idx').on(t.parentId)],
);

/** Helper agents inside a FixBot thread: own name, personality, job and an optional expiry. */
export const fixbotAgents = pgTable(
  'fixbot_agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    threadId: varchar('thread_id', { length: 64 }).notNull(),
    name: varchar('name', { length: 80 }).notNull(),
    personality: text('personality').notNull(),
    responsibility: text('responsibility').notNull(),
    hue: varchar('hue', { length: 24 }).notNull().default('terracotta'),
    /** null = permanent */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** active | retired */
    status: varchar('status', { length: 16 }).notNull().default('active'),
    createdByName: text('created_by_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('fixbot_agents_thread_idx').on(t.threadId, t.status)],
);

/** FixBot's memory notes and personality (its prompts), copied from the owner's PC with secrets removed. */
export const fixbotMemory = pgTable('fixbot_memory', {
  path: varchar('path', { length: 300 }).primaryKey(),
  /** memory | prompt */
  kind: varchar('kind', { length: 16 }).notNull().default('memory'),
  title: text('title'),
  body: text('body'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type SupportEscalation = typeof supportEscalations.$inferSelect;
export type SupportEscalationNote = typeof supportEscalationNotes.$inferSelect;
export type FixbotJob = typeof fixbotJobs.$inferSelect;
