import { sql, type SQL } from 'drizzle-orm';
import { leads } from '../../../core/database/schema/leads.js';

/**
 * leads.nurture_meta is written by the classifier (seconds after it read the row) and by people
 * (lead page, MCP, vendor review) at the same time. The classifier therefore never replaces the
 * whole JSON from its stale read: it merges only the keys it changed this run with jsonb `||`, and
 * removes only the keys it deleted, so humanSetAt / rejected / confidence written meanwhile survive.
 */
export interface NurtureMetaPatch {
  /** segment keys to set (merged into nurture_meta.segment). */
  segment?: Record<string, unknown>;
  /** segment keys to remove. */
  segmentRemove?: string[];
  /** Replaces nurture_meta.intents entirely (the classifier owns it). */
  intents?: Record<string, string>;
}

/** Keys whose value changed → patch; keys that disappeared → remove. */
export function diffSegmentMeta(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): { patch: Record<string, unknown>; remove: string[] } {
  const patch: Record<string, unknown> = {};
  const remove: string[] = [];
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    if (!(k in before) || JSON.stringify(before[k]) !== JSON.stringify(v)) patch[k] = v;
  }
  for (const k of Object.keys(before)) {
    if (!(k in after) || after[k] === undefined) remove.push(k);
  }
  return { patch, remove };
}

export function nurtureMetaMergeSql(p: NurtureMetaPatch): SQL {
  const base = sql`coalesce(${leads.nurtureMeta}, '{}'::jsonb)`;
  let segment: SQL = sql`coalesce(${leads.nurtureMeta} -> 'segment', '{}'::jsonb)`;
  for (const key of p.segmentRemove ?? []) {
    segment = sql`(${segment} - ${key}::text)`;
  }
  if (p.segment && Object.keys(p.segment).length) {
    segment = sql`(${segment} || ${JSON.stringify(p.segment)}::jsonb)`;
  }
  const pairs: SQL[] = [sql`'segment', ${segment}`];
  if (p.intents) pairs.push(sql`'intents', ${JSON.stringify(p.intents)}::jsonb`);
  return sql`${base} || jsonb_build_object(${sql.join(pairs, sql`, `)})`;
}
