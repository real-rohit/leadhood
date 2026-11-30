import { isHumanAgentMessage } from './human-agent-message.util.js';

describe('isHumanAgentMessage', () => {
  it('a user line sent by a real userId is a human agent', () => {
    expect(isHumanAgentMessage({ senderType: 'user', metadata: { sentBy: 'u-123' } })).toBe(true);
  });

  it('a user line with no metadata counts as human (legacy manual sends)', () => {
    expect(isHumanAgentMessage({ senderType: 'user' })).toBe(true);
    expect(isHumanAgentMessage({ senderType: 'user', metadata: null })).toBe(true);
  });

  it("'system_agent' and 'system' sends are the AI, not a human", () => {
    expect(isHumanAgentMessage({ senderType: 'user', metadata: { sentBy: 'system_agent' } })).toBe(false);
    expect(isHumanAgentMessage({ senderType: 'user', metadata: { sentBy: 'system' } })).toBe(false);
  });

  it('the escalation holding line is not a human', () => {
    expect(isHumanAgentMessage({ senderType: 'user', metadata: { sentBy: 'u-1', isEscalationHolding: true } })).toBe(false);
  });

  it('an automatic follow-up is not a human', () => {
    expect(isHumanAgentMessage({ senderType: 'user', metadata: { isFollowup: true } })).toBe(false);
  });

  it('internal notes and customer lines are never a human agent reply', () => {
    expect(isHumanAgentMessage({ senderType: 'user', isInternal: true, metadata: { sentBy: 'u-1' } })).toBe(false);
    expect(isHumanAgentMessage({ senderType: 'customer', metadata: { sentBy: 'u-1' } })).toBe(false);
  });
});
