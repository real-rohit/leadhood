import { describeTags } from './rule-tag-descriptions.util.js';

describe('describeTags', () => {
  it('names the first 3 rules per tag, deduped, and caps the tag count', () => {
    const rules = [
      { ruleName: 'Minimum price', tags: ['price_floor', 'pricing'] },
      { ruleName: 'No discount before visit', tags: ['price_floor'] },
      { ruleName: 'Minimum price', tags: ['price_floor'] },
      { ruleName: 'Rule 3', tags: ['price_floor'] },
      { ruleName: 'Rule 4', tags: ['price_floor'] },
      { ruleName: '', tags: ['orphan'] },
    ];
    const out = describeTags(rules);
    expect(out.find((t) => t.tag === 'price_floor')?.description).toBe(
      'price_floor — used by rules: Minimum price; No discount before visit; Rule 3',
    );
    expect(out.find((t) => t.tag === 'orphan')?.description).toBe('orphan');
    expect(describeTags(rules, { maxTags: 2 })).toHaveLength(2);
  });

  it('bounds the line length and tolerates null input', () => {
    const out = describeTags([{ ruleName: 'x'.repeat(300), tags: ['t'] }]);
    expect(out[0].description.length).toBeLessThanOrEqual(120);
    expect(describeTags(null)).toEqual([]);
  });
});
