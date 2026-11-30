import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  applyPushToRepeatGroupSlots,
  applyPushToSubformRows,
  collectPushToSubform,
} from './push-to-subform.util.js';

describe('push to subform', () => {
  const fields: OpsFieldDefinition[] = [
    {
      key: 'quality',
      label: 'Quality',
      type: 'select',
      options: ['Marble', 'Granite'],
      pushToSubform: { subformKey: 'blocks_ki_jaankari', childFieldKey: 'new_field' },
    },
    {
      key: 'blocks_ki_jaankari',
      label: 'Blocks',
      type: 'subform',
      referenceFormId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    },
  ];

  it('collects the parent → child link', () => {
    expect(collectPushToSubform(fields)).toEqual([
      {
        sourceKey: 'quality',
        subformKey: 'blocks_ki_jaankari',
        childFieldKey: 'new_field',
      },
    ]);
  });

  it('fills empty child rows from parent and leaves overrides', () => {
    const rows = applyPushToSubformRows(fields, { quality: 'Marble' }, 'blocks_ki_jaankari', [
      {},
      { new_field: 'Granite' },
    ]);
    expect(rows[0].new_field).toBe('Marble');
    expect(rows[1].new_field).toBe('Granite');
  });
});

describe('push to repeat group slots', () => {
  it('copies parent select into empty slotted child keys', () => {
    const tree: OpsFieldDefinition[] = [
      {
        key: 'quality',
        label: 'Quality',
        type: 'select',
        options: ['Marble'],
        pushToSubform: { subformKey: 'blocks_info', childFieldKey: 'quality' },
      },
      {
        key: 'blocks_info',
        label: 'Blocks',
        type: 'group',
        repeatMode: 'manual',
        fields: [{ key: 'quality', label: 'Quality', type: 'text' }],
      },
    ];
    const out = applyPushToRepeatGroupSlots(tree, {
      quality: 'Marble',
      __repeat_blocks_info: 2,
      quality_1: '',
    });
    expect(out.quality_1).toBe('Marble');
    expect(out.quality_2).toBe('Marble');
  });

  it('copies New Quality follow-up text into each block row', () => {
    const tree: OpsFieldDefinition[] = [
      {
        key: 'quality',
        label: 'QUALITY',
        type: 'select',
        options: ['Alaska Brown', 'New Quality'],
        pushToSubform: { subformKey: 'blocks_info', childFieldKey: 'quality' },
        fields: [
          {
            key: 'new_quality_name',
            label: 'New Quality ka naam likho',
            type: 'text',
            showIf: { field: 'quality', op: 'eq', value: 'New Quality' },
          },
        ],
      },
      {
        key: 'blocks_info',
        label: 'Blocks',
        type: 'group',
        repeatMode: 'manual',
        fields: [
          {
            key: 'quality',
            label: 'Quality',
            type: 'select',
            options: ['Alaska Brown', 'New Quality'],
            fields: [
              {
                key: 'block_new_quality',
                label: 'new quality ka naam kya h?',
                type: 'text',
                showIf: { field: 'quality', op: 'eq', value: 'New Quality' },
              },
            ],
          },
        ],
      },
    ];
    const out = applyPushToRepeatGroupSlots(tree, {
      quality: 'New Quality',
      new_quality_name: 'bnbbn',
      __repeat_blocks_info: 2,
    });
    expect(out.quality_1).toBe('New Quality');
    expect(out.block_new_quality_1).toBe('bnbbn');
    expect(out.block_new_quality_2).toBe('bnbbn');
  });
});
