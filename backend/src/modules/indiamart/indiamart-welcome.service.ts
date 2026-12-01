import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations, messages } from '../../core/database/schema/conversations.js';
import { toWhatsappPhone } from './indiamart-payload.mapper.js';
import { indiamartLeads } from '../../core/database/schema/indiamart.js';
import { leads } from '../../core/database/schema/leads.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { InboxService } from '../inbox/inbox.service.js';

type ConnectionRow = {
  welcomeEnabled: boolean;
  welcomeWhatsappInstanceId: string | null;
  welcomeMessageText: string | null;
  welcomeTemplateName: string | null;
  welcomeTemplateLanguage: string | null;
  welcomeTemplateBodyVars: string[] | null;
};

type MappedLead = {
  name: string;
  productName: string | null;
  customerData: Record<string, any>;
};

/**
 * Product words for {{product}}. A "Buyer Call" (type P) has no product name, only IndiaMART's
 * category (mcatName), so use that before the generic fallback.
 */
export function welcomeProductName(mapped: MappedLead): string {
  const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return (
    pick(mapped.productName) ||
    pick(mapped.customerData?.productName) ||
    pick(mapped.customerData?.mcatName) ||
    'your enquiry'
  );
}

/** Two enquiries from one buyer within this window get one welcome. */
export const WELCOME_REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Failed welcomes younger than this are retried; older ones are left alone. */
export const WELCOME_RETRY_WINDOW_MS = 6 * 60 * 60 * 1000;
export const WELCOME_MAX_RETRIES = 3;

/** What a failed welcome's delivery error means for a retry. */
export function classifyWelcomeFailure(error: string | null | undefined): 'transient' | 'not_on_whatsapp' | 'other' {
  const e = String(error || '');
  if (/not (exist|registered|on) (on )?whatsapp|does not exist on whatsapp|not a whatsapp/i.test(e)) return 'not_on_whatsapp';
  if (/status code 5\d\d|\b5\d\d\b|timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|network|connection closed/i.test(e)) {
    return 'transient';
  }
  return 'other';
}

@Injectable()
export class IndiamartWelcomeService {
  private readonly logger = new Logger(IndiamartWelcomeService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly inboxService: InboxService,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
  ) {}

  applyPlaceholders(template: string, mapped: MappedLead): string {
    return template
      .replace(/\{\{\s*name\s*\}\}/gi, mapped.name || 'there')
      .replace(/\{\{\s*product\s*\}\}/gi, welcomeProductName(mapped));
  }

