/**
 * "Customers like you" (pure part; design: top-seller deep dive §2.4). Counts are distinct won buyers
 * (leads), never episodes. Below the minimum sample the answer is "not enough" and there is no wording,
 * so the AI has nothing to claim. A dropped match field is reported, never hidden.
 */
import {
  LIKE_YOU_FIELDS,
  type CustomersLikeYou,
  type LikeYouField,
  type LikeYouQuery,
} from './contracts.js';
import { normalizeValue } from './episode-boundaries.util.js';

/** Order in which match fields are dropped to reach the sample (city is the last kept). */
export const RELAX_ORDER: LikeYouField[] = [
  'budgetBand',
  'customerType',
  'use',
];

export function normalizedQuery(
  q: LikeYouQuery,
): Partial<Record<LikeYouField, string>> {
  const out: Partial<Record<LikeYouField, string>> = {};
  for (const f of LIKE_YOU_FIELDS) {
    const v = normalizeValue(q[f]);
    if (v && v !== '-') out[f] = v;
  }
  return out;
}

/** Field sets to try, widest match first (all given fields), then dropping per RELAX_ORDER. */
export function relaxSteps(
  given: Partial<Record<LikeYouField, string>>,
): LikeYouField[][] {
  let cur = LIKE_YOU_FIELDS.filter((f) => given[f]);
  if (!cur.length) return [];
  const steps: LikeYouField[][] = [cur];
  for (const f of RELAX_ORDER) {
    if (cur.length <= 1) break;
    if (!cur.includes(f)) continue;
    cur = cur.filter((x) => x !== f);
    steps.push(cur);
  }
  return steps;
}

export type WonBuyerRow = {
  leadId: string;
  /** Product names this buyer chose and where that came from. */
  chose: string[];
  choseFrom: 'proforma' | 'chat' | null;
};

/** Aggregate one buyer per lead (a lead with several won episodes counts once; proforma beats chat). */
export function aggregateBuyers(rows: WonBuyerRow[]): {
  sample: number;
  knownChoices: number;
  choices: CustomersLikeYou['choices'];
} {
  const byLead = new Map<string, WonBuyerRow>();
  for (const r of rows) {
    const prev = byLead.get(r.leadId);
    if (
      !prev ||
      (prev.choseFrom !== 'proforma' && r.choseFrom === 'proforma') ||
      (!prev.chose.length && r.chose.length)
    )
      byLead.set(r.leadId, r);
  }
  const counts = new Map<
    string,
    { label: string; count: number; from: 'proforma' | 'chat' }
  >();
  let known = 0;
  for (const r of byLead.values()) {
    const names = [...new Set(r.chose.map((c) => c.trim()).filter(Boolean))];
    if (!names.length || !r.choseFrom) continue;
    known++;
    for (const n of names) {
      const key = normalizeValue(n);
      const c = counts.get(key);
      if (c) {
        c.count++;
        if (r.choseFrom === 'proforma') c.from = 'proforma';
      } else counts.set(key, { label: n, count: 1, from: r.choseFrom });
    }
  }
  const choices = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 5);
  return { sample: byLead.size, knownChoices: known, choices };
}

const FIELD_WORDS: Record<LikeYouField, (v: string) => string> = {
  city: (v) => `from ${titleCase(v)}`,
  use: (v) => `for ${v}`,
  budgetBand: (v) => `with a ${v} budget`,
  customerType: (v) => `who are ${v}s`,
};

function titleCase(s: string): string {
  return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/**
 * One true sentence. Example: "We closed 12 deals with buyers from Jaipur for flooring; 7 of the 9
 * whose choice we know chose Makrana White." Null below the minimum sample.
 */
export function likeYouWording(
  r: Pick<
    CustomersLikeYou,
    | 'sample'
    | 'minSample'
    | 'matchedOn'
    | 'matchedValues'
    | 'choices'
    | 'knownChoices'
  >,
): string | null {
  if (r.sample < r.minSample || !r.matchedOn.length) return null;
  const who = r.matchedOn
    .map((f) => FIELD_WORDS[f](r.matchedValues[f] ?? ''))
    .join(' ');
  const base = `We closed ${r.sample} deals with buyers ${who}`;
  const top = r.choices[0];
  if (!top || r.knownChoices < 2 || top.count < 2) return `${base}.`;
  const second =
    r.choices[1] && r.choices[1].count >= 2
      ? ` and ${r.choices[1].count} chose ${r.choices[1].label}`
      : '';
  return `${base}; ${top.count} of the ${r.knownChoices} whose choice we know chose ${top.label}${second}.`;
}

export function emptyLikeYou(
  minSample: number,
  dropped: LikeYouField[] = [],
): CustomersLikeYou {
  return {
    enough: false,
    minSample,
    sample: 0,
    matchedOn: [],
    matchedValues: {},
    dropped,
    choices: [],
    knownChoices: 0,
    wording: null,
  };
}
