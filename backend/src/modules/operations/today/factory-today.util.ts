import { and, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { tasks } from '../../../core/database/schema/tasks.js';

/** FMS slips are Task Engine step tasks; material requests go with them (same Tasks tab). */
export const FACTORY_TASK_TYPES = ['fms', 'material'] as const;
const OPEN = ['todo', 'in_progress', 'blocked'];

/** Owner / admin / manager see the whole factory; everyone else only the slips given to them. */
export function factoryOrgWide(role: string | undefined): boolean {
  return ['owner', 'admin', 'manager', 'super_admin'].includes(String(role ?? ''));
}

/** Low stock reads the stock book, which only owner / admin may open (MANAGE_OPERATIONS). */
export function canSeeLowStock(role: string | undefined): boolean {
  return ['owner', 'admin', 'super_admin'].includes(String(role ?? ''));
}

/** Which factory slips this member counts. */
export function factoryTaskWhere(orgId: string, userId: string, role: string | undefined): SQL {
  return and(
    eq(tasks.organizationId, orgId),
    isNull(tasks.deletedAt),
    inArray(tasks.taskType, [...FACTORY_TASK_TYPES]),
    factoryOrgWide(role) ? undefined : eq(tasks.assignedToId, userId),
  )!;
}

/**
 * One row of counts for today's org day [dayStart, dayEnd):
 * due today (open), late (open, due before now), blocked (open, status blocked), done today.
 */
export function factoryCountsSelect(bounds: { dayStart: Date; dayEnd: Date }, now: Date) {
  const open = sql`${tasks.status}::text IN (${sql.join(OPEN.map((s) => sql`${s}`), sql`, `)})`;
  return {
    dueToday: sql<number>`count(*) FILTER (WHERE ${open} AND ${tasks.dueAt} >= ${bounds.dayStart.toISOString()} AND ${tasks.dueAt} < ${bounds.dayEnd.toISOString()})::int`,
    late: sql<number>`count(*) FILTER (WHERE ${open} AND ${tasks.dueAt} < ${now.toISOString()})::int`,
    blocked: sql<number>`count(*) FILTER (WHERE ${tasks.status}::text = 'blocked')::int`,
    doneToday: sql<number>`count(*) FILTER (WHERE ${tasks.status}::text = 'done' AND ${tasks.completedAt} >= ${bounds.dayStart.toISOString()})::int`,
  };
}
