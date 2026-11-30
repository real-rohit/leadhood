import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InboxService } from '../inbox.service.js';

/**
 * Whenever a lead is created (web, mobile, MCP, WhatsApp, IndiaMART), or a
 * call is matched to an existing lead later, the calls agents already made
 * to that number — and their stored recordings — move onto the lead.
 */
@Injectable()
export class NonCrmCallLinkListener {
  private readonly logger = new Logger(NonCrmCallLinkListener.name);

  constructor(private readonly inbox: InboxService) {}

  @OnEvent('lead.created', { async: true })
  @OnEvent('call.crm_linked', { async: true })
  async handleLeadCreated(event: { organizationId: string; leadId: string }) {
    try {
      await this.inbox.attachNonCrmCallsToLead(event.organizationId, event.leadId);
    } catch (err: any) {
      this.logger.warn(
        `Attaching earlier calls to lead ${event.leadId} failed: ${err?.message || err}`,
      );
    }
  }
}
