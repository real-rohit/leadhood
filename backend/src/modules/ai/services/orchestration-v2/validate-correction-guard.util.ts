/**
 * Guard for the Validate corrective-regeneration step (ai-agent.service.ts,
 * attemptValidateCorrectiveRegeneration — §10u). That call deliberately runs with no tools and no
 * catalog results, so it has no real data to add — yet it was confirmed live (§10aa) to "fix" a
 * block by inventing a price: a Patagonia draft with no price came back as "Patagonia marble
 * available at ₹650 per sqft", a figure no Patagonia product in the catalog has.
 *
 * A correction is only meant to rephrase the same information, so any number (price, quantity,
 * size, phone) it introduces that isn't already in the blocked draft or the customer's own message
 * is treated as fabricated and the correction is rejected.
 */

// 2+ digits, so incidental single digits ("1 question", "2 options") don't trip it.
const NUMBER_PATTERN = /\d[\d,]*(?:\.\d+)?/g;

const extractNumbers = (text: string): string[] =>
  (text.match(NUMBER_PATTERN) || [])
    .map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''))
    .filter((n) => n.replace(/\D/g, '').length >= 2);

/** Numbers in `corrected` that appear in none of `allowedSources` — empty array means safe. */
export function findIntroducedNumbers(
  corrected: string,
  allowedSources: string[],
): string[] {
  const allowed = new Set(allowedSources.flatMap((s) => extractNumbers(s || '')));
  return [...new Set(extractNumbers(corrected || ''))].filter((n) => !allowed.has(n));
}

const normalizeText = (t: string) =>
  (t || '')
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Deterministic acceptance check for a Validate correction (§10an), replacing a second LLM judge
 * call: the correction must actually differ from the blocked draft, and must no longer contain the
 * exact text the judge cited as the violation (when it cited one).
 */
export function correctionAddressesVerdict(
  verdict: { evidence?: string | null } | null | undefined,
  blockedDraft: string,
  corrected: string,
): boolean {
  const c = normalizeText(corrected);
  if (!c || c === normalizeText(blockedDraft)) return false;
  const evidence = normalizeText(verdict?.evidence || '');
  const fragments = evidence.split(/\.{3}|\u2026/).map((f) => f.trim()).filter((f) => f.length >= 4);
  if (fragments.length && fragments.every((f) => c.includes(f))) return false;
  return true;
}

// ₹ 7,000 · Rs. 455 · Rs 455 · INR 455 · 455 rupees · 455/- · ₹7k · ₹1.3L · 2 lakh (currency-marked).
const MONEY_PATTERN =
  /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d+)?)\s*(k|l|lakh|lac)?\b|([\d,]+(?:\.\d+)?)\s*(k|l|lakh|lac)?\s*(?:rupees|rupaye|rs\b|\/-)/gi;
// Any number, with an optional k / L / lakh multiplier (sources write rates like "₹7k", "₹1.3L").
const SCALED_NUMBER_PATTERN = /(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lac)?\b/gi;

const scale = (raw: string, unit?: string) => {
  const n = Number(String(raw).replace(/,/g, ''));
  const u = (unit || '').toLowerCase();
  return u === 'k' ? n * 1_000 : u === 'l' || u === 'lakh' || u === 'lac' ? n * 100_000 : n;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of (text || '').matchAll(SCALED_NUMBER_PATTERN)) {
    const plain = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(plain) && plain > 0) out.push(round2(plain));
    if (m[2]) out.push(round2(scale(m[1], m[2])));
  }
  return out;
}

function moneyIn(text: string): Array<{ text: string; value: number }> {
  const out: Array<{ text: string; value: number }> = [];
  for (const m of (text || '').matchAll(MONEY_PATTERN)) {
    const value = round2(m[1] !== undefined ? scale(m[1], m[2]) : scale(m[3], m[4]));
    if (Number.isFinite(value) && value > 0) out.push({ text: m[0].trim(), value });
  }
  return out;
}

// Symbols written for an export currency besides its code ("$25", "US$ 25", "25 dollars").
const CURRENCY_SYMBOLS: Record<string, string[]> = {
  USD: ['US\\$', '\\$', 'dollars?'],
  EUR: ['€', 'euros?'],
  GBP: ['£'],
  AED: ['dirhams?'],
};

/** Figures marked with an export currency (code or symbol): "27.86 USD", "$25", "US$ 1,200". */
function exportMoneyIn(text: string, currency: string): Array<{ text: string; value: number }> {
  const code = currency.toUpperCase().replace(/[^A-Z]/g, '');
  if (!code) return [];
  const marks = [`\\b${code}\\b`, ...(CURRENCY_SYMBOLS[code] || [])].join('|');
  const num = '(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k)?\\b';
  const re = new RegExp(`(?:${marks})\\s*${num}|${num}\\s*(?:${marks})`, 'gi');
  const out: Array<{ text: string; value: number }> = [];
  for (const m of (text || '').matchAll(re)) {
    const value = round2(m[1] !== undefined ? scale(m[1], m[2]) : scale(m[3], m[4]));
    if (Number.isFinite(value) && value > 0) out.push({ text: m[0].trim(), value });
  }
  return out;
}

export interface MoneySources {
  /** System prompt: rules, playbooks, offer, product context. */
  prompt: string;
  /** Tool results this turn (e.g. search_products JSON). */
  tools: string;
  /** The conversation: customer messages and earlier replies. */
  conversation: string;
}

/**
 * Money figures in a reply that no source backs (§10ao). A currency-marked figure is grounded when
 * its value appears in any source (rates written "₹7k" / "₹1.3L" are expanded), or when it is a
 * total = a price from the data × a quantity from the conversation (e.g. ₹345 × 2000 sqft). Only
 * price × quantity counts — "any two numbers multiplied" let a wrong "₹28,000" (Jaipur mini-truck
 * rate is ₹7k) through in a live test. Returns ungrounded figures as written; empty = safe.
 */
export function findUngroundedMoneyFigures(
  reply: string,
  sources: MoneySources,
  /** Export buyer: figures in this currency (e.g. USD) must be grounded too, not only ₹. */
  exportCurrency?: string | null,
): string[] {
  const money = (s: string) => [...moneyIn(s), ...(exportCurrency ? exportMoneyIn(s, exportCurrency) : [])];
  const found = money(reply);
  if (!found.length) return [];

  const all = new Set(
    [sources.prompt, sources.tools, sources.conversation].flatMap((s) => numbersIn(s)),
  );
  const prices = [
    ...new Set([
      ...[sources.prompt, sources.conversation].flatMap((s) => money(s).map((m) => m.value)),
      ...numbersIn(sources.tools),
    ]),
  ].filter((n) => n > 1);
  const quantities = new Set(numbersIn(sources.conversation).filter((n) => n > 1));

  const isPriceTimesQuantity = (v: number) =>
    prices.some((p) => {
      const q = round2(v / p);
      return Number.isInteger(q) && quantities.has(q);
    });

  return found.filter((f) => !all.has(f.value) && !isPriceTimesQuantity(f.value)).map((f) => f.text);
}
