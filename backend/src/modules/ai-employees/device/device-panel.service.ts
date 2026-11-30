import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeRuns } from '../../../core/database/schema/ai_employees.js';
import {
  aiEmployeeHolds,
  aiEmployeeRunSteps,
} from '../../../core/database/schema/ai_employees_v2.js';
import {
  browserSessions,
  browserTasks,
  type BrowserDevice,
  type BrowserTask,
} from '../../../core/database/schema/browser_hands.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { withHumanAction } from '../../mcp/mcp-call-context.js';
import type {
  ActorKind,
  HoldDecisionResult,
  RunRequest,
} from '../contracts.js';
import { HoldsService } from '../holds/holds.service.js';
import {
  DeviceAccessService,
  isOwnerAdminRole,
} from './device-access.service.js';
import { DeviceChannelService } from './device-channel.service.js';
import { DeviceCommandsService } from './device-commands.service.js';
import { newNonce } from './device-crypto.util.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { DevicePanelEmployeeService } from './device-panel-employee.service.js';
import {
  cleanGoal,
  cleanStartUrl,
  forSessionAllowed,
  nonceHash,
  nonceMatches,
  panelInstruction,
  panelStartOrigin,
  runFinalText,
  taskStatusForRun,
  type StoredNonce,
} from './device-panel.util.js';
import { deviceAttended } from './device-presence.util.js';
import { DeviceRegistryService } from './device-registry.service.js';
import {
  ATTENDED_MS,
  PANEL_DUTY_KIND,
  TASK_AWAIT_START_MS,
  holdNonceKey,
  probeSealSecret,
  type SessionEndReason,
  type TaskRequesterKind,
} from './device.constants.js';
import { siteRuleFor } from './site-rules.util.js';
import { sealedProbeOf } from './target-fingerprint.util.js';

/** The device-authenticated caller (DeviceAuthGuard). */
export interface DeviceCaller {
  organizationId: string;
  userId: string;
  role: string;
  device: BrowserDevice;
}

/** A requester of a task from elsewhere (AI Agent, an outside AI over MCP, the web, a P4 employee). */
export interface TaskRequester {
  organizationId: string;
  userId: string;
  role: string;
  kind: TaskRequesterKind;
}

export interface PanelHoldView {
  holdId: string;
  runId: string | null;
  taskId: string | null;
  tool: string;
  tier: number;
  origin: string | null;
  label: string | null;
  commit: boolean;
  preview: unknown;
  reason: unknown;
  screenshotId: string | null;
  fp: string | null;
  expiresAt: string;
  /** Sent once; later pulls only say nonceIssued. */
  nonce?: string;
  nonceIssued?: boolean;
  forSessionAllowed: boolean;
}

export interface PanelTaskView {
  taskId: string;
  status: string;
  goal: string;
  startUrl: string | null;
  sessionId: string | null;
  runId: string | null;
  runStatus: string | null;
  requestedByKind: string;
  requestedByUserId: string | null;
  resultText: string | null;
  expiresAt: string | null;
  createdAt: string;
}

/**
 * The side panel (WS8 plan §7): attended sessions, tasks (each one a v2 run, `triggerId` = task id),
 * pending holds with one-time nonces, Approve / Reject through HoldsService.decide as the person's
 * own tap, and Stop.
 */
