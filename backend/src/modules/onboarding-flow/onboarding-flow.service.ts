import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import {
  businessProfiles,
  organizations,
} from '../../core/database/schema/index.js';
import { TOOL_TIERS } from '../ai-employees/policy/tool-tiers.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { AGENT_ONBOARDING_OPERATION } from '../ai/utils/ai-credits.util.js';
import { AgentIdentityService } from '../agent-identity/agent-identity.service.js';
import { agentIdentityPromptLines } from '../agent-identity/agent-identity.util.js';
import {
  ONBOARDING_AUTO_TOOLS,
  ONBOARDING_CORE_TOOLS,
  ONBOARDING_UI_TOOL_NAMES,
  onboardingStepLines,
} from '../assistant/assistant-onboarding.js';
import { MCP_TOOLS } from '../mcp/mcp-tools.catalog.js';
import type { McpActor } from '../mcp/mcp-tool.util.js';
import { OnboardingService } from '../onboarding/onboarding.service.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { OnEvent } from '@nestjs/event-emitter';
import { DEFAULT_ONBOARDING_FLOW } from './onboarding-flow.default.js';
import { briefToFlowRun, type SignupBriefFacts } from './signup-brief-link.js';
import {
  checkPasses,
  evalCondition,
  funnel,
  renderTemplate,
  validateAnswer,
  type FactContext,
  type FunnelRun,
} from './onboarding-flow.logic.js';
import {
  CHECKLIST_STEP_IDS,
  FlowError,
  ONBOARDING_FLOW_KEY,
  discardDraft,
  exportFlow,
  flowTools,
  importFlow,
  parseFlow,
  parseStore,
  planSteps,
  publish,
  removeExperiment,
  removeVariant,
  renderFlowPrompt,
  resolveFlow,
  restore,
  saveDraft,
  slotOf,
  uiFor,
  upsertExperiment,
  upsertVariant,
  usesRunTools,
  type FlowSlot,
  type FlowSource,
  type FlowStep,
  type FlowStore,
  type OnboardingFlow,
  type StepPlan,
  type ToolCatalog,
} from './onboarding-flow.util.js';

const CACHE_MS = 30_000;
const PREVIEW_TIMEOUT_MS = 30_000;
const PREVIEW_TURNS = 12;
const ANALYTICS_MAX_ORGS = 5000;
const RUN_KEY = 'onboardingFlowRun';

/** Veda's setup tools in a published flow (org-scoped, the owner / an admin). */
export const FLOW_RUN_TOOLS = [
  'get_onboarding_flow_run',
  'answer_onboarding_question',
  'complete_onboarding_step',
];

export type PreviewInput = {
  flow?: unknown;
  variantId?: string | null;
  industry?: string | null;
  plan?: string | null;
  businessName?: string | null;
  doneSteps?: unknown;
  answers?: unknown;
  /** Preview as this workspace: its industry, plan, setup checklist and answers. */
  asOrganizationId?: string | null;
  messages?: unknown;
};

/** organizations.settings.onboardingFlowRun */
export type FlowRun = {
  source?: FlowSource;
  startedAt?: string;
  answers?: Record<string, { value: unknown; at: string }>;
  steps?: Record<
    string,
    {
      seenAt?: string | null;
      doneAt?: string | null;
      skippedAt?: string | null;
    }
  >;
  actions?: Record<string, string>;
  welcomeSeen?: Record<string, string>;
  completedAt?: string | null;
};

export type ResolvedOnboarding = {
  source: FlowSource;
  flow: OnboardingFlow;
  plan: StepPlan[];
  tools: string[];
  prompt: string | null;
};

/** How a tool is called as the person: McpExecutorService.call (looked up lazily, no import cycle). */
type ToolResult = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: { type: string; text?: string }[];
};

const wrap = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof FlowError) throw new BadRequestException(err.message);
    throw err;
  }
};
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isOwnerAdmin = (role: string) =>
  role === 'owner' || role === 'admin' || role === 'super_admin';
const now = () => new Date().toISOString();
const armOf = (s?: FlowSource) =>
  s && s.kind !== 'builtin' ? s.arm : undefined;
const toolError = (
  res: { structuredContent?: Record<string, unknown> },
  fallback: string,
) => {
  const e = res.structuredContent?.error;
  return typeof e === 'string' && e ? e : fallback;
};

/**
 * Super Admin: the onboarding flow Veda runs with new businesses (platform setting `onboardingFlow`)
 * and each workspace's run of it (organizations.settings.onboardingFlowRun). Design: side-session
 * note onboarding-flow.md. The assistant reads `resolveFor` on every onboarding turn.
 */
@Injectable()
export class OnboardingFlowService {
  private readonly logger = new Logger(OnboardingFlowService.name);
  private cache: { value: FlowStore; at: number } | null = null;
  private catalog: ToolCatalog | null = null;
  private caller:
    | ((
        actor: McpActor,
        name: string,
        args: Record<string, unknown>,
      ) => Promise<ToolResult>)
    | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly platform: PlatformSettingsService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly identity?: AgentIdentityService,
    @Optional() private readonly onboarding?: OnboardingService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Set by McpOnboardingFlowExecutor (tests set a fake). */
  setToolCaller(
    caller: (
      actor: McpActor,
      name: string,
      args: Record<string, unknown>,
    ) => Promise<ToolResult>,
  ) {
    this.caller = caller;
  }

