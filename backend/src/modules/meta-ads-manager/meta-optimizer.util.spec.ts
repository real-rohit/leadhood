import {
  DEFAULT_OPTIMIZER_SETTINGS,
  buildRecommendations,
  isApplicableKind,
  readOptimizerSettings,
  toOptimizerRow,
  type OptimizerInput,
  type OptimizerRow,
} from './meta-optimizer.util.js';

const row = (objectId: string, over: Partial<OptimizerRow> = {}): OptimizerRow => {
  const r = { objectId, objectName: `Name ${objectId}`, spend: 0, leads: 0, qualified: 0, orders: 0, revenue: 0, roas: null, ...over };
  return {
    ...r,
    costPerLead: r.leads > 0 ? r.spend / r.leads : null,
    costPerQualified: r.qualified > 0 ? r.spend / r.qualified : null,
    costPerOrder: r.orders > 0 ? r.spend / r.orders : null,
    ...over,
  } as OptimizerRow;
};

function input(over: Partial<OptimizerInput> = {}): OptimizerInput {
  return {
    settings: { ...DEFAULT_OPTIMIZER_SETTINGS },
    currency: 'INR',
    // Account: 10,000 spent, 50 leads (200 each), 10 qualified (1,000 each).
    account: { spend: 10000, leads: 50, qualified: 10 },
    ads: [],
    adsets: [],
    liveAds: [
      { id: 'ad1', name: 'Ad 1', adsetId: 'as1', campaignId: 'c1', active: true },
      { id: 'ad2', name: 'Ad 2', adsetId: 'as1', campaignId: 'c1', active: true },
      { id: 'ad3', name: 'Ad 3', adsetId: 'as2', campaignId: 'c2', active: false },
    ],
    liveAdsets: [
      { id: 'as1', name: 'Set 1', campaignId: 'c1', active: true, dailyBudget: 1000 },
      { id: 'as2', name: 'Set 2', campaignId: 'c2', active: true, dailyBudget: null },
    ],
    liveCampaigns: [
      { id: 'c1', name: 'Campaign 1', active: true, dailyBudget: null },
      { id: 'c2', name: 'Campaign 2', active: true, dailyBudget: 2000 },
    ],
    fatigue: [],
    ...over,
  };
}

describe('readOptimizerSettings', () => {
  it('the daily run is on and auto-apply is off by default', () => {
    const s = readOptimizerSettings(undefined);
    expect(s).toEqual(DEFAULT_OPTIMIZER_SETTINGS);
    expect(s.autoApply).toBe(false);
    expect(s.enabled).toBe(true);
  });

  it('cleans bad values', () => {
    const s = readOptimizerSettings({ autoApply: 'yes', windowDays: 5, budgetRaisePct: 500, maxCostPerLead: -3, minSpend: '750', fatigueFrequency: 99 });
    expect(s).toMatchObject({ autoApply: false, windowDays: 7, budgetRaisePct: 20, maxCostPerLead: null, minSpend: 750, fatigueFrequency: 3 });
  });
});

describe('toOptimizerRow', () => {
  it('counts an order from the PI, else from a won lead', () => {
    const base = { objectId: 'a', objectName: 'A', spend: 3000, leads: 10, cpl: 300 };
    const withPi = toOptimizerRow({ ...base, funnel: { qualified: 4, costPerQualified: 750, won: 1 }, revenue: { orders: 2, revenue: 9000, roas: 3 } });
    expect(withPi).toMatchObject({ orders: 2, costPerOrder: 1500, roas: 3, qualified: 4 });
    const wonOnly = toOptimizerRow({ ...base, funnel: { qualified: 4, costPerQualified: 750, won: 3 }, revenue: { orders: 0, revenue: 0, roas: null } });
    expect(wonOnly).toMatchObject({ orders: 3, costPerOrder: 1000 });
  });
});

