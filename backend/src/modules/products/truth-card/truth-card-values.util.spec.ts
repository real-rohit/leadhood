import { TRUTH_CARD_PRESETS } from './truth-card-presets.js';
import {
  applyIncoming,
  buildIndexLine,
  canConfirmTruth,
  defsForCategory,
  isUsable,
  normalizeValue,
  parseLengthMm,
  readFeedValue,
  searchFactLines,
  summarizeCard,
} from './truth-card-values.util.js';
import { parseVisionReading, buildVisionSchema, estimateLotCostUsd } from './truth-card-vision.util.js';
import type { AttrDef, StoredFact } from './truth-card.types.js';

const stone = TRUTH_CARD_PRESETS.natural_stone.defs.map((d) => ({ ...d, categoryId: null })) as AttrDef[];
const def = (k: string) => stone.find((d) => d.key === k)!;
const opts = { reviewBelow: 0.7 };

/** A real Stone eXpert feed row (metadata keys as the EasyStone sync writes them). */
const META = {
  color: 'White',
  price: 219,
  finish: 'Polish',
  has_offer: false,
  show_price: true,
  block_name: '5/211',
  slab_height: 38,
  slab_length: 123,
  total_slabs: 38,
  category_name: 'Alaska Granite',
  stock_status: 'available',
  slab_dimension: null,
  slab_thickness: '3 cm',
};

describe('truth card: feed mapping', () => {
  it('reads thickness in every way the feed writes it', () => {
    expect(parseLengthMm('18 mm')).toBe(18);
    expect(parseLengthMm('16mm')).toBe(16);
    expect(parseLengthMm('2 cm')).toBe(20);
    expect(parseLengthMm('3 cm')).toBe(30);
    expect(parseLengthMm('18')).toBe(18);
    expect(parseLengthMm('2')).toBe(20); // bare small number = cm
    expect(parseLengthMm('17-18mm')).toBe(18);
    expect(parseLengthMm(null)).toBeNull();
  });

  it('maps a real feed row onto the stone attributes', () => {
    const v = (k: string) => readFeedValue(def(k), META, { basePrice: '219.00' });
    expect(v('stone_type')).toBe('granite'); // "Alaska Granite" names one allowed value
    expect(v('base_colour')).toBe('white');
    expect(v('finish')).toBe('polished'); // synonym
    expect(v('thickness_mm')).toBe(30);
    expect(v('slab_size')).toBe('123 x 38'); // from length / height when the dimension is empty
    expect(v('pieces')).toBe(38);
    expect(v('stock_status')).toBe('available');
    expect(v('price')).toBe(219);
    expect(v('price_on_request')).toBe(false);
    expect(v('origin')).toBeNull(); // "Alaska" is a trade family, not a country
  });

  it('marks price on request when the feed hides the price or has none', () => {
    expect(readFeedValue(def('price_on_request'), { show_price: false, price: 300 })).toBe(true);
    expect(readFeedValue(def('price_on_request'), { show_price: 'false', price: 300 })).toBe(true);
    expect(readFeedValue(def('price_on_request'), { show_price: true, price: null }, { basePrice: '0.00' })).toBe(true);
    expect(readFeedValue(def('price'), { price: 0 })).toBeNull();
  });

  it('reads sizes as written and origin from the category', () => {
    expect(readFeedValue(def('slab_size'), { slab_dimension: '104 X 58 inches' })).toBe('104 x 58 in');
    expect(readFeedValue(def('slab_size'), { slab_dimension: 'nullxnull' })).toBeNull();
    expect(readFeedValue(def('origin'), { category_name: 'Italian Marble' })).toBe('italy');
    expect(readFeedValue(def('stone_type'), { category_name: 'Italian marble' })).toBe('marble');
    // Two allowed values named: not known (left to the photo reader).
    expect(readFeedValue(def('stone_type'), { category_name: 'Granite Marble' })).toBeNull();
  });
});

