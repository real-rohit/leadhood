import { inflateSync } from 'node:zlib';
import {
  cleanSegmentWords,
  dryRunOperationName,
  dryRunPng,
  dryRunSize,
  estimateVeoCostUsd,
  isDryRunOperation,
  isGeminiOperationName,
  isVeoModel,
  mergeSegmentWords,
  parseDryRunOperation,
  segmentHint,
  segmentOffsets,
  snapVeoSeconds,
  spendPreflight,
  spreadWordsEvenly,
  studioImageCostUsd,
  geminiImageCallCostUsd,
  geminiImageEstimateUsd,
  geminiImageRates,
  veoModelFromOperation,
  veoUsdPerSecond,
  WORD_HINT_MAX_CHARS,
} from './ai-studio-media.util.js';

describe('cleanSegmentWords', () => {
  it('drops rows that are not real words or times', () => {
    const out = cleanSegmentWords(
      [
        { w: 'hello', start: 0.1, end: 0.4 },
        { w: '', start: 0.5, end: 0.6 },
        { w: 'x', start: 'abc', end: 1 },
        { w: 'world', start: 0.5, end: 0.9 },
      ],
      10,
    );
    expect(out).toEqual([
      { w: 'hello', start: 0.1, end: 0.4 },
      { w: 'world', start: 0.5, end: 0.9 },
    ]);
  });

  it('never goes backwards and keeps words inside the piece', () => {
    const out = cleanSegmentWords(
      [
        { w: 'a', start: 2, end: 2.5 },
        { w: 'b', start: 1, end: 1.5 }, // backwards
        { w: 'c', start: 9.8, end: 14 }, // end past the piece
        { w: 'd', start: 30, end: 31 }, // made up
      ],
      10,
    );
    expect(out.map((w) => w.w)).toEqual(['a', 'c']);
    expect(out[1].end).toBe(10);
  });

  it('gives a word with end <= start a short length', () => {
    const [w] = cleanSegmentWords([{ w: 'a', start: 1, end: 1 }], 10);
    expect(w.end).toBeGreaterThan(w.start);
  });

  it('handles null input', () => {
    expect(cleanSegmentWords(null, 10)).toEqual([]);
  });
});

describe('mergeSegmentWords', () => {
  it('moves each piece onto the whole recording clock', () => {
    const out = mergeSegmentWords([
      {
        offsetSec: 0,
        durationSec: 60,
        words: [{ w: 'one', start: 59.5, end: 59.9 }],
      },
      {
        offsetSec: 60.02,
        durationSec: 30,
        words: [{ w: 'two', start: 0.2, end: 0.6 }],
      },
    ]);
    expect(out).toEqual([
      { w: 'one', start: 59.5, end: 59.9 },
      { w: 'two', start: 60.22, end: 60.62 },
    ]);
  });

  it('keeps starts ascending across pieces', () => {
    const out = mergeSegmentWords([
      {
        offsetSec: 0,
        durationSec: 60,
        words: [{ w: 'a', start: 59.9, end: 60 }],
      },
      {
        offsetSec: 59.5,
        durationSec: 30,
        words: [{ w: 'b', start: 0.1, end: 0.3 }],
      },
    ]);
    expect(out[1].start).toBeGreaterThanOrEqual(out[0].start);
    expect(out[1].end).toBeGreaterThan(out[1].start);
  });
});

describe('segmentOffsets', () => {
  it('adds up the measured piece lengths', () => {
    expect(segmentOffsets([60.02, 59.98, 12])).toEqual([0, 60.02, 120]);
  });
});

describe('segmentHint', () => {
  it('sends a normal script whole', () => {
    expect(segmentHint('hello world', 1, 3)).toBe('hello world');
    expect(segmentHint('', 0, 1)).toBe('');
  });

  it('cuts a very long script to the part a piece covers', () => {
    const long = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' ');
    const first = segmentHint(long, 0, 4);
    const last = segmentHint(long, 3, 4);
    expect(first.length).toBe(WORD_HINT_MAX_CHARS);
    expect(last.length).toBe(WORD_HINT_MAX_CHARS);
    expect(first).toContain(' w100 ');
    expect(first).not.toContain(' w2900 ');
    expect(last).toContain(' w2900 ');
    expect(last).not.toContain(' w100 ');
  });
});

