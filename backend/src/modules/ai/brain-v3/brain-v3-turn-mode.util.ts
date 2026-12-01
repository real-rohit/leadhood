/**
 * F7: the turns the old reply path used to keep, now answered by v3 in their own mode.
 *
 *  - vendor  — the contact sells TO the business (vendor label, vendor / collect customer type).
 *              Never sell: ask what they sell and record it on the Vendors page
 *              (record_vendor_offering → VendorsService.recordOfferingsFromAi, the old path's writer).
 *  - support — a support customer type or a support org (business_profiles.ai_purpose): a help desk,
 *              no products, rates or selling; anything the team must do is handed over.
 *  - sell    — the normal v3 turn. An export buyer (foreign number, export pricing on) is a sell turn
 *              with `exportPricing` set: search_products returns the export price and the gate blocks
 *              any home-currency figure.
 *  - ignore  — nobody replies: the chat is paused without a message (as the old path did).
 *
 * Pure helpers, zero I/O. English only (the model reads it; replies follow the customer's language).
 */
import type { ExportPricingSettings } from '../../products/export-price.util.js';
import { findHomeCurrencyFigures } from '../../products/export-price.util.js';
import type { CustomerTypeMode } from '../services/orchestration-v2/customer-type-mode.util.js';

export type BrainTurnKind = 'sell' | 'vendor' | 'support' | 'ignore';

export interface BrainTurnMode {
  kind: BrainTurnKind;
  /** Export buyer: the org's export pricing (sell turns only). */
  exportPricing: ExportPricingSettings | null;
  /** Customer type label (vendor block wording). */
  typeLabel: string | null;
}

export const SELL_MODE: BrainTurnMode = {
  kind: 'sell',
  exportPricing: null,
  typeLabel: null,
};

/**
 * The kind of a turn. Order matters: a type set to `ignore` wins (spam bots), then a vendor (label,
 * vendor type or collect mode), then support (type or org purpose), else sell.
 */
export function decideTurnKind(input: {
  typeMode: CustomerTypeMode;
  vendorLabel: boolean;
  vendorType: boolean;
}): BrainTurnKind {
  if (input.typeMode === 'ignore') return 'ignore';
  if (input.vendorLabel || input.vendorType || input.typeMode === 'collect')
    return 'vendor';
  if (input.typeMode === 'support') return 'support';
  return 'sell';
}

export const RECORD_VENDOR_OFFERING = 'record_vendor_offering';

/** Tools a vendor / support turn may use (send_reply is always kept). */
const VENDOR_TOOLS = new Set([
  'update_lead_info',
  'save_lead_memory',
  'escalate_to_human',
  RECORD_VENDOR_OFFERING,
]);
const SUPPORT_TOOLS = new Set([
  'look_up_handbook',
  'update_lead_info',
  'save_lead_memory',
  'escalate_to_human',
]);

export function toolAllowedInMode(
  toolName: string,
  kind: BrainTurnKind,
): boolean {
  if (toolName === 'send_reply') return true;
  if (kind === 'vendor') return VENDOR_TOOLS.has(toolName);
  if (kind === 'support') return SUPPORT_TOOLS.has(toolName);
  return toolName !== RECORD_VENDOR_OFFERING;
}

/** The record_vendor_offering schema for v3 (strict: every "none" is an empty string). */
export const RECORD_VENDOR_OFFERING_SCHEMA = {
  properties: {
    company: {
      type: 'string',
      description: "Supplier's firm / company name, or empty.",
    },
    city: { type: 'string', description: "Supplier's city, or empty." },
    website: {
      type: 'string',
      description: 'Website or catalogue link they shared, or empty.',
    },
    items: {
      type: 'array',
      description: 'One entry per product or variant they offer.',
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description:
              'Product as they call it, with variant or colour if stated.',
          },
          grade: { type: 'string', description: 'Quality / grade, or empty.' },
          sizes: { type: 'string', description: 'Sizes offered, or empty.' },
          thickness: {
            type: 'string',
            description: 'Thickness, gauge, capacity or other spec, or empty.',
          },
          quantity: {
            type: 'string',
            description: 'Available / monthly quantity as stated, or empty.',
          },
          rate: {
            type: 'string',
            description: 'Their rate with unit exactly as stated, or empty.',
          },
          notes: {
            type: 'string',
            description:
              'Other useful detail (finish, origin, MOQ, lead time), or empty.',
          },
        },
        required: ['name'],
      },
    },
  },
  required: ['items'],
};

export const RECORD_VENDOR_OFFERING_DESCRIPTION =
  'This contact is a SUPPLIER. Record what they sell, one item per product or variant, with the details they gave (grade, sizes, spec, quantity, their rate with unit). Call it as soon as a product is named and again when more details come (the same name updates the record). Never use it for what a customer wants to buy.';

/** Strict tools send "" for none: drop empty strings so the vendor record gets no blank fields. */
export function cleanVendorOfferingInput(
  input: Record<string, any>,
): Record<string, any> {
  const clean = (o: Record<string, any>) =>
    Object.fromEntries(
      Object.entries(o || {}).filter(
        ([, v]) => !(typeof v === 'string' && !v.trim()),
      ),
    );
  return {
    ...clean(input),
    items: (Array.isArray(input?.items) ? input.items : []).map(
      (i: Record<string, any>) => clean(i),
    ),
  };
}

