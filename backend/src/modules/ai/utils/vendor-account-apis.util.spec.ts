import { createHmac } from 'node:crypto';
import {
  DEFAULT_RECONCILE_POLICY,
  accountAlertDue,
  balanceDrop,
  baselineUnitsPerUsd,
  elevenLabsCreditsUsed,
  elevenLabsRates,
  expectedElevenLabsCredits,
  falLiveRates,
  falPriceToRates,
  impliedRates,
  klingJwt,
  parseElevenLabsModels,
  parseElevenLabsSubscription,
  parseFalPricing,
  parseFalUsage,
  parseKlingCosts,
  parseLumaCredits,
  parseRunwayOrganization,
  parseRunwayUsage,
  reconcileAlertLine,
  reconcileVendorSpend,
  sumLoggedSpend,
  vendorAccountAlertText,
} from './vendor-account-apis.util';

describe('fal.ai parsers', () => {
  // Documented sample of GET /v1/models/pricing.
  const pricing = {
    prices: [
      {
        endpoint_id: 'fal-ai/flux/dev',
        unit_price: 0.025,
        unit: 'image',
        currency: 'USD',
      },
      {
        endpoint_id: 'fal-ai/kling-video/v2.1/standard/image-to-video',
        unit_price: 0.056,
        unit: 'seconds',
        currency: 'USD',
      },
      { endpoint_id: 'bad', unit_price: 'x', unit: 'image' },
      { unit_price: 1 },
    ],
    next_cursor: 'abc',
    has_more: true,
  };

  it('reads prices and the next page', () => {
    const r = parseFalPricing(pricing);
    expect(r.prices).toHaveLength(2);
    expect(r.prices[1]).toEqual({
      endpointId: 'fal-ai/kling-video/v2.1/standard/image-to-video',
      unitPrice: 0.056,
      unit: 'seconds',
      currency: 'USD',
    });
    expect(r.nextCursor).toBe('abc');
    expect(
      parseFalPricing({ ...pricing, has_more: false }).nextCursor,
    ).toBeNull();
  });

  it('never throws on junk', () => {
    expect(parseFalPricing(null).prices).toEqual([]);
    expect(parseFalPricing('oops').prices).toEqual([]);
    expect(parseFalUsage(undefined).usd).toBe(0);
  });

  it('maps units to our price fields, skips unknown units and other currencies', () => {
    expect(
      falPriceToRates({ unitPrice: 0.056, unit: 'seconds', currency: 'USD' }),
    ).toEqual({ usdPerSecond: 0.056 });
    expect(
      falPriceToRates({ unitPrice: 0.4, unit: 'per second', currency: 'USD' }),
    ).toEqual({ usdPerSecond: 0.4 });
    expect(
      falPriceToRates({ unitPrice: 0.28, unit: 'video', currency: 'USD' }),
    ).toEqual({ usdPerCall: 0.28 });
    expect(
      falPriceToRates({
        unitPrice: 0.0011,
        unit: 'gpu_seconds',
        currency: 'USD',
      }),
    ).toBeNull();
    expect(
      falPriceToRates({ unitPrice: 1, unit: 'seconds', currency: 'EUR' }),
    ).toBeNull();
  });

  it('keeps the dearer price when a model has several endpoints', () => {
    expect(
      falLiveRates([
        {
          endpointId: 'a/text-to-video',
          unitPrice: 0.05,
          unit: 'seconds',
          currency: 'USD',
        },
        {
          endpointId: 'a/image-to-video',
          unitPrice: 0.07,
          unit: 'seconds',
          currency: 'USD',
        },
        {
          endpointId: 'a/odd',
          unitPrice: 9,
          unit: 'megapixels',
          currency: 'USD',
        },
      ]),
    ).toEqual({ usdPerSecond: 0.07 });
    expect(
      falLiveRates([
        { endpointId: 'x', unitPrice: 1, unit: 'tokens', currency: 'USD' },
      ]),
    ).toBeNull();
  });

  it('sums usage cost (cost_total, else cost, else quantity x unit_price)', () => {
    // Documented sample of GET /v1/models/usage (time_series buckets).
    const usage = {
      time_series: [
        {
          bucket: '2025-01-15T00:00:00-05:00',
          results: [
            {
              endpoint_id: 'fal-ai/flux/dev',
              unit: 'image',
              quantity: 4,
              unit_price: 0.1,
              cost: 0.4,
              currency: 'USD',
              auth_method: 'Key',
            },
            {
              endpoint_id: 'fal-ai/kling',
              unit: 'seconds',
              quantity: 10,
              unit_price: 0.056,
              cost_subtotal: 0.56,
              cost_discount: 0.06,
              cost_total: 0.5,
              currency: 'USD',
            },
          ],
        },
        {
          bucket: '2025-01-16',
          results: [
            { endpoint_id: 'fal-ai/kling', quantity: 5, unit_price: 0.056 },
            { endpoint_id: 'eur', cost: 9, currency: 'EUR' },
          ],
        },
      ],
      has_more: false,
    };
    const r = parseFalUsage(usage);
    expect(r.usd).toBeCloseTo(0.4 + 0.5 + 0.28, 6);
    expect(r.byEndpoint['fal-ai/kling']).toBeCloseTo(0.78, 6);
    expect(r.lines).toBe(3);
    expect(r.nextCursor).toBeNull();
    // expand=summary shape
    expect(
      parseFalUsage({ summary: [{ endpoint_id: 'a', cost: 2 }] }).usd,
    ).toBe(2);
  });
});

