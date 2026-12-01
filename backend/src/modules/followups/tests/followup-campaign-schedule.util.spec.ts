import {
  campaignFollowupDueAt,
  normalizeCampaignGapMinutes,
} from '../utils/followup-campaign-schedule.util.js';

describe('campaign follow-up gap', () => {
  it('clamps gap minutes to 5–80640 and defaults to 90', () => {
    expect(normalizeCampaignGapMinutes(undefined)).toBe(90);
    expect(normalizeCampaignGapMinutes(0)).toBe(5);
    expect(normalizeCampaignGapMinutes(360)).toBe(360);
    expect(normalizeCampaignGapMinutes(20_160)).toBe(20_160);
    expect(normalizeCampaignGapMinutes(99_999)).toBe(80_640);
  });

  it('schedules first touch from last customer silence, not sooner than 5 minutes', () => {
    const now = Date.parse('2026-09-01T10:00:00.000Z');
    const lastCustomerAt = new Date('2026-09-01T09:50:00.000Z');
    const due = campaignFollowupDueAt(90, { lastCustomerAt, now });
    expect(due.toISOString()).toBe('2026-09-01T11:20:00.000Z');
  });

  it('uses gap from now when chaining after a send', () => {
    const now = Date.parse('2026-09-01T10:00:00.000Z');
    const due = campaignFollowupDueAt(360, { now });
    expect(due.toISOString()).toBe('2026-09-01T16:00:00.000Z');
  });
});
