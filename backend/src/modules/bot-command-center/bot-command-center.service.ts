import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  aiEmployees,
  aiEmployeeRuns,
} from '../../core/database/schema/ai_employees.js';
import {
  aiEmployeeHolds,
  aiEmployeeMemory,
  aiEmployeeRunSteps,
  aiEmployeeWakeups,
} from '../../core/database/schema/ai_employees_v2.js';
import { aiUsageLogs } from '../../core/database/schema/ai.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { users } from '../../core/database/schema/users.js';
import {
  botTaskRetries,
  botThreads,
} from '../../core/database/schema/bot_command_center.js';
import {
  addDaysToKey,
  loadOrgTimezone,
  parseNaiveInZone,
  zonedDateKey,
  zonedParts,
} from '../../shared/utils/org-timezone.util.js';
import { BotFeedService } from './bot-feed.service.js';

const LIVE_RUN = ['queued', 'running', 'waiting_approval', 'waiting_device'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const clip = (v: unknown, n = 600): string => {
  const s = typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

/** The Bot Command Center's read side: roster, run detail, memory, calendar, team. */
@Injectable()
export class BotCommandCenterService {
  constructor(
    private readonly database: DatabaseService,
    private readonly feed: BotFeedService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async orgNames(ids?: string[]): Promise<Map<string, string>> {
    const rows = await this.db
      .select({
        id: organizations.id,
        slug: organizations.slug,
        name: businessProfiles.companyName,
      })
      .from(organizations)
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(
        ids?.length
          ? inArray(organizations.id, ids)
          : isNull(organizations.deletedAt),
      );
    return new Map(rows.map((r) => [r.id, r.name || r.slug]));
  }

  /** Every AI employee on the platform with what it is doing right now. */
  async overview() {
    const since = new Date(Date.now() - 86_400_000);
    const emps = await this.db
      .select()
      .from(aiEmployees)
      .where(
        and(
          isNull(aiEmployees.deletedAt),
          isNull(aiEmployees.archivedAt),
          ne(aiEmployees.template, 'browser_panel'),
        ),
      )
      .orderBy(asc(aiEmployees.organizationId), asc(aiEmployees.name));
    const ids = emps.map((e) => e.id);
    const orgs = await this.orgNames([
      ...new Set(emps.map((e) => e.organizationId)),
    ]);
    const [spend, live, last, holds, wakeups, retries, memory] = ids.length
      ? await Promise.all([
          this.db
            .select({
              id: aiEmployeeRuns.employeeId,
              cost: sql<number>`coalesce(sum(${aiEmployeeRuns.costUsd}),0)::float`,
              runs: sql<number>`count(*)::int`,
              failed: sql<number>`count(*) filter (where ${aiEmployeeRuns.status} = 'failed')::int`,
            })
            .from(aiEmployeeRuns)
            .where(
              and(
                inArray(aiEmployeeRuns.employeeId, ids),
                gte(aiEmployeeRuns.startedAt, since),
              ),
            )
            .groupBy(aiEmployeeRuns.employeeId),
          this.db
            .select({
              id: aiEmployeeRuns.id,
              employeeId: aiEmployeeRuns.employeeId,
              status: aiEmployeeRuns.status,
              dutyKind: aiEmployeeRuns.dutyKind,
              startedAt: aiEmployeeRuns.startedAt,
              heartbeatAt: aiEmployeeRuns.heartbeatAt,
            })
            .from(aiEmployeeRuns)
            .where(
              and(
                inArray(aiEmployeeRuns.employeeId, ids),
                inArray(aiEmployeeRuns.status, LIVE_RUN),
              ),
            )
            .orderBy(desc(aiEmployeeRuns.startedAt)),
          this.db
            .selectDistinctOn([aiEmployeeRuns.employeeId], {
              employeeId: aiEmployeeRuns.employeeId,
              id: aiEmployeeRuns.id,
              status: aiEmployeeRuns.status,
              dutyKind: aiEmployeeRuns.dutyKind,
              finishedAt: aiEmployeeRuns.finishedAt,
              startedAt: aiEmployeeRuns.startedAt,
              outcome: aiEmployeeRuns.outcome,
            })
            .from(aiEmployeeRuns)
            .where(inArray(aiEmployeeRuns.employeeId, ids))
            .orderBy(aiEmployeeRuns.employeeId, desc(aiEmployeeRuns.startedAt)),
          this.db
            .select({
              id: aiEmployeeHolds.employeeId,
              n: sql<number>`count(*)::int`,
            })
            .from(aiEmployeeHolds)
            .where(
              and(
                inArray(aiEmployeeHolds.employeeId, ids),
                eq(aiEmployeeHolds.status, 'pending'),
              ),
            )
            .groupBy(aiEmployeeHolds.employeeId),
          this.db
            .select({
              id: aiEmployeeWakeups.employeeId,
              n: sql<number>`count(*)::int`,
              next: sql<string | null>`min(${aiEmployeeWakeups.fireAt})`,
            })
            .from(aiEmployeeWakeups)
            .where(
              and(
                inArray(aiEmployeeWakeups.employeeId, ids),
                eq(aiEmployeeWakeups.status, 'open'),
              ),
            )
            .groupBy(aiEmployeeWakeups.employeeId),
          this.db
            .select({
              id: botTaskRetries.employeeId,
              n: sql<number>`count(*)::int`,
            })
            .from(botTaskRetries)
            .where(
              and(
                inArray(botTaskRetries.employeeId, ids),
                inArray(botTaskRetries.state, [
                  'waiting',
                  'retrying',
                  'needs_look',
                ]),
              ),
            )
            .groupBy(botTaskRetries.employeeId),
          this.db
            .select({
              id: aiEmployeeMemory.employeeId,
              n: sql<number>`count(*)::int`,
            })
            .from(aiEmployeeMemory)
            .where(
              and(
                inArray(aiEmployeeMemory.employeeId, ids),
                isNull(aiEmployeeMemory.deletedAt),
              ),
            )
            .groupBy(aiEmployeeMemory.employeeId),
        ])
      : [[], [], [], [], [], [], []];
    const by = <T extends { id: string }>(rows: T[]) =>
      new Map(rows.map((r) => [r.id, r]));
    const spendM = by(spend);
    const holdsM = by(holds);
    const wakeM = by(wakeups);
    const retryM = by(retries);
    const memM = by(memory);
    const lastM = new Map(last.map((r) => [r.employeeId, r]));
    const liveM = new Map<string, (typeof live)[number]>();
    for (const r of live)
      if (!liveM.has(r.employeeId)) liveM.set(r.employeeId, r);
    const employees = emps.map((e) => {
      const lr = lastM.get(e.id);
      return {
        id: e.id,
        organizationId: e.organizationId,
        organizationName: orgs.get(e.organizationId) ?? '',
        name: e.name,
        title: e.title,
        avatar: e.avatar,
        personality: e.job,
        preset: e.preset,
        template: e.template,
        phase: e.phase,
        status: e.status,
        stopped: !!e.stoppedAt,
        dailyBudgetUsd: e.dailyBudgetUsd,
        duties: e.duties,
        spend24hUsd: spendM.get(e.id)?.cost ?? 0,
        runs24h: spendM.get(e.id)?.runs ?? 0,
        failed24h: spendM.get(e.id)?.failed ?? 0,
        liveRun: liveM.get(e.id) ?? null,
        lastRun: lr
          ? {
              id: lr.id,
              status: lr.status,
              dutyKind: lr.dutyKind,
              at: lr.finishedAt ?? lr.startedAt,
              summary: clip(
                (lr.outcome as Record<string, unknown>)?.summary,
                160,
              ),
            }
          : null,
        pendingHolds: holdsM.get(e.id)?.n ?? 0,
        openWakeups: wakeM.get(e.id)?.n ?? 0,
        nextWakeupAt: wakeM.get(e.id)?.next ?? null,
        stuckTasks: retryM.get(e.id)?.n ?? 0,
        memoryCount: memM.get(e.id)?.n ?? 0,
      };
    });
    const totals = await this.db
      .select({
        cost: sql<number>`coalesce(sum(${aiUsageLogs.credits}),0)::float`,
        usd: sql<number>`coalesce(sum(nullif(${aiUsageLogs.costEstimate},'')::numeric),0)::float`,
        calls: sql<number>`count(*)::int`,
        tokens: sql<number>`coalesce(sum(${aiUsageLogs.totalTokens}),0)::bigint`,
      })
      .from(aiUsageLogs)
      .where(gte(aiUsageLogs.createdAt, since));
    return {
      employees,
      organizations: [...orgs.entries()].map(([id, name]) => ({ id, name })),
      totals24h: {
        credits: totals[0]?.cost ?? 0,
        usd: totals[0]?.usd ?? 0,
        calls: totals[0]?.calls ?? 0,
        tokens: Number(totals[0]?.tokens ?? 0),
      },
      feed: await this.feed.recent(80),
      at: new Date().toISOString(),
    };
  }

  /** One run, step by step: what it was asked, what it said between tools (its thinking), every call. */
  async run(runId: string) {
    const [run] = await this.db
      .select()
      .from(aiEmployeeRuns)
      .where(eq(aiEmployeeRuns.id, runId))
      .limit(1);
    if (!run) throw new NotFoundException('Run not found');
    const [steps, calls, [emp]] = await Promise.all([
      this.db
        .select()
        .from(aiEmployeeRunSteps)
        .where(eq(aiEmployeeRunSteps.runId, runId))
        .orderBy(
          asc(aiEmployeeRunSteps.stepNo),
          asc(aiEmployeeRunSteps.callIdx),
        ),
      this.db
        .select({
          id: aiUsageLogs.id,
          model: aiUsageLogs.model,
          provider: aiUsageLogs.provider,
          op: aiUsageLogs.operationType,
          tokens: aiUsageLogs.totalTokens,
          credits: aiUsageLogs.credits,
          usd: aiUsageLogs.costEstimate,
          latencyMs: aiUsageLogs.latencyMs,
          finish: aiUsageLogs.finishReason,
          at: aiUsageLogs.createdAt,
        })
        .from(aiUsageLogs)
        .where(eq(aiUsageLogs.runId, runId))
        .orderBy(asc(aiUsageLogs.createdAt)),
      this.db
        .select({
          name: aiEmployees.name,
          organizationId: aiEmployees.organizationId,
        })
        .from(aiEmployees)
        .where(eq(aiEmployees.id, run.employeeId))
        .limit(1),
    ]);
    const cp = (run.checkpoint ?? {}) as {
      messages?: Array<Record<string, any>>;
      instruction?: string | null;
    };
    const transcript = (cp.messages ?? []).slice(-80).map((m) => ({
      role: String(m.role ?? ''),
      text: clip(m.content, 2000),
      tools: Array.isArray(m.tool_calls)
        ? m.tool_calls
            .map((c: any) => c?.function?.name ?? c?.name ?? '')
            .filter(Boolean)
        : [],
      tool: m.name ?? null,
    }));
    return {
      run: {
        ...run,
        checkpoint: undefined,
        instruction: cp.instruction ?? null,
      },
      employeeName: emp?.name ?? '',
      steps: steps.map((s) => ({
        id: s.id,
        stepNo: s.stepNo,
        callIdx: s.callIdx,
        tool: s.tool,
        tier: s.tier,
        status: s.status,
        args: clip(s.args, 800),
        result: clip(s.result, 1200),
        error: s.error,
        claimedAt: s.claimedAt,
        finishedAt: s.finishedAt,
      })),
      calls,
      transcript,
    };
  }

  async memory(employeeId: string) {
    return this.db
      .select({
        id: aiEmployeeMemory.id,
        layer: aiEmployeeMemory.layer,
        subjectId: aiEmployeeMemory.subjectId,
        text: aiEmployeeMemory.text,
        provenance: aiEmployeeMemory.provenance,
        trusted: aiEmployeeMemory.trusted,
        version: aiEmployeeMemory.version,
        updatedAt: aiEmployeeMemory.updatedAt,
      })
      .from(aiEmployeeMemory)
      .where(
        and(
          eq(aiEmployeeMemory.employeeId, employeeId),
          isNull(aiEmployeeMemory.deletedAt),
        ),
      )
      .orderBy(asc(aiEmployeeMemory.layer), desc(aiEmployeeMemory.updatedAt))
      .limit(500);
  }

  async employeeRuns(employeeId: string, limit = 40) {
    return this.db
      .select({
        id: aiEmployeeRuns.id,
        status: aiEmployeeRuns.status,
        trigger: aiEmployeeRuns.trigger,
        dutyKind: aiEmployeeRuns.dutyKind,
        costUsd: aiEmployeeRuns.costUsd,
        tokensUsed: aiEmployeeRuns.tokensUsed,
        stepsUsed: aiEmployeeRuns.stepsUsed,
        resumeCount: aiEmployeeRuns.resumeCount,
        error: aiEmployeeRuns.error,
        outcome: aiEmployeeRuns.outcome,
        startedAt: aiEmployeeRuns.startedAt,
        finishedAt: aiEmployeeRuns.finishedAt,
      })
      .from(aiEmployeeRuns)
      .where(eq(aiEmployeeRuns.employeeId, employeeId))
      .orderBy(desc(aiEmployeeRuns.startedAt))
      .limit(Math.min(Math.max(limit, 1), 200));
  }

  /* ---------- calendar ---------- */

  async calendar(fromIso: string, toIso: string) {
    const from = new Date(fromIso);
    const to = new Date(toIso);
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      to <= from
    )
      throw new BadRequestException('Invalid date range');
    if (to.getTime() - from.getTime() > 62 * 86_400_000)
      throw new BadRequestException('Invalid date range');
    const emps = await this.db
      .select({
        id: aiEmployees.id,
        name: aiEmployees.name,
        organizationId: aiEmployees.organizationId,
        duties: aiEmployees.duties,
        status: aiEmployees.status,
        stoppedAt: aiEmployees.stoppedAt,
      })
      .from(aiEmployees)
      .where(
        and(
          isNull(aiEmployees.deletedAt),
          isNull(aiEmployees.archivedAt),
          ne(aiEmployees.template, 'browser_panel'),
        ),
      );
    const names = new Map(emps.map((e) => [e.id, e.name]));
    const wake = await this.db
      .select()
      .from(aiEmployeeWakeups)
      .where(
        and(
          or(
            and(
              gte(aiEmployeeWakeups.fireAt, from),
              lte(aiEmployeeWakeups.fireAt, to),
            ),
            and(
              eq(aiEmployeeWakeups.status, 'open'),
              sql`${aiEmployeeWakeups.repeatEveryMinutes} IS NOT NULL`,
            ),
          ),
        ),
      )
      .orderBy(asc(aiEmployeeWakeups.fireAt))
      .limit(2000);
    const items: Array<Record<string, unknown>> = [];
    for (const w of wake) {
      const base = {
        kind: 'wakeup',
        id: w.id,
        employeeId: w.employeeId,
        employeeName: names.get(w.employeeId) ?? '',
        organizationId: w.organizationId,
        title: w.title || clip(w.instruction, 80),
        instruction: w.instruction,
        status: w.status,
        repeatEveryMinutes: w.repeatEveryMinutes,
        repeatUntil: w.repeatUntil,
        firedRunId: w.firedRunId,
      };
      if (w.fireAt >= from && w.fireAt <= to)
        items.push({ ...base, at: w.fireAt });
      // Future repeats of an open recurring check (shown, not stored yet).
      if (
        w.status === 'open' &&
        w.repeatEveryMinutes &&
        w.repeatEveryMinutes > 0
      ) {
        const step = w.repeatEveryMinutes * 60_000;
        let t = w.fireAt.getTime() + step;
        let n = 0;
        while (
          t <= to.getTime() &&
          n < 400 &&
          (!w.repeatUntil || t <= w.repeatUntil.getTime())
        ) {
          if (t >= from.getTime())
            items.push({ ...base, at: new Date(t), projected: true });
          t += step;
          n++;
        }
      }
    }
    const tzCache = new Map<string, string>();
    for (const e of emps) {
      const duties = (e.duties ?? []).filter(
        (d) => d?.on && /^\d\d:\d\d$/.test(d.at || ''),
      );
      if (!duties.length) continue;
      let tz = tzCache.get(e.organizationId);
      if (!tz) {
        tz = await loadOrgTimezone(this.db, e.organizationId).catch(
          () => 'Asia/Kolkata',
        );
        tzCache.set(e.organizationId, tz);
      }
      let key = zonedDateKey(from, tz);
      const endKey = zonedDateKey(to, tz);
      for (
        let i = 0;
        i < 63 && key <= endKey;
        i++, key = addDaysToKey(key, 1)
      ) {
        for (const d of duties) {
          const at = parseNaiveInZone(`${key}T${d.at}`, tz);
          if (!at || at < from || at > to) continue;
          if (!d.days.includes(WEEKDAYS[zonedParts(at, tz).weekday])) continue;
          items.push({
            kind: 'duty',
            id: `${e.id}:${d.id}:${key}`,
            employeeId: e.id,
            employeeName: e.name,
            organizationId: e.organizationId,
            title: d.kind === 'task' && d.text ? clip(d.text, 80) : d.kind,
            dutyKind: d.kind,
            at,
            paused: e.status !== 'active' || !!e.stoppedAt,
          });
        }
      }
    }
    items.sort(
      (a, z) =>
        new Date(a.at as string).getTime() - new Date(z.at as string).getTime(),
    );
    return { items };
  }

  async scheduleCheck(
    actorId: string,
    body: {
      employeeId?: string;
      fireAt?: string;
      instruction?: string;
      title?: string;
      repeatEveryMinutes?: number | null;
      repeatUntil?: string | null;
    },
  ) {
    const employeeId = String(body.employeeId || '');
    const fireAt = new Date(String(body.fireAt || ''));
    const instruction = String(body.instruction || '')
      .trim()
      .slice(0, 2000);
    if (!employeeId || Number.isNaN(fireAt.getTime()) || !instruction)
      throw new BadRequestException(
        'employeeId, fireAt and instruction are required',
      );
    const repeat =
      body.repeatEveryMinutes == null
        ? null
        : Math.round(Number(body.repeatEveryMinutes));
    if (
      repeat != null &&
      (!Number.isFinite(repeat) || repeat < 10 || repeat > 43_200)
    )
      throw new BadRequestException(
        'Repeat must be between 10 minutes and 30 days',
      );
    const until = body.repeatUntil ? new Date(body.repeatUntil) : null;
    const [emp] = await this.db
      .select({ organizationId: aiEmployees.organizationId })
      .from(aiEmployees)
      .where(eq(aiEmployees.id, employeeId))
      .limit(1);
    if (!emp) throw new NotFoundException('AI employee not found');
    const [row] = await this.db
      .insert(aiEmployeeWakeups)
      .values({
        organizationId: emp.organizationId,
        employeeId,
        fireAt,
        instruction,
        title:
          String(body.title || '')
            .trim()
            .slice(0, 120) || null,
        repeatEveryMinutes: repeat,
        repeatUntil: until && !Number.isNaN(until.getTime()) ? until : null,
      })
      .returning();
    void actorId;
    return row;
  }

  async cancelCheck(actorId: string, id: string) {
    const rows = await this.db
      .update(aiEmployeeWakeups)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledBy: actorId,
      })
      .where(
        and(eq(aiEmployeeWakeups.id, id), eq(aiEmployeeWakeups.status, 'open')),
      )
      .returning({ id: aiEmployeeWakeups.id });
    if (!rows.length) throw new NotFoundException('Check not found');
    return { ok: true };
  }

  /* ---------- team: the platform owner manages super admins (developers) ---------- */

  async team() {
    return this.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
        isPlatformOwner: users.isPlatformOwner,
        status: users.status,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(
        and(
          isNull(users.deletedAt),
          or(eq(users.isSuperAdmin, true), eq(users.isPlatformOwner, true)),
        ),
      )
      .orderBy(desc(users.isPlatformOwner), asc(users.createdAt));
  }

  /** remove_super_admin = back to a normal login; suspend = cannot log in; delete = soft delete. */
  async teamAction(actorId: string, userId: string, action: string) {
    if (userId === actorId)
      throw new BadRequestException('You cannot change your own account here');
    const [u] = await this.db
      .select({ id: users.id, owner: users.isPlatformOwner })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1);
    if (!u) throw new NotFoundException('User not found');
    if (u.owner)
      throw new ForbiddenException(
        'Another platform owner cannot be changed here',
      );
    const now = new Date();
    if (action === 'remove_super_admin')
      await this.db
        .update(users)
        .set({ isSuperAdmin: false, updatedAt: now })
        .where(eq(users.id, userId));
    else if (action === 'make_super_admin')
      await this.db
        .update(users)
        .set({ isSuperAdmin: true, updatedAt: now })
        .where(eq(users.id, userId));
    else if (action === 'suspend')
      await this.db
        .update(users)
        .set({ status: 'suspended', updatedAt: now })
        .where(eq(users.id, userId));
    else if (action === 'activate')
      await this.db
        .update(users)
        .set({ status: 'active', updatedAt: now })
        .where(eq(users.id, userId));
    else if (action === 'delete')
      await this.db
        .update(users)
        .set({
          isSuperAdmin: false,
          status: 'suspended',
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, userId));
    else throw new BadRequestException('Unknown action');
    return { ok: true, team: await this.team() };
  }

  async threadCount(): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(botThreads)
      .where(eq(botThreads.status, 'open'));
    return r?.n ?? 0;
  }
}
