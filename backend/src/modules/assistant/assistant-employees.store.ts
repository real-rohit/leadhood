import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  aiEmployeeMessages,
  aiEmployeeRuns,
  aiEmployees,
  type AiEmployeeRunOutcome,
} from '../../core/database/schema/ai_employees.js';

export type EmployeeRow = typeof aiEmployees.$inferSelect;
export type EmployeeMessageRow = typeof aiEmployeeMessages.$inferSelect;
export type EmployeeRunRow = typeof aiEmployeeRuns.$inferSelect;
export type EmployeeMessageKind = 'chat' | 'check_in' | 'audit' | 'report' | 'task';

export type NewEmployeeMessage = {
  organizationId: string;
  employeeId: string;
  userId: string;
  role: 'user' | 'assistant';
  kind?: EmployeeMessageKind;
  text: string;
  blocks?: unknown[];
  llm?: unknown[] | null;
  runId?: string | null;
};

export type LeadLine = { id: string; name: string; dueAt: string | null };

const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : typeof v === 'string' || typeof v === 'number' ? new Date(v) : null;
  if (!d) return null;
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** All AI-employee table reads / writes (kept apart so the services test against an in-memory fake). */
@Injectable()
export class AssistantEmployeesStore {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /* ---------- employees ---------- */

  list(orgId: string): Promise<EmployeeRow[]> {
    return this.db
      .select()
      .from(aiEmployees)
      .where(and(eq(aiEmployees.organizationId, orgId), isNull(aiEmployees.deletedAt)))
      .orderBy(aiEmployees.createdAt);
  }

