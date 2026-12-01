import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import { customers } from '../../../core/database/schema/customers.js';
import { leadProducts, leads } from '../../../core/database/schema/leads.js';
import { products } from '../../../core/database/schema/products.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { users } from '../../../core/database/schema/users.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import type { RequestScope } from '../../../core/auth/rbac/scope.util.js';
import { InboxService } from '../../inbox/inbox.service.js';
import type { DoubletickTemplateHeader } from '../utils/doubletick-template-header.util.js';
import {
  fillTemplateBody,
  renderTemplateValues,
  UNFILLED_TEMPLATE_VALUE,
  unsafeTemplateTextReason,
  usableCustomerName,
  type WhatsappTemplateVariableContext,
} from '../utils/whatsapp-template.util.js';
import { WhatsappTemplatesService, type WhatsappTemplateRow } from './whatsapp-templates.service.js';

/** Official WhatsApp customer-service window. */
export const WHATSAPP_SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

export type TemplateSendInput = {
  organizationId: string;
  /** 'system' for follow-ups. */
  userId: string;
  conversationId: string;
  templateId: string;
  /** Agent-typed values per variable name; anything missing comes from the lead. */
  values?: Record<string, string>;
  scope?: RequestScope;
  isFollowup?: boolean;
  decisionTrace?: Record<string, unknown>;
  /** More message metadata (e.g. the missed-task fallback tag). */
  extraMetadata?: Record<string, unknown>;
};

/**
 * Sends an approved official template (DoubleTick or WhatsApp Cloud API) into a CRM conversation (inbox picker, window-closed
 * follow-ups, MCP). Variables are filled from the lead; the inbox shows the filled text.
 */
@Injectable()
export class WhatsappTemplateSendService {
  private readonly logger = new Logger(WhatsappTemplateSendService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly templates: WhatsappTemplatesService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
  ) {}

