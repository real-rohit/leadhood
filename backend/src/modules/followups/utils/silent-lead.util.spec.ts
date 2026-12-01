import {
  isWithinBusinessHours,
  resolveSilentTasksStart,
  silentTaskPriority,
} from './silent-lead.util';
import { resolveFollowupPolicy } from './resolve-followup-policy.util';

describe('silent lead → agent task (§10bf)', () => {
  it('policy defaults: on, 60 min for a chatting lead, 24h for a never-replied one', () => {
    expect(resolveFollowupPolicy({})).toMatchObject({
      silentTaskEnabled: true,
      silentTaskAfterMinutes: 60,
      neverRepliedTaskAfterHours: 24,
    });
    expect(
      resolveFollowupPolicy({
        aiSettings: {
          followupPolicy: { silentTaskEnabled: false, silentTaskAfterMinutes: 30, neverRepliedTaskAfterHours: -1 },
        },
      }),
    ).toMatchObject({ silentTaskEnabled: false, silentTaskAfterMinutes: 30, neverRepliedTaskAfterHours: 24 });
  });

  it('start time is read from org settings; missing or invalid → null (first run stamps it)', () => {
    expect(resolveSilentTasksStart({})).toBeNull();
    expect(resolveSilentTasksStart({ silentLeadTasksStartedAt: 'nope' })).toBeNull();
    expect(
      resolveSilentTasksStart({ silentLeadTasksStartedAt: '2026-09-28T10:00:00.000Z' })?.toISOString(),
    ).toBe('2026-09-28T10:00:00.000Z');
  });

  it('hot leads first; never-replied tasks are lower priority', () => {
    expect(silentTaskPriority('went_silent', 60)).toBe('urgent');
    expect(silentTaskPriority('went_silent', 30)).toBe('high');
    expect(silentTaskPriority('went_silent', null)).toBe('medium');
    expect(silentTaskPriority('never_replied', 40)).toBe('medium');
    expect(silentTaskPriority('never_replied', 0)).toBe('low');
  });

  it('business hours in the org timezone; not configured → always open', () => {
    const settings = { businessHours: { start: '10:00', end: '18:00', days: [1, 2, 3, 4, 5, 6], timezone: 'Asia/Kolkata' } };
    // Mon 2026-09-28 11:30 IST = 06:00 UTC
    expect(isWithinBusinessHours(settings, new Date('2026-09-28T06:00:00Z'))).toBe(true);
    // Mon 09:00 IST = 03:30 UTC → before opening
    expect(isWithinBusinessHours(settings, new Date('2026-09-28T03:30:00Z'))).toBe(false);
    // Sun 2026-09-27 12:00 IST → closed day
    expect(isWithinBusinessHours(settings, new Date('2026-09-27T06:30:00Z'))).toBe(false);
    expect(isWithinBusinessHours({}, new Date('2026-09-27T20:00:00Z'))).toBe(true);
  });
});
