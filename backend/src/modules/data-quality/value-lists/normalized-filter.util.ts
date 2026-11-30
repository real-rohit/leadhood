/**
 * S4: normalised values in the lead list filter and its catalog. Filter keys are `dq_<list>`
 * (dq_city, dq_customer_type, dq_lead_source); the value is the item's label, or the typed text when
 * the lead's value is "Other". Pure SQL builders plus one catalog read.
 */
import { sql, type SQL } from 'drizzle-orm';
import { leads } from '../../../core/database/schema/index.js';
import type { FilterFieldDefinition } from '../../leads/filter/lead-filter.types.js';
import { DQ_KIND_LABELS, DQ_OWN_KINDS, type DqOwnKind } from '../contracts.js';
import { pgArray } from '../dq-db.util.js';

export const NORMALIZED_FILTER_PREFIX = 'dq_';

export function kindOfFilterKey(key: string): string | null {
  if (!key.startsWith(NORMALIZED_FILTER_PREFIX)) return null;
  const kind = key.slice(NORMALIZED_FILTER_PREFIX.length);
  return /^[a-z][a-z0-9_]{1,31}$/.test(kind) ? kind : null;
}

/** Label of a lead's normalised value for one list (NULL when none). */
export function normalizedValueSql(filterKey: string): SQL {
  const kind = kindOfFilterKey(filterKey) ?? '__none__';
  return sql`(SELECT coalesce(i.label, lv.other_text) FROM dq_lead_values lv
    LEFT JOIN dq_value_items i ON i.organization_id = lv.organization_id AND i.kind = lv.kind AND i.key = lv.item_key
    WHERE lv.lead_id = ${leads.id} AND lv.organization_id = ${leads.organizationId} AND lv.kind = ${kind})`;
}

/** Catalog fields for the lists that have values in this org (labels become the filter's choices). */
export async function normalizedFilterFields(
  db: { execute: (q: SQL) => Promise<unknown> },
  organizationId: string,
): Promise<FilterFieldDefinition[]> {
  try {
    const res =
      await db.execute(sql`SELECT lv.kind, coalesce(i.label, lv.other_text) AS label, count(*)::int AS n
      FROM dq_lead_values lv LEFT JOIN dq_value_items i ON i.organization_id = lv.organization_id AND i.kind = lv.kind AND i.key = lv.item_key
      WHERE lv.organization_id = ${organizationId} AND lv.kind = ANY(${pgArray([...DQ_OWN_KINDS])})
      GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 600`);
    const rows = ((res as { rows?: unknown[] })?.rows ??
      (res as unknown[]) ??
      []) as Array<{ kind: DqOwnKind; label: string | null; n: number }>;
    const byKind = new Map<DqOwnKind, { values: string[]; count: number }>();
    for (const r of rows) {
      if (!r.label) continue;
      const e = byKind.get(r.kind) ?? { values: [], count: 0 };
      if (e.values.length < 200) e.values.push(r.label);
      e.count += Number(r.n);
      byKind.set(r.kind, e);
    }
    return [...byKind.entries()].map(([kind, e]) => ({
      key: `${NORMALIZED_FILTER_PREFIX}${kind}`,
      source: 'normalized' as const,
      type: 'enum' as const,
      label: `${DQ_KIND_LABELS[kind]} (clean)`,
      ops: ['eq', 'neq', 'in', 'exists', 'is_null'],
      enumValues: e.values,
      description: 'Normalised value from data health',
      observedCount: e.count,
    }));
  } catch {
    // Tables missing (migration not run yet) or no values: no extra filters.
    return [];
  }
}
