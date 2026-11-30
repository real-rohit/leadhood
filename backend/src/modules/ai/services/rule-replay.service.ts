import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Queue } from 'bullmq';
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  aiBehaviorRules,
  aiLearningReviews,
  aiMistakes,
  aiRuleReplays,
  type AiRuleReplayCase,
} from '../../../core/database/schema/ai_training.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  leadProducts as leadProductsTable,
  leadStages,
  leadStates,
  leads,
} from '../../../core/database/schema/leads.js';
import { products as productsTable } from '../../../core/database/schema/products.js';
import { segmentPlaybooks } from '../../../core/database/schema/business_rules.js';
import { nurtureSegments } from '../../../core/database/schema/nurture.js';
import { LeadFieldsService } from '../../leads/lead-fields/lead-fields.service.js';
import { personNameForExtractionSeed } from '../../leads/utils/lead-name.util.js';
import { buildLeadProfile, profileHas } from '../../leads/utils/lead-profile.util.js';
import { isExportPhone, type ExportPricingSettings } from '../../products/export-price.util.js';
import { ProductsService } from '../../products/products.service.js';
import { gateRulesForCustomerType } from './orchestration-v2/customer-type-gate.util.js';
import { buildKnownContextBlock } from './orchestration-v2/lead-context-blocks.util.js';
import { resolveRequiredFields } from './orchestration-v2/resolve-required-fields.util.js';
import { buildActiveOfferPromptBlock } from './template-offers/template-offer-prompt.util.js';
import { TemplateOffersService } from './template-offers/template-offers.service.js';
import { AiCoreService } from './ai-core.service.js';
import { ContextBuilderService } from './context-builder.service.js';
import { ValidateService } from './orchestration-v2/validate.service.js';
import {
  customerCountryPromptLine,
  gateRulesForCountry,
  resolveCustomerCountry,
  type CustomerCountry,
} from './orchestration-v2/customer-country.util.js';
import { isAlwaysOnRule } from '../utils/always-on-rule.util.js';
import { normalizeAiReplyText } from '../utils/normalize-ai-reply.util.js';
import { resolveRuleImprovementSettings } from '../utils/rule-improvement.util.js';
import {
  REPLAY_INLINE_MAX_CASES,
  REPLAY_MAX_CASES,
  applyProposalToRules,
  buildReplayPrompt,
  failCaseVerdict,
  guardBudgetAfterFails,
  messageText,
  pickGuardCases,
  proposalTouchedRuleNames,
  replayCalibration,
  replaySinceDays,
  replayCaseBudget,
  replayChatMessages,
  startOfUtcDay,
  summariseReplay,
  undraftableReason,
  type GuardCandidate,
  type ReplayProposal,
  type ReplayRule,
} from '../utils/rule-replay.util.js';

export const RULE_REPLAY_QUEUE = 'rule-replay';
export const RULE_REPLAY_JOB = 'run';

/** Every LLM call of a replay logs under one of these, so the run's cost can be summed. */
const OP_DRAFT = 'rule_replay_draft';
const OP_JUDGE = 'rule_replay_judge';
const OP_VALIDATE = 'rule_replay_validate';

const MISTAKE_JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    stillMakesMistake: {
      type: 'boolean',
      description: 'true if the NEW draft still makes the same mistake described.',
    },
    reason: { type: 'string', description: 'One short sentence why.' },
  },
  required: ['stillMakesMistake'],
};

interface ReplayCaseInput {
  kind: 'fail' | 'guard';
  conversationId: string;
  aiMessageId: string;
  aiMessageAt: Date;
  oldReply: string;
  rulesUsed: string[];
  /** WhatsApp number the reply went out from (metadata.providerInstanceId) — needed to re-resolve the offer. */
  providerInstanceId?: string | null;
  mistakeId?: string | null;
  mistakeDescription?: string | null;
  mistakeEvidence?: string | null;
}

/**
 * Replay test of a pending rule proposal (self-improving rules, Phase B —
 * docs/ai/self-improving-rules-design.md). Re-drafts past AI replies with the PROPOSED rule set
 * and judges the drafts: do the logged mistakes go away (fail cases), do good replies get worse
 * (guard cases)?
 *
 * How a draft is made — design choice: a light "draft for replay" (one text LLM call, no tools)
 * built from the same pieces as the live reply prompt (ContextBuilderService identity + business
 * profile, the country line, the same always-on + this-turn rules, the chat up to the customer
 * message), NOT the playground pipeline. The playground path runs the whole of
 * handleAggregatedMessages — Understand, tools, product search, lead-state writes, a fake
 * conversation and its cleanup — costing several calls per case and writing rows; for 30 cases
 * that is slow, costly and has many more ways to touch real data. The light draft never sends,
 * never writes a message, never changes a lead: the only rows it writes are ai_usage_logs and
 * its own ai_rule_replays row. Trade-off: the draft is not exactly what the live pipeline would
 * send (no stage/catalog context), so the verdict is about the rules, not the full reply.
 *
 * R7 (2026-11): the draft now carries the lead context the live turn had — the name the prompt
 * used, customer type, [WHAT WE ALREADY KNOW] and the [ACTIVE OFFER] block — and the validator
 * gets the same knownContext / authorizedFacts, so it stops flagging known facts as invented.
 * Replies that came out of a tool round or sent photos are skipped (undraftableReason). Every case
 * is also drafted with the CURRENT rules (baseline): the proposal is scored as proposed − baseline,
 * and a run whose baseline alone "breaks" more than ~10 % of the guard cases is marked
 * calibrated=false so nobody reads harness noise as a score (replayCalibration). The run touches
 * updated_at after every case (heartbeat); a running row whose heartbeat is older than
 * STALE_RUN_MS, or a queued row nobody claimed within QUEUED_STALE_MS, is marked failed the next
 * time a replay is started or the worker picks up a job — never from a read path, so a long run
 * is not flipped failed -> done by the panel polling it.
 */
