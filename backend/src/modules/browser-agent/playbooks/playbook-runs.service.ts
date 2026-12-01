import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  browserPlaybookRuns,
  organizationMemberships,
} from '../../../core/database/schema/index.js';
import { MCP_TOOLS } from '../../mcp/mcp-tools.catalog.js';
import type { McpActor } from '../../mcp/mcp-tool.util.js';
import {
  withApprovedHold,
  withHumanAction,
} from '../../mcp/mcp-call-context.js';
import { webMcpScopesForRole } from '../../mcp/webmcp.util.js';
import {
  resolveActorKind,
  textRef,
  type Tier,
} from '../../ai-employees/contracts.js';
import {
  HOLD_DECIDED_EVENT,
  HoldsService,
  argsHashOf,
  type HoldDecidedEvent,
} from '../../ai-employees/holds/holds.service.js';
import { RunEngineService } from '../../ai-employees/engine/run-engine.service.js';
import { AiEmployeesV2FlagService } from '../../ai-employees/ai-employees-v2-flag.service.js';
import { toolTier } from '../../ai-employees/policy/tiers.js';
import { PLAYBOOKS, playbookByKey } from './index.js';
import type {
  Playbook,
  PlaybookCheck,
  PlaybookCtx,
  PlaybookRunState,
  PlaybookStep,
} from './playbook.types.js';
import {
  BROWSER_TASK_STATUS_TOOL,
  BROWSER_TASK_TOOL,
  HAND_OVER_TEXT,
  computeProgress,
  desktopGoal,
  missingRequired,
  nextMoveFor,
  roleMayRun,
  stepInput,
} from './playbook-engine.util.js';
import {
  BROWSER_HANDS_FLAG,
  DEVICE_GATE_READY,
} from '../../ai-employees/device/device.constants.js';
import { isModuleOn, orgModule } from '../../admin/org-modules.registry.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';

/** How a tool is called: `McpExecutorService.call` (set by the controller on boot; no import cycle). */
export type PlaybookToolCaller = (
  actor: McpActor,
  name: string,
  args: Record<string, unknown>,
) => Promise<{
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}>;

type RunRow = typeof browserPlaybookRuns.$inferSelect;
type Via = 'web' | 'app' | 'mcp' | 'agent';
export type StepOp = 'run' | 'done' | 'skip';

const TOOL_NAMES = new Set(MCP_TOOLS.map((t) => t.name));
const LOG_MAX = 40;

/** A person, not a model: the page or app button. */
export function isPersonActor(actor: McpActor): boolean {
  const kind = resolveActorKind(actor);
  return kind === 'human' || kind === 'super_admin';
}

/** The actor a person's own tap runs as (same scopes as their role; settings for the fixed tools). */
export function personActor(input: {
  organizationId: string;
  userId: string;
  role: string;
  grantedPermissions?: string[];
}): McpActor {
  const scopes = webMcpScopesForRole(input.role, true);
  return {
    organizationId: input.organizationId,
    userId: input.userId,
    role: input.role,
    grantedPermissions: input.grantedPermissions ?? [],
    // The playbooks call a fixed list of tools; each tool still checks the role itself
    // (managers connect WhatsApp numbers in the app too).
    scopes: scopes.includes('*')
      ? ['*']
      : [...scopes, 'settings.read', 'settings.write'],
    apiKeyId: '',
    clientType: 'dashboard',
    kind: 'human',
  };
}

