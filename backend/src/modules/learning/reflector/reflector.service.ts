import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizationMemberships } from '../../../core/database/schema/index.js';
import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { LEARNING_MODULE_KEY, type EvidenceRef } from '../contracts.js';
import { LearningCandidatesService } from '../learning-candidates.service.js';
import { pickBestEdit } from './briefing-tuner.util.js';
import {
  addedHardLimitHits,
  combineVerdict,
  narrowedScope,
  regressionVerdict,
  runFreeProbes,
} from './lesson-probes.util.js';
import {
  applyLessonToBriefing,
  LessonReplyPath,
  scopeSentence,
  type LessonOverlay,
} from './lesson-reply-path.js';
import { DbReflectorDataSource } from './reflector-db.source.js';
import {
  isDecided,
  type ReflectorDataSource,
} from './reflector-data.source.js';
import {
  assertNoRequestCandidates,
  hypothesisSignature,
  indexBehaviours,
  reflect,
  requestReport,
} from './reflector-core.util.js';
import { BEHAVIOUR_BY_KEY } from './reflector-features.util.js';
import { ReflectorRepository } from './reflector.repository.js';
import {
  isOwnerOrAdmin,
  ReflectorSettingsService,
  type ReflectorActor,
} from './reflector-settings.service.js';
import {
  assertCorrelationWording,
  segmentLabel,
} from './reflector-wording.util.js';
import type {
  AddedHardLimitHit,
  Hypothesis,
  LessonTestResult,
  RegressionProbe,
  Segment,
} from './reflector.types.js';

/** Hypotheses written per run at most (the strongest first). */
const MAX_HYPOTHESES = 12;
/** A rejected or open lesson is tried again only when its segment has this much more data. */
const RETRY_GROWTH = 1.5;
/** A baseline run of the reply path is reused for this long. */
const BASELINE_TTL_MS = 7 * 86400_000;

export interface EvalDeps {
  evals: any;
  registry: any;
  brain: any;
  configs: any;
  BrainV3EvalReplyPath: new (
    brain: any,
    configs: any,
  ) => { estimateReplyCostUsd(s: any): number };
}

export interface RunReflectorInput {
  dryRun?: boolean;
  segment?: Partial<Segment> | null;
}

/**
 * The weekly reflector (chat brain v3, P12): won vs lost per segment → hypotheses → lesson tests →
 * (only when they pass, and only outside a dry run) a learning candidate through P9's public service,
 * which a person approves or rejects. Customer requests are counted into the owner report only.
 */