describe('buildRecommendations: pause the losers', () => {
  it('an ad that spends and brings no leads', () => {
    const recs = buildRecommendations(input({ ads: [row('ad1', { spend: 900 })] }));
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ level: 'ad', objectId: 'ad1', kind: 'pause', reason: 'no_leads', proposed: { status: 'PAUSED' } });
    expect(recs[0].detail).toContain('INR 900');
  });

  it('over the owner limit per qualified lead and per order', () => {
    const settings = { ...DEFAULT_OPTIMIZER_SETTINGS, maxCostPerQualified: 1200, maxCostPerOrder: 4000 };
    const recs = buildRecommendations(
      input({
        settings,
        ads: [row('ad1', { spend: 3000, leads: 10, qualified: 2 }), row('ad2', { spend: 9000, leads: 30, qualified: 9, orders: 2, revenue: 9000, roas: 1 })],
      }),
    );
    expect(recs.map((r) => [r.objectId, r.reason])).toEqual([
      ['ad2', 'cost_per_order'],
      ['ad1', 'cost_per_qualified'],
    ]);
  });

  it('with no limits set: more than twice the account average', () => {
    const recs = buildRecommendations(input({ ads: [row('ad1', { spend: 2500, leads: 5 }), row('ad2', { spend: 1500, leads: 5 })] }));
    // ad1: 500 per lead against an account average of 200 → loser; ad2: 300 is not twice the average.
    expect(recs.map((r) => [r.objectId, r.reason])).toEqual([['ad1', 'cost_per_lead']]);
  });

  it('leaves alone: paused ads, ads under the minimum spend, ads that earn their money back', () => {
    const recs = buildRecommendations(
      input({
        ads: [
          row('ad3', { spend: 5000 }),
          row('ad1', { spend: 300 }),
          row('ad2', { spend: 4000, leads: 2, qualified: 0, orders: 1, revenue: 20000, roas: 5 }),
        ],
      }),
    );
    expect(recs.filter((r) => r.kind === 'pause')).toEqual([]);
  });
});

describe('buildRecommendations: raise the budget of winners', () => {
  it('an ad set that earns: +20% on the ad set budget', () => {
    const recs = buildRecommendations(input({ adsets: [row('as1', { spend: 5000, leads: 20, qualified: 6, orders: 2, revenue: 20000, roas: 4 })] }));
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ level: 'adset', objectId: 'as1', kind: 'raise_budget', reason: 'roas', proposed: { dailyBudget: 1200, currentDailyBudget: 1000 } });
  });

  it('budget on the campaign: the raise goes there, once, and never above the cap', () => {
    // The owner raised the step cap (M1 default 20%) so the 50% raise is only held by maxDailyBudget.
    const settings = { ...DEFAULT_OPTIMIZER_SETTINGS, budgetRaisePct: 50, maxChangePct: 60, maxDailyBudget: 2500 };
    const recs = buildRecommendations(input({ settings, adsets: [row('as2', { spend: 4000, leads: 30, qualified: 8 })] }));
    // 500 per qualified lead against an account average of 1,000.
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ level: 'campaign', objectId: 'c2', kind: 'raise_budget', reason: 'cost_per_qualified', proposed: { dailyBudget: 2500 } });
  });

  it('M1 step cap: a 50% raise is held to the owner\'s 20% per change by default', () => {
    const settings = { ...DEFAULT_OPTIMIZER_SETTINGS, budgetRaisePct: 50 };
    const recs = buildRecommendations(input({ settings, adsets: [row('as2', { spend: 4000, leads: 30, qualified: 8 })] }));
    expect(recs[0]).toMatchObject({ kind: 'raise_budget', proposed: { dailyBudget: 2400, currentDailyBudget: 2000 } });
  });

  it('no raise when the budget is already at the cap or the ad set is average', () => {
    const settings = { ...DEFAULT_OPTIMIZER_SETTINGS, maxDailyBudget: 1000 };
    expect(buildRecommendations(input({ settings, adsets: [row('as1', { spend: 5000, leads: 20, qualified: 6, orders: 2, revenue: 20000, roas: 4 })] }))).toEqual([]);
    expect(buildRecommendations(input({ adsets: [row('as1', { spend: 5000, leads: 25, qualified: 5 })] }))).toEqual([]);
  });
});

describe('buildRecommendations: tired creatives', () => {
  it('seen often and clicked less than before', () => {
    const recs = buildRecommendations(
      input({
        ads: [row('ad1', { spend: 2000, leads: 12, qualified: 3 })],
        fatigue: [{ adId: 'ad1', frequency: 3.4, ctr: 0.8, prevCtr: 1.5 }],
      }),
    );
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ kind: 'refresh_creative', reason: 'fatigue', objectId: 'ad1', proposed: {} });
    expect(isApplicableKind(recs[0].kind)).toBe(false);
  });

  it('not for an ad already recommended to pause, nor for a fresh ad', () => {
    const recs = buildRecommendations(
      input({
        ads: [row('ad1', { spend: 900 }), row('ad2', { spend: 2000, leads: 12, qualified: 3 })],
        fatigue: [
          { adId: 'ad1', frequency: 6, ctr: 0.2, prevCtr: 1 },
          { adId: 'ad2', frequency: 1.4, ctr: 1.2, prevCtr: 1.3 },
        ],
      }),
    );
    expect(recs.map((r) => r.kind)).toEqual(['pause']);
  });
});
