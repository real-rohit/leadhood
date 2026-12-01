import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { and, desc, eq, gte } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { escalationArbiterLogs } from '../../../../core/database/schema/ai.js';
import { AiCoreService } from '../ai-core.service.js';
import { DeterministicPreFlagsService } from './deterministic-pre-flags.service.js';
import { StateCorrectionService } from './state-correction.service.js';
import type {
  ArbiterDecision,
  ArbiterEvaluationResult,
  ArbiterInputPacket,
  SoftEscalationTrigger,
} from '../../constants/arbiter-decision.types.js';
import { isPriceAskOnlyEscalation } from '../../utils/ai-price-ask.util.js';
import { isHumanAgentMessage } from '../../../inbox/utils/human-agent-message.util.js';

const ARBITER_DEDUP_MS = 5 * 60 * 1000;
const BLOCK_CONFIDENCE_HIGH = 0.85;
const BLOCK_CONFIDENCE_LOW = 0.6;

const HARD_BYPASS_INTENTS = new Set([
  'ANGRY_CUSTOMER',
  'HUMAN_REQUEST',
  'BOT_AUTOREPLY',
]);

export interface EvaluateSoftEscalationParams {
  organizationId: string;
  conversationId: string;
  leadId: string;
  triggerType: SoftEscalationTrigger;
  proposedPauseReason: string;
  proposedEscalationReason?: string;
  triggerConfidence?: number;
  messageIntent?: string;
  leadState: ArbiterInputPacket['leadState'];
  chatMessages: Array<{
    senderType: string;
    content: string;
    isInternal?: boolean;
    metadata?: Record<string, unknown> | null;
  }>;
  assignedAgent?: ArbiterInputPacket['assignedAgent'];
  lastOutboundIsHolding?: boolean;
  isPlayground?: boolean;
}

@Injectable()
export class EscalationArbiterService {
  private readonly logger = new Logger(EscalationArbiterService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly preFlagsService: DeterministicPreFlagsService,
    private readonly stateCorrection: StateCorrectionService,
  ) {}

  isHardEscalationBypass(intent?: string): boolean {
    if (!intent) return false;
    return HARD_BYPASS_INTENTS.has(intent.toUpperCase());
  }

  async evaluateSoftEscalation(
    params: EvaluateSoftEscalationParams,
  ): Promise<ArbiterEvaluationResult> {
    if (params.isPlayground) {
      return { outcome: 'bypass' };
    }

    if (this.isHardEscalationBypass(params.messageIntent)) {
      await this.logDecision(params, {
        outcome: 'bypass',
        reasoning: `Hard bypass for intent ${params.messageIntent}`,
      });
      return { outcome: 'bypass' };
    }

    // Deterministic: price/rate/quote asks are never mid-chat escalations.
    if (
      isPriceAskOnlyEscalation({
        intent: params.messageIntent,
        reason:
          params.proposedEscalationReason || params.proposedPauseReason || '',
      })
    ) {
      await this.logDecision(params, {
        outcome: 'block_escalation',
        reasoning:
          'Deterministic block: price/rate/quote ask is not a mid-chat escalation',
      });
      return {
        outcome: 'block_escalation',
        decision: {
          decision: 'block_escalation',
          confidence: 1,
          rootCause: 'false_positive_llm',
          evidence: [
            params.proposedEscalationReason ||
              params.proposedPauseReason ||
              'price ask',
          ],
          reasoning:
            'Customer asked for pricing — sales AI should answer from catalog',
          fixes: {
            extractedData: {},
            adminHint:
              'Blocked price-ask escalation. Reply with catalog basePrice via search_products.',
          },
        },
      };
    }

    const customerMessages = params.chatMessages
      .filter((m) => m.senderType === 'customer' && !m.isInternal)
      .map((m) => m.content);

    const preFlags = this.preFlagsService.computePreFlags({
      leadState: params.leadState,
      customerMessages,
      lastOutboundIsHolding: params.lastOutboundIsHolding,
    });

    const chatSlice = this.buildChatSlice(params.chatMessages);

    const inputPacket: ArbiterInputPacket = {
      triggerType: params.triggerType,
      proposedPauseReason: params.proposedPauseReason,
      proposedEscalationReason: params.proposedEscalationReason,
      triggerConfidence: this.normalizeTriggerConfidence(
        params.triggerConfidence,
      ),
      leadState: params.leadState,
      chatSlice,
      preFlags,
      assignedAgent: params.assignedAgent,
    };

    const stateHash = this.hashState(params);

    const cached = await this.findRecentDecision(params.leadId, stateHash);
    if (cached) {
      this.logger.log(
        `[Arbiter] Dedup hit for lead ${params.leadId} — reusing ${cached.outcome}`,
      );
      return this.rehydrateCachedResult(cached);
    }

    let decision: ArbiterDecision;
    try {
      decision = await this.callArbiterModel(
        params.organizationId,
        inputPacket,
      );
    } catch (err: any) {
      this.logger.error(`[Arbiter] Model call failed: ${err.message}`);
      await this.logDecision(params, {
        outcome: 'fail_open',
        inputPacket,
        stateHash,
        reasoning: `Model error: ${err.message}`,
      });
      return { outcome: 'fail_open' };
    }

    if (decision.decision === 'allow_escalation') {
      await this.logDecision(params, {
        outcome: 'allow_escalation',
        decision,
        inputPacket,
        stateHash,
        reasoning: decision.reasoning,
      });
      return {
        outcome: 'allow_escalation',
        decision,
        handoffMessage: decision.handoff?.customerMessage || null,
        skipCustomerMessage: decision.handoff?.skipCustomerMessage ?? false,
      };
    }

    if (decision.confidence < BLOCK_CONFIDENCE_LOW) {
      await this.logDecision(params, {
        outcome: 'fail_open',
        decision,
        inputPacket,
        stateHash,
        reasoning: `Low confidence block (${decision.confidence}) — fail open`,
      });
      return { outcome: 'fail_open', decision };
    }

    if (!decision.fixes) {
      await this.logDecision(params, {
        outcome: 'fail_open',
        decision,
        inputPacket,
        stateHash,
        reasoning: 'Block decision missing fixes — fail open',
      });
      return { outcome: 'fail_open', decision };
    }

    try {
      await this.stateCorrection.applyFixes(params.leadId, decision.fixes);
    } catch (err: any) {
      this.logger.error(
        `[Arbiter] Failed to apply fixes for lead ${params.leadId}: ${err.message}`,
      );
      await this.logDecision(params, {
        outcome: 'fail_open',
        decision,
        inputPacket,
        stateHash,
        reasoning: `Fix application failed: ${err.message}`,
      });
      return { outcome: 'fail_open', decision };
    }

    const needsAgentReview =
      decision.confidence >= BLOCK_CONFIDENCE_LOW &&
      decision.confidence < BLOCK_CONFIDENCE_HIGH;

    await this.logDecision(params, {
      outcome: 'block_escalation',
      decision,
      inputPacket,
      stateHash,
      reasoning: decision.reasoning,
      fixesApplied: decision.fixes,
    });

    return {
      outcome: 'block_escalation',
      decision,
      fixesApplied: true,
      needsAgentReview,
    };
  }

