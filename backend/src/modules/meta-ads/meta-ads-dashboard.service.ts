import { Injectable } from '@nestjs/common';
import { and, desc, eq, gte, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { funnelCte } from '../leads/lead-funnel.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  metaAdAttributions,
  metaAdInsightsDaily,
  metaAdsConnections,
  metaCapiEvents,
} from '../../core/database/schema/meta_ads.js';
import { currencyCode } from './meta-capi.util.js';
import {
  leadStages,
  leads,
} from '../../core/database/schema/leads.js';

export const META_STAGE_UNMATCHED = '__unmatched__';
export const META_STAGE_NO_STAGE = '__no_stage__';

export type MetaAdsStageCount = {
  stageId: string;
  stageName: string;
  color: string | null;
  kind: string | null;
  count: number;
};

export type MetaAdsBuyingScore = {
  none: number;
  low: number;
  mid: number;
  high: number;
};

/** §10bu: what the ad's leads went on to do, and what each step cost. */
export type MetaAdsFunnel = {
  qualified: number;
  visited: number;
  visits: number;
  won: number;
  saleValue: number;
  costPerQualified: number | null;
  costPerVisit: number | null;
  costPerSale: number | null;
};

const emptyFunnel = (): MetaAdsFunnel => ({
  qualified: 0,
  visited: 0,
  visits: 0,
  won: 0,
  saleValue: 0,
  costPerQualified: null,
  costPerVisit: null,
  costPerSale: null,
});

function withCosts(f: MetaAdsFunnel, spend: number): MetaAdsFunnel {
  return {
    ...f,
    costPerQualified: f.qualified > 0 ? spend / f.qualified : null,
    costPerVisit: f.visited > 0 ? spend / f.visited : null,
    costPerSale: f.won > 0 ? spend / f.won : null,
  };
}

/**
 * Meta 360 WS3: money the ad's leads brought in. An order = an accepted (or paid) proforma invoice;
 * a won lead without a PI counts with the sale value typed on the lead. `revenue` and ROAS are in
 * the ad account's currency (what spend is in); orders in another currency are listed apart.
 */
export type MetaAdsRevenue = {
  currency: string;
  orders: number;
  revenue: number;
  received: number;
  /** revenue / spend. */
  roas: number | null;
  /** received / spend. */
  paidRoas: number | null;
  /** Average days from the ad lead to its order. */
  avgDaysToOrder: number | null;
  otherCurrencies: Array<{ currency: string; orders: number; revenue: number; received: number }>;
};

type RevenueAcc = MetaAdsRevenue & { daysSum: number; daysN: number };

const emptyRevenue = (currency: string): MetaAdsRevenue => ({
  currency,
  orders: 0,
  revenue: 0,
  received: 0,
  roas: null,
  paidRoas: null,
  avgDaysToOrder: null,
  otherCurrencies: [],
});

/** One revenue row per object and currency → totals in the account currency, the rest apart. */
export function foldRevenue(
  rows: Array<{
    objectId: string;
    currency: string | null;
    orders: number;
    revenue: number;
    received: number;
    daysSum: number;
    daysN: number;
  }>,
  accountCurrency: string,
): Map<string, MetaAdsRevenue> {
  const acc = new Map<string, RevenueAcc>();
  for (const r of rows) {
    const cur = acc.get(r.objectId) || { ...emptyRevenue(accountCurrency), daysSum: 0, daysN: 0 };
    const currency = currencyCode(r.currency) || accountCurrency;
    if (currency === accountCurrency) {
      cur.orders += r.orders;
      cur.revenue += r.revenue;
      cur.received += r.received;
    } else {
      const other = cur.otherCurrencies.find((o) => o.currency === currency);
      if (other) {
        other.orders += r.orders;
        other.revenue += r.revenue;
        other.received += r.received;
      } else {
        cur.otherCurrencies.push({ currency, orders: r.orders, revenue: r.revenue, received: r.received });
      }
    }
    cur.daysSum += r.daysSum;
    cur.daysN += r.daysN;
    acc.set(r.objectId, cur);
  }
  const out = new Map<string, MetaAdsRevenue>();
  for (const [id, a] of acc) {
    const { daysSum, daysN, ...rest } = a;
    out.set(id, { ...rest, avgDaysToOrder: daysN > 0 ? Math.round((daysSum / daysN) * 10) / 10 : null });
  }
  return out;
}

