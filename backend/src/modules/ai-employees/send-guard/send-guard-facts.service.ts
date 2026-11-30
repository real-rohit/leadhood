import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { SendRecipient } from '../contracts.js';
import type { ToolProduct } from '../../ai/utils/sales-guards.util.js';
import { rupeeFiguresIn } from '../../ai/utils/sales-guards.util.js';
import { bannedTermsFromRules } from '../../followups/utils/followup-rule-guard.util.js';
import type { SendLookupKind } from './send-guard-recipients.util.js';
import { hasOptOutLine } from './send-guard-text.util.js';
import type {
  ConversationFacts,
  LeadFacts,
  MessageFacts,
} from './send-guard-rules.util.js';

type Row = Record<string, any>;

const asDate = (v: unknown): Date | null => {
  if (!v) return null;
  const d =
    v instanceof Date
      ? v
      : new Date(typeof v === 'string' || typeof v === 'number' ? v : NaN);
  return Number.isNaN(d.getTime()) ? null : d;
};
const asStrings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

export interface ResolvedRecipient {
  recipient: SendRecipient;
  lead: LeadFacts | null;
  conversation: ConversationFacts | null;
  messages: MessageFacts;
  storedEmails: string[];
  vendor: { id: string; status: string } | null;
  phone: string | null;
  /** providerInstanceId of the chat's last message (the "last-used" number). */
  lastUsedProviderId: string | null;
}

const EMPTY_MESSAGES: MessageFacts = {
  lastCustomerAt: null,
  lastCustomerText: null,
  lastBotAt: null,
  lastHumanAt: null,
  lastHumanBy: null,
  lastOutboundAt: null,
  hasCustomerMessage: false,
};

/**
 * Reads what the customer send guard decides on: the lead, its chat, the chat's message times, the
 * stored addresses, vendor status, org rules and prices. Read-only; every query is scoped to the org.
 */
@Injectable()
export class SendGuardFactsService {
  private readonly logger = new Logger(SendGuardFactsService.name);

  constructor(private readonly database: DatabaseService) {}

  private async rows(q: ReturnType<typeof sql>): Promise<Row[]> {
    const res: unknown = await this.database.db.execute(q);
    return res as Row[];
  }

  /** A follow-up, proforma, comment, outreach task or message → the lead / chat it reaches. */
  async lookup(
    organizationId: string,
    kind: SendLookupKind,
    id: string,
  ): Promise<SendRecipient | null> {
    const org = organizationId;
    let q;
    switch (kind) {
      case 'followup':
        q = sql`SELECT lead_id, conversation_id FROM lead_followups WHERE organization_id = ${org}::uuid AND id = ${id}::uuid`;
        break;
      case 'proforma':
        q = sql`SELECT lead_id, NULL::uuid AS conversation_id FROM proforma_invoices WHERE organization_id = ${org}::uuid AND id = ${id}::uuid`;
        break;
      case 'social_comment':
        q = sql`SELECT lead_id, NULL::uuid AS conversation_id FROM social_comments WHERE organization_id = ${org}::uuid AND id = ${id}::uuid`;
        break;
      case 'vendor_outreach_task':
        q = sql`SELECT lead_id, NULL::uuid AS conversation_id, metadata->>'vendorId' AS vendor_id FROM tasks WHERE organization_id = ${org}::uuid AND id = ${id}::uuid`;
        break;
      case 'trade_deal':
      case 'trade_deal_customer':
        q = sql`SELECT customer_lead_id AS lead_id, customer_conversation_id AS conversation_id FROM trade_deals WHERE organization_id = ${org}::uuid AND id = ${id}::uuid`;
        break;
      case 'trade_deal_vendor':
        q = sql`SELECT d.chosen_vendor_lead_id AS lead_id, NULL::uuid AS conversation_id, (SELECT v.id FROM vendor_profiles v WHERE v.organization_id = d.organization_id AND v.lead_id = d.chosen_vendor_lead_id LIMIT 1) AS vendor_id FROM trade_deals d WHERE d.organization_id = ${org}::uuid AND d.id = ${id}::uuid`;
        break;
      case 'message':
        q = sql`SELECT NULL::uuid AS lead_id, conversation_id FROM messages WHERE organization_id = ${org}::uuid AND id = ${id}::uuid`;
        break;
    }
    try {
      const [r] = await this.rows(q);
      if (!r) return null;
      return {
        leadId: r.lead_id ?? null,
        conversationId: r.conversation_id ?? null,
        vendorId: r.vendor_id ?? null,
      };
    } catch (err: any) {
      this.logger.warn(
        `send guard lookup ${kind} ${id} failed: ${err?.message || err}`,
      );
      return null;
    }
  }

