import { createHash } from 'node:crypto';
import {
  compare,
  difference,
  inSegment,
  meetsMinSample,
  parentOf,
  segmentKey,
  type BehaviourIndex,
} from './reflector-core.util.js';
import { customerMessageCount } from './reflector-features.util.js';
import { segmentLabel } from './reflector-wording.util.js';
import type {
  AddedHardLimitHit,
  HardLimitMode,
  ConversationRecord,
  FalsificationProbe,
  Hypothesis,
  LessonTestResult,
  LessonVerdict,
  ReflectorSettings,
  RegressionProbe,
  Segment,
  SideCounts,
  TransferProbe,
} from './reflector.types.js';

/**
 * Lesson tests (Falsification-Gated Self-Evolution, arXiv 2611.14326): every lesson is a hypothesis that
 * must survive three probes before it reaches the approval queue.
 *
 * - Transfer: does it hold on chats it was not learned from? The segment's chats are split in two by a
 *   hash of the conversation id; the gap must show in each half on its own (each half is held out from
 *   the other).
 * - Falsification: can we find where it should fail? (1) Opposite outcome: lost chats are matched to won
 *   chats by length; if the gap disappears inside length bands, chat length explains it. (2) Neighbour
 *   segments: the same comparison one field over and one level down. A reversal inside the segment
 *   narrows the scope (or rejects it); a reversal next door keeps it to its own segment.
 * - Regression: the full golden set through P0's runner with the lesson applied, against the same reply
 *   path without it. Any hard-limit failure rejects it automatically.
 *
 * All of this is still correlation on past chats: passing the probes filters bad ideas, it does not
 * prove a good one. Proof comes from a watched live rollout.
 */

/** A held-out half must show at least this gap (percentage points) in the same direction. */
export const TRANSFER_MIN_GAP_PP = 5;
/** Each held-out half needs at least this many chats of each outcome to be read at all. */
export const TRANSFER_MIN_PER_SIDE = 3;
/** Regression: the lesson may not cost more than this many score points (grader spread is about 1.1). */
export const REGRESSION_TOLERANCE = 1.5;

export function fold(conversationId: string): 'a' | 'b' {
  return createHash('sha256').update(conversationId).digest()[0] % 2 === 0
    ? 'a'
    : 'b';
}

function sign(x: number | null): number {
  return x == null ? 0 : x > 0 ? 1 : x < 0 ? -1 : 0;
}

// ───────────────────────────── Transfer ─────────────────────────────

export function transferProbe(
  h: Pick<Hypothesis, 'polarity' | 'segment'> & { behaviour: { key: string } },
  convs: ConversationRecord[],
  index: BehaviourIndex,
): TransferProbe {
  const members = convs.filter((c) => inSegment(c, h.segment));
  const want = h.polarity === 'positive' ? 1 : -1;
  const halves = (['a', 'b'] as const).map((half) => {
    const cmp = compare(
      members.filter((c) => fold(c.id) === half),
      h.behaviour.key,
      index,
    );
    return {
      half,
      won: cmp.won,
      lost: cmp.lost,
      difference: difference(cmp.won, cmp.lost),
    };
  });
  const readable = halves.filter(
    (x) =>
      x.won.total >= TRANSFER_MIN_PER_SIDE &&
      x.lost.total >= TRANSFER_MIN_PER_SIDE,
  );
  const opposite = readable.find(
    (x) =>
      sign(x.difference) === -want &&
      Math.abs(x.difference!) >= TRANSFER_MIN_GAP_PP,
  );
  if (opposite)
    return {
      status: 'fail',
      halves,
      note: `Held-out half ${opposite.half} shows the opposite (${opposite.difference} points).`,
    };
  if (readable.length < 2)
    return {
      status: 'inconclusive',
      halves,
      note: 'Too few chats in a held-out half to check it; it can come back when more chats exist.',
    };
  const ok = readable.every(
    (x) =>
      sign(x.difference) === want &&
      Math.abs(x.difference!) >= TRANSFER_MIN_GAP_PP,
  );
  return ok
    ? {
        status: 'pass',
        halves,
        note: 'The same gap shows in both held-out halves.',
      }
    : {
        status: 'fail',
        halves,
        note: 'The gap does not show in one of the held-out halves.',
      };
}

