import { sql, type SQL } from 'drizzle-orm';
import { tasks } from '../../../core/database/schema/tasks.js';

/**
 * A group filter (groups plan G3): the group and all its sub-groups, or "none"
 * = in no group that still exists. `known` = every live group of the org.
 */
export interface GroupScope {
  ids: string[];
  none: boolean;
  known: string[];
}

/** Group id ("none" allowed) → scope; unknown id → null (caller refuses). */
export function scopeFor(
  groups: { id: string; parentId: string | null }[],
  groupId: string,
): GroupScope | null {
  const known = groups.map((g) => g.id);
  if (groupId === 'none') return { ids: [], none: true, known };
  if (!known.includes(groupId)) return null;
  const ids = new Set([groupId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups)
      if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) {
        ids.add(g.id);
        grew = true;
      }
  }
  return { ids: [...ids], none: false, known };
}

/** For chains, checklists, forms: is this list of group ids in the scope? */
export function inScope(
  groupIds: string[] | null | undefined,
  scope: GroupScope,
): boolean {
  const live = (groupIds ?? []).filter((id) => scope.known.includes(id));
  if (scope.none) return live.length === 0;
  return live.some((id) => scope.ids.includes(id));
}

/**
 * A task's groups, in SQL: its chain's, its checklist's, or the groups put on
 * it (delegations, `metadata.groupIds`). Use in a query on `tasks`.
 */
export const taskGroupsSql = sql`COALESCE(
  (SELECT pt.group_ids FROM process_instances pi
     JOIN process_templates pt ON pt.id = pi.template_id
    WHERE pi.id = ${tasks.processInstanceId}),
  (SELECT ct.group_ids FROM checklist_templates ct WHERE ct.id = ${tasks.checklistId}),
  ${tasks.metadata}->'groupIds',
  '[]'::jsonb)`;

/** WHERE condition: the task is in the scope. */
export function taskInScope(scope: GroupScope): SQL {
  const arr = (ids: string[]) =>
    ids.length
      ? sql`ARRAY[${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )}]::text[]`
      : sql`ARRAY[]::text[]`;
  if (scope.none) return sql`NOT (${taskGroupsSql} ?| ${arr(scope.known)})`;
  return sql`(${taskGroupsSql} ?| ${arr(scope.ids)})`;
}
