/**
 * P14: the three-line hand-over summary for any hand-over (not only price): what the customer wants, what
 * was offered and shown, what is open (the gap). Built from the customer file (P5) and deal memory, plus
 * the last customer messages. Pure. Staff-facing English data, like P3's negotiation summary.
 */
import type {
  CustomerLanguage,
  HandoverContext,
  KnownSlot,
} from './contracts.js';

export type HandoverFact = { topic: string; text: string };
export type HandoverDealItem = {
  kind: string;
  productName?: string | null;
  amount?: number | null;
  unit?: string | null;
  status?: string;
  note?: string | null;
  discountPercent?: number | null;
};

const clip = (s: string, n: number) => {
  const t = String(s || '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const money = (n: number) =>
  `₹${Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toFixed(2)}`;

export function buildHandoverContext(input: {
  facts: HandoverFact[];
  known: Partial<Record<KnownSlot, string>>;
  deal: { items: HandoverDealItem[]; summary: string };
  lastCustomerMessages: string[];
  reason: string | null;
  customerName: string | null;
  language: CustomerLanguage;
}): HandoverContext {
  const byTopic = (t: string) =>
    input.facts.filter((f) => f.topic === t).map((f) => f.text);

  // 1. Wants: need / project facts and known slots, else the last thing they asked.
  const wantsParts: string[] = [];
  const k = input.known;
  if (k.product) wantsParts.push(k.product);
  if (k.use) wantsParts.push(`for ${k.use}`);
  if (k.quantity) wantsParts.push(`about ${k.quantity}`);
  if (k.city) wantsParts.push(`in ${k.city}`);
  if (k.timeline) wantsParts.push(`by ${k.timeline}`);
  if (k.budget) wantsParts.push(`budget ${k.budget}`);
  const project = [...byTopic('project'), ...byTopic('taste')].slice(0, 2);
  const lastAsk = input.lastCustomerMessages
    .filter((m) => m.trim())
    .slice(-2)
    .join(' / ');
  const line1 = `Wants: ${clip(
    wantsParts.length
      ? wantsParts.join(', ')
      : project.length
        ? project.join('; ')
        : lastAsk || 'not clear yet',
    200,
  )}.${lastAsk && wantsParts.length ? ` Last said: "${clip(lastAsk, 120)}".` : ''}`;

  // 2. Offered and shown: newest price per product, discounts, lots shown.
  const prices = new Map<string, string>();
  const shown: string[] = [];
  for (const it of input.deal.items) {
    const name = it.productName || 'item';
    if (
      (it.kind === 'price_quote' || it.kind === 'offer') &&
      it.amount != null
    ) {
      prices.set(
        name,
        `${name} ${money(it.amount)}${it.unit ? `/${it.unit}` : ''}${it.discountPercent ? ` (${it.discountPercent}% off)` : ''}`,
      );
    } else if (it.kind === 'lot_shown' && !shown.includes(name)) {
      shown.push(name);
    }
  }
  for (const f of byTopic('shown'))
    if (shown.length < 4 && !shown.includes(f)) shown.push(f);
  const offeredParts = [
    prices.size
      ? `quoted ${[...prices.values()].slice(0, 3).join('; ')}`
      : 'no price quoted',
    shown.length ? `shown ${shown.slice(0, 4).join(', ')}` : '',
  ].filter(Boolean);
  const line2 = `Offered and shown: ${clip(offeredParts.join('; '), 220)}.`;

  // 3. Open: promises, objections, the customer's ask, why it was handed over.
  const open: string[] = [];
  const asks = input.deal.items.filter(
    (i) => i.kind === 'customer_ask' && i.amount != null,
  );
  if (asks.length) {
    const a = asks[asks.length - 1];
    open.push(
      `customer asks ${money(a.amount as number)}${a.unit ? `/${a.unit}` : ''}${a.productName ? ` for ${a.productName}` : ''}`,
    );
  }
  for (const p of input.deal.items
    .filter((i) => i.kind === 'promise' && i.status === 'open')
    .slice(0, 2)) {
    open.push(`we promised: ${clip(p.note || 'see chat', 60)}`);
  }
  for (const o of byTopic('objection').slice(0, 2))
    open.push(`objection: ${clip(o, 60)}`);
  if (input.reason)
    open.push(
      `handed over because: ${clip(input.reason.replace(/^AI Escalated:\s*/i, ''), 80)}`,
    );
  const missing = (['quantity', 'city', 'timeline'] as KnownSlot[]).filter(
    (s) => !k[s],
  );
  if (missing.length) open.push(`not known yet: ${missing.join(', ')}`);
  const line3 = `Open: ${clip(open.join('; ') || 'nothing open', 260)}.`;

  return {
    lines: [line1, line2, line3],
    deal: clip(input.deal.summary || '', 600),
    language: input.language,
    customerName: input.customerName,
  };
}

/** The note text staff see in the inbox and task. */
export function handoverNoteText(ctx: HandoverContext): string {
  const parts = ['Hand-over summary (AI)', ...ctx.lines];
  if (ctx.deal) parts.push(`Deal memory: ${ctx.deal}`);
  parts.push('Already known: do not ask the customer again.');
  return parts.join('\n');
}
