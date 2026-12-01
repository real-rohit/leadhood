import { ruleNeedsRetag } from './rule-retag.util.js';

describe('ruleNeedsRetag', () => {
  const rule = { ruleName: 'Overseas Buyer Videos', content: 'For International Buyer customer type ONLY.' };

  it('keeps tags when only audience / on-off / priority change', () => {
    expect(ruleNeedsRetag(rule, {})).toBe(false);
  });

  it('keeps tags when the same name and text are sent again (web editor saves the whole rule)', () => {
    expect(ruleNeedsRetag(rule, { ...rule })).toBe(false);
    expect(ruleNeedsRetag(rule, { content: `  ${rule.content}  ` })).toBe(false);
  });

  it('retags when the text or the name changes', () => {
    expect(ruleNeedsRetag(rule, { content: 'New text' })).toBe(true);
    expect(ruleNeedsRetag(rule, { ruleName: 'Overseas Buyer Videos v2' })).toBe(true);
  });
});
