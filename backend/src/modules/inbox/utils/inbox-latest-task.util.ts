import { sql } from 'drizzle-orm';

/** Task statuses that still need someone to act. */
export const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;

export interface InboxLatestTask {
  id: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  dueAt: string | null;
}

type Executor = { execute: (query: ReturnType<typeof sql>) => Promise<any> };

const iso = (v: unknown): string | null =>
  v == null ? null : new Date(v as string).toISOString();

/**
 * One query for the whole inbox page: per chat, the lead's open task if it has
 * one (newest first), else its newest closed task. Walks tasks_lead_idx per
 * lead, so the page cost stays a handful of index reads per row.
 */
export async function loadLatestLeadTasks(
  db: Executor,
  orgId: string,
  pairs: { conversationId: string; leadId: string | null | undefined }[],
): Promise<Record<string, InboxLatestTask>> {
  const rows = pairs.filter((p) => p.conversationId && p.leadId);
  const out: Record<string, InboxLatestTask> = {};
  if (rows.length === 0) return out;
  const convIds = sql.join(
    rows.map((p) => sql`${p.conversationId}`),
    sql`, `,
  );
  const leadIds = sql.join(
    rows.map((p) => sql`${p.leadId}`),
    sql`, `,
  );
  const openList = sql.join(
    OPEN_TASK_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  );
  const result = await db.execute(sql`
    SELECT x.conv_id, t.id, t.status, t.created_at, t.completed_at, t.due_at
    FROM unnest(ARRAY[${convIds}]::uuid[], ARRAY[${leadIds}]::uuid[]) AS x(conv_id, lead_id)
    CROSS JOIN LATERAL (
      SELECT id, status::text AS status, created_at, completed_at, due_at
      FROM tasks
      WHERE lead_id = x.lead_id
        AND organization_id = ${orgId}
        AND deleted_at IS NULL
      ORDER BY (status::text IN (${openList})) DESC, created_at DESC
      LIMIT 1
    ) t
  `);
  for (const row of ((result as any)?.rows || result || []) as any[]) {
    if (!row.conv_id || !row.id) continue;
    out[String(row.conv_id)] = {
      id: String(row.id),
      status: String(row.status),
      createdAt: iso(row.created_at)!,
      completedAt: iso(row.completed_at),
      dueAt: iso(row.due_at),
    };
  }
  return out;
}

/** Follow-up statuses still waiting to happen. */
export const UPCOMING_FOLLOWUP_STATUSES = ['scheduled', 'snoozed'] as const;

export interface InboxNextFollowup {
  id: string;
  status: string;
  dueAt: string;
  subject: string | null;
}

/**
 * One query for the whole inbox page: per chat, the lead's earliest
 * scheduled / snoozed follow-up (walks followups_lead_idx per lead).
 */
export async function loadNextLeadFollowups(
  db: Executor,
  orgId: string,
  pairs: { conversationId: string; leadId: string | null | undefined }[],
): Promise<Record<string, InboxNextFollowup>> {
  const rows = pairs.filter((p) => p.conversationId && p.leadId);
  const out: Record<string, InboxNextFollowup> = {};
  if (rows.length === 0) return out;
  const convIds = sql.join(
    rows.map((p) => sql`${p.conversationId}`),
    sql`, `,
  );
  const leadIds = sql.join(
    rows.map((p) => sql`${p.leadId}`),
    sql`, `,
  );
  const upcoming = sql.join(
    UPCOMING_FOLLOWUP_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  );
  const result = await db.execute(sql`
    SELECT x.conv_id, f.id, f.status, f.due_at, f.subject
    FROM unnest(ARRAY[${convIds}]::uuid[], ARRAY[${leadIds}]::uuid[]) AS x(conv_id, lead_id)
    CROSS JOIN LATERAL (
      SELECT id, status::text AS status, due_at, subject
      FROM lead_followups
      WHERE lead_id = x.lead_id
        AND organization_id = ${orgId}
        AND status::text IN (${upcoming})
      ORDER BY due_at ASC
      LIMIT 1
    ) f
  `);
  for (const row of ((result as any)?.rows || result || []) as any[]) {
    if (!row.conv_id || !row.id) continue;
    out[String(row.conv_id)] = {
      id: String(row.id),
      status: String(row.status),
      dueAt: iso(row.due_at)!,
      subject: row.subject ? String(row.subject) : null,
    };
  }
  return out;
}

/** Inbox "Follow-up due" filter values. */
export const FOLLOWUP_DUE_VALUES = ['today', 'overdue', 'due', 'later', 'none'] as const;
export type FollowupDue = (typeof FOLLOWUP_DUE_VALUES)[number];

export function parseFollowupDue(raw: unknown): FollowupDue | null {
  const v = String(raw ?? '').trim().toLowerCase();
  return (FOLLOWUP_DUE_VALUES as readonly string[]).includes(v) ? (v as FollowupDue) : null;
}

/**
 * Chats whose lead's next follow-up (the same earliest scheduled / snoozed one
 * the card shows) falls in a bucket of the org day: today, overdue (before
 * today), due (overdue or today), later (after today), none (nothing upcoming).
 */
export function followupDueCondition(
  orgId: string,
  leadIdSql: ReturnType<typeof sql>,
  due: FollowupDue,
  dayStart: Date,
  nextDayStart: Date,
): ReturnType<typeof sql> {
  const upcoming = sql.join(
    UPCOMING_FOLLOWUP_STATUSES.map((s) => sql`${s}`),
    sql`, `,
  );
  const nextDue = sql`(
    SELECT min(lf.due_at) FROM lead_followups lf
    WHERE lf.lead_id = ${leadIdSql}
      AND lf.organization_id = ${orgId}
      AND lf.status::text IN (${upcoming})
  )`;
  const start = dayStart.toISOString();
  const end = nextDayStart.toISOString();
  switch (due) {
    case 'today':
      return sql`(${nextDue} >= ${start}::timestamptz AND ${nextDue} < ${end}::timestamptz)`;
    case 'overdue':
      return sql`${nextDue} < ${start}::timestamptz`;
    case 'due':
      return sql`${nextDue} < ${end}::timestamptz`;
    case 'later':
      return sql`${nextDue} >= ${end}::timestamptz`;
    case 'none':
      return sql`${nextDue} IS NULL`;
  }
}
