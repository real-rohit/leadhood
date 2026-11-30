import { TRUTH_CARD_PRESETS } from '../truth-card/truth-card-presets.js';
import type { AttrDef } from '../truth-card/truth-card.types.js';
import { executeSearchProducts } from '../../ai/services/orchestration-v2/tool-handlers/search-products.handler.js';
import {
  DEFAULT_PRODUCT_SHARING,
  resolveProductSharingSettings,
} from '../product-sharing-settings.util.js';
import { discoveryV2Port } from './discovery-v2.port.js';
import {
  mergeDiscoveryV2Settings,
  resolveDiscoveryV2Settings,
} from './discovery-v2-settings.util.js';
import { DiscoveryV2Service, guidanceFor } from './discovery-v2.service.js';
import type {
  Candidate,
  DiscoveryV2Result,
  LotRow,
  LotVerdict,
  Requirement,
} from './discovery-v2.types.js';
import {
  chooseRelaxations,
  decideAnswer,
  guardVerdict,
  honestOrder,
  nameHasTerm,
  pickLots,
  relaxationQuestion,
  rulesVerdict,
} from './lot-match.util.js';
import {
  buildRequirement,
  readPrice,
  type RequirementCatalog,
} from './requirement.util.js';
import { ClaudeReranker, GeminiDecisionReranker } from './rerankers.js';
import { evalAnswer, evalInput } from './eval/discovery-v2.eval-engine.js';

const defs: AttrDef[] = TRUTH_CARD_PRESETS.natural_stone.defs.map((d) => ({
  ...d,
  categoryId: null,
}));
const CAT: RequirementCatalog = {
  defs,
  categories: [
    { id: 'cat-it', name: 'Italian Marble' },
    { id: 'cat-gr', name: 'Normal Granite' },
  ],
  varieties: [
    {
      key: 'statuario',
      name: 'Statuario',
      productIds: ['p-stat-1', 'p-stat-2'],
    },
    { key: 'blackgalaxy', name: 'Black Galaxy', productIds: ['p-bg'] },
    { key: 'turkeydayna', name: 'Turkey dayna', productIds: ['p-td'] },
  ],
};

const kinds = (r: Requirement) =>
  r.constraints.map((c) => `${c.level}:${c.kind}:${'key' in c ? c.key : ''}`);
const find = (r: Requirement, kind: string, key?: string) =>
  r.constraints.find(
    (c) => c.kind === kind && (!key || ('key' in c && c.key === key)),
  );

const lot = (over: Partial<Candidate> & { productId: string }): Candidate => ({
  name: over.productId,
  varietyKey: over.productId,
  categoryId: 'cat-it',
  categoryName: 'Italian Marble',
  hasCard: true,
  facets: {},
  measures: {},
  priceAmount: 200,
  priceOnRequest: false,
  inStock: true,
  stockQty: 10,
  indexLine: null,
  unknownKeys: [],
  signals: { name: 0, meaning: null, image: null, nice: null, promoted: false },
  score: 0,
  ...over,
});

