/**
 * Offline check of the move chooser (P13) on real past chats, with the exact core code the live
 * chooser runs (bandit-core.util.ts). Reads a CSV of per-chat features (pulled read-only from prod by
 * docs/ai/move-chooser-dry-run-stone-expert.md's query: hashed chat id, first staff reply time,
 * customer type, yes / no features; no names, phones or text) and prints a JSON summary.
 *
 * Method: replay with rejection sampling (Li et al., WSDM 2011). Chats are streamed in time order; for
 * each one the chooser picks an approach from what it knew at that moment (rewards become visible only
 * after their window, as the hourly job would see them); the chat is kept only when its real approach
 * matches the pick. Kept chats teach the chooser. This is unbiased for the chooser's own choices but the
 * past approaches were not random, so differences are correlations, not proof.
 *
 *   npx tsx src/modules/learning/bandit/cli/move-chooser-replay.ts <features.csv> [capPercent]
 */
import { readFileSync } from 'node:fs';
import {
  bucketKeys,
  bucketOf,
  chooseLevel,
  decideRewards,
  discountWeight,
  pickByProbability,
  posteriorMean,
  rewardContribution,
  seededRng,
  servingProbabilities,
  verdictFor,
  wilson,
  type StatRow,
} from '../bandit-core.util.js';
import {
  MOVE_CHOOSER_DEFAULTS,
  type ArmCounts,
} from '../move-chooser.types.js';

interface Chat {
  id: string;
  t0: Date;
  seg: string;
  photosFirst: boolean;
  rateFirst: boolean;
  reply48: boolean;
  photo48: boolean;
  agreed48: boolean;
  visitAt: Date | null;
  wonAt: Date | null;
  proformaAt: Date | null;
  lostAt: Date | null;
}

const SKIP_SEGMENTS = new Set([
  'Vendor / Supplier',
  'Auto-Reply / Promotional / Greeting',
]);
const ts = (v: string) => (v ? new Date(Number(v) * 1000) : null);
const yes = (v: string) => v === 't';

function load(path: string): Chat[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .map((l) => l.trim().split(','))
    .filter((f) => f.length >= 12 && /^[0-9a-f]{32}$/.test(f[0]))
    .map((f) => ({
      id: f[0],
      t0: ts(f[1])!,
      seg: f[2] || 'Customer type not set',
      photosFirst: yes(f[3]),
      rateFirst: yes(f[4]),
      reply48: yes(f[5]),
      photo48: yes(f[6]),
      agreed48: yes(f[7]),
      visitAt: ts(f[8]),
      wonAt: ts(f[9]),
      proformaAt: ts(f[10]),
      lostAt: ts(f[11]),
    }))
    .filter((c) => !SKIP_SEGMENTS.has(c.seg))
    .sort((a, b) => a.t0.getTime() - b.t0.getTime());
}

/** The two example groups, from P8's mined patterns (docs/ai/mined-sales-examples-stone-expert.md). */
const GROUPS = [
  {
    id: 'opening',
    name: 'First reply: photos first (A) vs a short text first (B)',
    labels: {
      A: 'Photos or video in the first two replies',
      B: 'Text only in the first two replies',
    },
    armOf: (c: Chat) => (c.photosFirst ? 'A' : 'B'),
  },
  {
    id: 'price',
    name: 'Price timing: a rate in the first two replies (A) vs the need first (B)',
    labels: {
      A: 'A rate in the first two replies',
      B: 'No rate in the first two replies',
    },
    armOf: (c: Chat) => (c.rateFirst ? 'A' : 'B'),
  },
];

const s = MOVE_CHOOSER_DEFAULTS;
const DAY = 86400_000;

function rewardsAt(c: Chat, now: Date) {
  return decideRewards({
    now,
    chosenAt: c.t0,
    fastWindowHours: s.fastWindowHours,
    slowWindowDays: s.slowWindowDays,
    signals: {
      replyAt: c.reply48 ? new Date(c.t0.getTime() + 3600_000) : null,
      photoAt: c.photo48 ? new Date(c.t0.getTime() + 3600_000) : null,
      agreedAt: c.agreed48 ? new Date(c.t0.getTime() + 3600_000) : null,
      visitAt: c.visitAt,
      saleAt: c.wonAt,
      proformaAt: c.proformaAt,
      lostAt: c.lostAt,
    },
  });
}

function statsAt(kept: Array<{ c: Chat; arm: string }>, now: Date): StatRow[] {
  const acc = new Map<string, StatRow>();
  for (const { c, arm } of kept) {
    const r = rewardsAt(c, now);
    const k = rewardContribution(
      { fastReward: r.fastReward, slowReward: r.slowReward, harmCount: 0 },
      discountWeight((now.getTime() - c.t0.getTime()) / DAY, s.halfLifeDays),
    );
    if (!k.observed) continue;
    for (const b of bucketKeys(bucketOf({ customerType: c.seg }))) {
      const id = `${arm}|${b.key}`;
      const row = acc.get(id) ?? {
        itemId: arm,
        bucketKey: b.key,
        bucketLevel: b.level,
        alpha: 1,
        beta: 1,
        chats: 0,
      };
      row.alpha += k.a;
      row.beta += k.b;
      row.chats++;
      acc.set(id, row);
    }
  }
  return [...acc.values()];
}