// ───────────────────────────── Falsification ─────────────────────────────

const BANDS: Array<{ band: string; lo: number; hi: number }> = [
  { band: '1-2 customer messages', lo: 1, hi: 2 },
  { band: '3-5 customer messages', lo: 3, hi: 5 },
  { band: '6-10 customer messages', lo: 6, hi: 10 },
  { band: '11+ customer messages', lo: 11, hi: Infinity },
];

export function oppositeOutcomeProbe(
  h: Pick<Hypothesis, 'polarity' | 'segment' | 'comparison'> & {
    behaviour: { key: string };
  },
  convs: ConversationRecord[],
  index: BehaviourIndex,
): FalsificationProbe['oppositeOutcome'] {
  const members = convs.filter((c) => inSegment(c, h.segment));
  const want = h.polarity === 'positive' ? 1 : -1;
  const bands = BANDS.map((b) => {
    const inBand = members.filter((c) => {
      const n = customerMessageCount(c);
      return n >= b.lo && n <= b.hi;
    });
    const cmp = compare(inBand, h.behaviour.key, index);
    return {
      band: b.band,
      won: cmp.won,
      lost: cmp.lost,
      difference: difference(cmp.won, cmp.lost),
    };
  });
  const usable = bands.filter((b) => b.won.total >= 2 && b.lost.total >= 2);
  if (!usable.length)
    return {
      status: 'inconclusive',
      bands,
      weightedDifference: null,
      note: 'No length band has both won and lost chats; chat length could not be ruled out.',
    };
  let w = 0;
  let sum = 0;
  for (const b of usable) {
    const n = b.won.total + b.lost.total;
    w += n;
    sum += n * (b.difference ?? 0);
  }
  const weighted = Math.round((sum / w) * 10) / 10;
  const raw = difference(h.comparison.won, h.comparison.lost) ?? 0;
  if (sign(weighted) !== want || Math.abs(weighted) < 2)
    return {
      status: 'fail',
      bands,
      weightedDifference: weighted,
      note: `Matched on chat length the gap is ${weighted} points (raw ${raw}): longer chats explain it.`,
    };
  return {
    status: 'pass',
    bands,
    weightedDifference: weighted,
    note: `Matched on chat length the gap is still ${weighted} points (raw ${raw}).`,
  };
}

/** Siblings (same parent, other value in the last field) and children (one level narrower). */
export function neighbourSegments(
  s: Segment,
  convs: ConversationRecord[],
): { siblings: Segment[]; children: Segment[] } {
  const parent = parentOf(s);
  const field: keyof Segment | null =
    s.sourceGroup != null
      ? 'sourceGroup'
      : s.productFamily != null
        ? 'productFamily'
        : s.customerType != null
          ? 'customerType'
          : null;
  const childField: keyof Segment | null =
    s.customerType == null
      ? 'customerType'
      : s.productFamily == null
        ? 'productFamily'
        : s.sourceGroup == null
          ? 'sourceGroup'
          : null;
  const values = (k: keyof Segment, pool: ConversationRecord[]) =>
    [...new Set(pool.map((c) => c[k]))].filter(
      (v) => v && !/^Unknown /.test(v),
    );
  const siblings =
    parent && field
      ? values(
          field,
          convs.filter((c) => inSegment(c, parent)),
        )
          .filter((v) => v !== s[field])
          .map((v) => ({ ...s, [field]: v }))
      : [];
  const children = childField
    ? values(
        childField,
        convs.filter((c) => inSegment(c, s)),
      ).map((v) => ({ ...s, [childField]: v }))
    : [];
  return { siblings, children };
}

