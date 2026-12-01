import { Injectable, Logger } from '@nestjs/common';
import { AiCoreService } from './ai-core.service.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { objectionPlaybooks } from '../../../core/database/schema/business_rules.js';
import { eq, and } from 'drizzle-orm';

export type ObjectionType =
  | 'PRICE'
  | 'TRUST'
  | 'TIMING'
  | 'COMPETITOR'
  | 'FEATURE'
  | 'AUTHORITY'
  | 'NONE';

export interface ObjectionDetectionOutput {
  objectionType: ObjectionType;
  confidence: number;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  escalationRequired: boolean;
  analysis?: string;
  requestedAmount?: number;
}

export interface SalesPlaybook {
  type: ObjectionType;
  responseFramework: string;
  goal: string;
  instructions: string;
}

const PLAYBOOKS: Record<ObjectionType, SalesPlaybook> = {
  PRICE: {
    type: 'PRICE',
    responseFramework:
      'Acknowledge -> Isolate -> Reframe (Value/ROI) -> Tie-down',
    goal: 'Shift focus from cost to ROI and isolate if price is the ONLY objection.',
    instructions:
      'Acknowledge budget concerns empathetically. Ask if there are any other concerns besides price. Reframe the cost in terms of time/money saved or revenue generated.',
  },
  TRUST: {
    type: 'TRUST',
    responseFramework:
      'Empathize -> Provide Social Proof -> Offer Reassurance -> Pivot',
    goal: 'Build credibility through social proof and de-risk the decision.',
    instructions:
      'Validate their caution. Mention you work with many similar companies (use industry data if available). Offer to share a case study or testimonials.',
  },
  TIMING: {
    type: 'TIMING',
    responseFramework:
      'Agree -> Explore the "Why" -> Highlight Cost of Inaction (COI) -> Propose micro-commitment',
    goal: 'Create urgency by highlighting the cost of delaying the decision.',
    instructions:
      'Agree that timing is important. Ask what happens if they wait. Focus purely on Cost of Inaction (COI). Do NOT offer discounts or make promises to create false urgency. Re-establish value, propose a timeline to regroup.',
  },
  COMPETITOR: {
    type: 'COMPETITOR',
    responseFramework:
      'Validate -> Differentiate (USP) -> Trap setting -> Feature match',
    goal: 'Position against the competitor by highlighting unique strengths (e.g., WhatsApp-first) without bashing them.',
    instructions:
      "Praise the competitor for what they do well. Highlight your unique value proposition (e.g. speed, native WhatsApp). Ask what they are hoping to achieve that the competitor isn't delivering.",
  },
  FEATURE: {
    type: 'FEATURE',
    responseFramework:
      'Clarify need -> Map to existing feature OR present workaround -> Confirm satisfaction',
    goal: 'Ensure they understand how your solution solves their core problem, even if the exact feature looks different.',
    instructions:
      'If we have the feature, explain how easy it is to use. If not, suggest a workaround (like webhooks/Zapier) or ask if it is a deal-breaker. Focus on the outcome they want, not just the feature.',
  },
  AUTHORITY: {
    type: 'AUTHORITY',
    responseFramework:
      'Empower the champion -> Arm them with materials -> Offer multi-threading',
    goal: 'Equip the prospect to sell internally, or get the actual decision maker on a call.',
    instructions:
      'Acknowledge the need for approval. Offer to send a 1-page ROI summary. Ask if it would be helpful to jump on a quick 10-minute call with their boss/partner to answer questions directly.',
  },
  NONE: {
    type: 'NONE',
    responseFramework: 'Direct -> Helpful -> Next steps',
    goal: 'Move the deal forward smoothly.',
    instructions:
      'Answer the question directly and propose the next logical step.',
  },
};

@Injectable()
export class ObjectionIntelligenceEngine {
  private readonly logger = new Logger(ObjectionIntelligenceEngine.name);

  constructor(
    private readonly aiCore: AiCoreService,
    private readonly db: DatabaseService,
  ) {}

  public async getPlaybook(
    organizationId: string,
    type: ObjectionType,
  ): Promise<SalesPlaybook> {
    const [dbPlaybook] = await this.db.db
      .select()
      .from(objectionPlaybooks)
      .where(
        and(
          eq(objectionPlaybooks.organizationId, organizationId),
          eq(objectionPlaybooks.objectionType, type),
          eq(objectionPlaybooks.isActive, true),
        ),
      )
      .limit(1);

    if (dbPlaybook) {
      return {
        type: type,
        responseFramework: dbPlaybook.responseFramework || '',
        goal: dbPlaybook.goal || '',
        instructions: dbPlaybook.instructions,
      };
    }

    return PLAYBOOKS[type] || PLAYBOOKS['NONE'];
  }

  /**
   * Fast rule-based check to see if we should trigger the heavy LLM objection classifier
   */
  private mightHaveObjection(text: string): boolean {
    const lower = text.toLowerCase();
    const flags = [
      'expensive',
      'price',
      'cost',
      'budget',
      'discount',
      'too much', // Price
      'never heard',
      'scam',
      'case study',
      'references',
      'trust',
      'secure', // Trust
      'not now',
      'busy',
      'next quarter',
      'next month',
      'wait', // Timing
      'hubspot',
      'zoho',
      'salesforce',
      'pipedrive',
      'competitor',
      'other options', // Competitor
      'integrate',
      'custom',
      'does it do',
      'missing', // Feature
      'boss',
      'ceo',
      'partner',
      'finance',
      'approval',
      'need to ask', // Authority
    ];
    return flags.some((flag) => lower.includes(flag));
  }

