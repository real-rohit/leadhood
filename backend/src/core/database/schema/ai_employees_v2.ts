import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { aiEmployees, aiEmployeeRuns } from './ai_employees.js';

/**
 * AI Employees v2 (docs/ai-agent/ai-employees-v2-plan.md §4). Migration 0306, additive.
 * Status / mode / kind columns are plain text; their value sets live in
 * `modules/ai-employees/contracts.ts` (the schema never imports from a module).
 */

/** A server text: rendered through i18n from `kind` + `params`, never free prose. */
export type AiEmployeeTextJson = {
  kind: string;
  params?: Record<string, unknown>;
};
type Json = Record<string, unknown>;

const tz = (name: string) => timestamp(name, { withTimezone: true });
const orgId = () =>
  uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' });
const employeeId = () =>
  uuid('employee_id')
    .notNull()
    .references(() => aiEmployees.id, { onDelete: 'cascade' });

/** One power: a tier (tool = null) or one tool, with its mode and limits. */
export const aiEmployeeGrants = pgTable(
  'ai_employee_grants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    /** 0-8 (T0-T8). */
    tier: smallint('tier').notNull(),
    /** null = the whole tier. */
    tool: text('tool'),
    /** off | suggest | ask | auto */
    mode: text('mode').default('off').notNull(),
    limits: jsonb('limits').$type<Json>().default({}).notNull(),
    /** preset | owner | always_allow | promotion */
    source: text('source').default('preset').notNull(),
    /** The hold an "Always allow like this" grant came from. */
    sourceHoldId: uuid('source_hold_id'),
    grantedBy: uuid('granted_by'),
    expiresAt: tz('expires_at'),
    revokedAt: tz('revoked_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('ai_employee_grants_employee_idx').on(
      t.organizationId,
      t.employeeId,
      t.tier,
      t.tool,
    ),
    index('ai_employee_grants_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} IS NOT NULL AND ${t.revokedAt} IS NULL`),
  ],
);

/** Outbox of business moments employees can wake on (whitelisted types only, kept 14 days). */
export const domainEvents = pgTable(
  'domain_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    type: text('type').notNull(),
    /** lead | task | proforma | whatsapp_instance | call | followup */
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    leadId: uuid('lead_id'),
    payload: jsonb('payload').$type<Json>().default({}).notNull(),
    /** ActorKind of whoever caused the moment. */
    causedByKind: text('caused_by_kind'),
    causedByUserId: uuid('caused_by_user_id'),
    causedByEmployeeId: uuid('caused_by_employee_id'),
    causedByRunId: uuid('caused_by_run_id'),
    depth: integer('depth').default(0).notNull(),
    dispatchedAt: tz('dispatched_at'),
    /** One event per moment (0314): a second emit with the same key writes nothing. */
    dedupeKey: text('dedupe_key'),
    /** depth | no_subscription | flag_off (0314). */
    dropReason: text('drop_reason'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('domain_events_dedupe_uq')
      .on(t.organizationId, t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
    index('domain_events_undispatched_idx')
      .on(t.createdAt)
      .where(sql`${t.dispatchedAt} IS NULL`),
    index('domain_events_org_type_idx').on(
      t.organizationId,
      t.type,
      t.createdAt,
    ),
    index('domain_events_lead_idx')
      .on(t.leadId)
      .where(sql`${t.leadId} IS NOT NULL`),
    index('domain_events_created_idx').on(t.createdAt),
  ],
);

/** A "Wakes up when…" card. Live only after a 7-day replay. */
export const aiEmployeeSubscriptions = pgTable(
  'ai_employee_subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    eventType: text('event_type').notNull(),
    filter: jsonb('filter').$type<Json>().default({}).notNull(),
    instruction: text('instruction').default('').notNull(),
    debounceSec: integer('debounce_sec').default(90).notNull(),
    maxWaitSec: integer('max_wait_sec').default(300).notNull(),
    dailyCap: integer('daily_cap').default(30).notNull(),
    /** draft | live | paused */
    status: text('status').default('draft').notNull(),
    replayReport: jsonb('replay_report').$type<Json | null>(),
    replayedAt: tz('replayed_at'),
    /** owner | storm (3x the 7-day hourly average) | stop_all */
    pausedReason: text('paused_reason'),
    pausedAt: tz('paused_at'),
    createdBy: uuid('created_by'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('ai_employee_subscriptions_match_idx').on(
      t.organizationId,
      t.eventType,
      t.status,
    ),
    index('ai_employee_subscriptions_employee_idx').on(t.employeeId),
  ],
);

/** A debounced wake-up made from one or more events; becomes at most one run. */
export const aiEmployeeTriggers = pgTable(
  'ai_employee_triggers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => aiEmployeeSubscriptions.id, { onDelete: 'cascade' }),
    /** Debounce key, e.g. `lead:<id>`. */
    entityKey: text('entity_key').notNull(),
    leadId: uuid('lead_id'),
    eventIds: jsonb('event_ids').$type<string[]>().default([]).notNull(),
    depth: integer('depth').default(0).notNull(),
    /** pending | fired | dropped | cancelled */
    status: text('status').default('pending').notNull(),
    dropReason: text('drop_reason'),
    firstAt: tz('first_at').defaultNow().notNull(),
    /** min(now + debounce, first_at + max_wait) */
    fireAt: tz('fire_at').notNull(),
    firedAt: tz('fired_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ai_employee_triggers_pending_uq')
      .on(t.subscriptionId, t.entityKey)
      .where(sql`${t.status} = 'pending'`),
    index('ai_employee_triggers_due_idx').on(t.status, t.fireAt),
    index('ai_employee_triggers_employee_idx').on(
      t.organizationId,
      t.employeeId,
      t.createdAt,
    ),
    index('ai_employee_triggers_sub_created_idx').on(
      t.subscriptionId,
      t.createdAt,
    ),
  ],
);

