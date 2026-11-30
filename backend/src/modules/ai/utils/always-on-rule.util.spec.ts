import { isAlwaysOnRule, splitRulesByScope } from './always-on-rule.util.js';

describe('always-on rules', () => {
  it('core, keyword-named and untagged rules are always on', () => {
    expect(isAlwaysOnRule({ isCoreRule: true, tags: ['x'] })).toBe(true);
    expect(isAlwaysOnRule({ ruleName: 'Customer Name', tags: ['x'] })).toBe(true);
    expect(isAlwaysOnRule({ ruleName: 'Visit push', tags: [] })).toBe(true);
    expect(isAlwaysOnRule({ ruleName: 'Visit push', tags: ['visit'] })).toBe(false);
  });

  it('keeps only org-wide rules in the static part (R1)', () => {
    const rules = [
      { id: 'a', audience: 'all', customerTypes: [] },
      { id: 'b', audience: null, customerTypes: null },
      { id: 'c', audience: 'international', customerTypes: [] },
      { id: 'd', audience: 'all', customerTypes: ['vendor'] },
      { id: 'e', audience: 'ALL', customerTypes: [''] },
    ];
    const { orgWide, leadScoped } = splitRulesByScope(rules);
    expect(orgWide.map((r) => r.id)).toEqual(['a', 'b', 'e']);
    expect(leadScoped.map((r) => r.id)).toEqual(['c', 'd']);
  });
});
