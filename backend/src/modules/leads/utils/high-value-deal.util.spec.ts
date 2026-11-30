import { shouldTriggerHighValueHandoff } from './high-value-deal.util.js';

describe('shouldTriggerHighValueHandoff', () => {
  it('fires when value crosses from below to at-or-above the threshold', () => {
    expect(shouldTriggerHighValueHandoff(0, 500000, 500000)).toBe(true);
    expect(shouldTriggerHighValueHandoff(400000, 600000, 500000)).toBe(true);
  });

  it('does not fire when already at-or-above the threshold (no re-fire on unrelated saves)', () => {
    expect(shouldTriggerHighValueHandoff(600000, 700000, 500000)).toBe(false);
    expect(shouldTriggerHighValueHandoff(500000, 500000, 500000)).toBe(false);
  });

  it('does not fire when still below the threshold', () => {
    expect(shouldTriggerHighValueHandoff(100000, 200000, 500000)).toBe(false);
  });

  it('does not fire when no threshold is configured (org has not set one)', () => {
    expect(shouldTriggerHighValueHandoff(0, 999999, null)).toBe(false);
    expect(shouldTriggerHighValueHandoff(0, 999999, undefined)).toBe(false);
    expect(shouldTriggerHighValueHandoff(0, 999999, 0)).toBe(false);
  });

  it('treats a non-finite new value as not triggering', () => {
    expect(shouldTriggerHighValueHandoff(0, NaN, 500000)).toBe(false);
  });
});
