import { isSubmissionId, matchLookup, withFollowUps } from './group-lookup.util.js';

const blocks = [
  { id: 'a', text: '10/2514' },
  { id: 'b', text: '11/2535' },
  { id: 'c', text: '10/2523-A' },
  { id: 'd', text: '10/2523-B' },
  { id: 'e', text: '110/2514' },
];

describe('matchLookup', () => {
  it('matches exactly', () => {
    expect(matchLookup('10/2514', blocks).map((h) => h.id)).toEqual(['a']);
    expect(matchLookup(' 10/2523-a ', blocks).map((h) => h.id)).toEqual(['c']);
  });

  it('drops a written prefix such as JSR-', () => {
    expect(matchLookup('JSR-11/2535', blocks).map((h) => h.id)).toEqual(['b']);
    expect(matchLookup('JSR 10/2514', blocks).map((h) => h.id)).toEqual(['a']);
  });

  it('does not take a longer number that only ends the same', () => {
    expect(matchLookup('0/2514', blocks)).toEqual([]);
  });

  it('returns every suffixed block when the suffix is not written', () => {
    expect(matchLookup('JSR-10/2523', blocks).map((h) => h.id)).toEqual(['c', 'd']);
  });

  it('finds nothing for an unknown or empty value', () => {
    expect(matchLookup('KL-11/2552', blocks)).toEqual([]);
    expect(matchLookup('', blocks)).toEqual([]);
  });
});

describe('withFollowUps', () => {
  it('brings follow-up questions next to their answer, but not group rows', () => {
    const fields = [
      { key: 'chem', type: 'select', fields: [{ key: 'regzin', type: 'number' }] },
      { key: 'pig', type: 'group', fields: [{ key: 'kitna', type: 'number' }] },
      { key: 'n', type: 'number' },
    ];
    expect(withFollowUps(fields as any).map((f: any) => f.key)).toEqual(['chem', 'regzin', 'pig', 'n']);
  });
});

describe('isSubmissionId', () => {
  it('knows an entry id', () => {
    expect(isSubmissionId('c4b2c51a-15da-41ae-91ee-a6489652a9c6')).toBe(true);
    expect(isSubmissionId('10/2514')).toBe(false);
  });
});
