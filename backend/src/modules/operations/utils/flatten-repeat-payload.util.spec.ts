import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  applyGroupInheritDefaults,
  extractSubformRows,
  flattenRepeatGroupsInPayload,
  opsRepeatSlotKey,
} from './flatten-repeat-payload.util.js';

const group: OpsFieldDefinition = {
  key: 'blocks_info',
  label: 'Blocks ki Jaankari',
  type: 'group',
  repeatMode: 'manual',
  fields: [
    { key: 'block_number', label: 'Block Number', type: 'text' },
    { key: 'length', label: 'Length', type: 'number' },
    { key: 'width', label: 'Width', type: 'number' },
    { key: 'height', label: 'Height', type: 'number' },
    { key: 'weight', label: 'Weight', type: 'number' },
  ],
};

const counted: OpsFieldDefinition[] = [
  { key: 'block_count', label: 'Kitne blocks', type: 'integer' },
  {
    ...group,
    key: 'blocks_info',
    repeatMode: 'count_field',
    repeatFromField: 'block_count',
  },
];

describe('flattenRepeatGroupsInPayload', () => {
  it('maps array under the group key to slotted keys', () => {
    const out = flattenRepeatGroupsInPayload([group], {
      yard: 'A',
      blocks_info: [
        { block_number: '1', length: 10, width: 2, height: 1, weight: 5 },
        { Length: 12, width: 3, height: 1, weight: 6, block_number: '2' },
      ],
    });
    expect(out.yard).toBe('A');
    expect(out.blocks_info).toBeUndefined();
    expect(out.__repeat_blocks_info).toBe(2);
    expect(out.block_number_1).toBe('1');
    expect(out.length_1).toBe(10);
    expect(out.block_number_2).toBe('2');
    expect(out.length_2).toBe(12);
  });

  it('accepts { rows: [] } and numbered objects', () => {
    const rows = flattenRepeatGroupsInPayload([group], {
      blocks_info: { rows: [{ block_number: '1', length: 8 }] },
    });
    expect(rows.block_number_1).toBe('1');
    expect(rows.length_1).toBe(8);

    const numbered = flattenRepeatGroupsInPayload([group], {
      blocks_info: { 1: { block_number: '9', length: 1 }, 2: { block_number: '8', length: 2 } },
    });
    expect(numbered.block_number_1).toBe('9');
    expect(numbered.block_number_2).toBe('8');
    expect(numbered.__repeat_blocks_info).toBe(2);
  });

  it('fills repeatFromField from array length when count is missing', () => {
    const out = flattenRepeatGroupsInPayload(counted, {
      blocks_info: [{ block_number: '1', length: 4 }, { block_number: '2', length: 5 }],
    });
    expect(out.block_count).toBe(2);
    expect(out.length_1).toBe(4);
    expect(out.length_2).toBe(5);
  });

  it('promotes a single unslotted row', () => {
    const out = flattenRepeatGroupsInPayload([group], {
      block_number: '1',
      length: 10,
      width: 2,
    });
    expect(out.block_number_1).toBe('1');
    expect(out.length_1).toBe(10);
    expect(out.block_number).toBeUndefined();
    expect(out.__repeat_blocks_info).toBe(1);
  });

  it('leaves already-slotted dashboard payload alone', () => {
    const out = flattenRepeatGroupsInPayload([group], {
      __repeat_blocks_info: 1,
      block_number_1: '1',
      length_1: 10,
    });
    expect(out.block_number_1).toBe('1');
    expect(out.length_1).toBe(10);
    expect(out.__repeat_blocks_info).toBe(1);
  });

  it('does not overwrite existing slotted keys', () => {
    const out = flattenRepeatGroupsInPayload([group], {
      block_number_1: 'keep',
      blocks_info: [{ block_number: 'drop', length: 99 }],
    });
    expect(out.block_number_1).toBe('keep');
    expect(out.length_1).toBe(99);
  });

  it('flattens an array even when the group is not marked repeatable', () => {
    const unmarked: OpsFieldDefinition = {
      key: 'blocks_info',
      label: 'Blocks',
      type: 'group',
      fields: [{ key: 'block_number', label: 'Block Number', type: 'text' }],
    };
    const out = flattenRepeatGroupsInPayload([unmarked], {
      blocks_info: [{ block_number: 'A1' }],
    });
    expect(out.block_number_1).toBe('A1');
    expect(out.__repeat_blocks_info).toBe(1);
    expect(out.blocks_info).toBeUndefined();
  });

  it('parses a JSON string array from MCP', () => {
    const out = flattenRepeatGroupsInPayload([group], {
      blocks_info: JSON.stringify([{ block_number: '9', length: 3 }]),
    });
    expect(out.block_number_1).toBe('9');
    expect(out.length_1).toBe(3);
  });
});

describe('applyGroupInheritDefaults', () => {
  it('fills empty matching child slots from the parent field', () => {
    const fields: OpsFieldDefinition[] = [
      { key: 'quality', label: 'Quality', type: 'select', options: ['A', 'B'] },
      {
        ...group,
        inheritFromKey: 'quality',
        fields: [
          { key: 'quality', label: 'Quality', type: 'select', options: ['A', 'B'] },
          { key: 'block_number', label: 'Block Number', type: 'text' },
        ],
      },
    ];
    const out = applyGroupInheritDefaults(fields, {
      quality: 'A',
      __repeat_blocks_info: 2,
      block_number_1: '1',
      quality_1: 'B',
      block_number_2: '2',
    });
    expect(out.quality_1).toBe('B');
    expect(out.quality_2).toBe('A');
  });
});

describe('opsRepeatSlotKey', () => {
  it('follows dashboard slot rules', () => {
    expect(opsRepeatSlotKey('length', 1)).toBe('length_1');
    expect(opsRepeatSlotKey('next_assignee_', 2)).toBe('next_assignee_2');
    expect(opsRepeatSlotKey('block__n__', 3)).toBe('block3');
  });
});

describe('extractSubformRows', () => {
  it('unwraps stored submission rows', () => {
    expect(
      extractSubformRows([
        { submissionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', payload: { length: 10 } },
      ]),
    ).toEqual([
      { length: 10, submissionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    ]);
  });

  it('accepts a raw array of answers', () => {
    expect(extractSubformRows([{ length: 1, width: 2 }])).toEqual([{ length: 1, width: 2 }]);
  });
});

describe('repeat rows with follow-up questions', () => {
  const fields = [
    { key: 'count', label: 'Blocks', type: 'number' },
    {
      key: 'blocks',
      label: 'Block',
      type: 'group',
      repeatFromField: 'count',
      fields: [
        { key: 'block_number', label: 'Block no', type: 'text' },
        {
          key: 'slabs',
          label: 'Slabs',
          type: 'number',
          fields: [
            { key: 'length', label: 'Length', type: 'number' },
            { key: 'height', label: 'Height', type: 'number' },
          ],
        },
      ],
    },
  ] as OpsFieldDefinition[];

  it('slots a follow-up answer sent inside a row (MCP)', () => {
    const out = flattenRepeatGroupsInPayload(fields, {
      blocks: [
        { block_number: '9/2411', slabs: 61, length: 92, height: 52 },
        { block_number: '9/2425', slabs: 49, length: 125, height: 57 },
      ],
    });
    expect(out.length_1).toBe(92);
    expect(out.height_1).toBe(52);
    expect(out.length_2).toBe(125);
    expect(out.slabs_2).toBe(49);
    expect(out.blocks).toBeUndefined();
  });
});
