import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_SALES_GUARDS,
  resolveSalesGuardSettings,
  runSalesGuards,
} from '../ai/utils/sales-guards.util.js';
import { previewFromPolicy } from './negotiation-preview.util.js';
import {
  floorPriceFor,
  policyPromptSummary,
  resolveEffectivePolicy,
  type ActivePolicyRow,
} from './policy-resolve.util.js';
import {
  normalizePolicyValue,
  POLICY_DEFAULTS,
  readPolicyValue,
  scopeRank,
  normalizeScope,
} from './policy-values.util.js';
import { checkReplyAgainstPolicy } from './reply-check.util.js';

const row = (
  o: Partial<ActivePolicyRow> & Pick<ActivePolicyRow, 'kind' | 'value'>,
): ActivePolicyRow => ({
  policyId: `p-${Math.random()}`,
  versionId: `v-${Math.random()}`,
  version: 1,
  productId: null,
  productFamily: null,
  customerType: null,
  ...o,
});

describe('policy values', () => {
  it('validates the discount limit', () => {
    expect(normalizePolicyValue('discount_limit', { maxPercent: '8' })).toEqual(
      { maxPercent: 8 },
    );
    expect(() =>
      normalizePolicyValue('discount_limit', { maxPercent: 95 }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizePolicyValue('discount_limit', { maxPercent: -1 }),
    ).toThrow(BadRequestException);
    expect(() => normalizePolicyValue('discount_limit', {})).toThrow(
      BadRequestException,
    );
  });
  it('validates steps: 1-8, 0-100, never going down', () => {
    expect(
      normalizePolicyValue('concession_schedule', { steps: [0, 50, 100] }),
    ).toEqual({ steps: [0, 50, 100], fullLimitNeedsTrade: true });
    expect(() =>
      normalizePolicyValue('concession_schedule', { steps: [0, 60, 30] }),
    ).toThrow('never go down');
    expect(() =>
      normalizePolicyValue('concession_schedule', { steps: [] }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizePolicyValue('concession_schedule', { steps: [0, 120] }),
    ).toThrow(BadRequestException);
  });
  it('validates the floor and hand-over', () => {
    expect(
      normalizePolicyValue('price_floor', {
        minPrice: '1,250',
        unit: ' sq ft ',
      }),
    ).toEqual({ minPrice: 1250, maxPercentBelowList: null, unit: 'sq ft' });
    expect(() => normalizePolicyValue('price_floor', { minPrice: -3 })).toThrow(
      BadRequestException,
    );
    expect(normalizePolicyValue('handover_conditions', {})).toEqual({
      pushesPastLimit: 2,
      belowFloorAsk: true,
    });
    expect(() =>
      normalizePolicyValue('handover_conditions', { pushesPastLimit: 1.5 }),
    ).toThrow(BadRequestException);
  });
  it('dedupes phrase lists and trims', () => {
    expect(
      normalizePolicyValue('promises_not_allowed', {
        items: [
          ' Lifetime warranty ',
          'lifetime warranty',
          '',
          'Free delivery',
        ],
      }),
    ).toEqual({
      items: ['Lifetime warranty', 'Free delivery'],
    });
  });
  it('reads bad stored data as the default, never throws', () => {
    expect(readPolicyValue('discount_limit', { maxPercent: 'abc' })).toEqual(
      POLICY_DEFAULTS.discount_limit,
    );
  });
  it('ranks scopes: product > family > customer type > business; a mismatch never applies', () => {
    const ctx = normalizeScope({
      productId: 'a',
      productFamily: 'Italian Marble',
      customerType: 'builder',
    });
    expect(ctx.productFamily).toBe('italian-marble');
    expect(scopeRank(normalizeScope({}), ctx)).toBe(0);
    expect(scopeRank(normalizeScope({ customerType: 'builder' }), ctx)).toBe(2);
    expect(
      scopeRank(normalizeScope({ productFamily: 'italian marble' }), ctx),
    ).toBe(4);
    expect(
      scopeRank(
        normalizeScope({
          productFamily: 'italian marble',
          customerType: 'builder',
        }),
        ctx,
      ),
    ).toBe(6);
    expect(scopeRank(normalizeScope({ productId: 'a' }), ctx)).toBe(8);
    expect(scopeRank(normalizeScope({ productId: 'b' }), ctx)).toBe(-1);
    expect(scopeRank(normalizeScope({ customerType: 'home-owner' }), ctx)).toBe(
      -1,
    );
  });
});

describe('effective policy', () => {
  it('falls back to negotiation_rules and pricing_rules (current values are not lost)', () => {
    const p = resolveEffectivePolicy(
      [],
      {
        maxDiscountPercent: 7,
        floors: [
          { productId: null, minPrice: 120 },
          { productId: 'alaska', minPrice: 125 },
        ],
      },
      { productId: 'alaska' },
    );
    expect(p.values.discount_limit.maxPercent).toBe(7);
    expect(p.sources.discount_limit.from).toBe('legacy');
    expect(p.values.price_floor.minPrice).toBe(125);
    const other = resolveEffectivePolicy(
      [],
      {
        maxDiscountPercent: 7,
        floors: [
          { productId: null, minPrice: 120 },
          { productId: 'alaska', minPrice: 125 },
        ],
      },
      { productId: 'x' },
    );
    expect(other.values.price_floor.minPrice).toBe(120);
  });
  it('defaults to 0% when nothing is set anywhere', () => {
    const p = resolveEffectivePolicy(
      [],
      { maxDiscountPercent: null, floors: [] },
      null,
    );
    expect(p.values.discount_limit.maxPercent).toBe(0);
    expect(p.sources.discount_limit.from).toBe('default');
  });
  it('a saved policy beats the legacy value; the narrowest scope wins', () => {
    const rows = [
      row({ kind: 'discount_limit', value: { maxPercent: 5 } }),
      row({
        kind: 'discount_limit',
        value: { maxPercent: 8 },
        productFamily: 'italian-marble',
      }),
      row({
        kind: 'discount_limit',
        value: { maxPercent: 3 },
        customerType: 'builder',
      }),
    ];
    const legacy = { maxDiscountPercent: 10, floors: [] };
    expect(
      resolveEffectivePolicy(rows, legacy, null).values.discount_limit
        .maxPercent,
    ).toBe(5);
    expect(
      resolveEffectivePolicy(rows, legacy, { productFamily: 'Italian Marble' })
        .values.discount_limit.maxPercent,
    ).toBe(8);
    expect(
      resolveEffectivePolicy(rows, legacy, { customerType: 'builder' }).values
        .discount_limit.maxPercent,
    ).toBe(3);
    expect(
      resolveEffectivePolicy(rows, legacy, {
        productFamily: 'italian-marble',
        customerType: 'builder',
      }).values.discount_limit.maxPercent,
    ).toBe(8);
  });
  it('lists add up across scopes', () => {
    const rows = [
      row({
        kind: 'promises_not_allowed',
        value: { items: ['Lifetime warranty'] },
      }),
      row({
        kind: 'promises_not_allowed',
        value: { items: ['Free fitting', 'lifetime warranty'] },
        productFamily: 'granite',
      }),
    ];
    const p = resolveEffectivePolicy(rows, null, { productFamily: 'granite' });
    expect(
      p.values.promises_not_allowed.items.map((s) => s.toLowerCase()),
    ).toEqual(['free fitting', 'lifetime warranty']);
  });
  it('does not mutate the defaults', () => {
    const p = resolveEffectivePolicy([], null, null);
    p.values.concession_schedule.steps.push(1);
    expect(POLICY_DEFAULTS.concession_schedule.steps).toEqual([0, 35, 65, 100]);
  });
  it('floorPriceFor takes the higher of the fixed minimum and the percent below list', () => {
    const v = structuredClone(POLICY_DEFAULTS);
    expect(floorPriceFor(v, 200)).toBeNull();
    v.price_floor = { minPrice: 170, maxPercentBelowList: 10, unit: null };
    expect(floorPriceFor(v, 200)).toBe(180);
    expect(floorPriceFor(v, 180)).toBe(170);
  });
  it('the prompt summary states the limit without inventing numbers', () => {
    const p = resolveEffectivePolicy(
      [row({ kind: 'discount_limit', value: { maxPercent: 6 } })],
      null,
      null,
    );
    expect(policyPromptSummary(p)).toContain('up to 6% off list');
    expect(
      policyPromptSummary(resolveEffectivePolicy([], null, null)),
    ).toContain('none allowed');
  });
  it('preview uses unsaved overrides on top of saved values', () => {
    const p = previewFromPolicy(POLICY_DEFAULTS, {
      listPrice: 185,
      discountLimitPercent: 8,
      asksPercent: [10, 10],
    });
    expect(p.lowestAllowed).toBe(171); // 185 × 0.92 = 170.2 → 171
    expect(p.steps[0].action).toBe('hold');
    expect(p.steps[1].action).toBe('hand_over'); // 10% is past an 8% limit twice
  });
});

describe('reply check', () => {
  const alaska = {
    name: 'Alaska Granite',
    listPrice: 200,
    lowestAllowed: 180,
    limitPercent: 10,
  };

  it('blocks a product price below the lowest allowed, even when the customer named it', () => {
    const hits = checkReplyAgainstPolicy({
      reply: 'Ji, Alaska Granite ₹150/sq ft mein de denge.',
      products: [alaska],
      limitPercent: 10,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      check: 'price_below_allowed',
      quoted: 150,
      lowestAllowed: 180,
    });
  });
  it('passes a price at or above the lowest allowed', () => {
    expect(
      checkReplyAgainstPolicy({
        reply: 'Alaska Granite ₹185/sq ft final.',
        products: [alaska],
        limitPercent: 10,
      }),
    ).toEqual([]);
  });
  it('with one product in play, catches a price written without the name, but not small freight figures', () => {
    const hits = checkReplyAgainstPolicy({
      reply: 'Theek hai, ₹160 per sq ft kar dete hain. Freight ₹10/sq ft alag.',
      products: [alaska],
      limitPercent: 10,
    });
    expect(hits.map((h) => h.quoted)).toEqual([160]);
  });
  it('a "% off" in the reply is checked against the product limits, the smallest when several', () => {
    const p = (name: string, limitPercent: number) => ({
      name,
      listPrice: 1000,
      lowestAllowed: 1000 * (1 - limitPercent / 100),
      limitPercent,
      floorPrice: null,
    });
    // One product with a category limit of 8 %: 8 % off is fine even when the business limit is 5 %.
    expect(
      checkReplyAgainstPolicy({ reply: '8% off milega', products: [p('Velvet Sofa', 8)], limitPercent: 5 }),
    ).toEqual([]);
    // Two products (3 % and 8 %): the % could be about either, so 8 % is over the limit.
    expect(
      checkReplyAgainstPolicy({
        reply: '8% off milega',
        products: [p('Velvet Sofa', 8), p('Teak Bed', 3)],
        limitPercent: 5,
      })[0],
    ).toMatchObject({ check: 'discount_over_limit', limitPercent: 3 });
  });
  it('blocks a discount percent above the limit, not one inside it, not GST', () => {
    expect(
      checkReplyAgainstPolicy({
        reply: 'Aapko 15% discount mil jayega',
        products: [],
        limitPercent: 10,
      })[0],
    ).toMatchObject({ check: 'discount_over_limit', percent: 15 });
    expect(
      checkReplyAgainstPolicy({
        reply: '5% off on this lot',
        products: [],
        limitPercent: 10,
      }),
    ).toEqual([]);
    expect(
      checkReplyAgainstPolicy({
        reply: 'Rate ke upar 18% GST lagega',
        products: [],
        limitPercent: 0,
      }),
    ).toEqual([]);
    expect(
      checkReplyAgainstPolicy({
        reply: 'discount upto 12% possible',
        products: [],
        limitPercent: 10,
      }),
    ).toHaveLength(1);
  });
  it('flags promises not allowed and data not to share, as whole phrases', () => {
    const hits = checkReplyAgainstPolicy({
      reply: 'Lifetime warranty milegi. Owner ka number 98290 00000 hai.',
      products: [],
      limitPercent: 0,
      promisesNotAllowed: ['lifetime warranty', 'free'],
      dataNotShared: ['owner ka number'],
    });
    expect(hits.map((h) => h.check)).toEqual([
      'promise_not_allowed',
      'data_not_shared',
    ]);
    expect(
      checkReplyAgainstPolicy({
        reply: 'Freedom!',
        products: [],
        limitPercent: 0,
        promisesNotAllowed: ['free'],
      }),
    ).toEqual([]);
  });
  it('an empty reply has no hits', () => {
    expect(
      checkReplyAgainstPolicy({
        reply: '  ',
        products: [alaska],
        limitPercent: 10,
      }),
    ).toEqual([]);
  });
});

describe('old reply path unchanged (flag off)', () => {
  // The old path calls runSalesGuards only; P3 did not change it. Same input as before P3 → same output.
  const toolContents = [
    JSON.stringify({ products: [{ name: 'Alaska Granite', basePrice: 200 }] }),
  ];
  it('price-floor guard still defaults to shadow and still exempts a figure the customer typed', () => {
    expect(DEFAULT_SALES_GUARDS.priceFloor).toBe('shadow');
    expect(resolveSalesGuardSettings({}).priceFloor).toBe('shadow');
    const base = {
      reply: 'Alaska Granite ₹150/sq ft mein ho jayega',
      customerMessage: '150 mein doge?',
      customerText: '150 mein doge?',
      toolContents,
      agentName: 'Palak',
      companyName: 'Stone eXpert',
      settings: resolveSalesGuardSettings({}),
    };
    expect(runSalesGuards(base)).toEqual([]);
    const hits = runSalesGuards({
      ...base,
      customerText: 'rate?',
      customerMessage: 'rate?',
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({
      guard: 'priceFloor',
      mode: 'shadow',
      detail: { floor: 200, quoted: 150 },
    });
  });
  it('the v3 gate blocks the same reply the old guard lets through', () => {
    const hits = checkReplyAgainstPolicy({
      reply: 'Alaska Granite ₹150/sq ft mein ho jayega',
      products: [
        {
          name: 'Alaska Granite',
          listPrice: 200,
          lowestAllowed: 200,
          limitPercent: 0,
        },
      ],
      limitPercent: 0,
    });
    expect(hits).toHaveLength(1);
  });
});
