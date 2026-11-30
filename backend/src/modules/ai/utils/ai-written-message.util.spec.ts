import { isAiWrittenMessage } from './ai-written-message.util.js';

describe('isAiWrittenMessage', () => {
  it('is true for the AI reply and AI follow-ups', () => {
    expect(isAiWrittenMessage({ senderType: 'user', metadata: { sentBy: 'system_agent' } })).toBe(true);
    expect(isAiWrittenMessage({ senderType: 'user', metadata: { sentBy: 'system' } })).toBe(true);
    expect(isAiWrittenMessage({ senderType: 'ai', metadata: {} })).toBe(true);
  });

  it('is false for a human agent, a template and the customer', () => {
    expect(
      isAiWrittenMessage({ senderType: 'user', metadata: { sentBy: '6c202d0c-486f-481c-add5-77d45e3a45bf' } }),
    ).toBe(false);
    expect(
      isAiWrittenMessage({ senderType: 'user', metadata: { sentBy: 'system', templateName: 'followup_1' } }),
    ).toBe(false);
    expect(isAiWrittenMessage({ senderType: 'user', metadata: null })).toBe(false);
    expect(isAiWrittenMessage({ senderType: 'customer', metadata: { sentBy: 'system_agent' } })).toBe(false);
  });
});
