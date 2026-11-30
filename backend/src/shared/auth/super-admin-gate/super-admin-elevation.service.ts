import { Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import {
  superAdminElevations,
  superAdminGateAudit,
} from '../../../core/database/schema/super_admin_gate.js';
import {
  GATE_SETTINGS_KEY,
  SALES_FUNNEL_SETTINGS_KEY,
  parseGateSettings,
  sha256,
  shouldAuditRequest,
  type SuperAdminGateSettings,
} from './gate-settings.util.js';

export interface ActiveElevation {
  id: string;
  expiresAt: string;
  organizationId: string | null;
  method: string;
}

export interface GateAuditInput {
  userId?: string | null;
  organizationId?: string | null;
  elevationId?: string | null;
  event: string;
  httpMethod?: string | null;
  path?: string | null;
  ok?: boolean;
  detail?: Record<string, unknown>;
  ip?: string | null;
}

const SETTINGS_CACHE_MS = 15_000;
const LAST_SEEN_EVERY_MS = 60_000;

/**
 * Checks a tab's Super Admin elevation token on every request (called by JwtStrategy).
 * A token works only while: the gate is on, it is not expired or revoked, it belongs to the
 * signed-in user, the browser is the one that unlocked it, and the user is still an allowed
 * owner/admin of the gate org (not blocked). Every action taken with it is audited.
 */
@Injectable()
export class SuperAdminElevationService {
  private readonly logger = new Logger(SuperAdminElevationService.name);
  private settingsCache: { at: number; value: SuperAdminGateSettings; gateOrgId: string | null } | null = null;
  private lastSeen = new Map<string, number>();

  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** Settings plus the org the gate works in (the configured org, else the Leadhood org). */
  async loadSettings(fresh = false): Promise<{ settings: SuperAdminGateSettings; gateOrgId: string | null }> {
    const c = this.settingsCache;
    if (!fresh && c && Date.now() - c.at < SETTINGS_CACHE_MS) {
      return { settings: c.value, gateOrgId: c.gateOrgId };
    }
    const rows = await this.db
      .select({ key: platformSettings.key, value: platformSettings.value })
      .from(platformSettings)
      .where(eq(platformSettings.key, GATE_SETTINGS_KEY));
    const settings = parseGateSettings(rows[0]?.value);
    let gateOrgId = settings.organizationId;
    if (!gateOrgId) {
      const [funnel] = await this.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, SALES_FUNNEL_SETTINGS_KEY))
        .limit(1);
      const id = (funnel?.value as any)?.organizationId;
      gateOrgId = typeof id === 'string' && id ? id : null;
    }
    this.settingsCache = { at: Date.now(), value: settings, gateOrgId };
    return { settings, gateOrgId };
  }

  invalidateSettings() {
    this.settingsCache = null;
  }

  /** The user's role in the gate org when it is one the gate allows (and not blocked). */
  async allowedRole(userId: string, settings: SuperAdminGateSettings, gateOrgId: string | null) {
    if (!gateOrgId) return null;
    const [m] = await this.db
      .select({ role: organizationMemberships.role, blockedAt: organizationMemberships.blockedAt })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, userId),
          eq(organizationMemberships.organizationId, gateOrgId),
        ),
      )
      .limit(1);
    if (!m || m.blockedAt) return null;
    return settings.roles.includes(String(m.role)) ? String(m.role) : null;
  }

  async resolve(
    token: string,
    userId: string,
    ctx: { userAgent?: string | null; ip?: string | null; method?: string; path?: string },
  ): Promise<ActiveElevation | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    try {
      const { settings, gateOrgId } = await this.loadSettings();
      if (!settings.enabled) return null;
      const now = new Date();
      const [row] = await this.db
        .select()
        .from(superAdminElevations)
        .where(
          and(
            eq(superAdminElevations.tokenHash, sha256(token)),
            eq(superAdminElevations.channel, 'web'),
            isNull(superAdminElevations.revokedAt),
            gt(superAdminElevations.expiresAt, now),
          ),
        )
        .limit(1);
      if (!row || row.userId !== userId) return null;
      if (row.userAgentHash && row.userAgentHash !== sha256(String(ctx.userAgent || ''))) return null;
      // Bound to the gate org of today: moving the gate or losing the role ends it.
      if (row.organizationId && row.organizationId !== gateOrgId) return null;
      if (!(await this.allowedRole(userId, settings, gateOrgId))) return null;

      const seen = this.lastSeen.get(row.id) || 0;
      if (Date.now() - seen > LAST_SEEN_EVERY_MS) {
        this.lastSeen.set(row.id, Date.now());
        if (this.lastSeen.size > 500) this.lastSeen.clear();
        void this.db
          .update(superAdminElevations)
          .set({ lastSeenAt: now })
          .where(eq(superAdminElevations.id, row.id))
          .catch(() => undefined);
      }
      if (ctx.method && ctx.path && shouldAuditRequest(ctx.method, ctx.path)) {
        void this.audit({
          userId,
          organizationId: row.organizationId,
          elevationId: row.id,
          event: 'action',
          httpMethod: ctx.method,
          path: ctx.path,
          ip: ctx.ip,
        });
      }
      return {
        id: row.id,
        expiresAt: row.expiresAt.toISOString(),
        organizationId: row.organizationId,
        method: row.method,
      };
    } catch (err: any) {
      // Fail closed: no elevation when the check itself breaks.
      this.logger.warn(`Elevation check failed: ${err?.message || err}`);
      return null;
    }
  }

  /**
   * The person's open MCP (AI) session from the gate, when the gate still lets them in. Checked on
   * every MCP request; works on a connection shared between orgs (it follows the person).
   */
  async activeMcpElevation(userId: string): Promise<ActiveElevation | null> {
    try {
      const { settings, gateOrgId } = await this.loadSettings();
      if (!settings.enabled) return null;
      const [row] = await this.db
        .select()
        .from(superAdminElevations)
        .where(
          and(
            eq(superAdminElevations.userId, userId),
            eq(superAdminElevations.channel, 'mcp'),
            isNull(superAdminElevations.revokedAt),
            gt(superAdminElevations.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(superAdminElevations.expiresAt))
        .limit(1);
      if (!row) return null;
      if (row.organizationId && row.organizationId !== gateOrgId) return null;
      if (!(await this.allowedRole(userId, settings, gateOrgId))) return null;
      return {
        id: row.id,
        expiresAt: row.expiresAt.toISOString(),
        organizationId: row.organizationId,
        method: row.method,
      };
    } catch (err: any) {
      this.logger.warn(`MCP elevation check failed: ${err?.message || err}`);
      return null;
    }
  }

  async revokeAllForUser(userId: string, reason: string) {
    const rows = await this.db
      .update(superAdminElevations)
      .set({ revokedAt: new Date() })
      .where(and(eq(superAdminElevations.userId, userId), isNull(superAdminElevations.revokedAt)))
      .returning({ id: superAdminElevations.id });
    for (const r of rows) {
      await this.audit({ userId, elevationId: r.id, event: 'exit', detail: { reason } });
    }
    return rows.length;
  }

  async revokeAll(reason: string, byUserId: string | null) {
    const rows = await this.db
      .update(superAdminElevations)
      .set({ revokedAt: new Date() })
      .where(and(isNull(superAdminElevations.revokedAt), gt(superAdminElevations.expiresAt, new Date())))
      .returning({ id: superAdminElevations.id, userId: superAdminElevations.userId });
    for (const r of rows) {
      await this.audit({ userId: r.userId, elevationId: r.id, event: 'exit', detail: { reason, by: byUserId } });
    }
    return rows.length;
  }

  async audit(input: GateAuditInput) {
    try {
      await this.db.insert(superAdminGateAudit).values({
        userId: input.userId ?? null,
        organizationId: input.organizationId ?? null,
        elevationId: input.elevationId ?? null,
        event: input.event.slice(0, 32),
        httpMethod: input.httpMethod?.slice(0, 8) ?? null,
        path: input.path?.slice(0, 512) ?? null,
        ok: input.ok ?? true,
        detail: input.detail ?? {},
        ip: input.ip?.slice(0, 64) ?? null,
      });
    } catch (err: any) {
      this.logger.warn(`Gate audit write failed: ${err?.message || err}`);
    }
  }
}
