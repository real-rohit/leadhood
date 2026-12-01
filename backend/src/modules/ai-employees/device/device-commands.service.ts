import { Injectable, Logger, OnModuleDestroy, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type Redis from 'ioredis';
import { DatabaseService } from '../../../core/database/database.service.js';
import { browserCommands, type BrowserCommand } from '../../../core/database/schema/browser_hands.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  lateResultAnswer,
  mayRelease,
  redactArgs,
  resultHashOf,
  trimRecipeResult,
  trimResult,
} from './device-commands.util.js';
import { scheduleResultOf } from './device-schedule.util.js';
import {
  DEVICE_RESULT_CHANNEL,
  LEASE_GRACE_MS,
  PULL_LEASE_LIMIT,
  RECIPE_RESULT_MAX_BYTES,
  SCHEDULE_LEASE_MS,
  WAIT_POLL_MS,
  scheduleIdemKey,
  cmdTimeoutFor,
  type CommandKind,
} from './device.constants.js';
import type { ScheduleDeviceResult } from '../../vendors/capture-schedule-device.port.js';

export interface EnqueueInput {
  organizationId: string;
  userId: string;
  deviceId: string;
  sessionId?: string | null;
  runId?: string | null;
  stepNo?: number | null;
  callIdx?: number | null;
  idemKey: string;
  kind: CommandKind;
  tool?: string | null;
  args?: Record<string, unknown>;
  target?: { tabId?: number; origin?: string };
  holdId?: string | null;
  expectedFp?: string | null;
  expectedSnap?: string | null;
  timeoutMs?: number;
  /** An absolute expiry instead of the tool's timeout (scheduled reads: the capture run's 6 h). */
  expiresAt?: Date;
}

/** What the extension posts to /api/device/commands/:idemKey/result. */
export interface PostedResult {
  ok: boolean;
  data?: unknown;
  error?: string | null;
  message?: string | null;
  origin?: string | null;
  tabId?: number | null;
  fp?: string | null;
  durationMs?: number | null;
  screenshotId?: string | null;
}

/** The envelope a pull returns (WS8 plan §6). */
export interface CommandEnvelope {
  idemKey: string;
  kind: CommandKind;
  sessionId: string | null;
  tool: string | null;
  args: Record<string, unknown>;
  target: { tabId?: number; origin?: string };
  holdId?: string;
  expectedFp?: string;
  expectedSnap?: string;
  issuedAt: string;
  expiresAt: string;
}

/** Refusals posted before anything was done in the page: a new hold may run the step again. */
const REARM_ERRORS = ['stale', 'needs_approval'] as const;

/** A failed step command that a new, different approval may queue again (never a done one). */
export function mayRearm(
  existing: { status: string; error: string | null; holdId: string | null; kind: string },
  input: { holdId?: string | null; kind: string },
): boolean {
  return (
    existing.kind === 'tool' &&
    input.kind === 'tool' &&
    existing.status === 'failed' &&
    !!input.holdId &&
    existing.holdId !== input.holdId &&
    (REARM_ERRORS as readonly string[]).includes(String(existing.error))
  );
}

const RESULT_ERRORS = new Set([
  'offline',
  'timeout',
  'blocked_origin',
  'stopped',
  'failed',
  'stale',
  'unattended',
  'guide_only',
  'needs_approval',
  'origin_mismatch',
  'stale_ref',
  'tab_not_visible',
  'challenge',
]);

/**
 * The command queue (WS8 plan §6). Commands are pulled over HTTP (lease in one statement, SKIP
 * LOCKED), results are posted once per idem key, and `send` waits for the result through Redis
 * `device:res` with a DB poll fallback every 1.5 s.
 */
@Injectable()
export class DeviceCommandsService implements OnModuleDestroy {
  private readonly logger = new Logger(DeviceCommandsService.name);
  private sub: Redis | null = null;
  private subReady: Promise<void> | null = null;
  private readonly waiters = new Map<string, Set<() => void>>();

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  async onModuleDestroy() {
    await this.sub?.quit().catch(() => undefined);
    this.sub = null;
  }

