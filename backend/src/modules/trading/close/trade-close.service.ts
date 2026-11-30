import { BadRequestException, Inject, Injectable, Logger, OnModuleInit, forwardRef } from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  leads,
  tradeDeals,
  tradeDealItems,
  tradePaymentEvents,
  tradePayments,
  tradeVendorQuotes,
  type TradeDealRow,
  type TradeMediaRef,
} from '../../../core/database/schema/index.js';
import { opsStockItems } from '../../../core/database/schema/operations.js';
import { vendorProfiles } from '../../../core/database/schema/vendors.js';
import { ProformaService } from '../../documents/proforma.service.js';
import { OpsPurchaseOrdersService } from '../../operations/forms/purchase-orders.service.js';
import { OpsStockService } from '../../operations/forms/stock.service.js';
import { TradingService } from '../trading.service.js';
import { MONEY_STAGES } from '../trade-state.util.js';
import { marginPolicyFor, stepAutonomy } from '../trading-settings.util.js';
import type { TradingSettings } from '../trading.types.js';
import { evaluateApprovalTriggers } from '../control/approval-triggers.util.js';
import { TradeAlertsService } from '../control/trade-alerts.service.js';
import { TradeApprovalsService } from '../control/trade-approvals.service.js';
import { TradeFulfilmentService } from '../fulfilment/trade-fulfilment.service.js';
import {
  advanceAmount,
  hsnGstForForm,
  materialTitle,
  parseRazorpayPaymentLinkEvent,
  piSpecLines,
  r2,
  razorpayEventId,
  reconfirmChanged,
  vendorAdvanceDue,
} from './close.util.js';
import { TradeRazorpayService } from './trade-razorpay.service.js';

const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const inr = (v: number) => `₹${r2(v).toLocaleString('en-IN')}`;
const WON = [...MONEY_STAGES, 'CLOSED'];

/**
 * Close (spec section 13): vendor reconfirm → PI from the deal (existing proforma module, the org as
 * principal) → Razorpay payment link on the org's own account → verified webhook → ADVANCE_PAID →
 * auto PO (existing purchase orders) → PO_SENT → QC request. Never a PO before the customer advance.
 */
@Injectable()
export class TradeCloseService implements OnModuleInit {
  private readonly logger = new Logger(TradeCloseService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly trading: TradingService,
    private readonly alerts: TradeAlertsService,
    private readonly approvals: TradeApprovalsService,
    private readonly razorpay: TradeRazorpayService,
    private readonly fulfilment: TradeFulfilmentService,
    @Inject(forwardRef(() => ProformaService)) private readonly proformas: ProformaService,
    private readonly purchaseOrders: OpsPurchaseOrdersService,
    private readonly stock: OpsStockService,
  ) {}

  onModuleInit() {
    this.approvals.registerExecutor('close_deal', (org, a) => this.closeDeal(org, a.dealId, { dryRun: false, approvalId: a.id }));
    this.approvals.registerExecutor('accept_vendor_rate', (org, a, p) => this.acceptVendorRate(org, a.dealId, n(p.rate) || null, a.id));
    this.approvals.registerExecutor('send_po', (org, a) => this.sendPo(org, a.dealId, { approvalId: a.id }));
  }

  // ---------------------------------------------------------------- context

