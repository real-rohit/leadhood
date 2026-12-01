import {
  normalizeBroadcastGap,
  randomBroadcastGapMs,
  firstProductImageUrl,
  broadcastChannelLimits,
  normalizeBroadcastVariants,
  assignShuffledVariantIndexes,
} from './broadcast-normalize.util.js';

describe('normalizeBroadcastGap', () => {
  it('swaps inverted min/max so crypto.randomInt cannot throw', () => {
    expect(normalizeBroadcastGap(30, 20)).toEqual({
      gapMinSeconds: 30,
      gapMaxSeconds: 30,
    });
  });

  it('clamps to 15–300', () => {
    expect(normalizeBroadcastGap(1, 999)).toEqual({
      gapMinSeconds: 15,
      gapMaxSeconds: 300,
    });
  });
});

describe('randomBroadcastGapMs', () => {
  it('stays inside the inclusive second range', () => {
    for (let i = 0; i < 20; i++) {
      const ms = randomBroadcastGapMs(20, 20);
      expect(ms).toBe(20_000);
    }
    for (let i = 0; i < 40; i++) {
      const ms = randomBroadcastGapMs(20, 30);
      expect(ms % 1000).toBe(0);
      expect(ms).toBeGreaterThanOrEqual(20_000);
      expect(ms).toBeLessThanOrEqual(30_000);
    }
  });
});

describe('firstProductImageUrl', () => {
  it('reads object thumbs', () => {
    expect(firstProductImageUrl([{ url: 'https://cdn/x.jpg' }])).toBe(
      'https://cdn/x.jpg',
    );
    expect(firstProductImageUrl(['https://cdn/y.jpg'])).toBe('https://cdn/y.jpg');
  });
});

describe('broadcastChannelLimits', () => {
  it('caps the day from this broadcast window and gap, not follow-up 100', () => {
    const limits = broadcastChannelLimits({
      startTime: '10:00',
      endTime: '18:00',
      gapMinSeconds: 20,
      gapMaxSeconds: 30,
    });
    expect(limits.minGapSeconds).toBe(20);
    expect(limits.maxPerHour).toBe(0);
    // 8h window / 20s gap = 1440
    expect(limits.maxPerDay).toBe(1440);
  });

  it('uses the user-set daily quota instead of window+gap room', () => {
    const limits = broadcastChannelLimits({
      startTime: '10:00',
      endTime: '18:00',
      gapMinSeconds: 20,
      gapMaxSeconds: 30,
      maxPerDay: 50,
    });
    expect(limits.maxPerDay).toBe(50);
  });
});

describe('normalizeBroadcastVariants', () => {
  it('keeps legacy string variants', () => {
    expect(normalizeBroadcastVariants(['Hello ', '', 'Hi'])).toEqual([
      { body: 'Hello', productId: null },
      { body: 'Hi', productId: null },
    ]);
  });

  it('reads body + one product per variant', () => {
    expect(
      normalizeBroadcastVariants([
        { body: 'Offer A', productId: 'prod-1' },
        { text: 'Offer B', productId: '  ' },
      ]),
    ).toEqual([
      { body: 'Offer A', productId: 'prod-1' },
      { body: 'Offer B', productId: null },
    ]);
  });

  it('falls back to the main message', () => {
    expect(normalizeBroadcastVariants([], 'Main copy')).toEqual([
      { body: 'Main copy', productId: null },
    ]);
  });
});

describe('assignShuffledVariantIndexes', () => {
  it('spreads variants evenly then shuffles', () => {
    const indexes = assignShuffledVariantIndexes(10, 3);
    expect(indexes).toHaveLength(10);
    expect(indexes.every((i) => i >= 0 && i < 3)).toBe(true);
    const counts = [0, 0, 0];
    for (const i of indexes) counts[i] += 1;
    expect(counts.sort((a, b) => a - b)).toEqual([3, 3, 4]);
  });

  it('returns empty for no recipients', () => {
    expect(assignShuffledVariantIndexes(0, 4)).toEqual([]);
  });
});
