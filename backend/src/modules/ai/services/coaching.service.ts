import { mistakeClusterKey, recordAiMistake } from '../utils/ai-mistakes.util.js';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { DatabaseService } from '../../../core/database/database.service.js';
import { AiCoreService } from './ai-core.service.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { messages } from '../../../core/database/schema/conversations.js';
import {
  aiDecisionTraces,
  aiLearningReviews,
} from '../../../core/database/schema/ai_training.js';
import {
  coachingSessions,
  coachingMessages,
} from '../../../core/database/schema/coaching.js';
import { eq, and, desc, lte } from 'drizzle-orm';
import { LearningCandidatesService } from '../../learning/learning-candidates.service.js';

@Injectable()
export class CoachingService {
  private readonly logger = new Logger(CoachingService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly eventEmitter: EventEmitter2,
    // Chat brain v3 P9: with the org's learningV3 switch on, the Coach's proposals go through the
    // learning candidate checks instead of a direct ai_learning_reviews insert. Off: unchanged.
    @Optional() private readonly learning?: LearningCandidatesService,
  ) {}

  private async learningOn(organizationId: string): Promise<boolean> {
    try {
      return !!this.learning && (await this.learning.isOn(organizationId));
    } catch {
      return false;
    }
  }

  async draftRule(
    organizationId: string,
    conversationId: string,
    messageId: string,
    feedbackText: string,
  ) {
    this.logger.log(
      `Drafting rule for org ${organizationId}, msg ${messageId}`,
    );

    // 1. Fetch the flagged message
    const [flaggedMsg] = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.organizationId, organizationId),
        ),
      );

    if (!flaggedMsg) {
      throw new Error('Flagged message not found');
    }

    // 2. Fetch recent chat history (e.g., last 5 messages up to the flagged one)
    const history = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.organizationId, organizationId),
          lte(messages.createdAt, flaggedMsg.createdAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(5);

    // Reverse to chronological order
    const chatContext = history
      .reverse()
      .map((m) => `${m.senderType.toUpperCase()}: ${m.content}`)
      .join('\n');

    // 3. Fetch decision trace
    const [trace] = await this.db.db
      .select()
      .from(aiDecisionTraces)
      .where(
        and(
          eq(aiDecisionTraces.messageId, messageId),
          eq(aiDecisionTraces.organizationId, organizationId),
        ),
      );

    const traceContext = trace
      ? `Intent: ${trace.intent}\nRules Used: ${(trace.rulesUsed || []).join(', ')}\nTools Called: ${(trace.toolsCalled || []).join(', ')}`
      : 'No trace available';

    // 4. Meta-Prompt for LLM
    const systemPrompt = `You are a strict Meta-AI Sales Supervisor. Based on the conversation and user feedback, first classify WHAT TYPE of rule gap occurred:
- behavior_rule: AI said the wrong thing, used wrong tone, gave wrong information
- followup_rule: AI failed to schedule a follow-up at the right time
- negotiation_rule: AI gave too much/little discount or crossed pricing authority
- escalation_rule: AI failed to escalate when it should have (or escalated unnecessarily)

Then generate the appropriate rule fields for that type only.

The rule should be instructional, actionable, and focus on the behavior described in the feedback.
Analyze the context and provide a structured output.`;

    const userPrompt = `
**CHAT HISTORY (Recent 5 messages):**
${chatContext}

**AI DECISION TRACE (What the AI was thinking/doing):**
${traceContext}

**USER FEEDBACK (What the AI did wrong):**
${feedbackText}

Based on this, generate a new business rule.
`;

    // 5. Generate structured JSON
    const schema = {
      type: 'object',
      properties: {
        ruleType: {
          type: 'string',
          enum: [
            'behavior_rule',
            'followup_rule',
            'negotiation_rule',
            'escalation_rule',
          ],
          description: 'What TYPE of rule gap did the user identify?',
        },
        category: {
          type: 'string',
          nullable: true,
          description:
            'e.g., Tone, Qualification, Objection Handling, Pricing, Behavioral, General',
        },
        ruleName: {
          type: 'string',
          description: 'A short, descriptive name for the rule.',
        },
        proposedRule: {
          type: 'string',
          description: 'The specific, actionable rule instruction.',
        },
        confidence: { type: 'number', description: 'Confidence score 0-100.' },
        followupTrigger: { type: 'string', nullable: true },
        followupDelayHours: { type: 'number', nullable: true },
        followupMessageTemplate: { type: 'string', nullable: true },
        rationale: {
          type: 'string',
          description: 'One sentence: why this rule type was chosen',
        },
      },
      required: [
        'ruleType',
        'ruleName',
        'proposedRule',
        'confidence',
        'rationale',
      ],
      additionalProperties: false,
    };

    const structuredResponse = await this.aiCore.generateStructured<{
      ruleType: string;
      category?: string;
      ruleName: string;
      proposedRule: string;
      confidence: number;
      followupTrigger?: string;
      followupDelayHours?: number;
      followupMessageTemplate?: string;
      rationale: string;
    }>(
      organizationId,
      'coaching_draft_rule',
      userPrompt,
      schema,
      systemPrompt,
      'high',
    );

    const clusterKey = mistakeClusterKey('coach', structuredResponse.ruleName);

    // 6a. learningV3 on: one learning candidate (signature, duplicate and rejected-idea checks, tier,
    // evidence), not an ai_learning_reviews row.
    if (await this.learningOn(organizationId)) {
      await recordAiMistake(this.db.db, {
        organizationId,
        conversationId,
        messageId,
        kind: 'rule',
        clusterKey,
        description: feedbackText,
        source: 'coach',
        status: 'proposed',
        dedupeKey: `coach:${messageId}:${clusterKey}`,
      });
      const created = await this.learning!.createFromCoaching(organizationId, {
        ruleType: structuredResponse.ruleType,
        category: structuredResponse.category,
        ruleName: structuredResponse.ruleName,
        proposedRule: structuredResponse.proposedRule,
        rationale: structuredResponse.rationale,
        feedbackText,
        conversationId,
        messageId,
      });
      this.eventEmitter.emit('learning.candidate_proposed', {
        organizationId,
        outcome: created.outcome,
        candidateId: (created as any).candidate?.id ?? null,
      });
      return created;
    }

    // 6. Save to ai_learning_reviews
    const [review] = await this.db.db
      .insert(aiLearningReviews)
      .values({
        organizationId,
        proposedRule: JSON.stringify(structuredResponse), // Store the structured JSON
        rationale: feedbackText,
        confidenceScore: structuredResponse.confidence,
        status: 'pending',
        mistakeClusterKey: clusterKey,
      })
      .returning();

    // AI mistake log: the owner's feedback on this AI message, already proposed as this review.
    await recordAiMistake(this.db.db, {
      organizationId,
      conversationId,
      messageId,
      kind: 'rule',
      clusterKey,
      description: feedbackText,
      source: 'coach',
      status: 'proposed',
      reviewId: review.id,
      dedupeKey: `coach:${review.id}`,
    });

    // 7. Emit WebSocket event to the frontend
    this.eventEmitter.emit('rule.proposed', {
      organizationId,
      reviewId: review.id,
      data: structuredResponse,
    });

    return review;
  }

  async createSession(organizationId: string, relatedMessageId?: string) {
    const [session] = await this.db.db
      .insert(coachingSessions)
      .values({
        organizationId,
        relatedMessageId: relatedMessageId || null,
        status: 'active',
      })
      .returning();

    if (relatedMessageId) {
      const [msg] = await this.db.db
        .select({ content: messages.content })
        .from(messages)
        .where(eq(messages.id, relatedMessageId));
      return { ...session, relatedMessageContent: msg?.content || null };
    }

    return { ...session, relatedMessageContent: null };
  }

  async fetchSessions(organizationId: string) {
    const sessions = await this.db.db
      .select({
        id: coachingSessions.id,
        organizationId: coachingSessions.organizationId,
        relatedMessageId: coachingSessions.relatedMessageId,
        status: coachingSessions.status,
        createdAt: coachingSessions.createdAt,
        updatedAt: coachingSessions.updatedAt,
        relatedMessageContent: messages.content,
      })
      .from(coachingSessions)
      .leftJoin(messages, eq(coachingSessions.relatedMessageId, messages.id))
      .where(eq(coachingSessions.organizationId, organizationId))
      .orderBy(desc(coachingSessions.createdAt));

    return Promise.all(
      sessions.map(async (sess) => {
        // Fetch first user/assistant message to use as session snippet if no related message
        const [firstMsg] = await this.db.db
          .select({ content: coachingMessages.content })
          .from(coachingMessages)
          .where(eq(coachingMessages.sessionId, sess.id))
          .orderBy(coachingMessages.createdAt)
          .limit(1);

        return {
          ...sess,
          firstMessage: firstMsg?.content || null,
        };
      }),
    );
  }

  async fetchSessionMessages(organizationId: string, sessionId: string) {
    // Verify session belongs to org
    const [session] = await this.db.db
      .select()
      .from(coachingSessions)
      .where(
        and(
          eq(coachingSessions.id, sessionId),
          eq(coachingSessions.organizationId, organizationId),
        ),
      );

    if (!session) {
      throw new Error('Coaching session not found');
    }

    return this.db.db
      .select()
      .from(coachingMessages)
      .where(eq(coachingMessages.sessionId, sessionId))
      .orderBy(coachingMessages.createdAt);
  }

  async appendMessage(
    organizationId: string,
    sessionId: string,
    role: 'user' | 'assistant' | 'system' | 'tool',
    content: string,
    metadata?: any,
  ) {
    // Verify session belongs to org
    const [session] = await this.db.db
      .select()
      .from(coachingSessions)
      .where(
        and(
          eq(coachingSessions.id, sessionId),
          eq(coachingSessions.organizationId, organizationId),
        ),
      );

    if (!session) {
      throw new Error('Coaching session not found');
    }

    const [message] = await this.db.db
      .insert(coachingMessages)
      .values({
        sessionId,
        role,
        content,
        metadata: metadata || null,
      })
      .returning();

    return message;
  }

  async chatWithCoach(
    organizationId: string,
    sessionId: string,
    text: string,
  ) {
    // 1. Append the user message
    await this.appendMessage(organizationId, sessionId, 'user', text);

    // 2. Fetch session and all messages
    const [session] = await this.db.db
      .select()
      .from(coachingSessions)
      .where(
        and(
          eq(coachingSessions.id, sessionId),
          eq(coachingSessions.organizationId, organizationId),
        ),
      );

    if (!session) {
      throw new Error('Coaching session not found');
    }

    const sessionMessages = await this.db.db
      .select()
      .from(coachingMessages)
      .where(eq(coachingMessages.sessionId, sessionId))
      .orderBy(coachingMessages.createdAt);

    // 3. Build system prompt & Context Injection
    let systemPrompt = `You are an expert Leadhood Setup Consultant. Your job is to help the user configure their AI Agent, answer questions about how the system works, analyze poor AI behavior, and draft new business rules.
If you and the user agree on a rule, use the propose_business_rule tool to draft it physically.
A business rule should be instructional, actionable, and focus on specific agent behaviors (e.g. Tone, Qualification, Pricing, Objection Handling).`;

    if (session.relatedMessageId) {
      const [flaggedMsg] = await this.db.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.id, session.relatedMessageId),
            eq(messages.organizationId, organizationId),
          ),
        );

      if (flaggedMsg) {
        const history = await this.db.db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, flaggedMsg.conversationId),
              eq(messages.organizationId, organizationId),
              lte(messages.createdAt, flaggedMsg.createdAt),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(5);

        const chatContext = history
          .reverse()
          .map((m) => `${m.senderType.toUpperCase()}: ${m.content}`)
          .join('\n');

        const [trace] = await this.db.db
          .select()
          .from(aiDecisionTraces)
          .where(
            and(
              eq(aiDecisionTraces.messageId, session.relatedMessageId),
              eq(aiDecisionTraces.organizationId, organizationId),
            ),
          );

        const traceContext = trace
          ? `Intent: ${trace.intent}\nRules Used: ${(trace.rulesUsed || []).join(', ')}\nTools Called: ${(trace.toolsCalled || []).join(', ')}`
          : 'No trace available';

        systemPrompt += `\n\n--- BACKGROUND CONTEXT ---\nThe user is asking about a specific AI mistake. Here is the context of what the AI did wrong:\n\n**RECENT CONVERSATION HISTORY:**\n${chatContext}\n\n**AI DECISION TRACE (What the AI was thinking/doing):**\n${traceContext}\n\nUse this context to answer the user's questions about why the AI behaved this way.`;
      }
    }

    // 4. Map messages for LLM
    const llmMessages: any[] = sessionMessages.map((m) => {
      if (
        m.role === 'assistant' &&
        m.metadata &&
        (m.metadata as any).tool_calls
      ) {
        return {
          role: m.role,
          content: m.content || '',
          tool_calls: (m.metadata as any).tool_calls,
        };
      }
      if (m.role === 'tool') {
        return {
          role: m.role,
          content: m.content,
          tool_call_id: (m.metadata as any)?.tool_call_id,
          name: (m.metadata as any)?.name,
        };
      }
      return {
        role: m.role,
        content: m.content,
      };
    });

    // 5. Define Tools
    const tools = [
      {
        type: 'function',
        function: {
          name: 'propose_business_rule',
          description:
            'Draft a new business rule based on the conversation and user feedback. Call this when you and the user have agreed on a rule to implement.',
          parameters: {
            type: 'object',
            properties: {
              ruleType: {
                type: 'string',
                enum: [
                  'behavior_rule',
                  'followup_rule',
                  'negotiation_rule',
                  'escalation_rule',
                ],
                description: 'The type of rule.',
              },
              ruleName: {
                type: 'string',
                description: 'A short, descriptive name for the rule.',
              },
              category: {
                type: 'string',
                description:
                  'The category of the rule, e.g., Tone, Qualification, Objection Handling, Pricing, Behavioral, General.',
              },
              proposedRule: {
                type: 'string',
                description: 'The specific, actionable rule instruction.',
              },
              rationale: {
                type: 'string',
                description:
                  'One sentence explaining why this rule was chosen.',
              },
              confidence: {
                type: 'number',
                description:
                  'Confidence score (0-100) that this rule solves the issue.',
              },
            },
            required: [
              'ruleType',
              'ruleName',
              'proposedRule',
              'rationale',
              'confidence',
            ],
          },
        },
      },
    ];

    // 6. Call LLM
    let aiResponse = await this.aiCore.generateText(
      organizationId,
      'coaching_chat',
      llmMessages,
      systemPrompt,
      false, // useCache = false for conversational
      'high',
      tools,
    );

    // 7. Handle Response
    if (aiResponse.toolCalls && aiResponse.toolCalls.length > 0) {
      const toolCall = aiResponse.toolCalls[0];
      if (toolCall.function.name === 'propose_business_rule') {
        const args = JSON.parse(toolCall.function.arguments);

        // learningV3 on: through the learning candidate checks (see draftRule).
        if (await this.learningOn(organizationId)) {
          const created = await this.learning!.createFromCoaching(
            organizationId,
            {
              ruleType: args.ruleType,
              category: args.category,
              ruleName: args.ruleName,
              proposedRule: String(args.proposedRule ?? ''),
              rationale: args.rationale,
              sessionId,
            },
          );
          this.eventEmitter.emit('learning.candidate_proposed', {
            organizationId,
            outcome: created.outcome,
            candidateId: (created as any).candidate?.id ?? null,
          });
          await this.appendMessage(
            organizationId,
            sessionId,
            'assistant',
            aiResponse.text || '',
            {
              tool_calls: aiResponse.toolCalls,
            },
          );
          const toolNote =
            created.outcome === 'created'
              ? 'Proposed. It is waiting for the owner in AI training.'
              : created.outcome === 'already_rejected'
                ? 'Not proposed: the owner turned down the same idea before.'
                : created.outcome === 'already_known'
                  ? 'Not proposed: the AI already works this way.'
                  : 'Not proposed: the same change is already waiting.';
          await this.appendMessage(
            organizationId,
            sessionId,
            'tool',
            toolNote,
            {
              tool_call_id: toolCall.id,
              name: toolCall.function.name,
            },
          );
          aiResponse = await this.aiCore.generateText(
            organizationId,
            'coaching_chat',
            [
              ...llmMessages,
              {
                role: 'assistant',
                content: aiResponse.text || '',
                tool_calls: aiResponse.toolCalls,
              },
              {
                role: 'tool',
                tool_call_id: toolCall.id,
                name: toolCall.function.name,
                content: toolNote,
              },
            ],
            systemPrompt,
            false,
            'high',
          );
          if (aiResponse.text)
            return this.appendMessage(
              organizationId,
              sessionId,
              'assistant',
              aiResponse.text,
            );
          return null;
        }

        // Save to aiLearningReviews
        const [review] = await this.db.db
          .insert(aiLearningReviews)
          .values({
            organizationId,
            proposedRule: JSON.stringify(args),
            rationale: args.rationale,
            confidenceScore: args.confidence,
            status: 'pending',
          })
          .returning();

        // Emit WS event
        this.eventEmitter.emit('rule.proposed', {
          organizationId,
          reviewId: review.id,
          data: args,
        });

        // Save assistant message with tool_calls
        await this.appendMessage(
          organizationId,
          sessionId,
          'assistant',
          aiResponse.text || '',
          { tool_calls: aiResponse.toolCalls },
        );

        // Save tool success message
        await this.appendMessage(
          organizationId,
          sessionId,
          'tool',
          'Successfully proposed rule. It is now pending review.',
          { tool_call_id: toolCall.id, name: toolCall.function.name },
        );

        // Make a follow-up call to the LLM to get conversational confirmation
        const followUpMessages = [
          ...llmMessages,
          {
            role: 'assistant',
            content: aiResponse.text || '',
            tool_calls: aiResponse.toolCalls,
          },
          {
            role: 'tool',
            tool_call_id: toolCall.id,
            name: toolCall.function.name,
            content: 'Successfully proposed rule. It is now pending review.',
          },
        ];

        aiResponse = await this.aiCore.generateText(
          organizationId,
          'coaching_chat',
          followUpMessages,
          systemPrompt,
          false,
          'high',
        );
      }
    }

    if (aiResponse.text) {
      const finalAssistantMsg = await this.appendMessage(
        organizationId,
        sessionId,
        'assistant',
        aiResponse.text,
      );
      return finalAssistantMsg;
    }

    return null;
  }
}
