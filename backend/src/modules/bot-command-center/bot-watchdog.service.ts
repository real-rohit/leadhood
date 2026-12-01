import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  notInArray,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  aiEmployees,
  aiEmployeeRuns,
} from '../../core/database/schema/ai_employees.js';
import { aiEmployeeRunSteps } from '../../core/database/schema/ai_employees_v2.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  botTaskRetries,
  type BotRetryAttempt,
} from '../../core/database/schema/bot_command_center.js';
import {
  RUN_FINISHED_EVENT,
  RunEngineService,
  type RunFinishedEvent,
} from '../ai-employees/engine/run-engine.service.js';
import { BotThreadsService } from './bot-threads.service.js';
import {
  RETRY_BACKOFF_MIN,
  WATCHDOG_SETTINGS_KEY,
  classifyStop,
  nextRetryAt,
  type WatchdogSettings,
} from './bot-command-center.util.js';

const TICK_MS = 60_000;
/** A run with no checkpoint (the reaper cannot resume it) and no heartbeat this long is stuck. */
const STUCK_MINUTES = 20;
const SCAN_HOURS = 48;
const RETRIES_PER_TICK = 10;

/**
 * The stuck-task watchdog. Every minute (one server at a time): finds AI employee runs that
 * stopped on a usage limit, AI credits, a crash / power cut, a provider error, or got stuck with no
 * checkpoint (the reaper resumes checkpointed runs itself), and starts them again later with growing
 * gaps (5 m → 15 m → 1 h → 4 h → 8 h → 12 h), writing every try down.
 *
 * Safety: only runs after the watchdog was switched on; never a run that already did a write
 * (a retry could send twice) or one a customer woke; a paused employee waits.
 */
