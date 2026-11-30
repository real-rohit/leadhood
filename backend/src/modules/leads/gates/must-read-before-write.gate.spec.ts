import { checkMustReadBeforeWrite } from './must-read-before-write.gate.js';

describe('checkMustReadBeforeWrite', () => {
  it('allows the write when the record is unchanged since it was read', () => {
    const t = new Date('2026-09-23T10:00:00Z');
    expect(checkMustReadBeforeWrite(t, t)).toEqual({ allowed: true });
  });

  it('allows the write when the record has an identical ISO-string timestamp', () => {
    expect(
      checkMustReadBeforeWrite('2026-09-23T10:00:00.000Z', '2026-09-23T10:00:00.000Z'),
    ).toEqual({ allowed: true });
  });

  it('blocks the write when the record changed after it was read', () => {
    const readAt = new Date('2026-09-23T10:00:00Z');
    const currentAt = new Date('2026-09-23T10:00:05Z');
    const result = checkMustReadBeforeWrite(readAt, currentAt);
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('changed since it was read');
  });

  it('allows the write when either timestamp is missing (nothing to compare)', () => {
    expect(checkMustReadBeforeWrite(null, new Date())).toEqual({ allowed: true });
    expect(checkMustReadBeforeWrite(new Date(), undefined)).toEqual({ allowed: true });
    expect(checkMustReadBeforeWrite(null, null)).toEqual({ allowed: true });
  });

  it('allows the write when a timestamp fails to parse (fail-open, not a hard error)', () => {
    expect(checkMustReadBeforeWrite('not-a-date', new Date())).toEqual({ allowed: true });
  });
});