describe('truth card: allowed-list enforcement', () => {
  it('keeps only allowed values, with synonyms and case folded', () => {
    expect(normalizeValue(def('base_colour'), 'Gray')).toBe('grey');
    expect(normalizeValue(def('base_colour'), 'WHITE')).toBe('white');
    expect(normalizeValue(def('base_colour'), 'Exotic')).toBeNull();
    expect(normalizeValue(def('base_colour'), 'unknown')).toBeNull();
    expect(normalizeValue(def('vein_colour'), ['Gold', 'grey', 'purple', 'gold'])).toEqual(['gold', 'grey']);
    expect(normalizeValue(def('vein_colour'), ['none', 'gold'])).toEqual(['gold']);
    expect(normalizeValue(def('finish'), 'Epoxy : clear plant')).toBe('epoxy');
    expect(normalizeValue(def('finish'), 'test')).toBeNull();
    expect(normalizeValue(def('thickness_mm'), 'abc')).toBeNull();
    expect(normalizeValue(def('other_names'), 'Statuario, statuario , Calacatta')).toEqual(['Statuario', 'Calacatta']);
  });

  it('drops photo-reader values outside the list and keeps the rest', () => {
    const r = parseVisionReading(stone, {
      same_product_in_all_photos: true,
      photos: [{ index: 0, kind: 'full_slab', shows_product: true }],
      attributes: {
        base_colour: { value: 'purple', confidence: 0.9 },
        vein_style: { value: 'linear', confidence: 0.85 },
        vein_colour: { values: ['gold', 'silver'], confidence: 0.8 },
        tone: { value: 'unknown', confidence: 0.2 },
      },
    });
    expect(r.values.find((v) => v.key === 'base_colour')).toBeUndefined();
    expect(r.dropped.map((d) => d.key)).toEqual(expect.arrayContaining(['base_colour', 'vein_colour']));
    expect(r.values.find((v) => v.key === 'vein_style')).toEqual({ key: 'vein_style', value: 'linear', confidence: 0.85 });
    expect(r.values.find((v) => v.key === 'vein_colour')?.value).toEqual(['gold']);
    expect(r.values.find((v) => v.key === 'tone')).toBeUndefined();
    expect(r.photoKinds).toEqual([{ index: 0, kind: 'full_slab', showsProduct: true }]);
  });

  it('trusts readings less when the photos show different items', () => {
    const r = parseVisionReading(stone, {
      same_product_in_all_photos: false,
      attributes: { lightness: { value: 'light', confidence: 0.9 } },
    });
    expect(r.values[0].confidence).toBeCloseTo(0.54);
  });

  it('puts each allowed list in the model schema as an enum', () => {
    const s = buildVisionSchema(stone, 3, def('photo_kinds').allowedValues);
    expect(s.properties.attributes.properties.vein_style.properties.value.enum).toContain('brecciated');
    expect(s.properties.attributes.properties.vein_style.properties.value.enum).toContain('unknown');
    expect(s.properties.attributes.properties.vein_colour.properties.values.items.enum).toContain('gold');
    // Feed-only facts are never asked from the photos.
    expect(s.properties.attributes.properties.price).toBeUndefined();
    expect(s.properties.attributes.properties.thickness_mm).toBeUndefined();
    expect(estimateLotCostUsd('gemini-3.5-flash', 6)).toBeGreaterThan(0);
    expect(estimateLotCostUsd('gemini-3.5-flash', 0)).toBe(0);
  });
});