/** Prompt block for a vendor turn (uncached block; outranks the briefing's selling steps). */
export function vendorModeBlock(params: {
  companyName: string;
  typeLabel?: string | null;
}): string {
  const label = (params.typeLabel || '').trim() || 'Vendor / Supplier';
  const company = params.companyName.trim() || 'our company';
  return `[THIS CHAT: A SUPPLIER, NOT A CUSTOMER]
This contact is "${label}": they sell or supply to ${company}. We are not selling to them. In this chat these rules replace the briefing's selling steps and wrapper rules 7 and 8:
- Never offer, quote or show our products, rates, photos, offers, catalogue or a visit, and never ask what they want to buy (quantity, budget, site, timeline).
- Find out what they sell: firm name, city, each product with its grade, size or spec, the quantity they can supply, their rate with unit, and whether they can share photos or a price list. One question per message, and never ask again for something they already told us.
- As soon as they name a product or give a detail, call record_vendor_offering (one item per product, with firm name and city when known). Photos they send show what they sell: they are saved with the record; never match them to our stock.
- When the details are collected, say our purchase team will review them and contact them if there is a requirement. Never promise an order, a rate, a meeting or a visit, and never give a team member's name or number.
- If they clearly want to buy from us instead, say you will pass it on and hand over (handover true, reason "vendor wants to buy").`;
}

/** Prompt block for a support turn (help desk; same rules as the old path's support mode). */
export function supportModeBlock(params: { companyName: string }): string {
  const company = params.companyName.trim() || 'our organisation';
  return `[THIS CHAT: HELP DESK, NOT SALES]
${company} does not sell anything to this person; you are here to help them. In this chat these rules replace the briefing's selling steps:
- Never pitch, quote or share products, rates, offers, catalogue, discounts or a visit, and never ask what they want to buy, their budget, quantity or timeline.
- A photo they send shows their problem or their work (a leak, a broken part, a bill), not something to match with a catalogue. Describe what you see only if it helps.
- Understand the problem or question, ask only what is still missing (one short question at a time), and confirm you have noted it. Use look_up_handbook for how the organisation works when a topic fits.
- When the team must act (a complaint, a repair, a payment or bill question, anything you cannot answer), tell the person the team will look into it and hand over (handover true) with a clear reason. Never promise an exact time, cost or person unless the chat or the briefing gives it.
- An emergency (fire, electric shock, gas leak, flooding, medical, theft, violence): tell them to call the local emergency number now and hand over.`;
}

/** Prompt block for an export buyer (export pricing on, phone outside the home country). */
export function exportBuyerBlock(s: ExportPricingSettings): string {
  return `[EXPORT BUYER]
This customer's number is outside our home country: an export buyer. Quote rates only as ${s.term} ${s.currency} per ${s.unit}, exactly as search_products gives them (field "price"). Never give a home-currency figure or a rate in the home unit, never convert or work out a price yourself, and say ${s.term} with every rate. A lot without a price: say the export team will confirm its rate.`;
}

// ───────────────────────────── export money ─────────────────────────────

const round2 = (n: number) => Math.round(n * 100) / 100;
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)';

function currencyMarks(currency: string): string {
  const c = currency.trim().toUpperCase();
  const marks = [c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')];
  if (c === 'USD') marks.push('US\\$', '\\$', 'dollars?', 'usd');
  if (c === 'EUR') marks.push('€', 'euros?');
  if (c === 'GBP') marks.push('£', 'pounds?');
  return marks.join('|');
}

/** Figures in a reply marked with the export currency ("USD 27.86", "$27.86", "27.86 USD/sqm"). */
export function exportMoneyIn(
  text: string,
  currency: string,
): Array<{ text: string; value: number }> {
  const marks = currencyMarks(currency);
  const before = new RegExp(`(?:${marks})\\s*${NUM}`, 'gi');
  const after = new RegExp(`${NUM}\\s*(?:${marks})(?![a-z])`, 'gi');
  const out = new Map<number, { text: string; value: number }>();
  for (const re of [before, after]) {
    for (const m of (text || '').matchAll(re)) {
      const value = round2(Number(m[1].replace(/,/g, '')));
      if (Number.isFinite(value) && value > 0 && !out.has(m.index ?? 0))
        out.set(m.index ?? 0, { text: m[0].trim(), value });
    }
  }
  return [...out.values()];
}

/** Numbers of the price fields this turn's searches returned (export prices are basePrice). */
function priceNumbers(toolResults: string[]): Set<number> {
  const out = new Set<number>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || v == null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (/^(basePrice|price|rate|finalPrice|offerPrice)$/.test(k)) {
        const n = Number.parseFloat(String(x).replace(/,/g, ''));
        if (Number.isFinite(n) && n > 0) out.add(round2(n));
      } else walk(x, depth + 1);
    }
  };
  for (const raw of toolResults) {
    try {
      walk(JSON.parse(raw), 0);
    } catch {
      /* plain text */
    }
  }
  return out;
}

/**
 * Export-currency figures no source backs: each must be a price this turn's searches returned,
 * a figure the chat already has (an earlier quote or the customer's own number), or one written
 * in the business's texts.
 */
export function findUnsourcedExportMoney(
  reply: string,
  src: { toolResults: string[]; conversationText: string; promptText: string },
  currency: string,
): string[] {
  const figures = exportMoneyIn(reply, currency);
  if (!figures.length) return [];
  const known = priceNumbers(src.toolResults);
  for (const t of [src.conversationText, src.promptText, ...src.toolResults])
    for (const f of exportMoneyIn(t, currency)) known.add(f.value);
  return figures.filter((f) => !known.has(f.value)).map((f) => f.text);
}

/** Home-currency figures an export buyer must never get (even a real one). */
export function findHomeCurrencyForExport(reply: string): string[] {
  return findHomeCurrencyFigures(reply);
}
