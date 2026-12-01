import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tradeDealItems, tradeRelayThreads, tradeVendorQuotes, type TradeDealRow, type TradeRelayThreadRow } from '../../../core/database/schema/index.js';
import { TradingService } from '../trading.service.js';
import { TRADING_QUEUE } from '../trading.types.js';
import { TRADE_APPROVALS, TRADE_KNOWLEDGE, type TradeApprovalsPort, type TradeKnowledgePort } from '../trading.ports.js';
import { TRADING_JOBS, tradingJobId } from '../trading-jobs.js';
import { TradeSendService } from '../privacy/trade-send.service.js';
import { CUSTOMER_CHECKING_TEXT, itemLine } from '../sourcing/rfq.util.js';
import { IDENTITY_ANSWER_TEXT, answerFromQuote, asksForIdentity, questionSimilarity, relayTimeoutStep, vendorQuestionText } from './relay.util.js';

/** Stone Gyaan / past answers below this are not trusted. */
const KB_MIN_CONFIDENCE = 0.7;
const PAST_MIN_SIMILARITY = 0.7;

/**
 * Q&A relay (CONTRACT.md TradeRelayService, spec section 12). Answer first from the chosen quote's
 * data, then Stone Gyaan, then past relay answers; else ask ONLY the chosen vendor (identity removed),
 * remind at 20 min, at 45 min ask another vendor who quoted or escalate. The customer gets at most one
 * "still checking" update per question. Names, numbers, city and other vendors' rates never pass.
 */
