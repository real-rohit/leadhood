import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lte, ne, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  AI_RULE_WATCH_VERDICTS,
  aiBehaviorRules,
  aiLearningReviews,
  aiMistakes,
  aiRuleWatches,
  type AiMistakeStatus,
  type AiRuleWatchVerdict,
} from '../../../core/database/schema/ai_training.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { AiRulesService } from './ai-rules.service.js';
import { mistakeClusterKey, recordAiMistake } from '../utils/ai-mistakes.util.js';
import {
  RULE_WATCH_BASELINE_DAYS,
  RULE_WATCH_CHECK_DAYS,
  decideRuleWatchVerdict,
  nextRuleWatchStage,
  ratePer100,
  ruleWatchRationale,
  type RuleWatchDecision,
  type RuleWatchStage,
} from '../utils/rule-watch.util.js';

const DAY_MS = 86_400_000;
/** The job looks for due checks this often; each watch is checked once at +7d and once at +14d. */
const INTERVAL_MS = 6 * 60 * 60 * 1000;
/** First pass a while after boot (deploys already load the box). */
const FIRST_RUN_MS = 15 * 60 * 1000;
const MAX_PER_RUN = 200;

/** Raw sql`` params must be strings for postgres-js (a Date object fails to serialise). */
const ts = (d: Date) => sql`${d.toISOString()}::timestamptz`;

type WatchRow = typeof aiRuleWatches.$inferSelect;

/**
 * Rule watch after approval (self-improving rules, Phase C — docs/ai/self-improving-rules-design.md).
 * Approving a proposal that names a mistake cluster starts a watch; 7 and 14 days later the
 * cluster's rate (mistakes per 100 AI replies) is compared with the 14 days before approval.
 * working → the review's mistakes are marked fixed; not selected → a `code` mistake is logged;
 * not working → an `update` proposal; regressed → a `deactivate` proposal + owner alert.
 * At most one follow-up proposal per watch.
 */
