import { normalizeSignupPhone } from './register.dto';

describe('normalizeSignupPhone', () => {
  it('keeps country codes and treats a bare 10-digit number as Indian', () => {
    expect(normalizeSignupPhone('+91 97990 68266')).toBe('919799068266');
    expect(normalizeSignupPhone('9799068266')).toBe('919799068266');
    expect(normalizeSignupPhone('09799068266')).toBe('919799068266');
    expect(normalizeSignupPhone('0044 7700 900123')).toBe('447700900123');
  });

  it('rejects things that are not a phone', () => {
    expect(normalizeSignupPhone('12345')).toBeNull();
    expect(normalizeSignupPhone('')).toBeNull();
    expect(normalizeSignupPhone('1234567890123456')).toBeNull();
  });
});
