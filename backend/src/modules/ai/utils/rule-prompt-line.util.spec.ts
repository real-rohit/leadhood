import { RULE_PRIORITY_NOTE, rulePromptLine, rulePromptLines, rulesHavePriority } from './rule-prompt-line.util.js';
import { filterListedRules } from './rule-list-filter.util.js';

const QUALIFY = { ruleName: 'Qualify Every Turn', content: 'city, kab tak, colour, budget, Italian ya Indian', priority: 98 };
const CLOSE = { ruleName: 'Close Till Visit', content: 'din + time; ye Qualify Every Turn se upar hai', priority: 94 };

describe('rule prompt lines (Stone eXpert, 22 Nov 2026)', () => {
  it('shows the priority the owner set, so a clash can be settled', () => {
    expect(rulePromptLine(QUALIFY)).toBe('[P98] Qualify Every Turn: city, kab tak, colour, budget, Italian ya Indian');
    expect(rulePromptLine({ ruleName: 'Old', content: 'x' })).toBe('Old: x');
    expect(rulePromptLine({ ruleName: 'S', content: 'x', priority: '80' })).toBe('[P80] S: x');
  });

  it('lists the higher priority first and keeps equal ones in order', () => {
    const out = rulePromptLines([CLOSE, { ruleName: 'A', content: 'a', priority: 94 }, QUALIFY], '- ');
    expect(out.split('\n')).toEqual([
      '- [P98] Qualify Every Turn: city, kab tak, colour, budget, Italian ya Indian',
      '- [P94] Close Till Visit: din + time; ye Qualify Every Turn se upar hai',
      '- [P94] A: a',
    ]);
  });

  it('the note says the higher number wins over a rule that claims to be above it', () => {
    expect(RULE_PRIORITY_NOTE).toMatch(/HIGHER number/);
    expect(RULE_PRIORITY_NOTE).toMatch(/never over a higher one/);
    expect(rulesHavePriority([QUALIFY])).toBe(true);
    expect(rulesHavePriority([{ ruleName: 'x', content: 'y' }])).toBe(false);
  });
});

describe('list_ai_behavior_rules search', () => {
  const rules = [
    { ruleName: 'Banned Words', content: 'quality guarantee', isActive: true, tags: ['banned'] },
    { ruleName: 'Quantity se Raasta', content: '2000 sqft se kam → video call; 1500 sqft ya kam aur door', isActive: true },
    { ruleName: 'Distance + Quantity Warning', content: '1500 sqft', isActive: false },
  ];
  it('returns only matching rules, best match first, and can skip switched-off ones', () => {
    expect(filterListedRules(rules, { search: 'quantity sqft' }).map((r) => r.ruleName)).toEqual([
      'Quantity se Raasta',
      'Distance + Quantity Warning',
    ]);
    expect(filterListedRules(rules, { search: 'quantity sqft', activeOnly: true }).map((r) => r.ruleName)).toEqual([
      'Quantity se Raasta',
    ]);
    expect(filterListedRules(rules, {})).toHaveLength(3);
  });
});
