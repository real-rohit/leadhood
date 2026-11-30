import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tradeDealItems, tradeDeals, tradeVendorQuotes, type TradeDealRow, type TradeVendorQuoteRow } from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { marginPolicyFor } from '../trading-settings.util.js';
import { TRADE_APPROVALS, approvalIdOf, type TradeApprovalsPort } from '../trading.ports.js';
import { TradeSendService } from '../privacy/trade-send.service.js';
import { itemLine } from '../sourcing/rfq.util.js';
import { hsnGstFor, priceQuote, round2 } from './landed-cost.util.js';
import { customerQuoteText, quotePhotos, quoteValidTill } from './customer-quote.util.js';

export interface LandedCostResult {
  quoteId: string;
  vendorLeadId: string;
  vendorRate: number;
  freight: number;
  other: number;
  landed: number;
  minMargin: number;
  targetMargin: number;
  customerRate: number;
  floor: number;
  hsn: string;
  gstPct: number;
  unit: string;
}

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

/**
 * Landed cost and the customer quote (CONTRACT.md TradePricingService). Numbers come from
 * landed-cost.util.ts; the message goes out through TradeSendService.
 */
@Injectable()
export class TradePricingService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly trading: TradingService,
    private readonly sender: TradeSendService,
    @Optional() @Inject(TRADE_APPROVALS) private readonly approvals?: TradeApprovalsPort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  private async quoteRow(orgId: string, quoteId: string): Promise<TradeVendorQuoteRow> {
    const [q] = await this.db
      .select()
      .from(tradeVendorQuotes)
      .where(and(eq(tradeVendorQuotes.id, quoteId), eq(tradeVendorQuotes.organizationId, orgId)))
      .limit(1);
    if (!q) throw new NotFoundException('Quote not found.');
    return q;
  }

  async landedCost(orgId: string, quoteId: string, _city?: string | null): Promise<LandedCostResult> {
    const q = await this.quoteRow(orgId, quoteId);
    if (q.rate == null) throw new BadRequestException('This quote has no rate yet.');
    const deal = await this.trading.getDealRow(orgId, q.dealId);
    const settings = await this.trading.getSettings(orgId);
    const [item] = await this.db.select().from(tradeDealItems).where(eq(tradeDealItems.id, q.dealItemId)).limit(1);
    const meta = (deal.metadata ?? {}) as Record<string, unknown>;
    const freight = num(q.freightRate ?? deal.freightRate);
    const other = num(deal.otherCostRate);
    const loading = num(meta.loadingRate);
    const policy = marginPolicyFor(settings, (meta.category as string | undefined) ?? null);
    const p = priceQuote({ vendorRate: num(q.rate), freight, loading, other, policy, roundUpTo: settings.roundUpTo });
    const tax = hsnGstFor(item?.spec?.form, `${item?.materialGuess ?? ''} ${deal.requirement?.material ?? ''}`);
    return {
      quoteId: q.id,
      vendorLeadId: q.vendorLeadId,
      vendorRate: num(q.rate),
      freight,
      other: round2(other + loading),
      landed: p.landed,
      minMargin: p.minMargin,
      targetMargin: p.targetMargin,
      customerRate: p.customerRate,
      floor: p.floor,
      hsn: item?.hsnCode || tax.hsn,
      gstPct: item?.gstPct ?? tax.gstPct,
      unit: q.unit || deal.unit,
    };
  }

  /** True when this vendor never had a deal past AGREED with us. */
  private async firstVendorDeal(orgId: string, vendorLeadId: string, dealId: string): Promise<boolean> {
    const rows = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(tradeDeals)
      .where(
        and(
          eq(tradeDeals.organizationId, orgId),
          eq(tradeDeals.chosenVendorLeadId, vendorLeadId),
          ne(tradeDeals.id, dealId),
          inArray(tradeDeals.stage, ['PO_SENT', 'QC_PENDING', 'QC_APPROVED', 'DISPATCHED', 'DELIVERED', 'CLOSED']),
        ),
      );
    return Number(rows[0]?.n ?? 0) === 0;
  }

  async sendCustomerQuote(
    orgId: string,
    dealId: string,
    opts: { quoteId?: string | null; rate?: number | null; dryRun?: boolean; approved?: boolean; actorUserId?: string | null } = {},
  ) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const quoteId = opts.quoteId ?? deal.chosenQuoteId;
    if (!quoteId) throw new BadRequestException('Pick a vendor quote first.');
    const q = await this.quoteRow(orgId, quoteId);
    if (q.dealId !== deal.id) throw new BadRequestException('This quote belongs to another deal.');
    const settings = await this.trading.getSettings(orgId);
    const lc = await this.landedCost(orgId, quoteId);
    const rate = opts.rate != null && opts.rate > 0 ? round2(opts.rate) : lc.customerRate;
    const [item] = await this.db.select().from(tradeDealItems).where(eq(tradeDealItems.id, q.dealItemId)).limit(1);
    const qty = num(item?.qty ?? deal.qty);
    const message = customerQuoteText({
      item: itemLine({ material: item?.materialGuess, spec: item?.spec, requirement: deal.requirement, qty: null, unit: lc.unit }),
      rate,
      unit: lc.unit,
      gstPct: lc.gstPct,
      hsn: lc.hsn,
      includesFreight: lc.freight > 0,
      validityHours: settings.quoteValidityHours,
      stockQty: q.stockQty != null ? num(q.stockQty) : null,
    });
    const media = quotePhotos(q.photos, q.flags);
    // Section 15 triggers: below the floor, value over the limit, first deal with this vendor, unusual rate.
    const triggers: string[] = [];
    if (rate < lc.floor) triggers.push('low_margin');
    if (settings.approvalValueLimit > 0 && qty > 0 && rate * qty > settings.approvalValueLimit) triggers.push('high_value');
    if ((q.flags ?? []).includes('unusual_rate')) triggers.push('unusual_rate');
    if (await this.firstVendorDeal(orgId, q.vendorLeadId, deal.id)) triggers.push('first_vendor_deal');
    // suggestedRate = the engine's rate (landed + target, rounded); customerRate = the rate this quote uses.
    const base = { landed: lc.landed, customerRate: rate, suggestedRate: lc.customerRate, floor: lc.floor, message, photos: media.length };
    // A preview says which approvals a real send would need, so the trader is not surprised.
    if (opts.dryRun) return { ...base, sent: false, dryRun: true, needsApproval: opts.approved ? [] : triggers };

    if (!opts.approved && triggers.length && this.approvals) {
      const res = await this.approvals.request(orgId, deal.id, {
        trigger: triggers[0],
        contextLine: `Deal #${deal.dealNo} · ${itemLine({ material: item?.materialGuess, requirement: deal.requirement, qty, unit: lc.unit })} · customer ₹${rate}, vendor ₹${lc.vendorRate}, freight ₹${lc.freight} → margin ₹${round2(rate - lc.landed)} (min ₹${lc.minMargin}). Approve? Reply: OK / NO / counter ${Math.ceil(lc.floor)}`,
        payload: { kind: 'send_customer_quote', dealId: deal.id, quoteId, rate, triggers },
      });
      await this.trading.logEvent(orgId, deal.id, { kind: 'approval', reason: `Customer quote waits for approval (${triggers.join(', ')})`, data: { quoteId, rate } });
      return { ...base, sent: false, approvalId: approvalIdOf(res), approval: triggers };
    }

    const res = await this.sender.send(orgId, {
      dealId: deal.id,
      to: 'customer',
      text: message,
      media,
      purpose: 'customer_quote',
      approved: opts.approved,
      approvalPayload: { dealId: deal.id, quoteId, rate },
    });
    if (res.sent) {
      const patch = {
        chosenQuoteId: quoteId,
        chosenVendorLeadId: q.vendorLeadId,
        customerRate: String(rate),
        vendorRate: String(lc.vendorRate),
        freightRate: String(lc.freight),
        otherCostRate: String(lc.other),
        marginRate: String(round2(rate - lc.landed)),
        marginPct: lc.landed > 0 ? round2(((rate - lc.landed) / lc.landed) * 100) : null,
        totalValue: qty > 0 ? String(round2(rate * qty)) : null,
        hsnCode: lc.hsn,
        gstPct: lc.gstPct,
        quoteValidTill: quoteValidTill(new Date(), settings.quoteValidityHours),
      };
      if (deal.stage === 'SOURCING') {
        await this.trading.transition(orgId, deal.id, { to: 'QUOTES_IN', actor: 'bot', reason: 'Quote picked' });
      }
      if (deal.stage === 'SOURCING' || deal.stage === 'QUOTES_IN') {
        await this.trading.transition(orgId, deal.id, { to: 'OFFERED', actor: opts.actorUserId ? 'human' : 'bot', actorUserId: opts.actorUserId ?? null, reason: 'Customer quote sent', patch });
      } else {
        await this.trading.patchDeal(orgId, deal.id, patch);
      }
      await this.trading.logEvent(orgId, deal.id, { kind: 'offer', reason: `Quoted ₹${rate} per ${lc.unit}`, data: { quoteId, rate, landed: lc.landed } });
    }
    return { ...base, sent: res.sent, draftId: res.draftId, blocked: res.blocked, text: res.text };
  }

  /** Rates the negotiation engine needs, from the deal (per unit). */
  dealCosts(deal: TradeDealRow): { vendorRate: number; freight: number; other: number; customerRate: number } {
    return { vendorRate: num(deal.vendorRate), freight: num(deal.freightRate), other: num(deal.otherCostRate), customerRate: num(deal.customerRate) };
  }
}
