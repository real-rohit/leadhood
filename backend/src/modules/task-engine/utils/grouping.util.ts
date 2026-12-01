import type { TaskEngineItemGrouping } from '../../../core/database/schema/task_engine.js';

/** Shown for an item whose grouping answer is blank. */
export const NOT_FILLED = '—';

/**
 * Which group an answer falls in: the first group with a word the answer
 * contains (any case), else the grouping's "everything else" name.
 */
export function groupOf(
  grouping: Pick<TaskEngineItemGrouping, 'groups' | 'otherName'>,
  answer: unknown,
): string | null {
  const v =
    typeof answer === 'number'
      ? String(answer)
      : typeof answer === 'string'
        ? answer.trim()
        : '';
  if (!v) return NOT_FILLED;
  const low = v.toLowerCase();
  for (const g of grouping.groups)
    if (g.contains.some((w) => w && low.includes(w.toLowerCase())))
      return g.name;
  return grouping.otherName;
}
