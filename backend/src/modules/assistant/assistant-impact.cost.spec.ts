import { addCost, costBucket, roundCosts } from './assistant-impact.util.js';

describe('Impact cost by kind of AI work', () => {
  it('maps operation types to buckets', () => {
    expect(costBucket('staff_assistant')).toBe('chat');
    expect(costBucket('staff_assistant_draft')).toBe('drafts');
    expect(costBucket('staff_assistant_assist')).toBe('assist');
    expect(costBucket('staff_assistant_coach')).toBe('coach');
    expect(costBucket('staff_assistant_coaching')).toBe('coach');
    expect(costBucket('staff_assistant_call_summary')).toBe('calls');
    expect(costBucket('staff_assistant_autopilot')).toBe('autopilot');
    expect(costBucket('staff_assistant_prep')).toBe('prep');
    expect(costBucket('staff_assistant_memory')).toBe('memory');
    expect(costBucket('staff_assistant_restate')).toBe('instructions');
    expect(costBucket('staff_assistant_new_thing')).toBe('other');
    expect(costBucket('auto_reply')).toBe('other');
    expect(costBucket(null)).toBe('other');
  });

  it('adds and rounds, dropping zero buckets', () => {
    const m = {};
    addCost(m, 'staff_assistant', 0.000012345);
    addCost(m, 'staff_assistant', 0.01);
    addCost(m, 'staff_assistant_draft', 0);
    expect(roundCosts(m)).toEqual({ chat: 0.01 });
  });
});
