import { parseOrderValue, type BuyLeadCard } from './buylead.util.js';

const clean = (v: unknown, max = 300) =>
  typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '';

const pick = (card: Pick<BuyLeadCard, 'details'>, label: RegExp): string => {
  for (const [k, v] of Object.entries(card.details ?? {})) if (label.test(k)) return clean(v);
  return '';
};

/**
 * What the BuyLead card says, in the shape the lead keeps: a `buyLead` block in customerData, the
 * order value (lower bound, only when the lead has none yet) and the lines for a note.
 */
export function leadFieldsFromCard(card: BuyLeadCard) {
  const orderValueText = pick(card, /order value/i);
  const quantity = pick(card, /quantity/i);
  const parsed = parseOrderValue(orderValueText);
  const place = [card.city, card.state].filter(Boolean).join(', ');
  const buyLead: Record<string, unknown> = {
    product: clean(card.title),
    ...(quantity ? { quantity } : {}),
    ...(orderValueText ? { orderValue: orderValueText } : {}),
    ...(place ? { place } : {}),
    ...(card.gstVerified ? { gstVerified: true } : {}),
    ...(card.memberSince ? { buyerSince: clean(card.memberSince, 60) } : {}),
    ...(card.buys ? { usuallyBuys: clean(card.buys, 300) } : {}),
    ...(card.postedAgo ? { postedAgo: clean(card.postedAgo, 60) } : {}),
  };
  const lines = [
    `Product: ${clean(card.title)}`,
    place ? `Place: ${place}` : '',
    ...Object.entries(card.details ?? {}).map(([k, v]) => `${clean(k, 60)}: ${clean(v)}`),
    card.gstVerified ? 'GST verified buyer' : '',
    card.memberSince ? `Buyer ${clean(card.memberSince, 60)}` : '',
    card.buys ? `Usually buys: ${clean(card.buys)}` : '',
  ].filter(Boolean);
  return {
    buyLead,
    /** Rupees, the lower end of the order value; null when unknown. */
    value: parsed && parsed.min > 0 ? Math.round(parsed.min) : null,
    lines,
  };
}

/** The task a bought BuyLead gets: due in a few minutes, with the facts and the opener. */
export function callTaskContent(
  card: BuyLeadCard,
  reason: string | null,
  opener: string | null,
): { title: string; description: string } {
  const { lines } = leadFieldsFromCard(card);
  return {
    title: `Call buyer now: ${clean(card.title, 200)}`.slice(0, 255),
    description: [
      'A BuyLead Leadhood bought. BuyLeads go stale fast: call first, then message.',
      reason ? `Why it was bought: ${clean(reason, 300)}` : '',
      '',
      ...lines,
      opener ? `\nSuggested first message (not sent):\n${opener}` : '',
    ]
      .filter((l) => l !== '')
      .join('\n'),
  };
}

/** The opener when the AI is off or fails: short, plain, no price. */
export function fallbackOpener(card: BuyLeadCard): string {
  const qty = pick(card, /quantity/i);
  return `Hello, thank you for your enquiry for ${clean(card.title, 120)}${qty ? ` (${qty})` : ''}. We can help with this. Could you tell me the size, quantity and delivery location you need?`;
}
