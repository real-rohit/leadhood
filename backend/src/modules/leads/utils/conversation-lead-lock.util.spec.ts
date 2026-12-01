import { isPgUniqueViolation } from './conversation-lead-lock.util.js';

describe('isPgUniqueViolation', () => {
  it('detects postgres 23505', () => {
    expect(isPgUniqueViolation({ code: '23505' })).toBe(true);
    expect(isPgUniqueViolation({ cause: { code: '23505' } })).toBe(true);
    expect(isPgUniqueViolation({ code: '23503' })).toBe(false);
    expect(isPgUniqueViolation(null)).toBe(false);
  });
});
