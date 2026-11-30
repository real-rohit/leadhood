import { entryKeyOf, mergeIntoExisting, missingAnswers, sameEntryKeyOf } from './group-entry-merge.util.js';
import { answersCard, describeFormFields, describeLookupField, type FormFieldDef } from './group-action-flow.util.js';
import { resolveGroupActionConfig } from '../evolution/utils/group-action.util.js';

/** Slab Lot shape: the block is picked from another form; other lots type their own number. */
const slab = [
  { key: 'lot_came_from', label: 'Lot Came From', type: 'select', required: true, options: ['Factory', 'Kothari'] },
  { key: 'block_no', label: 'Block No', type: 'lookup', required: true, showIf: { field: 'lot_came_from', op: 'eq', value: 'Factory' } },
  { key: 'market_block_no', label: 'Block / Lot No', type: 'text', showIf: { field: 'lot_came_from', op: 'neq', value: 'Factory' } },
  { key: 'quality', label: 'Slab Quality', type: 'lookup', helpText: 'Stone name,\n e.g. Alaska Gold.' },
  { key: 'thickness', label: 'Thickness', type: 'number', unit: 'mm' },
  { key: 'total_pieces', label: 'Total Pieces', type: 'integer' },
  { key: 'photos', label: 'Photos', type: 'file' },
] as unknown as FormFieldDef[];

const pick = (value: string) => ({ value, pullStatus: 'ok', submissionId: 'x' });

describe('Group bot: same entry by a picked Block No', () => {
  it('a picked block names the entry by its value', () => {
    const key = sameEntryKeyOf(slab, { lot_came_from: 'Factory', block_no: pick('1/2549 ') }, ['block_no', 'market_block_no']);
    expect(key).toEqual({ key: 'block_no', label: 'Block No', value: '1/2549', norm: '1/2549' });
  });

  it('a lot from a party uses its own number (the hidden Block No is skipped)', () => {
    const key = entryKeyOf(slab, { lot_came_from: 'Kothari', block_no: pick('9/1'), market_block_no: 'K-77' }, ['block_no', 'market_block_no']);
    expect(key?.key).toBe('market_block_no');
    expect(key?.value).toBe('K-77');
  });

  it('a new block typed for "+ new" names the entry too', () => {
    const key = sameEntryKeyOf(slab, { lot_came_from: 'Factory', block_no: { newValue: '6/2176' } }, ['block_no']);
    expect(key?.value).toBe('6/2176');
    expect(answersCard(slab, { lot_came_from: 'Factory', block_no: { newValue: '6/2176' } })).toContain('• Block No: 6/2176');
  });

  it('no same-entry questions set: nothing matches (old behaviour)', () => {
    expect(entryKeyOf(slab, { lot_came_from: 'Factory', block_no: pick('1/2549') }, [])).toBeNull();
  });

  it('a corrected picked quality counts as a change, shown by value', () => {
    const out = mergeIntoExisting(slab, { quality: pick('Alaska Pink') }, { quality: pick('Alaska Gold') });
    expect(out.changed).toEqual([{ label: 'Slab Quality', from: 'Alaska Pink', to: 'Alaska Gold' }]);
  });
});

describe('Group bot: saved answers card', () => {
  it('one line per answered question, picked values shown, files counted, hidden questions left out', () => {
    const card = answersCard(slab, {
      lot_came_from: 'Factory',
      block_no: pick('1/2549'),
      market_block_no: 'should-not-show',
      quality: pick('Alaska Pink'),
      thickness: 18,
      thickness__unit: 'mm',
      total_pieces: 41,
      photos: ['a.jpg', 'b.jpg'],
    });
    expect(card.split('\n')).toEqual([
      '• Lot Came From: Factory',
      '• Block No: 1/2549',
      '• Slab Quality: Alaska Pink',
      '• Thickness: 18 mm',
      '• Total Pieces: 41',
      '• Photos: 2',
    ]);
  });
});

describe('Group bot: help text reaches the AI', () => {
  it('each question carries its help text on one line', () => {
    const withHelp = slab.map((f) => (f.key === 'thickness' ? { ...f, helpText: '"18" or "1.8 cm" = 18 mm.' } : f)) as FormFieldDef[];
    expect(describeFormFields(withHelp)).toContain('how to fill: "18" or "1.8 cm" = 18 mm.');
  });

  it('a pick-from-list question carries its condition and help text', () => {
    expect(describeLookupField(slab[3])).toBe('- quality: "Slab Quality" (text) — how to fill: Stone name, e.g. Alaska Gold.');
    expect(describeLookupField(slab[1])).toContain('only when lot_came_from eq Factory');
  });
});

describe('Group settings: showAnswers and sameEntryKeys', () => {
  it('kept for a form group, cleaned and capped at 3', () => {
    const cfg = resolveGroupActionConfig({ type: 'fill_form', formId: '6498356d-89ba-41c4-9a33-bcbffd29f765', showAnswers: true, sameEntryKeys: ['block_no', 'bad key', 'a', 'b', 'c'] });
    expect(cfg.showAnswers).toBe(true);
    expect(cfg.sameEntryKeys).toEqual(['block_no', 'a', 'b']);
  });

  it('text from a client with an old tool list is read as a list', () => {
    const cfg = resolveGroupActionConfig({ type: 'fill_form', formId: '6498356d-89ba-41c4-9a33-bcbffd29f765', showAnswers: 'true', sameEntryKeys: '["block_no","market_block_no"]' });
    expect(cfg.showAnswers).toBe(true);
    expect(cfg.sameEntryKeys).toEqual(['block_no', 'market_block_no']);
  });

  it('dropped for other group types', () => {
    const cfg = resolveGroupActionConfig({ type: 'create_task', showAnswers: true, sameEntryKeys: ['x'] });
    expect(cfg.showAnswers).toBe(false);
    expect(cfg.sameEntryKeys).toEqual([]);
  });
});

describe('Group bot: a number worked out on save', () => {
  const withSq = [...slab, { key: 'square_feet', label: 'Square Feet', type: 'number', emptyFormula: '{a} * {b}' }] as unknown as FormFieldDef[];
  it('is never asked as missing and the AI is told to leave it', () => {
    expect(missingAnswers(withSq, { lot_came_from: 'Factory' })).not.toContain('Square Feet');
    expect(describeFormFields(withSq)).toContain('square_feet: "Square Feet" (number) — leave empty unless the message gives this number');
  });
});
