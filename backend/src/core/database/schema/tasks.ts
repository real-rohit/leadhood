import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  index,
  pgEnum,
  jsonb,
  smallint,
  date,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';

export const taskStatusEnum = pgEnum('task_status', [
  'todo',
  'in_progress',
  'done',
  'blocked',
  'skipped',
  /** Task Engine Hold: parked by the owner / PC with a reason; not open work. */
  'on_hold',
]);

export const taskPriorityEnum = pgEnum('task_priority', [
  'low',
  'medium',
  'high',
  'urgent',
]);

export type WorkKind =
  'fms' | 'help_slip' | 'checklist' | 'delegation' | 'material' | 'lead';

export type TaskProofType = 'none' | 'photo' | 'number';

export interface TaskProof {
  files?: { storageKey: string; mimeType?: string; fileName?: string }[];
  number?: number;
  via: 'app' | 'whatsapp' | 'mcp';
  at: string;
  by?: string;
}

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    description: varchar('description', { length: 2000 }),
    status: taskStatusEnum('status').notNull().default('todo'),
    priority: taskPriorityEnum('priority').notNull().default('medium'),
    assignedToId: uuid('assigned_to_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    taskType: varchar('task_type', { length: 64 }),
    source: varchar('source', { length: 64 }),
    escalationCategory: varchar('escalation_category', { length: 64 }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    completedReason: varchar('completed_reason', { length: 64 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    dueAt: timestamp('due_at', { withTimezone: true }),
    /** Recurrence definition on the series root (or first occurrence). */
    recurrenceRule: jsonb('recurrence_rule').$type<Record<string, unknown>>(),
    /** Points at the series root task when this row is a later occurrence. */
    recurrenceParentId: uuid('recurrence_parent_id'),
    occurrenceIndex: varchar('occurrence_index', { length: 16 }),
    /** Task Engine (FMS) link — null on lead / office tasks. */
    processInstanceId: uuid('process_instance_id'),
    processStepId: uuid('process_step_id'),
    /** The Ops Form slip that closed this task. */
    formSubmissionId: uuid('form_submission_id'),
    /** Highest escalation ladder rung already alerted (0 = none). */
    escalationLevel: smallint('escalation_level').notNull().default(0),
    /** "Sabko dikhe" steps: everyone here sees the task until one submits. */
    candidateUserIds: jsonb('candidate_user_ids').$type<string[]>(),
    /**
     * What kind of work this is (Task Engine Phase 2 §3.1) — derived in the DB from
     * task_type / source / lead_id, so every insert path gets it for free.
     */
    workKind: varchar('work_kind', { length: 16 })
      .$type<WorkKind | null>()
      .generatedAlwaysAs(
        sql`CASE
          WHEN task_type IN ('fms', 'help_slip', 'checklist', 'material', 'delegation') THEN task_type
          WHEN task_type = 'human_owned_follow_up' AND source = 'owner_created'
            AND lower(COALESCE(metadata->>'category', '')) <> 'mcp' THEN 'delegation'
          WHEN lead_id IS NOT NULL THEN 'lead'
          ELSE NULL
        END`,
      ),
    /** none | photo | number — what Done needs. Null = none. */
    proofType: varchar('proof_type', {
      length: 16,
    }).$type<TaskProofType | null>(),
    proof: jsonb('proof').$type<TaskProof | null>(),
    /** Done = fill this Ops Form (any task kind can carry one); null = no form. */
    formId: uuid('form_id'),
    /** Answers the form opens with; values from the task's context stay locked. */
    formPrefill: jsonb('form_prefill').$type<Record<string, unknown> | null>(),
    /** Checklist Master occurrence (Phase 2 S2): its template and the day it is for. */
    /** First due date, kept the first time it is changed (null = never changed). */
    originalDueAt: timestamp('original_due_at', { withTimezone: true }),
    /** How many times the due date was moved — drives the delegation colour. */
    dueChangeCount: smallint('due_change_count').notNull().default(0),
    checklistId: uuid('checklist_id'),
    plannedFor: date('planned_for'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('tasks_organization_id_idx').on(table.organizationId),
    index('tasks_assigned_to_idx').on(table.assignedToId),
    index('tasks_lead_idx').on(table.leadId),
    index('tasks_status_idx').on(table.status),
    index('tasks_task_type_idx').on(table.taskType),
    index('tasks_conversation_idx').on(table.conversationId),
    index('tasks_recurrence_parent_idx').on(table.recurrenceParentId),
    index('tasks_process_instance_idx').on(table.processInstanceId),
    index('tasks_candidate_users_idx').using('gin', table.candidateUserIds),
    uniqueIndex('tasks_checklist_planned_unique')
      .on(table.checklistId, table.plannedFor)
      .where(sql`checklist_id IS NOT NULL AND deleted_at IS NULL`),
    index('tasks_org_work_kind_due_idx').on(
      table.organizationId,
      table.workKind,
      table.dueAt,
    ),
    index('tasks_org_assigned_reason_completed_idx').on(
      table.organizationId,
      table.assignedToId,
      table.completedReason,
      table.completedAt,
    ),
  ],
);
