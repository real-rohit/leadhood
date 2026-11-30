import { diffFormFields } from './form-field-diff.util.js';

const f = (key: string, label: string, extra: object = {}) =>
  ({ key, label, type: 'text', ...extra }) as any;

describe('diffFormFields', () => {
  it('a new label on the same key is safe', () => {
    const d = diffFormFields([f('qty', 'Qty')], [f('qty', 'Quantity')]);
    expect(d.breaking).toBe(false);
    expect(d.relabeled).toEqual([{ key: 'qty', from: 'Qty', to: 'Quantity' }]);
  });

  it('a removed question is breaking', () => {
    const d = diffFormFields(
      [f('qty', 'Qty'), f('note', 'Note')],
      [f('qty', 'Qty')],
    );
    expect(d.breaking).toBe(true);
    expect(d.removed.map((x) => x.key)).toEqual(['note']);
  });

  it('same label with a new key counts as re-keyed', () => {
    const d = diffFormFields([f('qty', 'Qty')], [f('quantity', 'Qty')]);
    expect(d.breaking).toBe(true);
    expect(d.keyChanged).toEqual([
      { label: 'Qty', from: 'qty', to: 'quantity' },
    ]);
    expect(d.removed).toEqual([]);
  });

  it('looks inside sections and grid columns', () => {
    const before = [
      f('sec', 'Section', {
        fields: [f('a', 'A')],
        gridColumns: [f('g', 'G')],
      }),
    ];
    const after = [f('sec', 'Section', { fields: [f('a', 'A')] })];
    expect(diffFormFields(before, after).removed.map((x) => x.key)).toEqual([
      'g',
    ]);
  });

  it('adding a question is not breaking', () => {
    expect(
      diffFormFields([f('a', 'A')], [f('a', 'A'), f('b', 'B')]).breaking,
    ).toBe(false);
  });
});
