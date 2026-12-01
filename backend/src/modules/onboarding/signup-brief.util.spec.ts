import {
  cleanSignupAnswers,
  cleanSkipped,
  isIanaZone,
  signupAiInstructions,
  signupAnswersText,
} from './signup-brief.util.js';

describe('signup brief answers', () => {
  it('keeps only well-formed, non-empty answers and drops repeated keys', () => {
    const out = cleanSignupAnswers([
      {
        key: 'products',
        question: 'Products',
        answer: '  Makrana marble ₹80/sq ft  ',
      },
      { key: 'products', question: 'Products again', answer: 'dup' },
      { key: 'faq', question: 'Repeated questions', answer: '   ' },
      { key: 'x', question: 'Number', answer: 5 },
      null,
      'text',
    ]);
    expect(out).toEqual([
      {
        key: 'products',
        question: 'Products',
        answer: 'Makrana marble ₹80/sq ft',
      },
    ]);
  });

  it('returns nothing for a missing or wrong value', () => {
    expect(cleanSignupAnswers(undefined)).toEqual([]);
    expect(cleanSignupAnswers({ key: 'a' })).toEqual([]);
  });

  it('writes one line per answer and keeps multi-line answers on one line', () => {
    const text = signupAnswersText([
      {
        key: 'faq',
        question: 'Repeated questions',
        answer: 'Q: Delivery? — A: 5 days\nQ: Sample? — A: Free',
      },
      { key: 'hours', question: 'Working hours', answer: 'Mon–Sat 10–7' },
    ]);
    expect(text).toBe(
      '- Repeated questions: Q: Delivery? — A: 5 days / Q: Sample? — A: Free\n- Working hours: Mon–Sat 10–7',
    );
  });

  it('cuts whole lines at the size limit', () => {
    const answers = Array.from({ length: 5 }, (_, i) => ({
      key: `k${i}`,
      question: `Q${i}`,
      answer: 'x'.repeat(40),
    }));
    const text = signupAnswersText(answers, 100);
    expect(text.split('\n')).toHaveLength(2);
    expect(text.length).toBeLessThanOrEqual(100);
  });

  it('builds AI instructions only when there are answers', () => {
    expect(
      signupAiInstructions({ companyName: 'Sharma Marbles', answers: [] }),
    ).toBe('');
    const text = signupAiInstructions({
      companyName: 'Sharma Marbles',
      industry: 'Manufacturing / Factory',
      answers: [
        {
          key: 'pricePolicy',
          question: 'Should the bot tell prices on chat?',
          answer: 'Only a price range',
        },
      ],
    });
    expect(text).toContain('Sharma Marbles (Manufacturing / Factory)');
    expect(text).toContain(
      '- Should the bot tell prices on chat?: Only a price range',
    );
    expect(text).toContain('Never promise');
  });
});

describe('sign-up questions left for later', () => {
  it('cleanSkipped keeps well-formed, unique keys', () => {
    expect(
      cleanSkipped([
        { key: ' hours ', question: ' Working hours? ' },
        { key: 'hours', question: 'again' },
        { key: '', question: 'x' },
        'nope',
      ]),
    ).toEqual([{ key: 'hours', question: 'Working hours?' }]);
    expect(cleanSkipped(null)).toEqual([]);
  });

  it('isIanaZone accepts real zones only', () => {
    expect(isIanaZone('Asia/Kolkata')).toBe(true);
    expect(isIanaZone('America/Argentina/Buenos_Aires')).toBe(true);
    expect(isIanaZone('Mars/Base')).toBe(false);
    expect(isIanaZone('UTC; drop')).toBe(false);
  });
});
