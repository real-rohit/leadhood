import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  answerText,
  cardAnswers,
  editChanges,
  historyRange,
  itemLabelOf,
} from './work-history.util.js';

const fields = [
  { key: 'block', label: 'Block Number', type: 'lookup' },
  { key: 'machine', label: 'Machine', type: 'select' },
  { key: 'photo', label: 'Photo', type: 'file' },
  { key: 'slabs', label: 'Total Slabs', type: 'number' },
  {
    key: 'g',
    label: 'Size',
    type: 'group',
    fields: [{ key: 'len', label: 'Length', type: 'number' }],
  },
] as OpsFieldDefinition[];

describe('work history util', () => {
  it('range: org days, a week by default, swapped when reversed', () => {
    const now = new Date('2026-11-06T10:00:00Z');
    const r = historyRange(undefined, undefined, 'Asia/Kolkata', now);
    expect([r.fromKey, r.toKey]).toEqual(['2026-10-31', '2026-11-06']);
    expect(r.start.toISOString()).toBe('2026-10-30T18:30:00.000Z');
    expect(r.end.toISOString()).toBe('2026-11-06T18:30:00.000Z');
    const s = historyRange('2026-11-05', '2026-11-01', 'Asia/Kolkata', now);
    expect([s.fromKey, s.toKey]).toEqual(['2026-11-01', '2026-11-05']);
  });

  it('answer text: lookups, lists, units, empty', () => {
    expect(answerText({ b: { value: '10/2493', submissionId: 'x' } }, 'b')).toBe('10/2493');
    expect(answerText({ w: 12.5, w__unit: 'ton' }, 'w')).toBe('12.5 ton');
    expect(answerText({ m: ['A', 'B'] }, 'm')).toBe('A, B');
    expect(answerText({ e: '' }, 'e')).toBe('');
  });

  it('item: chain record key first, else the first lookup answer', () => {
    expect(itemLabelOf(fields, { block: { value: '7/2270' } }, '10/2493').label).toBe('10/2493');
    expect(itemLabelOf(fields, { block: { value: '7/2270' } })).toEqual({ label: '7/2270', key: 'block' });
    expect(itemLabelOf(fields, {}).label).toBeNull();
  });

  it('card answers: owner picks win; else first short answers without the item or files', () => {
    const p = { block: { value: '7/2270' }, machine: '21 Blade', photo: [{ fileName: 'a.jpg' }], slabs: 42, len: 120 };
    expect(cardAnswers(fields, p, undefined, 'block')).toEqual([
      { label: 'Machine', value: '21 Blade' },
      { label: 'Total Slabs', value: '42' },
      { label: 'Length', value: '120' },
    ]);
    expect(cardAnswers(fields, p, ['slabs'], 'block')).toEqual([{ label: 'Total Slabs', value: '42' }]);
  });

  it('edit changes: only answers that really changed, labelled', () => {
    expect(
      editChanges(fields, { slabs: 40, machine: '21 Blade' }, { slabs: 42, machine: '21 Blade' }, []),
    ).toEqual([{ key: 'slabs', label: 'Total Slabs', old: '40', new: '42' }]);
    expect(editChanges(fields, { slabs: 40 }, { slabs: 42 }, ['machine'])).toEqual([]);
  });
});
