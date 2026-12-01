import { DEFAULT_AI_CREDITS } from './ai-credits.util.js';
import {
  addUsage,
  buildTenantsUsageReport,
  emptySums,
  filterTenantsUsage,
  istPeriods,
  payerOf,
  spendView,
  tenantsUsageCsv,
  tenantsUsageTotals,
  usageArea,
  type TenantUsageOrg,
} from './tenants-usage.util.js';

// Thursday 12 Nov 2026, 15:30 IST.
const NOW = new Date('2026-11-12T10:00:00Z');
const S = {
  ...DEFAULT_AI_CREDITS,
  usdInr: 88,
  creditsPerRupee: 1.5,
  margin: 2,
  warnPct: 80,
};

const org = (
  id: string,
  over: Partial<TenantUsageOrg> = {},
): TenantUsageOrg => ({
  id,
  name: id.toUpperCase(),
  slug: id,
  plan: 'growth',
  status: 'active',
  billedBy: 'platform',
  exempt: false,
  credits: {
    period: '2026-11',
    resetsAt: null,
    allowance: 7000,
    used: 1000,
    topupLeft: 0,
    left: 6000,
    usedPct: 14.3,
    exhausted: false,
  },
  ...over,
});

describe('istPeriods', () => {
  it('today, Monday week start and month start in India time', () => {
    const p = istPeriods(NOW);
    expect(p.today).toBe('2026-11-12');
    expect(p.weekStart).toBe('2026-11-09');
    expect(p.monthStart).toBe('2026-11-01');
    expect(p.trendStart).toBe('2026-10-14');
    expect(p.trendDays).toHaveLength(30);
    expect(p.trendDays[29]).toBe('2026-11-12');
    // Earliest bound (trend start) at 00:00 IST.
    expect(p.queryFrom.toISOString()).toBe('2026-10-13T18:30:00.000Z');
    expect(p.monthFrom.toISOString()).toBe('2026-10-31T18:30:00.000Z');
  });

  it('a late-night UTC time is already the next India day; Sunday belongs to the week before', () => {
    // Sun 15 Nov 2026 20:00 UTC = Mon 16 Nov 01:30 IST.
    expect(istPeriods(new Date('2026-11-15T20:00:00Z')).weekStart).toBe(
      '2026-11-16',
    );
    // Sun 15 Nov 2026 10:00 UTC = Sun 15:30 IST.
    expect(istPeriods(new Date('2026-11-15T10:00:00Z')).weekStart).toBe(
      '2026-11-09',
    );
  });
});

describe('usageArea', () => {
  it.each([
    ['general_chat', 'claude', 'claude-sonnet-4-5', 'chat'],
    ['video_studio_script', 'gemini', 'gemini-2.5-pro', 'chat'],
    ['embedding', 'gemini', 'gemini-embedding-001', 'embeddings'],
    ['transcription', 'gemini', 'gemini-2.5-flash', 'stt'],
    ['video_studio_tts', 'elevenlabs', 'eleven_multilingual_v2', 'tts'],
    [
      'video_studio_ai_video',
      'gemini',
      'veo-3.1-fast-generate-preview',
      'video',
    ],
    ['broll', 'kling', 'kling-v2', 'video'],
    ['product_image_generation', 'gemini', 'gemini-2.5-flash-image', 'image'],
    ['vendor_photo_describe', 'gemini', 'gemini-2.5-flash', 'image'],
    ['whatsapp_template_draft', 'gemini', 'gemini-2.5-flash', 'whatsapp'],
  ])('%s on %s/%s → %s', (op, provider, model, area) => {
    expect(usageArea(op, provider, model)).toBe(area);
  });
});

