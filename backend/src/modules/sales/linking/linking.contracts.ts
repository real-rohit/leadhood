/**
 * Link every sale (package S2): pure rules. Settings, name matching, the confidence score with its
 * reasons, bands, and reading a group answer. No database here, so all of it is unit-tested.
 */
import type {
  SaleLinkBand,
  SaleLinkCandidate,
  SaleLinkReason,
} from '../../../core/database/schema/sale_linking.js';

export type { SaleLinkBand, SaleLinkCandidate, SaleLinkReason };

// ───────────────────────────── Settings ─────────────────────────────

/** organizations.settings.salesLinking (owner / admin, Settings → Sales). Read only while the ledger is on. */
export interface SaleLinkingSettings {
  /** Link by itself at or above this confidence (and clear of the runner-up). */
  autoLinkAt: number;
  /** Show as a likely match at or above this; below it the candidate is "possible". */
  suggestAt: number;
  /** The best candidate must beat the second by at least this much to link by itself. */
  autoLinkMargin: number;
  /** One cheap model call when two candidates are too close to tell apart. */
  aiTieBreak: boolean;
  /** The group bot asks once in the group when the customer of a sale entry is not certain. */
  askInGroup: boolean;
  /** Group bot: the sender fills an empty salesperson question of a sale form. */
  senderIsSalesperson: boolean;
}

export const LINKING_DEFAULTS: SaleLinkingSettings = {
  autoLinkAt: 0.85,
  suggestAt: 0.5,
  autoLinkMargin: 0.1,
  aiTieBreak: true,
  askInGroup: true,
  senderIsSalesperson: true,
};

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

export function resolveLinkingSettings(raw: unknown): SaleLinkingSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const n = (k: keyof SaleLinkingSettings, lo: number, hi: number) => {
    const v = Number(o[k]);
    return Number.isFinite(v)
      ? round3(clamp(v, lo, hi))
      : (LINKING_DEFAULTS[k] as number);
  };
  const b = (k: keyof SaleLinkingSettings) =>
    typeof o[k] === 'boolean' ? o[k] : (LINKING_DEFAULTS[k] as boolean);
  const autoLinkAt = n('autoLinkAt', 0.6, 0.99);
  return {
    autoLinkAt,
    suggestAt: Math.min(n('suggestAt', 0.2, 0.95), autoLinkAt),
    autoLinkMargin: n('autoLinkMargin', 0, 0.5),
    aiTieBreak: b('aiTieBreak'),
    askInGroup: b('askInGroup'),
    senderIsSalesperson: b('senderIsSalesperson'),
  };
}

export const round3 = (n: number) => Math.round(n * 1000) / 1000;

// ───────────────────────────── Names ─────────────────────────────

/** Words that say nothing about who the customer is ("Ramesh ji", "M/s Gupta Traders Pvt Ltd"). */
const HONORIFICS = new Set([
  'ji',
  'jee',
  'bhai',
  'bhaiya',
  'bhaisaab',
  'sir',
  'sahab',
  'saheb',
  'saab',
  'mr',
  'mrs',
  'ms',
  'miss',
  'shri',
  'shree',
  'sri',
  'smt',
  'dr',
  'seth',
  'sethji',
  'madam',
  'mam',
  'uncle',
  'm s',
]);
const GENERIC = new Set([
  'pvt',
  'private',
  'ltd',
  'limited',
  'llp',
  'co',
  'company',
  'and',
  'the',
  'of',
  'sons',
  'son',
  'brothers',
  'bros',
  'enterprises',
  'enterprise',
  'traders',
  'trading',
  'industries',
  'exports',
  'export',
  'impex',
  'group',
  'house',
  'store',
  'stores',
  'agency',
  'agencies',
  'new',
  'old',
  'client',
  'customer',
  'party',
]);

