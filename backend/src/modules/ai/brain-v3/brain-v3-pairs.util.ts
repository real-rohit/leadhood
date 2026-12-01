/**
 * Chat brain v3 (P6): the pure parts of the blind review: which side each reply shows on, what a vote
 * means, which failure pattern a turn belongs to, and the tally.
 */
import { createHash } from 'node:crypto';

export const PAIR_CHOICES = ['left', 'right', 'both_fine', 'both_bad'] as const;
export type PairChoice = (typeof PAIR_CHOICES)[number];
export type PairWinner = 'old' | 'v3' | 'both_fine' | 'both_bad';
export type PairSide = 'old' | 'v3';

/**
 * The reply shown on the left for this person and pair. Random-looking but stable (a reload shows the
 * same order) and independent per person, so two reviewers do not share a bias.
 */
export function leftSideFor(pairId: string, voterId: string): PairSide {
  const h = createHash('sha256').update(`${pairId}:${voterId}`).digest();
  return h[0] % 2 === 0 ? 'old' : 'v3';
}

export function winnerOf(choice: PairChoice, leftSide: PairSide): PairWinner {
  if (choice === 'both_fine' || choice === 'both_bad') return choice;
  const right: PairSide = leftSide === 'old' ? 'v3' : 'old';
  return choice === 'left' ? leftSide : right;
}

/**
 * Failure patterns a turn belongs to (names shared with the P0 golden set where they match). Tags
 * describe the turn and what today's reply did, so the tally shows where v3 helps or hurts.
 */
export const PAIR_PATTERNS = [
  'skipped_question',
  'form_question',
  'repeat_reply',
  'language_flip',
  'price_negotiation',
  'not_stocked',
  'photo',
  'staff_takeover',
  'handoff',
  'other',
] as const;
export type PairPattern = (typeof PAIR_PATTERNS)[number];

const norm = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}₹]+/gu, ' ')
    .trim();

function sentences(text: string): string[] {
  return (text || '')
    .split(/(?<=[.!?।])\s+|\n+/)
    .map(norm)
    .filter((s) => s.split(' ').length >= 6);
}

/** Rough script / language: devanagari, latin hinglish, latin english. */
export function roughLanguage(
  text: string,
): 'hindi' | 'hinglish' | 'english' | null {
  const t = (text || '').trim();
  if (t.length < 4) return null;
  const deva = (t.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (t.match(/[a-z]/gi) || []).length;
  if (deva > latin) return 'hindi';
  if (!latin) return null;
  const words = norm(t).split(' ');
  const hinglish = words.filter((w) =>
    /^(hai|hain|kya|ka|ki|ke|ko|me|mein|aap|ap|ji|nahi|nhi|kitna|kitne|bhai|kar|karo|do|dikhao|chahiye|wala|wali|rate|bhejo|haan|ha)$/.test(
      w,
    ),
  ).length;
  return hinglish >= Math.max(1, words.length * 0.15) ? 'hinglish' : 'english';
}

const QUESTION_RE =
  /\?|\b(kya|kitna|kitne|kab|kaha|kahan|kaise|kyun|how|what|when|where|which|price|rate)\b/i;
const PRICE_RE =
  /\b(discount|kam|less|last price|best price|final|negotiat|thoda kam|rate kam)\b|₹\s?\d+|\b\d{2,4}\s?(rs|rupees|per|sq)/i;

export interface PairPatternInput {
  customerText: string;
  oldReply: string;
  oldBy: string;
  /** Earlier outbound (AI / staff) texts, oldest first. */
  previousOutbound: string[];
  hadPhoto?: boolean;
  /** Names the D2 lookup marked as not stocked this turn. */
  notStocked?: string[];
  /** v3 or today's reply handed over. */
  handover?: boolean;
}

export function pairPatterns(i: PairPatternInput): PairPattern[] {
  const out = new Set<PairPattern>();
  const reply = i.oldReply || '';
  const asked = QUESTION_RE.test(i.customerText);
  const endsWithQ = /\?\s*$/.test(reply.trim());
  if (endsWithQ) out.add(asked ? 'skipped_question' : 'form_question');
  const sent = new Set(i.previousOutbound.flatMap(sentences));
  if (sentences(reply).some((s) => sent.has(s))) out.add('repeat_reply');
  const lc = roughLanguage(i.customerText);
  const lr = roughLanguage(reply);
  if (lc && lr && lc !== lr) out.add('language_flip');
  if (PRICE_RE.test(i.customerText)) out.add('price_negotiation');
  if (i.notStocked?.length) out.add('not_stocked');
  if (i.hadPhoto) out.add('photo');
  if (i.oldBy === 'staff') out.add('staff_takeover');
  if (i.handover) out.add('handoff');
  if (!out.size) out.add('other');
  return [...out];
}

export interface TallyRow {
  pattern: string;
  pairs: number;
  votes: number;
  v3: number;
  old: number;
  bothFine: number;
  bothBad: number;
  /** v3 wins − old wins, over decided votes (−100…100); null without votes. */
  v3Edge: number | null;
}

/** Pure: per pattern (and "all") counts of winners. A pair with 2 patterns counts in both. */
export function tallyVotes(
  pairs: Array<{ id: string; patterns: string[] }>,
  votes: Array<{ pairId: string; winner: string }>,
): TallyRow[] {
  const byPair = new Map<string, string[]>();
  for (const v of votes) {
    const list = byPair.get(v.pairId) ?? [];
    list.push(v.winner);
    byPair.set(v.pairId, list);
  }
  const rows = new Map<string, TallyRow>();
  const row = (pattern: string) => {
    let r = rows.get(pattern);
    if (!r) {
      r = {
        pattern,
        pairs: 0,
        votes: 0,
        v3: 0,
        old: 0,
        bothFine: 0,
        bothBad: 0,
        v3Edge: null,
      };
      rows.set(pattern, r);
    }
    return r;
  };
  for (const p of pairs) {
    for (const pattern of [
      'all',
      ...(p.patterns.length ? p.patterns : ['other']),
    ]) {
      const r = row(pattern);
      r.pairs++;
      for (const w of byPair.get(p.id) ?? []) {
        r.votes++;
        if (w === 'v3') r.v3++;
        else if (w === 'old') r.old++;
        else if (w === 'both_fine') r.bothFine++;
        else if (w === 'both_bad') r.bothBad++;
      }
    }
  }
  for (const r of rows.values()) {
    const decided = r.v3 + r.old;
    r.v3Edge = decided ? Math.round(((r.v3 - r.old) / decided) * 100) : null;
  }
  return [...rows.values()].sort((a, b) =>
    a.pattern === 'all' ? -1 : b.pattern === 'all' ? 1 : b.pairs - a.pairs,
  );
}
