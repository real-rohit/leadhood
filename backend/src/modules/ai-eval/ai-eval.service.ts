import type { EvalReplyPath } from './core/eval.types.js';
import { loadBusinessLine } from './core/business-line.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { providerApiKey } from '../ai/utils/ai-service-routing.util.js';
import { AiEvalRepository } from './ai-eval.repository.js';
import { claudeGraderClient } from './core/claude-grader.client.js';
import {
  GOLDEN_PATTERNS,
  type GoldenPattern,
  type ScoredAttempt,
} from './core/eval.types.js';
import {
  CURRENT_GOLDEN_VERSION,
  goldenSummary,
  loadGoldenSet,
  selectScenarios,
} from './core/golden-set.js';
import { GRADER_MODEL, GRADER_VERSION, summarize } from './core/grader.js';
import { estimateRunCost, runEval, type GraderClient } from './core/runner.js';
import { EvalReplyPathRegistry } from './reply-path.registry.js';

export interface EvalActor {
  userId: string | null;
  role: string;
  via: 'web' | 'mcp' | 'cli';
}

export interface StartEvalInput {
  replyPath?: string;
  patterns?: string[];
  limit?: number;
  repeats?: number;
  budgetUsd?: number;
  note?: string;
  /** Only these golden scenarios (F5 "Test this version"). */
  scenarioIds?: string[];
}

/** F5: run with a reply path built for this run (a not-yet-live agent version) instead of a registered one. */
export interface StartEvalOptions {
  path?: EvalReplyPath;
}

/** Hard ceiling of one run and of one org per day (USD). Eval runs spend real AI money. */
export const MAX_RUN_BUDGET_USD = 25;
export const MAX_DAILY_EVAL_USD = 25;
const DEFAULT_BUDGET_USD = 10;
const STALE_MS = 15 * 60_000;

/**
 * Golden-set evaluation runs (chat brain v3, P0). Reading needs MANAGE_WORKFLOWS (the controller /
 * MCP scope); starting or cancelling a run is owner / admin only (assertCanRun), the same rule on
 * web and MCP. A run is one promise in this process, with a heartbeat on the row; a restart marks
 * it failed the next time this org lists or starts runs.
 */
@Injectable()
export class AiEvalService {
  private readonly logger = new Logger(AiEvalService.name);
  private readonly cancelled = new Set<string>();
  /** Test hook: replace the grader (never used in production code paths). */
  graderFactory: ((organizationId: string) => Promise<GraderClient>) | null =
    null;

  constructor(
    private readonly repo: AiEvalRepository,
    private readonly paths: EvalReplyPathRegistry,
    private readonly aiCore: AiCoreService,
  ) {}

  /** How the grader names this business (its own profile); neutral when it cannot be read. */
  private async businessLine(organizationId: string): Promise<string | undefined> {
    try {
      return await this.repo.withOrg(organizationId, (tx) =>
        loadBusinessLine(tx, organizationId),
      );
    } catch {
      return undefined;
    }
  }

  canRun(actor: EvalActor): boolean {
    const r = String(actor?.role || '').toLowerCase();
    return r === 'owner' || r === 'admin' || r === 'super_admin';
  }

  private assertCanRun(actor: EvalActor) {
    if (!this.canRun(actor))
      throw new ForbiddenException(
        'Only an owner or admin can start or stop an AI test run.',
      );
  }

  overview(actor: EvalActor) {
    const set = loadGoldenSet(CURRENT_GOLDEN_VERSION);
    return {
      golden: goldenSummary(set),
      replyPaths: this.paths.list(),
      patterns: [...GOLDEN_PATTERNS],
      grader: { model: GRADER_MODEL, version: GRADER_VERSION },
      limits: {
        maxRunBudgetUsd: MAX_RUN_BUDGET_USD,
        maxDailyUsd: MAX_DAILY_EVAL_USD,
        maxRepeats: 5,
      },
      canRun: this.canRun(actor),
    };
  }