  async get(orgId: string, id: string): Promise<EmployeeRow | null> {
    const [row] = await this.db
      .select()
      .from(aiEmployees)
      .where(and(eq(aiEmployees.organizationId, orgId), eq(aiEmployees.id, id), isNull(aiEmployees.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  /** Every active employee of every org (the scheduler's list). */
  allActive(): Promise<EmployeeRow[]> {
    return this.db
      .select()
      .from(aiEmployees)
      .where(and(eq(aiEmployees.status, 'active'), isNull(aiEmployees.deletedAt)));
  }

  async insert(values: typeof aiEmployees.$inferInsert): Promise<EmployeeRow> {
    const [row] = await this.db.insert(aiEmployees).values(values).returning();
    return row;
  }

  async update(orgId: string, id: string, patch: Partial<typeof aiEmployees.$inferInsert>): Promise<EmployeeRow | null> {
    const [row] = await this.db
      .update(aiEmployees)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(aiEmployees.organizationId, orgId), eq(aiEmployees.id, id), isNull(aiEmployees.deletedAt)))
      .returning();
    return row ?? null;
  }

  async softDelete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .update(aiEmployees)
      .set({ deletedAt: new Date(), status: 'paused', updatedAt: new Date() })
      .where(and(eq(aiEmployees.organizationId, orgId), eq(aiEmployees.id, id), isNull(aiEmployees.deletedAt)))
      .returning({ id: aiEmployees.id });
    return rows.length > 0;
  }

  /* ---------- threads ---------- */

  async addMessage(m: NewEmployeeMessage): Promise<EmployeeMessageRow> {
    const [row] = await this.db
      .insert(aiEmployeeMessages)
      .values({
        organizationId: m.organizationId,
        employeeId: m.employeeId,
        userId: m.userId,
        role: m.role,
        kind: m.kind ?? 'chat',
        text: m.text.slice(0, 8000),
        blocks: m.blocks ?? [],
        llm: m.llm ?? null,
        runId: m.runId ?? null,
        // The person's own messages are never "unread".
        readAt: m.role === 'user' ? new Date() : null,
      })
      .returning();
    return row;
  }

  /** Newest first, at most `limit`. */
  thread(orgId: string, employeeId: string, userId: string, before: Date | null, limit: number): Promise<EmployeeMessageRow[]> {
    return this.db
      .select()
      .from(aiEmployeeMessages)
      .where(
        and(
          eq(aiEmployeeMessages.organizationId, orgId),
          eq(aiEmployeeMessages.employeeId, employeeId),
          eq(aiEmployeeMessages.userId, userId),
          ...(before ? [lt(aiEmployeeMessages.createdAt, before)] : []),
        ),
      )
      .orderBy(desc(aiEmployeeMessages.createdAt))
      .limit(limit);
  }

  async markRead(orgId: string, employeeId: string, userId: string): Promise<void> {
    await this.db
      .update(aiEmployeeMessages)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(aiEmployeeMessages.organizationId, orgId),
          eq(aiEmployeeMessages.employeeId, employeeId),
          eq(aiEmployeeMessages.userId, userId),
          isNull(aiEmployeeMessages.readAt),
        ),
      );
  }

  /** Per employee: unread count + the last message, for one person's AI team strip. */
  async threadHeads(orgId: string, userId: string): Promise<Map<string, { unread: number; lastText: string; lastAt: string | null; lastKind: string | null }>> {
    const rows = (await this.db.execute(sql`
      SELECT m.employee_id,
             count(*) FILTER (WHERE m.role = 'assistant' AND m.read_at IS NULL)::int AS unread,
             (array_agg(left(m.text, 160) ORDER BY m.created_at DESC))[1] AS last_text,
             (array_agg(m.kind ORDER BY m.created_at DESC))[1] AS last_kind,
             max(m.created_at) AS last_at
      FROM ai_employee_messages m
      WHERE m.organization_id = ${orgId} AND m.user_id = ${userId}
      GROUP BY m.employee_id
    `)) as unknown as Array<Record<string, unknown>>;
    return new Map(
      rows.map((r) => [
        String(r.employee_id),
        { unread: Number(r.unread || 0), lastText: typeof r.last_text === 'string' ? r.last_text : '', lastAt: iso(r.last_at), lastKind: (r.last_kind as string) ?? null },
      ]),
    );
  }

  /** Thread rows of one employee since a time (report material). */
  messagesSince(orgId: string, employeeId: string, since: Date, limit = 200): Promise<EmployeeMessageRow[]> {
    return this.db
      .select()
      .from(aiEmployeeMessages)
      .where(and(eq(aiEmployeeMessages.organizationId, orgId), eq(aiEmployeeMessages.employeeId, employeeId), gte(aiEmployeeMessages.createdAt, since)))
      .orderBy(aiEmployeeMessages.createdAt)
      .limit(limit);
  }

  /** Marks a stored card (Approve / Decline tapped) in every thread it was shown in. */
  async markBlocks(orgId: string, employeeId: string, match: Record<string, unknown>, patch: Record<string, unknown>): Promise<number> {
    const rows = await this.db
      .select({ id: aiEmployeeMessages.id, blocks: aiEmployeeMessages.blocks })
      .from(aiEmployeeMessages)
      .where(
        and(
          eq(aiEmployeeMessages.organizationId, orgId),
          eq(aiEmployeeMessages.employeeId, employeeId),
          sql`${aiEmployeeMessages.blocks} @> ${JSON.stringify([match])}::jsonb`,
        ),
      );
    for (const row of rows) {
      const blocks = (row.blocks as Array<Record<string, unknown>>).map((b) => (Object.entries(match).every(([k, v]) => b[k] === v) ? { ...b, ...patch } : b));
      await this.db.update(aiEmployeeMessages).set({ blocks }).where(eq(aiEmployeeMessages.id, row.id));
    }
    return rows.length;
  }

  /* ---------- runs ---------- */

  async startRun(values: { organizationId: string; employeeId: string; dutyId: string | null; dutyKind: string; trigger: 'schedule' | 'manual'; triggeredBy?: string | null }): Promise<EmployeeRunRow> {
    const [row] = await this.db.insert(aiEmployeeRuns).values(values).returning();
    return row;
  }

  async finishRun(id: string, patch: { status: string; costUsd: number; outcome: AiEmployeeRunOutcome; error?: string | null }): Promise<EmployeeRunRow | null> {
    const [row] = await this.db
      .update(aiEmployeeRuns)
      .set({ ...patch, finishedAt: new Date() })
      .where(eq(aiEmployeeRuns.id, id))
      .returning();
    return row ?? null;
  }

  async getRun(orgId: string, id: string): Promise<EmployeeRunRow | null> {
    const [row] = await this.db.select().from(aiEmployeeRuns).where(and(eq(aiEmployeeRuns.organizationId, orgId), eq(aiEmployeeRuns.id, id))).limit(1);
    return row ?? null;
  }

  /** Adds keys to a run's outcome (the engine merges its own outcome over it at the end). */
  async mergeRunOutcome(id: string, patch: Record<string, unknown>): Promise<void> {
    await this.db
      .update(aiEmployeeRuns)
      .set({ outcome: sql`COALESCE(${aiEmployeeRuns.outcome}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb` })
      .where(eq(aiEmployeeRuns.id, id));
  }

  /** Did a run (or a skipped-duty row) of this duty start in [from, to)? The truth behind "once per day". */
  async dutyRunBetween(orgId: string, employeeId: string, dutyId: string, from: Date, to: Date): Promise<boolean> {
    const [row] = await this.db
      .select({ id: aiEmployeeRuns.id })
      .from(aiEmployeeRuns)
      .where(
        and(
          eq(aiEmployeeRuns.organizationId, orgId),
          eq(aiEmployeeRuns.employeeId, employeeId),
          eq(aiEmployeeRuns.dutyId, dutyId),
          gte(aiEmployeeRuns.startedAt, from),
          lt(aiEmployeeRuns.startedAt, to),
        ),
      )
      .limit(1);
    return !!row;
  }

  runs(orgId: string, employeeId: string, opts: { kind?: string; since?: Date | null; limit?: number } = {}): Promise<EmployeeRunRow[]> {
    return this.db
      .select()
      .from(aiEmployeeRuns)
      .where(
        and(
          eq(aiEmployeeRuns.organizationId, orgId),
          eq(aiEmployeeRuns.employeeId, employeeId),
          ...(opts.kind ? [eq(aiEmployeeRuns.dutyKind, opts.kind)] : []),
          ...(opts.since ? [gte(aiEmployeeRuns.startedAt, opts.since)] : []),
        ),
      )
      .orderBy(desc(aiEmployeeRuns.startedAt))
      .limit(Math.max(1, Math.min(100, opts.limit ?? 20)));
  }

  /** Per employee: spend since a time and the last finished report (the settings list). */
  async runStats(orgId: string, employeeIds: string[], since: Date): Promise<Map<string, { spendUsd: number; lastReportAt: string | null; lastReport: string | null; lastRunAt: string | null }>> {
    const out = new Map<string, { spendUsd: number; lastReportAt: string | null; lastReport: string | null; lastRunAt: string | null }>();
    if (!employeeIds.length) return out;
    const rows = await this.db
      .select({
        employeeId: aiEmployeeRuns.employeeId,
        spend: sql<number>`COALESCE(sum(${aiEmployeeRuns.costUsd}) FILTER (WHERE ${aiEmployeeRuns.startedAt} >= ${since.toISOString()}::timestamptz), 0)::float`,
        lastRunAt: sql<Date | null>`max(${aiEmployeeRuns.startedAt})`,
      })
      .from(aiEmployeeRuns)
      .where(and(eq(aiEmployeeRuns.organizationId, orgId), inArray(aiEmployeeRuns.employeeId, employeeIds)))
      .groupBy(aiEmployeeRuns.employeeId);
    for (const r of rows) out.set(r.employeeId, { spendUsd: Number(r.spend || 0), lastRunAt: iso(r.lastRunAt), lastReportAt: null, lastReport: null });
    for (const id of employeeIds) {
      const [last] = await this.db
        .select({ outcome: aiEmployeeRuns.outcome, finishedAt: aiEmployeeRuns.finishedAt })
        .from(aiEmployeeRuns)
        .where(and(eq(aiEmployeeRuns.organizationId, orgId), eq(aiEmployeeRuns.employeeId, id), eq(aiEmployeeRuns.dutyKind, 'report'), eq(aiEmployeeRuns.status, 'done')))
        .orderBy(desc(aiEmployeeRuns.startedAt))
        .limit(1);
      if (!last) continue;
      const cur = out.get(id) ?? { spendUsd: 0, lastRunAt: null, lastReportAt: null, lastReport: null };
      out.set(id, { ...cur, lastReportAt: iso(last.finishedAt), lastReport: (last.outcome?.text || last.outcome?.summary || '').slice(0, 400) || null });
    }
    return out;
  }

  /* ---------- watched members' data (plain reads, no model) ---------- */

  /** Leads of one member whose follow-up date has passed (oldest first). */
  async missedFollowups(orgId: string, userId: string, limit = 10): Promise<LeadLine[]> {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name, l.nfd_due_at FROM leads l
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND l.nfd_due_at IS NOT NULL AND l.nfd_due_at < now()
        AND (s.kind IS NULL OR s.kind NOT IN ('won', 'lost'))
      ORDER BY l.nfd_due_at ASC LIMIT ${limit}
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({ id: String(r.id), name: typeof r.name === 'string' ? r.name : '', dueAt: iso(r.nfd_due_at) }));
  }

  /** Open leads of one member touched in the last 14 days with no next follow-up. */
  async noFollowupLeads(orgId: string, userId: string, limit = 10): Promise<LeadLine[]> {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name FROM leads l
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND l.nfd_due_at IS NULL AND l.updated_at > now() - interval '14 days'
        AND (s.kind IS NULL OR s.kind NOT IN ('won', 'lost'))
      ORDER BY l.updated_at DESC LIMIT ${limit}
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({ id: String(r.id), name: typeof r.name === 'string' ? r.name : '', dueAt: null }));
  }
}