@Injectable()
export class ReflectorService {
  private readonly logger = new Logger(ReflectorService.name);
  /** Test hook: another source (P7 episodes later, a fixture in tests). */
  source: ReflectorDataSource;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ReflectorRepository,
    readonly settings: ReflectorSettingsService,
    private readonly candidates: LearningCandidatesService,
    private readonly moduleRef: ModuleRef,
    dbSource: DbReflectorDataSource,
  ) {
    this.source = dbSource;
  }

  private assertPerson(actor: ReflectorActor) {
    if (actor.kind === 'ai' || actor.kind === 'system' || !actor.userId)
      throw new ForbiddenException(
        'Only a person can run the reflector for real or start a paid lesson test.',
      );
    if (!isOwnerOrAdmin(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can run the reflector for real or start a paid lesson test.',
      );
  }

  // ───────────────────────────── Run ─────────────────────────────

  /**
   * One reflector run. Dry run (the default for people and MCP): report + lesson tests stored for
   * reading, no candidate. A real run (the weekly job, or an owner / admin with dryRun false) needs the
   * learning switch on, and still writes a candidate only after every probe passed.
   */
  async run(actor: ReflectorActor, input: RunReflectorInput = {}) {
    const org = actor.organizationId;
    const dryRun = input.dryRun !== false;
    if (!dryRun && actor.kind !== 'system') this.assertPerson(actor);
    if (
      !dryRun &&
      !(await orgModuleOn(this.database.db, org, LEARNING_MODULE_KEY))
    )
      throw new ForbiddenException(
        'AI training is not switched on for this business yet. A dry run still works.',
      );
    const settings = await this.settings.get(org);
    const segment = cleanSegment(input.segment);
    const run = await this.repo.createRun(org, {
      kind: 'reflector',
      dryRun,
      status: 'running',
      segmentFilter: segment,
      settings: settings as any,
      startedById: actor.userId,
      startedVia: actor.via === 'job' ? 'job' : actor.via,
    });
    try {
      const since = Date.now() - settings.lookbackDays * 86400_000;
      const [all, notStocked, vocab] = await Promise.all([
        this.source.conversations(org, since, settings),
        this.source.notStockedNames(org),
        this.source.vocabulary(org),
      ]);
      const decided = all.filter(isDecided);
      const index = indexBehaviours(decided, vocab);
      const res = reflect(decided, settings, { segment, index });
      const report = requestReport(
        all,
        notStocked,
        settings.lookbackDays,
        vocab,
      );
      const ranked = [...res.hypotheses]
        .sort((a, b) => Math.abs(b.comparison.z) - Math.abs(a.comparison.z))
        .slice(0, MAX_HYPOTHESES);
      const rows: any[] = [];
      for (const h of ranked) {
        const tests = runFreeProbes(h, decided, index, settings);
        const signature = hypothesisSignature(h);
        let status = statusFor(tests, dryRun);
        if (!dryRun && status === 'awaiting_regression') {
          const open = await this.repo.openBySignature(org, signature);
          const blocking = open.find(
            (o: any) =>
              [
                'awaiting_regression',
                'regression_running',
                'candidate_created',
              ].includes(o.status) ||
              (o.status === 'rejected' &&
                h.sampleSize < o.sampleSize * RETRY_GROWTH),
          );
          if (blocking) status = 'already_open';
        }
        rows.push(hypothesisRow(run.id, h, tests, signature, status));
      }
      const saved = await this.repo.insertHypotheses(org, rows);
      const summary = {
        conversations: all.length,
        decided: decided.length,
        won: decided.filter((c) => c.outcome === 'won').length,
        lost: decided.filter((c) => c.outcome === 'lost').length,
        segments: res.segments,
        hypotheses: saved.length,
        observations: res.observations.map((o) => ({
          behaviour: o.behaviour.key,
          segment: o.segment,
          statement: o.statement,
          reason: o.behaviour.outcomeAdjacent
            ? 'outcome_adjacent'
            : 'no_move_for_the_ai',
        })),
        verdicts: countBy(saved, (r: any) => r.verdict),
        caveats: [
          'Outcomes are lead stages that staff set themselves; a person who marks leads Lost quickly changes the counts.',
          'Lead assignment is not random and lead quality differs by source; the comparisons are not adjusted for it.',
          'Product family comes from the lead products when set, otherwise from words in the chat.',
        ],
      };
      await this.repo.updateRun(org, run.id, {
        status: 'done',
        summary,
        report: report as any,
        finishedAt: new Date(),
      });
      if (!dryRun && settings.autoRegression) {
        for (const r of saved.filter(
          (x: any) => x.status === 'awaiting_regression',
        ))
          await this.startRegression(
            { ...actor, kind: 'system', via: 'job' },
            r.id,
            { auto: true },
          ).catch((e) =>
            this.logger.warn(
              `regression probe not started: ${e?.message || e}`,
            ),
          );
      }
      return this.getRun(org, run.id);
    } catch (err: any) {
      await this.repo.updateRun(org, run.id, {
        status: 'failed',
        error: String(err?.message || err).slice(0, 500),
        finishedAt: new Date(),
      });
      throw err;
    }
  }

  // ───────────────────────────── Regression probe ─────────────────────────────

  /** Test hook: the eval runner, reply-path registry and brain v3 without the lazy imports. */
  evalDeps: (() => Promise<EvalDeps>) | null = null;

  private evalStuff(): Promise<EvalDeps> {
    if (this.evalDeps) return this.evalDeps();
    // Reached lazily (strict: false): a static import would tie the learning module to the AI graph.
    return Promise.all([
      import('../../ai-eval/ai-eval.service.js'),
      import('../../ai-eval/reply-path.registry.js'),
      import('../../ai/brain-v3/brain-v3.service.js'),
      import('../../ai/brain-v3/contracts.js'),
      import('../../ai/brain-v3/brain-v3.eval-path.js'),
    ]).then(([evalMod, regMod, brainMod, contracts, pathMod]) => ({
      evals: this.moduleRef.get(evalMod.AiEvalService, { strict: false }),
      registry: this.moduleRef.get(regMod.EvalReplyPathRegistry, {
        strict: false,
      }),
      brain: this.moduleRef.get(brainMod.BrainV3Service, { strict: false }),
      configs: this.moduleRef.get<any>(contracts.BRAIN_CONFIG_PROVIDER, {
        strict: false,
      }),
      BrainV3EvalReplyPath: pathMod.BrainV3EvalReplyPath,
    }));
  }

  /** Who the paid golden-set runs are started as: the person, or (weekly job) whoever switched it on. */
  private async evalActor(actor: ReflectorActor) {
    if (actor.kind !== 'system') {
      this.assertPerson(actor);
      return {
        userId: actor.userId,
        role: actor.role,
        via: actor.via === 'mcp' ? 'mcp' : 'web',
      } as const;
    }
    const s = await this.settings.get(actor.organizationId);
    if (!s.enabledById)
      throw new ForbiddenException('Nobody switched the weekly reflector on.');
    const [m] = await this.database.db
      .select({ role: organizationMemberships.role })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, actor.organizationId),
          eq(organizationMemberships.userId, s.enabledById),
        ),
      )
      .limit(1);
    if (!m || !isOwnerOrAdmin(m.role))
      throw new ForbiddenException(
        'The person who switched the reflector on is no longer an owner or admin.',
      );
    return { userId: s.enabledById, role: m.role, via: 'cli' } as const;
  }

  /**
   * The regression probe: the golden set through P0's runner on brain v3 with the lesson added to the
   * briefing, and the same selection without it (a recent baseline run is reused). Spends AI money.
   */
  async startRegression(
    actor: ReflectorActor,
    hypothesisId: string,
    opts: { auto?: boolean; limit?: number; repeats?: number } = {},
  ) {
    const org = actor.organizationId;
    const h = await this.repo.getHypothesis(org, hypothesisId);
    if (!h) throw new NotFoundException('Lesson not found');
    if (
      h.status !== 'awaiting_regression' &&
      h.status !== 'kept' &&
      h.status !== 'narrowed'
    )
      throw new BadRequestException(
        'This lesson cannot be tested now: it was rejected, is already running, or already went to approval.',
      );
    const who = await this.evalActor(actor);
    const settings = await this.settings.get(org);
    const s = await this.evalStuff();
    if (!s.evals || !s.registry || !s.brain || !s.configs)
      throw new BadRequestException(
        'The new chat brain is not available here, so the golden-set test cannot run.',
      );
    const base = await s.configs.load(org);
    if (!base?.briefing?.trim())
      throw new BadRequestException(
        'The new chat brain has no briefing for this business yet, so the lesson cannot be tested.',
      );
    const overlay: LessonOverlay = {
      move: h.move ?? '',
      scope: (h.scope ?? h.segment) as Segment,
      replaceBriefing:
        h.kind === 'briefing_edit' ? (h.briefingEdit?.after ?? null) : null,
    };
    if (!overlay.move && overlay.replaceBriefing == null)
      throw new BadRequestException('This lesson has no move to test.');
    const pathId = `lesson_${h.id.slice(0, 8)}`;
    const baselinePath = new s.BrainV3EvalReplyPath(s.brain, s.configs);
    s.registry.register(
      new LessonReplyPath(
        pathId,
        `Lesson test: ${String(h.move ?? 'briefing edit').slice(0, 60)}`,
        s.brain,
        { ...base, briefing: applyLessonToBriefing(base.briefing, overlay) },
        (sc) => baselinePath.estimateReplyCostUsd(sc),
      ),
    );
    const limit = opts.limit ?? (settings.regressionScenarioLimit || undefined);
    const repeats = opts.repeats ?? settings.regressionRepeats;
    const budget = settings.regressionBudgetUsd / 2;
    let baselineId: string | null = null;
    const recent = await s.evals.list(org, 30);
    const reuse = recent.find(
      (r: any) =>
        r.replyPath === 'brain_v3' &&
        // A baseline still running is reused too: two lessons started together share one.
        (r.status === 'done' || r.status === 'running') &&
        r.repeats === repeats &&
        (r.selection?.limit ?? null) === (limit ?? null) &&
        !r.selection?.patterns?.length &&
        Date.now() - new Date(r.createdAt ?? r.finishedAt ?? 0).getTime() <
          BASELINE_TTL_MS,
    );
    if (reuse) baselineId = reuse.id;
    else {
      const b = await s.evals.start(org, who as any, {
        replyPath: 'brain_v3',
        limit,
        repeats,
        budgetUsd: budget,
        note: 'Lesson test baseline (reflector)',
      });
      baselineId = b.id;
    }
    const run = await s.evals.start(org, who as any, {
      replyPath: pathId,
      limit,
      repeats,
      budgetUsd: budget,
      note: `Lesson test: ${String(h.move ?? 'briefing edit').slice(0, 200)}`,
    });
    const tests = (h.lessonTests ?? {}) as LessonTestResult;
    const regression = regressionVerdict({
      status: 'running',
      score: null,
      baselineScore: null,
      hardLimitFailures: null,
      evaluationId: run.id,
      baselineEvaluationId: baselineId,
    });
    await this.repo.updateHypothesis(org, h.id, {
      status: 'regression_running',
      regressionEvaluationId: run.id,
      baselineEvaluationId: baselineId,
      lessonTests: { ...tests, regression } as any,
    });
    return {
      hypothesisId: h.id,
      evaluationId: run.id,
      baselineEvaluationId: baselineId,
      auto: !!opts.auto,
    };
  }

  /**
   * Reads the two golden-set runs and settles the lesson: rejected (hard limit or worse score), or kept
   * / narrowed. Outside a dry run a kept lesson becomes a learning candidate for a person to approve.
   */
  async settleRegression(organizationId: string, hypothesisId: string) {
    const h = await this.repo.getHypothesis(organizationId, hypothesisId);
    if (!h || h.status !== 'regression_running' || !h.regressionEvaluationId)
      return h;
    const s = await this.evalStuff();
    const [run, base] = await Promise.all([
      s.evals.get(organizationId, h.regressionEvaluationId, {
        includeResults: false,
      }),
      h.baselineEvaluationId
        ? s.evals.get(organizationId, h.baselineEvaluationId, {
            includeResults: false,
          })
        : Promise.resolve(null),
    ]);
    if (
      run.status === 'running' ||
      run.status === 'queued' ||
      base?.status === 'running'
    )
      return h;
    const { hardLimitMode } = await this.settings.get(organizationId);
    // Added mode: hits compared per scenario and kind with the run without the lesson.
    let addedHits: AddedHardLimitHit[] | undefined;
    if (
      hardLimitMode === 'added' &&
      run.status === 'done' &&
      base?.status === 'done'
    ) {
      const [withRows, baseRows] = await Promise.all([
        s.evals.get(organizationId, run.id, { includeResults: true }),
        s.evals.get(organizationId, base.id, { includeResults: true }),
      ]);
      // No per-scenario rows (should not happen for a finished run): leave it uncompared (inconclusive).
      if ((withRows.results ?? []).length && (baseRows.results ?? []).length)
        addedHits = addedHardLimitHits(baseRows.results, withRows.results);
    }
    const regression: RegressionProbe = regressionVerdict({
      status: run.status,
      score: run.score,
      baselineScore: base?.status === 'done' ? base.score : null,
      hardLimitFailures: run.hardLimitFailures,
      baselineHardLimitFailures:
        base?.status === 'done' ? base.hardLimitFailures : null,
      addedHits,
      mode: hardLimitMode,
      evaluationId: run.id,
      baselineEvaluationId: base?.id ?? null,
    });
    if (h.kind === 'briefing_edit')
      return this.settleBriefingEdit(organizationId, h, regression);
    const tests = h.lessonTests as LessonTestResult;
    const v = combineVerdict({
      segment: h.segment as Segment,
      transfer: tests.transfer,
      falsification: tests.falsification,
      regression,
      narrowTo: narrowedScope(h.segment as Segment, tests.scope),
    });
    const next: LessonTestResult = { ...tests, regression, ...v };
    const runRow = h.runId
      ? await this.repo.getRun(organizationId, h.runId)
      : null;
    let status: string =
      v.verdict === 'reject'
        ? 'rejected'
        : v.verdict === 'pending'
          ? 'awaiting_regression'
          : v.verdict === 'narrow'
            ? 'narrowed'
            : 'kept';
    let candidateId: string | null = null;
    if (
      (v.verdict === 'keep' || v.verdict === 'narrow') &&
      runRow &&
      !runRow.dryRun
    ) {
      candidateId = await this.writeCandidate(organizationId, h, next);
      if (candidateId) status = 'candidate_created';
    }
    return this.repo.updateHypothesis(organizationId, h.id, {
      status,
      verdict: v.verdict,
      scope: v.scope as any,
      reasons: v.reasons,
      lessonTests: next as any,
      candidateId,
    });
  }

  /**
   * A briefing edit is judged on the golden set alone (it is not a won/lost pattern). When every edit of
   * the run is settled, the best one (0 hard limits, not worse than without it, highest gain) goes to
   * the approval queue with before / after replies; nothing is applied.
   */
  private async settleBriefingEdit(
    org: string,
    h: any,
    regression: RegressionProbe,
  ) {
    const verdict =
      regression.status === 'pass'
        ? 'keep'
        : regression.status === 'fail'
          ? 'reject'
          : 'pending';
    const updated = await this.repo.updateHypothesis(org, h.id, {
      status:
        verdict === 'keep'
          ? 'kept'
          : verdict === 'reject'
            ? 'rejected'
            : 'awaiting_regression',
      verdict,
      reasons: [`Regression: ${regression.note}`],
      lessonTests: {
        transfer: {
          status: 'not_run',
          halves: [],
          note: 'Not a won/lost pattern.',
        },
        falsification: null,
        regression,
        verdict,
        scope: {},
        hardLimitFailed: !!regression.hardLimitFailed,
        reasons: [`Regression: ${regression.note}`],
      } as any,
    });
    if (!h.runId) return updated;
    const siblings = await this.repo.hypothesesOfRun(org, h.runId);
    if (
      siblings.some(
        (x: any) =>
          x.status === 'regression_running' ||
          x.status === 'awaiting_regression',
      )
    )
      return updated;
    const best = pickBestEdit(
      siblings.map((x: any) => ({
        id: x.id,
        score: x.lessonTests?.regression?.score ?? null,
        baselineScore: x.lessonTests?.regression?.baselineScore ?? null,
        // Counted against the edit: a hard limit that rejected it (added hits, or any hit in strict mode).
        hardLimitFailures: x.lessonTests?.regression?.hardLimitFailed ? 1 : 0,
        status: x.lessonTests?.regression?.status ?? 'not_run',
      })),
    );
    for (const x of siblings)
      if (x.status === 'kept' && x.id !== best?.id)
        await this.repo.updateHypothesis(org, x.id, { status: 'not_best' });
    if (!best) return updated;
    const winner = siblings.find((x: any) => x.id === best.id)!;
    const examples = await this.beforeAfter(org, winner).catch(() => []);
    const briefingEdit = { ...(winner.briefingEdit ?? {}), examples };
    await this.repo.updateHypothesis(org, winner.id, {
      briefingEdit: briefingEdit,
    });
    const runRow = await this.repo.getRun(org, h.runId);
    if (runRow && !runRow.dryRun) {
      const candidateId = await this.writeCandidate(
        org,
        { ...winner, briefingEdit },
        winner.lessonTests as LessonTestResult,
      );
      if (candidateId)
        await this.repo.updateHypothesis(org, winner.id, {
          status: 'candidate_created',
          candidateId,
        });
    }
    return this.repo.getHypothesis(org, h.id);
  }

  /** Replies on the targeted failures without and with the edit (attempt 1 of each run). */
  private async beforeAfter(org: string, h: any) {
    const t = h.lessonTests?.regression;
    if (!t?.evaluationId || !t?.baselineEvaluationId) return [];
    const s = await this.evalStuff();
    const [after, before] = await Promise.all([
      s.evals.get(org, t.evaluationId, { includeResults: true }),
      s.evals.get(org, t.baselineEvaluationId, { includeResults: true }),
    ]);
    const targets = new Set<string>(h.evidence?.targets ?? []);
    const pick = (r: any) => r.attempt === 1;
    const beforeBy = new Map(
      (before.results as any[]).filter(pick).map((r) => [r.scenarioId, r]),
    );
    const rows = (after.results as any[])
      .filter(pick)
      .filter((r) => beforeBy.has(r.scenarioId))
      .map((r) => ({ a: r, b: beforeBy.get(r.scenarioId) }))
      .sort(
        (x, y) =>
          Number(targets.has(y.a.scenarioId)) -
            Number(targets.has(x.a.scenarioId)) ||
          (y.a.score ?? 0) -
            (y.b.score ?? 0) -
            ((x.a.score ?? 0) - (x.b.score ?? 0)),
      )
      .slice(0, 6);
    return rows.map(({ a, b }) => ({
      scenarioId: a.scenarioId,
      customerTurn: (a.customerTurn ?? []).join(' / '),
      before: b.reply,
      beforeScore: b.score,
      after: a.reply,
      afterScore: a.score,
    }));
  }

  /** P9 candidate from a lesson that passed every probe. The code proposes; a person decides. */
  private async writeCandidate(org: string, h: any, tests: LessonTestResult) {
    if (h.kind !== 'pattern' && h.kind !== 'briefing_edit') return null;
    assertNoRequestCandidates([
      {
        origin: h.kind === 'pattern' ? 'won_lost_comparison' : 'briefing_tuner',
      },
    ]);
    const scope = tests.scope ?? h.segment;
    const behaviour = h.behaviourKey
      ? BEHAVIOUR_BY_KEY.get(h.behaviourKey)
      : null;
    const statement =
      h.kind === 'pattern'
        ? assertCorrelationWording(h.statement)
        : String(h.statement);
    const ev = (h.evidence ?? {}) as { won?: string[]; lost?: string[] };
    const evidence: EvidenceRef[] = [
      ...(ev.won ?? []).map((id) => ({
        kind: 'conversation' as const,
        id,
        note: 'won chat with the behaviour',
      })),
      ...(ev.lost ?? []).map((id) => ({
        kind: 'conversation' as const,
        id,
        note: 'lost chat with the behaviour',
      })),
    ];
    if (tests.regression.evaluationId)
      evidence.push({
        kind: 'evaluation',
        id: tests.regression.evaluationId,
        note: `Lesson test, regression probe: ${tests.regression.note}`,
      });
    if (tests.regression.baselineEvaluationId)
      evidence.push({
        kind: 'evaluation',
        id: tests.regression.baselineEvaluationId,
        note: 'Lesson test, regression baseline (without the lesson)',
      });
    const sourceNote = scope.sourceGroup
      ? ` (customers from ${scope.sourceGroup})`
      : '';
    const doText =
      h.kind === 'briefing_edit'
        ? String(h.move)
        : `${scopeSentence(scope)}${sourceNote}: ${h.move}`;
    if (h.kind === 'briefing_edit') {
      const be = h.briefingEdit ?? {};
      const ex = (be.examples ?? []) as any[];
      // F5: an exact briefing_edit candidate when the tuner kept the whole before / after text; on
      // approval the learning core replaces the briefing text as written (no playbook item).
      if (String(be.after ?? '').trim() && String(be.before ?? '').trim()) {
        const res = await this.candidates.proposeBriefingEdit(
          { organizationId: org, userId: null, role: 'system', kind: 'ai' },
          {
            target: 'briefing',
            before: String(be.before),
            after: String(be.after),
            reason: `${doText} (weekly improvement run; golden set: ${tests.regression.note})`.slice(0, 2000),
          },
          evidence,
        );
        return (res as any).candidate?.id ?? null;
      }
      const res = await this.candidates.createCandidate(
        { organizationId: org, userId: null, role: 'system', kind: 'ai' },
        {
          source: 'ai_inferred',
          inputText: [
            `Briefing edit proposed by the weekly improvement run (a model proposed it; it never approves it).`,
            `Why: ${be.why ?? ''}`,
            `Diff:\n${be.diff ?? ''}`,
            `Golden set: ${tests.regression.note}`,
            ...ex.map(
              (e) =>
                `Scenario ${e.scenarioId}: before (${e.beforeScore}) "${String(e.before ?? '').slice(0, 300)}" → after (${e.afterScore}) "${String(e.after ?? '').slice(0, 300)}"`,
            ),
          ].join('\n'),
          understood: {
            learningClass: 'style',
            kind: 'style',
            when: {},
            doText,
            summary: `A briefing edit that scored ${tests.regression.score} vs ${tests.regression.baselineScore} on the golden set.`,
          },
          evidence,
          note: 'Briefing edit, tested on the golden set. Approving adds it as an always-on instruction; nothing was applied by itself.',
        },
      );
      return res.outcome === 'created'
        ? (res.candidate?.id ?? null)
        : ((res as any).candidate?.id ?? null);
    }
    const inputText = [
      `What the reflector compared: ${statement}`,
      `Lesson tests: transfer ${tests.transfer.status}, falsification ${tests.falsification.status}, regression ${tests.regression.status}; verdict ${tests.verdict}${tests.verdict === 'narrow' ? ` (narrowed to ${segmentLabel(scope)})` : ''}.`,
      ...tests.reasons,
    ].join('\n');
    const res = await this.candidates.createCandidate(
      {
        organizationId: org,
        userId: null,
        role: 'system',
        kind: h.kind === 'briefing_edit' ? 'ai' : 'system',
      },
      {
        source: 'ai_inferred',
        inputText,
        understood: {
          learningClass: h.kind === 'briefing_edit' ? 'style' : 'approach',
          kind: behaviour?.kind ?? 'style',
          when: {
            customerType: scope.customerType ?? null,
            productFamily: scope.productFamily ?? null,
          },
          doText,
          summary: `A pattern from won and lost chats, tested three ways. ${statement}`,
        },
        evidence,
        note: `Lesson tests passed (verdict: ${tests.verdict}). Sample: ${h.sampleSize} conversations.`,
      },
    );
    if (res.outcome === 'created' && res.candidate?.id) {
      // P9's tier 1 auto-apply acts only for a wording change with the owner's switch on (reflector
      // patterns are tier 2, so this is a no-op for them; briefing edits are never sent here).
      if (h.kind === 'pattern' && tests.regression.evaluationId)
        await this.candidates
          .maybeAutoApply(org, res.candidate.id, tests.regression.evaluationId)
          .catch(() => undefined);
      return res.candidate.id as string;
    }
    if (
      res.outcome === 'already_pending' ||
      res.outcome === 'already_known' ||
      res.outcome === 'already_rejected'
    )
      return (res as any).candidate?.id ?? null;
    return null;
  }

  /** Settle every finished regression probe of an org (the job calls this every tick). */
  async settleAll(org: string) {
    for (const h of await this.repo.running(org))
      await this.settleRegression(org, h.id).catch((e) =>
        this.logger.warn(`settle ${h.id}: ${e?.message || e}`),
      );
  }

  // ───────────────────────────── Reading ─────────────────────────────

  async listRuns(org: string, opts: { kind?: string; limit?: number } = {}) {
    const rows = await this.repo.listRuns(org, {
      kind: opts.kind ?? 'reflector',
      limit: opts.limit,
    });
    return rows.map((r: any) => ({
      id: r.id,
      kind: r.kind,
      dryRun: r.dryRun,
      status: r.status,
      segmentFilter: r.segmentFilter,
      decided: r.summary?.decided ?? null,
      won: r.summary?.won ?? null,
      lost: r.summary?.lost ?? null,
      hypotheses: r.summary?.hypotheses ?? 0,
      verdicts: r.summary?.verdicts ?? {},
      requestLines: (r.report?.lines ?? []).slice(0, 5),
      startedVia: r.startedVia,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt,
      error: r.error,
    }));
  }

  async getRun(org: string, id: string) {
    const run = await this.repo.getRun(org, id);
    if (!run) throw new NotFoundException('Reflector report not found');
    const hyps = await this.repo.hypothesesOfRun(org, id);
    return {
      id: run.id,
      kind: run.kind,
      dryRun: run.dryRun,
      status: run.status,
      segmentFilter: run.segmentFilter,
      settings: run.settings,
      summary: run.summary,
      report: run.report,
      error: run.error,
      createdAt: run.createdAt,
      finishedAt: run.finishedAt,
      lessons: hyps.map(publicHypothesis),
    };
  }

  async getLesson(org: string, id: string) {
    const h = await this.repo.getHypothesis(org, id);
    if (!h) throw new NotFoundException('Lesson not found');
    if (h.status === 'regression_running') {
      const settled = await this.settleRegression(org, id).catch(() => h);
      return publicHypothesis(settled ?? h);
    }
    return publicHypothesis(h);
  }

  async listLessons(
    org: string,
    opts: { status?: string[]; kind?: string; limit?: number } = {},
  ) {
    return (await this.repo.listHypotheses(org, opts)).map(publicHypothesis);
  }

  /**
   * Lesson tests for P9 candidates (the approval queue): `{ [candidateId]: lessonTests }`. P10's
   * "Needs your approval" reads it beside GET /learning/candidates.
   */
  async lessonTestsForCandidates(org: string, candidateIds: string[]) {
    const rows = await this.repo.byCandidates(org, candidateIds.slice(0, 200));
    const out: Record<string, ReturnType<typeof publicHypothesis>> = {};
    for (const r of rows)
      if (r.candidateId) out[r.candidateId] = publicHypothesis(r);
    return out;
  }
}

