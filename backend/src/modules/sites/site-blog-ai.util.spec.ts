import {
  FILL_IN,
  buildDraftHtml,
  fillInsLeft,
  groundParagraph,
  rankIdeas,
  topicOverlap,
  upcomingSeasons,
} from './site-blog-ai.util.js';

const base = {
  questions: [],
  nearPageOne: [],
  products: [],
  pack: 'stone' as const,
  now: new Date('2026-09-15T00:00:00Z'),
  existing: [],
};

describe('blog ideas (G9.2)', () => {
  it('puts searches on page two first, then questions, season, products and trade topics', () => {
    const ideas = rankIdeas({
      ...base,
      nearPageOne: [
        { key: 'kota stone price per sq ft', impressions: 420, position: 12.4 },
      ],
      questions: [
        {
          title: 'Delivery to Pune',
          example: 'Do you deliver to Pune?',
          asked: 9,
          postIdea: 'How delivery to Pune and nearby cities works',
        },
      ],
      products: [{ label: 'Black Galaxy Granite' }],
    });
    expect(ideas.map((i) => i.source).slice(0, 4)).toEqual([
      'search',
      'questions',
      'season',
      'season',
    ]);
    expect(ideas[0]).toMatchObject({
      title: 'Kota stone price per sq ft',
      why: 'Shown 420 times on Google, at about position 12',
    });
    expect(ideas.find((i) => i.source === 'product')?.title).toBe(
      'Black Galaxy Granite: uses, sizes and how to choose',
    );
    expect(ideas.some((i) => i.source === 'industry')).toBe(true);
  });

  it('leaves out ideas a post already covers, and repeats of a better idea', () => {
    const ideas = rankIdeas({
      ...base,
      questions: [
        {
          title: 'Granite or marble kitchen',
          example: 'Granite or marble for kitchen top?',
          asked: 5,
          postIdea: 'Granite, marble or quartz for a kitchen top',
        },
      ],
      existing: [{ title: 'Caring for marble: cleaning and stains', tags: [] }],
    });
    const titles = ideas.map((i) => i.title);
    expect(titles).not.toContain(
      'Caring for marble: cleaning, sealing and stains',
    );
    // The industry topic repeats the customers' question, which ranks higher.
    expect(titles).toContain('Granite, marble or quartz for a kitchen top');
    expect(titles).not.toContain(
      'Granite, marble or quartz: which suits a kitchen top',
    );
    expect(topicOverlap('Granite kitchen tops', 'granite kitchen top')).toBe(1);
  });

  it('knows the Indian buying seasons, from a month before they start', () => {
    expect(
      upcomingSeasons(new Date('2026-09-10Z'), 'food').map((s) => s.season.id),
    ).toEqual(['diwali', 'monsoon']);
    expect(
      upcomingSeasons(new Date('2026-07-10Z'), 'manufacturing').map(
        (s) => s.season.id,
      ),
    ).toEqual(['monsoon']);
  });
});

describe('grounded drafts (G9.2)', () => {
  const facts = [
    { id: 'P1', label: 'Kota stone 25 mm', text: 'Price: ₹45 per sq ft' },
    { id: 'B1', label: 'Stone Expert', text: 'Stone yard in Kota' },
  ];
  const byId = new Map(facts.map((f) => [f.id, f]));

  it('keeps a number only when a cited fact holds it', () => {
    expect(
      groundParagraph(
        { text: 'Our 25 mm Kota stone is ₹45 per sq ft.', factIds: ['P1'] },
        byId,
      ).fillIn,
    ).toBeNull();
    const made = groundParagraph(
      { text: 'Delivery takes 3 days and costs ₹500.', factIds: ['B1', 'X9'] },
      byId,
    );
    expect(made.text.startsWith(FILL_IN)).toBe(true);
    expect(made.factIds).toEqual(['B1']);
    // Small counts in plain language are not claims.
    expect(
      groundParagraph(
        { text: 'There are 3 finishes to choose from.', factIds: [] },
        byId,
      ).fillIn,
    ).toBeNull();
  });

  it('builds a clean post with photos, the owner tip and fill-ins; stock phrases must be rewritten', () => {
    const built = buildDraftHtml(
      {
        title: 'Kota stone',
        summary: 'What Kota stone costs and where it works.',
        sections: [
          {
            heading: 'What it costs',
            paragraphs: [
              {
                text: 'Our 25 mm Kota stone is ₹45 per sq ft.',
                factIds: ['P1'],
              },
              {
                text: 'Look no further for flooring <b>stone</b>.',
                factIds: [],
              },
            ],
            bullets: [{ text: 'Good for verandas', factIds: [] }],
          },
        ],
        fillIns: ['Which cities you deliver to'],
      },
      {
        facts,
        business: 'Stone Expert',
        experience: null,
        photos: [{ url: 'https://cdn.test/kota.jpg', alt: 'Kota yard' }],
        bannedPhrases: [],
      },
    );
    expect(built.html).toContain('<h2>What it costs</h2>');
    expect(built.html).toContain(
      '<img src="https://cdn.test/kota.jpg" alt="Kota yard"',
    );
    expect(built.html).toContain('<h2>A tip from Stone Expert</h2>');
    expect(built.html).not.toContain('<b>');
    expect(built.factIds).toEqual(['P1']);
    expect(built.stockPhrases).toEqual(['look no further']);
    expect(built.fillIns).toEqual([
      'Rewrite without "look no further"',
      'Add your own tip from experience',
      'Which cities you deliver to',
    ]);
    expect(fillInsLeft(built.html)).toBe(3);

    const withTip = buildDraftHtml(
      { title: 't', summary: '', sections: [], fillIns: [] },
      {
        facts,
        business: 'Stone Expert',
        experience: 'Seal outdoor Kota before the monsoon.',
        photos: [],
        bannedPhrases: [],
      },
    );
    expect(withTip.html).toContain(
      '<blockquote><p>Seal outdoor Kota before the monsoon.</p></blockquote>',
    );
    expect(fillInsLeft(withTip.html)).toBe(0);
  });
});
