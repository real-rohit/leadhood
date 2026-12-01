/**
 * P5 money rules (plan §3 T5, "Act like me", D7). Pure: no Nest, no database.
 *
 * A T5 call may run on Auto only when ALL hold:
 * - the tool is a proforma or quote (`T5_AUTO_TOOLS`); real spend is always Ask;
 * - its amount is known and at or under the ceiling: ₹5,000, the grant's `amountCeilingInr`,
 *   and the org's negotiation authority "approval required above" amount, whichever is lowest;
 * - every discount is at or under the authority's auto-approval discount (and the grant's
 *   `discountCeilingPct`).
 * The amount is estimated high on purpose: items qty × rate after discount, plus charges, plus the
 * highest GST rate (28%) when a line has no tax rate. An unknown amount is never Auto.
 */
import type { Limits, TextRef } from '../contracts.js';
import { textRef } from '../contracts.js';
import { amountInrOf } from './grant-bounds.util.js';

/** Proformas and quotes: the only T5 tools that can ever run on Auto. */
export const T5_AUTO_TOOLS: ReadonlySet<string> = new Set([
  'create_proforma',
  'update_proforma',
  'generate_proforma',
  'draft_lead_quote',
]);
/** The plan's hard cap for an AI proforma or quote on Auto (₹5,000). */
export const T5_AUTO_MAX_INR = 5000;
const MAX_GST = 0.28;

/** `negotiation_rules` fields the gate reads (decimals arrive as strings). */
export interface NegotiationAuthority {
  maxDiscountPercent?: number | string | null;
  autoApprovalDiscountPercent?: number | string | null;
  approvalRequiredAmount?: number | string | null;
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A high estimate of a proforma's grand total from its `data`, or null when it has no lines. */
export function proformaAmountOf(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) return null;
  let total = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') return null;
    const it = raw as Record<string, unknown>;
    const qty = num(it.qty);
    const rate = num(it.rate);
    if (qty == null || rate == null || qty < 0 || rate < 0) return null;
    const disc = Math.min(Math.max(num(it.discountPct) ?? 0, 0), 100);
    const tax = num(it.taxRatePct);
    const net = qty * rate * (1 - disc / 100);
    total += net * (1 + (tax != null && tax >= 0 ? tax / 100 : MAX_GST));
  }
  for (const raw of Array.isArray(d.charges) ? d.charges : []) {
    const amount = num((raw as Record<string, unknown> | null)?.amount);
    if (amount != null && amount > 0) total += amount * (1 + MAX_GST);
  }
  return Math.ceil(total);
}

/** Every discount a money call carries (line discounts and a top-level one). */
export function discountsOf(args: Record<string, unknown>): number[] {
  const out: number[] = [];
  for (const k of ['discountPct', 'discountPercent', 'discount']) {
    const n = num(args[k]);
    if (n != null) out.push(n);
  }
  const data = args.data as Record<string, unknown> | undefined;
  for (const raw of Array.isArray(data?.items) ? data.items : []) {
    const n = num((raw as Record<string, unknown> | null)?.discountPct);
    if (n != null) out.push(n);
  }
  return out;
}

/** The amount a T5 call is about: its own figure, else its proforma data, else the stored total. */
export function t5AmountOf(
  args: Record<string, unknown>,
  storedTotalInr: number | null,
): number | null {
  const own = amountInrOf(args);
  const fromData = proformaAmountOf(args.data);
  const known = [own, fromData, storedTotalInr].filter(
    (x): x is number => x != null,
  );
  return known.length ? Math.max(...known) : null;
}

/** Null when the call may run on Auto; otherwise the hold reason. */
export function t5AutoCheck(input: {
  tool: string;
  spend: boolean;
  amountInr: number | null;
  discounts: number[];
  limits: Limits;
  authority: NegotiationAuthority | null;
}): TextRef | null {
  if (input.spend)
    return textRef('hold.real_spend', { amountInr: input.amountInr ?? 0 });
  if (!T5_AUTO_TOOLS.has(input.tool))
    return textRef('hold.ask_mode', { tool: input.tool });
  const authorityCap = num(input.authority?.approvalRequiredAmount);
  const ceiling = Math.min(
    T5_AUTO_MAX_INR,
    input.limits.amountCeilingInr ?? T5_AUTO_MAX_INR,
    authorityCap != null && authorityCap > 0 ? authorityCap : T5_AUTO_MAX_INR,
  );
  if (input.amountInr == null || input.amountInr > ceiling)
    return textRef('hold.over_ceiling', {
      amountInr: input.amountInr ?? 0,
      ceilingInr: ceiling,
    });
  const discountCap = Math.min(
    num(input.authority?.autoApprovalDiscountPercent) ?? 0,
    input.limits.discountCeilingPct ?? 100,
    num(input.authority?.maxDiscountPercent) ?? 100,
  );
  if (input.discounts.some((d) => d > discountCap))
    return textRef('hold.over_ceiling', {
      amountInr: input.amountInr,
      ceilingInr: ceiling,
    });
  return null;
}