  /** Lead, chat, message times and addresses for one recipient. Unknown ids resolve to nulls. */
  async recipient(
    organizationId: string,
    input: SendRecipient,
  ): Promise<ResolvedRecipient> {
    const org = organizationId;
    let leadId = input.leadId ?? null;
    let conversationId = input.conversationId ?? null;
    let vendor: ResolvedRecipient['vendor'] = null;

    if (input.vendorId) {
      const [v] = await this.rows(
        sql`SELECT id, status, lead_id FROM vendor_profiles WHERE organization_id = ${org}::uuid AND id = ${input.vendorId}::uuid`,
      );
      if (v) {
        vendor = { id: v.id, status: v.status ?? 'active' };
        leadId ??= v.lead_id ?? null;
      }
    }
    // An address with no lead: find the lead (or customer) that stores it.
    if (!leadId && !conversationId && input.email) {
      const [m] = await this.rows(sql`
        SELECT l.id FROM leads l
        LEFT JOIN customers c ON c.id = l.customer_id
        WHERE l.organization_id = ${org}::uuid AND l.deleted_at IS NULL
          AND (lower(l.email) = lower(${input.email}) OR lower(c.email) = lower(${input.email}))
        ORDER BY l.is_open DESC, l.updated_at DESC LIMIT 1
      `);
      leadId = m?.id ?? null;
    }

    let leadRow: Row | undefined;
    if (leadId) {
      [leadRow] = await this.rows(sql`
        SELECT l.id, l.name, l.tags, l.source, l.email, l.phone, l.customer_data, l.deleted_at, l.optin_status,
               l.conversation_id, c.email AS customer_email
        FROM leads l LEFT JOIN customers c ON c.id = l.customer_id
        WHERE l.organization_id = ${org}::uuid AND l.id = ${leadId}::uuid
      `);
      conversationId ??= leadRow?.conversation_id ?? null;
    }

    let convRow: Row | undefined;
    if (conversationId) {
      [convRow] = await this.rows(sql`
        SELECT id, labels, ai_status, ai_pause_reason, ai_paused_by, blocked_at, deleted_at,
               active_lead_id, customer_phone, customer_id
        FROM conversations WHERE organization_id = ${org}::uuid AND id = ${conversationId}::uuid
      `);
      if (convRow && !leadRow && convRow.active_lead_id) {
        [leadRow] = await this.rows(sql`
          SELECT l.id, l.name, l.tags, l.source, l.email, l.phone, l.customer_data, l.deleted_at, l.optin_status,
                 l.conversation_id, c.email AS customer_email
          FROM leads l LEFT JOIN customers c ON c.id = l.customer_id
          WHERE l.organization_id = ${org}::uuid AND l.id = ${convRow.active_lead_id}::uuid
        `);
      }
    }
    if (!vendor && leadRow) {
      const [v] = await this.rows(
        sql`SELECT id, status FROM vendor_profiles WHERE organization_id = ${org}::uuid AND lead_id = ${leadRow.id}::uuid LIMIT 1`,
      );
      if (v) vendor = { id: v.id, status: v.status ?? 'active' };
    }

    let messages = EMPTY_MESSAGES;
    let channel: string | null = null;
    let lastUsedProviderId: string | null = null;
    if (convRow) {
      const [m] = await this.rows(sql`
        SELECT
          max(created_at) FILTER (WHERE sender_type = 'customer') AS last_customer_at,
          max(created_at) FILTER (WHERE sender_type = 'ai') AS last_bot_at,
          max(created_at) FILTER (WHERE sender_type = 'user') AS last_human_at,
          max(created_at) FILTER (WHERE sender_type IN ('ai', 'user')) AS last_outbound_at,
          bool_or(sender_type = 'customer') AS has_customer,
          (SELECT content FROM messages x WHERE x.conversation_id = ${convRow.id}::uuid AND x.sender_type = 'customer'
             AND x.is_internal = false AND x.deleted_at IS NULL ORDER BY x.created_at DESC LIMIT 1) AS last_customer_text,
          (SELECT x.metadata->>'channel' FROM messages x WHERE x.conversation_id = ${convRow.id}::uuid AND x.sender_type = 'customer'
             AND x.deleted_at IS NULL ORDER BY x.created_at DESC LIMIT 1) AS channel,
          (SELECT x.metadata->>'sentBy' FROM messages x WHERE x.conversation_id = ${convRow.id}::uuid AND x.sender_type = 'user'
             AND x.is_internal = false AND x.deleted_at IS NULL ORDER BY x.created_at DESC LIMIT 1) AS last_human_by,
          (SELECT x.metadata->>'providerInstanceId' FROM messages x WHERE x.conversation_id = ${convRow.id}::uuid
             AND x.is_internal = false AND x.deleted_at IS NULL AND coalesce(x.metadata->>'providerInstanceId', '') <> ''
             ORDER BY x.created_at DESC LIMIT 1) AS last_provider_id
        FROM messages
        WHERE conversation_id = ${convRow.id}::uuid AND is_internal = false AND deleted_at IS NULL
      `);
      if (m) {
        messages = {
          lastCustomerAt: asDate(m.last_customer_at),
          lastCustomerText: m.last_customer_text ?? null,
          lastBotAt: asDate(m.last_bot_at),
          lastHumanAt: asDate(m.last_human_at),
          lastHumanBy: m.last_human_by ?? null,
          lastOutboundAt: asDate(m.last_outbound_at),
          hasCustomerMessage: !!m.has_customer,
        };
        channel = m.channel ?? null;
        lastUsedProviderId = m.last_provider_id ?? null;
      }
    }

    const storedEmails = [leadRow?.email, leadRow?.customer_email]
      .filter((e): e is string => typeof e === 'string' && e.includes('@'))
      .map((e) => e.trim().toLowerCase());

    return {
      recipient: input,
      lead: leadRow
        ? {
            id: leadRow.id,
            name: leadRow.name ?? null,
            tags: asStrings(leadRow.tags),
            source: leadRow.source ?? null,
            email: leadRow.email ?? null,
            customerData: (leadRow.customer_data ?? null) as Record<
              string,
              unknown
            > | null,
            deleted: !!leadRow.deleted_at,
            optinStatus: (leadRow.optin_status as string | null) ?? null,
          }
        : null,
      conversation: convRow
        ? {
            id: convRow.id,
            labels: asStrings(convRow.labels),
            aiStatus: convRow.ai_status ?? 'active',
            aiPauseReason: convRow.ai_pause_reason ?? null,
            aiPausedBy: convRow.ai_paused_by ?? null,
            blocked: !!convRow.blocked_at,
            deleted: !!convRow.deleted_at,
            channel,
          }
        : null,
      messages,
      storedEmails,
      vendor,
      phone: input.phone ?? convRow?.customer_phone ?? leadRow?.phone ?? null,
      lastUsedProviderId,
    };
  }

