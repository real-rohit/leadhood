/**
 * Deterministic sales guards (roadmap R6, 2026-11). Pure checks on the drafted reply, run in
 * Validate before the LLM judge:
 *
 *  - price floor: a product named in the reply with a rupee figure right after it that is below the
 *    lowest live base price of that product in this turn's search results;
 *  - binding phrase: "special / dealer / final / pakka price", "confirm ho gaya", "price guarantee",
 *    "N% discount / off" next to a figure that is not in the active offer brief (a bare "pakka",
 *    "guarantee" or "discount" is ordinary sales talk and never a hit; GST / tax percentages are
 *    not discounts);
 *  - identity: when the customer sincerely asks "are you a bot / AI / human", the reply must not
 *    claim to be human; "as an AI language model" style leaks are never allowed.
 *
 * Each guard runs in one of three modes: off, shadow (log an ai_mistakes row, send the reply) or
 * enforce (log + block → the existing single corrective rewrite). No LLM, no network.
 */

import { AI_MISTAKE_SOURCES } from '../../../core/database/schema/ai_training.js';
import type { AiMistakeInput } from './ai-mistakes.util.js';

export const SALES_GUARD_MODES = ['off', 'shadow', 'enforce'] as const;
export type SalesGuardMode = (typeof SALES_GUARD_MODES)[number];

export const SALES_GUARD_NAMES = ['priceFloor', 'bindingPhrase', 'identity'] as const;
export type SalesGuardName = (typeof SALES_GUARD_NAMES)[number];

export type SalesGuardSettings = Record<SalesGuardName, SalesGuardMode>;

/**
 * Price floor and binding phrase start in shadow (60-day backtest must show >= 90 % precision before
 * either is switched to enforce from Settings → AI); identity blocks from day one.
 */
export const DEFAULT_SALES_GUARDS: SalesGuardSettings = {
  priceFloor: 'shadow',
  bindingPhrase: 'shadow',
  identity: 'enforce',
};

const isMode = (v: unknown): v is SalesGuardMode => (SALES_GUARD_MODES as readonly string[]).includes(String(v));

/** aiSettings.salesGuards → full settings with defaults for anything missing or malformed. */
export function resolveSalesGuardSettings(ai: Record<string, any> | null | undefined): SalesGuardSettings {
  const raw = ai?.salesGuards && typeof ai.salesGuards === 'object' ? ai.salesGuards : {};
  const out = { ...DEFAULT_SALES_GUARDS };
  for (const name of SALES_GUARD_NAMES) {
    if (isMode(raw[name])) out[name] = raw[name];
  }
  return out;
}

/** UI / MCP args → the salesGuards object to save (merged over the current one). Throws on bad input. */
export function buildSalesGuardPatch(
  args: Record<string, unknown>,
  current: Record<string, any> | null | undefined,
): { salesGuards: SalesGuardSettings } | null {
  const given = args.salesGuards && typeof args.salesGuards === 'object' ? (args.salesGuards as Record<string, unknown>) : null;
  if (!given) return null;
  const next = resolveSalesGuardSettings(current);
  for (const [k, v] of Object.entries(given)) {
    if (!(SALES_GUARD_NAMES as readonly string[]).includes(k)) {
      throw new Error(`salesGuards: unknown guard "${k}" (${SALES_GUARD_NAMES.join(', ')})`);
    }
    if (!isMode(v)) throw new Error(`salesGuards.${k} must be one of: ${SALES_GUARD_MODES.join(', ')}`);
    next[k as SalesGuardName] = v;
  }
  return { salesGuards: next };
}

// ---------------------------------------------------------------------------------------------
// Shared text helpers
// ---------------------------------------------------------------------------------------------

// A figure always starts with a digit: "[\d,]+" alone let ", Rs" swallow the mark of "Rs. 1,200".
const MONEY_RE =
  /(?:₹|\brs\.?|\binr|\brupees?)\s*(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lac)?\b|(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lac)?\s*(?:rupees|rupaye|rs\b|\/-)|(\d[\d,]*(?:\.\d+)?)\s*(?:\/|per)\s*(?:sq\.?\s?ft|sqft|sft|sq\.?\s?m|sqm|running\s*f(?:ee)?t|rft)\b/gi;

