import { autoPoolDayStart, resolveEscalationAutoPool } from './escalation-auto-pool.util';

describe('auto escalation pool settings (§10bl)', () => {
  it('defaults: off, agents only, midnight, org timezone (default IST), limit 0 (no limit)', () => {
    expect(resolveEscalationAutoPool({})).toEqual({
      enabled: false,
      eligibleRoles: ['agent'],
      excludedUserIds: [],
      dayStartTime: '00:00',
      timezone: 'Asia/Kolkata',
      unworkedLeadLimit: 0,
    });
    expect(resolveEscalationAutoPool({ timezone: 'Asia/Dubai' }).timezone).toBe('Asia/Dubai');
  });

  it('drops unknown roles, bad times and bad timezones', () => {
    const s = resolveEscalationAutoPool({
      escalationAutoPool: {
        enabled: true,
        eligibleRoles: ['agent', 'manager', 'hacker', 'agent'],
        excludedUserIds: ['u1', 5, 'u1'],
        dayStartTime: '25:00',
        timezone: 'Mars/Base',
        unworkedLeadLimit: 500,
      },
    });
    expect(s).toMatchObject({
      enabled: true,
      eligibleRoles: ['agent', 'manager'],
      excludedUserIds: ['u1'],
      dayStartTime: '00:00',
      timezone: 'Asia/Kolkata',
      unworkedLeadLimit: 100,
    });
  });
});

describe('autoPoolDayStart', () => {
  it('IST midnight: 10:00 IST → today 00:00 IST (18:30Z the day before)', () => {
    const now = new Date('2026-09-29T04:30:00Z'); // 10:00 IST
    expect(autoPoolDayStart(now, '00:00', 'Asia/Kolkata').toISOString()).toBe('2026-09-28T18:30:00.000Z');
  });

  it('before the day-start time the day began yesterday', () => {
    const now = new Date('2026-09-29T01:00:00Z'); // 06:30 IST, day starts 07:00 IST
    expect(autoPoolDayStart(now, '07:00', 'Asia/Kolkata').toISOString()).toBe('2026-09-28T01:30:00.000Z');
  });

  it('other timezones: New York 09:00 (EDT)', () => {
    const now = new Date('2026-09-29T15:00:00Z'); // 11:00 EDT
    expect(autoPoolDayStart(now, '09:00', 'America/New_York').toISOString()).toBe('2026-09-29T13:00:00.000Z');
  });

  it('DST day: the day start uses the offset in force at that moment', () => {
    // US clocks go back 2026-11-01 02:00 EDT → 01:00 EST. Midnight that day is still EDT (04:00Z).
    const now = new Date('2026-11-01T18:00:00Z'); // 13:00 EST
    expect(autoPoolDayStart(now, '00:00', 'America/New_York').toISOString()).toBe('2026-11-01T04:00:00.000Z');
  });

  it('is never in the future', () => {
    const now = new Date('2026-09-29T00:00:00Z');
    expect(autoPoolDayStart(now, '00:00', 'UTC').getTime()).toBeLessThanOrEqual(now.getTime());
  });
});
