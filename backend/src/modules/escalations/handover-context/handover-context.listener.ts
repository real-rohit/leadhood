import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ASSISTANT_LEAD_HANDOFF_EVENT,
  type AssistantLeadHandoffEvent,
} from '../../assistant/assistant-events.js';
import { HandoverContextService } from './handover-context.service.js';

/** P14: every AI hand-over (inbox.pauseAi emits it once) gets the summary. Never throws into the emitter. */
@Injectable()
export class HandoverContextListener {
  private readonly logger = new Logger(HandoverContextListener.name);
  constructor(private readonly handover: HandoverContextService) {}

  @OnEvent(ASSISTANT_LEAD_HANDOFF_EVENT, { async: true })
  async onHandoff(e: AssistantLeadHandoffEvent): Promise<void> {
    try {
      await this.handover.onHandoff(e);
    } catch (err) {
      this.logger.warn(
        `P14 hand-over context failed for ${e?.conversationId}: ${String((err as Error)?.message || err)}`,
      );
    }
  }
}