function counts(
  chats: Chat[],
  arm: (c: Chat) => string,
  label: string,
  end: Date,
): ArmCounts {
  const cs = chats.filter((c) => arm(c) === label);
  const rs = cs.map((c) => rewardsAt(c, end));
  const fs = rs.filter((r) => r.fastReward === 1).length;
  const ss = rs.filter((r) => r.slowReward === 1).length;
  return {
    itemId: label,
    label,
    chats: cs.length,
    fast: {
      successes: fs,
      decided: rs.filter((r) => r.fastReward != null).length,
      ...wilson(fs, cs.length),
    },
    slow: {
      successes: ss,
      decided: rs.filter((r) => r.slowReward != null).length,
      ...wilson(ss, cs.length),
      value: 0,
    },
    harms: 0,
    explored: 0,
    posteriorMean: null,
    paused: false,
  };
}

function run(chats: Chat[], g: (typeof GROUPS)[number], capPercent: number) {
  const end = new Date(
    Math.max(...chats.map((c) => c.t0.getTime())) + 40 * DAY,
  );
  const seen = { A: chats.filter((c) => g.armOf(c) === 'A').length, B: 0 };
  seen.B = chats.length - seen.A;
  const defaultArm = seen.A >= seen.B ? 'A' : 'B';
  const kept: Array<{ c: Chat; arm: string; explored: boolean; at: Date }> = [];
  let stats: StatRow[] = [];
  let statsDay = -1;
  for (const c of chats) {
    const day = Math.floor(c.t0.getTime() / DAY);
    if (day !== statsDay) {
      stats = statsAt(kept, new Date(day * DAY));
      statsDay = day;
    }
    const level = chooseLevel(
      stats,
      bucketKeys(bucketOf({ customerType: c.seg })),
      ['A', 'B'],
      s.minPerArm,
    );
    const rng = seededRng(`${c.id}:${g.id}`);
    const { probabilities, bestId } = servingProbabilities(level.arms, {
      cap: capPercent / 100,
      defaultId: defaultArm,
      rng,
    });
    const pick = pickByProbability(probabilities, ['A', 'B'], rng());
    if (pick === g.armOf(c))
      kept.push({ c, arm: pick, explored: pick !== bestId, at: c.t0 });
  }
  // What the chooser believed at the end, per customer type with enough kept chats.
  const finalStats = statsAt(kept, end);
  const believed = finalStats
    .filter((r) => r.bucketLevel === 2 || r.bucketKey === 'all')
    .map((r) => ({
      bucket: r.bucketKey,
      arm: r.itemId,
      chats: r.chats,
      mean:
        Math.round(
          posteriorMean({ id: r.itemId, alpha: r.alpha, beta: r.beta }) * 1000,
        ) / 1000,
    }));
  // How often the chooser served each arm, per quarter (kept chats only).
  const byQuarter: Record<string, { A: number; B: number; explored: number }> =
    {};
  for (const k of kept) {
    const q = `${k.at.getUTCFullYear()}-Q${Math.floor(k.at.getUTCMonth() / 3) + 1}`;
    byQuarter[q] ??= { A: 0, B: 0, explored: 0 };
    byQuarter[q][k.arm as 'A' | 'B']++;
    if (k.explored) byQuarter[q].explored++;
  }
  // Report on all logged chats (what the data says), overall and per customer type.
  const segs = [...new Set(chats.map((c) => c.seg))];
  const report = [
    { key: 'all', chats },
    ...segs.map((seg) => ({
      key: bucketKeys(bucketOf({ customerType: seg }))[2].key,
      chats: chats.filter((c) => c.seg === seg),
    })),
  ].map(({ key, chats: cs }) => {
    const arms = [counts(cs, g.armOf, 'A', end), counts(cs, g.armOf, 'B', end)];
    return {
      key,
      arms: arms.map((a) => ({
        label: a.label,
        chats: a.chats,
        fast: a.fast,
        slow: a.slow,
      })),
      verdict: verdictFor(arms, { minPerArm: s.minPerArm, bucketKey: key })
        .text,
    };
  });
  return {
    group: g.name,
    labels: g.labels,
    capPercent,
    chats: chats.length,
    observed: seen,
    defaultArm,
    kept: kept.length,
    keptByArm: {
      A: kept.filter((k) => k.arm === 'A').length,
      B: kept.filter((k) => k.arm === 'B').length,
    },
    exploredShare: kept.length
      ? Math.round(
          (kept.filter((k) => k.explored).length / kept.length) * 1000,
        ) / 1000
      : null,
    byQuarter,
    believed,
    report,
  };
}

const [, , path, cap] = process.argv;
if (!path) {
  console.error('usage: move-chooser-replay.ts <features.csv> [capPercent]');
  process.exit(1);
}
const chats = load(path);
const capPercent = cap ? Number(cap) : s.explorationCapPercent;
console.log(
  JSON.stringify(
    { capPercent, groups: GROUPS.map((g) => run(chats, g, capPercent)) },
    null,
    2,
  ),
);
