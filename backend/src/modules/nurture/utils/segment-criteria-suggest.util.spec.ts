import {
  buildCriteriaSuggestPrompt,
  cleanCriteriaDraft,
  pickNegativeSamples,
  type CriteriaChatSample,
} from './segment-criteria-suggest.util.js';

const sample = (over: Partial<CriteriaChatSample>): CriteriaChatSample => ({
  leadId: 'l1',
  leadName: 'Ramesh',
  segmentSlug: 'builder',
  segmentLabel: 'Builder',
  customerLines: ['We are builders, need 5000 sqft Makrana for a project.', 'Site is in Jaipur'],
  facts: ['city=Jaipur', 'quantity=5000 sqft'],
  ...over,
});

describe('cleanCriteriaDraft', () => {
  const positives = [sample({}), sample({ leadId: 'l2', customerLines: ['Humko builders ke liye bulk chahiye, 2000 sqft!'] })];

  it('keeps quotes found verbatim in the positive chats and drops invented ones', () => {
    const out = cleanCriteriaDraft(
      {
        keySignals: ['says builder', 'bulk sqft'],
        exampleQuotes: ['"We are builders, need 5000 sqft Makrana"', 'bulk chahiye 2000 sqft', 'I am an architect with a villa'],
        distinguishesFrom: 'Unlike retail buyers they quote project size.',
      },
      positives,
    );
    expect(out.exampleQuotes).toEqual(['We are builders, need 5000 sqft Makrana', 'bulk chahiye 2000 sqft']);
    expect(out.keySignals).toEqual(['says builder', 'bulk sqft']);
    expect(out.distinguishesFrom).toBe('Unlike retail buyers they quote project size.');
  });

  it('dedupes, caps lengths and tolerates a non-object answer', () => {
    const out = cleanCriteriaDraft({ keySignals: Array.from({ length: 20 }, (_, i) => `s${i}`), exampleQuotes: ['x'.repeat(300)], distinguishesFrom: 'y'.repeat(500) }, positives);
    expect(out.keySignals).toHaveLength(12);
    expect(out.exampleQuotes).toEqual([]);
    expect(out.distinguishesFrom).toHaveLength(400);
    expect(cleanCriteriaDraft(null, positives)).toEqual({ keySignals: [], exampleQuotes: [], distinguishesFrom: '' });
  });
});

describe('pickNegativeSamples', () => {
  const c = (id: string, seg: string) => ({ id, segmentSlug: seg });
  it('prefers the confused-with segments and spreads across segments', () => {
    const out = pickNegativeSamples(
      [c('a1', 'architect'), c('a2', 'architect'), c('r1', 'retail'), c('r2', 'retail'), c('v1', 'vendor'), c('v2', 'vendor')],
      ['vendor'],
      4,
    );
    expect(out.map((x) => x.id)).toEqual(['v1', 'a1', 'r1', 'v2']);
  });

  it('returns at most max and tolerates empty input', () => {
    expect(pickNegativeSamples([], ['x'])).toEqual([]);
    expect(pickNegativeSamples([c('a', 'a'), c('b', 'a'), c('c', 'a')], [], 2)).toHaveLength(2);
  });
});

describe('buildCriteriaSuggestPrompt', () => {
  it('puts the type first, then positives, then negatives, and shows current criteria when set', () => {
    const prompt = buildCriteriaSuggestPrompt({
      segment: { slug: 'builder', label: 'Builder', description: 'Builds projects' },
      current: { keySignals: ['old signal'] },
      positives: [sample({})],
      negatives: [sample({ leadId: 'n1', segmentSlug: 'retail', segmentLabel: 'Retail', customerLines: ['Need 200 sqft for my kitchen'] })],
    });
    expect(prompt.indexOf('[CUSTOMER TYPE]')).toBeLessThan(prompt.indexOf('[POSITIVE'));
    expect(prompt.indexOf('[POSITIVE')).toBeLessThan(prompt.indexOf('[NEGATIVE'));
    expect(prompt).toContain('old signal');
    expect(prompt).toContain('CUSTOMER: Need 200 sqft for my kitchen');
    expect(prompt).toContain('Facts: city=Jaipur; quantity=5000 sqft');
  });

  it('omits the negative and current blocks when empty', () => {
    const prompt = buildCriteriaSuggestPrompt({ segment: { slug: 'b', label: 'B', description: null }, current: null, positives: [sample({})], negatives: [] });
    expect(prompt).not.toContain('[NEGATIVE');
    expect(prompt).not.toContain('[CURRENT CRITERIA');
  });
});
