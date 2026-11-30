import { BadRequestException } from '@nestjs/common';
import {
  FORMULA_PRESETS_MAX,
  FORMULA_PRESETS_SETTINGS_KEY,
  normalizeFormulaPresets,
  readFormulaPresets,
} from './formula-presets.util.js';

describe('formula presets', () => {
  it('reads nothing when unset or malformed', () => {
    expect(readFormulaPresets({})).toEqual([]);
    expect(readFormulaPresets(null)).toEqual([]);
    expect(readFormulaPresets({ [FORMULA_PRESETS_SETTINGS_KEY]: 'x' })).toEqual([]);
    expect(
      readFormulaPresets({
        [FORMULA_PRESETS_SETTINGS_KEY]: [
          { id: 'a', name: 'Area', expression: 'l * w' },
          { id: 'b', name: 'Bad' },
          null,
        ],
      }),
    ).toEqual([{ id: 'a', name: 'Area', expression: 'l * w' }]);
  });

  it('trims, keeps ids and makes ids for new presets', () => {
    const out = normalizeFormulaPresets([
      { id: 'keep', name: ' Area ', expression: ' {length} * {width} ', description: ' sq ' },
      { name: 'Total', expression: '{qty} * {rate}', description: '' },
    ]);
    expect(out[0]).toEqual({ id: 'keep', name: 'Area', expression: '{length} * {width}', description: 'sq' });
    expect(out[1].id).toMatch(/[0-9a-f-]{36}/);
    expect(out[1]).not.toHaveProperty('description');
  });

  it('gives a fresh id to a repeated id', () => {
    const out = normalizeFormulaPresets([
      { id: 'x', name: 'A', expression: '1' },
      { id: 'x', name: 'B', expression: '2' },
    ]);
    expect(out[0].id).toBe('x');
    expect(out[1].id).not.toBe('x');
  });

  it('rejects bad input', () => {
    const bad = (v: unknown) => expect(() => normalizeFormulaPresets(v)).toThrow(BadRequestException);
    bad('nope');
    bad([{ name: '', expression: '1' }]);
    bad([{ name: 'A', expression: '  ' }]);
    bad([{ name: 'x'.repeat(81), expression: '1' }]);
    bad([{ name: 'A', expression: '1'.repeat(2001) }]);
    bad([{ name: 'A', expression: '1', description: 'd'.repeat(301) }]);
    bad([{ name: 'A', expression: '1' }, { name: 'a', expression: '2' }]);
    bad(Array.from({ length: FORMULA_PRESETS_MAX + 1 }, (_, i) => ({ name: `n${i}`, expression: '1' })));
    expect(normalizeFormulaPresets([])).toEqual([]);
  });
});
