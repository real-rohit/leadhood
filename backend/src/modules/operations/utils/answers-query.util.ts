import { formulaNumber } from './formula.util.js';

/** One form entry (or one subform row with its entry's answers) to query. */
export interface AnswerRow {
  submissionId: string;
  submittedBy: string | null;
  createdAt: Date;
  answers: Record<string, unknown>;
}

export type AnswerFilterOp =
  'eq' | 'ne' | 'contains' | 'empty' | 'not_empty' | 'gt' | 'lt';

export interface AnswersQuery {
  filters?: { field: string; op: AnswerFilterOp; value?: unknown }[];
  /** Answer key, or "@day" / "@month" (entry date, org time) / "@by" (who filled). */
  groupBy?: string | null;
  measures?: { op: 'count' | 'sum' | 'avg' | 'min' | 'max'; field?: string }[];
}

const text = (v: unknown) =>
  v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v).trim();

function passes(
  row: AnswerRow,
  f: NonNullable<AnswersQuery['filters']>[number],
): boolean {
  const v = row.answers[f.field];
  const s = text(v).toLowerCase();
  const want = text(f.value).toLowerCase();
  switch (f.op) {
    case 'eq':
      return s === want;
    case 'ne':
      return s !== want;
    case 'contains':
      return s.includes(want);
    case 'empty':
      return !s;
    case 'not_empty':
      return Boolean(s);
    case 'gt':
    case 'lt': {
      const a = formulaNumber(v);
      const b = formulaNumber(f.value);
      if (a == null || b == null) return false;
      return f.op === 'gt' ? a > b : a < b;
    }
    default:
      return true;
  }
}

/**
 * Filter, group and measure form answers. Nothing here knows a form or field:
 * keys come from the caller. Groups are sorted by their first measure, biggest first.
 */
export function queryAnswers(
  rows: AnswerRow[],
  q: AnswersQuery,
  dayKey: (d: Date) => string,
) {
  const kept = rows.filter((r) => (q.filters ?? []).every((f) => passes(r, f)));
  const measures = q.measures?.length ? q.measures : [{ op: 'count' as const }];
  const keyOf = (r: AnswerRow) => {
    if (!q.groupBy) return 'all';
    if (q.groupBy === '@day') return dayKey(r.createdAt);
    if (q.groupBy === '@month') return dayKey(r.createdAt).slice(0, 7);
    if (q.groupBy === '@by') return r.submittedBy ?? '—';
    return text(r.answers[q.groupBy]) || '—';
  };
  const groups = new Map<string, AnswerRow[]>();
  for (const r of kept) {
    const k = keyOf(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const measure = (list: AnswerRow[], m: (typeof measures)[number]) => {
    if (m.op === 'count') return list.length;
    const nums = list
      .map((r) => formulaNumber(r.answers[m.field ?? '']))
      .filter((n): n is number => n != null);
    if (!nums.length) return null;
    const round = (n: number) => Math.round(n * 1000) / 1000;
    if (m.op === 'sum') return round(nums.reduce((a, b) => a + b, 0));
    if (m.op === 'avg')
      return round(nums.reduce((a, b) => a + b, 0) / nums.length);
    return m.op === 'min' ? Math.min(...nums) : Math.max(...nums);
  };
  const out = [...groups.entries()].map(([key, list]) => ({
    key,
    values: measures.map((m) => measure(list, m)),
    submissionIds: [...new Set(list.map((r) => r.submissionId))].slice(0, 50),
  }));
  out.sort((a, b) =>
    q.groupBy === '@day' || q.groupBy === '@month'
      ? a.key.localeCompare(b.key)
      : (b.values[0] ?? 0) - (a.values[0] ?? 0),
  );
  return {
    matched: kept.length,
    measures: measures.map((m) => (m.field ? `${m.op}(${m.field})` : m.op)),
    groups: out,
  };
}
