import { BadRequestException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  tradeDealItems,
  tradeNegotiationRounds,
  tradeVendorQuotes,
  type TradeDealRow,
  type TradeNegotiationSide,
} from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { marginPolicyFor } from '../trading-settings.util.js';
import { TRADING_QUEUE, type TradingSettings } from '../trading.types.js';
import { TRADE_APPROVALS, approvalIdOf, type TradeApprovalsPort } from '../trading.ports.js';
import { TRADING_JOBS, tradingJobId } from '../trading-jobs.js';
import { TradeSendService } from '../privacy/trade-send.service.js';
import { marginsFor, round2, type FreightTier } from '../pricing/landed-cost.util.js';
import { itemLine } from '../sourcing/rfq.util.js';
import {
  decideAfterVendor,
  decideCustomerOffer,
  decideVendorCounter,
  mesoPackages,
  type NegotiationDecision,
  type NegotiationParams,
  type NegotiationState,
} from './negotiation-engine.util.js';
import { CUSTOMER_WAIT_TEXT, acceptText, counterText, vendorAskText, vendorCounterText } from './negotiation-text.util.js';

/** deal.metadata.negotiation while a vendor ask is open. */
export interface PendingAsk {
  customerOffer: number;
  askVendor: number;
  vendorOldRate: number;
  askedAt: string;
}

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

/**
 * Negotiation on both sides (CONTRACT.md TradeNegotiationService). Every number comes from
 * negotiation-engine.util.ts; this service loads the state, records the round, sends the decided
 * message through TradeSendService and schedules the 30-minute vendor wait.
 */
