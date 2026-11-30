/**
 * Discovery engine v2 (D3): checking one lot against the requirement, the rules verdict, honest
 * ranking, the answer type and the relaxation question. Pure, no I/O.
 */
import {
  findInPhrase,
  looseWord,
  nameKeys,
} from '../catalog-knowledge/catalog-knowledge-match.util.js';
import type {
  AnswerType,
  Candidate,
  Constraint,
  LotRow,
  LotVerdict,
  Relaxation,
  Requirement,
} from './discovery-v2.types.js';

export type Check = 'met' | 'unmet' | 'unknown';

const asText = (x: unknown) =>
  typeof x === 'string' || typeof x === 'number' ? String(x).toLowerCase() : '';
const valuesOf = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(asText) : [asText(v)]).filter(Boolean);

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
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

/** Two typed words are the same name with a typo: one edit for 4-6 letters, two from 7 (folded spellings). */
function closeWord(a: string, b: string): boolean {
  const x = looseWord(a);
  const y = looseWord(b);
  if (x === y) return true;
  const n = Math.min(x.length, y.length);
  if (n < 4 || x[0] !== y[0]) return false;
  return editDistance(x, y) <= (n >= 7 ? 2 : 1);
}

/**
 * Does the lot's name contain what the customer named? Exact, folded spelling, sound-alike (D2's
 * matcher), or every word of the term within a typo of a word of the name.
 */
export function nameHasTerm(lotName: string, term: string): boolean {
  const k = nameKeys(term);
  if (!k.key) return false;
  if (findInPhrase(lotName, [{ ...k, ref: 1 }]).length > 0) return true;
  const want = k.key.split(' ').filter((w) => w.length >= 3);
  const have = nameKeys(lotName).key.split(' ');
  return (
    want.length > 0 && want.every((w) => have.some((h) => closeWord(w, h)))
  );
}

