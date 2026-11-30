import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { nurtureSegments } from '../../../core/database/schema/nurture.js';
import { ModuleRef } from '@nestjs/core';
import { AiCoreService } from './ai-core.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { eq, and, sql, inArray, isNotNull, notInArray, gte, like, desc } from 'drizzle-orm';
import {
  aiBehaviorRules,
  aiLearningReviews,
  aiRuleWatches,
} from '../../../core/database/schema/ai_training.js';

import { followupRules } from '../../../core/database/schema/leads.js';
import {
  CreateAiRuleDto,
  UpdateAiRuleDto,
  UpdateReviewDto,
  RefineRuleDto,
} from '../dto/ai-rules.dto.js';
import { ruleNeedsRetag } from '../utils/rule-retag.util.js';
import { AiMistakesService } from './ai-mistakes.service.js';
import { OnEvent } from '@nestjs/event-emitter';
import { RULE_REPLAY_FINISHED_EVENT, RuleReplayService } from './rule-replay.service.js';
import {
  ruleReviewInputError,
  ruleReviewOffIds,
  targetChangedSinceProposal,
  type RuleReviewAction,
} from '../utils/rule-review.util.js';
import type { RuleAudience } from '../../../core/database/schema/ai_training.js';
import {
  cleanConflicts,
  coreRuleCharsDelta,
  coreRuleCheck,
  coreRuleDelta,
  coreRuleLimitMessage,
  keywordSimilarity,
  ruleKeywords,
  shouldAutoApprove,
  type AutoApproveDecision,
  type CoreRuleCheck,
  type RuleProposalChecks,
  type RuleReplayResult,
  type SimilarRule,
} from '../utils/rule-improvement.util.js';

/** Similar active rules compared with a proposal (Phase D). */
const SIMILAR_RULES_LIMIT = 5;
/** Marker in the proposal JSON of a review applied without the owner (Phase E). */
const AUTO_APPROVED_MARK = '"autoApproved":true';

