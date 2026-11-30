import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { proformaInvoices } from '../../../../core/database/schema/documents.js';
import { leadFollowups, leads } from '../../../../core/database/schema/leads.js';
import { tasks } from '../../../../core/database/schema/tasks.js';
import { users } from '../../../../core/database/schema/users.js';
import type { OpenCommitmentsInput } from './open-commitments.util.js';

/** Open lead / office tasks — not Task Engine (FMS) steps or help slips, which are not promises to a customer. */
export const NON_LEAD_TASK_TYPES = ['fms', 'help_slip'] as const;
const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
/** The follow-up worker / team-late flow's own "reply to this customer" reminder (an ai_scheduled task). */
export const CUSTOMER_WAITING_TITLE_PREFIX = 'Customer is waiting for a reply';

/**
 * Pure: is this open task a promise our team made to the customer (worth an [OPEN COMMITMENTS]
 * line)? Not: FMS steps / help slips, the system's own handoff tasks (task_type escalation*, e.g.
 * "Follow up: X — AI paused") and the "Customer is waiting for a reply" reminder — rendered, those
 * made the bot say "a task is open" instead of answering or handing off. The SQL in
 * loadOpenCommitments applies the same rule; this is the version the spec pins and the post-filter.
 */
export function isCustomerCommitmentTask(t: { taskType?: string | null; title?: string | null }): boolean {
  const type = String(t.taskType || '');
  if ((NON_LEAD_TASK_TYPES as readonly string[]).includes(type)) return false;
  if (type.startsWith('escalation')) return false;
  if (type === 'ai_scheduled' && String(t.title || '').startsWith(CUSTOMER_WAITING_TITLE_PREFIX)) return false;
  return true;
}
/** A proforma older than this is history, not open work (a PI from September no longer blocks a rate ask). */
export const COMMITMENT_MAX_AGE_DAYS = 60;
/** An untouched draft older than this was abandoned (an unfinished prefill), not "being prepared". */
export const DRAFT_PROFORMA_MAX_AGE_DAYS = 7;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 24 * 3600_000);

/**
 * Pure: is this proforma row still worth a line? Deleted rows and rows older than
 * COMMITMENT_MAX_AGE_DAYS never are; a draft only while it is younger than DRAFT_PROFORMA_MAX_AGE_DAYS.
 * (The SQL already filters deleted_at / age; this is the rule the spec pins.)
 */
export function isLiveProforma(
  p: { status: string; updatedAt: Date | string | null; deletedAt?: Date | string | null },
  now = new Date(),
): boolean {
  if (p.deletedAt) return false;
  const at = p.updatedAt ? new Date(p.updatedAt).getTime() : 0;
  if (!at || at < daysAgo(now, COMMITMENT_MAX_AGE_DAYS).getTime()) return false;
  if (String(p.status).toLowerCase() === 'draft' && at < daysAgo(now, DRAFT_PROFORMA_MAX_AGE_DAYS).getTime()) return false;
  return true;
}

/**
 * One loader shared by the reply engine, the task brief, the assistant and the follow-up polish:
 * the lead's open tasks (3), planned follow-ups (2), latest proforma, and the commitments / objections / decision makers / competitors from ai_memory. All
 * queries are lead_id-indexed and run in one Promise.all.
 */
