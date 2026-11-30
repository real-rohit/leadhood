import {
  delayMsUntilFollowupWindow,
  delayMsUntilFollowupWindowAllZones,
  instanceDailySendCapacity,
} from '../utils/followup-send-window.util.js';

describe('followup send window overlap', () => {
  it('waits until every US zone is inside 09:00–18:00', () => {
    // 10:00 New York = 07:00 Los Angeles — LA still closed.
    const now = new Date('2026-08-31T14:00:00.000Z');
    const delay = delayMsUntilFollowupWindowAllZones({
      startTime: '09:00',
      endTime: '18:00',
      timezones: ['America/New_York', 'America/Los_Angeles'],
      now,
    });
    expect(delay).toBeGreaterThan(0);
    expect(
      delayMsUntilFollowupWindow({
        startTime: '09:00',
        endTime: '18:00',
        timezone: 'America/New_York',
        now,
      }),
    ).toBe(0);
  });

  it('allows send when all listed zones are inside the window', () => {
    const now = new Date('2026-08-31T18:00:00.000Z'); // 14:00 NY / 11:00 LA
    expect(
      delayMsUntilFollowupWindowAllZones({
        startTime: '09:00',
        endTime: '18:00',
        timezones: ['America/New_York', 'America/Los_Angeles'],
        now,
      }),
    ).toBe(0);
  });

  it('still computes daily capacity from gap and window', () => {
    expect(
      instanceDailySendCapacity({
        maxPerHour: 0,
        maxPerDay: 0,
        minGapSeconds: 30,
        startTime: '09:00',
        endTime: '18:00',
      }),
    ).toBe(Math.floor((9 * 3600) / 30));
  });
});
