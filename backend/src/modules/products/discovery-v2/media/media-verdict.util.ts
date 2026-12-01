/**
 * Verdict rules of the photo path (package D4). Pure functions, no I/O.
 *
 * A lot's verdict comes from the verdict model (Decisions API or vision model), then these rules:
 *  1. A confident attribute conflict on a filter attribute (read from the photo vs the lot's truth
 *     card, both ≥ CONFLICT_MIN_CONF) caps the verdict at `similar`: two lots of different base
 *     colour are never "the same".
 *  2. A weak model answer (top probability < WEAK_TOP) steps down one level (same → very similar →
 *     similar); `different` stays.
 *  3. Without a model answer the vector distance alone gives at most `similar` (never a claim).
 *  4. `similar` always carries at least one named difference; when none is known, a generic
 *     "look differs in detail" difference is added so the reply can never present it as the thing.
 * Wording: "we have this" only for `same` (CLAIMABLE_VERDICTS, agreed with D3); very similar and
 * similar lots are offered as close / similar looks with the difference named.
 */
import {
  CLAIMABLE_VERDICTS,
  MEDIA_VERDICTS,
  type CandidateDifference,
  type MediaAttr,
  type MediaCandidate,
  type MediaVerdict,
  type MediaWording,
} from './contracts.js';

export const CONFLICT_MIN_CONF = 0.7;
export const WEAK_TOP = 0.45;
/** Vector distance under which a lot without a model verdict counts as similar (else different). */
export const VECTOR_SIMILAR_MAX = 0.35;

const RANK: Record<MediaVerdict, number> = {
  same: 0,
  very_similar: 1,
  similar: 2,
  different: 3,
};

export const weaker = (a: MediaVerdict, b: MediaVerdict): MediaVerdict =>
  RANK[a] >= RANK[b] ? a : b;

export function stepDown(v: MediaVerdict): MediaVerdict {
  if (v === 'same') return 'very_similar';
  if (v === 'very_similar') return 'similar';
  return v;
}

/** A lot fact as the comparison needs it (from the truth card, usable facts only). */
export type LotFact = {
  key: string;
  label: string;
  value: string | number | boolean | string[] | null;
  confidence: number;
  /** Filter attributes (colour, type, lightness…) weigh as conflicts; others only as differences. */
  isFilter: boolean;
};

/** A scalar as lower-case text (objects as JSON, never "[object Object]"). */
const scalarText = (v: unknown): string => {
  if (typeof v === 'string') return v.toLowerCase();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v ?? '').toLowerCase();
};

const asList = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map((x) => String(x).toLowerCase())
    : v === null || v === undefined || v === ''
      ? []
      : [scalarText(v)];

const show = (v: unknown): string => asList(v).join(', ');

/** Photo attributes vs a lot's facts: agreement share, differences and hard conflicts. */
export function compareAttributes(
  photo: MediaAttr[],
  lot: LotFact[],
): {
  agreement: number | null;
  differences: CandidateDifference[];
  conflicts: CandidateDifference[];
} {
  const byKey = new Map(lot.map((f) => [f.key, f]));
  let compared = 0;
  let agree = 0;
  const differences: CandidateDifference[] = [];
  const conflicts: CandidateDifference[] = [];
  for (const a of photo) {
    const f = byKey.get(a.key);
    if (!f || f.value === null || f.value === undefined) continue;
    const pa = asList(a.value);
    const la = asList(f.value);
    if (!pa.length || !la.length) continue;
    compared++;
    const overlap = pa.some((x) => la.includes(x));
    if (overlap) {
      agree++;
      continue;
    }
    const diff: CandidateDifference = {
      key: a.key,
      label: a.label || f.label,
      photo: show(a.value),
      lot: show(f.value),
    };
    differences.push(diff);
    if (
      f.isFilter &&
      a.confidence >= CONFLICT_MIN_CONF &&
      f.confidence >= CONFLICT_MIN_CONF
    )
      conflicts.push(diff);
  }
  return {
    agreement: compared ? Math.round((agree / compared) * 100) / 100 : null,
    differences,
    conflicts,
  };
}

export type ModelAnswer = {
  verdict: MediaVerdict;
  probabilities?: Partial<Record<MediaVerdict, number>>;
  /** Short difference the vision model named, if any. */
  difference?: string | null;
  by: 'decision' | 'vision';
};

export const GENERIC_DIFFERENCE: CandidateDifference = {
  key: 'look',
  label: 'Look',
  photo: null,
  lot: 'differs in detail from the photo',
};

