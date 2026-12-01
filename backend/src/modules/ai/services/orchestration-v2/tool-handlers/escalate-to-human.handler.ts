/**
 * AI orchestration redesign, Phase 4 — Act-loop extraction (see
 * ai-orchestration-redesign/05-act-loop-extraction-plan.md). Mechanical extraction of the
 * `escalate_to_human` tool's dispatch branch from `ai-agent.service.ts` — the most complex of the
 * extractions done so far in this pass.
 *
 * Unlike the three prior extractions, this tool's logic calls two large, heavily-reused PRIVATE
 * methods on AiAgentService itself — `gateSoftEscalationWithArbiter` (5 call sites in that file) and
 * `sendEscalationHoldingMessage` (4 call sites) — which wrap the escalation-arbiter subsystem
 * (findings doc §7 flagged this subsystem as under-investigated; NOT re-investigated here, only
 * treated as an opaque dependency, same as e.g. `artifactGenerationService` was in the
 * generate_artifact extraction). Those two methods are NOT extracted or modified — they stay exactly
 * where they are, and this handler receives them as injected functions, so their own internal
 * behavior (and its five/four other call sites) is completely unaffected by this change.
 *
 * Also unlike the prior three tools, the original code `break`s out of the tool-processing loop
 * entirely on a successful escalation (no further tool calls in that turn are processed). Since a
 * `break` can't be expressed inside an extracted function, this handler signals it via
 * `result.shouldBreakLoop === true` and the caller (ai-agent.service.ts) does the actual `break`.
 */
import type { Logger } from '@nestjs/common';
import type { InboxService } from '../../../../inbox/inbox.service.js';
import type { SoftEscalationTrigger } from '../../../constants/arbiter-decision.types.js';
import { isLanguageDetectionEscalationReason } from '../../../utils/resolve-reply-language.util.js';
import { isProductUnavailableEscalationReason } from '../../../utils/normalize-ai-reply.util.js';
import { isPriceAskOnlyEscalation } from '../../../utils/ai-price-ask.util.js';
import { applyHardHumanOwned } from '../../../utils/closing-runtime.util.js';
import { HANDOFF_UNCONFIRMED_TOOL_RESULT, escalationCategoryForReason, pauseBeforeHandoff } from '../pause-before-handoff.util.js';

export type ArbiterGateResult =
  | { action: 'continue'; needsAgentReview?: boolean }
  | { action: 'escalate'; handoffMessage?: string | null; skipCustomerMessage?: boolean }
  | { action: 'bypass' };

export interface EscalateToHumanDeps {
  gateSoftEscalationWithArbiter: (params: {
    organizationId: string;
    conversationId: string;
    leadId: string;
    leadState: any;
    triggerType: SoftEscalationTrigger;
    proposedPauseReason: string;
    proposedEscalationReason?: string;
    messageAnalysis?: any;
    recentMessages?: Array<{ senderType: string; content: string; isInternal?: boolean }>;
    isPlayground?: boolean;
  }) => Promise<ArbiterGateResult>;
  sendEscalationHoldingMessage: (params: {
    organizationId: string;
    conversationId: string;
    providerInstanceId?: string;
    escalationReason: string;
    lead?: { name?: string | null; id?: string };
    leadState?: Record<string, any>;
    decisionTrace?: Record<string, unknown>;
  }) => Promise<string | null>;
  inboxService: Pick<InboxService, 'pauseAi'>;
  logger: Pick<Logger, 'warn' | 'log' | 'error'>;
  /** R6: pauseAi failed twice — the caller logs the guard:handoff-failed mistake. */
  onHandoffFailed?: (params: { conversationId: string; reason: string; error: unknown }) => Promise<void> | void;
}

export interface EscalateToHumanContext {
  organizationId: string;
  conversationId: string;
  providerInstanceId?: string;
  leadId: string;
  leadName: string | null | undefined;
  messageAnalysisIntent: string | undefined;
  messageAnalysis?: any;
  recentMessages?: Array<{ senderType: string; content: string; isInternal?: boolean }>;
  isPlayground?: boolean;
  suppressOutboundToCustomer: boolean;
  eventContent: string;
  /** Pre-computed by the caller: `toolsCalled.includes('search_products') ||
   * toolsCalled.includes('search_products_photo_prematch') || searchProductsMatchMode != null`. */
  searchedThisTurn: boolean;
  /** Every tool name called so far this turn — §10x: carried into the holding message's
   * decisionTrace so `GET /playground/trace/:messageId` shows what actually happened, instead of
   * needing raw Gemini logs to reconstruct it (the exact gap hit during §10u's investigation). */
  toolsCalled: string[];
}

export type EscalateToHumanResult =
  | { outcome: 'blocked'; toolResultContent: { success: false; message: string } }
  | { outcome: 'continued_by_arbiter'; toolResultContent: { success: true; message: string } }
  /**
   * R6: the pause failed twice, so the chat is NOT handed over. The model is told so and must not
   * promise a callback; the caller marks leadState so the next turn retries the pause and checks the
   * draft for a callback promise.
   */
  | { outcome: 'escalation_failed'; toolResultContent: { success: false; message: string }; reason: string }
  | {
      outcome: 'escalated';
      toolResultContent: { success: true; message: string };
      holdingText: string | null;
      shouldBreakLoop: true;
    }
  | { outcome: 'error'; toolResultContent: { error: string } };

