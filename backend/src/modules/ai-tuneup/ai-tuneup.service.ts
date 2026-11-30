import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  aiTuneupRuns,
  aiTuneupTasks,
  organizationMemberships,
  organizations,
  type AiTuneupDecision,
  type AiTuneupFindings,
  type AiTuneupHealthSnapshot,
  type AiTuneupResult,
  type AiTuneupRun,
  type AiTuneupTask,
  type AiTuneupTaskStatus,
} from '../../core/database/schema/index.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AiTuneupHealthService } from './ai-tuneup-health.service.js';
import { AI_TUNEUP_TASKS_BY_KEY, describeTask, tasksForWeek } from './ai-tuneup.catalogue.js';
import { AI_TUNEUP_GUIDE, buildTuneupPrompt } from './ai-tuneup.guide.js';
import { weekEndKeyFor, weekLabelFor, weekNoFor, weekStartKeyFor } from './ai-tuneup.rotation.util.js';
import { resolveTuneupSettings } from './ai-tuneup.settings.util.js';
import type { AiTuneupSettings, TuneupActor, TuneupCheckContext, TuneupTaskDef } from './ai-tuneup.types.js';

const CLOSED: AiTuneupTaskStatus[] = ['done', 'skipped', 'nothing_to_do'];
const STALE_MS = 10 * 60_000;

export interface TuneupDecisionInput {
  choiceKey: string;
  note?: string | null;
  items?: Array<{ id: string; choiceKey: string }>;
}

export interface TuneupTaskView {
  id: string;
  key: string;
  kind: string;
  position: number;
  status: AiTuneupTaskStatus;
  estimatedMinutes: number;
  title: string;
  why: string;
  nightly: boolean;
  ownerPart: TuneupTaskDef['ownerPart'];
  mcpTools: TuneupTaskDef['mcpTools'];
  steps: string[];
  autoCloseWhen: string;
  findings: Partial<AiTuneupFindings>;
  decision: AiTuneupDecision | null;
  result: AiTuneupResult | null;
  doneBy: string | null;
  doneAt: Date | null;
  runStartedAt: Date | null;
}

/**
 * Weekly AI Tune-up: one run per org per week, six tasks (3 always-on + 3 by theme), every
 * number from SQL or an already-cached service, never an LLM call. The MCP module calls the same
 * public methods as the controller (get_ai_tuneup → getCurrent, run_ai_tuneup_task → refreshTask,
 * decide/complete/skip_ai_tuneup_task → decide/complete/skip, history/settings likewise).
 */
@Injectable()
export class AiTuneupService {
  private readonly logger = new Logger(AiTuneupService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly health: AiTuneupHealthService,
    @Optional() private readonly aiCore?: AiCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---- permissions ---------------------------------------------------------------------------

  /** Owner / admin only (super admin "View tenant" arrives as owner from the guard). */
  assertCanAct(actor: TuneupActor): void {
    if (!this.canAct(actor)) throw new ForbiddenException('Only an owner or admin can run the AI Tune-up');
  }

  canAct(actor: TuneupActor): boolean {
    const r = String(actor?.role || '').toLowerCase();
    return r === 'owner' || r === 'admin' || r === 'super_admin';
  }

  // ---- settings ------------------------------------------------------------------------------

  private async orgRow(orgId: string) {
    const [org] = await this.db
      .select({ id: organizations.id, name: organizationNameSql, settings: organizations.settings })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    return org as { id: string; name: string; settings: Record<string, any> | null };
  }

  async getSettings(orgId: string): Promise<AiTuneupSettings> {
    const org = await this.orgRow(orgId);
    return resolveTuneupSettings(org.settings?.aiTuneup);
  }

  /**
   * Only the given fields change; `recipients` as a list replaces, never merges. Owner/admin.
   * An explicit recipient list is checked against this org's (non-blocked) members: REST and MCP
   * share this method, so neither can point notifications or WhatsApp texts at another org's users.
   */
  async updateSettings(orgId: string, actor: TuneupActor, patch: Partial<AiTuneupSettings>): Promise<AiTuneupSettings> {
    this.assertCanAct(actor);
    const current = await this.getSettings(orgId);
    const next = resolveTuneupSettings({ ...current, ...definedOnly(patch) });
    if (Array.isArray(next.recipients) && next.recipients.length) {
      const members = await this.memberUserIds(orgId, next.recipients);
      const unknown = next.recipients.filter((id) => !members.has(id));
      if (unknown.length) {
        throw new BadRequestException(
          `${unknown.length === 1 ? 'This recipient is' : `${unknown.length} recipients are`} not a member of this workspace: ${unknown.slice(0, 3).join(', ')}${unknown.length > 3 ? ', …' : ''}`,
        );
      }
    }
    await this.writeSettings(orgId, next);
    return next;
  }

  /** The subset of `userIds` that are current, non-blocked members of the org. */
  async memberUserIds(orgId: string, userIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(userIds.filter((id) => typeof id === 'string' && id.trim()))];
    if (!ids.length) return new Set();
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          inArray(organizationMemberships.userId, ids),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    return new Set(rows.map((r) => String(r.userId)));
  }

