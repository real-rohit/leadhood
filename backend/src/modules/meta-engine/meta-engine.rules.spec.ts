import { DEFAULT_BUDGET_CAPS } from '../meta-ads-manager/meta-goals.util.js';
import type { RecommendationDraft } from '../meta-ads-manager/meta-optimizer.util.js';
import {
  DEFAULT_ENGINE_SETTINGS,
  HARD_MAX_AUTO_CHANGES_PER_RUN,
  clampChange,
  decide,
  effectiveCaps,
  moneyPicture,
  readEngineSettings,
  summaryLines,
  toRecommendationDraft,
  type DecideInput,
  type EngineSettings,
} from './meta-engine.rules.js';

const NOW = new Date('2026-11-24T04:00:00Z');
const OLD = '2026-10-01T00:00:00Z';
const YOUNG = '2026-11-22T00:00:00Z';

const settings = (p: Partial<EngineSettings> = {}): EngineSettings => ({ ...DEFAULT_ENGINE_SETTINGS, mode: 'apply', ...p });

const pauseDraft = (adId: string): RecommendationDraft => ({
  level: 'ad',
  objectId: adId,
  objectName: `Ad ${adId}`,
  kind: 'pause',
  reason: 'cost_per_qualified',
  detail: 'Costs too much per qualified lead.',
  metrics: {},
  proposed: { status: 'PAUSED' },
});
const raiseDraft = (adsetId: string, next: number): RecommendationDraft => ({
  level: 'adset',
  objectId: adsetId,
  objectName: `Set ${adsetId}`,
  kind: 'raise_budget',
  reason: 'roas',
  detail: 'Earned 3x its spend.',
  metrics: { adsetId },
  proposed: { dailyBudget: next, currentDailyBudget: 1000 },
});

/**
 * Account: spend 20,000, 20 qualified → account cost per qualified 1,000.
 * Ad 11111 (set 51111, campaign 91111): spent 6,000, 12 leads, 1 qualified → 6,000 per qualified (6x).
 * Ad 11112 in the same set keeps running. Set 52222 (campaign 92222) earns well, budget 1,000.
 */
function base(p: Partial<DecideInput> = {}): DecideInput {
  return {
    now: NOW,
    settings: settings(),
    caps: { ...DEFAULT_BUDGET_CAPS, accountDailyBudgetCeiling: 10_000 },
    currency: 'INR',
    account: { spend: 20_000, leads: 100, qualified: 20 },
    drafts: [pauseDraft('11111'), raiseDraft('52222', 1200)],
    adRows: [
      { objectId: '11111', spend: 6000, leads: 12, qualified: 1, visits: 0, sales: 0, saleValue: 0 },
      { objectId: '11112', spend: 3000, leads: 20, qualified: 6, visits: 2, sales: 0, saleValue: 0 },
    ],
    adsetRows: [
      { objectId: '51111', spend: 9000, leads: 32, qualified: 7, visits: 2, sales: 0, saleValue: 0 },
      { objectId: '52222', spend: 5000, leads: 30, qualified: 10, visits: 4, sales: 2, saleValue: 90_000 },
    ],
    ads: [
      { id: '11111', name: 'Ad A', adsetId: '51111', campaignId: '91111', active: true, createdTime: OLD },
      { id: '11112', name: 'Ad B', adsetId: '51111', campaignId: '91111', active: true, createdTime: OLD },
      { id: '22221', name: 'Ad C', adsetId: '52222', campaignId: '92222', active: true, createdTime: OLD },
    ],
    adsets: [
      { id: '51111', name: 'Set 1', campaignId: '91111', active: true, dailyBudget: 1000, createdTime: OLD, learningStatus: 'SUCCESS' },
      { id: '52222', name: 'Set 2', campaignId: '92222', active: true, dailyBudget: 1000, createdTime: OLD, learningStatus: 'SUCCESS' },
    ],
    campaigns: [
      { id: '91111', name: 'Camp 1', active: true, dailyBudget: null },
      { id: '92222', name: 'Camp 2', active: true, dailyBudget: null },
    ],
    creativePauses: [],
    budgetChangesToday: {},
    totalActiveDaily: 2000,
    ...p,
  };
}
const find = (r: ReturnType<typeof decide>, id: string, kind: string) => r.decisions.find((d) => d.objectId === id && d.kind === kind)!;

