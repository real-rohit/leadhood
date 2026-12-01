import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiRuleReplays, aiMistakes, nurtureSegmentReplays, type NurtureSegmentReplayCase } from '../../../core/database/schema/ai_training.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { leads, nurtureSegments } from '../../../core/database/schema/index.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { RULE_REPLAY_QUEUE } from '../../ai/services/rule-replay.service.js';
import { resolveRuleImprovementSettings } from '../../ai/utils/rule-improvement.util.js';
import { effectiveThresholds } from '../../ai/utils/segment-classification-settings.util.js';
import { startOfUtcDay } from '../../ai/utils/rule-replay.util.js';
import { NurtureClassifierService } from './nurture-classifier.service.js';
import {
  SEGMENT_REPLAY_INLINE_MAX_CASES,
  SEGMENT_REPLAY_MAX_CASES,
  SEGMENT_REPLAY_OPERATION,
  pickReplayLeads,
  replayCaseOutcome,
  summarizeReplay,
} from '../utils/segment-replay.util.js';

/** Job name on the shared rule-replay queue (the worker switches on it). */
export const SEGMENT_REPLAY_JOB = 'segment';

/**
 * Classification replay: re-runs the customer-type classifier (dryRun, no writes) on leads whose
 * type staff confirmed and compares the guess with the staff type. Each run is stamped with the
 * decisions provider/model it ran on — change the decisions model in Settings → AI → Models per
 * service and run again to compare models. Messages are read as of the staff decision; the prompt
 * hides the answer being graded (current type, candidate, type labels / tags, the AI summary written
 * after the decision — see ClassifyOptions.dryRun); staff facts are current.
 */
