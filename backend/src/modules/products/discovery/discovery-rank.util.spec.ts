import { buildLexicon, understandQuery, type CatalogLexicon } from './discovery-intent.util';
import { colorMatchLevel, rankCandidates, type DiscoveryCandidate } from './discovery-rank.util';
import {
  DEFAULT_PRODUCT_DISCOVERY,
  resolveProductDiscoverySettings,
  type ProductDiscoverySettings,
} from './product-discovery-settings.util';
import { GENERIC_QUERY_WORDS } from '../similar-product-query.util';

let n = 0;
const p = (name: string, categoryName: string, basePrice: number, color: string | null, tags: string[] = []): DiscoveryCandidate => ({
  id: `p${++n}`,
  name,
  categoryName,
  basePrice,
  unit: 'sqft',
  color,
  description: null,
  profileText: '',
  tags,
  hasPhoto: true,
});

const catalog: DiscoveryCandidate[] = [
  p('P White (Normal Granite - Block SRS 1/02)', 'Normal Granite', 60, 'White', ['white granite', 'flooring']),
  p('Ice White (Normal Granite - Block SRS 1/04)', 'Normal Granite', 80, 'White', ['white granite', 'flooring']),
  p('markino black (Normal Granite - Block 63b)', 'Normal Granite', 80, 'Black', ['black granite']),
  p('Majestic Black (Normal Granite - Block SRS 1/01)', 'Normal Granite', 82, 'Black', ['black granite']),
  p('Perletto Sisilya (Italian Marble - Block 12/1871)', 'Italian marble', 250, 'Beige', ['beige marble', 'flooring']),
  p('moon Grey (Italian Marble - Block 3/1401)', 'Italian marble', 315, 'Grey', ['grey marble', 'flooring']),
  p('Statuario (Italian Marble - Block 8/1677)', 'Italian marble', 695, 'White', ['white marble', 'gold veins', 'wall cladding']),
  p('Statuario (Italian Marble - Block 1/1266)', 'Italian marble', 650, 'White', ['white marble', 'gold veins']),
  p('Black sea (Italian marble - Block Bms 125)', 'Italian marble', 337, 'Black', ['black marble']),
  p('Alaska White (Alaska Granite - Block 11/1799)', 'Alaska granite', 190, 'White', ['white granite']),
  p('Alaska Gold (Alaska Granite - Block 11/1800)', 'Alaska granite', 240, 'Gold', ['gold granite']),
  p('venatino white (Indian Marble - Block 5/1504)', 'Indian Marble', 95, 'White', ['white marble']),
];

const lexicon: CatalogLexicon = buildLexicon(
  [...catalog, { name: 'Blue placeholder', color: 'Blue' }],
  ['Italian marble', 'Alaska granite', 'Normal Granite', 'Granite Marble', 'Indian Marble'].map((name) => ({ name, aliases: name === 'Indian Marble' ? ['indian'] : [] })),
);

function run(
  args: { query?: string; category?: string; color?: string; memoryHints?: string[] },
  price: any = null,
  over: Partial<ProductDiscoverySettings> = {},
  meaning: Record<string, number> = {},
) {
  const settings = { ...DEFAULT_PRODUCT_DISCOVERY, ...over };
  const intent = understandQuery(args, lexicon, {
    synonyms: settings.synonyms,
    colorPolicy: settings.colorPolicy,
    genericWords: GENERIC_QUERY_WORDS,
  });
  const result = rankCandidates({
    catalog,
    intent,
    meaningById: new Map(Object.entries(meaning)),
    price,
    exclude: [],
    preferredIds: [],
    settings,
    knownColors: lexicon.colors,
    clusterOf: lexicon.clusterOf,
  });
  return { intent, result, cats: new Set(result.items.map((i) => i.categoryName)) };
}

