import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';

/** cost_estimate is text; anything that is not a plain number counts as 0. */
const COST = sql.raw(
  `CASE WHEN cost_estimate ~ '^[0-9]+(\.[0-9]+)?$' THEN cost_estimate::numeric ELSE 0 END`,
);

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Platform numbers for Platform Control and the Super Admin desktop widgets. */
@Injectable()
export class PlatformPulseService {
  constructor(private readonly db: DatabaseService) {}

  private async rows<T>(query: SQL): Promise<T[]> {
    return (await this.db.db.execute(query)) as unknown as T[];
  }

  async pulse() {
    const orgs = await this.rows<{ settings: Record<string, any> | null; created_at: string }>(sql`
      SELECT settings, created_at FROM organizations WHERE deleted_at IS NULL`);
    const status = { active: 0, trial: 0, expired: 0, suspended: 0, other: 0 };
    let signups7d = 0;
    let signups30d = 0;
    const now = Date.now();
    for (const o of orgs) {
      const s = resolveSubscription((o.settings || {}) as Record<string, any>).status as string;
      if (s in status) status[s as keyof typeof status] += 1;
      else status.other += 1;
      const age = now - new Date(o.created_at).getTime();
      if (age <= 7 * 86_400_000) signups7d += 1;
      if (age <= 30 * 86_400_000) signups30d += 1;
    }
    const [ai] = await this.rows<{ today: string; month: string }>(sql`
      SELECT
        coalesce(sum(${COST}) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'), 0)::text AS today,
        coalesce(sum(${COST}), 0)::text AS month
      FROM ai_usage_logs WHERE created_at >= now() - interval '30 days'`);
    const [errors] = await this.rows<{ tool_errors: number; failed_pushes: number; access_7d: number }>(sql`
      SELECT
        (SELECT count(*)::int FROM mcp_audit_logs WHERE success = false AND created_at >= now() - interval '24 hours') AS tool_errors,
        (SELECT count(*)::int FROM platform_template_assignments WHERE status = 'failed') AS failed_pushes,
        (SELECT count(*)::int FROM platform_access_log WHERE created_at >= now() - interval '7 days') AS access_7d`);
    return {
      generatedAt: new Date().toISOString(),
      tenants: { total: orgs.length, ...status },
      signups: { last7Days: signups7d, last30Days: signups30d },
      aiSpendUsd: { today: round2(Number(ai?.today) || 0), last30Days: round2(Number(ai?.month) || 0) },
      errors: {
        toolErrors24h: Number(errors?.tool_errors) || 0,
        failedPushes: Number(errors?.failed_pushes) || 0,
      },
      accessEvents7d: Number(errors?.access_7d) || 0,
    };
  }
}