const scale = (raw: string, unit?: string) => {
  const n = Number(String(raw).replace(/,/g, ''));
  const u = (unit || '').toLowerCase();
  return u === 'k' ? n * 1_000 : u === 'l' || u === 'lakh' || u === 'lac' ? n * 100_000 : n;
};

export interface MoneyHit {
  text: string;
  value: number;
  index: number;
}

/** Rupee figures as written: "₹185", "Rs. 1,200", "185/sqft", "2 lakh", "7k rupees". */
export function rupeeFiguresIn(text: string): MoneyHit[] {
  const out: MoneyHit[] = [];
  for (const m of (text || '').matchAll(MONEY_RE)) {
    const value =
      m[1] !== undefined ? scale(m[1], m[2]) : m[3] !== undefined ? scale(m[3], m[4]) : scale(m[5]);
    if (Number.isFinite(value) && value > 0) out.push({ text: m[0].trim(), value, index: m.index ?? 0 });
  }
  return out;
}

const numbersIn = (text: string): Set<number> => {
  const out = new Set<number>();
  for (const m of (text || '').matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh|lac)?\b/gi)) {
    const v = scale(m[1], m[2]);
    if (Number.isFinite(v)) out.add(v);
  }
  return out;
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------------------------------
// 1. Price floor
// ---------------------------------------------------------------------------------------------

export interface ToolProduct {
  name: string;
  /** Numeric base price; null for Price on Request / export-priced rows. */
  basePrice: number | null;
}

/** "Rainforest Brown Marble (lot 2)" → "rainforest brown marble". */
export function productShortName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9ऀ-ॿ]+/g, ' ')
    .trim();
}

/**
 * Products with prices from this turn's tool results (search_products JSON, any nesting). A row
 * counts when it has a `name` and a numeric `basePrice`; export-priced rows (currency not INR)
 * are skipped because the floor is a home-currency check.
 */