describe('product discovery ranking', () => {
  it('Italian marble with cheapest stays in Italian marble (Rajan Mago, 2026-11-11)', () => {
    const { result, cats } = run({ query: 'Italian marble' }, { cheapest: true });
    expect([...cats]).toEqual(['Italian marble']);
    expect(result.items[0].name).toContain('Perletto');
    expect(result.outcome).toBe('choice_met');
  });

  it('the category argument alone also holds under cheapest', () => {
    const { cats } = run({ category: 'Italian marble' }, { cheapest: true });
    expect([...cats]).toEqual(['Italian marble']);
  });

  it('budget below the material stays in the material and reports the gap', () => {
    const { result, cats } = run({ query: 'Italian marble' }, { maxPrice: 100, unit: 'sqft' });
    expect([...cats]).toEqual(['Italian marble']);
    expect(result.outcome).toBe('budget_nearest');
    expect(result.nearestPrice).toBe(250);
    expect(result.items[0].overBudget).toBe(true);
  });

  it('the owner can allow a cheaper material when the budget does not fit', () => {
    const { result, cats } = run({ query: 'Italian marble' }, { maxPrice: 100, unit: 'sqft' }, { budgetFallback: 'cheaper_category' });
    expect(result.outcome).toBe('budget_other_category');
    expect(cats.has('Italian marble')).toBe(false);
  });

  it('budget without a named material searches everything', () => {
    const { result, cats } = run({}, { maxPrice: 100, unit: 'sqft' });
    expect(cats.has('Normal Granite')).toBe(true);
    expect(cats.has('Indian Marble')).toBe(true);
    expect(result.items[0].basePrice).toBe(95);
  });

  it('colour and material together: black marble is never black granite', () => {
    const { result, intent } = run({ query: 'black marble' });
    expect(intent.colors).toEqual(['black']);
    expect(result.items.map((i) => i.name)).toEqual([expect.stringContaining('Black sea')]);
  });

  it('Hinglish colour words work', () => {
    expect(run({ query: 'kala granite' }).result.items.every((i) => i.color === 'Black')).toBe(true);
  });

  it('a colour the material lacks stays in the material and says so', () => {
    const { result, cats } = run({ query: 'gold marble', category: 'Indian Marble' });
    expect(result.outcome).toBe('choice_relaxed');
    expect([...cats]).toEqual(['Indian Marble']);
  });

  it('a named stone returns its lots, with typos', () => {
    for (const query of ['Statuario', 'statuaryo', 'Statuario italian']) {
      const { result } = run({ query });
      expect(result.outcome).toBe('exact_name');
      expect(result.items).toHaveLength(2);
    }
  });

  it('a stone name holding a colour word is the stone, not the colour', () => {
    const { result } = run({ query: 'Black Sea' });
    expect(result.outcome).toBe('exact_name');
    expect(result.items[0].name).toContain('Black sea');
  });

  it('a block number finds that lot', () => {
    const { result } = run({ query: '3/1401' });
    expect(result.outcome).toBe('exact_code');
    expect(result.items[0].name).toContain('moon Grey');
  });

  it('marble alone is the marble family', () => {
    const { cats } = run({ query: 'marble' });
    expect(cats.has('Normal Granite')).toBe(false);
    expect(cats.has('Italian marble')).toBe(true);
    expect(cats.has('Indian Marble')).toBe(true);
  });

  it('use words rank by what suits, and a browse shows the price range', () => {
    const flooring = run({ query: 'flooring' }).result;
    expect(flooring.items.length).toBeGreaterThan(0);
    expect(flooring.items.every((i) => i.tags.includes('flooring'))).toBe(true);
    const browse = run({ query: 'Italian marble' }).result.items.slice(0, 3).map((i) => Number(i.basePrice));
    expect(Math.max(...browse) - Math.min(...browse)).toBeGreaterThan(100);
  });

  it('a name we do not have is labelled closest, or refused when the owner says so', () => {
    const meaning = { [catalog[6].id]: 0.5 };
    expect(run({ query: 'Makrana' }, null, {}, meaning).result.outcome).toBe('closest');
    const refused = run({ query: 'Makrana' }, null, { noMatchAction: 'say_not_available' }, meaning).result;
    expect(refused.outcome).toBe('no_match');
    expect(refused.items).toHaveLength(0);
  });

  it('org synonyms and hidden categories apply', () => {
    const synonyms = [{ term: 'imported', means: 'Italian marble' }];
    expect([...run({ query: 'imported' }, null, { synonyms }).cats]).toEqual(['Italian marble']);
    expect(run({ query: 'white' }, null, { hiddenCategories: ['Alaska granite'] }).cats.has('Alaska granite')).toBe(false);
  });

  it('prefer policy keeps the named material first but allows others', () => {
    const { result, cats } = run({ query: 'Italian' }, null, { categoryPolicy: 'prefer', browseOrder: 'cheapest' });
    expect(cats.size).toBeGreaterThan(1);
    expect(result.items.length).toBeGreaterThan(5);
  });

  it('an unknown extra word never erases a material the catalog has', () => {
    const { result, cats } = run({ query: 'imported Italian marble' });
    expect([...cats]).toEqual(['Italian marble']);
    expect(result.items.length).toBeGreaterThan(0);
  });

  it('a short word in a name never matches a longer asked word', () => {
    expect(run({ query: 'Moonstone K' }).result.items.every((i) => !i.name.startsWith('K'))).toBe(true);
  });

  it('heavier typos on long names still find the stone', () => {
    expect(run({ query: 'satvario' }).result.outcome).toBe('exact_name');
  });

  it('a colour in the name beats a wrong catalog colour', () => {
    const fendi = { ...catalog[6], id: 'fendi', name: 'Fendi blue (Italian Marble - Block 1)', color: 'White', tags: [] };
    expect(colorMatchLevel(fendi, 'white', lexicon.colors)).toBe(1);
    expect(colorMatchLevel(fendi, 'blue', lexicon.colors)).toBe(2);
  });

  it('settings are clamped and bad values fall back', () => {
    const s = resolveProductDiscoverySettings({ nameWeight: 900, categoryPolicy: 'x', photoAiCandidates: 1, synonyms: [{ term: 'A', means: 'b' }, { term: 'a', means: 'c' }, { term: '', means: 'd' }] });
    expect(s.nameWeight).toBe(100);
    expect(s.categoryPolicy).toBe('strict');
    expect(s.photoAiCandidates).toBe(4);
    expect(s.synonyms).toEqual([{ term: 'a', means: 'b' }]);
  });

  describe('any business', () => {
    const item = (name: string, categoryName: string, basePrice: number, color: string | null = null, tags: string[] = []): DiscoveryCandidate => ({
      id: `x${++n}`, name, categoryName, basePrice, unit: null, color, description: null, profileText: '', tags, hasPhoto: false,
    });
    const salon = [
      item('Hair Spa', 'Hair', 1200, null, ['hair care', 'relaxing']),
      item('Keratin Treatment', 'Hair', 4500, null, ['smooth hair', 'frizz']),
      item('Hair Cut', 'Hair', 400),
      item('Classic Facial', 'Skin', 900, null, ['glow', 'face']),
      item('Gold Facial', 'Skin', 1800, null, ['glow', 'face']),
      item('Bridal Makeup', 'Makeup', 15000, null, ['wedding', 'bride']),
    ];
    const furniture = [
      item('Oslo Sofa (3 seater)', 'Sofas', 32000, 'Grey', ['grey sofa', 'living room']),
      item('Oslo Sofa (2 seater)', 'Sofas', 24000, 'Grey', ['grey sofa', 'living room']),
      item('Milan Sofa', 'Sofas', 41000, 'Beige', ['beige sofa', 'leather']),
      item('Teak Bed King', 'Beds', 52000, 'Brown', ['brown bed', 'bedroom']),
      item('White Study Table', 'Tables', 9000, 'White', ['white table', 'study']),
    ];
    function search(rows: DiscoveryCandidate[], cats: string[], q: string, price: any = null) {
      const lex = buildLexicon(rows, cats.map((name) => ({ name, aliases: [] })));
      const intent = understandQuery({ query: q }, lex, { synonyms: [], colorPolicy: 'strict', genericWords: GENERIC_QUERY_WORDS });
      return rankCandidates({ catalog: rows, intent, meaningById: new Map(), price, exclude: [], preferredIds: [], settings: DEFAULT_PRODUCT_DISCOVERY, knownColors: lex.colors, clusterOf: lex.clusterOf });
    }
    const salonCats = ['Hair', 'Skin', 'Makeup'];
    const furnitureCats = ['Sofas', 'Beds', 'Tables'];

    it('services are found by name, typo and use', () => {
      expect(search(salon, salonCats, 'hair spa').items[0].name).toBe('Hair Spa');
      expect(search(salon, salonCats, 'keratine treatment').items[0].name).toBe('Keratin Treatment');
      expect(search(salon, salonCats, 'makeup for wedding').items[0].name).toBe('Bridal Makeup');
    });

    it('a service category and budget stay together', () => {
      const r = search(salon, salonCats, 'facial', { maxPrice: 1000 });
      expect(r.items.map((i) => i.name)).toEqual(['Classic Facial']);
    });

    it('a service we do not offer is reported honestly', () => {
      expect(['closest', 'no_match']).toContain(search(salon, salonCats, 'nail extension').outcome);
    });

    it('furniture: category, colour and model names', () => {
      expect(search(furniture, furnitureCats, 'grey sofa').items.every((i) => i.color === 'Grey')).toBe(true);
      expect(search(furniture, furnitureCats, 'oslo').outcome).toBe('exact_name');
      expect(search(furniture, furnitureCats, 'white sofa').outcome).toBe('choice_relaxed');
      expect(search(furniture, furnitureCats, 'bed', { cheapest: true }).items[0].name).toContain('Teak');
    });
  });
});
