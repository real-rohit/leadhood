import { checkClaims, type BusinessFacts } from './claims-check.util.js';
import {
  readFatigue,
  readVariety,
  weekStartOf,
  type WeekPoint,
} from './creative-checks.util.js';
import {
  attributeGroups,
  creativeOutcomes,
  REPORT_CAVEATS,
} from './creative-insights.util.js';
import {
  draftSpecFromBrief,
  newCreativeProposals,
  pauseAndRefreshProposals,
  templateCopy,
} from './creative-proposals.util.js';
import {
  patchCreativeSettings,
  readCreativeSettings,
  DEFAULT_CREATIVE_SETTINGS,
} from './creative-settings.util.js';
import {
  CAUSAL_WORDS,
  assertCorrelationWording,
  compareRates,
  comparisonSentence,
  costPerOutcome,
  outcomeView,
  wilson,
} from './creative-stats.util.js';
import {
  creativeContent,
  hookTypeOf,
  languageOf,
  mergeTag,
  mergeTags,
  offerOf,
  personTag,
  readCreativeTags,
  type ProductRef,
} from './creative-tags.util.js';
import { buildReport } from './creative-learning.service.js';

const products: ProductRef[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Alaska Gold',
    family: 'Alaska Granite',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Statuario',
    family: 'Italian Marble',
  },
];
const NOW = new Date('2026-11-24T10:00:00Z');

