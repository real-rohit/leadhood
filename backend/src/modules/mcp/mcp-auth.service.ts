import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  businessProfiles,
  organizationMemberships,
  organizations,
  users,
} from '../../core/database/schema/index.js';
import { organizationNameSql } from '../../shared/utils/business-profile.util.js';
import { McpKeysService } from './mcp-keys.service.js';
import type { McpActor } from './mcp-tool.util.js';
import {
  CAPTURE_CLIENT_TYPE,
  CAPTURE_SCOPES,
  LEGACY_CAPTURE_KEY_SUNSET,
  isLegacyCaptureKeyName,
} from './mcp.constants.js';
import { envAllows, workspaceTypeOf } from '../admin/org-modules.registry.js';
import { resolveSubscription } from '../onboarding/subscription.util.js';
import { SuperAdminElevationService } from '../../shared/auth/super-admin-gate/super-admin-elevation.service.js';

@Injectable()
export class McpAuthService {
  private readonly logger = new Logger(McpAuthService.name);

  constructor(
    private readonly keys: McpKeysService,
    private readonly db: DatabaseService,
    @Optional() private readonly elevations?: SuperAdminElevationService,
  ) {}

  extractBearer(headers: Record<string, unknown>): string | null {
    const auth = this.header(headers, 'authorization');
    if (auth?.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim();
    }
    const apiKey =
      this.header(headers, 'x-api-key') || this.header(headers, 'x-mcp-key');
    return apiKey?.trim() || null;
  }

