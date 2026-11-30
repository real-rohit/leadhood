/**
 * Tenants usage (Leadhood workspace → Tenants → AI usage, and MCP get_tenants_usage): for every
 * customer workspace, its AI credits this period, its spend today / this week / this month in
 * credits and in real vendor cost, and Leadhood's margin on it. Pure helpers, no I/O; the queries
 * are in AiTenantsUsageService.
 *
 * Money (internal, never shown to customers):
 *   revenue  = credits charged to the workspace (billed_by = platform) ÷ creditsPerRupee  (list ₹)
 *   cost     = real vendor cost Leadhood pays (billed_by platform | exempt | onboarding) × usdInr
 *   margin   = revenue − cost   (negative = Leadhood loses money on that workspace)
 * Calls on the workspace's own key (byok, org, or rows logged before billed_by existed) cost
 * Leadhood nothing: they are counted as calls and shown as ownKeyUsd, never in cost or margin.
 *
 * Periods are India time, like the credit period (creditPeriod): today, the week from Monday, and
 * the calendar month.
 */
import type { AiCreditsSettings, CreditPlanKey } from './ai-credits.util.js';

export const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;
export const TREND_DAYS = 30;

export const USAGE_AREAS = [
  'chat',
  'embeddings',
  'stt',
  'tts',
  'image',
  'video',
  'whatsapp',
] as const;
export type UsageArea = (typeof USAGE_AREAS)[number];

const VIDEO_VENDORS = [
  'kling',
  'runway',
  'luma',
  'fal',
  'replicate',
  'higgsfield',
];

/**
 * Which area a usage row belongs to, from its operation, provider and model. Studio text jobs
 * (video_studio_script, video_scripts…) are chat: only the model or a video vendor makes a row video.
 */
export function usageArea(
  operationType: string | null | undefined,
  provider?: string | null,
  model?: string | null,
): UsageArea {
  const op = String(operationType || '').toLowerCase();
  const p = String(provider || '').toLowerCase();
  const m = String(model || '').toLowerCase();
  if (
    VIDEO_VENDORS.includes(p) ||
    /(^|[-_/])veo/.test(m) ||
    /ai_video|veo_clip|broll_clip|video_gen/.test(op)
  )
    return 'video';
  if (/whatsapp_template|template_message|meta_template/.test(op))
    return 'whatsapp';
  if (
    /transcri|_stt$|^stt_|speech_to_text/.test(op) ||
    /whisper|scribe/.test(m)
  )
    return 'stt';
  if (
    p === 'elevenlabs' ||
    /_tts$|^tts_|voiceover|voice_clone|text_to_speech/.test(op) ||
    /-tts/.test(m)
  )
    return 'tts';
  if (op.includes('embed') || m.includes('embedding')) return 'embeddings';
  if (/image|photo|picture|vision|thumbnail/.test(op) || /-image/.test(m))
    return 'image';
  return 'chat';
}

/** Who pays the vendor for a row (see the file comment). */
export type UsagePayer = 'customer' | 'ventaiq' | 'own_key';
export function payerOf(billedBy: string | null | undefined): UsagePayer {
  if (billedBy === 'platform') return 'customer';
  if (billedBy === 'exempt' || billedBy === 'onboarding') return 'ventaiq';
  return 'own_key';
}

export interface IstPeriods {
  /** YYYY-MM-DD in India time. */
  today: string;
  /** Monday of this week. */
  weekStart: string;
  /** First day of this month. */
  monthStart: string;
  /** First day of the 30-day trend (today − 29). */
  trendStart: string;
  /** UTC instant of the earliest of weekStart, monthStart and trendStart (the query's lower bound). */
  queryFrom: Date;
  /** UTC instant this month started (for top-ups bought this month). */
  monthFrom: Date;
  /** The 30 trend days, oldest first. */
  trendDays: string[];
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** UTC instant of 00:00 India time on a YYYY-MM-DD day. */
export const istDayStartUtc = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - IST_OFFSET_MS);