/** The dispatcher's idempotency key (0314): one row per (event, employee), whatever came of it. */
export const aiEmployeeEventDeliveries = pgTable(
  'ai_employee_event_deliveries',
  {
    eventId: uuid('event_id')
      .notNull()
      .references(() => domainEvents.id, { onDelete: 'cascade' }),
    employeeId: employeeId(),
    organizationId: orgId(),
    subscriptionId: uuid('subscription_id').references(
      () => aiEmployeeSubscriptions.id,
      { onDelete: 'set null' },
    ),
    triggerId: uuid('trigger_id'),
    /** queued | merged | self | depth | daily_cap | storm */
    outcome: text('outcome').notNull(),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.employeeId] }),
    index('ai_employee_event_deliveries_sub_idx').on(
      t.subscriptionId,
      t.createdAt,
    ),
  ],
);

/** One tool call of a run, claimed before it executes (`idem_key` = runId:stepNo:callIdx). */
export const aiEmployeeRunSteps = pgTable(
  'ai_employee_run_steps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    runId: uuid('run_id')
      .notNull()
      .references(() => aiEmployeeRuns.id, { onDelete: 'cascade' }),
    stepNo: integer('step_no').notNull(),
    callIdx: integer('call_idx').default(0).notNull(),
    idemKey: text('idem_key').notNull(),
    /** A nested call inherits the outer step's claim. */
    parentStepId: uuid('parent_step_id'),
    tool: text('tool').notNull(),
    tier: smallint('tier').notNull(),
    args: jsonb('args').$type<Json>().default({}).notNull(),
    argsHash: text('args_hash').notNull(),
    /** claimed | done | failed | held | unknown */
    status: text('status').default('claimed').notNull(),
    result: jsonb('result').$type<unknown>(),
    error: text('error'),
    holdId: uuid('hold_id'),
    claimedAt: tz('claimed_at').defaultNow().notNull(),
    finishedAt: tz('finished_at'),
  },
  (t) => [
    uniqueIndex('ai_employee_run_steps_idem_uq').on(t.idemKey),
    index('ai_employee_run_steps_run_idx').on(t.runId, t.stepNo, t.callIdx),
    index('ai_employee_run_steps_status_idx').on(
      t.organizationId,
      t.status,
      t.claimedAt,
    ),
  ],
);