export async function executeEscalateToHuman(
  deps: EscalateToHumanDeps,
  ctx: EscalateToHumanContext,
  toolArgumentsJson: string,
  leadState: any,
): Promise<EscalateToHumanResult> {
  try {
    const args = JSON.parse(toolArgumentsJson);
    const escalationReason = `AI Escalated: ${args.reason}`;

    if (isLanguageDetectionEscalationReason(args.reason || '')) {
      deps.logger.warn(
        `[Language] Blocked escalate_to_human for language-detection reason on ${ctx.conversationId}: ${args.reason}`,
      );
      return {
        outcome: 'blocked',
        toolResultContent: {
          success: false,
          message:
            'Escalation blocked: unknown/other language is not a valid handoff reason. Continue in English or the last known customer language.',
        },
      };
    }

    if (
      isPriceAskOnlyEscalation({
        intent: ctx.messageAnalysisIntent,
        reason: args.reason || escalationReason,
        message: ctx.eventContent,
      })
    ) {
      deps.logger.log(
        `[AiAgentService] Blocked escalate_to_human price-ask for ${ctx.conversationId}: ${args.reason}`,
      );
      return {
        outcome: 'blocked',
        toolResultContent: {
          success: false,
          message:
            'Do not escalate for rate/price/quote asks. Call search_products and reply with real basePrice from catalog results.',
        },
      };
    }

    if (
      isProductUnavailableEscalationReason(args.reason || '') &&
      !ctx.searchedThisTurn
    ) {
      deps.logger.log(
        `[AiAgentService] Blocked escalate_to_human product-unavailable without search for ${ctx.conversationId}: ${args.reason}`,
      );
      return {
        outcome: 'blocked',
        toolResultContent: {
          success: false,
          message:
            "Do not escalate claiming a product is unavailable. Call search_products with the customer's product name first. Only say unavailable after empty search results.",
        },
      };
    }

    const toolGate = await deps.gateSoftEscalationWithArbiter({
      organizationId: ctx.organizationId,
      conversationId: ctx.conversationId,
      leadId: ctx.leadId,
      leadState,
      triggerType: 'tool_escalate',
      proposedPauseReason: escalationReason,
      proposedEscalationReason: args.reason,
      messageAnalysis: ctx.messageAnalysis,
      recentMessages: ctx.recentMessages,
      isPlayground: ctx.isPlayground,
    });

    if (toolGate.action === 'continue') {
      return {
        outcome: 'continued_by_arbiter',
        toolResultContent: {
          success: true,
          message: 'Escalation blocked by QA auditor — state corrected, continue assisting the customer.',
        },
      };
    }

    const shouldSkipHolding =
      toolGate.action === 'escalate' && toolGate.skipCustomerMessage;

    // R6 pause-before-promise: pause (and hard human-own) first; the holding message's "team will
    // reach out" is only sent once the bot has really stopped. A pause that fails twice sends nothing.
    if (leadState?.runtimeContext) {
      applyHardHumanOwned(leadState.runtimeContext);
    }
    const paused = await pauseBeforeHandoff((...a) => deps.inboxService.pauseAi(...a), {
      organizationId: ctx.organizationId,
      conversationId: ctx.conversationId,
      reason: escalationReason,
      options: { leadState, escalationCategory: escalationCategoryForReason(args.reason) } as any,
      logger: deps.logger,
      onFailed: (error) =>
        deps.onHandoffFailed?.({ conversationId: ctx.conversationId, reason: escalationReason, error }),
    });

    if (!paused) {
      return {
        outcome: 'escalation_failed',
        toolResultContent: HANDOFF_UNCONFIRMED_TOOL_RESULT,
        reason: escalationReason,
      };
    }

    let holdingText: string | null = null;
    if (!ctx.suppressOutboundToCustomer && !shouldSkipHolding) {
      holdingText = await deps.sendEscalationHoldingMessage({
        organizationId: ctx.organizationId,
        conversationId: ctx.conversationId,
        providerInstanceId: ctx.providerInstanceId,
        escalationReason,
        lead: { name: ctx.leadName, id: ctx.leadId },
        leadState,
        decisionTrace: {
          intent: ctx.messageAnalysisIntent,
          intentConfidence: ctx.messageAnalysis?.intentConfidence,
          toolsCalled: ctx.toolsCalled,
          escalateToolReason: args.reason,
          searchedThisTurn: ctx.searchedThisTurn,
        },
      });
    }

    return {
      outcome: 'escalated',
      toolResultContent: { success: true, message: 'Conversation escalated successfully.' },
      holdingText,
      shouldBreakLoop: true,
    };
  } catch (e: any) {
    deps.logger.error(`Failed to execute escalate_to_human tool: ${e.message}`);
    return { outcome: 'error', toolResultContent: { error: `Failed to escalate: ${e.message}` } };
  }
}
