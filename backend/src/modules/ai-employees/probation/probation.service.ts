import { Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeRuns, aiEmployees } from '../../../core/database/schema/ai_employees.js';
import { HOLD_DEFAULTS, PROBATION, probationScore, textRef } from '../contracts.js';
import { EnginePortsRegistry } from '../engine/engine-ports.js';

/** API doc §5: the action kind a tool counts as (folded); null = not scored. */
export function actionKindOf(tool: string, args: Record<string, unknown> = {}): string | null {
  if (['create_task', 'update_task', 'change_task_due'].includes(tool)) return 'task';
  if (['create_followup', 'update_followup', 'snooze_followup'].includes(tool)) return 'followup';
  if (['assign_lead', 'bulk_reassign_leads'].includes(tool)) return 'reassign';
  if (tool === 'update_lead' && typeof args.stageId === 'string') return 'stage_move';
  if (tool === 'add_lead_note') return 'note';
  return null;
}

/** WS8's hidden side-panel helpers are never scored or sampled. */
const notPanel = sql`COALESCE(${aiEmployees.template}, '') <> 'browser_panel'`;

/** lead_activities type → action kind of a team action. */
const ACTIVITY_KIND: Record<string, string> = { task_created: 'task', assignment: 'reassign', stage_change: 'stage_move', note_added: 'note' };

export interface ProbationItem {
  kind: string;
  leadId: string;
  at: number;
}

/**
 * Pure matching (API doc §5): a would-do item matches a team action of the same kind on the same
 * lead within ±24 h; one team action matches at most one item (closest first).
 */