describe('creative tags and standings', () => {
  it('reads a click-to-WhatsApp referral as source, the rest as ai', () => {
    const tags = readCreativeTags(
      {
        adId: '1',
        adName: 'WC | Ad2 Rate 110 Video',
        referral: {
          headline: 'Alaska Granite — ₹110/sqft se, Ready Stock',
          body: 'Alaska Granite ka rate kya chal raha hai Kishangarh me?\nAlaska ₹110/sqft se shuru.',
          media_type: 'video',
          video_url: 'https://x/v.mp4',
        },
      },
      products,
      NOW,
    );
    expect(tags.format).toMatchObject({
      value: 'video',
      standing: 'source',
      detail: 'referral',
    });
    expect(tags.destination).toMatchObject({
      value: 'whatsapp',
      standing: 'source',
    });
    expect(tags.cta?.value).toBe('WHATSAPP_MESSAGE');
    expect(tags.hook).toMatchObject({
      standing: 'source',
      value: 'Alaska Granite ka rate kya chal raha hai Kishangarh me?',
    });
    expect(tags.hookType).toMatchObject({ value: 'price', standing: 'ai' });
    expect(tags.offerType?.value).toBe('price_from');
    expect(tags.family).toMatchObject({
      value: 'Alaska Granite',
      standing: 'ai',
    });
    expect(tags.language?.value).toBe('hinglish');
  });

  it('a draft made in Leadhood gives product and family as source', () => {
    const tags = readCreativeTags(
      {
        adId: '2',
        draft: {
          draftId: 'd',
          objective: 'instant_form',
          creative: {
            sourceType: 'product',
            sourceId: products[1].id,
            mediaType: 'image',
            primaryText: 'Statuario in stock.',
            headline: 'Statuario',
          },
        },
        draftProduct: products[1],
      },
      products,
      NOW,
    );
    expect(tags.product).toMatchObject({
      value: 'Statuario',
      standing: 'source',
      ref: products[1].id,
    });
    expect(tags.family).toMatchObject({
      value: 'Italian Marble',
      standing: 'source',
    });
    expect(tags.destination?.value).toBe('form');
    expect(tags.format).toMatchObject({
      value: 'image',
      standing: 'source',
      detail: 'draft',
    });
  });

  it('a carousel named so, seen as an image in the referral, is a carousel read by rule', () => {
    const tags = readCreativeTags(
      {
        adId: '3',
        adName: 'WC | Ad3 Lot Carousel',
        referral: {
          headline: 'Alaska Gold — 34 slab ready',
          media_type: 'image',
        },
      },
      products,
      NOW,
    );
    expect(tags.format).toMatchObject({
      value: 'carousel',
      standing: 'ai',
      detail: 'name_rule',
    });
    expect(tags.product?.value).toBe('Alaska Gold');
  });

  it('Graph creative fields win and catalogs are read', () => {
    const tags = readCreativeTags(
      {
        adId: '4',
        graph: {
          id: '4',
          creative: {
            id: 'c',
            product_set_id: '99',
            call_to_action_type: 'SHOP_NOW',
          },
        },
      },
      products,
      NOW,
    );
    expect(tags.format).toMatchObject({
      value: 'catalog',
      standing: 'source',
      detail: 'graph',
    });
    expect(tags.destination?.value).toBe('site');
  });

  it('merge: person never replaced, source beats ai, model beats rule', () => {
    const at = NOW.toISOString();
    const person = personTag('format', 'video', 'u1', NOW);
    const source = {
      value: 'image',
      standing: 'source' as const,
      detail: 'graph',
      confidence: 1,
      at,
    };
    const rule = {
      value: 'image',
      standing: 'ai' as const,
      detail: 'name_rule',
      confidence: 0.5,
      at,
    };
    const model = {
      value: 'carousel',
      standing: 'ai' as const,
      detail: 'text_model',
      confidence: 0.8,
      at,
    };
    expect(mergeTag(person, source)).toBe(person);
    expect(mergeTag(rule, source)).toBe(source);
    expect(mergeTag(source, rule)).toBe(source);
    expect(mergeTag(model, rule)).toBe(model);
    expect(mergeTag(rule, model)).toBe(model);
    expect(
      mergeTags({ format: person }, { format: source, hook: rule }).format,
    ).toBe(person);
  });

  it('person tags are checked against the fixed lists', () => {
    expect(() => personTag('format', 'poster', 'u1')).toThrow(/Allowed values/);
    expect(personTag('family', 'Italian Marble', 'u1')).toMatchObject({
      standing: 'person',
      by: 'u1',
    });
  });

  it('near-identical texts share a text key; media keys ignore link parameters', () => {
    const a = creativeContent({
      adId: 'a',
      referral: {
        headline: 'Alaska Gold — 34 slab ready!',
        body: 'Ye sab lot abhi ready hain',
        image_url: 'https://cdn.x/p/1.jpg?oh=1',
      },
    });
    const b = creativeContent({
      adId: 'b',
      referral: {
        headline: 'alaska gold 34 slab ready',
        body: 'Ye sab lot abhi ready hain 👇',
        image_url: 'https://cdn.x/p/1.jpg?oh=2',
      },
    });
    expect(a.textKey).toBe(b.textKey);
    expect(a.mediaKey).toBe(b.mediaKey);
  });

  it('hook, offer and language readers', () => {
    expect(
      hookTypeOf('A single wrong marble choice can cost you ₹3–5 lakhs.'),
    ).toBe('problem');
    expect(hookTypeOf('Alaska ₹110/sqft se shuru')).toBe('price');
    expect(hookTypeOf('Avoid expensive marble mistakes')).toBe('problem');
    expect(hookTypeOf('Ye sab lot abhi factory me ready hain')).toBe('stock');
    expect(hookTypeOf('Seedha factory se lo')).toBe('factory_direct');
    expect(offerOf('Free sample for architects').offerType).toBe('free_sample');
    expect(offerOf('Rate ₹95 per sqft').offerType).toBe('price');
    expect(offerOf('Nothing here').offerType).toBe('none');
    expect(languageOf('स्टेटस विज्ञापन')).toBe('hindi');
    expect(languageOf('Premium marble for your home')).toBe('english');
  });
});

