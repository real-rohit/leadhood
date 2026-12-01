import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { flattenRepeatGroupsInPayload } from '../../operations/utils/flatten-repeat-payload.util.js';
import { evaluateNextRules } from './rules.util.js';
import { extractSubjectRefs, payloadForSubject } from './subjects.util.js';

/**
 * A whole trolley cut in one run (Cutting Main Forma, prod shape): one set of
 * machine readings, each block its own card with its own slabs, sq ft and next
 * stage. Guards the real form layout, not a hand-written stand-in.
 */
describe('one cutting slip for a trolley of blocks', () => {
  const fields = JSON.parse(
    readFileSync(join(__dirname, 'cutting-form.fixture.json'), 'utf8'),
  ) as OpsFieldDefinition[];
  const BLOCK_FORM = '6498356d-89ba-41c4-9a33-bcbffd29f765';
  const CUTTING = '106f01d0-8228-46f8-b6b3-0b71f8385d74';
  const A = '330fba7d-16c2-4dc9-bb22-d785508882f4';
  const B = 'ac186634-5ec0-49c3-b997-43c55f3a6f9b';

  // Two blocks on trolley 11, as the web/app save them.
  const payload: Record<string, unknown> = {
    new_field_5: '2026-10-11',
    field: '11',
    new_field_6: 'Thin Wire',
    field_2: 2,
    block_number_1: { value: '9/2411', submissionId: A },
    block_weight_1: 10.14,
    block_weight_1__unit: 'ton',
    block_slabs_1: 61,
    slab_length_1: 92,
    block_sqft_1: 2026,
    aage_kahan_1: 'Fiber Stage',
    block_number_2: { value: '9/2425', submissionId: B },
    block_weight_2: 9.98,
    block_slabs_2: 49,
    slab_length_2: 125,
    block_sqft_2: 2133,
    aage_kahan_2: 'Dispatch',
    new_field_7: 67816,
    new_field_9: 68292,
  };

  const rules = [
    { go: 'fiber_italian', when: { op: 'eq' as const, field: 'aage_kahan', value: 'Fiber Stage', formId: CUTTING } },
    { go: 'dispatch', when: { op: 'eq' as const, field: 'aage_kahan', value: 'Dispatch', formId: CUTTING } },
  ];
  const stepFor = (subject: { submissionId?: string; key?: string }) =>
    evaluateNextRules(rules, {
      formId: CUTTING,
      payload: payloadForSubject(fields, payload, BLOCK_FORM, 'block_number', subject),
    });

  it('names every block on the trolley', () => {
    const refs = extractSubjectRefs(fields, payload, BLOCK_FORM, 'block_number');
    expect(refs.submissionIds.sort()).toEqual([A, B].sort());
  });

  it('sends each block where its own card says', () => {
    expect(stepFor({ submissionId: A })).toBe('fiber_italian');
    expect(stepFor({ submissionId: B })).toBe('dispatch');
  });

  it('gives each block its own slabs, length and sq ft', () => {
    const a = payloadForSubject(fields, payload, BLOCK_FORM, 'block_number', { submissionId: A });
    const b = payloadForSubject(fields, payload, BLOCK_FORM, 'block_number', { submissionId: B });
    expect([a.block_slabs, a.slab_length, a.block_sqft]).toEqual([61, 92, 2026]);
    expect([b.block_slabs, b.slab_length, b.block_sqft]).toEqual([49, 125, 2133]);
    // The trolley's own answers stay the same for both blocks.
    expect([a.field, a.new_field_7, b.field, b.new_field_7]).toEqual(['11', 67816, '11', 67816]);
  });

  it('still works for a blade slip with one block', () => {
    const blade = {
      new_field_6: '21 Blade',
      field_2: 1,
      block_number_1: { value: '11/2534', submissionId: A },
      block_slabs_1: 72,
      aage_kahan_1: 'Dispatch',
    };
    expect(
      evaluateNextRules(rules, {
        formId: CUTTING,
        payload: payloadForSubject(fields, blade, BLOCK_FORM, 'block_number', { submissionId: A }),
      }),
    ).toBe('dispatch');
  });

  it('accepts a trolley sent as rows from MCP', () => {
    const flat = flattenRepeatGroupsInPayload(fields, {
      new_field_6: 'Thin Wire',
      field_2: 2,
      blocks: [
        { block_number: A, block_slabs: 61, slab_length: 92, aage_kahan: 'Fiber Stage' },
        { block_number: B, block_slabs: 49, slab_length: 125, aage_kahan: 'Dispatch' },
      ],
    });
    expect(flat.slab_length_2).toBe(125);
    expect(stepFor.call(null, { submissionId: B })).toBe('dispatch');
    expect(
      evaluateNextRules(rules, {
        formId: CUTTING,
        payload: payloadForSubject(fields, flat, BLOCK_FORM, 'block_number', { submissionId: A }),
      }),
    ).toBe('fiber_italian');
  });
});