describe('margin', () => {
  it('revenue counts only credits charged to the workspace; cost counts what Leadhood pays', () => {
    expect(payerOf('platform')).toBe('customer');
    expect(payerOf('exempt')).toBe('ventaiq');
    expect(payerOf('onboarding')).toBe('ventaiq');
    expect(payerOf('byok')).toBe('own_key');
    expect(payerOf(null)).toBe('own_key');

    const b = emptySums();
    // $1 platform call at margin 2: 1 × 88 × 2 × 1.5 = 264 credits → ₹176 revenue, ₹88 cost.
    addUsage(b, { billedBy: 'platform', calls: 1, usd: 1, credits: 264 });
    // Onboarding Leadhood pays: cost, no revenue.
    addUsage(b, { billedBy: 'onboarding', calls: 2, usd: 0.5, credits: 132 });
    // Own key: counted as a call only.
    addUsage(b, { billedBy: 'byok', calls: 3, usd: 2, credits: 0 });
    const v = spendView(b, S);
    expect(v.calls).toBe(6);
    expect(v.credits).toBe(396);
    expect(v.revenueCredits).toBe(264);
    expect(v.revenueInr).toBe(176);
    expect(v.costUsd).toBe(1.5);
    expect(v.costInr).toBe(132);
    expect(v.marginInr).toBe(44);
    expect(v.ownKeyUsd).toBe(2);
  });
});

