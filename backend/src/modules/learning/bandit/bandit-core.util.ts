/**
 * Pure parts of the move chooser (P13): seeded randomness, discounted Thompson sampling with an
 * exploration cap, bucket fallback, rewards at two speeds, intervals and the plain-words verdict.
 * No I/O here, so every rule is unit-tested (bandit-core.util.spec.ts) and the offline replay
 * (cli/move-chooser-replay.ts) runs the exact same code.
 */
import {
  BUCKET_LEVELS,
  FAST_WEIGHT,
  HARM_PENALTY,
  SLOW_WEIGHT,
  type ArmCounts,
  type BucketField,
  type Verdict,
  type VerdictMetric,
} from './move-chooser.types.js';
import type { MoveBucket } from '../../../core/database/schema/move_chooser.js';

// ───────────────────────────── Seeded randomness ─────────────────────────────

/** 32-bit string hash (xmur3) → seed. */
function hashSeed(str: string): number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

/** Deterministic uniform [0, 1) stream from a string seed (mulberry32). */
export function seededRng(seed: string): () => number {
  let a = hashSeed(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  let u = 0;
  while (u === 0) u = rng();
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Gamma(shape, 1) by Marsaglia–Tsang (shape < 1 boosted). */
function sampleGamma(shape: number, rng: () => number): number {
  if (shape < 1) {
    const u = rng() || 1e-12;
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function sampleBeta(a: number, b: number, rng: () => number): number {
  const x = sampleGamma(Math.max(a, 1e-6), rng);
  const y = sampleGamma(Math.max(b, 1e-6), rng);
  return x / (x + y);
}

// ───────────────────────────── Thompson sampling + cap ─────────────────────────────

export interface ArmPosterior {
  id: string;
  alpha: number;
  beta: number;
}

export const posteriorMean = (a: ArmPosterior) => a.alpha / (a.alpha + a.beta);

/** Share of Thompson draws each arm wins (= the probability plain Thompson sampling serves it). */
export function thompsonShares(
  arms: ArmPosterior[],
  rng: () => number,
  draws = 2000,
): Record<string, number> {
  const wins: Record<string, number> = {};
  for (const a of arms) wins[a.id] = 0;
  if (arms.length === 1) return { [arms[0].id]: 1 };
  for (let i = 0; i < draws; i++) {
    let best = arms[0].id;
    let bestV = -1;
    for (const a of arms) {
      const v = sampleBeta(a.alpha, a.beta, rng);
      if (v > bestV) {
        bestV = v;
        best = a.id;
      }
    }
    wins[best]++;
  }
  const out: Record<string, number> = {};
  for (const a of arms) out[a.id] = wins[a.id] / draws;
  return out;
}

/** The arm to exploit: highest posterior mean; ties go to the default item, then to the first arm. */
export function bestArm(
  arms: ArmPosterior[],
  defaultId?: string | null,
): string {
  let best = arms[0];
  for (const a of arms.slice(1)) {
    const d = posteriorMean(a) - posteriorMean(best);
    if (d > 1e-9 || (Math.abs(d) <= 1e-9 && a.id === defaultId)) best = a;
  }
  return best.id;
}

/**
 * Serving probabilities: plain Thompson sampling, except that the arms other than the current best
 * together get at most `cap` (the exploration cap). With no evidence (all arms equal) the default
 * item gets 1 − cap and the others share the cap.
 */
export function servingProbabilities(
  arms: ArmPosterior[],
  opts: {
    cap: number;
    defaultId?: string | null;
    rng: () => number;
    draws?: number;
  },
): { probabilities: Record<string, number>; bestId: string } {
  if (!arms.length) return { probabilities: {}, bestId: '' };
  const bestId = bestArm(arms, opts.defaultId);
  if (arms.length === 1) return { probabilities: { [bestId]: 1 }, bestId };
  const cap = Math.min(Math.max(opts.cap, 0), 1);
  const ts = thompsonShares(arms, opts.rng, opts.draws);
  const others = arms.filter((a) => a.id !== bestId);
  const nonBest = others.reduce((s, a) => s + ts[a.id], 0);
  const probabilities: Record<string, number> = {};
  if (nonBest <= cap) {
    for (const a of arms) probabilities[a.id] = ts[a.id];
  } else {
    probabilities[bestId] = 1 - cap;
    for (const a of others) probabilities[a.id] = (ts[a.id] / nonBest) * cap;
  }
  return { probabilities: roundProbs(probabilities), bestId };
}

function roundProbs(p: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(p))
    out[k] = Math.round(v * 10000) / 10000;
  return out;
}

/** Pick by a uniform number u ∈ [0, 1) over the probabilities in the given order. */
export function pickByProbability(
  probabilities: Record<string, number>,
  order: string[],
  u: number,
): string {
  const ids = order.filter((id) => (probabilities[id] ?? 0) > 0);
  if (!ids.length) return order[0];
  const total = ids.reduce((s, id) => s + probabilities[id], 0);
  let acc = 0;
  for (const id of ids) {
    acc += probabilities[id] / total;
    if (u < acc) return id;
  }
  return ids[ids.length - 1];
}

// ───────────────────────────── Buckets ─────────────────────────────

const norm = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : '*';

export function bucketOf(s: {
  customerType?: string | null;
  productFamily?: string | null;
  stage?: string | null;
  channel?: string | null;
}): MoveBucket {
  const clean = (v: unknown) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : null;
  return {
    customerType: clean(s.customerType),
    productFamily: clean(s.productFamily),
    stage: clean(s.stage),
    channel: clean(s.channel),
  };
}

/** Keys of every level for one bucket, narrowest (0) to all chats (3). */
export function bucketKeys(
  b: MoveBucket,
): Array<{ level: number; key: string }> {
  return BUCKET_LEVELS.map((fields, level) => ({
    level,
    key: fields.length
      ? (fields as readonly BucketField[])
          .map((f) => `${f}=${norm(b[f])}`)
          .join('|')
      : 'all',
  }));
}

/** Human label of a bucket key ("Home Buyer · Granite", "all chats"). */
export function bucketLabel(key: string): string {
  if (key === 'all') return 'all chats';
  const parts = key
    .split('|')
    .map((p) => p.split('=')[1])
    .filter((v) => v && v !== '*');
  return parts.length ? parts.join(' · ') : 'all chats';
}

export interface StatRow {
  itemId: string;
  bucketKey: string;
  bucketLevel: number;
  alpha: number;
  beta: number;
  chats: number;
}

/**
 * The narrowest level whose bucket has at least `minPerArm` chats with a result for every arm;
 * level 3 (all chats) otherwise. Returns the posteriors at that level (prior 1, 1 for an arm without a row).
 */
export function chooseLevel(
  stats: StatRow[],
  keys: Array<{ level: number; key: string }>,
  armIds: string[],
  minPerArm: number,
): { level: number; key: string; arms: ArmPosterior[] } {
  for (const k of keys) {
    const rows = stats.filter((s) => s.bucketKey === k.key);
    const enough =
      k.key === 'all' ||
      armIds.every(
        (id) => (rows.find((r) => r.itemId === id)?.chats ?? 0) >= minPerArm,
      );
    if (!enough) continue;
    return {
      level: k.level,
      key: k.key,
      arms: armIds.map((id) => {
        const r = rows.find((x) => x.itemId === id);
        return { id, alpha: r?.alpha ?? 1, beta: r?.beta ?? 1 };
      }),
    };
  }
  return {
    level: 3,
    key: 'all',
    arms: armIds.map((id) => ({ id, alpha: 1, beta: 1 })),
  };
}

// ───────────────────────────── Rewards ─────────────────────────────

/** Earliest time of each signal after the choice (null = not seen). Gathered by the repository. */
export interface ChoiceSignals {
  replyAt?: Date | null;
  answeredAt?: Date | null;
  photoAt?: Date | null;
  agreedAt?: Date | null;
  visitAt?: Date | null;
  proformaAt?: Date | null;
  proformaValue?: number | null;
  saleAt?: Date | null;
  saleValue?: number | null;
  lostAt?: Date | null;
  /** Hard-limit failures (distinct turns) and AI hand-overs in turns this arm was served. */
  guardHits?: number;
  handoffs?: number;
}

export interface ChoiceRewards {
  fastReward: 0 | 1 | null;
  fastSignals: {
    replied: boolean;
    answered: boolean;
    photo: boolean;
    agreed: boolean;
  };
  slowReward: 0 | 1 | null;
  slowKind: 'visit' | 'proforma' | 'sale' | 'lost' | null;
  slowValue: number | null;
  harmCount: number;
  harmKinds: Record<string, number>;
}

const within = (t: Date | null | undefined, from: Date, to: Date) =>
  !!t && t.getTime() >= from.getTime() && t.getTime() <= to.getTime();

/**
 * Rewards of one choice. Fast: reply, answered question, photo, agreed call / visit within the fast
 * window. Slow: sale > quote > visit within the slow window (lost closes it as 0). Both windows end
 * early when the chat got another approach (`endAt`). Null = still waiting. Pure and idempotent.
 */
export function decideRewards(input: {
  now: Date;
  chosenAt: Date;
  endAt?: Date | null;
  fastWindowHours: number;
  slowWindowDays: number;
  signals: ChoiceSignals;
}): ChoiceRewards {
  const { chosenAt, signals: s } = input;
  const cut = (ms: number) => {
    const t = chosenAt.getTime() + ms;
    return new Date(input.endAt ? Math.min(t, input.endAt.getTime()) : t);
  };
  const fastEnd = cut(input.fastWindowHours * 3600_000);
  const slowEnd = cut(input.slowWindowDays * 86400_000);
  const fastSignals = {
    replied: within(s.replyAt, chosenAt, fastEnd),
    answered: within(s.answeredAt, chosenAt, fastEnd),
    photo: within(s.photoAt, chosenAt, fastEnd),
    agreed: within(s.agreedAt, chosenAt, fastEnd),
  };
  const anyFast = Object.values(fastSignals).some(Boolean);
  const fastReward: 0 | 1 | null = anyFast
    ? 1
    : input.now.getTime() >= fastEnd.getTime()
      ? 0
      : null;

  let slowReward: 0 | 1 | null = null;
  let slowKind: ChoiceRewards['slowKind'] = null;
  let slowValue: number | null = null;
  if (within(s.saleAt, chosenAt, slowEnd)) {
    slowReward = 1;
    slowKind = 'sale';
    slowValue = s.saleValue ?? s.proformaValue ?? null;
  } else if (within(s.proformaAt, chosenAt, slowEnd)) {
    slowReward = 1;
    slowKind = 'proforma';
    slowValue = s.proformaValue ?? null;
  } else if (within(s.visitAt, chosenAt, slowEnd)) {
    slowReward = 1;
    slowKind = 'visit';
  } else if (within(s.lostAt, chosenAt, slowEnd)) {
    slowReward = 0;
    slowKind = 'lost';
  } else if (input.now.getTime() >= slowEnd.getTime()) {
    slowReward = 0;
  }
  const harmKinds: Record<string, number> = {};
  if (s.guardHits) harmKinds.hard_limit = s.guardHits;
  if (s.handoffs) harmKinds.handoff = s.handoffs;
  return {
    fastReward,
    fastSignals,
    slowReward,
    slowKind,
    slowValue:
      slowValue == null || !Number.isFinite(slowValue) ? null : slowValue,
    harmCount: (s.guardHits ?? 0) + (s.handoffs ?? 0),
    harmKinds,
  };
}

/** Evidence weight of a choice of this age (discounted sampling: half-life in days). */
export function discountWeight(ageDays: number, halfLifeDays: number): number {
  return Math.pow(0.5, Math.max(0, ageDays) / Math.max(1, halfLifeDays));
}

/** What one choice adds to its arm's Beta posterior. A harm counts strongly against it. */
export function rewardContribution(
  r: {
    fastReward: number | null;
    slowReward: number | null;
    harmCount: number;
  },
  w: number,
): { a: number; b: number; weight: number; observed: boolean } {
  if (r.harmCount > 0)
    return {
      a: 0,
      b: w * HARM_PENALTY,
      weight: w * HARM_PENALTY,
      observed: true,
    };
  let a = 0;
  let b = 0;
  let weight = 0;
  if (r.fastReward != null) {
    a += w * FAST_WEIGHT * r.fastReward;
    b += w * FAST_WEIGHT * (1 - r.fastReward);
    weight += w * FAST_WEIGHT;
  }
  if (r.slowReward != null) {
    a += w * SLOW_WEIGHT * r.slowReward;
    b += w * SLOW_WEIGHT * (1 - r.slowReward);
    weight += w * SLOW_WEIGHT;
  }
  return {
    a,
    b,
    weight,
    observed: r.fastReward != null || r.slowReward != null,
  };
}

/** helped / hurt for P9's item counters, once the choice's result is final enough. */
export function effectOf(r: {
  slowReward: number | null;
  harmCount: number;
}): 'helped' | 'hurt' | null {
  if (r.harmCount > 0) return 'hurt';
  if (r.slowReward === 1) return 'helped';
  return null;
}

/** Pause an arm when its recent harms reach the threshold (a person reviews and resumes it). */
export function shouldPause(recentHarms: number, threshold: number): boolean {
  return recentHarms >= Math.max(1, threshold);
}

// ───────────────────────────── Report ─────────────────────────────

/** Wilson 95% interval. */
export function wilson(
  s: number,
  n: number,
  z = 1.96,
): { rate: number | null; low: number | null; high: number | null } {
  if (!n) return { rate: null, low: null, high: null };
  const p = s / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    rate: r3(p),
    low: r3(Math.max(0, centre - half)),
    high: r3(Math.min(1, centre + half)),
  };
}

/** Two-proportion z statistic (pooled). */
export function twoProportionZ(
  s1: number,
  n1: number,
  s2: number,
  n2: number,
): number {
  if (!n1 || !n2) return 0;
  const p = (s1 + s2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!se) return 0;
  return (s1 / n1 - s2 / n2) / se;
}

/** A verdict needs at least this many successes in the better arm, and in both arms together. */
export const MIN_WINNER_SUCCESSES = 5;
export const MIN_TOTAL_SUCCESSES = 10;

const METRIC_WORDS: Record<VerdictMetric, string> = {
  slow: 'reached a visit, quote or sale',
  fast: 'replied or took a next step',
};

/**
 * A plain-words verdict only when the data supports one: both arms have at least `minPerArm` chats
 * with a known result, the better one has at least 5 successes (10 in both together), and the
 * difference is about two standard errors (|z| ≥ 1.96). The slow result
 * is judged first; the fast one only when the slow one cannot be judged. Says "doing better", never why.
 */
export function verdictFor(
  arms: ArmCounts[],
  opts: { minPerArm: number; bucketKey: string },
): Verdict {
  const label = bucketLabel(opts.bucketKey);
  const none: Verdict = {
    kind: 'not_enough_data',
    metric: null,
    winnerItemId: null,
    winnerLabel: null,
    otherLabel: null,
    winner: null,
    other: null,
    bucketLabel: label,
    text: `Not enough data yet for ${label}.`,
  };
  for (const metric of ['slow', 'fast'] as const) {
    const ready = arms.filter((a) => a[metric].decided >= opts.minPerArm);
    if (ready.length < 2) continue;
    const sorted = [...ready].sort((x, y) =>
      x[metric].successes / x[metric].decided <
      y[metric].successes / y[metric].decided
        ? 1
        : -1,
    );
    const [w, o] = sorted;
    const z = twoProportionZ(
      w[metric].successes,
      w[metric].decided,
      o[metric].successes,
      o[metric].decided,
    );
    // Too few successes for the normal approximation (a lucky handful must not win).
    if (w[metric].successes < MIN_WINNER_SUCCESSES) continue;
    if (w[metric].successes + o[metric].successes < MIN_TOTAL_SUCCESSES)
      continue;
    if (z < 1.96) continue;
    const forWhom = label === 'all chats' ? 'overall' : `for ${label}`;
    return {
      kind: 'better',
      metric,
      winnerItemId: w.itemId,
      winnerLabel: w.label,
      otherLabel: o.label,
      winner: { successes: w[metric].successes, of: w[metric].decided },
      other: { successes: o[metric].successes, of: o[metric].decided },
      bucketLabel: label,
      text: `${w.label} is doing better ${forWhom}: ${w[metric].successes} of ${w[metric].decided} vs ${o[metric].successes} of ${o[metric].decided} ${METRIC_WORDS[metric]}.`,
    };
  }
  return none;
}

/** Labels A, B, C … for the n-th member. */
export function memberLabel(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : `A${index}`;
}