describe('meta engine settings', () => {
  it('is off by default and reads garbage safely', () => {
    expect(readEngineSettings(undefined)).toEqual(DEFAULT_ENGINE_SETTINGS);
    expect(readEngineSettings({ mode: 'yolo', windowDays: 5, minLeadsForPause: 0, pauseCpqMultiple: 99, handsOffCampaignIds: ['abc', '12345678', 12345678] }).mode).toBe('off');
    const s = readEngineSettings({ mode: 'apply', windowDays: 14, handsOffCampaignIds: ['abc', '12345678', 12345678] });
    expect(s.mode).toBe('apply');
    expect(s.windowDays).toBe(14);
    expect(s.handsOffCampaignIds).toEqual(['12345678']);
  });

  it('never lets the owner caps be looser than the hard caps', () => {
    expect(effectiveCaps({ accountDailyBudgetCeiling: 5000, maxChangePct: 80, maxBudgetChangesPerDay: 5 })).toEqual({
      accountDailyBudgetCeiling: 5000,
      maxChangePct: 20,
      maxBudgetChangesPerDay: 1,
    });
    expect(effectiveCaps({ accountDailyBudgetCeiling: null, maxChangePct: 10, maxBudgetChangesPerDay: 1 }).maxChangePct).toBe(10);
  });
});

describe('clampChange (20 % clamp)', () => {
  it('clamps up and down to at most 20 %', () => {
    expect(clampChange(1000, 2000, 20)).toBe(1200);
    expect(clampChange(1000, 100, 20)).toBe(800);
    expect(clampChange(1000, 1100, 20)).toBe(1100);
  });
  it('a looser step asked for is still clamped to 20 %', () => {
    expect(clampChange(1000, 5000, 100)).toBe(1200);
  });
});

describe('decide: modes, ceiling, kill switch', () => {
  it('applies a clear pause and a capped raise in apply mode with a ceiling', () => {
    const r = decide(base());
    expect(find(r, '11111', 'pause').outcome).toBe('apply');
    const raise = find(r, '52222', 'raise_budget');
    expect(raise.outcome).toBe('apply');
    expect(raise.after.dailyBudget).toBe(1200);
  });

  it('no ceiling → propose only, never apply', () => {
    const r = decide(base({ caps: { ...DEFAULT_BUDGET_CAPS, accountDailyBudgetCeiling: null } }));
    expect(r.decisions.every((d) => d.outcome !== 'apply')).toBe(true);
    expect(find(r, '11111', 'pause').blockedBy).toBe('no_ceiling');
    expect(find(r, '52222', 'raise_budget').blockedBy).toBe('no_ceiling');
    expect(r.notes.map((n) => n.code)).toContain('no_ceiling');
  });

  it('propose mode never applies', () => {
    const r = decide(base({ settings: settings({ mode: 'propose' }) }));
    expect(r.decisions.filter((d) => d.outcome === 'apply')).toHaveLength(0);
    expect(find(r, '11111', 'pause').blockedBy).toBe('mode_propose');
  });

  it('kill switch stops every automatic change at once', () => {
    const r = decide(base({ settings: settings({ killSwitch: true }) }));
    expect(r.decisions.filter((d) => d.outcome === 'apply')).toHaveLength(0);
    expect(r.decisions.filter((d) => d.outcome === 'propose').every((d) => d.blockedBy === 'kill_switch')).toBe(true);
    expect(r.notes[0].code).toBe('kill_switch');
  });
});

describe('decide: hands-off campaigns', () => {
  it('skips everything in a hands-off campaign (not even proposed)', () => {
    const r = decide(base({ settings: settings({ handsOffCampaignIds: ['91111', '92222'] }) }));
    expect(find(r, '11111', 'pause')).toMatchObject({ outcome: 'skip', blockedBy: 'hands_off' });
    expect(find(r, '52222', 'raise_budget')).toMatchObject({ outcome: 'skip', blockedBy: 'hands_off' });
    expect(toRecommendationDraft(find(r, '11111', 'pause')).kind).toBe('pause');
  });
});