  private normalizeTriggerConfidence(value?: number): number | undefined {
    if (value == null || Number.isNaN(value)) return undefined;
    if (value > 1) return Math.max(0, Math.min(1, value / 100));
    return Math.max(0, Math.min(1, value));
  }

  private buildChatSlice(
    messages: Array<{
      senderType: string;
      content: string;
      isInternal?: boolean;
      metadata?: Record<string, unknown> | null;
    }>,
  ): string {
    return [...messages]
      .filter((m) => !m.isInternal)
      .slice(0, 10)
      .reverse()
      .map((m) => {
        // 'user' rows are both human agents and the AI: metadata.sentBy / holding / follow-up flags
        // tell them apart (before this, every outbound line was labelled "AI" and the auditor could
        // not see that a human had already taken the chat).
        // "Team member" / "Sales AI" — the system prompt calls the bot under audit "the sales agent",
        // so a human line must not read as "Agent".
        const role =
          m.senderType === 'customer'
            ? 'Customer'
            : m.senderType === 'user'
              ? isHumanAgentMessage(m)
                ? 'Team member'
                : 'Sales AI'
              : m.senderType;
        return `${role}: ${m.content}`;
      })
      .join('\n');
  }

  private hashState(params: EvaluateSoftEscalationParams): string {
    const payload = JSON.stringify({
      trigger: params.triggerType,
      pauseReason: params.proposedPauseReason,
      extractedData: params.leadState.extractedData,
    });
    return createHash('sha256').update(payload).digest('hex').slice(0, 32);
  }

  private async findRecentDecision(leadId: string, stateHash: string) {
    const since = new Date(Date.now() - ARBITER_DEDUP_MS);
    const [row] = await this.db.db
      .select()
      .from(escalationArbiterLogs)
      .where(
        and(
          eq(escalationArbiterLogs.leadId, leadId),
          eq(escalationArbiterLogs.stateHash, stateHash),
          gte(escalationArbiterLogs.createdAt, since),
        ),
      )
      .orderBy(desc(escalationArbiterLogs.createdAt))
      .limit(1);
    return row || null;
  }

  private rehydrateCachedResult(
    row: typeof escalationArbiterLogs.$inferSelect,
  ): ArbiterEvaluationResult {
    const outcome = row.outcome as ArbiterEvaluationResult['outcome'];
    const handoff = row.handoff;
    return {
      outcome: outcome === 'dedup_skip' ? 'fail_open' : outcome,
      handoffMessage:
        typeof handoff?.customerMessage === 'string'
          ? handoff.customerMessage
          : null,
      skipCustomerMessage: Boolean(handoff?.skipCustomerMessage),
      fixesApplied: outcome === 'block_escalation',
    };
  }

