import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { readFile } from 'node:fs/promises';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { DatabaseService } from '../../../core/database/database.service.js';
import { leads, messages, vendorProfiles, whatsappInstances, whatsappTemplates, type TradeDealRow } from '../../../core/database/schema/index.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { InboxService } from '../../inbox/inbox.service.js';
import { WhatsappTemplateSendService } from '../../evolution/services/whatsapp-template-send.service.js';
import { TradingService } from '../trading.service.js';
import { stepAutonomy } from '../trading-settings.util.js';
import type { TradeStep, TradingSettings } from '../trading.types.js';
import { TRADE_APPROVALS, approvalIdOf, type TradeApprovalPayloadKind, type TradeApprovalsPort } from '../trading.ports.js';
import { isWarmVendor } from '../sourcing/rfq.util.js';
import { checkPrivacy, privacyReasonLine, type PrivacyMedia } from './privacy-filter.util.js';
import { TradePhraseService } from './trade-phrase.service.js';

export type TradeSendPurpose =
  | 'rfq'
  | 'rfq_reminder'
  | 'unit_question'
  | 'hold'
  | 'customer_quote'
  | 'relay_vendor'
  | 'relay_customer'
  | 'relay_update'
  | 'counter_customer'
  | 'counter_vendor'
  | 'accept'
  | 'other';

export interface TradeSendInput {
  dealId: string;
  to: 'customer' | 'vendor';
  /** Vendor side: which vendor (default: the deal's chosen vendor). */
  vendorLeadId?: string | null;
  /** English text decided by code; rewritten in the chat's language unless `phrase: false`. */
  text: string;
  media?: PrivacyMedia[];
  purpose: TradeSendPurpose;
  /** A person approved this exact send (B's approval OK, or a person in the app): autonomy is not asked again. */
  approved?: boolean;
  dryRun?: boolean;
  phrase?: boolean;
  /** What B runs when a held send is approved (default: this send itself, as `send_trade_message`). */
  approvalKind?: TradeApprovalPayloadKind;
  approvalPayload?: Record<string, unknown>;
  approvalTrigger?: string;
  contextLine?: string;
  /** Values for the cold-vendor RFQ template (rfqTemplateValues). */
  templateValues?: Record<string, string>;
}

export interface TradeSendResult {
  sent: boolean;
  /** Why nothing went out: privacy reason, opted_out, no_chat, cold_vendor_no_template, send_failed … */
  blocked?: string;
  /** Approval (or draft event) id when the send was held for a person. */
  draftId?: string;
  messageId?: string | null;
  text: string;
  channel?: 'chat' | 'warm' | 'template';
  dryRun?: boolean;
}

/** Which autonomy step a message belongs to (spec section 18). Holds and relays share the relay step. */
export function stepForPurpose(p: TradeSendPurpose): TradeStep {
  if (p === 'rfq' || p === 'rfq_reminder' || p === 'unit_question') return 'rfq';
  if (p === 'customer_quote') return 'customer_quote';
  if (p === 'counter_customer' || p === 'counter_vendor' || p === 'accept') return 'negotiation';
  return 'relay';
}

/** shadow: every send held · assisted: rfq + relay go, quotes / negotiation held · auto: all go. */
export function holdForAutonomy(settings: TradingSettings, purpose: TradeSendPurpose): 'shadow' | 'assisted' | null {
  const step = stepForPurpose(purpose);
  const mode = stepAutonomy(settings, step);
  if (mode === 'shadow') return 'shadow';
  if (mode === 'assisted' && (step === 'customer_quote' || step === 'negotiation')) return 'assisted';
  return null;
}

const KIND_BY_PURPOSE: Partial<Record<TradeSendPurpose, TradeApprovalPayloadKind>> = {
  rfq: 'send_rfq',
  customer_quote: 'send_customer_quote',
  counter_customer: 'send_counter',
  counter_vendor: 'send_counter',
  relay_customer: 'relay_answer',
  relay_vendor: 'relay_answer',
};

interface Party {
  leadId: string | null;
  conversationId: string | null;
  names: (string | null)[];
  optedOut: boolean;
}

/**
 * The ONLY way the trading desk sends WhatsApp (CONTRACT.md). Every message passes the privacy filter
 * (blocked → nothing sent, `blocked_send` event, approvers told), then the step's autonomy (shadow /
 * assisted → an approval or a draft event), then goes out through InboxService.sendMessage, which runs
 * the existing send safety: number checks, the 24 h window, and the per-number burst guard in the
 * outbound-messages queue. Cold vendors get only an approved template from the official number.
 */