describe('spreadWordsEvenly', () => {
  it('spreads the script over the recording', () => {
    const out = spreadWordsEvenly('one two three four', 8);
    expect(out.map((w) => w.w)).toEqual(['one', 'two', 'three', 'four']);
    expect(out[0].start).toBe(0);
    expect(out[3].end).toBeLessThanOrEqual(8);
    for (let i = 1; i < out.length; i += 1)
      expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].end);
  });

  it('returns nothing for an empty script', () => {
    expect(spreadWordsEvenly('  ', 10)).toEqual([]);
  });
});

describe('Veo helpers', () => {
  it('snaps to a length Veo accepts', () => {
    expect(snapVeoSeconds(5)).toBe(4);
    expect(snapVeoSeconds(5.5)).toBe(6);
    expect(snapVeoSeconds(20)).toBe(8);
    expect(snapVeoSeconds(Number.NaN)).toBe(6);
  });

  it('prices fast models lower', () => {
    expect(veoUsdPerSecond('veo-3.1-lite-generate-preview')).toBe(0.05);
    expect(veoUsdPerSecond('veo-3.1-fast-generate-preview')).toBe(0.1);
    expect(veoUsdPerSecond('veo-3.1-generate-preview')).toBe(0.4);
    expect(estimateVeoCostUsd(6, 'veo-3.1-fast-generate-preview')).toBe(0.6);
  });

  it('knows a Veo model id and a Gemini operation name', () => {
    expect(isVeoModel('veo-3.1-fast-generate-preview')).toBe(true);
    expect(isVeoModel('gemini-2.5-flash')).toBe(false);
    expect(isVeoModel('veo-3/../x')).toBe(false);
    expect(
      isGeminiOperationName(
        'models/veo-3.1-fast-generate-preview/operations/abc123',
      ),
    ).toBe(true);
    expect(isGeminiOperationName('operations/abc')).toBe(true);
    expect(isGeminiOperationName('https://evil.example/x')).toBe(false);
    expect(
      veoModelFromOperation(
        'models/veo-3.1-fast-generate-preview/operations/abc',
      ),
    ).toBe('veo-3.1-fast-generate-preview');
    expect(veoModelFromOperation('operations/abc')).toBeNull();
  });
});