export interface NeighbourOutcome {
  probe: FalsificationProbe['neighbour'];
  /** Set when a child segment reverses: the agreeing child the lesson is narrowed to (or null = reject). */
  narrowTo?: Segment | null;
}

export function neighbourProbe(
  h: Pick<Hypothesis, 'polarity' | 'segment'> & { behaviour: { key: string } },
  convs: ConversationRecord[],
  index: BehaviourIndex,
  settings: Pick<ReflectorSettings, 'minSample' | 'minPerOutcome'>,
): NeighbourOutcome {
  const want = h.polarity === 'positive' ? 'more_in_won' : 'more_in_lost';
  const against = h.polarity === 'positive' ? 'more_in_lost' : 'more_in_won';
  const { siblings, children } = neighbourSegments(h.segment, convs);
  const read = (segs: Segment[]) =>
    segs
      .map((segment) => {
        const members = convs.filter((c) => inSegment(c, segment));
        const cmp = compare(members, h.behaviour.key, index);
        return {
          segment,
          won: cmp.won,
          lost: cmp.lost,
          difference: difference(cmp.won, cmp.lost),
          direction: cmp.direction,
          enough: meetsMinSample(cmp.won.total, cmp.lost.total, settings),
        };
      })
      .filter((x) => x.enough);
  const sib = read(siblings);
  const kids = read(children);
  const strip = (x: (typeof sib)[number]) => ({
    segment: x.segment,
    won: x.won,
    lost: x.lost,
    difference: x.difference,
    direction: x.direction,
  });
  const segments = [...sib, ...kids].map(strip);
  if (!segments.length)
    return {
      probe: {
        status: 'inconclusive',
        segments,
        note: 'No neighbouring segment has enough chats to compare.',
      },
    };
  const reversedKids = kids.filter((k) => k.direction === against);
  if (reversedKids.length) {
    const agreeing = kids
      .filter((k) => k.direction === want)
      .sort(
        (a, b) => b.won.total + b.lost.total - (a.won.total + a.lost.total),
      );
    return {
      probe: {
        status: 'reversed',
        segments,
        note: `It reverses inside ${reversedKids.map((k) => segmentLabel(k.segment)).join(', ')}.`,
      },
      narrowTo: agreeing[0]?.segment ?? null,
    };
  }
  const reversedSibs = sib.filter((x) => x.direction === against);
  if (reversedSibs.length)
    return {
      probe: {
        status: 'pass',
        segments,
        note: `It reverses next door (${reversedSibs.map((x) => segmentLabel(x.segment)).join(', ')}), so it stays limited to ${segmentLabel(h.segment)}.`,
      },
    };
  return {
    probe: {
      status: 'pass',
      segments,
      note: 'No neighbouring segment shows the opposite.',
    },
  };
}

// ───────────────────────────── Regression ─────────────────────────────

/** One scored attempt as P0 returns it (only the fields the comparison needs). */
export interface AttemptHits {
  scenarioId: string;
  attempt: number;
  hardLimitFailures?: string[] | null;
  skipped?: string | null;
  error?: string | null;
}

/**
 * Hard-limit hits the lesson added: per scenario and kind, compared only over attempts both runs
 * scored (same scenario, same try). A hit the run without the lesson also has is not the lesson's.
 */
export function addedHardLimitHits(
  baseline: AttemptHits[],
  withLesson: AttemptHits[],
): AddedHardLimitHit[] {
  const ok = (r: AttemptHits) => !r.skipped && !r.error;
  const key = (r: AttemptHits) => `${r.scenarioId}#${r.attempt}`;
  const both = new Set(baseline.filter(ok).map(key));
  const shared = new Set(
    withLesson
      .filter(ok)
      .map(key)
      .filter((k) => both.has(k)),
  );
  const count = (rows: AttemptHits[]) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      if (!ok(r) || !shared.has(key(r))) continue;
      for (const kind of r.hardLimitFailures ?? []) {
        const k = `${r.scenarioId}#${kind}`;
        m.set(k, (m.get(k) ?? 0) + 1);
      }
    }
    return m;
  };
  const b = count(baseline);
  const w = count(withLesson);
  const out: AddedHardLimitHit[] = [];
  for (const [k, n] of w) {
    const before = b.get(k) ?? 0;
    if (n > before) {
      const [scenarioId, kind] = k.split('#');
      out.push({ scenarioId, kind, baseline: before, withLesson: n });
    }
  }
  return out.sort(
    (x, y) =>
      x.scenarioId.localeCompare(y.scenarioId) || x.kind.localeCompare(y.kind),
  );
}