/** A durable approval card. Only a human decides it. */
export const aiEmployeeHolds = pgTable(
  'ai_employee_holds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    runId: uuid('run_id'),
    stepId: uuid('step_id'),
    leadId: uuid('lead_id'),
    tool: text('tool').notNull(),
    tier: smallint('tier').notNull(),
    args: jsonb('args').$type<Json>().default({}).notNull(),
    argsHash: text('args_hash').notNull(),
    /** What the card shows. */
    preview: jsonb('preview')
      .$type<AiEmployeeTextJson>()
      .default({ kind: '' })
      .notNull(),
    /** Why it was held. */
    reason: jsonb('reason').$type<AiEmployeeTextJson | null>(),
    approverIds: jsonb('approver_ids').$type<string[]>().default([]).notNull(),
    /** Never approves: the member who woke the run, the subject of the action. */
    excludedApproverIds: jsonb('excluded_approver_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    /** pending | approved | executed | rejected | expired | cancelled */
    status: text('status').default('pending').notNull(),
    editedArgs: jsonb('edited_args').$type<Json | null>(),
    decidedBy: uuid('decided_by'),
    decidedAt: tz('decided_at'),
    decisionNote: text('decision_note'),
    /** The standing grant made by "Always allow like this". */
    grantId: uuid('grant_id'),
    expiresAt: tz('expires_at').notNull(),
    remindedAt: tz('reminded_at'),
    escalatedAt: tz('escalated_at'),
    executedAt: tz('executed_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('ai_employee_holds_org_status_idx').on(
      t.organizationId,
      t.status,
      t.expiresAt,
    ),
    index('ai_employee_holds_employee_idx').on(
      t.employeeId,
      t.status,
      t.createdAt,
    ),
    index('ai_employee_holds_run_idx')
      .on(t.runId)
      .where(sql`${t.runId} IS NOT NULL`),
    index('ai_employee_holds_lead_idx')
      .on(t.leadId)
      .where(sql`${t.leadId} IS NOT NULL`),
  ],
);

/** What an employee remembers. Never overrides grants, limits or negotiation authority. */
export const aiEmployeeMemory = pgTable(
  'ai_employee_memory',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    /** job | role | person | lead | summary */
    layer: text('layer').notNull(),
    /** The member (person) or lead the row is about. */
    subjectId: uuid('subject_id'),
    text: text('text').default('').notNull(),
    /** owner | staff | customer | vendor | self */
    provenance: text('provenance').default('self').notNull(),
    trusted: boolean('trusted').default(false).notNull(),
    trustedBy: uuid('trusted_by'),
    version: integer('version').default(1).notNull(),
    sourceRunId: uuid('source_run_id'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
    deletedAt: tz('deleted_at'),
  },
  (t) => [
    index('ai_employee_memory_employee_idx').on(
      t.organizationId,
      t.employeeId,
      t.layer,
      t.subjectId,
    ),
    index('ai_employee_memory_subject_idx')
      .on(t.subjectId)
      .where(sql`${t.subjectId} IS NOT NULL`),
  ],
);