describe('outcome maths and minimum samples', () => {
  it('Wilson interval is honest at 0 and at small n', () => {
    const z = wilson(0, 10);
    expect(z.rate).toBe(0);
    expect(z.low).toBe(0);
    expect(z.high!).toBeGreaterThan(0.25);
    expect(wilson(0, 0).rate).toBeNull();
    const big = wilson(50, 500);
    expect(big.low!).toBeGreaterThan(0.07);
    expect(big.high!).toBeLessThan(0.13);
  });

  it('cost per outcome has a range that widens with few outcomes', () => {
    const r = costPerOutcome(1000, 100, 5);
    expect(r.cost).toBe(200);
    expect(r.low!).toBeLessThan(200);
    expect(r.high!).toBeGreaterThan(200);
    expect(costPerOutcome(1000, 100, 0)).toMatchObject({
      cost: null,
      high: null,
    });
  });

  it('labels: not enough data, leaning, clearly, about the same', () => {
    expect(compareRates(3, 10, 20, 400).verdict).toBe('not_enough_data');
    expect(compareRates(0, 30, 0, 300).verdict).toBe('not_enough_data'); // under minEvents
    expect(compareRates(30, 100, 30, 600).verdict).toBe('clearly_better');
    expect(compareRates(9, 60, 30, 300).verdict).toBe('leaning_better');
    expect(compareRates(10, 100, 50, 500).verdict).toBe('about_the_same');
    expect(compareRates(2, 100, 60, 400).verdict).toBe('clearly_worse');
    // junk: a higher rate is worse
    expect(compareRates(40, 100, 30, 600, undefined, false).verdict).toBe(
      'clearly_worse',
    );
  });

  it('minimum sample setting is respected', () => {
    expect(
      compareRates(9, 60, 30, 300, { minLeads: 100, minEvents: 3 }).verdict,
    ).toBe('not_enough_data');
    const v = outcomeView({
      spend: 500,
      impressions: 0,
      clicks: 0,
      leads: 8,
      qualified: 1,
      visited: 0,
      won: 0,
      saleValue: 0,
      junk: 0,
    });
    expect(v.smallSample).toBe(true);
    expect(v.cpl).toBe(62.5);
  });

  it('sentences are correlations with sample sizes, never causes', () => {
    const s = comparisonSentence(
      'Ads showing Alaska Granite',
      'qualified',
      compareRates(30, 100, 30, 600),
    );
    expect(s).toMatch(/went with a qualified rate of 30% \(30 of 100 leads\)/);
    expect(s).not.toMatch(CAUSAL_WORDS);
    expect(comparisonSentence('X', 'sale', compareRates(1, 5, 1, 50))).toMatch(
      /not enough data yet/,
    );
    expect(() => assertCorrelationWording('Video ads drive sales')).toThrow();
    expect(() =>
      assertCorrelationWording('This creative caused more leads'),
    ).toThrow();
    for (const c of REPORT_CAVEATS) expect(c).not.toMatch(CAUSAL_WORDS);
  });
});

describe('tired creatives and variety', () => {
  const w = (
    weekStart: string,
    impressions: number,
    clicks: number,
    leads: number,
    frequency: number | null,
  ): WeekPoint => ({
    weekStart,
    spend: 100,
    impressions,
    clicks,
    leads,
    frequency,
  });
  it('tired: seen often and falling', () => {
    const f = readFatigue(
      [
        w('2026-10-26', 10000, 200, 20, 1.5),
        w('2026-11-02', 10000, 190, 18, 2),
        w('2026-11-09', 10000, 120, 9, 3.2),
        w('2026-11-16', 10000, 100, 8, 3.8),
      ],
      undefined,
      NOW,
    );
    expect(f.state).toBe('tired');
    expect(f.reasons.join(' ')).toMatch(/saw it 3\.8 times/);
  });
  it('without frequency: both falling = tired, one = tiring, steady = fresh', () => {
    expect(
      readFatigue(
        [
          w('2026-10-26', 10000, 200, 20, null),
          w('2026-11-02', 10000, 200, 20, null),
          w('2026-11-09', 10000, 100, 8, null),
          w('2026-11-16', 10000, 100, 8, null),
        ],
        undefined,
        NOW,
      ).state,
    ).toBe('tired');
    expect(
      readFatigue(
        [
          w('2026-10-26', 10000, 200, 20, null),
          w('2026-11-02', 10000, 200, 20, null),
          w('2026-11-09', 10000, 100, 20, null),
          w('2026-11-16', 10000, 100, 20, null),
        ],
        undefined,
        NOW,
      ).state,
    ).toBe('tiring');
    expect(
      readFatigue(
        [
          w('2026-10-26', 10000, 200, 20, null),
          w('2026-11-02', 10000, 200, 20, null),
          w('2026-11-16', 10000, 200, 20, null),
        ],
        undefined,
        NOW,
      ).state,
    ).toBe('fresh');
  });
  it('stopped ads and short series', () => {
    expect(
      readFatigue([w('2026-08-03', 10000, 200, 20, null)], undefined, NOW)
        .state,
    ).toBe('stopped');
    expect(
      readFatigue([w('2026-11-16', 10000, 200, 20, null)], undefined, NOW)
        .state,
    ).toBe('not_enough_data');
    expect(weekStartOf('2026-11-24')).toBe('2026-11-23');
  });
  it('flags look-alike ad sets and suggests missing kinds, never a worse one', () => {
    const tag = (v: string) => ({
      value: v,
      standing: 'ai' as const,
      detail: 'x',
      confidence: 1,
      at: '',
    });
    const c = (
      adId: string,
      mediaKey: string | null,
      textKey: string | null,
    ) => ({
      adId,
      adName: adId,
      mediaKey,
      textKey,
      tags: {
        family: tag('Alaska Granite'),
        format: tag('image'),
        hookType: tag('stock'),
      },
    });
    const v = readVariety(
      'as1',
      'Ad set',
      [c('a', 'm1', 't1'), c('b', 'm1', 't2'), c('c', 'm2', 't1')],
      {
        elsewhere: {
          'format:video': 'leaning_better',
          'format:carousel': 'clearly_worse',
        },
        sellingFamilies: ['Italian Marble'],
      },
    );
    expect(v.flagged).toBe(true);
    expect(v.lookAlikeGroups).toEqual([['a', 'b', 'c']]);
    expect(v.suggestions[0]).toMatchObject({ kind: 'format', value: 'video' });
    expect(v.suggestions.find((s) => s.value === 'carousel')).toBeUndefined();
    expect(
      v.suggestions.some(
        (s) => s.kind === 'family' && s.value === 'Italian Marble',
      ),
    ).toBe(true);
    const distinct = readVariety('as2', null, [
      {
        adId: 'x',
        adName: null,
        mediaKey: 'm1',
        textKey: 't1',
        tags: { format: tag('video') },
      },
      {
        adId: 'y',
        adName: null,
        mediaKey: 'm2',
        textKey: 't2',
        tags: { format: tag('image') },
      },
    ]);
    expect(distinct.flagged).toBe(false);
  });
});

