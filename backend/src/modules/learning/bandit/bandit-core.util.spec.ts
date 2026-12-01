import {
  bestArm,
  bucketKeys,
  bucketLabel,
  bucketOf,
  chooseLevel,
  decideRewards,
  discountWeight,
  effectOf,
  pickByProbability,
  rewardContribution,
  sampleBeta,
  seededRng,
  servingProbabilities,
  shouldPause,
  twoProportionZ,
  verdictFor,
  wilson,
  type StatRow,
} from './bandit-core.util.js';
import {
  HARM_PENALTY,
  MOVE_CHOOSER_DEFAULTS,
  resolveMoveChooserSettings,
  type ArmCounts,
} from './move-chooser.types.js';

const arm = (id: string, alpha = 1, beta = 1) => ({ id, alpha, beta });

describe('move chooser core: sampling', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = seededRng('conv-1:group-1');
    const b = seededRng('conv-1:group-1');
    const c = seededRng('conv-2:group-1');
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
    for (const x of xs) expect(x).toBeGreaterThanOrEqual(0);
    for (const x of xs) expect(x).toBeLessThan(1);
  });

  it('Beta draws centre on alpha / (alpha + beta)', () => {
    const rng = seededRng('beta');
    let sum = 0;
    for (let i = 0; i < 4000; i++) sum += sampleBeta(8, 2, rng);
    expect(sum / 4000).toBeCloseTo(0.8, 1);
  });

  it('with no evidence the default gets 1 − cap and the others share the cap', () => {
    const { probabilities, bestId } = servingProbabilities(
      [arm('a'), arm('b'), arm('c')],
      { cap: 0.1, defaultId: 'b', rng: seededRng('x') },
    );
    expect(bestId).toBe('b');
    expect(probabilities.b).toBeCloseTo(0.9, 3);
    expect(probabilities.a + probabilities.c).toBeCloseTo(0.1, 3);
  });

  it('strong evidence: plain Thompson sampling, which already explores less than the cap', () => {
    const { probabilities, bestId } = servingProbabilities(
      [arm('a', 60, 40), arm('b', 20, 80)],
      { cap: 0.1, rng: seededRng('y') },
    );
    expect(bestId).toBe('a');
    expect(probabilities.a).toBeGreaterThan(0.99);
  });

  it('cap 0 never explores; serving probabilities add up to 1', () => {
    const p0 = servingProbabilities([arm('a', 3, 2), arm('b', 2, 3)], {
      cap: 0,
      rng: seededRng('z'),
    }).probabilities;
    expect(p0.a).toBe(1);
    expect(p0.b).toBe(0);
    const p = servingProbabilities([arm('a', 3, 3), arm('b', 4, 3), arm('c')], {
      cap: 0.2,
      rng: seededRng('w'),
    }).probabilities;
    expect(Object.values(p).reduce((s, v) => s + v, 0)).toBeCloseTo(1, 3);
  });

  it('exploration cap: over many conversations about 10% get the non-default approach', () => {
    let other = 0;
    const n = 3000;
    for (let i = 0; i < n; i++) {
      const rng = seededRng(`conv-${i}:g`);
      const { probabilities } = servingProbabilities([arm('a'), arm('b')], {
        cap: 0.1,
        defaultId: 'a',
        rng,
      });
      if (pickByProbability(probabilities, ['a', 'b'], rng()) === 'b') other++;
    }
    expect(other / n).toBeGreaterThan(0.07);
    expect(other / n).toBeLessThan(0.13);
  });

  it('ties go to the default; pickByProbability walks the order', () => {
    expect(bestArm([arm('a'), arm('b')], 'b')).toBe('b');
    expect(bestArm([arm('a', 2, 1), arm('b')], 'b')).toBe('a');
    expect(pickByProbability({ a: 0.25, b: 0.75 }, ['a', 'b'], 0.2)).toBe('a');
    expect(pickByProbability({ a: 0.25, b: 0.75 }, ['a', 'b'], 0.3)).toBe('b');
    expect(pickByProbability({ a: 0, b: 1 }, ['a', 'b'], 0)).toBe('b');
  });
});

