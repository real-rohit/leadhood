import {
  CONTENT_FORMATS,
  cosineSimilarity,
  distinctiveNumbers,
  distinctiveWords,
  embeddingPrefix,
  groundedFacts,
  lintCaption,
  planFormats,
  planSlots,
  trigramSimilarity,
  zonedTimeToUtc,
  type ContentFormat,
  type FactKind,
} from './content-rules.util.js';

const ALL = CONTENT_FORMATS.map((f) => f.id);

describe('content-rules', () => {
  describe('planFormats', () => {
    it('only uses formats the org has data for', () => {
      const out = planFormats(6, {
        allowed: ALL,
        available: new Set<FactKind>(['product']),
      });
      expect(new Set(out)).toEqual(
        new Set([
          'product_spotlight',
          'how_to_tip',
          'myth_vs_fact',
          'faq_answer',
        ]),
      );
    });

    it('never repeats a format back to back and spreads by weight', () => {
      const out = planFormats(8, {
        allowed: ['product_spotlight', 'customer_story'],
        available: new Set<FactKind>(['product', 'testimonial']),
        weights: { product_spotlight: 3, customer_story: 1 },
      });
      for (let i = 1; i < out.length; i += 1)
        expect(out[i]).not.toBe(out[i - 1]);
      expect(out.filter((f) => f === 'customer_story').length).toBe(4);
    });

    it('starts with what was used least recently', () => {
      const recent: ContentFormat[] = [
        'product_spotlight',
        'product_spotlight',
        'faq_answer',
      ];
      const out = planFormats(1, {
        allowed: ['product_spotlight', 'faq_answer', 'how_to_tip'],
        available: new Set<FactKind>(['product']),
        recent,
      });
      expect(out).toEqual(['how_to_tip']);
    });

    it('skips zero-weight formats and returns nothing without data', () => {
      expect(
        planFormats(3, {
          allowed: ['product_spotlight', 'how_to_tip'],
          available: new Set<FactKind>(['product']),
          weights: { how_to_tip: 0 },
        }),
      ).toEqual([
        'product_spotlight',
        'product_spotlight',
        'product_spotlight',
      ]);
      expect(planFormats(3, { allowed: ALL, available: new Set() })).toEqual(
        [],
      );
    });
  });

  describe('lintCaption', () => {
    it('flags stock phrases, org-banned phrases, hashtag and emoji spam', () => {
      const r = lintCaption(
        'Look no further! Elevate your kitchen with our CHEAPEST tiles 😍😍😍😍 #a #b #c #d #e #f',
        { bannedPhrases: ['cheapest'] },
      );
      expect(r.phraseHits).toEqual([
        'look no further',
        'elevate your',
        'cheapest',
      ]);
      expect(r.issues).toEqual([
        'Uses stock phrases: "look no further", "elevate your", "cheapest"',
        'Too many hashtags (6, max 5)',
        'Too many emoji (4, max 3)',
      ]);
    });

    it('passes a plain specific caption', () => {
      expect(
        lintCaption(
          'Statuario slabs, 18mm, polished — 40 pieces landed this morning. Visit before Sunday.',
        ).issues,
      ).toEqual([]);
    });
  });

  describe('grounding', () => {
    const facts = [
      {
        id: 'P1',
        kind: 'product' as const,
        label: 'Statuario Marble 18mm',
        text: 'Italian white marble',
      },
      {
        id: 'T1',
        kind: 'testimonial' as const,
        label: 'Mehta family kitchen',
        text: 'Loved the finish',
      },
      {
        id: 'B',
        kind: 'business' as const,
        label: 'Stone Studio',
        text: 'Showroom in Kishangarh since 1998',
      },
    ];

    it('keeps only cited facts whose words appear in the caption', () => {
      const used = groundedFacts(
        'Fresh statuario just in. Come see it.',
        facts,
      );
      expect(used.map((f) => f.id)).toEqual(['P1']);
    });

    it('matches business facts on their text too', () => {
      expect(
        groundedFacts('Visit our Kishangarh showroom', facts).map((f) => f.id),
      ).toEqual(['B']);
    });

    it('counts a caption in another script as grounded when it keeps names or figures', () => {
      // Hindi caption keeping the product's figures but not its English name.
      expect(
        groundedFacts(
          'नया सफ़ेद मार्बल आया है — 18mm मोटाई, शोरूम पर देखें',
          facts,
        ).map((f) => f.id),
      ).toEqual(['P1']);
      // Arabic caption keeping the brand name in Latin script.
      expect(
        groundedFacts('وصل رخام Statuario الجديد', facts).map((f) => f.id),
      ).toEqual(['P1']);
      // A number the fact doesn't contain doesn't count.
      expect(groundedFacts('Only 99 slabs left', facts)).toEqual([]);
    });

    it('extracts distinctive numbers', () => {
      expect(
        distinctiveNumbers('18mm slabs, 2,400 sq ft, 1998, 5 days'),
      ).toEqual(['18', '2400', '1998']);
    });

    it('drops filler and numbers from distinctive words', () => {
      expect(distinctiveWords('The Best Granite 2024 Pvt Ltd')).toEqual([
        'granite',
      ]);
    });
  });

  it('measures repetition', () => {
    expect(
      trigramSimilarity(
        'New granite slabs in stock',
        'New granite slabs in stock!',
      ),
    ).toBeGreaterThan(0.9);
    expect(
      trigramSimilarity(
        'New granite slabs in stock',
        'Meet our installation team',
      ),
    ).toBeLessThan(0.2);
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1], [1, 2])).toBe(0);
  });

  it('keeps a re-normalised prefix of an embedding', () => {
    const v = [3, 4, ...new Array<number>(300).fill(0)];
    const p = embeddingPrefix(v)!;
    expect(p).toHaveLength(256);
    expect(p.slice(0, 2)).toEqual([0.6, 0.8]);
    expect(embeddingPrefix([1, 2, 3])).toBeNull();
    expect(embeddingPrefix(new Array<number>(256).fill(0))).toBeNull();
  });

  describe('planSlots', () => {
    it('converts local wall-clock times to UTC', () => {
      expect(
        zonedTimeToUtc(2026, 10, 14, 10, 0, 'Asia/Kolkata').toISOString(),
      ).toBe('2026-10-14T04:30:00.000Z');
      // New York is UTC-4 before and UTC-5 after the Nov 1 DST change.
      expect(
        zonedTimeToUtc(2026, 10, 30, 9, 0, 'America/New_York').toISOString(),
      ).toBe('2026-10-30T13:00:00.000Z');
      expect(
        zonedTimeToUtc(2026, 11, 2, 9, 0, 'America/New_York').toISOString(),
      ).toBe('2026-11-02T14:00:00.000Z');
    });

    it('spreads posts over the window on preferred times, skipping the next 30 minutes', () => {
      const from = new Date('2026-10-13T04:00:00Z'); // 09:30 in Kolkata, a Tuesday
      const slots = planSlots(3, {
        from,
        days: 7,
        times: [{ time: '10:00' }, { time: '18:30' }],
        timeZone: 'Asia/Kolkata',
      });
      expect(slots.map((d) => d.toISOString())).toEqual([
        '2026-10-13T13:00:00.000Z',
        '2026-10-15T13:00:00.000Z',
        '2026-10-17T13:00:00.000Z',
      ]);
    });

    it('respects weekday-specific times', () => {
      const slots = planSlots(5, {
        from: new Date('2026-10-12T00:00:00Z'),
        days: 7,
        times: [
          { weekday: 1, time: '09:00' },
          { weekday: 5, time: '17:00' },
        ],
        timeZone: 'UTC',
      });
      expect(slots.map((d) => d.toISOString())).toEqual([
        '2026-10-12T09:00:00.000Z',
        '2026-10-16T17:00:00.000Z',
      ]);
    });
  });
});
