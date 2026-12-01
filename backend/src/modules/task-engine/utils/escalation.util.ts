import type { TaskEngineLadderStep } from '../../../core/database/schema/task_engine.js';

/**
 * Highest ladder rung (1-based) a task has reached at `hoursLate`, or 0 when it is
 * not yet at the first rung. Rungs are read in afterHours order.
 */
export function ladderLevel(
  hoursLate: number,
  ladder: TaskEngineLadderStep[],
): number {
  const sorted = [...ladder].sort((a, b) => a.afterHours - b.afterHours);
  let level = 0;
  sorted.forEach((rung, i) => {
    if (hoursLate >= rung.afterHours) level = i + 1;
  });
  return level;
}

/** The rung for a 1-based level (same ordering as ladderLevel). */
export function ladderRung(
  level: number,
  ladder: TaskEngineLadderStep[],
): TaskEngineLadderStep | null {
  if (level < 1) return null;
  return (
    [...ladder].sort((a, b) => a.afterHours - b.afterHours)[level - 1] ?? null
  );
}
