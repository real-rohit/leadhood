import { inferTimezoneFromPhone, timezoneLabel } from './phone-timezone.util.js';

describe('inferTimezoneFromPhone', () => {
  it('maps Indian 10-digit mobiles to Asia/Kolkata', () => {
    const result = inferTimezoneFromPhone('9876543210');
    expect(result.country).toBe('IN');
    expect(result.inferredTimezone).toBe('Asia/Kolkata');
    expect(result.source).toBe('phone_country');
    expect(result.e164Digits).toBe('919876543210');
  });

  it('maps +971 to Asia/Dubai', () => {
    const result = inferTimezoneFromPhone('+971501234567');
    expect(result.country).toBe('AE');
    expect(result.inferredTimezone).toBe('Asia/Dubai');
    expect(result.source).toBe('phone_country');
  });

  it('uses overlap windows for +1 US numbers', () => {
    const result = inferTimezoneFromPhone('+12125551234');
    expect(result.country).toBe('US');
    expect(result.source).toBe('phone_overlap');
    expect(result.timezones.length).toBeGreaterThan(1);
    expect(timezoneLabel(result)).toContain('overlap');
  });

  it('falls back when the number cannot be parsed', () => {
    const result = inferTimezoneFromPhone('123', {
      fallbackTimezone: 'Asia/Dubai',
    });
    expect(result.source).toBe('fallback');
    expect(result.inferredTimezone).toBe('Asia/Dubai');
  });
});
