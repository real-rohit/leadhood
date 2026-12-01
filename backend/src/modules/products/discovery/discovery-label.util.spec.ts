import {
  accuracyFromLabels,
  accuracyOf,
  compareRuns,
  detectDrops,
  expectedAnswer,
  gridScore,
  judge,
  patchDiff,
  rankOf,
  settingsGrid,
  type LabelledCase,
  type WeekPoint,
} from './discovery-label.util';
import { DEFAULT_PRODUCT_DISCOVERY } from './product-discovery-settings.util';
import { buildLexicon } from './discovery-intent.util';
import { catalogHealth, renameSpelling } from './catalog-health.util';

describe('label meaning', () => {
  it('turns a verdict into the expected answer', () => {
    expect(expectedAnswer({ verdict: 'right', shownIds: ['a', 'b'] })).toEqual({
      productId: 'a',
      empty: false,
    });
    expect(
      expectedAnswer({
        verdict: 'wrong_product',
        correctProductId: 'c',
        shownIds: ['a'],
      }),
    ).toEqual({ productId: 'c', empty: false });
    expect(expectedAnswer({ verdict: 'not_have', shownIds: ['a'] })).toEqual({
      productId: null,
      empty: true,
    });
    expect(expectedAnswer({ verdict: 'not_product', shownIds: [] })).toEqual({
      productId: null,
      empty: true,
    });
    expect(rankOf(['a', 'b', 'c'], 'c')).toBe(3);
    expect(rankOf(['a'], 'z')).toBe(0);
  });

  it('judges top-1 / top-3, empty answers and lots of the same item', () => {
    expect(judge({ productId: 'c', empty: false }, ['a', 'b', 'c'])).toEqual({
      top1: false,
      top3: true,
      rank: 3,
    });
    expect(judge({ productId: null, empty: true }, [])).toMatchObject({
      top1: true,
    });
    expect(judge({ productId: null, empty: true }, ['a'])).toMatchObject({
      top1: false,
      top3: false,
    });
    const sameItem = (id: string) => (id === 'lot2' ? 'lot1' : id);
    expect(
      judge({ productId: 'lot1', empty: false }, ['lot2'], sameItem),
    ).toMatchObject({ top1: true });
  });

  it('computes accuracy from labels with counts', () => {
    const acc = accuracyFromLabels([
      {
        id: '1',
        kind: 'photo',
        verdict: 'right',
        correctProductId: 'a',
        shownIds: ['a', 'b'],
      },
      {
        id: '2',
        kind: 'photo',
        verdict: 'wrong_product',
        correctProductId: 'b',
        shownIds: ['a', 'b'],
      },
      {
        id: '3',
        kind: 'photo',
        verdict: 'wrong_product',
        correctProductId: 'z',
        shownIds: ['a', 'b'],
      },
      {
        id: '4',
        kind: 'photo',
        verdict: 'not_product',
        correctProductId: null,
        shownIds: [],
      },
      {
        id: '5',
        kind: 'text',
        verdict: 'right',
        correctProductId: 'a',
        shownIds: ['a'],
      },
      {
        id: '6',
        kind: 'text',
        verdict: 'not_have',
        correctProductId: null,
        shownIds: ['a'],
      },
    ]);
    expect(acc.photo).toEqual({
      labelled: 4,
      top1: 2,
      top3: 3,
      top1Pct: 50,
      top3Pct: 75,
    });
    expect(acc.text).toEqual({ labelled: 2, right: 1, wrong: 1, rightPct: 50 });
    expect(acc.overall).toEqual({ labelled: 6, right: 3, rightPct: 50 });
    expect(accuracyOf([], new Map()).overall.rightPct).toBeNull();
  });

  it('compares two runs and calls a change worse when more broke than got fixed', () => {
    const cases: LabelledCase[] = [
      {
        id: '1',
        kind: 'text',
        verdict: 'right',
        expected: { productId: 'a', empty: false },
      },
      {
        id: '2',
        kind: 'text',
        verdict: 'right',
        expected: { productId: 'b', empty: false },
      },
      {
        id: '3',
        kind: 'photo',
        verdict: 'not_have',
        expected: { productId: null, empty: true },
      },
    ];
    const before = new Map([
      ['1', ['a']],
      ['2', ['b']],
      ['3', ['x']],
    ]);
    const after = new Map([
      ['1', ['x']],
      ['2', ['x']],
      ['3', []],
    ]);
    const c = compareRuns(cases, before, after);
    expect(c.broke).toEqual(['1', '2']);
    expect(c.fixed).toEqual(['3']);
    expect(c.worse).toBe(true);
    expect(compareRuns(cases, after, before).worse).toBe(false);
  });
});