describe('Runway parsers (official SDK shapes)', () => {
  it('reads the credit balance', () => {
    expect(
      parseRunwayOrganization({
        creditBalance: 12345,
        tier: { maxMonthlyCreditSpend: 1000, models: {} },
        usage: { models: {} },
      }),
    ).toEqual({ creditBalance: 12345 });
    expect(parseRunwayOrganization({})).toBeNull();
  });

  it('sums net credits per model, refunds included', () => {
    const r = parseRunwayUsage({
      models: ['gen4_turbo', 'veo3.1'],
      results: [
        {
          date: '2026-03-16',
          usedCredits: [
            { model: 'gen4_turbo', amount: 250 },
            { model: 'veo3.1', amount: 400 },
          ],
        },
        {
          date: '2026-03-17',
          usedCredits: [{ model: 'gen4_turbo', amount: -50 }],
        },
      ],
    });
    expect(r).toEqual({
      credits: 600,
      byModel: { gen4_turbo: 200, 'veo3.1': 400 },
      days: 2,
    });
    expect(parseRunwayUsage({ nope: true })).toBeNull();
  });
});

describe('ElevenLabs parsers (official SDK shapes)', () => {
  it('reads the subscription', () => {
    const s = parseElevenLabsSubscription({
      tier: 'pro',
      character_count: 120_000,
      character_limit: 500_000,
      next_character_count_reset_unix: 1_790_000_000,
      currency: 'usd',
      current_overage: { amount: '0.00', currency: 'usd' },
      next_invoice: {
        amount_due_cents: 9900,
        discounts: [],
        next_payment_attempt_unix: 1,
      },
    });
    expect(s).toEqual({
      tier: 'pro',
      characterCount: 120_000,
      characterLimit: 500_000,
      nextResetUnix: 1_790_000_000,
      currency: 'usd',
      overageAmount: 0,
      nextInvoiceCents: 9900,
    });
    expect(parseElevenLabsSubscription({ tier: 'pro' })).toBeNull();
  });

  it('reads model multipliers (with the discount multiplier)', () => {
    const m = parseElevenLabsModels([
      {
        model_id: 'eleven_multilingual_v2',
        model_rates: { character_cost_multiplier: 1 },
      },
      {
        model_id: 'eleven_flash_v2_5',
        model_rates: { character_cost_multiplier: 0.5 },
      },
      {
        model_id: 'eleven_v3',
        model_rates: {
          character_cost_multiplier: 1,
          cost_discount_multiplier: 0.8,
        },
      },
      { model_id: 'no_rates' },
    ]);
    expect(m).toEqual([
      { modelId: 'eleven_multilingual_v2', multiplier: 1 },
      { modelId: 'eleven_flash_v2_5', multiplier: 0.5 },
      { modelId: 'eleven_v3', multiplier: 0.8 },
    ]);
    expect(elevenLabsRates(0.5)).toEqual({ usdPer1kChars: 0.04 });
  });

  it('counts credits used between reads, not across a reset', () => {
    const cur = parseElevenLabsSubscription({
      character_count: 150_000,
      next_character_count_reset_unix: 5,
    })!;
    expect(
      elevenLabsCreditsUsed({ characterCount: 120_000, nextResetUnix: 5 }, cur),
    ).toBe(30_000);
    expect(
      elevenLabsCreditsUsed({ characterCount: 120_000, nextResetUnix: 4 }, cur),
    ).toBeNull();
    expect(
      elevenLabsCreditsUsed({ characterCount: 160_000, nextResetUnix: 5 }, cur),
    ).toBeNull();
    expect(elevenLabsCreditsUsed(null, cur)).toBeNull();
  });

  it('expects credits = logged characters x multiplier', () => {
    const logged = {
      byModel: {
        eleven_multilingual_v2: { usd: 1, characters: 10_000 },
        eleven_flash_v2_5: { usd: 0.5, characters: 10_000 },
        odd: { usd: 0, characters: 100 },
      },
    };
    expect(
      expectedElevenLabsCredits(
        logged,
        new Map([
          ['eleven_multilingual_v2', 1],
          ['eleven_flash_v2_5', 0.5],
        ]),
      ),
    ).toBe(15_100);
  });
});