@Injectable()
export class TradeNegotiationService {
  private readonly logger = new Logger(TradeNegotiationService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly trading: TradingService,
    private readonly sender: TradeSendService,
    @InjectQueue(TRADING_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(TRADE_APPROVALS) private readonly approvals?: TradeApprovalsPort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async getNegotiation(orgId: string, dealId: string) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const rounds = await this.db
      .select()
      .from(tradeNegotiationRounds)
      .where(and(eq(tradeNegotiationRounds.dealId, deal.id), eq(tradeNegotiationRounds.organizationId, orgId)))
      .orderBy(asc(tradeNegotiationRounds.at));
    const pending = ((deal.metadata ?? {}) as Record<string, unknown>).negotiation as PendingAsk | undefined;
    return { dealId: deal.id, stage: deal.stage, customerRate: num(deal.customerRate), vendorRate: num(deal.vendorRate), rounds, pendingVendorAsk: pending ?? null };
  }

  private async roundsDone(dealId: string, side: TradeNegotiationSide): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tradeNegotiationRounds)
      .where(and(eq(tradeNegotiationRounds.dealId, dealId), eq(tradeNegotiationRounds.side, side)));
    return Number(r?.n ?? 0);
  }

  private async params(deal: TradeDealRow, settings: TradingSettings, vendorRate: number): Promise<NegotiationParams> {
    const freight = num(deal.freightRate);
    const other = num(deal.otherCostRate);
    const policy = marginPolicyFor(settings, ((deal.metadata ?? {}) as Record<string, unknown>).category as string | undefined);
    const { minMargin } = marginsFor(policy, round2(vendorRate + freight + other));
    return {
      freight,
      otherCosts: other,
      minMargin,
      maxCustomerRounds: settings.negotiation.maxCustomerRounds,
      maxVendorRounds: settings.negotiation.maxVendorRounds,
      maxDiscountPerRoundPct: settings.negotiation.maxDiscountPerRoundPct,
      bufferPct: settings.negotiation.bufferPct,
      approvalValueLimit: settings.approvalValueLimit,
      qty: num(deal.qty) || null,
    };
  }

  /** Lowest real rate from another vendor on this deal (leverage, never named). */
  private async otherVendorRate(deal: TradeDealRow): Promise<number | null> {
    if (!deal.chosenVendorLeadId) return null;
    const [r] = await this.db
      .select({ min: sql<string | null>`min(${tradeVendorQuotes.rate})` })
      .from(tradeVendorQuotes)
      .where(
        and(
          eq(tradeVendorQuotes.dealId, deal.id),
          ne(tradeVendorQuotes.vendorLeadId, deal.chosenVendorLeadId),
          sql`${tradeVendorQuotes.rate} IS NOT NULL`,
          sql`NOT (${tradeVendorQuotes.flags} ? 'unit_unclear')`,
        ),
      );
    return r?.min != null ? num(r.min) : null;
  }

  private async item(deal: TradeDealRow) {
    const [it] = await this.db.select().from(tradeDealItems).where(eq(tradeDealItems.dealId, deal.id)).orderBy(asc(tradeDealItems.createdAt)).limit(1);
    return it ?? null;
  }

  private async record(
    orgId: string,
    deal: TradeDealRow,
    side: TradeNegotiationSide,
    r: { theirOffer?: number | null; ourCounter?: number | null; action: string; reason?: string; packages?: Record<string, unknown>[] },
  ) {
    const roundNo = (await this.roundsDone(deal.id, side)) + 1;
    await this.db.insert(tradeNegotiationRounds).values({
      organizationId: orgId,
      dealId: deal.id,
      side,
      roundNo,
      vendorLeadId: deal.chosenVendorLeadId,
      theirOffer: r.theirOffer != null ? String(r.theirOffer) : null,
      ourCounter: r.ourCounter != null ? String(r.ourCounter) : null,
      action: r.action,
      reason: r.reason ?? null,
      packages: r.packages ?? [],
    });
  }

  /**
   * An offer from one side. Customer: the engine decides accept / counter / ask the vendor / escalate.
   * Vendor: the answer to our open ask; the customer then gets the counter.
   */
  async onOffer(orgId: string, dealId: string, input: { side: TradeNegotiationSide; offer: number; messageId?: string | null; dryRun?: boolean; actorUserId?: string | null }) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (!['OFFERED', 'NEGOTIATING', 'AGREED'].includes(deal.stage)) throw new BadRequestException('This deal is not in negotiation.');
    if (!(num(input.offer) > 0)) throw new BadRequestException('Offer must be a positive number.');
    if (!(num(deal.customerRate) > 0) || !(num(deal.vendorRate) > 0)) throw new BadRequestException('Send the customer quote first.');
    return input.side === 'vendor' ? this.onVendorRate(orgId, deal, num(input.offer), input.dryRun) : this.onCustomerOffer(orgId, deal, num(input.offer), input.dryRun);
  }

  private async onCustomerOffer(orgId: string, deal: TradeDealRow, offer: number, dryRun?: boolean) {
    const settings = await this.trading.getSettings(orgId);
    const vendorRate = num(deal.vendorRate);
    const state: NegotiationState = {
      vendorRate,
      ourLastCustomerRate: num(deal.customerRate),
      customerRound: (await this.roundsDone(deal.id, 'customer')) + 1,
      vendorRounds: await this.roundsDone(deal.id, 'vendor'),
      otherVendorRate: await this.otherVendorRate(deal),
    };
    const p = await this.params(deal, settings, vendorRate);
    const decision = decideCustomerOffer(state, offer, p);
    if (dryRun) return { decision, dryRun: true };
    await this.record(orgId, deal, 'customer', {
      theirOffer: offer,
      ourCounter: decision.action === 'accept' || decision.action === 'counter' ? decision.rate : null,
      action: decision.action === 'ask_vendor' ? 'wait_vendor' : decision.action,
      reason: decision.reason,
    });
    if (deal.stage === 'OFFERED') await this.trading.transition(orgId, deal.id, { to: 'NEGOTIATING', actor: 'bot', reason: `Customer offered ₹${offer}` });

    if (decision.action === 'ask_vendor') {
      const it = await this.item(deal);
      const unit = deal.unit || 'sqft';
      const sent = await this.sender.send(orgId, {
        dealId: deal.id,
        to: 'vendor',
        text: vendorAskText(decision.askVendor, unit, itemLine({ material: it?.materialGuess, spec: it?.spec, requirement: deal.requirement, qty: deal.qty, unit }), decision.leverageRate),
        purpose: 'counter_vendor',
        approvalPayload: { dealId: deal.id, side: 'vendor', action: 'ask_vendor', rate: decision.askVendor },
      });
      await this.record(orgId, deal, 'vendor', { theirOffer: vendorRate, ourCounter: decision.askVendor, action: 'counter', reason: 'ask vendor' });
      const pending: PendingAsk = { customerOffer: offer, askVendor: decision.askVendor, vendorOldRate: vendorRate, askedAt: new Date().toISOString() };
      await this.trading.patchDeal(orgId, deal.id, { metadata: { ...((deal.metadata ?? {}) as Record<string, unknown>), negotiation: pending } });
      await this.sender.send(orgId, { dealId: deal.id, to: 'customer', text: CUSTOMER_WAIT_TEXT, purpose: 'relay_update' });
      await this.queue
        .add(
          TRADING_JOBS.NEGOTIATION_VENDOR_TIMEOUT,
          { orgId, dealId: deal.id, askedAt: pending.askedAt },
          { delay: settings.negotiation.vendorReplyMinutes * 60_000, jobId: tradingJobId(TRADING_JOBS.NEGOTIATION_VENDOR_TIMEOUT, deal.id, Date.parse(pending.askedAt)), removeOnComplete: true, removeOnFail: 50 },
        )
        .catch((err: unknown) => this.logger.warn(`negotiation timeout not queued: ${String(err)}`));
      return { decision, vendorMessage: sent };
    }
    if (decision.action === 'escalate') {
      await this.escalate(orgId, deal, decision.reason, offer);
      return { decision };
    }
    return { decision, ...(await this.actOnCustomer(orgId, deal, decision, offer)) };
  }

  private async onVendorRate(orgId: string, deal: TradeDealRow, vendorOffer: number, dryRun?: boolean) {
    const meta = (deal.metadata ?? {}) as Record<string, unknown>;
    const pending = meta.negotiation as PendingAsk | undefined;
    const settings = await this.trading.getSettings(orgId);
    if (!pending) {
      // A vendor rate outside an ask: keep it as the new vendor rate when lower.
      if (dryRun) return { decision: null, dryRun: true };
      await this.record(orgId, deal, 'vendor', { theirOffer: vendorOffer, action: 'reject', reason: 'no open ask' });
      return { decision: null };
    }
    const vendorRounds = await this.roundsDone(deal.id, 'vendor');
    const vc = decideVendorCounter(pending.askVendor, vendorOffer, vendorRounds, settings.negotiation.maxVendorRounds);
    if (dryRun) return { vendorDecision: vc, dryRun: true };
    if (vc.action === 'counter_vendor') {
      await this.record(orgId, deal, 'vendor', { theirOffer: vendorOffer, ourCounter: vc.rate, action: 'counter', reason: 'vendor above ask' });
      await this.sender.send(orgId, { dealId: deal.id, to: 'vendor', text: vendorCounterText(vc.rate, deal.unit || 'sqft'), purpose: 'counter_vendor' });
      await this.trading.patchDeal(orgId, deal.id, { metadata: { ...meta, negotiation: { ...pending, askVendor: vc.rate } } });
      return { vendorDecision: vc };
    }
    await this.record(orgId, deal, 'vendor', { theirOffer: vendorOffer, action: 'accept', reason: vc.action === 'take' ? 'vendor met the ask' : 'vendor final rate' });
    return this.finishAfterVendor(orgId, deal, pending, Math.min(vendorOffer, pending.vendorOldRate));
  }

  /** The 30-minute vendor wait ran out (queued job). Stale when a newer ask exists. */
  async onVendorTimeout(orgId: string, dealId: string, askedAt?: string) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const pending = ((deal.metadata ?? {}) as Record<string, unknown>).negotiation as PendingAsk | undefined;
    if (!pending || (askedAt && pending.askedAt !== askedAt)) return { skipped: true };
    await this.trading.logEvent(orgId, deal.id, { kind: 'note', reason: 'Vendor did not answer the rate ask in time' });
    return this.finishAfterVendor(orgId, deal, pending, null);
  }

  private async finishAfterVendor(orgId: string, deal: TradeDealRow, pending: PendingAsk, vendorNewRate: number | null) {
    const settings = await this.trading.getSettings(orgId);
    const state: NegotiationState = {
      vendorRate: pending.vendorOldRate,
      ourLastCustomerRate: num(deal.customerRate),
      customerRound: await this.roundsDone(deal.id, 'customer'),
      vendorRounds: await this.roundsDone(deal.id, 'vendor'),
    };
    const newRate = vendorNewRate ?? pending.vendorOldRate;
    const p = await this.params(deal, settings, newRate);
    const decision = decideAfterVendor(state, pending.customerOffer, vendorNewRate, p);
    const { negotiation: _done, ...rest } = (deal.metadata ?? {}) as Record<string, unknown>;
    const fresh = await this.trading.patchDeal(orgId, deal.id, {
      metadata: rest,
      ...(vendorNewRate != null && vendorNewRate < pending.vendorOldRate ? { vendorRate: String(vendorNewRate) } : {}),
    });
    return { decision, ...(await this.actOnCustomer(orgId, fresh, decision, pending.customerOffer)) };
  }

  /** Send a decided accept / counter (also what B runs for an approved `send_counter`). */
  async sendDecided(
    orgId: string,
    dealId: string,
    d: { action: 'accept' | 'counter'; rate: number },
    opts: { approved?: boolean } = {},
  ) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const vendorRate = num(deal.vendorRate);
    const landed = round2(vendorRate + num(deal.freightRate) + num(deal.otherCostRate));
    const decision: NegotiationDecision = { action: d.action, rate: d.rate, margin: round2(d.rate - landed), landed, approval: [], reason: 'approved' };
    return this.actOnCustomer(orgId, deal, decision, d.rate, opts.approved === true);
  }

  private async actOnCustomer(orgId: string, deal: TradeDealRow, decision: NegotiationDecision, offer: number, approved = false) {
    if (decision.action !== 'accept' && decision.action !== 'counter') return {};
    const unit = deal.unit || 'sqft';
    if (!approved && decision.approval.length && this.approvals) {
      const res = await this.approvals.request(orgId, deal.id, {
        trigger: decision.approval[0],
        contextLine: `Deal #${deal.dealNo} · customer ₹${decision.rate}, vendor ₹${num(deal.vendorRate)}, freight ₹${num(deal.freightRate)} → margin ₹${decision.margin}. ${decision.action === 'accept' ? 'Accept' : 'Counter'}? Reply: OK / NO / counter ${Math.ceil(decision.rate)}`,
        payload: { kind: 'send_counter', dealId: deal.id, side: 'customer', action: decision.action, rate: decision.rate, offer },
      });
      return { sent: false, approvalId: approvalIdOf(res), approval: decision.approval };
    }
    const meta = (deal.metadata ?? {}) as Record<string, unknown>;
    if (decision.action === 'accept') {
      const res = await this.sender.send(orgId, {
        dealId: deal.id,
        to: 'customer',
        text: acceptText(decision.rate, unit),
        purpose: 'accept',
        approved,
        approvalPayload: { dealId: deal.id, side: 'customer', action: 'accept', rate: decision.rate },
      });
      if (res.sent) {
        const qty = num(deal.qty);
        await this.trading.transition(orgId, deal.id, {
          to: 'AGREED',
          actor: 'bot',
          reason: `Agreed at ₹${decision.rate}`,
          patch: {
            customerRate: String(decision.rate),
            marginRate: String(decision.margin),
            marginPct: decision.landed > 0 ? round2((decision.margin / decision.landed) * 100) : null,
            ...(qty > 0 ? { totalValue: String(round2(decision.rate * qty)) } : {}),
          },
        });
      }
      return { sent: res.sent, draftId: res.draftId, blocked: res.blocked };
    }
    const tiers = Array.isArray(meta.freightTiers) ? (meta.freightTiers as FreightTier[]) : null;
    const settings = await this.trading.getSettings(orgId);
    const minMargin = (await this.params(deal, settings, num(deal.vendorRate))).minMargin;
    const packages =
      tiers || meta.meso === true
        ? mesoPackages({
            rate: decision.rate,
            landed: decision.landed,
            minMargin,
            qty: num(deal.qty),
            unit,
            advancePct: settings.advancePct,
            deliveryDays: num(meta.deliveryDays) || 7,
            freightTiers: tiers,
          })
        : [];
    await this.trading.logEvent(orgId, deal.id, { kind: 'offer', reason: `Counter ₹${decision.rate}`, data: { offer, rate: decision.rate, packages } });
    const res = await this.sender.send(orgId, {
      dealId: deal.id,
      to: 'customer',
      text: counterText(decision.rate, unit, packages),
      purpose: 'counter_customer',
      approved,
      approvalPayload: { dealId: deal.id, side: 'customer', action: 'counter', rate: decision.rate },
    });
    if (res.sent) await this.trading.patchDeal(orgId, deal.id, { customerRate: String(decision.rate) });
    return { sent: res.sent, draftId: res.draftId, blocked: res.blocked, packages };
  }

  private async escalate(orgId: string, deal: TradeDealRow, reason: string, offer: number) {
    await this.trading.transition(orgId, deal.id, { to: 'ESCALATED', actor: 'bot', reason: `Negotiation: ${reason}` });
    if (!this.approvals) return;
    await this.approvals
      .request(orgId, deal.id, {
        trigger: 'max_rounds',
        contextLine: `Deal #${deal.dealNo} · the customer still asks ₹${offer} after the last round (our ₹${num(deal.customerRate)}). Please take over. Reply: counter <rate> or NO`,
        payload: { kind: 'send_counter', dealId: deal.id, side: 'customer', action: 'counter', rate: num(deal.customerRate), offer },
      })
      .catch((err: unknown) => this.logger.warn(`escalation approval failed: ${String(err)}`));
  }
}
