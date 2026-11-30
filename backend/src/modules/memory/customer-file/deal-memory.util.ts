import {
  DEAL_KINDS,
  type DealItem,
  type DealKind,
  type DealMemory,
} from './customer-file.contracts.js';
import { normalizeFactText, scalarText } from '../memory-text.util.js';

export type LedgerDealRow = {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  at: Date | string;
  actorKind: string | null;
};

export type ProformaDealRow = {
  id: string;
  number: string | null;
  status: string;
  currency: string;
  grandTotal: string | number;
  validUntil: string | null;
  sentAt: Date | string | null;
  createdAt: Date | string;
};

export type FollowupDealRow = {
  id: string;
  subject: string;
  status: string;
  dueAt: Date | string;
  completedAt: Date | string | null;
  createdAt: Date | string;
  type: string;
};

const iso = (d: Date | string | null | undefined) =>
  d ? new Date(d).toISOString() : null;
const num = (v: unknown): number | null => {
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string' && v.trim()
        ? Number(v)
        : NaN;
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown, max = 120): string | null => {
  const s = typeof v === 'string' ? normalizeFactText(v, max) : '';
  return s || null;
};
const actorOf = (k: string | null): DealItem['actor'] =>
  k === 'ai' || k === 'staff' || k === 'owner' || k === 'system' ? k : null;

/** Ledger events whose payload carries `dealKind` (DealLedgerPayload) → deal items. */
export function dealItemsFromLedger(
  rows: LedgerDealRow[],
  now = new Date(),
): DealItem[] {
  const out: DealItem[] = [];
  for (const r of rows) {
    const raw = r.payload || {};
    // P3 policy events: offer {price, percentOff}, counter_offer {askPrice, askPercent} (customer side).
    const p: Record<string, unknown> =
      r.type === 'offer' && raw.dealKind === undefined
        ? { ...raw, dealKind: 'offer', discountPercent: raw.percentOff }
        : r.type === 'counter_offer' && raw.dealKind === undefined
          ? {
              ...raw,
              dealKind: 'customer_ask',
              price: raw.askPrice,
              discountPercent: undefined,
              note:
                raw.askPercent != null
                  ? `asked ${scalarText(raw.askPercent)}% off`
                  : undefined,
            }
          : raw;
    const kind = scalarText(p.dealKind) as DealKind;
    if (!(DEAL_KINDS as readonly string[]).includes(kind)) continue;
    const validUntil = str(p.validUntil, 40);
    const expired = validUntil ? Date.parse(validUntil) < now.getTime() : false;
    const status: DealItem['status'] =
      p.status === 'done' ? 'done' : expired ? 'expired' : 'open';
    out.push({
      id: `conversation_events:${r.id}`,
      kind,
      at: iso(r.at)!,
      productId: str(p.productId, 64),
      productName: str(p.productName, 80),
      amount: num(p.price),
      unit: str(p.unit, 24),
      currency: str(p.currency, 8),
      discountPercent: num(p.discountPercent),
      validUntil,
      dueAt: str(p.dueAt, 40),
      status,
      note: str(p.note, 140),
      sourceRef: `conversation_events:${r.id}`,
      actor: actorOf(r.actorKind),
    });
  }
  return out;
}

/** Sent proformas (drafts are not something we said to the customer). */
export function dealItemsFromProformas(
  rows: ProformaDealRow[],
  now = new Date(),
): DealItem[] {
  return rows
    .filter(
      (r) =>
        (!!r.sentAt || ['sent', 'viewed', 'accepted'].includes(r.status)) &&
        !['cancelled', 'revised'].includes(r.status),
    )
    .map((r) => {
      const expired =
        r.status === 'expired' ||
        r.status === 'rejected' ||
        (r.validUntil
          ? Date.parse(r.validUntil) < now.getTime() && r.status !== 'accepted'
          : false);
      return {
        id: `proforma_invoices:${r.id}`,
        kind: 'proforma' as const,
        at: iso(r.sentAt ?? r.createdAt)!,
        amount: num(r.grandTotal),
        currency: r.currency || null,
        validUntil: r.validUntil,
        status: r.status === 'accepted' ? 'done' : expired ? 'expired' : 'open',
        note: r.number
          ? `Proforma ${r.number} (${r.status})`
          : `Proforma (${r.status})`,
        sourceRef: `proforma_invoices:${r.id}`,
        actor: null,
      };
    });
}