describe('dry run', () => {
  it('round-trips the operation name', () => {
    const name = dryRunOperationName('veo', '9:16', 6, 'a marble slab');
    expect(isDryRunOperation(name)).toBe(true);
    expect(parseDryRunOperation(name)).toMatchObject({
      kind: 'veo',
      aspect: '9:16',
      seconds: 6,
    });
    expect(dryRunOperationName('veo', '9:16', 6, 'a marble slab')).toBe(name);
    expect(isDryRunOperation('models/veo/operations/x')).toBe(false);
    expect(parseDryRunOperation('dry-run/nope')).toBeNull();
  });

  it('makes a valid PNG in the asked shape, the same every time', () => {
    const png = dryRunPng('9:16', 'seed');
    const { width, height } = dryRunSize('9:16');
    expect(png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(png.readUInt32BE(16)).toBe(width);
    expect(png.readUInt32BE(20)).toBe(height);
    const idatLength = png.readUInt32BE(33);
    const raw = inflateSync(png.subarray(41, 41 + idatLength));
    expect(raw.length).toBe((1 + width * 3) * height);
    expect(dryRunPng('9:16', 'seed').equals(png)).toBe(true);
    expect(dryRunPng('9:16', 'other').equals(png)).toBe(false);
  });
});

describe('studioImageCostUsd', () => {
  it('uses token prices, else the flat price', () => {
    expect(studioImageCostUsd('gemini-2.5-flash-image', 100, 1290)).toBeCloseTo(
      0.03873,
      5,
    );
    // No token counts: the model's per-picture estimate, never free.
    expect(studioImageCostUsd('gemini-2.5-flash-image', 0, 0)).toBe(0.0392);
    expect(studioImageCostUsd('gemini-3-pro-image', 0, 0)).toBe(0.1434);
  });

  it('prices each image model at its own rate (3.1 Flash is not 2.5 Flash)', () => {
    // 1120 image tokens: 3.1 Flash $60 / 1M, Pro $120 / 1M.
    expect(studioImageCostUsd('gemini-3.1-flash-image-preview', 0, 1120)).toBeCloseTo(0.0672, 6);
    expect(studioImageCostUsd('gemini-3-pro-image-preview', 0, 1120)).toBeCloseTo(0.1344, 6);
    expect(geminiImageRates('gemini-3.1-flash-image').imageOut).toBe(60);
    // An unknown image model gets the dearest (Pro) prices.
    expect(geminiImageRates('gemini-9-image-x').imageOut).toBe(120);
  });

  it('charges thinking tokens (Gemini 3 image models) at the text rate', () => {
    const without = studioImageCostUsd('gemini-3-pro-image', 1000, 1120);
    const withThoughts = studioImageCostUsd('gemini-3-pro-image', 1000, 1120, 500);
    expect(withThoughts - without).toBeCloseTo(0.006, 6); // 500 x $12 / 1M
  });

  it('a refused picture is billed for its input and text tokens only', () => {
    expect(
      geminiImageCallCostUsd('gemini-2.5-flash-image', { promptTokens: 1000, completionTokens: 20 }, false),
    ).toBeCloseTo((1000 * 0.3 + 20 * 2.5) / 1e6, 8);
    expect(
      geminiImageCallCostUsd('gemini-2.5-flash-image', { promptTokens: 1000, completionTokens: 1290 }, true),
    ).toBeCloseTo((1000 * 0.3 + 1290 * 30) / 1e6, 8);
  });

  it('the estimate shown before a picture is not below what a normal picture costs', () => {
    for (const m of ['gemini-2.5-flash-image', 'gemini-3.1-flash-image-preview', 'gemini-3-pro-image-preview']) {
      const r = geminiImageRates(m);
      const typical = studioImageCostUsd(m, 1500, r.tokensPerImage, /2\.5/.test(m) ? 0 : 500);
      expect(geminiImageEstimateUsd(m)).toBeGreaterThanOrEqual(typical - 1e-9);
    }
    expect(geminiImageEstimateUsd('gemini-3-pro-image', '4K')).toBeGreaterThan(geminiImageEstimateUsd('gemini-3-pro-image'));
  });
});

describe('spendPreflight', () => {
  const base = {
    spentTodayUsd: 0,
    spentThisMonthUsd: 0,
    serviceSpentTodayUsd: 0,
  };

  it('lets a job through when no cap is set', () => {
    expect(spendPreflight({ ...base, estimateUsd: 100 })).toBeNull();
  });

  it('refuses when the estimate would cross the day cap', () => {
    expect(
      spendPreflight({
        ...base,
        estimateUsd: 0.9,
        dailyCapUsd: 5,
        spentTodayUsd: 4.5,
      }),
    ).toEqual({
      scope: 'day',
      capUsd: 5,
      spentUsd: 4.5,
      estimateUsd: 0.9,
    });
    expect(
      spendPreflight({
        ...base,
        estimateUsd: 0.5,
        dailyCapUsd: 5,
        spentTodayUsd: 4.5,
      }),
    ).toBeNull();
  });

  it('checks the month cap and the service cap too', () => {
    expect(
      spendPreflight({
        ...base,
        estimateUsd: 1,
        monthlyCapUsd: 20,
        spentThisMonthUsd: 19.5,
      })?.scope,
    ).toBe('month');
    expect(
      spendPreflight({
        ...base,
        estimateUsd: 1,
        serviceCapUsd: 2,
        serviceSpentTodayUsd: 1.5,
        service: 'video_scripts',
      })?.scope,
    ).toBe('video_scripts');
  });

  it('treats a bad estimate as zero', () => {
    expect(
      spendPreflight({
        ...base,
        estimateUsd: Number.NaN,
        dailyCapUsd: 5,
        spentTodayUsd: 4.9,
      }),
    ).toBeNull();
  });
});
