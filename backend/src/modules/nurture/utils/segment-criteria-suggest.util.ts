import { evidenceQuoteFound } from './classification-evidence.util.js';

export interface CriteriaChatSample {
  leadId: string;
  leadName: string | null;
  segmentSlug: string;
  segmentLabel: string;
  /** Oldest first, customer lines only, each ≤ 300 chars. */
  customerLines: string[];
  /** "key=value" lines. */
  facts: string[];
}

export interface CriteriaDraft {
  keySignals: string[];
  exampleQuotes: string[];
  distinguishesFrom: string;
}

export const CRITERIA_SUGGEST_SYSTEM_PROMPT =
  'You write classification criteria for one customer type of a business. From real chats of customers staff confirmed as this type (POSITIVE) and some confirmed as other types (NEGATIVE), return: keySignals (3–8 short concrete signals: role words, order size, terminology), exampleQuotes (3–6 customer phrases copied EXACTLY from the POSITIVE chats — never invent or paraphrase), distinguishesFrom (one line on how this type differs from the types it is most confused with). English only.';

export const CRITERIA_SUGGEST_SCHEMA = {
  type: 'object',
  properties: {
    keySignals: { type: 'array', items: { type: 'string' } },
    exampleQuotes: { type: 'array', items: { type: 'string' } },
    distinguishesFrom: { type: 'string' },
  },
  required: ['keySignals', 'exampleQuotes', 'distinguishesFrom'],
} as const;

function renderSample(s: CriteriaChatSample, i: number): string {
  const lines = [`Lead ${i + 1}${s.leadName ? ` (${s.leadName})` : ''} — confirmed type: ${s.segmentLabel} (${s.segmentSlug})`];
  if (s.facts.length) lines.push(`Facts: ${s.facts.join('; ')}`);
  for (const c of s.customerLines) lines.push(`CUSTOMER: ${c}`);
  return lines.join('\n');
}

/** Static type header first, then the positives, then the negatives. */
export function buildCriteriaSuggestPrompt(p: {
  segment: { slug: string; label: string; description: string | null };
  current: { keySignals?: string[]; exampleQuotes?: string[]; distinguishesFrom?: string } | null;
  positives: CriteriaChatSample[];
  negatives: CriteriaChatSample[];
}): string {
  const parts: string[] = [];
  parts.push(`[CUSTOMER TYPE]\n${p.segment.label} (${p.segment.slug})${p.segment.description ? `\n${p.segment.description.slice(0, 600)}` : ''}`);
  if (p.current && (p.current.keySignals?.length || p.current.exampleQuotes?.length || p.current.distinguishesFrom)) {
    const cur: string[] = [];
    if (p.current.keySignals?.length) cur.push(`Key signals: ${p.current.keySignals.join('; ')}`);
    if (p.current.exampleQuotes?.length) cur.push(`Example quotes: ${p.current.exampleQuotes.map((q) => `"${q}"`).join('; ')}`);
    if (p.current.distinguishesFrom) cur.push(`Distinguishes from: ${p.current.distinguishesFrom}`);
    parts.push(`[CURRENT CRITERIA — improve, do not just repeat]\n${cur.join('\n')}`);
  }
  parts.push(`[POSITIVE — staff confirmed as this type]\n${p.positives.map(renderSample).join('\n\n')}`);
  if (p.negatives.length) {
    parts.push(`[NEGATIVE — staff confirmed as OTHER types]\n${p.negatives.map(renderSample).join('\n\n')}`);
  }
  parts.push('Write the criteria and return JSON.');
  return parts.join('\n\n');
}

/**
 * Keeps only quotes that appear verbatim (punctuation / emoji tolerant) in the positive chats, and
 * tidies the lists. The model is told not to invent, but this is the guard.
 */
export function cleanCriteriaDraft(raw: unknown, positives: CriteriaChatSample[]): CriteriaDraft {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const haystack = positives.flatMap((s) => s.customerLines).join('\n');
  const dedupe = (list: unknown, max: number, chars: number) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of Array.isArray(list) ? list : []) {
      const text = String(v ?? '').trim().replace(/^["'“”]+|["'“”]+$/g, '').slice(0, chars);
      if (!text) continue;
      const k = text.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(text);
      if (out.length >= max) break;
    }
    return out;
  };
  const exampleQuotes = dedupe(r.exampleQuotes, 8, 200).filter((q) => evidenceQuoteFound(q, haystack));
  return {
    keySignals: dedupe(r.keySignals, 12, 120),
    exampleQuotes,
    distinguishesFrom: String(r.distinguishesFrom ?? '').trim().slice(0, 400),
  };
}

/**
 * Picks the NEGATIVE sample leads: prefer the segments this type is confused with (from staff
 * corrections), then fill from the rest; at most `max`, spread across segments.
 */
export function pickNegativeSamples<T extends { segmentSlug: string }>(
  candidates: T[],
  confusedWith: string[],
  max = 6,
): T[] {
  const bySeg = new Map<string, T[]>();
  for (const c of candidates) {
    if (!bySeg.has(c.segmentSlug)) bySeg.set(c.segmentSlug, []);
    bySeg.get(c.segmentSlug)!.push(c);
  }
  const order = [
    ...confusedWith.filter((s) => bySeg.has(s)),
    ...[...bySeg.keys()].filter((s) => !confusedWith.includes(s)),
  ];
  const out: T[] = [];
  // round-robin over segments so one type does not fill every slot
  let added = true;
  while (out.length < max && added) {
    added = false;
    for (const seg of order) {
      const list = bySeg.get(seg)!;
      if (!list.length) continue;
      out.push(list.shift()!);
      added = true;
      if (out.length >= max) break;
    }
  }
  return out;
}