function cleanSegment(s?: Partial<Segment> | null): Segment | null {
  if (!s) return null;
  const v = (x: unknown) =>
    typeof x === 'string' && x.trim() ? x.trim().slice(0, 120) : null;
  const seg = {
    customerType: v(s.customerType),
    productFamily: v(s.productFamily),
    sourceGroup: v(s.sourceGroup),
  };
  return seg.customerType || seg.productFamily || seg.sourceGroup ? seg : null;
}

function statusFor(t: LessonTestResult, dryRun: boolean): string {
  if (t.verdict === 'reject') return 'rejected';
  if (t.verdict === 'pending') return 'awaiting_regression';
  if (dryRun) return t.verdict === 'narrow' ? 'narrowed' : 'kept';
  return 'awaiting_regression';
}

function hypothesisRow(
  runId: string,
  h: Hypothesis,
  t: LessonTestResult,
  signature: string,
  status: string,
) {
  return {
    runId,
    kind: 'pattern',
    signature,
    behaviourKey: h.behaviour.key,
    polarity: h.polarity,
    segment: h.segment as any,
    scope: t.scope as any,
    statement: assertCorrelationWording(h.statement),
    move: h.move,
    comparison: h.comparison as any,
    sampleSize: h.sampleSize,
    evidence: { ...h.evidence, months: h.months } as any,
    lessonTests: t as any,
    verdict: t.verdict,
    status,
    reasons: t.reasons,
  };
}