export function istPeriods(now: Date = new Date()): IstPeriods {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const today = ymd(ist);
  const dow = (ist.getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = ymd(new Date(ist.getTime() - dow * DAY_MS));
  const monthStart = `${today.slice(0, 7)}-01`;
  const trendStart = ymd(new Date(ist.getTime() - (TREND_DAYS - 1) * DAY_MS));
  const earliest = [weekStart, monthStart, trendStart].sort()[0];
  const trendDays: string[] = [];
  for (let i = TREND_DAYS - 1; i >= 0; i--)
    trendDays.push(ymd(new Date(ist.getTime() - i * DAY_MS)));
  return {
    today,
    weekStart,
    monthStart,
    trendStart,
    queryFrom: istDayStartUtc(earliest),
    monthFrom: istDayStartUtc(monthStart),
    trendDays,
  };
}

/** Raw sums for a bucket of usage rows. */
export interface SpendSums {
  calls: number;
  /** Every credit written to the log (customer + exempt + onboarding), as metered. */
  credits: number;
  /** Credits charged to the workspace (billed_by = platform): the revenue side. */
  revenueCredits: number;
  /** Vendor cost Leadhood pays (platform, exempt, onboarding). */
  costUsd: number;
  /** Cost on the workspace's own key (Leadhood does not pay it). */
  ownKeyUsd: number;
}

export interface SpendView {
  calls: number;
  credits: number;
  revenueCredits: number;
  /** Revenue credits at list value (÷ creditsPerRupee). */
  revenueInr: number;
  costUsd: number;
  costInr: number;
  /** revenueInr − costInr. */
  marginInr: number;
  ownKeyUsd: number;
}

export const emptySums = (): SpendSums => ({
  calls: 0,
  credits: 0,
  revenueCredits: 0,
  costUsd: 0,
  ownKeyUsd: 0,
});

/** Adds one grouped usage row (calls, usd, credits for one billed_by) to a bucket. */
export function addUsage(
  into: SpendSums,
  row: { billedBy: string | null; calls: number; usd: number; credits: number },
): SpendSums {
  const payer = payerOf(row.billedBy);
  into.calls += row.calls || 0;
  if (payer === 'own_key') {
    into.ownKeyUsd += row.usd || 0;
    return into;
  }
  into.credits += row.credits || 0;
  into.costUsd += row.usd || 0;
  if (payer === 'customer') into.revenueCredits += row.credits || 0;
  return into;
}

const sumInto = (a: SpendSums, b: SpendSums): SpendSums => {
  a.calls += b.calls;
  a.credits += b.credits;
  a.revenueCredits += b.revenueCredits;
  a.costUsd += b.costUsd;
  a.ownKeyUsd += b.ownKeyUsd;
  return a;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Sums → what the page shows, with today's rate (usdInr) and creditsPerRupee. */
export function spendView(
  b: SpendSums,
  s: Pick<AiCreditsSettings, 'usdInr' | 'creditsPerRupee'>,
): SpendView {
  const revenueInr =
    s.creditsPerRupee > 0 ? b.revenueCredits / s.creditsPerRupee : 0;
  const costInr = b.costUsd * s.usdInr;
  return {
    calls: b.calls,
    credits: r2(b.credits),
    revenueCredits: r2(b.revenueCredits),
    revenueInr: r2(revenueInr),
    costUsd: r4(b.costUsd),
    costInr: r2(costInr),
    marginInr: r2(revenueInr - costInr),
    ownKeyUsd: r4(b.ownKeyUsd),
  };
}

export type TenantStatus = 'trial' | 'active' | 'locked';

/** One workspace as the service reads it (credits from AiCreditsService.status). */
export interface TenantUsageOrg {
  id: string;
  name: string;
  slug: string | null;
  plan: CreditPlanKey;
  status: TenantStatus;
  /** platform | byok | exempt | org: whose key its AI runs on now. */
  billedBy: string;
  exempt: boolean;
  credits: {
    period: string;
    resetsAt: string | null;
    allowance: number;
    used: number;
    topupLeft: number;
    left: number;
    usedPct: number;
    exhausted: boolean;
  };
}

/** ai_usage_logs grouped by org, India day and billed_by (period sums and the trend). */
export interface UsageDayRow {
  org: string;
  day: string;
  billedBy: string | null;
  calls: number;
  usd: number;
  credits: number;
}

/** ai_usage_logs this month grouped by org, operation, provider, model and billed_by (the areas). */
export interface UsageAreaRow {
  org: string;
  operationType: string | null;
  provider: string | null;
  model: string | null;
  billedBy: string | null;
  calls: number;
  usd: number;
  credits: number;
}

/** Paid top-ups this month per org. */
export interface TopupMonthRow {
  org: string;
  count: number;
  credits: number;
  inr: number;
}

export interface TenantUsageRow {
  organizationId: string;
  name: string;
  slug: string | null;
  plan: CreditPlanKey;
  status: TenantStatus;
  billedBy: string;
  exempt: boolean;
  /** Runs on its own AI key: credits do not count down. */
  byok: boolean;
  credits: {
    period: string;
    resetsAt: string | null;
    /** Exempt or own key: no quota (∞). */
    unlimited: boolean;
    /** Plan grant + adjustments for the period; null when unlimited. */
    quota: number | null;
    used: number;
    /** Plan credits left + top-up credits left; null when unlimited. */
    remaining: number | null;
    usedPct: number | null;
    /** usedPct ≥ warnPct (or used up). */
    nearQuota: boolean;
    exhausted: boolean;
    topupBalance: number;
    topupsThisMonth: { count: number; credits: number; inr: number };
  };
  spend: { today: SpendView; week: SpendView; month: SpendView };
  /** This month, per area. */
  byArea: Record<UsageArea, SpendView>;
  /** This month Leadhood paid more to vendors than the credits it charged are worth. */
  lossMaking: boolean;
}

export interface TenantsUsageTrendPoint {
  day: string;
  calls: number;
  credits: number;
  revenueInr: number;
  costInr: number;
  marginInr: number;
}

export interface TenantsUsageReport {
  generatedAt: string;
  timezone: 'Asia/Kolkata';
  periods: {
    today: string;
    weekStart: string;
    monthStart: string;
    trendStart: string;
  };
  settings: {
    margin: number;
    usdInr: number;
    creditsPerRupee: number;
    warnPct: number;
    enabled: boolean;
  };
  rows: TenantUsageRow[];
  totals: {
    tenants: number;
    nearQuota: number;
    lossMaking: number;
    topupsThisMonth: { count: number; credits: number; inr: number };
    spend: { today: SpendView; week: SpendView; month: SpendView };
    byArea: Record<UsageArea, SpendView>;
  };
  trend: TenantsUsageTrendPoint[];
}

const areaSums = () =>
  Object.fromEntries(USAGE_AREAS.map((a) => [a, emptySums()])) as Record<
    UsageArea,
    SpendSums
  >;
const areaViews = (
  a: Record<UsageArea, SpendSums>,
  s: Pick<AiCreditsSettings, 'usdInr' | 'creditsPerRupee'>,
) =>
  Object.fromEntries(USAGE_AREAS.map((k) => [k, spendView(a[k], s)])) as Record<
    UsageArea,
    SpendView
  >;

/** The whole report from the grouped rows. Rows of orgs not in `orgs` are ignored. */
export function buildTenantsUsageReport(input: {
  settings: AiCreditsSettings;
  orgs: TenantUsageOrg[];
  days: UsageDayRow[];
  areas: UsageAreaRow[];
  topups: TopupMonthRow[];
  now?: Date;
}): TenantsUsageReport {
  const s = input.settings;
  const now = input.now ?? new Date();
  const p = istPeriods(now);
  const ids = new Set(input.orgs.map((o) => o.id));
  const per = new Map<
    string,
    {
      today: SpendSums;
      week: SpendSums;
      month: SpendSums;
      area: Record<UsageArea, SpendSums>;
    }
  >();
  const bucket = (org: string) => {
    let b = per.get(org);
    if (!b)
      per.set(
        org,
        (b = {
          today: emptySums(),
          week: emptySums(),
          month: emptySums(),
          area: areaSums(),
        }),
      );
    return b;
  };
  const trend = new Map(p.trendDays.map((d) => [d, emptySums()]));

  for (const r of input.days) {
    if (!ids.has(r.org) || r.day > p.today) continue;
    const b = bucket(r.org);
    if (r.day === p.today) addUsage(b.today, r);
    if (r.day >= p.weekStart) addUsage(b.week, r);
    if (r.day >= p.monthStart) addUsage(b.month, r);
    const t = trend.get(r.day);
    if (t) addUsage(t, r);
  }
  for (const r of input.areas) {
    if (!ids.has(r.org)) continue;
    addUsage(
      bucket(r.org).area[usageArea(r.operationType, r.provider, r.model)],
      r,
    );
  }
  const topupOf = new Map(input.topups.map((t) => [t.org, t]));

  const rows: TenantUsageRow[] = input.orgs.map((o) => {
    const b = per.get(o.id) ?? {
      today: emptySums(),
      week: emptySums(),
      month: emptySums(),
      area: areaSums(),
    };
    const byok = o.billedBy === 'byok' || o.billedBy === 'org';
    const unlimited = o.exempt || byok;
    const month = spendView(b.month, s);
    const tp = topupOf.get(o.id);
    const usedPct = unlimited
      ? null
      : o.credits.exhausted
        ? 100
        : Math.min(100, o.credits.usedPct);
    return {
      organizationId: o.id,
      name: o.name,
      slug: o.slug,
      plan: o.plan,
      status: o.status,
      billedBy: o.billedBy,
      exempt: o.exempt,
      byok,
      credits: {
        period: o.credits.period,
        resetsAt: o.credits.resetsAt,
        unlimited,
        quota: unlimited ? null : r2(o.credits.allowance),
        used: r2(o.credits.used),
        remaining: unlimited ? null : r2(o.credits.left),
        usedPct,
        nearQuota:
          !unlimited && (o.credits.exhausted || (usedPct ?? 0) >= s.warnPct),
        exhausted: !unlimited && o.credits.exhausted,
        topupBalance: r2(o.credits.topupLeft),
        topupsThisMonth: {
          count: tp?.count ?? 0,
          credits: r2(tp?.credits ?? 0),
          inr: Math.round(tp?.inr ?? 0),
        },
      },
      spend: {
        today: spendView(b.today, s),
        week: spendView(b.week, s),
        month,
      },
      byArea: areaViews(b.area, s),
      lossMaking: month.costInr > 0 && month.marginInr < 0,
    };
  });
  rows.sort(
    (a, b) =>
      b.spend.month.costUsd - a.spend.month.costUsd ||
      a.name.localeCompare(b.name),
  );

  const tot = {
    today: emptySums(),
    week: emptySums(),
    month: emptySums(),
    area: areaSums(),
  };
  for (const b of per.values()) {
    sumInto(tot.today, b.today);
    sumInto(tot.week, b.week);
    sumInto(tot.month, b.month);
    for (const a of USAGE_AREAS) sumInto(tot.area[a], b.area[a]);
  }
  const topupsThisMonth = rows.reduce(
    (acc, r) => ({
      count: acc.count + r.credits.topupsThisMonth.count,
      credits: r2(acc.credits + r.credits.topupsThisMonth.credits),
      inr: acc.inr + r.credits.topupsThisMonth.inr,
    }),
    { count: 0, credits: 0, inr: 0 },
  );

  return {
    generatedAt: now.toISOString(),
    timezone: 'Asia/Kolkata',
    periods: {
      today: p.today,
      weekStart: p.weekStart,
      monthStart: p.monthStart,
      trendStart: p.trendStart,
    },
    settings: {
      margin: s.margin,
      usdInr: s.usdInr,
      creditsPerRupee: s.creditsPerRupee,
      warnPct: s.warnPct,
      enabled: s.enabled,
    },
    rows,
    totals: {
      tenants: rows.length,
      nearQuota: rows.filter((r) => r.credits.nearQuota).length,
      lossMaking: rows.filter((r) => r.lossMaking).length,
      topupsThisMonth,
      spend: {
        today: spendView(tot.today, s),
        week: spendView(tot.week, s),
        month: spendView(tot.month, s),
      },
      byArea: areaViews(tot.area, s),
    },
    trend: p.trendDays.map((day) => {
      const v = spendView(trend.get(day)!, s);
      return {
        day,
        calls: v.calls,
        credits: v.credits,
        revenueInr: v.revenueInr,
        costInr: v.costInr,
        marginInr: v.marginInr,
      };
    }),
  };
}

export const TENANTS_USAGE_SORTS = [
  'cost',
  'margin',
  'credits',
  'used_pct',
  'name',
] as const;
export type TenantsUsageSort = (typeof TENANTS_USAGE_SORTS)[number];

export interface TenantsUsageFilter {
  plan?: CreditPlanKey | null;
  nearQuota?: boolean;
  lossMaking?: boolean;
  search?: string | null;
  sort?: TenantsUsageSort | null;
}

/** Rows that pass the filter, in the asked order (cost = this month's vendor cost, highest first). */
export function filterTenantsUsage(
  rows: TenantUsageRow[],
  f: TenantsUsageFilter = {},
): TenantUsageRow[] {
  const needle = String(f.search || '')
    .trim()
    .toLowerCase();
  const out = rows.filter((r) => {
    if (f.plan && r.plan !== f.plan) return false;
    if (f.nearQuota && !r.credits.nearQuota) return false;
    if (f.lossMaking && !r.lossMaking) return false;
    if (
      needle &&
      ![r.name, r.slug, r.organizationId].some((v) =>
        String(v ?? '')
          .toLowerCase()
          .includes(needle),
      )
    )
      return false;
    return true;
  });
  const by: Record<
    TenantsUsageSort,
    (a: TenantUsageRow, b: TenantUsageRow) => number
  > = {
    cost: (a, b) => b.spend.month.costUsd - a.spend.month.costUsd,
    margin: (a, b) => a.spend.month.marginInr - b.spend.month.marginInr,
    credits: (a, b) => b.spend.month.credits - a.spend.month.credits,
    used_pct: (a, b) => (b.credits.usedPct ?? -1) - (a.credits.usedPct ?? -1),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  return out.sort(
    (a, b) => by[f.sort ?? 'cost'](a, b) || a.name.localeCompare(b.name),
  );
}

const addViews = (a: SpendView, b: SpendView): SpendView => ({
  calls: a.calls + b.calls,
  credits: r2(a.credits + b.credits),
  revenueCredits: r2(a.revenueCredits + b.revenueCredits),
  revenueInr: r2(a.revenueInr + b.revenueInr),
  costUsd: r4(a.costUsd + b.costUsd),
  costInr: r2(a.costInr + b.costInr),
  marginInr: r2(a.marginInr + b.marginInr),
  ownKeyUsd: r4(a.ownKeyUsd + b.ownKeyUsd),
});
const zeroView = (): SpendView => ({
  calls: 0,
  credits: 0,
  revenueCredits: 0,
  revenueInr: 0,
  costUsd: 0,
  costInr: 0,
  marginInr: 0,
  ownKeyUsd: 0,
});

/** Totals of some rows (a filtered list): same shape as report.totals. */
export function tenantsUsageTotals(
  rows: TenantUsageRow[],
): TenantsUsageReport['totals'] {
  const spend = { today: zeroView(), week: zeroView(), month: zeroView() };
  const byArea = Object.fromEntries(
    USAGE_AREAS.map((a) => [a, zeroView()]),
  ) as Record<UsageArea, SpendView>;
  const topupsThisMonth = { count: 0, credits: 0, inr: 0 };
  for (const r of rows) {
    spend.today = addViews(spend.today, r.spend.today);
    spend.week = addViews(spend.week, r.spend.week);
    spend.month = addViews(spend.month, r.spend.month);
    for (const a of USAGE_AREAS) byArea[a] = addViews(byArea[a], r.byArea[a]);
    topupsThisMonth.count += r.credits.topupsThisMonth.count;
    topupsThisMonth.credits = r2(
      topupsThisMonth.credits + r.credits.topupsThisMonth.credits,
    );
    topupsThisMonth.inr += r.credits.topupsThisMonth.inr;
  }
  return {
    tenants: rows.length,
    nearQuota: rows.filter((r) => r.credits.nearQuota).length,
    lossMaking: rows.filter((r) => r.lossMaking).length,
    topupsThisMonth,
    spend,
    byArea,
  };
}

const csvCell = (v: string | number | boolean | null | undefined) => {
  const t = v === null || v === undefined ? '' : String(v);
  // Quote, and stop spreadsheet formulas in names (=, +, -, @ at the start).
  const safe = /^[=+\-@]/.test(t) && !/^-?\d/.test(t) ? `'${t}` : t;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** CSV: one row per workspace, then the totals row. Money in ₹ unless the column says usd. */
export function tenantsUsageCsv(
  report: TenantsUsageReport,
  rows: TenantUsageRow[] = report.rows,
): string {
  const periodCols = ['today', 'week', 'month'].flatMap((p) => [
    `${p}_credits`,
    `${p}_revenue_inr`,
    `${p}_cost_usd`,
    `${p}_cost_inr`,
    `${p}_margin_inr`,
  ]);
  const areaCols = USAGE_AREAS.flatMap((a) => [
    `month_${a}_credits`,
    `month_${a}_cost_inr`,
  ]);
  const header = [
    'organization',
    'organization_id',
    'plan',
    'status',
    'exempt',
    'own_key',
    'credit_period',
    'quota',
    'used',
    'remaining',
    'used_pct',
    'near_quota',
    'topup_balance',
    'topups_this_month',
    'topups_this_month_inr',
    ...periodCols,
    'month_calls',
    'month_own_key_usd',
    'loss_making',
    ...areaCols,
  ];
  const spendCells = (sp: {
    today: SpendView;
    week: SpendView;
    month: SpendView;
  }) =>
    (['today', 'week', 'month'] as const).flatMap((k) => [
      sp[k].credits,
      sp[k].revenueInr,
      sp[k].costUsd,
      sp[k].costInr,
      sp[k].marginInr,
    ]);
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.name,
        r.organizationId,
        r.plan,
        r.status,
        r.exempt ? 'yes' : 'no',
        r.byok ? 'yes' : 'no',
        r.credits.period,
        r.credits.unlimited ? 'unlimited' : r.credits.quota,
        r.credits.used,
        r.credits.unlimited ? 'unlimited' : r.credits.remaining,
        r.credits.usedPct ?? '',
        r.credits.nearQuota ? 'yes' : 'no',
        r.credits.topupBalance,
        r.credits.topupsThisMonth.count,
        r.credits.topupsThisMonth.inr,
        ...spendCells(r.spend),
        r.spend.month.calls,
        r.spend.month.ownKeyUsd,
        r.lossMaking ? 'yes' : 'no',
        ...USAGE_AREAS.flatMap((a) => [
          r.byArea[a].credits,
          r.byArea[a].costInr,
        ]),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  const t = rows === report.rows ? report.totals : tenantsUsageTotals(rows);
  lines.push(
    [
      'TOTAL',
      '',
      '',
      `${rows.length} workspaces`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      `${t.nearQuota} near quota`,
      '',
      t.topupsThisMonth.count,
      t.topupsThisMonth.inr,
      ...spendCells(t.spend),
      t.spend.month.calls,
      t.spend.month.ownKeyUsd,
      `${t.lossMaking} loss-making`,
      ...USAGE_AREAS.flatMap((a) => [t.byArea[a].credits, t.byArea[a].costInr]),
    ]
      .map(csvCell)
      .join(','),
  );
  return lines.join('\n') + '\n';
}