  private async callArbiterModel(
    organizationId: string,
    packet: ArbiterInputPacket,
  ): Promise<ArbiterDecision> {
    const schema = {
      type: 'object',
      properties: {
        decision: {
          type: 'string',
          enum: ['block_escalation', 'allow_escalation'],
        },
        confidence: { type: 'number' },
        rootCause: {
          type: 'string',
          enum: [
            'extraction_error',
            'false_positive_llm',
            'legitimate_human_need',
            'legitimate_complex_case',
            'unknown',
          ],
        },
        evidence: { type: 'array', items: { type: 'string' } },
        fixes: {
          type: 'object',
          properties: {
            extractedData: { type: 'object' },
            adminHint: { type: 'string' },
          },
        },
        handoff: {
          type: 'object',
          properties: {
            skipCustomerMessage: { type: 'boolean' },
            customerMessage: { type: 'string' },
            notifyAgent: { type: 'boolean' },
          },
        },
        reasoning: { type: 'string' },
      },
      required: [
        'decision',
        'confidence',
        'rootCause',
        'evidence',
        'reasoning',
      ],
    };

    const systemPrompt = `You are an Escalation QA Auditor. You do NOT talk to customers as a sales agent.
You do NOT sell. You do NOT use business FAQs or marketing content.

A sales AI is about to pause and escalate this conversation to a human.
Determine if this escalation is CORRECT or a SYSTEM MISTAKE.

AUDIT CHECKLIST:
1. Compare customer messages vs extracted lead data — find field mismatches
2. Check if customer EXPLICITLY requested a human (if yes → allow immediately)
3. Check if escalation is a false positive (price/qty/region questions are NOT escalations — BLOCK them)
3b. If the proposed reason is only that the customer asked for rate/price/quote/cost → decision MUST be block_escalation
4. Cite exact customer message quotes as evidence for every claim

If fixable without human:
  → decision: block_escalation
  → provide fixes (extractedData corrections)
  → provide adminHint for sales agent

If legitimate escalation:
  → decision: allow_escalation
  → write contextual handoff message with assigned agent name and WhatsApp if available
  → set skipCustomerMessage true if pre-flag DUPLICATE_HOLDING_MSG is present

In the chat slice, "Team member:" lines are humans from our team who already replied; "Sales AI:" lines are the bot under audit. A team member already in the chat is a strong sign the escalation is legitimate.

Assume the sales agent (the Sales AI) is WRONG until proven right.`;

    const prompt = `ESCALATION AUDIT PACKET

Trigger: ${packet.triggerType}
Proposed pause reason: ${packet.proposedPauseReason}
${packet.proposedEscalationReason ? `Proposed escalation reason: ${packet.proposedEscalationReason}` : ''}
${packet.triggerConfidence != null ? `Trigger confidence: ${packet.triggerConfidence}` : ''}

LEAD STATE:
${JSON.stringify(packet.leadState, null, 2)}

DETERMINISTIC PRE-FLAGS:
${JSON.stringify(packet.preFlags, null, 2)}

CHAT SLICE:
${packet.chatSlice}

ASSIGNED AGENT:
${packet.assignedAgent ? JSON.stringify(packet.assignedAgent) : '(none)'}`;

    const result = await this.aiCore.generateStructured<ArbiterDecision>(
      organizationId,
      'escalation_arbiter',
      prompt,
      schema,
      systemPrompt,
      'high',
    );

    if (!result.evidence?.length) {
      result.evidence = ['No evidence provided by model'];
    }

    result.confidence = Math.max(
      0,
      Math.min(1, Number(result.confidence) || 0),
    );

    return result;
  }

  private async logDecision(
    params: EvaluateSoftEscalationParams,
    log: {
      outcome: string;
      decision?: ArbiterDecision;
      inputPacket?: ArbiterInputPacket;
      stateHash?: string;
      reasoning?: string;
      fixesApplied?: ArbiterDecision['fixes'];
    },
  ): Promise<void> {
    try {
      await this.db.db.insert(escalationArbiterLogs).values({
        organizationId: params.organizationId,
        conversationId: params.conversationId,
        leadId: params.leadId,
        triggerType: params.triggerType,
        proposedPauseReason: params.proposedPauseReason,
        outcome: log.outcome,
        decision: log.decision?.decision || null,
        confidence: log.decision?.confidence ?? null,
        rootCause: log.decision?.rootCause || null,
        evidence: log.decision?.evidence || [],
        fixesApplied: (log.fixesApplied as Record<string, unknown>) || null,
        handoff: log.decision?.handoff
          ? (JSON.parse(JSON.stringify(log.decision.handoff)) as Record<
              string,
              unknown
            >)
          : null,
        preFlags: log.inputPacket?.preFlags || [],
        reasoning: log.reasoning || log.decision?.reasoning || null,
        stateHash: log.stateHash || null,
        inputPacket: log.inputPacket
          ? (JSON.parse(JSON.stringify(log.inputPacket)) as Record<
              string,
              unknown
            >)
          : null,
      });
    } catch (err: any) {
      this.logger.error(`[Arbiter] Failed to log decision: ${err.message}`);
    }
  }
}
