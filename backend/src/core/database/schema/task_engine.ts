import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  boolean,
  index,
  date,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { opsForms, opsFormSubmissions } from './operations.js';
import type { OpsShowIfOp, OpsFormAudience } from './operations.js';
import {
  APP_LANGUAGES,
  isAppLanguage,
  type AppLanguage,
} from '../../../shared/i18n/app-languages.js';

// ---------------------------------------------------------------------------
// Task Engine — FMS chains (docs/task-engine-plan.md). A template is a chain,
// steps are its stations, an instance is one block (or piece) moving through it.
// Every value here is owner-editable; nothing about people or timings is coded.
// ---------------------------------------------------------------------------

export type ProcessTemplateKind = 'fms' | 'checklist';
export type ProcessSubjectType = 'block' | 'lead' | 'order' | 'none';
/** anyone = everyone listed sees it, first submitter owns it. */
export type ProcessAssigneeMode = 'anyone' | 'load' | 'fixed';
/** step_done = latest done/skip time among slaAnchorStepKeys (Cutting = Tenex/Vacuum + 10 din). */
export type ProcessSlaFrom = 'chain_start' | 'prev_done' | 'step_done';
export type ProcessProof = 'form' | 'photo' | 'none';
export type ProcessInstanceStatus = 'running' | 'done' | 'split' | 'stopped';

/** Rule target: a step key, or @end (chain done) / @stop (chain halts). */
export const PROCESS_END = '@end';
export const PROCESS_STOP = '@stop';

/**
 * A form the owner makes a button on the Tasks page for this chain (entry-points plan).
 * `entriesScope` all = the people it covers may list, open and fix every entry of the form.
 */
export interface ProcessEntryPoint {
  formId: string;
  /** Button name; null = the form's own name. */
  label: string | null;
  /** Show a "new entry" button. */
  canStart: boolean;
  /** Who sees the button; null = the form's own audience. */
  audience: OpsFormAudience | null;
  entriesScope: 'own' | 'all';
  /** Show "my entries today" under the button. */
  showMine: boolean;
}

export interface ProcessRuleWhen {
  /** Match only when this form was the one submitted (two-form steps). */
  formId?: string;
  /** Payload key on the submitted form. Omit with formId for a form-only match. */
  field?: string;
  op?: OpsShowIfOp;
  value?: string | number | boolean | string[];
}

/** One condition of a doer rule: block field (start-form answer key) vs owner-picked values. */
export interface ProcessDoerRuleCondition {
  field: string;
  op?: 'in' | 'eq' | 'neq';
  values: string[];
}

/** "This person handles blocks where …" on a step; all conditions must match. */
export interface ProcessDoerRule {
  userId: string;
  when: ProcessDoerRuleCondition[];
}

/** show = rules only narrow who sees a block; assign = the matched person gets it. */
export type ProcessDoerRulesMode = 'show' | 'assign';
/** Blocks no rule matches: everyone on the step, managers, or one user id. */
export type ProcessUnmatchedTo = 'everyone' | 'managers' | (string & {});

export interface ProcessNextRule {
  /** null = default; first match wins. */
  when: ProcessRuleWhen | null;
  go: string;
}

/**
 * Decision at a step (chain-safety plan §3.5): a chosen person picks the next
 * step instead of the rules. after_form = the step's form first, then the
 * decision; instead_of_form = the decision is the step's whole work.
 */
export interface ProcessStepDecision {
  on: boolean;
  mode: 'after_form' | 'instead_of_form';
  /** Empty = the step's own people decide. */
  deciderUserIds: string[];
  /** Step keys (and @end / @stop) the decider may pick; empty = every active step. */
  options: string[];
  /** Time to decide; null = no deadline. */
  slaHours: number | null;
  /** Take the suggested step after this many hours; null = never (escalate only). */
  autoAfterHours: number | null;
  /** May send the block back to an earlier step (rework). */
  allowBackward: boolean;
}

/**
 * Plan before the next step starts: after this step's form the item waits in a
 * "to be planned" list (no task, no deadline, nobody notified) until a planner
 * picks the next step, the day and optionally the person.
 */
export interface ProcessStepPlanning {
  on: boolean;
  /**
   * after_form = the step's form first, then the item waits to be planned;
   * instead_of_form = the item waits as soon as it reaches the step (planning
   * is the step's work; its form still moves it on if someone fills it).
   */
  mode: 'after_form' | 'instead_of_form';
  /** Who plans; empty = the step's own people. Owner / admin can always plan. */
  plannerUserIds: string[];
  /** Step keys (and @end / @stop) the planner may pick; empty = every other active step. */
  options: string[];
  /** The planner may choose who does the next step (else the step's people). */
  pickPerson: boolean;
  /** Shift names offered when planning (empty = no shift). */
  shifts: string[];
  /** Remind the planners when an item waits this many days; null = never. */
  remindAfterDays: number | null;
}

/**
 * "Done when" on a step: the step's form may be filled many times (partial
 * dispatch); the task closes only once every condition holds on the item's own
 * entry (start-form answers, rollup totals and formulas over them).
 */
export type ProcessGateOp =
  'gte' | 'gt' | 'lte' | 'lt' | 'eq' | 'neq' | 'truthy' | 'falsy';

export interface ProcessGateCondition {
  /** Answer key on the item's start-form entry. */
  field: string;
  op: ProcessGateOp;
  /** Fixed value, or compare with another answer via valueField. */
  value?: number | string | boolean;
  valueField?: string;
}

export interface ProcessStepGate {
  on: boolean;
  all: ProcessGateCondition[];
}

/**
 * Verify step: only the chosen people (or roles) may fill this step's form, and
 * never the person who filled the step being checked (proof → verify).
 */
export interface ProcessStepVerify {
  on: boolean;
  userIds: string[];
  roles: ('owner' | 'admin' | 'manager' | 'agent')[];
  /** Step whose filler may not verify; empty = the step before this one. */
  notSameAsStepKey: string | null;
}

/**
 * Pick-up step: its people take a waiting item straight from these steps
 * (Dressing picks a block from Gantry). `by` = who may pick; empty = the step's doers.
 */
