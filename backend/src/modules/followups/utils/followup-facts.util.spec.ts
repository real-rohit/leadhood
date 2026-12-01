import { followupFactsPromptBlock, MAX_FOLLOWUP_FACTS_CHARS } from './followup-rule-guard.util.js';

describe('followupFactsPromptBlock', () => {
  it('carries only FAQ rules, as verified facts with the answer-now line', () => {
    const out = followupFactsPromptBlock([
      { ruleName: 'Credits', content: 'Starter has 3,000 credits a month.', category: 'FAQ' },
      { ruleName: 'Tone', content: 'Be warm.', category: 'Tone' },
    ]);
    expect(out).toContain('VERIFIED FACTS');
    expect(out).toContain('Credits: Starter has 3,000 credits a month.');
    expect(out).not.toContain('Be warm');
    expect(out).toContain('answer it in this message');
  });

  it('is empty without FAQ rules and caps the length', () => {
    expect(followupFactsPromptBlock([{ ruleName: 'x', content: 'y', category: 'Guardrail' }])).toBe('');
    const big = 'a'.repeat(MAX_FOLLOWUP_FACTS_CHARS - 100);
    const out = followupFactsPromptBlock([
      { ruleName: 'one', content: big, category: 'faq' },
      { ruleName: 'two', content: big, category: 'FAQ' },
    ]);
    expect(out).toContain('one:');
    expect(out).not.toContain('two:');
  });
});
