import {
  delayMsUntilFollowupWindow,
  instanceDailySendCapacity,
  parseFollowupHhmm,
  sendWindowHours,
} from '../utils/followup-send-window.util.js';

describe('followup send window', () => {
  it('parses HH:mm and rejects junk', () => {
    expect(parseFollowupHhmm('09:00')).toBe('09:00');
    expect(parseFollowupHhmm(' 18:30 ')).toBe('18:30');
    expect(parseFollowupHhmm('09:00:00')).toBe('09:00');
    expect(parseFollowupHhmm('9:00')).toBeNull();
    expect(parseFollowupHhmm('25:00')).toBeNull();
    expect(parseFollowupHhmm('')).toBeNull();
  });

  it('allows send when no window is set', () => {
    expect(delayMsUntilFollowupWindow({})).toBe(0);
  });

  it('allows send inside a same-day window', () => {
    const now = new Date('2026-08-31T04:30:00.000Z'); // 10:00 Asia/Kolkata
    expect(
      delayMsUntilFollowupWindow({
        startTime: '09:00',
        endTime: '18:00',
        timezone: 'Asia/Kolkata',
        now,
      }),
    ).toBe(0);
  });

  it('allows send inside an overnight window', () => {
    const now = new Date('2026-08-31T17:30:00.000Z'); // 23:00 Asia/Kolkata
    expect(
      delayMsUntilFollowupWindow({
        startTime: '22:00',
        endTime: '06:00',
        timezone: 'Asia/Kolkata',
        now,
      }),
    ).toBe(0);
  });

  it('delays until next start when outside the window', () => {
    const now = new Date('2026-08-31T14:30:00.000Z'); // 20:00 Asia/Kolkata
    const delay = delayMsUntilFollowupWindow({
      startTime: '09:00',
      endTime: '18:00',
      timezone: 'Asia/Kolkata',
      now,
    });
    expect(delay).toBeGreaterThan(0);
    expect(delay).toBeLessThanOrEqual(13 * 60 * 60 * 1000);
  });

  it('treats 10:00–06:00 as 10 AM–6 PM, not an overnight window', () => {
    const now = new Date('2026-08-31T20:32:00.000Z'); // 02:02 Asia/Kolkata
    const delay = delayMsUntilFollowupWindow({
      startTime: '10:00',
      endTime: '06:00',
      timezone: 'Asia/Kolkata',
      now,
    });
    expect(delay).toBeGreaterThan(0);
    expect(
      delayMsUntilFollowupWindow({
        startTime: '10:00',
        endTime: '18:00',
        timezone: 'Asia/Kolkata',
        now,
      }),
    ).toBeGreaterThan(0);
  });

  it('keeps true overnight windows like 22:00–06:00', () => {
    const now = new Date('2026-08-31T20:32:00.000Z'); // 02:02 Asia/Kolkata
    expect(
      delayMsUntilFollowupWindow({
        startTime: '22:00',
        endTime: '06:00',
        timezone: 'Asia/Kolkata',
        now,
      }),
    ).toBe(0);
  });

  it('counts send-window hours including overnight', () => {
    expect(sendWindowHours(null, null)).toBe(24);
    expect(sendWindowHours('10:00', '18:00')).toBe(8);
    expect(sendWindowHours('10:00', '06:00')).toBe(8);
    expect(sendWindowHours('22:00', '06:00')).toBe(8);
  });

  it('caps daily capacity by hour, day, gap, and window', () => {
    expect(
      instanceDailySendCapacity({
        maxPerHour: 8,
        maxPerDay: 25,
        minGapSeconds: 60,
        startTime: '10:00',
        endTime: '18:00',
      }),
    ).toBe(25);
    expect(
      instanceDailySendCapacity({
        maxPerHour: 15,
        maxPerDay: 100,
        minGapSeconds: 60,
      }),
    ).toBe(100);
    expect(
      instanceDailySendCapacity({
        maxPerHour: 0,
        maxPerDay: 0,
        minGapSeconds: 0,
      }),
    ).toBeNull();
  });
});