@Injectable()
export class AiRulesService {
  private readonly logger = new Logger(AiRulesService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    @Optional() private readonly replays?: RuleReplayService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  // Single-agent architecture (2026-09-24) — rules are always org-wide now; the old per-agent
  // scoping (agentId param, isGlobal/ignoreGlobal branching) is gone with `ai_agent_profiles`. See
  // ai-orchestration-redesign/06-current-state-and-resume-guide.md §10s.
  async listRules(organizationId: string) {
    return this.db.db.query.aiBehaviorRules.findMany({
      // The 3072-float embedding is only for vector matching; it was 3.2 of the 3.3 MB returned.
      columns: { embedding: false },
      where: eq(aiBehaviorRules.organizationId, organizationId),
      orderBy: (rules, { desc }) => [desc(rules.priority)],
    });
  }

  async getRule(organizationId: string, id: string) {
    const rule = await this.db.db.query.aiBehaviorRules.findFirst({
      where: and(
        eq(aiBehaviorRules.id, id),
        eq(aiBehaviorRules.organizationId, organizationId),
      ),
    });
    if (!rule) {
      throw new NotFoundException('AI rule not found');
    }
    return rule;
  }

  /** customerTypes must be active customer type slugs of this org (normalized to lowercase). */
  private async normalizeCustomerTypes(
    organizationId: string,
    customerTypes: string[] | undefined,
  ): Promise<string[] | undefined> {
    if (customerTypes === undefined) return undefined;
    const wanted = [...new Set(customerTypes.map((s) => String(s ?? '').trim().toLowerCase()).filter(Boolean))];
    if (!wanted.length) return [];
    const rows = await this.db.db
      .select({ slug: nurtureSegments.slug })
      .from(nurtureSegments)
      .where(and(eq(nurtureSegments.organizationId, organizationId), eq(nurtureSegments.isActive, true)));
    const known = new Set(rows.map((r) => r.slug.toLowerCase()));
    const unknown = wanted.filter((s) => !known.has(s));
    if (unknown.length) {
      throw new BadRequestException(`Unknown customer type slug(s): ${unknown.join(', ')} (list_customer_types)`);
    }
    return wanted;
  }

  async createRule(organizationId: string, dto: CreateAiRuleDto) {
    const customerTypes = await this.normalizeCustomerTypes(organizationId, dto.customerTypes);
    if (customerTypes !== undefined) dto = { ...dto, customerTypes };
    const [created] = await this.db.db
      .insert(aiBehaviorRules)
      .values({
        organizationId,
        ...dto,
      })
      .returning();
    return created;
  }

  async updateRule(organizationId: string, id: string, dto: UpdateAiRuleDto) {
    const [existing] = await this.db.db
      .select({ ruleName: aiBehaviorRules.ruleName, content: aiBehaviorRules.content })
      .from(aiBehaviorRules)
      .where(
        and(
          eq(aiBehaviorRules.id, id),
          eq(aiBehaviorRules.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!existing) {
      throw new NotFoundException('AI rule not found');
    }
    const customerTypes = await this.normalizeCustomerTypes(organizationId, dto.customerTypes);
    if (customerTypes !== undefined) dto = { ...dto, customerTypes };
    // New name/text → reset tags + embedding so auto-heal regenerates them (§10k). Audience,
    // on/off, priority… keep them: the rule keeps its topic scope and no LLM call is spent.
    const retag = ruleNeedsRetag(existing, dto);
    const [updated] = await this.db.db
      .update(aiBehaviorRules)
      .set({
        ...dto,
        ...(retag ? { tags: null, embedding: null } : {}),
        version: sql`${aiBehaviorRules.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(aiBehaviorRules.id, id),
          eq(aiBehaviorRules.organizationId, organizationId),
        ),
      )
      .returning();

    if (!updated) {
      throw new NotFoundException('AI rule not found');
    }
    return updated;
  }

  async deleteRule(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(aiBehaviorRules)
      .where(
        and(
          eq(aiBehaviorRules.id, id),
          eq(aiBehaviorRules.organizationId, organizationId),
        ),
      )
      .returning();

    if (!deleted) {
      throw new NotFoundException('AI rule not found');
    }
    return deleted;
  }

  async getPendingReviews(organizationId: string) {
    const reviews = await this.db.db.query.aiLearningReviews.findMany({
      where: and(
        eq(aiLearningReviews.organizationId, organizationId),
        eq(aiLearningReviews.status, 'pending'),
      ),
      orderBy: (reviews, { desc }) => [desc(reviews.createdAt)],
    });
    // Latest replay test per proposal, for the card's result line (Phase B). Best-effort.
    const latest = this.replays
      ? await this.replays.latestForReviews(organizationId, reviews.map((r) => r.id)).catch(() => null)
      : null;
    return reviews.map((r) => ({ ...r, replay: latest?.get(r.id) ?? null }));
  }

  /**
   * Queue a rule change for the owner's approval (used by the Claude "Galti Zero" audit via MCP).
   * action: create (new rule) | update (replace text of targetRuleId) | merge (update targetRuleId,
   * switch off mergeRuleIds) | deactivate (switch off targetRuleId + mergeRuleIds).
   * Nothing changes until approveReview() runs, so approving in Leadhood applies it at once.
   */
  async createReview(
    organizationId: string,
    input: {
      action?: 'create' | 'update' | 'merge' | 'deactivate';
      ruleName?: string;
      proposedRule?: string;
      category?: string;
      targetRuleId?: string;
      mergeRuleIds?: string[];
      isCoreRule?: boolean;
      priority?: number;
      audience?: RuleAudience;
      rationale?: string;
      confidenceScore?: number;
      source?: string;
      externalRef?: string;
      /** ai_mistakes cluster this proposal should fix; its open mistakes get linked. */
      mistakeClusterKey?: string;
      /**
       * Queue a replay test of the proposal right away (default: on when mistakeClusterKey is set,
       * so Galti Zero proposals arrive already tested). Never blocks or fails the proposal.
       */
      autoReplay?: boolean;
      /** Made by an AI (AI employee, AI Agent, WebMCP…): only the owner may approve it, never auto-approve. */
      ownerOnly?: boolean;
    },
  ) {
    const action: RuleReviewAction = input.action ?? 'create';
    const invalid = ruleReviewInputError({ ...input, action });
    if (invalid) throw new BadRequestException(invalid);
    const ids = [input.targetRuleId, ...(input.mergeRuleIds ?? [])].filter(Boolean) as string[];
    const targets = ids.length
      ? await this.db.db
          .select({
            id: aiBehaviorRules.id,
            ruleName: aiBehaviorRules.ruleName,
            content: aiBehaviorRules.content,
            category: aiBehaviorRules.category,
          })
          .from(aiBehaviorRules)
          .where(and(eq(aiBehaviorRules.organizationId, organizationId), inArray(aiBehaviorRules.id, ids)))
      : [];
    const missing = ids.filter((x) => !targets.some((t) => t.id === x));
    if (missing.length) throw new NotFoundException(`AI rule not found: ${missing.join(', ')}`);
    const nameOf = (x?: string) => targets.find((t) => t.id === x)?.ruleName;

    // Phase D: always-on rule budget (the only check that blocks a proposal) + similar / conflicting
    // rules (best-effort, shown on the review card).
    const coreRules = await this.coreRuleCheckFor(organizationId, {
      action,
      isCoreRule: input.isCoreRule,
      targetRuleId: input.targetRuleId,
      mergeRuleIds: input.mergeRuleIds,
      proposedText: input.proposedRule,
    });
    if (coreRules.wouldExceed) throw new BadRequestException(coreRuleLimitMessage(coreRules));
    const checks = await this.checkRuleConflicts(organizationId, {
      action,
      ruleText: input.proposedRule ?? '',
      ruleName: input.ruleName || nameOf(input.targetRuleId),
      category: input.category,
      targetRuleId: input.targetRuleId,
      mergeRuleIds: input.mergeRuleIds,
      isCoreRule: input.isCoreRule,
      coreRules,
    });

    const proposed = {
      ruleType: 'behavior_rule',
      action,
      ruleName: input.ruleName || nameOf(input.targetRuleId) || 'Auto-Generated Rule',
      proposedRule: input.proposedRule ?? '',
      category: input.category,
      targetRuleId: input.targetRuleId,
      targetRuleName: nameOf(input.targetRuleId),
      // Text of the target when proposed: shown on the review card, and approving refuses when the
      // rule was edited since (it would silently overwrite that edit).
      targetRuleContent: targets.find((t) => t.id === input.targetRuleId)?.content,
      targetRuleCategory: targets.find((t) => t.id === input.targetRuleId)?.category,
      mergeRuleIds: input.mergeRuleIds ?? [],
      mergeRuleNames: (input.mergeRuleIds ?? []).map(nameOf),
      isCoreRule: input.isCoreRule,
      priority: input.priority,
      audience: input.audience,
      source: input.source,
      externalRef: input.externalRef,
      ...(input.ownerOnly ? { ownerOnly: true } : {}),
      checks,
    };
    const [created] = await this.db.db
      .insert(aiLearningReviews)
      .values({
        organizationId,
        proposedRule: JSON.stringify(proposed),
        rationale: input.rationale ?? null,
        confidenceScore: input.confidenceScore ?? null,
        status: 'pending',
        mistakeClusterKey: input.mistakeClusterKey?.trim() || null,
      })
      .returning();
    if (created.mistakeClusterKey) {
      await AiMistakesService.linkReview(this.db.db, organizationId, created.mistakeClusterKey, created.id);
    }
    const autoReplay = input.autoReplay ?? !!created.mistakeClusterKey;
    if (autoReplay && this.replays) {
      await this.replays.startQuietly(organizationId, created.id);
    }
    return { ...created, checks };
  }

  /**
   * Apply a pending proposal. Stores what it changed on the review JSON (`applied`, and for
   * update/merge `previousContent` + `previousRule`) so rollbackReview() can undo it.
   * opts.extra is merged into the stored JSON (auto-approve marks it with autoApproved: true).
   */
  async approveReview(
    organizationId: string,
    id: string,
    opts: { extra?: Record<string, unknown> } = {},
  ) {
    const review = await this.db.db.query.aiLearningReviews.findFirst({
      where: and(
        eq(aiLearningReviews.id, id),
        eq(aiLearningReviews.organizationId, organizationId),
      ),
    });

    if (!review) throw new NotFoundException('Review not found');
    if (review.status !== 'pending') throw new Error('Review is not pending');

    // Parse the JSON rule
    let parsedRule: any;
    try {
      parsedRule = JSON.parse(review.proposedRule);
    } catch (e) {
      throw new Error('Failed to parse proposed rule JSON');
    }

    // Change to existing rules (update / merge / deactivate) — Galti Zero proposals.
    const action = parsedRule.action as string | undefined;
    // Always-on rule budget again at approval: the proposal may have been edited, or other rules
    // approved, since it was queued.
    if (parsedRule.ruleType !== 'followup_rule') {
      const core = await this.coreRuleCheckFor(organizationId, {
        action: (action as RuleReviewAction) || 'create',
        isCoreRule: parsedRule.isCoreRule,
        targetRuleId: parsedRule.targetRuleId,
        mergeRuleIds: parsedRule.mergeRuleIds,
      });
      if (core.wouldExceed) throw new BadRequestException(coreRuleLimitMessage(core));
    }
    const appliedAt = new Date().toISOString();
    if (action === 'update' || action === 'merge' || action === 'deactivate') {
      const result = await this.db.db.transaction(async (tx) => {
        // Claim the review first: a double click / two admins never apply it twice.
        const [claimed] = await tx
          .update(aiLearningReviews)
          .set({ status: 'approved', updatedAt: new Date() })
          .where(and(eq(aiLearningReviews.id, id), eq(aiLearningReviews.status, 'pending')))
          .returning({ id: aiLearningReviews.id });
        if (!claimed) throw new BadRequestException('Review is not pending');
        const offIds = ruleReviewOffIds(action, parsedRule.targetRuleId, parsedRule.mergeRuleIds);
        let updated: any = null;
        let previousRule: Record<string, unknown> | undefined;
        if (action !== 'deactivate') {
          const existing = await tx
            .select({
              ruleName: aiBehaviorRules.ruleName,
              content: aiBehaviorRules.content,
              category: aiBehaviorRules.category,
              isCoreRule: aiBehaviorRules.isCoreRule,
              priority: aiBehaviorRules.priority,
              audience: aiBehaviorRules.audience,
              isActive: aiBehaviorRules.isActive,
            })
            .from(aiBehaviorRules)
            .where(and(eq(aiBehaviorRules.id, parsedRule.targetRuleId), eq(aiBehaviorRules.organizationId, organizationId)))
            .limit(1);
          if (!existing[0]) throw new NotFoundException('Target AI rule not found');
          if (targetChangedSinceProposal(parsedRule.targetRuleContent, existing[0].content)) {
            throw new BadRequestException(
              `"${existing[0].ruleName}" was edited after this proposal was made. Reject it and ask for a new proposal, so that edit is not lost.`,
            );
          }
          previousRule = { ...existing[0] };
          const patch: Record<string, unknown> = { content: parsedRule.proposedRule || existing[0].content };
          if (parsedRule.ruleName) patch.ruleName = parsedRule.ruleName;
          if (parsedRule.category) patch.category = parsedRule.category;
          if (typeof parsedRule.isCoreRule === 'boolean') patch.isCoreRule = parsedRule.isCoreRule;
          if (typeof parsedRule.priority === 'number') patch.priority = parsedRule.priority;
          if (parsedRule.audience) patch.audience = parsedRule.audience;
          const retag = ruleNeedsRetag(existing[0], patch as any);
          [updated] = await tx
            .update(aiBehaviorRules)
            .set({
              ...patch,
              isActive: true,
              ...(retag ? { tags: null, embedding: null } : {}),
              version: sql`${aiBehaviorRules.version} + 1`,
              updatedAt: new Date(),
            })
            .where(and(eq(aiBehaviorRules.id, parsedRule.targetRuleId), eq(aiBehaviorRules.organizationId, organizationId)))
            .returning();
        }
        // Only rules that were on count as switched off (undo turns exactly those back on).
        const switchedOff = offIds.length
          ? await tx
              .update(aiBehaviorRules)
              .set({ isActive: false, updatedAt: new Date() })
              .where(
                and(
                  eq(aiBehaviorRules.organizationId, organizationId),
                  inArray(aiBehaviorRules.id, offIds),
                  eq(aiBehaviorRules.isActive, true),
                ),
              )
              .returning({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName })
          : [];
        await tx
          .update(aiLearningReviews)
          .set({
            proposedRule: JSON.stringify({
              ...parsedRule,
              ...opts.extra,
              ...(previousRule ? { previousContent: previousRule.content, previousRule } : {}),
              applied: {
                at: appliedAt,
                ruleId: updated?.id ?? parsedRule.targetRuleId ?? null,
                appliedContent: updated?.content ?? null,
                switchedOff: switchedOff.map((r) => r.id),
              },
            }),
          })
          .where(eq(aiLearningReviews.id, id));
        await AiMistakesService.linkRule(tx, organizationId, id, updated?.id ?? parsedRule.targetRuleId ?? null);
        return { action, updatedRule: updated, switchedOff };
      });
      if (action !== 'deactivate') await this.watchApproved(organizationId, id, result.updatedRule?.id);
      return result;
    }

    // Insert into appropriate rules table — in one transaction with claiming the review, so a
    // double click never creates the rule twice.
    const createdRule = await this.db.db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(aiLearningReviews)
        .set({ status: 'approved', updatedAt: new Date() })
        .where(and(eq(aiLearningReviews.id, id), eq(aiLearningReviews.status, 'pending')))
        .returning({ id: aiLearningReviews.id });
      if (!claimed) throw new BadRequestException('Review is not pending');
      let createdRule;

      if (parsedRule.ruleType === 'followup_rule') {
        const [newRule] = await tx
          .insert(followupRules)
          .values({
            organizationId,
            ruleName: parsedRule.ruleName || 'Auto-Generated Follow-up Rule',
            triggerCondition: parsedRule.followupTrigger || 'time_based',
            triggerValue: {},
            delayHours: parsedRule.followupDelayHours || 24,
            messageTemplate: parsedRule.followupMessageTemplate || '',
            aiAssisted: true,
            isActive: true,
            priority: 50,
          })
          .returning();
        createdRule = newRule;
      } else {
        let mappedCategory = parsedRule.category || 'General';
        if (parsedRule.ruleType === 'negotiation_rule')
          mappedCategory = 'Negotiation';
        if (parsedRule.ruleType === 'escalation_rule')
          mappedCategory = 'Escalation';

        const [newRule] = await tx
          .insert(aiBehaviorRules)
          .values({
            organizationId,
            category: mappedCategory,
            ruleName: parsedRule.ruleName || 'Auto-Generated Rule',
            content: parsedRule.proposedRule || parsedRule.content || '',
            priority: typeof parsedRule.priority === 'number' ? parsedRule.priority : 50,
            isActive: true,
            ...(typeof parsedRule.isCoreRule === 'boolean' ? { isCoreRule: parsedRule.isCoreRule } : {}),
            ...(parsedRule.audience ? { audience: parsedRule.audience as RuleAudience } : {}),
          })
          .returning();
        createdRule = newRule;
      }

      if (parsedRule.ruleType !== 'followup_rule') {
        await AiMistakesService.linkRule(tx, organizationId, id, createdRule?.id ?? null);
      }
      await tx
        .update(aiLearningReviews)
        .set({
          proposedRule: JSON.stringify({
            ...parsedRule,
            ...opts.extra,
            applied: { at: appliedAt, ruleId: createdRule?.id ?? null, switchedOff: [] },
          }),
        })
        .where(eq(aiLearningReviews.id, id));
      return createdRule;
    });
    if (parsedRule.ruleType !== 'followup_rule') await this.watchApproved(organizationId, id, createdRule?.id);
    return createdRule;
  }

  /** Rule watch (self-improving rules, Phase C). Best-effort: never fails an approval. */
  private async watchApproved(organizationId: string, reviewId: string, ruleId?: string | null) {
    if (!ruleId || !this.moduleRef) return;
    try {
      // Lazy: RuleWatchService depends on this service (it files follow-up proposals).
      const { RuleWatchService } = await import('./rule-watch.service.js');
      await this.moduleRef.get(RuleWatchService, { strict: false }).startWatch(organizationId, reviewId, ruleId);
    } catch (err) {
      new Logger(AiRulesService.name).warn(`Rule watch not started for review ${reviewId}: ${String(err)}`);
    }
  }

  async rejectReview(organizationId: string, id: string) {
    const [updated] = await this.db.db
      .update(aiLearningReviews)
      .set({ status: 'rejected', updatedAt: new Date() })
      .where(
        and(
          eq(aiLearningReviews.id, id),
          eq(aiLearningReviews.organizationId, organizationId),
        ),
      )
      .returning();

    if (!updated) throw new NotFoundException('Review not found');
    return updated;
  }

  async updateReview(organizationId: string, id: string, dto: UpdateReviewDto) {
    const review = await this.db.db.query.aiLearningReviews.findFirst({
      where: and(
        eq(aiLearningReviews.id, id),
        eq(aiLearningReviews.organizationId, organizationId),
      ),
    });

    if (!review) throw new NotFoundException('Review not found');
    if (review.status !== 'pending') throw new Error('Review is not pending');

    let parsedRule: any;
    try {
      parsedRule = JSON.parse(review.proposedRule);
      if (dto.proposedRule !== undefined) parsedRule.proposedRule = dto.proposedRule;
      if (dto.ruleName) parsedRule.ruleName = dto.ruleName;
      if (dto.category) parsedRule.category = dto.category;
      if (typeof dto.priority === 'number') parsedRule.priority = dto.priority;
      if (typeof dto.isCoreRule === 'boolean') parsedRule.isCoreRule = dto.isCoreRule;
      if (dto.audience) parsedRule.audience = dto.audience;
    } catch (e) {
      throw new Error('Failed to parse proposed rule JSON');
    }

    const [updated] = await this.db.db
      .update(aiLearningReviews)
      .set({ proposedRule: JSON.stringify(parsedRule), updatedAt: new Date() })
      .where(eq(aiLearningReviews.id, id))
      .returning();

    return updated;
  }

  async deleteReview(organizationId: string, id: string) {
    const [deleted] = await this.db.db
      .delete(aiLearningReviews)
      .where(
        and(
          eq(aiLearningReviews.id, id),
          eq(aiLearningReviews.organizationId, organizationId),
        ),
      )
      .returning();

    if (!deleted) throw new NotFoundException('Review not found');
    return deleted;
  }

  // ─── Phase D: rule budget + conflicts ──────────────────────────────────────

  /** Always-on rule count / limit and what approving this change would do to it. */
  async coreRuleCheckFor(
    organizationId: string,
    input: {
      action: RuleReviewAction;
      isCoreRule?: boolean;
      targetRuleId?: string;
      mergeRuleIds?: string[];
      /** The rule text after approval, for the always-on character total (R7 warning). */
      proposedText?: string | null;
    },
  ): Promise<CoreRuleCheck> {
    const { maxCoreRules } = await this.aiCore.getRuleImprovementSettings(organizationId);
    const [{ count, chars }] = await this.db.db
      .select({
        count: sql<number>`count(*)::int`,
        chars: sql<number>`coalesce(sum(length(trim(${aiBehaviorRules.content}))), 0)::int`,
      })
      .from(aiBehaviorRules)
      .where(
        and(
          eq(aiBehaviorRules.organizationId, organizationId),
          eq(aiBehaviorRules.isActive, true),
          eq(aiBehaviorRules.isCoreRule, true),
        ),
      );
    const offIds = ruleReviewOffIds(input.action, input.targetRuleId, input.mergeRuleIds);
    const ids = [...new Set([input.targetRuleId, ...offIds].filter((x): x is string => !!x))];
    const states = ids.length
      ? await this.db.db
          .select({
            id: aiBehaviorRules.id,
            isCoreRule: aiBehaviorRules.isCoreRule,
            isActive: aiBehaviorRules.isActive,
            content: aiBehaviorRules.content,
          })
          .from(aiBehaviorRules)
          .where(and(eq(aiBehaviorRules.organizationId, organizationId), inArray(aiBehaviorRules.id, ids)))
      : [];
    const shape = {
      action: input.action,
      isCoreRule: input.isCoreRule,
      target: states.find((r) => r.id === input.targetRuleId) ?? null,
      offRules: states.filter((r) => offIds.includes(r.id)),
    };
    const delta = coreRuleDelta(shape);
    return coreRuleCheck(Number(count) || 0, maxCoreRules, delta, {
      total: Number(chars) || 0,
      delta: coreRuleCharsDelta({ ...shape, proposedText: input.proposedText }),
    });
  }

  /**
   * The checks createReview stores on a proposal, without creating one (MCP check_rule_conflicts,
   * POST /ai/rules/check-conflicts): always-on budget, the 5 most similar active rules (embedding
   * cosine, keyword overlap when no embedding), and one cheap LLM call naming conflicts /
   * duplicates among them. Best-effort: a failed embedding falls back to keywords, a failed LLM
   * call keeps `similar` with conflictCheck 'failed'.
   */
  async checkRuleConflicts(
    organizationId: string,
    input: {
      ruleText: string;
      ruleName?: string;
      category?: string;
      action?: RuleReviewAction;
      targetRuleId?: string;
      mergeRuleIds?: string[];
      isCoreRule?: boolean;
      /** Already computed by the caller. */
      coreRules?: CoreRuleCheck;
    },
  ): Promise<RuleProposalChecks> {
    const action = input.action ?? (input.targetRuleId ? 'update' : 'create');
    const coreRules =
      input.coreRules ??
      (await this.coreRuleCheckFor(organizationId, {
        action,
        isCoreRule: input.isCoreRule,
        targetRuleId: input.targetRuleId,
        mergeRuleIds: input.mergeRuleIds,
        proposedText: input.ruleText,
      }));
    const base: RuleProposalChecks = {
      checkedAt: new Date().toISOString(),
      coreRules,
      similar: [],
      similarBy: 'none',
      conflicts: [],
      conflictCheck: 'skipped',
    };
    const text = String(input.ruleText ?? '').trim();
    if (action === 'deactivate' || !text) return base;

    // The rules this proposal changes on purpose are not "similar" to it.
    const exclude = [input.targetRuleId, ...(input.mergeRuleIds ?? [])].filter((x): x is string => !!x);
    const { similar, by, contents } = await this.findSimilarRules(organizationId, {
      text,
      ruleName: input.ruleName,
      category: input.category,
      exclude,
    });
    const checks: RuleProposalChecks = { ...base, similar, similarBy: by };
    if (!similar.length) return checks;

    try {
      const list = similar
        .map((r) => `- id: ${r.id}\n  name: ${r.name}\n  text: ${(contents.get(r.id) ?? '').slice(0, 600)}`)
        .join('\n');
      const res = await this.aiCore.generateStructured<{ conflicts?: unknown }>(
        organizationId,
        'rule_conflict_check',
        `Proposed rule:\n  name: ${input.ruleName || '(none)'}\n  category: ${input.category || '(none)'}\n  text: ${text.slice(0, 1500)}\n\nExisting active rules:\n${list}\n\nDoes the proposed rule conflict with or duplicate any existing rule above?\n- conflict: the two rules give opposite or incompatible instructions for the same situation.\n- duplicate: the existing rule already says the same thing, so the proposal adds nothing new.\nList only real conflicts / duplicates (an empty list is normal). Use the existing rule's id.`,
        {
          type: 'object',
          properties: {
            conflicts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  ruleId: { type: 'string', description: 'id of the existing rule' },
                  kind: { type: 'string', description: 'conflict | duplicate' },
                  reason: { type: 'string', description: 'One short sentence: why.' },
                },
                required: ['ruleId', 'kind', 'reason'],
              },
            },
          },
          required: ['conflicts'],
        },
        'You check behaviour rules of an AI sales agent for conflicts and duplicates. Be strict: similar topic alone is not a conflict. Output only JSON.',
        'low',
      );
      return { ...checks, conflicts: cleanConflicts(res?.conflicts, similar), conflictCheck: 'ok' };
    } catch (err: any) {
      this.logger.warn(`Rule conflict check failed for org ${organizationId}: ${err?.message}`);
      return { ...checks, conflictCheck: 'failed' };
    }
  }

