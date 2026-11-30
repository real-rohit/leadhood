import {
  evaluateFormula,
  orderFormulaFields,
  FormulaCycleError,
} from './formula.util.js';

describe('evaluateFormula - Slab squarefeet calculations', () => {
  it('calculates 1 slab squarefeet from inches: length * height / 144', () => {
    // 120 inches length * 60 inches height / 144 = 50 sq ft
    const res = evaluateFormula('{length} * {height} / 144', {
      length: 120,
      height: 60,
    });
    expect(res).toEqual({ ok: true, value: 50 });
  });

  it('calculates total squarefeet directly: length * height * slabs / 144', () => {
    // 120 * 60 * 10 / 144 = 500 sq ft for 10 slabs
    const res = evaluateFormula('{length} * {height} * {slabs} / 144', {
      length: 120,
      height: 60,
      slabs: 10,
    });
    expect(res).toEqual({ ok: true, value: 500 });
  });

  it('calculates total squarefeet chained: 1_slab_sqft * slabs', () => {
    // 50 sq ft * 10 slabs = 500 sq ft
    const res = evaluateFormula('{slab_sqft} * {slabs}', {
      slab_sqft: 50,
      slabs: 10,
    });
    expect(res).toEqual({ ok: true, value: 500 });
  });

  it('treats an unanswered multiselect (empty array) as missing, not 0', () => {
    const res = evaluateFormula('{tags} + 1', { tags: [] });
    expect(res).toEqual({ ok: false });
  });

  it('treats a non-empty array value as missing too (not its first element)', () => {
    const res = evaluateFormula('{tags} + 1', { tags: ['a'] });
    expect(res).toEqual({ ok: false });
  });
});

describe('orderFormulaFields', () => {
  it('leaves independent fields in their original order', () => {
    const fields = [
      { key: 'a', expression: '1 + 1' },
      { key: 'b', expression: '2 + 2' },
    ];
    expect(orderFormulaFields(fields).map((f) => f.key)).toEqual(['a', 'b']);
  });

  it('moves a formula field after the formula field it depends on, even when declared first', () => {
    // total_sqft is declared before slab_sqft but references it.
    const fields = [
      { key: 'total_sqft', expression: '{slab_sqft} * {slabs}' },
      { key: 'slab_sqft', expression: '{length} * {height} / 144' },
    ];
    expect(orderFormulaFields(fields).map((f) => f.key)).toEqual([
      'slab_sqft',
      'total_sqft',
    ]);
  });

  it('throws FormulaCycleError when two formula fields reference each other', () => {
    const fields = [
      { key: 'a', expression: '{b} + 1' },
      { key: 'b', expression: '{a} + 1' },
    ];
    expect(() => orderFormulaFields(fields)).toThrow(FormulaCycleError);
  });
});
