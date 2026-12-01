/**
 * Job names on the `trading` queue (trading.processor.ts). Part A created the list; part B adds its
 * own names here and a case in the processor's switch.
 */
export const TRADING_JOBS = {
  RFQ_SEND: 'rfq_send',
  RFQ_REMINDER: 'rfq_reminder',
  RFQ_NO_REPLY: 'rfq_no_reply',
  RFQ_WAVE_CHECK: 'rfq_wave_check',
  RELAY_TIMEOUT: 'relay_timeout',
  NEGOTIATION_VENDOR_TIMEOUT: 'negotiation_vendor_timeout',
} as const;

export type TradingJobName = (typeof TRADING_JOBS)[keyof typeof TRADING_JOBS];

export interface TradingJobData {
  orgId: string;
  rfqId?: string;
  dealId?: string;
  dealItemId?: string;
  threadId?: string;
  wave?: number;
  /** ISO time of the vendor ask a negotiation timeout belongs to (a newer ask makes it stale). */
  askedAt?: string;
}

/** BullMQ job ids may not contain ':'. */
export function tradingJobId(name: string, ...parts: (string | number | undefined)[]): string {
  return [name, ...parts.filter((p) => p !== undefined)].join('-');
}
