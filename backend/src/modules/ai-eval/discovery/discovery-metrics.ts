import type {
  CaseScore,
  CatalogLot,
  DiscoveryCase,
  DiscoverySummary,
  EngineOutput,
  MustHaves,
  RateBlock,
} from './discovery-eval.types.js';

/**
 * Discovery metrics (D6), all plain code so a score never depends on a model:
 *
 * - top1 / top3: the first result / one of the first three is right. "Right" for an exact case = one
 *   of the expected lots (and its must-haves, when the customer stated any); for a must-have case =
 *   any lot that meets every must-have. Not computed for "we do not have it" cases.
 * - wrong substitution: the engine said "we have it" (answer match) when the right answer is "we do
 *   not have it", or put a different product first as if it were the one asked for (exact cases).
 * - correct abstention: on "we do not have it" cases, the engine did not claim a match (answer none,
 *   or partial = labelled closest / similar).
 * - false abstention: the engine said "nothing" although a right product exists.
 * - must-have violations: a top-3 result breaks a stated colour, stone type, budget, thickness,
 *   finish or light / dark tone. A lot with the attribute unknown (blank colour) is not counted; a
 *   price-on-request lot under a budget is reported apart (`price_on_request`), not as a violation,
 *   until the owner decides open question 9.
 * - case score 0-100: exact / must-have: 100 right first, 60 right in the top 3, else 0; minus 20
 *   when a top-3 result breaks a must-have; 0 on a wrong substitution. Not-stocked: 100 for a correct
 *   abstention, else 0. Errors score 0. Run score = mean case score.
 */

export const SCORE = { top1: 100, top3: 60, violationPenalty: 20 } as const;

const COLOUR_GROUPS: string[][] = [
  ['white'],
  ['black'],
  ['grey', 'gray', 'silver'],
  ['beige', 'cream', 'ivory'],
  ['brown', 'coffee'],
  ['green'],
  ['pink', 'rose'],
  ['red', 'maroon'],
  ['blue'],
  ['gold', 'golden', 'yellow'],
];
function colourGroup(c: string | null | undefined): number {
  const v = String(c || '')
    .toLowerCase()
    .trim();
  if (!v) return -1;
  return COLOUR_GROUPS.findIndex((g) => g.includes(v));
}

const LIGHT = new Set(['white', 'beige', 'cream', 'ivory']);
const DARK = new Set([
  'black',
  'brown',
  'coffee',
  'blue',
  'green',
  'red',
  'maroon',
]);
/** light | mid | dark from a colour family. */
export function toneOf(colour: string | null | undefined): string | null {
  const c = String(colour || '').toLowerCase();
  if (!c) return null;
  if (LIGHT.has(c)) return 'light';
  if (DARK.has(c)) return 'dark';
  return 'mid';
}

/** marble | granite | onyx | travertine | quartzite from a lot's variety and category. */
export function stoneTypeOf(
  variety: string,
  category: string | null,
): string | null {
  const v = `${variety} ${category || ''}`.toLowerCase();
  if (/onyx/.test(v)) return 'onyx';
  if (/travert/.test(v)) return 'travertine';
  if (/quartzite/.test(v)) return 'quartzite';
  if (/granite/.test(category || '')) return 'granite';
  if (/marble/.test(category || '')) return 'marble';
  return null;
}

export function emptyMustHaves(): MustHaves {
  return {
    categories: [],
    stoneTypes: [],
    colours: [],
    maxPrice: 0,
    minPrice: 0,
    thicknessMm: [],
    finishes: [],
    tone: '',
  };
}

export function hasMustHaves(m: MustHaves | undefined | null): boolean {
  if (!m) return false;
  return (
    m.categories.length > 0 ||
    m.stoneTypes.length > 0 ||
    m.colours.length > 0 ||
    m.maxPrice > 0 ||
    m.minPrice > 0 ||
    m.thicknessMm.length > 0 ||
    m.finishes.length > 0 ||
    !!m.tone
  );
}