export const aiEmployeeMemoryVersions = pgTable(
  'ai_employee_memory_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    memoryId: uuid('memory_id')
      .notNull()
      .references(() => aiEmployeeMemory.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    text: text('text').default('').notNull(),
    provenance: text('provenance').notNull(),
    trusted: boolean('trusted').default(false).notNull(),
    /** ActorKind of whoever made this version. */
    changedByKind: text('changed_by_kind').notNull(),
    changedBy: uuid('changed_by'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ai_employee_memory_versions_uq').on(t.memoryId, t.version),
    index('ai_employee_memory_versions_org_idx').on(
      t.organizationId,
      t.employeeId,
      t.createdAt,
    ),
  ],
);

/**
 * Append-only action journal. Plain ids, NO foreign keys (lead / employee / org deletes never cascade).
 * Hash-chained per employee in `seq` order. A DB trigger blocks UPDATE / DELETE / TRUNCATE unless the
 * transaction ran `SET LOCAL app.journal_maint = 'on'` (retention, DPDP erasure, org deletion).
 */
export const aiEmployeeJournal = pgTable(
  'ai_employee_journal',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    seq: bigint('seq', { mode: 'number' })
      .generatedAlwaysAsIdentity()
      .notNull(),
    organizationId: uuid('organization_id').notNull(),
    employeeId: uuid('employee_id').notNull(),
    runId: uuid('run_id'),
    stepNo: integer('step_no'),
    actorKind: text('actor_kind').notNull(),
    /** The human behind the row (sponsor, approver, or whoever changed a grant). */
    actorUserId: uuid('actor_user_id'),
    /** JournalKind in contracts.ts (write, deny, hold, would_do, hold_decision, grant_change, …). */
    kind: text('kind').notNull(),
    tool: text('tool'),
    tier: smallint('tier'),
    grantId: uuid('grant_id'),
    holdId: uuid('hold_id'),
    leadId: uuid('lead_id'),
    argsHash: text('args_hash'),
    before: jsonb('before').$type<unknown>(),
    after: jsonb('after').$type<unknown>(),
    result: jsonb('result').$type<AiEmployeeTextJson | null>(),
    undo: jsonb('undo').$type<Json | null>(),
    /** Hash of this row's own content. */
    rowDigest: text('row_digest').notNull(),
    prevHash: text('prev_hash'),
    /** hash(prev_hash + row_digest) */
    hash: text('hash').notNull(),
    /** Set by DPDP erasure when before / after / result were redacted (the digests stay). */
    erasedAt: tz('erased_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('ai_employee_journal_seq_uq').on(t.seq),
    index('ai_employee_journal_chain_idx').on(
      t.organizationId,
      t.employeeId,
      t.seq,
    ),
    index('ai_employee_journal_org_time_idx').on(t.organizationId, t.createdAt),
    index('ai_employee_journal_count_idx').on(
      t.employeeId,
      t.tool,
      t.createdAt,
    ),
    index('ai_employee_journal_lead_idx')
      .on(t.leadId)
      .where(sql`${t.leadId} IS NOT NULL`),
    index('ai_employee_journal_hold_idx')
      .on(t.holdId)
      .where(sql`${t.holdId} IS NOT NULL`),
    index('ai_employee_journal_run_idx')
      .on(t.runId)
      .where(sql`${t.runId} IS NOT NULL`),
  ],
);

/** T0 reads, logged apart from the chain and kept 1 year. No foreign keys. */
export const aiEmployeeReadLog = pgTable(
  'ai_employee_read_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').notNull(),
    employeeId: uuid('employee_id').notNull(),
    runId: uuid('run_id'),
    stepNo: integer('step_no'),
    tool: text('tool').notNull(),
    leadId: uuid('lead_id'),
    argsHash: text('args_hash'),
    rowCount: integer('row_count'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('ai_employee_read_log_employee_idx').on(
      t.organizationId,
      t.employeeId,
      t.createdAt,
    ),
    index('ai_employee_read_log_lead_idx')
      .on(t.leadId)
      .where(sql`${t.leadId} IS NOT NULL`),
    index('ai_employee_read_log_created_idx').on(t.createdAt),
  ],
);

/** A wake-up the employee planned for itself (20 open, 15 min to 14 days ahead, 10 new a day). */
export const aiEmployeeWakeups = pgTable(
  'ai_employee_wakeups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: orgId(),
    employeeId: employeeId(),
    fireAt: tz('fire_at').notNull(),
    instruction: text('instruction').default('').notNull(),
    leadId: uuid('lead_id'),
    /** open | fired | cancelled | skipped */
    status: text('status').default('open').notNull(),
    createdByRunId: uuid('created_by_run_id'),
    firedRunId: uuid('fired_run_id'),
    firedAt: tz('fired_at'),
    cancelledAt: tz('cancelled_at'),
    /** The member who cancelled it (null = the employee itself or Stop all). */
    cancelledBy: uuid('cancelled_by'),
    /** Recurring check (migration 0446): fire again this many minutes later; null = once. */
    repeatEveryMinutes: integer('repeat_every_minutes'),
    /** No repeat after this time (null = until cancelled). */
    repeatUntil: tz('repeat_until'),
    /** Short label for the calendar. */
    title: text('title'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('ai_employee_wakeups_due_idx').on(t.status, t.fireAt),
    index('ai_employee_wakeups_employee_idx').on(
      t.organizationId,
      t.employeeId,
      t.status,
      t.fireAt,
    ),
  ],
);