  private header(
    headers: Record<string, unknown>,
    name: string,
  ): string | undefined {
    const raw = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(raw)) return String(raw[0] || '');
    return typeof raw === 'string' || typeof raw === 'number'
      ? String(raw)
      : undefined;
  }

  async authenticate(
    headers: Record<string, unknown>,
  ): Promise<McpActor | null> {
    const token = this.extractBearer(headers);
    if (!token) return null;
    const key = await this.keys.resolveKey(token);
    if (!key) return null;
    // Leadhood Capture extension: capture scopes and tools only, this org only. Keys from 1.5.0
    // and older (every scope, no expiry) are held to the same and end at the sunset date.
    const legacyCapture =
      key.clientType !== CAPTURE_CLIENT_TYPE &&
      isLegacyCaptureKeyName(key.name);
    if (legacyCapture && Date.now() >= LEGACY_CAPTURE_KEY_SUNSET.getTime())
      return null;
    const capture = key.clientType === CAPTURE_CLIENT_TYPE || legacyCapture;

    let userId = key.createdByUserId || '';
    let role = 'owner';
    let personal = false;
    let grantedPermissions: string[] = [];
    if (key.createdByUserId) {
      const [membership] = await this.db.db
        .select({
          userId: organizationMemberships.userId,
          role: organizationMemberships.role,
          permissions: organizationMemberships.permissions,
          blockedAt: organizationMemberships.blockedAt,
        })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.userId, key.createdByUserId),
            eq(organizationMemberships.organizationId, key.organizationId),
          ),
        )
        .limit(1);
      // A blocked member's keys stop working at once.
      if (membership?.blockedAt) return null;
      if (!membership) {
        // The creator left the org (removed member): the key no longer acts for anyone.
        // Only a super admin's key (made while viewing a tenant) keeps acting as owner.
        const [creator] = await this.db.db
          .select({
            isSuperAdmin: users.isSuperAdmin,
            deletedAt: users.deletedAt,
          })
          .from(users)
          .where(eq(users.id, key.createdByUserId))
          .limit(1);
        if (!creator?.isSuperAdmin || creator.deletedAt) {
          this.logger.warn(
            `MCP key ${key.id} refused: its creator is no longer a member`,
          );
          return null;
        }
      }
      if (membership) {
        personal = true;
        userId = membership.userId;
        role = membership.role;
        grantedPermissions = Array.isArray(membership.permissions)
          ? membership.permissions
          : [];
      }
    }
    if (!userId) {
      const [owner] = await this.db.db
        .select({
          userId: organizationMemberships.userId,
          role: organizationMemberships.role,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(users.id, organizationMemberships.userId))
        .where(
          and(
            eq(organizationMemberships.organizationId, key.organizationId),
            eq(organizationMemberships.role, 'owner'),
            isNull(users.deletedAt),
          ),
        )
        .orderBy(asc(organizationMemberships.createdAt))
        .limit(1);
      if (owner) {
        userId = owner.userId;
        role = owner.role;
      }
    }
    if (!userId) {
      this.logger.warn(`MCP key ${key.id} has no acting user`);
      return null;
    }
    // A frozen (suspended) or deleted person's keys stop working at once, like their app login.
    if (key.createdByUserId) {
      const [person] = await this.db.db
        .select({ status: users.status, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, key.createdByUserId))
        .limit(1);
      if (!person || person.deletedAt || person.status === 'suspended') {
        this.logger.warn(`MCP key ${key.id} refused: its creator is frozen or deleted`);
        return null;
      }
    }
    const allOrganizations =
      !capture && personal && key.allOrganizations !== false;
    let superAdmin = false;
    if (allOrganizations && envAllows(MCP_SUPER_ADMIN_REACH_ENV)) {
      const [u] = await this.db.db
        .select({
          isSuperAdmin: users.isSuperAdmin,
          deletedAt: users.deletedAt,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      superAdmin = Boolean(u?.isSuperAdmin && !u.deletedAt);
    }
    // Super Admin gate (plan 9.3): an owner/admin of the Leadhood org who unlocked "also for my AI"
    // with the PIN / OTP in Leadhood gets the Super Admin tools on their own connections for that
    // time. It follows the person, so a connection shared with another org (e.g. Stone Expert)
    // works too; checked on every request.
    let superAdminElevationId: string | null = null;
    if (!superAdmin && allOrganizations && envAllows(MCP_SUPER_ADMIN_REACH_ENV) && this.elevations) {
      const elevation = await this.elevations.activeMcpElevation(userId);
      if (elevation) {
        superAdmin = true;
        superAdminElevationId = elevation.id;
      }
    }
    return {
      organizationId: key.organizationId,
      userId,
      role,
      grantedPermissions,
      scopes: capture ? [...CAPTURE_SCOPES] : key.scopes || ['*'],
      apiKeyId: key.id,
      clientType: capture ? CAPTURE_CLIENT_TYPE : key.clientType || 'custom',
      homeOrganizationId: key.organizationId,
      // Only a key acting as its own creator can follow that person to other orgs.
      allOrganizations,
      ...(superAdmin ? { superAdmin: true } : {}),
      ...(superAdminElevationId ? { superAdminElevationId } : {}),
    };
  }

  /**
   * Orgs this connection can act in: the org it was made in, plus (when
   * allowed) every other live org where its user is owner or admin. New orgs
   * join automatically; a removed membership drops out at once.
   */
  async accessibleOrganizations(actor: McpActor): Promise<McpOrganization[]> {
    const home = actor.homeOrganizationId || actor.organizationId;
    const rows = await this.db.db
      .select({
        id: organizations.id,
        name: organizationNameSql,
        slug: organizations.slug,
        role: organizationMemberships.role,
        permissions: organizationMemberships.permissions,
      })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .leftJoin(
        businessProfiles,
        eq(businessProfiles.organizationId, organizations.id),
      )
      .where(
        and(
          eq(organizationMemberships.userId, actor.userId),
          isNull(organizations.deletedAt),
          actor.allOrganizations
            ? inArray(organizationMemberships.role, [...MCP_ORG_ROLES])
            : eq(organizationMemberships.organizationId, home),
        ),
      )
      .orderBy(organizationNameSql);
    const list: McpOrganization[] = rows.map((r) => ({
      id: r.id,
      name: r.name || r.slug,
      slug: r.slug,
      role: r.role,
      permissions: Array.isArray(r.permissions) ? r.permissions : [],
      isDefault: r.id === home,
    }));
    if (actor.superAdmin) {
      // Super Admin reach: every live org; where not a member, act as owner (like web View tenant).
      const all = await this.db.db
        .select({
          id: organizations.id,
          name: organizationNameSql,
          slug: organizations.slug,
          settings: organizations.settings,
        })
        .from(organizations)
        .leftJoin(
          businessProfiles,
          eq(businessProfiles.organizationId, organizations.id),
        )
        .where(isNull(organizations.deletedAt))
        .orderBy(organizationNameSql);
      const byId = new Map(list.map((o) => [o.id, o]));
      for (const o of all) {
        const settings = (o.settings || {}) as Record<string, unknown>;
        const extra = {
          workspaceType: workspaceTypeOf(settings),
          plan:
            resolveSubscription(settings as Record<string, any>).plan ?? null,
        };
        const member = byId.get(o.id);
        if (member) {
          Object.assign(member, extra);
          continue;
        }
        list.push({
          id: o.id,
          name: o.name || o.slug,
          slug: o.slug,
          role: 'owner',
          permissions: [],
          isDefault: o.id === home,
          viaSuperAdmin: true,
          ...extra,
        });
      }
    }
    if (!list.some((o) => o.isDefault)) {
      // The home org always works (e.g. a key acting as the org owner).
      const [org] = await this.db.db
        .select({
          id: organizations.id,
          name: organizationNameSql,
          slug: organizations.slug,
        })
        .from(organizations)
        .leftJoin(
          businessProfiles,
          eq(businessProfiles.organizationId, organizations.id),
        )
        .where(eq(organizations.id, home))
        .limit(1);
      if (org) {
        list.unshift({
          id: org.id,
          name: org.name || org.slug,
          slug: org.slug,
          role: actor.role,
          permissions: actor.grantedPermissions || [],
          isDefault: true,
        });
      }
    }
    return list.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  }

  /**
   * The actor for one tool call. `organization` (id, slug or name, any case)
   * picks the org; empty keeps the connection's default org.
   */
  async actorForOrganization(
    actor: McpActor,
    organization: unknown,
  ): Promise<McpActor> {
    const ref = typeof organization === 'string' ? organization.trim() : '';
    if (!ref) return actor;
    const orgs = await this.accessibleOrganizations(actor);
    const needle = ref.toLowerCase();
    const matches = orgs.filter(
      (o) =>
        o.id === ref ||
        o.slug.toLowerCase() === needle ||
        o.name.toLowerCase() === needle,
    );
    const target =
      matches.length === 1
        ? matches[0]
        : orgs.filter((o) => o.name.toLowerCase().includes(needle)).length === 1
          ? orgs.find((o) => o.name.toLowerCase().includes(needle))
          : undefined;
    if (!target) {
      throw new BadRequestException(
        `Unknown organization "${ref}". This connection can use: ` +
          orgs.map((o) => `${o.name} (${o.id})`).join(', '),
      );
    }
    if (target.id === actor.organizationId) return actor;
    return {
      ...actor,
      organizationId: target.id,
      role: target.role,
      grantedPermissions: target.permissions,
      ...(target.viaSuperAdmin
        ? { viaSuperAdmin: true }
        : { viaSuperAdmin: undefined }),
    };
  }
}

/** Roles a multi-org connection can act as in the user's other orgs. */
export const MCP_ORG_ROLES = ['owner', 'admin'] as const;

/** Server kill-switch for Super Admin MCP reach (unset = on; false / 0 / off = memberships only). */
export const MCP_SUPER_ADMIN_REACH_ENV = 'MCP_SUPER_ADMIN_REACH';

export type McpOrganization = {
  id: string;
  name: string;
  slug: string;
  role: string;
  permissions: string[];
  isDefault: boolean;
  /** Reached through Super Admin (not a member): acts as owner. */
  viaSuperAdmin?: boolean;
  workspaceType?: string;
  plan?: string | null;
};
