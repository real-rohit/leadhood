import {
  exportCellValue,
  firstFilledExportValue,
  formatExportValue,
  mergeSameLabelColumns,
} from './export-cell.util.js';

describe('formatExportValue', () => {
  it('shows only the value of a lookup answer', () => {
    expect(
      formatExportValue({
        value: '7/2282',
        pullStatus: 'ok',
        submissionId: 'abc',
      }),
    ).toBe('7/2282');
  });

  it('keeps other objects as JSON and joins lists', () => {
    expect(formatExportValue({ url: 'x' })).toBe('{"url":"x"}');
    expect(formatExportValue(['a', 'b'])).toBe('a; b');
  });
});

describe('exportCellValue', () => {
  it('reads a plain question by its key', () => {
    expect(exportCellValue({ new_field_3: 7 }, { key: 'new_field_3' })).toBe(
      '7',
    );
  });

  it('reads repeat group answers from their row keys', () => {
    const payload = {
      follow_up_field_3_1: 'Grey',
      follow_up_field_3_2: 'Bottochino',
    };
    expect(
      exportCellValue(payload, { key: 'follow_up_field_3', slotted: true }),
    ).toBe('Grey; Bottochino');
  });

  it('keeps a blank row in place and ignores other keys', () => {
    const payload = { qty_2: 5, qty_2__unit: 'kg', qty_note_1: 'x' };
    expect(exportCellValue(payload, { key: 'qty', slotted: true })).toBe('; 5');
  });

  it('is empty when a repeat group has no answer', () => {
    expect(exportCellValue({}, { key: 'qty', slotted: true })).toBe('');
  });
});

describe('mergeSameLabelColumns', () => {
  it('puts questions with the same label in one column, in first-seen order', () => {
    expect(
      mergeSameLabelColumns([
        { key: 'date', label: 'Date' },
        { key: 'block_no', label: 'Block / Lot No' },
        { key: 'market_block_no', label: 'Block / Lot No' },
        { key: 'marka', label: 'Marka' },
      ]),
    ).toEqual([
      { keys: ['date'], label: 'Date' },
      { keys: ['block_no', 'market_block_no'], label: 'Block / Lot No' },
      { keys: ['marka'], label: 'Marka' },
    ]);
  });
});

describe('firstFilledExportValue', () => {
  it('takes the first filled answer among the keys', () => {
    const keys = ['block_no', 'market_block_no'];
    expect(
      firstFilledExportValue({ block_no: { value: '3/2029' } }, keys),
    ).toBe('3/2029');
    expect(
      firstFilledExportValue({ block_no: '', market_block_no: '465' }, keys),
    ).toBe('465');
    expect(firstFilledExportValue({}, keys)).toBe('');
  });
});