export function withRoas(r: MetaAdsRevenue, spend: number): MetaAdsRevenue {
  const ratio = (v: number) => (spend > 0 && v > 0 ? Math.round((v / spend) * 100) / 100 : null);
  return { ...r, roas: ratio(r.revenue), paidRoas: ratio(r.received) };
}

export type MetaAdsLevel = 'campaign' | 'adset' | 'ad';

export type MetaAdsDashboardRow = {
  objectId: string;
  objectName: string | null;
  leads: number;
  matchedLeads: number;
  spend: number;
  impressions: number;
  clicks: number;
  cpl: number | null;
  funnel: MetaAdsFunnel;
  revenue: MetaAdsRevenue;
  stages: MetaAdsStageCount[];
  buyingScore: MetaAdsBuyingScore;
};

export type MetaAdsAttributionItem = {
  attributionId: string;
  adId: string | null;
  adName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  metaLeadId: string | null;
  createdTime: string | null;
  phone: string | null;
  matched: boolean;
  leadId: string | null;
  leadName: string | null;
  leadPhone: string | null;
  stageId: string | null;
  stageName: string | null;
  stageKind: 'open' | 'won' | 'lost' | 'future' | null;
  stageColor: string | null;
  buyingSignals: number | null;
  conversationId: string | null;
};

const emptyBuyingScore = (): MetaAdsBuyingScore => ({
  none: 0,
  low: 0,
  mid: 0,
  high: 0,
});

function buyingScoreBandSql() {
  return sql<string>`
    case
      when ${metaAdAttributions.leadId} is null then 'none'
      when ${leads.aiMemory}->>'buying_signals' is null
        or ${leads.aiMemory}->>'buying_signals' = '' then 'none'
      when (${leads.aiMemory}->>'buying_signals')::numeric <= 30 then 'low'
      when (${leads.aiMemory}->>'buying_signals')::numeric <= 60 then 'mid'
      else 'high'
    end
  `;
}

function sortStages(stages: MetaAdsStageCount[]): MetaAdsStageCount[] {
  return [...stages].sort((a, b) => {
    if (a.stageId === META_STAGE_UNMATCHED) return 1;
    if (b.stageId === META_STAGE_UNMATCHED) return -1;
    if (a.stageId === META_STAGE_NO_STAGE) return 1;
    if (b.stageId === META_STAGE_NO_STAGE) return -1;
    return b.count - a.count;
  });
}

@Injectable()
export class MetaAdsDashboardService {
  constructor(private readonly db: DatabaseService) {}

  async getDashboard(
    organizationId: string,
    from: Date,
    to: Date,
    calendarFrom?: string,
    calendarTo?: string,
  ): Promise<{
    summary: {
      leads: number;
      matchedLeads: number;
      spend: number;
      impressions: number;
      clicks: number;
      cpl: number | null;
      funnel: MetaAdsFunnel;
      revenue: MetaAdsRevenue;
      stages: MetaAdsStageCount[];
      buyingScore: MetaAdsBuyingScore;
    };
    byCampaign: MetaAdsDashboardRow[];
    byAdset: MetaAdsDashboardRow[];
    byAd: MetaAdsDashboardRow[];
  }> {
    const fromDate = calendarFrom || from.toISOString().slice(0, 10);
    const toDate = calendarTo || to.toISOString().slice(0, 10);

    const [summaryRow] = await this.db.db
      .select({
        leads: sql<number>`count(*)::int`,
        matchedLeads: sql<number>`count(*) filter (where ${metaAdAttributions.leadId} is not null)::int`,
      })
      .from(metaAdAttributions)
      .where(
        and(
          eq(metaAdAttributions.organizationId, organizationId),
          gte(metaAdAttributions.createdTime, from),
          lte(metaAdAttributions.createdTime, to),
        ),
      );

    const [spendRow] = await this.db.db
      .select({
        spend: sql<string>`coalesce(sum(${metaAdInsightsDaily.spend}::numeric), 0)::text`,
        impressions: sql<number>`coalesce(sum(${metaAdInsightsDaily.impressions}), 0)::int`,
        clicks: sql<number>`coalesce(sum(${metaAdInsightsDaily.clicks}), 0)::int`,
      })
      .from(metaAdInsightsDaily)
      .where(
        and(
          eq(metaAdInsightsDaily.organizationId, organizationId),
          eq(metaAdInsightsDaily.level, 'campaign'),
          gte(metaAdInsightsDaily.date, fromDate),
          lte(metaAdInsightsDaily.date, toDate),
        ),
      );

    const spend = Number(spendRow?.spend || 0);
    const leadsCount = Number(summaryRow?.leads || 0);
    const matchedLeads = Number(summaryRow?.matchedLeads || 0);

    const qualitySummary = await this.computeQualitySummary(
      organizationId,
      from,
      to,
    );

    const accountCurrency = await this.accountCurrency(organizationId);
    const byCampaign = await this.aggregateByLevel(
      organizationId,
      from,
      to,
      fromDate,
      toDate,
      'campaign',
      accountCurrency,
    );
    const byAdset = await this.aggregateByLevel(
      organizationId,
      from,
      to,
      fromDate,
      toDate,
      'adset',
      accountCurrency,
    );
    const byAd = await this.aggregateByLevel(
      organizationId,
      from,
      to,
      fromDate,
      toDate,
      'ad',
      accountCurrency,
    );
    const accountRevenue = await this.revenueByObject(
      organizationId,
      from,
      to,
      'all',
      accountCurrency,
    );

    const accountFunnel = await this.funnelByObject(
      organizationId,
      from,
      to,
      'all',
    );

    return {
      summary: {
        leads: leadsCount,
        matchedLeads,
        spend,
        impressions: Number(spendRow?.impressions || 0),
        clicks: Number(spendRow?.clicks || 0),
        cpl: leadsCount > 0 ? spend / leadsCount : null,
        funnel: withCosts(accountFunnel.get('all') || emptyFunnel(), spend),
        revenue: withRoas(accountRevenue.get('all') || emptyRevenue(accountCurrency), spend),
        stages: qualitySummary.stages,
        buyingScore: qualitySummary.buyingScore,
      },
      byCampaign,
      byAdset,
      byAd,
    };
  }

