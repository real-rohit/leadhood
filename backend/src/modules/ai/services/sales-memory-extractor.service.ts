import { MEMORY_ROLE_GUIDE } from '../utils/memory-input.util.js';
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AiCoreService } from './ai-core.service.js';
import { AiMemory } from '../../../core/database/schema/leads.js';
import { FollowupsService } from '../../followups/followups.service.js';
import { randomInt } from 'crypto';
import { jitteredDueAtImmediate } from '../../followups/utils/followup-dispatch.util.js';

@Injectable()
export class SalesMemoryExtractorService {
  private readonly logger = new Logger(SalesMemoryExtractorService.name);

  constructor(
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    @InjectQueue('followups') private readonly followupsQueue: Queue,
  ) {}

  async extractSalesMemory(
    organizationId: string,
    leadId: string,
    conversationId: string,
    currentMemory: Partial<AiMemory>,
    unsummarizedMessages: { role: string; content: string }[],
    /**
     * coverageUntil: newest timestamp the run read — becomes last_updated (messages that arrive
     * during the run are summarised next time). trigger: what queued the run — the AI schedules
     * its own next_action follow-up only after an automated follow-up send ('followup', the
     * behaviour prod always had); after a chat / note refresh next_action is only stored in memory.
     */
    opts?: { coverageUntil?: Date; trigger?: 'message' | 'context' | 'followup' },
  ): Promise<Partial<AiMemory>> {
    if (unsummarizedMessages.length === 0) {
      return currentMemory;
    }

    const schema = {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description:
            'Rolling summary of the whole relationship — chat, phone calls and team notes — updated with the new lines',
        },
        competitors: { type: 'array', items: { type: 'string' } },
        objections: {
          type: 'object',
          properties: {
            price: { type: 'string', nullable: true },
            trust: { type: 'string', nullable: true },
            timing: { type: 'string', nullable: true },
          },
        },
        commitments: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Promises OUR side (the business) made to the customer that are STILL OPEN — what we said we would send, do or check and by when. Remove a promise once it was kept, withdrawn or superseded (e.g. the quote was sent, the price was revised, the visit happened). The customer\'s own intentions, demands and plans go in the summary, not here.',
        },
        last_handoff_reason: { type: 'string', nullable: true },
        decision_makers: { type: 'array', items: { type: 'string' } },
        next_action: {
          type: 'string',
          nullable: true,
          description:
            'Internal follow-up action for the agent. Format: "[action]. Reason: [why]". Example: "Send factory visit confirmation. Reason: Customer expressed strong interest but hasn\'t confirmed." This is INTERNAL only and must never be sent to the customer.',
        },
        next_action_delay_minutes: {
          type: 'number',
          nullable: true,
          description:
            'Calculate the exact delay in MINUTES for the next action. If the customer specifies a time (e.g., "5 hours" = 300, "in 20 mins" = 20, "tomorrow" = 1440), calculate the minutes. If the customer didn\'t specify a time, but context implies one (e.g., "by evening", "next week"), estimate the minutes. If a follow-up is needed but no timeframe is obvious, use your best judgement to set a logical delay in minutes (e.g. 1440 for next day).',
        },
        planned_message: {
          type: 'string',
          nullable: true,
          description:
            'REQUIRED when next_action is set. A short, friendly, customer-facing WhatsApp follow-up message to send when the next_action is due. Write it in the same language the customer is using. Must sound natural and helpful — NOT like an internal instruction. Do NOT include "Reason:", internal notes, agent jargon, or emojis. Example: "Hi! Just following up — did you get a chance to review the samples we discussed? Let me know if you have any questions."',
        },
      },
      required: [
        'summary',
        'competitors',
        'objections',
        'commitments',
        'decision_makers',
      ],
      additionalProperties: false,
    };

    const systemPrompt = `You are an expert Sales Memory Extraction AI.
Your task is to read the latest unsummarized messages and the CURRENT sales memory, then return an UPDATED sales memory JSON object.
${MEMORY_ROLE_GUIDE}
Update the rolling summary concisely. Do NOT hallucinate facts, competitors, or budgets if they were not explicitly mentioned.
The new lines are in time order (a later line is newer); when they disagree with CURRENT MEMORY, the newer wins.
"commitments" = only promises OUR side made that are still open. Drop one the moment it was kept, withdrawn or superseded, and drop any entry in CURRENT MEMORY that describes the customer's own wish or demand rather than our promise.

CRITICAL RULE for next_action vs planned_message:
- "next_action" is an INTERNAL instruction for the human agent. It should describe what action needs to happen (e.g. "Share contact number. Reason: Customer asked for a phone call."). This is NEVER sent to the customer.
- "planned_message" is the ACTUAL WhatsApp message that will be sent to the customer automatically at the scheduled time. It MUST be friendly, conversational, and in the same language the customer is using. It must NOT contain internal notes, "Reason:", agent jargon, or emojis. Example: "Hi! Just checking in — did you have any questions about the samples? Happy to help!"
- If next_action involves sharing a contact number or arranging a callback, the planned_message should be a polite message asking the customer to confirm their availability or letting them know someone will reach out — it cannot share any phone number (the AI does not have access to the business phone number).`;

    const prompt = `CURRENT MEMORY:
${JSON.stringify(currentMemory, null, 2)}

NEW UNSUMMARIZED MESSAGES:
${unsummarizedMessages.map((m) => `${m.role}: ${m.content}`).join('\n')}

Output the updated sales memory structured exactly as requested.`;

    try {
      const result = await this.aiCore.generateStructured<Partial<AiMemory>>(
        organizationId,
        'sales_memory_extraction',
        prompt,
        schema,
        systemPrompt,
        'high',
      );

      // Clean result to avoid overwriting existing data with nulls
      const cleanedResult = Object.fromEntries(
        Object.entries(result).filter(
          ([_, v]) => v !== null && v !== undefined,
        ),
      );

      const newMemory = {
        ...currentMemory,
        ...cleanedResult,
        last_updated: (opts?.coverageUntil ?? new Date()).toISOString(),
      };

      // The planned_message is a customer-facing nudge: it is scheduled only after an automated
      // follow-up send (or a legacy job without a trigger). A chat / note refresh 5 min after the
      // customer's burst would otherwise nudge a customer the reply engine just answered.
      const mayScheduleNextAction = (opts?.trigger ?? 'followup') === 'followup';
      if (mayScheduleNextAction && result.next_action && result.next_action.trim()) {
        const hasPending = await this.followupsService.hasPendingFollowup(
          organizationId,
          leadId,
        );
        if (!hasPending) {
          let dueAt: Date;
          if (result.next_action_delay_minutes) {
            // Apply a small random jitter of 0 to 15 minutes to prevent synchronization
            const jitterMinutes = randomInt(0, 16);
            dueAt = new Date();
            dueAt.setMinutes(
              dueAt.getMinutes() +
                result.next_action_delay_minutes +
                jitterMinutes,
            );
          } else {
            dueAt = jitteredDueAtImmediate();
          }

          const followup =
            await this.followupsService.scheduleFollowupWithQueue(
              organizationId,
              {
                leadId,
                conversationId,
                type: 'ai_initiated',
                subject: result.next_action, // Internal label (shown in dashboard "AI Suggests:")
                aiRationale: `AI planned this based on conversation summary: ${result.summary || 'unknown'}`,
                dueAt,
                // planned_message is the actual customer-facing WhatsApp message the worker will send.
                // Falls back to a generic nudge if the AI didn't generate one.
                plannedMessage: (result as any).planned_message || null,
              },
            );

          if (followup) {
            this.logger.log(
              `Scheduled follow-up ${followup.id} due at ${dueAt.toISOString()}`,
            );
          }
        }
      }

      // Strip out temporary execution keys and duplicates to keep leads.aiMemory clean
      const cleanMemory = { ...newMemory };
      delete (cleanMemory as any).budget;
      delete (cleanMemory as any).estimated_value;
      delete (cleanMemory as any).timeline;
      // next_action stays in memory (the lead summary shows it as "Next Action") when this run
      // was not allowed to schedule it; a follow-up-triggered run turns it into the follow-up.
      if (mayScheduleNextAction) delete (cleanMemory as any).next_action;
      delete (cleanMemory as any).next_action_delay_minutes;
      delete (cleanMemory as any).planned_message;

      // Reset follow-up counts if a customer message is present in this new chunk
      const hasCustomerMessage = unsummarizedMessages.some(
        (m) => m.role === 'customer',
      );
      if (hasCustomerMessage) {
        cleanMemory.followup_count = 0;
        // Fresh conversation cycle — allow re-suggesting products on the next silence streak.
        delete (cleanMemory as any).followup_shared_product_ids;
      }

      return cleanMemory;
    } catch (error: any) {
      this.logger.error(
        `Failed to extract sales memory: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }
}
