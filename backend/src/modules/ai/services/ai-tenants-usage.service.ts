import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  isSubscriptionLocked,
  resolveSubscription,
} from '../../onboarding/subscription.util.js';
import { AiCreditsService } from './ai-credits.service.js';
import { AiPlatformService } from './ai-platform.service.js';
import { AiOnboardingCostsService } from './ai-onboarding-costs.service.js';
import {
  CREDIT_PLAN_KEYS,
  creditPlanKey,
  type CreditPlanKey,
} from '../utils/ai-credits.util.js';
import { effectiveAiSettings } from '../utils/ai-platform.util.js';
import {
  TENANTS_USAGE_SORTS,
  addUsage,
  buildTenantsUsageReport,
  emptySums,
  filterTenantsUsage,
  istDayStartUtc,
  istPeriods,
  spendView,
  tenantsUsageCsv,
  tenantsUsageTotals,
  type SpendView,
  type TenantStatus,
  type TenantUsageOrg,
  type TenantUsageRow,
  type TenantsUsageFilter,
  type TenantsUsageReport,
  type TenantsUsageSort,
  type TopupMonthRow,
  type UsageAreaRow,
  type UsageDayRow,
} from '../utils/tenants-usage.util.js';

/** Who is asking: the signed-in workspace, the member's role there, and whether they are a super admin. */
export interface TenantsUsageActor {
  organizationId: string | null | undefined;
  role: string | null | undefined;
  isSuperAdmin: boolean;
}

export interface TenantsUsageQuery {
  plan?: unknown;
  /** all | near_quota | loss_making */
  filter?: unknown;
  search?: unknown;
  sort?: unknown;
}

export interface TenantUsageDetail {
  tenant: TenantUsageRow;
  periods: TenantsUsageReport['periods'];
  settings: TenantsUsageReport['settings'];
  trend: TenantsUsageReport['trend'];
  /** This month, by operation (feature), highest vendor cost first. */
  topFeatures: Array<
    { operationType: string; service: string | null } & SpendView
  >;
  /** This month, by service (replies, checks, assistant…). */
  byService: Array<{ service: string } & SpendView>;
  /** This month, by the member who made the call (null = system / no user). */
  topUsers: Array<
    {
      userId: string | null;
      name: string | null;
      email: string | null;
    } & SpendView
  >;
  /** Last 30 days, the most expensive single calls. */
  bigCalls: Array<{
    id: string;
    createdAt: string;
    operationType: string;
    provider: string;
    model: string;
    billedBy: string | null;
    credits: number;
    costUsd: number;
    costInr: number;
    user: string | null;
  }>;
}

type OrgRow = {
  id: string;
  name: string;
  slug: string | null;
  settings: Record<string, any> | null;
};
type SumRow = {
  billed: string | null;
  calls: number;
  usd: number;
  credits: number;
};

const num = (v: unknown) => Number(v) || 0;
const toSums = (r: SumRow) => ({
  billedBy: r.billed,
  calls: num(r.calls),
  usd: num(r.usd),
  credits: num(r.credits),
});

/**
 * Tenants usage dashboard (Leadhood workspace → Tenants → AI usage, MCP get_tenants_usage): AI
 * credits, spend and Leadhood's margin per customer workspace. Reads ai_usage_logs with two grouped
 * queries over the last ~31 days (ai_usage_logs_created_at_idx / ai_usage_logs_org_created_idx)
 * and the credit status of each workspace from AiCreditsService (Redis-cached).
 *
 * Only for the owner / admin of Leadhood's own workspace (System Console → Sales funnel), or a
 * super admin, and only while signed in to that workspace: every other workspace gets a 403.
 */
@Injectable()
export class AiTenantsUsageService {
  constructor(
    private readonly db: DatabaseService,
    private readonly platform: AiPlatformService,
    private readonly credits: AiCreditsService,
    private readonly onboardingCosts: AiOnboardingCostsService,
  ) {}

