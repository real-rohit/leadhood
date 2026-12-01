import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { conversations, tradeRelayThreads } from '../../core/database/schema/index.js';
import { TradeSendService, type TradeSendInput as ATradeSendInput, type TradeSendPurpose } from './privacy/trade-send.service.js';
import { TradePricingService } from './pricing/trade-pricing.service.js';
import { TradeNegotiationService } from './negotiation/trade-negotiation.service.js';
import { TradeSourcingService } from './sourcing/trade-sourcing.service.js';
import { TradeApprovalsService } from './control/trade-approvals.service.js';
import { TradeKnowledgeService } from './knowledge/trade-knowledge.service.js';
import type { TradeActionsPort, TradeSendInput as BTradeSendInput, TradeSendPort, TradeSendResult } from './control/trade-send.port.js';
import type { TradeApprovalRequest, TradeApprovalsPort, TradeKnowledgePort } from './trading.ports.js';

const A_PURPOSES: TradeSendPurpose[] = [
  'rfq', 'rfq_reminder', 'unit_question', 'hold', 'customer_quote', 'relay_vendor', 'relay_customer',
  'relay_update', 'counter_customer', 'counter_vendor', 'accept', 'other',
];

/**
 * Wires part B (close / fulfilment / control / knowledge) to part A (sourcing / pricing / relay /
 * negotiation / send) at merge time. Each side kept its own small port; these adapters translate.
 */

/** B → A: the one trading send path. B's purposes (reconfirm, pi, po, qc_request …) count as 'other' for autonomy; an approval id means a person approved this send. */
@Injectable()
export class TradeSendBridge implements TradeSendPort {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get sender(): TradeSendService {
    return this.moduleRef.get(TradeSendService, { strict: false });
  }

  async send(orgId: string, input: BTradeSendInput): Promise<TradeSendResult> {
    const purpose: TradeSendPurpose = A_PURPOSES.includes(input.purpose as TradeSendPurpose) ? (input.purpose as TradeSendPurpose) : 'other';
    const req: ATradeSendInput = {
      dealId: input.dealId,
      to: input.to,
      vendorLeadId: input.vendorLeadId ?? null,
      text: input.text,
      media: input.media as ATradeSendInput['media'],
      purpose,
      approved: Boolean(input.approvalId),
      contextLine: undefined,
    };
    const res = await this.sender.send(orgId, req);
    return { sent: res.sent, blocked: res.blocked, draftId: res.draftId };
  }
}

/** B runs an approved payload through A's services. */
@Injectable()
export class TradeActionsBridge implements TradeActionsPort {
  constructor(private readonly db: DatabaseService, private readonly moduleRef: ModuleRef) {}

  private get sender() { return this.moduleRef.get(TradeSendService, { strict: false }); }
  private get pricing() { return this.moduleRef.get(TradePricingService, { strict: false }); }
  private get negotiation() { return this.moduleRef.get(TradeNegotiationService, { strict: false }); }
  private get sourcing() { return this.moduleRef.get(TradeSourcingService, { strict: false }); }

  sendCustomerQuote(orgId: string, dealId: string, input: { quoteId?: string | null; rate?: number | null; dryRun: boolean }) {
    return this.pricing.sendCustomerQuote(orgId, dealId, { quoteId: input.quoteId ?? undefined, rate: input.rate ?? undefined, dryRun: input.dryRun, approved: true });
  }

  async sendCounter(orgId: string, dealId: string, input: { side: 'customer' | 'vendor'; rate: number; vendorLeadId?: string | null }) {
    if (input.side === 'customer') return this.negotiation.sendDecided(orgId, dealId, { action: 'counter', rate: input.rate }, { approved: true });
    return this.sender.send(orgId, {
      dealId,
      to: 'vendor',
      vendorLeadId: input.vendorLeadId ?? null,
      text: `Can you do it at ₹${input.rate}? Please share your best rate.`,
      purpose: 'counter_vendor',
      approved: true,
    });
  }

  sendRfq(orgId: string, dealItemId: string, input: { vendorLeadIds?: string[]; topN?: number; dryRun: boolean }) {
    return this.sourcing.sendRfq(orgId, dealItemId, { vendorLeadIds: input.vendorLeadIds, topN: input.topN, dryRun: input.dryRun });
  }

  async relayAnswer(orgId: string, threadId: string, input: { answer?: string | null }) {
    const [t] = await this.db.db.select().from(tradeRelayThreads).where(and(eq(tradeRelayThreads.id, threadId), eq(tradeRelayThreads.organizationId, orgId))).limit(1);
    if (!t) return { sent: false, blocked: 'not_found' };
    const answer = (input.answer ?? t.answer ?? '').trim();
    if (!answer) return { sent: false, blocked: 'empty' };
    const res = await this.sender.send(orgId, { dealId: t.dealId, to: 'customer', text: answer, purpose: 'relay_customer', approved: true });
    if (res.sent) {
      await this.db.db.update(tradeRelayThreads).set({ answer, status: 'answered', answeredAt: new Date() }).where(eq(tradeRelayThreads.id, threadId));
    }
    return res;
  }

  /** A held message (shadow / assisted) that a person approved: send it exactly as drafted. */
  sendTradeMessage(orgId: string, send: Record<string, unknown>) {
    return this.sender.send(orgId, { ...(send as unknown as ATradeSendInput), approved: true });
  }
}

/** A → B: approvals. A's inbound hook passes the conversation; B identifies approvers by phone. */
@Injectable()
export class TradeApprovalsBridge implements TradeApprovalsPort {
  constructor(private readonly db: DatabaseService, private readonly moduleRef: ModuleRef) {}

  private get approvals() { return this.moduleRef.get(TradeApprovalsService, { strict: false }); }

  request(orgId: string, dealId: string, req: TradeApprovalRequest) {
    return this.approvals.request(orgId, dealId, { trigger: req.trigger, contextLine: req.contextLine, payload: req.payload } as never);
  }

  async fromReply(orgId: string, conversationId: string, text: string): Promise<{ handled: boolean }> {
    const [c] = await this.db.db.select({ phone: conversations.customerPhone }).from(conversations).where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, orgId))).limit(1);
    if (!c?.phone) return { handled: false };
    const r = await this.approvals.fromReply(orgId, { fromPhone: c.phone, text });
    return { handled: r.handled };
  }
}

/** A → B: Stone Gyaan + Rate Index. */
@Injectable()
export class TradeKnowledgeBridge implements TradeKnowledgePort {
  constructor(private readonly moduleRef: ModuleRef) {}

  private get knowledge() { return this.moduleRef.get(TradeKnowledgeService, { strict: false }); }

  lookup(orgId: string, material: string, question: string) {
    return this.knowledge.lookup(orgId, material, question);
  }

  rateRange(orgId: string, material: string, city?: string | null) {
    return this.knowledge.rateRange(orgId, material, city ?? null);
  }

  /** B learns FAQ from answered relay threads in its own sweep (learnFromRelay), so nothing to do per answer. */
  async learn(): Promise<void> {}
}