  /** Lead data for template variables, from the conversation's latest lead. */
  async variableContext(
    organizationId: string,
    conversationId: string,
  ): Promise<WhatsappTemplateVariableContext> {
    const [row] = await this.db.db
      .select({
        leadId: leads.id,
        leadName: leads.name,
        company: leads.company,
        agentName: users.name,
        contactName: customers.name,
      })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.conversationId, conversations.id), eq(leads.organizationId, organizationId)),
      )
      .leftJoin(users, eq(users.id, leads.assignedUserId))
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId)))
      .orderBy(desc(leads.isOpen), desc(leads.createdAt))
      .limit(1);

    let product: string | null = null;
    if (row?.leadId) {
      const [p] = await this.db.db
        .select({ name: products.name })
        .from(leadProducts)
        .innerJoin(products, eq(products.id, leadProducts.productId))
        .where(eq(leadProducts.leadId, row.leadId))
        .orderBy(desc(leadProducts.createdAt))
        .limit(1);
      product = p?.name || null;
    }
    const [org] = await this.db.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);

    const customerName = usableCustomerName(row?.leadName) || usableCustomerName(row?.contactName);
    return {
      customer_name: customerName,
      first_name: customerName ? customerName.split(/\s+/)[0] : null,
      company: row?.company || null,
      product,
      agent_name: row?.agentName || null,
      business_name: org?.name || null,
    };
  }

  /** Is the 24h window open (customer wrote in the last 24h)? */
  async windowStatus(organizationId: string, conversationId: string) {
    const [last] = await this.db.db
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const lastCustomerAt = last?.createdAt || null;
    const open = !!lastCustomerAt && Date.now() - lastCustomerAt.getTime() < WHATSAPP_SESSION_WINDOW_MS;
    return {
      open,
      lastCustomerAt,
      closesAt: lastCustomerAt ? new Date(lastCustomerAt.getTime() + WHATSAPP_SESSION_WINDOW_MS) : null,
    };
  }

  /** The DoubleTick number this conversation last used (template sends go from it). */
  async doubletickInstanceForConversation(organizationId: string, conversationId: string) {
    const [last] = await this.db.db
      .select({ providerInstanceId: sql<string>`${messages.metadata}->>'providerInstanceId'` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`${messages.metadata}->>'providerInstanceId' IS NOT NULL`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (!last?.providerInstanceId) return null;
    const [inst] = await this.db.db
      .select({ id: whatsappInstances.id, providerInstanceId: whatsappInstances.providerInstanceId })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, organizationId),
          eq(whatsappInstances.providerInstanceId, last.providerInstanceId),
          inArray(whatsappInstances.provider, ['doubletick', 'meta_cloud']),
        ),
      )
      .limit(1);
    return inst || null;
  }

  /** Filled values + text without sending (inbox preview, follow-up dry runs). */
  async preview(
    organizationId: string,
    conversationId: string,
    template: WhatsappTemplateRow,
    overrides: Record<string, string> = {},
  ) {
    const ctx = await this.variableContext(organizationId, conversationId);
    const { productFallback } = await this.templates.getProductFallback(organizationId);
    const rendered = renderTemplateValues(
      template.bodyVariables,
      template.variableMap || {},
      ctx,
      template.bodyText,
      productFallback,
    );
    const values = template.bodyVariables.map((v, i) => {
      const typed = String(overrides[v] ?? '').trim();
      return typed || rendered.values[i];
    });
    const fallbacks = rendered.fallbacks.filter((v) => !String(overrides[v] ?? '').trim());
    // Variables nobody mapped or typed ({{2}} = a visit date): shown as {{2}}, never sent.
    const missing = template.bodyVariables.filter((_, i) => values[i] === UNFILLED_TEMPLATE_VALUE);
    const text = fillTemplateBody(
      template.bodyText,
      template.bodyVariables,
      values.map((v) => (v === UNFILLED_TEMPLATE_VALUE ? (undefined as unknown as string) : v)),
    );
    return {
      values,
      fallbacks,
      /** Variables with no value: the person must type them (send is refused until then). */
      missing,
      text,
      /** Set when the send would be skipped (see unsafeTemplateTextReason). */
      blockedReason: unsafeTemplateTextReason(text, template.bodyText),
    };
  }

  private headerFor(template: WhatsappTemplateRow): DoubletickTemplateHeader | undefined {
    const format = template.headerFormat;
    if (!format || format === 'TEXT') return undefined;
    if (!template.headerMediaUrl) {
      throw new BadRequestException(
        `Template "${template.name}" has a ${format.toLowerCase()} header — set its media link first`,
      );
    }
    return {
      type: format as DoubletickTemplateHeader['type'],
      mediaUrl: template.headerMediaUrl,
    };
  }

  async send(input: TemplateSendInput) {
    const template = await this.templates.get(input.organizationId, input.templateId);
    if (template.status !== 'APPROVED') {
      throw new BadRequestException(`Template "${template.name}" is ${template.status}, not approved yet`);
    }
    const [instance] = await this.db.db
      .select({ providerInstanceId: whatsappInstances.providerInstanceId })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.id, template.whatsappInstanceId))
      .limit(1);
    if (!instance?.providerInstanceId) {
      throw new BadRequestException('The template’s WhatsApp number is not connected');
    }

    const header = this.headerFor(template);
    const { values, fallbacks, missing, text, blockedReason } = await this.preview(
      input.organizationId,
      input.conversationId,
      template,
      input.values,
    );
    if (missing.length) {
      throw new BadRequestException(
        `Template "${template.name}" needs a value for ${missing.map((v) => `{{${v}}}`).join(', ')}. ` +
          'Type it before sending, or map the variable in Settings → WhatsApp → Templates.',
      );
    }
    // Final guard (31 Oct 2026): "your requirement", "requirement requirement", "[Name]" or
    // "nullxnull" from the filled values → skip this recipient, never send it.
    if (blockedReason) {
      this.logger.warn(
        `Template ${template.name} skipped for conversation ${input.conversationId}: text would contain "${blockedReason}"`,
      );
      throw new BadRequestException(
        `Template "${template.name}" skipped: the filled text would contain "${blockedReason}". Fix the lead's name / product or the template variables.`,
      );
    }
    const content = [template.headerFormat === 'TEXT' ? template.headerText : null, text, template.footerText]
      .filter((p) => p && String(p).trim())
      .join('\n\n');

    const message = await this.inboxService.sendMessage(
      input.organizationId,
      input.userId,
      input.conversationId,
      content,
      {
        templateName: template.name,
        templateLanguage: template.language,
        templateBodyVars: values,
        ...(header ? { templateHeader: header } : {}),
        whatsappTemplateId: template.id,
        templatePurpose: template.purpose,
        ...(input.isFollowup ? { isFollowup: true } : {}),
        ...(input.decisionTrace ? { decisionTrace: input.decisionTrace } : {}),
        ...(input.extraMetadata || {}),
      },
      instance.providerInstanceId,
      input.scope,
    );
    this.logger.log(
      `Template ${template.name} queued for conversation ${input.conversationId}` +
        (fallbacks.length ? ` (fallback values for ${fallbacks.join(', ')})` : ''),
    );
    return { message, templateName: template.name, values, fallbacks, text: content };
  }
}