  private rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
    return this.db.db.execute(query) as unknown as Promise<T[]>;
  }

  /** Inside Leadhood's own workspace, as its owner / admin or as a super admin. */
  async canSee(actor: TenantsUsageActor): Promise<boolean> {
    if (!actor.organizationId) return false;
    const ventaiq = await this.onboardingCosts.ventaiqOrgId();
    if (!ventaiq || ventaiq !== actor.organizationId) return false;
    return (
      actor.isSuperAdmin ||
      ['owner', 'admin'].includes(String(actor.role || '').toLowerCase())
    );
  }

  async assertCanSee(actor: TenantsUsageActor): Promise<void> {
    if (!(await this.canSee(actor))) {
      throw new ForbiddenException(
        'Tenants usage is only for the owner and admins of the Leadhood workspace.',
      );
    }
  }

  private parseFilter(q: TenantsUsageQuery): TenantsUsageFilter {
    let plan: CreditPlanKey | null = null;
    if (
      q.plan !== undefined &&
      q.plan !== null &&
      q.plan !== '' &&
      q.plan !== 'all'
    ) {
      if (!CREDIT_PLAN_KEYS.includes(q.plan as CreditPlanKey)) {
        throw new BadRequestException(
          `plan must be one of: all, ${CREDIT_PLAN_KEYS.join(', ')}`,
        );
      }
      plan = q.plan as CreditPlanKey;
    }
    const filter =
      q.filter === undefined || q.filter === null || q.filter === ''
        ? 'all'
        : q.filter;
    if (
      typeof filter !== 'string' ||
      !['all', 'near_quota', 'loss_making'].includes(filter)
    ) {
      throw new BadRequestException(
        'filter must be all, near_quota or loss_making',
      );
    }
    let sort: TenantsUsageSort | null = null;
    if (q.sort !== undefined && q.sort !== null && q.sort !== '') {
      if (!TENANTS_USAGE_SORTS.includes(q.sort as TenantsUsageSort)) {
        throw new BadRequestException(
          `sort must be one of: ${TENANTS_USAGE_SORTS.join(', ')}`,
        );
      }
      sort = q.sort as TenantsUsageSort;
    }
    return {
      plan,
      nearQuota: filter === 'near_quota',
      lossMaking: filter === 'loss_making',
      search: typeof q.search === 'string' ? q.search.slice(0, 100) : null,
      sort,
    };
  }

  /** Live customer workspaces (Leadhood's own excluded, like the Tenants list), or just one. */
  private async loadOrgs(onlyId?: string): Promise<OrgRow[]> {
    const ventaiq = await this.onboardingCosts.ventaiqOrgId();
    return this.rows<OrgRow>(sql`
      SELECT o.id, coalesce(nullif(trim(bp.company_name), ''), o.slug, o.id::text) AS name, o.slug, o.settings
      FROM organizations o
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      WHERE o.deleted_at IS NULL
        ${ventaiq ? sql`AND o.id <> ${ventaiq}::uuid` : sql``}
        ${onlyId ? sql`AND o.id = ${onlyId}::uuid` : sql``}`);
  }

  private async tenantOrgs(orgs: OrgRow[]): Promise<TenantUsageOrg[]> {
    const out: TenantUsageOrg[] = [];
    const platformAi = await this.platform.platform();
    // Credit status per org (Redis-cached counters); a few at a time. The key source decides who
    // pays: an own-key (BYOK) workspace has no quota, same as the header widget shows it.
    for (let i = 0; i < orgs.length; i += 10) {
      const chunk = orgs.slice(i, i + 10);
      const statuses = await Promise.all(
        chunk.map((o) => {
          const settings = o.settings || {};
          const source = effectiveAiSettings(
            settings.aiSettings,
            platformAi,
            o.id,
          ).source;
          return this.credits.status(o.id, { settings, source });
        }),
      );
      chunk.forEach((o, n) => {
        const st = statuses[n];
        const sub = resolveSubscription(o.settings || {});
        const status: TenantStatus = isSubscriptionLocked(sub)
          ? 'locked'
          : sub.status === 'trial'
            ? 'trial'
            : 'active';
        out.push({
          id: o.id,
          name: o.name,
          slug: o.slug,
          plan: creditPlanKey(sub.plan),
          status,
          billedBy: st.billedBy,
          exempt: st.exempt,
          credits: {
            period: st.period,
            resetsAt: st.resetsAt,
            allowance: st.balance.allowance,
            used: st.balance.used,
            topupLeft: st.balance.topupLeft,
            left: st.balance.left,
            usedPct: st.balance.usedPct,
            exhausted: st.exhausted,
          },
        });
      });
    }
    return out;
  }

  private async build(onlyId?: string): Promise<TenantsUsageReport> {
    const settings = await this.platform.credits();
    const now = new Date();
    const p = istPeriods(now);
    const orgRows = await this.loadOrgs(onlyId);
    if (onlyId && !orgRows.length)
      throw new NotFoundException('Workspace not found');
    const orgFilter = onlyId
      ? sql`AND l.organization_id = ${onlyId}::uuid`
      : sql``;
    const cost = sql`coalesce(sum(nullif(l.cost_estimate, '')::numeric), 0)::float8`;
    const [orgs, days, areas, topups] = await Promise.all([
      this.tenantOrgs(orgRows),
      this.rows<{ org: string; day: string } & SumRow>(sql`
        SELECT l.organization_id AS org,
               to_char((l.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS day,
               l.billed_by AS billed, count(*)::int AS calls, ${cost} AS usd,
               coalesce(sum(l.credits), 0)::float8 AS credits
        FROM ai_usage_logs l
        WHERE l.created_at >= ${p.queryFrom.toISOString()}::timestamptz ${orgFilter}
        GROUP BY 1, 2, 3`),
      this.rows<
        {
          org: string;
          op: string | null;
          provider: string | null;
          model: string | null;
        } & SumRow
      >(sql`
        SELECT l.organization_id AS org, l.operation_type AS op, l.provider::text AS provider, l.model,
               l.billed_by AS billed, count(*)::int AS calls, ${cost} AS usd,
               coalesce(sum(l.credits), 0)::float8 AS credits
        FROM ai_usage_logs l
        WHERE l.created_at >= ${p.monthFrom.toISOString()}::timestamptz ${orgFilter}
        GROUP BY 1, 2, 3, 4, 5`),
      this.rows<{ org: string; n: number; credits: number; inr: number }>(sql`
        SELECT organization_id AS org, count(*)::int AS n, coalesce(sum(credits), 0)::float8 AS credits,
               coalesce(sum(price_inr), 0)::int AS inr
        FROM ai_credit_topups
        WHERE status = 'paid' AND paid_at >= ${p.monthFrom.toISOString()}::timestamptz
          ${onlyId ? sql`AND organization_id = ${onlyId}::uuid` : sql``}
        GROUP BY 1`),
    ]);
    return buildTenantsUsageReport({
      settings,
      now,
      orgs,
      days: days.map((r): UsageDayRow => ({
        org: r.org,
        day: r.day,
        ...toSums(r),
      })),
      areas: areas.map((r): UsageAreaRow => ({
        org: r.org,
        operationType: r.op,
        provider: r.provider,
        model: r.model,
        ...toSums(r),
      })),
      topups: topups.map((r): TopupMonthRow => ({
        org: r.org,
        count: num(r.n),
        credits: num(r.credits),
        inr: num(r.inr),
      })),
    });
  }

  /**
   * Every customer workspace (filtered and sorted when asked). `totals` and `trend` are for all
   * workspaces; `filteredTotals` for the rows returned.
   */
  async report(actor: TenantsUsageActor, q: TenantsUsageQuery = {}) {
    await this.assertCanSee(actor);
    const f = this.parseFilter(q);
    const r = await this.build();
    const rows = filterTenantsUsage(r.rows, f);
    return { ...r, rows, filteredTotals: tenantsUsageTotals(rows) };
  }

  async csv(
    actor: TenantsUsageActor,
    q: TenantsUsageQuery = {},
  ): Promise<{ filename: string; csv: string }> {
    await this.assertCanSee(actor);
    const f = this.parseFilter(q);
    const r = await this.build();
    const rows = filterTenantsUsage(r.rows, f);
    return {
      filename: `tenants-ai-usage_${r.periods.today}.csv`,
      csv: tenantsUsageCsv(r, rows),
    };
  }

  /** One workspace: its row, 30-day trend, top features, services, users and the biggest calls. */
  async detail(
    actor: TenantsUsageActor,
    organizationId: string,
  ): Promise<TenantUsageDetail> {
    await this.assertCanSee(actor);
    if (!/^[0-9a-f-]{36}$/i.test(organizationId))
      throw new BadRequestException('organizationId must be a workspace id');
    const r = await this.build(organizationId);
    const tenant = r.rows[0];
    const s = await this.platform.credits();
    const p = istPeriods();
    const since30 = istDayStartUtc(p.trendStart).toISOString();
    const month = p.monthFrom.toISOString();
    const cost = sql`coalesce(sum(nullif(l.cost_estimate, '')::numeric), 0)::float8`;
    const [ops, services, users, big] = await Promise.all([
      this.rows<{ op: string; service: string | null } & SumRow>(sql`
        SELECT l.operation_type AS op, max(l.service) AS service, l.billed_by AS billed,
               count(*)::int AS calls, ${cost} AS usd, coalesce(sum(l.credits), 0)::float8 AS credits
        FROM ai_usage_logs l
        WHERE l.organization_id = ${organizationId}::uuid AND l.created_at >= ${month}::timestamptz
        GROUP BY 1, 3`),
      this.rows<{ service: string | null } & SumRow>(sql`
        SELECT coalesce(l.service, 'other') AS service, l.billed_by AS billed,
               count(*)::int AS calls, ${cost} AS usd, coalesce(sum(l.credits), 0)::float8 AS credits
        FROM ai_usage_logs l
        WHERE l.organization_id = ${organizationId}::uuid AND l.created_at >= ${month}::timestamptz
        GROUP BY 1, 2`),
      this.rows<
        {
          user_id: string | null;
          name: string | null;
          email: string | null;
        } & SumRow
      >(sql`
        SELECT l.user_id, max(u.name) AS name, max(u.email) AS email, l.billed_by AS billed,
               count(*)::int AS calls, ${cost} AS usd, coalesce(sum(l.credits), 0)::float8 AS credits
        FROM ai_usage_logs l
        LEFT JOIN users u ON u.id = l.user_id
        WHERE l.organization_id = ${organizationId}::uuid AND l.created_at >= ${month}::timestamptz
        GROUP BY 1, 4`),
      this.rows<{
        id: string;
        created_at: string;
        op: string;
        provider: string;
        model: string;
        billed: string | null;
        credits: number;
        usd: number;
        user_name: string | null;
      }>(sql`
        SELECT l.id, l.created_at, l.operation_type AS op, l.provider::text AS provider, l.model,
               l.billed_by AS billed, coalesce(l.credits, 0)::float8 AS credits,
               coalesce(nullif(l.cost_estimate, '')::numeric, 0)::float8 AS usd, u.name AS user_name
        FROM ai_usage_logs l
        LEFT JOIN users u ON u.id = l.user_id
        WHERE l.organization_id = ${organizationId}::uuid AND l.created_at >= ${since30}::timestamptz
        ORDER BY coalesce(nullif(l.cost_estimate, '')::numeric, 0) DESC
        LIMIT 20`),
    ]);

    const group = (
      list: Array<SumRow & Record<string, any>>,
      keyOf: (r: any) => string,
    ) => {
      const m = new Map<
        string,
        { first: any; sums: ReturnType<typeof emptySums> }
      >();
      for (const row of list) {
        const k = keyOf(row);
        const g = m.get(k) ?? { first: row, sums: emptySums() };
        addUsage(g.sums, toSums(row));
        m.set(k, g);
      }
      return [...m.values()].map((g) => ({
        first: g.first,
        view: spendView(g.sums, s),
      }));
    };
    const byCost = (a: { view: SpendView }, b: { view: SpendView }) =>
      b.view.costUsd - a.view.costUsd ||
      b.view.ownKeyUsd - a.view.ownKeyUsd ||
      b.view.calls - a.view.calls;

    return {
      tenant,
      periods: r.periods,
      settings: r.settings,
      trend: r.trend,
      topFeatures: group(ops, (x) => x.op)
        .sort(byCost)
        .slice(0, 15)
        .map((g) => ({
          operationType: g.first.op,
          service: g.first.service ?? null,
          ...g.view,
        })),
      byService: group(services, (x) => String(x.service))
        .sort(byCost)
        .map((g) => ({ service: String(g.first.service), ...g.view })),
      topUsers: group(users, (x) => String(x.user_id))
        .sort(byCost)
        .slice(0, 10)
        .map((g) => ({
          userId: g.first.user_id ?? null,
          name: g.first.name ?? null,
          email: g.first.email ?? null,
          ...g.view,
        })),
      bigCalls: big.map((b) => ({
        id: b.id,
        createdAt: new Date(b.created_at).toISOString(),
        operationType: b.op,
        provider: b.provider,
        model: b.model,
        billedBy: b.billed,
        credits: Math.round(num(b.credits) * 100) / 100,
        costUsd: Math.round(num(b.usd) * 10_000) / 10_000,
        costInr: Math.round(num(b.usd) * s.usdInr * 100) / 100,
        user: b.user_name ?? null,
      })),
    };
  }
}
