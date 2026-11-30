import { buildFormPayload, matchOption, type FormFieldDef } from './group-action-flow.util.js';
import { normalizeEvidence, reviewForm, reviewQuestion, type FieldEvidence } from './group-form-review.util.js';

const fields: FormFieldDef[] = [
  { key: 'city', label: 'City', type: 'text', required: true },
  { key: 'mobile', label: 'Mobile', type: 'text', required: true },
  { key: 'weight', label: 'Weight', type: 'number', min: 0, max: 100 },
  { key: 'rate', label: 'Rate', type: 'number' },
  { key: 'count', label: 'Total blocks', type: 'integer' },
  { key: 'blocks', label: 'Blocks', type: 'subform', repeatFromField: 'count' },
];
const clear = (quote = 'Ajmer') => ({ sourceIds: ['m1'], quote, certainty: 'clear' as const });
const base = { city: 'Ajmer', mobile: '9999999968' };
const evidence: Record<string, FieldEvidence> = { city: clear(), mobile: clear('9999999968') };

describe('group form evidence and business checks', () => {
  it('asks only about unclear mobile digits, preserving a known city', () => {
    const ev = { ...evidence, mobile: { ...clear(), certainty: 'uncertain' as const, alternatives: ['last digits 68', 'last digits 88'] } };
    const issues = reviewForm(fields, null, base, ev);
    expect(issues.map((i) => i.path)).toEqual(['mobile']);
    expect(reviewQuestion('Mohsin', issues)).toContain('68 or last digits 88');
    expect(reviewQuestion('Mohsin', issues)).not.toContain('City');
  });
  it('rejects invented source ids and quotes not present in the transcript', () => {
    const ev = normalizeEvidence({ city: { sourceIds: ['m1'], quote: 'Jaipur', certainty: 'clear' }, mobile: { sourceIds: ['invented'], quote: '123', certainty: 'clear' } }, [{ id: 'm1', kind: 'voice', text: 'city Ajmer hai' }]);
    expect(ev.city.certainty).toBe('uncertain');
    expect(ev.mobile.sourceIds).toEqual([]);
  });
  it('accepts an exact voice excerpt and approved-rule source, not invented units', () => {
    const ev = normalizeEvidence({ city: { sourceIds: ['v1'], quote: 'Ajmer', certainty: 'clear' }, rate: { sourceIds: ['v1'], quote: 'Ajmer', certainty: 'clear', unit: 'sqft' } }, [{ id: 'v1', kind: 'voice', text: 'city Ajmer hai' }]);
    expect(ev.city.certainty).toBe('clear');
    expect(ev.rate.unit).toBeUndefined();
  });
  it.each([-1, 101])('blocks weight %s despite confident extraction', (weight) => {
    expect(reviewForm(fields, null, { ...base, weight }, { ...evidence, weight: clear() })).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'weight', kind: 'business' })]));
  });
  it('asks about three blocks versus two rows', () => {
    const issues = reviewForm(fields, [{ key: 'length', label: 'Length', type: 'number' }], { ...base, count: 3, blocks: [{ length: 10 }, { length: 20 }] }, evidence);
    expect(issues.find((i) => i.path === 'blocks')?.question).toContain('the total says 3, found 2 rows');
  });
  it('does not invent the rate unit and accepts a source-grounded unit', () => {
    expect(reviewForm(fields, null, { ...base, rate: 150 }, { ...evidence, rate: clear('150') }).some((i) => i.path === 'rate')).toBe(true);
    expect(reviewForm(fields, null, { ...base, rate: 150 }, { ...evidence, rate: { ...clear('150 per sqft'), unit: 'sqft' } })).toEqual([]);
  });
  it('limits each clarification to three unresolved fields', () => {
    const issues = reviewForm(fields, null, { weight: -10, rate: 50 }, {});
    expect(reviewQuestion('X', issues).split('\n').length).toBe(4);
  });
  it('does not round fractional counts or accept impossible calendar dates', () => {
    const result = buildFormPayload([{ key: 'count', label: 'Count', type: 'integer', required: true }, { key: 'date', label: 'Date', type: 'date', required: true }], null, { count: 2.4, date: '2026-02-31' }, []);
    expect(result.missing).toEqual(['Count', 'Date']);
  });
  it('reviews invoice item-list cells individually without requiring evidence for the whole array', () => {
    const listFields: FormFieldDef[] = [{ key: 'items', label: 'Goods', type: 'group', required: true, fields: [{ key: 'quantity', label: 'Quantity', type: 'number', required: true }, { key: 'rate', label: 'Rate', type: 'number', unit: 'piece' }] }];
    const proof = { 'items[0].quantity': clear('2'), 'items[0].rate': clear('150') };
    expect(reviewForm(listFields, null, { items: [{ quantity: 2, rate: 150 }] }, proof)).toEqual([]);
    expect(reviewForm(listFields, null, { items: [{ quantity: -2, rate: 150 }] }, proof)).toEqual([expect.objectContaining({ path: 'items[0].quantity', kind: 'business' })]);
  });
  it('matches Hindi choices and rejects equally plausible fuzzy names', () => {
    expect(matchOption('अजमेर', ['अजमेर', 'जयपुर'])).toBe('अजमेर');
    expect(matchOption('abcdef', ['abcdeg', 'abcdeh'])).toBeNull();
  });
});

describe('show-only-if questions and required photos (warehouse stock)', () => {
  const stock: FormFieldDef[] = [
    { key: 'entry_type', label: 'Entry type', type: 'select', required: true, options: ['Block', 'Polished slabs'] },
    { key: 'block_number', label: 'Block number', type: 'text', required: true },
    { key: 'block_weight', label: 'Block weight', type: 'number', required: true, showIf: { field: 'entry_type', op: 'eq', value: 'Block' } },
    { key: 'lot_location', label: 'Lot location now', type: 'text', required: true, showIf: { field: 'entry_type', op: 'eq', value: 'Polished slabs' } },
    { key: 'slab_photos', label: 'Polished slab photos', type: 'file', required: true, showIf: { field: 'entry_type', op: 'eq', value: 'Polished slabs' } },
  ];
  const ok = { sourceIds: ['m1'], quote: 'x', certainty: 'clear' as const };

  it('asks only the questions that apply to the entry type', () => {
    const block = reviewForm(stock, null, { entry_type: 'Block', block_number: 'B-12' }, { entry_type: ok, block_number: ok });
    expect(block.map((i) => i.path)).toEqual(['block_weight']);
    const polished = reviewForm(stock, null, { entry_type: 'Polished slabs', block_number: 'B-12' }, { entry_type: ok, block_number: ok });
    expect(polished.map((i) => i.path).sort()).toEqual(['lot_location', 'slab_photos']);
  });

  it('a required photo is satisfied once a file is attached', () => {
    const issues = reviewForm(stock, null,
      { entry_type: 'Polished slabs', block_number: 'B-12', lot_location: 'Yard 2', slab_photos: [{ storageKey: 'ops/a.jpg' }] },
      { entry_type: ok, block_number: ok, lot_location: ok });
    expect(issues).toEqual([]);
  });

  it('buildFormPayload does not list hidden required questions as missing', () => {
    const r = buildFormPayload(stock, null, { entry_type: 'Block', block_number: 'B-12' }, []);
    expect(r.missing).toEqual(['Block weight']);
  });
});