@Injectable()
export class PlaybookRunsService {
  private readonly logger = new Logger(PlaybookRunsService.name);
  private caller: PlaybookToolCaller | null = null;

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly holds?: HoldsService,
    @Optional() private readonly runEngine?: RunEngineService,
    @Optional() private readonly v2Flag?: AiEmployeesV2FlagService,
  ) {}

  setToolCaller(caller: PlaybookToolCaller) {
    this.caller = caller;
  }

  private get db() {
    return this.database.db;
  }

  /* ---------- tool calls ---------- */

  private async call(
    actor: McpActor,
    tool: string,
    args: Record<string, unknown>,
    opts: { person?: boolean; approvedHoldId?: string } = {},
  ): Promise<
    { ok: true; data: any } | { ok: false; error: string; policy?: unknown }
  > {
    if (!this.caller)
      return {
        ok: false,
        error: 'Setup helpers are starting; try again in a moment.',
      };
    let run = () => this.caller!(actor, tool, args);
    if (opts.person) {
      const inner = run;
      run = () => withHumanAction(actor.userId, inner);
    }
    if (opts.approvedHoldId) {
      const inner = run;
      run = () => withApprovedHold(opts.approvedHoldId!, inner);
    }
    const res = await run();
    const data = res?.structuredContent ?? {};
    if (res?.isError) {
      return {
        ok: false,
        error:
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Tool failed',
        policy: data.policy,
      };
    }
    return { ok: true, data };
  }

  private toolAvailable(name: string) {
    // The WS8 browser helper runs only while the code switch is on (DEVICE_GATE_READY, on since
    // the v2 gate handles the extension kind); with it off desktop helpers say "unavailable".
    if (name === BROWSER_TASK_TOOL && !DEVICE_GATE_READY) return false;
    return TOOL_NAMES.has(name);
  }

  /**
   * The browser helper for this org: the code switch, AI Employees v2, the registered browserHands
   * module and the org's own Browser hands switch (the same four the gate asks for). Off, or a
   * failed read: desktop helpers say "unavailable" and the person does the steps.
   */
  private async browserHelperOn(organizationId: string): Promise<boolean> {
    if (!this.toolAvailable(BROWSER_TASK_TOOL)) return false;
    try {
      const settings = await orgSettingsCached(
        this.database.db,
        organizationId,
      );
      const v2On = this.v2Flag
        ? await this.v2Flag.isOn(organizationId)
        : !!orgModule('aiEmployeesV2') && isModuleOn(settings, 'aiEmployeesV2');
      if (!v2On) return false;
      const bh = (settings?.browserHands ?? {}) as { enabled?: unknown };
      return (
        !!orgModule(BROWSER_HANDS_FLAG) &&
        isModuleOn(settings, BROWSER_HANDS_FLAG) &&
        bh.enabled === true
      );
    } catch {
      return false;
    }
  }

  /* ---------- runs ---------- */

  private assertMay(actor: McpActor, p: Playbook) {
    if (!roleMayRun(p, actor.role) && !actor.superAdmin) {
      throw new ForbiddenException(
        `Only ${p.roles.join(', ')} can run "${p.title}".`,
      );
    }
  }

  private async activeRow(org: string, key: string): Promise<RunRow | null> {
    const [row] = await this.db
      .select()
      .from(browserPlaybookRuns)
      .where(
        and(
          eq(browserPlaybookRuns.organizationId, org),
          eq(browserPlaybookRuns.playbookKey, key),
          eq(browserPlaybookRuns.status, 'active'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  private async rowById(org: string, runId: string): Promise<RunRow> {
    const [row] = await this.db
      .select()
      .from(browserPlaybookRuns)
      .where(
        and(
          eq(browserPlaybookRuns.organizationId, org),
          eq(browserPlaybookRuns.id, runId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Setup helper run not found');
    return row;
  }

  private stateOf(row: RunRow): PlaybookRunState {
    return row.state ?? {};
  }

  private async saveState(
    row: RunRow,
    state: PlaybookRunState,
    extra: Partial<RunRow> = {},
  ) {
    const log = (state.log ?? []).slice(-LOG_MAX);
    const [saved] = await this.db
      .update(browserPlaybookRuns)
      .set({
        state: { ...state, log },
        updatedAt: new Date(),
        ...extra,
      })
      .where(eq(browserPlaybookRuns.id, row.id))
      .returning();
    return saved ?? row;
  }

  private logEvent(
    state: PlaybookRunState,
    stepId: string,
    event: string,
    detail?: string,
  ) {
    state.log = [
      ...(state.log ?? []),
      {
        at: new Date().toISOString(),
        stepId,
        event,
        ...(detail ? { detail: detail.slice(0, 300) } : {}),
      },
    ];
  }

  /** Every playbook this person may run, with the org's latest run of each. */
  async list(actor: McpActor) {
    const rows = await this.db
      .select()
      .from(browserPlaybookRuns)
      .where(eq(browserPlaybookRuns.organizationId, actor.organizationId))
      .orderBy(desc(browserPlaybookRuns.updatedAt))
      .limit(200);
    const latest = new Map<string, RunRow>();
    for (const r of rows)
      if (!latest.has(r.playbookKey)) latest.set(r.playbookKey, r);
    const browserHelper = await this.browserHelperOn(actor.organizationId);
    return {
      browserHelperAvailable: browserHelper,
      items: PLAYBOOKS.filter(
        (p) => roleMayRun(p, actor.role) || actor.superAdmin,
      ).map((p) => {
        const r = latest.get(p.key);
        return {
          key: p.key,
          title: p.title,
          summary: p.summary,
          surface: p.surface,
          guideOnly: p.guideOnly === true,
          needsExtension: p.surface === 'desktop',
          available: p.surface === 'phone' || browserHelper,
          settingsPage: p.settingsPage ?? null,
          startUrl: p.startUrl,
          steps: p.steps.map((s) => ({
            id: s.id,
            title: s.title,
            humanOnly: s.humanOnly ?? null,
            optional: s.optional === true,
          })),
          lastRun: r
            ? {
                runId: r.id,
                status: r.status,
                currentStep: r.currentStep,
                updatedAt: r.updatedAt.toISOString(),
                finishedAt: r.finishedAt?.toISOString() ?? null,
              }
            : null,
        };
      }),
    };
  }

  /** Start a playbook, or resume the org's active run of it (any device). */
  async start(
    actor: McpActor,
    key: string,
    opts: { via: Via; userId?: string | null } = { via: 'web' },
  ) {
    const p = playbookByKey(key);
    if (!p)
      throw new BadRequestException(
        `Unknown setup helper "${key}". Use list_browser_playbooks.`,
      );
    this.assertMay(actor, p);
    let row = await this.activeRow(actor.organizationId, p.key);
    if (!row) {
      await this.db
        .insert(browserPlaybookRuns)
        .values({
          organizationId: actor.organizationId,
          userId: actor.userId || null,
          playbookKey: p.key,
          status: 'active',
          state: {
            collected: {},
            marked: {},
            log: [
              {
                at: new Date().toISOString(),
                stepId: '-',
                event: 'started',
                detail: opts.via,
              },
            ],
          },
          startedVia: opts.via,
          startedByKind: resolveActorKind(actor),
        })
        .onConflictDoNothing();
      row = await this.activeRow(actor.organizationId, p.key);
      if (!row)
        throw new BadRequestException('Could not start the setup helper');
    }
    if (p.surface === 'desktop' && !this.stateOf(row).browserTaskId) {
      row = await this.requestBrowserTask(actor, p, row, opts.userId ?? null);
    }
    return this.view(actor, row.id, { via: opts.via });
  }

  async activeRunId(actor: McpActor, key: string): Promise<string | null> {
    return (await this.activeRow(actor.organizationId, key))?.id ?? null;
  }

  async stop(actor: McpActor, runId: string) {
    const row = await this.rowById(actor.organizationId, runId);
    const p = playbookByKey(row.playbookKey);
    if (p) this.assertMay(actor, p);
    if (row.status !== 'active') return this.view(actor, runId);
    const state = this.stateOf(row);
    this.logEvent(state, '-', 'stopped', resolveActorKind(actor));
    await this.saveState(row, state, {
      status: 'stopped',
      finishedAt: new Date(),
    });
    return this.view(actor, runId);
  }

  /**
   * The run as it is now: re-runs every done-check (progress is never taken from a client), keeps
   * what the checks collected, and saves the current step. `display` carries the QR while the scan
   * step is current (web and app only; MCP callers get it from get_whatsapp_qr).
   */
  async view(
    actor: McpActor,
    runId: string,
    opts: { via?: Via; input?: Record<string, unknown> } = {},
  ) {
    let row = await this.rowById(actor.organizationId, runId);
    const p = playbookByKey(row.playbookKey);
    if (!p) throw new NotFoundException('This setup helper no longer exists');
    this.assertMay(actor, p);
    const state = this.stateOf(row);
    const ctx: PlaybookCtx = {
      collected: { ...(state.collected ?? {}) },
      input: opts.input ?? {},
    };

    const cache = new Map<string, Promise<{ ok: boolean; data?: any }>>();
    const runCheck = async (c: PlaybookCheck): Promise<boolean | null> => {
      const args = c.args ? c.args(ctx) : {};
      const k = `${c.tool}:${JSON.stringify(args)}`;
      if (!cache.has(k))
        cache.set(
          k,
          this.call(actor, c.tool, args).catch(() => ({ ok: false })),
        );
      const res = await cache.get(k)!;
      if (!res.ok) return null;
      if (c.collect) Object.assign(ctx.collected, c.collect(res.data, ctx));
      try {
        return c.passed(res.data, ctx) === true;
      } catch {
        return null;
      }
    };

    const checks: Record<string, boolean | null> = {};
    if (row.status === 'active') {
      for (const s of p.steps)
        if (s.check) checks[s.id] = await runCheck(s.check);
    }
    const finalPassed =
      row.status === 'active' && p.finalCheck
        ? await runCheck(p.finalCheck)
        : null;
    const progress = computeProgress(p, checks, state.marked, finalPassed);

    // Persist what changed: collected values, current step, done.
    const collectedChanged =
      JSON.stringify(ctx.collected) !== JSON.stringify(state.collected ?? {});
    const nowDone = row.status === 'active' && progress.done;
    if (
      row.status === 'active' &&
      (collectedChanged ||
        nowDone ||
        row.currentStep !== progress.currentStepId)
    ) {
      state.collected = ctx.collected;
      if (nowDone) this.logEvent(state, '-', 'done');
      row = await this.saveState(row, state, {
        currentStep: progress.currentStepId,
        ...(nowDone ? { status: 'done' as const, finishedAt: new Date() } : {}),
      });
    }

    const current =
      p.steps.find((s) => s.id === progress.currentStepId) ?? null;
    let display: Record<string, unknown> | null = null;
    if (row.status === 'active' && current?.show && opts.via !== 'mcp') {
      const args = current.show.args(ctx);
      if (args) {
        const res = await this.call(actor, current.show.tool, args);
        display = res.ok
          ? pickDisplay(res.data)
          : { ready: false, message: res.error };
      }
    }

    let browserTask: Record<string, unknown> | null = null;
    if (p.surface === 'desktop') {
      const taskId = this.stateOf(row).browserTaskId;
      if (!(await this.browserHelperOn(actor.organizationId))) {
        browserTask = {
          status: 'unavailable',
          message:
            'The browser helper (Leadhood Capture side panel) is not switched on for this organization. Do the steps yourself; each one turns green when Leadhood sees it done.',
        };
      } else if (taskId) {
        const res = await this.call(actor, BROWSER_TASK_STATUS_TOOL, {
          taskId,
        });
        browserTask = res.ok
          ? {
              taskId,
              status: res.data?.status ?? null,
              result: res.data?.result ?? null,
            }
          : { taskId, status: 'unknown', message: res.error };
      }
    }

    const fresh = this.stateOf(row);
    return {
      runId: row.id,
      key: p.key,
      title: p.title,
      summary: p.summary,
      surface: p.surface,
      guideOnly: p.guideOnly === true,
      status: row.status,
      startedVia: row.startedVia,
      startedAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      currentStepId: row.status === 'active' ? progress.currentStepId : null,
      steps: p.steps.map((s) => {
        const sp = progress.steps.find((x) => x.id === s.id)!;
        return {
          id: s.id,
          title: s.title,
          help: s.help,
          kind: s.kind,
          next: nextMoveFor(s),
          humanOnly: s.humanOnly ?? null,
          handOver: s.humanOnly ? HAND_OVER_TEXT[s.humanOnly] : null,
          approveEach: s.approveEach === true,
          optional: s.optional === true,
          link:
            s.link ??
            (s.linkFrom && typeof fresh.collected?.[s.linkFrom] === 'string'
              ? fresh.collected[s.linkFrom]
              : null),
          fields: (s.fields ?? []).map((f) => ({
            key: f.key,
            label: f.label,
            kind: f.kind,
            required: f.required === true,
            placeholder: f.placeholder ?? null,
            options: f.options ?? null,
          })),
          savesSecret: s.secret ? s.secret.saveAs : null,
          ownerHold: s.action?.ownerHold === true,
          status: row.status === 'done' ? 'done' : sp.status,
          checked: sp.check,
          holds: (fresh.holds ?? []).filter((h) => h.stepId === s.id),
        };
      }),
      collected: publicCollected(fresh.collected ?? {}),
      display,
      browserTask,
      lastError: fresh.lastError ?? null,
      log: (fresh.log ?? []).slice(-15),
    };
  }

  /**
   * Do the current step: `run` an action (owner holds for an AI caller when the step says so),
   * `done` for a person's step (its check must pass when it has one), `skip` for an optional one.
   * A secret is accepted only from a person; it goes straight to its save tool and is never kept.
   */
  async doStep(
    actor: McpActor,
    runId: string,
    stepId: string,
    opts: { op: StepOp; input?: Record<string, unknown>; via: Via },
  ) {
    let row = await this.rowById(actor.organizationId, runId);
    const p = playbookByKey(row.playbookKey);
    if (!p) throw new NotFoundException('This setup helper no longer exists');
    this.assertMay(actor, p);
    if (row.status !== 'active')
      throw new BadRequestException(
        `This setup helper is ${row.status}. Start it again to redo it.`,
      );
    const step = p.steps.find((s) => s.id === stepId);
    if (!step) throw new BadRequestException(`Unknown step "${stepId}"`);
    const person = isPersonActor(actor) && opts.via !== 'mcp';
    const { input, refusedSecrets } = stepInput(step, opts.input, person);
    if (refusedSecrets.length) {
      throw new ForbiddenException(
        `${refusedSecrets.join(', ')}: keys and tokens are typed by a person on the Leadhood page or app (or "Save this key" in the side panel). The AI never sees them.`,
      );
    }
    const state = this.stateOf(row);
    state.marked = { ...(state.marked ?? {}) };
    state.lastError = null;
    const ctx: PlaybookCtx = {
      collected: { ...(state.collected ?? {}) },
      input,
    };

    if (opts.op === 'skip') {
      if (!step.optional)
        throw new BadRequestException('Only optional steps can be skipped');
      state.marked[step.id] = 'skipped';
      this.logEvent(state, step.id, 'skipped');
      await this.saveState(row, state);
      return this.view(actor, runId, { via: opts.via });
    }

    if (opts.op === 'done') {
      if (step.kind === 'action')
        throw new BadRequestException('This step runs with "run", not "done"');
      if (!step.check) {
        state.marked[step.id] = 'done';
        this.logEvent(
          state,
          step.id,
          'marked_done',
          person ? 'person' : resolveActorKind(actor),
        );
        await this.saveState(row, state);
      }
      // A step with a check turns green only when Leadhood sees it done.
      const v = await this.view(actor, runId, { via: opts.via, input });
      const s = v.steps.find((x) => x.id === step.id);
      if (step.check && s?.status !== 'done') {
        return {
          ...v,
          lastError:
            `Not done yet: ${step.title}. ${step.humanOnly ? HAND_OVER_TEXT[step.humanOnly] : ''}`.trim(),
        };
      }
      return v;
    }

    // op === 'run'
    if (step.kind === 'browser') {
      row = await this.requestBrowserTask(actor, p, row, null, true);
      return this.view(actor, runId, { via: opts.via });
    }
    if (step.kind !== 'action' || !step.action) {
      throw new BadRequestException(
        step.humanOnly
          ? `A person does this step: ${HAND_OVER_TEXT[step.humanOnly]}`
          : 'Nothing to run on this step; mark it done when it is.',
      );
    }
    const missing = missingRequired(step, input);
    if (missing.length)
      throw new BadRequestException(`Fill in: ${missing.join(', ')}`);
    const calls = step.action.calls(ctx).filter((c) => c.args(ctx) !== null);
    if (!calls.length)
      throw new BadRequestException('Nothing to do with these values');

    // Owner decision 2026-11-10: an AI never invites, changes roles or upgrades the plan directly.
    if (step.action.ownerHold && !person) {
      await this.askOwner(actor, p, row, state, step, ctx, calls);
      await this.saveState(row, state);
      return this.view(actor, runId, { via: opts.via });
    }

    for (const c of calls) {
      const args = c.args(ctx)!;
      const res = await this.call(actor, c.tool, args, { person });
      if (!res.ok) {
        state.lastError = `${c.label(ctx)}: ${res.error}`;
        this.logEvent(state, step.id, 'failed', state.lastError);
        break;
      }
      this.logEvent(state, step.id, 'ran', c.label(ctx));
      if (step.action.collect)
        Object.assign(ctx.collected, step.action.collect(res.data, c, ctx));
    }
    state.collected = ctx.collected;
    await this.saveState(row, state);
    return this.view(actor, runId, { via: opts.via });
  }

  /* ---------- owner holds (v2) ---------- */

  private async askOwner(
    actor: McpActor,
    p: Playbook,
    row: RunRow,
    state: PlaybookRunState,
    step: PlaybookStep,
    ctx: PlaybookCtx,
    calls: ReturnType<NonNullable<PlaybookStep['action']>['calls']>,
  ) {
    if (!this.holds || !this.runEngine) {
      throw new BadRequestException(
        'Approvals are not available on this server. The owner can do this step on the page.',
      );
    }
    if (this.v2Flag && !(await this.v2Flag.isOn(actor.organizationId))) {
      throw new ForbiddenException(
        'The AI can only ask the owner once AI Employees (Approvals) is on for this workspace. Until then, the owner presses this step on the page.',
      );
    }
    const employeeId = await this.runEngine.ensurePanelEmployee(
      actor.organizationId,
      actor.userId,
    );
    state.holds = [...(state.holds ?? [])];
    state.holdIds = [...(state.holdIds ?? [])];
    for (const c of calls) {
      const args = c.args(ctx)!;
      const already = state.holds.find(
        (h) =>
          h.stepId === step.id &&
          h.status === 'pending' &&
          h.label === c.label(ctx),
      );
      if (already) continue;
      // T7 and up: owners only (approversFor); never remembered.
      const tier = Math.max(toolTier(c.tool) ?? 7, 7) as Tier;
      const { holdId } = await this.holds.create({
        organizationId: actor.organizationId,
        employeeId,
        tool: c.tool,
        tier,
        args,
        argsHash: argsHashOf(args),
        preview: textRef('hold.setup_helper_step', {
          playbook: p.title,
          step: step.title,
          action: c.label(ctx),
        }),
        reason: textRef('hold.setup_helper_owner', {
          playbook: p.key,
          by: resolveActorKind(actor),
        }),
      });
      state.holds.push({
        holdId,
        stepId: step.id,
        tool: c.tool,
        label: c.label(ctx),
        status: 'pending',
      });
      state.holdIds.push(holdId);
      this.logEvent(state, step.id, 'owner_hold', c.label(ctx));
    }
    void row;
  }

  /** A person decides one of this run's holds (the same HoldsService.decide as Approvals). */
  async decideHold(
    actor: McpActor,
    runId: string,
    holdId: string,
    action: 'approve' | 'reject',
  ) {
    if (!isPersonActor(actor))
      throw new ForbiddenException('Only a person decides approvals.');
    if (!this.holds)
      throw new BadRequestException(
        'Approvals are not available on this server.',
      );
    const row = await this.rowById(actor.organizationId, runId);
    if (!(this.stateOf(row).holdIds ?? []).includes(holdId))
      throw new NotFoundException('Approval not found on this setup helper');
    const res = await withHumanAction(actor.userId, () =>
      this.holds!.decide(
        holdId,
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          role: actor.role,
          scopes: actor.scopes,
          kind: 'human',
        },
        { action, note: 'setup helper' },
      ),
    );
    if (res.refused)
      throw new ForbiddenException(`Not decided (${res.refused.kind}).`);
    if (action === 'approve') await this.runApprovedHold(holdId);
    else await this.markHold(holdId, 'rejected');
    return this.view(actor, runId);
  }

  @OnEvent(HOLD_DECIDED_EVENT)
  async onHoldDecided(e: HoldDecidedEvent): Promise<void> {
    if (!e?.holdId || e.runId) return; // run holds belong to the engine
    try {
      if (e.status === 'approved') await this.runApprovedHold(e.holdId);
      else await this.markHold(e.holdId, e.status);
    } catch (err) {
      this.logger.warn(`setup helper hold ${e.holdId}: ${String(err)}`);
    }
  }

  private async runForHold(holdId: string): Promise<RunRow | null> {
    const [row] = await this.db
      .select()
      .from(browserPlaybookRuns)
      .where(sql`${browserPlaybookRuns.state}->'holdIds' ? ${holdId}`)
      .limit(1);
    return row ?? null;
  }

  private async markHold(
    holdId: string,
    status: string,
    error?: string | null,
  ) {
    const row = await this.runForHold(holdId);
    if (!row) return;
    const state = this.stateOf(row);
    state.holds = (state.holds ?? []).map((h) =>
      h.holdId === holdId ? { ...h, status, error: error ?? null } : h,
    );
    if (status === 'rejected' || status === 'expired') {
      const h = state.holds.find((x) => x.holdId === holdId);
      this.logEvent(state, h?.stepId ?? '-', `hold_${status}`, h?.label);
    }
    await this.saveState(row, state);
  }

  /** Approved → executed once (markExecuted), then the tool runs as the owner who approved it. */
  private async runApprovedHold(holdId: string) {
    if (!this.holds) return;
    const row = await this.runForHold(holdId);
    if (!row) return;
    const hold = await this.holds.get(holdId);
    if (!hold || hold.status !== 'approved' || !hold.decidedBy) return;
    if (!(await this.holds.markExecuted(holdId))) return; // someone else ran it
    const [m] = await this.db
      .select({
        role: organizationMemberships.role,
        permissions: organizationMemberships.permissions,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, row.organizationId),
          eq(organizationMemberships.userId, hold.decidedBy),
        ),
      )
      .limit(1);
    const owner = personActor({
      organizationId: row.organizationId,
      userId: hold.decidedBy,
      role: String(m?.role ?? 'owner'),
      grantedPermissions: m?.permissions ?? [],
    });
    const args = (hold.editedArgs ?? hold.args ?? {}) as Record<
      string,
      unknown
    >;
    const res = await this.call(owner, hold.tool, args, {
      person: true,
      approvedHoldId: holdId,
    });
    const state = this.stateOf(row);
    const entry = (state.holds ?? []).find((h) => h.holdId === holdId);
    state.holds = (state.holds ?? []).map((h) =>
      h.holdId === holdId
        ? {
            ...h,
            status: res.ok ? 'executed' : 'failed',
            error: res.ok ? null : res.error,
          }
        : h,
    );
    if (res.ok && entry) {
      const p = playbookByKey(row.playbookKey);
      const step = p?.steps.find((s) => s.id === entry.stepId);
      const ctx: PlaybookCtx = {
        collected: { ...(state.collected ?? {}) },
        input: {},
      };
      const call = {
        tool: hold.tool,
        args: () => args,
        label: () => entry.label,
      };
      if (step?.action?.collect)
        Object.assign(ctx.collected, step.action.collect(res.data, call, ctx));
      state.collected = ctx.collected;
    }
    this.logEvent(
      state,
      entry?.stepId ?? '-',
      res.ok ? 'hold_executed' : 'hold_failed',
      res.ok ? entry?.label : res.error,
    );
    await this.saveState(row, state);
  }

  /* ---------- desktop: the WS8 browser helper ---------- */

  private async requestBrowserTask(
    actor: McpActor,
    p: Playbook,
    row: RunRow,
    userId: string | null,
    force = false,
  ): Promise<RunRow> {
    const state = this.stateOf(row);
    if (!force && state.browserTaskId) return row;
    if (!(await this.browserHelperOn(actor.organizationId))) return row; // shown as "unavailable" in the view
    const startUrl = /^https:\/\//.test(p.startUrl) ? p.startUrl : undefined;
    const res = await this.call(actor, BROWSER_TASK_TOOL, {
      goal: desktopGoal(p),
      ...(startUrl ? { startUrl } : {}),
      ...(userId ? { userId } : {}),
    });
    if (res.ok && typeof res.data?.taskId === 'string') {
      state.browserTaskId = res.data.taskId;
      this.logEvent(state, '-', 'browser_task', res.data.taskId);
    } else if (!res.ok) {
      state.lastError = `Browser helper: ${res.error}`;
      this.logEvent(state, '-', 'browser_task_failed', res.error);
    }
    return this.saveState(row, state);
  }
}

/** What the QR / pairing-code step shows. */
function pickDisplay(d: any): Record<string, unknown> {
  return {
    ready: d?.ready === true,
    connected: d?.connected === true,
    image: typeof d?.image === 'string' ? d.image : null,
    pairingCode: typeof d?.pairingCode === 'string' ? d.pairingCode : null,
    expiresInSeconds:
      typeof d?.expiresInSeconds === 'number' ? d.expiresInSeconds : null,
    message: typeof d?.message === 'string' ? d.message : null,
  };
}

/** Collected values safe to show (ids, invite links, payment link). Never a secret. */
function publicCollected(c: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of ['instanceId', 'invited', 'plan', 'paymentLink'])
    if (k in c) out[k] = c[k];
  return out;
}
