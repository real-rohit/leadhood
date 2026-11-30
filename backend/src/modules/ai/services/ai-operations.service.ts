import { Injectable, Logger } from '@nestjs/common';
import {
  MAX_CUSTOM_INTENTS,
  buildMessageAnalysisSchema,
  customIntentsForAnalysis,
  type CustomIntentForAnalysis,
} from '../utils/message-analysis-schema.util.js';
import type { TagDescription } from '../utils/rule-tag-descriptions.util.js';

/** Extra context for analyzeMessageContext (the live turn passes it; replay / test callers may not). */
export interface MessageAnalysisOptions {
  customIntents?: CustomIntentForAnalysis[] | null;
  leadSummary?: string | null;
  tagDescriptions?: TagDescription[] | null;
}
import { DatabaseService } from '../../../core/database/database.service.js';
import { negotiationRules } from '../../../core/database/schema/business_rules.js';
import {
  testimonials,
  caseStudies,
  competitorBattlecards,
} from '../../../core/database/schema/knowledge_sources.js';
import { eq } from 'drizzle-orm';
import { AiCoreService } from './ai-core.service.js';
import {
  ObjectionDetectionOutput,
  SalesPlaybook,
} from './objection-intelligence.engine.js';
import {
  buildEscalationTriggers,
  groundEscalationDecision,
  NO_ESCALATION_TRIGGER,
} from '../utils/escalation-trigger-grounding.util.js';

@Injectable()
export class AiOperationsService {
  private readonly logger = new Logger(AiOperationsService.name);

  constructor(
    private readonly aiCore: AiCoreService,
    private readonly db: DatabaseService,
  ) {}

  async generateObjectionResponse(
    organizationId: string,
    state: any,
    objection: ObjectionDetectionOutput,
    playbook: SalesPlaybook,
    recentMessages: { role: string; content: string }[],
  ): Promise<{ response: string; action: 'NONE' | 'REQUEST_APPROVAL' }> {
    // Fetch Negotiation Rules
    const rules = await this.db.db
      .select()
      .from(negotiationRules)
      .where(eq(negotiationRules.organizationId, organizationId))
      .limit(1);

    const rule = rules[0] || {
      autoApprovalDiscountPercent: '0',
      maxDiscountPercent: '0',
    };

    let approvedKnowledge =
      'NONE AVAILABLE. Focus purely on product ROI and empathy. Do not reference competitors by name.';

    if (
      objection.objectionType === 'TRUST' ||
      objection.objectionType === 'AUTHORITY'
    ) {
      const dbTestimonials = await this.db.db
        .select()
        .from(testimonials)
        .where(eq(testimonials.organizationId, organizationId))
        .limit(3);
      const dbCaseStudies = await this.db.db
        .select()
        .from(caseStudies)
        .where(eq(caseStudies.organizationId, organizationId))
        .limit(2);
      if (dbTestimonials.length > 0 || dbCaseStudies.length > 0) {
        approvedKnowledge = `Testimonials:\n${JSON.stringify(dbTestimonials, null, 2)}\n\nCase Studies:\n${JSON.stringify(dbCaseStudies, null, 2)}`;
      }
    } else if (objection.objectionType === 'COMPETITOR') {
      const dbBattlecards = await this.db.db
        .select()
        .from(competitorBattlecards)
        .where(eq(competitorBattlecards.organizationId, organizationId))
        .limit(3);
      if (dbBattlecards.length > 0) {
        approvedKnowledge = `Competitor Battlecards:\n${JSON.stringify(dbBattlecards, null, 2)}`;
      }
    }

    const schema = {
      type: 'object',
      properties: {
        response: {
          type: 'string',
          description:
            'The exact conversational response to send to the customer.',
        },
        action: { type: 'string', enum: ['NONE', 'REQUEST_APPROVAL'] },
      },
      required: ['response', 'action'],
    };

    const prompt = `[SYSTEM PERSONA]
You are a senior AI Sales Engineer for ${state.businessProfile?.companyName || 'our company'} (${state.businessProfile?.industry || 'retail'}) operating in STRICT DETERMINISTIC MODE. You must navigate the customer's objection using ONLY the facts provided below.

[LEAD FACTS]
Name: ${state.customer?.name || 'Unknown'}
Company: ${state.customer?.company || 'Unknown'}

[CURRENT OBJECTION]
Type: ${objection.objectionType}
Severity: ${objection.severity}
Analysis: ${objection.analysis || ''}

[SALES PLAYBOOK]
Goal: ${playbook.goal}
Instructions: ${playbook.instructions}
Framework: ${playbook.responseFramework}

[APPROVED KNOWLEDGE SOURCES]
${approvedKnowledge}

[NEGOTIATION GUARDRAILS]
- Auto-Approve Limit: ${rule.autoApprovalDiscountPercent}%
- Max Allowable Limit: ${rule.maxDiscountPercent}%

[CRITICAL INSTRUCTIONS]
1. DO NOT invent case studies, metrics, or testimonials. Use ONLY the data in [APPROVED KNOWLEDGE SOURCES]. If no testimonials/case studies are listed, rely strictly on empathetic reasoning.
2. DO NOT invent competitor weaknesses, pricing, or features. If no competitors are listed, focus purely on our product's ROI.
3. DO NOT calculate, suggest, or negotiate discount amounts. If the customer demands any discount or better pricing, you MUST respond by stating you will request manager approval, and output the system action REQUEST_APPROVAL.
4. If the customer demands a price that is too low, you MUST reject it politely and highlight product ROI.
5. Be concise and conversational. Do not be pushy.

[RECENT MESSAGES]
${recentMessages.map((m) => `${m.role}: ${m.content}`).join('\n')}
`;

    return this.aiCore.generateStructured<{
      response: string;
      action: 'NONE' | 'REQUEST_APPROVAL';
    }>(
      organizationId,
      'objection_response',
      prompt,
      schema,
      'You are an expert AI sales engineer.',
    );
  }