describe('move chooser core: buckets', () => {
  const b = bucketOf({
    customerType: 'Home Buyer',
    productFamily: 'Granite',
    stage: 'New',
    channel: 'whatsapp',
  });
  const keys = bucketKeys(b);
  const stat = (
    itemId: string,
    key: string,
    chats: number,
    alpha = 5,
    beta = 5,
  ): StatRow => ({
    itemId,
    bucketKey: key,
    bucketLevel: keys.find((k) => k.key === key)!.level,
    alpha,
    beta,
    chats,
  });

  it('keys go from narrow to all chats', () => {
    expect(keys.map((k) => k.level)).toEqual([0, 1, 2, 3]);
    expect(keys[2].key).toBe('customerType=home buyer');
    expect(keys[3].key).toBe('all');
    expect(bucketLabel(keys[1].key)).toBe('home buyer · granite');
    expect(bucketLabel('all')).toBe('all chats');
  });

  it('uses the narrowest bucket where every approach has enough chats, else falls back', () => {
    const stats = [
      stat('a', keys[0].key, 3),
      stat('b', keys[0].key, 30),
      stat('a', keys[2].key, 25, 20, 7),
      stat('b', keys[2].key, 40, 10, 32),
      stat('a', 'all', 90),
      stat('b', 'all', 90),
    ];
    const lv = chooseLevel(stats, keys, ['a', 'b'], 20);
    expect(lv.level).toBe(2);
    expect(lv.arms.find((x) => x.id === 'a')!.alpha).toBe(20);
    expect(chooseLevel(stats, keys, ['a', 'b'], 200).key).toBe('all');
    // No stats at all: the all-chats bucket with the flat prior.
    const none = chooseLevel([], keys, ['a', 'b'], 20);
    expect(none.key).toBe('all');
    expect(none.arms).toEqual([arm('a'), arm('b')]);
  });
});

describe('move chooser core: rewards', () => {
  const t0 = new Date('2026-11-01T10:00:00Z');
  const h = (n: number) => new Date(t0.getTime() + n * 3600_000);
  const base = { chosenAt: t0, fastWindowHours: 48, slowWindowDays: 30 };

  it('pending until the window ends; then 0', () => {
    const r = decideRewards({ ...base, now: h(5), signals: {} });
    expect(r.fastReward).toBeNull();
    expect(r.slowReward).toBeNull();
    const later = decideRewards({ ...base, now: h(24 * 40), signals: {} });
    expect(later.fastReward).toBe(0);
    expect(later.slowReward).toBe(0);
  });

  it('fast: reply, answer, photo or agreed within 48 hours', () => {
    const r = decideRewards({
      ...base,
      now: h(5),
      signals: { replyAt: h(1), photoAt: h(2) },
    });
    expect(r.fastReward).toBe(1);
    expect(r.fastSignals).toEqual({
      replied: true,
      answered: false,
      photo: true,
      agreed: false,
    });
    const late = decideRewards({
      ...base,
      now: h(100),
      signals: { replyAt: h(60) },
    });
    expect(late.fastReward).toBe(0);
  });

  it('slow: sale beats quote beats visit; lost closes it as 0; value from the sale', () => {
    const r = decideRewards({
      ...base,
      now: h(10),
      signals: {
        visitAt: h(3),
        proformaAt: h(4),
        proformaValue: 50000,
        saleAt: h(8),
        saleValue: 64000,
      },
    });
    expect([r.slowReward, r.slowKind, r.slowValue]).toEqual([1, 'sale', 64000]);
    const q = decideRewards({
      ...base,
      now: h(10),
      signals: { proformaAt: h(4), proformaValue: 50000 },
    });
    expect([q.slowKind, q.slowValue]).toEqual(['proforma', 50000]);
    const lost = decideRewards({
      ...base,
      now: h(10),
      signals: { lostAt: h(9) },
    });
    expect([lost.slowReward, lost.slowKind]).toEqual([0, 'lost']);
  });

  it('a late outcome updates the same choice (pure: same data → same answer)', () => {
    const before = decideRewards({
      ...base,
      now: h(24 * 5),
      signals: { replyAt: h(1) },
    });
    expect(before.slowReward).toBeNull();
    const after = decideRewards({
      ...base,
      now: h(24 * 12),
      signals: { replyAt: h(1), visitAt: h(24 * 11) },
    });
    expect(after.slowReward).toBe(1);
    expect(
      decideRewards({
        ...base,
        now: h(24 * 12),
        signals: { replyAt: h(1), visitAt: h(24 * 11) },
      }),
    ).toEqual(after);
  });

  it('a chat that got another approach stops counting at that moment', () => {
    const r = decideRewards({
      ...base,
      endAt: h(2),
      now: h(10),
      signals: { replyAt: h(3), visitAt: h(5) },
    });
    expect(r.fastReward).toBe(0);
    expect(r.slowReward).toBe(0);
  });

  it('harms count strongly against an arm, and pause after the threshold', () => {
    const r = decideRewards({
      ...base,
      now: h(2),
      signals: { replyAt: h(1), guardHits: 1, handoffs: 1 },
    });
    expect(r.harmCount).toBe(2);
    expect(r.harmKinds).toEqual({ hard_limit: 1, handoff: 1 });
    const k = rewardContribution(
      { fastReward: 1, slowReward: 1, harmCount: 1 },
      1,
    );
    expect(k).toEqual({
      a: 0,
      b: HARM_PENALTY,
      weight: HARM_PENALTY,
      observed: true,
    });
    expect(effectOf({ slowReward: 1, harmCount: 1 })).toBe('hurt');
    expect(effectOf({ slowReward: 1, harmCount: 0 })).toBe('helped');
    expect(effectOf({ slowReward: 0, harmCount: 0 })).toBeNull();
    expect(shouldPause(2, 3)).toBe(false);
    expect(shouldPause(3, 3)).toBe(true);
  });

  it('fast and slow weights; old evidence is discounted by the half-life', () => {
    const k = rewardContribution(
      { fastReward: 1, slowReward: 0, harmCount: 0 },
      1,
    );
    expect(k.a).toBeCloseTo(0.3);
    expect(k.b).toBeCloseTo(0.7);
    expect(
      rewardContribution(
        { fastReward: null, slowReward: null, harmCount: 0 },
        1,
      ).observed,
    ).toBe(false);
    expect(discountWeight(0, 60)).toBe(1);
    expect(discountWeight(60, 60)).toBeCloseTo(0.5);
    expect(discountWeight(120, 60)).toBeCloseTo(0.25);
  });
});

