import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { leads, messages, tradeDeals, vendorProfiles, type TradeDealRow } from '../../core/database/schema/index.js';
import { INBOUND_MEDIA_SETTLED_EVENT, INBOUND_TEXT_SAVED_EVENT } from '../tasks/utils/paused-reply-gate.util.js';
import { TradingService } from './trading.service.js';
import { stepAutonomy } from './trading-settings.util.js';
import { tradingWorkersDisabled, type TradeStep, type TradingSettings } from './trading.types.js';
import { TRADE_APPROVALS, type TradeApprovalsPort } from './trading.ports.js';
import { classifyCustomerMessage, vendorRateFromReply } from './trade-inbound.util.js';
import { TradeSourcingService } from './sourcing/trade-sourcing.service.js';
import { TradeRelayService } from './relay/trade-relay.service.js';
import { TradeNegotiationService } from './negotiation/trade-negotiation.service.js';

export interface TradeInboundMessage {
  id?: string | null;
  content: string;
  metadata?: Record<string, unknown> | null;
}

export interface TradeInboundResult {
  handled: boolean;
  route?: 'approval' | 'vendor_negotiation' | 'vendor_relay' | 'vendor_quote' | 'customer_offer' | 'customer_accept' | 'customer_question' | 'intake';
}

const CUSTOMER_STAGES = ['SOURCING', 'QUOTES_IN', 'OFFERED', 'NEGOTIATING'] as const;
const CLAIM_TTL_SECONDS = 6 * 60 * 60;

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

/**
 * Inbound hook (CONTRACT.md "Inbound hook"). One call from the AI reply pipeline
 * (AiAgentService.handleAggregatedMessages) for every customer turn, plus the inbound-saved events for
 * vendor chats (where the sales AI usually does not run). Routes: approver reply → B; vendor with an
 * open ask / question / RFQ → negotiation / relay / sourcing; customer with an open deal → offer /
 * acceptance / relay question; a customer photo the stock cannot serve → a new sourcing deal.
 * `handled: true` = the trading desk answers this message, so the normal AI reply is skipped. Shadow
 * steps never return handled for a customer (drafts are made, the normal reply still goes). A message
 * is processed once (Redis claim per message id); a second caller only gets the routing answer.
 */
@Injectable()
export class TradeInboundService {
  private readonly logger = new Logger(TradeInboundService.name);
  private readonly localClaims = new Set<string>();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly trading: TradingService,
    private readonly sourcing: TradeSourcingService,
    private readonly relay: TradeRelayService,
    private readonly negotiation: TradeNegotiationService,
    @Optional() private readonly redis?: RedisService,
    @Optional() @Inject(TRADE_APPROVALS) private readonly approvals?: TradeApprovalsPort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  /** True the first time this message id is seen (across processes when Redis is there). */
  private async claim(messageId: string | null | undefined): Promise<boolean> {
    if (!messageId) return true;
    const key = `trade-inbound:${messageId}`;
    try {
      if (this.redis) return (await this.redis.getClient().set(key, '1', 'EX', CLAIM_TTL_SECONDS, 'NX')) === 'OK';
    } catch (err) {
      this.logger.warn(`trade inbound claim fell back to memory: ${String(err)}`);
    }
    if (this.localClaims.has(key)) return false;
    this.localClaims.add(key);
    if (this.localClaims.size > 5000) this.localClaims.clear();
    return true;
  }

  /** The saved-event path routed this message already (so the AI hook skips the normal reply too). */
  private async markHandled(messageId: string): Promise<void> {
    const key = `trade-inbound:${messageId}`;
    this.localClaims.add(`${key}:h`);
    await this.redis?.getClient().set(key, 'h', 'EX', CLAIM_TTL_SECONDS).catch(() => undefined);
  }

  private async wasHandled(messageId: string | null | undefined): Promise<boolean> {
    if (!messageId) return false;
    const key = `trade-inbound:${messageId}`;
    if (this.localClaims.has(`${key}:h`)) return true;
    try {
      return (await this.redis?.getClient().get(key)) === 'h';
    } catch {
      return false;
    }
  }

