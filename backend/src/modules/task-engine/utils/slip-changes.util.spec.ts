import { fieldLabels, labelForKey, slipEdits } from './slip-changes.util.js';

describe('slip changes', () => {
  const fields: any[] = [
    { key: 'kitne_hisse', label: 'Kitne hisse', type: 'integer' },
    { key: 'har_hisse', label: 'Har hisse', type: 'group', fields: [{ key: 'length', label: 'Length', type: 'number' }] },
  ];
  const labels = fieldLabels(fields);

  it('names repeat-row keys by their question and row', () => {
    expect(labelForKey('length_2', labels)).toBe('Length (2)');
    expect(labelForKey('kitne_hisse', labels)).toBe('Kitne hisse');
    expect(labelForKey('unknown_x', labels)).toBe('unknown_x');
  });

  it('lists old → new per edit, last edit against the current answers', () => {
    const t1 = new Date('2026-11-18T10:00:00Z');
    const t2 = new Date('2026-11-18T11:00:00Z');
    const edits = slipEdits(
      [
        { payload: { kitne_hisse: 2, length_1: 100 }, replacedBy: 'a', replacedAt: t1 },
        { payload: { kitne_hisse: 3, length_1: 100 }, replacedBy: 'b', replacedAt: t2 },
      ],
      { kitne_hisse: 3, length_1: 110, block: { value: '10/2495', submissionId: 'x' } },
      labels,
    );
    expect(edits).toEqual([
      { at: t1, byUserId: 'a', changes: [{ key: 'kitne_hisse', label: 'Kitne hisse', from: '2', to: '3' }] },
      {
        at: t2,
        byUserId: 'b',
        changes: [
          { key: 'length_1', label: 'Length (1)', from: '100', to: '110' },
          { key: 'block', label: 'block', from: '', to: '10/2495' },
        ],
      },
    ]);
  });
});
