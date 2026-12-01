import {
  isNoise,
  classifyComment,
  describeFacts,
  extractAreaSqft,
  extractBudgetInr,
  extractPhone,
} from './comment-intent.util.js';

describe('extractAreaSqft', () => {
  it.each([
    ['Looking for 7,000 sq ft space', 7000],
    ['need 5000sqft godown', 5000],
    ['3000 square feet please', 3000],
    ['we want 3k sq.ft', 3000],
    ['5,000 SFT', 5000],
    ['2 thousand sq ft', 2000],
    ['500 sq m plot', 5382],
    ['200 sq yards', 1800],
  ])('%s -> %s', (text, expected) => {
    expect(extractAreaSqft(text)).toBe(expected);
  });

  it('ignores text without a size and tiny numbers', () => {
    expect(extractAreaSqft('great post')).toBeUndefined();
    expect(extractAreaSqft('5 sq ft')).toBeUndefined();
    expect(extractAreaSqft('2 sqft shelf')).toBeUndefined();
  });
});

describe('extractBudgetInr', () => {
  it('reads lakh and crore', () => {
    expect(extractBudgetInr('budget 50 lakh')).toBe(5_000_000);
    expect(extractBudgetInr('around 1.5 cr')).toBe(15_000_000);
  });
  it('reads a currency amount', () => {
    expect(extractBudgetInr('₹25,000 only')).toBe(25000);
    expect(extractBudgetInr('rs 40k')).toBe(40000);
  });
  it('does not treat a size as a budget', () => {
    expect(extractBudgetInr('7000 sq ft')).toBeUndefined();
  });
});

describe('extractPhone', () => {
  it('finds a mobile number in common writings', () => {
    expect(extractPhone('call 9876543210')).toBe('9876543210');
    expect(extractPhone('+91 98765 43210 pls')).toBe('9876543210');
    expect(extractPhone('98765-43210')).toBe('9876543210');
  });
  it('ignores sizes and short numbers', () => {
    expect(extractPhone('7000 sq ft')).toBeUndefined();
    expect(extractPhone('1234567890')).toBeUndefined();
  });
});

describe('classifyComment', () => {
  it('turns a size requirement into a lead', () => {
    const r = classifyComment('Looking for 7,000 sq ft, please share details');
    expect(r.intent).toBe('lead');
    expect(r.facts.areaSqft).toBe(7000);
    expect(describeFacts(r.facts)).toBe('7,000 sq ft');
  });

  it('turns a price question into a lead', () => {
    expect(classifyComment('What is the price?').intent).toBe('lead');
    expect(classifyComment('rate kya hai').intent).toBe('lead');
  });

  it('captures contact details left in a comment', () => {
    const r = classifyComment('call me 9876543210');
    expect(r.intent).toBe('lead');
    expect(r.facts.phone).toBe('9876543210');
  });

  it('keeps plain questions apart from leads', () => {
    expect(classifyComment('Is this open on Sunday?').intent).toBe('question');
  });

  it('ignores praise, emoji and tags', () => {
    expect(classifyComment('Nice post').intent).toBe('other');
    expect(classifyComment('🔥🔥🔥').intent).toBe('other');
    expect(classifyComment('@rahul check this').intent).toBe('other');
    expect(classifyComment('').intent).toBe('other');
  });
  it('treats short real answers like "Hn" as words, not noise', () => {
    expect(isNoise('Hn')).toBe(false);
    expect(isNoise('Ok 👍')).toBe(false);
    expect(isNoise('हाँ')).toBe(false);
    expect(isNoise('👍👍')).toBe(true);
    expect(isNoise('@stone.expert')).toBe(true);
  });
});
