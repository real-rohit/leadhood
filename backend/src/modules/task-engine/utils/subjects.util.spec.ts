import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  extractSubjectRefs,
  hiddenSubjectField,
  normalizeSubjectKey,
  payloadForSubject,
} from './subjects.util.js';

const BLOCK_FORM = '6498356d-89ba-41c4-9a33-bcbffd29f765';
const A = '1d98ae51-d71a-4145-a2ee-a34f571f883f';
const B = '8d473c8f-a325-4bb0-9590-e46f0d34eae0';

describe('extractSubjectRefs', () => {
  const thinWire: OpsFieldDefinition[] = [
    { key: 'field', type: 'text', label: 'Trolly' },
    { key: 'field_2', type: 'number', label: 'Kitne block' },
    {
      key: 'field_3',
      type: 'lookup',
      label: 'Block',
      referenceFormId: BLOCK_FORM,
      repeatFromField: 'field_2',
    },
  ];

  it('reads a lookup answer as live (real Thin wire slip shape)', () => {
    const refs = extractSubjectRefs(
      thinWire,
      {
        field: '7',
        field_2: 1,
        field_3: { value: '8/2349', pullStatus: 'ok', submissionId: A },
      },
      BLOCK_FORM,
      'block_number',
    );
    expect(refs.submissionIds).toEqual([A]);
    expect(refs.keys).toEqual(['8/2349']);
  });

  it('collects every repeat slot of a trolley with several blocks', () => {
    const refs = extractSubjectRefs(
      thinWire,
      {
        field_2: 2,
        field_3_1: { value: '8/2349', submissionId: A },
        field_3_2: { value: '9/2424', submissionId: B },
      },
      BLOCK_FORM,
      'block_number',
    );
    expect(refs.submissionIds.sort()).toEqual([A, B].sort());
    expect(refs.keys.sort()).toEqual(['8/2349', '9/2424']);
  });

  it('ignores other uuids in the slip (photos, other lookups)', () => {
    const refs = extractSubjectRefs(
      [...thinWire, { key: 'photo', type: 'file', label: 'Photo' }],
      {
        field_3: { value: '8/2349', submissionId: A },
        photo: [{ storageKey: `org/${B}.jpg` }],
      },
      BLOCK_FORM,
      'block_number',
    );
    expect(refs.submissionIds).toEqual([A]);
  });

  it('matches a plain-text block number field (Dispatch)', () => {
    const refs = extractSubjectRefs(
      [{ key: 'block_number', type: 'text', label: 'Block Number' }],
      { block_number: ' 10/2472-A ' },
      BLOCK_FORM,
      'block_number',
    );
    expect(refs).toEqual({ submissionIds: [], keys: ['10/2472-a'] });
  });

  it('reads block lookups inside repeat-group rows', () => {
    const fields: OpsFieldDefinition[] = [
      {
        key: 'rows',
        type: 'group',
        label: 'Rows',
        fields: [
          {
            key: 'blk',
            type: 'lookup',
            label: 'Block',
            referenceFormId: BLOCK_FORM,
          },
        ],
      },
    ];
    const refs = extractSubjectRefs(
      fields,
      { rows: [{ blk: { value: '1/2', submissionId: A } }] },
      BLOCK_FORM,
      null,
    );
    expect(refs.submissionIds).toEqual([A]);
  });
});

describe('normalizeSubjectKey', () => {
  it('trims and lower-cases', () => {
    expect(normalizeSubjectKey(' 9/2441-A ')).toBe('9/2441-a');
    expect(normalizeSubjectKey({ value: '9/2441' })).toBe('9/2441');
    expect(normalizeSubjectKey('')).toBeNull();
  });
});

describe('hiddenSubjectField', () => {
  const lookup = (showIf?: OpsFieldDefinition['showIf']) =>
    ({
      key: 'block_number',
      label: 'Block Number',
      type: 'lookup',
      required: true,
      referenceFormId: 'start',
      showIf,
    }) as OpsFieldDefinition;

  it('flags a block lookup hidden once another answer is filled (Fyber)', () => {
    const f = lookup({ field: 'new_field', op: 'eq', value: '' });
    expect(hiddenSubjectField([f], 'start', null)).toBe(f);
  });

  it('is fine when the block lookup is always shown', () => {
    expect(hiddenSubjectField([lookup()], 'start', null)).toBeNull();
  });

  it('is fine when another question takes its place (Dispatch "Market se")', () => {
    const fields = [
      lookup({ field: 'market_se', op: 'falsy' }),
      {
        key: 'market_block_number',
        label: 'Market block',
        type: 'text',
        showIf: { field: 'market_se', op: 'truthy' },
      } as OpsFieldDefinition,
    ];
    expect(hiddenSubjectField(fields, 'start', null)).toBeNull();
  });
});

describe('payloadForSubject', () => {
  const fields = [
    { key: 'count', label: 'Blocks on trolley', type: 'number' },
    { key: 'machine', label: 'Machine', type: 'select' },
    {
      key: 'blocks',
      label: 'Block',
      type: 'group',
      repeatFromField: 'count',
      fields: [
        { key: 'block', label: 'Block', type: 'lookup', referenceFormId: 'start' },
        { key: 'sqft', label: 'Sq ft', type: 'number' },
        { key: 'next', label: 'Next', type: 'select' },
      ],
    },
  ] as OpsFieldDefinition[];
  const idA = '330fba7d-16c2-4dc9-bb22-d785508882f4';
  const idB = 'ac186634-5ec0-49c3-b997-43c55f3a6f9b';
  const payload = {
    count: 2,
    machine: 'Thin Wire',
    block_1: { value: '9/2411', submissionId: idA },
    sqft_1: 2026,
    sqft_1__unit: 'sq ft',
    next_1: 'Fiber',
    block_2: { value: '9/2425', submissionId: idB },
    sqft_2: 2133,
    next_2: 'Dispatch',
  };

  it('gives each item its own row over the shared answers', () => {
    const b = payloadForSubject(fields, payload, 'start', null, { submissionId: idB });
    expect(b.next).toBe('Dispatch');
    expect(b.sqft).toBe(2133);
    expect(b.machine).toBe('Thin Wire');
    const a = payloadForSubject(fields, payload, 'start', null, { key: '9/2411' });
    expect(a.next).toBe('Fiber');
    expect(a.sqft__unit).toBe('sq ft');
  });

  it('reads rows sent as an array under the group key', () => {
    const listed = {
      machine: 'Thin Wire',
      blocks: [
        { block: idA, next: 'Fiber' },
        { block: idB, next: 'Dispatch' },
      ],
    };
    expect(
      payloadForSubject(fields, listed, 'start', null, { submissionId: idB }).next,
    ).toBe('Dispatch');
  });

  it('leaves a one-item slip unchanged', () => {
    const single = { block: idA, next: 'Fiber' };
    const flat = [fields[2].fields![0], fields[2].fields![2]];
    expect(payloadForSubject(flat, single, 'start', null, { submissionId: idA })).toBe(single);
  });
});