  private customerHandled(settings: TradingSettings, step: TradeStep): boolean {
    return stepAutonomy(settings, step) !== 'shadow';
  }

  async onMessage(orgId: string, conversationId: string, leadId: string | null, message: TradeInboundMessage, opts: { allowIntake?: boolean } = {}): Promise<TradeInboundResult> {
    const settings = await this.trading.getSettings(orgId);
    if (!settings.enabled) return { handled: false };
    const text = String(message.content ?? '').trim();
    const first = await this.claim(message.id);
    if (!first && (await this.wasHandled(message.id))) return { handled: true };

    if (first && this.approvals?.fromReply && text) {
      const r = await this.approvals.fromReply(orgId, conversationId, text).catch(() => ({ handled: false }));
      if (r.handled) return { handled: true, route: 'approval' };
    }

    const lead = leadId ? { id: leadId } : await this.leadFor(orgId, conversationId);
    if (!lead) return { handled: false };

    const vendor = await this.vendorRoute(orgId, lead.id, text, message, first);
    if (vendor) return vendor;

    const deal = await this.openCustomerDeal(orgId, lead.id);
    if (deal) return this.customerRoute(orgId, settings, deal, text, message, first);

    if (opts.allowIntake && first && message.id && this.isImage(message.metadata)) {
      const pm = (message.metadata ?? {}).photoMatch as { matchMode?: string; vendorMatchCount?: number; vendorMatches?: unknown[] } | undefined;
      const vendorHits = pm?.vendorMatchCount ?? pm?.vendorMatches?.length ?? 0;
      if (pm && pm.matchMode !== 'exact' && vendorHits > 0) {
        await this.sourcing.startFromMessage(orgId, conversationId, message.id);
        return { handled: this.customerHandled(settings, 'relay'), route: 'intake' };
      }
    }
    return { handled: false };
  }

  private isImage(meta: Record<string, unknown> | null | undefined): boolean {
    const t = String(meta?.mediaType ?? '').toLowerCase();
    return t === 'image' || t.startsWith('image/');
  }