describe('requirement (D3)', () => {
  it('turns light / grey / marble / 18 mm / budget into must-haves the customer said', () => {
    const r = buildRequirement(CAT, {
      args: { query: 'light grey marble 18 mm under 250' },
    });
    expect(find(r, 'facet', 'lightness')).toMatchObject({
      level: 'must',
      standing: 'said',
      values: ['light'],
    });
    expect(find(r, 'facet', 'base_colour')).toMatchObject({
      level: 'must',
      values: ['grey'],
    });
    expect(find(r, 'facet', 'stone_type')).toMatchObject({
      level: 'must',
      values: ['marble'],
    });
    expect(find(r, 'measure', 'thickness_mm')).toMatchObject({
      level: 'must',
      min: 17.5,
      max: 18.5,
    });
    expect(find(r, 'price')).toMatchObject({ level: 'must', max: 250 });
    expect(r.constraints.some((c) => c.kind === 'term')).toBe(false);
  });

  it('reads synonyms and finish words through the attribute lists ("polish", "gray")', () => {
    const r = buildRequirement(CAT, { args: { query: 'gray polish granite' } });
    expect(find(r, 'facet', 'base_colour')).toMatchObject({ values: ['grey'] });
    expect(find(r, 'facet', 'finish')).toMatchObject({
      values: ['polished'],
      level: 'must',
    });
  });

  it('keeps guesses (buyer mind, lead memory) as inferred nice-to-haves', () => {
    const r = buildRequirement(CAT, {
      args: { query: '' },
      guesses: [{ text: 'likes white marble', standing: 'inferred' }],
    });
    expect(find(r, 'facet', 'base_colour')).toMatchObject({
      level: 'nice',
      standing: 'inferred',
    });
    expect(r.constraints.every((c) => c.level === 'nice')).toBe(true);
  });

  it('a newer colour replaces an older one; a guess never replaces what was said', () => {
    const r = buildRequirement(CAT, {
      args: { query: '' },
      earlier: ['white marble chahiye'],
      latest: ['actually black'],
      guesses: [{ text: 'beige', standing: 'inferred' }],
    });
    expect(find(r, 'facet', 'base_colour')).toMatchObject({
      values: ['black'],
      standing: 'said',
      level: 'must',
    });
  });

  it('reads "not black" as a must-not', () => {
    const r = buildRequirement(CAT, { args: { query: 'granite not black' } });
    expect(
      r.constraints.find((c) => c.kind === 'facet' && c.negate),
    ).toMatchObject({ values: ['black'], level: 'must' });
  });

  it('a product named now: its own facts decide colour and type, the thickness said stays a must', () => {
    const r = buildRequirement(CAT, {
      args: { query: 'Statuario white marble 18mm' },
    });
    expect(find(r, 'name')).toMatchObject({
      level: 'must',
      productIds: ['p-stat-1', 'p-stat-2'],
    });
    expect(find(r, 'facet', 'base_colour')!.level).toBe('nice');
    expect(find(r, 'facet', 'stone_type')!.level).toBe('nice');
    expect(find(r, 'measure', 'thickness_mm')!.level).toBe('must');
  });

  it('a product named earlier in the chat is only a hint now', () => {
    const r = buildRequirement(CAT, {
      args: { query: 'kuch sasta dikhao' },
      earlier: ['Statuario ka rate?'],
    });
    expect(find(r, 'name')).toMatchObject({
      level: 'nice',
      source: 'earlier_message',
    });
  });

  it('a name the catalog does not know becomes a "what the customer named" must, with its colour word', () => {
    expect(
      find(buildRequirement(CAT, { args: { query: 'Labradorite' } }), 'term'),
    ).toMatchObject({ term: 'labradorite', level: 'must' });
    expect(
      find(buildRequirement(CAT, { args: { query: 'Blue Dot' } }), 'term'),
    ).toMatchObject({ term: 'blue dot' });
    // A long chatty query is not a name.
    expect(
      find(
        buildRequirement(CAT, {
          args: {
            query:
              'sir please mujhe kuch acha design bhejo for my new hall flooring',
          },
        }),
        'term',
      ),
    ).toBeUndefined();
  });

  it('price words: under, tak, se kam, ranges, cheapest; quantities are not budgets', () => {
    expect(readPrice('150 tak')).toMatchObject({ max: 150 });
    expect(readPrice('200 se kam rate')).toMatchObject({ max: 200 });
    expect(readPrice('100-200 rs range')).toMatchObject({ min: 100, max: 200 });
    expect(readPrice('sabse sasta')).toMatchObject({ cheapest: true });
    expect(readPrice('500 sqft chahiye')).toBeNull();
  });

  it('search arguments win: explicit maxPrice is the budget', () => {
    const r = buildRequirement(CAT, {
      args: { query: 'white marble', price: { maxPrice: 300 } },
      latest: ['under 150'],
    });
    expect(find(r, 'price')).toMatchObject({ max: 300, source: 'search_args' });
  });

  it('a category named in the arguments is a must; every summary line says must / nice and said / inferred', () => {
    const r = buildRequirement(CAT, {
      args: { query: '', category: 'Italian marble' },
    });
    expect(find(r, 'category')).toMatchObject({
      level: 'must',
      categoryIds: ['cat-it'],
    });
    expect(r.summary[0]).toMatch(
      /^Must: category Italian Marble \(customer said/,
    );
  });

  it('typo-tolerant names for terms', () => {
    expect(nameHasTerm('Turkey dayna (Italian Marble - Block 4)', 'dyna')).toBe(
      true,
    );
    expect(nameHasTerm('Cream karaman', 'karman')).toBe(true);
    expect(nameHasTerm('Statuario', 'labradorite')).toBe(false);
  });
});

describe('verdicts, honest ranking, answer types (D3)', () => {
  const req = buildRequirement(CAT, { args: { query: 'white marble 18mm' } });

  it('rules: all must-haves met = fits; one missing = fits except it, stated; two = does not fit', () => {
    const ok = lot({
      productId: 'a',
      facets: { base_colour: 'white', stone_type: 'marble' },
      measures: { thickness_mm: 18 },
    });
    const thick = lot({
      productId: 'b',
      facets: { base_colour: 'white', stone_type: 'marble' },
      measures: { thickness_mm: 20 },
    });
    const bad = lot({
      productId: 'c',
      facets: { base_colour: 'black', stone_type: 'granite' },
      measures: { thickness_mm: 18 },
    });
    expect(rulesVerdict(ok, req).verdict).toBe('fits');
    expect(rulesVerdict(thick, req)).toMatchObject({
      verdict: 'fits_except',
      difference: 'thickness is 20 mm, asked 18 mm',
    });
    expect(rulesVerdict(bad, req).verdict).toBe('no_fit');
  });

  it('a model can never call a lot "fits" when its card shows a must-have not met', () => {
    const thick = lot({
      productId: 'b',
      facets: { base_colour: 'white', stone_type: 'marble' },
      measures: { thickness_mm: 20 },
    });
    const v = guardVerdict(thick, req, {
      productId: 'b',
      verdict: 'fits',
      confidence: 0.99,
    });
    expect(v.verdict).toBe('fits_except');
    expect(v.difference).toContain('20 mm');
  });

  it('an unrecorded must-have: a confident model fit stands, a weak one is "fits except not recorded"', () => {
    const noThick = lot({
      productId: 'n',
      facets: { base_colour: 'white', stone_type: 'marble' },
      unknownKeys: ['thickness_mm'],
    });
    expect(
      guardVerdict(noThick, req, {
        productId: 'n',
        verdict: 'fits',
        confidence: 0.9,
      }).verdict,
    ).toBe('fits');
    expect(
      guardVerdict(noThick, req, {
        productId: 'n',
        verdict: 'fits',
        confidence: 0.6,
      }),
    ).toMatchObject({
      verdict: 'fits_except',
      difference: 'thickness not recorded',
    });
  });

  it('pinned / promoted lots never outrank a better must-have match', () => {
    const better = lot({ productId: 'better', score: 1 });
    const promoted = lot({
      productId: 'promo',
      score: 9,
      signals: {
        name: 0,
        meaning: null,
        image: null,
        nice: null,
        promoted: true,
      },
    });
    const verdicts = new Map<string, LotVerdict>([
      ['better', { productId: 'better', verdict: 'fits', confidence: 0.9 }],
      [
        'promo',
        {
          productId: 'promo',
          verdict: 'fits_except',
          confidence: 0.95,
          difference: 'x',
        },
      ],
    ]);
    expect(
      honestOrder([promoted, better], verdicts).map((c) => c.productId),
    ).toEqual(['better', 'promo']);
    // Equal verdict and confidence: promotion may break the tie.
    verdicts.set('promo', {
      productId: 'promo',
      verdict: 'fits',
      confidence: 0.9,
    });
    const equal = lot({ productId: 'equal', score: 20 });
    verdicts.set('equal', {
      productId: 'equal',
      verdict: 'fits',
      confidence: 0.9,
    });
    expect(honestOrder([equal, promoted], verdicts)[0].productId).toBe('promo');
  });

  it('low confidence across the board = nothing fits', () => {
    const a = lot({ productId: 'a' });
    const verdicts = new Map<string, LotVerdict>([
      ['a', { productId: 'a', verdict: 'fits', confidence: 0.4 }],
    ]);
    expect(decideAnswer([a], verdicts, 0.6).answerType).toBe('nothing_fits');
    verdicts.set('a', { productId: 'a', verdict: 'fits', confidence: 0.7 });
    expect(decideAnswer([a], verdicts, 0.6)).toMatchObject({
      answerType: 'exact_match',
    });
  });

  it('one lot per variety first unless a product was named', () => {
    const c = [
      lot({ productId: 'a1', varietyKey: 'a' }),
      lot({ productId: 'a2', varietyKey: 'a' }),
      lot({ productId: 'b1', varietyKey: 'b' }),
    ];
    expect(pickLots(c, 2, false).map((x) => x.productId)).toEqual(['a1', 'b1']);
    expect(pickLots(c, 2, true).map((x) => x.productId)).toEqual(['a1', 'a2']);
  });

  it('relaxations: a small budget raise first, then the attribute that opens most lots, as one question', () => {
    const r = buildRequirement(CAT, {
      args: { query: 'beige marble under 150' },
    });
    const price = find(r, 'price')!;
    const colour = find(r, 'facet', 'base_colour')!;
    const type = find(r, 'facet', 'stone_type')!;
    const rel = chooseRelaxations(r, [
      { constraintId: price.id, lots: 3, minPriceAbove: 185 },
      { constraintId: colour.id, lots: 12 },
      { constraintId: type.id, lots: 2 },
    ]);
    expect(rel.map((x) => x.constraintId)).toEqual([price.id, colour.id]);
    expect(rel[0]).toMatchObject({ newMax: 190 });
    expect(relaxationQuestion(r, rel)).toBe(
      'Nothing in beige, marble, under 150 right now. Shall I show beige, marble up to 190, or other base colours, marble, under 150?',
    );
  });
});

describe('rerankers (D3)', () => {
  const req = buildRequirement(CAT, { args: { query: 'white marble 18mm' } });
  const a = lot({
    productId: 'a',
    facets: { base_colour: 'white', stone_type: 'marble' },
    measures: { thickness_mm: 18 },
  });
  const b = lot({
    productId: 'b',
    facets: { base_colour: 'black', stone_type: 'granite' },
    measures: { thickness_mm: 18 },
  });

  it('gemini decision: one call, a choice per lot, verdicts guarded; no key = rules', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        answers: {
          L1: { type: 'choice', choice: 'fits', probabilities: { fits: 0.92 } },
          L2: { type: 'choice', choice: 'fits', probabilities: { fits: 0.9 } },
        },
        usage: { inputTokens: 1000 },
      }),
    })) as any;
    const logUsage = jest.fn(async () => undefined);
    const r = new GeminiDecisionReranker({
      apiKey: async () => 'k',
      logUsage,
      fetchImpl,
    });
    const out = await r.rerank({
      organizationId: 'o',
      requirement: req,
      candidates: [a, b],
      lotLines: ['A', 'B'],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.model).toBe('gemini-decision-1');
    expect(Object.keys(body.questions)).toEqual([
      'L1',
      'L1_miss',
      'L2',
      'L2_miss',
    ]);
    expect(out.verdicts[0]).toMatchObject({
      verdict: 'fits',
      confidence: 0.92,
    });
    // The model said "fits" for the black granite; the facts say two must-haves are missed.
    expect(out.verdicts[1].verdict).toBe('no_fit');
    expect(out.costUsd).toBeCloseTo(0.0001, 6);
    expect(logUsage).toHaveBeenCalled();
    const none = await new GeminiDecisionReranker({
      apiKey: async () => null,
      logUsage,
    }).rerank({
      organizationId: 'o',
      requirement: req,
      candidates: [a],
      lotLines: ['A'],
    });
    expect(none.fellBack).toBe('no Gemini key');
  });

  it('claude: strict tool, verdicts per lot id, failure falls back to rules', async () => {
    const call = jest.fn(async () => ({
      data: {
        content: [
          {
            type: 'tool_use',
            input: {
              verdicts: [
                {
                  lot: 'L1',
                  verdict: 'fits_except',
                  unmet: 'c3',
                  difference: 'slightly warmer white',
                  confidence: 0.7,
                },
              ],
            },
          },
        ],
      },
      usage: { promptTokens: 1000, completionTokens: 100 },
    }));
    const r = new ClaudeReranker({ call, model: 'claude-sonnet-5-5' });
    const out = await r.rerank({
      organizationId: 'o',
      requirement: req,
      candidates: [a],
      lotLines: ['A'],
    });
    expect((call.mock.calls[0] as any)[1].tool_choice).toEqual({
      type: 'auto',
    });
    expect((call.mock.calls[0] as any)[1].tools[0]).toMatchObject({
      name: 'record_verdicts',
      strict: true,
    });
    expect(out.verdicts[0]).toMatchObject({
      verdict: 'fits_except',
      difference: 'slightly warmer white',
    });
    const failing = new ClaudeReranker({
      call: async () => {
        throw new Error('boom');
      },
      model: 'claude-sonnet-5-5',
    });
    expect(
      (
        await failing.rerank({
          organizationId: 'o',
          requirement: req,
          candidates: [a],
          lotLines: ['A'],
        })
      ).fellBack,
    ).toBe('boom');
  });
});

