import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { ContextBuilderService } from '../../ai/services/context-builder.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { stripChatEmojis } from '../../inbox/utils/chat-emoji.util.js';
import { isPlatformSenderId } from '../../leads/utils/phone.util.js';
import { WhatsappTemplateSendService } from '../../evolution/services/whatsapp-template-send.service.js';
import { WhatsappTemplatesService } from '../../evolution/services/whatsapp-templates.service.js';
import {
  cleanOpener,
  fallbackWhatsappOpener,
  whatsappOpenerSystemPrompt,
  whatsappOpenerUserPrompt,
} from './comment-ai-reply.util.js';
import {
  SOCIAL_PHONE_CAPTURED,
  type SocialPhoneCapturedEvent,
} from './social-comment.events.js';
import { SocialCommentsService } from './social-comments.service.js';

const OPENER_OP = 'social_whatsapp_opener';

export type HandoffOutcome =
  | 'sent'
  | 'off'
  | 'already_sent'
  | 'no_lead'
  | 'no_phone'
  | 'not_social_chat'
  | 'number_not_connected'
  | 'template_not_ready'
  | 'failed';

/** DoubleTick template still with Meta: try again this often, for about a day. */
const TEMPLATE_RETRY_MS = 2 * 60 * 60 * 1000;
const TEMPLATE_MAX_TRIES = 12;

/**
 * Instagram / Facebook chat → WhatsApp. Once the customer's number is on the lead, the first
 * WhatsApp message goes from the number picked in comment settings; the inbox's social→WhatsApp
 * bridge moves the chat onto that phone, and the AI on that number carries on the sale.
 */
