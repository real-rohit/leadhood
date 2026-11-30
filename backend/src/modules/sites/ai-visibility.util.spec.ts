import {
  aiQuestionPrompt,
  cityFromAddress,
  cleanHost,
  normalizeName,
  parseAiAnswer,
  readAnswer,
  sourceDomain,
  suggestQuestions,
} from './ai-visibility.util.js';

const ours = { names: ['Stone Expert Pvt Ltd'], hosts: ['stoneexpert.in'] };

describe('G12.4 AI answer tracker helpers', () => {
  it('asks the question as a customer would, without naming the business', () => {
    const prompt = aiQuestionPrompt(' Best marble supplier in Jaipur ');
    expect(prompt.startsWith('Best marble supplier in Jaipur\n')).toBe(true);
    expect(prompt).toContain('BUSINESSES:');
    expect(prompt).not.toMatch(/stone expert/i);
  });

  it('reads the businesses named, in order, from the last line', () => {
    expect(
      parseAiAnswer(
        'Try these shops.\n\n**BUSINESSES:** Marble Mart | Stone Expert Pvt. Ltd. | marble mart',
      ),
    ).toEqual({
      answer: 'Try these shops.',
      businesses: ['Marble Mart', 'Stone Expert Pvt. Ltd.'],
    });
    expect(parseAiAnswer('No shops.\nBUSINESSES: none')).toEqual({
      answer: 'No shops.',
      businesses: [],
    });
    expect(parseAiAnswer('Just an answer.')).toEqual({
      answer: 'Just an answer.',
      businesses: [],
    });
  });

  it('spots the business by name or website, its place, citations and the others named', () => {
    const read = readAnswer(
      {
        answer: 'Marble Mart and Stone Expert are both good.',
        businesses: ['Marble Mart', 'Stone Expert', 'Jaipur Granites'],
      },
      [
        {
          title: 'stoneexpert.in',
          url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc',
        },
        {
          title: 'indiamart.com',
          url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/def',
        },
      ],
      ours,
    );
    expect(read).toMatchObject({
      mentioned: true,
      rank: 2,
      cited: true,
      competitors: ['Marble Mart', 'Jaipur Granites'],
    });
    expect(read.sources.map((s) => s.domain)).toEqual([
      'stoneexpert.in',
      'indiamart.com',
    ]);
    // Named only in the text (not in the list): named, no place.
    expect(
      readAnswer(
        { answer: 'Ask Stone Expert for Makrana.', businesses: [] },
        [],
        ours,
      ),
    ).toMatchObject({ mentioned: true, rank: null, cited: false });
    // Not named; a look-alike name is not the business.
    expect(
      readAnswer(
        { answer: 'Try Stone Gallery.', businesses: ['Stone Gallery'] },
        [{ title: 'Stone Gallery', url: 'https://stonegallery.com/x' }],
        ours,
      ),
    ).toMatchObject({ mentioned: false, rank: null, cited: false });
  });

  it('cleans names and sites for comparing', () => {
    expect(normalizeName('Stone Expert Pvt. Ltd.')).toBe('stone expert');
    expect(normalizeName('Shah & Sons Enterprises')).toBe('shah sons');
    expect(cleanHost('https://www.StoneExpert.in/blog')).toBe('stoneexpert.in');
    expect(cleanHost('not a host')).toBeNull();
    expect(sourceDomain('www.indiamart.com', 'https://redirect.test/x')).toBe(
      'indiamart.com',
    );
    expect(sourceDomain('Some page', 'https://justdial.com/p')).toBe(
      'justdial.com',
    );
  });

  it('finds the city in an address', () => {
    expect(cityFromAddress('12 MI Road, Jaipur, Rajasthan 302001')).toBe(
      'Jaipur',
    );
    expect(cityFromAddress('Plot 4, Kishangarh - 305801')).toBe('Kishangarh');
    expect(cityFromAddress('')).toBeNull();
  });

  it('suggests questions from searches, the inbox and the trade, without the business name', () => {
    const list = suggestQuestions({
      businessNames: ['Stone Expert'],
      industry: 'Marble',
      cities: ['Jaipur', 'Udaipur'],
      products: ['Statuario Marble'],
      searches: ['statuario marble price jaipur', 'stone expert jaipur'],
      inbox: ['Do you deliver to Delhi?'],
      existing: ['Best marble supplier in Jaipur'],
    });
    const questions = list.map((s) => s.question);
    expect(questions).toEqual([
      'Where to buy Statuario Marble in Jaipur',
      'Statuario Marble price in India',
      'statuario marble price jaipur',
      'Do you deliver to Delhi?',
      'Best marble supplier in Udaipur',
    ]);
    expect(list.find((s) => s.question.includes('Delhi'))?.source).toBe(
      'inbox',
    );
  });
});
