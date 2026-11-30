/**
 * Weekly product-search trend for one org: searches, zero-result share and labelled accuracy per
 * week. Plain SQL over the search log and the labels (no AI), so the AI Tune-up scheduler can read
 * it without the products module.
 */
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type { WeekPoint } from './discovery-label.util.js';

const pct = (a: number, b: number): number | null =>
  b > 0 ? Math.round((a / b) * 1000) / 10 : null;

/** Outcomes where the customer got nothing to look at. */
export const ZERO_RESULT_OUTCOMES = ['no_match', 'budget_none'];

export async function productSearchWeeklyTrend(
  db: PostgresJsDatabase<any>,
  organizationId: string,
  weeks = 8,
  now = new Date(),
): Promise<WeekPoint[]> {
  const since = new Date(now.getTime() - weeks * 7 * 86_400_000);
  const searchRows = (await db.execute(sql`
    SELECT to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week,
      count(*)::int AS searches,
      count(*) FILTER (WHERE result_count = 0 OR outcome IN ('no_match', 'budget_none'))::int AS zero
    FROM product_search_logs
    WHERE organization_id = ${organizationId} AND source = 'ai_chat'
      AND created_at >= ${since.toISOString()}::timestamptz
    GROUP BY 1
  `)) as unknown as Array<{ week: string; searches: number; zero: number }>;
  // A label counts in the week of its search when the log still exists, else the week it was made.
  const labelRows = (await db.execute(sql`
    SELECT to_char(date_trunc('week', coalesce(l2.created_at, l.created_at)), 'YYYY-MM-DD') AS week,
      count(*)::int AS labelled,
      count(*) FILTER (WHERE
        (l.verdict = 'right')
        OR (l.verdict IN ('not_have', 'not_product') AND jsonb_array_length(l.shown_ids) = 0)
        OR (l.verdict = 'wrong_product' AND l.rank_shown = 1)
      )::int AS right_count
    FROM product_search_labels l
    LEFT JOIN product_search_logs l2 ON l2.id = l.log_id
    WHERE l.organization_id = ${organizationId} AND l.undone_at IS NULL AND l.log_id IS NOT NULL
      AND coalesce(l2.created_at, l.created_at) >= ${since.toISOString()}::timestamptz
    GROUP BY 1
  `)) as unknown as Array<{
    week: string;
    labelled: number;
    right_count: number;
  }>;
  const byWeek = new Map<string, WeekPoint>();
  const point = (week: string): WeekPoint =>
    byWeek.get(week) || {
      weekStart: week,
      searches: 0,
      zeroResults: 0,
      zeroResultPct: null,
      labelled: 0,
      right: 0,
      rightPct: null,
    };
  for (const r of searchRows) {
    const p = point(r.week);
    p.searches = Number(r.searches);
    p.zeroResults = Number(r.zero);
    p.zeroResultPct = pct(p.zeroResults, p.searches);
    byWeek.set(r.week, p);
  }
  for (const r of labelRows) {
    const p = point(r.week);
    p.labelled = Number(r.labelled);
    p.right = Number(r.right_count);
    p.rightPct = pct(p.right, p.labelled);
    byWeek.set(r.week, p);
  }
  return [...byWeek.values()].sort((a, b) =>
    b.weekStart.localeCompare(a.weekStart),
  );
}