const facts: BusinessFacts & { sellable: any[] } = {
  businessName: 'Stone Co',
  profileText:
    'Granite and marble factory in Kishangarh. We sell direct from our factory. Each lot is cut from one block.',
  prices: [
    {
      productId: products[0].id,
      name: 'Alaska Gold',
      family: 'Alaska Granite',
      price: 110,
      unit: 'sqft',
    },
  ],
  stock: [
    {
      productId: products[0].id,
      name: 'Alaska Gold',
      family: 'Alaska Granite',
      qty: 40,
      unit: 'slabs',
      inStock: true,
    },
  ],
  deliveries: 12,
  sales: 20,
  citiesServed: ['jaipur', 'delhi'],
  visits: 15,
  testimonials: 0,
  families: ['Alaska Granite', 'Italian Marble'],
  sellable: [
    {
      productId: products[0].id,
      name: 'Alaska Gold',
      family: 'Alaska Granite',
      price: 110,
      unit: 'sqft',
      inStock: true,
      stockQty: 40,
      imageUrl: 'https://x/a.jpg',
    },
    {
      productId: products[1].id,
      name: 'Statuario',
      family: 'Italian Marble',
      price: null,
      unit: null,
      inStock: false,
      stockQty: 0,
      imageUrl: 'https://x/s.jpg',
    },
  ],
};

describe('claims check', () => {
  const scope = { productIds: [products[0].id], families: ['Alaska Granite'] };
  it('keeps backed claims and removes the rest with the reason', () => {
    const r = checkClaims(
      [
        'Alaska Gold from ₹110/sqft.',
        '34 slabs ready in Kishangarh.',
        'Only 3 slabs left, hurry!',
        'Rated 4.9 stars by customers.',
        'Best price in India.',
        'Straight from our factory.',
        '500+ deliveries.',
        '12 orders delivered so far.',
        'Since 1995.',
        'Message us on WhatsApp.',
      ].join('\n'),
      facts,
      scope,
    );
    const kept = r.kept.map((k) => k.sentence);
    expect(kept).toEqual([
      'Alaska Gold from ₹110/sqft.',
      '34 slabs ready in Kishangarh.',
      'Straight from our factory.',
      '12 orders delivered so far.',
      'Message us on WhatsApp.',
    ]);
    const why = Object.fromEntries(r.removed.map((x) => [x.sentence, x.why]));
    expect(why['Only 3 slabs left, hurry!']).toMatch(/scarcity/);
    expect(why['Rated 4.9 stars by customers.']).toMatch(/Ratings/);
    expect(why['Best price in India.']).toMatch(/Superlatives/);
    expect(why['500+ deliveries.']).toMatch(/Only 12/);
    expect(why['Since 1995.']).toMatch(/Not stated/);
  });
  it('a wrong price or more stock than on record is removed', () => {
    expect(
      checkClaims('Alaska Gold at ₹90/sqft.', facts, scope).removed[0].why,
    ).toMatch(/No product shown has the price 90/);
    expect(
      checkClaims('Alaska Gold from ₹100/sqft.', facts, scope).removed[0].why,
    ).toMatch(/higher than 100/);
    expect(checkClaims('60 slabs ready.', facts, scope).removed).toHaveLength(
      1,
    );
    expect(
      checkClaims('Statuario in stock.', facts, {
        productIds: [products[1].id],
      }).removed,
    ).toHaveLength(1);
  });
  it('without a factory in the profile, factory claims go', () => {
    expect(
      checkClaims('Direct from the factory.', {
        ...facts,
        profileText: 'Marble shop',
      }).removed,
    ).toHaveLength(1);
  });
});

