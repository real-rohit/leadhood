import { resolveFutureFollowupDueAt } from './resolve-followup-due-at.util.js';

describe('resolveFutureFollowupDueAt', () => {
  it('parses "2 months"', () => {
    const due = resolveFutureFollowupDueAt('2 months later');
    const approx = new Date();
    approx.setMonth(approx.getMonth() + 2);
    expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(48 * 3600 * 1000);
  });

  it('parses "3 din" (Hindi days)', () => {
    const due = resolveFutureFollowupDueAt('3 din baad');
    const approx = new Date();
    approx.setDate(approx.getDate() + 3);
    expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
  });

  it('parses a direct future ISO date', () => {
    const iso = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString();
    const due = resolveFutureFollowupDueAt(iso);
    expect(due.toISOString()).toBe(iso);
  });

  describe('the "tomorrow"/"kal" gap fix', () => {
    it('resolves "kal batata hu" to +1 day, not the +1-month default', () => {
      const due = resolveFutureFollowupDueAt('kal batata hu');
      const approx = new Date();
      approx.setDate(approx.getDate() + 1);
      expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
    });

    it('resolves "I\'ll tell you tomorrow" to +1 day', () => {
      const due = resolveFutureFollowupDueAt("I'll tell you tomorrow");
      const approx = new Date();
      approx.setDate(approx.getDate() + 1);
      expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
    });

    it('resolves "parso" / "day after tomorrow" to +2 days', () => {
      const due = resolveFutureFollowupDueAt('parso call kar lena');
      const approx = new Date();
      approx.setDate(approx.getDate() + 2);
      expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
    });

    it('resolves "aaj" / "today" to a few hours from now, not +1 month', () => {
      const due = resolveFutureFollowupDueAt('aaj shaam tak bata dunga');
      expect(due.getTime()).toBeGreaterThan(Date.now());
      expect(due.getTime()).toBeLessThan(Date.now() + 24 * 3600 * 1000);
    });

    it('resolves "in 2 hours"', () => {
      const due = resolveFutureFollowupDueAt('call me in 2 hours');
      const approx = new Date();
      approx.setHours(approx.getHours() + 2);
      expect(Math.abs(due.getTime() - approx.getTime())).toBeLessThan(60 * 1000);
    });

    it('does not mistake "kalash" or other kal-prefixed words for "kal"', () => {
      const due = resolveFutureFollowupDueAt('kalash design chahiye');
      const nextMonth = new Date();
      nextMonth.setMonth(nextMonth.getMonth() + 1);
      expect(Math.abs(due.getTime() - nextMonth.getTime())).toBeLessThan(60 * 1000);
    });
  });

  it('falls back to +1 month for unparseable text', () => {
    const due = resolveFutureFollowupDueAt('whenever, no rush');
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    expect(Math.abs(due.getTime() - nextMonth.getTime())).toBeLessThan(60 * 1000);
  });

  it('falls back to +1 month for empty/missing input', () => {
    const due = resolveFutureFollowupDueAt(undefined);
    const nextMonth = new Date();
    nextMonth.setMonth(nextMonth.getMonth() + 1);
    expect(Math.abs(due.getTime() - nextMonth.getTime())).toBeLessThan(60 * 1000);
  });
});
