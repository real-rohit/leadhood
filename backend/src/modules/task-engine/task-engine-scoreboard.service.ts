import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { tasks, type WorkKind } from '../../core/database/schema/tasks.js';
import { taskInScope, type GroupScope } from './utils/group-scope.util.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  processInstances,
  taskEvents,
  workCommitments,
  workWeekScores,
  type CommitmentChange,
  type ScoredWorkKind,
  type TaskEngineSettings,
} from '../../core/database/schema/task_engine.js';
import { resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  zonedKeyStart,
} from '../../shared/utils/org-timezone.util.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import { SCORED_WORK_KINDS } from './task-engine-settings.service.js';
import {
  scoreColour,
  weekScore,
  weekStart,
  type KindScore,
  type ScoreRow,
} from './utils/score.util.js';
import { TeError } from './i18n/translate.js';

const OPEN = ['todo', 'in_progress', 'blocked'] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const OWNER_ROLES = ['owner', 'admin', 'super_admin'];

interface Totals {
  plan: number;
  done: number;
  doneInPlan: number;
  late: number;
}

/** Negative whole percent, as on the screens ("−10%"); null with nothing to count. */
function negPct(part: number, whole: number): number | null {
  if (!whole) return null;
  const p = Math.round((part / whole) * 100);
  return p === 0 ? 0 : -p;
}

/**
 * Scoreboard (docs/task-engine-phase2-plan.md S6): a week's score per person and
 * per kind of work, frozen on Monday (a closed week never changes), the team view
 * for the owner / PC, and the weekly commitment signed at the Monday meeting.
 * The maths is score.util (tested on the design's own numbers).
 */