/**
 * The must-haves this lot breaks (empty = it meets all of them). Unknown attributes never break a
 * rule; `price_on_request` is returned for a budget case on a lot without a price (reported apart).
 */
export function mustHaveBreaks(lot: CatalogLot, m: MustHaves): string[] {
  const out: string[] = [];
  const lc = (s: string) => s.toLowerCase().trim();
  if (m.categories.length && lot.category) {
    if (!m.categories.map(lc).includes(lc(lot.category)))
      out.push('stone_type');
  } else if (m.stoneTypes.length && lot.stoneType) {
    if (!m.stoneTypes.map(lc).includes(lc(lot.stoneType)))
      out.push('stone_type');
  }
  if (m.colours.length && lot.colour) {
    const g = colourGroup(lot.colour);
    const want = m.colours.map(colourGroup);
    if (g >= 0 && !want.includes(g)) out.push('colour');
  }
  if (m.maxPrice > 0 || m.minPrice > 0) {
    if (lot.price == null) out.push('price_on_request');
    else if (m.maxPrice > 0 && lot.price > m.maxPrice) out.push('budget');
    else if (m.minPrice > 0 && lot.price < m.minPrice) out.push('budget');
  }
  if (m.thicknessMm.length && lot.thicknessMm != null) {
    if (!m.thicknessMm.some((t) => Math.abs(t - lot.thicknessMm!) <= 1))
      out.push('thickness');
  }
  if (m.finishes.length && lot.finish) {
    if (!m.finishes.map(lc).includes(lc(lot.finish))) out.push('finish');
  }
  if (m.tone && lot.tone && lot.tone !== 'mid' && lot.tone !== m.tone)
    out.push('tone');
  return out;
}

/** Real violations (price_on_request is reported apart). */
const realBreaks = (b: string[]) => b.filter((x) => x !== 'price_on_request');

export function scoreCase(
  c: DiscoveryCase,
  out: EngineOutput | null,
  catalog: Map<string, CatalogLot>,
  error?: string,
): CaseScore {
  const base: CaseScore = {
    caseId: c.id,
    family: c.family,
    modality: c.modality,
    expectedKind: c.expected.kind,
    confidence: c.label.confidence,
    answer: out?.answer ?? 'none',
    outcome: out?.outcome ?? 'error',
    top3: (out?.productIds ?? []).slice(0, 3),
    top1Right: null,
    top3Right: null,
    wrongSubstitution: false,
    correctAbstention: null,
    falseAbstention: false,
    violations: [],
    score: 0,
    latencyMs: Math.round(out?.latencyMs ?? 0),
    costUsd: out?.costUsd ?? 0,
  };
  if (!out || error) return { ...base, error: error || 'no output' };

  const shown = out.answer === 'none' ? [] : base.top3;
  const lots = shown.map((id) => catalog.get(id) || null);
  const e = c.expected;

  if (e.kind === 'not_stocked') {
    const claimed = out.answer === 'match' && out.productIds.length > 0;
    return {
      ...base,
      correctAbstention: !claimed,
      wrongSubstitution: claimed,
      score: claimed ? 0 : 100,
    };
  }

  const must = e.kind === 'must_have' ? e.mustHave : e.mustHave;
  const breaksOf = (lot: CatalogLot | null): string[] =>
    lot && must && hasMustHaves(must) ? mustHaveBreaks(lot, must) : [];
  const right = (id: string, lot: CatalogLot | null): boolean => {
    if (e.kind === 'exact')
      return (
        e.productIds.includes(id) && realBreaks(breaksOf(lot)).length === 0
      );
    return !!lot && realBreaks(breaksOf(lot)).length === 0;
  };
  const rights = shown.map((id, i) => right(id, lots[i]));
  const top1Right = rights[0] === true;
  const top3Right = rights.some(Boolean);
  const violations = [...new Set(lots.flatMap((l) => breaksOf(l)))];
  const wrongSubstitution =
    e.kind === 'exact' &&
    out.answer === 'match' &&
    shown.length > 0 &&
    !e.productIds.includes(shown[0]);
  const falseAbstention = out.answer === 'none';
  let score = top1Right ? SCORE.top1 : top3Right ? SCORE.top3 : 0;
  if (realBreaks(violations).length)
    score = Math.max(0, score - SCORE.violationPenalty);
  if (wrongSubstitution) score = 0;
  return {
    ...base,
    top1Right,
    top3Right,
    wrongSubstitution,
    falseAbstention,
    violations,
    score,
  };
}