export async function loadOpenCommitments(
  db: any,
  orgId: string,
  leadId: string,
  opts: {
    excludeTaskId?: string;
    /** The follow-up being sent right now — not "already planned" for its own polish. */
    excludeFollowupId?: string;
    memory?: Record<string, any> | null;
    now?: Date;
  } = {},
): Promise<OpenCommitmentsInput> {
  const now = opts.now ?? new Date();
  const ageCutoff = daysAgo(now, COMMITMENT_MAX_AGE_DAYS);
  const taskWhere = [
    eq(tasks.organizationId, orgId),
    eq(tasks.leadId, leadId),
    isNull(tasks.deletedAt),
    inArray(tasks.status, [...OPEN_TASK_STATUSES]),
    sql`COALESCE(${tasks.taskType}, '') NOT IN (${sql.join(
      NON_LEAD_TASK_TYPES.map((t) => sql`${t}`),
      sql`, `,
    )})`,
    // The system's own handoff tasks ("Follow up: X — AI paused") are not promises to the customer:
    // rendered, they made the bot say a task was open instead of handing off.
    sql`COALESCE(${tasks.taskType}, '') NOT LIKE 'escalation%'`,
    // Nor is the "Customer is waiting for a reply" reminder (ai_scheduled, followups.worker /
    // team-late flow): open exactly when the bot is the one replying.
    sql`NOT (COALESCE(${tasks.taskType}, '') = 'ai_scheduled' AND ${tasks.title} LIKE ${`${CUSTOMER_WAITING_TITLE_PREFIX}%`})`,
  ];
  if (opts.excludeTaskId) taskWhere.push(ne(tasks.id, opts.excludeTaskId));
  const followupWhere = [eq(leadFollowups.leadId, leadId), inArray(leadFollowups.status, ['scheduled', 'snoozed'])];
  if (opts.excludeFollowupId) followupWhere.push(ne(leadFollowups.id, opts.excludeFollowupId));

  const [taskRows, followupRows, proformaRows, memoryRows] = await Promise.all([
    db
      .select({
        title: tasks.title,
        taskType: tasks.taskType,
        dueAt: tasks.dueAt,
        status: tasks.status,
        metadata: tasks.metadata,
        assigneeName: users.name,
      })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assignedToId))
      .where(and(...taskWhere))
      .orderBy(sql`${tasks.dueAt} ASC NULLS LAST`, desc(tasks.createdAt))
      .limit(3) as Promise<
      Array<{
        title: string;
        taskType: string | null;
        dueAt: Date | null;
        status: string;
        metadata: Record<string, unknown> | null;
        assigneeName: string | null;
      }>
    >,
    db
      .select({
        subject: leadFollowups.subject,
        dueAt: leadFollowups.dueAt,
        status: leadFollowups.status,
        type: leadFollowups.type,
      })
      .from(leadFollowups)
      .where(and(...followupWhere))
      .orderBy(asc(leadFollowups.dueAt))
      .limit(2) as Promise<Array<{ subject: string; dueAt: Date; status: string; type: string | null }>>,
    db
      .select({
        number: proformaInvoices.number,
        status: proformaInvoices.status,
        grandTotal: proformaInvoices.grandTotal,
        currency: proformaInvoices.currency,
        validUntil: proformaInvoices.validUntil,
        updatedAt: proformaInvoices.updatedAt,
        deletedAt: proformaInvoices.deletedAt,
        kind: proformaInvoices.kind,
      })
      .from(proformaInvoices)
      .where(
        and(
          eq(proformaInvoices.leadId, leadId),
          eq(proformaInvoices.kind, 'proforma'),
          isNull(proformaInvoices.deletedAt),
          gt(proformaInvoices.updatedAt, ageCutoff),
        ),
      )
      .orderBy(desc(proformaInvoices.updatedAt))
      .limit(1)
      .catch(() => []) as Promise<
      Array<{
        number: string | null;
        status: string;
        grandTotal: string;
        currency: string;
        validUntil: string | null;
        updatedAt: Date;
        deletedAt: Date | null;
      }>
    >,
    opts.memory
      ? Promise.resolve([{ aiMemory: opts.memory }])
      : (db.select({ aiMemory: leads.aiMemory }).from(leads).where(eq(leads.id, leadId)).limit(1) as Promise<
          Array<{ aiMemory: Record<string, any> | null }>
        >),
  ]);

  const memory = (memoryRows[0]?.aiMemory || {}) as Record<string, any>;
  return {
    openTasks: taskRows.filter(isCustomerCommitmentTask).map((t) => {
      const remarks = typeof t.metadata?.remarks === 'string' ? t.metadata.remarks.trim() : '';
      const remarksAt = typeof t.metadata?.remarksUpdatedAt === 'string' ? t.metadata.remarksUpdatedAt : null;
      return {
        title: t.title,
        dueAt: t.dueAt,
        status: t.status,
        remarks: remarks ? clip(remarks, 120) : null,
        remarksAt: remarks ? remarksAt : null,
        assigneeName: t.assigneeName,
      };
    }),
    followups: followupRows.map((f) => ({ subject: f.subject, dueAt: f.dueAt, status: f.status, type: f.type })),
    latestProforma: proformaRows[0] && isLiveProforma(proformaRows[0], now)
      ? {
          number: proformaRows[0].number,
          status: proformaRows[0].status,
          grandTotal: proformaRows[0].grandTotal,
          currency: proformaRows[0].currency,
          validUntil: proformaRows[0].validUntil,
          updatedAt: proformaRows[0].updatedAt,
        }
      : null,
    memory: {
      commitments: memory.commitments,
      objections: memory.objections,
      decision_makers: memory.decision_makers,
      competitors: memory.competitors,
    },
  };
}
