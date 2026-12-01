import type { OpsFieldDefinition } from '../../core/database/schema/operations.js';
import { OperationsService } from './operations.service.js';

/**
 * Hit for real on Cutting Main Forma (13 Nov): "Total slabs" sits in the Block repeat
 * group and asks length / height / thickness as follow-ups. Those answers were dropped
 * on every save, because a row only kept its top-level questions.
 */
describe('repeat rows keep their follow-up answers', () => {
  const service = new OperationsService({} as never, {} as never);

  const cutting = (): OpsFieldDefinition[] =>
    [
      {
        key: 'machine',
        label: 'Machine',
        type: 'select',
        options: ['Thin Wire', '10 Blade'],
      },
      {
        key: 'count',
        label: 'Blocks on trolley',
        type: 'number',
        required: true,
      },
      {
        key: 'blocks',
        label: 'Block',
        type: 'group',
        repeatMode: 'count_field',
        repeatFromField: 'count',
        repeatMax: 20,
        fields: [
          {
            key: 'block_weight',
            label: 'Weight',
            type: 'number',
            showIf: { field: 'machine', op: 'eq', value: 'Thin Wire' },
          },
          {
            key: 'block_slabs',
            label: 'Total slabs',
            type: 'number',
            fields: [
              {
                key: 'slab_length',
                label: 'Length',
                type: 'number',
                showIf: { field: 'block_slabs', op: 'truthy' },
              },
              {
                key: 'slab_height',
                label: 'Height',
                type: 'number',
                showIf: { field: 'block_slabs', op: 'truthy' },
              },
            ],
          },
        ],
      },
    ] as OpsFieldDefinition[];

  it('saves each row’s follow-ups in that row’s slot', () => {
    const out = service.validatePayload(cutting(), {
      machine: 'Thin Wire',
      count: 2,
      block_weight_1: 8.17,
      block_slabs_1: 59,
      slab_length_1: 75,
      slab_height_1: 57,
      block_weight_2: 8.285,
      block_slabs_2: 56,
      slab_length_2: 79,
      slab_height_2: 59,
    });
    expect(out).toEqual({
      machine: 'Thin Wire',
      count: 2,
      block_weight_1: 8.17,
      block_slabs_1: 59,
      slab_length_1: 75,
      slab_height_1: 57,
      block_weight_2: 8.285,
      block_slabs_2: 56,
      slab_length_2: 79,
      slab_height_2: 59,
    });
  });

  it('reads “show when” from the same row, not from another one', () => {
    const out = service.validatePayload(cutting(), {
      machine: 'Thin Wire',
      count: 2,
      block_slabs_1: 59,
      slab_length_1: 75,
      // Row 2 has no slab count, so its follow-ups are not asked.
      slab_length_2: 79,
    });
    expect(out.slab_length_1).toBe(75);
    expect(out).not.toHaveProperty('slab_length_2');
  });

  it('still hides a row question by an answer outside the row', () => {
    const out = service.validatePayload(cutting(), {
      machine: '10 Blade',
      count: 1,
      block_weight_1: 8.17,
      block_slabs_1: 59,
    });
    expect(out).not.toHaveProperty('block_weight_1');
    expect(out.block_slabs_1).toBe(59);
  });
});
