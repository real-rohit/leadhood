import { buildLexicon } from './discovery-intent.util';
import {
  applyFieldFilters,
  applyPinRules,
  applyStockAndPrice,
  normalizeFieldValue,
  readFieldFilters,
  rulesForQuery,
  stockState,
} from './discovery-controls.util';
import { runTextSearch, photoCandidates } from './discovery-pipeline.util';
import type {
  DiscoveryCandidate,
  ScoredCandidate,
} from './discovery-rank.util';
import {
  DEFAULT_PRODUCT_DISCOVERY,
  activePinRules,
  resolveProductDiscoverySettings,
  settingsForCategories,
} from './product-discovery-settings.util';

const ID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let n = 0;
const p = (
  name: string,
  categoryName: string,
  basePrice: number | null,
  fields: Record<string, string> = {},
  stockStatus: unknown = null,
): DiscoveryCandidate => ({
  id: ID(++n),
  name,
  categoryName,
  basePrice,
  unit: 'sqft',
  color: null,
  description: null,
  profileText: '',
  tags: [],
  hasPhoto: true,
  fields,
  stockStatus,
});

const catalog = [
  p('Statuario (Italian Marble - Block 1)', 'Italian marble', 650, {
    slab_thickness: '18 mm',
    finish: 'Polished',
  }),
  p('Statuario (Italian Marble - Block 2)', 'Italian marble', 690, {
    slab_thickness: '20mm',
    finish: 'Honed',
  }),
  p(
    'Perlato (Italian Marble - Block 3)',
    'Italian marble',
    300,
    { slab_thickness: '18mm', finish: 'polished' },
    'out of stock',
  ),
  p('Rajnagar (Indian Marble - Block 4)', 'Indian Marble', null, {
    slab_thickness: '18mm',
  }),
  p(
    'Black Galaxy (Granite - Block 5)',
    'Granite',
    120,
    { brand: 'Galaxy Stones' },
    12,
  ),
];
const lexicon = buildLexicon(
  catalog,
  ['Italian marble', 'Indian Marble', 'Granite'].map((name) => ({
    name,
    aliases: [],
  })),
);
const scored = (c: DiscoveryCandidate, score = 10): ScoredCandidate => ({
  ...c,
  score,
  keyword: 0,
  meaning: 0,
  why: [],
});

