import { buildRatePoints, combineRatePoints, findEntry, lookupAnswer, tokenScore, type KnowledgeEntry } from './knowledge.util.js';

const alaska: KnowledgeEntry = {
  material: 'Alaska White',
  aliases: ['alaska', 'alaska white granite'],
  approved: true,
  usage: 'Kitchen tops, flooring and wall cladding.',
  thicknessOptions: ['16 mm', '18 mm', '20 mm'],
  finishes: ['Polished', 'Leather'],
  care: 'Seal once a year; wipe spills quickly.',
  faq: [
    { q: 'Is it good for kitchen countertops?', a: 'Yes, it is hard and takes heat well. Seal it once a year.', approved: true },
    { q: 'Does it get stains from oil?', a: 'Unsealed it can absorb oil; sealing prevents this.', approved: false },
  ],
};
const draft: KnowledgeEntry = { material: 'Draft Stone', aliases: [], approved: false, faq: [{ q: 'x', a: 'y', approved: true }] };

describe('findEntry', () => {
  it('matches name, alias or a name inside the text, approved only', () => {
    expect(findEntry([alaska, draft], 'ALASKA')?.material).toBe('Alaska White');
    expect(findEntry([alaska], 'alaska white 18mm slab')?.material).toBe('Alaska White');
    expect(findEntry([draft], 'draft stone')).toBeNull();
    expect(findEntry([alaska], 'Kashmir White')).toBeNull();
  });
});

describe('lookupAnswer', () => {
  it('answers a close FAQ', () => {
    const a = lookupAnswer([alaska], 'Alaska White', 'Is this good for kitchen countertops?');
    expect(a?.source).toBe('faq');
    expect(a?.answer).toMatch(/hard and takes heat/);
  });

  it('answers a single field question', () => {
    expect(lookupAnswer([alaska], 'alaska', 'what thickness do you have?')).toEqual({
      answer: 'Available thickness: 16 mm, 18 mm, 20 mm',
      confidence: 0.7,
      material: 'Alaska White',
      source: 'field',
    });
  });

  it('returns null when unsure, for lot questions and unapproved FAQ', () => {
    expect(lookupAnswer([alaska], 'alaska', 'what is the rate today?')).toBeNull();
    expect(lookupAnswer([alaska], 'alaska', 'is stock available?')).toBeNull();
    expect(lookupAnswer([alaska], 'alaska', 'does it get stains from oil')).toMatchObject({ source: 'field' });
    expect(lookupAnswer([alaska], 'alaska', 'can I see the quarry?')).toBeNull();
    expect(lookupAnswer([alaska], 'unknown stone', 'thickness?')).toBeNull();
  });

  it('scores token overlap', () => {
    expect(tokenScore('good for kitchen countertops', 'Is it good for kitchen countertops?')).toBe(1);
    expect(tokenScore('', 'x')).toBe(0);
  });
});

describe('Rate Index', () => {
  it('builds points per material × city and for all cities', () => {
    const pts = buildRatePoints([
      { material: 'Alaska White', city: 'Pune', rate: 140 },
      { material: 'alaska white', city: 'Pune', rate: 150 },
      { material: 'Alaska White', city: '', rate: 120 },
      { material: 'x', city: 'Pune', rate: 0 },
    ]);
    expect(pts).toEqual([
      { material: 'alaska white', city: '', minRate: 120, medianRate: 140, maxRate: 150, sampleCount: 3 },
      { material: 'alaska white', city: 'pune', minRate: 140, medianRate: 145, maxRate: 150, sampleCount: 2 },
    ]);
  });

  it('combines days, null under the sample minimum', () => {
    expect(
      combineRatePoints([
        { minRate: 120, medianRate: 140, maxRate: 150, sampleCount: 3 },
        { minRate: 130, medianRate: 160, maxRate: 170, sampleCount: 1 },
      ]),
    ).toEqual({ min: 120, median: 145, max: 170, samples: 4 });
    expect(combineRatePoints([{ minRate: 1, medianRate: 1, maxRate: 1, sampleCount: 2 }])).toBeNull();
  });
});
