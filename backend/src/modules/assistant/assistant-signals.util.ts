/**
 * Signals lexicon (CONTRACT §13, spec §3.3): rule-made signals from the last customer messages
 * and the lead's state. Zero AI cost. Feeds next_move, the composer chips and coach precompute.
 *
 * Word boundaries are Unicode-aware: `\b` in JavaScript is ASCII-only even under the `u` flag,
 * so Devanagari words would never match. Every term is compiled with look-arounds over
 * `\p{L}\p{M}\p{N}` instead.
 */
import type { Signal } from './assistant.types.js';

/** Lexicon per text signal: Hinglish / English / Devanagari. Regex source fragments, no boundaries. */
export const SIGNAL_LEXICON: Record<Exclude<Signal, 'silent_3d' | 'quote_waiting' | 'promise_open' | 'competitor'>, string[]> = {
  price_ask: ['rate', 'rates', 'price', 'prices', 'kitna', 'kitne', 'kitni', 'bhav', 'per ?sq ?ft', '₹', 'rs\\.?', 'रेट', 'भाव', 'कीमत', 'दाम'],
  objection: [
    'mehenga',
    'mehnga',
    'mehanga',
    'costly',
    'expensive',
    'zyada',
    'budget nahi',
    'soch ke',
    'sochna',
    'baad me',
    'baad mein',
    'dusri jagah',
    'kahin aur',
    'महंगा',
    'महँगा',
    'बजट',
    'सोच',
  ],
  buying_signal: ['final', 'book', 'booking', 'order', 'advance', 'kab tak', 'delivery', 'confirm', 'फाइनल', 'बुक', 'ऑर्डर', 'एडवांस', 'डिलीवरी'],
  visit_ask: ['visit', 'dekhne', 'aana', 'aaye', 'विज़िट', 'विजिट', 'देखने'],
  sample_ask: ['sample', 'samples', 'सैंपल', 'सेम्पल'],
  stock_ask: ['available', 'availability', 'stock', 'lot', 'hai abhi', 'abhi hai', 'bacha', 'उपलब्ध', 'स्टॉक', 'लॉट', 'बचा'],
};

const NOT_WORD = '[\\p{L}\\p{M}\\p{N}]';

/** One regex for a list of terms with Unicode-aware boundaries (never `\b`). */
export function compileTerms(terms: string[]): RegExp | null {
  const clean = terms.map((t) => t.trim()).filter(Boolean);
  if (!clean.length) return null;
  return new RegExp(`(?<!${NOT_WORD})(?:${clean.join('|')})(?!${NOT_WORD})`, 'iu');
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const COMPILED = Object.fromEntries(
  Object.entries(SIGNAL_LEXICON).map(([k, terms]) => [k, compileTerms(terms)]),
) as Record<keyof typeof SIGNAL_LEXICON, RegExp>;

export type SignalMessage = { from: 'customer' | 'us' | 'bot'; text: string; at?: string | null };

export type SignalState = {
  /** Lead on an open stage with no customer message for 3+ days. */
  lastCustomerAt?: string | Date | null;
  stageKind?: 'open' | 'won' | 'lost' | 'future' | string | null;
  /** A proforma was sent at this time. */
  lastQuoteSentAt?: string | Date | null;
  /** An open promise task exists. */
  promiseOpen?: boolean;
  /** Competitor names from competitor_battlecards. */
  competitors?: string[];
  now?: Date;
};

const ms = (v: string | Date | null | undefined): number | null => {
  if (!v) return null;
  const t = v instanceof Date ? v.getTime() : new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
};

/** Text signals over the last 3 customer messages (voice-note transcripts included). */
export function textSignals(messages: SignalMessage[], competitors: string[] = []): Signal[] {
  const recent = messages
    .filter((m) => m.from === 'customer' && typeof m.text === 'string' && m.text.trim())
    .slice(-3)
    .map((m) => m.text)
    .join('\n');
  if (!recent) return [];
  const out: Signal[] = [];
  for (const key of Object.keys(COMPILED) as Array<keyof typeof COMPILED>) {
    if (COMPILED[key].test(recent)) out.push(key);
  }
  const comp = compileTerms(competitors.filter((c) => c && c.trim().length >= 3).map(escapeRe));
  if (comp && comp.test(recent)) out.push('competitor');
  return out;
}

export const SILENT_DAYS = 3;
const DAY = 24 * 3600_000;

/** State signals: silent 3 days on an open stage, quote waiting, open promise. */
export function stateSignals(messages: SignalMessage[], state: SignalState): Signal[] {
  const now = (state.now ?? new Date()).getTime();
  const out: Signal[] = [];
  const lastCustomer = ms(state.lastCustomerAt) ?? ms(messages.filter((m) => m.from === 'customer').at(-1)?.at ?? null);
  const open = !state.stageKind || state.stageKind === 'open';
  if (open && lastCustomer !== null && now - lastCustomer >= SILENT_DAYS * DAY) out.push('silent_3d');
  const quoteAt = ms(state.lastQuoteSentAt);
  if (quoteAt !== null && (lastCustomer === null || lastCustomer < quoteAt)) out.push('quote_waiting');
  if (state.promiseOpen) out.push('promise_open');
  return out;
}

/** Every signal, text first then state, each once. */
export function detectSignals(messages: SignalMessage[], state: SignalState = {}): Signal[] {
  return [...new Set([...textSignals(messages, state.competitors ?? []), ...stateSignals(messages, state)])];
}

/** The customer's writing script for the pack (`language`). */
export function customerLanguage(messages: SignalMessage[]): 'hindi' | 'hinglish' | 'english' | 'other' {
  const text = messages
    .filter((m) => m.from === 'customer')
    .slice(-4)
    .map((m) => m.text)
    .join(' ');
  if (!text.trim()) return 'other';
  const deva = (text.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (deva > 0 && deva >= latin * 0.5) return 'hindi';
  if (!latin) return 'other';
  const hinglish =
    /(?<![\p{L}\p{M}\p{N}])(?:hai|hain|kya|kyu|kyun|kaise|kitna|kitne|kitni|chahiye|bhai|bhaiya|ji|haan|nahi|nahin|aap|aapka|mujhe|hum|bata|batao|bhejo|bhejiye|dikhao|accha|acha|theek|thik|wala|wali|kab|kahan)(?![\p{L}\p{M}\p{N}])/giu;
  const hits = (text.match(hinglish) || []).length;
  const words = text.split(/\s+/).filter(Boolean).length;
  return hits >= 2 || (hits >= 1 && words <= 6) ? 'hinglish' : 'english';
}