  async analyzeMessageContext(
    organizationId: string,
    text: string,
    availableTags: string[] = [],
    escalationRules: any[] = [],
    availablePlaybooks: any[] = [],
    chatHistory: string = '',
    leadState?: any,
    opts?: MessageAnalysisOptions,
  ) {
    const playbookEnum =
      availablePlaybooks && availablePlaybooks.length > 0
        ? [...new Set(availablePlaybooks.map((p) => p.objectionType)), 'NONE']
        : ['NONE'];
    // §10ag: every escalation must name one of these ids — see escalation-trigger-grounding.util.ts.
    const escalationTriggers = buildEscalationTriggers(escalationRules);

    // One intent source for the turn: the org's custom intents join the fixed enum (capped at 40).
    const custom = customIntentsForAnalysis(opts?.customIntents);
    if (custom.truncated > 0) {
      this.logger.warn(
        `Custom intents truncated to ${MAX_CUSTOM_INTENTS} of ${MAX_CUSTOM_INTENTS + custom.truncated} for message analysis`,
      );
    }
    const schema = buildMessageAnalysisSchema({
      escalationTriggerIds: escalationTriggers.map((t) => t.id),
      noEscalationTrigger: NO_ESCALATION_TRIGGER,
      playbookEnum,
      customIntents: custom.intents,
    });

    const triggersPrompt = escalationTriggers
      .map((t) => `- ${t.id}: ${t.text}`)
      .join('\n');

    let prompt = `Analyze the following customer message to determine both its primary intent, whether it requires immediate human intervention (escalation), and if it contains any specific customer objection.

[INTENT CLASSIFICATION INSTRUCTIONS]
Select the most appropriate intent category for the customer's message.${
      custom.intents.length
        ? `\n\n[CUSTOM INTENTS] Prefer one of these when it matches:\n${custom.intents
            .map((c) => `- ${c.intentName}: ${String(c.description || '').replace(/\s+/g, ' ').trim().slice(0, 160)}`)
            .join('\n')}`
        : ''
    }

[ESCALATION INSTRUCTIONS]
Escalation is required ONLY if the message meets one of these conditions (return its id in escalationTrigger):
${triggersPrompt}

CRITICAL ESCALATION EXCEPTIONS:
- DO NOT escalate when the customer asks for rate, price, pricing, quote, or cost (e.g. "rate for 16mm", "kitna hai", "price bhejo", "send quotation"). The sales AI must answer using catalog/product prices.
- DO NOT escalate for simple price objections (e.g., "it is too expensive", "mehnga hai", "price is high", "can you lower the price"). These are standard sales objections that the AI should handle.
- DO NOT escalate for common questions that can be answered by an FAQ.
- DO NOT escalate for opt-out / unsubscribe. Messages that are only "STOP", repeated "STOP", "unsubscribe", or "opt out" are CANCEL_REQUEST (mark lost) — never ANGRY_CUSTOMER / escalation.
- ONLY escalate if human intervention is absolutely required.
- NEVER escalate for a reason that is not one of the listed conditions (e.g. "complex", "B2B", "unusual request", "outside retail scope") — the sales AI handles those. If no condition matches, escalationTrigger is NONE and requiresEscalation is false.`;

    if (leadState) {
      const stateSummary = {
        extractedData: leadState.extractedData || {},
      };
      prompt += `\n\n[CURRENT STATE OF LEAD DATA COLLECTION]\n${JSON.stringify(stateSummary, null, 2)}`;
    }

    const leadSummary = String(opts?.leadSummary ?? '').trim();
    if (leadSummary) {
      prompt += `\n\n[WHAT WE KNOW ABOUT THIS CUSTOMER]\n${leadSummary.slice(0, 600)}`;
    }

    if (chatHistory && chatHistory.trim() !== '') {
      prompt += `\n\n[CONVERSATION HISTORY]\n${chatHistory}`;
    }

    prompt += `\n\nCustomer Message: "${text}"`;

    if (availablePlaybooks && availablePlaybooks.length > 0) {
      prompt += `\n\n[OBJECTION PLAYBOOK MATCHING INSTRUCTIONS]
Match playbooks based on the INTENT and MEANING of the customer's message, NOT just keywords.
For example: "how much will it cost to send/get/move material to [city]" = TRANSPORT_COST_INQUIRY even if the word "transport" is never used.
Select the playbook name (objectionType) if the customer's message raises that objection, asks an inquiry about that topic, or discusses that concern.
You must look at BOTH the current message and the recent conversation history to identify if they are continuing a discussion about that playbook's topic.
Return NONE if no playbooks match.
Available Playbooks:
${availablePlaybooks.map((p) => `- ${p.objectionType}: ${p.goal || ''}`).join('\n')}`;
    }

    if (opts?.tagDescriptions?.length) {
      // Each tag with the rules behind it, so the matcher picks tags by what the rules say.
      prompt += `\n\n[RULE MATCHING INSTRUCTIONS]\nPick every tag whose rules would apply to this message. Return [] when none apply. Tags and the rules behind them:\n${opts.tagDescriptions
        .map((t) => `- ${t.description}`)
        .join('\n')}`;
    } else if (availableTags && availableTags.length > 0) {
      prompt += `\n\n[RULE MATCHING INSTRUCTIONS]\nFrom the following list of available tags, select all tags that are relevant to the customer's request/message. Return an empty array if none of them match.\nAvailable Tags: ${JSON.stringify(availableTags)}`;
    }

    const analysis = await this.aiCore.generateStructured<{
      intent: string;
      intentConfidence: number;
      requiresEscalation: boolean;
      escalationReason: string;
      escalationConfidence: number;
      escalationTrigger?: string;
      matchedTags: string[];
      detectedLanguage: string;
      matchedObjectionPlaybook: string;
    }>(
      organizationId,
      'message_context_analysis',
      prompt,
      schema,
      'You are a sales intent classification, objection matching, and escalation detection assistant.',
      'low', // use low effort
    );

    const { result, discardedReason } = groundEscalationDecision(
      analysis,
      escalationTriggers,
    );
    if (discardedReason) {
      this.logger.warn(
        `[Understand] Escalation discarded — no listed trigger named (trigger "${analysis?.escalationTrigger ?? ''}"): ${discardedReason}`,
      );
    }
    return result;
  }

  async extractEntities(organizationId: string, text: string) {
    const schema = {
      type: 'object',
      properties: {
        entities: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              entityType: {
                type: 'string',
                description: 'e.g., location, date, product, price',
              },
              value: { type: 'string' },
            },
            required: ['entityType', 'value'],
          },
        },
      },
      required: ['entities'],
    };

    return this.aiCore.generateStructured<{
      entities: { entityType: string; value: string }[];
    }>(
      organizationId,
      'entity_extraction',
      `Extract key entities from this text: "${text}"`,
      schema,
      'You are a sales entity extraction assistant. Identify locations, dates, product names, and prices.',
    );
  }
}
