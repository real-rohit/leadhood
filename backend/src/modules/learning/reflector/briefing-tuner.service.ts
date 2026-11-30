import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, ne, or, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiMistakes } from '../../../core/database/schema/index.js';
import {
  BRIEFING_TUNER_MODEL,
  MAX_EDITS,
  TUNER_SCHEMA,
  TUNER_SYSTEM,
  applyBriefingEdit,
  briefingDiff,
  buildTunerPrompt,
  type BriefingEdit,
  type FailedCase,
} from './briefing-tuner.util.js';
import { ReflectorRepository } from './reflector.repository.js';
import {
  isOwnerOrAdmin,
  ReflectorSettingsService,
  type ReflectorActor,
} from './reflector-settings.service.js';
import { ReflectorService } from './reflector.service.js';

const PASS_MARK = 70;
const MISTAKE_DAYS = 14;

/**
 * Weekly briefing-improvement run (offline). Failed golden scenarios of the last brain v3 test run and
 * recent labelled mistakes go to one model call that proposes up to three briefing edits; each edit is
 * scored on the golden set (regression probe); the best one goes to the approval queue with its
 * before / after replies. It never changes the live briefing.
 */
@Injectable()
export class BriefingTunerService {
  private readonly logger = new Logger(BriefingTunerService.name);
  /** Test hook: replace the model call. */
  proposer:
    | ((
        system: string,
        prompt: string,
      ) => Promise<{ edits: BriefingEdit[]; costUsd: number }>)
    | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ReflectorRepository,
    private readonly settings: ReflectorSettingsService,
    private readonly reflector: ReflectorService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Test hooks: the eval service and the brain config without the lazy imports. */
  deps: { evals: any; brainConfig: (org: string) => Promise<any> } | null =
    null;

  private async evals() {
    if (this.deps) return this.deps.evals;
    const mod = await import('../../ai-eval/ai-eval.service.js');
    return this.moduleRef.get(mod.AiEvalService, { strict: false });
  }

  private async brainConfig(org: string) {
    if (this.deps) return this.deps.brainConfig(org);
    const c = await import('../../ai/brain-v3/contracts.js');
    const p = this.moduleRef.get<any>(c.BRAIN_CONFIG_PROVIDER, {
      strict: false,
    });
    return p ? p.load(org) : null;
  }

  private async propose(org: string, system: string, prompt: string) {
    if (this.proposer) return this.proposer(system, prompt);
    const [
      { AiCoreService },
      { providerApiKey },
      { ClaudeProvider },
      { costUsd },
    ] = await Promise.all([
      import('../../ai/services/ai-core.service.js'),
      import('../../ai/utils/ai-service-routing.util.js'),
      import('../../ai/providers/claude.provider.js'),
      import('../../ai-eval/core/grader.js'),
    ]);
    const core = this.moduleRef.get(AiCoreService, { strict: false });
    const key =
      providerApiKey(await core.getSettings(org), 'claude') ||
      process.env.ANTHROPIC_API_KEY ||
      '';
    if (!key)
      throw new BadRequestException(
        'A Claude API key is needed (Settings → AI → Models).',
      );
    const provider = new ClaudeProvider({
      apiKey: key,
      model: BRIEFING_TUNER_MODEL,
      effort: 'medium',
    } as any);
    const res = await provider.generateStructured<{ edits: BriefingEdit[] }>(
      prompt,
      TUNER_SCHEMA as any,
      system,
    );
    return {
      edits: res.data?.edits ?? [],
      costUsd: costUsd(BRIEFING_TUNER_MODEL, res.usage),
    };
  }

