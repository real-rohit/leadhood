import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiBehaviorRules } from '../../../core/database/schema/ai_training.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { ContextBuilderService } from '../../ai/services/context-builder.service.js';
import { isAlwaysOnRule } from '../../ai/utils/always-on-rule.util.js';
import { normalizeAiReplyText } from '../../ai/utils/normalize-ai-reply.util.js';
import {
  buildReplayPrompt,
  replayChatMessages,
  type ReplayRule,
} from '../../ai/utils/rule-replay.util.js';
import { costUsd } from '../core/grader.js';
import type {
  EvalReplyPath,
  GoldenScenario,
  ReplyAttempt,
  ReplyPathContext,
} from '../core/eval.types.js';

/** Logged under this operation so eval drafts never mix with live replies in ai_usage_logs. */
export const OP_EVAL_DRAFT = 'ai_eval_draft';

/**
 * Today's prompt, drafted again now for the scenario: the org's identity + business profile, its
 * always-on behavior rules, the known facts, the chat. The same light draft the rule replay uses
 * (one text call, no tools, no classifier, no judge): it tests the writer step of today's
 * pipeline on the org's own settings, not the full live turn. Never sends, never writes a
 * message or a lead; the only row it writes is ai_usage_logs.
 */
@Injectable()
export class ReplayDraftReplyPath implements EvalReplyPath {
  readonly id = 'replay_draft';
  readonly label = "Today's prompt, drafted again (writer step only)";
  readonly deterministic = false;

  private cache = new Map<
    string,
    {
      at: number;
      rules: ReplayRule[];
      ctx: Awaited<ReturnType<ContextBuilderService['buildContext']>>;
    }
  >();

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly contextBuilder: ContextBuilderService,
  ) {}

  /** ~40k prompt tokens on Haiku 5.5 today (most of it cached rules), ~200 out. */
  estimateReplyCostUsd(_s: GoldenScenario): number {
    return costUsd('claude-haiku-5-5', {
      promptTokens: 40_000,
      cachedTokens: 25_000,
      completionTokens: 300,
    });
  }

  private async orgPieces(orgId: string) {
    const hit = this.cache.get(orgId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit;
    const rows = await this.db.db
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
      .where(
        and(
          eq(aiBehaviorRules.organizationId, orgId),
          eq(aiBehaviorRules.isActive, true),
        ),
      );
    const ctx = await this.contextBuilder.buildContext(orgId);
    const entry = { at: Date.now(), rules: rows as ReplayRule[], ctx };
    this.cache.set(orgId, entry);
    return entry;
  }

  async generate({
    organizationId,
    scenario,
  }: ReplyPathContext): Promise<ReplyAttempt> {
    const { rules, ctx } = await this.orgPieces(organizationId);
    const known = scenario.facts.length
      ? `[WHAT WE ALREADY KNOW]\n${scenario.facts.map((f) => `- ${f}`).join('\n')}`
      : '';
    const system = buildReplayPrompt({
      agentName: ctx.agentIdentity?.name,
      persona: ctx.agentIdentity?.persona,
      toneOfVoice: ctx.agentIdentity?.toneOfVoice,
      advancedPrompt: ctx.agentIdentity?.advancedPrompt,
      companyName: ctx.businessProfile.companyName,
      industry: ctx.businessProfile.industry,
      description: ctx.businessProfile.description,
      customerName: null,
      knownContextBlock: known,
      alwaysOnRules: rules.filter((r) => isAlwaysOnRule(r)),
      turnRules: [],
    });
    const history = [
      ...scenario.history.map((h) => ({
        senderType:
          h.role === 'customer'
            ? 'customer'
            : h.role === 'system'
              ? 'system'
              : 'user',
        content: h.text,
        transcript: null,
      })),
      ...scenario.customerTurn.map((t) => ({
        senderType: 'customer',
        content: t,
        transcript: null,
      })),
    ];
    const messages: {
      role: 'user' | 'assistant' | 'system';
      content: string;
    }[] = replayChatMessages(history);
    if (scenario.mode === 'followup') {
      messages.push({
        role: 'user',
        content:
          '[CRM note, not from the customer] The customer has not replied. Write the follow-up message to send now.',
      });
    }
    const started = Date.now();
    const res = await this.aiCore.generateText(
      organizationId,
      OP_EVAL_DRAFT,
      messages,
      system,
      false,
      'high',
      undefined,
      true,
    );
    const reply = normalizeAiReplyText(res.text).message.trim();
    return {
      reply,
      latencyMs: Date.now() - started,
      // Estimate at the reply model's price; the run's real total is read back from ai_usage_logs.
      costUsd: costUsd('claude-haiku-5-5', res.usage),
      trace: { rules: rules.filter((r) => isAlwaysOnRule(r)).length },
    };
  }
}