@Injectable()
export class RuleWatchService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RuleWatchService.name);
  private timers: ReturnType<typeof setTimeout>[] = [];
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly aiRules: AiRulesService,
    private readonly notifications: NotificationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  onApplicationBootstrap(): void {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    const first = setTimeout(() => void this.runDue(), FIRST_RUN_MS);
    const every = setInterval(() => void this.runDue(), INTERVAL_MS);
    first.unref?.();
    every.unref?.();
    this.timers.push(first, every);
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearTimeout(t as any);
    this.timers = [];
  }

  // ── counting ────────────────────────────────────────────────────────────────────────────

  /** Cluster mistakes in [from, to); wont_fix and the watch's own rows do not count. */
  private async countMistakes(org: string, clusterKey: string, from: Date, to: Date) {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(aiMistakes)
      .where(
        and(
          eq(aiMistakes.organizationId, org),
          eq(aiMistakes.clusterKey, clusterKey),
          sql`${aiMistakes.createdAt} >= ${ts(from)} and ${aiMistakes.createdAt} < ${ts(to)}`,
          ne(aiMistakes.status, 'wont_fix' as AiMistakeStatus),
          ne(aiMistakes.source, 'rule_watch'),
        ),
      );
    return r?.n ?? 0;
  }

  /** AI replies (and how many used `ruleName`) in [from, to). */
  private async countReplies(org: string, ruleName: string | null, from: Date, to: Date) {
    const [r] = await this.db
      .select({
        replies: sql<number>`count(*)::int`,
        selected: ruleName
          ? sql<number>`count(*) filter (where coalesce(${messages.metadata}->'decisionTrace'->'rulesUsed', '[]'::jsonb) @> jsonb_build_array(${ruleName}::text))::int`
          : sql<number>`0`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, org),
          eq(messages.senderType, 'user'),
          sql`${messages.metadata}->>'sentBy' = 'system_agent'`,
          sql`${messages.createdAt} >= ${ts(from)} and ${messages.createdAt} < ${ts(to)}`,
        ),
      );
    return { replies: r?.replies ?? 0, selected: Number(r?.selected ?? 0) };
  }

  /** Validate blocks naming this rule (metadata.violatedRule) in [from, to). */
  private async countBlocks(org: string, ruleName: string, from: Date, to: Date) {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(aiMistakes)
      .where(
        and(
          eq(aiMistakes.organizationId, org),
          eq(aiMistakes.source, 'validate_block'),
          sql`${aiMistakes.metadata}->>'violatedRule' = ${ruleName}`,
          sql`${aiMistakes.createdAt} >= ${ts(from)} and ${aiMistakes.createdAt} < ${ts(to)}`,
        ),
      );
    return r?.n ?? 0;
  }

  private async recentExamples(org: string, clusterKey: string, from: Date, to: Date, limit = 3) {
    return this.db
      .select({
        id: aiMistakes.id,
        description: aiMistakes.description,
        evidence: aiMistakes.evidence,
        conversationId: aiMistakes.conversationId,
        source: aiMistakes.source,
        createdAt: aiMistakes.createdAt,
      })
      .from(aiMistakes)
      .where(
        and(
          eq(aiMistakes.organizationId, org),
          eq(aiMistakes.clusterKey, clusterKey),
          sql`${aiMistakes.createdAt} >= ${ts(from)} and ${aiMistakes.createdAt} < ${ts(to)}`,
          ne(aiMistakes.source, 'rule_watch'),
        ),
      )
      .orderBy(desc(aiMistakes.createdAt))
      .limit(limit);
  }

  // ── start ───────────────────────────────────────────────────────────────────────────────

  /**
   * Called right after approveReview: watch `ruleId` when the review names a mistake cluster.
   * An older open watch on the same rule is closed (the newer change replaces it).
   */
  async startWatch(organizationId: string, reviewId: string, ruleId: string, approvedAt = new Date()) {
    const [review] = await this.db
      .select({ clusterKey: aiLearningReviews.mistakeClusterKey })
      .from(aiLearningReviews)
      .where(and(eq(aiLearningReviews.id, reviewId), eq(aiLearningReviews.organizationId, organizationId)))
      .limit(1);
    const clusterKey = review?.clusterKey?.trim();
    if (!clusterKey) return null;
    const [rule] = await this.db
      .select({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName })
      .from(aiBehaviorRules)
      .where(and(eq(aiBehaviorRules.id, ruleId), eq(aiBehaviorRules.organizationId, organizationId)))
      .limit(1);
    if (!rule) return null;

    const from = new Date(approvedAt.getTime() - RULE_WATCH_BASELINE_DAYS * DAY_MS);
    const [count, { replies }, blocks] = await Promise.all([
      this.countMistakes(organizationId, clusterKey, from, approvedAt),
      this.countReplies(organizationId, null, from, approvedAt),
      this.countBlocks(organizationId, rule.ruleName, from, approvedAt),
    ]);

    await this.db
      .update(aiRuleWatches)
      .set({
        verdict: 'closed',
        verdictReason: 'A newer approved change to this rule is being watched instead.',
        check14dAt: approvedAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiRuleWatches.organizationId, organizationId),
          eq(aiRuleWatches.ruleId, ruleId),
          isNull(aiRuleWatches.check14dAt),
        ),
      );

    const rate = ratePer100(count, replies);
    const [created] = await this.db
      .insert(aiRuleWatches)
      .values({
        organizationId,
        ruleId,
        reviewId,
        clusterKey,
        approvedAt,
        baselineRate: rate === null ? null : String(rate),
        baselineCount: count,
        baselineReplies: replies,
        baselineBlocks: blocks,
        verdict: 'watching',
        metadata: { ruleNameAtApproval: rule.ruleName },
      })
      .returning();
    return created;
  }

  // ── check ───────────────────────────────────────────────────────────────────────────────

  /** Every watch whose next check is due. */
  async runDue(now = new Date()) {
    if (this.running) return { checked: 0 };
    this.running = true;
    let checked = 0;
    try {
      const due = await this.db
        .select()
        .from(aiRuleWatches)
        .where(
          and(
            isNull(aiRuleWatches.check14dAt),
            lte(aiRuleWatches.approvedAt, new Date(now.getTime() - RULE_WATCH_CHECK_DAYS['7d'] * DAY_MS)),
          ),
        )
        .orderBy(aiRuleWatches.approvedAt)
        .limit(MAX_PER_RUN);
      for (const w of due) {
        const next = nextRuleWatchStage(w, now);
        if (!next?.due) continue;
        try {
          await this.checkWatch(w, next.stage, now);
          checked++;
        } catch (err) {
          this.logger.warn(`Rule watch ${w.id} check failed: ${String(err)}`);
        }
      }
    } finally {
      this.running = false;
    }
    if (checked) this.logger.log(`Rule watch: ${checked} checks done`);
    return { checked };
  }

  /** Run the next check of one watch now (owner / MCP), even before it is due. */
  async checkNow(organizationId: string, watchId: string) {
    const [w] = await this.db
      .select()
      .from(aiRuleWatches)
      .where(and(eq(aiRuleWatches.id, watchId), eq(aiRuleWatches.organizationId, organizationId)))
      .limit(1);
    if (!w) throw new NotFoundException('Rule watch not found');
    const next = nextRuleWatchStage(w, new Date());
    if (!next) throw new BadRequestException('This rule watch is already finished');
    const row = await this.checkWatch(w, next.stage, new Date());
    const views = await this.list(organizationId, { ruleId: row.ruleId, limit: 50 });
    return views.find((v) => v.id === row.id) ?? row;
  }

  private async checkWatch(w: WatchRow, stage: RuleWatchStage, now: Date) {
    const org = w.organizationId;
    const [rule] = await this.db
      .select({
        id: aiBehaviorRules.id,
        ruleName: aiBehaviorRules.ruleName,
        content: aiBehaviorRules.content,
        isActive: aiBehaviorRules.isActive,
      })
      .from(aiBehaviorRules)
      .where(and(eq(aiBehaviorRules.id, w.ruleId), eq(aiBehaviorRules.organizationId, org)))
      .limit(1);
    const stageCol = stage === '7d' ? aiRuleWatches.check7dAt : aiRuleWatches.check14dAt;

    if (!rule || !rule.isActive) {
      const [closed] = await this.db
        .update(aiRuleWatches)
        .set({
          verdict: 'closed',
          verdictReason: 'The rule was switched off.',
          check14dAt: now,
          ...(stage === '7d' ? { check7dAt: now } : {}),
          updatedAt: now,
        })
        .where(and(eq(aiRuleWatches.id, w.id), isNull(stageCol)))
        .returning();
      return closed ?? w;
    }

    const from = w.approvedAt;
    const [count, rc, blocks] = await Promise.all([
      this.countMistakes(org, w.clusterKey, from, now),
      this.countReplies(org, rule.ruleName, from, now),
      this.countBlocks(org, rule.ruleName, from, now),
    ]);
    const decision = decideRuleWatchVerdict({
      stage,
      baselineCount: w.baselineCount,
      baselineReplies: w.baselineReplies,
      baselineBlocks: w.baselineBlocks,
      count,
      replies: rc.replies,
      blocks,
      selected: rc.selected,
    });
    const numbers = { count, replies: rc.replies, selected: rc.selected, blocks, stage, checkedAt: now.toISOString() };

    // Claim this stage: two runs at once never act twice.
    const rateStr = decision.rate === null ? null : String(decision.rate);
    const [claimed] = await this.db
      .update(aiRuleWatches)
      .set({
        ...(stage === '7d' ? { check7dAt: now, rate7d: rateStr } : { check14dAt: now, rate14d: rateStr }),
        verdict: decision.verdict,
        verdictReason: decision.reason,
        metadata: { ...(w.metadata ?? {}), [`check${stage}`]: numbers, last: numbers },
        updatedAt: now,
      })
      .where(and(eq(aiRuleWatches.id, w.id), isNull(stageCol)))
      .returning();
    if (!claimed) return w;

    try {
      await this.act(claimed, rule, decision, stage, now);
    } catch (err) {
      this.logger.warn(`Rule watch ${w.id} follow-up failed: ${String(err)}`);
    }
    const [fresh] = await this.db.select().from(aiRuleWatches).where(eq(aiRuleWatches.id, w.id)).limit(1);
    return fresh ?? claimed;
  }

  private async act(
    w: WatchRow,
    rule: { id: string; ruleName: string; content: string },
    decision: RuleWatchDecision,
    stage: RuleWatchStage,
    now: Date,
  ) {
    const org = w.organizationId;
    if (decision.action === 'mark_fixed') {
      if (!w.reviewId) return;
      await this.db
        .update(aiMistakes)
        .set({ status: 'fixed' as AiMistakeStatus, updatedAt: now })
        .where(
          and(
            eq(aiMistakes.organizationId, org),
            eq(aiMistakes.reviewId, w.reviewId),
            inArray(aiMistakes.status, ['open', 'needs_review', 'proposed'] as AiMistakeStatus[]),
          ),
        );
      return;
    }
    if (decision.action === 'log_not_selected') {
      await recordAiMistake(this.db, {
        organizationId: org,
        kind: 'code',
        clusterKey: mistakeClusterKey('selection', rule.ruleName),
        description: `Rule "${rule.ruleName}" is not being picked for AI replies. ${decision.reason}`,
        source: 'rule_watch',
        status: 'open',
        ruleId: rule.id,
        reviewId: w.reviewId,
        dedupeKey: `rule-watch:${w.id}:${stage}:not_selected`,
        metadata: { watchId: w.id, stage },
      });
      return;
    }
    if (decision.action !== 'propose_update' && decision.action !== 'propose_deactivate') return;
    if (w.followupReviewId) return; // never two follow-up proposals for one watch

    const examples = await this.recentExamples(org, w.clusterKey, w.approvedAt, now);
    const rationale = ruleWatchRationale({
      ruleName: rule.ruleName,
      verdict: decision.verdict,
      reason: decision.reason,
      approvedAt: w.approvedAt,
      examples,
    });
    const review = await this.aiRules.createReview(org, {
      action: decision.action === 'propose_update' ? 'update' : 'deactivate',
      targetRuleId: rule.id,
      ...(decision.action === 'propose_update' ? { proposedRule: rule.content } : {}),
      rationale,
      source: 'rule_watch',
      externalRef: `rule-watch:${w.id}`,
      mistakeClusterKey: w.clusterKey,
    });
    await this.db
      .update(aiRuleWatches)
      .set({ followupReviewId: review.id, updatedAt: new Date() })
      .where(and(eq(aiRuleWatches.id, w.id), isNull(aiRuleWatches.followupReviewId)));

    if (decision.verdict === 'regressed') await this.alertOwners(org, rule.ruleName, decision.reason, w.id, review.id);
  }

  private async alertOwners(org: string, ruleName: string, reason: string, watchId: string, reviewId: string) {
    const admins = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, org),
          inArray(organizationMemberships.role, ['owner', 'admin']),
          isNull(organizationMemberships.blockedAt),
        ),
      );
    for (const a of admins) {
      try {
        await this.notifications.createNotification(
          org,
          a.userId,
          `AI rule "${ruleName}" made things worse`,
          `${reason} A proposal to switch it off is waiting in AI Brain.`,
          'workflow_alert',
          { event: 'ai_rule_regressed', watchId, reviewId },
        );
      } catch (err) {
        this.logger.warn(`Rule watch alert failed: ${String(err)}`);
      }
    }
  }

  // ── read ────────────────────────────────────────────────────────────────────────────────

  async list(organizationId: string, filters: { verdict?: string; ruleId?: string; limit?: number } = {}) {
    const where: SQL[] = [eq(aiRuleWatches.organizationId, organizationId)];
    if (filters.verdict) {
      if (!(AI_RULE_WATCH_VERDICTS as readonly string[]).includes(filters.verdict)) {
        throw new BadRequestException(`verdict must be ${AI_RULE_WATCH_VERDICTS.join(' | ')}`);
      }
      where.push(eq(aiRuleWatches.verdict, filters.verdict as AiRuleWatchVerdict));
    }
    if (filters.ruleId) where.push(eq(aiRuleWatches.ruleId, filters.ruleId));
    const rows = await this.db
      .select({ watch: aiRuleWatches, ruleName: aiBehaviorRules.ruleName })
      .from(aiRuleWatches)
      .innerJoin(aiBehaviorRules, eq(aiBehaviorRules.id, aiRuleWatches.ruleId))
      .where(and(...where))
      .orderBy(desc(aiRuleWatches.approvedAt))
      .limit(Math.min(Math.max(filters.limit ?? 50, 1), 200));
    return rows.map((r) => this.view(r.watch, r.ruleName));
  }

  /** Before → after numbers for the rule's latest watch (live, as of now) + examples. */
  async ruleEffect(organizationId: string, ruleId: string) {
    const [rule] = await this.db
      .select({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName, isActive: aiBehaviorRules.isActive })
      .from(aiBehaviorRules)
      .where(and(eq(aiBehaviorRules.id, ruleId), eq(aiBehaviorRules.organizationId, organizationId)))
      .limit(1);
    if (!rule) throw new NotFoundException('AI rule not found');
    const watches = await this.list(organizationId, { ruleId, limit: 20 });
    const latest = watches[0];
    if (!latest) return { rule, watch: null, watches: [], effect: null };

    const now = new Date();
    const approvedAt = new Date(latest.approvedAt);
    const from = new Date(approvedAt.getTime() - RULE_WATCH_BASELINE_DAYS * DAY_MS);
    const [count, rc, blocks, after, before] = await Promise.all([
      this.countMistakes(organizationId, latest.clusterKey, approvedAt, now),
      this.countReplies(organizationId, rule.ruleName, approvedAt, now),
      this.countBlocks(organizationId, rule.ruleName, approvedAt, now),
      this.recentExamples(organizationId, latest.clusterKey, approvedAt, now),
      this.recentExamples(organizationId, latest.clusterKey, from, approvedAt),
    ]);
    return {
      rule,
      watch: latest,
      watches,
      effect: {
        clusterKey: latest.clusterKey,
        approvedAt: latest.approvedAt,
        daysSinceApproval: Math.floor((now.getTime() - approvedAt.getTime()) / DAY_MS),
        before: {
          days: RULE_WATCH_BASELINE_DAYS,
          mistakes: latest.baselineCount,
          aiReplies: latest.baselineReplies,
          ratePer100: latest.baselineRate,
          validateBlocks: latest.baselineBlocks,
        },
        after: {
          mistakes: count,
          aiReplies: rc.replies,
          ratePer100: ratePer100(count, rc.replies),
          ruleUsedInReplies: rc.selected,
          validateBlocks: blocks,
        },
        examplesAfter: after,
        examplesBefore: before,
      },
    };
  }

  private view(w: WatchRow, ruleName: string) {
    const num = (v: string | null) => (v === null || v === undefined ? null : Number(v));
    const next = nextRuleWatchStage(w, new Date());
    return {
      id: w.id,
      ruleId: w.ruleId,
      ruleName,
      reviewId: w.reviewId,
      clusterKey: w.clusterKey,
      approvedAt: w.approvedAt,
      baselineRate: num(w.baselineRate),
      baselineCount: w.baselineCount,
      baselineReplies: w.baselineReplies,
      baselineBlocks: w.baselineBlocks,
      check7dAt: w.check7dAt,
      check14dAt: w.check14dAt,
      rate7d: num(w.rate7d),
      rate14d: num(w.rate14d),
      verdict: w.verdict,
      verdictReason: w.verdictReason,
      followupReviewId: w.followupReviewId,
      nextCheck: next
        ? {
            stage: next.stage,
            at: new Date(w.approvedAt.getTime() + RULE_WATCH_CHECK_DAYS[next.stage] * DAY_MS),
          }
        : null,
      last: (w.metadata as any)?.last ?? null,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    };
  }
}