describe('discovery controls', () => {
  it('normalizes field values without case, spaces or trailing zeros', () => {
    expect(normalizeFieldValue('18 MM')).toBe('18mm');
    expect(normalizeFieldValue('2.0')).toBe('2');
    expect(normalizeFieldValue('High Gloss')).toBe('highgloss');
  });

  it('reads stock in any common form and leaves unknown values alone', () => {
    expect(stockState('In Stock')).toBe(true);
    expect(stockState('out_of_stock')).toBe(false);
    expect(stockState(0)).toBe(false);
    expect(stockState('12')).toBe(true);
    expect(stockState('call us')).toBeNull();
    expect(stockState(undefined)).toBeNull();
  });

  it('reads searchable field values from the catalog itself, across two words', () => {
    const f = readFieldFilters('need 18 mm polished statuario', catalog, [
      'slab_thickness',
      'finish',
    ]);
    expect(f.map((x) => `${x.field}=${x.value}`).sort()).toEqual([
      'finish=polished',
      'slab_thickness=18mm',
    ]);
    expect(readFieldFilters('25mm', catalog, ['slab_thickness'])).toEqual([]);
    expect(readFieldFilters('18mm', catalog, [])).toEqual([]);
  });

  it('keeps only items with every named value', () => {
    const f = readFieldFilters('18mm polished', catalog, [
      'slab_thickness',
      'finish',
    ]);
    expect(applyFieldFilters(catalog, f).map((c) => c.name)).toEqual([
      'Statuario (Italian Marble - Block 1)',
      'Perlato (Italian Marble - Block 3)',
    ]);
  });

  it('hides unpriced items and out-of-stock items only when asked', () => {
    expect(
      applyStockAndPrice(catalog, {
        unpricedItems: 'show',
        inStockOnly: false,
      }),
    ).toHaveLength(5);
    expect(
      applyStockAndPrice(catalog, {
        unpricedItems: 'hide',
        inStockOnly: false,
      }).map((c) => c.name),
    ).not.toContain('Rajnagar (Indian Marble - Block 4)');
    const inStock = applyStockAndPrice(catalog, {
      unpricedItems: 'show',
      inStockOnly: true,
    }).map((c) => c.name);
    expect(inStock).not.toContain('Perlato (Italian Marble - Block 3)');
    // No stock field = not hidden.
    expect(inStock).toContain('Statuario (Italian Marble - Block 1)');
  });

  it('applies a rule only when its whole term is asked and it has not expired', () => {
    const rules = [
      {
        term: 'white marble',
        productId: ID(1),
        action: 'pin' as const,
        expiresAt: null,
      },
      {
        term: 'marble',
        productId: ID(2),
        action: 'hide' as const,
        expiresAt: '2020-01-01T00:00:00.000Z',
      },
    ];
    expect(
      rulesForQuery('white marble for floor', rules).map((r) => r.productId),
    ).toEqual([ID(1)]);
    expect(rulesForQuery('white', rules)).toEqual([]);
    expect(activePinRules(rules, new Date('2019-12-31'))).toHaveLength(2);
  });

  it('pins a product first (even when the ranking missed it) and hides another', () => {
    const items = [scored(catalog[1], 50), scored(catalog[0], 40)];
    const out = applyPinRules(
      items,
      [
        { term: 'x', productId: catalog[4].id, action: 'pin', expiresAt: null },
        {
          term: 'x',
          productId: catalog[1].id,
          action: 'hide',
          expiresAt: null,
        },
      ],
      new Map(catalog.map((c) => [c.id, c])),
    );
    expect(out.items.map((c) => c.id)).toEqual([catalog[4].id, catalog[0].id]);
    expect(out.items[0].why).toContain('pinned');
    expect(out.hidden).toEqual([catalog[1].id]);
  });
});

describe('settings for merchant controls', () => {
  it('keeps only valid rules, fields and overrides', () => {
    const s = resolveProductDiscoverySettings({
      pinRules: [
        {
          term: ' White Marble ',
          productId: ID(1),
          action: 'pin',
          expiresAt: '2030-01-01',
        },
        { term: 'x', productId: 'not-a-uuid', action: 'pin' },
        { term: 'white marble', productId: ID(1), action: 'hide' },
      ],
      searchableFields: ['Slab Thickness', 'finish', ''],
      categoryOverrides: [
        {
          category: 'Granite',
          browseOrder: 'cheapest',
          photoStrictness: 'nope',
        },
        { category: 'Empty' },
      ],
      unpricedItems: 'price_on_request',
      photoCheckModel: 'gemini-2.5-flash-lite',
      spellingModel: 'bad model name!',
      alertDropPoints: 99,
    });
    expect(s.pinRules).toEqual([
      {
        term: 'white marble',
        productId: ID(1),
        action: 'pin',
        expiresAt: '2030-01-01T00:00:00.000Z',
      },
    ]);
    expect(s.searchableFields).toEqual(['slab_thickness', 'finish']);
    expect(s.categoryOverrides).toEqual([
      { category: 'Granite', browseOrder: 'cheapest' },
    ]);
    expect(s.unpricedItems).toBe('price_on_request');
    expect(s.photoCheckModel).toBe('gemini-2.5-flash-lite');
    expect(s.spellingModel).toBe('');
    expect(s.alertDropPoints).toBe(50);
  });

  it('uses a category override only when that one category is asked', () => {
    const s = {
      ...DEFAULT_PRODUCT_DISCOVERY,
      categoryOverrides: [
        { category: 'Granite', browseOrder: 'cheapest' as const },
      ],
    };
    expect(settingsForCategories(s, ['granite']).browseOrder).toBe('cheapest');
    expect(
      settingsForCategories(s, ['Granite', 'Italian marble']).browseOrder,
    ).toBe('balanced');
    expect(settingsForCategories(s, []).browseOrder).toBe('balanced');
  });
});