  private async context(orgId: string, dealId: string) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const [item] = await this.db.db.select().from(tradeDealItems).where(eq(tradeDealItems.dealId, deal.id)).orderBy(tradeDealItems.createdAt).limit(1);
    const quote = deal.chosenQuoteId
      ? (await this.db.db.select().from(tradeVendorQuotes).where(and(eq(tradeVendorQuotes.id, deal.chosenQuoteId), eq(tradeVendorQuotes.organizationId, orgId))).limit(1))[0]
      : undefined;
    const spec = { ...(item?.spec ?? {}), ...(quote?.thicknessMm && !item?.spec?.thicknessMm ? { thicknessMm: quote.thicknessMm } : {}) };
    const title = materialTitle(item?.materialGuess, spec, deal.requirement ?? {});
    return { deal, item, quote, spec, title, lotNo: quote?.lotNo ?? spec.lotNo ?? null };
  }

  private minMargin(settings: TradingSettings, deal: TradeDealRow): number {
    const policy = marginPolicyFor(settings, (deal.metadata as Record<string, unknown>)?.category as string | undefined);
    const landed = n(deal.vendorRate) + n(deal.freightRate) + n(deal.otherCostRate);
    return Math.max(policy.minMarginPerUnit, (landed * policy.minMarginPct) / 100);
  }

  private marginPerUnit(deal: Pick<TradeDealRow, 'customerRate' | 'vendorRate' | 'freightRate' | 'otherCostRate'>): number {
    return r2(n(deal.customerRate) - n(deal.vendorRate) - n(deal.freightRate) - n(deal.otherCostRate));
  }

  private async vendorParty(orgId: string, vendorLeadId: string) {
    const [lead] = await this.db.db.select({ name: leads.name, phone: leads.phone, company: leads.company }).from(leads).where(and(eq(leads.id, vendorLeadId), eq(leads.organizationId, orgId))).limit(1);
    const [vp] = await this.db.db
      .select({ company: vendorProfiles.company, phone: vendorProfiles.phone, city: vendorProfiles.city })
      .from(vendorProfiles)
      .where(and(eq(vendorProfiles.organizationId, orgId), eq(vendorProfiles.leadId, vendorLeadId)))
      .limit(1);
    return { name: vp?.company || lead?.company || lead?.name || 'Vendor', phone: vp?.phone || lead?.phone || null, city: vp?.city ?? null };
  }

  // ---------------------------------------------------------------- reconfirm

  async reconfirmVendor(orgId: string, dealId: string, opts: { dryRun?: boolean } = {}) {
    const { deal, title, lotNo } = await this.context(orgId, dealId);
    if (deal.stage !== 'AGREED') throw new BadRequestException('Reconfirm the vendor after the customer has agreed.');
    if (!deal.chosenVendorLeadId || !(n(deal.vendorRate) > 0)) throw new BadRequestException('Pick the vendor quote first.');
    const text = [
      `Confirming our order: ${title}`,
      `Quantity: ${n(deal.qty)} ${deal.unit} at ₹${n(deal.vendorRate)} per ${deal.unit}${lotNo ? `, lot ${lotNo}` : ''}.`,
      'Please hold this stock for us and confirm the rate and stock are still the same.',
    ].join('\n');
    if (opts.dryRun) return { dryRun: true, text, to: 'vendor' };
    const settings = await this.trading.getSettings(orgId);
    const res = await this.alerts.sendOrDraft(orgId, { dealId, to: 'vendor', vendorLeadId: deal.chosenVendorLeadId, text, purpose: 'reconfirm' });
    await this.trading.patchDeal(orgId, dealId, {
      slaDueAt: new Date(Date.now() + settings.sla.rfqReplyMinutes * 60_000),
      metadata: { ...(deal.metadata ?? {}), reconfirm: { sentAt: new Date().toISOString(), rate: n(deal.vendorRate), qty: n(deal.qty), sent: res.sent } },
    });
    await this.trading.logEvent(orgId, dealId, { kind: 'note', actor: 'bot', reason: 'Vendor reconfirm asked', data: { sent: res.sent } });
    return { dryRun: false, text, ...res };
  }

  /** Vendor's answer to the reconfirm (A's reply parser or a person). */
  async onReconfirmReply(orgId: string, dealId: string, input: { confirmed: boolean; rate?: number | null; stockQty?: number | null; actorUserId?: string | null }) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    if (deal.stage !== 'AGREED') throw new BadRequestException('This deal is not waiting for a vendor reconfirm.');
    const actor = input.actorUserId ? 'human' : 'bot';
    if (!input.confirmed) {
      await this.trading.transition(orgId, dealId, { to: 'SOURCING', actor, actorUserId: input.actorUserId ?? null, reason: 'Vendor did not reconfirm the stock' });
      const approvers = await this.alerts.approvers(orgId);
      await this.alerts.notify(orgId, approvers, 'Vendor dropped out', `Deal #${deal.dealNo}: the vendor did not reconfirm. The deal is back in sourcing.`, { dealId });
      return { status: 'back_to_sourcing' };
    }
    const settings = await this.trading.getSettings(orgId);
    const change = reconfirmChanged(n(deal.vendorRate), input.rate, n(deal.qty), input.stockQty);
    if (change.rateChanged || change.stockShort) {
      const rate = change.rateChanged ? n(input.rate) : n(deal.vendorRate);
      const after = { ...deal, vendorRate: String(rate) };
      const margin = this.marginPerUnit(after);
      const parts = [
        change.rateChanged ? `vendor rate ₹${n(deal.vendorRate)} → ₹${rate}` : '',
        change.stockShort ? `stock ${n(input.stockQty)} ${deal.unit} (need ${n(deal.qty)})` : '',
        `customer ₹${n(deal.customerRate)} → margin ₹${margin} (min ₹${r2(this.minMargin(settings, after as TradeDealRow))})`,
      ].filter(Boolean);
      const approval = await this.approvals.request(orgId, dealId, {
        trigger: 'vendor_rate_changed',
        contextLine: parts.join(', '),
        payload: { kind: 'accept_vendor_rate', rate, stockQty: input.stockQty ?? null },
      });
      return { status: 'approval_requested', approvalId: approval.id };
    }
    await this.acceptVendorRate(orgId, dealId, null, null, input.actorUserId ?? null);
    return { status: 'reconfirmed' };
  }

  async acceptVendorRate(orgId: string, dealId: string, rate: number | null, approvalId: string | null, actorUserId: string | null = null) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const vendorRate = rate && rate > 0 ? rate : n(deal.vendorRate);
    const margin = this.marginPerUnit({ ...deal, vendorRate: String(vendorRate) });
    const updated = await this.trading.transition(orgId, dealId, {
      to: 'VENDOR_RECONFIRMED',
      actor: approvalId || actorUserId ? 'human' : 'bot',
      actorUserId,
      reason: rate ? `Vendor rate updated to ₹${vendorRate}` : 'Vendor reconfirmed rate and stock',
      data: { approvalId },
      patch: {
        vendorRate: String(vendorRate),
        marginRate: String(margin),
        marginPct: n(deal.customerRate) > 0 ? Math.round((margin / n(deal.customerRate)) * 10000) / 100 : null,
        slaDueAt: null,
      },
    });
    if (deal.chosenQuoteId) await this.db.db.update(tradeVendorQuotes).set({ isConfirmed: true, isFinal: true, updatedAt: new Date() }).where(eq(tradeVendorQuotes.id, deal.chosenQuoteId));
    return updated;
  }

  // ---------------------------------------------------------------- close: PI + payment link

  private async firstDealWithVendor(orgId: string, deal: TradeDealRow): Promise<boolean> {
    if (!deal.chosenVendorLeadId) return false;
    const [row] = await this.db.db
      .select({ id: tradeDeals.id })
      .from(tradeDeals)
      .where(and(eq(tradeDeals.organizationId, orgId), eq(tradeDeals.chosenVendorLeadId, deal.chosenVendorLeadId), ne(tradeDeals.id, deal.id), inArray(tradeDeals.stage, WON as TradeDealRow['stage'][])))
      .limit(1);
    return !row;
  }

  async closeDeal(orgId: string, dealId: string, opts: { dryRun?: boolean; approvalId?: string | null } = {}) {
    const { deal, item, spec, title, lotNo } = await this.context(orgId, dealId);
    if (deal.stage !== 'VENDOR_RECONFIRMED') throw new BadRequestException('Close the deal after the vendor has reconfirmed.');
    if (!deal.customerLeadId) throw new BadRequestException('This deal has no customer lead.');
    const qty = n(deal.qty || item?.qty);
    const rate = n(deal.customerRate);
    if (!(qty > 0) || !(rate > 0)) throw new BadRequestException('The deal needs a quantity and a customer rate.');
    const settings = await this.trading.getSettings(orgId);
    const form = spec.form ?? null;
    const tax = deal.hsnCode && deal.gstPct != null ? { hsn: deal.hsnCode, gstPct: deal.gstPct } : hsnGstForForm(form);
    const meta = (deal.metadata ?? {}) as Record<string, unknown>;
    const customerFreight = n(meta.customerFreightAmount);
    const lines = piSpecLines(spec, { lotNo });
    const subtotal = r2(qty * rate + customerFreight);
    const estimate = r2(subtotal * (1 + tax.gstPct / 100));
    const preview = {
      title,
      qty,
      unit: deal.unit,
      rate,
      hsn: tax.hsn,
      gstPct: tax.gstPct,
      freight: customerFreight,
      specLines: lines,
      advancePct: settings.advancePct,
      estimatedTotal: estimate,
      estimatedAdvance: advanceAmount(estimate, settings.advancePct),
      razorpay: await this.razorpay.configured(orgId),
    };

    if (!opts.approvalId) {
      const hits = evaluateApprovalTriggers(
        {
          marginPerUnit: this.marginPerUnit(deal),
          minMarginPerUnit: this.minMargin(settings, deal),
          totalValue: qty * rate,
          customerAsksCredit: meta.customerAsksCredit === true,
          firstDealWithVendor: await this.firstDealWithVendor(orgId, deal),
          shadowQuote: stepAutonomy(settings, 'close') === 'shadow',
        },
        settings,
      );
      if (hits.length) {
        if (opts.dryRun) return { dryRun: true, needsApproval: hits, preview };
        const approval = await this.approvals.request(orgId, dealId, {
          trigger: hits[0].trigger,
          contextLine: `${title} ${qty} ${deal.unit} · customer ₹${rate} · PI ${inr(estimate)} · ${hits.map((h) => h.reason).join('; ')}`,
          payload: { kind: 'close_deal' },
        });
        return { dryRun: false, approvalRequested: true, approvalId: approval.id, reasons: hits };
      }
    }
    if (opts.dryRun) return { dryRun: true, needsApproval: [], preview };

    const scope = await this.alerts.ownerScope(orgId);
    if (!scope.userId) throw new BadRequestException('The organization has no owner to issue the PI.');
    // 1. Draft PI from the deal (buyer = customer lead, seller = the org's own firm), then our lines.
    const draft = await this.proformas.createFromPicks(orgId, deal.customerLeadId, [{ description: title, quantity: qty, unit: deal.unit, rate }], {
      createdBy: deal.ownerUserId ?? scope.userId,
      notes: [`Deal #${deal.dealNo}`, ...lines].join('\n'),
    });
    const full = await this.proformas.get(orgId, draft.id, scope);
    const items = (full.data.items ?? []).map((it) => ({ ...it, hsn: tax.hsn, taxRatePct: tax.gstPct }));
    const charges = customerFreight > 0 ? [...(full.data.charges ?? []).filter((c) => c.key !== 'freight'), { key: 'freight', label: 'Freight', amount: customerFreight, taxable: true }] : full.data.charges ?? [];
    await this.proformas.update(orgId, draft.id, scope, { data: { items, charges, terms: { ...full.data.terms, advancePct: settings.advancePct } } });
    const pi = await this.proformas.generate(orgId, draft.id, scope);
    if (pi.status === 'pending_approval' || !pi.pdfKey) throw new BadRequestException('The PI could not be generated. Open it in Proforma invoices.');
    const grandTotal = n(pi.grandTotal);
    const advance = advanceAmount(grandTotal, settings.advancePct) || Math.round(grandTotal);

    // 2. Payment link on the org's Razorpay (optional: without keys the customer pays by bank).
    let link: { url: string; paymentId: string } | null = null;
    if (preview.razorpay && advance > 0) {
      const [pay] = await this.db.db
        .insert(tradePayments)
        .values({ organizationId: orgId, dealId, proformaId: draft.id, kind: 'advance', provider: 'razorpay', amount: String(advance), status: 'created' })
        .returning();
      try {
        const [cust] = await this.db.db.select({ name: leads.name, phone: leads.phone }).from(leads).where(eq(leads.id, deal.customerLeadId)).limit(1);
        const rp = await this.razorpay.createPaymentLink(orgId, {
          amount: advance,
          description: `Advance for PI ${pi.number ?? ''} (Deal #${deal.dealNo})`.trim(),
          referenceId: `trade_${pay.id.replace(/-/g, '').slice(0, 30)}`,
          customerName: cust?.name ?? null,
          customerPhone: cust?.phone ?? null,
          expireBy: new Date(Date.now() + Math.max(settings.quoteValidityHours, 24) * 3600_000),
          notes: { organizationId: orgId, dealId, tradePaymentId: pay.id },
        });
        await this.db.db.update(tradePayments).set({ providerLinkId: rp.id, shortUrl: rp.short_url, updatedAt: new Date() }).where(eq(tradePayments.id, pay.id));
        link = { url: rp.short_url, paymentId: pay.id };
      } catch (e) {
        await this.db.db.update(tradePayments).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(tradePayments.id, pay.id));
        await this.trading.logEvent(orgId, dealId, { kind: 'payment', actor: 'bot', reason: 'Payment link not created', data: { error: (e as Error).message } });
      }
    }

    // 3. Send PI + link through the trading send path.
    const pdf = await this.proformas.pdfLink(orgId, draft.id, scope).catch(() => null);
    const text = [
      `Proforma invoice ${pi.number} for ${title}: total ${inr(grandTotal)}.`,
      `Advance ${settings.advancePct}%: ${inr(advance)}.`,
      link ? `Pay the advance here: ${link.url}` : 'Please pay the advance by bank transfer to the account on the PI.',
      'If you pay by bank transfer, please send the payment screenshot here.',
    ].join('\n');
    const media: TradeMediaRef[] = pdf ? [{ url: pdf.url, mediaType: 'document' }] : [];
    const sent = await this.alerts.sendOrDraft(orgId, { dealId, to: 'customer', text, media, purpose: 'pi', approvalId: opts.approvalId ?? null });
    if (sent.sent) await this.proformas.markSent(orgId, draft.id, scope).catch((e: Error) => this.logger.warn(`PI ${draft.id} not marked sent: ${e.message}`));
    await this.trading.transition(orgId, dealId, {
      to: 'PI_SENT',
      actor: opts.approvalId ? 'human' : 'bot',
      reason: `PI ${pi.number} ${sent.sent ? 'sent' : 'ready (not sent)'}`,
      data: { proformaId: draft.id, paymentLink: link?.url ?? null, approvalId: opts.approvalId ?? null },
      patch: {
        proformaId: draft.id,
        totalValue: String(grandTotal),
        gstPct: tax.gstPct,
        hsnCode: tax.hsn,
        slaDueAt: new Date(Date.now() + settings.quoteValidityHours * 3600_000),
      },
    });
    return { dryRun: false, proformaId: draft.id, number: pi.number, grandTotal, advance, paymentLink: link?.url ?? null, sent: sent.sent, blocked: sent.blocked ?? null };
  }

  async listPayments(orgId: string, dealId: string) {
    return this.db.db.select().from(tradePayments).where(and(eq(tradePayments.organizationId, orgId), eq(tradePayments.dealId, dealId))).orderBy(desc(tradePayments.createdAt));
  }

  /** A bank-transfer screenshot: only an accounts task to verify it. Never moves the deal. */
  async paymentProof(orgId: string, dealId: string, input: { media?: TradeMediaRef[]; note?: string | null; amount?: number | null }) {
    const deal = await this.trading.getDealRow(orgId, dealId);
    const approvers = await this.alerts.approvers(orgId);
    const taskIds = await this.alerts.createTask(orgId, {
      title: `Verify bank transfer for Deal #${deal.dealNo}`,
      description: [
        input.amount ? `Customer says they paid ${inr(n(input.amount))}.` : 'Customer sent a payment screenshot.',
        'Check the bank statement. If the money is in, add the payment on the PI and move the deal to Advance paid.',
        input.note ? `Note: ${String(input.note).slice(0, 500)}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      assignees: approvers,
      dealId,
      leadId: deal.customerLeadId,
      taskType: 'trade_payment_verify',
    });
    await this.trading.logEvent(orgId, dealId, { kind: 'payment', actor: 'bot', reason: 'Bank transfer proof received: accounts to verify', data: { media: input.media ?? [], taskIds } });
    return { taskIds };
  }

  // ---------------------------------------------------------------- Razorpay webhook

  async handleWebhook(orgId: string, rawBody: Buffer | string | undefined, signature: string | undefined, eventHeader: string | undefined, payload: unknown): Promise<{ status: number; body?: unknown }> {
    if (!(await this.razorpay.verifyWebhook(orgId, rawBody, signature))) return { status: 401 };
    const parsed = parseRazorpayPaymentLinkEvent(payload);
    if (!parsed?.linkId) return { status: 200, body: { ignored: true } };
    const eventId = razorpayEventId(eventHeader, parsed);
    if (!eventId) return { status: 200, body: { ignored: true } };
    const [pay] = await this.db.db.select().from(tradePayments).where(and(eq(tradePayments.organizationId, orgId), eq(tradePayments.providerLinkId, parsed.linkId))).limit(1);
    if (!pay) return { status: 200, body: { ignored: true } };
    const [fresh] = await this.db.db.insert(tradePaymentEvents).values({ eventId, organizationId: orgId, paymentId: pay.id }).onConflictDoNothing().returning();
    if (!fresh) return { status: 200, body: { duplicate: true } };
    try {
      await this.applyPayment(orgId, pay.id, parsed, eventId);
      return { status: 200, body: { ok: true } };
    } catch (e) {
      // Let Razorpay retry: forget the event id.
      await this.db.db.delete(tradePaymentEvents).where(eq(tradePaymentEvents.eventId, eventId)).catch(() => undefined);
      this.logger.error(`trading Razorpay webhook ${eventId} failed: ${(e as Error).message}`);
      return { status: 500 };
    }
  }

  private async applyPayment(orgId: string, paymentId: string, parsed: NonNullable<ReturnType<typeof parseRazorpayPaymentLinkEvent>>, eventId: string) {
    const [pay] = await this.db.db.select().from(tradePayments).where(eq(tradePayments.id, paymentId)).limit(1);
    const before = n(pay.amountPaid);
    const total = Math.max(before, parsed.amountPaid); // amount_paid on the link is cumulative
    const delta = r2(total - before);
    const full = parsed.linkStatus === 'paid' || total >= n(pay.amount);
    await this.db.db
      .update(tradePayments)
      .set({ amountPaid: String(total), status: full ? 'paid' : 'partially_paid', paidAt: full ? new Date() : pay.paidAt, lastEventId: eventId, updatedAt: new Date() })
      .where(eq(tradePayments.id, pay.id));
    if (delta <= 0) return;
    await this.db.db
      .update(tradeDeals)
      .set({ customerAdvanceReceived: sql`${tradeDeals.customerAdvanceReceived} + ${delta}`, updatedAt: new Date() })
      .where(and(eq(tradeDeals.id, pay.dealId), eq(tradeDeals.organizationId, orgId)));
    const scope = await this.alerts.ownerScope(orgId);
    if (pay.proformaId && scope.userId) {
      await this.proformas
        .addPayment(orgId, pay.proformaId, scope, { amount: delta, mode: 'other', reference: `Razorpay ${parsed.paymentId ?? parsed.linkId}`, note: 'Razorpay payment link (trading desk)' })
        .catch((e: Error) => this.logger.warn(`PI payment not added for ${pay.proformaId}: ${e.message}`));
    }
    await this.trading.logEvent(orgId, pay.dealId, { kind: 'payment', actor: 'system', reason: `Razorpay payment ${inr(delta)} received`, data: { paymentId: pay.id, eventId, total, full } });
    const deal = await this.trading.getDealRow(orgId, pay.dealId);
    const approvers = await this.alerts.approvers(orgId);
    if (!full) {
      await this.alerts.notify(orgId, approvers, 'Part payment received', `Deal #${deal.dealNo}: ${inr(total)} of ${inr(n(pay.amount))} advance received.`, { dealId: deal.id });
      return;
    }
    if (deal.stage === 'PI_SENT') {
      await this.trading.transition(orgId, deal.id, { to: 'ADVANCE_PAID', actor: 'system', reason: 'Advance paid (Razorpay, verified)', data: { paymentId: pay.id, eventId }, patch: { slaDueAt: null } });
      await this.alerts.notify(orgId, approvers, 'Advance received', `Deal #${deal.dealNo}: advance ${inr(total)} received. Sending the PO to the vendor.`, { dealId: deal.id });
      await this.sendPo(orgId, deal.id, {}).catch((e: Error) => this.logger.warn(`auto PO for deal ${deal.id} failed: ${e.message}`));
    }
  }

  // ---------------------------------------------------------------- PO

  async sendPo(orgId: string, dealId: string, opts: { approvalId?: string | null; dryRun?: boolean } = {}) {
    const { deal, title, lotNo } = await this.context(orgId, dealId);
    if (deal.stage !== 'ADVANCE_PAID') throw new BadRequestException('A PO goes out only after the customer advance is paid.');
    if (!(n(deal.customerAdvanceReceived) > 0)) throw new BadRequestException('A PO goes out only after the customer advance is paid.');
    if (!deal.chosenVendorLeadId || !(n(deal.vendorRate) > 0) || !(n(deal.qty) > 0)) throw new BadRequestException('The deal needs a vendor, a vendor rate and a quantity.');
    const settings = await this.trading.getSettings(orgId);
    const vendorAdvance = vendorAdvanceDue(settings.vendorPaymentTerms, n(deal.vendorRate), n(deal.qty), settings.advancePct);
    if (!opts.approvalId && vendorAdvance > n(deal.customerAdvanceReceived)) {
      if (opts.dryRun) return { dryRun: true, needsApproval: ['unbacked_exposure'] };
      const a = await this.approvals.request(orgId, dealId, {
        trigger: 'unbacked_exposure',
        contextLine: `PO to vendor needs advance ${inr(vendorAdvance)} but customer paid ${inr(n(deal.customerAdvanceReceived))}`,
        payload: { kind: 'send_po' },
      });
      return { approvalRequested: true, approvalId: a.id };
    }
    const meta = (deal.metadata ?? {}) as Record<string, unknown>;
    const dispatchBy = typeof meta.dispatchDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.dispatchDate) ? meta.dispatchDate : new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
    const extra = [
      lotNo ? `Lot: ${lotNo}` : '',
      `Dispatch by: ${dispatchBy}`,
      `QC: send QC photos as per our protocol before loading; dispatch only after our OK (photo match ${settings.qcPhotoMatchMin}% or more).`,
      settings.vendorPaymentTerms === 'advance' ? `Advance: ${inr(vendorAdvance)}` : settings.vendorPaymentTerms === 'after_qc' ? 'Payment: after QC approval' : 'Payment: after dispatch',
    ].filter(Boolean);
    if (opts.dryRun) return { dryRun: true, needsApproval: [], lines: extra };
    if (deal.purchaseOrderId) return { purchaseOrderId: deal.purchaseOrderId, existing: true };

    const scope = await this.alerts.ownerScope(orgId);
    const vendor = await this.vendorParty(orgId, deal.chosenVendorLeadId);
    const [found] = await this.db.db
      .select({ id: opsStockItems.id })
      .from(opsStockItems)
      .where(and(eq(opsStockItems.organizationId, orgId), sql`lower(${opsStockItems.name}) = lower(${title})`))
      .limit(1);
    const itemId = found?.id ?? (await this.stock.createItem(orgId, title, deal.unit, scope.userId)).id;
    const po = await this.purchaseOrders.create(orgId, scope.userId, {
      vendorName: vendor.name,
      vendorPhone: vendor.phone ?? undefined,
      note: [`Deal #${deal.dealNo}`, ...extra].join(' · ').slice(0, 500),
      expectedOn: dispatchBy,
      lines: [{ itemId, qty: n(deal.qty), rate: n(deal.vendorRate) }],
    });
    const approved = await this.purchaseOrders.approve(orgId, po.id, scope.userId, scope.role);
    const text = [approved.message, ...extra.filter((l) => !approved.message.includes(l))].join('\n');
    const res = await this.alerts.sendOrDraft(orgId, { dealId, to: 'vendor', vendorLeadId: deal.chosenVendorLeadId, text, purpose: 'po', approvalId: opts.approvalId ?? null });
    await this.trading.transition(orgId, dealId, {
      to: 'PO_SENT',
      actor: opts.approvalId ? 'human' : 'bot',
      reason: `PO ${approved.number} ${res.sent ? 'sent' : 'ready (not sent)'}`,
      data: { purchaseOrderId: po.id, approvalId: opts.approvalId ?? null },
      patch: { purchaseOrderId: po.id },
    });
    await this.fulfilment.requestQc(orgId, dealId).catch((e: Error) => this.logger.warn(`QC request for deal ${dealId} failed: ${e.message}`));
    return { purchaseOrderId: po.id, number: approved.number, sent: res.sent, blocked: res.blocked ?? null };
  }
}
