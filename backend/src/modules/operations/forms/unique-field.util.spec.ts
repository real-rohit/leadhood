import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  collectUniqueFieldDefs,
  duplicateUniqueInPayload,
  normalizeUniqueValue,
  uniqueSlotKeyMatches,
  valuesForUniqueField,
} from './unique-field.util.js';

describe('unique field util', () => {
  const fields: OpsFieldDefinition[] = [
    { key: 'party', label: 'Party', type: 'text' },
    {
      key: 'blocks',
      label: 'Blocks',
      type: 'group',
      repeatMode: 'manual',
      fields: [
        { key: 'block_number', label: 'Block Number', type: 'text', unique: true },
        { key: 'length', label: 'Length', type: 'number' },
      ],
    },
  ];

  it('collects unique defs from repeat groups', () => {
    expect(collectUniqueFieldDefs(fields).map((f) => f.key)).toEqual(['block_number']);
  });

  it('does not treat sibling new_field_2 as a slot of new_field', () => {
    expect(
      uniqueSlotKeyMatches(
        'new_field',
        'new_field_2',
        new Set(['new_field', 'new_field_2', 'new_field_3']),
      ),
    ).toBe(false);
    expect(uniqueSlotKeyMatches('quality', 'quality_1', new Set(['quality']))).toBe(true);
  });

  it('normalizes 502 and " 502 "', () => {
    expect(normalizeUniqueValue(502)).toBe('502');
    expect(normalizeUniqueValue(' 502 ')).toBe('502');
    expect(normalizeUniqueValue('')).toBeNull();
  });

  it('flags the same block number twice on one slip', () => {
    expect(
      duplicateUniqueInPayload(fields, {
        block_number_1: '502',
        block_number_2: 502,
      }),
    ).toEqual({ label: 'Block Number', value: '502', type: 'text' });
    expect(
      duplicateUniqueInPayload(fields, {
        block_number_1: '501',
        block_number_2: '502',
      }),
    ).toBeNull();
  });

  it('reads slotted values', () => {
    expect(
      valuesForUniqueField({ block_number_1: '105', length_1: 2 }, 'block_number'),
    ).toEqual(['105']);
  });

  it('does not treat parent quality and block-row quality as the same unique field', () => {
    const withQuality: OpsFieldDefinition[] = [
      { key: 'quality', label: 'Quality', type: 'select', unique: true, options: ['Alaska Brown'] },
      {
        key: 'blocks',
        label: 'Blocks',
        type: 'group',
        repeatMode: 'manual',
        fields: [
          { key: 'block_number', label: 'Block Number', type: 'text', unique: true },
          { key: 'quality', label: 'Quality', type: 'text' },
        ],
      },
    ];
    expect(
      duplicateUniqueInPayload(withQuality, {
        quality: 'Alaska Brown',
        quality_1: 'Alaska Brown',
        block_number_1: '1',
      }),
    ).toBeNull();
  });

  it('treats lookup pulled objects as the referenced submission id', () => {
    const lookupFields: OpsFieldDefinition[] = [
      { key: 'konsa_block', label: 'konsa block', type: 'lookup', unique: true },
    ];
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    expect(
      normalizeUniqueValue({ submissionId: id, value: 106, pullStatus: 'ok' }),
    ).toBe(id);
    expect(
      duplicateUniqueInPayload(lookupFields, {
        konsa_block: id,
      }),
    ).toBeNull();
    expect(collectUniqueFieldDefs(lookupFields).map((f) => f.key)).toEqual(['konsa_block']);
  });
});
