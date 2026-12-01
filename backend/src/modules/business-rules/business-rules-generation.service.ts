import { Injectable, Logger } from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';

@Injectable()
export class BusinessRulesGenerationService {
  private readonly logger = new Logger(BusinessRulesGenerationService.name);

  constructor(private readonly aiCoreService: AiCoreService) {}

  async generate(
    organizationId: string,
    type:
      | 'profile'
      | 'qualification'
      | 'pricing'
      | 'escalation'
      | 'review'
      | 'project'
      | 'faq'
      | 'playbook'
      | 'behavioral'
      | 'intent'
      | 'followup',
    prompt: string,
    existingContent?: any,
  ) {
    let schema: any;
    let systemPrompt = `You are an expert AI assistant for a local/small business AI sales platform (Leadhood). Your job is to convert the user's rough bullet points into professional, structured data that Leadhood can use to train its autonomous AI Sales Agent.`;

    if (existingContent) {
      systemPrompt += `\n\nYou are ENHANCING existing content. Please improve the following data based on the user's new prompt:\n${JSON.stringify(existingContent)}`;
    }

    switch (type) {
      case 'profile':
        systemPrompt += `\nGenerate a business profile. 'tone' should be adjectives (e.g. 'friendly, professional'). 'guidelines' should be a paragraph of strict rules. Include the target audience and a personality description for the AI agent.`;
        schema = {
          type: 'object',
          properties: {
            companyName: { type: 'string' },
            industry: { type: 'string' },
            tone: { type: 'string' },
            guidelines: {
              type: 'string',
              description: 'Company description and what we do',
            },
            targetAudience: {
              type: 'string',
              description: 'Who the ideal customers are',
            },
            agentPersona: {
              type: 'string',
              description: 'Personality description of the AI agent',
            },
          },
          required: ['tone', 'guidelines', 'targetAudience', 'agentPersona'],
        };
        break;
      case 'qualification':
        systemPrompt += `\nGenerate a qualification rule. Identify the required data points (e.g. 'budget', 'timeline', 'sqft').`;
        schema = {
          type: 'object',
          properties: {
            ruleName: { type: 'string' },
            description: { type: 'string' },
            requiredDataPoints: { type: 'array', items: { type: 'string' } },
          },
          required: ['ruleName', 'description', 'requiredDataPoints'],
        };
        break;
      case 'pricing':
        systemPrompt += `\nGenerate a pricing/discount rule.`;
        schema = {
          type: 'object',
          properties: {
            ruleName: { type: 'string' },
            description: { type: 'string' },
            condition: { type: 'string', description: 'e.g. qty > 10' },
            discountPercentage: { type: 'number' },
            applyToSubtotal: { type: 'boolean' },
          },
          required: [
            'ruleName',
            'description',
            'condition',
            'discountPercentage',
          ],
        };
        break;
      case 'escalation':
        systemPrompt += `\nGenerate an escalation rule. Describe when the AI agent should pause and escalate to a human representative in plain text.`;
        schema = {
          type: 'object',
          properties: {
            rule: {
              type: 'string',
              description:
                'The escalation rule description in plain language (e.g. "Escalate if the customer requests a bulk discount or asks to speak with the owner")',
            },
          },
          required: ['rule'],
        };
        break;
      case 'review':
        systemPrompt += `\nGenerate a customer review/testimonial based on the notes. Make it sound authentic and professional.`;
        schema = {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'Short summary of the review',
            },
            content: { type: 'string', description: 'The full review text' },
          },
          required: ['title', 'content'],
        };
        break;
      case 'project':
        systemPrompt += `\nGenerate a past project case study based on the notes. Highlight the problem solved and the value delivered.`;
        schema = {
          type: 'object',
          properties: {
            title: { type: 'string' },
            summary: {
              type: 'string',
              description: 'Detailed summary of the work done',
            },
          },
          required: ['title', 'summary'],
        };
        break;
      case 'faq':
        systemPrompt += `\nGenerate an FAQ or Objection Handling battlecard. 'competitorName' is the Topic or Question. 'strengths' are the customer's concerns or objections. 'differentiators' are our rebuttals and answers.`;
        schema = {
          type: 'object',
          properties: {
            competitorName: {
              type: 'string',
              description: 'The Topic or Question (e.g. Why so expensive?)',
            },
            strengths: {
              type: 'array',
              items: { type: 'string' },
              description: 'Customer concerns/objections',
            },
            differentiators: {
              type: 'array',
              items: { type: 'string' },
              description: 'Our answers/rebuttals',
            },
          },
          required: ['competitorName', 'strengths', 'differentiators'],
        };
        break;
      case 'playbook':
        systemPrompt += `\nGenerate an Objection Handling Playbook rule based on the user's prompt. Make sure to suggest a short UPPERCASE_SNAKE_CASE code for 'objectionType' that summarizes the objection.`;
        schema = {
          type: 'object',
          properties: {
            objectionType: {
              type: 'string',
              description:
                'A short UPPERCASE_SNAKE_CASE code identifying the objection category (e.g. PRICE_TOO_HIGH, SHIPPING_DELAY, QUALITY_CONCERN)',
            },
            responseFramework: {
              type: 'string',
              description:
                'The step-by-step approach (e.g., Acknowledge -> Show value -> Propose visit)',
            },
            goal: {
              type: 'string',
              description:
                'What should the AI achieve? (e.g., Move customer to factory visit)',
            },
            instructions: {
              type: 'string',
              description: 'The actual instructions for the AI.',
            },
          },
          required: [
            'objectionType',
            'responseFramework',
            'goal',
            'instructions',
          ],
        };
        break;
      case 'behavioral':
        systemPrompt += `\nGenerate a behavioral rule for the AI Sales Agent. It should define style, language, reply length, or communication norms. Keep it concise.`;
        schema = {
          type: 'object',
          properties: {
            ruleName: {
              type: 'string',
              description: 'A short label for the rule',
            },
            content: {
              type: 'string',
              description: 'The actual instruction for the AI',
            },
          },
          required: ['ruleName', 'content'],
        };
        break;
      case 'intent':
        systemPrompt += `\nGenerate an AI Intent Scoring rule. The goal is to define what the customer is trying to do, and assign a score to it.`;
        schema = {
          type: 'object',
          properties: {
            intentName: {
              type: 'string',
              description: 'A short label, e.g. Factory Visit, Asking Price',
            },
            description: {
              type: 'string',
              description: 'Instructions for the LLM to detect this intent',
            },
            scoreWeight: {
              type: 'number',
              description: 'Score to apply, usually between -10 to +10',
            },
          },
          required: ['intentName', 'description', 'scoreWeight'],
        };
        break;
      case 'followup':
        systemPrompt += `\nGenerate a Follow-up Rule based on the user's description.`;
        schema = {
          type: 'object',
          properties: {
            ruleName: {
              type: 'string',
              description: 'A short descriptive name for the rule',
            },
            triggerCondition: {
              type: 'string',
              description:
                'One of: stage_change, buying_signal, no_reply, proposal_sent, custom_ai',
              enum: [
                'stage_change',
                'buying_signal',
                'no_reply',
                'proposal_sent',
                'custom_ai',
              ],
            },
            delayHours: {
              type: 'number',
              description: 'Number of hours to wait before triggering',
            },
            messageTemplate: {
              type: 'string',
              description:
                'The draft message. Can use {{customerName}}, {{agentName}} etc',
            },
          },
          required: [
            'ruleName',
            'triggerCondition',
            'delayHours',
            'messageTemplate',
          ],
        };
        break;
      default:
        throw new Error('Invalid generation type');
    }

    const response = await this.aiCoreService.generateStructured<any>(
      organizationId,
      `generate_${type}`,
      `User Prompt: ${prompt}`,
      schema,
      systemPrompt,
      'high',
    );

    return response;
  }
}
