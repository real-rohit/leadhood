import {
  isPhoneLoginEmail,
  phoneFromIdentifier,
  phoneLoginEmail,
  phoneOfLoginEmail,
} from './phone-login.util';

describe('phone login helpers', () => {
  it('reads a phone number typed at login (10 digits = India)', () => {
    expect(phoneFromIdentifier('98765 43210')).toBe('919876543210');
    expect(phoneFromIdentifier('+91-98765-43210')).toBe('919876543210');
    expect(phoneFromIdentifier('+1 415 555 0100')).toBe('14155550100');
  });

  it('leaves emails, usernames and junk alone', () => {
    expect(phoneFromIdentifier('ravi@shop.in')).toBeNull();
    expect(phoneFromIdentifier('ravi')).toBeNull();
    expect(phoneFromIdentifier('12345')).toBeNull();
    expect(phoneFromIdentifier('')).toBeNull();
  });

  it('builds a placeholder email that can never receive mail and reads it back', () => {
    const email = phoneLoginEmail('919876543210');
    expect(email).toBe('919876543210@phone.ventaiq.invalid');
    expect(isPhoneLoginEmail(email)).toBe(true);
    expect(isPhoneLoginEmail('ravi@shop.in')).toBe(false);
    expect(phoneOfLoginEmail(email)).toBe('919876543210');
    expect(phoneOfLoginEmail('ravi@shop.in')).toBeNull();
  });
});