describe('truth card: standing rules', () => {
  const confirmed: StoredFact = {
    attrKey: 'base_colour',
    value: 'beige',
    standing: 'confirmed',
    confidence: 1,
    reviewStatus: 'none',
    confirmedById: 'u1',
  };

  it('never lets the AI overwrite a person-confirmed value', () => {
    const next = applyIncoming(confirmed, 'base_colour', { kind: 'ai', value: 'white', confidence: 0.99, sourceDetail: 'gemini' }, opts)!;
    expect(next.value).toBe('beige');
    expect(next.standing).toBe('confirmed');
    expect(next.aiValue).toBe('white'); // kept for the accuracy check
    expect(next.reviewStatus).toBe('none');
  });

  it('never lets the feed overwrite a person-confirmed value; a different feed value goes to review once', () => {
    const next = applyIncoming(confirmed, 'base_colour', { kind: 'feed', value: 'white', sourceDetail: 'color' }, opts)!;
    expect(next.value).toBe('beige');
    expect(next.standing).toBe('confirmed');
    expect(next.suggestedValue).toBe('white');
    expect(next.reviewReason).toBe('conflict');
    expect(applyIncoming(next, 'base_colour', { kind: 'feed', value: 'white', sourceDetail: 'color' }, opts)).toBeNull();
    expect(applyIncoming(confirmed, 'base_colour', { kind: 'feed', value: 'beige', sourceDetail: 'color' }, opts)).toBeNull();
  });

  it('owner / admin confirm at once; staff only suggest', () => {
    const ai: StoredFact = { attrKey: 'tone', value: 'warm', standing: 'ai', confidence: 0.5, reviewStatus: 'pending', reviewReason: 'low_confidence' };
    const byAdmin = applyIncoming(ai, 'tone', { kind: 'person', value: 'cool', userId: 'admin', canConfirm: true, via: 'web' }, opts)!;
    expect(byAdmin).toMatchObject({ value: 'cool', standing: 'confirmed', confirmedById: 'admin', reviewStatus: 'resolved' });
    const byStaff = applyIncoming(ai, 'tone', { kind: 'person', value: 'cool', userId: 'agent', canConfirm: false, via: 'app' }, opts)!;
    expect(byStaff).toMatchObject({ value: 'warm', standing: 'ai', suggestedValue: 'cool', suggestedById: 'agent', reviewStatus: 'pending', reviewReason: 'staff_suggestion' });
    expect(canConfirmTruth('owner')).toBe(true);
    expect(canConfirmTruth('ADMIN')).toBe(true);
    expect(canConfirmTruth('agent')).toBe(false);
    expect(canConfirmTruth('manager')).toBe(false);
  });

  it('sends low-confidence AI reads to review and keeps confident ones', () => {
    const low = applyIncoming(null, 'tone', { kind: 'ai', value: 'warm', confidence: 0.4, sourceDetail: 'g' }, opts)!;
    expect(low).toMatchObject({ standing: 'ai', reviewStatus: 'pending', reviewReason: 'low_confidence' });
    expect(isUsable(low, 0.7)).toBe(false);
    const high = applyIncoming(null, 'tone', { kind: 'ai', value: 'warm', confidence: 0.9, sourceDetail: 'g' }, opts)!;
    expect(high).toMatchObject({ standing: 'ai', reviewStatus: 'none' });
    expect(isUsable(high, 0.7)).toBe(true);
  });

  it('keeps the feed value when a confident photo read disagrees, and asks a person', () => {
    const feed: StoredFact = { attrKey: 'base_colour', value: 'white', standing: 'feed', confidence: 1, reviewStatus: 'none' };
    const next = applyIncoming(feed, 'base_colour', { kind: 'ai', value: 'beige', confidence: 0.9, sourceDetail: 'g' }, opts)!;
    expect(next).toMatchObject({ value: 'white', standing: 'feed', suggestedValue: 'beige', reviewReason: 'conflict', reviewStatus: 'pending' });
    // Dismissed by a person → the same read does not reopen it.
    const dismissed = { ...next, reviewStatus: 'resolved' as const };
    const again = applyIncoming(dismissed, 'base_colour', { kind: 'ai', value: 'beige', confidence: 0.95, sourceDetail: 'g' }, opts)!;
    expect(again.reviewStatus).toBe('resolved');
    // A low-confidence disagreement is only noted.
    const quiet = applyIncoming(feed, 'base_colour', { kind: 'ai', value: 'beige', confidence: 0.5, sourceDetail: 'g' }, opts)!;
    expect(quiet.reviewStatus).toBe('none');
    expect(quiet.aiValue).toBe('beige');
  });

  it('a new feed value replaces an AI value and settles its review', () => {
    const ai: StoredFact = { attrKey: 'base_colour', value: 'cream', standing: 'ai', confidence: 0.5, reviewStatus: 'pending', reviewReason: 'low_confidence' };
    const next = applyIncoming(ai, 'base_colour', { kind: 'feed', value: 'white', sourceDetail: 'color' }, opts)!;
    expect(next).toMatchObject({ value: 'white', standing: 'feed', aiValue: 'cream', reviewStatus: 'resolved' });
    // A silent feed keeps what is there.
    expect(applyIncoming(ai, 'base_colour', { kind: 'feed', value: null, sourceDetail: 'color' }, opts)).toBeNull();
  });
});