  async maybeSendWelcome(params: {
    organizationId: string;
    connection: ConnectionRow;
    leadId: string | null;
    conversationId: string | null;
    phone: string | null;
    mapped: MappedLead;
    indiamartLeadId: string;
  }): Promise<string> {
    const {
      organizationId,
      connection,
      conversationId,
      phone,
      mapped,
      indiamartLeadId,
    } = params;

    if (!connection.welcomeEnabled) {
      return 'skipped';
    }
    if (!phone || !conversationId) {
      await this.setWelcomeStatus(
        indiamartLeadId,
        'skipped',
        'missing_phone_or_conversation',
      );
      return 'skipped';
    }
    // A second enquiry (e.g. a W enquiry and a P buyer call minutes apart) already got a welcome.
    const [recentWelcome] = await this.databaseService.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`${messages.metadata}->>'source' = 'indiamart_welcome'`,
          gte(messages.createdAt, new Date(Date.now() - WELCOME_REPEAT_WINDOW_MS)),
        ),
      )
      .limit(1);
    if (recentWelcome) {
      await this.setWelcomeStatus(indiamartLeadId, 'skipped', 'welcomed_recently');
      return 'skipped';
    }

    if (!connection.welcomeWhatsappInstanceId) {
      await this.setWelcomeStatus(
        indiamartLeadId,
        'skipped',
        'no_whatsapp_instance',
      );
      return 'skipped';
    }

    const [instance] = await this.databaseService.db
      .select()
      .from(whatsappInstances)
      .where(eq(whatsappInstances.id, connection.welcomeWhatsappInstanceId))
      .limit(1);

    if (!instance || instance.organizationId !== organizationId) {
      await this.setWelcomeStatus(
        indiamartLeadId,
        'failed',
        'whatsapp_instance_not_found',
      );
      return 'failed';
    }

    if (instance.status !== 'CONNECTED') {
      await this.setWelcomeStatus(
        indiamartLeadId,
        'failed',
        `instance_status_${instance.status}`,
      );
      return 'failed';
    }

    // Official numbers (DoubleTick, WhatsApp Cloud API): a new contact only gets an approved template.
    const isDoubletick =
      instance.provider === 'doubletick' || instance.provider === 'meta_cloud';

    try {
      if (isDoubletick) {
        await this.queueDoubletickWelcome({
          organizationId,
          instance,
          conversationId,
          phone,
          connection,
          mapped,
        });
      } else {
        const text = this.applyPlaceholders(
          connection.welcomeMessageText ||
            'Hi {{name}}, thanks for your enquiry on IndiaMART about {{product}}. How can we help you?',
          mapped,
        );
        await this.inboxService.sendMessage(
          organizationId,
          'system',
          conversationId,
          text,
          {
            source: 'indiamart_welcome',
            isFollowup: true,
            channel: 'whatsapp',
          },
          instance.providerInstanceId,
        );
      }

      await this.setWelcomeStatus(indiamartLeadId, 'queued', null);
      return 'queued';
    } catch (err: any) {
      this.logger.error(
        `Welcome send failed for IndiaMART lead ${indiamartLeadId}: ${err.message}`,
      );
      await this.setWelcomeStatus(
        indiamartLeadId,
        'failed',
        err.message?.slice(0, 2000) || 'send_failed',
      );
      return 'failed';
    }
  }

  private async queueDoubletickWelcome(params: {
    organizationId: string;
    instance: typeof whatsappInstances.$inferSelect;
    conversationId: string;
    phone: string;
    connection: ConnectionRow;
    mapped: MappedLead;
  }) {
    const {
      organizationId,
      instance,
      conversationId,
      phone,
      connection,
      mapped,
    } = params;

    const templateName = connection.welcomeTemplateName;
    if (!templateName) {
      throw new Error('The welcome message on an official WhatsApp number needs a template name');
    }

    const language = connection.welcomeTemplateLanguage || 'en';
    const bodyVars = (connection.welcomeTemplateBodyVars || []).map((v) =>
      this.applyPlaceholders(String(v), mapped),
    );

    const displayText =
      `[Template: ${templateName}] ${bodyVars.join(' | ')}`.trim();

    const [row] = await this.databaseService.db.insert(messages).values({
      organizationId,
      conversationId,
      senderType: 'user',
      content: displayText,
      isInternal: false,
      metadata: {
        sentBy: 'system',
        source: 'indiamart_welcome',
        channel: 'whatsapp',
        providerInstanceId: instance.providerInstanceId,
        isFollowup: true,
        templateName,
        templateLanguage: language,
        templateBodyVars: bodyVars,
      },
    }).returning({ id: messages.id });

    await this.outboundQueue.add('send-message', {
      // The saved row: the sender writes sent / failed and the provider id on it, so delivery
      // receipts reach the inbox (without it the welcome stayed status-less forever).
      crmMessageId: row?.id,
      providerInstanceId: instance.providerInstanceId,
      to: phone,
      type: 'template',
      channel: 'whatsapp',
      // Cloud API numbers are routed by their saved row; no key travels in the job.
      ...(instance.provider === 'doubletick'
        ? { provider: 'doubletick', apiKey: instance.metadata }
        : {}),
      isAutomated: true,
      isFollowup: true,
      allowWhilePaused: true,
      conversationId,
      organizationId,
      templateName,
      templateLanguage: language,
      templateBodyVars: bodyVars,
      whatsappInstanceId: instance.id,
    });
  }

  /**
   * The welcome did not go out (number disconnected, send error), so the customer
   * heard nothing and the AI never starts the chat. Give the lead's owner a call task
   * so the enquiry is not left silent. Skips when the lead has no owner or already
   * has an open task.
   */
  async createCallTaskForFailedWelcome(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    mapped: MappedLead;
    reason: string | null;
  }): Promise<string | null> {
    const db = this.databaseService.db;
    const [lead] = await db
      .select({ assignedUserId: leads.assignedUserId, phone: leads.phone })
      .from(leads)
      .where(eq(leads.id, params.leadId))
      .limit(1);
    if (!lead?.assignedUserId) return null;

    const [open] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(
        and(
          eq(tasks.leadId, params.leadId),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          isNull(tasks.deletedAt),
        ),
      )
      .limit(1);
    if (open) return null;

    const product =
      params.mapped.productName ||
      params.mapped.customerData?.productName ||
      'their enquiry';
    const [task] = await db
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        conversationId: params.conversationId,
        assignedToId: lead.assignedUserId,
        title: `Call IndiaMART lead: ${params.mapped.name || lead.phone || 'customer'} (${product})`.slice(0, 255),
        description: [
          `IndiaMART enquiry for ${product}. The WhatsApp welcome could not be sent${params.reason ? ` (${params.reason})` : ''}, so the customer has not heard from us.`,
          'Call now: confirm quantity, delivery city and timeline, share the rate range, and fix a video call or visit.',
        ].join('\n'),
        status: 'todo',
        priority: 'high',
        taskType: 'human_owned_follow_up',
        source: 'indiamart_welcome_failed',
        dueAt: new Date(Date.now() + 60 * 60 * 1000),
        metadata: { reason: params.reason },
      })
      .returning({ id: tasks.id });
    return task?.id ?? null;
  }

  /**
   * Welcomes that failed after they were queued (the send itself errored on WhatsApp's side):
   * - a passing error (5xx, timeout, network) is sent again, at most WELCOME_MAX_RETRIES times,
   *   on the same message row (no second bubble in the inbox);
   * - "not on WhatsApp" with IndiaMART's second mobile number: the chat and lead move to that
   *   number (the first one is kept in customerData.mobilePrimary) and the welcome goes again;
   * - otherwise the lead's owner gets a call task.
   * Runs from the IndiaMART scanner every 5 minutes; only welcomes from the last 6 hours.
   */
  async retryFailedWelcomes(): Promise<{ retried: number; movedToAlt: number; tasks: number }> {
    const db = this.databaseService.db;
    const out = { retried: 0, movedToAlt: 0, tasks: 0 };
    const rows = await db
      .select({
        id: messages.id,
        organizationId: messages.organizationId,
        conversationId: messages.conversationId,
        metadata: messages.metadata,
      })
      .from(messages)
      .where(
        and(
          sql`${messages.metadata}->>'source' = 'indiamart_welcome'`,
          sql`${messages.metadata}->>'deliveryStatus' = 'failed'`,
          sql`coalesce(${messages.metadata}->>'welcomeRetryDone', '') = ''`,
          gte(messages.createdAt, new Date(Date.now() - WELCOME_RETRY_WINDOW_MS)),
          isNull(messages.deletedAt),
        ),
      )
      .limit(50);

    for (const row of rows) {
      const meta = { ...((row.metadata as Record<string, unknown>) || {}) };
      const error = String(meta.deliveryError || '');
      const tries = Number(meta.welcomeRetries || 0);
      try {
        const kind = classifyWelcomeFailure(error);
        if (kind === 'transient' && tries < WELCOME_MAX_RETRIES) {
          await this.patchMeta(row.id, { welcomeRetries: tries + 1 });
          await this.inboxService.retryFailedMessage(row.organizationId, 'system', row.conversationId, row.id);
          out.retried += 1;
          continue;
        }
        if (kind === 'not_on_whatsapp' && !meta.welcomeAltTried) {
          await this.patchMeta(row.id, { welcomeAltTried: true });
          if (await this.moveChatToAltNumber(row.organizationId, row.conversationId)) {
            await this.inboxService.retryFailedMessage(row.organizationId, 'system', row.conversationId, row.id);
            out.movedToAlt += 1;
            continue;
          }
        }
        // Out of retries, or no second number: hand it to the lead's owner once.
        await this.patchMeta(row.id, { welcomeRetryDone: true });
        const [lead] = await db
          .select({ id: leads.id, name: leads.name, customerData: leads.customerData })
          .from(leads)
          .where(and(eq(leads.conversationId, row.conversationId), isNull(leads.deletedAt)))
          .limit(1);
        if (lead) {
          const cd = (lead.customerData as Record<string, any>) || {};
          const task = await this.createCallTaskForFailedWelcome({
            organizationId: row.organizationId,
            leadId: lead.id,
            conversationId: row.conversationId,
            mapped: { name: lead.name || '', productName: cd.productName ?? null, customerData: cd },
            reason: error || 'send_failed',
          });
          if (task) out.tasks += 1;
        }
      } catch (err: any) {
        this.logger.warn(`IndiaMART welcome retry for message ${row.id} failed: ${err?.message || err}`);
        await this.patchMeta(row.id, { welcomeRetryDone: true }).catch(() => undefined);
      }
    }
    return out;
  }

  /** Point the chat and its lead at IndiaMART's second mobile. False when there is none to use. */
  private async moveChatToAltNumber(organizationId: string, conversationId: string): Promise<boolean> {
    const db = this.databaseService.db;
    const [conv] = await db
      .select({ customerPhone: conversations.customerPhone })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    const [lead] = await db
      .select({ id: leads.id, customerData: leads.customerData })
      .from(leads)
      .where(and(eq(leads.conversationId, conversationId), isNull(leads.deletedAt)))
      .limit(1);
    const cd = ((lead?.customerData as Record<string, any>) || {}) as Record<string, any>;
    const alt = toWhatsappPhone(cd.mobileAlt ? String(cd.mobileAlt) : null);
    if (!conv || !lead || !alt || alt === conv.customerPhone) return false;

    // Another chat already uses that number: do not merge chats here.
    const [taken] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.customerPhone, alt),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (taken) return false;

    await db
      .update(conversations)
      .set({ customerPhone: alt, updatedAt: new Date() })
      .where(eq(conversations.id, conversationId));
    await db
      .update(leads)
      .set({
        phone: alt,
        customerData: { ...cd, mobilePrimary: conv.customerPhone },
        updatedAt: new Date(),
      })
      .where(eq(leads.id, lead.id));
    return true;
  }

  private async patchMeta(messageId: string, patch: Record<string, unknown>) {
    await this.databaseService.db
      .update(messages)
      .set({
        metadata: sql`coalesce(${messages.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, messageId));
  }

  private async setWelcomeStatus(
    indiamartLeadId: string,
    status: string,
    error: string | null,
  ) {
    await this.databaseService.db
      .update(indiamartLeads)
      .set({
        welcomeStatus: status,
        welcomeError: error,
      })
      .where(eq(indiamartLeads.id, indiamartLeadId));
  }
}