export function checkLot(lot: LotRow, c: Constraint): Check {
  switch (c.kind) {
    case 'facet': {
      const have = valuesOf(lot.facets?.[c.key]);
      if (!have.length) return 'unknown';
      const hit = c.values.some((v) => have.includes(v.toLowerCase()));
      return c.negate ? (hit ? 'unmet' : 'met') : hit ? 'met' : 'unmet';
    }
    case 'measure': {
      const v = lot.measures?.[c.key];
      if (typeof v !== 'number' || !Number.isFinite(v)) return 'unknown';
      if (c.min !== undefined && v < c.min) return 'unmet';
      if (c.max !== undefined && v > c.max) return 'unmet';
      return 'met';
    }
    case 'price': {
      if (c.min === undefined && c.max === undefined) return 'met';
      if (lot.priceAmount === null) return 'unknown';
      if (c.min !== undefined && lot.priceAmount < c.min) return 'unmet';
      if (c.max !== undefined && lot.priceAmount > c.max) return 'unmet';
      return 'met';
    }
    case 'category':
      return lot.categoryId && c.categoryIds.includes(lot.categoryId)
        ? 'met'
        : 'unmet';
    case 'name':
      return c.productIds.includes(lot.productId) ||
        c.varietyKeys.includes(lot.varietyKey)
        ? 'met'
        : 'unmet';
    case 'term':
      return nameHasTerm(lot.name, c.term) ? 'met' : 'unknown';
    case 'exclude':
      return c.varietyKeys.includes(lot.varietyKey) ? 'unmet' : 'met';
  }
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** The stated difference for one unmet or unknown must-have, in plain English. */
export function differenceText(
  lot: LotRow,
  c: Constraint,
  check: Check,
): string {
  if (check === 'unknown') {
    if (c.kind === 'price')
      return lot.priceOnRequest
        ? 'price on request (not confirmed within the budget)'
        : 'price not recorded';
    if (c.kind === 'term') return `not confirmed to be ${c.term}`;
    if (c.kind === 'facet' || c.kind === 'measure')
      return `${c.label.toLowerCase()} not recorded`;
    return 'not confirmed';
  }
  switch (c.kind) {
    case 'facet': {
      const have = valuesOf(lot.facets?.[c.key]).join(', ');
      return c.negate
        ? `${c.label.toLowerCase()} is ${have}`
        : `${c.label.toLowerCase()} is ${have}, asked ${c.values.join(' or ')}`;
    }
    case 'measure': {
      const v = lot.measures?.[c.key];
      const want =
        c.min !== undefined && c.max !== undefined && c.max - c.min <= 1
          ? fmt((c.min + c.max) / 2)
          : `${c.min ?? ''}–${c.max ?? ''}`;
      return `${c.label.toLowerCase()} is ${fmt(Number(v))}${c.unit ? ` ${c.unit}` : ''}, asked ${want}${c.unit ? ` ${c.unit}` : ''}`;
    }
    case 'price':
      return `price is ${fmt(Number(lot.priceAmount))}${c.max !== undefined ? `, budget up to ${fmt(c.max)}` : ''}${c.min !== undefined ? `, asked from ${fmt(c.min)}` : ''}`;
    case 'category':
      return `category is ${lot.categoryName || 'another one'}, asked ${c.names.join(' or ')}`;
    case 'name':
      return `not ${c.label}`;
    case 'term':
      return `not ${c.term}`;
    case 'exclude':
      return 'the customer turned this one down';
  }
}

/** Checks of every constraint, with the must-haves not met or not recorded. */
export function evaluateLot(lot: LotRow, req: Requirement) {
  const musts = req.constraints.filter((c) => c.level === 'must');
  const nices = req.constraints.filter((c) => c.level === 'nice');
  const mustChecks = musts.map((c) => ({ c, check: checkLot(lot, c) }));
  const niceChecks = nices.map((c) => ({ c, check: checkLot(lot, c) }));
  return {
    unmet: mustChecks.filter((x) => x.check === 'unmet'),
    unknown: mustChecks.filter((x) => x.check === 'unknown'),
    niceMet: niceChecks.filter((x) => x.check === 'met').length,
    niceTotal: nices.length,
    niceMisses: niceChecks.filter((x) => x.check === 'unmet'),
  };
}

/**
 * Rules verdict (no model): every must-have met = fits; exactly one not met or not recorded =
 * fits except that one; more = does not fit. A name the catalog does not know never "fits" by
 * rules unless the lot's name contains it.
 */
export function rulesVerdict(lot: Candidate, req: Requirement): LotVerdict {
  const e = evaluateLot(lot, req);
  const misses = [...e.unmet, ...e.unknown];
  const termUnknown = e.unknown.find((x) => x.c.kind === 'term');
  if (termUnknown)
    return {
      productId: lot.productId,
      verdict: 'no_fit',
      unmetConstraintId: termUnknown.c.id,
      difference: differenceText(lot, termUnknown.c, 'unknown'),
      confidence: 0.6,
    };
  if (!misses.length) {
    const nice = e.niceTotal ? e.niceMet / e.niceTotal : 1;
    return {
      productId: lot.productId,
      verdict: 'fits',
      confidence: Math.min(0.95, 0.75 + 0.2 * nice),
      unmetConstraintId: null,
      difference: null,
    };
  }
  if (misses.length === 1) {
    const m = misses[0];
    return {
      productId: lot.productId,
      verdict: 'fits_except',
      unmetConstraintId: m.c.id,
      difference: differenceText(lot, m.c, m.check),
      confidence: m.check === 'unknown' ? 0.7 : 0.8,
    };
  }
  return {
    productId: lot.productId,
    verdict: 'no_fit',
    unmetConstraintId: misses[0].c.id,
    difference: differenceText(lot, misses[0].c, misses[0].check),
    confidence: 0.8,
  };
}

/**
 * A model verdict is checked against the facts: a lot with a must-have that the card shows as not
 * met can never be "fits" (the model may not overrule a recorded fact). An unrecorded must-have is
 * "fits except" that attribute unless the model is confident it fits.
 */
/** A model's "fits" at or above this confidence may settle an unrecorded must-have. */
export const MODEL_UNKNOWN_TRUST = 0.8;

export function guardVerdict(
  lot: Candidate,
  req: Requirement,
  v: LotVerdict,
): LotVerdict {
  const e = evaluateLot(lot, req);
  // An unrecorded attribute: a confident model "fits" may stand (it read it from the other facts,
  // e.g. light from a white colour); anything less is "fits except" that attribute.
  const unknown = e.unknown.filter(
    (x) =>
      x.c.kind !== 'term' &&
      !(v.verdict === 'fits' && v.confidence >= MODEL_UNKNOWN_TRUST),
  );
  const hard = [...e.unmet, ...unknown];
  if (v.verdict === 'no_fit') return v;
  if (hard.length > 1)
    return {
      ...v,
      verdict: 'no_fit',
      unmetConstraintId: hard[0].c.id,
      difference: differenceText(lot, hard[0].c, hard[0].check),
    };
  if (hard.length === 1) {
    const m = hard[0];
    return {
      ...v,
      verdict: 'fits_except',
      unmetConstraintId: m.c.id,
      difference:
        v.verdict === 'fits_except' &&
        v.unmetConstraintId === m.c.id &&
        v.difference
          ? v.difference
          : differenceText(lot, m.c, m.check),
    };
  }
  if (v.verdict === 'fits_except' && !v.difference) {
    const c = req.constraints.find((x) => x.id === v.unmetConstraintId);
    const miss = e.niceMisses[0];
    return {
      ...v,
      difference: c
        ? differenceText(lot, c, checkLot(lot, c))
        : miss
          ? differenceText(lot, miss.c, 'unmet')
          : 'differs from the request',
    };
  }
  return v;
}

/** Candidate score from the signals. Promotion is deliberately not part of it. */
export function candidateScore(
  s: Candidate['signals'],
  unknownCount: number,
): number {
  return (
    3 * s.name +
    1.5 * (s.meaning ?? 0) +
    2 * (s.image ?? 0) +
    1 * (s.nice ?? 0) -
    0.4 * unknownCount
  );
}

const TIER: Record<LotVerdict['verdict'], number> = {
  fits: 0,
  fits_except: 1,
  no_fit: 2,
};

/**
 * Honest order: verdict first, then fewer unrecorded must-haves, then confidence (in steps of
 * 0.1), and only then a pinned / preferred / promoted lot before an equal one, then the score.
 * So a promoted lot never outranks a better match on the must-haves.
 */
export function honestOrder(
  cands: Candidate[],
  verdicts: Map<string, LotVerdict>,
): Candidate[] {
  return [...cands].sort((a, b) => {
    const va = verdicts.get(a.productId);
    const vb = verdicts.get(b.productId);
    const ta = va ? TIER[va.verdict] : 3;
    const tb = vb ? TIER[vb.verdict] : 3;
    if (ta !== tb) return ta - tb;
    if (a.unknownKeys.length !== b.unknownKeys.length)
      return a.unknownKeys.length - b.unknownKeys.length;
    const ca = Math.round((va?.confidence ?? 0) * 10);
    const cb = Math.round((vb?.confidence ?? 0) * 10);
    if (ca !== cb) return cb - ca;
    if (a.signals.promoted !== b.signals.promoted)
      return a.signals.promoted ? -1 : 1;
    return b.score - a.score || a.name.localeCompare(b.name);
  });
}

/** At most `max` lots, one per variety first (unless the customer named one), best first. */
export function pickLots(
  ordered: Candidate[],
  max: number,
  named: boolean,
): Candidate[] {
  if (named) return ordered.slice(0, max);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const c of ordered) {
    if (out.length >= max) break;
    if (seen.has(c.varietyKey)) continue;
    seen.add(c.varietyKey);
    out.push(c);
  }
  for (const c of ordered) {
    if (out.length >= max) break;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

export function decideAnswer(
  ordered: Candidate[],
  verdicts: Map<string, LotVerdict>,
  minConfidence: number,
): { answerType: Exclude<AnswerType, 'not_stocked'>; chosen: Candidate[] } {
  const ok = (c: Candidate, kind: LotVerdict['verdict']) => {
    const v = verdicts.get(c.productId);
    return !!v && v.verdict === kind && v.confidence >= minConfidence;
  };
  const exact = ordered.filter((c) => ok(c, 'fits'));
  if (exact.length) return { answerType: 'exact_match', chosen: exact };
  const close = ordered.filter((c) => ok(c, 'fits_except'));
  if (close.length)
    return { answerType: 'fits_with_difference', chosen: close };
  return { answerType: 'nothing_fits', chosen: [] };
}

const plainMust = (c: Constraint): string => {
  switch (c.kind) {
    case 'facet':
      return `${c.negate ? 'not ' : ''}${c.values.join(' or ')}`;
    case 'measure':
      return `${c.min !== undefined && c.max !== undefined && c.max - c.min <= 1 ? fmt((c.min + c.max) / 2) : `${c.min ?? ''}–${c.max ?? ''}`}${c.unit ? ` ${c.unit}` : ''}`;
    case 'price':
      return `${c.max !== undefined ? `under ${fmt(c.max)}` : ''}${c.min !== undefined ? ` from ${fmt(c.min)}` : ''}`.trim();
    case 'category':
      return c.names.join(' or ');
    case 'name':
      return c.label;
    case 'term':
      return c.term;
    case 'exclude':
      return '';
  }
};

/** Words for "what if we relax this one", e.g. "other colours under 150" or "beige up to 200". */
export function relaxationLabel(
  req: Requirement,
  drop: Constraint,
  newMax?: number,
): string {
  const rest = req.constraints
    .filter(
      (c) => c.level === 'must' && c.id !== drop.id && c.kind !== 'exclude',
    )
    .map(plainMust)
    .filter(Boolean);
  if (drop.kind === 'price' && newMax !== undefined) {
    const others = req.constraints
      .filter(
        (c) => c.level === 'must' && c.kind !== 'price' && c.kind !== 'exclude',
      )
      .map(plainMust)
      .filter(Boolean);
    return `${others.join(', ') || 'the same'} up to ${fmt(newMax)}`;
  }
  const what =
    drop.kind === 'facet' || drop.kind === 'measure'
      ? `other ${drop.label.toLowerCase()}s`
      : drop.kind === 'category'
        ? 'other categories'
        : 'other options';
  return [what, ...rest].join(', ');
}

/** The question for the customer when nothing fits: the two cheapest relaxations. */
export function relaxationQuestion(
  req: Requirement,
  relaxations: Relaxation[],
): string | null {
  const musts = req.constraints
    .filter((c) => c.level === 'must' && c.kind !== 'exclude')
    .map(plainMust)
    .filter(Boolean);
  const head = `Nothing ${musts.length ? `in ${musts.join(', ')} ` : ''}right now.`;
  if (!relaxations.length)
    return `${head} Ask one short question about what matters most.`;
  if (relaxations.length === 1)
    return `${head} Shall I show ${relaxations[0].label}?`;
  return `${head} Shall I show ${relaxations[0].label}, or ${relaxations[1].label}?`;
}

/**
 * Picks the two cheapest relaxations: a budget raise of at most half the budget first, then the
 * single must-have whose removal opens the most lots.
 */
export function chooseRelaxations(
  req: Requirement,
  counts: Array<{
    constraintId: string;
    lots: number;
    minPriceAbove?: number | null;
  }>,
): Relaxation[] {
  const out: Array<Relaxation & { rank: number }> = [];
  for (const x of counts) {
    const c = req.constraints.find((k) => k.id === x.constraintId);
    if (!c || x.lots <= 0) continue;
    if (c.kind === 'price' && c.max !== undefined && x.minPriceAbove) {
      const raise = (x.minPriceAbove - c.max) / Math.max(1, c.max);
      const newMax = Math.ceil(x.minPriceAbove / 10) * 10;
      out.push({
        constraintId: c.id,
        lots: x.lots,
        newMax,
        label: relaxationLabel(req, c, newMax),
        rank: raise <= 0.5 ? -1 : 1000 - x.lots,
      });
      continue;
    }
    if (c.kind === 'name' || c.kind === 'term' || c.kind === 'exclude')
      continue;
    out.push({
      constraintId: c.id,
      lots: x.lots,
      label: relaxationLabel(req, c),
      rank: 1000 - x.lots,
    });
  }
  return out
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 2)
    .map(({ rank: _r, ...r }) => r);
}