  private resolve(input: StartEvalInput, opts: StartEvalOptions = {}) {
    const pathId = input.replyPath || 'recorded';
    const path = opts.path ?? this.paths.get(pathId);
    if (!path)
      throw new BadRequestException(
        'Unknown reply path. Use one from the overview list.',
      );
    const patterns = (input.patterns || []).filter((p): p is GoldenPattern =>
      (GOLDEN_PATTERNS as readonly string[]).includes(p),
    );
    if ((input.patterns || []).length && !patterns.length)
      throw new BadRequestException('None of the patterns is known.');
    const repeats = Math.max(1, Math.min(5, Math.round(input.repeats ?? 3)));
    const limit =
      input.limit && input.limit > 0 ? Math.round(input.limit) : undefined;
    const set = loadGoldenSet(CURRENT_GOLDEN_VERSION);
    const scenarios = selectScenarios(set, {
      patterns,
      limit,
      scenarioIds: input.scenarioIds?.length ? input.scenarioIds : undefined,
    });
    if (!scenarios.length)
      throw new BadRequestException('No test scenarios match this selection.');
    return { path, set, scenarios, repeats, patterns, limit };
  }

  estimate(_organizationId: string, input: StartEvalInput, opts: StartEvalOptions = {}) {
    const { path, scenarios, repeats } = this.resolve(input, opts);
    const est = estimateRunCost(scenarios, path, repeats);
    return { replyPath: path.id, ...est, maxRunBudgetUsd: MAX_RUN_BUDGET_USD };
  }

  private async graderFor(organizationId: string): Promise<GraderClient> {
    if (this.graderFactory) return this.graderFactory(organizationId);
    const settings = await this.aiCore.getSettings(organizationId);
    const key =
      providerApiKey(settings, 'claude') || process.env.ANTHROPIC_API_KEY || '';
    if (!key)
      throw new BadRequestException(
        'A Claude API key is needed to grade (Settings → AI → Models).',
      );
    return claudeGraderClient(key);
  }

  async start(
    organizationId: string,
    actor: EvalActor,
    input: StartEvalInput,
    opts: StartEvalOptions = {},
  ) {
    this.assertCanRun(actor);
    await this.repo.failStale(organizationId, new Date(Date.now() - STALE_MS));
    const { path, set, scenarios, repeats, patterns, limit } =
      this.resolve(input, opts);
    const est = estimateRunCost(scenarios, path, repeats);
    const budget = Math.min(
      MAX_RUN_BUDGET_USD,
      Math.max(0.5, input.budgetUsd ?? DEFAULT_BUDGET_USD),
    );
    if (est.totalUsd > budget) {
      throw new BadRequestException(
        'This run would cost more than its budget. Pick fewer scenarios, fewer repeats, or a higher budget (up to 25 USD).',
      );
    }
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const spentToday = await this.repo.spentSince(organizationId, dayStart);
    if (spentToday + est.totalUsd > MAX_DAILY_EVAL_USD) {
      throw new BadRequestException(
        'This run would pass the daily AI test budget of 25 USD. Try a smaller run or wait until tomorrow.',
      );
    }
    const grader = await this.graderFor(organizationId);
    const row = await this.repo.createRun(organizationId, {
      replyPath: path.id,
      goldenVersion: set.version,
      goldenSha256: set.sha256,
      graderModel: GRADER_MODEL,
      graderVersion: GRADER_VERSION,
      status: 'running',
      repeats,
      scenarioCount: scenarios.length,
      selection: { patterns, limit: limit ?? null },
      budgetUsd: budget.toFixed(4),
      estimatedUsd: est.totalUsd.toFixed(4),
      note: input.note?.slice(0, 500) || null,
      startedById: actor.userId,
      startedVia: actor.via,
      startedAt: new Date(),
    });
    // Runs in the background; the row's heartbeat (updated_at) moves after every attempt.
    void this.execute(
      organizationId,
      row.id,
      scenarios,
      path,
      repeats,
      budget,
      grader,
    );
    return { id: row.id, status: 'running', estimate: est };
  }

