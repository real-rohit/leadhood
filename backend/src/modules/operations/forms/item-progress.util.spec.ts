import { answerText, buildItemProgress, emptyItemProgress } from './item-progress.util.js';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

const START = '11111111-1111-4111-8111-111111111111';
const CUT_A = '22222222-2222-4222-8222-222222222222';
const CUT_B = '33333333-3333-4333-8333-333333333333';
const POLISH = '44444444-4444-4444-8444-444444444444';
const ROW1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ROW2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ROW3 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const startFields = [
  { key: 'item_no', label: 'Item No', type: 'text' },
  { key: 'grade', label: 'Grade', type: 'text' },
  { key: 'supplier', label: 'Supplier', type: 'select' },
] as unknown as OpsFieldDefinition[];

const template = {
  id: 'tpl-1',
  name: 'Production',
  startFormId: START,
  subjectKeyField: 'item_no',
  subjectLabel: null,
  infoFields: ['grade', 'supplier', 'item_no'],
};

const base = {
  template,
  chains: [{ id: 'tpl-1', name: 'Production' }],
  startFields,
  steps: [
    { key: 'cut', name: 'Cutting Stage', formIds: [CUT_A, CUT_B] },
    { key: 'polish', name: 'Polish', formIds: [POLISH, START] },
  ],
  startRows: [
    { id: ROW1, payload: { item_no: '7/2343', grade: 'A', supplier: { label: 'North' } }, createdAt: '2026-10-01' },
    { id: ROW2, payload: { item_no: 'X-90', grade: 'B' }, createdAt: '2026-10-02' },
    { id: ROW3, payload: { item_no: '', grade: '' }, createdAt: '2026-10-03' },
  ],
  workFormFields: new Map<string, OpsFieldDefinition[]>([
    [POLISH, [{ key: 'which', label: 'Which', type: 'lookup', referenceFormId: START }] as unknown as OpsFieldDefinition[]],
    [CUT_B, [{ key: 'item_no', label: 'Item', type: 'text' }] as unknown as OpsFieldDefinition[]],
  ]),
};

describe('buildItemProgress', () => {
  it('returns the empty shape when there is no chain', () => {
    const out = buildItemProgress({ ...base, template: null, workRows: [] });
    expect(out).toEqual(emptyItemProgress(base.chains));
    expect(out.steps).toEqual([]);
    expect(out.blocks).toEqual([]);
  });

  it('builds columns, labels and info from the chain config', () => {
    const out = buildItemProgress({ ...base, workRows: [] });
    expect(out.templateId).toBe('tpl-1');
    expect(out.subjectLabel).toBeNull();
    expect(out.subjectKeyLabel).toBe('Item No');
    expect(out.steps).toEqual([
      { key: 'cut', label: 'Cutting Stage' },
      { key: 'polish', label: 'Polish' },
    ]);
    // subject key field is not repeated as an info column
    expect(out.infoFields).toEqual([
      { key: 'grade', label: 'Grade' },
      { key: 'supplier', label: 'Supplier' },
    ]);
    expect(out.blocks[0]).toMatchObject({
      id: ROW1,
      subjectKey: '7/2343',
      blockNumber: '7/2343',
      info: { grade: 'A', supplier: 'North' },
      work: { cut: false, polish: false },
    });
  });

  it('marks a step done by submission id or by number (same rules as before)', () => {
    const out = buildItemProgress({
      ...base,
      workRows: [
        // id anywhere on the slip (legacy scan)
        { formId: CUT_A, payload: { pick: { submissionId: ROW1 } } },
        // number in the "n/code" shape anywhere on the slip (legacy scan)
        { formId: POLISH, payload: { note: '7/2343' } },
        // a number in another shape only counts on the slip's own item field
        { formId: CUT_B, payload: { item_no: 'x-90', remark: 'X-90' } },
        // start-form entries never count as step work
        { formId: START, payload: { item_no: '7/2343' } },
      ],
    });
    const [r1, r2, r3] = out.blocks;
    expect(r1.work).toEqual({ cut: true, polish: true });
    expect(r2.work).toEqual({ cut: true, polish: false });
    expect(r3.work).toEqual({ cut: false, polish: false });
  });

  it('ignores free text that is not an item reference', () => {
    const out = buildItemProgress({
      ...base,
      workRows: [{ formId: CUT_A, payload: { remark: 'X-90', qty: '12' } }],
    });
    expect(out.blocks[1].work.cut).toBe(false);
  });

  it('uses the chain item word when set', () => {
    const out = buildItemProgress({
      ...base,
      template: { ...template, subjectLabel: '  Order ' },
      workRows: [],
    });
    expect(out.subjectLabel).toBe('Order');
  });
});

describe('answerText', () => {
  it('reads text, numbers, lists and lookup objects', () => {
    expect(answerText(' a ')).toBe('a');
    expect(answerText(12)).toBe('12');
    expect(answerText(['a', { label: 'b' }, null])).toBe('a, b');
    expect(answerText({ value: 'v' })).toBe('v');
    expect(answerText({})).toBe('');
    expect(answerText(null)).toBe('');
  });
});
