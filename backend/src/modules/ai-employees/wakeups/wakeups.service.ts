import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, eq, gte, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeWakeups } from '../../../core/database/schema/ai_employees_v2.js';
import { loadOrgTimezone, parseNaiveInZone } from '../../../shared/utils/org-timezone.util.js';
import { policyBlockedResult, textRef, WAKEUP_LIMITS, type PolicyActor } from '../contracts.js';
import type { EngineToolDef } from '../engine/engine-ports.js';
import { JournalService } from '../journal/journal.service.js';
import { PolicyGateService } from '../policy/policy-gate.service.js';

export type WakeupRow = typeof aiEmployeeWakeups.$inferSelect;

/**
 * Self-tools of a run (plan §4 "Duties and wake-ups"). They are answered by the engine itself — the
 * MCP layer has no entry for them, so no person, outside AI, WebMCP or hint can ever call them — and
 * still pass the policy gate and the journal like any tool.
 */
export const SELF_TOOLS = new Set(['schedule_my_wakeup', 'cancel_my_wakeup', 'list_my_wakeups']);

export function selfToolDefs(): EngineToolDef[] {
  return [
    {
      type: 'function',
      function: {
        name: 'schedule_my_wakeup',
        description: `Wake yourself up later to check on something (between ${WAKEUP_LIMITS.minAheadMinutes} minutes and ${WAKEUP_LIMITS.maxAheadDays} days ahead).`,
        parameters: {
          type: 'object',
          properties: {
            at: { type: 'string', description: 'YYYY-MM-DDTHH:mm in the business time zone' },
            instruction: { type: 'string', description: 'What to do then (one line)' },
            leadId: { type: 'string', description: 'The lead it is about, if any' },
          },
          required: ['at', 'instruction'],
        },
      },
    },
    { type: 'function', function: { name: 'cancel_my_wakeup', description: 'Cancel one of your own open wake-ups.', parameters: { type: 'object', properties: { wakeupId: { type: 'string' } }, required: ['wakeupId'] } } },
    { type: 'function', function: { name: 'list_my_wakeups', description: 'Your open wake-ups.', parameters: { type: 'object', properties: {} } } },
  ];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WakeupError = 'too_soon' | 'too_far' | 'too_many_open' | 'too_many_today' | 'bad_time' | 'not_found';

/** Limits check, pure: 20 open, 15 min – 14 days ahead, 10 new a day. */
export function wakeupProblem(input: { fireAt: Date | null; now: Date; open: number; createdToday: number }): WakeupError | null {
  if (!input.fireAt || Number.isNaN(input.fireAt.getTime())) return 'bad_time';
  const ahead = input.fireAt.getTime() - input.now.getTime();
  if (ahead < WAKEUP_LIMITS.minAheadMinutes * 60_000) return 'too_soon';
  if (ahead > WAKEUP_LIMITS.maxAheadDays * 86_400_000) return 'too_far';
  if (input.open >= WAKEUP_LIMITS.maxOpen) return 'too_many_open';
  if (input.createdToday >= WAKEUP_LIMITS.newPerDay) return 'too_many_today';
  return null;
}

@Injectable()
export class WakeupsService {
  private readonly logger = new Logger(WakeupsService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly gate?: PolicyGateService,
    @Optional() private readonly journal?: JournalService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(organizationId: string, employeeId: string, status: string | null = 'open'): Promise<WakeupRow[]> {
    return this.db
      .select()
      .from(aiEmployeeWakeups)
      .where(and(eq(aiEmployeeWakeups.organizationId, organizationId), eq(aiEmployeeWakeups.employeeId, employeeId), ...(status ? [eq(aiEmployeeWakeups.status, status)] : [])))
      .orderBy(asc(aiEmployeeWakeups.fireAt))
      .limit(100);
  }

  async schedule(input: { organizationId: string; employeeId: string; fireAt: Date | null; instruction: string; leadId?: string | null; runId?: string | null; now?: Date }): Promise<{ ok: true; wakeup: WakeupRow } | { ok: false; error: WakeupError }> {
    const now = input.now ?? new Date();
    const counts = (await this.db.execute(sql`
      SELECT count(*) FILTER (WHERE status = 'open')::int AS open,
             count(*) FILTER (WHERE created_at > ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz)::int AS today
      FROM ai_employee_wakeups WHERE organization_id = ${input.organizationId} AND employee_id = ${input.employeeId}`)) as unknown as Array<{ open: number; today: number }>;
    const problem = wakeupProblem({ fireAt: input.fireAt, now, open: Number(counts[0]?.open) || 0, createdToday: Number(counts[0]?.today) || 0 });
    if (problem) return { ok: false, error: problem };
    const [wakeup] = await this.db
      .insert(aiEmployeeWakeups)
      .values({
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        fireAt: input.fireAt!,
        instruction: input.instruction.slice(0, 500),
        leadId: input.leadId && UUID.test(input.leadId) ? input.leadId : null,
        createdByRunId: input.runId ?? null,
      })
      .returning();
    return { ok: true, wakeup };
  }

  /** A person (or the employee for its own) cancels an open wake-up. */
  async cancel(organizationId: string, wakeupId: string, by: string | null, employeeId?: string): Promise<boolean> {
    if (!UUID.test(wakeupId || '')) return false;
    const rows = await this.db
      .update(aiEmployeeWakeups)
      .set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: by })
      .where(and(eq(aiEmployeeWakeups.organizationId, organizationId), eq(aiEmployeeWakeups.id, wakeupId), eq(aiEmployeeWakeups.status, 'open'), ...(employeeId ? [eq(aiEmployeeWakeups.employeeId, employeeId)] : [])))
      .returning({ id: aiEmployeeWakeups.id });
    return rows.length > 0;
  }

  /** Stop all / Pause: every open wake-up of the org (or one employee). */
  async cancelAll(organizationId: string, employeeId: string | undefined, by: string | null): Promise<number> {
    const rows = await this.db
      .update(aiEmployeeWakeups)
      .set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: by })
      .where(and(eq(aiEmployeeWakeups.organizationId, organizationId), eq(aiEmployeeWakeups.status, 'open'), ...(employeeId ? [eq(aiEmployeeWakeups.employeeId, employeeId)] : [])))
      .returning({ id: aiEmployeeWakeups.id });
    return rows.length;
  }

  /** Due wake-ups, claimed once (open → fired), for the reaper to turn into runs. */
  async claimDue(now = new Date()): Promise<WakeupRow[]> {
    return this.db
      .update(aiEmployeeWakeups)
      .set({ status: 'fired', firedAt: now })
      .where(
        and(
          eq(aiEmployeeWakeups.status, 'open'),
          lte(aiEmployeeWakeups.fireAt, now),
          // A wake-up more than a day late is skipped, not fired (an outage does not replay old work).
          gte(aiEmployeeWakeups.fireAt, new Date(now.getTime() - 86_400_000)),
          isNull(aiEmployeeWakeups.cancelledAt),
        ),
      )
      .returning();
  }

  async skipStale(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(aiEmployeeWakeups)
      .set({ status: 'skipped' })
      .where(and(eq(aiEmployeeWakeups.status, 'open'), lte(aiEmployeeWakeups.fireAt, new Date(now.getTime() - 86_400_000))))
      .returning({ id: aiEmployeeWakeups.id });
    return rows.length;
  }

  /** The engine's answer to a self-tool call: gate → act → journal. */
  async selfTool(
    tool: string,
    args: Record<string, unknown>,
    ctx: { organizationId: string; employeeId: string; runId: string; stepNo: number; callIdx?: number; sponsorUserId: string; tainted: boolean },
  ): Promise<Record<string, unknown>> {
    const actor: PolicyActor = {
      organizationId: ctx.organizationId,
      userId: ctx.sponsorUserId,
      role: 'agent',
      scopes: [],
      kind: 'ai_employee',
      employee: { id: ctx.employeeId, runId: ctx.runId, stepNo: ctx.stepNo, callIdx: ctx.callIdx ?? 0, depth: 0, profile: ctx.tainted ? 'customer_woken' : 'trusted' },
    };
    const decision = (await this.gate?.check(actor, tool, args).catch(() => null)) ?? { outcome: 'deny' as const, reason: textRef('refusal.untiered_tool', { tool }) };
    if (decision.outcome !== 'allow') return { isError: true, ...policyBlockedResult(decision, tool) };
    const write = (after: unknown) =>
      this.journal
        ?.write({ organizationId: ctx.organizationId, employeeId: ctx.employeeId, kind: 'write', actorKind: 'ai_employee', actorUserId: ctx.sponsorUserId, runId: ctx.runId, stepNo: ctx.stepNo, tool, tier: 1, after })
        .catch((err) => this.logger.warn(`journal write failed: ${String(err)}`));
    if (tool === 'list_my_wakeups') {
      const rows = await this.list(ctx.organizationId, ctx.employeeId);
      return { wakeups: rows.map((w) => ({ wakeupId: w.id, at: w.fireAt.toISOString(), instruction: w.instruction, leadId: w.leadId })) };
    }
    if (tool === 'cancel_my_wakeup') {
      const ok = await this.cancel(ctx.organizationId, String(args.wakeupId ?? ''), null, ctx.employeeId);
      if (ok) await write({ cancelled: String(args.wakeupId) });
      return ok ? { ok: true } : { error: 'No open wake-up of yours with that id.' };
    }
    const tz = await loadOrgTimezone(this.database.db, ctx.organizationId);
    const raw = typeof args.at === 'string' ? args.at.trim() : '';
    const fireAt = parseNaiveInZone(raw, tz) ?? (raw ? new Date(raw) : null);
    const res = await this.schedule({ organizationId: ctx.organizationId, employeeId: ctx.employeeId, fireAt, instruction: String(args.instruction ?? ''), leadId: typeof args.leadId === 'string' ? args.leadId : null, runId: ctx.runId });
    if (!res.ok) return { error: `Not scheduled: ${res.error.replace(/_/g, ' ')}.` };
    await write({ wakeupId: res.wakeup.id, at: res.wakeup.fireAt.toISOString() });
    return { ok: true, wakeupId: res.wakeup.id, at: res.wakeup.fireAt.toISOString() };
  }
}
