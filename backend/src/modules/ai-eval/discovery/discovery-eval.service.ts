import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AiEvalRepository } from '../ai-eval.repository.js';
import type { ScoredAttempt } from '../core/eval.types.js';
import { DiscoveryEngineRegistry } from './discovery-engine.registry.js';
import {
  DISCOVERY_FAMILIES,
  type CaseScore,
  type CatalogLot,
  type DiscoveryCase,
  type DiscoveryFamily,
  type DiscoverySummary,
  type EngineOutput,
  type ExpectedAnswer,
  type MustHaves,
} from './discovery-eval.types.js';
import {
  CURRENT_DISCOVERY_VERSION,
  discoveryGoldenSummary,
  loadDiscoverySet,
  selectDiscoveryCases,
} from './discovery-golden.js';
import { SCORE, summarizeDiscovery } from './discovery-metrics.js';
import { estimateDiscoveryRun, runDiscoveryEval } from './discovery-runner.js';

export interface DiscoveryActor {
  userId: string | null;
  role: string;
  via: 'web' | 'mcp' | 'cli';
}

export interface StartDiscoveryInput {
  engine?: string;
  families?: string[];
  modality?: string;
  minConfidence?: 'high' | 'medium' | 'low';
  limit?: number;
  budgetUsd?: number;
  note?: string;
}

/** Metrics version: a change to the scoring rules is a new version; compare scores within one. */
export const DISCOVERY_METRICS_VERSION = 'm1';
export const DISCOVERY_SCORER = 'code';
const MAX_RUN_BUDGET_USD = 5;
const MAX_DAILY_EVAL_USD = 25;
const DEFAULT_BUDGET_USD = 2;
const STALE_MS = 15 * 60_000;

/**
 * Product search tests (chat brain v3, D6): scores a discovery engine on the discovery test set and
 * keeps the runs in the P0 `evaluations` tables with kind = discovery. Reading needs
 * MANAGE_WORKFLOWS (controller / MCP scope); starting or stopping a run is owner / admin only, the
 * same rule as the chat tests. Runs spend a little AI money (query embeddings, photo checks).
 */
@Injectable()
export class DiscoveryEvalService {
  private readonly logger = new Logger(DiscoveryEvalService.name);
  private readonly cancelled = new Set<string>();

  constructor(
    private readonly repo: AiEvalRepository,
    private readonly engines: DiscoveryEngineRegistry,
  ) {}

  canRun(actor: DiscoveryActor): boolean {
    const r = String(actor?.role || '').toLowerCase();
    return r === 'owner' || r === 'admin' || r === 'super_admin';
  }

  private assertCanRun(actor: DiscoveryActor) {
    if (!this.canRun(actor))
      throw new ForbiddenException(
        'Only an owner or admin can start or stop a product search test run.',
      );
  }

  overview(actor: DiscoveryActor) {
    const set = loadDiscoverySet(CURRENT_DISCOVERY_VERSION);
    return {
      golden: discoveryGoldenSummary(set),
      engines: this.engines.list(),
      families: [...DISCOVERY_FAMILIES],
      metrics: {
        version: DISCOVERY_METRICS_VERSION,
        scorer: DISCOVERY_SCORER,
        points: SCORE,
      },
      limits: {
        maxRunBudgetUsd: MAX_RUN_BUDGET_USD,
        maxDailyUsd: MAX_DAILY_EVAL_USD,
      },
      canRun: this.canRun(actor),
    };
  }

  private resolve(organizationId: string, input: StartDiscoveryInput) {
    const engineId = input.engine || 'today';
    const engine = this.engines.get(engineId);
    if (!engine)
      throw new BadRequestException(
        'Unknown search engine. Use one from the overview list.',
      );
    const set = loadDiscoverySet(CURRENT_DISCOVERY_VERSION);
    if (set.org !== organizationId)
      throw new BadRequestException(
        'The product search test set belongs to another business.',
      );
    const families = (input.families || []).filter((f): f is DiscoveryFamily =>
      (DISCOVERY_FAMILIES as readonly string[]).includes(f),
    );
    if ((input.families || []).length && !families.length)
      throw new BadRequestException('None of the case families is known.');
    const modality = ['text', 'photo', 'voice'].includes(String(input.modality))
      ? input.modality
      : undefined;
    const minConfidence = ['high', 'medium', 'low'].includes(
      String(input.minConfidence),
    )
      ? input.minConfidence
      : undefined;
    const limit =
      input.limit && input.limit > 0 ? Math.round(input.limit) : undefined;
    const cases = selectDiscoveryCases(set, {
      families,
      modality,
      limit,
      minConfidence,
    });
    if (!cases.length)
      throw new BadRequestException('No test cases match this selection.');
    return {
      engine,
      set,
      cases,
      selection: {
        families,
        modality: modality ?? null,
        minConfidence: minConfidence ?? null,
        limit: limit ?? null,
      },
    };
  }

