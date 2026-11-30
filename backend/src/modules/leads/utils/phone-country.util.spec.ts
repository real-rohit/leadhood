import {
  CALLING_CODE_LABELS,
  CALLING_CODES_LONGEST_FIRST,
  formatCallingCodeLabel,
  MISSING_FILTER_VALUE,
  phoneCallingCode,
} from './phone-country.util.js';

describe('formatCallingCodeLabel', () => {
  it('labels known codes', () => {
    expect(formatCallingCodeLabel('91')).toBe('India (+91)');
    expect(formatCallingCodeLabel('971')).toBe('UAE (+971)');
    expect(formatCallingCodeLabel('+971')).toBe('UAE (+971)');
    expect(formatCallingCodeLabel('965')).toBe('Kuwait (+965)');
    expect(formatCallingCodeLabel('1242')).toBe('Bahamas (+1242)');
    expect(formatCallingCodeLabel('963')).toBe('Syria (+963)');
  });

  it('labels missing and unknown', () => {
    expect(formatCallingCodeLabel(MISSING_FILTER_VALUE)).toBe('NA (no phone)');
    expect(formatCallingCodeLabel('unknown')).toBe('Unknown code');
    expect(formatCallingCodeLabel('999')).toBe('+999');
  });

  it('has a country name for every calling-code prefix we detect', () => {
    const missing = [...new Set(CALLING_CODES_LONGEST_FIRST)].filter(
      (code) => !CALLING_CODE_LABELS[code],
    );
    expect(missing).toEqual([]);
  });
});

describe('phoneCallingCode', () => {
  it('reads bare 10 digits as a local number, "+" as its own code', () => {
    expect(phoneCallingCode('9876543210')).toBe('91');
    expect(phoneCallingCode('919876543210')).toBe('91');
    expect(phoneCallingCode('+6596166111')).toBe('65');
    expect(phoneCallingCode('+9613254080')).toBe('961');
    expect(phoneCallingCode('+6421828453')).toBe('64');
  });
});
