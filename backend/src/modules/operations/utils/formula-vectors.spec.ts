import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  evaluateFormula,
  extractFormulaRefs,
  orderFormulaFields,
  validateFormula,
  FormulaCycleError,
  type FormulaContext,
} from './formula.util.js';

type Vector = {
  name: string;
  expression: string;
  values: Record<string, unknown>;
  units?: Record<string, string>;
  catalog?: FormulaContext['catalog'];
  row?: { group: string; index: number; keys: string[] };
  repeats?: Record<string, number>;
  lists?: Record<string, Record<string, unknown>[]>;
  parent?: Record<string, unknown>;
  expect: number | null;
};

const vectors = JSON.parse(
  readFileSync(join(process.cwd(), '../shared/formula/vectors.json'), 'utf8'),
) as Vector[];

describe('formula v2 shared vectors', () => {
  it('has the full contract', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(60);
  });

  it.each(vectors.map((v) => [v.name, v] as const))('%s', (_name, v) => {
    const res = evaluateFormula(v.expression, v.values, {
      unitsByKey: v.units,
      catalog: v.catalog,
      row: v.row ? { groupKeys: v.row.keys, index: v.row.index, group: v.row.group } : undefined,
      repeats: v.repeats,
      lists: v.lists,
      parent: v.parent,
    });
    if (v.expect === null) {
      expect(res.ok).toBe(false);
      return;
    }
    expect(res.ok).toBe(true);
    const got = res.ok ? res.value : NaN;
    expect(Math.abs(got - v.expect)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(v.expect)));
  });
});

describe('validateFormula', () => {
  it('accepts known keys, lists and parent refs', () => {
    expect(
      validateFormula('{parent.net_weight} * {volume} / SUM({blocks.volume})', ['volume'], [
        'blocks.volume',
      ]),
    ).toEqual({ ok: true });
  });

  it('reports an unknown key', () => {
    expect(validateFormula('{a} + {b}', ['a'])).toMatchObject({ ok: false, error: 'unknown_key', key: 'b' });
  });

  it('reports an unknown list', () => {
    expect(validateFormula('SUM({rows.x})', [], ['rows.y'])).toMatchObject({
      ok: false,
      error: 'unknown_key',
      key: 'rows.x',
    });
  });

  it('reports a list ref outside an aggregate', () => {
    expect(validateFormula('{rows.x} + 1', [], ['rows.x'])).toMatchObject({
      ok: false,
      error: 'list_outside_aggregate',
    });
  });

  it('reports syntax, unknown functions and argument counts', () => {
    expect(validateFormula('1 +', [])).toMatchObject({ ok: false, error: 'syntax' });
    expect(validateFormula('FOO(1)', [])).toMatchObject({ ok: false, error: 'unknown_function' });
    expect(validateFormula('IF(1, 2)', [])).toMatchObject({ ok: false, error: 'arg_count' });
  });

  it('can refuse parent refs', () => {
    expect(validateFormula('{parent.x}', [], [], { allowParent: false })).toMatchObject({
      ok: false,
      key: 'parent.x',
    });
  });
});

describe('extractFormulaRefs', () => {
  it('splits plain, list and parent refs', () => {
    expect(extractFormulaRefs('{a} + SUM({ rows . v }) * {parent.p}')).toEqual([
      { kind: 'key', key: 'a' },
      { kind: 'list', group: 'rows', child: 'v' },
      { kind: 'parent', key: 'p' },
    ]);
  });
});

describe('orderFormulaFields v2', () => {
  const rowOf = (f: { row?: { groupKeys: string[]; index: number; group: string; baseKey: string } }) => f.row;

  it('orders a row formula after the row formula it reads', () => {
    const row = (index: number, baseKey: string) => ({ groupKeys: ['vol', 'wt'], index, group: 'g', baseKey });
    const fields = [
      { key: 'wt_1', expression: '{vol} * 2', row: row(1, 'wt') },
      { key: 'vol_1', expression: '{l} * {w}', row: row(1, 'vol') },
    ];
    expect(orderFormulaFields(fields, rowOf).map((f) => f.key)).toEqual(['vol_1', 'wt_1']);
  });

  it('orders a total after every row it sums', () => {
    const row = (index: number) => ({ groupKeys: ['vol'], index, group: 'g', baseKey: 'vol' });
    const fields = [
      { key: 'total', expression: 'SUM({g.vol})' },
      { key: 'vol_1', expression: '{l} * 2', row: row(1) },
      { key: 'vol_2', expression: '{l} * 3', row: row(2) },
    ];
    expect(orderFormulaFields(fields, rowOf).map((f) => f.key)).toEqual(['vol_1', 'vol_2', 'total']);
  });

  it('finds a cycle through a list ref', () => {
    const fields = [
      { key: 'vol_1', expression: 'SUM({g.vol})', row: { groupKeys: ['vol'], index: 1, group: 'g', baseKey: 'vol' } },
    ];
    expect(() => orderFormulaFields(fields, rowOf)).toThrow(FormulaCycleError);
  });
});