describe('decide: budget caps', () => {
  it('a second budget change on the same ad set the same day is refused', () => {
    const r = decide(base({ budgetChangesToday: { '52222': 1 } }));
    expect(find(r, '52222', 'raise_budget')).toMatchObject({ outcome: 'skip', blockedBy: 'once_a_day' });
  });

  it('clamps a big raise to 20 % and marks it clamped', () => {
    const r = decide(base({ drafts: [raiseDraft('52222', 3000)] }));
    const d = find(r, '52222', 'raise_budget');
    expect(d.after.dailyBudget).toBe(1200);
    expect(d.clamped).toBe(true);
  });

  it('never takes the total above the ceiling', () => {
    const r = decide(base({ caps: { ...DEFAULT_BUDGET_CAPS, accountDailyBudgetCeiling: 2100 } }));
    const d = find(r, '52222', 'raise_budget');
    expect(d.after.dailyBudget).toBe(1100);
    expect(d.clamped).toBe(true);
    const full = decide(base({ caps: { ...DEFAULT_BUDGET_CAPS, accountDailyBudgetCeiling: 2000 } }));
    expect(find(full, '52222', 'raise_budget')).toMatchObject({ outcome: 'skip', blockedBy: 'above_ceiling' });
  });

  it('two raises in one run share the ceiling', () => {
    const r = decide(
      base({
        drafts: [raiseDraft('52222', 1200), raiseDraft('51111', 1200)],
        caps: { ...DEFAULT_BUDGET_CAPS, accountDailyBudgetCeiling: 2300 },
      }),
    );
    const a = find(r, '52222', 'raise_budget');
    const b = find(r, '51111', 'raise_budget');
    expect(Number(a.after.dailyBudget) - 1000 + (b.outcome === 'skip' ? 0 : Number(b.after.dailyBudget) - 1000)).toBeLessThanOrEqual(300);
  });

  it('never changes a budget while Meta is learning or the ad set is young', () => {
    const learning = decide(base({ adsets: base().adsets.map((a) => (a.id === '52222' ? { ...a, learningStatus: 'LEARNING' } : a)) }));
    expect(find(learning, '52222', 'raise_budget')).toMatchObject({ outcome: 'skip', blockedBy: 'learning' });
    const young = decide(base({ adsets: base().adsets.map((a) => (a.id === '52222' ? { ...a, createdTime: YOUNG } : a)) }));
    expect(find(young, '52222', 'raise_budget').blockedBy).toBe('learning');
  });

  it('lowers the budget of an ad set far above the account cost per qualified lead, by at most 20 %', () => {
    const r = decide(
      base({
        drafts: [],
        adsetRows: [{ objectId: '51111', spend: 9000, leads: 30, qualified: 2, visits: 0, sales: 0, saleValue: 0 }],
      }),
    );
    const d = find(r, '51111', 'lower_budget');
    expect(d.outcome).toBe('apply');
    expect(d.after.dailyBudget).toBe(800);
  });
});