@Injectable()
export class DevicePanelService {
  private readonly logger = new Logger(DevicePanelService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    private readonly access: DeviceAccessService,
    private readonly registry: DeviceRegistryService,
    private readonly commands: DeviceCommandsService,
    private readonly nudges: DeviceNudgeService,
    private readonly panelEmployee: DevicePanelEmployeeService,
    @Optional() private readonly holds?: HoldsService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly deviceChannel?: DeviceChannelService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /* ───────────── sessions ───────────── */

  /** Start or extend the attended session (a trusted local click in the panel). */
  async startSession(
    caller: DeviceCaller,
    input: { tabId?: unknown; origin?: unknown },
  ) {
    const { state } = await this.access.assertUsable(
      caller.organizationId,
      caller.userId,
      {
        extVersion: caller.device.extVersion,
        role: caller.role,
      },
    );
    const origin =
      typeof input.origin === 'string' ? input.origin.slice(0, 300) : null;
    // Built-in never-touch sites and the org's own blocked list.
    if (
      origin &&
      siteRuleFor(origin, {
        blockedOrigins: state?.settings?.blockedOrigins ?? [],
      }).rule === 'never'
    )
      throw new ForbiddenException({
        error: 'blocked_origin',
        message: 'Leadhood never works on this site.',
      });
    const now = new Date();
    const live = await this.registry.liveSession(caller.device.id);
    let sessionId: string;
    if (live) {
      await this.db
        .update(browserSessions)
        .set({ lastClickAt: now, panelSeenAt: now })
        .where(
          and(eq(browserSessions.id, live.id), isNull(browserSessions.endedAt)),
        );
      sessionId = live.id;
    } else {
      const [row] = await this.db
        .insert(browserSessions)
        .values({
          organizationId: caller.organizationId,
          userId: caller.userId,
          deviceId: caller.device.id,
          startOrigin: origin,
          startedAt: now,
          lastClickAt: now,
          panelSeenAt: now,
        })
        .returning({ id: browserSessions.id });
      sessionId = row.id;
    }
    await this.registry.touchPull(caller.device.id);
    // A run parked on this person's browser can go on now.
    await this.deviceChannel
      ?.wakeWaitingRuns(caller.organizationId, caller.userId)
      .catch(() => 0);
    return {
      sessionId,
      lastClickAt: now.toISOString(),
      attendedUntil: new Date(now.getTime() + 30 * 60_000).toISOString(),
    };
  }

  async endSession(
    caller: DeviceCaller,
    sessionId: string,
    reason: SessionEndReason = 'closed',
  ) {
    const rows = await this.db
      .update(browserSessions)
      .set({ endedAt: new Date(), endReason: reason })
      .where(
        and(
          eq(browserSessions.id, sessionId),
          eq(browserSessions.deviceId, caller.device.id),
          isNull(browserSessions.endedAt),
        ),
      )
      .returning({ id: browserSessions.id });
    if (rows.length)
      await this.commands.cancelFor({
        organizationId: caller.organizationId,
        sessionId,
      });
    return { ended: rows.length > 0 };
  }

  /** Ends every live session of some devices (Stop all, offline, revoke). */
  async endSessionsFor(
    where: { organizationId: string; deviceIds?: string[] },
    reason: SessionEndReason,
  ): Promise<number> {
    if (where.deviceIds && !where.deviceIds.length) return 0;
    const rows = await this.db
      .update(browserSessions)
      .set({ endedAt: new Date(), endReason: reason })
      .where(
        and(
          eq(browserSessions.organizationId, where.organizationId),
          isNull(browserSessions.endedAt),
          ...(where.deviceIds
            ? [inArray(browserSessions.deviceId, where.deviceIds)]
            : []),
        ),
      )
      .returning({ deviceId: browserSessions.deviceId });
    for (const r of rows)
      await this.nudges.nudge(r.deviceId, 'session:end', { reason });
    return rows.length;
  }

  /* ───────────── tasks ───────────── */

  /** The panel's Send (trusted click): a task + its v2 run. One run per task (`triggerId`). */
  async startTask(
    caller: DeviceCaller,
    input: {
      sessionId?: unknown;
      goal?: unknown;
      startUrl?: unknown;
      continueOf?: unknown;
      tab?: { origin?: string; url?: string; title?: string };
    },
  ) {
    let goal = cleanGoal(input.goal);
    if (!goal)
      throw new BadRequestException({
        error: 'bad_goal',
        message: 'Type what the helper should do.',
      });
    const session = await this.attendedSession(
      caller,
      String(input.sessionId ?? ''),
    );
    // "Continue" after the person's turn: the new task carries the earlier task's goal (the person's
    // own words; never its page-derived result).
    if (
      typeof input.continueOf === 'string' &&
      /^[0-9a-f-]{36}$/i.test(input.continueOf)
    ) {
      const [prev] = await this.db
        .select({ goal: browserTasks.goal })
        .from(browserTasks)
        .where(
          and(
            eq(browserTasks.id, input.continueOf),
            eq(browserTasks.organizationId, caller.organizationId),
            eq(browserTasks.userId, caller.userId),
          ),
        )
        .limit(1);
      if (prev?.goal)
        goal = cleanGoal(
          `${goal}\n\nThe earlier task this continues: ${prev.goal}`,
        );
    }
    const [task] = await this.db
      .insert(browserTasks)
      .values({
        organizationId: caller.organizationId,
        userId: caller.userId,
        sessionId: session.id,
        requestedByUserId: caller.userId,
        requestedByKind: 'extension',
        goal,
        startUrl: cleanStartUrl(input.startUrl),
        status: 'running',
      })
      .returning();
    return this.runTask(caller, task, input.tab, session);
  }

  /** Start (trusted) on a requested task: starts its run in this session. */
  async acceptTask(
    caller: DeviceCaller,
    input: {
      taskId?: unknown;
      sessionId?: unknown;
      tab?: { origin?: string; url?: string; title?: string };
    },
  ) {
    const session = await this.attendedSession(
      caller,
      String(input.sessionId ?? ''),
    );
    const [task] = await this.db
      .update(browserTasks)
      .set({ status: 'running', sessionId: session.id })
      .where(
        and(
          eq(browserTasks.id, String(input.taskId ?? '')),
          eq(browserTasks.organizationId, caller.organizationId),
          eq(browserTasks.userId, caller.userId),
          eq(browserTasks.status, 'awaiting_start'),
          or(
            isNull(browserTasks.expiresAt),
            gt(browserTasks.expiresAt, new Date()),
          ),
        ),
      )
      .returning();
    if (!task)
      throw new NotFoundException({
        error: 'task_gone',
        message: 'This request is no longer waiting.',
      });
    return this.runTask(caller, task, input.tab, session);
  }

  async declineTask(caller: DeviceCaller, taskId: string) {
    const rows = await this.db
      .update(browserTasks)
      .set({ status: 'declined', finishedAt: new Date() })
      .where(
        and(
          eq(browserTasks.id, taskId),
          eq(browserTasks.organizationId, caller.organizationId),
          eq(browserTasks.userId, caller.userId),
          eq(browserTasks.status, 'awaiting_start'),
        ),
      )
      .returning({ id: browserTasks.id });
    return { declined: rows.length > 0 };
  }

  /**
   * A task asked for from elsewhere (request_browser_task, the web, the AI Agent): it waits for the
   * person's Start in the panel (1 h). Owner / admin may ask for another member's browser.
   */
  async requestTask(
    requester: TaskRequester,
    input: { goal?: unknown; startUrl?: unknown; userId?: unknown },
  ) {
    const goal = cleanGoal(input.goal);
    if (!goal)
      throw new BadRequestException({
        error: 'bad_goal',
        message: 'goal: say what the helper should do.',
      });
    const targetUserId =
      typeof input.userId === 'string' && input.userId
        ? input.userId
        : requester.userId;
    if (targetUserId !== requester.userId && !isOwnerAdminRole(requester.role))
      throw new ForbiddenException({
        error: 'not_allowed',
        message: "Only an owner or admin can ask for another member's browser.",
      });
    if (requester.kind === 'ai_employee')
      throw new ForbiddenException({
        error: 'not_allowed',
        message: 'AI employees cannot use the browser yet.',
      });
    await this.access.assertUsable(requester.organizationId, targetUserId);
    const [task] = await this.db
      .insert(browserTasks)
      .values({
        organizationId: requester.organizationId,
        userId: targetUserId,
        requestedByUserId: requester.userId,
        requestedByKind: requester.kind,
        goal,
        startUrl: cleanStartUrl(input.startUrl),
        status: 'awaiting_start',
        expiresAt: new Date(Date.now() + TASK_AWAIT_START_MS),
      })
      .returning();
    await this.nudgeUser(
      requester.organizationId,
      targetUserId,
      'task:update',
      { taskId: task.id },
    );
    return {
      taskId: task.id,
      status: task.status,
      expiresAt: task.expiresAt?.toISOString() ?? null,
    };
  }

  private async attendedSession(caller: DeviceCaller, sessionId: string) {
    const { state } = await this.access.assertUsable(
      caller.organizationId,
      caller.userId,
      {
        extVersion: caller.device.extVersion,
        role: caller.role,
      },
    );
    const live = await this.registry.liveSession(caller.device.id);
    if (!live || live.id !== sessionId)
      throw new ForbiddenException({
        error: 'unattended',
        message: 'Press "Start helping on this tab" first.',
      });
    if (!deviceAttended(await this.registry.facts(caller.device)))
      throw new ForbiddenException({
        error: 'unattended',
        message: 'Press "Still here" to keep helping.',
      });
    return {
      id: live.id,
      startOrigin: live.startOrigin ?? null,
      blockedOrigins: state?.settings?.blockedOrigins ?? [],
    };
  }

  private async runTask(
    caller: DeviceCaller,
    task: BrowserTask,
    tab?: { origin?: string; url?: string; title?: string },
    session?: { startOrigin?: string | null; blockedOrigins?: string[] },
  ) {
    const engine = await this.engine();
    try {
      if (!engine) throw new Error('run engine not available');
      const employeeId = await this.panelEmployee.ensure(
        caller.organizationId,
        caller.userId,
      );
      const { runId } = await engine.enqueue({
        organizationId: caller.organizationId,
        employeeId,
        trigger: 'chat',
        dutyKind: PANEL_DUTY_KIND,
        triggerId: task.id,
        triggeredBy: caller.userId,
        profile: 'trusted',
        instruction: panelInstruction(task.goal, {
          origin: tab?.origin ?? null,
          url: tab?.url ?? task.startUrl,
          title: tab?.title ?? null,
        }),
        // R2: the gate lets a tainted run open only granted sites and this origin
        // (ai_employee_runs.checkpoint.startOrigin). The task's own start address comes first: a
        // requested task (a setup playbook) is often started from another tab, and its site must
        // stay openable; the panel's Send stores the tab's address there, so it is the same site.
        // Else the tab at Send / Start, else where the session began.
        startOrigin: panelStartOrigin(
          [task.startUrl, tab?.origin, tab?.url, session?.startOrigin],
          { blockedOrigins: session?.blockedOrigins ?? [] },
        ),
      });
      await this.db
        .update(browserTasks)
        .set({ runId })
        .where(eq(browserTasks.id, task.id));
      return { taskId: task.id, runId, status: 'running' as const };
    } catch (err) {
      this.logger.warn(`panel task ${task.id} could not start: ${String(err)}`);
      await this.db
        .update(browserTasks)
        .set({
          status: 'failed',
          resultText: 'The helper could not start.',
          finishedAt: new Date(),
        })
        .where(eq(browserTasks.id, task.id));
      return { taskId: task.id, runId: null, status: 'failed' as const };
    }
  }

  /** Tasks the panel shows: requests waiting for Start, and this session's tasks (status mirrors the run). */
  async taskViews(
    caller: DeviceCaller,
    sessionId?: string | null,
  ): Promise<PanelTaskView[]> {
    const rows = await this.db
      .select()
      .from(browserTasks)
      .where(
        and(
          eq(browserTasks.organizationId, caller.organizationId),
          eq(browserTasks.userId, caller.userId),
          or(
            and(
              eq(browserTasks.status, 'awaiting_start'),
              or(
                isNull(browserTasks.expiresAt),
                gt(browserTasks.expiresAt, new Date()),
              ),
            ),
            ...(sessionId ? [eq(browserTasks.sessionId, sessionId)] : []),
          ),
        ),
      )
      .orderBy(desc(browserTasks.createdAt))
      .limit(20);
    await this.mirrorRuns(rows);
    return rows.map((t) => this.taskView(t));
  }

  taskView(t: BrowserTask & { runStatus?: string | null }): PanelTaskView {
    return {
      taskId: t.id,
      status: t.status,
      goal: t.goal,
      startUrl: t.startUrl,
      sessionId: t.sessionId,
      runId: t.runId,
      runStatus: t.runStatus ?? null,
      requestedByKind: t.requestedByKind,
      requestedByUserId: t.requestedByUserId,
      resultText: t.resultText,
      expiresAt: t.expiresAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
    };
  }

  /** browser_tasks.status mirrors the run (done / failed / stopped); the final text comes from the run. */
  async mirrorRuns(
    tasks: Array<BrowserTask & { runStatus?: string | null }>,
  ): Promise<void> {
    const runIds = tasks
      .filter((t) => t.runId)
      .map((t) => t.runId!) as string[];
    if (!runIds.length) return;
    const runs = await this.db
      .select({
        id: aiEmployeeRuns.id,
        status: aiEmployeeRuns.status,
        outcome: aiEmployeeRuns.outcome,
        checkpoint: aiEmployeeRuns.checkpoint,
      })
      .from(aiEmployeeRuns)
      .where(inArray(aiEmployeeRuns.id, runIds));
    const byId = new Map(runs.map((r) => [r.id, r]));
    for (const t of tasks) {
      const run = t.runId ? byId.get(t.runId) : null;
      t.runStatus = run?.status ?? null;
      const next = taskStatusForRun(run?.status);
      if (t.status === 'running' && next) {
        const resultText = runFinalText(run);
        await this.db
          .update(browserTasks)
          .set({ status: next, resultText, finishedAt: new Date() })
          .where(
            and(eq(browserTasks.id, t.id), eq(browserTasks.status, 'running')),
          );
        t.status = next;
        t.resultText = resultText;
      }
    }
  }

  /** Requests nobody started within the hour → expired. */
  async expireTasks(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(browserTasks)
      .set({ status: 'expired', finishedAt: now })
      .where(
        and(
          eq(browserTasks.status, 'awaiting_start'),
          isNotNull(browserTasks.expiresAt),
          lt(browserTasks.expiresAt, now),
        ),
      )
      .returning({ id: browserTasks.id });
    return rows.length;
  }

  /** Mirrors every running task whose run finished (sweeper). */
  async mirrorRunning(limit = 200): Promise<void> {
    const rows = await this.db
      .select()
      .from(browserTasks)
      .where(
        and(eq(browserTasks.status, 'running'), isNotNull(browserTasks.runId)),
      )
      .limit(limit);
    await this.mirrorRuns(rows);
  }

  /** list_browser_tasks: own; owner / admin everyone or one member. Newest first, at most 30 days. */
  async listTasks(
    viewer: { organizationId: string; userId: string; role: string },
    filter: {
      status?: string | null;
      days?: number | null;
      userId?: string | null;
    } = {},
  ) {
    const userId = isOwnerAdminRole(viewer.role)
      ? (filter.userId ?? null)
      : viewer.userId;
    if (
      !isOwnerAdminRole(viewer.role) &&
      filter.userId &&
      filter.userId !== viewer.userId
    )
      throw new ForbiddenException('You can only see your own browser.');
    const days = Math.max(1, Math.min(30, Number(filter.days) || 7));
    const rows = await this.db
      .select()
      .from(browserTasks)
      .where(
        and(
          eq(browserTasks.organizationId, viewer.organizationId),
          gt(browserTasks.createdAt, new Date(Date.now() - days * 86_400_000)),
          ...(userId ? [eq(browserTasks.userId, userId)] : []),
          ...(filter.status ? [eq(browserTasks.status, filter.status)] : []),
        ),
      )
      .orderBy(desc(browserTasks.createdAt))
      .limit(200);
    await this.mirrorRuns(rows);
    return {
      tasks: rows.map((t) => ({ ...this.taskView(t), userId: t.userId })),
    };
  }

  /** get_browser_task: status, steps (commands + run steps), holds, screenshot ids, result. */
  async getTask(
    viewer: { organizationId: string; userId: string; role: string },
    taskId: string,
  ) {
    const [task] = /^[0-9a-f-]{36}$/i.test(taskId)
      ? await this.db
          .select()
          .from(browserTasks)
          .where(
            and(
              eq(browserTasks.id, taskId),
              eq(browserTasks.organizationId, viewer.organizationId),
            ),
          )
          .limit(1)
      : [];
    if (
      !task ||
      (task.userId !== viewer.userId && !isOwnerAdminRole(viewer.role))
    )
      throw new NotFoundException('That browser task was not found.');
    await this.mirrorRuns([task]);
    const commands = task.runId ? await this.commands.byRun(task.runId) : [];
    const steps = task.runId
      ? await this.db
          .select({
            stepNo: aiEmployeeRunSteps.stepNo,
            callIdx: aiEmployeeRunSteps.callIdx,
            tool: aiEmployeeRunSteps.tool,
            tier: aiEmployeeRunSteps.tier,
            status: aiEmployeeRunSteps.status,
            holdId: aiEmployeeRunSteps.holdId,
          })
          .from(aiEmployeeRunSteps)
          .where(eq(aiEmployeeRunSteps.runId, task.runId))
          .limit(200)
      : [];
    const holds = task.runId
      ? await this.db
          .select({
            id: aiEmployeeHolds.id,
            tool: aiEmployeeHolds.tool,
            tier: aiEmployeeHolds.tier,
            status: aiEmployeeHolds.status,
            decidedBy: aiEmployeeHolds.decidedBy,
            decidedAt: aiEmployeeHolds.decidedAt,
            preview: aiEmployeeHolds.preview,
            createdAt: aiEmployeeHolds.createdAt,
          })
          .from(aiEmployeeHolds)
          .where(eq(aiEmployeeHolds.runId, task.runId))
          .limit(100)
      : [];
    return {
      // Top-level status / result: what callers poll (setup playbooks read data.status and data.result).
      taskId: task.id,
      status: task.status,
      result: task.resultText,
      task: { ...this.taskView(task), userId: task.userId },
      commands: commands.map((c) => ({
        idemKey: c.idemKey,
        stepNo: c.stepNo,
        callIdx: c.callIdx,
        kind: c.kind,
        tool: c.tool,
        origin: (c.target as { origin?: string })?.origin ?? null,
        status: c.status,
        error: c.error,
        message: c.message,
        holdId: c.holdId,
        screenshotId: c.screenshotId,
        createdAt: c.createdAt,
        finishedAt: c.finishedAt,
      })),
      steps,
      holds,
      screenshotIds: [
        ...new Set(
          commands.map((c) => c.screenshotId).filter((x): x is string => !!x),
        ),
      ],
    };
  }

  /* ───────────── holds ───────────── */

  /**
   * Pending holds of this session's runs where the person is an approver. The first time a hold is
   * returned it carries a nonce (32 random bytes; Redis keeps only its sha256, the device and the
   * session); later pulls say nonceIssued only. After a panel reload, /nonce rotates it.
   */
  async pendingHolds(
    caller: DeviceCaller,
    sessionId: string | null,
  ): Promise<PanelHoldView[]> {
    if (!sessionId) return [];
    const tasks = await this.db
      .select({ id: browserTasks.id, runId: browserTasks.runId })
      .from(browserTasks)
      .where(
        and(
          eq(browserTasks.organizationId, caller.organizationId),
          eq(browserTasks.userId, caller.userId),
          eq(browserTasks.sessionId, sessionId),
          isNotNull(browserTasks.runId),
        ),
      )
      .limit(50);
    const taskByRun = new Map(tasks.map((t) => [t.runId!, t.id]));
    if (!taskByRun.size) return [];
    const holds = await this.db
      .select()
      .from(aiEmployeeHolds)
      .where(
        and(
          eq(aiEmployeeHolds.organizationId, caller.organizationId),
          inArray(aiEmployeeHolds.runId, [...taskByRun.keys()]),
          eq(aiEmployeeHolds.status, 'pending'),
          gt(aiEmployeeHolds.expiresAt, new Date()),
          sql`${aiEmployeeHolds.approverIds} @> ${JSON.stringify([caller.userId])}::jsonb`,
        ),
      )
      .orderBy(aiEmployeeHolds.createdAt)
      .limit(20);
    const settings = (await this.access.orgState(caller.organizationId))
      .settings;
    const out: PanelHoldView[] = [];
    const secret = probeSealSecret();
    for (const h of holds) {
      const args = (h.args ?? {}) as Record<string, unknown>;
      // The card shows the element, screenshot and fp only when the server sealed them (what the
      // page showed), never fields the model wrote into its call.
      const sealed = h.tool.startsWith('browser_')
        ? sealedProbeOf(secret, h.runId, h.tool, args)
        : null;
      const issued = await this.nonceIssued(h.id);
      const nonce = issued
        ? undefined
        : await this.issueNonce(h.id, h.expiresAt, caller.device.id, sessionId);
      out.push({
        holdId: h.id,
        runId: h.runId,
        taskId: h.runId ? (taskByRun.get(h.runId) ?? null) : null,
        tool: h.tool,
        tier: h.tier,
        origin: typeof args.origin === 'string' ? args.origin : null,
        label: sealed?.target?.name || null,
        commit: args.commit === true || args.submit === true,
        preview: h.preview,
        reason: h.reason,
        screenshotId: sealed?.screenshotId ?? null,
        fp: sealed?.fp ?? null,
        expiresAt: h.expiresAt.toISOString(),
        ...(nonce ? { nonce } : { nonceIssued: true }),
        forSessionAllowed: forSessionAllowed(
          { tool: h.tool, tier: h.tier, args },
          { approveEveryStepOrigins: settings.approveEveryStepOrigins },
        ),
      });
    }
    return out;
  }

  /** A new nonce for a hold (after a panel reload). The old one stops working. */
  async rotateNonce(
    caller: DeviceCaller,
    holdId: string,
  ): Promise<{ nonce: string }> {
    const { hold, sessionId } = await this.holdForCaller(caller, holdId);
    return {
      nonce: await this.issueNonce(
        hold.id,
        hold.expiresAt,
        caller.device.id,
        sessionId,
      ),
    };
  }

  /**
   * Approve / Reject from the panel. Checks, in order: the one-time nonce (GETDEL, timing-safe, same
   * device and session), the hold is pending and the person is an approver, `seenFp` equals the hold's
   * fp, `forSession` only where allowed. Then HoldsService.decide as the person's own tap (kind human,
   * inside withHumanAction).
   */
  async decide(
    caller: DeviceCaller,
    holdId: string,
    input: {
      action?: unknown;
      nonce?: unknown;
      seenFp?: unknown;
      forSession?: unknown;
    },
  ): Promise<HoldDecisionResult> {
    const action =
      input.action === 'approve'
        ? 'approve'
        : input.action === 'reject'
          ? 'reject'
          : null;
    if (!action)
      throw new BadRequestException({
        error: 'bad_action',
        message: 'action: approve or reject',
      });
    if (!this.holds)
      throw new ForbiddenException({ error: 'holds_unavailable' });
    const stored = await this.takeNonce(holdId);
    const { hold, sessionId } = await this.holdForCaller(caller, holdId);
    if (
      !nonceMatches(stored, {
        nonce: String(input.nonce ?? ''),
        deviceId: caller.device.id,
        sessionId,
      })
    )
      throw new ForbiddenException({
        error: 'bad_nonce',
        message: 'This card is out of date. Open it again.',
      });
    const args = (hold.args ?? {}) as Record<string, unknown>;
    // The card's fp is the sealed one (pendingHolds): the panel must have seen that card.
    const sealedFp = hold.tool.startsWith('browser_')
      ? (sealedProbeOf(probeSealSecret(), hold.runId, hold.tool, args)?.fp ??
        null)
      : null;
    if (action === 'approve' && sealedFp && input.seenFp !== sealedFp)
      throw new ForbiddenException({
        error: 'stale',
        message: 'The page changed. Look at the card again.',
      });
    const forSession = input.forSession === true && action === 'approve';
    let sessionEndsAt: Date | null = null;
    if (forSession) {
      const settings = (await this.access.orgState(caller.organizationId))
        .settings;
      if (
        !forSessionAllowed(
          { tool: hold.tool, tier: hold.tier, args },
          { approveEveryStepOrigins: settings.approveEveryStepOrigins },
        )
      )
        throw new ForbiddenException({
          error: 'for_session_not_allowed',
          message: '"Allow for this session" is not possible for this step.',
        });
      // The grant ends with the attended session (last local click + 30 min); "Still here" later
      // asks again rather than stretching an old yes.
      const live = await this.registry.liveSession(caller.device.id);
      if (!live || live.id !== sessionId)
        throw new ForbiddenException({
          error: 'for_session_not_allowed',
          message: 'Press "Start helping on this tab" first.',
        });
      const clickAt =
        live.lastClickAt instanceof Date
          ? live.lastClickAt.getTime()
          : Date.now();
      sessionEndsAt = new Date(clickAt + ATTENDED_MS);
    }
    const actor = {
      organizationId: caller.organizationId,
      userId: caller.userId,
      role: caller.role,
      scopes: [] as string[],
      kind: 'human' as ActorKind,
    };
    const holds = this.holds;
    // A self hold is decided only inside the person's own tap (HoldsService checks humanActionBy).
    return withHumanAction(caller.userId, () =>
      holds.decide(
        holdId,
        actor,
        action === 'approve'
          ? {
              action: 'approve',
              note: forSession ? 'panel:session' : 'panel',
              ...(sessionEndsAt
                ? { forSession: { endsAt: sessionEndsAt } }
                : {}),
            }
          : { action: 'reject', note: 'panel' },
      ),
    );
  }

  private async holdForCaller(caller: DeviceCaller, holdId: string) {
    const [hold] = await this.db
      .select()
      .from(aiEmployeeHolds)
      .where(
        and(
          eq(aiEmployeeHolds.id, holdId),
          eq(aiEmployeeHolds.organizationId, caller.organizationId),
        ),
      )
      .limit(1);
    if (
      !hold ||
      hold.status !== 'pending' ||
      hold.expiresAt.getTime() <= Date.now()
    )
      throw new NotFoundException({
        error: 'hold_gone',
        message: 'This approval is no longer waiting.',
      });
    const approvers = (hold.approverIds ?? []) as string[];
    const excluded = (hold.excludedApproverIds ?? []) as string[];
    if (!approvers.includes(caller.userId) || excluded.includes(caller.userId))
      throw new ForbiddenException({ error: 'not_an_approver' });
    const [task] = hold.runId
      ? await this.db
          .select({
            sessionId: browserTasks.sessionId,
            userId: browserTasks.userId,
          })
          .from(browserTasks)
          .where(eq(browserTasks.runId, hold.runId))
          .limit(1)
      : [];
    if (!task || task.userId !== caller.userId)
      throw new ForbiddenException({
        error: 'not_this_browser',
        message: 'Approve this one in Leadhood Approvals.',
      });
    return { hold, sessionId: task.sessionId ?? null };
  }

  private async nonceIssued(holdId: string): Promise<boolean> {
    try {
      return !!(await this.redis?.get(holdNonceKey(holdId)));
    } catch {
      return false;
    }
  }

  private async issueNonce(
    holdId: string,
    expiresAt: Date,
    deviceId: string,
    sessionId: string | null,
  ): Promise<string> {
    const nonce = newNonce();
    const ttl = Math.max(
      30,
      Math.min(
        7 * 86_400,
        Math.ceil((expiresAt.getTime() - Date.now()) / 1000),
      ),
    );
    const stored: StoredNonce = { h: nonceHash(nonce), deviceId, sessionId };
    await this.redis?.set(holdNonceKey(holdId), JSON.stringify(stored), ttl);
    return nonce;
  }

  private async takeNonce(holdId: string): Promise<StoredNonce | null> {
    try {
      const raw = await this.redis?.getClient().getdel(holdNonceKey(holdId));
      return raw ? (JSON.parse(raw) as StoredNonce) : null;
    } catch {
      return null;
    }
  }

  /* ───────────── stop ───────────── */

  /** Panel Stop: stops this session's running tasks (RunEngine.stop as the person) and cancels their commands. */
  async stop(caller: DeviceCaller, sessionId?: string | null) {
    const running = await this.db
      .select({ id: browserTasks.id, runId: browserTasks.runId })
      .from(browserTasks)
      .where(
        and(
          eq(browserTasks.organizationId, caller.organizationId),
          eq(browserTasks.userId, caller.userId),
          eq(browserTasks.status, 'running'),
          ...(sessionId ? [eq(browserTasks.sessionId, sessionId)] : []),
        ),
      );
    const runIds = running.map((t) => t.runId).filter((x): x is string => !!x);
    const engine = await this.engine();
    for (const runId of runIds)
      try {
        await engine?.stop(runId, { kind: 'human', userId: caller.userId });
      } catch (err: unknown) {
        this.logger.warn(`stop ${runId}: ${String(err)}`);
      }
    await this.commands.cancelFor({
      organizationId: caller.organizationId,
      deviceId: caller.device.id,
      ...(sessionId ? { sessionId } : {}),
    });
    if (running.length)
      await this.db
        .update(browserTasks)
        .set({ status: 'stopped', finishedAt: new Date() })
        .where(
          inArray(
            browserTasks.id,
            running.map((t) => t.id),
          ),
        );
    await this.nudges.nudge(caller.device.id, 'stop', { scope: 'session' });
    return { stopped: running.length };
  }

  /** Stops one task by id (web / MCP stop_browser_task). */
  async stopTask(
    organizationId: string,
    taskId: string,
    by: { kind: ActorKind; userId: string },
  ) {
    const [task] = await this.db
      .select()
      .from(browserTasks)
      .where(
        and(
          eq(browserTasks.id, taskId),
          eq(browserTasks.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!task) throw new NotFoundException('That browser task was not found.');
    if (task.runId) {
      const engine = await this.engine();
      await engine?.stop(task.runId, by).catch(() => undefined);
      await this.commands.cancelFor({ organizationId, runIds: [task.runId] });
    }
    if (task.status === 'running' || task.status === 'awaiting_start')
      await this.db
        .update(browserTasks)
        .set({ status: 'stopped', finishedAt: new Date() })
        .where(eq(browserTasks.id, task.id));
    await this.nudgeUser(organizationId, task.userId, 'stop', {
      scope: 'task',
      taskId,
    });
    return { taskId, stopped: true };
  }

  async nudgeUser(
    organizationId: string,
    userId: string,
    event: 'task:update' | 'stop' | 'hold:update',
    data: Record<string, unknown>,
  ) {
    const devices = await this.registry.listFor(organizationId, userId);
    await this.nudges.nudgeMany(
      devices.map((d) => d.id),
      event,
      data,
    );
  }

  /* ───────────── lazy engine ───────────── */

  private async engine(): Promise<{
    enqueue: (r: RunRequest) => Promise<{ runId: string; created: boolean }>;
    stop: (
      runId: string,
      by: { kind: ActorKind; userId?: string | null },
    ) => Promise<void>;
  } | null> {
    try {
      const { RunEngineService } =
        await import('../engine/run-engine.service.js');
      return this.moduleRef.get(RunEngineService, { strict: false });
    } catch {
      return null;
    }
  }
}