@Injectable()
export class TradeSendService {
  private readonly logger = new Logger(TradeSendService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly trading: TradingService,
    private readonly phraser: TradePhraseService,
    private readonly moduleRef: ModuleRef,
    @Optional() @Inject(TRADE_APPROVALS) private readonly approvals?: TradeApprovalsPort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async send(orgId: string, input: TradeSendInput): Promise<TradeSendResult> {
    const deal = await this.trading.getDealRow(orgId, input.dealId);
    const settings = await this.trading.getSettings(orgId);
    const vendorLeadId = input.to === 'vendor' ? input.vendorLeadId ?? deal.chosenVendorLeadId : null;
    if (input.to === 'vendor' && !vendorLeadId) return { sent: false, blocked: 'no_vendor', text: input.text };

    const customer = await this.customerParty(orgId, deal);
    const vendor = vendorLeadId ? await this.vendorParty(orgId, vendorLeadId) : null;
    const target = input.to === 'customer' ? customer : vendor!;
    const other = input.to === 'customer' ? await this.vendorNamesOfDeal(orgId, deal) : [...customer.names, deal.requirement?.city ?? null];

    let text = String(input.text ?? '').trim();
    if (!text) return { sent: false, blocked: 'empty', text };
    if (input.phrase !== false && target.conversationId) {
      text = await this.phraser.phrase(orgId, text, await this.lastInbound(target.conversationId));
    }

    const privacy = checkPrivacy({ text, blockedNames: other, media: input.media });
    if (!privacy.ok) {
      const line = privacyReasonLine(privacy.reasons);
      await this.trading.logEvent(orgId, deal.id, {
        kind: 'blocked_send',
        reason: `Message to the ${input.to} stopped: it had ${line}.`,
        data: { purpose: input.purpose, reasons: privacy.reasons, to: input.to, vendorLeadId },
      });
      if (!input.dryRun) await this.alertBlocked(orgId, deal, input.to, line);
      return { sent: false, blocked: privacy.reasons.join(','), text };
    }
    if (target.optedOut) return { sent: false, blocked: 'opted_out', text };
    if (!target.conversationId) return { sent: false, blocked: 'no_chat', text };
    if (input.dryRun) return { sent: false, dryRun: true, text };

    if (!input.approved) {
      const hold = holdForAutonomy(settings, input.purpose);
      if (hold) return this.hold(orgId, deal, input, text, hold, vendorLeadId);
    }

    // Channel: cold vendor RFQ → approved template from the official number only.
    let channel: TradeSendResult['channel'] = 'chat';
    let providerInstanceId: string | undefined;
    if (input.to === 'vendor' && input.purpose === 'rfq') {
      const lastIn = await this.lastInboundAt(target.conversationId);
      if (isWarmVendor(lastIn, new Date(), settings.rfq.warmDays)) {
        channel = 'warm';
        providerInstanceId = await this.providerIdOf(orgId, settings.rfq.warmInstanceId);
      } else {
        return this.sendTemplate(orgId, deal, settings, target.conversationId, text, input);
      }
    }

    const media = await this.cleanMedia(privacy.media);
    const content = media.length ? JSON.stringify({ message: text, images: media.map((m) => ({ url: m.url, key: m.key })) }) : text;
    try {
      const inbox = this.moduleRef.get(InboxService, { strict: false });
      const sent = (await inbox.sendMessage(
        orgId,
        'system',
        target.conversationId,
        content,
        { trading: { dealId: deal.id, purpose: input.purpose, to: input.to } },
        providerInstanceId,
      )) as unknown as { id?: string; message?: { id?: string } } | null;
      const messageId = sent?.id ?? sent?.message?.id ?? null;
      await this.trading.logEvent(orgId, deal.id, {
        kind: 'message_sent',
        reason: `Sent to the ${input.to} (${input.purpose})`,
        data: { purpose: input.purpose, to: input.to, vendorLeadId, messageId, channel, photos: media.length, droppedPhotos: privacy.droppedMedia },
      });
      return { sent: true, messageId, text, channel };
    } catch (err) {
      const msg = String((err as Error)?.message || err);
      this.logger.warn(`trade send failed (deal ${deal.id}, ${input.purpose}): ${msg}`);
      await this.trading.logEvent(orgId, deal.id, { kind: 'send_failed', reason: msg.slice(0, 300), data: { purpose: input.purpose, to: input.to, vendorLeadId } });
      return { sent: false, blocked: 'send_failed', text };
    }
  }

  // ── holds ───────────────────────────────────────────────────────────────────────────────────

  private async hold(
    orgId: string,
    deal: TradeDealRow,
    input: TradeSendInput,
    text: string,
    mode: 'shadow' | 'assisted',
    vendorLeadId: string | null,
  ): Promise<TradeSendResult> {
    const send = { dealId: deal.id, to: input.to, vendorLeadId, text, media: input.media ?? [], purpose: input.purpose, phrase: false, templateValues: input.templateValues };
    const kind = input.approvalKind ?? (input.approvalPayload ? KIND_BY_PURPOSE[input.purpose] ?? 'send_trade_message' : 'send_trade_message');
    const payload = { kind, ...(input.approvalPayload ?? {}), send };
    const who = input.to === 'customer' ? 'customer' : 'vendor';
    const contextLine = input.contextLine ?? `Deal #${deal.dealNo} · message to the ${who} (${input.purpose.replace(/_/g, ' ')}): "${text.slice(0, 160)}". Send? Reply: OK / NO`;
    if (this.approvals) {
      try {
        const res = await this.approvals.request(orgId, deal.id, { trigger: input.approvalTrigger ?? (mode === 'shadow' ? 'shadow_quote' : 'assisted_send'), contextLine, payload });
        const id = approvalIdOf(res);
        return { sent: false, draftId: id ?? undefined, text };
      } catch (err) {
        this.logger.warn(`trade approval request failed (deal ${deal.id}): ${String((err as Error)?.message || err)}`);
      }
    }
    const draftId = randomUUID();
    await this.trading.logEvent(orgId, deal.id, { kind: 'draft', reason: `Draft for the ${who} (${mode})`, data: { draftId, ...payload } });
    return { sent: false, draftId, text };
  }

  private async alertBlocked(orgId: string, deal: TradeDealRow, to: 'customer' | 'vendor', line: string): Promise<void> {
    if (!this.approvals) return;
    try {
      await this.approvals.request(orgId, deal.id, {
        trigger: 'blocked_send',
        contextLine: `Deal #${deal.dealNo} · a message to the ${to} was stopped: it had ${line}. Please check the deal.`,
        payload: { kind: 'blocked_send' },
      });
    } catch (err) {
      this.logger.warn(`blocked-send alert failed (deal ${deal.id}): ${String((err as Error)?.message || err)}`);
    }
  }

  // ── template (cold vendor) ──────────────────────────────────────────────────────────────────

  private async sendTemplate(
    orgId: string,
    deal: TradeDealRow,
    settings: TradingSettings,
    conversationId: string,
    text: string,
    input: TradeSendInput,
  ): Promise<TradeSendResult> {
    const { templateInstanceId, templateName } = settings.rfq;
    if (!templateInstanceId || !templateName) return { sent: false, blocked: 'cold_vendor_no_template', text };
    const [inst] = await this.db
      .select({ provider: whatsappInstances.provider })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.id, templateInstanceId), eq(whatsappInstances.organizationId, orgId)))
      .limit(1);
    // Never a cold RFQ from a WhatsApp Web (Evolution) number.
    if (!inst || inst.provider === 'evolution') return { sent: false, blocked: 'cold_vendor_no_template', text };
    const [tpl] = await this.db
      .select({ id: whatsappTemplates.id })
      .from(whatsappTemplates)
      .where(
        and(
          eq(whatsappTemplates.organizationId, orgId),
          eq(whatsappTemplates.whatsappInstanceId, templateInstanceId),
          eq(whatsappTemplates.name, templateName),
          eq(whatsappTemplates.status, 'APPROVED'),
        ),
      )
      .limit(1);
    if (!tpl) return { sent: false, blocked: 'cold_vendor_no_template', text };
    try {
      const svc = this.moduleRef.get(WhatsappTemplateSendService, { strict: false });
      const values = input.templateValues ?? {};
      const sent = (await svc.send({
        organizationId: orgId,
        userId: 'system',
        conversationId,
        templateId: tpl.id,
        values,
        extraMetadata: { trading: { dealId: deal.id, purpose: input.purpose, to: 'vendor' } },
      })) as unknown as { id?: string } | null;
      await this.trading.logEvent(orgId, deal.id, {
        kind: 'message_sent',
        reason: 'RFQ template sent to a cold vendor',
        data: { purpose: input.purpose, to: 'vendor', vendorLeadId: input.vendorLeadId ?? null, channel: 'template', messageId: sent?.id ?? null },
      });
      return { sent: true, messageId: sent?.id ?? null, text, channel: 'template' };
    } catch (err) {
      const msg = String((err as Error)?.message || err);
      await this.trading.logEvent(orgId, deal.id, { kind: 'send_failed', reason: msg.slice(0, 300), data: { purpose: input.purpose, channel: 'template' } });
      return { sent: false, blocked: 'send_failed', text };
    }
  }

  // ── parties ─────────────────────────────────────────────────────────────────────────────────

  private async customerParty(orgId: string, deal: TradeDealRow): Promise<Party> {
    if (!deal.customerLeadId) return { leadId: null, conversationId: deal.customerConversationId ?? null, names: [], optedOut: false };
    const [l] = await this.db
      .select({ name: leads.name, company: leads.company, phone: leads.phone, conversationId: leads.conversationId, optin: leads.optinStatus })
      .from(leads)
      .where(and(eq(leads.id, deal.customerLeadId), eq(leads.organizationId, orgId)))
      .limit(1);
    return {
      leadId: deal.customerLeadId,
      conversationId: deal.customerConversationId ?? l?.conversationId ?? null,
      names: [l?.name ?? null, l?.company ?? null, l?.phone ?? null],
      optedOut: false,
    };
  }

  private async vendorParty(orgId: string, vendorLeadId: string): Promise<Party> {
    const [l] = await this.db
      .select({
        name: leads.name,
        company: leads.company,
        conversationId: leads.conversationId,
        optin: leads.optinStatus,
        vCompany: vendorProfiles.company,
        vContact: vendorProfiles.contactName,
        vCity: vendorProfiles.city,
      })
      .from(leads)
      .leftJoin(vendorProfiles, and(eq(vendorProfiles.leadId, leads.id), eq(vendorProfiles.organizationId, orgId)))
      .where(and(eq(leads.id, vendorLeadId), eq(leads.organizationId, orgId), isNull(leads.deletedAt)))
      .limit(1);
    return {
      leadId: vendorLeadId,
      conversationId: l?.conversationId ?? null,
      names: [l?.name ?? null, l?.company ?? null, l?.vCompany ?? null, l?.vContact ?? null, l?.vCity ?? null],
      optedOut: l?.optin === 'opted_out',
    };
  }

  /** Names of every vendor on this deal's RFQs (a customer message may name none of them). */
  private async vendorNamesOfDeal(orgId: string, deal: TradeDealRow): Promise<(string | null)[]> {
    const rows = (await this.db.execute(
      sql`
        SELECT DISTINCT l.name, l.company, vp.company AS v_company, vp.contact_name, vp.city
        FROM trade_rfqs r
        JOIN leads l ON l.id = r.vendor_lead_id
        LEFT JOIN vendor_profiles vp ON vp.lead_id = l.id AND vp.organization_id = r.organization_id
        WHERE r.organization_id = ${orgId}::uuid AND r.deal_id = ${deal.id}::uuid
      `,
    )) as unknown as Array<Record<string, string | null>>;
    const out: (string | null)[] = [];
    for (const r of rows) out.push(r.name, r.company, r.v_company, r.contact_name, r.city);
    return out;
  }

  private async lastInbound(conversationId: string): Promise<string | null> {
    const [m] = await this.db
      .select({ content: messages.content })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.senderType, 'customer'), isNull(messages.deletedAt)))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return m?.content ?? null;
  }

  private async lastInboundAt(conversationId: string): Promise<Date | null> {
    const [m] = await this.db
      .select({ at: messages.createdAt })
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), eq(messages.senderType, 'customer'), isNull(messages.deletedAt)))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    return m?.at ?? null;
  }

  /** whatsapp_instances.id → provider instance id of a connected number (undefined = chat's own number). */
  private async providerIdOf(orgId: string, instanceId: string | null): Promise<string | undefined> {
    if (!instanceId) return undefined;
    const [row] = await this.db
      .select({ pid: whatsappInstances.providerInstanceId, status: whatsappInstances.status })
      .from(whatsappInstances)
      .where(and(eq(whatsappInstances.id, instanceId), eq(whatsappInstances.organizationId, orgId)))
      .limit(1);
    return row?.pid && String(row.status) === 'CONNECTED' ? row.pid : undefined;
  }

  /** Re-encode each photo (drops EXIF: camera, GPS, owner) and store a fresh copy. A photo that fails is not sent. */
  private async cleanMedia(media: PrivacyMedia[]): Promise<{ url: string; key: string }[]> {
    if (!media.length) return [];
    const storage = this.moduleRef.get(StorageService, { strict: false });
    const out: { url: string; key: string }[] = [];
    for (const m of media.slice(0, 5)) {
      try {
        if (!m.storageKey) continue;
        const obj = await storage.readObject(m.storageKey);
        const buf = obj?.buffer ?? (obj?.path ? await readFile(obj.path) : null);
        if (!buf) continue;
        const clean = await sharp(buf, { animated: false }).rotate().jpeg({ quality: 85, mozjpeg: true }).toBuffer();
        const up = await storage.uploadBuffer(`outbound/trading/${randomUUID()}.jpg`, clean, 'image/jpeg');
        out.push({ url: up.publicUrl, key: up.key });
      } catch (err) {
        this.logger.warn(`trade photo not sent (clean failed): ${String((err as Error)?.message || err)}`);
      }
    }
    return out;
  }
}