  /** Inserts the command (ON CONFLICT DO NOTHING on idem_key). `created` false = it existed. */
  async enqueue(input: EnqueueInput): Promise<{ row: BrowserCommand; created: boolean }> {
    const timeoutMs = input.expiresAt
      ? Math.max(1000, input.expiresAt.getTime() - Date.now())
      : cmdTimeoutFor(input.tool, input.timeoutMs);
    const [row] = await this.db
      .insert(browserCommands)
      .values({
        organizationId: input.organizationId,
        userId: input.userId,
        deviceId: input.deviceId,
        sessionId: input.sessionId ?? null,
        runId: input.runId ?? null,
        stepNo: input.stepNo ?? null,
        callIdx: input.callIdx ?? null,
        idemKey: input.idemKey,
        kind: input.kind,
        tool: input.tool ?? null,
        args: redactArgs(input.args),
        target: input.target ?? {},
        holdId: input.holdId ?? null,
        expectedFp: input.expectedFp ?? null,
        expectedSnap: input.expectedSnap ?? null,
        expiresAt: new Date(Date.now() + timeoutMs),
      })
      .onConflictDoNothing({ target: browserCommands.idemKey })
      .returning();
    if (row) {
      // The row keeps redacted args; the device gets the full ones from Redis for the command's life.
      await this.redis
        ?.set(argsKey(input.idemKey), JSON.stringify(input.args ?? {}), Math.ceil((timeoutMs + LEASE_GRACE_MS) / 1000) + 60)
        .catch(() => undefined);
      return { row, created: true };
    }
    const existing = await this.get(input.idemKey);
    if (!existing) throw new Error('command insert lost');
    if (mayRearm(existing, input)) {
      // A new approval of a step the page refused before it acted (stale / needs_approval: nothing
      // was clicked or typed): the same idem key runs again for the new hold. A done step never does.
      const [again] = await this.db
        .update(browserCommands)
        .set({
          status: 'queued',
          holdId: input.holdId ?? null,
          args: redactArgs(input.args),
          target: input.target ?? {},
          sessionId: input.sessionId ?? null,
          expectedFp: input.expectedFp ?? null,
          expectedSnap: input.expectedSnap ?? null,
          result: null,
          resultHash: null,
          error: null,
          message: null,
          screenshotId: null,
          attempts: 0,
          leaseUntil: null,
          leasedAt: null,
          finishedAt: null,
          expiresAt: new Date(Date.now() + timeoutMs),
        })
        .where(
          and(
            eq(browserCommands.idemKey, input.idemKey),
            eq(browserCommands.status, 'failed'),
            inArray(browserCommands.error, [...REARM_ERRORS]),
            sql`${browserCommands.holdId} IS DISTINCT FROM ${input.holdId}::uuid`,
          ),
        )
        .returning();
      if (again) {
        await this.redis
          ?.set(argsKey(input.idemKey), JSON.stringify(input.args ?? {}), Math.ceil((timeoutMs + LEASE_GRACE_MS) / 1000) + 60)
          .catch(() => undefined);
        return { row: again, created: true };
      }
      return { row: (await this.get(input.idemKey)) ?? existing, created: false };
    }
    return { row: existing, created: false };
  }

  async get(idemKey: string): Promise<BrowserCommand | null> {
    const [row] = await this.db.select().from(browserCommands).where(eq(browserCommands.idemKey, idemKey)).limit(1);
    return row ?? null;
  }

  /**
   * Leases up to 5 queued commands of a device in one statement; two concurrent pulls never get the
   * same command (FOR UPDATE SKIP LOCKED). The row's args are redacted; `envelopes` adds the full
   * args from Redis.
   */
  async lease(deviceId: string, limit = PULL_LEASE_LIMIT): Promise<BrowserCommand[]> {
    const rows = (await this.db.execute(sql`
      UPDATE browser_commands c
         SET status = 'leased',
             leased_at = now(),
             lease_until = now() + ((CASE WHEN c.kind = 'schedule' THEN ${SCHEDULE_LEASE_MS}
                                          ELSE EXTRACT(EPOCH FROM (c.expires_at - c.created_at)) * 1000 END
                                     + ${LEASE_GRACE_MS}) * interval '1 millisecond'),
             attempts = c.attempts + 1
       WHERE c.id IN (
             SELECT id FROM browser_commands
              WHERE device_id = ${deviceId} AND status = 'queued' AND expires_at > now()
              ORDER BY created_at
              LIMIT ${Math.max(1, Math.min(limit, PULL_LEASE_LIMIT))}
              FOR UPDATE SKIP LOCKED)
      RETURNING c.id
    `)) as unknown as Array<{ id: string }>;
    const ids = (Array.isArray(rows) ? rows : ((rows as { rows?: Array<{ id: string }> }).rows ?? [])).map((r) => r.id);
    if (!ids.length) return [];
    return this.db.select().from(browserCommands).where(inArray(browserCommands.id, ids)).orderBy(browserCommands.createdAt);
  }