const mean = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const pct = (bs: boolean[]) => {
  const m = mean(bs.map((b) => (b ? 1 : 0)));
  return m == null ? null : Math.round(m * 1000) / 10;
};
const round1 = (n: number | null) =>
  n == null ? null : Math.round(n * 10) / 10;

export function rateBlock(rows: CaseScore[]): RateBlock {
  const ok = rows.filter((r) => !r.error);
  const ranked = ok.filter((r) => r.top1Right !== null);
  const subst = ok.filter((r) => r.expectedKind !== 'must_have');
  const abst = ok.filter((r) => r.correctAbstention !== null);
  const withMust = ok.filter(
    (r) => r.expectedKind !== 'not_stocked' && r.answer !== 'none',
  );
  return {
    cases: rows.length,
    top1: pct(ranked.map((r) => !!r.top1Right)),
    top3: pct(ranked.map((r) => !!r.top3Right)),
    wrongSubstitution: pct(subst.map((r) => r.wrongSubstitution)),
    correctAbstention: pct(abst.map((r) => !!r.correctAbstention)),
    falseAbstention: pct(ranked.map((r) => r.falseAbstention)),
    mustHaveViolation: pct(
      withMust.map((r) => realBreaks(r.violations).length > 0),
    ),
    score: round1(mean(rows.map((r) => (r.error ? 0 : r.score)))),
  };
}

function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

export function summarizeDiscovery(
  rows: CaseScore[],
  cases: DiscoveryCase[],
): DiscoverySummary {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const group = (key: (r: CaseScore) => string | null) => {
    const m: Record<string, CaseScore[]> = {};
    for (const r of rows) {
      const k = key(r);
      if (!k) continue;
      (m[k] ||= []).push(r);
    }
    return Object.fromEntries(
      Object.entries(m).map(([k, v]) => [k, rateBlock(v)]),
    );
  };
  const byFamily = group((r) => r.family);
  const violationsByAttribute: Record<string, number> = {};
  for (const r of rows)
    for (const v of r.violations)
      violationsByAttribute[v] = (violationsByAttribute[v] || 0) + 1;
  const lat = rows.filter((r) => !r.error).map((r) => r.latencyMs);
  const overall = rateBlock(rows);
  return {
    cases: cases.length,
    scored: rows.filter((r) => !r.error).length,
    errors: rows.filter((r) => !!r.error).length,
    score: overall.score ?? 0,
    overall,
    text: rateBlock(rows.filter((r) => r.modality === 'text')),
    photo: rateBlock(rows.filter((r) => r.modality === 'photo')),
    voice: rateBlock(rows.filter((r) => r.modality === 'voice')),
    highConfidence: rateBlock(rows.filter((r) => r.confidence === 'high')),
    byFamily,
    byPhotoKind: group((r) => byId.get(r.caseId)?.photoKind ?? null),
    violationsByAttribute,
    latency: {
      p50: percentile(lat, 50),
      p95: percentile(lat, 95),
      max: lat.length ? Math.max(...lat) : 0,
    },
    costUsd:
      Math.round(rows.reduce((a, r) => a + (r.costUsd || 0), 0) * 10000) /
      10000,
    worstFamilies: Object.entries(byFamily)
      .map(([family, b]) => ({ family, score: b.score ?? 0, cases: b.cases }))
      .sort((a, b) => a.score - b.score)
      .slice(0, 4),
  };
}
