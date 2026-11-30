import {
  checkLinkedNumber,
  linkedNumberFromEvolutionRow,
  linkedNumberFromWebhook,
  phoneDigits,
  samePhone,
} from './linked-number.util.js';

describe('linked-number util', () => {
  it('reads digits from phones and JIDs', () => {
    expect(phoneDigits('917339822033@s.whatsapp.net')).toBe('917339822033');
    expect(phoneDigits('917339822033:12@s.whatsapp.net')).toBe('917339822033');
    expect(phoneDigits('+91 73397 22033')).toBe('917339722033');
    expect(phoneDigits(null)).toBe('');
  });

  it('treats format-only differences as the same phone', () => {
    expect(samePhone('917339722033', '+91 73397-22033')).toBe(true);
    expect(samePhone('7339722033', '917339722033@s.whatsapp.net')).toBe(true);
    expect(samePhone('917339722033', '917339822033')).toBe(false);
    expect(samePhone('', '917339822033')).toBe(false);
  });

  it('flags the Stone eXpert case as a mismatch', () => {
    expect(checkLinkedNumber('917339722033', '917339822033@s.whatsapp.net')).toEqual({
      kind: 'mismatch',
      expected: '917339722033',
      linked: '917339822033',
    });
  });

  it('match / no saved number / unknown', () => {
    expect(checkLinkedNumber('917339722033', '917339722033').kind).toBe('match');
    expect(checkLinkedNumber(null, '917339722033')).toEqual({
      kind: 'no_saved_number',
      linked: '917339722033',
    });
    expect(checkLinkedNumber('917339722033', undefined).kind).toBe('unknown');
  });

  it('reads the linked account from a webhook and an Evolution row', () => {
    expect(
      linkedNumberFromWebhook({ data: { state: 'open', wuid: '917339822033@s.whatsapp.net' } }),
    ).toBe('917339822033');
    expect(linkedNumberFromWebhook({ data: { state: 'open' } })).toBe('');
    expect(linkedNumberFromEvolutionRow({ ownerJid: '917339822033@s.whatsapp.net' })).toBe(
      '917339822033',
    );
    expect(linkedNumberFromEvolutionRow(null)).toBe('');
  });
});