  /** Envelopes for leased rows, with the full args (Redis) where they are still there. */
  async envelopes(rows: BrowserCommand[]): Promise<CommandEnvelope[]> {
    const out: CommandEnvelope[] = [];
    for (const row of rows) {
      let full: Record<string, unknown> | undefined;
      try {
        const raw = await this.redis?.get(argsKey(row.idemKey));
        full = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
      } catch {
        full = undefined;
      }
      out.push(this.envelope(row, full));
    }
    return out;
  }

  envelope(row: BrowserCommand, fullArgs?: Record<string, unknown>): CommandEnvelope {
    return {
      idemKey: row.idemKey,
      kind: row.kind as CommandKind,
      sessionId: row.sessionId,
      tool: row.tool,
      args: fullArgs ?? (row.args as Record<string, unknown>),
      target: (row.target ?? {}) as CommandEnvelope['target'],
      ...(row.holdId ? { holdId: row.holdId } : {}),
      ...(row.expectedFp ? { expectedFp: row.expectedFp } : {}),
      ...(row.expectedSnap ? { expectedSnap: row.expectedSnap } : {}),
      issuedAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  /**
   * Stores a result once: `status IN ('leased','queued')` → done / failed. A second post with the same
   * answer → 200 {duplicate:true}; a late one (cancelled / expired / lost) or a different answer → 409.
   */
  async postResult(
    deviceId: string,
    idemKey: string,
    posted: PostedResult,
  ): Promise<{ http: 200; body: Record<string, unknown> } | { http: 409 | 404; body: Record<string, unknown> }> {
    const hash = resultHashOf(posted);
    const error = posted.ok ? null : RESULT_ERRORS.has(String(posted.error)) ? String(posted.error) : 'failed';
    const now = new Date();
    const stored = {
      data: posted.data ?? null,
      origin: posted.origin ?? null,
      tabId: posted.tabId ?? null,
      fp: posted.fp ?? null,
      durationMs: posted.durationMs ?? null,
    };
    // Recipe rows are saved by the server from the stored result: they get a larger budget.
    const [open] = posted.ok
      ? await this.db
          .select({ tool: browserCommands.tool, kind: browserCommands.kind })
          .from(browserCommands)
          .where(and(eq(browserCommands.idemKey, idemKey), eq(browserCommands.deviceId, deviceId)))
          .limit(1)
      : [];
    const [row] = await this.db
      .update(browserCommands)
      .set({
        status: posted.ok ? 'done' : 'failed',
        result:
          open?.tool === 'browser_run_recipe'
            ? trimRecipeResult(stored)
            : open?.kind === 'schedule'
              ? trimResult(stored, RECIPE_RESULT_MAX_BYTES)
              : trimResult(stored),
        resultHash: hash,
        error,
        message: posted.message ? String(posted.message).slice(0, 500) : null,
        screenshotId: isUuid(posted.screenshotId) ? posted.screenshotId : null,
        finishedAt: now,
      })
      .where(
        and(
          eq(browserCommands.idemKey, idemKey),
          eq(browserCommands.deviceId, deviceId),
          inArray(browserCommands.status, ['leased', 'queued']),
        ),
      )
      .returning({ id: browserCommands.id, kind: browserCommands.kind, organizationId: browserCommands.organizationId });
    if (row) {
      await this.publishResult(idemKey);
      // A scheduled read: its rows go into the data set like a server run's (vendors, Phase 4). Not
      // awaited: the run's last page may propose a reader repair, and the extension's post must not
      // wait for that (the stored result keeps the rows either way).
      if (row.kind === 'schedule') void this.toSchedules(row.organizationId, scheduleResultOf(idemKey, posted));
      return { http: 200, body: { ok: true } };
    }
    const existing = await this.get(idemKey);
    const answer = lateResultAnswer(
      existing && existing.deviceId === deviceId
        ? { status: existing.status as never, resultHash: existing.resultHash }
        : null,
      hash,
    );
    if (answer.http === 200) return { http: 200, body: { duplicate: true } };
    if (answer.http === 404) return { http: 404, body: { error: 'not_found' } };
    return { http: 409, body: { state: answer.state } };
  }

  /** Cancels open commands in a scope (Stop, Stop all, revoke, session end). */
  async cancelFor(scope: {
    organizationId: string;
    deviceId?: string;
    userId?: string;
    runIds?: string[];
    sessionId?: string;
    idemKey?: string;
  }): Promise<string[]> {
    if (scope.runIds && !scope.runIds.length) return [];
    const rows = await this.db
      .update(browserCommands)
      .set({ status: 'cancelled', error: 'stopped', finishedAt: new Date() })
      .where(
        and(
          eq(browserCommands.organizationId, scope.organizationId),
          inArray(browserCommands.status, ['queued', 'leased']),
          ...(scope.deviceId ? [eq(browserCommands.deviceId, scope.deviceId)] : []),
          ...(scope.userId ? [eq(browserCommands.userId, scope.userId)] : []),
          ...(scope.runIds ? [inArray(browserCommands.runId, scope.runIds)] : []),
          ...(scope.sessionId ? [eq(browserCommands.sessionId, scope.sessionId)] : []),
          ...(scope.idemKey ? [eq(browserCommands.idemKey, scope.idemKey)] : []),
        ),
      )
      .returning({ idemKey: browserCommands.idemKey, deviceId: browserCommands.deviceId, kind: browserCommands.kind, organizationId: browserCommands.organizationId });
    for (const r of rows) await this.publishResult(r.idemKey);
    await this.closeSchedules(rows, 'stopped');
    return [...new Set(rows.map((r) => r.deviceId))];
  }

  /**
   * Timeouts: a queued command past expires_at → expired (it never runs later); a leased one past
   * lease_until (timeout + 10 s grace) → lost, except probes / T0 tools leased once, which go back to
   * the queue for one more try.
   */
  async expireDue(now = new Date()): Promise<{ expired: number; lost: number; released: number }> {
    const expired = await this.db
      .update(browserCommands)
      .set({ status: 'expired', error: 'timeout', finishedAt: now })
      .where(and(eq(browserCommands.status, 'queued'), lt(browserCommands.expiresAt, now)))
      .returning({ idemKey: browserCommands.idemKey, kind: browserCommands.kind, organizationId: browserCommands.organizationId });
    const stale = await this.db
      .select()
      .from(browserCommands)
      .where(and(eq(browserCommands.status, 'leased'), lt(browserCommands.leaseUntil, now)))
      .limit(500);
    let lost = 0;
    let released = 0;
    const lostRows: Array<{ idemKey: string; kind: string; organizationId: string }> = [];
    for (const c of stale) {
      // A scheduled read keeps its run's expiry (absolute); past it, it is lost like the rest.
      const schedule = c.kind === 'schedule';
      const again = mayRelease({ kind: c.kind as CommandKind, tool: c.tool, attempts: c.attempts }) && (!schedule || c.expiresAt.getTime() > now.getTime());
      const span = Math.max(1000, c.expiresAt.getTime() - c.createdAt.getTime());
      const [r] = await this.db
        .update(browserCommands)
        .set(
          again
            ? { status: 'queued', leaseUntil: null, expiresAt: schedule ? c.expiresAt : new Date(now.getTime() + span) }
            : { status: 'lost', error: 'timeout', finishedAt: now },
        )
        .where(and(eq(browserCommands.id, c.id), eq(browserCommands.status, 'leased')))
        .returning({ id: browserCommands.id });
      if (r && again) released++;
      else if (r) {
        lost++;
        lostRows.push(c);
      }
    }
    for (const r of expired) await this.publishResult(r.idemKey);
    for (const c of stale) await this.publishResult(c.idemKey);
    await this.closeSchedules(expired, 'timeout');
    await this.closeSchedules(lostRows, 'lost');
    return { expired: expired.length, lost, released };
  }

  /**
   * The send-side timeout of one command: queued → expired (never runs later). A leased one gets
   * LEASE_GRACE_MS more, then becomes lost. Returns the final row.
   */
  async timeOut(idemKey: string): Promise<BrowserCommand | null> {
    const now = new Date();
    await this.db
      .update(browserCommands)
      .set({ status: 'expired', error: 'timeout', finishedAt: now })
      .where(and(eq(browserCommands.idemKey, idemKey), eq(browserCommands.status, 'queued')));
    let row = await this.get(idemKey);
    if (row?.status === 'leased') {
      row = (await this.waitFor(idemKey, LEASE_GRACE_MS)) ?? row;
      if (row.status === 'leased') {
        await this.db
          .update(browserCommands)
          .set({ status: 'lost', error: 'timeout', finishedAt: new Date() })
          .where(and(eq(browserCommands.idemKey, idemKey), eq(browserCommands.status, 'leased')));
        row = await this.get(idemKey);
      }
    }
    return row;
  }

  /** Resolves when the command leaves queued / leased (pub/sub, DB poll every 1.5 s), or null on timeout. */
  async waitFor(idemKey: string, ms: number): Promise<BrowserCommand | null> {
    const done = (r: BrowserCommand | null) => !!r && r.status !== 'queued' && r.status !== 'leased';
    const first = await this.get(idemKey);
    if (done(first)) return first;
    await this.ensureSubscribed();
    const deadline = Date.now() + Math.max(0, ms);
    return new Promise<BrowserCommand | null>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const wake = () => void check();
      const finish = (r: BrowserCommand | null) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const set = this.waiters.get(idemKey);
        set?.delete(wake);
        if (set && !set.size) this.waiters.delete(idemKey);
        resolve(r);
      };
      const check = async () => {
        if (settled) return;
        const r = await this.get(idemKey).catch(() => null);
        if (done(r)) return finish(r);
        if (Date.now() >= deadline) return finish(null);
        if (timer) clearTimeout(timer);
        timer = setTimeout(wake, Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())));
      };
      const set = this.waiters.get(idemKey) ?? new Set();
      set.add(wake);
      this.waiters.set(idemKey, set);
      timer = setTimeout(wake, Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())));
    });
  }

  /** Called on `device:res` messages (any process posted a result). */
  onResultMessage(idemKey: string): void {
    for (const wake of [...(this.waiters.get(idemKey) ?? [])]) wake();
  }

  private async publishResult(idemKey: string): Promise<void> {
    this.onResultMessage(idemKey);
    await this.redis?.getClient().publish(DEVICE_RESULT_CHANNEL, idemKey).catch(() => 0);
  }

  private async ensureSubscribed(): Promise<void> {
    if (!this.redis || process.env.NODE_ENV === 'test') return;
    if (!this.subReady) {
      this.subReady = (async () => {
        try {
          this.sub = this.redis!.getClient().duplicate();
          this.sub.on('message', (channel: string, msg: string) => {
            if (channel === DEVICE_RESULT_CHANNEL) this.onResultMessage(msg);
          });
          await this.sub.subscribe(DEVICE_RESULT_CHANNEL);
        } catch (err) {
          this.logger.warn(`device result subscribe failed (DB poll only): ${String(err)}`);
          this.subReady = null;
        }
      })();
    }
    await this.subReady;
  }

  /** Scheduled reads that ended without an answer (Stop, timeout, lost): their run gets a failed page. */
  private async closeSchedules(rows: Array<{ idemKey: string; kind?: string | null; organizationId?: string | null }>, error: string): Promise<void> {
    for (const r of rows)
      if (r.kind === 'schedule' && r.organizationId) await this.toSchedules(r.organizationId, { idemKey: r.idemKey, ok: false, error });
  }

  /**
   * CaptureSchedulesService.saveDeviceResult (vendors module), resolved at call time: no Nest module
   * import and no file import of the vendors service here. Never throws (the extension's answer is
   * stored either way).
   */
  private async toSchedules(organizationId: string, result: ScheduleDeviceResult): Promise<void> {
    try {
      const { CaptureSchedulesService } = await import('../../vendors/capture-schedules.service.js');
      const schedules = this.moduleRef?.get(CaptureSchedulesService, { strict: false });
      if (!schedules) return;
      await schedules.saveDeviceResult(organizationId, result);
    } catch (err) {
      this.logger.warn(`scheduled capture result ${result.idemKey} not saved: ${String(err)}`);
    }
  }

  /** Cancels the queued / leased commands of one scheduled capture run (idem keys `sched:<runId>:*`). */
  async cancelSchedule(organizationId: string | null, runId: string): Promise<number> {
    if (!isUuid(runId)) return 0;
    const rows = await this.db
      .update(browserCommands)
      .set({ status: 'cancelled', error: 'stopped', finishedAt: new Date() })
      .where(
        and(
          ...(organizationId ? [eq(browserCommands.organizationId, organizationId)] : []),
          eq(browserCommands.kind, 'schedule'),
          inArray(browserCommands.status, ['queued', 'leased']),
          sql`${browserCommands.idemKey} LIKE ${`${scheduleIdemKey(runId, 0).slice(0, -1)}%`}`,
        ),
      )
      .returning({ idemKey: browserCommands.idemKey, deviceId: browserCommands.deviceId });
    for (const r of rows) await this.publishResult(r.idemKey);
    return rows.length;
  }

  async byRun(runId: string): Promise<BrowserCommand[]> {
    return this.db.select().from(browserCommands).where(eq(browserCommands.runId, runId)).orderBy(browserCommands.createdAt).limit(500);
  }
}

const argsKey = (idemKey: string) => `device:args:${createHash('sha256').update(idemKey).digest('hex')}`;

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