  private async writeSettings(orgId: string, next: AiTuneupSettings) {
    await this.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ aiTuneup: next })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
  }

  // ---- run + tasks ---------------------------------------------------------------------------

  /**
   * Idempotent under concurrent page open / scheduler / MCP: upsert the run, insert the six task
   * rows, select everything back — one transaction, ON CONFLICT DO NOTHING on both unique keys.
   * The first run pins `anchorWeekStart` so the rotation starts at week 1.
   */
  async ensureCurrentRun(orgId: string, now = new Date()): Promise<{ run: AiTuneupRun; tasks: AiTuneupTask[]; tz: string; settings: AiTuneupSettings }> {
    const [tz, org] = await Promise.all([loadOrgTimezone(this.db, orgId), this.orgRow(orgId)]);
    let settings = resolveTuneupSettings(org.settings?.aiTuneup);
    const weekStart = weekStartKeyFor(now, tz);
    if (!settings.anchorWeekStart) {
      settings = { ...settings, anchorWeekStart: weekStart };
      await this.writeSettings(orgId, settings);
    }
    const weekNo = weekNoFor(weekStart, settings.anchorWeekStart);
    const defs = tasksForWeek(weekNo);
    const result = await this.db.transaction(async (tx) => {
      await tx
        .insert(aiTuneupRuns)
        .values({ organizationId: orgId, weekStart, weekNo })
        .onConflictDoNothing({ target: [aiTuneupRuns.organizationId, aiTuneupRuns.weekStart] });
      const [run] = await tx
        .select()
        .from(aiTuneupRuns)
        .where(and(eq(aiTuneupRuns.organizationId, orgId), eq(aiTuneupRuns.weekStart, weekStart)))
        .limit(1);
      if (!run) throw new Error('AI Tune-up run could not be created');
      await tx
        .insert(aiTuneupTasks)
        .values(defs.map((d) => ({ runId: run.id, organizationId: orgId, key: d.key, kind: d.kind, position: d.position })))
        .onConflictDoNothing({ target: [aiTuneupTasks.runId, aiTuneupTasks.key] });
      const tasks = await tx.select().from(aiTuneupTasks).where(eq(aiTuneupTasks.runId, run.id)).orderBy(aiTuneupTasks.position);
      return { run, tasks };
    });
    return { ...result, tz, settings };
  }

  private async checkContext(orgId: string, tz: string, run: AiTuneupRun, now: Date): Promise<TuneupCheckContext> {
    const [org, usageColumns] = await Promise.all([this.orgRow(orgId), this.health.usageColumns()]);
    const weekStartDate = new Date(`${run.weekStart}T00:00:00.000Z`);
    const aiCore = this.aiCore;
    return {
      orgId,
      tz,
      weekStart: weekStartDate,
      now,
      db: this.db,
      orgSettings: org.settings || {},
      usageColumns,
      nightly: (run.health as AiTuneupHealthSnapshot | null)?.usage ?? null,
      creditsPerUsd: aiCore
        ? await Promise.resolve()
            .then(() => aiCore.estimateCredits(1))
            .catch(() => 0)
        : 0,
      monitoringStats: aiCore
        ? () => aiCore.getMonitoringStats(orgId, new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 10)) as any
        : undefined,
      spendCap: aiCore ? () => aiCore.getSpendCapStatus(orgId) : undefined,
      maxCoreRules: aiCore ? async () => (await aiCore.getRuleImprovementSettings(orgId)).maxCoreRules : undefined,
    };
  }

  /** Run one task's check and persist the findings; auto-close when nothing to do. */
  private async runCheck(task: AiTuneupTask, def: TuneupTaskDef, ctx: TuneupCheckContext): Promise<AiTuneupTask> {
    let findings: AiTuneupFindings;
    try {
      // Stamped with the turn's clock so "stale" compares like with like (tests inject `now`).
      findings = { ...(await def.check(ctx)), computedAt: ctx.now.toISOString() };
    } catch (error) {
      this.logger.warn(`Tune-up check ${def.key} failed for org ${ctx.orgId}: ${error instanceof Error ? error.message : error}`);
      findings = {
        computedAt: ctx.now.toISOString(),
        severity: 'watch',
        nothingToDo: false,
        summary: ['This check could not be computed; try Refresh later.'],
        numbers: {},
        items: [],
      };
    }
    const set: Partial<AiTuneupTask> = { findings, updatedAt: new Date() };
    if (findings.nothingToDo && task.status === 'pending') {
      set.status = 'nothing_to_do';
      set.doneBy = 'system';
      set.doneAt = new Date();
    } else if (!findings.nothingToDo && task.status === 'nothing_to_do') {
      // Data changed during the week: the card comes back.
      set.status = 'pending';
      set.doneBy = null;
      set.doneAt = null;
    }
    const [row] = await this.db.update(aiTuneupTasks).set(set).where(eq(aiTuneupTasks.id, task.id)).returning();
    return row ?? { ...task, ...set };
  }

  private isStale(task: AiTuneupTask, now: Date): boolean {
    const at = task.findings?.computedAt ? Date.parse(task.findings.computedAt) : 0;
    return !at || now.getTime() - at > STALE_MS;
  }

  private view(task: AiTuneupTask): TuneupTaskView {
    const def = AI_TUNEUP_TASKS_BY_KEY[task.key];
    const d = def ? describeTask(def) : null;
    return {
      id: task.id,
      key: task.key,
      kind: task.kind,
      position: task.position,
      status: task.status,
      estimatedMinutes: d?.estimatedMinutes ?? 0,
      title: d?.title ?? task.key,
      why: d?.why ?? '',
      nightly: !!d?.nightly,
      ownerPart: d?.ownerPart ?? null,
      mcpTools: d?.mcpTools ?? [],
      steps: d?.steps ?? [],
      autoCloseWhen: d?.autoCloseWhen ?? '',
      findings: task.findings || {},
      decision: task.decision ?? null,
      result: task.result ?? null,
      doneBy: task.doneBy ?? null,
      doneAt: task.doneAt ?? null,
      runStartedAt: task.runStartedAt ?? null,
    };
  }

  /**
   * The page / get_ai_tuneup payload. Non-nightly checks run when older than 10 minutes (or on
   * refresh); nightly tasks only show the scheduler's snapshot. No LLM, no usage-log aggregation.
   */
  async getCurrent(orgId: string, actor: TuneupActor, opts: { refresh?: boolean; week?: number } = {}, now = new Date()) {
    if (opts.week) return this.preview(orgId, opts.week);
    const { run, tasks, tz, settings } = await this.ensureCurrentRun(orgId, now);
    const ctx = await this.checkContext(orgId, tz, run, now);
    const refreshed: AiTuneupTask[] = [];
    for (const task of tasks) {
      const def = AI_TUNEUP_TASKS_BY_KEY[task.key];
      const open = !CLOSED.includes(task.status) || task.status === 'nothing_to_do';
      if (def && !def.nightly && open && (opts.refresh || this.isStale(task, now))) {
        refreshed.push(await this.runCheck(task, def, ctx));
      } else if (def?.nightly && !task.findings?.computedAt) {
        // First look at a nightly task: show the snapshot-less placeholder once, without aggregating.
        refreshed.push(await this.runCheck(task, def, ctx));
      } else {
        refreshed.push(task);
      }
    }
    const [tiles, carryOver, mcpConnected, org] = await Promise.all([
      this.health.tiles(orgId, run.health as AiTuneupHealthSnapshot, now),
      this.carryOver(orgId, run.id),
      this.mcpConnected(orgId),
      this.orgRow(orgId),
    ]);
    const weekLabel = weekLabelFor(run.weekNo);
    return {
      run: { id: run.id, status: run.status, notifiedAt: run.notifiedAt, remindedAt: run.remindedAt, completedAt: run.completedAt, agentRuns: run.agentRuns },
      weekNo: run.weekNo,
      weekLabel,
      weekStart: run.weekStart,
      weekEnd: weekEndKeyFor(run.weekStart),
      timezone: tz,
      health: tiles,
      healthComputedAt: run.healthComputedAt,
      tasks: refreshed.map((t) => this.view(t)),
      carryOver,
      guide: AI_TUNEUP_GUIDE,
      prompt: buildTuneupPrompt(org.name, run.weekNo, weekLabel),
      mcpConnected,
      canAct: this.canAct(actor),
      settings,
    };
  }

  /** Catalogue shape of another rotation week; no checks, nothing persisted. */
  async preview(orgId: string, weekNo: number) {
    const w = Math.min(4, Math.max(1, Math.floor(weekNo)));
    const settings = await this.getSettings(orgId);
    return {
      preview: true,
      weekNo: w,
      weekLabel: weekLabelFor(w),
      tasks: tasksForWeek(w).map((d) => ({ ...describeTask(d), status: 'preview' })),
      settings,
    };
  }

  /** Tasks left open in the previous week's run. */
  private async carryOver(orgId: string, currentRunId: string) {
    const rows = await this.db
      .select({ key: aiTuneupTasks.key, status: aiTuneupTasks.status, weekStart: aiTuneupRuns.weekStart })
      .from(aiTuneupTasks)
      .innerJoin(aiTuneupRuns, eq(aiTuneupRuns.id, aiTuneupTasks.runId))
      .where(
        and(
          eq(aiTuneupTasks.organizationId, orgId),
          sql`${aiTuneupTasks.runId} <> ${currentRunId}`,
          inArray(aiTuneupTasks.status, ['pending', 'in_progress']),
          sql`${aiTuneupRuns.weekStart} >= (CURRENT_DATE - 14)`,
        ),
      )
      .orderBy(desc(aiTuneupRuns.weekStart))
      .limit(12);
    return rows;
  }

  /** An AI counts as connected once an MCP key has made a real call in the last 30 days. */
  private async mcpConnected(orgId: string): Promise<boolean> {
    const rows = (await this.db.execute(sql`
      SELECT 1 FROM mcp_api_keys
      WHERE organization_id = ${orgId} AND revoked_at IS NULL AND last_used_at >= now() - interval '30 days'
      LIMIT 1`)) as unknown as unknown[];
    return rows.length > 0;
  }

  private async taskRow(orgId: string, key: string, now: Date) {
    const def = AI_TUNEUP_TASKS_BY_KEY[key];
    if (!def) throw new BadRequestException(`Unknown Tune-up task "${key}"`);
    const { run, tasks, tz } = await this.ensureCurrentRun(orgId, now);
    const task = tasks.find((t) => t.key === key);
    if (!task) throw new BadRequestException(`"${def.title}" is not on this week's Tune-up (week ${run.weekNo})`);
    return { def, run, task, tz };
  }

  /** Spend-cap headroom the agent quotes before any costly tool. */
  async spendCapHeadroom(orgId: string) {
    if (!this.aiCore) return { dailyCapUsd: null, spentTodayUsd: null, remainingUsd: null, pausedAt: null };
    const s = await this.aiCore.getSpendCapStatus(orgId).catch(() => null);
    if (!s) return { dailyCapUsd: null, spentTodayUsd: null, remainingUsd: null, pausedAt: null };
    return {
      dailyCapUsd: s.dailySpendCapUsd,
      spentTodayUsd: Math.round(s.spentTodayUsd * 10000) / 10000,
      remainingUsd: s.dailySpendCapUsd != null ? Math.max(0, Math.round((s.dailySpendCapUsd - s.spentTodayUsd) * 10000) / 10000) : null,
      pausedAt: s.pausedAt,
    };
  }

  /**
   * Re-run a non-nightly check, mark the task in progress and open the mcpCalls window. Via MCP
   * also counts an agent run. Owner/admin only.
   */
  async refreshTask(orgId: string, key: string, actor: TuneupActor, now = new Date()) {
    this.assertCanAct(actor);
    const { def, run, task, tz } = await this.taskRow(orgId, key, now);
    let fresh = task;
    if (!def.nightly) {
      const ctx = await this.checkContext(orgId, tz, run, now);
      fresh = await this.runCheck(task, def, ctx);
    }
    const set: Partial<AiTuneupTask> = { updatedAt: now };
    if (fresh.status === 'pending') set.status = 'in_progress';
    if (!fresh.runStartedAt || actor.via === 'mcp') set.runStartedAt = now;
    const [row] = await this.db.update(aiTuneupTasks).set(set).where(eq(aiTuneupTasks.id, fresh.id)).returning();
    if (actor.via === 'mcp') {
      await this.db
        .update(aiTuneupRuns)
        .set({ agentRuns: sql`${aiTuneupRuns.agentRuns} + 1`, updatedAt: now })
        .where(eq(aiTuneupRuns.id, run.id));
    }
    return {
      task: this.view(row ?? fresh),
      findings: (row ?? fresh).findings,
      steps: def.steps,
      ownerPart: def.ownerPart,
      mcpTools: def.mcpTools,
      estimatedMinutes: def.estimatedMinutes,
      spendCapHeadroom: await this.spendCapHeadroom(orgId),
    };
  }

  /** Store the owner's decision; choice keys are validated against the catalogue. Owner/admin. */
  async decide(orgId: string, key: string, input: TuneupDecisionInput, actor: TuneupActor, now = new Date()) {
    this.assertCanAct(actor);
    const { def, task } = await this.taskRow(orgId, key, now);
    if (!def.ownerPart) throw new BadRequestException(`"${def.title}" has no owner decision; complete it directly`);
    const allowed = new Set(def.ownerPart.choices.map((c) => c.key));
    const choiceKey = String(input?.choiceKey || '').trim();
    if (!allowed.has(choiceKey)) {
      throw new BadRequestException(`choiceKey must be one of: ${[...allowed].join(', ')}`);
    }
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length && !def.ownerPart.perItem) throw new BadRequestException(`"${def.title}" takes one choice, not per-item choices`);
    const max = def.ownerPart.maxItems ?? 15;
    if (items.length > max) throw new BadRequestException(`At most ${max} items can be decided for "${def.title}"`);
    for (const it of items) {
      if (!it || typeof it.id !== 'string' || !it.id.trim()) throw new BadRequestException('Every item needs an id');
      if (!allowed.has(String(it.choiceKey))) throw new BadRequestException(`Item ${it.id}: choiceKey must be one of: ${[...allowed].join(', ')}`);
    }
    const decision: AiTuneupDecision = {
      choiceKey,
      note: input.note ? String(input.note).slice(0, 1000) : null,
      items: items.map((it) => ({ id: it.id.trim(), choiceKey: String(it.choiceKey) })),
      byUserId: actor.userId ?? null,
      via: actor.via,
      at: now.toISOString(),
    };
    const [row] = await this.db
      .update(aiTuneupTasks)
      .set({ decision, status: CLOSED.includes(task.status) ? task.status : 'in_progress', updatedAt: now })
      .where(eq(aiTuneupTasks.id, task.id))
      .returning();
    return this.view(row ?? task);
  }

  /**
   * A task may close without a stored decision when its question does not apply this week
   * (findings.decisionNeeded === false), when the owner's work is recorded elsewhere — label rows
   * are saved one by one through PATCH /ai/mistakes/:id, so label_mistakes never has a decision —
   * or when the findings show progress already made.
   */
  private decisionRequired(def: TuneupTaskDef, task: AiTuneupTask): boolean {
    if (!def.ownerPart || task.decision) return false;
    if (def.key === 'label_mistakes') return false;
    const f = task.findings || {};
    if (f.decisionNeeded === false) return false;
    if (f.nothingToDo) return false;
    if ((f.progress?.done ?? 0) > 0) return false;
    return true;
  }

  /**
   * Close a task. Refuses when the task needs an owner decision that was never recorded. The list
   * of MCP tools called is read from mcp_audit_logs (never from the agent's own text).
   */
  async complete(orgId: string, key: string, input: { summary?: string }, actor: TuneupActor, now = new Date()) {
    this.assertCanAct(actor);
    const { def, run, task } = await this.taskRow(orgId, key, now);
    if (this.decisionRequired(def, task)) {
      throw new BadRequestException("Record the owner's decision first (decide_ai_tuneup_task)");
    }
    const mcpCalls = actor.via === 'mcp' ? await this.auditCalls(orgId, actor.apiKeyId ?? null, task.runStartedAt) : [];
    const result: AiTuneupResult = {
      summary: String(input?.summary || '').trim().slice(0, 2000),
      mcpCalls,
      at: now.toISOString(),
    };
    const [row] = await this.db
      .update(aiTuneupTasks)
      .set({ status: 'done', result, doneBy: actor.via === 'mcp' ? 'agent' : 'user', doneAt: now, updatedAt: now })
      .where(eq(aiTuneupTasks.id, task.id))
      .returning();
    await this.closeRunIfFinished(run.id, now);
    return this.view(row ?? task);
  }

  /** Owner/admin skips a task with a reason. */
  async skip(orgId: string, key: string, reason: string, actor: TuneupActor, now = new Date()) {
    this.assertCanAct(actor);
    const { run, task } = await this.taskRow(orgId, key, now);
    const result: AiTuneupResult = { summary: `Skipped: ${String(reason || '').trim().slice(0, 500)}`, mcpCalls: [], at: now.toISOString() };
    const [row] = await this.db
      .update(aiTuneupTasks)
      .set({ status: 'skipped', result, doneBy: actor.via === 'mcp' ? 'agent' : 'user', doneAt: now, updatedAt: now })
      .where(eq(aiTuneupTasks.id, task.id))
      .returning();
    await this.closeRunIfFinished(run.id, now);
    return this.view(row ?? task);
  }

  private async auditCalls(orgId: string, apiKeyId: string | null, since: Date | null) {
    if (!apiKeyId || !since) return [];
    const rows = (await this.db.execute(sql`
      SELECT tool_name, count(*)::int AS count FROM mcp_audit_logs
      WHERE organization_id = ${orgId} AND api_key_id = ${apiKeyId} AND created_at >= ${since.toISOString()}::timestamptz
      GROUP BY tool_name ORDER BY 2 DESC LIMIT 50`)) as unknown as Array<{ tool_name: string; count: number }>;
    return rows.map((r) => ({ tool: r.tool_name, count: Number(r.count) }));
  }

  private async closeRunIfFinished(runId: string, now: Date) {
    const open = await this.db
      .select({ id: aiTuneupTasks.id })
      .from(aiTuneupTasks)
      .where(and(eq(aiTuneupTasks.runId, runId), inArray(aiTuneupTasks.status, ['pending', 'in_progress'])))
      .limit(1);
    if (open.length) return;
    await this.db.update(aiTuneupRuns).set({ status: 'done', completedAt: now, updatedAt: now }).where(eq(aiTuneupRuns.id, runId));
  }

  /** Past runs with task counts and the health snapshot. */
  async history(orgId: string, weeks = 8) {
    const limit = Math.min(52, Math.max(1, Math.floor(weeks) || 8));
    const runs = await this.db
      .select()
      .from(aiTuneupRuns)
      .where(eq(aiTuneupRuns.organizationId, orgId))
      .orderBy(desc(aiTuneupRuns.weekStart))
      .limit(limit);
    if (!runs.length) return { runs: [] };
    const tasks = await this.db
      .select({ runId: aiTuneupTasks.runId, key: aiTuneupTasks.key, status: aiTuneupTasks.status, doneBy: aiTuneupTasks.doneBy })
      .from(aiTuneupTasks)
      .where(inArray(aiTuneupTasks.runId, runs.map((r) => r.id)));
    return {
      runs: runs.map((r) => {
        const mine = tasks.filter((t) => t.runId === r.id);
        const count = (s: AiTuneupTaskStatus) => mine.filter((t) => t.status === s).length;
        return {
          id: r.id,
          weekStart: r.weekStart,
          weekEnd: weekEndKeyFor(r.weekStart),
          weekNo: r.weekNo,
          weekLabel: weekLabelFor(r.weekNo),
          status: r.status,
          done: count('done'),
          skipped: count('skipped'),
          nothingToDo: count('nothing_to_do'),
          open: count('pending') + count('in_progress'),
          byAgent: mine.filter((t) => t.doneBy === 'agent').length,
          agentRuns: r.agentRuns,
          health: (r.health as AiTuneupHealthSnapshot)?.tiles ?? [],
          healthComputedAt: r.healthComputedAt,
          notifiedAt: r.notifiedAt,
          completedAt: r.completedAt,
          tasks: mine.map((t) => ({ key: t.key, status: t.status, doneBy: t.doneBy })),
        };
      }),
    };
  }

  /** Copy-prompt text for the card. */
  async prompt(orgId: string, now = new Date()) {
    const [{ run }, org, mcpConnected] = await Promise.all([this.ensureCurrentRun(orgId, now), this.orgRow(orgId), this.mcpConnected(orgId)]);
    return { prompt: buildTuneupPrompt(org.name, run.weekNo, weekLabelFor(run.weekNo)), mcpConnected, weekNo: run.weekNo };
  }

  // ---- used by the scheduler -----------------------------------------------------------------

  /** Write the nightly snapshot to the current run and refresh the nightly tasks' findings. */
  async applyNightlySnapshot(orgId: string, snapshot: AiTuneupHealthSnapshot, now = new Date()) {
    const { run, tasks, tz } = await this.ensureCurrentRun(orgId, now);
    const tiles = await this.health.tiles(orgId, snapshot, now);
    const health: AiTuneupHealthSnapshot = { ...snapshot, tiles };
    const [updated] = await this.db
      .update(aiTuneupRuns)
      .set({ health, healthComputedAt: now, updatedAt: now })
      .where(eq(aiTuneupRuns.id, run.id))
      .returning();
    const ctx = await this.checkContext(orgId, tz, updated ?? { ...run, health }, now);
    for (const task of tasks) {
      const def = AI_TUNEUP_TASKS_BY_KEY[task.key];
      if (def?.nightly && !CLOSED.includes(task.status)) await this.runCheck(task, def, ctx);
    }
    return updated ?? run;
  }

  /** Counts the scheduler uses for the notification text and the reminder rule. */
  async progress(runId: string) {
    const tasks = await this.db.select({ status: aiTuneupTasks.status }).from(aiTuneupTasks).where(eq(aiTuneupTasks.runId, runId));
    const closed = tasks.filter((t) => CLOSED.includes(t.status)).length;
    const passed = tasks.filter((t) => t.status === 'nothing_to_do').length;
    return { total: tasks.length, closed, passed, needDecision: tasks.length - passed, share: tasks.length ? closed / tasks.length : 0 };
  }

  async markNotified(runId: string, field: 'notifiedAt' | 'remindedAt', now = new Date()) {
    await this.db
      .update(aiTuneupRuns)
      .set({ [field]: now, updatedAt: now })
      .where(eq(aiTuneupRuns.id, runId));
  }
}
