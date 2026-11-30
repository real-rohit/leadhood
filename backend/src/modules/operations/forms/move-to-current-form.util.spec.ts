import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { movedPayload, repeatedKeys, rowsWanted } from './move-to-current-form.util.js';

/** Cutting Main Forma as it is after the trolley change: one card per block. */
const fields = [
  { key: 'new_field_5', label: 'Date', type: 'date' },
  { key: 'new_field_6', label: 'Machine', type: 'select', options: ['Thin Wire'] },
  { key: 'field_2', label: 'Blocks on trolley', type: 'number' },
  {
    key: 'blocks',
    label: 'Block',
    type: 'group',
    repeatMode: 'count_field',
    repeatFromField: 'field_2',
    fields: [
      { key: 'block_number', label: 'Block no', type: 'lookup', referenceFormId: 'start' },
      { key: 'block_weight', label: 'Weight', type: 'number', unit: 'ton, kg' },
      {
        key: 'block_slabs',
        label: 'Slabs',
        type: 'number',
        fields: [{ key: 'slab_length', label: 'Length', type: 'number' }],
      },
      { key: 'aage_kahan', label: 'Next stage', type: 'select', options: ['Fiber Stage'] },
    ],
  },
  { key: 'new_field_7', label: 'Start reading', type: 'number' },
] as OpsFieldDefinition[];

const keyMap = {
  field_3: 'block_number',
  new_field: 'block_weight',
  new_field_2: 'block_slabs',
  follow_up_field: 'slab_length',
};

describe('moving old entries onto the current form', () => {
  it('knows which questions are now rows', () => {
    const repeated = repeatedKeys(fields);
    expect(repeated.has('block_weight')).toBe(true);
    expect(repeated.has('slab_length')).toBe(true);
    expect(repeated.has('aage_kahan')).toBe(true);
    expect(repeated.has('new_field_7')).toBe(false);
    expect(repeated.has('field_2')).toBe(false);
  });

  it('renames a question and puts its answer in the first row, unit and all', () => {
    const out = movedPayload(
      {
        new_field_5: '2026-11-09',
        field_2: 1,
        field_3: { value: '7/2307', submissionId: 'abc' },
        new_field: 5.33,
        new_field__unit: 'ton',
        new_field_2: 53,
        follow_up_field: 55,
        aage_kahan: 'Fiber Stage',
        new_field_7: 82448,
      },
      keyMap,
      repeatedKeys(fields),
    );
    expect(out).toEqual({
      new_field_5: '2026-11-09',
      field_2: 1,
      block_number_1: { value: '7/2307', submissionId: 'abc' },
      block_weight_1: 5.33,
      block_weight_1__unit: 'ton',
      block_slabs_1: 53,
      slab_length_1: 55,
      // kept its key but moved into the card, so it becomes row 1 too
      aage_kahan_1: 'Fiber Stage',
      new_field_7: 82448,
    });
  });

  it('leaves an answer alone when no question claims its key', () => {
    const out = movedPayload({ source_sheet: 'whatsapp' }, keyMap, repeatedKeys(fields));
    expect(out).toEqual({ source_sheet: 'whatsapp' });
  });

  it('does not touch an entry already on the new keys', () => {
    const already = { field_2: 1, block_number_1: 'abc', aage_kahan_1: 'Fiber Stage' };
    expect(movedPayload(already, keyMap, repeatedKeys(fields))).toEqual(already);
  });

  it('counts the rows the form will ask for, so a two-block trolley is spotted', () => {
    expect(rowsWanted({ field_2: 2 }, fields)).toBe(2);
    expect(rowsWanted({ field_2: 1 }, fields)).toBe(1);
    expect(rowsWanted({}, fields)).toBe(1);
  });
});
