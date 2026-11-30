import { describeDbError, isPgTimeoutError, pgErrorCode } from './pg-timeout.util.js';

describe('pg-timeout.util', () => {
  it('detects statement_timeout, idle-in-tx, and lock_timeout codes', () => {
    expect(isPgTimeoutError({ code: '57014' })).toBe(true);
    expect(isPgTimeoutError({ code: '25P03' })).toBe(true);
    expect(isPgTimeoutError({ code: '55P03' })).toBe(true);
    expect(isPgTimeoutError({ cause: { code: '57014' } })).toBe(true);
  });

  it('ignores unrelated errors', () => {
    expect(isPgTimeoutError({ code: '23505' })).toBe(false);
    expect(isPgTimeoutError(new Error('boom'))).toBe(false);
    expect(isPgTimeoutError(null)).toBe(false);
  });

  it('reads nested postgres.js codes', () => {
    expect(pgErrorCode({ cause: { cause: { code: '57014' } } })).toBe('57014');
  });

  it('describes the real cause of a drizzle "Failed query" error', () => {
    const err = Object.assign(
      new Error('Failed query: \n      SELECT 1\n      FROM lead_followups f\nparams: a,b'),
      { cause: Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }) },
    );
    expect(describeDbError(err)).toBe(
      'canceling statement due to statement timeout (SQLSTATE 57014) | query: SELECT 1 FROM lead_followups f',
    );
  });

  it('falls back to the message when there is no cause', () => {
    expect(describeDbError(new Error('boom'))).toBe('boom');
    expect(describeDbError('plain')).toBe('plain');
  });
});
