import type { TradeAutonomy } from '../../core/database/schema/trading.js';
import {
  DEFAULT_MARGIN_POLICY,
  DEFAULT_TRADING_SETTINGS,
  TRADE_STEPS,
  type TradeMarginPolicy,
  type TradeStep,
  type TradingSettings,
} from './trading.types.js';

const AUTONOMY: TradeAutonomy[] = ['shadow', 'assisted', 'auto'];

function num(v: unknown, fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function autonomy(v: unknown, fallback: TradeAutonomy): TradeAutonomy {
  return AUTONOMY.includes(v as TradeAutonomy) ? (v as TradeAutonomy) : fallback;
}

function margins(v: unknown): TradeMarginPolicy[] {
  if (!Array.isArray(v) || !v.length) return [DEFAULT_MARGIN_POLICY];
  const list = v
    .map((m) => obj(m))
    .filter((m) => typeof m.category === 'string' && (m.category as string).trim())
    .map((m) => ({
      category: String(m.category).trim(),
      minMarginPerUnit: num(m.minMarginPerUnit, DEFAULT_MARGIN_POLICY.minMarginPerUnit),
      targetMarginPerUnit: num(m.targetMarginPerUnit, DEFAULT_MARGIN_POLICY.targetMarginPerUnit),
      minMarginPct: num(m.minMarginPct, DEFAULT_MARGIN_POLICY.minMarginPct, 0, 100),
      targetMarginPct: num(m.targetMarginPct, DEFAULT_MARGIN_POLICY.targetMarginPct, 0, 100),
    }))
    .map((m) => ({ ...m, targetMarginPerUnit: Math.max(m.targetMarginPerUnit, m.minMarginPerUnit), targetMarginPct: Math.max(m.targetMarginPct, m.minMarginPct) }));
  if (!list.some((m) => m.category === 'default')) list.push(DEFAULT_MARGIN_POLICY);
  return list;
}

function ids(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
}

/** Stored `organizations.settings.trading` (any shape) → full settings with defaults. Never throws. */
export function resolveTradingSettings(stored: unknown): TradingSettings {
  const s = obj(stored);
  const d = DEFAULT_TRADING_SETTINGS;
  const rfq = obj(s.rfq);
  const neg = obj(s.negotiation);
  const relay = obj(s.relay);
  const sla = obj(s.sla);
  const wh = obj(s.workingHours);
  const rp = obj(s.razorpay);
  const stepIn = obj(s.stepAutonomy);
  const stepAutonomy: Partial<Record<TradeStep, TradeAutonomy>> = {};
  for (const step of TRADE_STEPS) if (AUTONOMY.includes(stepIn[step] as TradeAutonomy)) stepAutonomy[step] = stepIn[step] as TradeAutonomy;
  const gapMin = num(rfq.gapSecondsMin, d.rfq.gapSecondsMin, 5, 600);
  const hhmm = (v: unknown, f: string) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : f);
  return {
    enabled: s.enabled === true,
    autonomy: autonomy(s.autonomy, d.autonomy),
    stepAutonomy,
    rfq: {
      sendMode: rfq.sendMode === 'auto_top_n' ? 'auto_top_n' : 'manual',
      topN: num(rfq.topN, d.rfq.topN, 1, 20),
      maxWaves: num(rfq.maxWaves, d.rfq.maxWaves, 1, 3),
      waitMinutes: num(rfq.waitMinutes, d.rfq.waitMinutes, 5, 24 * 60),
      waitQuotes: num(rfq.waitQuotes, d.rfq.waitQuotes, 1, 20),
      reminderMinutes: num(rfq.reminderMinutes, d.rfq.reminderMinutes, 5, 24 * 60),
      noReplyMinutes: num(rfq.noReplyMinutes, d.rfq.noReplyMinutes, 10, 48 * 60),
      gapSecondsMin: gapMin,
      gapSecondsMax: Math.max(gapMin, num(rfq.gapSecondsMax, d.rfq.gapSecondsMax, 5, 900)),
      maxPerVendorPerDay: num(rfq.maxPerVendorPerDay, d.rfq.maxPerVendorPerDay, 1, 50),
      warmDays: num(rfq.warmDays, d.rfq.warmDays, 1, 365),
      warmInstanceId: typeof rfq.warmInstanceId === 'string' ? rfq.warmInstanceId : null,
      templateInstanceId: typeof rfq.templateInstanceId === 'string' ? rfq.templateInstanceId : null,
      templateName: typeof rfq.templateName === 'string' && rfq.templateName.trim() ? rfq.templateName.trim() : null,
    },
    customerHoldMessageMinutes: num(s.customerHoldMessageMinutes, d.customerHoldMessageMinutes, 5, 24 * 60),
    margins: margins(s.margins),
    negotiation: {
      maxCustomerRounds: num(neg.maxCustomerRounds, d.negotiation.maxCustomerRounds, 1, 10),
      maxVendorRounds: num(neg.maxVendorRounds, d.negotiation.maxVendorRounds, 1, 10),
      maxDiscountPerRoundPct: num(neg.maxDiscountPerRoundPct, d.negotiation.maxDiscountPerRoundPct, 0.5, 20),
      bufferPct: num(neg.bufferPct, d.negotiation.bufferPct, 0, 20),
      vendorReplyMinutes: num(neg.vendorReplyMinutes, d.negotiation.vendorReplyMinutes, 5, 24 * 60),
    },
    approvalValueLimit: num(s.approvalValueLimit, d.approvalValueLimit, 0),
    quoteValidityHours: num(s.quoteValidityHours, d.quoteValidityHours, 1, 24 * 30),
    advancePct: num(s.advancePct, d.advancePct, 0, 100),
    vendorPaymentTerms: (['advance', 'after_qc', 'after_dispatch'] as const).includes(s.vendorPaymentTerms as never)
      ? (s.vendorPaymentTerms as TradingSettings['vendorPaymentTerms'])
      : d.vendorPaymentTerms,
    qcPhotoMatchMin: num(s.qcPhotoMatchMin, d.qcPhotoMatchMin, 0, 100),
    rateIndexDeviationPct: num(s.rateIndexDeviationPct, d.rateIndexDeviationPct, 1, 100),
    roundUpTo: num(s.roundUpTo, d.roundUpTo, 1, 1000),
    relay: {
      reminderMinutes: num(relay.reminderMinutes, d.relay.reminderMinutes, 5, 24 * 60),
      fallbackMinutes: num(relay.fallbackMinutes, d.relay.fallbackMinutes, 10, 48 * 60),
    },
    sla: {
      rfqReplyMinutes: num(sla.rfqReplyMinutes, d.sla.rfqReplyMinutes, 5),
      customerQuoteMinutes: num(sla.customerQuoteMinutes, d.sla.customerQuoteMinutes, 5),
      relayMinutes: num(sla.relayMinutes, d.sla.relayMinutes, 5),
      approvalMinutes: num(sla.approvalMinutes, d.sla.approvalMinutes, 5),
      qcHours: num(sla.qcHours, d.sla.qcHours, 1),
    },
    workingHours: { start: hhmm(wh.start, d.workingHours.start), end: hhmm(wh.end, d.workingHours.end) },
    approverUserIds: ids(s.approverUserIds),
    traderUserIds: ids(s.traderUserIds),
    razorpay: {
      keyId: typeof rp.keyId === 'string' && rp.keyId.trim() ? rp.keyId.trim() : null,
      hasSecret: rp.hasSecret === true,
      hasWebhookSecret: rp.hasWebhookSecret === true,
    },
  };
}

/** Autonomy that applies to one step of a deal. */
export function stepAutonomy(settings: TradingSettings, step: TradeStep): TradeAutonomy {
  return settings.stepAutonomy[step] ?? settings.autonomy;
}

/** Margin policy for a material category (case-insensitive), else 'default'. */
export function marginPolicyFor(settings: TradingSettings, category?: string | null): TradeMarginPolicy {
  const c = (category ?? '').trim().toLowerCase();
  return (
    (c && settings.margins.find((m) => m.category.toLowerCase() === c)) ||
    settings.margins.find((m) => m.category === 'default') ||
    DEFAULT_MARGIN_POLICY
  );
}