  /**
   * Tests Custom Intent Extraction by directly querying the LLM
   */
  public async testCustomIntent(
    organizationId: string,
    text: string,
  ): Promise<{ intent: string; score: number; confidence: number }> {
    const { customIntents } =
      await import('../../../core/database/schema/business_rules.js');
    const dbIntents = await this.db.db
      .select()
      .from(customIntents)
      .where(
        and(
          eq(customIntents.organizationId, organizationId),
          eq(customIntents.isActive, true),
        ),
      );

    const defaultIntents = [
      'AUTHORITY_OBJECTION',
      'COMPETITOR_OBJECTION',
      'PRICE_OBJECTION',
      'TIME_OBJECTION',
      'HUMAN_REQUEST',
      'FAQ',
      'PAYMENT_CONFIRMATION',
      'FOLLOWUP_REQUEST',
      'CANCEL_REQUEST',
      'PROPOSAL_REQUEST',
      'QUALIFICATION_ANSWER',
      'ANGRY_CUSTOMER',
      'CONTRACT_DISCUSSION',
      'CUSTOM_PRICING_REQUEST',
      'UNKNOWN',
    ];

    const dynamicIntents = dbIntents.map((ci) => ci.intentName);
    const allIntents = [...new Set([...defaultIntents, ...dynamicIntents])];

    const schema = {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          enum: allIntents,
        },
        confidence: { type: 'number' },
      },
      required: ['intent', 'confidence'],
    };

    const systemPrompt = `You are an expert intent classification engine.
Your sole purpose is to classify the intent of the customer's message.
Return ONLY a valid JSON object.

CUSTOM INTENT INSTRUCTIONS (Prioritize these if they match the user's request):
${dbIntents.map((ci) => `- ${ci.intentName}: ${ci.description}`).join('\n')}
`;

    const prompt = `MESSAGE: ${text}\n\nClassify the intent into exactly one of the allowed enum values.`;

    try {
      const data = await this.aiCore.generateStructured<any>(
        organizationId,
        'test-custom-intent',
        prompt,
        schema,
        systemPrompt,
      );

      let scoreWeight = 0;
      const matchedCustomIntent = dbIntents.find(
        (ci) => ci.intentName === data.intent,
      );
      if (matchedCustomIntent) {
        scoreWeight = matchedCustomIntent.scoreWeight;
      }

      return {
        intent: data.intent,
        score: scoreWeight,
        confidence: data.confidence,
      };
    } catch (e) {
      this.logger.error('Failed to test custom intent:', e);
      return { intent: 'UNKNOWN', score: 0, confidence: 0 };
    }
  }

  /**
   * Detects and classifies objections using a hybrid approach
   */
  async detectObjection(
    organizationId: string,
    text: string,
  ): Promise<ObjectionDetectionOutput> {
    if (!this.mightHaveObjection(text)) {
      return {
        objectionType: 'NONE',
        confidence: 1.0,
        severity: 'LOW',
        escalationRequired: false,
      };
    }

    const schema = {
      type: 'object',
      properties: {
        objectionType: {
          type: 'string',
          enum: [
            'PRICE',
            'TRUST',
            'TIMING',
            'COMPETITOR',
            'FEATURE',
            'AUTHORITY',
            'NONE',
          ],
          description: 'The category of the sales objection.',
        },
        confidence: {
          type: 'number',
          description: 'Confidence score from 0.0 to 1.0',
        },
        severity: {
          type: 'string',
          enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
          description:
            'How likely is this objection to kill the deal if unhandled?',
        },
        escalationRequired: {
          type: 'boolean',
          description:
            'True if the objection requires human intervention (e.g. demanding a huge discount, legal threats, anger).',
        },
        analysis: {
          type: 'string',
          description:
            'A 1-sentence explanation of why this objection was chosen.',
        },
        requestedAmount: {
          type: 'number',
          description:
            'The discount percentage or price requested by the customer, if applicable. Returns a number if found.',
        },
      },
      required: [
        'objectionType',
        'confidence',
        'severity',
        'escalationRequired',
        'analysis',
      ],
    };

    const prompt = `Analyze the following customer message for sales objections.
    Message: "${text}"
    
    Categorize into: PRICE, TRUST, TIMING, COMPETITOR, FEATURE, AUTHORITY, or NONE.
    Set escalationRequired to true ONLY if the customer is extremely angry, threatening legal action, or demanding features/discounts an AI obviously cannot approve.`;

    try {
      const result =
        await this.aiCore.generateStructured<ObjectionDetectionOutput>(
          organizationId,
          'objection_detection',
          prompt,
          schema,
          'You are an expert AI Sales Operations analyst.',
          'low',
        );

      return result;
    } catch (e) {
      this.logger.error(`Failed to detect objection: ${e}`);
      return {
        objectionType: 'NONE',
        confidence: 0,
        severity: 'LOW',
        escalationRequired: false,
      };
    }
  }
}
