import type { TradeAutonomy } from '../../core/database/schema/trading.js';

/** BullMQ queue for every timed trading job (RFQ send gaps, reminders, waves, relay/vendor timeouts, SLA sweep). */
export const TRADING_QUEUE = 'trading';

/** Queued jobs send WhatsApp messages and spend AI budget: no workers with DISABLE_BACKGROUND_WORKERS=true or in tests. */
export function tradingWorkersDisabled(): boolean {
  return process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test';
}

/** Steps whose autonomy can be set on their own (section 18 of the spec). */
export const TRADE_STEPS = ['rfq', 'customer_quote', 'relay', 'negotiation', 'close', 'qc_dispatch'] as const;
export type TradeStep = (typeof TRADE_STEPS)[number];

export interface TradeMarginPolicy {
  /** Category name ('default' applies when no other matches). */
  category: string;
  minMarginPerUnit: number;
  targetMarginPerUnit: number;
  /** Min margin as % of landed cost; the higher of per-unit and % wins. */
  minMarginPct: number;
  targetMarginPct: number;
}

export interface TradingSettings {
  enabled: boolean;
  autonomy: TradeAutonomy;
  /** Per-step override of `autonomy`. */
  stepAutonomy: Partial<Record<TradeStep, TradeAutonomy>>;
  rfq: {
    sendMode: 'manual' | 'auto_top_n';
    topN: number;
    maxWaves: number;
    waitMinutes: number;
    waitQuotes: number;
    reminderMinutes: number;
    noReplyMinutes: number;
    gapSecondsMin: number;
    gapSecondsMax: number;
    maxPerVendorPerDay: number;
    /** Vendors with two-way chat inside this many days count as warm (free-form allowed from a sales number). */
    warmDays: number;
    /** WhatsApp instance used for warm RFQs (a sales number); null = org default sales number. */
    warmInstanceId: string | null;
    /** Official (Cloud API / DoubleTick) instance used for cold vendors with an approved template. */
    templateInstanceId: string | null;
    templateName: string | null;
  };
  customerHoldMessageMinutes: number;
  margins: TradeMarginPolicy[];
  negotiation: {
    maxCustomerRounds: number;
    maxVendorRounds: number;
    maxDiscountPerRoundPct: number;
    bufferPct: number;
    vendorReplyMinutes: number;
  };
  approvalValueLimit: number;
  quoteValidityHours: number;
  advancePct: number;
  vendorPaymentTerms: 'advance' | 'after_qc' | 'after_dispatch';
  qcPhotoMatchMin: number;
  rateIndexDeviationPct: number;
  roundUpTo: number;
  relay: { reminderMinutes: number; fallbackMinutes: number };
  sla: { rfqReplyMinutes: number; customerQuoteMinutes: number; relayMinutes: number; approvalMinutes: number; qcHours: number };
  workingHours: { start: string; end: string };
  /** Users who get approvals on WhatsApp (empty = org owners). */
  approverUserIds: string[];
  /** Users who may work trading deals (empty = owners and admins only). */
  traderUserIds: string[];
  razorpay: { keyId: string | null; hasSecret: boolean; hasWebhookSecret: boolean };
}

export const DEFAULT_MARGIN_POLICY: TradeMarginPolicy = {
  category: 'default',
  minMarginPerUnit: 15,
  targetMarginPerUnit: 25,
  minMarginPct: 8,
  targetMarginPct: 12,
};

export const DEFAULT_TRADING_SETTINGS: TradingSettings = {
  enabled: false,
  autonomy: 'shadow',
  stepAutonomy: {},
  rfq: {
    sendMode: 'manual',
    topN: 5,
    maxWaves: 2,
    waitMinutes: 30,
    waitQuotes: 3,
    reminderMinutes: 20,
    noReplyMinutes: 60,
    gapSecondsMin: 30,
    gapSecondsMax: 90,
    maxPerVendorPerDay: 5,
    warmDays: 90,
    warmInstanceId: null,
    templateInstanceId: null,
    templateName: null,
  },
  customerHoldMessageMinutes: 45,
  margins: [DEFAULT_MARGIN_POLICY],
  negotiation: { maxCustomerRounds: 3, maxVendorRounds: 2, maxDiscountPerRoundPct: 3, bufferPct: 2, vendorReplyMinutes: 30 },
  approvalValueLimit: 200000,
  quoteValidityHours: 48,
  advancePct: 50,
  vendorPaymentTerms: 'after_qc',
  qcPhotoMatchMin: 80,
  rateIndexDeviationPct: 25,
  roundUpTo: 5,
  relay: { reminderMinutes: 20, fallbackMinutes: 45 },
  sla: { rfqReplyMinutes: 60, customerQuoteMinutes: 45, relayMinutes: 45, approvalMinutes: 120, qcHours: 24 },
  workingHours: { start: '09:00', end: '20:00' },
  approverUserIds: [],
  traderUserIds: [],
  razorpay: { keyId: null, hasSecret: false, hasWebhookSecret: false },
};