  /** The template asked for (CRM id, or a provider template name): its purpose tag and opt-out line. */
  async template(
    organizationId: string,
    templateId: string,
  ): Promise<{
    purpose: string | null;
    hasOptOutLine: boolean;
    approved: boolean;
  } | null> {
    const uuid = /^[0-9a-f-]{36}$/i.test(templateId);
    try {
      const [t] = await this.rows(sql`
        SELECT purpose, status, body_text, footer_text FROM whatsapp_templates
        WHERE organization_id = ${organizationId}::uuid
          AND ${uuid ? sql`id = ${templateId}::uuid` : sql`name = ${templateId}`}
        ORDER BY updated_at DESC LIMIT 1
      `);
      if (!t) return null;
      return {
        purpose: (t.purpose as string | null) ?? null,
        approved: String(t.status ?? '').toUpperCase() === 'APPROVED',
        hasOptOutLine: hasOptOutLine(
          `${t.body_text ?? ''}\n${t.footer_text ?? ''}`,
        ),
      };
    } catch (err: any) {
      this.logger.warn(
        `send guard template ${templateId} not loaded: ${err?.message || err}`,
      );
      return null;
    }
  }

  /**
   * Did this phone ever get an intro claim or any WhatsApp template from the org? Fails closed
   * (true): an unknown history never unlocks a second intro.
   */
  async introSent(
    organizationId: string,
    phoneKey: string | null,
  ): Promise<boolean> {
    if (!phoneKey) return true;
    try {
      const [r] = await this.rows(sql`
        SELECT
          EXISTS (SELECT 1 FROM ai_send_guard_intros
                  WHERE organization_id = ${organizationId}::uuid AND phone_key = ${phoneKey})
          OR EXISTS (SELECT 1 FROM whatsapp_outbound_template_sends
                  WHERE organization_id = ${organizationId}::uuid
                    AND right(regexp_replace(customer_phone, '\\D', '', 'g'), 10) = ${phoneKey}) AS sent
      `);
      return !!r?.sent;
    } catch (err: any) {
      this.logger.warn(
        `send guard intro history failed: ${err?.message || err}`,
      );
      return true;
    }
  }