export function publicHypothesis(h: any) {
  const t = (h.lessonTests ?? {}) as Partial<LessonTestResult>;
  return {
    id: h.id,
    runId: h.runId,
    kind: h.kind,
    behaviour: h.behaviourKey,
    behaviourLabel: h.behaviourKey
      ? (BEHAVIOUR_BY_KEY.get(h.behaviourKey)?.label ?? null)
      : null,
    polarity: h.polarity,
    segment: h.segment,
    segmentLabel: segmentLabel(h.segment ?? {}),
    scope: h.scope,
    scopeLabel: h.scope ? segmentLabel(h.scope) : null,
    statement: h.statement,
    move: h.move,
    comparison: h.comparison,
    sampleSize: h.sampleSize,
    evidenceCount:
      ((h.evidence?.won ?? []).length || 0) +
      ((h.evidence?.lost ?? []).length || 0),
    verdict: h.verdict,
    status: h.status,
    reasons: h.reasons ?? [],
    lessonTests: {
      transfer: t.transfer ?? null,
      falsification: t.falsification ?? null,
      regression: t.regression ?? null,
      hardLimitFailed: !!t.hardLimitFailed,
    },
    evaluationIds: {
      regression: h.regressionEvaluationId ?? null,
      baseline: h.baselineEvaluationId ?? null,
    },
    candidateId: h.candidateId ?? null,
    briefingEdit: h.briefingEdit ?? null,
    createdAt: h.createdAt,
    updatedAt: h.updatedAt,
  };
}

function countBy<T>(xs: T[], f: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[f(x)] = (out[f(x)] ?? 0) + 1;
  return out;
}