@Injectable()
export class SocialWhatsappHandoffService {
  private readonly logger = new Logger(SocialWhatsappHandoffService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly comments: SocialCommentsService,
    @Inject(forwardRef(() => InboxService))
    private readonly inbox: InboxService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ContextBuilderService))
    private readonly contextBuilder: ContextBuilderService,
    @Inject(forwardRef(() => WhatsappTemplatesService))
    private readonly templates: WhatsappTemplatesService,
    @Inject(forwardRef(() => WhatsappTemplateSendService))
    private readonly templateSend: WhatsappTemplateSendService,
  ) {}

  private get db() {
    return this.database.db;
  }

  @OnEvent(SOCIAL_PHONE_CAPTURED, { async: true })
  async onPhoneCaptured(event: SocialPhoneCapturedEvent): Promise<void> {
    try {
      await this.comments.queueWhatsappHandoff(event);
    } catch (err) {
      this.logger.warn(
        `WhatsApp hand-off for lead ${event.leadId} not queued: ${(err as Error).message}`,
      );
    }
  }

  async run(
    event: SocialPhoneCapturedEvent & { tries?: number },
  ): Promise<HandoffOutcome> {
    const { organizationId, leadId } = event;
    const settings = await this.comments.getSettings(organizationId);
    const instanceId = settings.whatsappHandoff.instanceId;
    if (!settings.whatsappHandoff.enabled || !instanceId) return 'off';

    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        phone: leads.phone,
        customerData: leads.customerData,
      })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      );
    if (!lead) return 'no_lead';
    if (!lead.phone || isPlatformSenderId(lead.phone)) return 'no_phone';
    const done = (lead.customerData as Record<string, unknown> | null)
      ?.whatsappHandoff as { sentAt?: string } | undefined;
    if (done?.sentAt) return 'already_sent';

    const [conv] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, event.conversationId),
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
        ),
      );
    // Already a phone chat (merged earlier, or the customer wrote on WhatsApp first).
    if (!conv || !isPlatformSenderId(conv.customerPhone)) {
      return 'not_social_chat';
    }

    let instance;
    try {
      instance = await this.comments.assertHandoffInstance(
        organizationId,
        instanceId,
      );
    } catch {
      return 'number_not_connected';
    }
    if (instance.status !== 'CONNECTED' || !instance.providerInstanceId) {
      this.logger.warn(
        `WhatsApp hand-off for lead ${leadId} skipped: number ${instance.name} is ${instance.status}`,
      );
      return 'number_not_connected';
    }

    const channel = await this.chatChannel(conv.id);

    // DoubleTick (official API): a new contact can only get an approved template. The template
    // was made once when the number was picked in settings; until Meta approves it, wait.
    const isDoubletick =
      instance.provider === 'doubletick' || instance.provider === 'meta_cloud';
    let templateId: string | null = null;
    if (isDoubletick) {
      templateId = settings.whatsappHandoff.templateId;
      const template = templateId
        ? await this.templates.get(organizationId, templateId).catch(() => null)
        : null;
      if (!template || template.status !== 'APPROVED') {
        const tries = (event.tries ?? 0) + 1;
        if (template?.status !== 'REJECTED' && tries < TEMPLATE_MAX_TRIES) {
          await this.comments.queueWhatsappHandoff(
            { organizationId, leadId, conversationId: conv.id, tries },
            TEMPLATE_RETRY_MS,
          );
        }
        this.logger.warn(
          `WhatsApp hand-off for lead ${leadId} waits: template ${template?.name || 'missing'} is ${template?.status || 'missing'} (try ${tries})`,
        );
        return 'template_not_ready';
      }
    }
    const text = isDoubletick
      ? ''
      : await this.opener(organizationId, {
          channel,
          customerName: lead.name,
          conversationId: conv.id,
        });

    // Mark first, so a retry never sends a second opener.
    await this.db
      .update(leads)
      .set({
        customerData: sql`jsonb_set(coalesce(${leads.customerData}, '{}'::jsonb), '{whatsappHandoff}', ${JSON.stringify(
          {
            sentAt: new Date().toISOString(),
            instanceId,
            from: channel,
          },
        )}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, leadId));

    try {
      if (isDoubletick && templateId) {
        await this.templateSend.send({
          organizationId,
          userId: 'system',
          conversationId: conv.id,
          templateId,
          extraMetadata: { source: 'social_whatsapp_handoff' },
        });
      } else {
        await this.inbox.sendMessage(
          organizationId,
          'system',
          conv.id,
          text,
          { source: 'social_whatsapp_handoff', channel: 'whatsapp' },
          instance.providerInstanceId,
        );
      }
      this.logger.log(
        `Lead ${leadId}: ${channel} chat moved to WhatsApp (${instance.name})`,
      );
      return 'sent';
    } catch (err) {
      this.logger.warn(
        `WhatsApp hand-off for lead ${leadId} failed: ${(err as Error).message}`,
      );
      await this.db
        .update(leads)
        .set({
          customerData: sql`jsonb_set(coalesce(${leads.customerData}, '{}'::jsonb), '{whatsappHandoff}', ${JSON.stringify(
            {
              failedAt: new Date().toISOString(),
              error: (err as Error).message.slice(0, 300),
              instanceId,
            },
          )}::jsonb)`,
        })
        .where(eq(leads.id, leadId));
      return 'failed';
    }
  }

  private async chatChannel(
    conversationId: string,
  ): Promise<'instagram' | 'messenger'> {
    const [last] = await this.db
      .select({ channel: sql<string | null>`${messages.metadata}->>'channel'` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`${messages.metadata}->>'channel' in ('instagram','messenger')`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return last?.channel === 'messenger' ? 'messenger' : 'instagram';
  }

  private async opener(
    organizationId: string,
    params: {
      channel: 'instagram' | 'messenger';
      customerName: string | null;
      conversationId: string;
    },
  ): Promise<string> {
    const ctx = await this.contextBuilder.buildContext(organizationId);
    const companyName = ctx.businessProfile?.companyName || 'our company';
    const business = {
      agentName: ctx.agentIdentity?.name || companyName,
      persona: ctx.agentIdentity?.persona,
      toneOfVoice: ctx.agentIdentity?.toneOfVoice,
      companyName,
      industry: ctx.businessProfile?.industry,
      description: ctx.businessProfile?.description,
    };
    const fallback = fallbackWhatsappOpener({
      customerName: params.customerName,
      agentName: business.agentName,
      companyName,
      channel: params.channel,
    });
    try {
      const rows = await this.db
        .select({
          senderType: messages.senderType,
          content: messages.content,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, params.conversationId),
            eq(messages.isInternal, false),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(12);
      const res = await this.aiCore.generateStructured<{ message: string }>(
        organizationId,
        OPENER_OP,
        whatsappOpenerUserPrompt({
          channel: params.channel,
          customerName: params.customerName,
          chat: rows.reverse().map((m) => ({
            fromCustomer: m.senderType === 'customer',
            text: m.content || '',
          })),
        }),
        {
          type: 'object',
          properties: { message: { type: 'string' } },
          required: ['message'],
        },
        whatsappOpenerSystemPrompt(business),
        'low',
      );
      const text = cleanOpener(stripChatEmojis(res?.message || ''));
      return text || fallback;
    } catch (err) {
      this.logger.warn(
        `WhatsApp opener AI failed, using the plain one: ${(err as Error).message}`,
      );
      return fallback;
    }
  }
}
