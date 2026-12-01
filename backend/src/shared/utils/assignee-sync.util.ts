import { and, eq, inArray, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { conversations } from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { tasks } from '../../core/database/schema/tasks.js';
import type * as schema from '../../core/database/schema/index.js';

/** Drizzle `db` or transaction — same `update()` surface. */
export type AssigneeWriteTx = Pick<PostgresJsDatabase<typeof schema>, 'update'>;

/** Open statuses that still belong to the live thread owner. */
export const OPEN_THREAD_TASK_STATUSES = [
  'todo',
  'in_progress',
  'blocked',
] as const;

/** Escalation / human-follow-up tasks that must match lead + conversation. */
export const THREAD_OWNED_TASK_TYPES = [
  'escalation_follow_up',
  'human_owned_follow_up',
] as const;

const OWNER_CREATED_SOURCE = 'owner_created';

/** Manager-created office tasks keep their own assignee. */
export function isThreadOwnedTask(task: {
  taskType?: string | null;
  source?: string | null;
}): boolean {
  const type = (task.taskType || '').trim();
  if (type !== 'escalation_follow_up' && type !== 'human_owned_follow_up') {
    return false;
  }
  return (task.source || '').trim() !== OWNER_CREATED_SOURCE;
}

/**
 * Keep lead ↔ conversation assignees aligned.
 *
 * Prefer an already-set conversation assignee (inbox source of truth for agents),
 * then lead assignee, then an explicit fallback (e.g. instance owner).
 */
export function resolveSyncedAssignee(
  conversationAssignedUserId: string | null | undefined,
  leadAssignedUserId: string | null | undefined,
  fallbackUserId: string | null | undefined = null,
): string | null {
  return (
    conversationAssignedUserId ?? leadAssignedUserId ?? fallbackUserId ?? null
  );
}

/**
 * Write the same assignee onto lead, conversation, and (optionally) open
 * thread tasks. Pass null assignee to unassign. Skip a side by omitting its id.
 * `tx` is the Drizzle client or an open transaction.
 *
 * Set `syncOpenTasks: false` when a follow-up path will close old tasks and
 * open a fresh one for the new assignee (see `onLeadReassign`) — otherwise
 * completed-task history would briefly show the new owner on closed work.
 */
export async function writeSyncedAssignees(
  tx: AssigneeWriteTx,
  params: {
    leadId?: string | null;
    conversationId?: string | null;
    assignee: string | null;
    syncOpenTasks?: boolean;
  },
): Promise<void> {
  const now = new Date();
  if (params.leadId && params.assignee) {
    // A task linked to a lead always has the lead's owner — owner / MCP tasks included — so the
    // assignee can open the chat (owner rule: task, lead and chat stay in sync).
    await tx
      .update(tasks)
      .set({ assignedToId: params.assignee, updatedAt: now })
      .where(
        and(
          eq(tasks.leadId, params.leadId),
          eq(tasks.source, OWNER_CREATED_SOURCE),
          sql`${tasks.assignedToId} IS DISTINCT FROM ${params.assignee}`,
          inArray(tasks.status, [...OPEN_THREAD_TASK_STATUSES]),
          isNull(tasks.deletedAt),
        ),
      );
  }
  if (params.leadId) {
    await tx
      .update(leads)
      .set({ assignedUserId: params.assignee, updatedAt: now })
      .where(eq(leads.id, params.leadId));
  }
  if (params.conversationId) {
    await tx
      .update(conversations)
      .set({ assignedUserId: params.assignee, updatedAt: now })
      .where(eq(conversations.id, params.conversationId));
  }

  if (params.syncOpenTasks === false) return;

  const idConds: SQL[] = [];
  if (params.leadId) idConds.push(eq(tasks.leadId, params.leadId));
  if (params.conversationId) {
    idConds.push(eq(tasks.conversationId, params.conversationId));
  }
  if (idConds.length === 0) return;

  await tx
    .update(tasks)
    .set({ assignedToId: params.assignee, updatedAt: now })
    .where(
      and(
        or(...idConds),
        inArray(tasks.status, [...OPEN_THREAD_TASK_STATUSES]),
        isNull(tasks.deletedAt),
        inArray(tasks.taskType, [...THREAD_OWNED_TASK_TYPES]),
        or(isNull(tasks.source), ne(tasks.source, OWNER_CREATED_SOURCE)),
      ),
    );
}

/** True when either side should be written to match `target`. */
export function assigneesNeedWrite(opts: {
  conversationAssignedUserId: string | null | undefined;
  leadAssignedUserId: string | null | undefined;
  target: string | null;
}): { writeLead: boolean; writeConversation: boolean } {
  if (!opts.target) {
    return { writeLead: false, writeConversation: false };
  }
  return {
    writeLead: (opts.leadAssignedUserId ?? null) !== opts.target,
    writeConversation:
      (opts.conversationAssignedUserId ?? null) !== opts.target,
  };
}

/**
 * Whether to write instance owner onto a conversation/lead assignee.
 *
 * If the WhatsApp instance has a human owner, every inbound or outbound on
 * that number belongs to them — independent of AI mode. Reassign when the
 * thread is unassigned or owned by someone else (phone/number handoff).
 */
export function shouldApplyInstanceOwner(opts: {
  fromMe: boolean;
  ownerId: string | null | undefined;
  currentAssigneeId: string | null | undefined;
}): boolean {
  if (!opts.ownerId) return false;
  return opts.currentAssigneeId !== opts.ownerId;
}

/**
 * Resolve who should own the thread after a message on an owned instance.
 *
 * Owner set → that user (handoff if someone else was on the thread).
 * No owner → keep existing conversation/lead assignee.
 */
export function resolvePassiveMessageAssignee(opts: {
  fromMe: boolean;
  ownerId: string | null | undefined;
  conversationAssignedUserId: string | null | undefined;
  leadAssignedUserId: string | null | undefined;
}): {
  assignee: string | null;
  previousAssignee: string | null;
  handoff: boolean;
} {
  const previousAssignee =
    opts.conversationAssignedUserId ?? opts.leadAssignedUserId ?? null;

  if (opts.ownerId) {
    return {
      assignee: opts.ownerId,
      previousAssignee,
      handoff: previousAssignee !== null && previousAssignee !== opts.ownerId,
    };
  }

  return {
    assignee: resolveSyncedAssignee(
      opts.conversationAssignedUserId,
      opts.leadAssignedUserId,
      null,
    ),
    previousAssignee,
    handoff: false,
  };
}
