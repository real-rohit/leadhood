import {
  altSuggestion,
  checkAnswer,
  checkDescription,
  checkTitle,
  clip,
  dedupeTitles,
  faqSchema,
  localBusinessSchema,
  productOutline,
  templateDescription,
  templateTitle,
  titleWorthKeeping,
  descriptionWorthKeeping,
  type PageFix,
  type PageToFix,
} from './website-fix.util.js';

const page = (over: Partial<PageToFix> = {}): PageToFix => ({
  url: 'https://stone.test/',
  title: '',
  description: '',
  h1: '',
  excerpt: '',
  reasons: [],
  ...over,
});

describe('fix pack rules (G7.2)', () => {
  it('writes plain titles and descriptions without the AI', () => {
    expect(templateTitle(page(), 'Stone Expert', 'Natural stone')).toBe(
      'Stone Expert | Natural stone',
    );
    expect(
      templateTitle(
        page({ url: 'https://stone.test/italian-marble', h1: '' }),
        'Stone Expert',
        null,
      ),
    ).toBe('Italian marble | Stone Expert');
    expect(
      templateTitle(
        page({
          url: 'https://stone.test/x',
          h1: 'Statuario, Calacatta and Carrara marble slabs in stock',
        }),
        'Stone Expert',
        null,
      ),
    ).toBe('Statuario, Calacatta and Carrara marble slabs in stock');
    expect(
      templateDescription(
        page({
          excerpt:
            'We cut Italian marble to size in Kishangarh. Slabs ship across Rajasthan within a week. Visit us.',
        }),
        'Stone Expert',
      ),
      // "Visit us." is too short to say anything; it is left out.
    ).toBe(
      'We cut Italian marble to size in Kishangarh. Slabs ship across Rajasthan within a week.',
    );
    // A description that is already in use (the duplicate being fixed) is not offered again.
    expect(
      templateDescription(
        page({
          excerpt:
            'We cut Italian marble to size in Kishangarh, for homes and builders.',
        }),
        'Stone Expert',
        [
          'We cut Italian marble to size in Kishangarh, for homes and builders.',
        ],
      ),
    ).toMatch(/Message us on WhatsApp/);
    // Headings, product names and prices are lines of their own, not part of a sentence.
    expect(
      templateDescription(
        page({
          excerpt:
            'Our products\nBlack Galaxy Granite\nBlack granite with golden flecks, ideal for kitchen tops and flooring.\nINR 180',
        }),
        'Stone Expert',
      ),
    ).toBe(
      'Black granite with golden flecks, ideal for kitchen tops and flooring.',
    );
    expect(
      templateDescription(
        page({ url: 'https://stone.test/contact', h1: 'Contact' }),
        'Stone Expert',
      ),
    ).toBe(
      'Contact — Stone Expert. Message us on WhatsApp for details and prices.',
    );
  });

  it('keeps only short, plain AI titles and descriptions', () => {
    expect(
      checkTitle(
        'The one-stop shop for all your stone needs',
        'Fallback',
        'Stone Expert',
        false,
        [],
      ).text,
    ).toBe('Fallback');
    expect(
      checkTitle(
        'Statuario marble slabs in Kishangarh',
        'F',
        'Stone Expert',
        true,
        [],
      ),
    ).toEqual({
      text: 'Statuario marble slabs in Kishangarh | Stone Expert',
      ok: true,
    });
    expect(
      checkTitle('x'.repeat(10) + ' ' + 'y'.repeat(70), 'F', 'B', false, [])
        .text.length,
    ).toBeLessThanOrEqual(60);
    expect(checkDescription('Too short', 'Fallback', []).text).toBe('Fallback');
    expect(
      checkDescription(
        'Sandstone for facades and landscaping, cut to size in our Kishangarh yard. Ask for today’s price.',
        'F',
        ['kishangarh'],
      ).ok,
    ).toBe(false);
    expect(clip('Polished Statuario slabs for kitchens', 20)).toBe(
      'Polished Statuario',
    );
  });

  it('never gives two pages the same title', () => {
    const fix = (url: string, title: string): PageFix => ({
      url,
      title,
      description: '',
      current: { title: '', description: '' },
      reasons: [],
      source: 'ai',
    });
    expect(
      dedupeTitles([
        fix('https://s.test/a', 'Marble | S'),
        fix('https://s.test/granite-tiles', 'Marble | S'),
      ]).map((f) => f.title),
    ).toEqual(['Marble | S', 'Granite tiles | Marble | S']);
  });

  it('accepts an answer only when it cites real facts', () => {
    const ids = new Set(['P1', 'B1']);
    expect(
      checkAnswer(
        'Statuario price?',
        { answer: 'Statuario is ₹450 per sq ft.', factIds: ['P1', 'Z9'] },
        ids,
        [],
      ),
    ).toEqual({
      question: 'Statuario price?',
      answer: 'Statuario is ₹450 per sq ft.',
      factIds: ['P1'],
      fillIn: null,
    });
    expect(
      checkAnswer(
        'Delivery to Jaipur?',
        { answer: 'Yes, in 2 days.', factIds: ['Z9'] },
        ids,
        [],
      ),
    ).toEqual({
      question: 'Delivery to Jaipur?',
      answer: null,
      factIds: [],
      fillIn: 'Write the answer in a few plain sentences.',
    });
    expect(
      checkAnswer(
        'Delivery?',
        { answer: '', factIds: [], fillIn: 'which cities you deliver to' },
        ids,
        [],
      ).fillIn,
    ).toBe('which cities you deliver to');
  });

  it('suggests photo descriptions only from meaningful file names', () => {
    expect(
      altSuggestion(
        'https://s.test/uploads/statuario-kitchen-top-800x600.jpg',
        'Kitchens',
      ),
    ).toBe('Statuario kitchen top — Kitchens');
    expect(
      altSuggestion('https://s.test/IMG_20240512_1234.jpg', 'Kitchens'),
    ).toBeNull();
    expect(
      altSuggestion('https://s.test/WhatsApp%20Image%202024-05-01.jpeg', ''),
    ).toBeNull();
    expect(altSuggestion('https://s.test/3f9a2b7c1d4e5f60.png', '')).toBeNull();
  });

  it('writes schema code that cannot break out of the script tag', () => {
    const code = localBusinessSchema({
      name: 'A </script><b>',
      url: 'https://s.test/',
      description: null,
      phone: '+91 98765 43210',
      address: null,
      logo: null,
      hours: null,
    });
    expect(code).toContain('"@type": "LocalBusiness"');
    expect(code).toContain('\\u003c/script>');
    expect(code.match(/<\/script>/g)).toHaveLength(1);
    expect(
      faqSchema([{ question: 'Q', answer: null, factIds: [], fillIn: 'x' }]),
    ).toBeNull();
    expect(
      faqSchema([
        { question: 'Q', answer: 'A', factIds: ['P1'], fillIn: null },
      ]),
    ).toContain('"FAQPage"');
  });

  it('outlines a page for a product the site never mentions', () => {
    const p = productOutline(
      {
        name: 'Dholpur Sandstone',
        description: null,
        price: 95,
        unit: 'sq ft',
        currency: 'INR',
      },
      'Stone Expert',
    );
    expect(p.title).toBe('Dholpur Sandstone | Stone Expert');
    expect(p.outline).toContain(
      "Price: from ₹95 per sq ft (check it's current).",
    );
    expect(p.outline[1]).toMatch(/fill in/);
  });

  it('keeps a current title or description only when it says something', () => {
    expect(titleWorthKeeping('Home', 'Stone Expert')).toBe(false);
    expect(titleWorthKeeping('Granite', 'Stone Expert')).toBe(false);
    expect(titleWorthKeeping('About | Stone Expert', 'Stone Expert')).toBe(
      true,
    );
    expect(
      titleWorthKeeping('Italian marble slabs in Kishangarh', 'Stone Expert'),
    ).toBe(true);
    expect(titleWorthKeeping('x'.repeat(61), 'Stone Expert')).toBe(false);
    expect(descriptionWorthKeeping('Marble.')).toBe(false);
    expect(
      descriptionWorthKeeping(
        'Italian marble and Indian granite, cut to size in our Kishangarh yard.',
      ),
    ).toBe(true);
  });
});