/** Final verdict of one lot from the model answer, the attribute comparison and the vector. */
export function decideVerdict(input: {
  model: ModelAnswer | null;
  attributes: ReturnType<typeof compareAttributes>;
  vectorDistance: number | null;
}): {
  verdict: MediaVerdict;
  confidence: number;
  differences: CandidateDifference[];
} {
  const { model, attributes, vectorDistance } = input;
  let verdict: MediaVerdict;
  let confidence: number;
  if (model) {
    verdict = model.verdict;
    const probs = model.probabilities || {};
    const top =
      typeof probs[verdict] === 'number' ? (probs[verdict] as number) : 0.7;
    confidence = top;
    if (top < WEAK_TOP) verdict = stepDown(verdict);
  } else {
    verdict =
      vectorDistance !== null && vectorDistance < VECTOR_SIMILAR_MAX
        ? 'similar'
        : 'different';
    confidence =
      vectorDistance === null
        ? 0.3
        : Math.max(0.1, Math.min(0.6, 1 - vectorDistance * 2));
  }
  if (attributes.conflicts.length) {
    verdict = weaker(verdict, 'similar');
    confidence = Math.min(confidence, 0.6);
  }
  const differences = [...attributes.differences];
  if (model?.difference && model.difference.trim())
    differences.push({
      key: 'look',
      label: 'Look',
      photo: null,
      lot: model.difference.trim().slice(0, 140),
    });
  // Anything not claimable names at least one difference, so it can never read as the same thing.
  if (
    (verdict === 'similar' || verdict === 'very_similar') &&
    differences.length === 0
  )
    differences.push(GENERIC_DIFFERENCE);
  return {
    verdict,
    confidence: Math.round(confidence * 100) / 100,
    differences,
  };
}

/** Normalised probabilities of a Decisions API choice answer, keyed by verdict. */
export function verdictProbabilities(
  raw: unknown,
): Partial<Record<MediaVerdict, number>> {
  const out: Partial<Record<MediaVerdict, number>> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const v of MEDIA_VERDICTS) {
    const n = (raw as Record<string, unknown>)[v];
    if (typeof n === 'number' && Number.isFinite(n)) out[v] = n;
  }
  return out;
}

const diffText = (d: CandidateDifference) =>
  d.key === 'look'
    ? d.lot || 'the look differs'
    : `${d.label.toLowerCase()} is ${d.lot}${d.photo ? ` (photo: ${d.photo})` : ''}`;

/**
 * The instruction line for the reply model. "We have this" only for `same`; very similar lots are
 * "very close" and similar lots "a similar look", each with its difference named; nothing close =
 * say we do not have it.
 */
export function buildWording(candidates: MediaCandidate[]): MediaWording {
  const claim = candidates.filter((c) => CLAIMABLE_VERDICTS.has(c.verdict));
  const close = candidates.filter((c) => c.verdict === 'very_similar');
  const similar = candidates.filter((c) => c.verdict === 'similar');
  const named = (list: MediaCandidate[]) =>
    list
      .map((c) => `${c.name} (${c.differences.map(diffText).join('; ')})`)
      .join(', ');
  const others = [
    close.length ? `very close: ${named(close)}` : '',
    similar.length ? `similar look: ${named(similar)}` : '',
  ].filter(Boolean);
  if (claim.length) {
    return {
      mayClaimHave: true,
      hint: `The customer's photo matches ${claim.map((c) => c.name).join(', ')}: you may say we have this.${others.length ? ` Others are not the same, name the difference: ${others.join('; ')}.` : ''}`,
    };
  }
  if (others.length) {
    return {
      mayClaimHave: false,
      hint: `We do not have the exact item in the photo. Say so first, then offer these and name the difference: ${others.join('; ')}. Never call them the same.`,
    };
  }
  return {
    mayClaimHave: false,
    hint: "Nothing in stock looks like the customer's photo. Say so in one line and ask for the name or another detail. Do not attach product photos.",
  };
}

/** Hint for a photo that shows no product: no search ran. */
export const NOT_PRODUCT_HINT =
  'The customer photo does not show a product. Do not search or attach product photos. Ask what they are looking for.';

/** Best first: claimable before similar before different, then attribute agreement, confidence, vector distance. */
export function sortCandidates(list: MediaCandidate[]): MediaCandidate[] {
  return [...list].sort(
    (a, b) =>
      RANK[a.verdict] - RANK[b.verdict] ||
      // Same level: the lot whose card agrees with what the photo shows comes first.
      (b.evidence.attributeAgreement ?? 0.5) -
        (a.evidence.attributeAgreement ?? 0.5) ||
      b.confidence - a.confidence ||
      (a.evidence.vectorDistance ?? 9) - (b.evidence.vectorDistance ?? 9),
  );
}