describe('decide: clear pause rules', () => {
  const pauseWith = (p: Partial<DecideInput>) => find(decide(base(p)), '11111', 'pause');

  it('min spend not reached → proposal only', () => {
    expect(pauseWith({ adRows: [{ objectId: '11111', spend: 500, leads: 12, qualified: 0, visits: 0, sales: 0, saleValue: 0 }] }).blockedBy).toBe('min_spend');
  });
  it('min sample not reached → proposal only', () => {
    expect(pauseWith({ adRows: [{ objectId: '11111', spend: 6000, leads: 4, qualified: 0, visits: 0, sales: 0, saleValue: 0 }] }).blockedBy).toBe('min_sample');
  });
  it('cost per qualified not far above the account → proposal only', () => {
    expect(pauseWith({ adRows: [{ objectId: '11111', spend: 6000, leads: 12, qualified: 4, visits: 0, sales: 0, saleValue: 0 }] }).blockedBy).toBe('cpq_not_far_above');
  });
  it('an ad younger than the learning window, in learning or learning-limited is never paused automatically', () => {
    expect(pauseWith({ ads: base().ads.map((a) => (a.id === '11111' ? { ...a, createdTime: YOUNG } : a)) }).blockedBy).toBe('too_young');
    expect(pauseWith({ adsets: base().adsets.map((a) => ({ ...a, learningStatus: 'LEARNING' })) }).blockedBy).toBe('learning');
    expect(pauseWith({ adsets: base().adsets.map((a) => ({ ...a, learningStatus: 'FAIL' })) }).blockedBy).toBe('learning_limited');
  });
  it('an ad that brought a sale is not paused automatically', () => {
    expect(pauseWith({ adRows: [{ objectId: '11111', spend: 6000, leads: 12, qualified: 1, visits: 1, sales: 1, saleValue: 40_000 }] }).blockedBy).toBe('has_sales');
  });
  it('the last running ad of an ad set is left to the owner', () => {
    expect(pauseWith({ ads: base().ads.filter((a) => a.id !== '11112') }).blockedBy).toBe('last_running_ad');
  });
  it('no account average → no automatic pause, with a note', () => {
    const r = decide(base({ account: { spend: 20_000, leads: 100, qualified: 2 } }));
    expect(find(r, '11111', 'pause').blockedBy).toBe('no_account_average');
    expect(r.notes.map((n) => n.code)).toContain('no_account_average');
  });
  it('an M3 creative verdict becomes a pause candidate with the proposal id', () => {
    const r = decide(base({ drafts: [], creativePauses: [{ proposalId: 'p-1', adId: '11111', reason: 'Brings junk leads.' }] }));
    const d = find(r, '11111', 'pause');
    expect(d.reason).toBe('creative_verdict');
    expect(d.creativeProposalId).toBe('p-1');
    expect(d.outcome).toBe('apply');
  });
});

describe('decide: run limit and creatives', () => {
  it('applies at most the hard number of changes per run', () => {
    const ads = Array.from({ length: 15 }, (_, i) => ({ id: String(30000 + i), name: `A${i}`, adsetId: '51111', campaignId: '91111', active: true, createdTime: OLD }));
    const r = decide(
      base({
        ads: [...ads, base().ads[1]],
        drafts: ads.map((a) => pauseDraft(a.id)),
        adRows: ads.map((a) => ({ objectId: a.id, spend: 6000, leads: 12, qualified: 0, visits: 0, sales: 0, saleValue: 0 })),
      }),
    );
    expect(r.decisions.filter((d) => d.outcome === 'apply')).toHaveLength(HARD_MAX_AUTO_CHANGES_PER_RUN);
    expect(r.decisions.filter((d) => d.blockedBy === 'run_limit').length).toBeGreaterThan(0);
  });

  it('a tired creative is always left to a person', () => {
    const r = decide(base({ drafts: [{ ...pauseDraft('22221'), kind: 'refresh_creative', reason: 'fatigue', proposed: {} }] }));
    expect(find(r, '22221', 'refresh_creative')).toMatchObject({ outcome: 'propose', blockedBy: 'needs_person' });
  });
});

describe('money picture and summary', () => {
  it('computes cost per each step', () => {
    const p = moneyPicture({ from: 'a', to: 'b', currency: 'INR', spend: 10_000, leads: 50, qualified: 10, visits: 4, sales: 2, saleValue: 80_000 });
    expect(p).toMatchObject({ costPerLead: 200, costPerQualified: 1000, costPerVisit: 2500, costPerSale: 5000, roas: 8 });
    expect(moneyPicture({ from: 'a', to: 'b', currency: 'INR', spend: 0, leads: 0, qualified: 0, visits: 0, sales: 0, saleValue: 0 }).costPerLead).toBeNull();
    const lines = summaryLines(p, decide(base()).decisions);
    expect(lines[0]).toContain('spent INR 10,000');
    expect(lines.some((l) => l.startsWith('• Paused'))).toBe(true);
  });
});
