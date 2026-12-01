import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { and, desc, eq } from 'drizzle-orm';
import { whatsappOutboundTemplateSends } from '../../core/database/schema/whatsapp_outbound_template_sends.js';
import { messages } from '../../core/database/schema/conversations.js';
import { leadStates } from '../../core/database/schema/leads.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import {
  buildLastOutboundTemplateContext,
  type LastOutboundTemplateContext,
} from '../ai/utils/outbound-template-context.util.js';
import {
  applyBroadcastMaterialSeed,
  seedBroadcastMaterialFacts,
} from '../ai/utils/broadcast-memory-seed.util.js';

export type SimulateTemplateInput = {
  templateName: string;
  templateLanguage?: string;
  whatsappInstanceId?: string;
  bodyText?: string;
};

@Injectable()
export class PlaygroundTemplateSimService {
  private readonly logger = new Logger(PlaygroundTemplateSimService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly whatsappInstances: WhatsappInstancesService,
  ) {}

  async resolveSuggestedBody(
    orgId: string,
    input: {
      templateName: string;
      templateLanguage?: string;
      whatsappInstanceId?: string;
      bodyText?: string;
    },
  ): Promise<{
    bodyText: string | null;
    bodySource: 'override' | 'doubletick' | 'outbound_send' | 'none';
  }> {
    if (typeof input.bodyText === 'string' && input.bodyText.trim()) {
      return { bodyText: input.bodyText.trim(), bodySource: 'override' };
    }

    // 1) Live DoubleTick library
    if (input.whatsappInstanceId) {
      try {
        const dt = await this.whatsappInstances.getTemplatesForInstance(
          orgId,
          input.whatsappInstanceId,
        );
        const list = dt?.templates || [];
        const match = list.find((t: any) => {
          const nameOk =
            String(t.name || '').toLowerCase() ===
            input.templateName.toLowerCase();
          if (!nameOk) return false;
          if (!input.templateLanguage) return true;
          return (
            String(t.language || '').toLowerCase() ===
            input.templateLanguage.toLowerCase()
          );
        });
        if (match?.bodyText && String(match.bodyText).trim()) {
          return {
            bodyText: String(match.bodyText).trim(),
            bodySource: 'doubletick',
          };
        }
      } catch (err: any) {
        this.logger.warn(
          `[PlaygroundTemplateSim] DoubleTick fetch failed for ${input.templateName}: ${err?.message || err}`,
        );
      }
    }

    // 2) Latest saved outbound send for this template name
    const [lastSend] = await this.db.db
      .select()
      .from(whatsappOutboundTemplateSends)
      .where(
        and(
          eq(whatsappOutboundTemplateSends.organizationId, orgId),
          eq(whatsappOutboundTemplateSends.templateName, input.templateName),
        ),
      )
      .orderBy(desc(whatsappOutboundTemplateSends.sentAt))
      .limit(1);

    if (lastSend) {
      const ctx = buildLastOutboundTemplateContext({
        templateName: lastSend.templateName,
        templateLanguage: lastSend.templateLanguage,
        raw: lastSend.raw,
        sentAt: lastSend.sentAt,
        providerMessageId: lastSend.providerMessageId,
      });
      if (ctx.bodyText) {
        return { bodyText: ctx.bodyText, bodySource: 'outbound_send' };
      }
    }

    return { bodyText: null, bodySource: 'none' };
  }

  async buildTemplateContext(
    orgId: string,
    simulate: SimulateTemplateInput,
  ): Promise<{
    templateCtx: LastOutboundTemplateContext;
    bodySource: 'override' | 'doubletick' | 'outbound_send' | 'none';
  }> {
    const resolved = await this.resolveSuggestedBody(orgId, simulate);
    const templateCtx = buildLastOutboundTemplateContext({
      templateName: simulate.templateName,
      templateLanguage: simulate.templateLanguage || null,
      bodyText: resolved.bodyText,
      sentAt: new Date(),
      providerMessageId: `playground_sim_${Date.now()}`,
    });
    return { templateCtx, bodySource: resolved.bodySource };
  }