describe('proposals', () => {
  const row = (adId: string, over: any = {}) => ({
    adId,
    adName: adId,
    adsetId: 'as1',
    adsetName: 'as',
    campaignName: null,
    thumbnailUrl: null,
    headline: null,
    hook: null,
    tags: {},
    metaLeads: 0,
    outcome: outcomeView({
      spend: 1000,
      impressions: 1000,
      clicks: 10,
      leads: 50,
      qualified: 1,
      visited: 0,
      won: 0,
      saleValue: 0,
      junk: 30,
      ...(over.counts ?? {}),
    }),
    vsRest: {
      qualified: compareRates(1, 50, 40, 300),
      sale: compareRates(0, 50, 2, 300),
      junk: compareRates(30, 50, 30, 300, undefined, false),
    },
    fatigue: {
      state: 'fresh',
      reasons: [],
      frequency: null,
      ctrEarly: null,
      ctrLate: null,
      leadsPer1kEarly: null,
      leadsPer1kLate: null,
      weeks: 4,
    },
    junkWhy: { 'flag:spam': 30 },
    byCustomerType: {},
    byLeadSource: {},
    personLinkedLeads: 0,
    ...over,
  });
  const input = (rows: any[]) => ({
    facts,
    selling: {
      items: [
        {
          productId: products[0].id,
          name: 'Alaska Gold',
          family: 'Alaska Granite',
          sales: 6,
          value: 600000,
        },
      ],
      families: [
        {
          productId: null,
          name: 'Alaska Granite',
          family: 'Alaska Granite',
          sales: 6,
          value: 600000,
        },
        {
          productId: null,
          name: 'Italian Marble',
          family: 'Italian Marble',
          sales: 3,
          value: 900000,
        },
      ],
    },
    groups: attributeGroups(rows as any, { minLeads: 20, minEvents: 3 }),
    rows: rows as any,
    variety: [],
    sellerLines: [],
    maxNewBriefs: 3,
    minLeads: 20,
    currency: 'INR',
  });

  it('new briefs only for families with sales and a product in stock with a photo, every claim checked', () => {
    const out = newCreativeProposals(input([row('a')]));
    expect(out).toHaveLength(1); // Italian Marble has no product in stock
    const p = out[0];
    expect(p.kind).toBe('new_creative');
    expect(p.evidence).toMatchObject({ familySales: 6, deliveries: 12 });
    expect(p.reason).not.toMatch(CAUSAL_WORDS);
    const brief: any = p.brief;
    expect(brief.productId).toBe(products[0].id);
    for (const line of String(brief.primaryText).split('\n'))
      expect(
        checkClaims(line, facts, { productIds: [products[0].id] }).removed,
      ).toHaveLength(0);
  });

  it('template copy keeps nothing the facts do not back', () => {
    const c = templateCopy(
      facts.sellable[0],
      'Alaska Granite',
      'stock',
      facts,
      'INR',
    );
    expect(
      checkClaims(c.primaryText, facts, { productIds: [products[0].id] })
        .removed,
    ).toEqual([]);
  });

  it('junk-heavy creative → pause; tired creative → refresh with a different format', () => {
    const tired = row('t', {
      junkWhy: {},
      vsRest: {
        qualified: compareRates(10, 50, 40, 300),
        sale: compareRates(0, 50, 2, 300),
        junk: compareRates(0, 50, 30, 300, undefined, false),
      },
      tags: {
        format: {
          value: 'image',
          standing: 'source',
          detail: 'referral',
          confidence: 1,
          at: '',
        },
        family: {
          value: 'Alaska Granite',
          standing: 'ai',
          detail: 'x',
          confidence: 1,
          at: '',
        },
      },
      fatigue: {
        state: 'tired',
        reasons: ['Click rate fell.'],
        frequency: 4,
        ctrEarly: 0.02,
        ctrLate: 0.01,
        leadsPer1kEarly: 2,
        leadsPer1kLate: 1,
        weeks: 4,
      },
    });
    const out = pauseAndRefreshProposals(input([row('j'), tired]));
    expect(out.find((p) => p.adId === 'j')?.kind).toBe('pause');
    const r = out.find((p) => p.adId === 't')!;
    expect(r.kind).toBe('refresh');
    expect((r.brief as any).format).toBe('video');
  });

  it('a brief becomes a Leadhood draft spec only (no publish fields)', () => {
    const d = draftSpecFromBrief({
      productId: products[0].id,
      productName: 'Alaska Gold',
      family: 'Alaska Granite',
      format: 'image',
      hookType: 'stock',
      destination: 'whatsapp',
      headline: 'h',
      primaryText: 't',
      mediaUrl: 'https://x/a.jpg',
      todo: [],
      sellerNotes: [],
    });
    expect(d.spec).toEqual({
      objective: 'whatsapp',
      creative: {
        sourceType: 'product',
        sourceId: products[0].id,
        mediaType: 'image',
        mediaUrl: 'https://x/a.jpg',
        primaryText: 't',
        headline: 'h',
      },
    });
  });

  it('the report has correlation wording only', () => {
    const rows = creativeOutcomes(
      [],
      [
        {
          adId: 'a',
          adName: 'A',
          spend: 100,
          impressions: 1000,
          clicks: 10,
          metaLeads: 3,
        },
      ],
      [],
      [],
      { minLeads: 20, minEvents: 3 },
      { frequency: 3, minWeekImpressions: 500, ctrDrop: 0.25, leadDrop: 0.3 },
      NOW,
    );
    const rep = buildReport(
      {
        creatives: rows,
        attributes: attributeGroups(rows, { minLeads: 20, minEvents: 3 }),
        variety: [],
        totals: { ads: 1, leads: 0, qualified: 0, won: 0 } as any,
        period: {} as any,
        currency: 'INR',
      },
      0,
    );
    expect(JSON.stringify(rep)).not.toMatch(CAUSAL_WORDS);
  });
});

