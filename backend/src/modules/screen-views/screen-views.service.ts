import { ForbiddenException, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { screenViews } from '../../core/database/schema/index.js';
import {
  buildUsageSummary,
  cleanScreenViews,
  resolveRange,
  type DailyAggRow,
  type LastSeenRow,
  type MemberAggRow,
  type RouteAggRow,
} from './screen-views.util.js';

const READER_ROLES = new Set(['owner', 'admin', 'super_admin']);
const MEMBER_ROLES = new Set(['owner', 'admin', 'manager', 'agent']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type UsageFilter = {
  from?: unknown;
  to?: unknown;
  role?: unknown;
  userId?: unknown;
  shell?: unknown;
};

/**
 * Screen-view tracking: members' browsers send batches of {route pattern, shell, start,
 * seconds}; owners / admins read the App usage summary. Only route patterns are stored.
 */
@Injectable()
export class ScreenViewsService {
  constructor(private readonly database: DatabaseService) {}

  private rows<T>(query: SQL): Promise<T[]> {
    return this.database.db.execute(query) as unknown as Promise<T[]>;
  }

  canRead(role: string | null | undefined) {
    return READER_ROLES.has(String(role ?? ''));
  }

  async record(organizationId: string, userId: string, batch: unknown) {
    const views = cleanScreenViews(batch);
    if (!views.length) return { saved: 0 };
    await this.database.db.insert(screenViews).values(
      views.map((v) => ({
        organizationId,
        userId,
        routePattern: v.routePattern,
        shell: v.shell,
        startedAt: v.startedAt,
        seconds: v.seconds,
      })),
    );
    return { saved: views.length };
  }

  async summary(organizationId: string, actorRole: string, filter: UsageFilter = {}) {
    if (!this.canRead(actorRole)) {
      throw new ForbiddenException('Only the owner or an admin can see app usage.');
    }
    const { from, to } = resolveRange(filter.from, filter.to);
    const role =
      typeof filter.role === 'string' && MEMBER_ROLES.has(filter.role) ? filter.role : null;
    const userId =
      typeof filter.userId === 'string' && UUID_RE.test(filter.userId) ? filter.userId : null;
    const shell =
      filter.shell === 'desktop' || filter.shell === 'classic' ? filter.shell : null;

    // IST calendar days: [from 00:00 IST, to+1 00:00 IST).
    const start = new Date(`${from}T00:00:00+05:30`);
    const end = new Date(Date.parse(`${to}T00:00:00+05:30`) + 86_400_000);

    const scope = sql`sv.organization_id = ${organizationId}
      ${userId ? sql`AND sv.user_id = ${userId}` : sql``}
      ${shell ? sql`AND sv.shell = ${shell}` : sql``}
      ${role ? sql`AND om.role = ${role}` : sql``}`;
    const range = sql`AND sv.started_at >= ${start.toISOString()} AND sv.started_at < ${end.toISOString()}`;
    const join = sql`FROM screen_views sv
      LEFT JOIN organization_memberships om
        ON om.organization_id = sv.organization_id AND om.user_id = sv.user_id`;

    const [routes, daily, members, lastSeenAllTime] = await Promise.all([
      this.rows<RouteAggRow>(sql`
        SELECT sv.route_pattern AS route,
          count(*)::int AS opens,
          coalesce(sum(sv.seconds), 0)::bigint AS total_seconds,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY sv.seconds) AS median_seconds,
          count(DISTINCT sv.user_id)::int AS members,
          count(*) FILTER (WHERE sv.shell = 'desktop')::int AS desktop_opens,
          coalesce(sum(sv.seconds) FILTER (WHERE sv.shell = 'desktop'), 0)::bigint AS desktop_seconds,
          max(sv.started_at) AS last_seen
        ${join}
        WHERE ${scope} ${range}
        GROUP BY sv.route_pattern
        ORDER BY opens DESC
        LIMIT 300`),
      this.rows<DailyAggRow>(sql`
        SELECT sv.route_pattern AS route,
          to_char(sv.started_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
          count(*)::int AS opens
        ${join}
        WHERE ${scope} ${range}
        GROUP BY 1, 2`),
      this.rows<MemberAggRow>(sql`
        SELECT sv.user_id, u.name, om.role::text AS role,
          count(*)::int AS opens,
          coalesce(sum(sv.seconds), 0)::bigint AS total_seconds,
          count(DISTINCT sv.route_pattern)::int AS screens,
          count(*) FILTER (WHERE sv.shell = 'desktop')::int AS desktop_opens,
          max(sv.started_at) AS last_seen
        ${join}
        LEFT JOIN users u ON u.id = sv.user_id
        WHERE ${scope} ${range}
        GROUP BY sv.user_id, u.name, om.role`),
      this.rows<LastSeenRow>(sql`
        SELECT sv.route_pattern AS route, max(sv.started_at) AS last_seen
        ${join}
        WHERE ${scope}
        GROUP BY sv.route_pattern
        LIMIT 500`),
    ]);

    return {
      ...buildUsageSummary({ from, to, routes, daily, members, lastSeenAllTime }),
      filter: { role, userId, shell },
    };
  }
}