  /** Currency of spend: the ad account's (saved at sync), else the saved CAPI currency, else INR. */
  private async accountCurrency(organizationId: string): Promise<string> {
    const [conn] = await this.db.db
      .select({ metadata: metaAdsConnections.metadata })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const m = (conn?.metadata || {}) as Record<string, any>;
    return currencyCode(m.adAccountCurrency) || currencyCode(m.capi?.currency) || 'INR';
  }

  /**
   * One lead's ad source: every ad / form the lead came from (newest first) and the Conversions
   * API events sent to Meta for it. Empty lists when the lead did not come from Meta.
   */
  async getLeadAdSource(organizationId: string, leadId: string) {
    const attributions = await this.db.db
      .select({
        id: metaAdAttributions.id,
        source: metaAdAttributions.source,
        campaignId: metaAdAttributions.campaignId,
        campaignName: metaAdAttributions.campaignName,
        adsetId: metaAdAttributions.adsetId,
        adsetName: metaAdAttributions.adsetName,
        adId: metaAdAttributions.adId,
        adName: metaAdAttributions.adName,
        formId: metaAdAttributions.formId,
        createdTime: metaAdAttributions.createdTime,
        createdAt: metaAdAttributions.createdAt,
        ingestStatus: metaAdAttributions.ingestStatus,
        autoReplyStatus: metaAdAttributions.autoReplyStatus,
      })
      .from(metaAdAttributions)
      .where(
        and(
          eq(metaAdAttributions.organizationId, organizationId),
          eq(metaAdAttributions.leadId, leadId),
        ),
      )
      .orderBy(desc(sql`coalesce(${metaAdAttributions.createdTime}, ${metaAdAttributions.createdAt})`))
      .limit(10);

    const events = await this.db.db
      .select({
        id: metaCapiEvents.id,
        channel: metaCapiEvents.channel,
        eventName: metaCapiEvents.eventName,
        eventTime: metaCapiEvents.eventTime,
        value: metaCapiEvents.value,
        currency: metaCapiEvents.currency,
        status: metaCapiEvents.status,
        error: metaCapiEvents.error,
        sentAt: metaCapiEvents.sentAt,
      })
      .from(metaCapiEvents)
      .where(
        and(
          eq(metaCapiEvents.organizationId, organizationId),
          eq(metaCapiEvents.leadId, leadId),
        ),
      )
      .orderBy(desc(metaCapiEvents.eventTime))
      .limit(50);

    return {
      leadId,
      attributions: attributions.map(({ createdTime, createdAt, ...a }) => ({
        ...a,
        at: (createdTime ?? createdAt)?.toISOString() ?? null,
      })),
      capiEvents: events.map((e) => ({
        ...e,
        value: e.value === null ? null : Number(e.value),
        eventTime: e.eventTime?.toISOString() ?? null,
        sentAt: e.sentAt?.toISOString() ?? null,
      })),
    };
  }