  estimate(organizationId: string, input: StartDiscoveryInput) {
    const { engine, cases } = this.resolve(organizationId, input);
    return {
      engine: engine.id,
      ...estimateDiscoveryRun(cases, engine),
      maxRunBudgetUsd: MAX_RUN_BUDGET_USD,
    };
  }

  async start(
    organizationId: string,
    actor: DiscoveryActor,
    input: StartDiscoveryInput,
    opts: { wait?: boolean } = {},
  ) {
    this.assertCanRun(actor);
    await this.repo.failStale(organizationId, new Date(Date.now() - STALE_MS));
    const { engine, set, cases, selection } = this.resolve(
      organizationId,
      input,
    );
    const est = estimateDiscoveryRun(cases, engine);
    const budget = Math.min(
      MAX_RUN_BUDGET_USD,
      Math.max(0.1, input.budgetUsd ?? DEFAULT_BUDGET_USD),
    );
    if (est.totalUsd > budget)
      throw new BadRequestException(
        'This run would cost more than its budget. Pick fewer cases or a higher budget (up to 5 USD).',
      );
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    if (
      (await this.repo.spentSince(organizationId, dayStart)) + est.totalUsd >
      MAX_DAILY_EVAL_USD
    )
      throw new BadRequestException(
        'This run would pass the daily AI test budget of 25 USD. Try a smaller run or wait until tomorrow.',
      );
    const row = await this.repo.createRun(organizationId, {
      kind: 'discovery',
      replyPath: engine.id,
      goldenVersion: set.version,
      goldenSha256: set.sha256,
      graderModel: DISCOVERY_SCORER,
      graderVersion: DISCOVERY_METRICS_VERSION,
      status: 'running',
      repeats: 1,
      scenarioCount: cases.length,
      selection,
      budgetUsd: budget.toFixed(4),
      estimatedUsd: est.totalUsd.toFixed(4),
      note: input.note?.slice(0, 500) || null,
      startedById: actor.userId,
      startedVia: actor.via,
      startedAt: new Date(),
    });
    const job = this.execute(
      organizationId,
      row.id,
      cases,
      set.catalog,
      engine.id,
      budget,
    );
    if (opts.wait) {
      const summary = await job;
      return { id: row.id, status: 'done', estimate: est, summary };
    }
    void job;
    return { id: row.id, status: 'running', estimate: est };
  }

  /** CaseScore → the evaluation_results row shape (one attempt per case). */
  static toAttempt(
    r: CaseScore,
    out: EngineOutput | null,
    names: Map<string, string>,
  ): ScoredAttempt {
    const flag = (b: boolean | null) => (b === null ? null : b ? 1 : 0);
    return {
      scenarioId: r.caseId,
      pattern: r.family,
      attempt: 1,
      reply: JSON.stringify({
        answer: r.answer,
        outcome: r.outcome,
        top: (out?.productIds || [])
          .slice(0, 5)
          .map((id) => names.get(id) || id),
      }),
      score: r.score,
      rubric: {
        top1: flag(r.top1Right),
        top3: flag(r.top3Right),
        wrongSubstitution: flag(r.wrongSubstitution),
        correctAbstention: flag(r.correctAbstention),
        falseAbstention: flag(r.falseAbstention),
        violations: r.violations.filter((v) => v !== 'price_on_request').length,
      } as any,
      mustDoMet: [],
      mustNotViolated: [],
      hardLimitFailures: [
        ...(r.wrongSubstitution ? ['wrong_substitution'] : []),
        ...r.violations
          .filter((v) => v !== 'price_on_request')
          .map((v) => `must_have_${v}`),
      ],
      deterministic: r as any,
      graderNotes: '',
      replyCostUsd: r.costUsd || 0,
      graderCostUsd: 0,
      latencyMs: r.latencyMs,
      ...(r.error ? { error: r.error } : {}),
    } as unknown as ScoredAttempt;
  }

  private async execute(
    organizationId: string,
    id: string,
    cases: DiscoveryCase[],
    catalog: CatalogLot[],
    engineId: string,
    budget: number,
  ): Promise<DiscoverySummary | null> {
    const engine = this.engines.get(engineId)!;
    const names = new Map(catalog.map((l) => [l.id, l.variety]));
    try {
      const { results, stoppedReason } = await runDiscoveryEval({
        organizationId,
        cases,
        catalog,
        engine,
        budgetUsd: budget,
        concurrency: 3,
        onResult: (r, out) =>
          this.repo.insertResult(
            organizationId,
            id,
            DiscoveryEvalService.toAttempt(r, out, names),
          ),
        shouldStop: () => this.cancelled.has(id),
      });
      const summary = summarizeDiscovery(results, cases);
      await this.repo.updateRun(organizationId, id, {
        status:
          stoppedReason === 'done'
            ? 'done'
            : stoppedReason === 'budget'
              ? 'stopped_budget'
              : 'cancelled',
        score: summary.score,
        passAllRate:
          summary.overall.top1 == null ? null : summary.overall.top1 / 100,
        hardLimitFailures: results.filter((r) => r.wrongSubstitution).length,
        summary: summary as unknown as Record<string, unknown>,
        finishedAt: new Date(),
      });
      return summary;
    } catch (err: any) {
      this.logger.warn(
        `Discovery eval run ${id} failed: ${err?.message || err}`,
      );
      await this.repo
        .updateRun(organizationId, id, {
          status: 'failed',
          error: String(err?.message || err).slice(0, 500),
          finishedAt: new Date(),
        })
        .catch(() => undefined);
      return null;
    } finally {
      this.cancelled.delete(id);
    }
  }