export interface ProcessStepPickUp {
  on: boolean;
  fromStepKeys: string[];
  userIds: string[];
  roles: ('owner' | 'admin' | 'manager' | 'agent')[];
}

/** "When an entry of formId links to this chain's item, start chain templateId for it." */
export interface ProcessChildChain {
  formId: string;
  templateId: string;
}

/** A form taken off a step that still closes tasks opened before `at`. */
export interface ProcessRetiredForm {
  formId: string;
  at: string;
}

export const processTemplates = pgTable(
  'process_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    kind: varchar('kind', { length: 16 })
      .$type<ProcessTemplateKind>()
      .notNull()
      .default('fms'),
    subjectType: varchar('subject_type', { length: 16 })
      .$type<ProcessSubjectType>()
      .notNull()
      .default('block'),
    /** A submission on this form starts an instance (BLOCK FORM). */
    startFormId: uuid('start_form_id').references(() => opsForms.id, {
      onDelete: 'set null',
    }),
    /** Payload key on the start form that names the subject (block_number). */
    subjectKeyField: varchar('subject_key_field', { length: 128 }),
    /** What one item of this chain is called on screens ("Block", "Order"…). Null = number only. */
    subjectLabel: varchar('subject_label', { length: 64 }),
    /** Other start-form keys that also name an item (a PI number…), for finding it in a message. */
    altKeyFields: jsonb('alt_key_fields')
      .$type<string[]>()
      .default([])
      .notNull(),
    /** Optional regex that finds the item number in free text (group step updates); null = word match. */
    referencePattern: varchar('reference_pattern', { length: 200 }),
    /** Start-form keys shown on the task card (marka, weight…). */
    infoFields: jsonb('info_fields').$type<string[]>().default([]).notNull(),
    /** Forms the owner makes buttons on the Tasks page, and whose entries who may fix. */
    entryPoints: jsonb('entry_points')
      .$type<ProcessEntryPoint[]>()
      .default([])
      .notNull(),
    /** Owner's groups (work_groups ids) — any number, any meaning. */
    groupIds: jsonb('group_ids').$type<string[]>().default([]).notNull(),
    /** The group whose settings this chain follows when it is in several (G4); null = its first. */
    primaryGroupId: uuid('primary_group_id'),
    /** This chain's own setting overrides (G4) — only the keys it changes. */
    settings: jsonb('settings')
      .$type<TaskEngineSettingsOverride>()
      .default({})
      .notNull(),
    /** Child chains started per linked entry (one sample approval per lot). */
    childChains: jsonb('child_chains')
      .$type<ProcessChildChain[]>()
      .default([])
      .notNull(),
    /** Records board: start-form answer keys shown as columns (empty = infoFields). */
    boardColumns: jsonb('board_columns')
      .$type<string[]>()
      .default([])
      .notNull(),
    /**
     * Start rule: when set, a start-form entry starts an item only if it was
     * filled inside an entry of one of these forms (e.g. blocks of a Block
     * Arrival form). Empty = every start-form entry starts an item.
     */
    startFromFormIds: jsonb('start_from_form_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('process_templates_org_idx').on(t.organizationId)],
);

export const processSteps = pgTable(
  'process_steps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => processTemplates.id, { onDelete: 'cascade' }),
    /** Stable slug used by next_rules (tenex, fiber_alaska). */
    key: varchar('key', { length: 64 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    seq: integer('seq').notNull().default(0),
    /** Any of these forms completes the step (Cutting has two). */
    formIds: jsonb('form_ids').$type<string[]>().default([]).notNull(),
    assigneeMode: varchar('assignee_mode', { length: 16 })
      .$type<ProcessAssigneeMode>()
      .notNull()
      .default('anyone'),
    assigneeUserIds: jsonb('assignee_user_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    /** Per-person block filters (empty = everyone on the step sees every block). */
    doerRules: jsonb('doer_rules')
      .$type<ProcessDoerRule[]>()
      .default([])
      .notNull(),
    doerRulesMode: varchar('doer_rules_mode', { length: 16 })
      .$type<ProcessDoerRulesMode>()
      .notNull()
      .default('show'),
    unmatchedTo: varchar('unmatched_to', { length: 64 })
      .$type<ProcessUnmatchedTo>()
      .notNull()
      .default('everyone'),
    /** null = no deadline (Dispatch). */
    slaHours: integer('sla_hours'),
    slaFrom: varchar('sla_from', { length: 16 })
      .$type<ProcessSlaFrom>()
      .notNull()
      .default('prev_done'),
    slaAnchorStepKeys: jsonb('sla_anchor_step_keys')
      .$type<string[]>()
      .default([])
      .notNull(),
    proof: varchar('proof', { length: 16 })
      .$type<ProcessProof>()
      .notNull()
      .default('form'),
    /** "Not required" on this step: allowed | confirm_first (chain waits for the PC) | off. */
    skipMode: varchar('skip_mode', { length: 16 })
      .$type<StepSkipMode>()
      .notNull()
      .default('allowed'),
    kittingItems: jsonb('kitting_items')
      .$type<string[]>()
      .default([])
      .notNull(),
    nextRules: jsonb('next_rules')
      .$type<ProcessNextRule[]>()
      .default([])
      .notNull(),
    active: boolean('active').notNull().default(true),
    decision: jsonb('decision').$type<ProcessStepDecision | null>(),
    /** "Done when": the task stays open until these hold on the item (partial work). */
    gate: jsonb('gate').$type<ProcessStepGate | null>(),
    /** Verify step: who may fill it, never the person who filled the proof. */
    verify: jsonb('verify').$type<ProcessStepVerify | null>(),
    /** Pick-up step: its people take a waiting item from other steps. */
    pickUp: jsonb('pick_up').$type<ProcessStepPickUp | null>(),
    /** Plan the next step before it starts (null = it starts at once). */
    planning: jsonb('planning').$type<ProcessStepPlanning | null>(),
    /** Most items a planner should put on this step in one day; null = no limit. */
    dailyLimit: integer('daily_limit'),
    /** "I'm doing it": a worker takes a shared task for this many hours; null = off. */
    claimHours: integer('claim_hours'),
    /** "How to do it" — the owner's words for the worker, shown on the card. */
    instructions: text('instructions'),
    retiredForms: jsonb('retired_forms')
      .$type<ProcessRetiredForm[]>()
      .default([])
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('process_steps_template_idx').on(t.templateId, t.seq),
    uniqueIndex('process_steps_template_key').on(t.templateId, t.key),
  ],
);

export const processInstances = pgTable(
  'process_instances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => processTemplates.id, { onDelete: 'cascade' }),
    /** Normalised block number (lower-case, trimmed). */
    subjectKey: varchar('subject_key', { length: 255 }),
    /** The start-form slip (BLOCK FORM entry) this instance follows. */
    subjectSubmissionId: uuid('subject_submission_id').references(
      () => opsFormSubmissions.id,
      {
        onDelete: 'set null',
      },
    ),
    /** Set on Dressing pieces: the block they were cut from. */
    parentInstanceId: uuid('parent_instance_id'),
    currentStepId: uuid('current_step_id').references(() => processSteps.id, {
      onDelete: 'set null',
    }),
    status: varchar('status', { length: 16 })
      .$type<ProcessInstanceStatus>()
      .notNull()
      .default('running'),
    startedAt: timestamp('started_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('process_instances_subject_unique').on(
      t.organizationId,
      t.templateId,
      t.subjectSubmissionId,
    ),
    index('process_instances_org_status_idx').on(t.organizationId, t.status),
    index('process_instances_subject_key_idx').on(
      t.organizationId,
      t.subjectKey,
    ),
    index('process_instances_parent_idx').on(t.parentInstanceId),
  ],
);

export type StepSkipMode = 'allowed' | 'confirm_first' | 'off';

export type TaskEventType =
  | 'created'
  | 'done'
  | 'skipped'
  | 'auto_skipped'
  | 'blocked'
  | 'unblocked'
  | 'reassigned'
  | 'escalated'
  | 'reminded'
  | 'notify_skipped_no_phone'
  /** WhatsApp not sent for another reason (daily cap, no notifier number). */
  | 'notify_skipped'
  | 'reopened'
  | 'instance_started'
  | 'instance_ended'
  | 'form_logged'
  /** "Not required" asked, waiting for the PC (Phase 2 S1). */
  | 'not_required'
  | 'not_required_approved'
  | 'not_required_rejected'
  | 'not_required_escalated'
  /** Due date moved (Phase 2 S3) — counts toward the delegation colour. */
  | 'due_changed'
  /** A doer's promised time from WhatsApp (S5) — recorded only, moves nothing. */
  | 'promised'
  /** Delegation flow: a doer's update, more time asked / decided, Done checked. */
  | 'progress'
  | 'time_asked'
  | 'time_approved'
  | 'time_rejected'
  | 'check_ok'
  | 'sent_back'
  /** Done with a next follow-up: data.nextTaskId is the new delegation. */
  | 'follow_up'
  /** A delegation's title / description / doer / proof changed. */
  | 'edited'
  /** A delegation called off by who gave it, the PC or a manager (row soft-deleted). */
  | 'cancelled'
  /** Hold & Release: parked with a reason / back to work / reminder to the holder. */
  | 'held'
  | 'released'
  | 'hold_reminded'
  /** A decider picked the next step (or the timeout took the suggested one). */
  | 'decided'
  | 'auto_decided'
  /** Owner / admin / PC sent a block to another step by hand. */
  | 'block_moved'
  /** A pick-up step's worker took a waiting item (Dressing from Gantry). */
  | 'block_picked'
  /** A step's form filled later from the item's journey. */
  | 'info_filled'
  /** Open tasks moved to another step by a chain change (delete, step off, health fix). */
  | 'step_moved'
  /** Planning: waiting to be planned / planned for a day / plan changed / sent back / opened on its day. */
  | 'plan_waiting'
  | 'planned'
  | 'replanned'
  | 'unplanned'
  | 'plan_opened'
  | 'plan_reminded'
  /** A worker took a shared task ("I'm doing it") / gave it back or it ran out. */
  | 'claimed'
  | 'unclaimed'
  /** Worker questions (docs/task-engine-questions-plan.md): asked / answered / closed. */
  | 'question_asked'
  | 'question_answered'
  | 'question_closed';

/** Append-only log of everything the engine and people do to a task. */
export const taskEvents = pgTable(
  'task_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** No FK: events outlive a hard-deleted task row. */
    taskId: uuid('task_id'),
    instanceId: uuid('instance_id'),
    /** Form submission that caused this event, if any (idempotency key). */
    submissionId: uuid('submission_id'),
    actorId: uuid('actor_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    event: varchar('event', { length: 32 }).$type<TaskEventType>().notNull(),
    note: varchar('note', { length: 1000 }),
    data: jsonb('data').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('task_events_task_idx').on(t.taskId, t.createdAt),
    index('task_events_instance_idx').on(t.instanceId, t.createdAt),
    index('task_events_submission_idx').on(t.submissionId),
    index('task_events_org_idx').on(t.organizationId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// organizations.settings.taskEngine — owner-set knobs.
// ---------------------------------------------------------------------------

export type TaskEngineAlertChannel = 'inapp' | 'whatsapp';

export interface TaskEngineLadderStep {
  afterHours: number;
  /** assignee = the task's people; users = userIds below. */
  notify: ('assignee' | 'users')[];
  userIds?: string[];
  channels: TaskEngineAlertChannel[];
}

/** The app's text language (same values as the org's taskBriefLanguage). */
export const TASK_ENGINE_LANGUAGES = APP_LANGUAGES;
export type TaskEngineLanguage = AppLanguage;
export const isTaskEngineLanguage = isAppLanguage;

/** One place a question can go: the task's giver, the PC, the owner or named people. */
export interface TaskEngineQuestionReceiver {
  kind: 'assigner' | 'pc' | 'owner' | 'users';
  /** Only for kind 'users'. */
  userIds?: string[];
}

export type TaskEngineAskChannel = 'app' | 'web' | 'whatsapp';

export interface TaskEngineQuestionSettings {
  enabled: boolean;
  /** route = goes to routeOrder by itself · pick = the worker chooses a person. Both may be on. */
  askModes: ('route' | 'pick')[];
  /** Who the worker may pick (union of what is on). */
  pickFrom: {
    anyone: boolean;
    roles: ('owner' | 'admin' | 'manager' | 'pc')[];
    userIds: string[];
  };
  /** First level with someone reachable gets it; the rest are fallbacks. */
  routeOrder: TaskEngineQuestionReceiver[];
  allowGeneralInquiry: boolean;
  /** Where a general inquiry goes (never 'assigner'). */
  inquiryTargets: TaskEngineQuestionReceiver[];
  /** all = everyone at once · worker_picks = the worker chooses one · sequence = first, then next if unanswered. */
  inquiryDelivery: 'all' | 'worker_picks' | 'sequence';
  /** Where the worker may ask from. */
  askChannels: TaskEngineAskChannel[];
  /** How the worker hears the answer / how the answerer is alerted. */
  answerChannels: TaskEngineAlertChannel[];
  alertChannels: TaskEngineAlertChannel[];
  allowPhoto: boolean;
  allowVoice: boolean;
  answerWithinHours: number;
  /** After the first reminder, who is next (same shape as routeOrder). */
  fallbackChain: TaskEngineQuestionReceiver[];
  remindPcWhenTaskLate: boolean;
  /** Days after the task is done; 0 = never. */
  autoCloseAfterDays: number;
}

export interface TaskEngineSettings {
  /** Org default for screens, errors and WhatsApp; each person can override it. */
  language: TaskEngineLanguage;
  escalationLadder: TaskEngineLadderStep[];
  helpSlip: {
    reasons: string[];
    routeToUserIds: string[];
    escalateAfterHours: number;
    escalateToUserIds: string[];
    /** Phase 2 S4: category → solver → time → fallback (empty fallback = PC, then owner). */
    categories: {
      label: string;
      solverUserIds: string[];
      answerWithinHours: number;
      fallbackUserIds: string[];
    }[];
    digestTimes: string[];
    requireSolutions: number;
    /** The doer may send "pata nahi" (no solution) — the solver then writes one. */
    allowNoIdea: boolean;
  };
  /** Worker questions (docs/task-engine-questions-plan.md) — every option is the owner's. */
  questions: TaskEngineQuestionSettings;
  skipReasons: string[];
  /** null = the org's default agent notifier WhatsApp instance. */
  notifierInstanceId: string | null;
  alerts: {
    morningDigestAt: string;
    eveningSummaryAt: string;
    maxPerUserPerDay: number;
    newTask: boolean;
    late: boolean;
    helpSlip: boolean;
    /** Alerts here do not count toward `maxPerUserPerDay` (chain / group / org). */
    exemptFromDailyLimit: boolean;
  };
  /** 0 = Sunday … 6 = Saturday. */
  workingDays: number[];
  holidays: { date: string; label?: string }[];
  leaves: {
    userId: string;
    from: string;
    to: string;
    backupUserId?: string | null;
  }[];
  /**
   * "What to tell them" in a person's drawer: the owner's text ({name}, {late},
   * {today}, {lateList}, {todayList}, {target}; null = the built-in text) and the
   * day's target = max(targetMin, ceil(late / targetDivisor)).
   */
  talkMessage: {
    template: string | null;
    targetDivisor: number;
    targetMin: number;
  };
  /**
   * Missing-info guesses: for a blank question of a form, the owner's formula
   * (form formula language) gives an estimate shown as "estimate" — never saved.
   */
  missingEstimates: { formId: string; field: string; formula: string }[];
  /** The owner's groupings of a chain's items (e.g. quality → category). */
  itemGroupings: TaskEngineItemGrouping[];
  /** Rules setup (Phase 2 §3.3) — every business rule is a setting with a default. */
  roles: {
    /** The PC (production controller) — confirms "Not required", gets fallbacks. */
    pcUserIds: string[];
    /**
     * Test accounts: left out of search, holders and "entered by". null = never set
     * (names containing "tester" are left out, as before this setting).
     */
    testUserIds?: string[] | null;
  };
  score: {
    kinds: Record<ScoredWorkKind, boolean>;
    /** 0 = Sunday … 6 = Saturday. */
    weekStartsOn: number;
    /** Score is negative: ≥ greenMin is Green, ≥ yellowMin Yellow, else Red. */
    thresholds: { greenMin: number; yellowMin: number };
    /** Late = completed after due + grace. */
    graceMinutes: number;
  };
  notRequired: {
    /** Off = "Not required" closes the step at once, as in Phase 1. */
    needsConfirm: boolean;
    /** Who confirms; empty = roles.pcUserIds, then owner / admin / manager. */
    confirmUserIds: string[];
    /** While waiting: open the next step now, or hold the chain. */
    whilePending: 'open_next' | 'wait';
    noReplyAfterHours: number;
    noReplyAction: 'auto_approve' | 'escalate';
    /** Escalate to; empty = owners. */
    escalateToUserIds: string[];
  };
  proof: {
    /** Photo proof opens the phone camera instead of the gallery. */
    cameraOnly: boolean;
  };
  delegation: {
    yellowAfterChanges: number;
    redAfterChanges: number;
    overdueIsRed: boolean;
    /** Keep the colour a delegation had when it was done. */
    freezeOnDone: boolean;
    /** "HH:MM" used when only a day is said ("kal tak"). */
    defaultTime: string;
    /** What the doer writes on Done: nothing, a remark if they like, or a must. */
    remarkOnDone: 'off' | 'optional' | 'required';
    /** On Done the doer may set the next follow-up (a new delegation, same giver). */
    followUpOnDone: boolean;
    /** Done waits for who gave it: OK, or sent back with a note. */
    giverCheck: boolean;
    /** The doer may ask for more time; who gave it says yes or no. */
    doerAsksTime: boolean;
    /** The doer may post "how far" updates before Done. */
    progressUpdates: boolean;
    /** Every delegation given in the app / MCP needs a date. */
    dueRequired: boolean;
    /** No-date work: remind the doer and the giver every N days (0 = off). */
    noDueRemindDays: number;
  };
  checklist: {
    /** Daily items expire at day end ("nahi hua"); weekly+ stay until done. */
    expireDaily: boolean;
  };
  /** Phase 2 S5: doers reply to the notifier number. Off by default. */
  whatsappReplies: {
    enabled: boolean;
    /** When not empty, only these members are handled (first real test). */
    testUserIds: string[];
    undoMinutes: number;
    photoWindowMinutes: number;
    failReplyCooldownMinutes: number;
  };
  commitment: {
    lockOnSign: boolean;
    /** Who may change a signed commitment; empty = owner + PC. */
    editorUserIds: string[];
    reasonRequired: boolean;
  };
  /** Hold & Release: the owner's reasons to park a block at its step. */
  hold: {
    reasons: TaskEngineHoldReason[];
  };
  /** Send a block to another step by hand (chain-safety plan §3.5 S6). */
  moveBlock: {
    reasons: string[];
    /** Who may; the owner always may. */
    by: TaskEngineHoldWho;
  };
  /** Fill a step's missing form or fix a filled one from the item's journey. */
  stepData: {
    /** Who may on any step; the owner always may. */
    by: TaskEngineHoldWho;
    /** The step's own doers may too. */
    stepDoers: boolean;
  };
  /** The worker's buttons on chain-step tasks (names, which show, new date, list order). */
  workerButtons: TaskEngineWorkerButtons;
  /** History on Tasks (docs/my-done-work-plan.md). */
  workHistory: {
    /** Per form id: the 1–3 answers its History card shows; missing = the form's first answers. */
    cardKeys: Record<string, string[]>;
    /** Tell the owner when someone changes a slip older than this many days; null = off. */
    editAlertDays: number | null;
  };
  /** Printing a slip on a pocket Bluetooth printer (app). */
  slipPrint: {
    /** Show the Print button on tasks, slips and History. */
    enabled: boolean;
    /** Business name at the top (from the business profile). */
    showBusinessName: boolean;
    /** Owner's line under the name (address, phone); '' = none. */
    headerLine: string;
    /** Owner's line at the bottom; '' = none. */
    footerLine: string;
    /** QR that opens the item's journey. */
    showQr: boolean;
    /** true = every filled answer; false = only the History card answers (workHistory.cardKeys). */
    allAnswers: boolean;
  };
  /**
   * Who may do what (groups plan G1). The owner always may and is the only one
   * who changes this. Defaults are what each role could do before G1.
   */
  access: Record<TaskEngineAccessArea, TaskEngineHoldWho>;
}

/**
 * Areas the owner grants: chains (+ steps, decisions, go-live), groups,
 * settings, checklists (Checklist Master), forms (Forms builder), health
 * (Chain Health fixes + undo), delegate (give / edit others' delegations),
 * followUp (PC follow-up board, reminders, everyone's delegations), reassign
 * (give a chain task to someone else).
 */
export const TASK_ENGINE_ACCESS_AREAS = [
  'chains',
  'groups',
  'settings',
  'checklists',
  'forms',
  'health',
  'delegate',
  'followUp',
  'reassign',
  'questions',
  /** History on Tasks: this person's own done work (and their team's, by team role). */
  'history',
  /** History of everyone, the Edits list and the old-edit alert. */
  'historyAll',
] as const;
export type TaskEngineAccessArea = (typeof TASK_ENGINE_ACCESS_AREAS)[number];

/**
 * Settings a group or a chain may override (G4). Everything else stays
 * org-wide: language, score, WhatsApp replies, commitments, delegation colours,
 * checklists, proof, permissions.
 */
export const CASCADE_SETTING_KEYS = [
  'workingDays',
  'holidays',
  'escalationLadder',
  'roles',
  'notifierInstanceId',
  'hold',
  'skipReasons',
  'moveBlock',
  'stepData',
  'notRequired',
  'helpSlip',
  'questions',
  'workerButtons',
  'alerts',
] as const;
export type CascadeSettingKey = (typeof CASCADE_SETTING_KEYS)[number];
/**
 * One grouping of a chain's items by an answer: an answer containing any word of
 * a group goes to that group (first match wins); anything else to `otherName`
 * (null = "not grouped"); a blank answer is "not filled".
 */
export interface TaskEngineItemGrouping {
  id: string;
  templateId: string;
  name: string;
  /** Question key read from the item's forms (start form first). */
  field: string;
  groups: { name: string; contains: string[] }[];
  otherName: string | null;
}

/** Worker buttons on a chain-step card / drawer whose name and visibility the owner sets. */
export const WORKER_BUTTON_KEYS = [
  'done',
  'notRequired',
  'helpSlip',
  'ask',
  'newDate',
] as const;
export type WorkerButtonKey = (typeof WORKER_BUTTON_KEYS)[number];

export interface TaskEngineWorkerButtons {
  /**
   * The owner's own name per button; '' = the built-in name in the reader's
   * language. Typed by the owner, shown as written.
   */
  labels: Record<WorkerButtonKey, string>;
  /** Hide a button from workers ('done' always shows). */
  hidden: Exclude<WorkerButtonKey, 'done'>[];
  /**
   * "New date": the doer of a chain step asks for a new deadline with a reason;
   * the PC (or anyone who may manage delegations) says yes or no. Each yes is
   * counted on the task (dueChangeCount).
   */
  newDate: boolean;
  /** This chain's tasks come first in the worker's task list. */
  pinTop: boolean;
  /**
   * How the team's task list is cut into groups by default (step | person | late | chain |
   * none); null = the built-in cut. A chain's own value applies while that chain is picked.
   */
  listGroupBy: string | null;
}

/** The alert switches a group or a chain may set; the digest times and the daily cap are per person (org only). */
export const CASCADE_ALERT_KEYS = [
  'newTask',
  'late',
  'helpSlip',
  'exemptFromDailyLimit',
] as const;
export type CascadeAlertKey = (typeof CASCADE_ALERT_KEYS)[number];

export type TaskEngineSettingsOverride = Partial<
  Pick<TaskEngineSettings, Exclude<CascadeSettingKey, 'alerts'>>
> & {
  /** Only the switches set at this level; a missing one is inherited. */
  alerts?: Partial<Pick<TaskEngineSettings['alerts'], CascadeAlertKey>>;
};

export type ScoredWorkKind =
  'fms' | 'checklist' | 'delegation' | 'material' | 'lead' | 'decision';

/** Who may hold / release with a hold reason. The owner always may. */
export interface TaskEngineHoldWho {
  roles: ('owner' | 'admin' | 'manager' | 'pc')[];
  userIds: string[];
  /** Everyone in the org (workers too). */
  everyone?: boolean;
  /** Team role keys (supervisor, pc, owner-made…): anyone holding one in any team. */
  teamRoles?: string[];
  /** Member templates (FMS worker, Calling agent…): anyone following one. */
  templateIds?: string[];
}

/** One owner-defined reason to park a block (Hold & Release). */
export interface TaskEngineHoldReason {
  id: string;
  label: string;
  group: 'customer' | 'material' | 'machine' | 'owner' | 'other';
  /** Stop the deadline clock while held (reasons outside the team's control). */
  pausesClock: boolean;
  holdBy: TaskEngineHoldWho;
  releaseBy: TaskEngineHoldWho;
  /** Remind the holder after this many days (0 = only on the "until" date). */
  remindAfterDays: number;
  noteRequired: boolean;
  active: boolean;
}

// ---------------------------------------------------------------------------
// Owner groups (docs/task-engine-chains-groups-plan.md) — the owner's own way of
// sorting chains and checklists: department, plant, branch, customer, anything.
// ---------------------------------------------------------------------------

export const workGroups = pgTable(
  'work_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 80 }).notNull(),
    color: varchar('color', { length: 16 }),
    /** Sub-group of this one; null = top level. */
    parentId: uuid('parent_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    /** This group's setting overrides (G4) — only the keys it changes; sub-groups inherit. */
    settings: jsonb('settings')
      .$type<TaskEngineSettingsOverride>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('work_groups_org_idx').on(t.organizationId)],
);

// ---------------------------------------------------------------------------
// Teams (Plan playground P3) — a named set of people. Groups sort anything;
// teams are only people, used to plan work for many at once.
// ---------------------------------------------------------------------------

export interface TeamHandles {
  stepIds: string[];
  checklistIds: string[];
  formIds: string[];
}

export const workTeams = pgTable(
  'work_teams',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 80 }).notNull(),
    color: varchar('color', { length: 16 }),
    leadUserId: uuid('lead_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    memberUserIds: jsonb('member_user_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    note: varchar('note', { length: 300 }),
    /** What the team looks after: FMS steps (their people = the team), checklists (doer = lead), forms. */
    handles: jsonb('handles')
      .$type<TeamHandles>()
      .default({ stepIds: [], checklistIds: [], formIds: [] })
      .notNull(),
    /** Jobs the team can take in a day (planning warns over it); null = no limit. */
    dailyCapacity: integer('daily_capacity'),
    /** Shift text shown on the team ("9–6", "Night"). */
    shift: varchar('shift', { length: 40 }),
    /** Each member's role in this team (role key from work_team_roles); missing = worker. */
    memberRoles: jsonb('member_roles')
      .$type<Record<string, string>>()
      .default({})
      .notNull(),
    /** Day the team's supervisors last heard about its late work (one message a day). */
    lateToldOn: date('late_told_on'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('work_teams_org_idx').on(t.organizationId)],
);

/**
 * Roles inside a team, set by the owner (org-wide list). Built-in keys:
 * worker, supervisor, pc, manager; the owner can add their own.
 */
export const workTeamRoles = pgTable(
  'work_team_roles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: varchar('key', { length: 40 }).notNull(),
    name: varchar('name', { length: 60 }).notNull(),
    /** Gets the team's work (steps, plan cards, forms). */
    getsWork: boolean('gets_work').notNull().default(false),
    /** Hears when the team's work is late (once a day). */
    toldWhenLate: boolean('told_when_late').notNull().default(false),
    /** May change the team (people, roles, what it looks after). */
    canEditTeam: boolean('can_edit_team').notNull().default(false),
    /** Sees the team's work on Tasks (FMS, checklists, delegations, help slips). */
    seesTeamWork: boolean('sees_team_work').notNull().default(false),
    /** May give the team's work to another member of the team. */
    canReassign: boolean('can_reassign').notNull().default(false),
    /** May decide on the team's work: skip, not required, hold, questions. */
    canDecide: boolean('can_decide').notNull().default(false),
    /** May fill a step's form for a member of the team. */
    canFillForTeam: boolean('can_fill_for_team').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('work_team_roles_org_idx').on(t.organizationId)],
);

// ---------------------------------------------------------------------------
// Plan cards (Plan playground P5) — what the owner put on a day that is not a
// chain item: a form to fill, a one-off job, a checklist to start / pause /
// stop, or a route (custom path of steps with days) for chain items.
// ---------------------------------------------------------------------------

export type PlanEntryKind = 'form' | 'task' | 'checklist' | 'route';

export interface PlanEntryPayload {
  /** form: the form to fill. */
  formId?: string;
  /** checklist: which and what to do on the day. */
  checklistId?: string;
  checklistAction?: 'start' | 'pause' | 'stop' | 'handover';
  /** route: the chain items and their stages (step key, day, people). */
  taskIds?: string[];
  stages?: { stepKey: string; date: string; userIds: string[] }[];
  templateId?: string;
  proofType?: 'none' | 'photo' | 'number';
  /** time "HH:MM" the work is due that day. */
  time?: string;
}

export interface PlanEntryRepeat {
  /** weekly: these weekdays (0 = Sun); daily: every working day. */
  every: 'daily' | 'weekly';
  weekdays?: number[];
  until?: string | null;
}

export const planEntries = pgTable(
  'plan_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).$type<PlanEntryKind>().notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    note: text('note'),
    /** The day it happens (YYYY-MM-DD, org time zone). */
    date: date('date').notNull(),
    /** checklist pause: through this day. */
    endDate: date('end_date'),
    teamId: uuid('team_id'),
    userIds: jsonb('user_ids').$type<string[]>().default([]).notNull(),
    payload: jsonb('payload').$type<PlanEntryPayload>().default({}).notNull(),
    repeat: jsonb('repeat').$type<PlanEntryRepeat | null>(),
    /** planned → done (work made / applied on its day) or cancelled. */
    status: varchar('status', { length: 16 })
      .$type<'planned' | 'done' | 'cancelled'>()
      .notNull()
      .default('planned'),
    /** Repeats: the days already made (YYYY-MM-DD). */
    madeOn: jsonb('made_on').$type<string[]>().default([]).notNull(),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('plan_entries_org_date_idx').on(t.organizationId, t.date)],
);

// ---------------------------------------------------------------------------
// Checklist Master (Phase 2 S2) — repeating work made by the calendar.
// ---------------------------------------------------------------------------

export type ChecklistFrequencyKind =
  'daily' | 'weekly' | 'fortnightly' | 'monthly' | 'quarterly' | 'yearly';

export interface ChecklistFrequency {
  kind: ChecklistFrequencyKind;
  /** 0 = Sunday … 6 = Saturday (daily: which days; weekly: the day). */
  weekdays?: number[];
  /** Day of month; 31 in a shorter month = its last day. */
  monthDays?: number[];
  /** 1–12, for quarterly / yearly. */
  months?: number[];
  /** "HH:MM" in the org timezone. */
  time: string;
}

export type ChecklistHolidayRule =
  'next_working_day' | 'previous_working_day' | 'skip';

export const checklistTemplates = pgTable(
  'checklist_templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    department: varchar('department', { length: 120 }),
    /** Owner's groups (work_groups ids). */
    groupIds: jsonb('group_ids').$type<string[]>().default([]).notNull(),
    doerUserId: uuid('doer_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    frequency: jsonb('frequency').$type<ChecklistFrequency>().notNull(),
    proofType: varchar('proof_type', { length: 16 })
      .$type<'none' | 'photo' | 'number'>()
      .notNull()
      .default('none'),
    /** Done = fill this Ops Form; each day's task carries it. Null = no form. */
    formId: uuid('form_id'),
    formPrefill: jsonb('form_prefill').$type<Record<string, unknown> | null>(),
    /** Overrides the org grace (score.graceMinutes) for this checklist. */
    graceMinutes: integer('grace_minutes'),
    holidayRule: varchar('holiday_rule', { length: 24 })
      .$type<ChecklistHolidayRule>()
      .notNull()
      .default('next_working_day'),
    startsOn: date('starts_on').notNull(),
    active: boolean('active').notNull().default(true),
    /** Paused through this day (inclusive); runs again the day after, by itself. */
    pausedUntil: date('paused_until'),
    /** Last day it runs; nothing after (stopped). */
    endsOn: date('ends_on'),
    /** Days (YYYY-MM-DD, the planned day) the owner skipped once. */
    skipDates: jsonb('skip_dates').$type<string[]>().default([]).notNull(),
    /** Told when an occurrence is missed (user ids). */
    escalateTo: jsonb('escalate_to').$type<string[]>().default([]).notNull(),
    /** Remind the doer this many minutes before it is due; null = off. */
    remindBeforeMinutes: integer('remind_before_minutes'),
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Set the first day an occurrence is due; after that only owner / PC edit. */
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('checklist_templates_org_idx').on(t.organizationId)],
);

// ---------------------------------------------------------------------------
// WhatsApp replies (Phase 2 S5) — short-lived state, always with an expiry.
// ---------------------------------------------------------------------------

/** list = a day's numbering · msg = processed message · photo = waiting photo · undo · cooldown · help = draft. */
export type WaStateKind =
  'list' | 'msg' | 'photo' | 'undo' | 'cooldown' | 'help';

export const taskEngineWaState = pgTable(
  'task_engine_wa_state',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 16 }).$type<WaStateKind>().notNull(),
    key: varchar('key', { length: 128 }).notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().default({}).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('task_engine_wa_state_unique').on(
      t.organizationId,
      t.userId,
      t.kind,
      t.key,
    ),
    index('task_engine_wa_state_expires_idx').on(t.expiresAt),
  ],
);

