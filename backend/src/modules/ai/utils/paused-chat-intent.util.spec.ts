import { intentForStageRules, pausedChatIntentText } from './paused-chat-intent.util.js';

describe('paused-chat-intent.util', () => {
  const recent = [
    { senderType: 'user', content: 'Rate list bhej di hai' },
    { senderType: 'customer', content: '[Image]' },
    { senderType: 'customer', content: 'payment kar diya, screenshot bhej raha hoon' },
  ];

  it('analyses only chats the AI is not answering (paused_by_human / paused_by_system)', () => {
    expect(pausedChatIntentText({ aiStatus: 'active', recentMessages: recent })).toBeNull();
    expect(pausedChatIntentText({ aiStatus: null, recentMessages: recent })).toBeNull();
    expect(pausedChatIntentText({ aiStatus: 'paused_by_human', recentMessages: recent })).toBe(
      'payment kar diya, screenshot bhej raha hoon',
    );
    expect(pausedChatIntentText({ aiStatus: 'paused_by_system', recentMessages: recent })).toBe(
      'payment kar diya, screenshot bhej raha hoon',
    );
  });

  it('needs customer text: agent lines and media placeholders alone are nothing to analyse', () => {
    expect(pausedChatIntentText({ aiStatus: 'paused_by_human', recentMessages: [recent[0], recent[1]] })).toBeNull();
    expect(pausedChatIntentText({ aiStatus: 'paused_by_human', recentMessages: [] })).toBeNull();
  });

  it('joins the newest 3 customer lines, bounded', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ senderType: 'customer', content: `line ${i}` }));
    expect(pausedChatIntentText({ aiStatus: 'paused_by_human', recentMessages: many })).toBe('line 3\nline 4\nline 5');
    const long = [{ senderType: 'customer', content: 'z'.repeat(5000) }];
    expect(pausedChatIntentText({ aiStatus: 'paused_by_human', recentMessages: long })!.length).toBe(1500);
  });

  it('intentForStageRules drops UNKNOWN / empty and normalises the confidence', () => {
    expect(intentForStageRules('UNKNOWN', 0.9)).toBeNull();
    expect(intentForStageRules('', 0.9)).toBeNull();
    expect(intentForStageRules(null, 0.9)).toBeNull();
    expect(intentForStageRules('PAYMENT_CONFIRMATION', 0.8)).toEqual({ intent: 'PAYMENT_CONFIRMATION', confidence: 0.8 });
    expect(intentForStageRules('PROPOSAL_REQUEST', 85)).toEqual({ intent: 'PROPOSAL_REQUEST', confidence: 0.85 });
    expect(intentForStageRules('PROPOSAL_REQUEST', undefined)).toEqual({ intent: 'PROPOSAL_REQUEST', confidence: 1 });
  });
});
