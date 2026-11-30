/**
 * The Tasks page work view (FMS / Checklist / Delegation / Help slip): how the list is grouped,
 * sorted and narrowed. Pure parsing, shared by the list, the counts and MCP.
 */

/** How the list is cut into groups. */
export const WORK_GROUP_BYS = [
  'step',
  'person',
  'late',
  'chain',
  'none',
] as const;
export type WorkGroupBy = (typeof WORK_GROUP_BYS)[number];

/** List order inside a group (and for the flat list). */
export const WORK_SORTS = ['smart', 'late', 'due', 'newest', 'item'] as const;
export type WorkSort = (typeof WORK_SORTS)[number];

/** How late an open task is: not late, under a day, 1–3 days, 3–7 days, over a week. */
export const LATE_BUCKETS = ['none', 'd1', 'd3', 'd7', 'old'] as const;
export type LateBucket = (typeof LATE_BUCKETS)[number];

/** Group key for work with no step / no person / no chain. */
export const NO_GROUP_KEY = '__none__';

/** Rows a list call may ask for (the page loads a group a few rows at a time). */
export const WORK_LIST_MAX = 200;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_RE.test(value);

export function parseWorkGroupBy(raw: unknown): WorkGroupBy | null {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  return (WORK_GROUP_BYS as readonly string[]).includes(v)
    ? (v as WorkGroupBy)
    : null;
}

export function parseWorkSort(raw: unknown): WorkSort | null {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  return (WORK_SORTS as readonly string[]).includes(v) ? (v as WorkSort) : null;
}

export function parseLateBucket(raw: unknown): LateBucket | null {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  return (LATE_BUCKETS as readonly string[]).includes(v)
    ? (v as LateBucket)
    : null;
}

/** A uuid, the no-group key, or null (anything else is ignored, never sent to SQL). */
export function parseGroupId(raw: unknown): string | null {
  const v = String(raw ?? '').trim();
  if (!v || v.toLowerCase() === 'all') return null;
  if (v === NO_GROUP_KEY) return NO_GROUP_KEY;
  return isUuid(v) ? v : null;
}

/** Item search text: trimmed, at most 80 characters, LIKE wildcards taken literally. */
export function parseItemQuery(raw: unknown): string | null {
  const v = String(raw ?? '')
    .trim()
    .slice(0, 80);
  return v ? v.replace(/[\\%_]/g, (c) => `\\${c}`) : null;
}

/** limit 1..WORK_LIST_MAX (default the old 200), offset >= 0. */
export function parsePage(
  limitRaw: unknown,
  offsetRaw: unknown,
): { limit: number; offset: number } {
  const limit = Number(limitRaw);
  const offset = Number(offsetRaw);
  return {
    limit:
      Number.isFinite(limit) && limit >= 1
        ? Math.min(Math.floor(limit), WORK_LIST_MAX)
        : WORK_LIST_MAX,
    offset: Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0,
  };
}

/** [older than, not older than] in hours for a late bucket; null = no bound. */
export function lateBucketHours(
  bucket: LateBucket,
): { minHours: number | null; maxHours: number | null } | null {
  switch (bucket) {
    case 'd1':
      return { minHours: 0, maxHours: 24 };
    case 'd3':
      return { minHours: 24, maxHours: 72 };
    case 'd7':
      return { minHours: 72, maxHours: 168 };
    case 'old':
      return { minHours: 168, maxHours: null };
    default:
      return null;
  }
}
