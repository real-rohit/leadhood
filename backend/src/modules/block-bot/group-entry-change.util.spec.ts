import type { FormFieldDef } from './group-action-flow.util.js';
import {
  applyFormChange,
  changeSummaryText,
  entryLabel,
  isDeleteText,
  isQuestionText,
  lotStatusCommand,
  quotedMessageId,
} from './group-entry-change.util.js';

const VISITOR: FormFieldDef[] = [
  {
    key: 'visiting_date',
    label: 'Visiting Date',
    type: 'date',
    required: true,
  },
  {
    key: 'customer_name',
    label: 'Customer Name',
    type: 'text',
    required: true,
  },
  { key: 'customer_city', label: 'Customer City', type: 'text' },
  {
    key: 'customer_category',
    label: 'Customer Category',
    type: 'select',
    options: ['Dukandaar', 'Builder'],
  },
];
const ARRIVAL: FormFieldDef[] = [
  { key: 'total_blocks', label: 'Total Blocks', type: 'number' },
  {
    key: 'blocks',
    label: 'Blocks',
    type: 'subform',
    referenceFormId: 'x',
    repeatFromField: 'total_blocks',
  },
];
const CHILD: FormFieldDef[] = [
  { key: 'block_number', label: 'Block Number', type: 'text', required: true },
  { key: 'length', label: 'Length', type: 'number' },
];

describe('reply to edit / delete', () => {
  it('finds the quoted message id', () => {
    expect(
      quotedMessageId({
        message: {
          extendedTextMessage: {
            text: 'delete',
            contextInfo: { stanzaId: 'ABC' },
          },
        },
      }),
    ).toBe('ABC');
    expect(
      quotedMessageId({
        contextInfo: { stanzaId: 'XYZ' },
        message: { conversation: 'hi' },
      }),
    ).toBe('XYZ');
    expect(quotedMessageId({ message: { conversation: 'hi' } })).toBeNull();
  });

  it('tells delete from edit', () => {
    for (const t of [
      'delete',
      'Hata do',
      'isko delete karo',
      'remove',
      '🗑️',
      'undo',
    ])
      expect(isDeleteText(t)).toBe(true);
    for (const t of [
      'city Ajmer kar do',
      'delete nahi, city badlo Jaipur se Ajmer aur category builder kar do please',
    ])
      expect(isDeleteText(t)).toBe(false);
  });

  it('changes only the asked fields and matches options', () => {
    const current = {
      visiting_date: '2026-10-05',
      customer_name: 'Ramesh Jain',
      customer_city: 'Jaipur',
      customer_category: 'Dukandaar',
    };
    const r = applyFormChange(
      VISITOR,
      null,
      current,
      { customer_city: 'Ajmer', customer_category: 'builder' },
      null,
    );
    expect(r.payload).toEqual({
      ...current,
      customer_city: 'Ajmer',
      customer_category: 'Builder',
    });
    expect(r.diff).toEqual([
      { label: 'Customer City', from: 'Jaipur', to: 'Ajmer' },
      { label: 'Customer Category', from: 'Dukandaar', to: 'Builder' },
    ]);
    expect(changeSummaryText('Visitor', r.diff)).toBe(
      '✏️ *Visitor* — this will change:\n• Customer City: Jaipur → *Ajmer*\n• Customer Category: Dukandaar → *Builder*',
    );
    expect(entryLabel(VISITOR, current)).toBe(
      'Ramesh Jain · Jaipur · Dukandaar',
    );
  });

  it('names a block entry by its block number first (New Warehouse stock, 2026-11-21)', () => {
    const fields: FormFieldDef[] = [
      { key: 'entry_type', label: 'Entry type', type: 'select', options: ['Block', 'Old stock'] } as FormFieldDef,
      { key: 'block_number', label: 'Block number', type: 'text' } as FormFieldDef,
      { key: 'quality', label: 'Quality (stone name)', type: 'text' } as FormFieldDef,
      { key: 'total_slabs', label: 'Total slabs', type: 'number' } as FormFieldDef,
    ];
    const payload = { entry_type: 'Old stock', block_number: '3/2026', quality: 'Grey', total_slabs: 44 };
    expect(entryLabel(fields, payload, 1)).toBe('3/2026');
    expect(entryLabel(fields, payload, 3)).toBe('3/2026 · Old stock · Grey');
  });

  it('reports an option that does not exist', () => {
    const r = applyFormChange(
      VISITOR,
      null,
      { customer_name: 'A' },
      { customer_category: 'Exporter' },
      null,
    );
    expect(r.diff).toEqual([]);
    expect(r.unmatched[0]).toMatchObject({
      label: 'Customer Category',
      value: 'Exporter',
    });
  });

  it('keeps row ids so rows are updated, and follows the row count', () => {
    const current = {
      total_blocks: 2,
      blocks: [
        { submissionId: 's1', payload: { block_number: 'A1', length: 100 } },
        { submissionId: 's2', payload: { block_number: 'A2', length: 90 } },
      ],
    };
    const r = applyFormChange(ARRIVAL, CHILD, current, {}, [
      { block_number: 'A1', length: 110 },
      { block_number: 'A2', length: 90 },
      { block_number: 'A3', length: 80 },
    ]);
    expect(r.payload.blocks).toEqual([
      { block_number: 'A1', length: 110, submissionId: 's1' },
      { block_number: 'A2', length: 90, submissionId: 's2' },
      { block_number: 'A3', length: 80 },
    ]);
    expect(r.payload.total_blocks).toBe(3);
    expect(r.diff).toEqual([
      { label: 'Block 1: Length', from: '100', to: '110' },
      { label: 'Block 3', from: 'naya', to: 'A3 / 80' },
      { label: 'Total Blocks', from: '2', to: '3' },
    ]);
  });

  it('reads lot status replies', () => {
    expect(lotStatusCommand('Sold')?.changes).toEqual({
      form_status: 'On Sold',
    });
    expect(lotStatusCommand('bik gaya!')?.changes).toEqual({
      form_status: 'On Sold',
    });
    expect(lotStatusCommand('hold kar do')?.changes).toEqual({
      form_status: 'On Hold',
    });
    expect(lotStatusCommand('hide')?.changes).toEqual({ active: 0 });
    expect(lotStatusCommand('available')?.changes).toEqual({
      active: 1,
      form_status: '',
    });
    expect(lotStatusCommand('price 470 kar do')).toBeNull();
    expect(lotStatusCommand('sold nahi hua abhi, price 470 kar do')).toBeNull();
  });

  it('tells questions from changes', () => {
    for (const t of ['iska rate kya tha?', 'kitne slabs bache', 'status batao', 'city?', 'kab aaya tha ye', 'details dikhao'])
      expect(isQuestionText(t)).toBe(true);
    for (const t of ['price 470 kar do', 'price kya hai? 470 kar do', 'city Ajmer', 'delete', 'sold'])
      expect(isQuestionText(t)).toBe(false);
  });
});