/** Scheduled follow-ups are promises to call / write back. */
export function dealItemsFromFollowups(rows: FollowupDealRow[]): DealItem[] {
  return rows.map((r) => ({
    id: `lead_followups:${r.id}`,
    kind: 'promise' as const,
    at: iso(r.createdAt)!,
    dueAt: iso(r.dueAt),
    status:
      ['completed', 'sent', 'responded'].includes(r.status) || r.completedAt
        ? 'done'
        : r.status === 'cancelled'
          ? 'expired'
          : 'open',
    note: str(r.subject, 140),
    sourceRef: `lead_followups:${r.id}`,
    actor: r.type === 'ai_initiated' ? ('ai' as const) : ('staff' as const),
  }));
}

const productKey = (i: DealItem) =>
  (i.productId || i.productName || '').trim().toLowerCase();

const money = (
  amount: number,
  currency: string | null,
  unit: string | null,
) => {
  const c =
    currency && currency.toUpperCase() !== 'INR'
      ? `${currency.toUpperCase()} `
      : '₹';
  const a = Number.isInteger(amount)
    ? amount.toLocaleString('en-IN')
    : amount.toFixed(2);
  return `${c}${a}${unit ? ` per ${unit}` : ''}`;
};
const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : '');

/** Items → summary text + the strict list for the gate. Newest first. */
export function buildDealMemory(items: DealItem[]): DealMemory {
  const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at));
  const lastPrices: DealMemory['strict']['lastPrices'] = [];
  const seen = new Set<string>();
  for (const i of sorted) {
    if ((i.kind !== 'price_quote' && i.kind !== 'offer') || i.amount == null)
      continue;
    const key = productKey(i);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    lastPrices.push({
      productKey: key,
      productName: i.productName ?? null,
      amount: i.amount,
      unit: i.unit ?? null,
      currency: i.currency ?? null,
      at: i.at,
      validUntil: i.validUntil ?? null,
    });
  }
  const openPromises = sorted
    .filter((i) => i.kind === 'promise' && i.status === 'open')
    .map((i) => ({ id: i.id, note: i.note ?? null, dueAt: i.dueAt ?? null }));
  const discounts = sorted
    .map((i) => i.discountPercent)
    .filter((d): d is number => typeof d === 'number');
  const maxDiscountGiven = discounts.length ? Math.max(...discounts) : null;

  const lines: string[] = [];
  for (const p of lastPrices.slice(0, 6)) {
    lines.push(
      `- Quoted ${p.productName ?? p.productKey}: ${money(p.amount, p.currency, p.unit)} on ${day(p.at)}${p.validUntil ? `, valid until ${day(p.validUntil)}` : ''}`,
    );
  }
  if (maxDiscountGiven != null)
    lines.push(`- Most discount offered so far: ${maxDiscountGiven}%`);
  const ask = sorted.find((x) => x.kind === 'customer_ask');
  if (ask)
    lines.push(
      `- Customer asked for ${ask.productName ?? 'the price'}: ${ask.amount != null ? money(ask.amount, ask.currency ?? null, ask.unit ?? null) : (ask.note ?? 'a lower price')} on ${day(ask.at)}`,
    );
  for (const i of sorted.filter((x) => x.kind === 'lot_shown').slice(0, 5)) {
    lines.push(
      `- Shown: ${i.productName ?? i.note ?? 'a lot'} on ${day(i.at)}${i.note && i.productName ? ` (${i.note})` : ''}`,
    );
  }
  for (const i of sorted
    .filter((x) => x.kind === 'proforma' && x.status !== 'expired')
    .slice(0, 2)) {
    lines.push(
      `- ${i.note ?? 'Proforma'}: ${i.amount != null ? money(i.amount, i.currency ?? null, null) : ''}${i.validUntil ? `, valid until ${day(i.validUntil)}` : ''}`,
    );
  }
  for (const p of openPromises.slice(0, 4))
    lines.push(
      `- Open promise: ${p.note ?? 'follow up'}${p.dueAt ? ` (due ${day(p.dueAt)})` : ''}`,
    );
  return {
    items: sorted,
    summary: lines.join('\n'),
    strict: { lastPrices, openPromises, maxDiscountGiven },
  };
}

/**
 * For the policy gate (P3): a price for a product in a draft that differs from the last one quoted to
 * this customer, while that quote is still valid. Returns the last quote, or null when it matches /
 * there is none.
 */
export function contradictsLastPrice(
  deal: DealMemory,
  product: string,
  amount: number,
  now = new Date(),
) {
  const key = product.trim().toLowerCase();
  const last = deal.strict.lastPrices.find(
    (p) => p.productKey === key || (p.productName ?? '').toLowerCase() === key,
  );
  if (!last) return null;
  if (last.validUntil && Date.parse(last.validUntil) < now.getTime())
    return null;
  return Math.abs(last.amount - amount) > 0.001 ? last : null;
}
