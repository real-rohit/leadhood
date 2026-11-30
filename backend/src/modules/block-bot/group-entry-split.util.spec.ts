import { draftFormsNote, entryGroups, hasPostValues, MAX_SPLIT_ENTRIES } from './group-entry-split.util.js';

describe('entryGroups', () => {
  const known = new Set(['m1', 'm2', 'p1']);

  it('splits a run of messages by their own source ids', () => {
    expect(entryGroups([{ sourceIds: ['m1'] }, { sourceIds: ['m2', 'x'] }], known)).toEqual([
      { ids: ['m1'], focus: '' },
      { ids: ['m2'], focus: '' },
    ]);
  });

  it('splits one register photo into one entry per named block', () => {
    const groups = entryGroups(
      [
        { sourceIds: ['p1'], focus: 'entry 9: block JSR-11/2535 of 13/11/26' },
        { sourceIds: ['p1'], focus: 'entry 10: block JSR-10/2514 of 14/11/26' },
      ],
      known,
    );
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.focus)).toEqual(['entry 9: block JSR-11/2535 of 13/11/26', 'entry 10: block JSR-10/2514 of 14/11/26']);
    expect(groups.every((g) => g.ids[0] === 'p1')).toBe(true);
  });

  it('a shared photo without a part named stays with its first entry', () => {
    expect(entryGroups([{ sourceIds: ['p1', 'm1'] }, { sourceIds: ['p1', 'm2'], focus: 'b' }], known)).toEqual([
      { ids: ['p1', 'm1'], focus: '' },
      { ids: ['m2'], focus: '' },
    ]);
  });

  it('caps a full page', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ sourceIds: ['p1'], focus: `row ${i + 1}` }));
    expect(entryGroups(many, known)).toHaveLength(MAX_SPLIT_ENTRIES);
  });

  it('ignores junk', () => {
    expect(entryGroups('nope', known)).toEqual([]);
    expect(entryGroups([null, { sourceIds: ['zz'] }], known)).toEqual([]);
  });
});

describe('hasPostValues', () => {
  it('counts values read from the post, not rule defaults', () => {
    expect(hasPostValues({ aage_kahan: 'Polish' }, { aage_kahan: { sourceIds: ['group-rules'] } })).toBe(false);
    expect(hasPostValues({ gp: 50 }, { gp: { sourceIds: ['m1'] } })).toBe(true);
    expect(hasPostValues({ gp: 50 }, {})).toBe(true);
    expect(hasPostValues({ gp: '' }, {})).toBe(false);
  });
});

describe('draftFormsNote', () => {
  it('asks only when the group fills several forms', () => {
    expect(draftFormsNote({})).toBe('"no"');
    expect(draftFormsNote({ formNames: ['Rasin', 'Fyber Main Form'] })).toContain('"Fyber Main Form"');
  });
});