@Injectable()
export class BotWatchdogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BotWatchdogService.name);
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly engine: RunEngineService,
    private readonly threads: BotThreadsService,
    @Optional() private readonly redis?: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.tickOnce(), TICK_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async settings(): Promise<WatchdogSettings> {
    const [row] = await this.db
      .select()
      .from(platformSettings)
      .where(eq(platformSettings.key, WATCHDOG_SETTINGS_KEY))
      .limit(1);
    const v = (row?.value ?? null) as Partial<WatchdogSettings> | null;
    if (v && typeof v.since === 'string')
      return { enabled: v.enabled !== false, since: v.since };
    const fresh = { enabled: true, since: new Date().toISOString() };
    await this.db
      .insert(platformSettings)
      .values({ key: WATCHDOG_SETTINGS_KEY, value: fresh })
      .onConflictDoNothing();
    return fresh;
  }

  async setEnabled(actorId: string, enabled: boolean) {
    const cur = await this.settings();
    const value = { ...cur, enabled };
    await this.db
      .insert(platformSettings)
      .values({ key: WATCHDOG_SETTINGS_KEY, value, updatedBy: actorId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedBy: actorId, updatedAt: new Date() },
      });
    return value;
  }

  private async tickOnce() {
    const minute = Math.floor(Date.now() / TICK_MS);
    if (
      this.redis &&
      !(await this.redis
        .setIfNotExists(`botwatchdog:tick:${minute}`, String(process.pid), 120)
        .catch(() => false))
    )
      return;
    await this.tick().catch((err) =>
      this.logger.warn(`watchdog tick failed: ${String(err)}`),
    );
  }

  async tick(
    now = new Date(),
  ): Promise<{ expired: number; found: number; retried: number }> {
    const expired = await this.threads.expireAgents(now).catch(() => 0);
    const s = await this.settings();
    if (!s.enabled) return { expired, found: 0, retried: 0 };
    const found = await this.scan(now, new Date(s.since));
    const retried = await this.retryDue(now);
    return { expired, found, retried };
  }

  /** New stopped or stuck runs → a retry row each. */
  async scan(now: Date, since: Date): Promise<number> {
    const floor = new Date(
      Math.max(since.getTime(), now.getTime() - SCAN_HOURS * 3600_000),
    );
    // Stuck with no checkpoint: the reaper never sees these, so close them first.
    const stuckBefore = new Date(now.getTime() - STUCK_MINUTES * 60_000);
    await this.db
      .update(aiEmployeeRuns)
      .set({
        status: 'failed',
        finishedAt: now,
        error: 'stuck: no heartbeat (watchdog)',
      })
      .where(
        and(
          inArray(aiEmployeeRuns.status, ['running', 'queued']),
          isNull(aiEmployeeRuns.checkpoint),
          gt(aiEmployeeRuns.startedAt, floor),
          sql`COALESCE(${aiEmployeeRuns.heartbeatAt}, ${aiEmployeeRuns.startedAt}) < ${stuckBefore.toISOString()}::timestamptz`,
        ),
      );
    const known = this.db
      .select({ id: botTaskRetries.runId })
      .from(botTaskRetries);
    const retryRuns = this.db
      .select({ id: botTaskRetries.lastRunId })
      .from(botTaskRetries)
      .where(sql`${botTaskRetries.lastRunId} IS NOT NULL`);
    const runs = await this.db
      .select({
        id: aiEmployeeRuns.id,
        organizationId: aiEmployeeRuns.organizationId,
        employeeId: aiEmployeeRuns.employeeId,
        status: aiEmployeeRuns.status,
        error: aiEmployeeRuns.error,
        outcome: aiEmployeeRuns.outcome,
        trigger: aiEmployeeRuns.trigger,
        profile: aiEmployeeRuns.profile,
        dutyKind: aiEmployeeRuns.dutyKind,
      })
      .from(aiEmployeeRuns)
      .where(
        and(
          inArray(aiEmployeeRuns.status, ['failed', 'budget']),
          gt(aiEmployeeRuns.finishedAt, floor),
          notInArray(aiEmployeeRuns.id, known),
          notInArray(aiEmployeeRuns.id, retryRuns),
          notInArray(aiEmployeeRuns.trigger, ['chat']),
          eq(aiEmployeeRuns.profile, 'trusted'),
        ),
      )
      .orderBy(desc(aiEmployeeRuns.finishedAt))
      .limit(100);
    let n = 0;
    for (const r of runs) {
      const reason = classifyStop(r);
      const writes = await this.doneWrites(r.id);
      const auto = reason !== 'other' && writes === 0;
      const note =
        writes > 0
          ? `already did ${writes} write(s); retry by hand after a look`
          : reason === 'other'
            ? 'unknown cause; retry by hand after a look'
            : 'found by the watchdog';
      const rows = await this.db
        .insert(botTaskRetries)
        .values({
          organizationId: r.organizationId,
          employeeId: r.employeeId,
          runId: r.id,
          reason,
          detail: (
            r.error ||
            (typeof (r.outcome as Record<string, unknown>)?.stopped === 'string'
              ? String((r.outcome as Record<string, unknown>).stopped)
              : '') ||
            r.status
          ).slice(0, 500),
          state: auto ? 'waiting' : 'needs_look',
          nextAt: auto ? nextRetryAt(0, now) : null,
          history: [{ at: now.toISOString(), ok: false, note, runId: r.id }],
        })
        .onConflictDoNothing()
        .returning({ id: botTaskRetries.id });
      n += rows.length;
    }
    return n;
  }

  private async doneWrites(runId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(aiEmployeeRunSteps)
      .where(
        and(
          eq(aiEmployeeRunSteps.runId, runId),
          eq(aiEmployeeRunSteps.status, 'done'),
          gt(aiEmployeeRunSteps.tier, 0),
        ),
      );
    return r?.n ?? 0;
  }

  async retryDue(now = new Date()): Promise<number> {
    const due = await this.db
      .select()
      .from(botTaskRetries)
      .where(
        and(
          eq(botTaskRetries.state, 'waiting'),
          lte(botTaskRetries.nextAt, now),
        ),
      )
      .orderBy(botTaskRetries.nextAt)
      .limit(RETRIES_PER_TICK);
    let n = 0;
    for (const t of due) if (await this.startRetry(t, now)) n++;
    return n;
  }

  private async log(
    id: string,
    entry: BotRetryAttempt,
    set: Partial<typeof botTaskRetries.$inferInsert>,
  ) {
    await this.db
      .update(botTaskRetries)
      .set({
        ...set,
        updatedAt: new Date(),
        history: sql`(${botTaskRetries.history} || ${JSON.stringify([entry])}::jsonb)`,
      })
      .where(eq(botTaskRetries.id, id));
  }

  private async startRetry(
    t: typeof botTaskRetries.$inferSelect,
    now: Date,
  ): Promise<boolean> {
    const [run] = await this.db
      .select()
      .from(aiEmployeeRuns)
      .where(eq(aiEmployeeRuns.id, t.runId))
      .limit(1);
    const [emp] = await this.db
      .select({
        status: aiEmployees.status,
        stoppedAt: aiEmployees.stoppedAt,
        archivedAt: aiEmployees.archivedAt,
        deletedAt: aiEmployees.deletedAt,
      })
      .from(aiEmployees)
      .where(eq(aiEmployees.id, t.employeeId))
      .limit(1);
    if (!run || !emp || emp.deletedAt || emp.archivedAt) {
      await this.log(
        t.id,
        {
          at: now.toISOString(),
          ok: false,
          note: 'the AI employee or the run is gone',
        },
        { state: 'gave_up', nextAt: null },
      );
      return false;
    }
    if (emp.status !== 'active' || emp.stoppedAt) {
      await this.log(
        t.id,
        {
          at: now.toISOString(),
          ok: false,
          note: 'AI employee is paused; waiting',
        },
        { nextAt: new Date(now.getTime() + 3600_000) },
      );
      return false;
    }
    const cp = (run.checkpoint ?? {}) as {
      instruction?: string | null;
      leadId?: string | null;
    };
    try {
      const { runId } = await this.engine.enqueue({
        organizationId: run.organizationId,
        employeeId: run.employeeId,
        trigger:
          run.trigger === 'wakeup' || run.trigger === 'event'
            ? 'manual'
            : (run.trigger as 'schedule' | 'manual'),
        dutyKind: run.dutyKind,
        dutyId: run.dutyId ?? undefined,
        triggeredBy: run.triggeredBy ?? undefined,
        parentRunId: run.id,
        profile: 'trusted',
        depth: run.depth,
        instruction: cp.instruction ?? undefined,
        leadId: cp.leadId ?? undefined,
      });
      await this.log(
        t.id,
        {
          at: now.toISOString(),
          ok: true,
          note: `retry ${t.attempts + 1} started`,
          runId,
        },
        {
          state: 'retrying',
          attempts: t.attempts + 1,
          lastRunId: runId,
          nextAt: null,
        },
      );
      if (run.dutyKind === 'command_center')
        await this.threads
          .moveRun(t.lastRunId ?? t.runId, runId)
          .catch(() => undefined);
      return true;
    } catch (err) {
      const next = nextRetryAt(t.attempts + 1, now);
      await this.log(
        t.id,
        {
          at: now.toISOString(),
          ok: false,
          note: `could not start: ${String((err as Error)?.message || err).slice(0, 200)}`,
        },
        next
          ? { attempts: t.attempts + 1, nextAt: next }
          : { attempts: t.attempts + 1, state: 'gave_up', nextAt: null },
      );
      return false;
    }
  }

  /** A retry run ended: recovered, or wait for the next try, or give up. */
  @OnEvent(RUN_FINISHED_EVENT)
  async onRunFinished(e: RunFinishedEvent) {
    try {
      const [t] = await this.db
        .select()
        .from(botTaskRetries)
        .where(
          and(
            eq(botTaskRetries.lastRunId, e.runId),
            eq(botTaskRetries.state, 'retrying'),
          ),
        )
        .limit(1);
      if (!t) return;
      const now = new Date();
      if (e.status === 'done') {
        await this.log(
          t.id,
          {
            at: now.toISOString(),
            ok: true,
            note: 'recovered',
            runId: e.runId,
          },
          { state: 'recovered' },
        );
        return;
      }
      const reason = classifyStop({
        status: e.status,
        error: e.error,
        outcome: e.outcome,
      });
      const writes = await this.doneWrites(e.runId);
      const next =
        writes === 0 && reason !== 'other'
          ? nextRetryAt(t.attempts, now)
          : null;
      await this.log(
        t.id,
        {
          at: now.toISOString(),
          ok: false,
          note: `retry ${t.attempts} ended: ${e.status}${e.error ? ` (${e.error.slice(0, 160)})` : ''}`,
          runId: e.runId,
        },
        next
          ? { state: 'waiting', reason, nextAt: next }
          : {
              state:
                writes > 0 || reason === 'other' ? 'needs_look' : 'gave_up',
              reason,
              nextAt: null,
            },
      );
    } catch (err) {
      this.logger.warn(
        `watchdog result for run ${e.runId} not saved: ${String(err)}`,
      );
    }
  }

  /* ---------- the page ---------- */

  async list() {
    const rows = await this.db
      .select()
      .from(botTaskRetries)
      .orderBy(desc(botTaskRetries.updatedAt))
      .limit(300);
    const ids = [...new Set(rows.map((r) => r.employeeId))];
    const names = ids.length
      ? new Map(
          (
            await this.db
              .select({ id: aiEmployees.id, name: aiEmployees.name })
              .from(aiEmployees)
              .where(inArray(aiEmployees.id, ids))
          ).map((r) => [r.id, r.name]),
        )
      : new Map<string, string>();
    return {
      settings: await this.settings(),
      backoffMinutes: RETRY_BACKOFF_MIN,
      items: rows.map((r) => ({
        ...r,
        employeeName: names.get(r.employeeId) ?? '',
      })),
    };
  }

  async retryNow(id: string) {
    const [t] = await this.db
      .select()
      .from(botTaskRetries)
      .where(eq(botTaskRetries.id, id))
      .limit(1);
    if (!t) throw new NotFoundException('Task not found');
    const now = new Date();
    await this.log(
      t.id,
      { at: now.toISOString(), ok: true, note: 'retry now (by the owner)' },
      { state: 'waiting', nextAt: now },
    );
    await this.startRetry({ ...t, state: 'waiting' }, now);
    return { ok: true };
  }

  async giveUp(id: string) {
    const rows = await this.db
      .select({ id: botTaskRetries.id })
      .from(botTaskRetries)
      .where(eq(botTaskRetries.id, id))
      .limit(1);
    if (!rows.length) throw new NotFoundException('Task not found');
    await this.log(
      id,
      {
        at: new Date().toISOString(),
        ok: false,
        note: 'given up (by the owner)',
      },
      { state: 'gave_up', nextAt: null },
    );
    return { ok: true };
  }
}
