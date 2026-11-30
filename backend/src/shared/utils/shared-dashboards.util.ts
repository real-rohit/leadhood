import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { customDashboards } from '../../core/database/schema/custom_dashboards.js';

/** Custom dashboards given to this member by name or by role. */
export interface SharedDashboards {
  /** At least one: they may open My dashboards (web and phone). */
  any: boolean;
  /** At least one is shown in the app: My dashboards is in their phone menu. */
  inApp: boolean;
}

export const NO_SHARED_DASHBOARDS: SharedDashboards = { any: false, inApp: false };

/**
 * Dashboards that pick this member out — their user id or their role. A
 * dashboard open to everyone (no names, no roles) does not count: only a
 * dashboard someone was given puts My dashboards in their menu.
 */
export async function sharedDashboardsFor(
  db: DatabaseService['db'],
  organizationId: string | null | undefined,
  userId: string,
  role: string | null | undefined,
): Promise<SharedDashboards> {
  if (!organizationId) return NO_SHARED_DASHBOARDS;
  const [row] = await db
    .select({
      any: sql<number>`count(*)::int`,
      inApp: sql<number>`count(*) FILTER (WHERE ${customDashboards.showInApp})::int`,
    })
    .from(customDashboards)
    .where(
      and(
        eq(customDashboards.organizationId, organizationId),
        isNull(customDashboards.deletedAt),
        sql`(jsonb_exists(COALESCE(${customDashboards.visibleToUserIds}, '[]'::jsonb), ${userId})
          OR jsonb_exists(COALESCE(${customDashboards.visibleToRoles}, '[]'::jsonb), ${role ?? ''}))`,
      ),
    );
  return { any: (row?.any ?? 0) > 0, inApp: (row?.inApp ?? 0) > 0 };
}