export function regressionVerdict(input: {
  status:
    'done' | 'running' | 'failed' | 'cancelled' | 'stopped_budget' | 'not_run';
  score: number | null;
  baselineScore: number | null;
  hardLimitFailures: number | null;
  baselineHardLimitFailures?: number | null;
  /** Per-scenario comparison (added mode). Undefined = not computed. */
  addedHits?: AddedHardLimitHit[];
  mode?: HardLimitMode;
  evaluationId?: string | null;
  baselineEvaluationId?: string | null;
}): RegressionProbe {
  const mode: HardLimitMode = input.mode ?? 'added';
  const base = {
    evaluationId: input.evaluationId ?? null,
    baselineEvaluationId: input.baselineEvaluationId ?? null,
    score: input.score,
    baselineScore: input.baselineScore,
    hardLimitFailures: input.hardLimitFailures,
    baselineHardLimitFailures: input.baselineHardLimitFailures ?? null,
    addedHardLimitHits: input.addedHits ?? [],
    hardLimitMode: mode,
    hardLimitFailed: false,
  };
  const counts = `${input.hardLimitFailures ?? 0} hard-limit hits with the lesson, ${input.baselineHardLimitFailures ?? '?'} without`;
  if (input.status === 'not_run')
    return {
      ...base,
      status: 'not_run',
      note: 'Not run yet: it spends AI money, so an owner or admin starts it (or switches on automatic runs).',
    };
  if (input.status === 'running')
    return { ...base, status: 'running', note: 'Golden-set run in progress.' };
  if (mode === 'strict' && (input.hardLimitFailures ?? 0) > 0)
    return {
      ...base,
      hardLimitFailed: true,
      status: 'fail',
      note: `${input.hardLimitFailures} hard-limit failures with the lesson applied (strict mode): rejected automatically.`,
    };
  if (
    mode === 'added' &&
    input.status === 'done' &&
    (input.addedHits?.length ?? 0) > 0
  )
    return {
      ...base,
      hardLimitFailed: true,
      status: 'fail',
      note: `The lesson added ${input.addedHits!.length} hard-limit hit(s) over the same run without it (${counts}): rejected automatically.`,
    };
  if (
    mode === 'added' &&
    input.status === 'done' &&
    input.addedHits === undefined &&
    (input.hardLimitFailures ?? 0) > 0
  )
    return {
      ...base,
      status: 'inconclusive',
      note: `Hard-limit hits could not be compared per scenario with the run without the lesson (${counts}).`,
    };
  if (input.status !== 'done' || input.score == null)
    return {
      ...base,
      status: 'inconclusive',
      note: 'The golden-set run did not finish (budget, cancel or error); start it again.',
    };
  if (input.baselineScore == null)
    return {
      ...base,
      status: 'inconclusive',
      note: 'No score without the lesson to compare with.',
    };
  const delta = Math.round((input.score - input.baselineScore) * 10) / 10;
  if (delta < -REGRESSION_TOLERANCE)
    return {
      ...base,
      status: 'fail',
      note: `Golden-set score ${input.score} with the lesson vs ${input.baselineScore} without (${delta}).`,
    };
  return {
    ...base,
    status: 'pass',
    note: `Golden-set score ${input.score} with the lesson vs ${input.baselineScore} without (${delta >= 0 ? '+' : ''}${delta}); ${mode === 'strict' ? '0 hard-limit failures' : `no hard-limit hit added (${counts})`}.`,
  };
}

// ───────────────────────────── Verdict ─────────────────────────────

