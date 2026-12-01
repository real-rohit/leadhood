/**
 * RFQ text, timing and channel rules (spec section 7). Pure. Message texts are English templates; the
 * phrasing step may rewrite them in the chat's language, numbers unchanged. An RFQ never carries the
 * customer's name, number, company or city.
 */
import type { TradeItemSpec, TradeRequirement } from '../../../core/database/schema/trading.js';

/** The hold message the customer gets while vendors are asked (owner's words). */
export const CUSTOMER_HOLD_TEXT = 'I will confirm the rate and stock and get back to you in about 30–45 minutes.';
/** The one "still checking" update a customer may get when a relay answer is late. */
export const CUSTOMER_CHECKING_TEXT = 'Still checking this with the team. I will update you shortly.';

export interface RfqTextInput {
  material?: string | null;
  spec?: TradeItemSpec | null;
  requirement?: TradeRequirement | null;
  qty?: number | string | null;
  unit?: string | null;
}

const clean = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

/** "Alaska White, 18 mm, polished, 2000 sqft" (no customer details). */
export function itemLine(i: RfqTextInput): string {
  const r = i.requirement ?? {};
  const s = i.spec ?? {};
  const qty = i.qty ?? r.qty;
  const unit = i.unit || r.unit || 'sqft';
  const parts = [
    clean(i.material || r.material) || 'this material',
    clean(s.size || r.size),
    s.thicknessMm ? `${s.thicknessMm} mm` : clean(r.thickness),
    clean(s.finish || r.finish),
    qty != null && Number(qty) > 0 ? `${Number(qty)} ${unit}` : '',
  ].filter(Boolean);
  return parts.join(', ');
}

export function buildRfqText(i: RfqTextInput): string {
  const unit = i.unit || i.requirement?.unit || 'sqft';
  return `Hello, do you have ${itemLine(i)}? Please share your rate per ${unit} (ex-factory), stock available, size, thickness and a few photos.`;
}

export function rfqReminderText(i: RfqTextInput): string {
  return `Reminder: please share your rate and stock for ${itemLine(i)}.`;
}

/** A random gap between two RFQs (seconds), inside [min, max]. `rand` is Math.random in production. */
export function rfqGapSeconds(min: number, max: number, rand: () => number = Math.random): number {
  const lo = Math.max(0, Math.min(min, max));
  const hi = Math.max(min, max);
  return Math.round(lo + (hi - lo) * Math.min(1, Math.max(0, rand())));
}

/** Delays (ms from now) for sending to `count` vendors one after another with random gaps. */
export function rfqSchedule(count: number, min: number, max: number, rand: () => number = Math.random): number[] {
  const out: number[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (i > 0) at += rfqGapSeconds(min, max, rand) * 1000;
    out.push(at);
  }
  return out;
}

/** Warm = the vendor wrote to us within `warmDays` (free-form from a sales number is allowed). */
export function isWarmVendor(lastInboundAt: Date | string | null | undefined, now: Date, warmDays: number): boolean {
  if (!lastInboundAt) return false;
  const t = new Date(lastInboundAt).getTime();
  return Number.isFinite(t) && now.getTime() - t <= warmDays * 86_400_000;
}

/** Values offered to an RFQ template (the template maps the names it uses). */
export function rfqTemplateValues(i: RfqTextInput): Record<string, string> {
  const r = i.requirement ?? {};
  const qty = i.qty ?? r.qty;
  const unit = i.unit || r.unit || 'sqft';
  const material = clean(i.material || r.material) || 'stone';
  const q = qty != null && Number(qty) > 0 ? `${Number(qty)} ${unit}` : unit;
  return { product: material, material, item: itemLine(i), quantity: q, qty: q, unit, size: clean(i.spec?.size || r.size) || '-' };
}