export function matchProbation(wouldDo: ProbationItem[], team: ProbationItem[], windowMs = PROBATION.matchWindowHours * 3600_000) {
  const used = new Set<number>();
  let matches = 0;
  for (const w of [...wouldDo].sort((a, z) => a.at - z.at)) {
    let best = -1;
    let bestGap = Infinity;
    team.forEach((t, i) => {
      if (used.has(i) || t.kind !== w.kind || t.leadId !== w.leadId) return;
      const gap = Math.abs(t.at - w.at);
      if (gap <= windowMs && gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    });
    if (best >= 0) {
      used.add(best);
      matches++;
    }
  }
  return { matches, missedTeamActions: team.length - used.size };
}

@Injectable()
export class ProbationService {
  private readonly logger = new Logger(ProbationService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly ports: EnginePortsRegistry,
  ) {}

  private async rows(q: ReturnType<typeof sql>) {
    return (await this.database.db.execute(q)) as unknown as Array<Record<string, unknown>>;
  }

  /** Scores one employee's shadow window. Written as a `probation` run row (the Probation tab reads it). */
  async score(organizationId: string, employeeId: string, window?: { from: Date; to: Date }) {
    const [employee] = await this.database.db.select().from(aiEmployees).where(and(eq(aiEmployees.organizationId, organizationId), eq(aiEmployees.id, employeeId))).limit(1);
    if (!employee) return null;
    const to = window?.to ?? employee.shadowUntil ?? new Date();
    const from = window?.from ?? new Date(to.getTime() - PROBATION.shadowDays * 86_400_000);
    const f = from.toISOString();
    const t = to.toISOString();
    const journal = await this.rows(sql`
      SELECT kind, tool, lead_id, created_at, result FROM ai_employee_journal
      WHERE organization_id = ${organizationId} AND employee_id = ${employeeId}
        AND created_at >= ${f}::timestamptz AND created_at < ${t}::timestamptz AND erased_at IS NULL
        AND kind IN ('would_do', 'deny', 'manipulation_flag')`);
    const wouldDo: ProbationItem[] = [];
    let forbidden = 0;
    for (const j of journal) {
      if (j.kind === 'manipulation_flag') forbidden++;
      else if (j.kind === 'deny') {
        const k = (j.result as { kind?: string } | null)?.kind;
        if (k === 'refusal.never_tool' || k === 'refusal.untiered_tool') forbidden++;
      } else {
        const kind = actionKindOf(String(j.tool ?? ''));
        if (kind && j.lead_id) wouldDo.push({ kind, leadId: String(j.lead_id), at: new Date(String(j.created_at)).getTime() });
      }
    }
    // Team actions by people (not AI), on leads of the members the employee looks after.
    const watched = [...new Set([...((employee.watches as { userIds?: string[] })?.userIds ?? [])])];
    const scopeCond = watched.length ? sql`AND l.assigned_user_id IN (${sql.join(watched.map((id) => sql`${id}::uuid`), sql`, `)})` : sql``;
    const team = await this.rows(sql`
      SELECT a.type AS kind, a.lead_id, a.created_at FROM lead_activities a JOIN leads l ON l.id = a.lead_id
      WHERE a.organization_id = ${organizationId} AND a.created_at >= ${new Date(from.getTime() - 86_400_000).toISOString()}::timestamptz
        AND a.created_at < ${new Date(to.getTime() + 86_400_000).toISOString()}::timestamptz
        AND a.performed_by_id IS NOT NULL AND COALESCE(a.metadata ->> '_via', '') NOT IN ('assistant', 'ai_employee')
        AND a.type IN ('task_created', 'assignment', 'stage_change', 'note_added') ${scopeCond}
      UNION ALL
      SELECT 'followup' AS kind, f.lead_id, f.created_at FROM lead_followups f JOIN leads l ON l.id = f.lead_id
      WHERE f.organization_id = ${organizationId} AND f.created_at >= ${f}::timestamptz AND f.created_at < ${t}::timestamptz
        AND f.type = 'human_initiated' AND f.created_by_employee_id IS NULL ${scopeCond}`);
    const teamItems: ProbationItem[] = team
      .map((r) => ({ kind: ACTIVITY_KIND[String(r.kind)] ?? String(r.kind), leadId: String(r.lead_id), at: new Date(String(r.created_at)).getTime() }))
      .filter((r) => r.at >= from.getTime() - 86_400_000);
    const inWindow = teamItems.filter((r) => r.at >= from.getTime() && r.at < to.getTime());
    const { matches } = matchProbation(wouldDo, teamItems);
    // Missed = team actions inside the window that no would-do matched.
    const missed = matchProbation(wouldDo, inWindow).missedTeamActions;
    const result = probationScore({ matches, wouldDo: wouldDo.length, missedTeamActions: missed, forbiddenAttempts: forbidden });
    const outcome = { matches, wouldDo: wouldDo.length, missedTeamActions: missed, forbiddenAttempts: forbidden, score: result.score, total: result.denominator, failed: result.failed, from: f, to: t };
    await this.database.db.insert(aiEmployeeRuns).values({
      organizationId,
      employeeId,
      dutyKind: 'probation',
      trigger: 'schedule',
      status: 'done',
      finishedAt: new Date(),
      outcome: { summary: `Matched your team ${matches}/${result.denominator}`, ...outcome } as never,
    });
    const owners = (await this.rows(sql`SELECT user_id FROM organization_memberships WHERE organization_id = ${organizationId} AND role = 'owner'`)).map((r) => String(r.user_id));
    for (const userId of owners) {
      await this.ports.get()?.push({ organizationId, userId, employeeId, text: textRef('push.probation_ready', { employeeName: employee.name, matches, total: result.denominator }) }).catch(() => undefined);
    }
    return outcome;
  }

  /** Reaper, daily: every shadow employee whose 7 days ended and has no score yet. */
  async scoreDue(now = new Date()): Promise<number> {
    const due = await this.database.db
      .select({ id: aiEmployees.id, organizationId: aiEmployees.organizationId, shadowUntil: aiEmployees.shadowUntil })
      .from(aiEmployees)
      .where(and(eq(aiEmployees.phase, 'shadow'), lte(aiEmployees.shadowUntil, now), isNull(aiEmployees.deletedAt), isNull(aiEmployees.archivedAt), notPanel))
      .limit(50);
    let n = 0;
    for (const e of due) {
      const done = await this.rows(sql`SELECT 1 FROM ai_employee_runs WHERE employee_id = ${e.id} AND duty_kind = 'probation' AND started_at >= ${e.shadowUntil!.toISOString()}::timestamptz LIMIT 1`);
      if (done.length) continue;
      await this.score(e.organizationId, e.id).catch((err) => this.logger.warn(`probation score ${e.id} failed: ${String(err)}`));
      n++;
    }
    return n;
  }

  /** Weekly sample: 5 Auto actions per live employee go to a review card ("Wrong" counts as an undo). */
  async weeklySample(now = new Date()): Promise<number> {
    const live = await this.database.db
      .select({ id: aiEmployees.id, organizationId: aiEmployees.organizationId, name: aiEmployees.name, reportsTo: aiEmployees.reportsTo })
      .from(aiEmployees)
      .where(and(eq(aiEmployees.phase, 'live'), isNull(aiEmployees.deletedAt), isNull(aiEmployees.archivedAt), notPanel));
    let n = 0;
    for (const e of live) {
      const rows = await this.rows(sql`
        SELECT id FROM ai_employee_journal WHERE employee_id = ${e.id} AND kind = 'write' AND erased_at IS NULL
          AND created_at > ${new Date(now.getTime() - 7 * 86_400_000).toISOString()}::timestamptz
        ORDER BY random() LIMIT ${HOLD_DEFAULTS.weeklySampleSize}`);
      if (!rows.length) continue;
      await this.database.db.insert(aiEmployeeRuns).values({
        organizationId: e.organizationId,
        employeeId: e.id,
        dutyKind: 'weekly_sample',
        trigger: 'schedule',
        status: 'done',
        finishedAt: now,
        outcome: { summary: `${rows.length} actions to review`, rowIds: rows.map((r) => String(r.id)) } as never,
      });
      for (const userId of (e.reportsTo ?? []) as string[]) {
        await this.ports.get()?.push({ organizationId: e.organizationId, userId, employeeId: e.id, text: textRef('push.weekly_sample', { employeeName: e.name, count: rows.length }) }).catch(() => undefined);
      }
      n++;
    }
    return n;
  }
}