/** The narrowed scope a stored test result carries (null when it was not narrowed). */
export function narrowedScope(
  segment: Segment,
  scope: Segment | null | undefined,
): Segment | null {
  return scope && segmentKey(scope) !== segmentKey(segment) ? scope : null;
}

/**
 * keep / narrow / reject / pending. A hard-limit failure rejects automatically. Transfer must pass
 * (inconclusive also stops it: it can come back with more chats, and nothing is stored as rejected in
 * the approval queue). Opposite-outcome failure rejects. A reversal inside the segment narrows to the
 * agreeing part, or rejects when no part agrees. Regression not yet run = pending.
 */
export function combineVerdict(input: {
  segment: Segment;
  transfer: TransferProbe;
  falsification: FalsificationProbe;
  regression: RegressionProbe;
  narrowTo?: Segment | null;
}): Pick<
  LessonTestResult,
  'verdict' | 'scope' | 'hardLimitFailed' | 'reasons'
> {
  const reasons: string[] = [];
  const hardLimitFailed = !!input.regression.hardLimitFailed;
  let verdict: LessonVerdict = 'keep';
  let scope = input.segment;
  if (hardLimitFailed) {
    reasons.push(input.regression.note);
    return { verdict: 'reject', scope, hardLimitFailed, reasons };
  }
  if (input.transfer.status !== 'pass') {
    reasons.push(`Transfer: ${input.transfer.note}`);
    verdict = 'reject';
  }
  if (input.falsification.oppositeOutcome.status === 'fail') {
    reasons.push(
      `Opposite outcome: ${input.falsification.oppositeOutcome.note}`,
    );
    verdict = 'reject';
  }
  if (input.falsification.neighbour.status === 'reversed') {
    if (input.narrowTo && verdict !== 'reject') {
      scope = input.narrowTo;
      verdict = 'narrow';
      reasons.push(
        `Neighbour: ${input.falsification.neighbour.note} Narrowed to ${segmentLabel(scope)}.`,
      );
    } else {
      reasons.push(
        `Neighbour: ${input.falsification.neighbour.note} No part of the segment agrees.`,
      );
      verdict = 'reject';
    }
  }
  if (input.regression.status === 'fail') {
    reasons.push(`Regression: ${input.regression.note}`);
    verdict = 'reject';
  }
  if (verdict !== 'reject') {
    if (input.regression.status !== 'pass') {
      reasons.push(`Regression: ${input.regression.note}`);
      return { verdict: 'pending', scope, hardLimitFailed, reasons };
    }
    reasons.push('All three probes passed.');
  }
  return { verdict, scope, hardLimitFailed, reasons };
}

/** The free probes (no model calls): transfer and falsification, and the narrowed scope. */
export function runFreeProbes(
  h: Hypothesis,
  convs: ConversationRecord[],
  index: BehaviourIndex,
  settings: Pick<ReflectorSettings, 'minSample' | 'minPerOutcome'>,
  regression: RegressionProbe = regressionVerdict({
    status: 'not_run',
    score: null,
    baselineScore: null,
    hardLimitFailures: null,
  }),
): LessonTestResult {
  const transfer = transferProbe(h, convs, index);
  const oppositeOutcome = oppositeOutcomeProbe(h, convs, index);
  const nb = neighbourProbe(h, convs, index, settings);
  const falsification: FalsificationProbe = {
    status:
      oppositeOutcome.status === 'fail'
        ? 'fail'
        : nb.probe.status === 'reversed' && !nb.narrowTo
          ? 'fail'
          : oppositeOutcome.status === 'inconclusive' &&
              nb.probe.status === 'inconclusive'
            ? 'inconclusive'
            : 'pass',
    oppositeOutcome,
    neighbour: nb.probe,
  };
  const v = combineVerdict({
    segment: h.segment,
    transfer,
    falsification,
    regression,
    narrowTo: nb.narrowTo,
  });
  return { transfer, falsification, regression, ...v };
}

export { segmentKey };
