import {
  assistPrompt,
  assistSchema,
  newNumbers,
  shapeResult,
} from './site-blog-assist.util.js';

describe('blog writing assistant (G10.4)', () => {
  it('flags numbers that are not in the owner text or the CRM facts', () => {
    expect(
      newNumbers(
        'Kota costs ₹45 per sq ft and fitting takes 3 days, about ₹2,000 more.',
        ['Price: ₹45 per sq ft'],
      ),
    ).toEqual(['2000']);
    expect(newNumbers('Seal it 2 times a year.', [])).toEqual([]);
  });

  it('shapes each answer, trims it, and lists what to check', () => {
    const r = shapeResult(
      'simpler',
      {
        paragraphs: [
          ' Kota is hard.  ',
          '',
          'Look no further: it lasts 25 years.',
        ],
      },
      ['Kota is hard'],
      [],
    );
    expect(r).toMatchObject({
      shape: 'paragraphs',
      paragraphs: ['Kota is hard.', 'Look no further: it lasts 25 years.'],
      checkNumbers: ['25'],
      stockPhrases: ['look no further'],
    });
    const t = shapeResult(
      'seo_titles',
      { options: ['Kota stone price', 'Kota stone price', 'x'.repeat(90)] },
      [],
      [],
    );
    expect(t.options).toEqual(['Kota stone price', 'x'.repeat(70)]);
    const f = shapeResult(
      'faq',
      {
        faq: [
          { q: 'Do you deliver?', a: 'Yes, ask us.' },
          { q: '', a: 'x' },
        ],
      },
      [],
      [],
    );
    expect(f.faq).toEqual([{ q: 'Do you deliver?', a: 'Yes, ask us.' }]);
    expect(() => shapeResult('intro', { paragraphs: [] }, [], [])).toThrow();
    expect(assistSchema('faq').required).toEqual(['faq']);
    expect(assistSchema('outline').required).toEqual(['items']);
  });

  it('writes a prompt with the task, the text and the facts', () => {
    const p = assistPrompt(
      {
        action: 'translate_hindi',
        text: 'Kota is hard.',
        title: 'Kota care',
        focusKeyphrase: 'kota stone',
      },
      {
        business: 'Stone Expert',
        industry: 'Stone',
        facts: [{ id: 'P1', label: 'Kota Blue', text: 'Price: ₹45' }],
      },
    );
    expect(p).toContain('Translate the text into Hindi');
    expect(p).toContain('TEXT:\nKota is hard.');
    expect(p).toContain('- Kota Blue: Price: ₹45');
    expect(p).not.toContain('Write in simple Indian English');
  });

  it("follows the owner's own instruction for the selected text (G11.2)", () => {
    const p = assistPrompt(
      {
        action: 'custom',
        text: 'Granite is good.',
        instruction: 'Make it  sound more confident for builders',
      },
      { business: 'Stone Expert', industry: null, facts: [] },
    );
    expect(p).toContain(
      "Owner's instruction: Make it sound more confident for builders",
    );
    expect(p).toContain('TEXT:\nGranite is good.');
  });
});
