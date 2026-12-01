import { withHumanInboxActivity } from './human-inbox-activity.util.js';

describe('withHumanInboxActivity', () => {
  it('sets both last-message timestamps so inbox human sort can use a column', () => {
    const at = new Date('2026-09-09T12:00:00.000Z');
    expect(withHumanInboxActivity(at)).toEqual({
      lastMessageAt: at,
      lastHumanMessageAt: at,
    });
  });
});