  /** Failed golden scenarios of the latest finished brain v3 run, plus labelled mistakes. */
  async failedCases(
    org: string,
  ): Promise<{ cases: FailedCase[]; evaluationId: string | null }> {
    const evals = await this.evals();
    const runs = await evals.list(org, 30);
    const last = runs.find(
      (r: any) => r.replyPath === 'brain_v3' && r.status === 'done',
    );
    const cases: FailedCase[] = [];
    if (last) {
      const full = await evals.get(org, last.id, { includeResults: true });
      for (const r of full.results as any[]) {
        if (r.attempt !== 1) continue;
        const bad =
          (r.score ?? 100) < PASS_MARK ||
          (r.hardLimitFailures ?? []).length > 0;
        if (!bad) continue;
        cases.push({
          ref: r.scenarioId,
          pattern: r.pattern,
          customerTurn: (r.customerTurn ?? []).join(' / '),
          reply: r.reply,
          whatWentWrong: [
            r.graderNotes,
            ...(r.mustDo ?? [])
              .filter((m: any) => !m.met)
              .map((m: any) => `missed: ${m.text}`),
            ...(r.mustNot ?? [])
              .filter((m: any) => m.violated)
              .map((m: any) => `did: ${m.text}`),
            ...(r.hardLimitFailures ?? []).map(
              (h: string) => `hard limit: ${h}`,
            ),
          ]
            .filter(Boolean)
            .join('; '),
        });
      }
    }
    const since = new Date(Date.now() - MISTAKE_DAYS * 86400_000);
    const mistakes = await this.database.db
      .select({
        id: aiMistakes.id,
        kind: aiMistakes.kind,
        description: aiMistakes.description,
        evidence: aiMistakes.evidence,
      })
      .from(aiMistakes)
      .where(
        and(
          eq(aiMistakes.organizationId, org),
          gte(aiMistakes.createdAt, since),
          or(
            isNull(aiMistakes.reviewVerdict),
            ne(aiMistakes.reviewVerdict, 'false_positive'),
          ),
        ),
      )
      .orderBy(desc(aiMistakes.createdAt))
      .limit(10);
    for (const m of mistakes)
      cases.push({
        ref: `mistake:${m.id}`,
        pattern: `labelled_mistake${m.kind ? `:${m.kind}` : ''}`,
        customerTurn: '',
        reply: m.evidence ?? null,
        whatWentWrong: m.description,
      });
    return { cases, evaluationId: last?.id ?? null };
  }

  /**
   * Proposes edits, stores each as a briefing-edit lesson, and starts its golden-set score (paid).
   * Dry run: the edits are stored and scored, but nothing reaches the approval queue.
   */
  async run(actor: ReflectorActor, opts: { dryRun?: boolean } = {}) {
    const org = actor.organizationId;
    if (actor.kind !== 'system') {
      if (actor.kind === 'ai' || !actor.userId || !isOwnerOrAdmin(actor.role))
        throw new ForbiddenException(
          'Only an owner or admin can start the briefing-improvement run.',
        );
    }
    const dryRun = opts.dryRun !== false;
    const base = await this.brainConfig(org);
    if (!base?.briefing?.trim())
      throw new BadRequestException(
        'The new chat brain has no briefing for this business yet, so there is nothing to improve.',
      );
    const { cases, evaluationId } = await this.failedCases(org);
    const run = await this.repo.createRun(org, {
      kind: 'briefing',
      dryRun,
      status: 'running',
      settings: { sourceEvaluationId: evaluationId } as any,
      startedById: actor.userId,
      startedVia: actor.via,
    });
    try {
      if (!cases.length) {
        await this.repo.updateRun(org, run.id, {
          status: 'done',
          summary: {
            failures: 0,
            edits: 0,
            note: 'No failed scenarios or labelled mistakes to learn from.',
          },
          finishedAt: new Date(),
        });
        return this.reflector.getRun(org, run.id);
      }
      const { edits, costUsd } = await this.propose(
        org,
        TUNER_SYSTEM,
        buildTunerPrompt(base.briefing, cases),
      );
      const rows: any[] = [];
      const refused: string[] = [];
      for (const e of edits.slice(0, MAX_EDITS)) {
        const after = applyBriefingEdit(base.briefing, e);
        if (!after) {
          refused.push(e.why);
          continue;
        }
        rows.push({
          runId: run.id,
          kind: 'briefing_edit',
          signature: createHash('sha256')
            .update(`briefing#${after}`)
            .digest('hex')
            .slice(0, 40),
          statement: `Proposed briefing edit: ${String(e.why).slice(0, 400)} (aimed at ${e.targets.length} of ${cases.length} failures).`,
          move: e.text.slice(0, 1500),
          sampleSize: cases.length,
          evidence: { targets: e.targets.slice(0, 30) } as any,
          verdict: 'pending',
          status: 'awaiting_regression',
          reasons: [],
          briefingEdit: {
            op: e.op,
            find: e.find ?? null,
            text: e.text,
            why: e.why,
            before: base.briefing,
            after,
            diff: briefingDiff(base.briefing, after),
          } as any,
          lessonTests: null,
        });
      }
      const saved = await this.repo.insertHypotheses(org, rows);
      await this.repo.updateRun(org, run.id, {
        status: 'done',
        costUsd: costUsd.toFixed(4),
        summary: {
          failures: cases.length,
          edits: saved.length,
          refused,
          sourceEvaluationId: evaluationId,
        },
        finishedAt: new Date(),
      });
      for (const h of saved)
        await this.reflector
          .startRegression(actor, h.id)
          .catch((err) =>
            this.logger.warn(
              `briefing edit ${h.id} not scored: ${err?.message || err}`,
            ),
          );
      return this.reflector.getRun(org, run.id);
    } catch (err: any) {
      await this.repo.updateRun(org, run.id, {
        status: 'failed',
        error: String(err?.message || err).slice(0, 500),
        finishedAt: new Date(),
      });
      throw err;
    }
  }
}
