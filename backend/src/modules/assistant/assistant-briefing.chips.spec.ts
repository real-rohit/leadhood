import { chipsFor } from './assistant-briefing.service.js';

describe('chipsFor (briefing chips)', () => {
  it('offers Autopilot and a Power Hour when a member has calls to make, max 5 chips', () => {
    const chips = chipsFor('english', { directives: 1, overdue: 3, tasks: 4, owner: false, hotWaiting: 2 });
    expect(chips).toContain("Autopilot: let me prepare today's work");
    expect(chips).toContain('Start a Power Hour');
    expect(chips.length).toBeLessThanOrEqual(5);
  });

  it('no Power Hour for a calm day or for the owner', () => {
    expect(chipsFor('english', { directives: 0, overdue: 0, tasks: 1, owner: false, hotWaiting: 0 })).not.toContain('Start a Power Hour');
    expect(chipsFor('english', { directives: 2, overdue: 5, tasks: 9, owner: true, hotWaiting: 0 })).not.toContain('Start a Power Hour');
  });
});