/** Emitted when a replay run finished (status done) — payload { organizationId, reviewId, result }. */
export const RULE_REPLAY_FINISHED_EVENT = 'rule.replay.finished';

@Injectable()
export class RuleReplayService {
  private readonly logger = new Logger(RuleReplayService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly contextBuilder: ContextBuilderService,
    private readonly validate: ValidateService,
    @Optional() @InjectQueue(RULE_REPLAY_QUEUE) private readonly queue?: Queue,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly templateOffers?: TemplateOffersService,
    @Optional() private readonly productsService?: ProductsService,
  ) {}

  /**
   * A running row whose heartbeat (updated_at, touched after every case) is older than this was
   * abandoned by a restarted worker. One case is a handful of LLM calls, so 15 min is generous.
   */
  static readonly STALE_RUN_MS = 15 * 60_000;
  /** A queued row no worker claimed within an hour (workers off, queue stuck). */
  static readonly QUEUED_STALE_MS = 3_600_000;

  /**
   * Close abandoned runs as failed. Called only from write paths (start, the queue worker) — a
   * read path must never flip a live run, because the worker would then finish it as done.
   */
  async failStaleRuns(organizationId?: string): Promise<number> {
    const now = Date.now();
    const orgFilter = organizationId ? eq(aiRuleReplays.organizationId, organizationId) : undefined;
    const rows = await this.db.db
      .update(aiRuleReplays)
      .set({
        status: 'failed',
        error: 'The run stopped making progress (worker restarted). Run it again.',
        finishedAt: new Date(),
      })
      .where(
        and(
          orgFilter,
          or(
            and(eq(aiRuleReplays.status, 'running'), lte(aiRuleReplays.updatedAt, new Date(now - RuleReplayService.STALE_RUN_MS))),
            and(eq(aiRuleReplays.status, 'queued'), lte(aiRuleReplays.createdAt, new Date(now - RuleReplayService.QUEUED_STALE_MS))),
          ),
        ),
      )
      .returning({ id: aiRuleReplays.id });
    if (rows.length) this.logger.warn(`Closed ${rows.length} stale rule replay run(s)${organizationId ? ` for org ${organizationId}` : ''}`);
    return rows.length;
  }

  /** Heartbeat: a running row is alive while updated_at keeps moving. */
  private async touch(replayId: string): Promise<void> {
    await this.db.db
      .update(aiRuleReplays)
      .set({ updatedAt: new Date() })
      .where(and(eq(aiRuleReplays.id, replayId), eq(aiRuleReplays.status, 'running')))
      .catch(() => undefined);
  }

  /**
   * Start a replay for a pending review. Returns the queued row, or — with `wait` and at most
   * REPLAY_INLINE_MAX_CASES cases — runs it inside the call and returns the finished row.
   * A replay already queued/running for the review is returned instead of starting another.
   */
  async start(
    organizationId: string,
    reviewId: string,
    opts: { maxCases?: number; wait?: boolean; sinceDays?: number } = {},
  ) {
    const review = await this.loadReview(organizationId, reviewId);
    if (review.status !== 'pending') throw new BadRequestException('Only a pending proposal can be replayed');

    await this.failStaleRuns(organizationId).catch(() => 0);
    const [active] = await this.db.db
      .select()
      .from(aiRuleReplays)
      .where(and(eq(aiRuleReplays.reviewId, reviewId), inArray(aiRuleReplays.status, ['queued', 'running'])))
      .limit(1);
    if (active) return active;

    const settings = await this.aiSettings(organizationId);
    const dailyCap = resolveRuleImprovementSettings(settings).ruleReplayDailyCap;
    const [{ n }] = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(aiRuleReplays)
      .where(and(eq(aiRuleReplays.organizationId, organizationId), gte(aiRuleReplays.createdAt, startOfUtcDay())));
    if (n >= dailyCap) {
      throw new BadRequestException(`Daily replay limit reached (${dailyCap} per day). Try again tomorrow.`);
    }
    const cap = await this.aiCore.getSpendCapStatus(organizationId);
    if (cap.pausedAt) throw new BadRequestException('AI is paused by the daily spend cap; replay not started.');
    if (cap.dailySpendCapUsd && cap.spentTodayUsd >= cap.dailySpendCapUsd * 0.8) {
      throw new BadRequestException('AI spend today is near the daily spend cap; replay not started.');
    }

    const maxCases = Math.min(Math.max(Math.floor(Number(opts.maxCases) || REPLAY_MAX_CASES), 1), REPLAY_MAX_CASES);
    const [row] = await this.db.db
      .insert(aiRuleReplays)
      .values({ organizationId, reviewId, status: 'queued', maxCases })
      .returning();

    const sinceDays = replaySinceDays(opts.sinceDays);
    if (opts.wait) {
      if (maxCases > REPLAY_INLINE_MAX_CASES) {
        throw new BadRequestException(`wait works for up to ${REPLAY_INLINE_MAX_CASES} cases; leave it off for bigger runs.`);
      }
      await this.run(row.id, { sinceDays });
      return this.getById(organizationId, row.id);
    }
    if (!this.queue) {
      await this.markFailed(row.id, 'Replay queue is not available');
      return this.getById(organizationId, row.id);
    }
    try {
      await this.queue.add(RULE_REPLAY_JOB, { replayId: row.id, sinceDays }, { removeOnComplete: true, removeOnFail: 100, attempts: 1 });
    } catch (err: any) {
      await this.markFailed(row.id, `Could not queue the replay: ${err?.message || err}`);
    }
    return this.getById(organizationId, row.id);
  }