@Injectable()
export class TradeRelayService {
  private readonly logger = new Logger(TradeRelayService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly trading: TradingService,
    private readonly sender: TradeSendService,
    @InjectQueue(TRADING_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(TRADE_KNOWLEDGE) private readonly knowledge?: TradeKnowledgePort,
    @Optional() @Inject(TRADE_APPROVALS) private readonly approvals?: TradeApprovalsPort,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async list(orgId: string, dealId: string): Promise<TradeRelayThreadRow[]> {
    const deal = await this.trading.getDealRow(orgId, dealId);
    return this.db.select().from(tradeRelayThreads).where(and(eq(tradeRelayThreads.dealId, deal.id), eq(tradeRelayThreads.organizationId, orgId))).orderBy(desc(tradeRelayThreads.askedAt));
  }

  private async material(deal: TradeDealRow): Promise<{ material: string; line: string }> {
    const [it] = await this.db.select().from(tradeDealItems).where(eq(tradeDealItems.dealId, deal.id)).orderBy(asc(tradeDealItems.createdAt)).limit(1);
    const material = it?.materialGuess || deal.requirement?.material || '';
    return { material, line: itemLine({ material, spec: it?.spec, requirement: deal.requirement, qty: null, unit: deal.unit }) };
  }

  private async answerCustomer(orgId: string, deal: TradeDealRow, threadId: string, answer: string, by: 'bot_kb' | 'vendor' | 'human', dryRun?: boolean) {
    if (dryRun) return { answeredBy: by, answer, sent: false, dryRun: true };
    const res = await this.sender.send(orgId, { dealId: deal.id, to: 'customer', text: answer, purpose: 'relay_customer', approvalPayload: { dealId: deal.id, threadId, answer } });
    await this.db
      .update(tradeRelayThreads)
      .set({ answer, answeredBy: by, status: 'answered', answeredAt: new Date() })
      .where(eq(tradeRelayThreads.id, threadId));
    return { answeredBy: by, answer, sent: res.sent, draftId: res.draftId, blocked: res.blocked };
  }

  /** A customer question on a deal. */
  async ask(orgId: string, dealId: string, question: string, customerMessageId?: string | null, opts: { dryRun?: boolean } = {}) {
    const q = String(question ?? '').trim();
    if (!q) throw new BadRequestException('Question is empty.');
    const deal = await this.trading.getDealRow(orgId, dealId);
    const { material, line } = await this.material(deal);
    const [thread] = opts.dryRun
      ? [{ id: 'dry-run' } as TradeRelayThreadRow]
      : await this.db
          .insert(tradeRelayThreads)
          .values({ organizationId: orgId, dealId: deal.id, vendorLeadId: deal.chosenVendorLeadId, customerMessageId: customerMessageId ?? null, question: q.slice(0, 2000) })
          .returning();

    // 0. Who / where is the supplier: a fixed answer, never relayed.
    if (asksForIdentity(q)) return { threadId: thread.id, ...(await this.answerCustomer(orgId, deal, thread.id, IDENTITY_ANSWER_TEXT, 'bot_kb', opts.dryRun)) };

    // 1. The chosen quote's own data.
    if (deal.chosenQuoteId) {
      const [quote] = await this.db.select().from(tradeVendorQuotes).where(eq(tradeVendorQuotes.id, deal.chosenQuoteId)).limit(1);
      const a = answerFromQuote(q, quote ? { size: quote.size, thicknessMm: quote.thicknessMm, finish: quote.finish, stockQty: quote.stockQty, unit: quote.unit, lotNo: quote.lotNo } : null);
      if (a) return { threadId: thread.id, ...(await this.answerCustomer(orgId, deal, thread.id, a, 'bot_kb', opts.dryRun)) };
    }

    // 2. Stone Gyaan.
    if (this.knowledge && material) {
      const kb = await this.knowledge.lookup(orgId, material, q).catch(() => null);
      if (kb && kb.confidence >= KB_MIN_CONFIDENCE && kb.answer.trim()) return { threadId: thread.id, ...(await this.answerCustomer(orgId, deal, thread.id, kb.answer.trim(), 'bot_kb', opts.dryRun)) };
    }

    // 3. Past relay answers on the same material.
    const past = await this.pastAnswer(orgId, deal.id, material, q);
    if (past) return { threadId: thread.id, ...(await this.answerCustomer(orgId, deal, thread.id, past, 'bot_kb', opts.dryRun)) };

    // 4. Ask only the chosen vendor.
    if (!deal.chosenVendorLeadId) {
      if (!opts.dryRun) await this.escalateThread(orgId, deal, thread.id, q, 'no vendor chosen yet');
      return { threadId: thread.id, askedVendor: false, escalated: true };
    }
    const vendorQuestion = vendorQuestionText(q, line);
    if (opts.dryRun) return { threadId: thread.id, askedVendor: true, vendorQuestion, dryRun: true };
    const res = await this.sender.send(orgId, { dealId: deal.id, to: 'vendor', vendorLeadId: deal.chosenVendorLeadId, text: vendorQuestion, purpose: 'relay_vendor' });
    await this.db.update(tradeRelayThreads).set({ vendorQuestion, status: 'asked_vendor', askedAt: new Date() }).where(eq(tradeRelayThreads.id, thread.id));
    const settings = await this.trading.getSettings(orgId);
    await this.schedule(orgId, thread.id, settings.relay.reminderMinutes);
    return { threadId: thread.id, askedVendor: true, sent: res.sent, draftId: res.draftId, blocked: res.blocked };
  }

  private async schedule(orgId: string, threadId: string, minutes: number) {
    await this.queue
      .add(TRADING_JOBS.RELAY_TIMEOUT, { orgId, threadId }, { delay: minutes * 60_000, jobId: tradingJobId(TRADING_JOBS.RELAY_TIMEOUT, threadId, minutes), removeOnComplete: true, removeOnFail: 50 })
      .catch((err: unknown) => this.logger.warn(`relay timeout not queued: ${String(err)}`));
  }

  private async pastAnswer(orgId: string, dealId: string, material: string, q: string): Promise<string | null> {
    if (!material) return null;
    const rows = await this.db.execute(sql`
      SELECT t.question, t.answer FROM trade_relay_threads t
      JOIN trade_deal_items i ON i.deal_id = t.deal_id
      WHERE t.organization_id = ${orgId}::uuid AND t.deal_id <> ${dealId}::uuid AND t.status = 'answered'
        AND t.answered_by IN ('vendor', 'human') AND t.answer IS NOT NULL
        AND lower(i.material_guess) = lower(${material})
      ORDER BY t.answered_at DESC LIMIT 50
    `);
    let best: { s: number; a: string } | null = null;
    for (const r of rows as unknown as Array<{ question: string; answer: string }>) {
      const s = questionSimilarity(q, r.question);
      if (s >= PAST_MIN_SIMILARITY && (!best || s > best.s)) best = { s, a: r.answer };
    }
    return best?.a ?? null;
  }

  /** A vendor message on a deal with an open question to that vendor. Returns true when it was the answer. */
  async ingestVendorAnswer(orgId: string, dealId: string, vendorLeadId: string, text: string, messageId?: string | null): Promise<boolean> {
    const answer = String(text ?? '').trim();
    if (!answer) return false;
    const [thread] = await this.db
      .select()
      .from(tradeRelayThreads)
      .where(and(eq(tradeRelayThreads.dealId, dealId), eq(tradeRelayThreads.organizationId, orgId), eq(tradeRelayThreads.vendorLeadId, vendorLeadId), eq(tradeRelayThreads.status, 'asked_vendor')))
      .orderBy(asc(tradeRelayThreads.askedAt))
      .limit(1);
    if (!thread) return false;
    const deal = await this.trading.getDealRow(orgId, dealId);
    await this.db.update(tradeRelayThreads).set({ vendorMessageId: messageId ?? null }).where(eq(tradeRelayThreads.id, thread.id));
    await this.answerCustomer(orgId, deal, thread.id, `About your question: ${answer.slice(0, 600)}`, 'vendor');
    if (this.knowledge?.learn) {
      const { material } = await this.material(deal);
      if (material) await this.knowledge.learn(orgId, material, thread.question, answer).catch(() => undefined);
    }
    return true;
  }

  /** Relay timeout job: remind at 20 min (and the one "checking" update), at 45 min another vendor or escalate. */
  async onTimeout(orgId: string, threadId: string) {
    const [t] = await this.db.select().from(tradeRelayThreads).where(and(eq(tradeRelayThreads.id, threadId), eq(tradeRelayThreads.organizationId, orgId))).limit(1);
    if (!t) throw new NotFoundException('Relay question not found.');
    if (t.status !== 'asked_vendor') return { skipped: true };
    const settings = await this.trading.getSettings(orgId);
    const deal = await this.trading.getDealRow(orgId, t.dealId);
    const minutes = (Date.now() - new Date(t.askedAt).getTime()) / 60_000;
    const others = await this.db
      .selectDistinct({ vendorLeadId: tradeVendorQuotes.vendorLeadId })
      .from(tradeVendorQuotes)
      .where(and(eq(tradeVendorQuotes.dealId, t.dealId), t.vendorLeadId ? ne(tradeVendorQuotes.vendorLeadId, t.vendorLeadId) : sql`true`, sql`${tradeVendorQuotes.rate} IS NOT NULL`));
    // reminderCount: 1 = reminded, 2 = moved to another vendor once (then the next timeout escalates).
    const step = relayTimeoutStep(minutes, t.reminderCount, others.length > 0 && t.reminderCount < 2, settings.relay.reminderMinutes, settings.relay.fallbackMinutes);
    if (step === 'wait') {
      await this.schedule(orgId, t.id, Math.max(1, Math.ceil(settings.relay.fallbackMinutes - minutes)));
      return { step };
    }
    if (step === 'remind_vendor') {
      if (t.vendorLeadId && t.vendorQuestion) await this.sender.send(orgId, { dealId: deal.id, to: 'vendor', vendorLeadId: t.vendorLeadId, text: `Reminder: ${t.vendorQuestion}`, purpose: 'relay_vendor' });
      await this.sender.send(orgId, { dealId: deal.id, to: 'customer', text: CUSTOMER_CHECKING_TEXT, purpose: 'relay_update' });
      await this.db.update(tradeRelayThreads).set({ reminderCount: 1 }).where(eq(tradeRelayThreads.id, t.id));
      await this.schedule(orgId, t.id, Math.max(1, Math.ceil(settings.relay.fallbackMinutes - minutes)));
      return { step };
    }
    if (step === 'other_vendor') {
      const next = others[0].vendorLeadId;
      const text = t.vendorQuestion ?? vendorQuestionText(t.question, (await this.material(deal)).line);
      await this.sender.send(orgId, { dealId: deal.id, to: 'vendor', vendorLeadId: next, text, purpose: 'relay_vendor' });
      await this.db.update(tradeRelayThreads).set({ vendorLeadId: next, reminderCount: 2, askedAt: new Date() }).where(eq(tradeRelayThreads.id, t.id));
      await this.schedule(orgId, t.id, settings.relay.fallbackMinutes);
      return { step, vendorLeadId: next };
    }
    await this.escalateThread(orgId, deal, t.id, t.question, 'no vendor answer in time');
    return { step };
  }

  private async escalateThread(orgId: string, deal: TradeDealRow, threadId: string, question: string, why: string) {
    await this.db.update(tradeRelayThreads).set({ status: 'escalated' }).where(eq(tradeRelayThreads.id, threadId));
    await this.trading.logEvent(orgId, deal.id, { kind: 'relay', reason: `Customer question needs a person (${why})`, data: { threadId } });
    if (!this.approvals) return;
    await this.approvals
      .request(orgId, deal.id, {
        trigger: 'relay_escalated',
        contextLine: `Deal #${deal.dealNo} · the customer asked: "${question.slice(0, 160)}" and no answer was found (${why}). Please answer in the chat.`,
        payload: { kind: 'blocked_send', threadId },
      })
      .catch(() => undefined);
  }

  /** Open questions on these deals asked to this vendor (for the inbound router). */
  async openThreadDealIds(orgId: string, vendorLeadId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ dealId: tradeRelayThreads.dealId })
      .from(tradeRelayThreads)
      .where(and(eq(tradeRelayThreads.organizationId, orgId), eq(tradeRelayThreads.vendorLeadId, vendorLeadId), inArray(tradeRelayThreads.status, ['asked_vendor'])));
    return rows.map((r) => r.dealId);
  }
}