  private async execute(
    organizationId: string,
    id: string,
    scenarios: ReturnType<typeof selectScenarios>,
    path: EvalReplyPath,
    repeats: number,
    budget: number,
    grader: GraderClient,
  ): Promise<ScoredAttempt[]> {
    try {
      const { results, stoppedReason } = await runEval({
        organizationId,
        scenarios,
        path,
        grader,
        repeats,
        budgetUsd: budget,
        concurrency: 4,
        onResult: (r) => this.repo.insertResult(organizationId, id, r),
        shouldStop: () => this.cancelled.has(id),
        businessLine: await this.businessLine(organizationId),
      });
      const summary = summarize(results);
      await this.repo.updateRun(organizationId, id, {
        status:
          stoppedReason === 'done'
            ? 'done'
            : stoppedReason === 'budget'
              ? 'stopped_budget'
              : 'cancelled',
        score: summary.score,
        passAllRate: summary.passAllRate,
        hardLimitFailures: summary.hardLimitFailures,
        summary: summary as unknown as Record<string, unknown>,
        finishedAt: new Date(),
      });
      return results;
    } catch (err: any) {
      this.logger.warn(`AI eval run ${id} failed: ${err?.message || err}`);
      await this.repo
        .updateRun(organizationId, id, {
          status: 'failed',
          error: String(err?.message || err).slice(0, 500),
          finishedAt: new Date(),
        })
        .catch(() => undefined);
      return [];
    } finally {
      this.cancelled.delete(id);
    }
  }

  async cancel(organizationId: string, actor: EvalActor, id: string) {
    this.assertCanRun(actor);
    const row = await this.repo.getRun(organizationId, id);
    if (!row) throw new NotFoundException('Test run not found');
    if (row.status !== 'running' && row.status !== 'queued')
      return { id, status: row.status };
    this.cancelled.add(id);
    return { id, status: 'cancelling' };
  }

  async list(organizationId: string, limit?: number) {
    await this.repo.failStale(organizationId, new Date(Date.now() - STALE_MS));
    const rows = await this.repo.listRuns(organizationId, limit ?? 30);
    return rows.map((r) => this.publicRun(r));
  }

  async get(
    organizationId: string,
    id: string,
    opts: { pattern?: string; includeResults?: boolean } = {},
  ) {
    const row = await this.repo.getRun(organizationId, id);
    // Product search runs (kind discovery, D6) are read through DiscoveryEvalService.
    if (!row || (row.kind ?? 'chat') !== 'chat')
      throw new NotFoundException('Test run not found');
    const set = (() => {
      try {
        return loadGoldenSet(row.goldenVersion);
      } catch {
        return null;
      }
    })();
    const byId = new Map((set?.scenarios || []).map((s) => [s.id, s]));
    const results =
      opts.includeResults === false
        ? []
        : (
            await this.repo.results(organizationId, id, {
              pattern: opts.pattern,
            })
          ).map((r: any) => {
            const s = byId.get(r.scenarioId);
            return {
              scenarioId: r.scenarioId,
              pattern: r.pattern,
              attempt: r.attempt,
              score: r.score,
              reply: r.reply,
              rubric: r.rubric,
              mustDo: (s?.mustDo || []).map((text, i) => ({
                text,
                met: !!r.mustDoMet?.[i],
              })),
              mustNot: (s?.mustNot || []).map((text, i) => ({
                text,
                violated: !!r.mustNotViolated?.[i],
              })),
              hardLimitFailures: r.hardLimitFailures,
              graderNotes: r.graderNotes,
              customerTurn: s?.customerTurn || [],
              skipped: r.skipped,
              error: r.error,
            };
          });
    return { ...this.publicRun(row), results };
  }

  private publicRun(r: any) {
    return {
      id: r.id,
      replyPath: r.replyPath,
      replyPathLabel: this.paths.get(r.replyPath)?.label ?? r.replyPath,
      goldenVersion: r.goldenVersion,
      graderModel: r.graderModel,
      graderVersion: r.graderVersion,
      status: r.status,
      repeats: r.repeats,
      scenarioCount: r.scenarioCount,
      selection: r.selection,
      budgetUsd: Number(r.budgetUsd),
      estimatedUsd: r.estimatedUsd == null ? null : Number(r.estimatedUsd),
      costUsd:
        Math.round((Number(r.replyCostUsd) + Number(r.graderCostUsd)) * 10000) /
        10000,
      score: r.score,
      passAllRate: r.passAllRate,
      hardLimitFailures: r.hardLimitFailures,
      summary: r.summary,
      costPerTurnUsd:
        r.costPerTurnUsd == null ? null : Number(r.costPerTurnUsd),
      note: r.note,
      error: r.error,
      startedVia: r.startedVia,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    };
  }
}
