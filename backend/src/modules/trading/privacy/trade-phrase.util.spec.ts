import { numbersIn, phrasePrompt, safeRewrite, sameNumbers } from './trade-phrase.util.js';

describe('trade phrasing guard', () => {
  const en = 'Best I can do is ₹178 per sqft for 2,000 sqft.';

  it('keeps a rewrite with the same numbers', () => {
    expect(numbersIn(en)).toEqual(['178', '2000']);
    const hi = 'Sir, 2000 sqft ke liye ₹178 per sqft best rate hai.';
    expect(sameNumbers(en, hi)).toBe(true);
    expect(safeRewrite(en, `"${hi}"`)).toBe(hi);
  });

  it('falls back to English when a number changed, was added or the rewrite is empty', () => {
    expect(safeRewrite(en, 'Sir ₹175 per sqft, 2000 sqft.')).toBe(en);
    expect(safeRewrite(en, 'Sir ₹178, 2000 sqft, 3 din me delivery.')).toBe(en);
    expect(safeRewrite(en, '')).toBe(en);
    expect(safeRewrite(en, null)).toBe(en);
  });

  it('never puts limits into the prompt', () => {
    const p = phrasePrompt(en, 'bhai 170 kar do');
    expect(p).toContain(en);
    expect(p).not.toMatch(/floor|margin|target|minimum/i);
  });
});