describe('attribute groups', () => {
  it('one ad alone never decides an attribute verdict', () => {
    const tag = (v: string) => ({
      value: v,
      standing: 'ai' as const,
      detail: 'x',
      confidence: 1,
      at: '',
    });
    const mk = (
      adId: string,
      format: string,
      leads: number,
      qualified: number,
    ) => ({
      adId,
      tags: { format: tag(format) },
      outcome: outcomeView({
        spend: 100,
        impressions: 0,
        clicks: 0,
        leads,
        qualified,
        visited: 0,
        won: 0,
        saleValue: 0,
        junk: 0,
      }),
    });
    const rows: any[] = [
      mk('big', 'video', 700, 210),
      mk('a', 'image', 300, 30),
      mk('b', 'image', 300, 30),
    ];
    const g = attributeGroups(rows, { minLeads: 20, minEvents: 3 }, ['format']);
    expect(g.find((x) => x.value === 'video')!.qualified.verdict).toBe(
      'not_enough_data',
    );
    expect(g.find((x) => x.value === 'image')!.qualified.verdict).toBe(
      'clearly_worse',
    );
  });
});

describe('settings', () => {
  it('off by default, clamped, partial patch keeps the rest', () => {
    const d = readCreativeSettings({});
    expect(d).toEqual(DEFAULT_CREATIVE_SETTINGS);
    expect(
      d.weeklyReport || d.aiTextTagging || d.visionTagging || d.aiProposalCopy,
    ).toBe(false);
    const p = patchCreativeSettings(
      { ...d, minLeads: 40 },
      { weeklyReport: true, lookbackDays: 9999 },
    );
    expect(p).toMatchObject({
      weeklyReport: true,
      minLeads: 40,
      lookbackDays: 365,
    });
  });
});
