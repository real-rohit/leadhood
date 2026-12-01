import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { resolveOrgTimezone } from '../../shared/utils/org-timezone.util.js';

/** The platform's own day (Leadhood runs in India) for "today" and the signup chart. */
const PLATFORM_TZ = 'Asia/Kolkata';
const ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
type Role = (typeof ROLES)[number];

/** cost_estimate is text; anything that is not a plain number counts as 0. */
const COST = sql.raw(
  `CASE WHEN cost_estimate ~ '^[0-9]+(\\.[0-9]+)?$' THEN cost_estimate::numeric ELSE 0 END`,
);

type OrgMetrics = {
  membersCount: number;
  leadsTotal: number;
  leads7d: number;
  messages7d: number;
  lastActivityAt: string | null;
  whatsapp: { total: number; connected: number };
  aiCost30d: number;
};

/**
 * Read models and controls for the Super Admin Console
 * (docs/future-plans/admin-console-redesign.md).
 */
@Injectable()
export class AdminConsoleService {
  constructor(private readonly dbService: DatabaseService) {}

  private async rows<T>(query: SQL): Promise<T[]> {
    return (await this.dbService.db.execute(query)) as unknown as T[];
  }

  // ── Overview ──────────────────────────────────────────────────────────

  async overview() {
    const [orgs, metrics] = await Promise.all([
      this.liveOrganizations(),
      this.metricsByOrg(),
    ]);
    const statusCount = { active: 0, trial: 0, expired: 0, suspended: 0, pending_payment: 0 };
    for (const o of orgs) statusCount[o.subscription.status] += 1;

    const [users] = await this.rows<{
      total: number;
      superadmins: number;
      active7d: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL) AS total,
        (SELECT count(*)::int FROM users WHERE deleted_at IS NULL AND is_super_admin) AS superadmins,
        (SELECT count(DISTINCT rt.user_id)::int FROM refresh_tokens rt
          JOIN users u ON u.id = rt.user_id AND u.deleted_at IS NULL
          WHERE rt.created_at >= now() - interval '7 days') AS active7d`);
    const [leads] = await this.rows<{
      total: number;
      today: number;
      week: number;
    }>(sql`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE created_at >= ${this.startOfTodaySql()})::int AS today,
        count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS week
      FROM leads WHERE deleted_at IS NULL`);
    const [messages] = await this.rows<{ day: number; week: number }>(sql`
      SELECT count(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS day,
        count(*)::int AS week
      FROM messages WHERE deleted_at IS NULL AND created_at >= now() - interval '7 days'`);
    const [ai] = await this.rows<{ cost: string; tokens: string }>(sql`
      SELECT coalesce(sum(${COST}), 0)::text AS cost, coalesce(sum(total_tokens), 0)::text AS tokens
      FROM ai_usage_logs WHERE created_at >= now() - interval '30 days'`);
    const signups = await this.rows<{
      date: string;
      organizations: number;
    }>(sql`
      SELECT to_char(d, 'YYYY-MM-DD') AS date, count(o.id)::int AS organizations
      FROM generate_series(
        (now() AT TIME ZONE ${PLATFORM_TZ})::date - 29,
        (now() AT TIME ZONE ${PLATFORM_TZ})::date,
        interval '1 day') AS d
      LEFT JOIN organizations o ON o.deleted_at IS NULL
        AND (o.created_at AT TIME ZONE ${PLATFORM_TZ})::date = d::date
      GROUP BY d ORDER BY d`);

    let waTotal = 0;
    let waConnected = 0;
    for (const m of metrics.values()) {
      waTotal += m.whatsapp.total;
      waConnected += m.whatsapp.connected;
    }
    const thirtyDaysAgo = Date.now() - 30 * 86_400_000;

    return {
      generatedAt: new Date().toISOString(),
      organizations: {
        total: orgs.length,
        ...statusCount,
        newLast30Days: orgs.filter(
          (o) => new Date(o.createdAt).getTime() >= thirtyDaysAgo,
        ).length,
      },
      users: {
        total: Number(users?.total) || 0,
        activeLast7Days: Number(users?.active7d) || 0,
        superAdmins: Number(users?.superadmins) || 0,
      },
      leads: {
        total: Number(leads?.total) || 0,
        today: Number(leads?.today) || 0,
        last7Days: Number(leads?.week) || 0,
      },
      messages: {
        last24h: Number(messages?.day) || 0,
        last7Days: Number(messages?.week) || 0,
      },
      whatsapp: {
        total: waTotal,
        connected: waConnected,
        disconnected: waTotal - waConnected,
      },
      ai: {
        costLast30Days: round2(Number(ai?.cost) || 0),
        tokensLast30Days: Number(ai?.tokens) || 0,
      },
      signups: signups.map((s) => ({
        date: s.date,
        organizations: Number(s.organizations) || 0,
      })),
      attention: this.attention(orgs, metrics),
    };
  }

  /** Orgs a superadmin should look at, most urgent first. */
  private attention(
    orgs: Awaited<ReturnType<AdminConsoleService['liveOrganizations']>>,
    metrics: Map<string, OrgMetrics>,
  ) {
    const out: Array<{
      organizationId: string;
      name: string;
      kind: 'trial_expiring' | 'expired' | 'whatsapp_disconnected' | 'inactive';
      detail: string;
      rank: number;
    }> = [];
    const weekAgo = Date.now() - 7 * 86_400_000;
    for (const o of orgs) {
      const s = o.subscription;
      const m = metrics.get(o.id);
      if (s.status === 'expired') {
        out.push({
          organizationId: o.id,
          name: o.name,
          kind: 'expired',
          detail: 'Trial expired: the org is locked',
          rank: 0,
        });
      } else if (
        s.status === 'trial' &&
        s.daysRemaining !== null &&
        s.daysRemaining <= 3
      ) {
        out.push({
          organizationId: o.id,
          name: o.name,
          kind: 'trial_expiring',
          detail:
            s.daysRemaining <= 1
              ? `Trial ends in ${s.hoursRemaining ?? 0}h`
              : `Trial ends in ${s.daysRemaining} days`,
          rank: 1,
        });
      }
      if (s.status === 'suspended' || s.status === 'expired') continue;
      if (m && m.whatsapp.total > m.whatsapp.connected) {
        out.push({
          organizationId: o.id,
          name: o.name,
          kind: 'whatsapp_disconnected',
          detail: `${m.whatsapp.total - m.whatsapp.connected} of ${m.whatsapp.total} WhatsApp numbers disconnected`,
          rank: 2,
        });
      }
      const last = m?.lastActivityAt ? new Date(m.lastActivityAt).getTime() : 0;
      if (new Date(o.createdAt).getTime() < weekAgo && last < weekAgo) {
        out.push({
          organizationId: o.id,
          name: o.name,
          kind: 'inactive',
          detail: m?.lastActivityAt
            ? 'No chats in the last 7 days'
            : 'No chats yet',
          rank: 3,
        });
      }
    }
    return out
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
      .slice(0, 25)
      .map(({ rank: _rank, ...rest }) => rest);
  }

  private startOfTodaySql() {
    return sql`(date_trunc('day', now() AT TIME ZONE ${PLATFORM_TZ}) AT TIME ZONE ${PLATFORM_TZ})`;
  }

  // ── Organizations ────────────────────────────────────────────────────

  private async liveOrganizations() {
    const rows = await this.rows<{
      id: string;
      name: string;
      slug: string;
      created_at: string;
      settings: Record<string, any>;
    }>(sql`
      SELECT o.id, coalesce(nullif(trim(bp.company_name), ''), o.slug) AS name, o.slug,
        o.created_at, o.settings
      FROM organizations o
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      WHERE o.deleted_at IS NULL
      ORDER BY o.created_at DESC`);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      createdAt: new Date(r.created_at).toISOString(),
      settings: r.settings || {},
      subscription: resolveSubscription(r.settings || {}),
    }));
  }

  /** Headline numbers per org, one grouped query per table. */
  private async metricsByOrg(orgId?: string): Promise<Map<string, OrgMetrics>> {
    const only = (col: string) =>
      orgId ? sql`AND ${sql.raw(col)} = ${orgId}` : sql``;
    const [members, leads, messages, activity, whatsapp, ai] =
      await Promise.all([
        this.rows<{ org: string; n: number }>(sql`
        SELECT m.organization_id AS org, count(*)::int AS n
        FROM organization_memberships m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE true ${only('m.organization_id')} GROUP BY 1`),
        this.rows<{ org: string; total: number; week: number }>(sql`
        SELECT organization_id AS org, count(*)::int AS total,
          count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS week
        FROM leads WHERE deleted_at IS NULL ${only('organization_id')} GROUP BY 1`),
        this.rows<{ org: string; n: number }>(sql`
        SELECT organization_id AS org, count(*)::int AS n FROM messages
        WHERE deleted_at IS NULL AND created_at >= now() - interval '7 days' ${only('organization_id')}
        GROUP BY 1`),
        this.rows<{ org: string; last: string | null }>(sql`
        SELECT organization_id AS org, max(last_message_at) AS last FROM conversations
        WHERE deleted_at IS NULL ${only('organization_id')} GROUP BY 1`),
        this.rows<{ org: string; total: number; connected: number }>(sql`
        SELECT organization_id AS org, count(*)::int AS total,
          count(*) FILTER (WHERE status = 'CONNECTED')::int AS connected
        FROM whatsapp_instances WHERE true ${only('organization_id')} GROUP BY 1`),
        this.rows<{ org: string; cost: string }>(sql`
        SELECT organization_id AS org, sum(${COST})::text AS cost FROM ai_usage_logs
        WHERE created_at >= now() - interval '30 days' ${only('organization_id')} GROUP BY 1`),
      ]);
    const out = new Map<string, OrgMetrics>();
    const get = (org: string) => {
      let m = out.get(org);
      if (!m) {
        m = {
          membersCount: 0,
          leadsTotal: 0,
          leads7d: 0,
          messages7d: 0,
          lastActivityAt: null,
          whatsapp: { total: 0, connected: 0 },
          aiCost30d: 0,
        };
        out.set(org, m);
      }
      return m;
    };
    for (const r of members) get(r.org).membersCount = Number(r.n);
    for (const r of leads) {
      get(r.org).leadsTotal = Number(r.total);
      get(r.org).leads7d = Number(r.week);
    }
    for (const r of messages) get(r.org).messages7d = Number(r.n);
    for (const r of activity) {
      get(r.org).lastActivityAt = r.last
        ? new Date(r.last).toISOString()
        : null;
    }
    for (const r of whatsapp) {
      get(r.org).whatsapp = {
        total: Number(r.total),
        connected: Number(r.connected),
      };
    }
    for (const r of ai) get(r.org).aiCost30d = round2(Number(r.cost) || 0);
    return out;
  }

  private emptyMetrics(): OrgMetrics {
    return {
      membersCount: 0,
      leadsTotal: 0,
      leads7d: 0,
      messages7d: 0,
      lastActivityAt: null,
      whatsapp: { total: 0, connected: 0 },
      aiCost30d: 0,
    };
  }

  async listOrganizations() {
    const [orgs, metrics, owners] = await Promise.all([
      this.liveOrganizations(),
      this.metricsByOrg(),
      this.rows<{ org: string; id: string; name: string; email: string }>(sql`
        SELECT m.organization_id AS org, u.id, u.name, u.email
        FROM organization_memberships m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.role = 'owner' ORDER BY m.created_at`),
    ]);
    const ownersByOrg = new Map<
      string,
      Array<{ id: string; name: string; email: string }>
    >();
    for (const o of owners) {
      const list = ownersByOrg.get(o.org) || [];
      list.push({ id: o.id, name: o.name, email: o.email });
      ownersByOrg.set(o.org, list);
    }
    return {
      organizations: orgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        createdAt: o.createdAt,
        subscription: o.subscription,
        owners: ownersByOrg.get(o.id) || [],
        ...(metrics.get(o.id) || this.emptyMetrics()),
      })),
    };
  }

  async organizationDetail(organizationId: string) {
    const org = (await this.liveOrganizations()).find(
      (o) => o.id === organizationId,
    );
    if (!org) throw new NotFoundException('Organization not found');
    const [metrics, members, instances, [mcp]] = await Promise.all([
      this.metricsByOrg(organizationId),
      this.rows<{
        id: string;
        name: string;
        email: string;
        role: Role;
        status: string;
        last_login: string | null;
        others: number;
      }>(sql`
        SELECT u.id, u.name, u.email, m.role, u.status,
          (SELECT max(rt.created_at) FROM refresh_tokens rt WHERE rt.user_id = u.id) AS last_login,
          (SELECT count(*)::int FROM organization_memberships m2
            JOIN organizations o2 ON o2.id = m2.organization_id AND o2.deleted_at IS NULL
            WHERE m2.user_id = u.id AND m2.organization_id <> m.organization_id) AS others
        FROM organization_memberships m JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL
        WHERE m.organization_id = ${organizationId}
        ORDER BY array_position(ARRAY['owner','admin','manager','agent']::text[], m.role::text), u.name`),
      this.rows<{
        id: string;
        name: string;
        phone_number: string | null;
        status: string;
        provider: string;
        last_seen_at: string | null;
      }>(sql`
        SELECT id, name, phone_number, status, provider, last_seen_at FROM whatsapp_instances
        WHERE organization_id = ${organizationId} ORDER BY name`),
      this.rows<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM mcp_api_keys
        WHERE organization_id = ${organizationId} AND revoked_at IS NULL`),
    ]);
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      createdAt: org.createdAt,
      timezone: resolveOrgTimezone(org.settings),
      subscription: org.subscription,
      metrics: {
        ...(metrics.get(org.id) || this.emptyMetrics()),
        mcpConnections: Number(mcp?.n) || 0,
      },
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        role: m.role,
        status: m.status,
        lastLoginAt: m.last_login ? new Date(m.last_login).toISOString() : null,
        otherOrganizations: Number(m.others) || 0,
      })),
      whatsappInstances: instances.map((i) => ({
        id: i.id,
        name: i.name,
        phoneNumber: i.phone_number,
        status: i.status,
        provider: i.provider,
        lastSeenAt: i.last_seen_at
          ? new Date(i.last_seen_at).toISOString()
          : null,
      })),
    };
  }

  // ── People ───────────────────────────────────────────────────────────

  async listUsers(params: {
    q?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }) {
    const limit = Math.min(Math.max(Number(params.limit) || 50, 1), 200);
    const offset = Math.max(Number(params.offset) || 0, 0);
    const q = (params.q || '').trim();
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const where = sql`u.deleted_at IS NULL
      ${q ? sql`AND (u.email ILIKE ${like} OR u.name ILIKE ${like})` : sql``}
      ${params.status === 'active' || params.status === 'suspended' ? sql`AND u.status = ${params.status}` : sql``}`;
    const [[count], rows] = await Promise.all([
      this.rows<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM users u WHERE ${where}`,
      ),
      this.rows<{
        id: string;
        name: string;
        email: string;
        status: string;
        is_super_admin: boolean;
        created_at: string;
        last_login: string | null;
        organizations: Array<{ id: string; name: string; role: string }> | null;
      }>(sql`
        SELECT u.id, u.name, u.email, u.status, u.is_super_admin, u.created_at,
          (SELECT max(rt.created_at) FROM refresh_tokens rt WHERE rt.user_id = u.id) AS last_login,
          (SELECT json_agg(json_build_object(
              'id', o.id,
              'name', coalesce(nullif(trim(bp.company_name), ''), o.slug),
              'role', m.role) ORDER BY o.slug)
            FROM organization_memberships m
            JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL
            LEFT JOIN business_profiles bp ON bp.organization_id = o.id
            WHERE m.user_id = u.id) AS organizations
        FROM users u WHERE ${where}
        ORDER BY u.created_at DESC
        LIMIT ${limit} OFFSET ${offset}`),
    ]);
    return {
      total: Number(count?.n) || 0,
      users: rows.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        status: u.status,
        isSuperAdmin: Boolean(u.is_super_admin),
        createdAt: new Date(u.created_at).toISOString(),
        lastLoginAt: u.last_login ? new Date(u.last_login).toISOString() : null,
        organizations: u.organizations || [],
      })),
    };
  }

  async setUserStatus(userId: string, status: 'active' | 'suspended') {
    const [user] = await this.rows<{ id: string; is_super_admin: boolean }>(sql`
      SELECT id, is_super_admin FROM users WHERE id = ${userId} AND deleted_at IS NULL`);
    if (!user) throw new NotFoundException('User not found');
    if (status === 'suspended' && user.is_super_admin) {
      throw new ForbiddenException(
        'A superadmin account cannot be suspended here',
      );
    }
    await this.dbService.db.transaction(async (tx) => {
      await tx.execute(
        sql`UPDATE users SET status = ${status}, updated_at = now() WHERE id = ${userId}`,
      );
      if (status === 'suspended') {
        // Signed-in devices lose access at once.
        await tx.execute(sql`UPDATE refresh_tokens SET revoked_at = now()
          WHERE user_id = ${userId} AND revoked_at IS NULL`);
      }
    });
    return { ok: true, id: userId, status };
  }

  // ── Members of an org ────────────────────────────────────────────────

  private assertRole(role: unknown): Role {
    if (!ROLES.includes(role as Role)) {
      throw new BadRequestException(`role must be one of ${ROLES.join(', ')}`);
    }
    return role as Role;
  }

  private async assertLiveOrg(organizationId: string) {
    const [org] = await this.rows<{ id: string }>(sql`
      SELECT id FROM organizations WHERE id = ${organizationId} AND deleted_at IS NULL`);
    if (!org) throw new NotFoundException('Organization not found');
  }

  /** The last owner keeps the org reachable: never removed or demoted. */
  private async assertNotLastOwner(organizationId: string, userId: string) {
    const [row] = await this.rows<{ is_owner: boolean; owners: number }>(sql`
      SELECT
        EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id = ${organizationId}
          AND user_id = ${userId} AND role = 'owner') AS is_owner,
        (SELECT count(*)::int FROM organization_memberships m JOIN users u ON u.id = m.user_id
          AND u.deleted_at IS NULL WHERE m.organization_id = ${organizationId} AND m.role = 'owner') AS owners`);
    if (row?.is_owner && Number(row.owners) <= 1) {
      throw new BadRequestException(
        'This is the only owner of the organization. Make someone else owner first.',
      );
    }
  }

  /** Superadmin: put an existing login into an org with a role (or change it). */
  async addMember(organizationId: string, email: string, role: unknown) {
    const r = this.assertRole(role);
    await this.assertLiveOrg(organizationId);
    const [user] = await this.rows<{
      id: string;
      name: string;
      email: string;
    }>(sql`
      SELECT id, name, email FROM users
      WHERE lower(email) = ${email.trim().toLowerCase()} AND deleted_at IS NULL`);
    if (!user) {
      throw new NotFoundException(
        "No login with this email. New people are added from the org's Team page or by onboarding.",
      );
    }
    const [existing] = await this.rows<{ role: Role }>(sql`
      SELECT role FROM organization_memberships
      WHERE organization_id = ${organizationId} AND user_id = ${user.id}`);
    if (existing) {
      return this.changeRole(organizationId, user.id, r);
    }
    await this.dbService.db.execute(sql`
      INSERT INTO organization_memberships (user_id, organization_id, role)
      VALUES (${user.id}, ${organizationId}, ${r}::membership_role)`);
    return { ok: true, userId: user.id, role: r, added: true };
  }

  async changeRole(organizationId: string, userId: string, role: unknown) {
    const r = this.assertRole(role);
    if (r !== 'owner') await this.assertNotLastOwner(organizationId, userId);
    const updated = await this.rows<{ id: string }>(sql`
      UPDATE organization_memberships SET role = ${r}::membership_role, updated_at = now()
      WHERE organization_id = ${organizationId} AND user_id = ${userId} RETURNING id`);
    if (!updated.length)
      throw new NotFoundException('Not a member of this organization');
    return { ok: true, userId, role: r };
  }

  async removeMember(organizationId: string, userId: string) {
    await this.assertNotLastOwner(organizationId, userId);
    const removed = await this.dbService.db.transaction(async (tx) => {
      const rows = (await tx.execute(sql`
        DELETE FROM organization_memberships
        WHERE organization_id = ${organizationId} AND user_id = ${userId} RETURNING id`)) as unknown as Array<{
        id: string;
      }>;
      await tx.execute(sql`UPDATE organization_memberships SET reports_to_user_id = NULL
        WHERE organization_id = ${organizationId} AND reports_to_user_id = ${userId}`);
      return rows.length;
    });
    if (!removed)
      throw new NotFoundException('Not a member of this organization');
    return { ok: true, userId };
  }
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
