import type { TradeMediaRef } from '../../../core/database/schema/index.js';

/**
 * Ports B (close / fulfilment / control / knowledge) uses to reach builder A's services without
 * importing them. At merge, `trading.module.ts` binds them:
 *
 *   { provide: TRADE_SEND_PORT, useExisting: TradeSendService },
 *   { provide: TRADE_ACTIONS_PORT, useExisting: TradeActionsAdapter }   // or A's services directly
 *
 * Until then B's services inject them with `@Optional()`; with no provider a message is not sent and
 * a `draft` event is logged on the deal instead (see `sendOrDraft` in trade-alerts.service.ts).
 * CONTRACT.md lists both ports.
 */
export const TRADE_SEND_PORT = 'TRADE_SEND_PORT';
export const TRADE_ACTIONS_PORT = 'TRADE_ACTIONS_PORT';

export interface TradeSendInput {
  dealId: string;
  /** customer = the deal's customer chat; vendor = `vendorLeadId` (a vendor or a transporter lead). */
  to: 'customer' | 'vendor';
  vendorLeadId?: string | null;
  text: string;
  media?: TradeMediaRef[];
  /** Short machine label for the audit log: reconfirm | pi | po | qc_request | qc_photos | transport_rfq | dispatch | delivery | complaint_ack | qc_reminder. */
  purpose: string;
  /** Set when a person approved this exact send (trade_approvals.id): shadow/assisted autonomy lets it through. */
  approvalId?: string | null;
}

export interface TradeSendResult {
  sent: boolean;
  blocked?: string;
  draftId?: string;
}

/** A's `TradeSendService` (privacy filter + autonomy + send safety). The only trading send path. */
export interface TradeSendPort {
  send(orgId: string, input: TradeSendInput): Promise<TradeSendResult>;
}

/**
 * A's actions that an approved `trade_approvals.payload` runs (payload.kind). Every method is
 * optional so a partial adapter still works; a missing one leaves the approval approved with a
 * `draft` event ("approved, not executed").
 */
export interface TradeActionsPort {
  /** payload.kind = send_customer_quote → TradePricingService.sendCustomerQuote. */
  sendCustomerQuote?(orgId: string, dealId: string, input: { quoteId?: string | null; rate?: number | null; dryRun: boolean; approvalId?: string }): Promise<unknown>;
  /** payload.kind = send_counter → negotiation: send our counter `rate` to `side`. */
  sendCounter?(orgId: string, dealId: string, input: { side: 'customer' | 'vendor'; rate: number; vendorLeadId?: string | null; approvalId?: string }): Promise<unknown>;
  /** payload.kind = send_rfq → TradeSourcingService.sendRfq. */
  sendRfq?(orgId: string, dealItemId: string, input: { vendorLeadIds?: string[]; topN?: number; dryRun: boolean; approvalId?: string }): Promise<unknown>;
  /** payload.kind = relay_answer → TradeRelayService: send the (approved) answer of a relay thread to the customer. */
  relayAnswer?(orgId: string, threadId: string, input: { answer?: string | null; approvalId?: string }): Promise<unknown>;
  /** payload.kind = send_trade_message (A's held shadow/assisted send): send `payload.send` as drafted. */
  sendTradeMessage?(orgId: string, send: Record<string, unknown>): Promise<unknown>;
}
