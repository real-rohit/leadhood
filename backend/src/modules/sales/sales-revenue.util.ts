import { sql } from 'drizzle-orm';
import {
  assignedUserSqlAnd,
  type TeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import { SALES_MODULE_KEY } from './contracts.js';
import { rowsOf, withOrg } from './sales-db.util.js';

/**
 * Revenue from the sales ledger, for reports outside modules/sales (analytics). Plain functions over the
 * db handle (no DI), each inside `withOrg` (row-level security). Visibility: a sale counts for a viewer
 * when its lead is in the viewer's team, or (no lead) its salesperson is. Cancelled sales never count.
 */

/** Is the sales ledger on for this org? A failed read counts as off. */
export async function salesLedgerOn(
  db: any,
  organizationId: string,
): Promise<boolean> {
  try {
    return isModuleOn(
      await orgSettingsCached(db, organizationId),
      SALES_MODULE_KEY,
    );
  } catch {
    return false;
  }
}

function visible(team: TeamDataScope) {
  if (team.unrestricted) return sql``;
  return sql`and ((s.lead_id is not null ${assignedUserSqlAnd(sql`l.assigned_user_id`, team)})
    or (s.lead_id is null ${assignedUserSqlAnd(sql`s.salesperson_id`, team)}))`;
}

/** Total value and count of live sales (all time). */
export async function ledgerWonTotals(
  db: any,
  organizationId: string,
  team: TeamDataScope,
): Promise<{ value: number; sales: number }> {
  return withOrg(db, organizationId, async (tx) => {
    const [r] = rowsOf<Record<string, any>>(
      await tx.execute(sql`
        select coalesce(sum(s.value), 0)::float as value, count(*)::int as n
        from sales s left join leads l on l.id = s.lead_id
        where s.organization_id = ${organizationId} and s.status <> 'cancelled' ${visible(team)}`),
    );
    return { value: Number(r?.value ?? 0), sales: Number(r?.n ?? 0) };
  });
}

/** Revenue per calendar month (org time zone) for the last 6 months, by sale date. */
export async function ledgerMonthlyRevenue(
  db: any,
  organizationId: string,
  team: TeamDataScope,
  tz: string,
): Promise<Array<{ month: string; won_count: number; revenue: number }>> {
  return withOrg(db, organizationId, async (tx) =>
    rowsOf<any>(
      await tx.execute(sql`
        select to_char(d.month, 'Mon YYYY') as month,
          coalesce(r.n, 0)::int as won_count, coalesce(r.revenue, 0)::float as revenue
        from generate_series(
          date_trunc('month', (now() at time zone ${tz})::date) - interval '5 months',
          date_trunc('month', (now() at time zone ${tz})::date), '1 month') d(month)
        left join (
          select date_trunc('month', s.sale_date::timestamp)::date as month, count(*)::int as n,
            sum(s.value) as revenue
          from sales s left join leads l on l.id = s.lead_id
          where s.organization_id = ${organizationId} and s.status <> 'cancelled' ${visible(team)}
          group by 1
        ) r on r.month = d.month::date
        order by d.month asc`),
    ).map((r) => ({
      month: r.month,
      won_count: Number(r.won_count),
      revenue: Number(r.revenue),
    })),
  );
}

/** Sale value per member: the sale's salesperson, else the lead's owner. */
export async function ledgerValueByUser(
  db: any,
  organizationId: string,
): Promise<Map<string, number>> {
  return withOrg(db, organizationId, async (tx) => {
    const rows = rowsOf<Record<string, any>>(
      await tx.execute(sql`
        select coalesce(s.salesperson_id, l.assigned_user_id) as user_id, coalesce(sum(s.value), 0)::float as value
        from sales s left join leads l on l.id = s.lead_id
        where s.organization_id = ${organizationId} and s.status <> 'cancelled'
        group by 1`),
    );
    return new Map(
      rows
        .filter((r) => r.user_id)
        .map((r) => [String(r.user_id), Number(r.value)]),
    );
  });
}