describe('engine flow with fakes (D3)', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const card = (
    id: string,
    name: string,
    facets: Record<string, any>,
    thickness: number,
    price: number | null,
    categoryId = 'cat-it',
  ): LotRow => ({
    productId: id,
    name,
    varietyKey: name.toLowerCase().replace(/[^a-z0-9]/g, ''),
    categoryId,
    categoryName: categoryId === 'cat-it' ? 'Italian Marble' : 'Normal Granite',
    hasCard: true,
    facets,
    measures: { thickness_mm: thickness },
    priceAmount: price,
    priceOnRequest: price === null,
    inStock: true,
    stockQty: 5,
    indexLine: null,
    unknownKeys: [],
  });
  const LOTS = [
    card(
      'p-stat-1',
      'Statuario',
      { base_colour: 'white', stone_type: 'marble', lightness: 'light' },
      18,
      325,
    ),
    card(
      'p-bg',
      'Black Galaxy',
      { base_colour: 'black', stone_type: 'granite', lightness: 'dark' },
      20,
      120,
      'cat-gr',
    ),
  ];
  function build(
    opts: { notStocked?: boolean; loadLots?: (musts: any[]) => LotRow[] } = {},
  ) {
    const repo = {
      orgSettings: jest.fn(async () => ({
        discoveryV2: { enabled: true, reranker: 'rules' },
      })),
      attributeDefs: jest.fn(async () =>
        defs.map((d) => ({ ...d, isActive: true })),
      ),
      catalogNames: jest.fn(async () => ({
        categories: CAT.categories,
        varieties: CAT.varieties,
      })),
      chatLines: jest.fn(async () => ({ lines: [], leadId: null })),
      loadLots: jest.fn(async (_o: string, musts: any[]) =>
        opts.loadLots ? opts.loadLots(musts) : LOTS,
      ),
      countWithout: jest.fn(async () => ({ lots: 4, minPriceAbove: 185 })),
      saveSettings: jest.fn(),
    } as any;
    const knowledge = {
      lookup: jest.fn(async (_o: string, phrase: string) =>
        opts.notStocked
          ? {
              phrase,
              kind: 'not_stocked',
              aliases: [],
              preview: 'We do not have Kota.',
              includesDrafts: false,
              notStocked: [
                {
                  entryId: 'e',
                  name: 'Kota',
                  matchedText: 'kota',
                  level: 'exact',
                  matchedBy: 'name',
                  alias: null,
                  standing: 'approved',
                  parts: {
                    statement: 'We do not have Kota.',
                    whatItIs: 'A blue-grey limestone.',
                    effectiveMode: 'do_not_have',
                    substitute: null,
                    sourcing: null,
                    rules: [
                      'Say "We do not have Kota" before saying anything else about it.',
                    ],
                  },
                },
              ],
            }
          : {
              phrase,
              kind: 'none',
              notStocked: [],
              aliases: [],
              preview: null,
              includesDrafts: false,
            },
      ),
    } as any;
    const products = {
      findManyByIds: jest.fn(async (_o: string, ids: string[]) =>
        ids.map((id) => ({
          id,
          name: LOTS.find((l) => l.productId === id)?.name || id,
          images: [`https://m/${id}-1.jpg`, `https://m/${id}-2.jpg`],
          videos: [],
          currency: 'INR',
          unit: 'sqft',
          basePrice: '0',
        })),
      ),
      getProductSharingSettings: jest.fn(async () => ({
        maxPhotosPerProduct: 2,
        sendVideos: false,
        maxVideosPerProduct: 0,
      })),
    };
    const moduleRef = {
      get: jest.fn((cls: any) =>
        cls?.name === 'ProductsService'
          ? products
          : (() => {
              throw new Error('no');
            })(),
      ),
    } as any;
    return {
      svc: new DiscoveryV2Service(repo, knowledge, moduleRef),
      repo,
      knowledge,
      products,
    };
  }

  it('stock check first: a known not-stocked name is "not stocked" with the honest parts, never a closest list', async () => {
    const { svc, repo } = build({ notStocked: true });
    const r = await svc.search({
      organizationId: ORG,
      query: 'Kota stone rate',
    });
    expect(r.answerType).toBe('not_stocked');
    expect(r.lots).toEqual([]);
    expect(r.notStocked[0].parts.statement).toBe('We do not have Kota.');
    expect(repo.loadLots).not.toHaveBeenCalled();
    expect(r.guidance).toMatch(/^NOT STOCKED: We do not have Kota\./);
  });

  it('a must-have is never relaxed silently: nothing passes = nothing fits + which blocks + two relaxations as a question', async () => {
    const { svc, repo } = build({ loadLots: () => [] });
    const r = await svc.search({
      organizationId: ORG,
      query: 'beige marble',
      price: { maxPrice: 150 },
    });
    expect(r.answerType).toBe('nothing_fits');
    expect(r.lots).toEqual([]);
    expect(r.blockedBy.length).toBeGreaterThan(0);
    expect(r.relaxations.length).toBe(2);
    expect(r.question).toMatch(/^Nothing in .* Shall I show /);
    // The filter ran once with every must-have, then only counts.
    expect(repo.loadLots).toHaveBeenCalledTimes(1);
    expect(
      repo.loadLots.mock.calls[0][1].map((c: any) => c.kind).sort(),
    ).toEqual(['facet', 'facet', 'price']);
  });

  it('result contract: answer type, lots with facts, price, stock and only their own photos', async () => {
    const { svc } = build();
    const r = await svc.search({
      organizationId: ORG,
      query: 'white marble 18mm',
    });
    expect(r.answerType).toBe('exact_match');
    expect(r.lots.map((l) => l.productId)).toEqual(['p-stat-1']);
    const l = r.lots[0];
    expect(l.attributes).toMatchObject({
      'Base colour': 'white',
      'Stone type': 'marble',
      Thickness: '18 mm',
    });
    expect(l.price).toMatchObject({
      amount: 325,
      onRequest: false,
      currency: 'INR',
    });
    expect(l.stock).toMatchObject({ inStock: true, quantity: 5 });
    expect(l.photos).toEqual([
      {
        url: 'https://m/p-stat-1-1.jpg',
        productId: 'p-stat-1',
        productName: 'Statuario',
      },
      {
        url: 'https://m/p-stat-1-2.jpg',
        productId: 'p-stat-1',
        productName: 'Statuario',
      },
    ]);
    expect(r.trace.verdicts.find((v) => v.productId === 'p-bg')!.verdict).toBe(
      'no_fit',
    );
  });

  it("the D6 adapter maps answer types and passes the brain's own query", () => {
    expect(evalAnswer({ answerType: 'exact_match', lots: [] })).toBe('match');
    expect(evalAnswer({ answerType: 'fits_with_difference', lots: [] })).toBe(
      'partial',
    );
    expect(evalAnswer({ answerType: 'not_stocked', lots: [] })).toBe('none');
    expect(evalAnswer({ answerType: 'nothing_fits', lots: [] })).toBe('none');
    const input = evalInput(
      ORG,
      {
        id: 'x',
        context: [{ who: 'business', text: 'Hi' }],
        request: { text: 'white chahiye', photo: null, voiceTranscript: null },
        searchArgs: { query: '' },
      } as any,
      'rules',
    );
    expect(input.query).toBe('');
    expect(input.conversation!.at(-1)).toEqual({
      who: 'customer',
      text: 'white chahiye',
    });
  });
});