describe('Luma / Kling parsers', () => {
  it('reads the Luma balance', () => {
    expect(parseLumaCredits({ credit_balance: 5000 })).toEqual({
      balance: 5000,
    });
    expect(parseLumaCredits({})).toBeNull();
  });

  it('sums Kling resource packs still in use', () => {
    const r = parseKlingCosts({
      code: 0,
      message: 'SUCCEED',
      data: {
        code: 0,
        resource_pack_subscribe_infos: [
          {
            resource_pack_name: 'Video pack',
            total_quantity: 200.0,
            remaining_quantity: 118.0,
            status: 'online',
          },
          {
            resource_pack_name: 'Old',
            total_quantity: 100,
            remaining_quantity: 50,
            status: 'expired',
          },
          {
            resource_pack_name: 'Used',
            total_quantity: 100,
            remaining_quantity: 0,
            status: 'runOut',
          },
        ],
      },
    });
    expect(r).toEqual({ remaining: 118, packs: 2 });
    expect(parseKlingCosts({ code: 1001, message: 'auth failed' })).toBeNull();
  });

  it('signs a Kling JWT with the secret key', () => {
    const now = new Date('2026-11-12T10:00:00Z');
    const t = klingJwt('AK123:SK456', now)!;
    const [h, p, sig] = t.split('.');
    const t0 = now.getTime() / 1000;
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
      alg: 'HS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({
      iss: 'AK123',
      exp: t0 + 1800,
      nbf: t0 - 5,
    });
    expect(sig).toBe(
      createHmac('sha256', 'SK456').update(`${h}.${p}`).digest('base64url'),
    );
    expect(klingJwt('no-secret', now)).toBeNull();
  });

  it('a balance drop is spend; a rise is a top-up', () => {
    expect(balanceDrop(1000, 400)).toBe(600);
    expect(balanceDrop(400, 1000)).toBeNull();
    expect(balanceDrop(null, 1000)).toBeNull();
  });
});