  private async leadFor(orgId: string, conversationId: string): Promise<{ id: string } | null> {
    const [l] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.organizationId, orgId), eq(leads.conversationId, conversationId), isNull(leads.deletedAt)))
      .orderBy(desc(leads.isOpen), desc(leads.updatedAt))
      .limit(1);
    return l ?? null;
  }

  private async openCustomerDeal(orgId: string, leadId: string): Promise<TradeDealRow | null> {
    const [d] = await this.db
      .select()
      .from(tradeDeals)
      .where(and(eq(tradeDeals.organizationId, orgId), eq(tradeDeals.customerLeadId, leadId), inArray(tradeDeals.stage, [...CUSTOMER_STAGES])))
      .orderBy(desc(tradeDeals.updatedAt))
      .limit(1);
    return d ?? null;
  }

  /** Vendor side: a pending rate ask, then an open relay question, then an open RFQ. */
  private async vendorRoute(orgId: string, vendorLeadId: string, text: string, message: TradeInboundMessage, first: boolean): Promise<TradeInboundResult | null> {
    const asks = await this.db
      .select()
      .from(tradeDeals)
      .where(and(eq(tradeDeals.organizationId, orgId), eq(tradeDeals.chosenVendorLeadId, vendorLeadId), inArray(tradeDeals.stage, ['NEGOTIATING', 'OFFERED'])));
    for (const d of asks) {
      const pending = ((d.metadata ?? {}) as Record<string, unknown>).negotiation as { vendorOldRate?: number } | undefined;
      if (!pending) continue;
      const rate = vendorRateFromReply(text, num(pending.vendorOldRate));
      if (rate == null) continue;
      if (first) await this.negotiation.onOffer(orgId, d.id, { side: 'vendor', offer: rate, messageId: message.id ?? null });
      return { handled: true, route: 'vendor_negotiation' };
    }
    const relayDeals = await this.relay.openThreadDealIds(orgId, vendorLeadId);
    if (relayDeals.length && text) {
      if (first) await this.relay.ingestVendorAnswer(orgId, relayDeals[0], vendorLeadId, text, message.id ?? null);
      return { handled: true, route: 'vendor_relay' };
    }
    const rfq = await this.sourcing.openRfqFor(orgId, vendorLeadId);
    if (rfq || /^\s*stop\b/i.test(text)) {
      if (!rfq) {
        const [isVendor] = await this.db.select({ id: vendorProfiles.id }).from(vendorProfiles).where(and(eq(vendorProfiles.organizationId, orgId), eq(vendorProfiles.leadId, vendorLeadId))).limit(1);
        if (!isVendor) return null;
      }
      const done = first ? await this.sourcing.ingestVendorReply(orgId, vendorLeadId, message) : true;
      return done ? { handled: true, route: 'vendor_quote' } : null;
    }
    return null;
  }

  private async customerRoute(orgId: string, settings: TradingSettings, deal: TradeDealRow, text: string, message: TradeInboundMessage, first: boolean): Promise<TradeInboundResult> {
    const negotiating = deal.stage === 'OFFERED' || deal.stage === 'NEGOTIATING';
    const intent = classifyCustomerMessage(text, negotiating ? num(deal.customerRate) : null);
    if (negotiating && intent.kind === 'offer') {
      if (first) await this.negotiation.onOffer(orgId, deal.id, { side: 'customer', offer: intent.offer, messageId: message.id ?? null });
      return { handled: this.customerHandled(settings, 'negotiation'), route: 'customer_offer' };
    }
    if (negotiating && intent.kind === 'accept') {
      if (first) await this.negotiation.sendDecided(orgId, deal.id, { action: 'accept', rate: num(deal.customerRate) });
      return { handled: this.customerHandled(settings, 'negotiation'), route: 'customer_accept' };
    }
    if (intent.kind === 'question' && (deal.chosenVendorLeadId || deal.chosenQuoteId)) {
      if (first) await this.relay.ask(orgId, deal.id, text, message.id ?? null);
      return { handled: this.customerHandled(settings, 'relay'), route: 'customer_question' };
    }
    return { handled: false };
  }

  // ── vendor chats: every inbound message, AI on or off ─────────────────────────────────────

  @OnEvent(INBOUND_TEXT_SAVED_EVENT, { async: true })
  async onInboundText(evt: { organizationId?: string; conversationId?: string; messageId?: string }): Promise<void> {
    await this.onInboundSaved(evt);
  }

  @OnEvent(INBOUND_MEDIA_SETTLED_EVENT, { async: true })
  async onInboundMedia(evt: { organizationId?: string; conversationId?: string; messageId?: string }): Promise<void> {
    await this.onInboundSaved(evt);
  }

  /** Vendor-side routing only (customer turns come through the AI pipeline hook). Never throws. */
  private async onInboundSaved(evt: { organizationId?: string; conversationId?: string; messageId?: string }): Promise<void> {
    if (tradingWorkersDisabled() || !evt?.organizationId || !evt.conversationId || !evt.messageId) return;
    try {
      const settings = await this.trading.getSettings(evt.organizationId);
      if (!settings.enabled) return;
      const [m] = await this.db
        .select({ id: messages.id, content: messages.content, metadata: messages.metadata, senderType: messages.senderType })
        .from(messages)
        .where(and(eq(messages.id, evt.messageId), eq(messages.organizationId, evt.organizationId)))
        .limit(1);
      if (!m || m.senderType !== 'customer') return;
      const lead = await this.leadFor(evt.organizationId, evt.conversationId);
      if (!lead) return;
      const first = await this.claim(m.id);
      if (!first) return;
      const routed = await this.vendorRoute(evt.organizationId, lead.id, String(m.content ?? ''), { id: m.id, content: m.content, metadata: m.metadata as Record<string, unknown> }, true);
      if (routed) await this.markHandled(m.id);
      // Not a vendor message: give the claim back so the AI pipeline hook can route the customer turn.
      if (!routed && this.redis) await this.redis.getClient().del(`trade-inbound:${m.id}`).catch(() => undefined);
      if (!routed) this.localClaims.delete(`trade-inbound:${m.id}`);
    } catch (err) {
      this.logger.warn(`trade inbound (saved event) failed: ${String((err as Error)?.message || err)}`);
    }
  }
}
