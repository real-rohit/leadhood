import {
  cleanBrief,
  companyKey,
  discoveryPrompt,
  discoveryQueries,
  evidenceFor,
  parseCompanies,
  targetPrompt,
} from './research.util.js';

const brief = cleanBrief({
  goal: 'We are a Singapore maker of industrial water filters and want buyers in India.',
  industries: ['Pharmaceuticals', 'Food processing', 'pharmaceuticals'],
  cities: 'Hyderabad, Ahmedabad',
  buyerTitles: ['Head of Procurement', 'Plant Head'],
  exclude: ['water filter distributors'],
});

describe('AI research rules', () => {
  it('cleans the brief: India by default, lists from text, no duplicates', () => {
    expect(brief).toMatchObject({
      country: 'India',
      industries: ['Pharmaceuticals', 'Food processing'],
      cities: ['Hyderabad', 'Ahmedabad'],
      buyerTitles: ['Head of Procurement', 'Plant Head'],
    });
  });

  it('searches every city for the most likely industry first', () => {
    expect(discoveryQueries(brief)).toEqual([
      { industry: 'Pharmaceuticals', place: 'Hyderabad' },
      { industry: 'Pharmaceuticals', place: 'Ahmedabad' },
      { industry: 'Food processing', place: 'Hyderabad' },
      { industry: 'Food processing', place: 'Ahmedabad' },
    ]);
    expect(discoveryQueries(cleanBrief({ goal: 'x', industries: ['Hospitals'] }))).toEqual([{ industry: 'Hospitals', place: 'India' }]);
  });

  it('asks for real companies only, as JSON, skipping the ones already found', () => {
    const p = discoveryPrompt(brief, { industry: 'Pharmaceuticals', place: 'Hyderabad' }, ['Aurobindo Pharma']);
    expect(p).toContain('in Hyderabad, India in "Pharmaceuticals"');
    expect(p).toContain('never invent one');
    expect(p).toContain('do not repeat): Aurobindo Pharma');
    expect(p).toContain('Leave out: water filter distributors');
    expect(targetPrompt('Sell filters in India', { name: 'AquaPure SG', products: ['RO skid'] })).toContain('Some of their products: RO skid');
  });

  it('reads the companies from the answer, fenced or not, and skips bad rows', () => {
    const answer = `Here you go:
\`\`\`json
[
  {"name": "Granules India Ltd.", "website": "https://www.granulesindia.com/", "city": "Hyderabad", "industry": "Pharma", "fit": 88, "reason": "Expanding API plant needs process water."},
  {"name": "Granules India Limited", "website": "granulesindia.com"},
  {"name": "", "website": "x.com"},
  {"name": "Hetero Labs", "fit": "150"}
]
\`\`\``;
    expect(parseCompanies(answer)).toEqual([
      { name: 'Granules India Ltd.', nameKey: 'granules', domain: 'granulesindia.com', city: 'Hyderabad', industry: 'Pharma', fitScore: 88, fitReason: 'Expanding API plant needs process water.' },
      { name: 'Hetero Labs', nameKey: 'hetero labs', domain: null, city: null, industry: null, fitScore: 100, fitReason: null },
    ]);
    expect(parseCompanies('no json here')).toEqual([]);
    expect(companyKey('ABC Pvt. Ltd.')).toBe('abc');
  });

  it('keeps the sources about the company as evidence', () => {
    const sources = [
      { title: 'Granules India expands Gagillapur plant', url: 'https://news.example.com/a' },
      { title: 'About us', url: 'https://www.granulesindia.com/about' },
      { title: 'Top pharma companies', url: 'https://list.example.com/b' },
    ];
    expect(evidenceFor({ name: 'Granules India Ltd', domain: 'granulesindia.com' }, sources).map((e) => e.url)).toEqual([
      'https://granulesindia.com/',
      'https://news.example.com/a',
      'https://www.granulesindia.com/about',
    ]);
  });
});
