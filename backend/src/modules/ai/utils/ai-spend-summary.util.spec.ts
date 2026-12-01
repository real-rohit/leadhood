import type { OrgCreditStatus } from '../services/ai-credits.service.js';
import { creditBalance, creditPeriod, periodRange } from './ai-credits.util.js';
import { buildSpendSummary, spendMode, spendPeriodStarts } from './ai-spend-summary.util.js';

const status = (over: Partial<OrgCreditStatus> = {}): OrgCreditStatus => ({
  enabled: true,
  exempt: false,
  billedBy: 'platform',
  plan: 'growth',
  period: '2026-11',
  resetsAt: '2026-11-30T18:30:00.000Z',
  balance: creditBalance(7000, 2100.6, 0),
  warnPct: 80,
  warning: false,
  exhausted: false,
  upsell: 'none',
  creditsPerUsd: 264,
  ...over,
});

const spend = { today: 142.456, week: 900.1, month: 2100.6 };
const build = (st: OrgCreditStatus | null, topupPlans: Array<'business' | 'custom'> = ['business', 'custom']) =>
  buildSpendSummary({ status: st, spend, topupPlans, starts: spendPeriodStarts(new Date('2026-11-12T10:00:00Z')) });

describe('spendPeriodStarts (India time)', () => {
  it('Thursday 12 Nov 2026 15:30 IST: day, Monday 9 Nov and 1 Nov at 00:00 IST', () => {
    const p = spendPeriodStarts(new Date('2026-11-12T10:00:00Z'));
    expect(p.dayStart.toISOString()).toBe('2026-11-11T18:30:00.000Z');
    expect(p.weekStart.toISOString()).toBe('2026-11-08T18:30:00.000Z');
    expect(p.monthStart.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(p.from).toEqual(p.monthStart);
  });

  it('just after midnight IST is already the next day (UTC still says the day before)', () => {
    const p = spendPeriodStarts(new Date('2026-11-12T18:45:00Z')); // 13 Nov 00:15 IST
    expect(p.dayStart.toISOString()).toBe('2026-11-12T18:30:00.000Z');
  });

  it('a Monday starts its own week; a Sunday belongs to the week before', () => {
    const mon = spendPeriodStarts(new Date('2026-11-09T05:00:00Z')); // Mon 10:30 IST
    expect(mon.weekStart).toEqual(mon.dayStart);
    const sun = spendPeriodStarts(new Date('2026-11-15T12:00:00Z')); // Sun 17:30 IST
    expect(sun.weekStart.toISOString()).toBe('2026-11-08T18:30:00.000Z');
  });

  it('a week that began last month: the query starts at the Monday, not the 1st', () => {
    const p = spendPeriodStarts(new Date('2026-12-02T06:00:00Z')); // Wed 2 Dec
    expect(p.weekStart.toISOString()).toBe('2026-11-29T18:30:00.000Z');
    expect(p.monthStart.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(p.from).toEqual(p.weekStart);
  });

  it('the month start is the start of the credit period', () => {
    const at = new Date('2026-11-30T19:00:00Z'); // 1 Dec 00:30 IST
    expect(spendPeriodStarts(at).monthStart).toEqual(periodRange(creditPeriod('growth', at))!.from);
  });
});

describe('spendMode', () => {
  it('maps the credit status to the widget state', () => {
    expect(spendMode(status())).toBe('metered');
    expect(spendMode(status({ billedBy: 'exempt', exempt: true }))).toBe('internal');
    expect(spendMode(status({ billedBy: 'exempt', exempt: true, enabled: false }))).toBe('internal');
    expect(spendMode(status({ billedBy: 'byok' }))).toBe('own_key');
    expect(spendMode(status({ billedBy: 'org' }))).toBe('own_key');
    expect(spendMode(status({ enabled: false }))).toBe('not_enforced');
    expect(spendMode(null)).toBe('not_enforced');
  });
});

describe('buildSpendSummary', () => {
  it('metered growth plan: quota, remaining, upgrade (growth cannot buy packs)', () => {
    const s = build(status());
    expect(s).toMatchObject({
      mode: 'metered',
      today: 142.46,
      week: 900.1,
      month: 2100.6,
      quotaTotal: 7000,
      quotaUsed: 2100,
      remaining: 4899,
      topupBalance: 0,
      canBuyTopup: false,
      cta: 'upgrade',
      warnPct: 80,
      creditPeriod: '2026-11',
    });
    expect(s.periods.timezone).toBe('Asia/Kolkata');
    expect(s.periods.weekStart).toBe('2026-11-08T18:30:00.000Z');
  });

  it('business plan with a pack: buy credits, top-up balance in remaining', () => {
    const s = build(status({ plan: 'business', balance: creditBalance(15000, 14000, 3000), warning: true }));
    expect(s.cta).toBe('topup');
    expect(s.canBuyTopup).toBe(true);
    expect(s.topupBalance).toBe(3000);
    expect(s.remaining).toBe(4000);
    expect(s.warning).toBe(true);
  });

  it('used up: 100% and exhausted', () => {
    const s = build(status({ balance: creditBalance(7000, 7200, 0), exhausted: true }));
    expect(s.usedPct).toBe(100);
    expect(s.exhausted).toBe(true);
    expect(s.remaining).toBe(0);
  });

  it('internal (exempt) org: used vs no limit, never a CTA, even on a top-up plan', () => {
    const s = build(status({ plan: 'business', billedBy: 'exempt', exempt: true, warning: false }));
    expect(s).toMatchObject({ mode: 'internal', exempt: true, quotaTotal: null, remaining: null, quotaUsed: 2100, cta: 'none', warning: false });
  });

  it('own key and credits off: spend only, no quota and no CTA', () => {
    for (const st of [status({ billedBy: 'byok' }), status({ enabled: false })]) {
      const s = build(st);
      expect(s.quotaTotal).toBeNull();
      expect(s.remaining).toBeNull();
      expect(s.cta).toBe('none');
      expect(s.usedPct).toBe(0);
      expect(s.today).toBe(142.46);
    }
  });

  it('no credit service: a safe empty state', () => {
    const s = build(null);
    expect(s).toMatchObject({ mode: 'not_enforced', plan: null, quotaTotal: null, cta: 'none', canBuyTopup: false });
  });

  it('negative or bad sums never show below 0', () => {
    const s = buildSpendSummary({
      status: status(),
      spend: { today: -0.4, week: Number.NaN, month: 1 },
      topupPlans: [],
      starts: spendPeriodStarts(),
    });
    expect([s.today, s.week, s.month]).toEqual([0, 0, 1]);
  });
});