  async getAttributions(
    organizationId: string,
    opts: {
      level: MetaAdsLevel;
      objectId: string;
      from: Date;
      to: Date;
      page: number;
      limit: number;
      stageId?: string;
      scoreBand?: string;
    },
  ) {
    const {
      level,
      objectId,
      from,
      to,
      page,
      limit,
      stageId,
      scoreBand,
    } = opts;
    const idCol =
      level === 'campaign'
        ? metaAdAttributions.campaignId
        : level === 'adset'
          ? metaAdAttributions.adsetId
          : metaAdAttributions.adId;
    const nameCol =
      level === 'campaign'
        ? metaAdAttributions.campaignName
        : level === 'adset'
          ? metaAdAttributions.adsetName
          : metaAdAttributions.adName;

    const conditions: SQL[] = [
      eq(metaAdAttributions.organizationId, organizationId),
      gte(metaAdAttributions.createdTime, from),
      lte(metaAdAttributions.createdTime, to),
    ];
    if (objectId !== '__all__') {
      conditions.push(
        objectId === 'unknown' ? sql`${idCol} is null` : eq(idCol, objectId),
      );
    }

    if (stageId === META_STAGE_UNMATCHED) {
      conditions.push(isNull(metaAdAttributions.leadId));
    } else if (stageId === META_STAGE_NO_STAGE) {
      conditions.push(
        sql`${metaAdAttributions.leadId} is not null and ${leads.stageId} is null`,
      );
    } else if (stageId) {
      conditions.push(eq(leads.stageId, stageId));
    }

    if (scoreBand) {
      conditions.push(sql`${buyingScoreBandSql()} = ${scoreBand}`);
    }

    const baseWhere = and(...conditions);

    const objectScope: SQL[] = [
      eq(metaAdAttributions.organizationId, organizationId),
      gte(metaAdAttributions.createdTime, from),
      lte(metaAdAttributions.createdTime, to),
    ];
    if (objectId !== '__all__') {
      objectScope.push(
        objectId === 'unknown' ? sql`${idCol} is null` : eq(idCol, objectId),
      );
    }

    const [nameRow] =
      objectId === '__all__'
        ? [{ objectName: 'All ads' as string | null }]
        : await this.db.db
            .select({ objectName: sql<string | null>`max(${nameCol})` })
            .from(metaAdAttributions)
            .where(and(...objectScope));

    const objectWhere = and(...objectScope);
    const quality = await this.computeQualitySummary(
      organizationId,
      from,
      to,
      objectWhere,
    );

    const [totalRow] = await this.db.db
      .select({ total: sql<number>`count(*)::int` })
      .from(metaAdAttributions)
      .leftJoin(leads, eq(leads.id, metaAdAttributions.leadId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(baseWhere);

    const total = Number(totalRow?.total || 0);
    const offset = (page - 1) * limit;

    const rows = await this.db.db
      .select({
        attributionId: metaAdAttributions.id,
        adId: metaAdAttributions.adId,
        adName: metaAdAttributions.adName,
        campaignId: metaAdAttributions.campaignId,
        campaignName: metaAdAttributions.campaignName,
        adsetId: metaAdAttributions.adsetId,
        adsetName: metaAdAttributions.adsetName,
        metaLeadId: metaAdAttributions.metaLeadId,
        createdTime: metaAdAttributions.createdTime,
        phone: metaAdAttributions.phone,
        leadId: metaAdAttributions.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        stageId: leads.stageId,
        stageName: leadStages.name,
        stageKind: leadStages.kind,
        stageColor: leadStages.color,
        aiMemory: leads.aiMemory,
        conversationId: leads.conversationId,
      })
      .from(metaAdAttributions)
      .leftJoin(leads, eq(leads.id, metaAdAttributions.leadId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(baseWhere)
      .orderBy(desc(metaAdAttributions.createdTime))
      .limit(limit)
      .offset(offset);

    const items: MetaAdsAttributionItem[] = rows.map((row) => {
      const buyingRaw = row.aiMemory?.buying_signals;
      const buyingSignals =
        typeof buyingRaw === 'number' && Number.isFinite(buyingRaw)
          ? buyingRaw
          : null;

      return {
        attributionId: row.attributionId,
        adId: row.adId,
        adName: row.adName,
        campaignId: row.campaignId,
        campaignName: row.campaignName,
        adsetId: row.adsetId,
        adsetName: row.adsetName,
        metaLeadId: row.metaLeadId,
        createdTime: row.createdTime ? row.createdTime.toISOString() : null,
        phone: row.phone,
        matched: !!row.leadId,
        leadId: row.leadId,
        leadName: row.leadName,
        leadPhone: row.leadPhone,
        stageId: row.stageId,
        stageName: row.stageName,
        stageKind: row.stageKind ?? null,
        stageColor: row.stageColor,
        buyingSignals,
        conversationId: row.conversationId,
      };
    });

    const matched = quality.stages
      .filter((s) => s.stageId !== META_STAGE_UNMATCHED)
      .reduce((sum, s) => sum + s.count, 0);
    const unmatched =
      quality.stages.find((s) => s.stageId === META_STAGE_UNMATCHED)?.count ||
      0;

    return {
      objectId,
      objectName: nameRow?.objectName || null,
      level,
      summary: {
        total: matched + unmatched,
        matched,
        unmatched,
        stages: quality.stages,
        buyingScore: quality.buyingScore,
      },
      filters: { stageId: stageId || null, scoreBand: scoreBand || null },
      items,
      page,
      limit,
      total,
    };
  }

  private async computeQualitySummary(
    organizationId: string,
    from: Date,
    to: Date,
    extraWhere?: SQL,
  ): Promise<{
    stages: MetaAdsStageCount[];
    buyingScore: MetaAdsBuyingScore;
  }> {
    const conditions: SQL[] = [
      eq(metaAdAttributions.organizationId, organizationId),
      gte(metaAdAttributions.createdTime, from),
      lte(metaAdAttributions.createdTime, to),
    ];
    if (extraWhere) conditions.push(extraWhere);

    const stageRows = await this.db.db
      .select({
        stageId: sql<string>`
          case
            when ${metaAdAttributions.leadId} is null then '__unmatched__'
            when ${leads.stageId} is null then '__no_stage__'
            else ${leads.stageId}::text
          end
        `,
        stageName: sql<string>`
          case
            when ${metaAdAttributions.leadId} is null then 'Not in Leadhood'
            when ${leads.stageId} is null then 'No stage'
            else coalesce(${leadStages.name}, 'Unknown')
          end
        `,
        color: leadStages.color,
        kind: leadStages.kind,
        count: sql<number>`count(*)::int`,
      })
      .from(metaAdAttributions)
      .leftJoin(leads, eq(leads.id, metaAdAttributions.leadId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(and(...conditions))
      .groupBy(
        sql`
          case
            when ${metaAdAttributions.leadId} is null then '__unmatched__'
            when ${leads.stageId} is null then '__no_stage__'
            else ${leads.stageId}::text
          end
        `,
        sql`
          case
            when ${metaAdAttributions.leadId} is null then 'Not in Leadhood'
            when ${leads.stageId} is null then 'No stage'
            else coalesce(${leadStages.name}, 'Unknown')
          end
        `,
        leadStages.color,
        leadStages.kind,
      );

    const bandRows = await this.db.db
      .select({
        scoreBand: buyingScoreBandSql(),
      })
      .from(metaAdAttributions)
      .leftJoin(leads, eq(leads.id, metaAdAttributions.leadId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(and(...conditions));

    const buyingScore = emptyBuyingScore();
    for (const row of bandRows) {
      const s = row.scoreBand as keyof MetaAdsBuyingScore;
      if (s in buyingScore) buyingScore[s] += 1;
    }

    const stages: MetaAdsStageCount[] = stageRows.map((r) => ({
      stageId: r.stageId,
      stageName: r.stageName,
      color: r.color,
      kind: r.kind,
      count: Number(r.count || 0),
    }));

    return {
      stages: sortStages(stages),
      buyingScore,
    };
  }

  private async aggregateByLevel(
    organizationId: string,
    from: Date,
    to: Date,
    fromDate: string,
    toDate: string,
    level: MetaAdsLevel,
    accountCurrency: string,
  ): Promise<MetaAdsDashboardRow[]> {
    const idCol =
      level === 'campaign'
        ? metaAdAttributions.campaignId
        : level === 'adset'
          ? metaAdAttributions.adsetId
          : metaAdAttributions.adId;
    const nameCol =
      level === 'campaign'
        ? metaAdAttributions.campaignName
        : level === 'adset'
          ? metaAdAttributions.adsetName
          : metaAdAttributions.adName;

    const leadRows = await this.db.db
      .select({
        objectId: sql<string>`coalesce(${idCol}, 'unknown')`,
        objectName: sql<string | null>`max(${nameCol})`,
        leads: sql<number>`count(*)::int`,
        matchedLeads: sql<number>`count(*) filter (where ${metaAdAttributions.leadId} is not null)::int`,
        scoreNone: sql<number>`count(*) filter (where ${metaAdAttributions.leadId} is null or ${leads.aiMemory}->>'buying_signals' is null or ${leads.aiMemory}->>'buying_signals' = '')::int`,
        scoreLow: sql<number>`count(*) filter (where ${metaAdAttributions.leadId} is not null and ${leads.aiMemory}->>'buying_signals' is not null and ${leads.aiMemory}->>'buying_signals' != '' and (${leads.aiMemory}->>'buying_signals')::numeric <= 30)::int`,
        scoreMid: sql<number>`count(*) filter (where ${metaAdAttributions.leadId} is not null and ${leads.aiMemory}->>'buying_signals' is not null and ${leads.aiMemory}->>'buying_signals' != '' and (${leads.aiMemory}->>'buying_signals')::numeric > 30 and (${leads.aiMemory}->>'buying_signals')::numeric <= 60)::int`,
        scoreHigh: sql<number>`count(*) filter (where ${metaAdAttributions.leadId} is not null and ${leads.aiMemory}->>'buying_signals' is not null and ${leads.aiMemory}->>'buying_signals' != '' and (${leads.aiMemory}->>'buying_signals')::numeric > 60)::int`,
      })
      .from(metaAdAttributions)
      .leftJoin(leads, eq(leads.id, metaAdAttributions.leadId))
      .where(
        and(
          eq(metaAdAttributions.organizationId, organizationId),
          gte(metaAdAttributions.createdTime, from),
          lte(metaAdAttributions.createdTime, to),
        ),
      )
      .groupBy(sql`coalesce(${idCol}, 'unknown')`);

    const stageBreakdown = await this.db.db
      .select({
        objectId: sql<string>`coalesce(${idCol}, 'unknown')`,
        stageId: sql<string>`
          case
            when ${metaAdAttributions.leadId} is null then '__unmatched__'
            when ${leads.stageId} is null then '__no_stage__'
            else ${leads.stageId}::text
          end
        `,
        stageName: sql<string>`
          case
            when ${metaAdAttributions.leadId} is null then 'Not in Leadhood'
            when ${leads.stageId} is null then 'No stage'
            else coalesce(${leadStages.name}, 'Unknown')
          end
        `,
        color: leadStages.color,
        kind: leadStages.kind,
        count: sql<number>`count(*)::int`,
      })
      .from(metaAdAttributions)
      .leftJoin(leads, eq(leads.id, metaAdAttributions.leadId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(
        and(
          eq(metaAdAttributions.organizationId, organizationId),
          gte(metaAdAttributions.createdTime, from),
          lte(metaAdAttributions.createdTime, to),
        ),
      )
      .groupBy(
        sql`coalesce(${idCol}, 'unknown')`,
        sql`
          case
            when ${metaAdAttributions.leadId} is null then '__unmatched__'
            when ${leads.stageId} is null then '__no_stage__'
            else ${leads.stageId}::text
          end
        `,
        sql`
          case
            when ${metaAdAttributions.leadId} is null then 'Not in Leadhood'
            when ${leads.stageId} is null then 'No stage'
            else coalesce(${leadStages.name}, 'Unknown')
          end
        `,
        leadStages.color,
        leadStages.kind,
      );

    const spendRows = await this.db.db
      .select({
        objectId: metaAdInsightsDaily.objectId,
        objectName: sql<string | null>`max(${metaAdInsightsDaily.objectName})`,
        spend: sql<string>`coalesce(sum(${metaAdInsightsDaily.spend}::numeric), 0)::text`,
        impressions: sql<number>`coalesce(sum(${metaAdInsightsDaily.impressions}), 0)::int`,
        clicks: sql<number>`coalesce(sum(${metaAdInsightsDaily.clicks}), 0)::int`,
      })
      .from(metaAdInsightsDaily)
      .where(
        and(
          eq(metaAdInsightsDaily.organizationId, organizationId),
          eq(metaAdInsightsDaily.level, level),
          gte(metaAdInsightsDaily.date, fromDate),
          lte(metaAdInsightsDaily.date, toDate),
        ),
      )
      .groupBy(metaAdInsightsDaily.objectId);

    const stagesByObject = new Map<string, MetaAdsStageCount[]>();
    for (const row of stageBreakdown) {
      const list = stagesByObject.get(row.objectId) || [];
      list.push({
        stageId: row.stageId,
        stageName: row.stageName,
        color: row.color,
        kind: row.kind,
        count: Number(row.count || 0),
      });
      stagesByObject.set(row.objectId, list);
    }

    const map = new Map<string, MetaAdsDashboardRow>();

    for (const row of leadRows) {
      const objectId = row.objectId || 'unknown';
      map.set(objectId, {
        objectId,
        objectName: row.objectName,
        leads: Number(row.leads || 0),
        matchedLeads: Number(row.matchedLeads || 0),
        spend: 0,
        impressions: 0,
        clicks: 0,
        cpl: null,
        funnel: emptyFunnel(),
        revenue: emptyRevenue(accountCurrency),
        stages: sortStages(stagesByObject.get(objectId) || []),
        buyingScore: {
          none: Number(row.scoreNone || 0),
          low: Number(row.scoreLow || 0),
          mid: Number(row.scoreMid || 0),
          high: Number(row.scoreHigh || 0),
        },
      });
    }

    for (const row of spendRows) {
      const existing = map.get(row.objectId) || {
        objectId: row.objectId,
        objectName: row.objectName,
        leads: 0,
        matchedLeads: 0,
        spend: 0,
        impressions: 0,
        clicks: 0,
        cpl: null,
        funnel: emptyFunnel(),
        revenue: emptyRevenue(accountCurrency),
        stages: [],
        buyingScore: emptyBuyingScore(),
      };
      existing.spend = Number(row.spend || 0);
      existing.impressions = Number(row.impressions || 0);
      existing.clicks = Number(row.clicks || 0);
      if (!existing.objectName && row.objectName) {
        existing.objectName = row.objectName;
      }
      map.set(row.objectId, existing);
    }

    const funnels = await this.funnelByObject(organizationId, from, to, level);
    const revenues = await this.revenueByObject(organizationId, from, to, level, accountCurrency);
    const rows = [...map.values()].map((r) => ({
      ...r,
      cpl: r.leads > 0 ? r.spend / r.leads : null,
      funnel: withCosts(funnels.get(r.objectId) || emptyFunnel(), r.spend),
      revenue: withRoas(revenues.get(r.objectId) || emptyRevenue(accountCurrency), r.spend),
    }));

    rows.sort((a, b) => b.leads - a.leads || b.spend - a.spend);
    return rows;
  }

  /**
   * §10bu: how far the ad leads of the period got — qualified / visited / won and sale value — per
   * campaign or ad ('all' = whole account). A lead counts once per object even with several form fills.
   * Milestones come from LeadFunnelService's definitions (stage flags, visits, won purchases).
   */
  private async funnelByObject(
    organizationId: string,
    from: Date,
    to: Date,
    level: MetaAdsLevel | 'all',
  ): Promise<Map<string, MetaAdsFunnel>> {
    const objectExpr = objectExprOf(level);
    const result = await this.db.db.execute(sql`
      ${funnelCte(organizationId)},
      pairs as (
        select distinct ${objectExpr} as object_id, a.lead_id
        from meta_ad_attributions a
        where a.organization_id = ${organizationId}
          and a.lead_id is not null
          and a.created_time >= ${from.toISOString()}::timestamptz
          and a.created_time <= ${to.toISOString()}::timestamptz
      )
      select p.object_id,
        count(*) filter (where f.qualified_at is not null)::int as qualified,
        count(*) filter (where f.first_visit_at is not null)::int as visited,
        coalesce(sum(f.visit_count), 0)::int as visits,
        count(*) filter (where f.won_at is not null)::int as won,
        coalesce(sum(f.sale_value), 0)::float8 as sale_value
      from pairs p join funnel f on f.lead_id = p.lead_id
      group by p.object_id`);
    const map = new Map<string, MetaAdsFunnel>();
    for (const r of result as unknown as Array<Record<string, unknown>>) {
      map.set(String(r.object_id), {
        ...emptyFunnel(),
        qualified: Number(r.qualified || 0),
        visited: Number(r.visited || 0),
        visits: Number(r.visits || 0),
        won: Number(r.won || 0),
        saleValue: Number(r.sale_value || 0),
      });
    }
    return map;
  }

  /**
   * Meta 360 WS3: order value of the period's ad leads per campaign / ad set / ad ('all' = account).
   * - An order is the live version of a proforma invoice that was accepted or got money; its value
   *   is the PI total once accepted or fully paid, else what was received so far.
   * - A won lead without such a PI counts with the sale value on the lead (ad account currency).
   * Days to order = from the lead's first ad touch on that object to the accept / win.
   */
  private async revenueByObject(
    organizationId: string,
    from: Date,
    to: Date,
    level: MetaAdsLevel | 'all',
    accountCurrency: string,
  ): Promise<Map<string, MetaAdsRevenue>> {
    const result = await this.db.db.execute(sql`
      ${funnelCte(organizationId)},
      pairs as (
        select ${objectExprOf(level)} as object_id, a.lead_id, min(a.created_time) as lead_at
        from meta_ad_attributions a
        where a.organization_id = ${organizationId}
          and a.lead_id is not null
          and a.created_time >= ${from.toISOString()}::timestamptz
          and a.created_time <= ${to.toISOString()}::timestamptz
        group by 1, 2
      ),
      orders as (
        select p.lead_id, p.currency,
          (case when p.accepted_at is not null or p.received_total >= p.grand_total
            then p.grand_total else p.received_total end)::float8 as total,
          p.received_total::float8 as received,
          coalesce(p.accepted_at, (select max(pp.created_at) from proforma_payments pp
            where pp.proforma_id = p.id and pp.deleted_at is null)) as order_at
        from proforma_invoices p
        where p.organization_id = ${organizationId} and p.kind = 'proforma'
          and p.deleted_at is null and p.lead_id is not null
          and p.status not in ('draft', 'pending_approval', 'cancelled', 'revised', 'rejected')
          and (p.accepted_at is not null or p.received_total > 0)
      )
      select p.object_id, o.currency, count(*)::int as orders,
        coalesce(sum(o.total), 0)::float8 as revenue,
        coalesce(sum(o.received), 0)::float8 as received,
        coalesce(sum(extract(epoch from (o.order_at - p.lead_at)) / 86400.0)
          filter (where o.order_at >= p.lead_at), 0)::float8 as days_sum,
        count(*) filter (where o.order_at >= p.lead_at)::int as days_n
      from pairs p join orders o on o.lead_id = p.lead_id
      group by p.object_id, o.currency
      union all
      select p.object_id, null as currency, count(*)::int as orders,
        coalesce(sum(f.sale_value), 0)::float8 as revenue,
        coalesce(sum(f.sale_value), 0)::float8 as received,
        coalesce(sum(extract(epoch from (f.won_at - p.lead_at)) / 86400.0)
          filter (where f.won_at >= p.lead_at), 0)::float8 as days_sum,
        count(*) filter (where f.won_at >= p.lead_at)::int as days_n
      from pairs p join funnel f on f.lead_id = p.lead_id
      where f.won_at is not null and coalesce(f.sale_value, 0) > 0
        and not exists (select 1 from orders o where o.lead_id = p.lead_id)
      group by p.object_id`);
    return foldRevenue(
      (result as unknown as Array<Record<string, unknown>>).map((r) => ({
        objectId: String(r.object_id),
        currency: (r.currency as string) || null,
        orders: Number(r.orders || 0),
        revenue: Number(r.revenue || 0),
        received: Number(r.received || 0),
        daysSum: Number(r.days_sum || 0),
        daysN: Number(r.days_n || 0),
      })),
      accountCurrency,
    );
  }
}

function objectExprOf(level: MetaAdsLevel | 'all') {
  return level === 'campaign'
    ? sql.raw(`coalesce(a.campaign_id, 'unknown')`)
    : level === 'adset'
      ? sql.raw(`coalesce(a.adset_id, 'unknown')`)
      : level === 'ad'
        ? sql.raw(`coalesce(a.ad_id, 'unknown')`)
        : sql.raw(`'all'`);
}