  /** Every tool a flow may name, with read-only / destructive from the MCP annotations. */
  tools(): ToolCatalog {
    if (!this.catalog) {
      const byName = new Map(MCP_TOOLS.map((t) => [t.name, t]));
      const ui = ONBOARDING_UI_TOOL_NAMES as ReadonlySet<string>;
      // A write / action runs without asking the owner, so tools that delete, spend real money,
      // always ask, or are platform-only (tier 8) never run that way (guard rail, not content).
      const unsafe = (n: string) => {
        const tier = TOOL_TIERS[n];
        return (
          FLOW_RUN_TOOLS.includes(n) ||
          byName.get(n)?.annotations?.destructiveHint === true ||
          (!!tier && (tier[0] === 8 || /[sa]/.test(tier[1])))
        );
      };
      this.catalog = {
        has: (n) => byName.has(n) || ui.has(n),
        readOnly: (n) => byName.get(n)?.annotations?.readOnlyHint === true,
        destructive: unsafe,
      };
    }
    return this.catalog;
  }

  /* ---------- store ---------- */

  async store(): Promise<FlowStore> {
    const c = this.cache;
    if (c && Date.now() - c.at < CACHE_MS) return c.value;
    let raw: unknown = null;
    try {
      const [row] = await this.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, ONBOARDING_FLOW_KEY))
        .limit(1);
      raw = row?.value ?? null;
    } catch (err) {
      this.logger.warn(
        `onboarding flow read failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const value = parseStore(raw);
    this.cache = { value, at: Date.now() };
    return value;
  }

  private async write(store: FlowStore, userId: string): Promise<FlowStore> {
    const value = store as unknown as Record<string, unknown>;
    const at = new Date();
    await this.db
      .insert(platformSettings)
      .values({
        key: ONBOARDING_FLOW_KEY,
        value,
        updatedBy: userId,
        updatedAt: at,
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedBy: userId, updatedAt: at },
      });
    const parsed = parseStore(value);
    this.cache = { value: parsed, at: Date.now() };
    return parsed;
  }

  private async sa(userId: string, verified: boolean) {
    if (!verified) await this.platform.requireSuperAdmin(userId);
  }

  /* ---------- workspace facts + run ---------- */

  async orgFacts(organizationId: string): Promise<{
    industry: string | null;
    plan: string | null;
    subscription: string | null;
    tenantAgeDays: number | null;
    name: string | null;
    run: FlowRun;
  }> {
    const [p] = await this.db
      .select({
        industry: businessProfiles.industry,
        name: businessProfiles.companyName,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1)
      .catch(() => [] as { industry: string | null; name: string | null }[]);
    const [o] = await this.db
      .select({
        settings: organizations.settings,
        createdAt: organizations.createdAt,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1)
      .catch(
        () =>
          [] as {
            settings: Record<string, unknown> | null;
            createdAt: Date | null;
          }[],
      );
    const settings = (o?.settings || {}) as Record<string, unknown>;
    let plan: string | null = null;
    let subscription: string | null = null;
    try {
      const s = resolveSubscription(settings as Record<string, never>);
      plan = s.plan ?? null;
      subscription = (s as { status?: string }).status ?? null;
    } catch {
      /* no subscription facts */
    }
    const created = o?.createdAt ? new Date(o.createdAt).getTime() : NaN;
    return {
      industry: p?.industry?.trim() || null,
      name: p?.name?.trim() || null,
      plan,
      subscription,
      tenantAgeDays: Number.isFinite(created)
        ? Math.floor((Date.now() - created) / 86_400_000)
        : null,
      run: isObj(settings[RUN_KEY]) ? settings[RUN_KEY] : {},
    };
  }

  /** Writes only settings.onboardingFlowRun (atomic jsonb_set, never other settings). */
  private async saveRun(organizationId: string, run: FlowRun) {
    await this.db.execute(
      sql`UPDATE organizations SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), ${'{' + RUN_KEY + '}'}::text[], ${JSON.stringify(run)}::jsonb, true) WHERE id = ${organizationId}`,
    );
  }

  private answersOf(run: FlowRun): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(run.answers ?? {}).map(([k, v]) => [
        k,
        isObj(v) ? v.value : v,
      ]),
    );
  }

  private async call(
    actor: McpActor,
    name: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult> {
    if (!this.caller)
      return {
        isError: true,
        structuredContent: {
          error: 'Setup is starting; try again in a moment',
        },
      };
    return this.caller(actor, name, args);
  }

  /** Completion check tools (read-only) for the steps that have one. */
  private async runChecks(
    actor: McpActor | null,
    flow: OnboardingFlow,
    ctx: Record<string, unknown>,
  ): Promise<Record<string, boolean>> {
    const out: Record<string, boolean> = {};
    if (!actor) return out;
    for (const s of flow.steps) {
      const c = s.completion.check;
      if (!c || !s.enabled) continue;
      try {
        const res = await this.call(actor, c.tool, renderTemplate(c.args, ctx));
        out[s.id] =
          !res.isError &&
          checkPasses(res.structuredContent ?? {}, c.path, c.op, c.value);
      } catch {
        out[s.id] = false;
      }
    }
    return out;
  }

  /**
   * The flow for one workspace (Veda's onboarding turn), with the rendered prompt. `builtin` →
   * prompt null, so the assistant keeps its original prompt word for word until a publish.
   * Records the run: source / A/B arm, which step was reached, steps that became done.
   */
  async resolveFor(
    organizationId: string,
    status: {
      steps: { id: string; title: string; done: boolean; required?: boolean }[];
    },
    actor?: McpActor | null,
  ): Promise<ResolvedOnboarding> {
    const [store, facts] = await Promise.all([
      this.store(),
      this.orgFacts(organizationId),
    ]);
    const { flow, source } = resolveFlow(
      store,
      { organizationId, industry: facts.industry, plan: facts.plan },
      DEFAULT_ONBOARDING_FLOW,
    );
    const doneSteps = new Set(
      status.steps.filter((s) => s.done).map((s) => s.id),
    );
    if (source.kind === 'builtin') {
      const plan = planSteps(flow, { industry: facts.industry, doneSteps });
      return { source, flow, plan, tools: flowTools(flow, plan), prompt: null };
    }
    const answers = this.answersOf(facts.run);
    const tctx = {
      answers,
      org: { name: facts.name, industry: facts.industry },
    };
    const checks = await this.runChecks(actor ?? null, flow, tctx);
    const plan = planSteps(flow, {
      ...this.factCtx(facts, actor?.role),
      doneSteps,
      answers,
      run: facts.run.steps,
      checks,
    });
    await this.trackRun(organizationId, facts.run, source, flow, plan).catch(
      (err) =>
        this.logger.warn(
          `onboarding run not saved: ${err instanceof Error ? err.message : String(err)}`,
        ),
    );
    const tools = [
      ...flowTools(flow, plan),
      ...(usesRunTools(flow) ? FLOW_RUN_TOOLS : []),
    ];
    return {
      source,
      flow,
      plan,
      tools,
      prompt: renderFlowPrompt(
        flow,
        plan,
        onboardingStepLines(status.steps),
        answers,
      ),
    };
  }

  private factCtx(
    facts: Awaited<ReturnType<OnboardingFlowService['orgFacts']>>,
    role?: string | null,
  ): FactContext {
    return {
      industry: facts.industry,
      plan: facts.plan,
      subscription: facts.subscription,
      tenantAgeDays: facts.tenantAgeDays,
      role: role ?? null,
    };
  }

  private sameSource(a: FlowSource | undefined, b: FlowSource) {
    return JSON.stringify(a ?? null) === JSON.stringify(b);
  }

  /** Funnel marks: first todo step reached, steps done, run complete (goal step or every required step). */
  private async trackRun(
    organizationId: string,
    run: FlowRun,
    source: FlowSource,
    flow: OnboardingFlow,
    plan: StepPlan[],
  ) {
    const at = now();
    const steps = { ...(run.steps ?? {}) };
    let changed = !this.sameSource(run.source, source);
    const next: FlowRun = { ...run, source, startedAt: run.startedAt ?? at };
    if (!run.startedAt) changed = true;
    for (const p of plan) {
      const cur = steps[p.id] ?? {};
      if (p.state === 'done' && !cur.doneAt && !cur.skippedAt) {
        steps[p.id] = { ...cur, seenAt: cur.seenAt ?? at, doneAt: at };
        changed = true;
      }
    }
    const first = plan.find((p) => p.state === 'todo');
    if (first && !steps[first.id]?.seenAt) {
      steps[first.id] = { ...(steps[first.id] ?? {}), seenAt: at };
      changed = true;
    }
    const goal = flow.goalStepId
      ? plan.find((p) => p.id === flow.goalStepId)
      : null;
    const required = new Set(
      flow.steps.filter((s) => s.required).map((s) => s.id),
    );
    const complete = goal
      ? goal.state === 'done'
      : !plan.some((p) => p.state === 'todo' && required.has(p.id));
    if (complete && !run.completedAt) {
      next.completedAt = at;
      changed = true;
    }
    if (changed) await this.saveRun(organizationId, { ...next, steps });
  }

  /* ---------- Veda's setup tools (org-scoped, as the person) ---------- */

  private async live(actor: McpActor) {
    const [store, facts] = await Promise.all([
      this.store(),
      this.orgFacts(actor.organizationId),
    ]);
    const { flow, source } = resolveFlow(
      store,
      {
        organizationId: actor.organizationId,
        industry: facts.industry,
        plan: facts.plan,
      },
      DEFAULT_ONBOARDING_FLOW,
    );
    if (source.kind === 'builtin')
      throw new BadRequestException(
        'No onboarding flow is published; follow the built-in setup',
      );
    const status = this.onboarding
      ? await this.onboarding
          .getStatus(actor.userId, actor.organizationId, 'owner')
          .catch(() => null)
      : null;
    const doneSteps = new Set(
      (status?.steps ?? []).filter((s) => s.done).map((s) => s.id),
    );
    const answers = this.answersOf(facts.run);
    const tctx = {
      answers,
      org: { name: facts.name, industry: facts.industry },
    };
    const checks = await this.runChecks(actor, flow, tctx);
    const factCtx = this.factCtx(facts, actor.role);
    const plan = planSteps(flow, {
      ...factCtx,
      doneSteps,
      answers,
      run: facts.run.steps,
      checks,
    });
    return {
      flow,
      source,
      facts,
      plan,
      answers,
      factCtx: {
        ...factCtx,
        answers,
        checklist: Object.fromEntries([...doneSteps].map((id) => [id, true])),
      },
    };
  }

  private runView(l: Awaited<ReturnType<OnboardingFlowService['live']>>) {
    const live = new Map(l.plan.map((p) => [p.id, p]));
    const next = l.plan.find((p) => p.state === 'todo') ?? null;
    return {
      source: l.source,
      completedAt: l.facts.run.completedAt ?? null,
      next: next ? { id: next.id, title: next.title } : null,
      steps: l.flow.steps.map((s) => ({
        id: s.id,
        title: s.title,
        state: live.get(s.id)?.state ?? 'off',
        reason: live.get(s.id)?.reason ?? null,
        questions: s.questions
          .filter((q) => evalCondition(q.when, l.factCtx))
          .map((q) => ({
            id: q.id,
            text: q.text,
            type: q.type,
            options: q.options,
            required: q.required,
            answered: l.answers[q.id] ?? null,
          })),
      })),
    };
  }

  async getRun(actor: McpActor) {
    return this.runView(await this.live(actor));
  }

  private findQuestion(
    flow: OnboardingFlow,
    questionId: string,
  ): { step: FlowStep; q: FlowStep['questions'][number] } | null {
    for (const step of flow.steps) {
      const q = step.questions.find((x) => x.id === questionId);
      if (q) return { step, q };
    }
    return null;
  }

  private async runActions(
    actor: McpActor,
    step: FlowStep,
    on: string,
    l: Awaited<ReturnType<OnboardingFlowService['live']>>,
    run: FlowRun,
    extra: Record<string, unknown> = {},
  ) {
    const results: {
      id: string;
      label: string;
      tool: string;
      ok: boolean;
      error?: string;
    }[] = [];
    const tctx = {
      ...extra,
      answers: {
        ...l.answers,
        ...((extra.answers as Record<string, unknown>) ?? {}),
      },
      org: { name: l.facts.name, industry: l.facts.industry },
    };
    for (const a of step.actions.filter((x) => x.on === on)) {
      const key = `${step.id}.${a.id}`;
      if (on === 'step_complete' && run.actions?.[key]) continue;
      if (!evalCondition(a.when, { ...l.factCtx, answers: tctx.answers }))
        continue;
      if (this.tools().destructive?.(a.tool)) {
        results.push({
          id: a.id,
          label: a.label,
          tool: a.tool,
          ok: false,
          error:
            'This tool cannot run on its own in onboarding (it deletes, spends or always asks)',
        });
        continue;
      }
      const res = await this.call(
        actor,
        a.tool,
        renderTemplate(a.args, tctx),
      ).catch((err: unknown) => ({
        isError: true,
        structuredContent: {
          error: err instanceof Error ? err.message : 'failed',
        },
      }));
      const ok = !res.isError;
      results.push({
        id: a.id,
        label: a.label,
        tool: a.tool,
        ok,
        ...(ok
          ? {}
          : {
              error: toolError(res, 'The action failed'),
            }),
      });
      if (ok) run.actions = { ...(run.actions ?? {}), [key]: now() };
    }
    return results;
  }

  /** Validates one answer by its question, stores it, writes it with the question's tool, runs answer actions. */
  async answer(
    actor: McpActor,
    input: { questionId?: unknown; value?: unknown },
  ) {
    if (!isOwnerAdmin(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can change setup answers',
      );
    const questionId =
      typeof input.questionId === 'string' ? input.questionId.trim() : '';
    if (!questionId) throw new BadRequestException('questionId is required');
    const l = await this.live(actor);
    const found = this.findQuestion(l.flow, questionId);
    if (!found)
      throw new BadRequestException('Unknown question in this onboarding flow');
    const checked = validateAnswer(found.q, input.value);
    if (!checked.ok)
      return {
        saved: false,
        error: checked.error,
        question: {
          id: found.q.id,
          text: found.q.text,
          type: found.q.type,
          options: found.q.options,
        },
      };
    const run: FlowRun = { ...l.facts.run };
    let write: { tool: string; ok: boolean; error?: string } | null = null;
    if (found.q.writes && checked.value != null) {
      const args = renderTemplate(found.q.writes.args, {
        answer: checked.value,
        answers: { ...l.answers, [questionId]: checked.value },
        org: { name: l.facts.name, industry: l.facts.industry },
      });
      const res = await this.call(actor, found.q.writes.tool, args);
      write = {
        tool: found.q.writes.tool,
        ok: !res.isError,
        ...(res.isError
          ? {
              error: toolError(res, 'The answer was not saved'),
            }
          : {}),
      };
      if (res.isError) return { saved: false, error: write.error, write };
    }
    run.answers = {
      ...(run.answers ?? {}),
      [questionId]: { value: checked.value, at: now() },
    };
    const l2 = { ...l, answers: { ...l.answers, [questionId]: checked.value } };
    const actions = await this.runActions(
      actor,
      found.step,
      `answer:${questionId}`,
      l2,
      run,
      { answer: checked.value },
    );
    await this.saveRun(actor.organizationId, run);
    return {
      saved: true,
      value: checked.value,
      write,
      actions,
      run: await this.getRun(actor),
    };
  }

  /** Marks a step done (required questions answered) or skipped, and runs its step_complete actions. */
  async completeStep(
    actor: McpActor,
    input: { stepId?: unknown; skip?: unknown },
  ) {
    if (!isOwnerAdmin(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can change setup steps',
      );
    const stepId = typeof input.stepId === 'string' ? input.stepId.trim() : '';
    const l = await this.live(actor);
    const step = l.flow.steps.find((s) => s.id === stepId);
    if (!step)
      throw new BadRequestException('Unknown step in this onboarding flow');
    const run: FlowRun = {
      ...l.facts.run,
      steps: { ...(l.facts.run.steps ?? {}) },
    };
    const cur = run.steps![step.id] ?? {};
    if (input.skip === true) {
      if (!step.skip.whenOwnerSays)
        throw new BadRequestException('This step cannot be skipped');
      run.steps![step.id] = {
        ...cur,
        seenAt: cur.seenAt ?? now(),
        skippedAt: now(),
      };
      await this.saveRun(actor.organizationId, run);
      return {
        done: false,
        skipped: true,
        actions: [],
        run: await this.getRun(actor),
      };
    }
    const missing = step.questions
      .filter(
        (q) =>
          q.required &&
          evalCondition(q.when, l.factCtx) &&
          (l.answers[q.id] == null || l.answers[q.id] === ''),
      )
      .map((q) => ({ id: q.id, text: q.text }));
    if (missing.length)
      return {
        done: false,
        error: 'Some required answers are missing',
        missing,
      };
    const actions = await this.runActions(actor, step, 'step_complete', l, run);
    run.steps![step.id] = {
      ...cur,
      seenAt: cur.seenAt ?? now(),
      doneAt: now(),
      skippedAt: null,
    };
    await this.saveRun(actor.organizationId, run);
    return { done: true, actions, run: await this.getRun(actor) };
  }

  /* ---------- sign-up questions → flow run ---------- */

  /**
   * Records the sign-up answers (settings.signupBrief) in this workspace's flow run: answers under
   * the matching flow questions (never over an answer already there) and the steps they fully cover
   * marked done, so Veda moves on to the next open step. Mapping: signup-brief-link.ts.
   */
  async recordSignupBrief(
    organizationId: string,
    brief?: SignupBriefFacts | null,
  ): Promise<{ answers: string[]; doneSteps: string[] }> {
    const [store, facts] = await Promise.all([
      this.store(),
      this.orgFacts(organizationId),
    ]);
    let b = brief ?? null;
    if (!b) {
      const [o] = await this.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      const raw = (o?.settings as Record<string, unknown> | null)?.signupBrief;
      b = isObj(raw) ? raw : null;
    }
    if (!b) return { answers: [], doneSteps: [] };
    const { flow, source } = resolveFlow(
      store,
      { organizationId, industry: facts.industry, plan: facts.plan },
      DEFAULT_ONBOARDING_FLOW,
    );
    const run: FlowRun = {
      ...facts.run,
      steps: { ...(facts.run.steps ?? {}) },
    };
    const { answers, doneSteps } = briefToFlowRun(flow, b, this.answersOf(run));
    const at = now();
    run.source = run.source ?? source;
    run.startedAt = run.startedAt ?? at;
    run.answers = {
      ...(run.answers ?? {}),
      ...Object.fromEntries(
        Object.entries(answers).map(([k, v]) => [k, { value: v, at }]),
      ),
    };
    const marked: string[] = [];
    for (const id of doneSteps) {
      const cur = run.steps![id] ?? {};
      if (cur.doneAt || cur.skippedAt) continue;
      run.steps![id] = { ...cur, seenAt: cur.seenAt ?? at, doneAt: at };
      marked.push(id);
    }
    if (!Object.keys(answers).length && !marked.length)
      return { answers: [], doneSteps: [] };
    await this.saveRun(organizationId, run);
    return { answers: Object.keys(answers), doneSteps: marked };
  }

  @OnEvent('signup.brief.submitted', { async: true, promisify: true })
  async onSignupBrief(payload: {
    organizationId?: string;
    brief?: SignupBriefFacts;
  }) {
    if (!payload?.organizationId) return;
    await this.recordSignupBrief(payload.organizationId, payload.brief).catch(
      (err) =>
        this.logger.warn(
          `sign-up answers not added to the onboarding run: ${err instanceof Error ? err.message : String(err)}`,
        ),
    );
  }

  /** Veda: save the owner's answer to a sign-up question they skipped ("Finish later"). */
  async answerSignupQuestion(
    actor: McpActor,
    input: { key?: unknown; answer?: unknown },
  ) {
    if (!isOwnerAdmin(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can change setup answers',
      );
    if (!this.onboarding)
      throw new BadRequestException('Setup is starting; try again in a moment');
    const key = typeof input.key === 'string' ? input.key.trim() : '';
    const answer = typeof input.answer === 'string' ? input.answer.trim() : '';
    if (!key || !answer)
      throw new BadRequestException('key and answer are required');
    const saved = await this.onboarding.answerSkippedSignupQuestion(
      actor.organizationId,
      key,
      answer,
    );
    const flow = await this.recordSignupBrief(actor.organizationId).catch(
      () => ({ answers: [], doneSteps: [] }),
    );
    return { ...saved, flow };
  }

  /* ---------- member UI ---------- */

  /** The onboarding UI pieces for one member (null when nothing is published). */
  async uiForMember(
    viewer: { organizationId: string; userId: string; role: string },
    lang: string,
  ) {
    const [store, facts] = await Promise.all([
      this.store(),
      this.orgFacts(viewer.organizationId),
    ]);
    const { flow, source } = resolveFlow(
      store,
      {
        organizationId: viewer.organizationId,
        industry: facts.industry,
        plan: facts.plan,
      },
      DEFAULT_ONBOARDING_FLOW,
    );
    if (source.kind === 'builtin')
      return {
        live: false,
        source,
        welcome: [],
        checklist: null,
        tour: [],
        welcomeSeen: true,
      };
    const ui = uiFor(flow, {
      ...this.factCtx(facts, viewer.role),
      answers: this.answersOf(facts.run),
      lang: lang || 'english',
    });
    const hasChecklist = !!(
      ui.checklist.title ||
      ui.checklist.subtitle ||
      ui.checklist.hidden.length ||
      ui.checklist.order.length
    );
    return {
      live: true,
      source,
      welcome: ui.welcome,
      checklist: hasChecklist ? ui.checklist : null,
      tour: ui.tour,
      welcomeSeen: !!facts.run.welcomeSeen?.[viewer.userId],
    };
  }

  async markWelcomeSeen(viewer: { organizationId: string; userId: string }) {
    const facts = await this.orgFacts(viewer.organizationId);
    const run = {
      ...facts.run,
      welcomeSeen: { ...(facts.run.welcomeSeen ?? {}), [viewer.userId]: now() },
    };
    await this.saveRun(viewer.organizationId, run);
    return { ok: true };
  }

  /* ---------- Super Admin ---------- */

  private slotView(slot: FlowSlot, builtinFallback: boolean) {
    return {
      draft: slot.draft,
      draftUpdatedAt: slot.draftUpdatedAt,
      draftUpdatedBy: slot.draftUpdatedBy,
      published: slot.published,
      version: slot.version,
      publishedAt: slot.publishedAt,
      publishedBy: slot.publishedBy,
      working:
        slot.draft ??
        slot.published ??
        (builtinFallback ? DEFAULT_ONBOARDING_FLOW : null),
      usesBuiltin: builtinFallback && !slot.published,
      history: slot.history.map((h) => ({
        version: h.version,
        publishedAt: h.publishedAt,
        publishedBy: h.publishedBy,
        note: h.note,
        steps: h.flow.steps.length,
      })),
    };
  }

  meta() {
    const names = new Set([
      ...ONBOARDING_CORE_TOOLS,
      ...ONBOARDING_UI_TOOL_NAMES,
      ...ONBOARDING_AUTO_TOOLS,
      ...DEFAULT_ONBOARDING_FLOW.steps.flatMap((s) => s.tools),
    ]);
    const t = this.tools();
    return {
      checklistSteps: [...CHECKLIST_STEP_IDS],
      tools: [...names].sort().map((name) => ({
        name,
        auto:
          ONBOARDING_AUTO_TOOLS.has(name) || ONBOARDING_UI_TOOL_NAMES.has(name),
      })),
      /** Every MCP tool name, read-only ones flagged (completion checks need one). */
      allTools: MCP_TOOLS.map((x) => ({
        name: x.name,
        readOnly: t.readOnly?.(x.name) === true,
        destructive: t.destructive?.(x.name) === true,
      })),
      builtin: DEFAULT_ONBOARDING_FLOW,
    };
  }

  async get(userId: string, verified = false, variantId?: string | null) {
    await this.sa(userId, verified);
    const store = await this.store();
    const slot = wrap(() => slotOf(store, variantId));
    return {
      variantId: variantId || null,
      ...this.slotView(slot, !variantId),
      variants: store.variants.map((v) => ({
        id: v.id,
        name: v.name,
        industries: v.industries,
        plans: v.plans,
        organizationIds: v.organizationIds,
        version: v.version,
        live: !!v.published,
        hasDraft: !!v.draft,
      })),
      experiments: store.experiments,
      meta: this.meta(),
    };
  }

  async getVersion(
    userId: string,
    version: number,
    verified = false,
    variantId?: string | null,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    const slot = wrap(() => slotOf(store, variantId));
    const v = slot.history.find((h) => h.version === version);
    if (!v) throw new NotFoundException('Version not found');
    return v;
  }

  async saveDraft(
    userId: string,
    flowRaw: unknown,
    verified = false,
    variantId?: string | null,
  ) {
    await this.sa(userId, verified);
    const flow = wrap(() => parseFlow(flowRaw, this.tools()));
    const store = await this.store();
    await this.write(
      wrap(() => saveDraft(store, variantId, flow, userId, new Date())),
      userId,
    );
    return this.get(userId, true, variantId);
  }

  async discardDraft(
    userId: string,
    verified = false,
    variantId?: string | null,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    await this.write(
      wrap(() => discardDraft(store, variantId)),
      userId,
    );
    return this.get(userId, true, variantId);
  }

  async publish(
    userId: string,
    input: { note?: unknown; flow?: unknown },
    verified = false,
    variantId?: string | null,
  ) {
    await this.sa(userId, verified);
    const flow =
      input.flow !== undefined
        ? wrap(() => parseFlow(input.flow, this.tools()))
        : undefined;
    const store = await this.store();
    const note = typeof input.note === 'string' ? input.note : '';
    await this.write(
      wrap(() => publish(store, variantId, userId, new Date(), note, flow)),
      userId,
    );
    return this.get(userId, true, variantId);
  }

  async restore(
    userId: string,
    version: number,
    publishNow: boolean,
    verified = false,
    variantId?: string | null,
  ) {
    await this.sa(userId, verified);
    if (!Number.isInteger(version) || version < 1)
      throw new BadRequestException('version must be a positive number');
    const store = await this.store();
    await this.write(
      wrap(() =>
        restore(store, variantId, version, userId, new Date(), publishNow),
      ),
      userId,
    );
    return this.get(userId, true, variantId);
  }

  async saveVariant(
    userId: string,
    input: {
      id?: unknown;
      name?: unknown;
      industries?: unknown;
      plans?: unknown;
      organizationIds?: unknown;
    },
    verified = false,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    const seed = store.default.published ?? DEFAULT_ONBOARDING_FLOW;
    const res = wrap(() =>
      upsertVariant(
        store,
        {
          id: typeof input.id === 'string' && input.id ? input.id : null,
          name: input.name,
          industries: input.industries,
          plans: input.plans,
          organizationIds: input.organizationIds,
        },
        seed,
        userId,
        new Date(),
        () => `v_${randomBytes(6).toString('hex')}`,
      ),
    );
    await this.write(res.store, userId);
    return this.get(userId, true, res.id);
  }

  async deleteVariant(userId: string, id: string, verified = false) {
    await this.sa(userId, verified);
    const store = await this.store();
    await this.write(
      wrap(() => removeVariant(store, id)),
      userId,
    );
    return this.get(userId, true, null);
  }

  async saveExperiment(userId: string, input: unknown, verified = false) {
    await this.sa(userId, verified);
    const store = await this.store();
    const res = wrap(() =>
      upsertExperiment(
        store,
        input,
        new Date(),
        () => `x_${randomBytes(6).toString('hex')}`,
      ),
    );
    await this.write(res.store, userId);
    return { id: res.id, experiments: (await this.store()).experiments };
  }

  async deleteExperiment(userId: string, id: string, verified = false) {
    await this.sa(userId, verified);
    const store = await this.store();
    await this.write(
      wrap(() => removeExperiment(store, id)),
      userId,
    );
    return { experiments: (await this.store()).experiments };
  }

  /** Which flow one workspace gets now, and why. */
  async forOrganization(
    userId: string,
    organizationId: string,
    verified = false,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    const facts = await this.orgFacts(organizationId);
    const { flow, source } = resolveFlow(
      store,
      { organizationId, industry: facts.industry, plan: facts.plan },
      DEFAULT_ONBOARDING_FLOW,
    );
    return {
      organizationId,
      industry: facts.industry,
      plan: facts.plan,
      source,
      run: {
        startedAt: facts.run.startedAt ?? null,
        completedAt: facts.run.completedAt ?? null,
        steps: facts.run.steps ?? {},
        answers: this.answersOf(facts.run),
      },
      steps: flow.steps.map((s) => ({
        id: s.id,
        title: s.title,
        enabled: s.enabled,
      })),
    };
  }

  /** Export: one slot's working flow (draft, else published), a version, or the whole store. */
  async exportJson(
    userId: string,
    input: {
      variantId?: string | null;
      version?: number | null;
      all?: boolean;
    },
    verified = false,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    if (input.all)
      return {
        format: 'ventaiq.onboarding-flow.store',
        schemaVersion: 2,
        exportedAt: now(),
        store,
      };
    const slot = wrap(() => slotOf(store, input.variantId));
    if (input.version) {
      const v = slot.history.find((h) => h.version === input.version);
      if (!v) throw new NotFoundException('Version not found');
      return exportFlow(v.flow, {
        exportedAt: now(),
        version: v.version,
        variantId: input.variantId ?? null,
      });
    }
    return exportFlow(slot.draft ?? slot.published ?? DEFAULT_ONBOARDING_FLOW, {
      exportedAt: now(),
      variantId: input.variantId ?? null,
      version: slot.version,
    });
  }

  /** Import: a flow JSON becomes the draft (publish: true makes it live at once). */
  async importJson(
    userId: string,
    input: {
      json?: unknown;
      variantId?: string | null;
      publish?: boolean;
      note?: string;
    },
    verified = false,
  ) {
    await this.sa(userId, verified);
    const flow = wrap(() => importFlow(input.json, this.tools()));
    const store = await this.store();
    const next = wrap(() =>
      input.publish
        ? publish(
            store,
            input.variantId,
            userId,
            new Date(),
            input.note || 'Imported',
            flow,
          )
        : saveDraft(store, input.variantId, flow, userId, new Date()),
    );
    await this.write(next, userId);
    return this.get(userId, true, input.variantId);
  }

  /** Funnel per step over workspace runs of one flow (default or a variant), optionally one version / arm. */
  async analytics(
    userId: string,
    input: {
      variantId?: string | null;
      version?: number | null;
      since?: string | null;
    },
    verified = false,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    const slot = wrap(() => slotOf(store, input.variantId));
    const flow =
      (input.version
        ? slot.history.find((h) => h.version === input.version)?.flow
        : null) ??
      slot.published ??
      slot.draft ??
      DEFAULT_ONBOARDING_FLOW;
    const rows = (await this.db
      .execute(
        sql`SELECT id, settings->${RUN_KEY} AS run FROM organizations WHERE settings ? ${RUN_KEY} ORDER BY updated_at DESC LIMIT ${ANALYTICS_MAX_ORGS}`,
      )
      .catch(() => [])) as unknown as { id: string; run: FlowRun }[];
    const since =
      input.since && !Number.isNaN(Date.parse(input.since))
        ? Date.parse(input.since)
        : null;
    const mine = rows.filter((r) => {
      const s = r.run?.source;
      if (!s || s.kind === 'builtin') return false;
      const vid = s.kind === 'variant' ? s.variantId : null;
      if (
        (input.variantId || null) !== vid &&
        !(
          s.experimentId &&
          store.experiments.some(
            (x) =>
              x.id === s.experimentId && x.slot === (input.variantId || null),
          )
        )
      )
        return false;
      if (input.version && s.version !== input.version) return false;
      if (since && Date.parse(r.run.startedAt ?? '') < since) return false;
      return true;
    });
    const toRun = (r: { id: string; run: FlowRun }): FunnelRun => ({
      key: r.id,
      steps: r.run.steps ?? {},
      startedAt: r.run.startedAt,
      completedAt: r.run.completedAt,
    });
    const order = flow.steps
      .filter((s) => s.enabled)
      .map((s) => ({ id: s.id, title: s.title }));
    const arms = [
      ...new Set(
        mine.map((r) => armOf(r.run.source)).filter((a): a is string => !!a),
      ),
    ];
    return {
      variantId: input.variantId ?? null,
      version: input.version ?? null,
      workspaces: mine.length,
      overall: funnel(order, mine.map(toRun)),
      byArm: arms.map((arm) => ({
        arm,
        ...funnel(
          order,
          mine.filter((r) => armOf(r.run.source) === arm).map(toRun),
        ),
      })),
    };
  }

  /**
   * Preview / test run: the prompt Veda gets with this flow, the plan per step for a sample business
   * or **as a real workspace** (asOrganizationId), and with `messages` one test reply from Veda
   * (one AI call billed to `organizationId`; no tool runs, Veda writes which tool it would call).
   */
  async preview(
    userId: string,
    organizationId: string | null,
    input: PreviewInput,
    verified = false,
  ) {
    await this.sa(userId, verified);
    const store = await this.store();
    let flow: OnboardingFlow;
    if (input.flow !== undefined)
      flow = wrap(() => parseFlow(input.flow, this.tools()));
    else {
      const slot = wrap(() => slotOf(store, input.variantId));
      flow = slot.draft ?? slot.published ?? DEFAULT_ONBOARDING_FLOW;
    }
    const checklist = new Set<string>(CHECKLIST_STEP_IDS);
    let industry =
      typeof input.industry === 'string'
        ? input.industry.trim().slice(0, 80) || null
        : null;
    let plan =
      typeof input.plan === 'string'
        ? input.plan.trim().toLowerCase().slice(0, 40) || null
        : null;
    let businessName =
      typeof input.businessName === 'string' && input.businessName.trim()
        ? input.businessName.trim().slice(0, 80)
        : null;
    let done = new Set(
      (Array.isArray(input.doneSteps) ? input.doneSteps : []).filter(
        (s): s is string => typeof s === 'string' && checklist.has(s),
      ),
    );
    let answers: Record<string, unknown> = isObj(input.answers)
      ? input.answers
      : {};
    let runSteps: FlowRun['steps'] = {};
    let facts: FactContext = {};
    let as: { organizationId: string; source: FlowSource } | null = null;
    const asOrg =
      typeof input.asOrganizationId === 'string' &&
      input.asOrganizationId.trim()
        ? input.asOrganizationId.trim()
        : null;
    if (asOrg) {
      const f = await this.orgFacts(asOrg);
      industry = industry ?? f.industry;
      plan = plan ?? f.plan;
      businessName = businessName ?? f.name;
      answers = { ...this.answersOf(f.run), ...answers };
      runSteps = f.run.steps ?? {};
      facts = this.factCtx(f, 'owner');
      const st = this.onboarding
        ? await this.onboarding
            .getStatus(userId, asOrg, 'owner')
            .catch(() => null)
        : null;
      if (st)
        done = new Set([
          ...done,
          ...st.steps.filter((s) => s.done).map((s) => s.id),
        ]);
      as = {
        organizationId: asOrg,
        source: resolveFlow(
          store,
          { organizationId: asOrg, industry: f.industry, plan: f.plan },
          DEFAULT_ONBOARDING_FLOW,
        ).source,
      };
    }
    const stepPlan = planSteps(flow, {
      ...facts,
      industry,
      plan,
      role: 'owner',
      doneSteps: done,
      answers,
      run: runSteps,
    });
    const statusLines = onboardingStepLines(
      CHECKLIST_STEP_IDS.map((id) => ({
        id,
        title: id.replace(/_/g, ' '),
        done: done.has(id),
      })),
    );
    const prompt = renderFlowPrompt(flow, stepPlan, statusLines, answers);
    const tools = [
      ...flowTools(flow, stepPlan),
      ...(usesRunTools(flow) ? FLOW_RUN_TOOLS : []),
    ];

    const turns = (Array.isArray(input.messages) ? input.messages : [])
      .map((m) => (isObj(m) ? m : null))
      .filter(
        (m): m is Record<string, unknown> =>
          !!m && typeof m.text === 'string' && !!m.text.trim(),
      )
      .slice(-PREVIEW_TURNS)
      .map((m) => ({
        role: m.role === 'agent' ? ('assistant' as const) : ('user' as const),
        content: String(m.text).slice(0, 2000),
      }));
    let reply: string | null = null;
    let replyError: string | null = null;
    if (turns.length) {
      if (turns[turns.length - 1].role !== 'user')
        throw new BadRequestException(
          'The last test message must be from the owner',
        );
      const ai = this.ai();
      if (!ai || !organizationId)
        replyError = 'The test chat needs AI in your current workspace';
      else {
        const identity = this.identity
          ? await this.identity.get().catch(() => null)
          : null;
        const system = [
          ...(identity ? agentIdentityPromptLines(identity) : []),
          `Business: ${businessName || 'Sample business'}${industry ? ` (${industry})` : ''}`,
          prompt,
          'TEST RUN (Super Admin preview): no tool runs here. When you would call a tool, write one line [tool: name {arguments}] and carry on as if it worked.',
        ].join('\n');
        try {
          const res = await ai.generateForService(
            organizationId,
            AGENT_ONBOARDING_OPERATION,
            turns,
            system,
            { userId, timeoutMs: PREVIEW_TIMEOUT_MS },
          );
          reply = (res?.text ?? '').trim() || null;
          if (!reply) replyError = 'Veda gave no answer; try again';
        } catch (err) {
          this.logger.warn(
            `onboarding flow preview failed: ${err instanceof Error ? err.message : String(err)}`,
          );
          replyError = 'Veda could not answer right now; try again';
        }
      }
    }
    const ui = uiFor(flow, {
      ...facts,
      industry,
      plan,
      role: 'owner',
      answers,
      checklist: Object.fromEntries([...done].map((d) => [d, true])),
      lang: 'english',
    });
    return { prompt, plan: stepPlan, tools, reply, replyError, as, ui };
  }

  private ai(): AiCoreService | null {
    try {
      return this.moduleRef.get(AiCoreService, { strict: false });
    } catch {
      return null;
    }
  }
}
