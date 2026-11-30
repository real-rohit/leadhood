import { pgTable, uuid, text, timestamp, integer, index, jsonb, primaryKey, boolean, real, date } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * AI Agent (staff assistant). Code name "assistant" — ai-agent.service.ts is the customer bot.
 * docs/ai-agent/CONTRACT.md §2. Every migration here is additive (IF NOT EXISTS).
 */

/** Who a directive is for. Empty = nobody; all = every member. */
export type AssistantDirectiveAudience = {
  all?: boolean;
  userIds?: string[];
  teamIds?: string[];
  roles?: string[];
};

/** How the audience / leads were picked (audience + lead_ids stay the source of truth). */
export type AssistantDirectiveScope = {
  kind: 'members' | 'team' | 'member' | 'leads' | 'segment';
  segmentPresetId?: string | null;
  resolvedAt?: string | null;
};

export type AssistantDirectiveRestatement = {
  text: string;
  plan: string[];
  asks: string[];
  answers: string[];
  model: string | null;
  at: string;
  by: 'model' | 'rule';
};

export type AssistantDirectiveReport = {
  at: string;
  day?: string | null;
  lines: string[];
  perMember: Array<{ userId: string; name: string; touched: number; total: number; calls: number; messages: number; stageMoves: number; done: boolean }>;
};

