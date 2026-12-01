import { isUnsafeOutboundCustomerText } from './parse-outbound-content.util.js';

describe('isUnsafeOutboundCustomerText — internal text', () => {
  it.each([
    '[SYSTEM_ALERT: Internal CRM Event]\nCRITICAL CONTEXT: CATALOG GUARD: …',
    'Golden Beach — Dimension: nullxnull',
    '[Name] ji, rate ₹125 hai',
    'Test reply from Leadhood inbox',
  ])('blocks %p', (text) => {
    expect(isUnsafeOutboundCustomerText(text)).toBe(true);
  });

  it('allows a normal customer message', () => {
    expect(isUnsafeOutboundCustomerText('Rahul ji, Alaska White ₹170/sqft hai.')).toBe(false);
  });
});
