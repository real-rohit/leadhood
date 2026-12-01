import { mergeIntoExisting, missingAnswers, uniqueKeyOf } from './group-entry-merge.util.js';
import type { FormFieldDef } from './group-action-flow.util.js';

const fields = [
  { key: 'factory_name', label: 'Factory Name', type: 'text' },
  { key: 'block_number', label: 'Block Number', type: 'text', required: true, unique: true },
  { key: 'marka', label: 'Marka', type: 'text' },
  { key: 'length', label: 'Length', type: 'number' },
  { key: 'weight', label: 'Weight', type: 'number' },
  { key: 'photos', label: 'Photos', type: 'file' },
  { key: 'h', label: 'Section', type: 'heading' },
] as unknown as FormFieldDef[];

describe('group entry merge (one entry per block)', () => {
  it('finds the unique answer, normalised', () => {
    expect(uniqueKeyOf(fields, { block_number: ' JSR-10 ' })).toEqual({ key: 'block_number', label: 'Block Number', value: 'JSR-10', norm: 'jsr-10' });
    expect(uniqueKeyOf(fields, { marka: 'X' })).toBeNull();
    expect(uniqueKeyOf([{ key: 'b', label: 'B', type: 'lookup', unique: true }] as any, { b: 'x' })).toBeNull();
  });

  it('fills empty answers, never erases, later value wins, files are added', () => {
    const r = mergeIntoExisting(
      fields,
      { block_number: 'JSR-10', marka: 'AB', length: 100, photos: ['a.jpg'] },
      { block_number: 'jsr-10', marka: 'CD', length: 100, weight: 22, factory_name: '', photos: ['a.jpg', 'b.jpg'] },
    );
    expect(r.payload).toEqual({ block_number: 'JSR-10', marka: 'CD', length: 100, weight: 22, photos: ['a.jpg', 'b.jpg'] });
    expect(r.filled).toEqual(['Weight', 'Photos']);
    expect(r.changed).toEqual([{ label: 'Marka', from: 'AB', to: 'CD' }]);
  });

  it('reports nothing new for a repeat of the same post', () => {
    const r = mergeIntoExisting(fields, { block_number: 'JSR-10', weight: 22 }, { block_number: 'JSR-10', weight: 22 });
    expect(r.filled).toEqual([]);
    expect(r.changed).toEqual([]);
  });

  it('lists questions still empty (no files / headings)', () => {
    expect(missingAnswers(fields, { block_number: 'JSR-10', marka: 'AB', length: 0 })).toEqual(['Factory Name', 'Weight']);
  });
});

import { sameDraftSlot } from './group-action.service.js';

describe('team answers (draft slot)', () => {
  const k = (sender: string, form = '') => `group-action:draft:org1:120363@g.us:${sender}${form ? `:f:${form}` : ''}`;
  it('matches the same group and form copy only', () => {
    expect(sameDraftSlot(k('9111'), k('9222'))).toBe(true);
    expect(sameDraftSlot(k('9111', 'F1'), k('9222', 'F1'))).toBe(true);
    expect(sameDraftSlot(k('9111', 'F1'), k('9222'))).toBe(false);
    expect(sameDraftSlot(k('9111'), 'group-action:draft:org2:120363@g.us:9222')).toBe(false);
  });
});

import { usuallyFilled } from './group-entry-merge.util.js';

describe('usually filled questions', () => {
  it('counts only questions the team fills in at least a quarter of the entries', () => {
    const recent = Array.from({ length: 8 }, (_, i) => ({ block_number: `B${i}`, marka: 'X', weight: i < 2 ? 20 : null, factory_name: i === 0 ? 'F' : '' }));
    const exp = usuallyFilled(fields, recent)!;
    expect([...exp].sort()).toEqual(['block_number', 'marka', 'weight']);
    expect(missingAnswers(fields, { block_number: 'B9' }, exp)).toEqual(['Marka', 'Weight']);
    expect(usuallyFilled(fields, recent.slice(0, 4))).toBeNull();
  });
});

import { looksLikeAskForBot } from './group-entry-merge.util.js';

describe('messages that ask the bot', () => {
  it('spots questions and requests, not plain entries or chat', () => {
    for (const t of ['aaj kitne block aaye?', '10/2601 ka weight batao', 'list dikhao', 'Kya details bejni hai ?', 'कितने ब्लॉक आए']) expect(looksLikeAskForBot(t)).toBe(true);
    for (const t of ['Block 10/2601 JSR Alaska White 110x70x65 22 ton', 'ok', 'Yaha do details vikram', '']) expect(looksLikeAskForBot(t)).toBe(false);
  });
});

describe('missingAnswers never nags about notes or worked-out answers', () => {
  it('skips optional Remarks and formula Square Feet, keeps a required note', () => {
    const slab = [
      { key: 'block', label: 'Block / Lot No', type: 'text', required: true },
      { key: 'square_feet', label: 'Square Feet', type: 'formula' },
      { key: 'lot_status', label: 'Status', type: 'select', options: ['In Stock'] },
      { key: 'remarks', label: 'Remarks', type: 'textarea' },
      { key: 'note', label: 'Dispatch note', type: 'text', required: true },
    ] as unknown as FormFieldDef[];
    expect(missingAnswers(slab, { block: '4/1472' })).toEqual(['Status', 'Dispatch note']);
  });
});
