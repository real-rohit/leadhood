import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, gte, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import { resolveSubscription } from '../../onboarding/subscription.util.js';
import { AiPlatformService } from './ai-platform.service.js';
import {
  CREDIT_PLAN_KEYS,
  buildOnboardingCostsReport,
  creditPlanKey,
  onboardingCostsCsv,
  splitOnboardingOperations,
  type CreditPlanKey,
  type OnboardingCostsReport,
} from '../utils/ai-credits.util.js';

/** platform_settings key of Leadhood's own workspace (same row SalesFunnelService.getSettings reads). */
const SALES_FUNNEL_KEY = 'sales_funnel';
const DAY = 24 * 3600 * 1000;

export interface OnboardingCostsQuery {
  /** Orgs created on or after this day (YYYY-MM-DD, India time). Default: 90 days ago. */
  from?: unknown;
  /** Orgs created up to and including this day. Default: today. */
  to?: unknown;
  plan?: unknown;
}

const ymd = (v: unknown, name: string): string | null => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v))) {
    throw new BadRequestException(`${name} must be a date like 2026-11-01`);
  }
  return v;
};
const IST = 330 * 60 * 1000;
/** Start of a day in India time, as UTC. */
const istDayStart = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - IST);
const istToday = () => new Date(Date.now() + IST).toISOString().slice(0, 10);

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Onboarding cost report (plan doc §9.2): for every org that started in the date range, the real
 * AI cost of the onboarding operations inside its window (creation → done or N days), split by
 * area, and what it would have been in credits. Computed from ai_usage_logs, so it also covers
 * orgs that onboarded before onboarding billing existed. Leadhood-internal: super admins, or the
 * owner / admin of Leadhood's own workspace — never a customer workspace.
 */
@Injectable()
export class AiOnboardingCostsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly platform: AiPlatformService,
  ) {}

  /** Leadhood's own workspace (System Console → Sales funnel), or null when not set. */
  async ventaiqOrgId(): Promise<string | null> {
    const [row] = await this.db.db
      .select({ value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, SALES_FUNNEL_KEY))
      .limit(1);
    const id = (row?.value as Record<string, unknown> | null)?.organizationId;
    return typeof id === 'string' && id ? id : null;
  }

  /** Who may see the report inside a workspace: owner / admin of Leadhood's own workspace. */
  async canSeeInOrg(organizationId: string | null | undefined, role: string | null | undefined): Promise<boolean> {
    if (!organizationId || !['owner', 'admin'].includes(String(role || ''))) return false;
    return (await this.ventaiqOrgId()) === organizationId;
  }

  async assertCanSeeInOrg(organizationId: string | null | undefined, role: string | null | undefined): Promise<void> {
    if (!(await this.canSeeInOrg(organizationId, role))) {
      throw new ForbiddenException('The onboarding cost report is only for the owner and admins of the Leadhood workspace.');
    }
  }

  async report(q: OnboardingCostsQuery = {}): Promise<OnboardingCostsReport> {
    const to = ymd(q.to, 'to') ?? istToday();
    const from = ymd(q.from, 'from') ?? new Date(istDayStart(to).getTime() - 90 * DAY + IST).toISOString().slice(0, 10);
    if (from > to) throw new BadRequestException('from must be on or before to');
    let plan: CreditPlanKey | null = null;
    if (q.plan !== undefined && q.plan !== null && q.plan !== '' && q.plan !== 'all') {
      if (!CREDIT_PLAN_KEYS.includes(q.plan as CreditPlanKey)) {
        throw new BadRequestException(`plan must be one of: ${CREDIT_PLAN_KEYS.join(', ')}`);
      }
      plan = q.plan as CreditPlanKey;
    }
    const settings = await this.platform.credits();
    const o = settings.onboarding;
    const fromAt = istDayStart(from);
    const toAt = new Date(istDayStart(to).getTime() + DAY);

    const orgRows = await this.db.db
      .select({
        id: organizations.id,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        settings: organizations.settings,
        name: businessProfiles.companyName,
      })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(and(isNull(organizations.deletedAt), gte(organizations.createdAt, fromAt), lt(organizations.createdAt, toAt)));
    const orgs = orgRows
      .map((r) => {
        const s = (r.settings || {}) as Record<string, any>;
        return {
          id: r.id,
          name: (r.name || '').trim() || r.slug || r.id,
          slug: r.slug ?? null,
          plan: creditPlanKey(resolveSubscription(s).plan),
          createdAt: r.createdAt as Date,
          completedAt: s.onboarding?.completedAt,
        };
      })
      .filter((r) => !plan || r.plan === plan);

    const { exact, prefixes } = splitOnboardingOperations(o.operations);
    const opConds: SQL[] = [];
    if (exact.length) opConds.push(sql`l.operation_type IN (${sql.join(exact.map((e) => sql`${e}`), sql`, `)})`);
    for (const p of prefixes) opConds.push(sql`l.operation_type LIKE ${likeEscape(p) + '%'}`);
    let usage: Array<{ organizationId: string; operationType: string | null; provider: string | null; calls: number; usd: number; paidCredits: number }> = [];
    if (orgs.length && opConds.length) {
      const ids = orgs.map((r) => r.id);
      // The window per org: creation → min(creation + days, onboarding done). Bad done dates are ignored.
      const rows = (await this.db.db.execute(sql`
        SELECT l.organization_id AS org, l.operation_type AS op, l.provider::text AS provider,
               count(*)::int AS calls,
               coalesce(sum(nullif(l.cost_estimate, '')::numeric), 0)::float8 AS usd,
               coalesce(sum(CASE WHEN l.billed_by = 'onboarding' THEN l.credits ELSE 0 END), 0)::float8 AS paid
        FROM ai_usage_logs l
        JOIN organizations o ON o.id = l.organization_id
        WHERE l.organization_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
          AND l.created_at >= o.created_at
          AND l.created_at < least(
                o.created_at + make_interval(days => ${o.days}::int),
                CASE WHEN (o.settings->'onboarding'->>'completedAt') ~ '^\\d{4}-\\d{2}-\\d{2}T'
                     THEN (o.settings->'onboarding'->>'completedAt')::timestamptz
                     ELSE 'infinity'::timestamptz END)
          AND (${sql.join(opConds, sql` OR `)})
        GROUP BY 1, 2, 3`)) as unknown as Array<{ org: string; op: string | null; provider: string | null; calls: number; usd: number; paid: number }>;
      usage = rows.map((r) => ({
        organizationId: r.org,
        operationType: r.op,
        provider: r.provider,
        calls: Number(r.calls) || 0,
        usd: Number(r.usd) || 0,
        paidCredits: Number(r.paid) || 0,
      }));
    }
    return buildOnboardingCostsReport({ from, to, plan, settings, orgs, usage });
  }

  async csv(q: OnboardingCostsQuery = {}): Promise<{ filename: string; csv: string }> {
    const r = await this.report(q);
    return { filename: `onboarding-ai-costs_${r.from}_${r.to}${r.plan ? `_${r.plan}` : ''}.csv`, csv: onboardingCostsCsv(r) };
  }
}