/** An instruction from the owner / an admin / a manager that members' AI Agent passes on. */
export const assistantDirectives = pgTable(
  'assistant_directives',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdBy: uuid('created_by').notNull(),
    text: text('text').notNull(),
    audience: jsonb('audience').$type<AssistantDirectiveAudience>().default({}).notNull(),
    leadIds: jsonb('lead_ids').$type<string[]>().default([]).notNull(),
    /** Kept in step with priority_level: normal=0, high=50, urgent=100. */
    priority: integer('priority').default(0).notNull(),
    /** The owner's own voice note with the instruction (storage key). */
    voice: jsonb('voice').$type<{ key: string; seconds?: number } | null>(),
    /** 'instruction' (boss → team) or 'question' (member → boss, answered back). */
    kind: text('kind').default('instruction').notNull(),
    /** A question's answer: verdict (approve / decline) and / or text, who answered and when. */
    answer: jsonb('answer').$type<{ verdict?: 'approve' | 'decline' | null; text?: string | null; byUserId: string; at: string } | null>(),
    startsAt: timestamp('starts_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** active | paused | snoozed | done | archived ('expired' is computed from expires_at). */
    status: text('status').default('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /* ----- Instructions v2 (addendum A1, migration 0265) ----- */
    priorityLevel: text('priority_level').default('normal').notNull(),
    scope: jsonb('scope').$type<AssistantDirectiveScope | null>(),
    /** once | daily | until_done */
    schedule: text('schedule').default('once').notNull(),
    /** HH:mm org time (daily only). */
    scheduleTime: text('schedule_time'),
    /** ISO weekdays 1..7 (daily only; null = all). */
    scheduleDays: jsonb('schedule_days').$type<number[] | null>(),
    lastOccurrenceDay: date('last_occurrence_day'),
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    restatement: jsonb('restatement').$type<AssistantDirectiveRestatement | null>(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    confirmedBy: uuid('confirmed_by'),
    /** Held lead move (owner decision 12): runs at runAt unless Fix it changes the scope. */
    pendingAssign: jsonb('pending_assign').$type<{ userId: string; leadIds: string[]; runAt: string } | null>(),
    /** Last report (per-member progress) for the giver. */
    report: jsonb('report').$type<AssistantDirectiveReport | null>(),
  },
  (t) => [index('assistant_directives_org_status_idx').on(t.organizationId, t.status)],
);

/** One member's state on one directive. */
export const assistantDirectiveReads = pgTable(
  'assistant_directive_reads',
  {
    directiveId: uuid('directive_id')
      .notNull()
      .references(() => assistantDirectives.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    doneAt: timestamp('done_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.directiveId, t.userId] })],
);

/** Append-only trail of one directive (addendum A1): created, restated, progress, done, report, assign_* … */
export const assistantDirectiveEvents = pgTable(
  'assistant_directive_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    directiveId: uuid('directive_id')
      .notNull()
      .references(() => assistantDirectives.id, { onDelete: 'cascade' }),
    /** The member it concerns (null = the directive as a whole). */
    userId: uuid('user_id'),
    kind: text('kind').notNull(),
    /** 'copilot' | 'member' | 'owner' | 'manager' | 'system' */
    actor: text('actor').notNull(),
    byUserId: uuid('by_user_id'),
    note: text('note').default('').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('assistant_directive_events_dir_idx').on(t.organizationId, t.directiveId, t.createdAt),
    index('assistant_directive_events_user_idx').on(t.organizationId, t.userId, t.createdAt),
  ],
);

/** The member's chat with their AI Agent. llm = the model messages of that turn (replay). */
export const assistantMessages = pgTable(
  'assistant_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    role: text('role').notNull(),
    text: text('text').default('').notNull(),
    blocks: jsonb('blocks').$type<unknown[]>().default([]).notNull(),
    llm: jsonb('llm').$type<unknown[] | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('assistant_messages_user_idx').on(t.organizationId, t.userId, t.createdAt)],
);

/**
 * What the member's AI Agent remembers beyond today's chat: a rolling summary and saved facts.
 * `facts` stays a mirror of assistant_memory_items for one release (migration 0266 backfills).
 */
export const assistantMemories = pgTable(
  'assistant_memories',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    summary: text('summary').default('').notNull(),
    facts: jsonb('facts').$type<string[]>().default([]).notNull(),
    /** Messages up to this time are folded into the summary. */
    summarizedUntil: timestamp('summarized_until', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

export type AssistantMemorySourceRef = {
  messageId?: string | null;
  leadId?: string | null;
  leadName?: string | null;
  directiveId?: string | null;
  /** ≤160 chars, the member's own words; shown to the member only. */
  excerpt?: string | null;
};

/** One memory item of a member's AI (addendum B1): rules, preferences, customer notes, promises, habits. */
export const assistantMemoryItems = pgTable(
  'assistant_memory_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    /** ≤240 chars; phone numbers / e-mails scrubbed on write. */
    text: text('text').notNull(),
    /** rule | preference | customer | promise | habit | other */
    kind: text('kind').default('other').notNull(),
    /** member_said | copilot_inferred | owner_added | manager_added | fold */
    source: text('source').default('copilot_inferred').notNull(),
    sourceRef: jsonb('source_ref').$type<AssistantMemorySourceRef>().default({}).notNull(),
    confidence: real('confidence').default(0.7).notNull(),
    pinned: boolean('pinned').default(false).notNull(),
    usedCount: integer('used_count').default(0).notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    /** Soft delete; restorable for 7 days. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by'),
  },
  (t) => [
    index('assistant_memory_items_user_idx').on(t.organizationId, t.userId, t.deletedAt, t.pinned, t.updatedAt),
    // The lead index (kind, source_ref->>'leadId') and the unique md5(lower(text)) index are
    // expression indexes written in the migration only.
  ],
);

/** Brain History source + edit trail (addendum B1): memory_* | setting_changed | schedule_toggled | undo. */
export const assistantBrainEvents = pgTable(
  'assistant_brain_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The member; null = org-level (shown on every member's History under "Org setting"). */
    userId: uuid('user_id'),
    kind: text('kind').notNull(),
    byUserId: uuid('by_user_id'),
    /** { memoryId? } | { scope: 'org'|'member', key } | { historyId } */
    ref: jsonb('ref').$type<Record<string, unknown>>().default({}).notNull(),
    before: jsonb('before').$type<unknown>(),
    after: jsonb('after').$type<unknown>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('assistant_brain_events_user_idx').on(t.organizationId, t.userId, t.createdAt)],
);

/**
 * Suggestion telemetry (spec §3.9, migration 0258): every proactive card / nudge / draft the AI
 * showed and what the member did with it. Feeds the Impact page, "fewer like this" and the
 * 3-week default-off rule for kinds under 15 % acted-on.
 */
export const assistantSuggestions = pgTable(
  'assistant_suggestions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    /** WatchKind or draft | coach | next | template | quote | prep | summary | autopilot | today_line */
    kind: text('kind').notNull(),
    /** Dedup key of the thing ("handoff:<conversationId>", "draft:<cacheKey>"). */
    key: text('key').notNull(),
    leadId: uuid('lead_id'),
    conversationId: uuid('conversation_id'),
    /** agent | inbox | lead | task | call | powerhour | push */
    surface: text('surface').default('agent').notNull(),
    urgency: text('urgency'),
    shownAt: timestamp('shown_at', { withTimezone: true }).defaultNow().notNull(),
    /** shown | acted | edited | dismissed | snoozed | fewer | expired */
    result: text('result').default('shown').notNull(),
    resultAt: timestamp('result_at', { withTimezone: true }),
    /** Seconds from shown to result. */
    reactionSec: integer('reaction_sec'),
    meta: jsonb('meta').$type<Record<string, unknown>>().default({}).notNull(),
  },
  (t) => [
    index('assistant_suggestions_user_idx').on(t.organizationId, t.userId, t.shownAt),
    index('assistant_suggestions_kind_idx').on(t.organizationId, t.kind, t.shownAt),
  ],
);

/** Power Hour sessions (spec §3.10, migration 0259): a 60-minute focused calling run per member. */
export const assistantPowerHours = pgTable(
  'assistant_power_hours',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    plannedMinutes: integer('planned_minutes').default(60).notNull(),
    /** running | done | abandoned */
    status: text('status').default('running').notNull(),
    leadIds: jsonb('lead_ids').$type<string[]>().default([]).notNull(),
    calls: integer('calls').default(0).notNull(),
    /** { talked: 3, no_answer: 2, … } over CALL_OUTCOMES */
    outcomes: jsonb('outcomes').$type<Record<string, number>>().default({}).notNull(),
    streak: integer('streak').default(0).notNull(),
    summary: jsonb('summary').$type<Record<string, unknown> | null>(),
  },
  (t) => [index('assistant_power_hours_user_idx').on(t.organizationId, t.userId, t.startedAt)],
);