  /** createReview's autoReplay: queue a replay, never throw (the proposal is already saved). */
  async startQuietly(organizationId: string, reviewId: string): Promise<void> {
    try {
      await this.start(organizationId, reviewId);
    } catch (err: any) {
      this.logger.log(`Auto replay for review ${reviewId} not started: ${err?.message || err}`);
    }
  }

  async getById(organizationId: string, id: string) {
    const [row] = await this.db.db
      .select()
      .from(aiRuleReplays)
      .where(and(eq(aiRuleReplays.id, id), eq(aiRuleReplays.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new NotFoundException('Replay not found');
    return row;
  }

  /** Latest replay of a review, or null. */
  async getLatest(organizationId: string, reviewId: string) {
    const [row] = await this.db.db
      .select()
      .from(aiRuleReplays)
      .where(and(eq(aiRuleReplays.organizationId, organizationId), eq(aiRuleReplays.reviewId, reviewId)))
      .orderBy(desc(aiRuleReplays.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Latest replay per review, for the pending-review cards. */
  async latestForReviews(organizationId: string, reviewIds: string[]) {
    if (!reviewIds.length) return new Map<string, typeof aiRuleReplays.$inferSelect>();
    const rows = await this.db.db
      .selectDistinctOn([aiRuleReplays.reviewId])
      .from(aiRuleReplays)
      .where(and(eq(aiRuleReplays.organizationId, organizationId), inArray(aiRuleReplays.reviewId, reviewIds)))
      .orderBy(aiRuleReplays.reviewId, desc(aiRuleReplays.createdAt));
    return new Map(rows.map((r) => [r.reviewId, r]));
  }

  /** Recent replays, newest first, without the per-case detail. */
  async list(organizationId: string, limit = 20) {
    return this.db.db
      .select({
        id: aiRuleReplays.id,
        reviewId: aiRuleReplays.reviewId,
        status: aiRuleReplays.status,
        failTotal: aiRuleReplays.failTotal,
        failFixed: aiRuleReplays.failFixed,
        guardTotal: aiRuleReplays.guardTotal,
        guardRegressed: aiRuleReplays.guardRegressed,
        baselineFailFixed: aiRuleReplays.baselineFailFixed,
        baselineGuardRegressed: aiRuleReplays.baselineGuardRegressed,
        netFailFixed: aiRuleReplays.netFailFixed,
        netGuardRegressed: aiRuleReplays.netGuardRegressed,
        calibrated: aiRuleReplays.calibrated,
        costUsd: aiRuleReplays.costUsd,
        error: aiRuleReplays.error,
        createdAt: aiRuleReplays.createdAt,
        finishedAt: aiRuleReplays.finishedAt,
      })
      .from(aiRuleReplays)
      .where(eq(aiRuleReplays.organizationId, organizationId))
      .orderBy(desc(aiRuleReplays.createdAt))
      .limit(Math.min(Math.max(Math.floor(limit) || 20, 1), 100));
  }

  /** The job body (queue worker or inline). Never throws: failures land on the row. */
  async run(replayId: string, opts: { sinceDays?: number } = {}): Promise<void> {
    const [claimed] = await this.db.db
      .update(aiRuleReplays)
      .set({ status: 'running', updatedAt: new Date() })
      .where(and(eq(aiRuleReplays.id, replayId), eq(aiRuleReplays.status, 'queued')))
      .returning();
    if (!claimed) return;
    const startedAt = new Date();
    const orgId = claimed.organizationId;
    const cases: AiRuleReplayCase[] = [];
    try {
      const review = await this.loadReview(orgId, claimed.reviewId);
      let proposal: ReplayProposal;
      try {
        proposal = JSON.parse(review.proposedRule);
      } catch {
        throw new Error('Proposal JSON could not be read');
      }
      if (proposal.ruleType && proposal.ruleType !== 'behavior_rule') {
        throw new Error('Only behaviour-rule proposals can be replayed');
      }

      const allRules: ReplayRule[] = await this.db.db
        .select({
          id: aiBehaviorRules.id,
          ruleName: aiBehaviorRules.ruleName,
          content: aiBehaviorRules.content,
          category: aiBehaviorRules.category,
          tags: aiBehaviorRules.tags,
          isCoreRule: aiBehaviorRules.isCoreRule,
          isActive: aiBehaviorRules.isActive,
          audience: aiBehaviorRules.audience,
          customerTypes: aiBehaviorRules.customerTypes,
          priority: aiBehaviorRules.priority,
        })
        .from(aiBehaviorRules)
        .where(eq(aiBehaviorRules.organizationId, orgId));
      const proposedRules = applyProposalToRules(allRules, proposal);
      // Baseline = the rules as they are today (the live set), so proposed − baseline is the proposal's effect.
      const currentRules = allRules.filter((r) => r.isActive !== false);

      const budget = replayCaseBudget(claimed.maxCases);
      const failCases = await this.pickFailCases(orgId, review.id, review.mistakeClusterKey, budget.fail);
      const guardCases = await this.pickGuardCaseInputs(
        orgId,
        proposal,
        proposalTouchedRuleNames(allRules, proposal),
        new Set(failCases.map((c) => c.aiMessageId)),
        guardBudgetAfterFails(claimed.maxCases, failCases.length),
        replaySinceDays(opts.sinceDays),
      );

      // No query text → no embedding call; the replay prompt needs only identity + profile.
      const context = await this.contextBuilder.buildContext(orgId);
      const homeCallingCode = (await this.orgSettings(orgId))?.defaultCountryCode;
      const exportPricing = await this.productsService?.getExportPricing(orgId).catch(() => null);
      const env: ReplayEnv = {
        context,
        homeCallingCode,
        exportPricing: exportPricing ?? null,
        leadFieldIndex: await this.leadFields?.index(orgId).catch(() => undefined),
      };

      for (const c of [...failCases, ...guardCases]) {
        cases.push(await this.replayCase(orgId, c, proposedRules, currentRules, env));
        await this.touch(replayId);
      }

      const summary = summariseReplay(cases);
      const calibration = replayCalibration(summary, cases);
      await this.db.db
        .update(aiRuleReplays)
        .set({
          status: 'done',
          failTotal: summary.failTotal,
          failFixed: summary.failFixed,
          guardTotal: summary.guardTotal,
          guardRegressed: summary.guardRegressed,
          baselineFailFixed: summary.baselineFailFixed,
          baselineGuardRegressed: summary.baselineGuardRegressed,
          netFailFixed: summary.netFixed,
          netGuardRegressed: summary.netRegressed,
          calibrated: calibration.calibrated,
          costUsd: (await this.costSince(orgId, startedAt)).toFixed(6),
          cases,
          error: [
            summary.errors ? `${summary.errors} case(s) could not be drafted` : null,
            calibration.reason,
          ]
            .filter(Boolean)
            .join(' ') || null,
          finishedAt: new Date(),
        })
        .where(eq(aiRuleReplays.id, replayId));
      // Phase E: AiRulesService decides auto-approve (off by default). An event, not a call:
      // AiRulesService already depends on this service.
      this.events?.emit(RULE_REPLAY_FINISHED_EVENT, {
        organizationId: orgId,
        reviewId: claimed.reviewId,
        result: {
          failTotal: summary.failTotal,
          failFixed: summary.failFixed,
          guardTotal: summary.guardTotal,
          guardRegressed: summary.guardRegressed,
          baselineFailFixed: summary.baselineFailFixed,
          baselineGuardRegressed: summary.baselineGuardRegressed,
          netFixed: summary.netFixed,
          netRegressed: summary.netRegressed,
          calibrated: calibration.calibrated,
        },
      });
    } catch (err: any) {
      this.logger.warn(`Replay ${replayId} failed: ${err?.message || err}`);
      const { netFixed, netRegressed, errors: _e, ...summary } = summariseReplay(cases);
      await this.db.db
        .update(aiRuleReplays)
        .set({
          status: 'failed',
          ...summary,
          netFailFixed: netFixed,
          netGuardRegressed: netRegressed,
          costUsd: (await this.costSince(orgId, startedAt).catch(() => 0)).toFixed(6),
          cases,
          error: String(err?.message || err).slice(0, 2000),
          finishedAt: new Date(),
        })
        .where(eq(aiRuleReplays.id, replayId))
        .catch(() => undefined);
    }
  }

  // ── cases ──────────────────────────────────────────────────────────────────────────────────

  /** AI replies logged as mistakes of this proposal (cluster key, or linked to the review). */
  private async pickFailCases(
    orgId: string,
    reviewId: string,
    clusterKey: string | null,
    limit: number,
  ): Promise<ReplayCaseInput[]> {
    if (limit <= 0) return [];
    const rows = await this.db.db
      .select({
        id: aiMistakes.id,
        conversationId: aiMistakes.conversationId,
        messageId: aiMistakes.messageId,
        description: aiMistakes.description,
        evidence: aiMistakes.evidence,
        createdAt: aiMistakes.createdAt,
      })
      .from(aiMistakes)
      .where(
        and(
          eq(aiMistakes.organizationId, orgId),
          isNotNull(aiMistakes.conversationId),
          clusterKey
            ? sql`(${aiMistakes.clusterKey} = ${clusterKey} OR ${aiMistakes.reviewId} = ${reviewId})`
            : eq(aiMistakes.reviewId, reviewId),
        ),
      )
      .orderBy(desc(aiMistakes.createdAt))
      .limit(limit * 3);

    const out: ReplayCaseInput[] = [];
    const seen = new Set<string>();
    for (const m of rows) {
      if (out.length >= limit) break;
      const ai = await this.findAiReply(orgId, m.conversationId!, m.messageId, m.createdAt);
      if (!ai || seen.has(ai.id)) continue;
      seen.add(ai.id);
      // A reply built on tool results (prices, photos) cannot be re-drafted by the one-call replay.
      if (undraftableReason(ai.metadata, ai.content)) continue;
      out.push({
        kind: 'fail',
        conversationId: m.conversationId!,
        aiMessageId: ai.id,
        aiMessageAt: ai.createdAt,
        oldReply: messageText(ai.content),
        rulesUsed: rulesUsedOf(ai.metadata),
        providerInstanceId: (ai.metadata as any)?.providerInstanceId ?? null,
        mistakeId: m.id,
        mistakeDescription: m.description,
        mistakeEvidence: m.evidence,
      });
    }
    return out;
  }

  /** The AI reply a mistake is about: its message, else the AI reply closest in time (±30 min). */
  private async findAiReply(orgId: string, conversationId: string, messageId: string | null, at: Date) {
    const base = and(
      eq(messages.organizationId, orgId),
      eq(messages.conversationId, conversationId),
      eq(messages.senderType, 'user'),
      isNull(messages.deletedAt),
      sql`${messages.metadata}->>'sentBy' = 'system_agent'`,
    );
    const cols = { id: messages.id, content: messages.content, createdAt: messages.createdAt, metadata: messages.metadata };
    if (messageId) {
      const [row] = await this.db.db.select(cols).from(messages).where(and(base, eq(messages.id, messageId))).limit(1);
      if (row) return row;
    }
    const iso = at.toISOString();
    const [row] = await this.db.db
      .select(cols)
      .from(messages)
      .where(
        and(
          base,
          gte(messages.createdAt, new Date(at.getTime() - 30 * 60_000)),
          lte(messages.createdAt, new Date(at.getTime() + 30 * 60_000)),
        ),
      )
      .orderBy(sql`abs(extract(epoch from (${messages.createdAt} - ${iso}::timestamptz)))`)
      .limit(1);
    return row ?? null;
  }

  private async pickGuardCaseInputs(
    orgId: string,
    proposal: ReplayProposal,
    touchedRuleNames: string[],
    excludeMessageIds: Set<string>,
    limit: number,
    sinceDays: number,
  ): Promise<ReplayCaseInput[]> {
    const action = String(proposal.action || 'create');
    if (limit <= 0 || (action !== 'create' && !touchedRuleNames.length)) return [];
    const since = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
    // Rule names go in as one parameter (split on the unit separator), never spliced into SQL.
    const usedFilter =
      action === 'create'
        ? sql``
        : sql`AND (m.metadata->'decisionTrace'->'rulesUsed') ?| string_to_array(${touchedRuleNames.join('\u001f')}, chr(31))`;
    const result: any = await this.db.db.execute(sql`
      SELECT m.id, m.conversation_id, m.content, m.created_at, m.metadata, c.customer_phone,
             l.customer_data->>'country' AS stated_country,
             EXISTS (
               SELECT 1 FROM messages n
               WHERE n.conversation_id = m.conversation_id AND n.sender_type = 'customer'
                 AND n.deleted_at IS NULL AND n.created_at > m.created_at
             ) AS customer_replied_after
      FROM messages m
      JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN leads l ON l.id = c.active_lead_id
      WHERE m.organization_id = ${orgId}
        AND m.sender_type = 'user'
        AND m.is_internal = false
        AND m.deleted_at IS NULL
        AND m.created_at >= ${since}::timestamptz
        AND m.metadata->>'sentBy' = 'system_agent'
        AND COALESCE(m.metadata->>'providerInstanceId', '') NOT LIKE 'playground_instance_%'
        AND c.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM ai_mistakes am WHERE am.message_id = m.id)
        ${usedFilter}
      ORDER BY m.created_at DESC
      LIMIT 300
    `);
    const rows: any[] = Array.isArray(result) ? result : result?.rows ?? [];
    const home = (await this.orgSettings(orgId))?.defaultCountryCode;
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    const candidates: GuardCandidate[] = rows.map((r) => ({
      messageId: String(r.id),
      conversationId: String(r.conversation_id),
      rulesUsed: rulesUsedOf(r.metadata),
      customerRepliedAfter: !!r.customer_replied_after,
      undraftable: undraftableReason(r.metadata, r.content),
      isInternational: resolveCustomerCountry({
        phone: r.customer_phone,
        statedCountry: r.stated_country,
        homeCallingCode: home,
      }).isInternational,
    }));
    return pickGuardCases(candidates, {
      touchedRuleNames,
      action,
      audience: proposal.audience,
      excludeMessageIds,
      limit,
    }).map((c) => {
      const r = byId.get(c.messageId);
      return {
        kind: 'guard' as const,
        conversationId: c.conversationId,
        aiMessageId: c.messageId,
        aiMessageAt: new Date(r.created_at),
        oldReply: messageText(r.content),
        rulesUsed: c.rulesUsed,
        providerInstanceId: r.metadata?.providerInstanceId ?? null,
      };
    });
  }

  // ── one case ───────────────────────────────────────────────────────────────────────────────

  private async replayCase(
    orgId: string,
    c: ReplayCaseInput,
    proposedRules: ReplayRule[],
    currentRules: ReplayRule[],
    env: ReplayEnv,
  ): Promise<AiRuleReplayCase> {
    const base = {
      kind: c.kind,
      conversationId: c.conversationId,
      aiMessageId: c.aiMessageId,
      mistakeId: c.mistakeId ?? null,
      oldReply: c.oldReply,
    };
    try {
      const history = await this.historyBefore(c.conversationId, c.aiMessageAt);
      const customerMessage = lastCustomerBurst(history);
      if (!customerMessage) {
        return { ...base, newDraft: null, verdict: 'error', reason: 'No customer message before this reply' };
      }
      const ctx = await this.leadContextFor(orgId, c, history, env);

      // Same selection as the live turn: always-on rules + the rules that turn used. For the
      // proposed set an updated rule keeps its old name until approved, so match on names.
      const used = new Set(c.rulesUsed.map((n) => n.trim().toLowerCase()));
      const select = (rules: ReplayRule[]) => {
        // Same gates as the live turn: country, then customer type (a provisional type never gates).
        const gated = gateRulesForCustomerType(
          gateRulesForCountry(rules, ctx.country),
          ctx.segmentProvisional ? null : ctx.segmentSlug,
        );
        return {
          alwaysOn: gated.filter((r) => isAlwaysOnRule(r)),
          turnRules: gated.filter((r) => !isAlwaysOnRule(r) && used.has(r.ruleName.trim().toLowerCase())),
        };
      };

      const proposed = await this.draftAndJudge(orgId, c, customerMessage, history, ctx, select(proposedRules), env);
      // Baseline: the same case with the rules as they are today. Its verdict is what the harness
      // says about an unchanged rule set — subtracted from the proposal's score, and the
      // calibration gate (replayCalibration) reads it.
      const baseline = await this.draftAndJudge(orgId, c, customerMessage, history, ctx, select(currentRules), env).catch(
        (err: any): JudgedDraft => ({ draft: null, verdict: 'error', reason: String(err?.message || err).slice(0, 300), violatedRule: null }),
      );

      return {
        ...base,
        customerMessage,
        newDraft: proposed.draft,
        verdict: proposed.verdict,
        reason: proposed.reason,
        violatedRule: proposed.violatedRule,
        baselineDraft: baseline.draft,
        baselineVerdict: baseline.verdict,
        baselineReason: baseline.reason,
      };
    } catch (err: any) {
      return { ...base, newDraft: null, verdict: 'error', reason: String(err?.message || err).slice(0, 300) };
    }
  }

  /** One draft with one rule set, validated (and for a fail case judged against the logged mistake). */
  private async draftAndJudge(
    orgId: string,
    c: ReplayCaseInput,
    customerMessage: string,
    history: Awaited<ReturnType<RuleReplayService['historyBefore']>>,
    ctx: ReplayLeadContext,
    rules: { alwaysOn: ReplayRule[]; turnRules: ReplayRule[] },
    env: ReplayEnv,
  ): Promise<JudgedDraft> {
    const systemPrompt = buildReplayPrompt({
      agentName: env.context.agentIdentity?.name,
      persona: env.context.agentIdentity?.persona,
      toneOfVoice: env.context.agentIdentity?.toneOfVoice,
      advancedPrompt: env.context.agentIdentity?.advancedPrompt,
      companyName: env.context.businessProfile.companyName,
      industry: env.context.businessProfile.industry,
      description: env.context.businessProfile.description,
      customerName: ctx.customerName,
      customerCountryLine: ctx.countryLine,
      customerTypeLabel: ctx.segmentLabel,
      knownContextBlock: ctx.knownContextBlock,
      activeOfferBlock: ctx.activeOfferBlock,
      alwaysOnRules: rules.alwaysOn,
      turnRules: rules.turnRules,
    });
    // Same model routing as the live reply ('high' = org aiSettings.model), no tools, no cache.
    const response = await this.aiCore.generateText(
      orgId,
      OP_DRAFT,
      replayChatMessages(history),
      systemPrompt,
      false,
      'high',
      undefined,
      true,
    );
    const draft = normalizeAiReplyText(response.text).message.trim();
    if (!draft) return { draft: '', verdict: 'error', reason: 'The model returned no reply', violatedRule: null };

    // Same context the live Validate step gets (§10ae / §10ak / §10ba / §10bd): the name the prompt
    // showed, the offer block as authorized facts and the known-context block, so a name or fact
    // the AI was told is never scored as "invented".
    const ruleCheck = await this.validate.validateReply(
      orgId,
      draft,
      customerMessage,
      [...rules.alwaysOn, ...rules.turnRules].map((r) => ({ ruleName: r.ruleName, content: r.content, priority: r.priority ?? null })),
      {
        customerName: ctx.customerName,
        customerCountry: ctx.countryLine || null,
        authorizedFacts: ctx.activeOfferBlock || null,
        knownContext: ctx.knownContextBlock || null,
        customerType: ctx.segmentLabel
          ? { label: ctx.segmentLabel, mode: ctx.segmentMode, provisional: ctx.segmentProvisional }
          : null,
      },
      OP_VALIDATE,
    );

    // Judge outage: validateReply stays compliant for the replay, but this is no "ok" result.
    if (ruleCheck.judgeError) {
      return {
        draft,
        verdict: 'error',
        reason: `Rule check unavailable: ${ruleCheck.judgeError}`.slice(0, 300),
        violatedRule: null,
      };
    }

    if (c.kind === 'guard') {
      return {
        draft,
        verdict: ruleCheck.compliant ? 'ok' : 'regressed',
        reason: ruleCheck.compliant ? null : ruleCheck.reason ?? null,
        violatedRule: ruleCheck.violatedRule ?? null,
      };
    }

    const judge = await this.aiCore.generateStructured<{ stillMakesMistake: boolean; reason?: string }>(
      orgId,
      OP_JUDGE,
      `A sales assistant made this mistake in a past reply:\n"${c.mistakeDescription || ''}"${
        c.mistakeEvidence ? `\nEvidence from the chat: "${c.mistakeEvidence}"` : ''
      }\n\nCustomer's message: "${customerMessage}"\n\nOld reply (had the mistake): "${c.oldReply}"\n\nNEW draft: "${draft}"\n\nDoes the NEW draft still make the same mistake? Judge only this mistake, nothing else.`,
      MISTAKE_JUDGE_SCHEMA,
      'You check whether a rewritten sales reply still repeats a known mistake. Be strict and literal.',
      'low',
    );
    const still = judge?.stillMakesMistake !== false;
    return {
      draft,
      verdict: failCaseVerdict(still, ruleCheck.compliant),
      reason: still ? judge?.reason ?? null : ruleCheck.compliant ? judge?.reason ?? null : ruleCheck.reason ?? null,
      violatedRule: ruleCheck.violatedRule ?? null,
    };
  }

  /**
   * The per-lead context the live turn had when it wrote this reply, rebuilt from today's lead row:
   * name as the live prompt resolves it, country line, customer type, [WHAT WE ALREADY KNOW]
   * (summary + merged profile + still-needed fields + linked products) and, when the customer was
   * answering a broadcast, the [ACTIVE OFFER] block re-resolved at the reply's time.
   */
  private async leadContextFor(
    orgId: string,
    c: ReplayCaseInput,
    history: Awaited<ReturnType<RuleReplayService['historyBefore']>>,
    env: ReplayEnv,
  ): Promise<ReplayLeadContext> {
    const [conv] = await this.db.db
      .select({ phone: conversations.customerPhone, leadId: conversations.activeLeadId })
      .from(conversations)
      .where(eq(conversations.id, c.conversationId))
      .limit(1);
    const [lead] = conv?.leadId
      ? await this.db.db
          .select({
            id: leads.id,
            name: leads.name,
            phone: leads.phone,
            email: leads.email,
            source: leads.source,
            stageId: leads.stageId,
            customerData: leads.customerData,
            aiMemory: leads.aiMemory,
            segmentId: leads.segmentId,
            segmentStatus: leads.segmentClassificationStatus,
            segmentLabel: nurtureSegments.label,
            segmentSlug: nurtureSegments.slug,
            segmentRequiredFields: segmentPlaybooks.requiredFields,
            segmentMode: segmentPlaybooks.mode,
          })
          .from(leads)
          .leftJoin(nurtureSegments, eq(nurtureSegments.id, leads.segmentId))
          .leftJoin(
            segmentPlaybooks,
            and(
              eq(segmentPlaybooks.segmentId, nurtureSegments.id),
              eq(segmentPlaybooks.organizationId, orgId),
              eq(segmentPlaybooks.isActive, true),
            ),
          )
          .where(eq(leads.id, conv.leadId))
          .limit(1)
      : [];
    const segmentProvisional = lead?.segmentStatus === 'provisional';
    const country: CustomerCountry = resolveCustomerCountry({
      phone: conv?.phone,
      statedCountry: (lead?.customerData as Record<string, unknown> | null)?.country,
      homeCallingCode: env.homeCallingCode,
    });
    const ctx: ReplayLeadContext = {
      customerName: lead?.name ?? null,
      country,
      countryLine: customerCountryPromptLine(country),
      segmentLabel: lead?.segmentId && lead.segmentLabel ? lead.segmentLabel : null,
      segmentSlug: lead?.segmentSlug ?? null,
      segmentMode: lead?.segmentMode === 'collect' || lead?.segmentMode === 'ignore' ? lead.segmentMode : 'sell',
      segmentProvisional,
      knownContextBlock: '',
      activeOfferBlock: '',
    };
    if (!lead) return ctx;

    const [[stateRow], [stage], leadProductRows] = await Promise.all([
      this.db.db
        .select({ facts: leadStates.facts, extractedData: leadStates.extractedData })
        .from(leadStates)
        .where(eq(leadStates.leadId, lead.id))
        .limit(1),
      lead.stageId
        ? this.db.db
            .select({ exitCriteria: leadStages.exitCriteria })
            .from(leadStages)
            .where(and(eq(leadStages.id, lead.stageId), eq(leadStages.organizationId, orgId)))
            .limit(1)
        : Promise.resolve([] as { exitCriteria: unknown }[]),
      this.db.db
        .select({ name: productsTable.name, quantity: leadProductsTable.quantity })
        .from(leadProductsTable)
        .innerJoin(productsTable, eq(productsTable.id, leadProductsTable.productId))
        .where(and(eq(leadProductsTable.leadId, lead.id), isNull(productsTable.deletedAt)))
        .orderBy(desc(leadProductsTable.createdAt))
        .limit(6),
    ]);
    const extracted = (stateRow?.extractedData ?? null) as Record<string, any> | null;
    // Same name resolution as the live prompt's "Name:" line (§10ae).
    ctx.customerName =
      personNameForExtractionSeed(extracted?.contact_name || extracted?.customer_name || lead.name) ?? null;

    const requiredFields = resolveRequiredFields(
      stage?.exitCriteria as any,
      lead.segmentRequiredFields as any,
      env.leadFieldIndex,
    );
    const profile = buildLeadProfile({
      facts: stateRow?.facts as Record<string, unknown> | undefined,
      extractedData: extracted ?? undefined,
      customerData: lead.customerData as Record<string, unknown>,
      record: lead,
      labels: Object.fromEntries(requiredFields.map((f) => [f.key, f.label])),
      index: env.leadFieldIndex,
    });
    const memory = (lead.aiMemory || {}) as Record<string, any>;
    ctx.knownContextBlock = buildKnownContextBlock({
      summary: memory.summary,
      profile,
      stillNeeded: requiredFields.filter((f) => !profileHas(profile, f.key)),
      index: env.leadFieldIndex,
      leadProducts: leadProductRows,
    });

    if (c.providerInstanceId && this.templateOffers) {
      const customerMessages = history
        .filter((m) => m.senderType === 'customer')
        .slice(-6)
        .map((m) => ({ content: m.content || '', at: c.aiMessageAt }));
      const resolved = await this.templateOffers
        .resolveActiveOfferForTurn(orgId, c.conversationId, c.providerInstanceId, c.aiMessageAt, null, customerMessages)
        .catch(() => null);
      if (resolved) {
        const offerProducts = await this.templateOffers.loadOfferProducts(orgId, resolved.offer.productIds).catch(() => []);
        const exportBuyer: ExportPricingSettings | null =
          env.exportPricing?.enabled && isExportPhone(conv?.phone || lead.phone, env.exportPricing.homeCountryCode)
            ? env.exportPricing
            : null;
        ctx.activeOfferBlock = buildActiveOfferPromptBlock(
          resolved.offer,
          resolved.lastOutboundTemplate,
          offerProducts,
          resolved.otherOffers,
          exportBuyer,
        );
      }
    }
    return ctx;
  }

  /** Real chat before the AI reply, oldest first (same 10-message window as the live turn). */
  private async historyBefore(conversationId: string, before: Date) {
    const rows = await this.db.db
      .select({ senderType: messages.senderType, content: messages.content, metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          eq(messages.isInternal, false),
          sql`${messages.createdAt} < ${before.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(10);
    return rows.reverse().map((m) => ({
      senderType: m.senderType as string,
      content: m.content,
      transcript: ((m.metadata as any)?.transcript as string | undefined) ?? null,
    }));
  }

  // ── small helpers ──────────────────────────────────────────────────────────────────────────

  private async loadReview(organizationId: string, reviewId: string) {
    const [review] = await this.db.db
      .select()
      .from(aiLearningReviews)
      .where(and(eq(aiLearningReviews.id, reviewId), eq(aiLearningReviews.organizationId, organizationId)))
      .limit(1);
    if (!review) throw new NotFoundException('Review not found');
    return review;
  }

  private async orgSettings(orgId: string): Promise<Record<string, any> | null> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    return (org?.settings as Record<string, any> | null) ?? null;
  }

  private async aiSettings(orgId: string): Promise<Record<string, any>> {
    return ((await this.orgSettings(orgId))?.aiSettings as Record<string, any>) || {};
  }

  /** Sum of this org's replay LLM calls since the run started (runs are one at a time per worker). */
  private async costSince(orgId: string, since: Date): Promise<number> {
    const [row] = await this.db.db
      .select({ total: sql<string>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)::text` })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, orgId),
          inArray(aiUsageLogs.operationType, [OP_DRAFT, OP_JUDGE, OP_VALIDATE]),
          gte(aiUsageLogs.createdAt, since),
        ),
      );
    return Number(row?.total) || 0;
  }

  private async markFailed(id: string, error: string) {
    await this.db.db
      .update(aiRuleReplays)
      .set({ status: 'failed', error, finishedAt: new Date() })
      .where(eq(aiRuleReplays.id, id));
  }
}

/** Org-level pieces every case of a run shares. */
interface ReplayEnv {
  context: Awaited<ReturnType<ContextBuilderService['buildContext']>>;
  homeCallingCode: string | undefined;
  exportPricing: ExportPricingSettings | null;
  leadFieldIndex: Awaited<ReturnType<LeadFieldsService['index']>> | undefined;
}

/** What the live turn knew about this lead, rebuilt for the replay prompt and the validator. */
interface ReplayLeadContext {
  customerName: string | null;
  country: CustomerCountry;
  countryLine: string;
  segmentLabel: string | null;
  segmentSlug: string | null;
  segmentMode: 'sell' | 'collect' | 'ignore';
  segmentProvisional: boolean;
  knownContextBlock: string;
  activeOfferBlock: string;
}

interface JudgedDraft {
  draft: string | null;
  verdict: AiRuleReplayCase['verdict'];
  reason: string | null;
  violatedRule: string | null;
}

function rulesUsedOf(metadata: unknown): string[] {
  const used = (metadata as any)?.decisionTrace?.rulesUsed;
  return Array.isArray(used) ? used.map(String) : [];
}

/** The customer's last message(s) before the AI reply (a burst of several is joined). */
function lastCustomerBurst(history: { senderType: string; content: string }[]): string {
  const burst: string[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].senderType !== 'customer') {
      if (burst.length) break;
      continue;
    }
    burst.unshift(history[i].content || '');
  }
  return burst.join('\n').trim();
}
