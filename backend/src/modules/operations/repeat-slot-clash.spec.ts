import { BadRequestException } from '@nestjs/common';
import type { OpsFieldDefinition } from '../../core/database/schema/operations.js';
import { assertNoRepeatSlotClash } from './operations.service.js';

/**
 * The trap this guards (hit for real on Cutting Main Forma, 12 Nov): "ब्लॉक वज़न" has key
 * `new_field`, so inside a repeat group its rows save as new_field_1, new_field_2… and
 * new_field_6 is already the "Machine" question.
 */
describe('repeat rows must not save over another question', () => {
  const cutting = (): OpsFieldDefinition[] =>
    [
      { key: 'new_field_5', label: 'दिनांक', type: 'date' },
      { key: 'new_field_6', label: 'Machine', type: 'select', options: ['Thin Wire'] },
      { key: 'field_2', label: 'Blocks on trolley', type: 'number' },
      {
        key: 'blocks',
        label: 'Block',
        type: 'group',
        repeatMode: 'count_field',
        repeatFromField: 'field_2',
        repeatMax: 20,
        fields: [
          { key: 'field_3', label: 'Block no', type: 'lookup', referenceFormId: 'start' },
          { key: 'new_field', label: 'ब्लॉक वज़न', type: 'number' },
        ],
      },
      { key: 'new_field_7', label: 'Start reading', type: 'number' },
    ] as OpsFieldDefinition[];

  it('refuses the clash, naming the row question and what it would overwrite', () => {
    let msg = '';
    try {
      assertNoRepeatSlotClash(cutting(), 'form');
    } catch (e) {
      msg = (e as BadRequestException).message;
    }
    // Row 5 is the first clash: new_field_5 is already दिनांक.
    expect(msg).toContain('new_field');
    expect(msg).toContain('new_field_5');
    expect(msg).toContain('दिनांक');
  });

  it('is happy once the row question has its own key', () => {
    const fixed = cutting();
    const group = fixed.find((f) => f.key === 'blocks')!;
    group.fields![1] = { key: 'block_weight', label: 'ब्लॉक वज़न', type: 'number' } as OpsFieldDefinition;
    expect(() => assertNoRepeatSlotClash(fixed, 'form')).not.toThrow();
  });

  it('catches a follow-up question too (लंबाई over ऊंचाई)', () => {
    const fields = [
      { key: 'count', label: 'Rows', type: 'number' },
      {
        key: 'rows',
        label: 'Row',
        type: 'group',
        repeatFromField: 'count',
        repeatMax: 5,
        fields: [
          {
            key: 'slabs',
            label: 'Slabs',
            type: 'number',
            fields: [{ key: 'follow_up_field', label: 'लंबाई', type: 'number' }],
          },
          { key: 'follow_up_field_2', label: 'ऊंचाई', type: 'number' },
        ],
      },
    ] as OpsFieldDefinition[];
    expect(() => assertNoRepeatSlotClash(fields, 'form')).toThrow(/लंबाई|follow_up_field/);
  });

  it('leaves a form with no repeat group alone', () => {
    const flat = [
      { key: 'new_field', label: 'Weight', type: 'number' },
      { key: 'new_field_6', label: 'Machine', type: 'select', options: ['a'] },
    ] as OpsFieldDefinition[];
    expect(() => assertNoRepeatSlotClash(flat, 'form')).not.toThrow();
  });
});
