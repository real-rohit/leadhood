import {
  followupStepHint,
  unansweredOutboundTexts,
} from '../utils/followup-silence.util.js';

describe('followup-silence util', () => {
  it('returns our messages sent after the last customer message, skipping internal notes', () => {
    const out = unansweredOutboundTexts([
      { senderType: 'ai', content: 'Welcome' },
      { senderType: 'customer', content: 'I have a question' },
      { senderType: 'ai', content: 'What business do you run?' },
      { senderType: 'user', content: 'note', isInternal: true },
      { senderType: 'ai', content: '{"text":"Still there?","images":[]}' },
    ]);
    expect(out).toEqual(['What business do you run?', 'Still there?']);
  });

  it('walks the ladder: value, then a concrete offer, then a polite close', () => {
    expect(followupStepHint(0)).toContain('STEP 1');
    expect(followupStepHint(1)).toContain('STEP 1');
    expect(followupStepHint(2)).toContain('STEP 2');
    expect(followupStepHint(3)).toContain('STEP 3');
    expect(followupStepHint(7)).toContain('STEP 3');
  });
});