@Injectable()
export class TaskEngineScoreboardService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly settingsService: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Weeks
  // -------------------------------------------------------------------------

  private async weeks(orgId: string, now: Date) {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const current = weekStart(now, timeZone, settings.score.weekStartsOn).key;
    return { settings, timeZone, current, last: addDaysToKey(current, -7) };
  }

  private bounds(weekKey: string, timeZone: string) {
    const from = zonedKeyStart(weekKey, timeZone);
    const next = zonedKeyStart(addDaysToKey(weekKey, 7), timeZone);
    return { from, until: new Date(next.getTime() - 1) };
  }

  /**
   * Live per-person, per-kind score for a week (or the part of it up to `until`).
   * A task counts for whoever holds it; an unclaimed "sabko dikhe" task for every
   * candidate (Phase 1 open question 1).
   */
  private async compute(
    orgId: string,
    settings: TaskEngineSettings,
    from: Date,
    until: Date,
    scope: GroupScope | null = null,
  ): Promise<Map<string, ReturnType<typeof weekScore>>> {
    const rows = await this.db
      .select({
        // A decision task is FMS work in the DB, scored as its own kind.
        workKind: sql<string | null>`CASE
          WHEN ${tasks.workKind} = 'fms' AND ${tasks.metadata}->'decision' IS NOT NULL
          THEN 'decision' ELSE ${tasks.workKind} END`,
        status: tasks.status,
        dueAt: tasks.dueAt,
        completedAt: tasks.completedAt,
        completedReason: tasks.completedReason,
        assignedToId: tasks.assignedToId,
        candidateUserIds: tasks.candidateUserIds,
        notRequired: sql<
          string | null
        >`${tasks.metadata}->'notRequired'->>'status'`,
        graceMinutes: sql<
          number | null
        >`(${tasks.metadata}->>'graceMinutes')::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          isNull(tasks.deletedAt),
          inArray(
            tasks.workKind,
            SCORED_WORK_KINDS.filter((k) => k !== 'decision') as WorkKind[],
          ),
          scope ? taskInScope(scope) : undefined,
          or(
            and(
              gte(tasks.dueAt, from),
              sql`${tasks.dueAt} <= ${until.toISOString()}::timestamptz`,
            ),
            and(lt(tasks.dueAt, from), gte(tasks.completedAt, from)),
          ),
        ),
      );
    const byPerson = new Map<string, ScoreRow[]>();
    for (const r of rows) {
      const people = r.assignedToId
        ? [r.assignedToId]
        : (r.candidateUserIds ?? []);
      for (const p of people) byPerson.set(p, [...(byPerson.get(p) ?? []), r]);
    }
    const out = new Map<string, ReturnType<typeof weekScore>>();
    for (const [p, list] of byPerson)
      out.set(p, weekScore(list, settings.score, from, until));
    return out;
  }

  /** Freeze a closed week (Monday). Re-running overwrites the same week. */
  async snapshot(orgId: string, weekKey: string, now = new Date()) {
    const settings = await this.settingsService.get(orgId);
    const timeZone = await loadOrgTimezone(this.db, orgId);
    const { from, until } = this.bounds(weekKey, timeZone);
    const scores = await this.compute(orgId, settings, from, until);
    let rows = 0;
    for (const [userId, s] of scores) {
      for (const [kind, k] of Object.entries(s.byKind) as [
        ScoredWorkKind,
        KindScore,
      ][]) {
        await this.db
          .insert(workWeekScores)
          .values({
            organizationId: orgId,
            userId,
            weekStart: weekKey,
            workKind: kind,
            planned: k.plan,
            done: k.done,
            doneInPlan: k.doneInPlan,
            late: k.late,
            computedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              workWeekScores.organizationId,
              workWeekScores.userId,
              workWeekScores.weekStart,
              workWeekScores.workKind,
            ],
            set: {
              planned: k.plan,
              done: k.done,
              doneInPlan: k.doneInPlan,
              late: k.late,
              computedAt: now,
            },
          });
        rows++;
      }
    }
    return { week: weekKey, people: scores.size, rows };
  }

  /** Scheduler: once per week, after it starts, freeze the week that just closed. */
  async maybeSnapshot(orgId: string, now: Date) {
    const { last } = await this.weeks(orgId, now);
    const claimed = await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`te-week:${orgId}`}))`,
      );
      const [done] = await tx
        .select({ id: taskEvents.id })
        .from(taskEvents)
        .where(
          and(
            eq(taskEvents.organizationId, orgId),
            eq(taskEvents.event, 'reminded'),
            isNull(taskEvents.taskId),
            sql`${taskEvents.data}->>'kind' = 'week_snapshot'`,
            sql`${taskEvents.data}->>'date' = ${last}`,
          ),
        )
        .limit(1);
      if (done) return false;
      await tx.insert(taskEvents).values({
        organizationId: orgId,
        event: 'reminded',
        data: { kind: 'week_snapshot', date: last },
        createdAt: now,
      });
      return true;
    });
    return claimed ? this.snapshot(orgId, last, now) : null;
  }

  /** Frozen rows for a closed week, or live numbers if it hasn't been frozen yet. */
  private async weekTotals(
    orgId: string,
    settings: TaskEngineSettings,
    weekKey: string,
    timeZone: string,
    upTo?: Date,
    scope: GroupScope | null = null,
  ): Promise<
    Map<
      string,
      { total: Totals; byKind: Partial<Record<ScoredWorkKind, Totals>> }
    >
  > {
    const out = new Map<
      string,
      { total: Totals; byKind: Partial<Record<ScoredWorkKind, Totals>> }
    >();
    // A frozen week has no groups in it: a group filter always counts live.
    const frozen =
      upTo || scope
        ? []
        : await this.db
            .select()
            .from(workWeekScores)
            .where(
              and(
                eq(workWeekScores.organizationId, orgId),
                eq(workWeekScores.weekStart, weekKey),
              ),
            );
    const add = (userId: string, kind: ScoredWorkKind, k: Totals) => {
      if (!settings.score.kinds[kind]) return;
      const e = out.get(userId) ?? {
        total: { plan: 0, done: 0, doneInPlan: 0, late: 0 },
        byKind: {},
      };
      e.byKind[kind] = k;
      e.total.plan += k.plan;
      e.total.done += k.done;
      e.total.doneInPlan += k.doneInPlan;
      e.total.late += k.late;
      out.set(userId, e);
    };
    if (frozen.length) {
      for (const r of frozen)
        add(r.userId, r.workKind as ScoredWorkKind, {
          plan: r.planned,
          done: r.done,
          doneInPlan: r.doneInPlan,
          late: r.late,
        });
      return out;
    }
    const { from, until } = this.bounds(weekKey, timeZone);
    const live = await this.compute(
      orgId,
      settings,
      from,
      upTo && upTo < until ? upTo : until,
      scope,
    );
    for (const [userId, s] of live)
      for (const [kind, k] of Object.entries(s.byKind) as [
        ScoredWorkKind,
        KindScore,
      ][])
        add(userId, kind, k);
    return out;
  }

  private view(t: Totals | undefined, settings: TaskEngineSettings) {
    const total = t ?? { plan: 0, done: 0, doneInPlan: 0, late: 0 };
    const notDonePct = negPct(total.plan - total.doneInPlan, total.plan);
    const latePct = negPct(total.late, total.done);
    return {
      ...total,
      notDonePct,
      latePct,
      colour: scoreColour(notDonePct, settings.score.thresholds),
      lateColour: scoreColour(latePct, settings.score.thresholds),
    };
  }

  // -------------------------------------------------------------------------
  // Mera scoreboard (screen 4)
  // -------------------------------------------------------------------------

  async me(orgId: string, userId: string, weekKey?: string, now = new Date()) {
    const { settings, timeZone, current, last } = await this.weeks(orgId, now);
    const week = weekKey && ISO_DATE.test(weekKey) ? weekKey : last;
    const totals = await this.weekTotals(orgId, settings, week, timeZone);
    const mine = totals.get(userId);
    const trend: {
      week: string;
      notDonePct: number | null;
      colour: string | null;
    }[] = [];
    for (let i = 3; i >= 0; i--) {
      const w = addDaysToKey(week, -7 * i);
      const t =
        i === 0
          ? mine
          : (await this.weekTotals(orgId, settings, w, timeZone)).get(userId);
      const v = this.view(t?.total, settings);
      trend.push({ week: w, notDonePct: v.notDonePct, colour: v.colour });
    }
    const [promised] = await this.db
      .select()
      .from(workCommitments)
      .where(
        and(
          eq(workCommitments.organizationId, orgId),
          eq(workCommitments.userId, userId),
          eq(workCommitments.weekStart, week),
        ),
      )
      .limit(1);
    const [thisWeek] = await this.db
      .select()
      .from(workCommitments)
      .where(
        and(
          eq(workCommitments.organizationId, orgId),
          eq(workCommitments.userId, userId),
          eq(workCommitments.weekStart, current),
        ),
      )
      .limit(1);
    const result = this.view(mine?.total, settings);
    return {
      week: { start: week, end: addDaysToKey(week, 6) },
      ...result,
      byKind: SCORED_WORK_KINDS.filter((k) => settings.score.kinds[k]).map(
        (k) => ({
          kind: k,
          plan: mine?.byKind[k]?.plan ?? 0,
          done: mine?.byKind[k]?.doneInPlan ?? 0,
          late: mine?.byKind[k]?.late ?? 0,
        }),
      ),
      trend,
      thresholds: settings.score.thresholds,
      // What they promised for the week shown, and whether they kept it.
      promised: promised
        ? {
            notDonePct: promised.notDonePct,
            latePct: promised.latePct,
            keptNotDone:
              promised.notDonePct == null || result.notDonePct == null
                ? null
                : result.notDonePct >= promised.notDonePct,
            keptLate:
              promised.latePct == null || result.latePct == null
                ? null
                : result.latePct >= promised.latePct,
          }
        : null,
      // This week's promise (signed at the Monday meeting).
      commitment: {
        week: current,
        signed: thisWeek
          ? {
              notDonePct: thisWeek.notDonePct,
              latePct: thisWeek.latePct,
              signedAt: thisWeek.signedAt,
            }
          : null,
        locked: Boolean(thisWeek) && settings.commitment.lockOnSign,
        changes: thisWeek?.changes ?? [],
      },
    };
  }

  // -------------------------------------------------------------------------
  // Ek nazar — team (screen 6)
  // -------------------------------------------------------------------------

  async team(
    orgId: string,
    userId: string,
    role: string,
    weekKey?: string,
    now = new Date(),
    groupScope: GroupScope | null = null,
  ) {
    const { settings, timeZone, current, last } = await this.weeks(orgId, now);
    const pc = settings.roles.pcUserIds.includes(userId);
    if (role === 'agent' && !pc)
      throw new TeError('score.teamNotAllowed', {}, 'forbidden');
    const scope = pc
      ? {
          unrestricted: true,
          assignedUserIds: [] as string[],
          includeUnassigned: true,
        }
      : await resolveTeamDataScope(this.db, orgId, { userId, role });
    const week = weekKey && ISO_DATE.test(weekKey) ? weekKey : last;
    const totals = await this.weekTotals(
      orgId,
      settings,
      week,
      timeZone,
      undefined,
      groupScope,
    );
    const members = await this.db
      .select({
        id: users.id,
        name: users.name,
        role: organizationMemberships.role,
        profile: users.profile,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, orgId));
    const visible = members.filter(
      (m) => scope.unrestricted || scope.assignedUserIds.includes(m.id),
    );
    const promises = await this.db
      .select()
      .from(workCommitments)
      .where(
        and(
          eq(workCommitments.organizationId, orgId),
          eq(workCommitments.weekStart, current),
        ),
      );
    const rows = visible
      .filter(
        (m) =>
          totals.has(m.id) ||
          // In a group view, only people with work in it.
          (!groupScope && promises.some((p) => p.userId === m.id)),
      )
      .map((m) => {
        const v = this.view(totals.get(m.id)?.total, settings);
        const p = promises.find((x) => x.userId === m.id);
        const dept = (m.profile as Record<string, unknown> | null)?.department;
        return {
          userId: m.id,
          name: m.name ?? 'Team',
          department: typeof dept === 'string' ? dept : null,
          ...v,
          commitment: p
            ? { notDonePct: p.notDonePct, latePct: p.latePct }
            : null,
        };
      })
      // Worst first: % nahi hua, then % late.
      .sort(
        (a, b) =>
          (a.notDonePct ?? 1) - (b.notDonePct ?? 1) ||
          (a.latePct ?? 1) - (b.latePct ?? 1),
      );
    const team = rows.reduce(
      (t, r) => ({
        plan: t.plan + r.plan,
        done: t.done + r.done,
        doneInPlan: t.doneInPlan + r.doneInPlan,
        late: t.late + r.late,
      }),
      { plan: 0, done: 0, doneInPlan: 0, late: 0 },
    );
    const { from, until } = this.bounds(week, timeZone);
    const [{ finished }] = await this.db
      .select({ finished: sql<number>`count(*)::int` })
      .from(processInstances)
      .where(
        and(
          eq(processInstances.organizationId, orgId),
          eq(processInstances.status, 'done'),
          gte(processInstances.endedAt, from),
          sql`${processInstances.endedAt} <= ${until.toISOString()}::timestamptz`,
        ),
      );
    const [{ slips }] = await this.db
      .select({ slips: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, orgId),
          eq(tasks.workKind, 'help_slip'),
          inArray(tasks.status, [...OPEN]),
          isNull(tasks.deletedAt),
          or(
            eq(tasks.assignedToId, userId),
            sql`${tasks.candidateUserIds} @> ${JSON.stringify([userId])}::jsonb`,
          ),
        ),
      );
    return {
      week: { start: week, end: addDaysToKey(week, 6) },
      commitmentWeek: current,
      team: this.view(team, settings),
      chainItemsFinished: finished,
      helpSlipsForMe: slips,
      thresholds: settings.score.thresholds,
      rows,
    };
  }

  // -------------------------------------------------------------------------
  // Weekly commitment
  // -------------------------------------------------------------------------

  /**
   * Sign this week's promise (negative %; 5 means −5%). Once signed it is locked
   * (Rules setup): only the editors — the list, else owner / admin / PC — change it,
   * with a reason, and every change is kept in the log.
   */
  async sign(
    orgId: string,
    actorId: string,
    role: string,
    body: {
      userId?: string;
      notDonePct?: number | null;
      latePct?: number | null;
      reason?: string;
    },
    now = new Date(),
  ) {
    const { settings, current } = await this.weeks(orgId, now);
    const target = body.userId || actorId;
    const clean = (v: unknown) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || Math.abs(n) > 100)
        throw new TeError('score.badPercent');
      return n === 0 ? 0 : -Math.abs(n);
    };
    const next = {
      notDonePct: clean(body.notDonePct),
      latePct: clean(body.latePct),
    };
    if (next.notDonePct == null && next.latePct == null)
      throw new TeError('score.commitmentEmpty');
    const editors = settings.commitment.editorUserIds.length
      ? settings.commitment.editorUserIds
      : settings.roles.pcUserIds;
    const isEditor = OWNER_ROLES.includes(role) || editors.includes(actorId);
    if (target !== actorId && !isEditor)
      throw new TeError('score.otherNotAllowed', {}, 'forbidden');
    const [member] = await this.db
      .select({ id: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, target),
        ),
      )
      .limit(1);
    if (!member) throw new TeError('team.notMember');
    const [existing] = await this.db
      .select()
      .from(workCommitments)
      .where(
        and(
          eq(workCommitments.organizationId, orgId),
          eq(workCommitments.userId, target),
          eq(workCommitments.weekStart, current),
        ),
      )
      .limit(1);
    if (!existing) {
      const [row] = await this.db
        .insert(workCommitments)
        .values({
          organizationId: orgId,
          userId: target,
          weekStart: current,
          ...next,
          signedAt: now,
          signedBy: actorId,
        })
        .returning();
      return { ok: true, commitment: row };
    }
    if (settings.commitment.lockOnSign && !isEditor)
      throw new TeError('score.locked', {}, 'forbidden');
    const reason = String(body.reason ?? '')
      .trim()
      .slice(0, 300);
    if (settings.commitment.reasonRequired && !reason)
      throw new TeError('score.reasonRequired');
    const change: CommitmentChange = {
      at: now.toISOString(),
      by: actorId,
      from: { notDonePct: existing.notDonePct, latePct: existing.latePct },
      to: next,
      reason: reason || null,
    };
    const [row] = await this.db
      .update(workCommitments)
      .set({ ...next, changes: [...existing.changes, change], updatedAt: now })
      .where(eq(workCommitments.id, existing.id))
      .returning();
    return { ok: true, commitment: row };
  }
}