  /** Claim the one intro for this phone. False when someone claimed it first (a race or a repeat). */
  async claimIntro(p: {
    organizationId: string;
    phoneKey: string;
    leadId: string | null;
    templateId: string | null;
    actorKind: string;
    employeeId?: string | null;
    userId?: string | null;
  }): Promise<boolean> {
    const uuidOrNull = (v: string | null | undefined) =>
      v && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
    const rows = await this.rows(sql`
      INSERT INTO ai_send_guard_intros
        (organization_id, phone_key, lead_id, template_id, actor_kind, employee_id, user_id)
      VALUES (${p.organizationId}::uuid, ${p.phoneKey}, ${uuidOrNull(p.leadId)}::uuid,
              ${uuidOrNull(p.templateId)}::uuid, ${p.actorKind}, ${uuidOrNull(p.employeeId)}::uuid,
              ${uuidOrNull(p.userId)}::uuid)
      ON CONFLICT (organization_id, phone_key) DO NOTHING
      RETURNING phone_key
    `);
    return rows.length > 0;
  }

  /** How many of these leads never opted in to WhatsApp (scraped / listed and never wrote). */
  async notOptedInCount(
    organizationId: string,
    leadIds: string[],
  ): Promise<number> {
    const ids = leadIds
      .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
      .slice(0, 1000);
    if (!ids.length) return 0;
    const list = sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    );
    try {
      const [r] = await this.rows(sql`
        SELECT count(*)::int AS n FROM leads l
        WHERE l.organization_id = ${organizationId}::uuid AND l.id IN (${list})
          AND (l.optin_status = 'none' OR l.source = 'web_capture' OR EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(coalesce(l.tags, '[]'::jsonb)) t
                WHERE t ~* '^source:\\s*\\S'))
          AND coalesce(l.customer_data->>'whatsappConsent', '') NOT IN ('true', 'yes')
          AND NOT EXISTS (SELECT 1 FROM messages m
                WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer'
                  AND m.deleted_at IS NULL)
      `);
      return Number(r?.n ?? 0);
    } catch (err: any) {
      this.logger.warn(
        `send guard broadcast opt-in count failed: ${err?.message || err}`,
      );
      return ids.length;
    }
  }

  /** Active org rules: banned words and the text that backs a claim (warranty, delivery terms …). */
  async rules(
    organizationId: string,
  ): Promise<{ bannedTerms: string[]; backedText: string }> {
    try {
      const rows = await this.rows(sql`
        SELECT rule_name AS "ruleName", content FROM ai_behavior_rules
        WHERE organization_id = ${organizationId}::uuid AND is_active = true
      `);
      const rules = rows.map((r) => ({
        ruleName: String(r.ruleName ?? ''),
        content: String(r.content ?? ''),
      }));
      return {
        bannedTerms: bannedTermsFromRules(rules),
        backedText: rules
          .map((r) => r.content)
          .join('\n')
          .slice(0, 20_000),
      };
    } catch (err: any) {
      this.logger.warn(
        `send guard rules not loaded for ${organizationId}: ${err?.message || err}`,
      );
      return { bannedTerms: [], backedText: '' };
    }
  }

  /**
   * Live INR products with their floor: the owner's minimum price rule when one is set, else the
   * list price. Loaded only when the text carries a rupee figure.
   */
  async priceFloors(
    organizationId: string,
    text: string,
  ): Promise<ToolProduct[]> {
    if (!rupeeFiguresIn(text).length) return [];
    try {
      const rows = await this.rows(sql`
        SELECT p.name, p.base_price, p.currency,
               (SELECT max(r.minimum_price) FROM pricing_rules r
                 WHERE r.organization_id = p.organization_id AND r.product_id = p.id
                   AND r.is_active = true AND r.rule_type = 'minimum_price_floor') AS floor
        FROM products p
        WHERE p.organization_id = ${organizationId}::uuid AND p.is_active = true AND p.deleted_at IS NULL
        LIMIT 3000
      `);
      return rows
        .filter((r) => String(r.currency ?? 'INR').toUpperCase() === 'INR')
        .map((r) => {
          const floor = Number(r.floor);
          const base = Number(r.base_price);
          const price = Number.isFinite(floor) && floor > 0 ? floor : base;
          return {
            name: String(r.name),
            basePrice: Number.isFinite(price) && price > 0 ? price : null,
          };
        });
    } catch (err: any) {
      this.logger.warn(
        `send guard prices not loaded for ${organizationId}: ${err?.message || err}`,
      );
      return [];
    }
  }
}