describe('settings grid', () => {
  it('only tries the knobs the labelled set can judge', () => {
    expect(
      settingsGrid({ photo: true, text: false, aiCheck: false }),
    ).toHaveLength(3);
    expect(
      settingsGrid({ photo: true, text: false, aiCheck: true }),
    ).toHaveLength(9);
    expect(
      settingsGrid({ photo: false, text: true, aiCheck: true }),
    ).toHaveLength(9);
    expect(
      settingsGrid({ photo: true, text: true, aiCheck: true }),
    ).toHaveLength(81);
  });

  it('keeps only the keys that change and prefers fewer changes on a tie', () => {
    expect(
      patchDiff(DEFAULT_PRODUCT_DISCOVERY, {
        photoStrictness: 'balanced',
        textStrictness: 'strict',
      }),
    ).toEqual({ textStrictness: 'strict' });
    const acc = accuracyOf([], new Map());
    expect(gridScore(acc, 0)).toBeGreaterThan(gridScore(acc, 2));
  });
});

describe('drop detection', () => {
  const w = (
    weekStart: string,
    searches: number,
    zero: number,
    labelled: number,
    right: number,
  ): WeekPoint => ({
    weekStart,
    searches,
    zeroResults: zero,
    zeroResultPct: searches ? (zero / searches) * 100 : null,
    labelled,
    right,
    rightPct: labelled ? (right / labelled) * 100 : null,
  });
  it('alerts on an accuracy or found-something drop against earlier weeks', () => {
    const weeks = [
      w('2026-11-09', 40, 16, 10, 6),
      w('2026-11-02', 40, 4, 10, 9),
      w('2026-10-26', 40, 4, 10, 9),
    ];
    const drops = detectDrops(weeks, 10);
    expect(drops.map((d) => d.metric).sort()).toEqual(['accuracy', 'found']);
    expect(drops.find((d) => d.metric === 'accuracy')).toMatchObject({
      now: 60,
      before: 90,
    });
  });
  it('stays quiet with too little data or a small change', () => {
    expect(
      detectDrops(
        [
          w('2026-11-09', 40, 4, 10, 8),
          w('2026-11-02', 40, 4, 10, 9),
          w('2026-10-26', 40, 4, 10, 9),
        ],
        15,
      ),
    ).toEqual([]);
    expect(
      detectDrops(
        [
          w('2026-11-09', 5, 5, 2, 0),
          w('2026-11-02', 40, 4, 10, 9),
          w('2026-10-26', 40, 4, 10, 9),
        ],
        10,
      ),
    ).toEqual([]);
    expect(detectDrops([w('2026-11-09', 40, 30, 10, 0)], 10)).toEqual([]);
  });
});

describe('catalog health', () => {
  const row = (
    id: string,
    name: string,
    categoryName: string,
    extra: Partial<Parameters<typeof catalogHealth>[0][number]> = {},
  ) => ({
    id,
    name,
    categoryName,
    basePrice: 100,
    color: 'Blue',
    hasPhoto: true,
    hasTextVector: true,
    hasPhotoVector: true,
    hasProfile: true,
    ...extra,
  });
  const rows = [
    row('1', 'Fendi Blue (Italian Marble - Block 1)', 'Italian marble'),
    row('2', 'Fendi Blue (Italian Marble - Block 2)', 'Italian marble'),
    row('3', 'Fandi Blue (Italian Marble - Block 3)', 'Italian marble', {
      basePrice: 0,
    }),
    row('4', 'Bulgari (Italian Marble - Block 4)', 'Italian marble', {
      color: null,
      hasTextVector: false,
    }),
    row('5', 'Bulgariya (Italian Marble - Block 5)', 'Italian marble', {
      hasPhoto: false,
      hasPhotoVector: false,
    }),
    row('6', 'Alaska White (Indian Marble - Block 6)', 'Indian Marble'),
  ];
  const lexicon = buildLexicon(
    rows,
    ['Italian marble', 'Indian Marble', 'Alaska granite'].map((name) => ({
      name,
      aliases: [],
    })),
  );

  it('counts what makes items hard to find', () => {
    const h = catalogHealth(rows, lexicon);
    const count = Object.fromEntries(h.issues.map((i) => [i.key, i.count]));
    expect(count).toMatchObject({
      no_price: 1,
      no_photo: 1,
      no_colour: 1,
      no_text_vector: 1,
      no_photo_vector: 0,
    });
  });

  it('finds spellings of one item to merge, keeping the most used one', () => {
    const h = catalogHealth(rows, lexicon);
    const fendi = h.spelling.find((c) => c.keep === 'Fendi Blue');
    expect(fendi?.others).toEqual([{ name: 'Fandi Blue', count: 1 }]);
    expect(
      h.spelling.some((c) =>
        [c.keep, ...c.others.map((o) => o.name)].includes('Bulgariya'),
      ),
    ).toBe(true);
  });

  it('flags a name that points at another category', () => {
    const h = catalogHealth(rows, lexicon);
    expect(h.wrongCategory).toEqual([
      expect.objectContaining({
        id: '6',
        suggested: 'Alaska granite',
        categoryName: 'Indian Marble',
      }),
    ]);
  });

  it('renames one spelling inside a full product name', () => {
    expect(
      renameSpelling(
        'Fandi Blue (Italian Marble - Block 3)',
        'Fandi Blue',
        'Fendi Blue',
      ),
    ).toBe('Fendi Blue (Italian Marble - Block 3)');
    expect(renameSpelling('Other', 'Fandi Blue', 'Fendi Blue')).toBe('Other');
  });
});