  async seedLeadForTemplateSim(params: {
    orgId: string;
    leadId: string;
    conversationId: string;
    simulate?: SimulateTemplateInput | null;
  }): Promise<{
    templateCtx: LastOutboundTemplateContext | null;
    bodySource: 'override' | 'doubletick' | 'outbound_send' | 'none' | null;
  }> {
    let templateCtx: LastOutboundTemplateContext | null = null;
    let bodySource:
      'override' | 'doubletick' | 'outbound_send' | 'none' | null = null;

    if (params.simulate?.templateName) {
      const built = await this.buildTemplateContext(
        params.orgId,
        params.simulate,
      );
      templateCtx = built.templateCtx;
      bodySource = built.bodySource;
    }

    let extractedData: Record<string, unknown> = {};
    const runtimeContext: Record<string, unknown> = {};

    if (templateCtx?.templateName) {
      runtimeContext.lastOutboundTemplate = templateCtx;
    }
    if (templateCtx?.templateName) {
      const seed = seedBroadcastMaterialFacts({
        extractedData,
        template: templateCtx,
      });
      if (seed.changed) {
        extractedData = applyBroadcastMaterialSeed(extractedData, seed);
      }
    }

    await this.db.db
      .insert(leadStates)
      .values({ leadId: params.leadId, extractedData, runtimeContext })
      .onConflictDoUpdate({
        target: leadStates.leadId,
        set: { extractedData, runtimeContext },
      });

    if (templateCtx?.templateName) {
      const preview =
        templateCtx.bodyText?.trim() ||
        `(template "${templateCtx.templateName}" — body not available)`;
      await this.db.db.insert(messages).values({
        organizationId: params.orgId,
        conversationId: params.conversationId,
        senderType: 'system',
        // Backdated: customer messages take the webhook's whole-second timestamp, so a reply sent
        // within the same second would otherwise sort BEFORE this note and the AI would skip the
        // turn ("last message is from system"). A real template is always sent before the reply.
        createdAt: new Date(Date.now() - 2000),
        content: `Customer received template "${templateCtx.templateName}":\n${preview}`,
        isInternal: false,
        metadata: {
          playgroundSimulatedTemplate: true,
          templateName: templateCtx.templateName,
          bodySource,
        },
      });
    }

    return { templateCtx, bodySource };
  }

  /**
   * AI Sandbox (§10aw): simulate a template being sent at any point in a running sandbox chat.
   * Unlike seedLeadForTemplateSim this keeps everything the lead already has — it only records the
   * template as the conversation's last outbound template (what Template Offers resolve against)
   * and posts the "Customer received template" note.
   */
  async sendTemplateToSandboxLead(params: {
    orgId: string;
    leadId: string;
    conversationId: string;
    simulate: SimulateTemplateInput;
  }): Promise<{
    templateCtx: LastOutboundTemplateContext;
    bodySource: 'override' | 'doubletick' | 'outbound_send' | 'none';
  }> {
    const { templateCtx, bodySource } = await this.buildTemplateContext(
      params.orgId,
      params.simulate,
    );
    const [state] = await this.db.db
      .select({ runtimeContext: leadStates.runtimeContext })
      .from(leadStates)
      .where(eq(leadStates.leadId, params.leadId))
      .limit(1);
    const runtimeContext = {
      ...((state?.runtimeContext as Record<string, unknown>) || {}),
      lastOutboundTemplate: templateCtx,
    };
    await this.db.db
      .insert(leadStates)
      .values({ leadId: params.leadId, runtimeContext })
      .onConflictDoUpdate({
        target: leadStates.leadId,
        set: { runtimeContext },
      });

    const preview =
      templateCtx.bodyText?.trim() ||
      `(template "${templateCtx.templateName}" — body not available)`;
    await this.db.db.insert(messages).values({
      organizationId: params.orgId,
      conversationId: params.conversationId,
      senderType: 'system',
      // Same backdate as seedLeadForTemplateSim — a real template always precedes the reply.
      createdAt: new Date(Date.now() - 2000),
      content: `Customer received template "${templateCtx.templateName}":\n${preview}`,
      isInternal: false,
      metadata: {
        playgroundSimulatedTemplate: true,
        templateName: templateCtx.templateName,
        bodySource,
      },
    });
    return { templateCtx, bodySource };
  }
}