describe('buildTenantsUsageReport', () => {
  const report = () =>
    buildTenantsUsageReport({
      settings: S,
      now: NOW,
      orgs: [
        org('a'),
        org('b', { exempt: true, billedBy: 'exempt', plan: 'custom' }),
        org('c', {
          plan: 'starter',
          status: 'trial',
          credits: {
            period: 'trial',
            resetsAt: null,
            allowance: 1000,
            used: 900,
            topupLeft: 50,
            left: 150,
            usedPct: 85.7,
            exhausted: false,
          },
        }),
        org('d', { billedBy: 'byok' }),
      ],
      days: [
        {
          org: 'a',
          day: '2026-11-12',
          billedBy: 'platform',
          calls: 10,
          usd: 1,
          credits: 264,
        },
        {
          org: 'a',
          day: '2026-11-10',
          billedBy: 'platform',
          calls: 5,
          usd: 0.5,
          credits: 132,
        },
        {
          org: 'a',
          day: '2026-11-02',
          billedBy: 'platform',
          calls: 5,
          usd: 0.5,
          credits: 132,
        },
        // Last month: in the trend only.
        {
          org: 'a',
          day: '2026-10-20',
          billedBy: 'platform',
          calls: 1,
          usd: 0.1,
          credits: 26.4,
        },
        {
          org: 'b',
          day: '2026-11-11',
          billedBy: 'exempt',
          calls: 4,
          usd: 2,
          credits: 528,
        },
        {
          org: 'd',
          day: '2026-11-12',
          billedBy: 'byok',
          calls: 7,
          usd: 3,
          credits: 0,
        },
        // Not a tenant (Leadhood's own, deleted…): ignored.
        {
          org: 'zzz',
          day: '2026-11-12',
          billedBy: 'platform',
          calls: 99,
          usd: 99,
          credits: 9999,
        },
      ],
      areas: [
        {
          org: 'a',
          operationType: 'general_chat',
          provider: 'claude',
          model: 'claude-sonnet-4-5',
          billedBy: 'platform',
          calls: 18,
          usd: 1.6,
          credits: 422.4,
        },
        {
          org: 'a',
          operationType: 'embedding',
          provider: 'gemini',
          model: 'gemini-embedding-001',
          billedBy: 'platform',
          calls: 2,
          usd: 0.4,
          credits: 105.6,
        },
        {
          org: 'b',
          operationType: 'video_studio_ai_video',
          provider: 'gemini',
          model: 'veo-3-fast',
          billedBy: 'exempt',
          calls: 4,
          usd: 2,
          credits: 528,
        },
      ],
      topups: [{ org: 'c', count: 1, credits: 3000, inr: 2000 }],
    });

  it('splits today / week / month and keeps last month out of the month', () => {
    const a = report().rows.find((r) => r.organizationId === 'a')!;
    expect(a.spend.today.calls).toBe(10);
    expect(a.spend.week.calls).toBe(15);
    expect(a.spend.month.calls).toBe(20);
    expect(a.spend.month.costUsd).toBe(2);
    expect(a.spend.month.revenueInr).toBe(352); // 528 credits ÷ 1.5
    expect(a.spend.month.marginInr).toBe(176); // 352 − 2 × 88
    expect(a.lossMaking).toBe(false);
    expect(a.byArea.chat.costUsd).toBe(1.6);
    expect(a.byArea.embeddings.calls).toBe(2);
  });

  it('exempt workspaces have no quota and are loss-making when they cost money', () => {
    const b = report().rows.find((r) => r.organizationId === 'b')!;
    expect(b.credits.unlimited).toBe(true);
    expect(b.credits.quota).toBeNull();
    expect(b.credits.remaining).toBeNull();
    expect(b.spend.month.revenueInr).toBe(0);
    expect(b.spend.month.costInr).toBe(176);
    expect(b.lossMaking).toBe(true);
    expect(b.byArea.video.costUsd).toBe(2);
  });

  it('own-key workspaces cost Leadhood nothing', () => {
    const d = report().rows.find((r) => r.organizationId === 'd')!;
    expect(d.byok).toBe(true);
    expect(d.credits.unlimited).toBe(true);
    expect(d.spend.today.costUsd).toBe(0);
    expect(d.spend.today.ownKeyUsd).toBe(3);
    expect(d.lossMaking).toBe(false);
  });

  it("flags near quota at warnPct and adds this month's top-ups", () => {
    const c = report().rows.find((r) => r.organizationId === 'c')!;
    expect(c.credits.nearQuota).toBe(true);
    expect(c.credits.topupBalance).toBe(50);
    expect(c.credits.topupsThisMonth).toEqual({
      count: 1,
      credits: 3000,
      inr: 2000,
    });
    expect(
      report().rows.find((r) => r.organizationId === 'a')!.credits.nearQuota,
    ).toBe(false);
  });

  it('totals, trend and ordering', () => {
    const r = report();
    expect(r.rows.map((x) => x.organizationId)).toEqual(['a', 'b', 'c', 'd']); // by month cost, then name
    expect(r.totals.tenants).toBe(4);
    expect(r.totals.nearQuota).toBe(1);
    expect(r.totals.lossMaking).toBe(1);
    expect(r.totals.spend.month.costUsd).toBe(4);
    expect(r.totals.spend.month.calls).toBe(31);
    expect(r.totals.topupsThisMonth.inr).toBe(2000);
    expect(r.trend).toHaveLength(30);
    expect(r.trend.find((t) => t.day === '2026-10-20')!.calls).toBe(1);
    expect(r.trend.find((t) => t.day === '2026-11-12')!.calls).toBe(17);
    // Totals of all rows match the report totals.
    expect(tenantsUsageTotals(r.rows).spend.month.costInr).toBe(
      r.totals.spend.month.costInr,
    );
  });

  it('filters, sorts and exports CSV', () => {
    const r = report();
    expect(
      filterTenantsUsage(r.rows, { lossMaking: true }).map(
        (x) => x.organizationId,
      ),
    ).toEqual(['b']);
    expect(
      filterTenantsUsage(r.rows, { nearQuota: true }).map(
        (x) => x.organizationId,
      ),
    ).toEqual(['c']);
    expect(
      filterTenantsUsage(r.rows, { plan: 'custom' }).map(
        (x) => x.organizationId,
      ),
    ).toEqual(['b']);
    expect(
      filterTenantsUsage(r.rows, { search: 'D' }).map((x) => x.organizationId),
    ).toEqual(['d']);
    expect(
      filterTenantsUsage(r.rows, { sort: 'margin' })[0].organizationId,
    ).toBe('b');
    const csv = tenantsUsageCsv(
      r,
      filterTenantsUsage(r.rows, { lossMaking: true }),
    );
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(
      lines[0].startsWith('organization,organization_id,plan,status'),
    ).toBe(true);
    expect(lines[1]).toContain(',unlimited,');
    expect(lines[2]).toContain('1 workspaces');
  });
});
