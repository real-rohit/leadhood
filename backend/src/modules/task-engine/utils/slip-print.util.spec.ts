import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { buildSlipPrintDoc, slipAnswerLines, slipPrintText } from './slip-print.util.js';

const f = (key: string, label: string, type: OpsFieldDefinition['type'] = 'text', extra: Partial<OpsFieldDefinition> = {}) =>
  ({ key, label, type, ...extra }) as OpsFieldDefinition;

describe('slipAnswerLines', () => {
  it('prints filled answers in form order with units, skipping layout and files', () => {
    const fields = [
      f('h', 'Cutting', 'heading'),
      f('len', 'Length', 'number'),
      f('photo', 'Photo', 'file'),
      f('note', 'Note'),
      f('empty', 'Empty'),
    ];
    const lines = slipAnswerLines(fields, { len: 12.5, len__unit: 'ft', photo: [{ url: 'x' }], note: 'ok' });
    expect(lines).toEqual([
      { t: 'kv', label: 'Length', value: '12.5 ft' },
      { t: 'kv', label: 'Note', value: 'ok' },
    ]);
  });

  it('keeps Hindi labels as the form has them', () => {
    const lines = slipAnswerLines([f('m', 'मशीन')], { m: 'Gangsaw 2' });
    expect(lines).toEqual([{ t: 'kv', label: 'मशीन', value: 'Gangsaw 2' }]);
  });

  it('prints repeat-group rows and walks layout groups', () => {
    const fields = [
      f('items', 'Pieces', 'group', { fields: [f('sz', 'Size'), f('qty', 'Qty', 'number')] }),
      f('sec', 'Section', 'group', { fields: [f('a', 'A')] }),
    ];
    const lines = slipAnswerLines(fields, { items: [{ sz: '6x4', qty: 2 }, { sz: '3x2' }], a: 'yes' });
    expect(lines).toEqual([
      { t: 'rows', label: 'Pieces', rows: ['Size 6x4, Qty 2', 'Size 3x2'] },
      { t: 'kv', label: 'A', value: 'yes' },
    ]);
  });

  it('prints grid cells by row', () => {
    const fields = [
      f('g', 'Checks', 'grid', {
        gridRows: [{ key: 'm1', label: 'M1' }, { key: 'm2', label: 'M2' }],
        gridColumns: [f('oil', 'Oil', 'boolean')],
      }),
    ];
    const lines = slipAnswerLines(fields, { g__m1__oil: true });
    expect(lines).toEqual([{ t: 'rows', label: 'Checks', rows: ['M1: Oil ✓'] }]);
  });

  it('limits to the picked questions', () => {
    const lines = slipAnswerLines([f('a', 'A'), f('b', 'B')], { a: '1', b: '2' }, ['b']);
    expect(lines).toEqual([{ t: 'kv', label: 'B', value: '2' }]);
  });
});

describe('buildSlipPrintDoc', () => {
  it('puts header, item, answers, by-line, QR and footer together', () => {
    const doc = buildSlipPrintDoc({
      id: 'abcdef12-0000-0000-0000-000000000000',
      businessName: 'Shree Marble',
      headerLine: 'Kishangarh',
      footerLine: 'Thank you',
      heading: 'Cutting',
      item: { label: 'Block', value: 'B-112' },
      answers: [{ t: 'kv', label: 'Length', value: '12 ft' }],
      byLine: 'Ravi · 20 Nov 14:05',
      qr: 'https://app.test/x',
    });
    expect(doc.slipNo).toBe('ABCDEF');
    expect(doc.lines.map((l) => l.t)).toEqual([
      'title', 'small', 'rule', 'text', 'kv', 'rule', 'kv', 'rule', 'small', 'qr', 'small',
    ]);
    expect(slipPrintText(doc)).toContain('Ravi · 20 Nov 14:05 · #ABCDEF');
  });

  it('prints an empty slip without a second rule', () => {
    const doc = buildSlipPrintDoc({ id: '1234567890', heading: 'Task', answers: [] });
    expect(doc.lines.map((l) => l.t)).toEqual(['text', 'rule', 'small']);
  });
});
