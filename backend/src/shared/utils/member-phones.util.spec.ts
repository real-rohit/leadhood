import {
  cleanExtraWhatsappNumbers,
  memberWhatsappNumbers,
  MAX_EXTRA_WHATSAPP_NUMBERS,
} from './member-phones.util.js';

describe('member phones util', () => {
  it('lists the main number first, then the extra ones', () => {
    expect(
      memberWhatsappNumbers({ whatsappNumber: ' 919696554478 ', extraWhatsappNumbers: ['7357059200', '', 5] }),
    ).toEqual(['919696554478', '7357059200']);
    expect(memberWhatsappNumbers({ extraWhatsappNumbers: ['7357059200'] })).toEqual(['7357059200']);
    expect(memberWhatsappNumbers(null)).toEqual([]);
    expect(memberWhatsappNumbers({ extraWhatsappNumbers: 'x' })).toEqual([]);
  });

  it('cleans extra numbers: no blanks, no repeats, not the main number', () => {
    expect(
      cleanExtraWhatsappNumbers(
        ['+91 73570 59200', '7357059200', '919696554478', '123', ' 7357058200 ', null],
        '919696554478',
      ),
    ).toEqual(['+91 73570 59200', '7357058200']);
    expect(cleanExtraWhatsappNumbers(undefined)).toEqual([]);
  });

  it('keeps at most the limit', () => {
    const many = Array.from({ length: 9 }, (_, i) => `98765432${10 + i}`);
    expect(cleanExtraWhatsappNumbers(many)).toHaveLength(MAX_EXTRA_WHATSAPP_NUMBERS);
  });
});