@Injectable()
export class SegmentReplayService {
  private readonly logger = new Logger(SegmentReplayService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => NurtureClassifierService))
    private readonly classifier: NurtureClassifierService,
    @Optional() @InjectQueue(RULE_REPLAY_QUEUE) private readonly queue?: Queue,
  ) {}

  async start(organizationId: string, opts: { maxCases?: number; wait?: boolean } = {}) {
    const [active] = await this.db.db
      .select()
      .from(nurtureSegmentReplays)
      .where(
        and(
          eq(nurtureSegmentReplays.organizationId, organizationId),
          inArray(nurtureSegmentReplays.status, ['queued', 'running']),
          gte(nurtureSegmentReplays.createdAt, new Date(Date.now() - 3_600_000)),
        ),
      )
      .limit(1);
    if (active) return active;

    // Daily cap shared with rule replays.
    const ai = await this.aiCore.getSettings(organizationId);
    const dailyCap = resolveRuleImprovementSettings(ai as Record<string, any>).ruleReplayDailyCap;
    const since = startOfUtcDay();
    const [[{ n: segN }], [{ n: ruleN }]] = await Promise.all([
      this.db.db
        .select({ n: sql<number>`count(*)::int` })
        .from(nurtureSegmentReplays)
        .where(and(eq(nurtureSegmentReplays.organizationId, organizationId), gte(nurtureSegmentReplays.createdAt, since))),
      this.db.db
        .select({ n: sql<number>`count(*)::int` })
        .from(aiRuleReplays)
        .where(and(eq(aiRuleReplays.organizationId, organizationId), gte(aiRuleReplays.createdAt, since))),
    ]);
    if (segN + ruleN >= dailyCap) {
      throw new BadRequestException(`Daily replay limit reached (${dailyCap} per day). Try again tomorrow.`);
    }
    const cap = await this.aiCore.getSpendCapStatus(organizationId);
    if (cap.pausedAt) throw new BadRequestException('AI is paused by the daily spend cap; replay not started.');
    if (cap.dailySpendCapUsd && cap.spentTodayUsd >= cap.dailySpendCapUsd * 0.8) {
      throw new BadRequestException('AI spend today is near the daily spend cap; replay not started.');
    }

    const maxCases = Math.min(Math.max(Math.floor(Number(opts.maxCases) || SEGMENT_REPLAY_MAX_CASES), 1), SEGMENT_REPLAY_MAX_CASES);
    if (opts.wait && maxCases > SEGMENT_REPLAY_INLINE_MAX_CASES) {
      throw new BadRequestException(`wait works for up to ${SEGMENT_REPLAY_INLINE_MAX_CASES} cases; leave it off for bigger runs.`);
    }
    const [row] = await this.db.db
      .insert(nurtureSegmentReplays)
      .values({ organizationId, status: 'queued', maxCases })
      .returning();

    if (opts.wait) {
      await this.run(row.id);
      return this.getById(organizationId, row.id);
    }
    if (!this.queue) {
      await this.markFailed(row.id, 'Replay queue is not available');
      return this.getById(organizationId, row.id);
    }
    try {
      await this.queue.add(SEGMENT_REPLAY_JOB, { replayId: row.id }, { removeOnComplete: true, removeOnFail: 100, attempts: 1 });
    } catch (err: any) {
      await this.markFailed(row.id, `Could not queue the replay: ${err?.message || err}`);
    }
    return this.getById(organizationId, row.id);
  }

  async getById(organizationId: string, id: string) {
    const [row] = await this.db.db
      .select()
      .from(nurtureSegmentReplays)
      .where(and(eq(nurtureSegmentReplays.id, id), eq(nurtureSegmentReplays.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new NotFoundException('Replay not found');
    return row;
  }

  /** Recent runs, newest first, without the per-case detail. */
  async list(organizationId: string, limit = 20) {
    return this.db.db
      .select({
        id: nurtureSegmentReplays.id,
        status: nurtureSegmentReplays.status,
        provider: nurtureSegmentReplays.provider,
        model: nurtureSegmentReplays.model,
        maxCases: nurtureSegmentReplays.maxCases,
        total: nurtureSegmentReplays.total,
        correct: nurtureSegmentReplays.correct,
        provisional: nurtureSegmentReplays.provisional,
        wrong: nurtureSegmentReplays.wrong,
        none: nurtureSegmentReplays.none,
        wouldAutoApplyWrong: nurtureSegmentReplays.wouldAutoApplyWrong,
        costUsd: nurtureSegmentReplays.costUsd,
        error: nurtureSegmentReplays.error,
        createdAt: nurtureSegmentReplays.createdAt,
        finishedAt: nurtureSegmentReplays.finishedAt,
      })
      .from(nurtureSegmentReplays)
      .where(eq(nurtureSegmentReplays.organizationId, organizationId))
      .orderBy(desc(nurtureSegmentReplays.createdAt))
      .limit(Math.min(Math.max(Math.floor(limit) || 20, 1), 100));
  }

  /** The job body (queue worker or inline). Never throws: failures land on the row. */
  async run(replayId: string): Promise<void> {
    const [claimed] = await this.db.db
      .update(nurtureSegmentReplays)
      .set({ status: 'running' })
      .where(and(eq(nurtureSegmentReplays.id, replayId), eq(nurtureSegmentReplays.status, 'queued')))
      .returning();
    if (!claimed) return;
    const startedAt = new Date();
    const orgId = claimed.organizationId;
    const cases: NurtureSegmentReplayCase[] = [];
    let provider: string | null = null;
    let model: string | null = null;
    try {
      const ai = await this.aiCore.getSettings(orgId);
      const thresholds = effectiveThresholds(ai as any);
      provider = thresholds.provider ?? null;
      model = thresholds.model ?? null;

      const candidates = await this.db.db
        .select({
          leadId: leads.id,
          leadName: leads.name,
          humanSlug: nurtureSegments.slug,
          humanSetAt: sql<string | null>`${leads.nurtureMeta} #>> '{segment,humanSetAt}'`,
        })
        .from(leads)
        .innerJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
        .where(
          and(
            eq(leads.organizationId, orgId),
            isNull(leads.deletedAt),
            eq(leads.segmentSource, 'human'),
            isNotNull(leads.segmentId),
            isNotNull(leads.conversationId),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(200);
      const corrected = new Set<string>();
      if (candidates.length) {
        const rows = await this.db.db
          .select({ metadata: aiMistakes.metadata })
          .from(aiMistakes)
          .where(and(eq(aiMistakes.organizationId, orgId), eq(aiMistakes.kind, 'segment')))
          .orderBy(desc(aiMistakes.createdAt))
          .limit(300);
        for (const r of rows) {
          const id = (r.metadata as Record<string, unknown> | null)?.leadId;
          if (typeof id === 'string') corrected.add(id);
        }
      }
      const picked = pickReplayLeads(
        candidates.map((c) => ({ ...c, hasCorrection: corrected.has(c.leadId) })),
        claimed.maxCases,
      );

      for (const lead of picked) {
        const messagesBefore = lead.humanSetAt ? new Date(lead.humanSetAt) : undefined;
        try {
          const result = await this.classifier.classifyInbound(orgId, lead.leadId, {
            reason: 'replay',
            dryRun: true,
            force: true,
            operationType: SEGMENT_REPLAY_OPERATION,
            messagesBefore: messagesBefore && !Number.isNaN(messagesBefore.getTime()) ? messagesBefore : undefined,
          });
          if (result?.decision?.provider) provider = result.decision.provider;
          if (result?.decision?.model) model = result.decision.model;
          cases.push(
            replayCaseOutcome(
              {
                leadId: lead.leadId,
                leadName: lead.leadName,
                humanSlug: lead.humanSlug,
                predictedSlug: result?.predictedSlug ?? null,
                confidence: result?.segmentConfidence ?? 0,
                evidence: result?.segmentEvidence ?? null,
                evidenceFound: result?.evidenceFound ?? false,
                error: result ? null : 'classifier returned nothing',
              },
              thresholds.autoApply,
            ),
          );
        } catch (err: any) {
          cases.push(
            replayCaseOutcome(
              {
                leadId: lead.leadId,
                leadName: lead.leadName,
                humanSlug: lead.humanSlug,
                predictedSlug: null,
                confidence: 0,
                evidence: null,
                evidenceFound: false,
                error: String(err?.message || err).slice(0, 300),
              },
              thresholds.autoApply,
            ),
          );
        }
      }

      const summary = summarizeReplay(cases);
      await this.db.db
        .update(nurtureSegmentReplays)
        .set({
          status: 'done',
          provider,
          model,
          total: summary.total,
          correct: summary.correct,
          provisional: summary.provisional,
          wrong: summary.wrong,
          none: summary.none,
          wouldAutoApplyWrong: summary.wouldAutoApplyWrong,
          costUsd: (await this.costSince(orgId, startedAt)).toFixed(6),
          cases,
          error: !picked.length
            ? 'No staff-confirmed leads with a chat to replay (set the type on the lead page first)'
            : summary.errors
              ? `${summary.errors} case(s) could not be classified`
              : null,
          finishedAt: new Date(),
        })
        .where(eq(nurtureSegmentReplays.id, replayId));
      this.logger.log(
        `Segment replay ${replayId}: ${summary.correct}/${summary.total} correct, ${summary.wrong} wrong (${summary.wouldAutoApplyWrong} would auto-apply) on ${provider}/${model}`,
      );
    } catch (err: any) {
      this.logger.warn(`Segment replay ${replayId} failed: ${err?.message || err}`);
      const summary = summarizeReplay(cases);
      await this.db.db
        .update(nurtureSegmentReplays)
        .set({
          status: 'failed',
          provider,
          model,
          total: summary.total,
          correct: summary.correct,
          provisional: summary.provisional,
          wrong: summary.wrong,
          none: summary.none,
          wouldAutoApplyWrong: summary.wouldAutoApplyWrong,
          costUsd: (await this.costSince(orgId, startedAt).catch(() => 0)).toFixed(6),
          cases,
          error: String(err?.message || err).slice(0, 2000),
          finishedAt: new Date(),
        })
        .where(eq(nurtureSegmentReplays.id, replayId))
        .catch(() => undefined);
    }
  }

  private async costSince(orgId: string, since: Date): Promise<number> {
    const [row] = await this.db.db
      .select({ total: sql<string>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)::text` })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, orgId),
          eq(aiUsageLogs.operationType, SEGMENT_REPLAY_OPERATION),
          gte(aiUsageLogs.createdAt, since),
        ),
      );
    return Number(row?.total) || 0;
  }

  private async markFailed(id: string, error: string) {
    await this.db.db
      .update(nurtureSegmentReplays)
      .set({ status: 'failed', error, finishedAt: new Date() })
      .where(eq(nurtureSegmentReplays.id, id));
  }
}