function fold(s: string): string {
  return (s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/m\s*\/\s*s\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Name tokens that identify the person or firm: no honorifics, no generic firm words, no `drop` words. */
export function nameTokens(
  name: string | null | undefined,
  drop: string[] = [],
): string[] {
  const dropSet = new Set(drop.map(fold).filter(Boolean));
  const all = fold(name || '')
    .split(' ')
    .filter(Boolean);
  const core = all.filter(
    (t) => !HONORIFICS.has(t) && !GENERIC.has(t) && !dropSet.has(t),
  );
  // "<Trade word> House" alone is still a name: keep the generic words if nothing else is left.
  return core.length ? core : all.filter((t) => !HONORIFICS.has(t));
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(
        dp[j] + 1,
        dp[j - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      prev = tmp;
    }
  }
  return dp[b.length];
}

const ratio = (a: string, b: string) =>
  a && b ? 1 - levenshtein(a, b) / Math.max(a.length, b.length) : 0;

/** How well two tokens agree: same 1, a typo 0.8-0.95, a short form ("ram" / "ramesh") 0.6. */
function tokenScore(a: string, b: string): number {
  if (a === b) return 1;
  const r = ratio(a, b);
  if (r >= 0.8 && Math.min(a.length, b.length) >= 4) return r;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 3 && l.startsWith(s)) return 0.6;
  return 0;
}

/**
 * How alike two customer names are, 0 to 1. Honorifics and trade words are ignored; tokens may be in
 * any order; small typos count. A city in the written name ("Govindam Traders Kishangarh") is dropped
 * when `drop` holds it.
 */
export function nameSimilarity(
  written: string | null | undefined,
  candidate: string | null | undefined,
  drop: string[] = [],
): number {
  const a = nameTokens(written, drop);
  const b = nameTokens(candidate, drop);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 1;
  const used = new Set<number>();
  let sum = 0;
  for (const t of a) {
    let best = 0;
    let at = -1;
    b.forEach((u, i) => {
      if (used.has(i)) return;
      const s = tokenScore(t, u);
      if (s > best) {
        best = s;
        at = i;
      }
    });
    if (at >= 0) used.add(at);
    sum += best;
  }
  const dice = (2 * sum) / (a.length + b.length);
  const whole = ratio(a.join(''), b.join(''));
  return round3(Math.max(dice, whole >= 0.85 ? whole : 0));
}

export const sameCity = (a?: string | null, b?: string | null) => {
  const x = fold(a || '');
  const y = fold(b || '');
  return !!x && !!y && (x === y || ratio(x, y) >= 0.85);
};

// ───────────────────────────── Score ─────────────────────────────

/** What we know about the sale. */
export interface MatchSubject {
  customerName: string | null;
  phoneLast10: string | null;
  city: string | null;
  salespersonId: string | null;
  saleDate: string;
  /** Lot / block references and product names on the sale ("JSR-10/2514", "Alaska Pink"). */
  productTerms: string[];
  /**
   * The business's own trade words (business-vocabulary.util.ts kind words, with plurals): ignored in
   * names like honorifics ("Gupta <trade word>s" is Gupta). Empty = only language-level words.
   */
  tradeWords?: string[];
}

/** Kind words → the forms a firm name uses ("sofa" → sofa, sofas). */
export function tradeWordForms(kindWords: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const w of kindWords) {
    if (!w || w.includes(' ')) continue;
    out.add(w);
    out.add(`${w}s`);
  }
  return [...out];
}

/** What we know about one lead, read for this sale. */
export interface CandidateFacts {
  leadId: string;
  name: string | null;
  company: string | null;
  phone: string | null;
  city: string | null;
  stage: string | null;
  stageKind: string | null;
  assignedUserId: string | null;
  phoneMatch: boolean;
  /** Other leads with the same phone (merge candidates). */
  samePhoneLeads?: number;
  /** A product / lot of the sale was written in this lead's chat (date). */
  productChatAt?: string | null;
  productTerm?: string | null;
  /** Days between the lead's last chat message and the sale (before it), if any. */
  lastChatDaysBefore?: number | null;
  /** The salesperson worked on this lead (call, note, visit form) shortly before the sale. */
  salespersonTouchDays?: number | null;
}

export const WEIGHTS = {
  phone: 0.97,
  nameMax: 0.6,
  city: 0.15,
  cityDiffers: -0.15,
  salesperson: 0.12,
  productChat: 0.12,
  recentChat: 0.06,
  recentTouch: 0.06,
  wonCustomer: 0.03,
  nameOnlyCap: 0.95,
  otherPhoneCap: 0.8,
} as const;

function reason(
  code: SaleLinkReason['code'],
  text: string,
  weight: number,
  params?: SaleLinkReason['params'],
): SaleLinkReason {
  return { code, text, weight: round3(weight), ...(params ? { params } : {}) };
}

