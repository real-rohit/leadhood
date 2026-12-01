import { parseClientDateTime } from './client-datetime.util.js';

describe('parseClientDateTime', () => {
  it('treats timezone-naive datetime-local as IST, not UTC', () => {
    const parsed = parseClientDateTime('2026-09-03T13:42');
    expect(parsed?.toISOString()).toBe('2026-09-03T08:12:00.000Z');
  });

  it('keeps explicit UTC timestamps', () => {
    const parsed = parseClientDateTime('2026-09-03T13:42:00.000Z');
    expect(parsed?.toISOString()).toBe('2026-09-03T13:42:00.000Z');
  });

  it('keeps explicit IST offsets', () => {
    const parsed = parseClientDateTime('2026-09-03T13:42:00+05:30');
    expect(parsed?.toISOString()).toBe('2026-09-03T08:12:00.000Z');
  });

  it('returns null for empty input', () => {
    expect(parseClientDateTime('')).toBeNull();
    expect(parseClientDateTime(null)).toBeNull();
  });
});
