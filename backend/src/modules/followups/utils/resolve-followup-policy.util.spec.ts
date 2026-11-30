import { resolveFollowupPolicy, DEFAULT_FOLLOWUP_POLICY } from './resolve-followup-policy.util.js';

describe('resolveFollowupPolicy', () => {
  it('returns the defaults when nothing is configured', () => {
    expect(resolveFollowupPolicy(undefined)).toEqual(DEFAULT_FOLLOWUP_POLICY);
    expect(resolveFollowupPolicy({})).toEqual(DEFAULT_FOLLOWUP_POLICY);
    expect(resolveFollowupPolicy({ aiSettings: {} })).toEqual(DEFAULT_FOLLOWUP_POLICY);
  });

  it('applies configured intervalMinutes, maxAttempts, and escalateAfterSilenceHours', () => {
    const result = resolveFollowupPolicy({
      aiSettings: {
        followupPolicy: {
          intervalMinutes: 45,
          maxAttempts: 3,
          escalateAfterSilenceHours: 12,
        },
      },
    });
    expect(result.intervalMinutes).toBe(45);
    expect(result.maxAttempts).toBe(3);
    expect(result.escalateAfterSilenceHours).toBe(12);
    expect(result.channels).toEqual(DEFAULT_FOLLOWUP_POLICY.channels);
  });

  it('applies a configured channels list, dropping non-string entries', () => {
    const result = resolveFollowupPolicy({
      aiSettings: { followupPolicy: { channels: ['whatsapp', 42, 'instagram'] } },
    });
    expect(result.channels).toEqual(['whatsapp', 'instagram']);
  });

  it('applies a configured autoEscalateOnSilence toggle', () => {
    expect(
      resolveFollowupPolicy({ aiSettings: { followupPolicy: { autoEscalateOnSilence: false } } })
        .autoEscalateOnSilence,
    ).toBe(false);
    expect(
      resolveFollowupPolicy({ aiSettings: { followupPolicy: { autoEscalateOnSilence: true } } })
        .autoEscalateOnSilence,
    ).toBe(true);
  });

  it('falls back to defaults for invalid values (zero, negative, empty array)', () => {
    const result = resolveFollowupPolicy({
      aiSettings: {
        followupPolicy: {
          intervalMinutes: 0,
          maxAttempts: -1,
          escalateAfterSilenceHours: -5,
          channels: [],
        },
      },
    });
    expect(result).toEqual(DEFAULT_FOLLOWUP_POLICY);
  });

  it('Not in WhatsApp auto-tag is off by default and reads the checker number', () => {
    expect(DEFAULT_FOLLOWUP_POLICY.notOnWhatsappAutoTag).toBe(false);
    expect(DEFAULT_FOLLOWUP_POLICY.notOnWhatsappCheckerInstanceId).toBeNull();
    const id = '6f1c2a34-1b2c-4d5e-8f90-123456789abc';
    const on = resolveFollowupPolicy({
      aiSettings: {
        followupPolicy: { notOnWhatsappAutoTag: true, notOnWhatsappCheckerInstanceId: id },
      },
    });
    expect(on.notOnWhatsappAutoTag).toBe(true);
    expect(on.notOnWhatsappCheckerInstanceId).toBe(id);
    const junk = resolveFollowupPolicy({
      aiSettings: {
        followupPolicy: { notOnWhatsappAutoTag: 'yes', notOnWhatsappCheckerInstanceId: 'abc' },
      },
    });
    expect(junk.notOnWhatsappAutoTag).toBe(false);
    expect(junk.notOnWhatsappCheckerInstanceId).toBeNull();
  });

  it('promise task: on by default, 60 minutes, clamped 10–480', () => {
    expect(DEFAULT_FOLLOWUP_POLICY.promiseTaskEnabled).toBe(true);
    expect(DEFAULT_FOLLOWUP_POLICY.promiseTaskMinutes).toBe(60);
    const off = resolveFollowupPolicy({ aiSettings: { followupPolicy: { promiseTaskEnabled: false, promiseTaskMinutes: 2 } } });
    expect(off.promiseTaskEnabled).toBe(false);
    expect(off.promiseTaskMinutes).toBe(10);
    const big = resolveFollowupPolicy({ aiSettings: { followupPolicy: { promiseTaskMinutes: 5000 } } });
    expect(big.promiseTaskEnabled).toBe(true);
    expect(big.promiseTaskMinutes).toBe(480);
  });

  it('lead memory refresh and brief auto-refresh: on by default, only an explicit false turns them off', () => {
    expect(DEFAULT_FOLLOWUP_POLICY.memoryRefreshOnMessages).toBe(true);
    expect(DEFAULT_FOLLOWUP_POLICY.taskBriefAutoRefresh).toBe(true);
    const none = resolveFollowupPolicy({});
    expect(none.memoryRefreshOnMessages).toBe(true);
    expect(none.taskBriefAutoRefresh).toBe(true);
    const off = resolveFollowupPolicy({
      aiSettings: { followupPolicy: { memoryRefreshOnMessages: false, taskBriefAutoRefresh: false } },
    });
    expect(off.memoryRefreshOnMessages).toBe(false);
    expect(off.taskBriefAutoRefresh).toBe(false);
    const junk = resolveFollowupPolicy({
      aiSettings: { followupPolicy: { memoryRefreshOnMessages: 'no', taskBriefAutoRefresh: 0 } },
    });
    expect(junk.memoryRefreshOnMessages).toBe(true);
    expect(junk.taskBriefAutoRefresh).toBe(true);
  });
});
