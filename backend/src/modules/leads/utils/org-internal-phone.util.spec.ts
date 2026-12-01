import {
  digitsLast10,
  isOrgInternalCustomerPhone,
  shouldDropInboundContact,
} from './org-internal-phone.util.js';

describe('digitsLast10', () => {
  it('matches 91-prefix and 10-digit forms', () => {
    expect(digitsLast10('919216233380')).toBe('9216233380');
    expect(digitsLast10('+91 92162 33380')).toBe('9216233380');
    expect(digitsLast10('9216233380')).toBe('9216233380');
  });

  it('returns null for short values', () => {
    expect(digitsLast10('12345')).toBeNull();
    expect(digitsLast10('')).toBeNull();
  });
});

describe('isOrgInternalCustomerPhone', () => {
  const team = ['917339822033', '9216233380', '+91 96965 54478'];

  it('detects teammate and instance numbers across formats', () => {
    expect(isOrgInternalCustomerPhone('917339822033', team)).toBe(true);
    expect(isOrgInternalCustomerPhone('7339822033', team)).toBe(true);
    expect(isOrgInternalCustomerPhone('+919216233380', team)).toBe(true);
    expect(isOrgInternalCustomerPhone('919696554478', team)).toBe(true);
  });

  it('does not treat customers or PSIDs as internal', () => {
    expect(isOrgInternalCustomerPhone('919876543210', team)).toBe(false);
    expect(isOrgInternalCustomerPhone('10234567890123456', team)).toBe(false);
    expect(isOrgInternalCustomerPhone('917339822033', [])).toBe(false);
  });
});

describe('shouldDropInboundContact', () => {
  it('drops org-internal numbers so they never become leads', () => {
    expect(
      shouldDropInboundContact({
        isOrgInternal: true,
        liveConversationBlocked: false,
        hasBlockedPhoneTwin: false,
      }),
    ).toBe(true);
  });

  it('drops a live thread when a blocked twin exists for the same phone', () => {
    expect(
      shouldDropInboundContact({
        isOrgInternal: false,
        liveConversationBlocked: false,
        hasBlockedPhoneTwin: true,
      }),
    ).toBe(true);
  });

  it('drops when the live conversation itself is blocked', () => {
    expect(
      shouldDropInboundContact({
        isOrgInternal: false,
        liveConversationBlocked: true,
        hasBlockedPhoneTwin: false,
      }),
    ).toBe(true);
  });

  it('allows normal customer inbound', () => {
    expect(
      shouldDropInboundContact({
        isOrgInternal: false,
        liveConversationBlocked: false,
        hasBlockedPhoneTwin: false,
      }),
    ).toBe(false);
  });
});