describe('reconcileVendorSpend', () => {
  it('flags a vendor that charged more than 5% above our logs', () => {
    expect(reconcileVendorSpend({ vendorUsd: 11, loggedUsd: 10 })).toEqual({
      status: 'higher',
      driftPct: 10,
      factor: 1.1,
      unitsPerUsd: null,
    });
    expect(
      reconcileVendorSpend({ vendorUsd: 10.4, loggedUsd: 10 }).status,
    ).toBe('ok');
    expect(reconcileVendorSpend({ vendorUsd: 9, loggedUsd: 10 }).status).toBe(
      'lower',
    );
  });

  it('ignores windows too small to judge, and flags spend we never logged', () => {
    expect(
      reconcileVendorSpend({ vendorUsd: 0.5, loggedUsd: 0.2 }).status,
    ).toBe('no_usage');
    expect(reconcileVendorSpend({ vendorUsd: 3, loggedUsd: 0 }).status).toBe(
      'untracked',
    );
    expect(reconcileVendorSpend({ vendorUsd: -1, loggedUsd: 5 }).status).toBe(
      'error',
    );
  });

  it('compares credits with the credits our logs predict (ElevenLabs)', () => {
    const r = reconcileVendorSpend({
      vendorUnits: 23_000,
      expectedUnits: 20_000,
      loggedUsd: 2,
    });
    expect(r.status).toBe('higher');
    expect(r.driftPct).toBe(15);
    expect(r.unitsPerUsd).toBe(11_500);
    expect(
      reconcileVendorSpend({
        vendorUnits: 500,
        expectedUnits: 400,
        loggedUsd: 0.04,
      }).status,
    ).toBe('no_usage');
    expect(
      reconcileVendorSpend({
        vendorUnits: 5000,
        expectedUnits: 0,
        loggedUsd: 0,
      }).status,
    ).toBe('untracked');
  });

  it('balance-only vendors: the first reading is a baseline, later ones compare units per USD', () => {
    const policy = { ...DEFAULT_RECONCILE_POLICY, minUnits: 1 };
    expect(
      reconcileVendorSpend({ vendorUnits: 100, loggedUsd: 10 }, policy),
    ).toMatchObject({ status: 'baseline', unitsPerUsd: 10 });
    // 120 units for $10 of logged work, 10 units per $ before: the vendor now charges 20% more.
    expect(
      reconcileVendorSpend(
        { vendorUnits: 120, loggedUsd: 10, baselineUnitsPerUsd: 10 },
        policy,
      ),
    ).toMatchObject({ status: 'higher', driftPct: 20, factor: 1.2 });
    expect(
      reconcileVendorSpend(
        { vendorUnits: 102, loggedUsd: 10, baselineUnitsPerUsd: 10 },
        policy,
      ).status,
    ).toBe('ok');
    expect(
      reconcileVendorSpend({ vendorUnits: 30, loggedUsd: 0 }, policy).status,
    ).toBe('untracked');
    expect(
      reconcileVendorSpend({ vendorUnits: null, loggedUsd: 0 }).status,
    ).toBe('baseline');
    expect(
      reconcileVendorSpend({ vendorUnits: null, loggedUsd: 4, noWindow: true })
        .status,
    ).toBe('topup');
  });

  it('baseline is the median of earlier windows', () => {
    expect(baselineUnitsPerUsd([10, null, 30, 20])).toBe(20);
    expect(baselineUnitsPerUsd([10, 20])).toBe(15);
    expect(baselineUnitsPerUsd([null, 0])).toBeNull();
  });

  it('implied rates scale our logged price by the factor', () => {
    expect(impliedRates(1.2, 5, { seconds: 100 })).toEqual({
      factor: 1.2,
      usdPerSecond: 0.06,
    });
    expect(impliedRates(1.5, 2, { characters: 20_000 })).toEqual({
      factor: 1.5,
      usdPer1kChars: 0.15,
    });
    expect(impliedRates(null, 2, { seconds: 1 })).toBeNull();
  });
});

describe('logged spend and alerts', () => {
  it('sums per-model rows and strips the vendor prefix', () => {
    const r = sumLoggedSpend('elevenlabs', [
      {
        model: 'elevenlabs:eleven_v3',
        usd: '1.25',
        calls: 3,
        seconds: '0',
        characters: '12500',
      },
      {
        model: 'eleven_v3',
        usd: '0.75',
        calls: '1',
        seconds: null,
        characters: 7500,
      },
      {
        model: 'elevenlabs:eleven_flash_v2_5',
        usd: 'oops',
        calls: 1,
        seconds: 0,
        characters: 100,
      },
    ]);
    expect(r.usd).toBe(2);
    expect(r.calls).toBe(5);
    expect(r.characters).toBe(20_100);
    expect(r.byModel.eleven_v3).toEqual({ usd: 2, characters: 20_000 });
  });

  it('alerts once, then weekly while the problem lasts', () => {
    const now = new Date('2026-11-12T00:00:00Z');
    const day = 24 * 3600_000;
    expect(accountAlertDue(null, null, now, 7 * day)).toBe(true);
    expect(
      accountAlertDue(new Date(now.getTime() - day), 'higher', now, 7 * day),
    ).toBe(false);
    expect(
      accountAlertDue(new Date(now.getTime() - day), 'ok', now, 7 * day),
    ).toBe(true);
    expect(
      accountAlertDue(
        new Date(now.getTime() - 8 * day),
        'untracked',
        now,
        7 * day,
      ),
    ).toBe(true);
  });

  it('writes the alert in plain English', () => {
    const line = reconcileAlertLine('Runway', {
      status: 'higher',
      driftPct: 20,
      vendorUsd: 6,
      loggedUsd: 5,
      implied: { factor: 1.2, usdPerSecond: 0.06 },
    });
    expect(line).toBe(
      'Runway: real cost higher than we charge, billed $6, our logs $5 (+20%), implied usdPerSecond 0.06',
    );
    expect(
      reconcileAlertLine('Kling', {
        status: 'untracked',
        driftPct: null,
        vendorUnits: 30,
        unit: 'units',
        loggedUsd: 0,
      }),
    ).toContain('spend we do not charge for');
    const t = vendorAccountAlertText([{ id: '1', label: 'Runway', line }]);
    expect(t?.title).toBe('Real vendor cost higher than we charge: Runway');
    expect(t?.content).toContain('System Console');
    expect(vendorAccountAlertText([])).toBeNull();
  });
});
