import { normalizeOpsPhone } from './ops-phone.util.js';

describe('normalizeOpsPhone', () => {
  it('india-only still requires 10 digits', () => {
    expect(normalizeOpsPhone('9876543210', false)).toBe('9876543210');
    expect(normalizeOpsPhone('+91 9876543210', false)).toBe('9876543210');
    expect(normalizeOpsPhone('12345', false)).toBeNull();
  });

  it('country select keeps India as 10 digits and stores other countries with +code', () => {
    expect(normalizeOpsPhone('9876543210', true)).toBe('9876543210');
    expect(normalizeOpsPhone('+923001234567', true)).toBe('+923001234567');
    expect(normalizeOpsPhone('971501234567', true)).toBe('+971501234567');
    expect(normalizeOpsPhone('12', true)).toBeNull();
  });
});