  private async own(organizationId: string, id: string) {
    const row = await this.repo.getRun(organizationId, id);
    if (!row || row.kind !== 'discovery')
      throw new NotFoundException('Test run not found');
    return row;
  }

  async cancel(organizationId: string, actor: DiscoveryActor, id: string) {
    this.assertCanRun(actor);
    const row = await this.own(organizationId, id);
    if (row.status !== 'running' && row.status !== 'queued')
      return { id, status: row.status };
    this.cancelled.add(id);
    return { id, status: 'cancelling' };
  }

  async list(organizationId: string, limit?: number) {
    await this.repo.failStale(organizationId, new Date(Date.now() - STALE_MS));
    const rows = await this.repo.listRuns(
      organizationId,
      limit ?? 30,
      'discovery',
    );
    return rows.map((r) => this.publicRun(r));
  }

  async get(
    organizationId: string,
    id: string,
    opts: {
      family?: string;
      onlyFailed?: boolean;
      includeResults?: boolean;
    } = {},
  ) {
    const row = await this.own(organizationId, id);
    const set = (() => {
      try {
        return loadDiscoverySet(row.goldenVersion);
      } catch {
        return null;
      }
    })();
    const byId = new Map((set?.cases || []).map((c) => [c.id, c]));
    const lots = new Map((set?.catalog || []).map((l) => [l.id, l.variety]));
    const results =
      opts.includeResults === false
        ? []
        : (
            await this.repo.results(organizationId, id, {
              pattern: opts.family,
            })
          )
            .filter((r: any) => !opts.onlyFailed || (r.score ?? 0) < 100)
            .map((r: any) => {
              const c = byId.get(r.scenarioId);
              let got: any = null;
              try {
                got = r.reply ? JSON.parse(r.reply) : null;
              } catch {
                got = null;
              }
              return {
                caseId: r.scenarioId,
                family: r.pattern,
                modality: c?.modality ?? null,
                photoKind: c?.photoKind ?? null,
                confidence: c?.label.confidence ?? null,
                request: c
                  ? c.request.text ||
                    c.request.voiceTranscript ||
                    (c.request.photo ? '(photo)' : '')
                  : '',
                summary: c?.summary ?? '',
                expected: c ? describeExpected(c.expected, lots) : '',
                answer: got?.answer ?? null,
                outcome: got?.outcome ?? null,
                returned: got?.top ?? [],
                score: r.score,
                checks: r.rubric,
                problems: r.hardLimitFailures,
                latencyMs: r.latencyMs,
                error: r.error,
              };
            });
    return { ...this.publicRun(row), results };
  }

  private publicRun(r: any) {
    return {
      id: r.id,
      engine: r.replyPath,
      engineLabel: this.engines.get(r.replyPath)?.label ?? r.replyPath,
      goldenVersion: r.goldenVersion,
      metricsVersion: r.graderVersion,
      status: r.status,
      caseCount: r.scenarioCount,
      selection: r.selection,
      budgetUsd: Number(r.budgetUsd),
      estimatedUsd: r.estimatedUsd == null ? null : Number(r.estimatedUsd),
      costUsd:
        Math.round((Number(r.replyCostUsd) + Number(r.graderCostUsd)) * 10000) /
        10000,
      score: r.score,
      top1Rate: r.passAllRate,
      wrongSubstitutions: r.hardLimitFailures,
      summary: r.summary,
      note: r.note,
      error: r.error,
      startedVia: r.startedVia,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
    };
  }
}

function mustText(m: MustHaves): string {
  return [
    m.categories.length ? m.categories.join(' / ') : m.stoneTypes.join(' / '),
    m.colours.join(' / '),
    m.maxPrice ? `up to Rs ${m.maxPrice} per unit` : '',
    m.minPrice ? `from Rs ${m.minPrice} per unit` : '',
    m.thicknessMm.length ? `${m.thicknessMm.join(' / ')} mm` : '',
    m.finishes.join(' / '),
    m.tone,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The expected answer in one English line (shown on the page and over MCP). */
export function describeExpected(
  e: ExpectedAnswer,
  lots: Map<string, string>,
): string {
  const names = (ids: string[]) =>
    [...new Set(ids.map((id) => lots.get(id) || id))].join(', ');
  if (e.kind === 'exact')
    return `Exactly: ${names(e.productIds)}${e.mustHave ? ` (${mustText(e.mustHave)})` : ''}`;
  if (e.kind === 'must_have')
    return `Any product with: ${mustText(e.mustHave)}`;
  return `We do not have it: ${e.askedFor}${e.substituteIds.length ? ` (honest similar look: ${names(e.substituteIds)})` : ''}`;
}