/** One candidate's confidence (0 to 1) and the reasons, in plain words. */
export function scoreCandidate(
  s: MatchSubject,
  c: CandidateFacts,
): SaleLinkCandidate {
  const reasons: SaleLinkReason[] = [];
  let score = 0;
  if (c.phoneMatch) {
    score = WEIGHTS.phone;
    reasons.push(reason('phone', 'The phone number matches', WEIGHTS.phone));
    if ((c.samePhoneLeads ?? 0) > 0)
      reasons.push(
        reason(
          'phone_shared',
          `${c.samePhoneLeads} other lead(s) have this phone; they may be the same person`,
          0,
          { n: c.samePhoneLeads ?? 0 },
        ),
      );
  } else {
    const drop = [...(s.city ? [s.city] : []), ...(s.tradeWords ?? [])];
    const sim = Math.max(
      nameSimilarity(s.customerName, c.name, drop),
      nameSimilarity(s.customerName, c.company, drop),
    );
    if (sim > 0) {
      const w = sim * WEIGHTS.nameMax;
      score += w;
      const shown = c.name || c.company || '';
      if (sim >= 0.999)
        reasons.push(
          reason('name_exact', `Same name: ${shown}`, w, { name: shown }),
        );
      else if (sim >= 0.8)
        reasons.push(
          reason('name_close', `Name is very close: ${shown}`, w, {
            name: shown,
          }),
        );
      else
        reasons.push(
          reason('name_partial', `Name partly matches: ${shown}`, w, {
            name: shown,
          }),
        );
    }
    if (sameCity(s.city, c.city)) {
      score += WEIGHTS.city;
      reasons.push(
        reason('city', `Same city: ${c.city}`, WEIGHTS.city, {
          city: c.city || '',
        }),
      );
    } else if (s.city && c.city) {
      score += WEIGHTS.cityDiffers;
      reasons.push(
        reason(
          'city_differs',
          `Different city: ${c.city}`,
          WEIGHTS.cityDiffers,
          {
            city: c.city,
          },
        ),
      );
    }
    if (s.salespersonId && c.assignedUserId === s.salespersonId) {
      score += WEIGHTS.salesperson;
      reasons.push(
        reason(
          'salesperson',
          "The lead is the salesperson's own",
          WEIGHTS.salesperson,
        ),
      );
    }
    if (c.productChatAt && c.productTerm) {
      score += WEIGHTS.productChat;
      reasons.push(
        reason(
          'product_chat',
          `${c.productTerm} was discussed in the chat (${c.productChatAt.slice(0, 10)})`,
          WEIGHTS.productChat,
          { term: c.productTerm, date: c.productChatAt.slice(0, 10) },
        ),
      );
    }
    if (
      c.lastChatDaysBefore !== null &&
      c.lastChatDaysBefore !== undefined &&
      c.lastChatDaysBefore <= 30
    ) {
      score += WEIGHTS.recentChat;
      reasons.push(
        reason(
          'recent_chat',
          `Chatted ${c.lastChatDaysBefore} day(s) before the sale`,
          WEIGHTS.recentChat,
          {
            days: c.lastChatDaysBefore,
          },
        ),
      );
    }
    if (
      c.salespersonTouchDays !== null &&
      c.salespersonTouchDays !== undefined &&
      c.salespersonTouchDays <= 30
    ) {
      score += WEIGHTS.recentTouch;
      reasons.push(
        reason(
          'recent_visit',
          `The salesperson worked on this lead ${c.salespersonTouchDays} day(s) before the sale`,
          WEIGHTS.recentTouch,
          { days: c.salespersonTouchDays },
        ),
      );
    }
    if (c.stageKind === 'won' && score > 0.3) {
      score += WEIGHTS.wonCustomer;
      reasons.push(
        reason('won_customer', 'Already a customer', WEIGHTS.wonCustomer),
      );
    }
    // A name is needed: city and salesperson alone never make a match.
    if (!reasons.some((r) => r.code.startsWith('name_')))
      score = Math.min(score, 0.2);
    // The entry has a number and this lead has another one: maybe the same person, never certain.
    const candLast10 = last10Of(c.phone);
    if (
      s.phoneLast10 &&
      candLast10 &&
      candLast10 !== s.phoneLast10 &&
      score > WEIGHTS.otherPhoneCap
    ) {
      score = WEIGHTS.otherPhoneCap;
      reasons.push(
        reason('phone_differs', 'This lead has a different phone number', 0),
      );
    }
    score = Math.min(score, WEIGHTS.nameOnlyCap);
  }
  return {
    leadId: c.leadId,
    name: c.name,
    phone: c.phone,
    city: c.city,
    stage: c.stage,
    stageKind: c.stageKind,
    assignedUserId: c.assignedUserId,
    confidence: round3(clamp(score, 0, 1)),
    reasons,
  };
}

