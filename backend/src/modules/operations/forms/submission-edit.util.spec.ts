import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  mergeEditedAnswers,
  stockUseEditDiff,
  storedSubformRows,
  subformRowLabel,
} from './submission-edit.util.js';

describe('submission edit helpers', () => {
  it('reads saved subform rows and skips rows without an id', () => {
    expect(
      storedSubformRows([
        { submissionId: 'a', payload: { size: 10 } },
        { payload: { size: 2 } },
        'b',
        { submissionId: ' c ' },
      ]),
    ).toEqual([
      { submissionId: 'a', payload: { size: 10 } },
      { submissionId: 'c', payload: {} },
    ]);
    expect(storedSubformRows(null)).toEqual([]);
  });

  it('applies only what the editor changed over the row as it is now', () => {
    const current = { code: 'X1', size: 12, weight: 5 }; // weight was filled on its own form
    const before = { code: 'X1', size: 10 }; // what the parent showed
    const edited = { code: 'X1', size: 11 }; // editor fixed the size only
    expect(mergeEditedAnswers(current, before, edited)).toEqual({ code: 'X1', size: 11, weight: 5 });
  });

  it('lets a cleared answer through', () => {
    expect(mergeEditedAnswers({ note: 'old' }, { note: 'old' }, { note: '' })).toEqual({ note: '' });
    expect(mergeEditedAnswers({ note: 'old' }, { note: 'old' }, {})).toEqual({ note: null });
  });

  it('without a before, the edited answers win', () => {
    expect(mergeEditedAnswers({ a: 1, b: 2 }, undefined, { a: 3 })).toEqual({ a: 3, b: 2 });
  });

  it('names a row by its first filled plain answer', () => {
    const fields = [
      { key: 'pic', label: 'Photo', type: 'file' },
      { key: 'code', label: 'Code', type: 'text' },
    ] as OpsFieldDefinition[];
    expect(subformRowLabel(fields, { pic: [], code: '10/2513' })).toBe('Code: 10/2513');
    expect(subformRowLabel(fields, {})).toBe('Ye row');
  });

  describe('stockUseEditDiff', () => {
    const moves = [
      { itemId: 'glue', direction: 'out', qty: '10.000', note: '10 kg' },
      { itemId: 'glue', direction: 'out', qty: '-3.000', note: 'edit: 7 kg' }, // earlier edit return
      { itemId: 'glue', direction: 'in', qty: '50.000', note: 'imp:s1:1|Glue' }, // import, not use
      { itemId: 'resin', direction: 'out', qty: '4.000', note: '4 l' },
      { itemId: 'old', direction: 'out', qty: '2.000', note: '2 kg' },
    ];

    it('books only the difference against what the slip already took', () => {
      const diff = stockUseEditDiff(moves, new Map([['glue', 9], ['resin', 4]]), ['glue', 'resin']);
      expect([...diff]).toEqual([['glue', 2]]); // took 7 net, wants 9; resin unchanged
    });

    it('returns stock when an answer is lowered or cleared', () => {
      const diff = stockUseEditDiff(moves, new Map([['glue', 5]]), ['glue', 'resin']);
      expect(diff.get('glue')).toBe(-2);
      expect(diff.get('resin')).toBe(-4);
    });

    it('leaves items no longer linked alone', () => {
      expect(stockUseEditDiff(moves, new Map(), ['glue']).has('old')).toBe(false);
    });

    it('books the full amount when nothing was taken before', () => {
      expect(stockUseEditDiff([], new Map([['glue', 3]]), ['glue']).get('glue')).toBe(3);
    });
  });
});