describe('pipeline with merchant controls', () => {
  const run = (
    query: string,
    over: Partial<typeof DEFAULT_PRODUCT_DISCOVERY> = {},
  ) =>
    runTextSearch({
      search: {
        query,
        category: '',
        color: '',
        memoryHints: [],
        preferredProductIds: [],
        price: null,
        exclude: [],
        hasImages: false,
      },
      rows: catalog,
      lexicon,
      settings: { ...DEFAULT_PRODUCT_DISCOVERY, ...over },
      meaningById: new Map(),
    });

  it('filters "18mm polished italian marble" by the searchable fields', () => {
    const r = run('18mm polished italian marble', {
      searchableFields: ['slab_thickness', 'finish'],
    });
    expect(r.fieldFilters).toHaveLength(2);
    expect(r.pool.map((c) => c.name).sort()).toEqual([
      'Perlato (Italian Marble - Block 3)',
      'Statuario (Italian Marble - Block 1)',
    ]);
  });

  it('ignores a field value no item has instead of emptying the search', () => {
    const r = run('italian marble', { searchableFields: ['slab_thickness'] });
    expect(r.fieldFilters).toEqual([]);
    expect(r.pool.length).toBeGreaterThan(1);
  });

  it('pins and hides by query term in the live pipeline', () => {
    const pinned = run('italian marble', {
      pinRules: [
        {
          term: 'italian marble',
          productId: catalog[2].id,
          action: 'pin',
          expiresAt: null,
        },
      ],
    });
    expect(pinned.pool[0].id).toBe(catalog[2].id);
    expect(pinned.pinned).toEqual([catalog[2].id]);
    const hidden = run('statuario', {
      pinRules: [
        {
          term: 'statuario',
          productId: catalog[0].id,
          action: 'hide',
          expiresAt: null,
        },
      ],
    });
    expect(hidden.pool.map((c) => c.id)).not.toContain(catalog[0].id);
  });

  it('asks the spelling help only for unknown words and retries with the names it read', () => {
    const first = run('sttuario');
    // "sttuario" is close enough to be read by the phonetic match already, or else it goes to the AI.
    if (first.ranked.outcome === 'exact_name')
      expect(first.spellingWords).toEqual([]);
    const unknown = run('kalapatthar');
    expect(unknown.spellingWords).toEqual(['kalapatthar']);
    const retried = runTextSearch({
      search: {
        query: 'kalapatthar',
        category: '',
        color: '',
        memoryHints: [],
        preferredProductIds: [],
        price: null,
        exclude: [],
        hasImages: false,
      },
      rows: catalog,
      lexicon,
      settings: DEFAULT_PRODUCT_DISCOVERY,
      meaningById: new Map(),
      spelledNames: ['Black Galaxy'],
    });
    expect(retried.spelledAs).toEqual({
      asked: 'kalapatthar',
      names: ['Black Galaxy'],
    });
    expect(retried.pool[0].name).toContain('Black Galaxy');
  });
});

describe('photo candidates', () => {
  const hits = [
    { productId: catalog[0].id, distance: 0.3 },
    { productId: catalog[2].id, distance: 0.45 },
    { productId: catalog[4].id, distance: 0.58 },
  ];
  it('applies photo strictness, stock rules and per-category strictness in memory', () => {
    const base = { ...DEFAULT_PRODUCT_DISCOVERY };
    expect(
      photoCandidates({
        hits,
        rows: catalog,
        categories: [],
        settings: base,
      }).map((m) => m.id),
    ).toEqual([catalog[0].id, catalog[2].id]);
    expect(
      photoCandidates({
        hits,
        rows: catalog,
        categories: [],
        settings: { ...base, photoStrictness: 'loose' },
      }),
    ).toHaveLength(3);
    expect(
      photoCandidates({
        hits,
        rows: catalog,
        categories: [],
        settings: { ...base, inStockOnly: true },
      }).map((m) => m.id),
    ).toEqual([catalog[0].id]);
    const strictGranite = {
      ...base,
      photoStrictness: 'loose' as const,
      categoryOverrides: [
        { category: 'Granite', photoStrictness: 'strict' as const },
      ],
    };
    expect(
      photoCandidates({
        hits,
        rows: catalog,
        categories: ['Granite'],
        settings: strictGranite,
      }),
    ).toEqual([]);
  });
});
