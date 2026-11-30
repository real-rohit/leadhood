import { shortDate } from './open-commitments.util.js';

/**
 * [OTHER ENQUIRIES BY THIS CUSTOMER] — the same person's other leads (same customer id or phone),
 * this lead's product enquiries and the IndiaMART enquiries behind it, newest first. Background
 * only: the reply must not ask again what the customer already told us elsewhere.
 *
 * Out of scope: un-merged Instagram / Messenger threads of a person without a phone — there is no
 * identity key to join them on (conversations has no channel column; origin_channel lives in
 * ai_memory).
 */
export const MAX_OTHER_ENQUIRY_LINES = 4;
export const MAX_OTHER_ENQUIRY_LINE_CHARS = 120;
export const MAX_OTHER_ENQUIRIES_BLOCK_CHARS = 400;

export const OTHER_ENQUIRIES_HEADER =
  '[OTHER ENQUIRIES BY THIS CUSTOMER — background; do not ask again what they told us elsewhere]';

export interface OtherEnquiriesInput {
  siblingLeads: Array<{
    name?: string | null;
    stageName?: string | null;
    isOpen: boolean;
    originChannel?: string | null;
    source?: string | null;
    summary?: string | null;
    productInterest?: string | null;
    updatedAt: Date | string;
  }>;
  enquiries: Array<{
    requestedName: string;
    quantity?: string | number | null;
    unit?: string | null;
    status: string;
    createdAt: Date | string;
  }>;
  indiamart: Array<{
    subject?: string | null;
    product?: string | null;
    message?: string | null;
    createdAt: Date | string;
  }>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const ts = (v: Date | string) => (v instanceof Date ? v.getTime() : Date.parse(String(v))) || 0;
const one = (s: string) => s.replace(/\s+/g, ' ').trim();

export function buildOtherEnquiriesBlock(input: OtherEnquiriesInput, opts: { timeZone?: string } = {}): string {
  const tz = opts.timeZone;
  const items: Array<{ t: number; line: string }> = [];

  for (const l of input.siblingLeads || []) {
    const where = l.originChannel ? ` on ${l.originChannel}` : l.source ? ` from ${l.source}` : '';
    const state = l.stageName || (l.isOpen ? 'open' : 'closed');
    const what = one(l.summary || '') ? clip(one(l.summary || ''), 100) : one(l.productInterest || '') || one(l.name || '');
    items.push({
      t: ts(l.updatedAt),
      line: `${l.isOpen ? 'Open lead' : 'Earlier lead'}${where} (${state}, ${shortDate(l.updatedAt, tz)})${what ? `: ${what}` : ''}`,
    });
  }

  for (const e of input.enquiries || []) {
    const qty =
      e.quantity !== null && e.quantity !== undefined && String(e.quantity).trim() !== ''
        ? ` ${String(e.quantity).replace(/\.0+$/, '')}${e.unit ? ` ${e.unit}` : ''}`
        : '';
    items.push({
      t: ts(e.createdAt),
      line: `Enquiry (${String(e.status).replace(/_/g, ' ')}): ${one(e.requestedName)}${qty}`,
    });
  }

  for (const i of input.indiamart || []) {
    const title = one(i.subject || '') || one(i.product || '');
    if (!title) continue;
    const msg = one(i.message || '');
    items.push({
      t: ts(i.createdAt),
      line: `${shortDate(i.createdAt, tz)} IndiaMART: "${title}"${msg ? ` — ${clip(msg, 100)}` : ''}`,
    });
  }

  if (!items.length) return '';
  const lines = items
    .sort((a, b) => b.t - a.t)
    .slice(0, MAX_OTHER_ENQUIRY_LINES)
    .map((i) => `- ${clip(i.line, MAX_OTHER_ENQUIRY_LINE_CHARS)}`);
  let out = [OTHER_ENQUIRIES_HEADER, ...lines].join('\n');
  while (out.length > MAX_OTHER_ENQUIRIES_BLOCK_CHARS && lines.length > 1) {
    lines.pop();
    out = [OTHER_ENQUIRIES_HEADER, ...lines].join('\n');
  }
  return out;
}
