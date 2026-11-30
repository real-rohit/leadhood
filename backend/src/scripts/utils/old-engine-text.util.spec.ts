import { cleanOldEngineText } from './old-engine-text.util';

describe('old engine wording cleanup (§10bi)', () => {
  it('Home Buyer no longer says the name was collected by earlier goals — it says ask it if unknown', () => {
    const src = [
      'HOME BUYER FLOW',
      '',
      'ALREADY COLLECTED — NEVER ASK THESE AGAIN:',
      'Customer name, productTypeInterest (marble/granite/both).',
      'These were captured in earlier goals. Use them in your messages, never re-ask them.',
      'Rate ₹245 per sqft',
    ].join('\n');
    const { text, changed } = cleanOldEngineText(src);
    expect(changed).toBe(2);
    expect(text).not.toMatch(/earlier goals|ALREADY COLLECTED/);
    expect(text).toContain('ask it naturally');
    expect(text).toContain('Rate ₹245 per sqft');
  });

  it('removes answeredFromVerifiedStock lines and keeps prices untouched', () => {
    const src = [
      '- After you have answered their factual stock question from VERIFIED STOCK, set answeredFromVerifiedStock=true.',
      'Special Offer Price: ₹245 per Sqft',
    ].join('\n');
    expect(cleanOldEngineText(src)).toEqual({ text: 'Special Offer Price: ₹245 per Sqft', changed: 1 });
  });

  it('is idempotent and leaves unrelated text alone', () => {
    const once = cleanOldEngineText('The objective of this goal is:\nx').text;
    expect(cleanOldEngineText(once)).toEqual({ text: once, changed: 0 });
    expect(cleanOldEngineText('nothing to do')).toEqual({ text: 'nothing to do', changed: 0 });
  });
});