describe('move chooser core: report', () => {
  const counts = (
    label: string,
    slowS: number,
    slowN: number,
    fastS = 0,
    fastN = 0,
  ): ArmCounts => ({
    itemId: `item-${label}`,
    label,
    chats: Math.max(slowN, fastN),
    fast: { successes: fastS, decided: fastN, ...wilson(fastS, fastN) },
    slow: {
      successes: slowS,
      decided: slowN,
      ...wilson(slowS, slowN),
      value: 0,
    },
    harms: 0,
    explored: 0,
    posteriorMean: null,
    paused: false,
  });

  it('a verdict in plain words only when the data supports one', () => {
    const v = verdictFor([counts('A', 14, 76), counts('B', 31, 80)], {
      minPerArm: 20,
      bucketKey: 'customerType=home buyer',
    });
    expect(v.kind).toBe('better');
    expect(v.winnerLabel).toBe('B');
    expect(v.text).toBe(
      'B is doing better for home buyer: 31 of 80 vs 14 of 76 reached a visit, quote or sale.',
    );
    expect(v.text).not.toMatch(/because|caused|causes/i);
  });

  it('not enough data: too few chats, or a difference within noise', () => {
    expect(
      verdictFor([counts('A', 2, 10), counts('B', 8, 10)], {
        minPerArm: 20,
        bucketKey: 'all',
      }).text,
    ).toBe('Not enough data yet for all chats.');
    expect(
      verdictFor([counts('A', 20, 60), counts('B', 24, 60)], {
        minPerArm: 20,
        bucketKey: 'all',
      }).kind,
    ).toBe('not_enough_data');
    // A lucky handful does not win, even past |z| ≥ 1.96 (seen in the Stone eXpert replay).
    expect(
      verdictFor([counts('A', 3, 45), counts('B', 18, 953)], {
        minPerArm: 20,
        bucketKey: 'all',
      }).kind,
    ).toBe('not_enough_data');
  });

  it('falls back to the fast result when the slow one cannot be judged yet', () => {
    const v = verdictFor(
      [counts('A', 0, 5, 20, 60), counts('B', 1, 5, 42, 60)],
      { minPerArm: 20, bucketKey: 'all' },
    );
    expect(v.metric).toBe('fast');
    expect(v.text).toBe(
      'B is doing better overall: 42 of 60 vs 20 of 60 replied or took a next step.',
    );
  });

  it('Wilson interval and z statistic', () => {
    const w = wilson(31, 80);
    expect(w.rate).toBeCloseTo(0.388, 3);
    expect(w.low!).toBeLessThan(w.rate!);
    expect(w.high!).toBeGreaterThan(w.rate!);
    expect(wilson(0, 0).rate).toBeNull();
    expect(twoProportionZ(31, 80, 14, 76)).toBeGreaterThan(1.96);
  });
});

describe('move chooser settings', () => {
  it('off by default with a 10% exploration cap; values are clamped', () => {
    expect(resolveMoveChooserSettings(undefined)).toEqual(
      MOVE_CHOOSER_DEFAULTS,
    );
    expect(MOVE_CHOOSER_DEFAULTS.enabled).toBe(false);
    expect(MOVE_CHOOSER_DEFAULTS.explorationCapPercent).toBe(10);
    const s = resolveMoveChooserSettings({
      enabled: 'yes',
      explorationCapPercent: 90,
      halfLifeDays: 1,
    });
    expect(s.enabled).toBe(false);
    expect(s.explorationCapPercent).toBe(50);
    expect(s.halfLifeDays).toBe(7);
  });
});
