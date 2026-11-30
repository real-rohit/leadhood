import {
  CREATE_NEW_ITEM,
  answerSlotKeys,
  countAnswers,
  previewRows,
  resolveTargets,
  rewriteSlip,
  toMasterLookup,
} from './master-convert.util.js';
import type { MasterMatchItem } from './master-match.util.js';

const items: MasterMatchItem[] = [
  { id: 'a', name: 'Silvia', aliases: ['Silviya'], active: true },
  { id: 'b', name: 'Botticino', aliases: [], active: true },
];
const defined = new Set(['quality', 'qty']);

describe('master conversion', () => {
  it('finds the answer and its repeat slots', () => {
    const p = { quality: 'Silvia', quality_2: 'Botticino', quality_x: 'no', qty_1: 'x' };
    expect(answerSlotKeys(p, 'quality', defined)).toEqual(['quality', 'quality_2']);
  });

  it('counts answers and previews them against the master', () => {
    const counts = countAnswers(
      [{ quality: 'Silviya' }, { quality: 'Silviya' }, { quality: 'Bottochino' }, { quality: 'Roma Blue' }],
      'quality',
      defined,
    );
    const rows = previewRows(counts, items);
    expect(rows.map((r) => [r.value, r.count, r.kind])).toEqual([
      ['Silviya', 2, 'alias'],
      ['Bottochino', 1, 'spelling'],
      ['Roma Blue', 1, 'none'],
    ]);
  });

  it('needs the owner for spellings and unknowns', () => {
    const rows = previewRows(new Map([['Silviya', 2], ['Bottochino', 1], ['Roma Blue', 1]]), items);
    const strict = resolveTargets(rows, {}, false);
    expect([...strict.targets.keys()]).toEqual(['Silviya']);
    expect(strict.unresolved).toEqual(['Bottochino', 'Roma Blue']);
    const loose = resolveTargets(rows, { 'Roma Blue': CREATE_NEW_ITEM }, true);
    expect(loose.unresolved).toEqual([]);
    expect(loose.targets.get('Bottochino')).toBe('b');
    expect(loose.targets.get('Roma Blue')).toBe(CREATE_NEW_ITEM);
  });

  it('turns a select into a master lookup', () => {
    const out = toMasterLookup(
      { key: 'quality', label: 'Quality', type: 'select', options: ['A'] },
      { id: 'm1', nameKey: 'name' },
      { category: 'category' },
    );
    expect(out).toMatchObject({
      type: 'lookup',
      referenceFormId: 'm1',
      pullAnswerFromKey: 'name',
      lookupFillMap: { category: 'category' },
    });
    expect(out.options).toBeUndefined();
  });

  it('rewrites a slip, fills only empty details and remembers old values', () => {
    const itemsById = new Map([['a', { name: 'Silvia', payload: { name: 'Silvia', category: 'Italian Marble' } }]]);
    const targets = new Map([['Silviya', 'a']]);
    const slip = { quality: 'Silviya', category: '' };
    const out = rewriteSlip(slip, ['quality'], targets, itemsById, {
      storeName: true,
      fillMap: { category: 'category' },
    })!;
    expect(out.payload.quality).toEqual({ submissionId: 'a', value: 'Silvia', pullStatus: 'ok' });
    expect(out.payload.category).toBe('Italian Marble');
    expect(out.before).toEqual({ quality: 'Silviya', category: '' });
    const filled = rewriteSlip({ quality: 'Silviya', category: 'Old' }, ['quality'], targets, itemsById, {
      storeName: false,
      fillMap: { category: 'category' },
    })!;
    expect(filled.payload).toMatchObject({ quality: 'a', category: 'Old' });
    expect(rewriteSlip({ quality: 'Other' }, ['quality'], targets, itemsById, { storeName: false })).toBeNull();
  });
});
