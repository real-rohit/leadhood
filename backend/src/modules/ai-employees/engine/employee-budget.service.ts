import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { loadOrgTimezone, parseNaiveInZone, zonedDateKey } from '../../../shared/utils/org-timezone.util.js';

/** Plan §4 "Budget": $0.20 a day per employee by default, at most $5, its own pool. */
export const EMPLOYEE_BUDGET = { defaultDailyUsd: 0.2, maxDailyUsd: 5 } as const;

/**
 * The employee budget pool, apart from the AI Agent's: every usage row stamped with the employee
 * (its model turns and AI used inside its tools) counts, in the org's day. The org spend cap still
 * covers both (ai-core refuses calls over it).
 */
@Injectable()
export class EmployeeBudgetService {
  constructor(private readonly database: DatabaseService) {}

  async spentToday(organizationId: string, employeeId: string, now = new Date()): Promise<number> {
    const tz = await loadOrgTimezone(this.database.db, organizationId);
    const from = parseNaiveInZone(`${zonedDateKey(now, tz)}T00:00`, tz) ?? new Date(now.getTime() - 86_400_000);
    const rows = (await this.database.db.execute(sql`
      SELECT COALESCE(sum(cost_estimate::numeric), 0)::float AS usd FROM ai_usage_logs
      WHERE organization_id = ${organizationId} AND employee_id = ${employeeId} AND created_at >= ${from.toISOString()}::timestamptz`)) as unknown as Array<{ usd: number }>;
    return Number(rows[0]?.usd) || 0;
  }

  /** Daily limit of the employee (clamped to the plan's range). */
  limitOf(employee: { dailyBudgetUsd?: number | null }): number {
    const v = Number(employee.dailyBudgetUsd ?? EMPLOYEE_BUDGET.defaultDailyUsd);
    return Math.max(0, Math.min(EMPLOYEE_BUDGET.maxDailyUsd, Number.isFinite(v) ? v : EMPLOYEE_BUDGET.defaultDailyUsd));
  }

  async check(organizationId: string, employee: { id: string; dailyBudgetUsd?: number | null }): Promise<{ ok: boolean; spentUsd: number; limitUsd: number }> {
    const limitUsd = this.limitOf(employee);
    const spentUsd = await this.spentToday(organizationId, employee.id);
    return { ok: spentUsd < limitUsd, spentUsd, limitUsd };
  }

  /** What one run has cost so far (its stamped usage rows). */
  async runCost(runId: string): Promise<number> {
    const rows = (await this.database.db.execute(sql`
      SELECT COALESCE(sum(cost_estimate::numeric), 0)::float AS usd FROM ai_usage_logs WHERE run_id = ${runId}`)) as unknown as Array<{ usd: number }>;
    return Number(rows[0]?.usd) || 0;
  }
}
