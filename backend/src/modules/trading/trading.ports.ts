/**
 * Ports between the trading parts (CONTRACT.md "Services each part exports"). Part A injects B's
 * services through these tokens with `@Optional() @Inject(TOKEN)`, so A works (and tests run) before
 * B lands. B registers `{ provide: TRADE_APPROVALS, useExisting: TradeApprovalsService }` and
 * `{ provide: TRADE_KNOWLEDGE, useExisting: TradeKnowledgeService }` in trading.module.ts.
 */

/** Approval payload kinds B executes on OK (it calls A's services; sends pass `approved: true`). */
export type TradeApprovalPayloadKind =
  | 'send_customer_quote'
  | 'send_counter'
  | 'send_rfq'
  | 'relay_answer'
  | 'close_deal'
  /** A drafted trade message (shadow / assisted): B calls TradeSendService.send({ ...payload.send, approved: true }). */
  | 'send_trade_message'
  /** Information only (a stopped message): nothing runs on OK. */
  | 'blocked_send';

export interface TradeApprovalRequest {
  trigger: string;
  contextLine: string;
  payload: Record<string, unknown> & { kind: TradeApprovalPayloadKind };
}

export const TRADE_APPROVALS = 'TRADE_APPROVALS';
export interface TradeApprovalsPort {
  request(orgId: string, dealId: string, req: TradeApprovalRequest): Promise<{ id: string } | unknown>;
  /** An approver's WhatsApp reply ("OK", "NO", "counter 176") → decided, or not an approval reply. */
  fromReply?(orgId: string, conversationId: string, text: string): Promise<{ handled: boolean }>;
}

export const TRADE_KNOWLEDGE = 'TRADE_KNOWLEDGE';
export interface TradeKnowledgePort {
  lookup(orgId: string, material: string, question: string): Promise<{ answer: string; confidence: number } | null>;
  rateRange(orgId: string, material: string, city?: string | null): Promise<{ min: number; median: number; max: number; samples: number } | null>;
  /** Optional: save an answered relay so the next customer asking the same gets it from Stone Gyaan. */
  learn?(orgId: string, material: string, question: string, answer: string): Promise<void>;
}

/** Read the id out of whatever `request` returned. */
export function approvalIdOf(res: unknown): string | null {
  const id = res && typeof res === 'object' ? (res as { id?: unknown }).id : null;
  return typeof id === 'string' ? id : null;
}

/**
 * The inbound hook as the AI pipeline reaches it (ModuleRef string token, so the AI module imports no
 * trading code). TradingModule provides it as `useExisting: TradeInboundService`.
 */
export const TRADE_INBOUND = 'TRADE_INBOUND';
export interface TradeInboundPort {
  onMessage(
    orgId: string,
    conversationId: string,
    leadId: string | null,
    message: { id?: string | null; content: string; metadata?: Record<string, unknown> | null },
    opts?: { allowIntake?: boolean },
  ): Promise<{ handled: boolean; route?: string }>;
}