  private async findSimilarRules(
    organizationId: string,
    input: { text: string; ruleName?: string; category?: string; exclude: string[] },
  ): Promise<{ similar: SimilarRule[]; by: RuleProposalChecks['similarBy']; contents: Map<string, string> }> {
    const scope = and(
      eq(aiBehaviorRules.organizationId, organizationId),
      eq(aiBehaviorRules.isActive, true),
      ...(input.exclude.length ? [notInArray(aiBehaviorRules.id, input.exclude)] : []),
    );
    // Same text shape as RuleAutoHealService embeds rules with.
    try {
      const embedding = await this.aiCore.generateEmbedding(
        organizationId,
        `${input.category || 'General'}: ${input.ruleName || ''}\n${input.text}`,
      );
      if (embedding?.length) {
        const vec = `[${embedding.join(',')}]`;
        const distance = sql<number>`${aiBehaviorRules.embedding} <=> ${vec}::vector`;
        const rows = await this.db.db
          .select({ id: aiBehaviorRules.id, name: aiBehaviorRules.ruleName, content: aiBehaviorRules.content, distance })
          .from(aiBehaviorRules)
          .where(and(scope, isNotNull(aiBehaviorRules.embedding)))
          .orderBy(distance)
          .limit(SIMILAR_RULES_LIMIT);
        if (rows.length) {
          return {
            similar: rows.map((r) => ({ id: r.id, name: r.name, score: Math.round((1 - Number(r.distance)) * 1000) / 1000 })),
            by: 'embedding',
            contents: new Map(rows.map((r) => [r.id, r.content])),
          };
        }
      }
    } catch (err: any) {
      this.logger.warn(`Rule similarity embedding failed for org ${organizationId}, using keywords: ${err?.message}`);
    }
    const rules = await this.db.db
      .select({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName, content: aiBehaviorRules.content, tags: aiBehaviorRules.tags })
      .from(aiBehaviorRules)
      .where(scope);
    const words = ruleKeywords(`${input.ruleName ?? ''} ${input.text}`);
    const scored = rules
      .map((r) => ({ id: r.id, name: r.ruleName, score: Math.round(keywordSimilarity(words, r) * 1000) / 1000 }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, SIMILAR_RULES_LIMIT);
    return {
      similar: scored,
      by: scored.length ? 'keywords' : 'none',
      contents: new Map(rules.map((r) => [r.id, r.content])),
    };
  }

  // ─── Phase E: auto-approve + rollback ──────────────────────────────────────

  /** Reviews applied without the owner in the last `hours` (rolled-back ones still count). */
  private async autoApprovedCountSince(organizationId: string, hours: number): Promise<number> {
    const [{ count }] = await this.db.db
      .select({ count: sql<number>`count(*)::int` })
      .from(aiLearningReviews)
      .where(
        and(
          eq(aiLearningReviews.organizationId, organizationId),
          eq(aiLearningReviews.status, 'approved'),
          gte(aiLearningReviews.updatedAt, new Date(Date.now() - hours * 3600_000)),
          like(aiLearningReviews.proposedRule, `%${AUTO_APPROVED_MARK}%`),
        ),
      );
    return Number(count) || 0;
  }

  /**
   * Apply a pending proposal without the owner when org settings (aiSettings.ruleAutoApprove,
   * off by default) and its replay result allow it — see shouldAutoApprove(). Marks the review
   * JSON autoApproved: true. Not approved → the decision is stored on the review (autoApproveDecision).
   *
   * Called on RULE_REPLAY_FINISHED_EVENT (see onReplayFinished) with the run's
   * { failTotal, failFixed, guardTotal, guardRegressed }.
   */
  /** A replay finished: let auto-approve decide (it does nothing while the setting is off). */
  @OnEvent(RULE_REPLAY_FINISHED_EVENT, { async: true })
  async onReplayFinished(evt: {
    organizationId: string;
    reviewId: string;
    result: RuleReplayResult;
  }): Promise<void> {
    try {
      await this.maybeAutoApprove(evt.organizationId, evt.reviewId, evt.result);
    } catch (err: any) {
      this.logger.warn(`Auto-approve check for review ${evt.reviewId} failed: ${err?.message || err}`);
    }
  }

  async maybeAutoApprove(
    organizationId: string,
    reviewId: string,
    replayResult: RuleReplayResult | null,
  ): Promise<AutoApproveDecision> {
    const { ruleAutoApprove } = await this.aiCore.getRuleImprovementSettings(organizationId);
    const review = await this.db.db.query.aiLearningReviews.findFirst({
      where: and(eq(aiLearningReviews.id, reviewId), eq(aiLearningReviews.organizationId, organizationId)),
    });
    if (!review) throw new NotFoundException('Review not found');
    if (review.status !== 'pending') return { approve: false, reason: 'review is not pending' };
    let parsed: any;
    try {
      parsed = JSON.parse(review.proposedRule);
    } catch {
      return { approve: false, reason: 'proposal JSON is unreadable' };
    }
    if (parsed.ruleType && parsed.ruleType !== 'behavior_rule') {
      return { approve: false, reason: 'only behaviour rules can be auto-approved' };
    }
    if (parsed.ownerOnly === true) {
      return { approve: false, reason: 'proposed by an AI: only the owner approves it' };
    }
    // Fresh budget numbers: other rules may have been approved since the proposal was checked.
    const coreRules = await this.coreRuleCheckFor(organizationId, {
      action: (parsed.action as RuleReviewAction) || 'create',
      isCoreRule: parsed.isCoreRule,
      targetRuleId: parsed.targetRuleId,
      mergeRuleIds: parsed.mergeRuleIds,
    });
    const decision = shouldAutoApprove(
      { ...parsed, checks: parsed.checks ? { ...parsed.checks, coreRules } : undefined },
      replayResult,
      ruleAutoApprove,
      await this.autoApprovedCountSince(organizationId, 24),
    );
    if (!decision.approve) {
      if (ruleAutoApprove.enabled) {
        this.logger.log(`Rule review ${reviewId} not auto-approved (org ${organizationId}): ${decision.reason}`);
      }
      await this.db.db
        .update(aiLearningReviews)
        .set({
          proposedRule: JSON.stringify({
            ...parsed,
            autoApproveDecision: { ...decision, at: new Date().toISOString(), replayResult },
          }),
        })
        .where(and(eq(aiLearningReviews.id, reviewId), eq(aiLearningReviews.status, 'pending')));
      return decision;
    }
    try {
      await this.approveReview(organizationId, reviewId, {
        extra: {
          autoApproved: true,
          autoApprovedAt: new Date().toISOString(),
          autoApproveReason: decision.reason,
          replayResult,
        },
      });
    } catch (err: any) {
      this.logger.warn(`Auto-approve of rule review ${reviewId} failed (org ${organizationId}): ${err?.message}`);
      return { approve: false, reason: `approve failed: ${err?.message}` };
    }
    this.logger.log(`Rule review ${reviewId} auto-approved (org ${organizationId}): ${decision.reason}`);
    return decision;
  }

  /** Reviews applied without the owner in the last `days` days, newest first (owner's daily list). */
  async listAutoApprovedReviews(organizationId: string, days = 7) {
    const since = new Date(Date.now() - Math.max(1, Math.min(days, 90)) * 86400_000);
    const rows = await this.db.db
      .select()
      .from(aiLearningReviews)
      .where(
        and(
          eq(aiLearningReviews.organizationId, organizationId),
          eq(aiLearningReviews.status, 'approved'),
          gte(aiLearningReviews.updatedAt, since),
          like(aiLearningReviews.proposedRule, `%${AUTO_APPROVED_MARK}%`),
        ),
      )
      .orderBy(desc(aiLearningReviews.updatedAt))
      .limit(100);
    return rows;
  }

  /**
   * Undo an approved review: a created rule is switched off; an update/merge gets its previous
   * name/text/category/always-on/priority/audience back; rules it switched off come back on.
   * Refuses when the rule was edited after approval (undo would wipe that edit), when it was
   * already undone, or when the review was approved before snapshots were stored.
   */
  async rollbackReview(organizationId: string, id: string, by: 'owner' | 'rule_watch' = 'owner') {
    return this.db.db.transaction(async (tx) => {
      const [review] = await tx
        .select()
        .from(aiLearningReviews)
        .where(and(eq(aiLearningReviews.id, id), eq(aiLearningReviews.organizationId, organizationId)))
        .for('update');
      if (!review) throw new NotFoundException('Review not found');
      if (review.status !== 'approved') throw new BadRequestException('Only an approved review can be undone');
      let parsed: any;
      try {
        parsed = JSON.parse(review.proposedRule);
      } catch {
        throw new BadRequestException('Failed to parse proposed rule JSON');
      }
      if (parsed.rolledBackAt) throw new BadRequestException('This change was already undone');
      const applied = parsed.applied as
        | { ruleId?: string | null; appliedContent?: string | null; switchedOff?: string[] }
        | undefined;
      if (!applied) {
        throw new BadRequestException('This review was approved before undo was available. Change the rule by hand.');
      }
      if (parsed.ruleType === 'followup_rule') {
        throw new BadRequestException('Follow-up rules cannot be undone here. Change the rule by hand.');
      }
      const action = (parsed.action as RuleReviewAction) || 'create';
      let restored: any = null;
      if (action === 'create' && applied.ruleId) {
        [restored] = await tx
          .update(aiBehaviorRules)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(eq(aiBehaviorRules.id, applied.ruleId), eq(aiBehaviorRules.organizationId, organizationId)))
          .returning({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName });
      } else if ((action === 'update' || action === 'merge') && applied.ruleId) {
        const prev = parsed.previousRule as Record<string, any> | undefined;
        if (!prev) throw new BadRequestException('No previous version stored. Change the rule by hand.');
        const [current] = await tx
          .select({ ruleName: aiBehaviorRules.ruleName, content: aiBehaviorRules.content })
          .from(aiBehaviorRules)
          .where(and(eq(aiBehaviorRules.id, applied.ruleId), eq(aiBehaviorRules.organizationId, organizationId)))
          .limit(1);
        if (!current) throw new NotFoundException('The changed AI rule no longer exists');
        if (targetChangedSinceProposal(applied.appliedContent, current.content)) {
          throw new BadRequestException(
            `"${current.ruleName}" was edited after this change was approved. Undo would wipe that edit — change it by hand.`,
          );
        }
        const patch = {
          ruleName: prev.ruleName,
          content: prev.content,
          category: prev.category,
          isCoreRule: !!prev.isCoreRule,
          priority: typeof prev.priority === 'number' ? prev.priority : 50,
          audience: (prev.audience || 'all') as RuleAudience,
          isActive: prev.isActive !== false,
        };
        const retag = ruleNeedsRetag(current, patch);
        [restored] = await tx
          .update(aiBehaviorRules)
          .set({
            ...patch,
            ...(retag ? { tags: null, embedding: null } : {}),
            version: sql`${aiBehaviorRules.version} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(aiBehaviorRules.id, applied.ruleId), eq(aiBehaviorRules.organizationId, organizationId)))
          .returning({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName });
      }
      const switchedOn = applied.switchedOff?.length
        ? await tx
            .update(aiBehaviorRules)
            .set({ isActive: true, updatedAt: new Date() })
            .where(and(eq(aiBehaviorRules.organizationId, organizationId), inArray(aiBehaviorRules.id, applied.switchedOff)))
            .returning({ id: aiBehaviorRules.id, ruleName: aiBehaviorRules.ruleName })
        : [];
      const rolledBackAt = new Date().toISOString();
      await tx
        .update(aiLearningReviews)
        .set({ proposedRule: JSON.stringify({ ...parsed, rolledBackAt, rolledBackBy: by }), updatedAt: new Date() })
        .where(eq(aiLearningReviews.id, id));
      this.logger.log(`Rule review ${id} rolled back by ${by} (org ${organizationId})`);
      // A watch on a change that was undone would judge the old rule and file follow-ups for it.
      await tx
        .update(aiRuleWatches)
        .set({ verdict: 'closed', verdictReason: 'Change was undone', updatedAt: new Date() })
        .where(
          and(
            eq(aiRuleWatches.organizationId, organizationId),
            eq(aiRuleWatches.reviewId, id),
            notInArray(aiRuleWatches.verdict, ['closed']),
          ),
        );
      return { reviewId: id, action, rolledBackAt, restoredRule: restored ?? null, switchedBackOn: switchedOn };
    });
  }

  async refineRule(organizationId: string, dto: RefineRuleDto) {
    const schema = {
      type: 'object',
      properties: {
        refinedRule: { type: 'string', description: 'The improved rule text.' },
        ruleName: {
          type: 'string',
          description: 'A concise name for this rule.',
        },
        category: {
          type: 'string',
          description:
            'Tone | Pricing | Objection | Qualification | Guardrail | General',
        },
        explanation: {
          type: 'string',
          description: 'One sentence explaining what changed and why.',
        },
      },
      required: ['refinedRule', 'ruleName', 'category', 'explanation'],
    };

    return this.aiCore.generateStructured(
      organizationId,
      'rule_refinement',
      `Original Rule: "${dto.ruleText || ''}"\n\nRefinement Request: "${dto.refinementInstruction}"\n\nRefine the rule according to the instruction. Keep it concise, specific, and instructional.`,
      schema,
      'You are an expert AI behavior rule writer for a sales agent. Output clean, deterministic behavior instructions.',
      'high',
    );
  }
}
