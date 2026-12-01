import {
  decideRuleWatchVerdict,
  nextRuleWatchStage,
  ratePer100,
  ruleWatchRationale,
  type RuleWatchNumbers,
} from './rule-watch.util.js';

const base: RuleWatchNumbers = {
  stage: '7d',
  baselineCount: 10,
  baselineReplies: 200,
  baselineBlocks: 0,
  count: 2,
  replies: 200,
  blocks: 0,
  selected: 50,
};

describe('ratePer100', () => {
  it('is mistakes per 100 replies, 2 decimals', () => {
    expect(ratePer100(10, 200)).toBe(5);
    expect(ratePer100(1, 3)).toBe(33.33);
  });
  it('is null without replies', () => {
    expect(ratePer100(3, 0)).toBeNull();
  });
});

describe('decideRuleWatchVerdict', () => {
  it('working when the rate falls by half or more', () => {
    const d = decideRuleWatchVerdict({ ...base, count: 5 });
    expect(d.verdict).toBe('working');
    expect(d.action).toBe('mark_fixed');
    expect(d.baselineRate).toBe(5);
    expect(d.rate).toBe(2.5);
  });

  it('not working when the rate is not lower', () => {
    const d = decideRuleWatchVerdict({ ...base, count: 12 });
    expect(d.verdict).toBe('not_working');
    expect(d.action).toBe('propose_update');
  });

  it('keeps watching at 7d and closes at 14d when only a bit better', () => {
    expect(decideRuleWatchVerdict({ ...base, count: 8 }).verdict).toBe('watching');
    const d = decideRuleWatchVerdict({ ...base, count: 8, stage: '14d' });
    expect(d.verdict).toBe('closed');
    expect(d.action).toBe('none');
  });

  it('not selected when the rule never appears in rulesUsed', () => {
    const d = decideRuleWatchVerdict({ ...base, count: 12, selected: 0 });
    expect(d.verdict).toBe('not_selected');
    expect(d.action).toBe('log_not_selected');
  });

  it('regressed when Validate blocks naming the rule rose (beats not working)', () => {
    const d = decideRuleWatchVerdict({ ...base, count: 12, baselineBlocks: 1, blocks: 6 });
    expect(d.verdict).toBe('regressed');
    expect(d.action).toBe('propose_deactivate');
  });

  it('a couple of blocks is noise, not a regression', () => {
    expect(decideRuleWatchVerdict({ ...base, blocks: 2 }).verdict).toBe('working');
  });

  it('no AI replies: watching, then closed', () => {
    expect(decideRuleWatchVerdict({ ...base, replies: 0 }).verdict).toBe('watching');
    expect(decideRuleWatchVerdict({ ...base, replies: 0, stage: '14d' }).verdict).toBe('closed');
  });

  it('no baseline: no repeat = working, any repeat = not working', () => {
    const none = { ...base, baselineCount: 0 };
    expect(decideRuleWatchVerdict({ ...none, count: 0 }).verdict).toBe('working');
    expect(decideRuleWatchVerdict({ ...none, count: 1 }).verdict).toBe('not_working');
  });
});

describe('nextRuleWatchStage', () => {
  const approvedAt = new Date('2026-10-01T00:00:00Z');
  it('7d first, due after 7 days', () => {
    expect(nextRuleWatchStage({ approvedAt, check7dAt: null, check14dAt: null }, new Date('2026-10-05'))).toEqual({ stage: '7d', due: false });
    expect(nextRuleWatchStage({ approvedAt, check7dAt: null, check14dAt: null }, new Date('2026-10-08'))).toEqual({ stage: '7d', due: true });
  });
  it('then 14d, then done', () => {
    const check7dAt = new Date('2026-10-08');
    expect(nextRuleWatchStage({ approvedAt, check7dAt, check14dAt: null }, new Date('2026-10-10'))).toEqual({ stage: '14d', due: false });
    expect(nextRuleWatchStage({ approvedAt, check7dAt, check14dAt: new Date('2026-10-15') }, new Date())).toBeNull();
  });
});

describe('ruleWatchRationale', () => {
  it('has the numbers and at most 3 examples', () => {
    const text = ruleWatchRationale({
      ruleName: 'Price floor',
      verdict: 'not_working',
      reason: 'Mistakes did not go down: 5 → 6 per 100 AI replies.',
      approvedAt: new Date('2026-10-01T00:00:00Z'),
      examples: [1, 2, 3, 4].map((i) => ({ description: `ex ${i}`, evidence: 'Customer: hi' })),
    });
    expect(text).toContain('"Price floor"');
    expect(text).toContain('5 → 6');
    expect(text).toContain('3. ex 3');
    expect(text).not.toContain('ex 4');
  });
});