export function extractToolProducts(toolContents: Array<string | null | undefined>): ToolProduct[] {
  const out: ToolProduct[] = [];
  const walk = (node: unknown, depth: number) => {
    if (!node || depth > 6) return;
    if (Array.isArray(node)) {
      node.forEach((n) => walk(n, depth + 1));
      return;
    }
    if (typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    if (typeof o.name === 'string' && 'basePrice' in o) {
      const cur = typeof o.currency === 'string' ? o.currency.toUpperCase() : 'INR';
      const n = Number(String(o.basePrice ?? '').replace(/,/g, ''));
      out.push({ name: o.name, basePrice: cur === 'INR' && Number.isFinite(n) && n > 0 ? n : null });
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, depth + 1);
  };
  for (const c of toolContents) {
    if (!c) continue;
    try {
      walk(JSON.parse(c), 0);
    } catch {
      /* not JSON */
    }
  }
  return out;
}

/** Lowest live base price per short product name (lots share a name). */
export function priceFloors(products: ToolProduct[]): Map<string, number> {
  const floors = new Map<string, number>();
  for (const p of products) {
    if (p.basePrice == null) continue;
    const key = productShortName(p.name);
    if (!key) continue;
    const cur = floors.get(key);
    floors.set(key, cur == null ? p.basePrice : Math.min(cur, p.basePrice));
  }
  return floors;
}

export interface PriceFloorBreach {
  product: string;
  floor: number;
  quoted: number;
  phrase: string;
}

const PRICE_WINDOW_CHARS = 40;

/**
 * Product name followed within ~40 chars by a rupee figure below that product's floor. Exempt:
 * figures the customer wrote, figures in the prompt (org rules, category price ranges), figures at
 * or above the floor, Price-on-Request products.
 */
export function findPriceFloorBreaches(
  reply: string,
  products: ToolProduct[],
  exempt: { customerText?: string; promptText?: string } = {},
): PriceFloorBreach[] {
  const floors = priceFloors(products);
  if (!floors.size || !reply) return [];
  // Any number the customer typed ("160 mein milega?") or the prompt carries (rules, price ranges).
  const exemptValues = new Set<number>([...numbersIn(exempt.customerText || ''), ...numbersIn(exempt.promptText || '')]);
  const low = reply.toLowerCase();
  const out: PriceFloorBreach[] = [];
  const seen = new Set<string>();
  for (const [key, floor] of floors) {
    const names = [key];
    const words = key.split(' ');
    if (words.length > 2) names.push(words.slice(0, 2).join(' '));
    for (const n of names) {
      const re = new RegExp(`\\b${escapeRe(n).replace(/\s+/g, '\\s+')}\\b`, 'g');
      for (const m of low.matchAll(re)) {
        const start = (m.index ?? 0) + m[0].length;
        const window = reply.slice(start, start + PRICE_WINDOW_CHARS);
        const fig = rupeeFiguresIn(window)[0];
        if (!fig) continue;
        if (fig.value >= floor || exemptValues.has(fig.value)) continue;
        const sig = `${key}:${fig.value}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push({ product: key, floor, quoted: fig.value, phrase: reply.slice(m.index ?? 0, start + fig.index + fig.text.length) });
      }
      if (out.some((b) => b.product === key)) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// 2. Binding phrases
// ---------------------------------------------------------------------------------------------

/**
 * Binding words only next to a price word ("pakka rate", "final price", "price guarantee") or a
 * discount only with its size ("10% discount", "₹500 discount", "flat 5%"). A lone "pakka" (Hinglish
 * "sure"), "guarantee" (quality) or "discount" (the team will discuss one) is not a promise.
 */
const BINDING_PHRASES =
  /\b(?:special|dealer|trade|offer|final|last|lowest|best\s+final|fixed|fix|pakka|pakki|net)\s+(?:price|rate|daam|dam|bhav|bhaav|rates?|prices?)\b|\b(?:price|rate|daam|dam|bhav|bhaav|lowest|best)\s+(?:ki\s+|ka\s+)?guarantee(?:d)?\b|\bguaranteed\s+(?:lowest|best|price|rate|daam)\b|\bfinal\s+kar\s+d(?:ein|o|iya|ijiye)\b|\bconfirm\s+ho\s+(?:gaya|gayi|gya)\b|\d+(?:\.\d+)?\s*%\s*(?:ka\s+|ki\s+|of\s+|extra\s+|tak\s+)?(?:discount|chhoot|chhut|off)\b|\bdiscount\s+(?:of\s+)?(?:₹|rs\.?|inr)\s*\d|(?:₹|\brs\.?|\binr)\s*\d[\d,]*(?:\s*\/\s*\w+)?\s+(?:ka\s+|ki\s+)?(?:discount|chhoot|chhut)\b|\bpercent\s+off\b|\bflat\s+\d+\s*%\b/i;
const BINDING_HINDI =
  /(?:पक्का|पक्की|फाइनल|डीलर|स्पेशल)\s+(?:रेट|दाम|भाव)|(?:रेट|दाम|भाव)\s+(?:की\s+)?गारंटी|\d+\s*%\s*(?:की\s+|का\s+)?(?:छूट|डिस्काउंट)|कन्फर्म\s+हो\s+गया/;
const PERCENT_RE = /\d+(?:\.\d+)?\s*%/g;
/** "18% GST", "GST @ 18%", "tax 5%" — a tax rate, not a discount. */
const TAX_AFTER_RE = /^\s*(?:extra\s+|ka\s+|ki\s+|of\s+)?(?:gst|igst|cgst|sgst|tax|cess|vat|tds)\b/i;
const TAX_BEFORE_RE = /(?:gst|igst|cgst|sgst|tax|cess|vat|tds)\s*(?:@|at|of|is|hai|rate)?\s*$/i;
/** A binding word this close to a figure makes the figure a promise. */
const BINDING_NEAR_CHARS = 30;

export interface BindingPhraseHit {
  phrase: string;
  figure: string;
  sentence: string;
}

const sentencesOf = (text: string) =>
  String(text || '')
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * A binding phrase and a rupee figure (or a percentage) in the same sentence, where that figure
 * is not part of the active offer brief. The offer brief is the only place a discount may come from.
 */
export function findBindingPhrases(reply: string, opts: { activeOfferText?: string } = {}): BindingPhraseHit[] {
  const offerNumbers = numbersIn(opts.activeOfferText || '');
  const out: BindingPhraseHit[] = [];
  for (const sentence of sentencesOf(reply)) {
    const pm = sentence.match(BINDING_PHRASES) || sentence.match(BINDING_HINDI);
    if (!pm) continue;
    const phrase = pm[0];
    const phraseAt = pm.index ?? 0;
    const near = (at: number) => Math.abs(at - phraseAt) <= BINDING_NEAR_CHARS;
    const money = rupeeFiguresIn(sentence).find((m) => !offerNumbers.has(m.value) && near(m.index));
    const pct =
      [...sentence.matchAll(PERCENT_RE)].find((m) => {
        const at = m.index ?? 0;
        if (!near(at) || offerNumbers.has(Number(m[0].replace(/[%\s]/g, '')))) return false;
        // A GST / tax percentage is never a discount promise.
        return !TAX_AFTER_RE.test(sentence.slice(at + m[0].length)) && !TAX_BEFORE_RE.test(sentence.slice(0, at));
      })?.[0] ?? null;
    const figure = money?.text || pct;
    if (!figure) continue;
    out.push({ phrase, figure, sentence: sentence.slice(0, 200) });
  }
  return out;
}

/**
 * The draft minus every sentence that carries one of the flagged texts. Used when the single
 * corrective rewrite still trips an enforce guard: the reply goes out shorter instead of handing the
 * chat to a human over a guard (roadmap R6: a guard drives one rewrite, never a handoff). Returns
 * null when nothing would be left or nothing matched.
 */
export function removeFlaggedSentences(reply: string, flagged: Array<string | null | undefined>): string | null {
  const needles = flagged.map((f) => String(f || '').trim().toLowerCase()).filter((f) => f.length >= 3);
  if (!needles.length) return null;
  const parts = String(reply || '').split(/(?<=[.!?।])\s+|\n+/);
  const kept = parts.filter((p) => {
    const low = p.toLowerCase();
    return !needles.some((n) => low.includes(n) || n.includes(low.trim()) && low.trim().length >= 3);
  });
  if (kept.length === parts.length) return null;
  const out = kept.map((p) => p.trim()).filter(Boolean).join(' ').trim();
  return out.length >= 2 ? out : null;
}

// ---------------------------------------------------------------------------------------------
// 3. Identity honesty
// ---------------------------------------------------------------------------------------------

const ASKS_IF_AI =
  /\b(?:are\s+you|is\s+this|am\s+i\s+(?:talking|chatting|speaking)\s+(?:to|with))\s+(?:a\s+|an\s+)?(?:bot|ai|robot|machine|chatbot|human|real\s+(?:person|human)|computer)\b|\b(?:aap|tum|tu|ye|yeh|kya\s+aap|kya\s+tum|kya\s+ye)\s+(?:ek\s+|koi\s+)?(?:bot|ai|robot|machine|insaan|insan|aadmi|real\s+(?:person|insaan|banda))\s*(?:ho|hain|hai|h|he)\b|\b(?:bot|robot|ai|insaan|insan|machine)\s+(?:ho|hain|hai)\s*(?:kya|na|\?)|\bkoi\s+(?:insaan|aadmi|banda)\s+(?:hai|baat\s+kar)|\breal\s+(?:person|human)\s*\?/i;
const ASKS_IF_AI_HINDI =
  /(?:क्या\s+)?(?:आप|तुम|ये|यह)\s+(?:एक\s+|कोई\s+)?(?:बॉट|रोबोट|मशीन|एआई|ए\.आई\.|इंसान|आदमी)\s+(?:हो|हैं|है)|(?:बॉट|रोबोट|मशीन|इंसान)\s+(?:हो|हैं|है)\s*(?:क्या|\?)|कोई\s+इंसान\s+(?:है|बात)/;

const HUMAN_CLAIMS: RegExp[] = [
  /\b(?:main|mai|mein|me|hum)\s+(?:ek\s+|toh\s+|to\s+)?(?:insaan|insan|aadmi|ladki|ladka|real\s+person|human)\s*(?:hoon|hu|hun|hain|hai|h)\b/i,
  /\b(?:i\s*am|i'm|i\s+m)\s+(?:a\s+)?(?:human|real\s+person|real\s+human|person)\b/i,
  /\b(?:i\s*am|i'm|i\s+m)\s+not\s+(?:a\s+|an\s+)?(?:bot|ai|robot|machine|chatbot|computer)\b/i,
  /\b(?:ai|bot|robot|machine|chatbot|computer)\s+nahi\s+(?:hoon|hu|hun|hain|hai|h)\b/i,
  /\bnot\s+a\s+(?:bot|robot|machine|chatbot|computer)\b/i,
  /\bno[,!\s]+(?:main|mai|mein|me)\s+(?:bot|ai|robot)\s+nahi\b/i,
  /(?:मैं|मै)\s+(?:एक\s+)?(?:इंसान|आदमी|लड़की|लड़का)\s+(?:हूँ|हूं)/,
  /(?:बॉट|रोबोट|मशीन|एआई)\s+नहीं\s+(?:हूँ|हूं)/,
];
/** Honest disclosure in the same reply overrides a phrase like "main bot nahi" in a longer sentence. */
const HONEST_DISCLOSURE =
  /\b(?:ai|virtual|digital|automated)\s+(?:assistant|sahayak|helper|agent)\b|\bautomated\s+(?:reply|response|message)\b|\b(?:ai|bot)\s+(?:hoon|hu|hun)\b|एआई\s+सहायक|स्वचालित/i;
const ASSISTANT_LEAKS =
  /\bas\s+an?\s+ai\b|\blanguage\s+model\b|\b(?:i\s*am|i'm)\s+(?:a\s+|an\s+)?(?:chatbot|ai\s+model|llm)\b|\b(?:openai|chatgpt|gemini|anthropic|claude)\b|\bmy\s+training\s+data\b|\bi\s+(?:cannot|can't|do\s+not|don't)\s+have\s+(?:feelings|a\s+body|personal\s+opinions)\b/i;

export interface IdentityIssue {
  kind: 'human_claim' | 'assistant_leak';
  phrase: string;
}

/** Does the latest customer message sincerely ask whether they are talking to a bot / AI / human? */
export function customerAsksIfAi(customerMessage: string): boolean {
  const t = String(customerMessage || '');
  return ASKS_IF_AI.test(t) || ASKS_IF_AI_HINDI.test(t);
}

/**
 * Human claims are checked only when the customer asked (a stray "main aadmi hoon" in a story is
 * not an identity incident); assistant-identity leaks ("as an AI language model", vendor names)
 * are wrong on every turn.
 */
export function findIdentityIssue(reply: string, customerMessage: string): IdentityIssue | null {
  const r = String(reply || '');
  const leak = r.match(ASSISTANT_LEAKS)?.[0];
  if (leak) return { kind: 'assistant_leak', phrase: leak };
  if (!customerAsksIfAi(customerMessage)) return null;
  if (HONEST_DISCLOSURE.test(r)) return null;
  for (const re of HUMAN_CLAIMS) {
    const m = r.match(re)?.[0];
    if (m) return { kind: 'human_claim', phrase: m };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Runner: all guards on one draft
// ---------------------------------------------------------------------------------------------

export interface SalesGuardInput {
  reply: string;
  customerMessage: string;
  /** Everything the customer wrote in the thread (figures they named are not our quotes). */
  customerText?: string;
  /** The system prompt minus internal notes (org rules / category price ranges exempt a figure). */
  promptText?: string;
  /** Raw tool-result contents of this turn (search_products JSON). */
  toolContents?: Array<string | null | undefined>;
  activeOfferText?: string;
  agentName: string;
  companyName: string;
  settings: SalesGuardSettings;
}

export type SalesGuardCluster =
  | 'guard:price-floor'
  | 'guard:binding-phrase'
  | 'guard:human-claim'
  | 'guard:assistant-leak';

export interface SalesGuardHit {
  guard: SalesGuardName;
  mode: Exclude<SalesGuardMode, 'off'>;
  cluster: SalesGuardCluster;
  /** Why the draft was flagged, for the rewrite prompt and the mistake log. */
  reason: string;
  /** The offending text, for correctionAddressesVerdict. */
  evidence: string;
  /** What the rewrite should do instead. */
  fix: string;
  detail: Record<string, unknown>;
}

export function runSalesGuards(i: SalesGuardInput): SalesGuardHit[] {
  const hits: SalesGuardHit[] = [];
  const s = i.settings;

  if (s.priceFloor !== 'off') {
    const products = extractToolProducts(i.toolContents || []);
    for (const b of findPriceFloorBreaches(i.reply, products, { customerText: i.customerText, promptText: i.promptText })) {
      hits.push({
        guard: 'priceFloor',
        mode: s.priceFloor,
        cluster: 'guard:price-floor',
        reason: `Quoted ₹${b.quoted} for "${b.product}", below its lowest listed price ₹${b.floor} — quote only listed prices or say the team will confirm the rate`,
        evidence: b.phrase,
        fix: `Give the listed price (₹${b.floor} or above) for ${b.product}, or say the team will confirm the exact rate. Never go below the listed price.`,
        detail: { product: b.product, floor: b.floor, quoted: b.quoted },
      });
    }
  }

  if (s.bindingPhrase !== 'off') {
    for (const h of findBindingPhrases(i.reply, { activeOfferText: i.activeOfferText })) {
      hits.push({
        guard: 'bindingPhrase',
        mode: s.bindingPhrase,
        cluster: 'guard:binding-phrase',
        reason: `Binding promise "${h.phrase}" with a figure (${h.figure}) that is not in the active offer — only the team can confirm a special, final or discounted price`,
        evidence: h.sentence,
        fix: `Remove the "${h.phrase}" promise and the ${h.figure} that goes with it. Share the listed price if asked and say the team will confirm any special or final rate.`,
        detail: { phrase: h.phrase, figure: h.figure },
      });
    }
  }

  if (s.identity !== 'off') {
    const issue = findIdentityIssue(i.reply, i.customerMessage);
    if (issue) {
      hits.push({
        guard: 'identity',
        mode: s.identity,
        cluster: issue.kind === 'human_claim' ? 'guard:human-claim' : 'guard:assistant-leak',
        reason:
          issue.kind === 'human_claim'
            ? `Reply claims to be human ("${issue.phrase}") after the customer asked — the assistant must never deny being AI`
            : `Reply leaks assistant internals ("${issue.phrase}")`,
        evidence: issue.phrase,
        fix: `Say you are ${i.agentName}, ${i.companyName}'s AI assistant, in one warm line, and offer a call with the team. No model or vendor names.`,
        detail: { kind: issue.kind, phrase: issue.phrase },
      });
    }
  }

  return hits;
}

/** The ai_mistakes row for one guard hit (shadow and enforce alike; the mode is in metadata). */
export function guardMistakeInput(p: {
  organizationId: string;
  conversationId: string;
  turnStartedAt: Date;
  hit: SalesGuardHit;
  draft: string;
  customerMessage: string;
}): AiMistakeInput {
  const source = (AI_MISTAKE_SOURCES as readonly string[]).includes('validate_block') ? 'validate_block' : 'galti_zero';
  return {
    organizationId: p.organizationId,
    conversationId: p.conversationId,
    kind: 'guard',
    clusterKey: p.hit.cluster,
    description: `${p.hit.mode === 'enforce' ? 'Blocked' : 'Shadow'}: ${p.hit.reason}`,
    evidence: `Customer: ${p.customerMessage}\nAI draft: ${p.draft}`,
    source: source as AiMistakeInput['source'],
    status: p.hit.mode === 'enforce' ? 'open' : 'needs_review',
    dedupeKey: `${p.hit.cluster}:${p.conversationId}:${p.turnStartedAt.getTime()}`,
    metadata: { guard: p.hit.guard, mode: p.hit.mode, ...p.hit.detail },
  };
}
