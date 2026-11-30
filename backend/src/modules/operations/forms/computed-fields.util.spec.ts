import {
  computeRollup,
  formatAutoNumber,
  keepComputedAnswers,
  recomputeDependentFormulas,
  rollupConfigProblem,
  stripComputedAnswers,
} from './computed-fields.util.js';

const at = (d: number) => new Date(2026, 10, d);

describe('formatAutoNumber', () => {
  it('pads and prefixes', () => {
    expect(formatAutoNumber({ prefix: 'ORD-', pad: 4 }, 7)).toBe('ORD-0007');
    expect(formatAutoNumber(undefined, 12345)).toBe('12345');
  });
});

describe('computeRollup', () => {
  const kids = [
    { payload: { qty: 10000, status: 'Purchased' }, createdAt: at(1) },
    { payload: { qty: '5,000', status: 'Reserved' }, createdAt: at(2) },
    { payload: { qty: 2500, status: 'Purchased' }, createdAt: at(3) },
  ];
  it('sums, counts, min, max, latest', () => {
    expect(
      computeRollup(
        { formId: 'f', linkKey: 'order', op: 'sum', valueKey: 'qty' },
        kids,
      ),
    ).toBe(17500);
    expect(
      computeRollup({ formId: 'f', linkKey: 'order', op: 'count' }, kids),
    ).toBe(3);
    expect(
      computeRollup(
        { formId: 'f', linkKey: 'order', op: 'min', valueKey: 'qty' },
        kids,
      ),
    ).toBe(2500);
    expect(
      computeRollup(
        { formId: 'f', linkKey: 'order', op: 'max', valueKey: 'qty' },
        kids,
      ),
    ).toBe(10000);
    expect(
      computeRollup(
        { formId: 'f', linkKey: 'order', op: 'latest', valueKey: 'status' },
        kids,
      ),
    ).toBe('Purchased');
  });
  it('applies the filter', () => {
    expect(
      computeRollup(
        {
          formId: 'f',
          linkKey: 'order',
          op: 'sum',
          valueKey: 'qty',
          filter: { field: 'status', value: 'purchased' },
        },
        kids,
      ),
    ).toBe(12500);
  });
  it('empty sum is 0, empty max is null', () => {
    expect(
      computeRollup(
        { formId: 'f', linkKey: 'o', op: 'sum', valueKey: 'qty' },
        [],
      ),
    ).toBe(0);
    expect(
      computeRollup(
        { formId: 'f', linkKey: 'o', op: 'max', valueKey: 'qty' },
        [],
      ),
    ).toBeNull();
  });
});

describe('recomputeDependentFormulas', () => {
  const fields = [
    { key: 'qty', label: 'Qty', type: 'number' },
    { key: 'own_stock', label: 'Own stock', type: 'number' },
    {
      key: 'need',
      label: 'To source',
      type: 'formula',
      expression: '{qty} - {own_stock}',
    },
    { key: 'sourced', label: 'Sourced', type: 'rollup' },
    {
      key: 'left',
      label: 'Left to source',
      type: 'formula',
      expression: '{need} - {sourced}',
    },
  ] as never;
  it('30,000 order with 5,000 own stock: 25,000 to source, falls as entries come', () => {
    const p = { qty: 30000, own_stock: 5000, need: 25000, sourced: 10000 };
    const out = recomputeDependentFormulas(fields, p, new Set(['sourced']));
    expect(out.need).toBe(25000);
    expect(out.left).toBe(15000);
  });
});

describe('computed answers on edit', () => {
  const fields = [
    { key: 'no', label: 'No', type: 'autonumber' },
    { key: 'total', label: 'Total', type: 'rollup' },
    { key: 'note', label: 'Note', type: 'text' },
  ] as never;
  it('strips typed values and keeps stored ones', () => {
    expect(
      stripComputedAnswers(fields, { no: 'X', total: 9, note: 'a' }),
    ).toEqual({ note: 'a' });
    expect(
      keepComputedAnswers(fields, { no: 'ORD-0001', total: 5, note: 'b' }),
    ).toEqual({
      no: 'ORD-0001',
      total: 5,
    });
  });
  it('checks a rollup config', () => {
    expect(
      rollupConfigProblem({ key: 't', label: 'T', type: 'rollup' } as never),
    ).toBeNull();
    expect(
      rollupConfigProblem({
        key: 't',
        label: 'T',
        type: 'rollup',
        rollup: { formId: 'f', op: 'sum' },
      } as never),
    ).toMatch(/links to this entry/);
  });
});