export function bandOf(
  confidence: number,
  st: SaleLinkingSettings,
): SaleLinkBand {
  if (confidence >= st.autoLinkAt) return 'high';
  if (confidence >= st.suggestAt) return 'medium';
  if (confidence >= 0.25) return 'low';
  return 'none';
}

export interface MatchDecision {
  candidates: SaleLinkCandidate[];
  best: SaleLinkCandidate | null;
  band: SaleLinkBand;
  /** Link by itself. */
  autoLink: boolean;
  /** Two candidates too close to call: worth one model call. */
  needsTieBreak: boolean;
}

/** Ranks the candidates and decides: link by itself, keep as a proposal, or nothing found. */
export function decide(
  scored: SaleLinkCandidate[],
  st: SaleLinkingSettings,
  opts: { tieBroken?: boolean } = {},
): MatchDecision {
  const candidates = scored
    .filter((c) => c.confidence >= 0.25)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);
  const best = candidates[0] ?? null;
  if (!best)
    return {
      candidates,
      best: null,
      band: 'none',
      autoLink: false,
      needsTieBreak: false,
    };
  const second = candidates[1]?.confidence ?? 0;
  const gap = best.confidence - second;
  const phone = best.reasons.some((r) => r.code === 'phone');
  const clear = phone || gap >= st.autoLinkMargin || !!opts.tieBroken;
  const band = bandOf(best.confidence, st);
  return {
    candidates,
    best,
    band,
    autoLink: band === 'high' && clear,
    needsTieBreak:
      !phone &&
      !opts.tieBroken &&
      second >= st.suggestAt &&
      gap < st.autoLinkMargin,
  };
}

/** The model picked one of the close candidates: it goes first, with the reason. */
export function applyTieBreak(
  candidates: SaleLinkCandidate[],
  pickLeadId: string | null,
  why: string,
): SaleLinkCandidate[] {
  if (!pickLeadId) return candidates;
  const picked = candidates.find((c) => c.leadId === pickLeadId);
  if (!picked) return candidates;
  const text = why.trim().slice(0, 200) || 'The AI picked this lead';
  const bumped: SaleLinkCandidate = {
    ...picked,
    confidence: round3(Math.min(0.95, picked.confidence + 0.05)),
    reasons: [
      ...picked.reasons,
      reason('ai_tiebreak', `AI: ${text}`, 0.05, { why: text }),
    ],
  };
  return [bumped, ...candidates.filter((c) => c.leadId !== pickLeadId)];
}

// ───────────────────────────── Group answer ─────────────────────────────

export type GroupLinkAnswer =
  | { kind: 'phone'; last10: string; raw: string }
  | { kind: 'choice'; index: number }
  | { kind: 'new' }
  | { kind: 'none' };

/**
 * A reply to the bot's "which customer?" question: a phone number, the number of a listed choice
 * (1-3), "new" for a new customer, or nothing we can use.
 */
export function readGroupAnswer(
  text: string,
  choices: number,
): GroupLinkAnswer {
  const t = (text || '').trim();
  const digits = t.replace(/[^\d]/g, '');
  if (digits.length >= 10 && digits.length <= 13)
    return { kind: 'phone', last10: digits.slice(-10), raw: t };
  const n = t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = n.match(
    /^(?:no\.?\s*|number\s*|option\s*|choice\s*)?([1-9])(?:\s*(?:wala|vala|wale|hai|h|ji|no))?$/,
  );
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= choices)
    return { kind: 'choice', index: Number(m[1]) - 1 };
  if (
    /^(new|naya|nayi|nya|new customer|naya customer|naya party|new party|नया|नया ग्राहक)$/.test(
      n,
    )
  )
    return { kind: 'new' };
  return { kind: 'none' };
}

/** Last 10 digits of a phone answer, or null. */
export function last10Of(v: unknown): string | null {
  const raw = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
  const d = raw.replace(/[^\d]/g, '');
  return d.length >= 10 ? d.slice(-10) : null;
}

/** Lot / product words of a sale worth searching chats for (≥ 4 characters, not plain numbers). */
export function productTermsOf(
  items: Array<{ name?: string | null; lotRef?: string | null }>,
): string[] {
  const out = new Set<string>();
  for (const it of items || []) {
    for (const v of [it.lotRef, it.name]) {
      const s = String(v ?? '').trim();
      if (s.length >= 4 && !/^\d+$/.test(s)) out.add(s.slice(0, 60));
    }
  }
  return [...out].slice(0, 4);
}