describe('search_products handler (D3 switch)', () => {
  const ctx = {
    organizationId: 'org-1',
    conversationId: 'conv-1',
    preferredProductIds: [],
    inboundCustomerImages: [],
    currentSearchProductImages: [] as unknown[],
    photoPrematchCalledThisTurn: false,
  };
  const productsService = () => ({
    aiLookup: jest.fn().mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      matchMode: 'empty',
      resolvedQuery: '',
    }),
    getProductSharingSettings: jest
      .fn()
      .mockResolvedValue(
        resolveProductSharingSettings(DEFAULT_PRODUCT_SHARING),
      ),
    recentlySentMediaUrls: jest.fn().mockResolvedValue(new Set()),
    countActiveLotsByVariety: jest.fn().mockResolvedValue(new Map()),
    getVarietyProfiles: jest.fn().mockResolvedValue(new Map()),
    getCategoryDefinitions: jest.fn().mockResolvedValue([]),
    recordMissingDemand: jest.fn().mockResolvedValue(false),
    getSendableKindPhotos: jest
      .fn()
      .mockResolvedValue({ settings: null, byProduct: new Map() }),
  });
  const v2Result = (
    answerType: DiscoveryV2Result['answerType'],
    lots: DiscoveryV2Result['lots'],
  ): DiscoveryV2Result => ({
    engine: 'v2',
    answerType,
    askedFor: 'white marble',
    requirement: ['Must: Base colour white (customer said)'],
    lots,
    notStocked: [],
    blockedBy: [],
    relaxations: [],
    question:
      answerType === 'nothing_fits' ? 'Nothing in white right now.' : null,
    guidance: guidanceFor(
      answerType,
      { constraints: [], summary: [], searchText: '', askedFor: '' },
      lots,
      [],
      null,
    ),
    trace: {} as any,
  });
  afterEach(() => discoveryV2Port.register(null));

  it('setting off (or engine not loaded): the old engine answers, unchanged', async () => {
    const engine = {
      isEnabled: jest.fn(),
      routing: jest.fn(async () => ({ useV2: false, fallBack: true })),
      search: jest.fn(),
    };
    discoveryV2Port.register(engine);
    const ps = productsService();
    const r = await executeSearchProducts(
      { productsService: ps, logger: { error: jest.fn() } },
      ctx,
      JSON.stringify({ query: 'white' }),
      {},
    );
    expect(ps.aiLookup).toHaveBeenCalledTimes(1);
    expect(engine.search).not.toHaveBeenCalled();
    expect((r as any).toolResultContent.engine).toBeUndefined();
    discoveryV2Port.register(null);
    const ps2 = productsService();
    await executeSearchProducts(
      { productsService: ps2, logger: { error: jest.fn() } },
      ctx,
      JSON.stringify({ query: 'white' }),
      {},
    );
    expect(ps2.aiLookup).toHaveBeenCalledTimes(1);
  });

  it('setting on: the v2 contract, photos only of the lots in the result, each captioned with its lot', async () => {
    const lots: DiscoveryV2Result['lots'] = [
      {
        productId: 'p1',
        name: 'Statuario',
        categoryName: 'Italian Marble',
        attributes: { 'Base colour': 'white' },
        price: { amount: 325, currency: 'INR', unit: 'sqft', onRequest: false },
        stock: { inStock: true, quantity: 4, lotsOfVariety: 3 },
        verdict: 'fits',
        difference: null,
        confidence: 0.9,
        photos: [
          {
            url: 'https://m/p1.jpg',
            productId: 'p1',
            productName: 'Statuario',
          },
        ],
        videos: [],
        description: null,
        promoted: false,
      },
    ];
    const engine = {
      isEnabled: jest.fn(),
      routing: jest.fn(async () => ({ useV2: true, fallBack: true })),
      search: jest.fn(async () => v2Result('exact_match', lots)),
    };
    discoveryV2Port.register(engine);
    const ps = productsService();
    const r: any = await executeSearchProducts(
      { productsService: ps, logger: { error: jest.fn() } },
      ctx,
      JSON.stringify({ query: 'white marble', maxPrice: 400 }),
      {},
    );
    expect(ps.aiLookup).not.toHaveBeenCalled();
    expect((engine.search.mock.calls[0] as any)[0]).toMatchObject({
      query: 'white marble',
      price: { maxPrice: 400 },
    });
    expect(r.toolResultContent).toMatchObject({
      engine: 'v2',
      answerType: 'exact_match',
      matchMode: 'exact',
    });
    expect(r.toolResultContent.products[0]).toMatchObject({
      id: 'p1',
      verdict: 'fits',
      attributes: { 'Base colour': 'white' },
      basePrice: '325',
      lotsInStock: 3,
    });
    expect(r.searchProductImages).toEqual([
      { url: 'https://m/p1.jpg', caption: 'Statuario' },
    ]);
  });

  it('nothing fits: no products, no photos (earlier photos are cleared), the question goes to the reply', async () => {
    const engine = {
      isEnabled: jest.fn(),
      routing: jest.fn(async () => ({ useV2: true, fallBack: true })),
      search: jest.fn(async () => v2Result('nothing_fits', [])),
    };
    discoveryV2Port.register(engine);
    const r: any = await executeSearchProducts(
      {
        productsService: productsService(),
        logger: { error: jest.fn() },
      },
      { ...ctx, currentSearchProductImages: [{ url: 'old' }] },
      JSON.stringify({ query: 'white' }),
      {},
    );
    expect(r.toolResultContent).toMatchObject({
      matchMode: 'empty',
      success: false,
      question: 'Nothing in white right now.',
    });
    expect(r.searchProductImages).toEqual([]);
  });

  it('a photo with no search words stays on the old photo search (until D4)', async () => {
    const engine = {
      isEnabled: jest.fn(),
      routing: jest.fn(async () => ({ useV2: true, fallBack: true })),
      search: jest.fn(),
    };
    discoveryV2Port.register(engine);
    const ps = productsService();
    await executeSearchProducts(
      { productsService: ps, logger: { error: jest.fn() } },
      { ...ctx, inboundCustomerImages: [{ url: 'https://x/p.jpg' }] },
      JSON.stringify({ query: '' }),
      {},
    );
    expect(ps.aiLookup).toHaveBeenCalledTimes(1);
    expect(engine.search).not.toHaveBeenCalled();
  });

  it('v2 fails: falls back to the old engine when allowed, else an error', async () => {
    const boom = jest.fn(async () => {
      throw new Error('x');
    });
    discoveryV2Port.register({
      isEnabled: jest.fn(),
      routing: jest.fn(async () => ({ useV2: true, fallBack: true })),
      search: boom,
    });
    const ps = productsService();
    await executeSearchProducts(
      { productsService: ps, logger: { error: jest.fn() } },
      ctx,
      JSON.stringify({ query: 'w' }),
      {},
    );
    expect(ps.aiLookup).toHaveBeenCalledTimes(1);
    discoveryV2Port.register({
      isEnabled: jest.fn(),
      routing: jest.fn(async () => ({ useV2: true, fallBack: false })),
      search: boom,
    });
    const r = await executeSearchProducts(
      {
        productsService: productsService(),
        logger: { error: jest.fn() },
      },
      ctx,
      JSON.stringify({ query: 'w' }),
      {},
    );
    expect(r.success).toBe(false);
  });
});

describe('settings (D3)', () => {
  it('off by default; clamps; merge keeps unsent fields', () => {
    const d = resolveDiscoveryV2Settings(undefined);
    expect(d).toMatchObject({
      enabled: false,
      reranker: 'rules',
      priceOnRequestWithBudget: false,
      catalogIndexEnabled: false,
    });
    expect(
      resolveDiscoveryV2Settings({
        minConfidence: 2,
        maxLots: 99,
        reranker: 'nope',
      }),
    ).toMatchObject({ minConfidence: 0.95, maxLots: 6, reranker: 'rules' });
    expect(
      mergeDiscoveryV2Settings(
        { enabled: true, maxLots: 3 },
        { reranker: 'claude', maxLots: undefined },
      ),
    ).toMatchObject({ enabled: true, maxLots: 3, reranker: 'claude' });
  });
});