// ---------------------------------------------------------------------------
// Scoreboard (Phase 2 S6) — frozen past weeks and signed weekly commitments.
// ---------------------------------------------------------------------------

/** One person × week × kind, frozen when the week closes (Monday snapshot). */
export const workWeekScores = pgTable(
  'work_week_scores',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    workKind: varchar('work_kind', { length: 16 }).notNull(),
    planned: integer('planned').notNull().default(0),
    /** All finished this week (incl. older work done late now) — the late % base. */
    done: integer('done').notNull().default(0),
    /** Finished out of this week's plan — the "% nahi hua" base. */
    doneInPlan: integer('done_in_plan').notNull().default(0),
    late: integer('late').notNull().default(0),
    computedAt: timestamp('computed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('work_week_scores_unique').on(
      t.organizationId,
      t.userId,
      t.weekStart,
      t.workKind,
    ),
    index('work_week_scores_org_week_idx').on(t.organizationId, t.weekStart),
  ],
);

export interface CommitmentChange {
  at: string;
  by: string;
  from: { notDonePct: number | null; latePct: number | null };
  to: { notDonePct: number | null; latePct: number | null };
  reason: string | null;
}

/** What a person promised for a week (negative %), signed at the Monday meeting. */
export const workCommitments = pgTable(
  'work_commitments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    weekStart: date('week_start').notNull(),
    notDonePct: integer('not_done_pct'),
    latePct: integer('late_pct'),
    signedAt: timestamp('signed_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    signedBy: uuid('signed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Every change after signing: who, when, from → to, why. */
    changes: jsonb('changes').$type<CommitmentChange[]>().default([]).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('work_commitments_unique').on(
      t.organizationId,
      t.userId,
      t.weekStart,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Chain change log (docs/task-engine-chain-safety-plan.md §3.3) — who changed
// what in a chain, and what it did to open work. Undo reads `before`.
// ---------------------------------------------------------------------------

export type ProcessChangeAction =
  | 'chain_created'
  | 'chain_updated'
  | 'chain_deleted'
  | 'step_created'
  | 'step_updated'
  | 'step_deleted'
  | 'steps_reordered'
  | 'tasks_moved'
  | 'forms_retired'
  | 'people_resynced'
  // G4–G6: setup outside one chain.
  | 'settings_changed'
  | 'group_created'
  | 'group_updated'
  | 'group_deleted'
  | 'checklist_created'
  | 'checklist_updated'
  | 'checklist_deleted'
  | 'chains_switched'
  | 'chains_moved'
  | 'chain_copied'
  | 'group_copied'
  | 'missing_info_changed';

export const processTemplateChanges = pgTable(
  'process_template_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Null for changes outside a chain (groups, org settings, checklists). */
    templateId: uuid('template_id'),
    /** chain | group | settings | checklist | bulk (G6). */
    scope: varchar('scope', { length: 16 })
      .$type<'chain' | 'group' | 'settings' | 'checklist' | 'bulk'>()
      .notNull()
      .default('chain'),
    /** What was changed outside a chain (a group, a checklist…), kept readable. */
    targetId: uuid('target_id'),
    targetName: varchar('target_name', { length: 255 }),
    stepId: uuid('step_id'),
    /** Kept so a deleted step stays readable. */
    stepKey: varchar('step_key', { length: 64 }),
    actorId: uuid('actor_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    via: varchar('via', { length: 16 })
      .$type<'web' | 'mcp' | 'system'>()
      .notNull()
      .default('web'),
    action: varchar('action', { length: 32 })
      .$type<ProcessChangeAction>()
      .notNull(),
    /** Only the fields that changed (a deleted step keeps its whole row). */
    before: jsonb('before').$type<Record<string, unknown> | null>(),
    after: jsonb('after').$type<Record<string, unknown> | null>(),
    /** What it did to open work: moved task ids, new deadlines… */
    effects: jsonb('effects')
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('process_template_changes_template_idx').on(
      t.templateId,
      t.createdAt,
    ),
    index('process_template_changes_org_idx').on(t.organizationId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Missing-info follow-up: when ON, a submission with any unanswered question
// (required or not) becomes a task for whoever submitted it. The owner turns it
// on at any level; the most specific one wins: form → chain step → chain →
// owner group → whole organization.
// ---------------------------------------------------------------------------

export type MissingInfoScope = 'org' | 'group' | 'chain' | 'step' | 'form';
/** auto = tasks appear on their own; manual = the owner picks from the list. */
export type MissingInfoMode = 'auto' | 'manual';

export const missingInfoRules = pgTable(
  'missing_info_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    scope: varchar('scope', { length: 16 }).$type<MissingInfoScope>().notNull(),
    /** work_groups / process_templates / process_steps / ops_forms id; null for the org rule. */
    targetId: uuid('target_id'),
    enabled: boolean('enabled').notNull().default(false),
    mode: varchar('mode', { length: 16 })
      .$type<MissingInfoMode>()
      .notNull()
      .default('manual'),
    /** Who gets the task. Empty = whoever submitted the form. */
    assigneeUserIds: jsonb('assignee_user_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    /** Hours to fill the gap, from when the task is made. */
    dueHours: integer('due_hours').notNull().default(24),
    /** Only these questions (form field keys) count as missing. Empty = every blank question. */
    questionKeys: jsonb('question_keys')
      .$type<string[]>()
      .default([])
      .notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('missing_info_rules_target_unique').on(
      t.organizationId,
      t.scope,
      t.targetId,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Worker questions (docs/task-engine-questions-plan.md) — a small thread on a
// task, or a general inquiry (task_id null). Never scored, never makes a task "atka".
// ---------------------------------------------------------------------------

export type TaskThreadKind = 'question' | 'inquiry';
export type TaskThreadStatus = 'open' | 'answered' | 'closed';

export const taskThreads = pgTable(
  'task_threads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** No FK, like task_events: null = a general inquiry. */
    taskId: uuid('task_id'),
    kind: varchar('kind', { length: 12 })
      .$type<TaskThreadKind>()
      .notNull()
      .default('question'),
    openedById: uuid('opened_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Who may answer now. Several for an inquiry sent to all at once. */
    routedToUserIds: jsonb('routed_to_user_ids')
      .$type<string[]>()
      .default([])
      .notNull(),
    /** Next people if nobody answers in time (one list per level). */
    fallbackChain: jsonb('fallback_chain')
      .$type<string[][]>()
      .default([])
      .notNull(),
    status: varchar('status', { length: 12 })
      .$type<TaskThreadStatus>()
      .notNull()
      .default('open'),
    /** Where it was asked from. */
    channel: varchar('channel', { length: 12 })
      .$type<TaskEngineAskChannel>()
      .notNull()
      .default('app'),
    answerWithinHours: integer('answer_within_hours').notNull().default(4),
    escalationLevel: integer('escalation_level').notNull().default(0),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('task_threads_org_status_idx').on(
      t.organizationId,
      t.status,
      t.lastMessageAt,
    ),
    index('task_threads_task_idx').on(t.taskId),
    index('task_threads_opened_by_idx').on(t.openedById),
  ],
);

export const taskThreadMessages = pgTable(
  'task_thread_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    threadId: uuid('thread_id')
      .notNull()
      .references(() => taskThreads.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    body: varchar('body', { length: 1000 }).notNull().default(''),
    /** Photo or voice note, if the owner allows it. */
    attachmentUrl: varchar('attachment_url', { length: 1000 }),
    attachmentKind: varchar('attachment_kind', { length: 8 }).$type<
      'photo' | 'voice'
    >(),
    /** User ids that have read it. */
    readBy: jsonb('read_by').$type<string[]>().default([]).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('task_thread_messages_thread_idx').on(t.threadId, t.createdAt)],
);