describe('truth card: summary, filters, index and search lines', () => {
  const facts = new Map<string, StoredFact>([
    ['stone_type', { attrKey: 'stone_type', value: 'marble', standing: 'feed', confidence: 1, reviewStatus: 'none' }],
    ['family', { attrKey: 'family', value: 'italian marble', standing: 'feed', confidence: 1, reviewStatus: 'none' }],
    ['base_colour', { attrKey: 'base_colour', value: 'white', standing: 'confirmed', confidence: 1, reviewStatus: 'none' }],
    ['vein_colour', { attrKey: 'vein_colour', value: ['grey'], standing: 'ai', confidence: 0.85, reviewStatus: 'none' }],
    ['vein_style', { attrKey: 'vein_style', value: 'linear', standing: 'ai', confidence: 0.9, reviewStatus: 'none' }],
    ['tone', { attrKey: 'tone', value: 'warm', standing: 'ai', confidence: 0.4, reviewStatus: 'pending', reviewReason: 'low_confidence' }],
    ['thickness_mm', { attrKey: 'thickness_mm', value: 18, standing: 'feed', confidence: 1, reviewStatus: 'none' }],
    ['pieces', { attrKey: 'pieces', value: 90, standing: 'feed', confidence: 1, reviewStatus: 'none' }],
    ['price', { attrKey: 'price', value: 325, standing: 'feed', confidence: 1, reviewStatus: 'none' }],
    ['price_on_request', { attrKey: 'price_on_request', value: false, standing: 'feed', confidence: 1, reviewStatus: 'none' }],
  ]);

  it('summarizes only usable facts for SQL filters', () => {
    const s = summarizeCard(stone, facts, 0.7);
    expect(s.facets).toMatchObject({ stone_type: 'marble', base_colour: 'white', vein_style: 'linear' });
    expect(s.facets.tone).toBeUndefined(); // low confidence: not a filter value
    expect(s.measures).toMatchObject({ thickness_mm: 18, pieces: 90, price: 325 });
    expect(s).toMatchObject({ priceAmount: 325, priceOnRequest: false, inStock: true, status: 'needs_review' });
  });

  it('writes one compact index line', () => {
    const s = summarizeCard(stone, facts, 0.7);
    const line = buildIndexLine('Statuario (Italian Marble - Block 3/1371)', stone, facts, s, { reviewBelow: 0.7, currency: 'INR', unit: 'sqft' });
    expect(line).toBe('Statuario (Italian Marble - Block 3/1371) | marble | italian marble | white | vein colour grey | linear | 18 mm | ₹325/sqft | 90 pcs');
  });

  it('gives discriminative search lines (no price, stock or unsure values)', () => {
    const lines = searchFactLines(stone, facts, 0.7).map((l) => `${l.label}: ${l.value}`);
    expect(lines).toEqual([
      'Stone type: marble',
      'Family: italian marble',
      'Base colour: white',
      'Vein colour: grey',
      'Vein style: linear',
      'Thickness: 18 mm',
    ]);
  });

  it('takes a category\'s own definition over the org-wide one', () => {
    const all = [
      { ...def('base_colour'), categoryId: null },
      { ...def('base_colour'), categoryId: 'c1', allowedValues: ['red'] },
      { ...def('tone'), categoryId: null },
    ];
    expect(defsForCategory(all, 'c1').find((d) => d.key === 'base_colour')!.allowedValues).toEqual(['red']);
    expect(defsForCategory(all, null).find((d) => d.key === 'base_colour')!.allowedValues).toContain('white');
    expect(defsForCategory(all, 'c2')).toHaveLength(2);
  });
});
