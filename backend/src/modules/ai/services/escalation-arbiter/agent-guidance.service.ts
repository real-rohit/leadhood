import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { eq, desc, and, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../../core/database/schema/conversations.js';
import { leadActivities, leadNotes, leads } from '../../../../core/database/schema/leads.js';
import { historyLineText } from '../../utils/history-line.util.js';
import { messageText } from '../../utils/memory-input.util.js';
import { buildLeadBackground } from '../../utils/lead-background-context.util.js';
import { collectInternalItems } from '../orchestration-v2/lead-context-blocks.util.js';
import { buildOpenCommitmentsBlock } from '../orchestration-v2/open-commitments.util.js';
import { loadOpenCommitments } from '../orchestration-v2/open-commitments.loader.js';
import { loadOrgTimezone } from '../../../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai-core.service.js';
import { RuntimeStateService } from '../lead-runtime/runtime-state.service.js';
import { DeterministicPreFlagsService } from './deterministic-pre-flags.service.js';
import { StateCorrectionService } from './state-correction.service.js';
import type { ArbiterStateFixes } from '../../constants/arbiter-decision.types.js';
import { RealtimeGateway } from '../../../../infrastructure/realtime/realtime.gateway.js';
import { StorageService } from '../../../../infrastructure/storage/storage.service.js';

export interface AgentGuidanceResult {
  success: boolean;
  message: string;
  fixesApplied: ArbiterStateFixes;
  reasoning?: string;
}

interface AgentGuidanceModelOutput {
  fixes: ArbiterStateFixes;
  evidence: string[];
  reasoning: string;
}

@Injectable()
export class AgentGuidanceService {
  private readonly logger = new Logger(AgentGuidanceService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly aiCore: AiCoreService,
    private readonly runtimeStateService: RuntimeStateService,
    private readonly preFlagsService: DeterministicPreFlagsService,
    private readonly stateCorrection: StateCorrectionService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly storage: StorageService,
  ) {}

  async applyInstruction(params: {
    organizationId: string;
    leadId: string;
    instruction: string;
    performedById?: string | null;
    recordFeedbackMessage?: boolean;
  }): Promise<AgentGuidanceResult> {
    const instruction = params.instruction?.trim();
    if (!instruction) {
      throw new BadRequestException('Instruction is required');
    }

    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.id, params.leadId),
          eq(leads.organizationId, params.organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const { leadState } = await this.runtimeStateService.loadRuntimeState(
      params.leadId,
    );
    if (!leadState) {
      throw new NotFoundException('Lead state not found');
    }

    const convId = lead.conversationId;
    const [chatRows, internalRows, callLogRows, noteRows, commitments] = await Promise.all([
      convId
        ? this.db.db
            .select({
              senderType: messages.senderType,
              content: messages.content,
              metadata: messages.metadata,
              isInternal: messages.isInternal,
            })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, convId),
                eq(messages.isInternal, false),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(12)
        : Promise.resolve([]),
      convId
        ? this.db.db
            .select({
              senderType: messages.senderType,
              isInternal: messages.isInternal,
              content: messages.content,
              metadata: messages.metadata,
              createdAt: messages.createdAt,
            })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, convId),
                eq(messages.isInternal, true),
                isNull(messages.deletedAt),
              ),
            )
            .orderBy(desc(messages.createdAt))
            .limit(5)
        : Promise.resolve([]),
      this.db.db
        .select({
          description: leadActivities.description,
          metadata: leadActivities.metadata,
          createdAt: leadActivities.createdAt,
        })
        .from(leadActivities)
        .where(and(eq(leadActivities.leadId, lead.id), eq(leadActivities.type, 'call')))
        .orderBy(desc(leadActivities.createdAt))
        .limit(5),
      this.db.db
        .select({ content: leadNotes.content, createdAt: leadNotes.createdAt })
        .from(leadNotes)
        .where(eq(leadNotes.leadId, lead.id))
        .orderBy(desc(leadNotes.createdAt))
        .limit(5),
      loadOpenCommitments(this.db.db, params.organizationId, lead.id, {
        memory: (lead.aiMemory || {}) as Record<string, any>,
      }).catch(() => ({ openTasks: [], followups: [], memory: {} })),
    ]);
    const memory = (lead.aiMemory || {}) as Record<string, any>;
    const background = buildLeadBackground({
      summary: memory.summary,
      timeZone: await loadOrgTimezone(this.db.db, params.organizationId).catch(() => undefined),
      internalItems: collectInternalItems({
        internalMessages: internalRows,
        callLogs: callLogRows,
        leadNotes: noteRows,
        summarizedUntil: memory.last_updated,
      }),
      commitmentLines: buildOpenCommitmentsBlock(commitments, { withHeader: false })
        .split('\n')
        .filter(Boolean),
    });

    const chatSlice = [...chatRows]
      .reverse()
      .map((m) => {
        const role =
          m.senderType === 'customer'
            ? 'Customer'
            : m.senderType === 'user'
              ? 'Agent'
              : m.senderType === 'ai'
                ? 'AI'
                : m.senderType;
        return `${role}: ${historyLineText(m)}`;
      })
      .join('\n');

    const customerMessages = chatRows
      .filter((m) => m.senderType === 'customer')
      .map((m) => messageText(m.content, m.metadata as Record<string, any> | null));

    const preFlags = this.preFlagsService.computePreFlags({
      leadState: { extractedData: leadState.extractedData || {} },
      customerMessages,
      lastOutboundIsHolding: false,
    });

    const parsed = await this.callGuidanceModel(
      params.organizationId,
      instruction,
      leadState,
      chatSlice,
      preFlags,
      background,
    );

    const fixes: ArbiterStateFixes = {
      ...parsed.fixes,
      adminHint: parsed.fixes.adminHint?.trim() || instruction,
    };

    await this.stateCorrection.applyFixes(params.leadId, fixes);

    if (params.recordFeedbackMessage !== false && lead.conversationId) {
      const [feedbackMsg] = await this.db.db
        .insert(messages)
        .values({
          organizationId: params.organizationId,
          conversationId: lead.conversationId,
          senderType: 'system',
          content: `[AGENT FEEDBACK]: ${instruction}`,
          isInternal: true,
          metadata: {
            addedByUserId: params.performedById || null,
            source: 'agent_guidance',
          },
        })
        .returning();

      if (feedbackMsg) {
        const clientMessage = this.storage.hydrateMessageForClient(feedbackMsg);
        this.realtimeGateway.emitConversationEvent(
          params.organizationId,
          lead.conversationId,
          'message_created',
          {
            conversationId: lead.conversationId,
            message: clientMessage,
          },
        );
      }
    }

    this.logger.log(
      `[AgentGuidance] Applied instruction for lead ${params.leadId}`,
    );

    return {
      success: true,
      message: 'State corrected from agent guidance',
      fixesApplied: fixes,
      reasoning: parsed.reasoning,
    };
  }

  private async callGuidanceModel(
    organizationId: string,
    instruction: string,
    leadState: Record<string, unknown>,
    chatSlice: string,
    preFlags: unknown[],
    background = '',
  ): Promise<AgentGuidanceModelOutput> {
    const schema = {
      type: 'object',
      properties: {
        fixes: {
          type: 'object',
          properties: {
            extractedData: { type: 'object' },
            adminHint: { type: 'string' },
          },
          required: ['adminHint'],
        },
        evidence: { type: 'array', items: { type: 'string' } },
        reasoning: { type: 'string' },
      },
      required: ['fixes', 'evidence', 'reasoning'],
    };

    const systemPrompt = `You are a lead State Correction assistant for Leadhood. An agent or owner describes what went wrong in plain language.
Convert their instruction into structured fixes for the sales AI engine.

RULES:
- Fix extractedData field mismatches when the agent identifies wrong values
- adminHint must be a concise instruction for the sales AI on resume
- Do NOT escalate — your job is to fix state so AI can continue
- Cite customer message quotes in evidence when relevant
- The BACKGROUND (summary, team notes, open work) is context to judge the instruction by; never quote it to the customer.`;

    const prompt = `AGENT INSTRUCTION:
"${instruction}"

LEAD STATE:
${JSON.stringify({ extractedData: leadState.extractedData }, null, 2)}

PRE-FLAGS:
${JSON.stringify(preFlags, null, 2)}

${background ? `${background}\n\n` : ''}CHAT:
${chatSlice || '(no messages)'}`;

    const result =
      await this.aiCore.generateStructured<AgentGuidanceModelOutput>(
        organizationId,
        'agent_guidance',
        prompt,
        schema,
        systemPrompt,
        'high',
      );

    if (!result?.fixes) {
      throw new BadRequestException('Guidance model returned no fixes');
    }

    return result;
  }
}
