import { resolveProductDiscoverySettings } from '../products/discovery/product-discovery-settings.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { keepOrgSettingsSecrets } from '../../shared/utils/org-settings-secrets.util.js';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
  Logger,
} from '@nestjs/common';
import {
  hideOrgPhoneContactsSafe,
  newMemberPhoneKeys,
  removedMemberPhoneKeys,
  restoreOrgPhoneContactsSafe,
} from './org-phone-hide.util.js';
import { PlanLimitsService } from '../billing/plan-limits.service.js';
import { resolveEscalationAutoPool } from './escalation-auto-pool.util.js';
import { resolveProductMediaSettings } from '../products/product-media-settings.util.js';
import { resolveProductSharingSettings } from '../products/product-sharing-settings.util.js';
import { resolveProductFieldSettings } from '../products/product-fields-settings.util.js';
import { clearOrgTimezoneCache, normalizeTimeZone } from '../../shared/utils/org-timezone.util.js';
import * as bcrypt from 'bcrypt';
import { eq, and, isNull, ne, inArray, asc, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { productDiscoveryVersions } from '../../core/database/schema/products.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { normalizeBusinessName, saveBusinessProfile } from '../../shared/utils/business-profile.util.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { refreshTokens } from '../../core/database/schema/auth.js';
import {
  whatsappInstances,
  whatsappInstanceAllowedUsers,
} from '../../core/database/schema/whatsapp.js';
import { normalizeDefaultCountryCode } from '../leads/utils/phone.util.js';
import { DeleteMemberMode } from './dto/delete-member.dto.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { normalizeAllowedNavSections } from '../../core/auth/rbac/nav-sections.js';
import { normalizeGrantedPermissions } from '../../core/auth/rbac/permissions.js';
import { isTaskEngineLanguage } from '../../core/database/schema/task_engine.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  AI_AGENT_MAP_KEYS,
  APP_SETTING_KEYS,
  LAYOUT_SETTING_KEYS,
  mergeAgentMap,
  parseAgentMapPatch,
  PAGE_SETTING_KEYS,
  mergeTasksCard,
  parseAppSettings,
  parseTasksCardPatch,
  resolveAppConfig,
  resolvePages,
} from '../../shared/policies/member-app-config.js';
import type { MemberBrief } from '../../shared/policies/member-brief.js';
import { sectionsForPages } from '../../shared/policies/member-pages.js';
import {
  cleanDesignation,
  parseMembershipSettings,
  patchMembershipSettings,
} from '../../shared/utils/membership-settings.util.js';
import { normalizeSignupPhone } from '../../shared/auth/dto/register.dto.js';
import { findUserByPhone, phoneLoginEmail } from '../../shared/auth/phone-login.util.js';
import { configKeysIn } from './member-config.util.js';
import {
  aiAgentChangedKeys,
  inManagerSet,
  managerKeysOnly,
  memberEventKind,
  memberMetaAfter,
  selfPatchProblem,
} from './member-ai-agent.util.js';
import { assistantBrainEvents } from '../../core/database/schema/assistant.js';
import { workTeams } from '../../core/database/schema/task_engine.js';
import {
  canSeeOrgWide,
  filterMembersByTeamScope,
  resolveTeamDataScope,
  type RequestScope,
} from '../../core/auth/rbac/scope.util.js';
import { cleanExtraWhatsappNumbers } from '../../shared/utils/member-phones.util.js';


/** Quick add on Team & Roles: people per request. */
export const BULK_ADD_MAX = 50;
@Injectable()
export class OrganizationsService {
  private readonly logger = new Logger(OrganizationsService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly platformSettings: PlatformSettingsService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly realtime?: RealtimeGateway,
    @Optional() private readonly planLimits?: PlanLimitsService,
  ) {}

  async getSettings(organizationId: string) {
    const org = await this.dbService.db.query.organizations.findFirst({
      where: eq(organizations.id, organizationId),
    });

    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    const profile = await this.dbService.db.query.businessProfiles.findFirst({
      where: eq(businessProfiles.organizationId, organizationId),
    });
    return {
      ...org.settings,
      businessProfile: {
        ...org.settings?.businessProfile,
        companyName: profile?.companyName || '',
        website: org.settings?.businessProfile?.website || '',
        address: org.settings?.businessProfile?.address || '',
        logoUrl: org.settings?.businessProfile?.logoUrl || '',
      },
      defaultCountryCode: normalizeDefaultCountryCode(
        org.settings?.defaultCountryCode,
      ),
      // Platform-wide (super admin), read-only here — the app gate reads it.
      mobileAppPolicy: await this.platformSettings.getMobileAppPolicy(),
      productSharing: resolveProductSharingSettings(
        (org.settings as Record<string, unknown> | null)?.productSharing,
      ),
      productDiscovery: resolveProductDiscoverySettings(
        (org.settings as Record<string, unknown> | null)?.productDiscovery,
      ),
      productFields: resolveProductFieldSettings(
        (org.settings as Record<string, unknown> | null)?.productFields,
      ),
      productMedia: resolveProductMediaSettings(
        (org.settings as Record<string, unknown> | null)?.productMedia,
      ),
    };
  }

  /**
   * Upload / replace organization logo used for catalogue PDFs and branding.
   * Stores file under uploads/ and persists URL on settings.businessProfile.logoUrl.
   */
  async uploadLogo(
    organizationId: string,
    fileName: string,
    mimeType: string,
    base64Data: string,
  ) {
    const org = await this.dbService.db.query.organizations.findFirst({
      where: eq(organizations.id, organizationId),
    });
    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    let cleanBase64 = base64Data;
    if (base64Data.includes(';base64,')) {
      cleanBase64 = base64Data.split(';base64,')[1];
    }
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length > 5 * 1024 * 1024) {
      throw new BadRequestException('Logo exceeds 5 MB limit');
    }

    const { join } = await import('node:path');
    const { promises: fs } = await import('node:fs');
    const uploadDir = join(process.cwd(), 'uploads');
    await fs.mkdir(uploadDir, { recursive: true });

    const ext =
      (fileName.includes('.') ? fileName.split('.').pop() : null) ||
      (mimeType.includes('png')
        ? 'png'
        : mimeType.includes('webp')
          ? 'webp'
          : 'jpg');
    const uniqueName = `org-logo-${organizationId.slice(0, 8)}-${Date.now()}.${ext}`;
    let logoUrl: string;
    if (this.storage?.isRemoteStorageEnabled()) {
      // Same storage as product photos, so the logo survives redeploys.
      const key = this.storage.buildObjectKey('products', organizationId, 'branding', uniqueName);
      const uploaded = await this.storage.uploadBuffer(key, buffer, mimeType || 'image/png');
      logoUrl = uploaded.publicUrl || this.storage.getPublicUrl(key);
    } else {
      await fs.writeFile(join(uploadDir, uniqueName), buffer);
      logoUrl = `/api/media/file/${uniqueName}`;
    }

    const currentSettings = (org.settings || {}) as Record<string, any>;
    const businessProfile = {
      ...(currentSettings.businessProfile || {}),
      logoUrl,
    };
    const newSettings = { ...currentSettings, businessProfile };

    await this.dbService.db
      .update(organizations)
      .set({ settings: newSettings, updatedAt: new Date() })
      .where(eq(organizations.id, organizationId));

    return { logoUrl, businessProfile };
  }

  /**
   * `discoveryVersion`: who saved Product Discovery and why (web | mcp | suggest | undo). Every save
   * that changes organizations.settings.productDiscovery is kept in product_discovery_versions.
   */
  async updateSettings(
    organizationId: string,
    updateDto: UpdateSettingsDto,
    discoveryVersion: { source?: string; userId?: string | null; note?: string | null; replay?: Record<string, unknown> | null } = {},
  ) {
    const org = await this.dbService.db.query.organizations.findFirst({
      where: eq(organizations.id, organizationId),
    });

    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    const cleanedUpdate: Record<string, any> = {};
    for (const [key, value] of Object.entries(updateDto)) {
      if (value !== undefined) {
        cleanedUpdate[key] = value;
      }
    }

    if (cleanedUpdate.defaultCountryCode !== undefined) {
      cleanedUpdate.defaultCountryCode = normalizeDefaultCountryCode(
        cleanedUpdate.defaultCountryCode,
      );
    }

    // Modules are turned on or off by Super Admin only (PATCH /admin/organizations/:id/modules).
    if (cleanedUpdate.enabledModules !== undefined) {
      throw new ForbiddenException('Modules are turned on or off by Leadhood Super Admin only');
    }

    const currentSettings = org.settings || {};
    if (cleanedUpdate.opsNavLabels !== undefined) {
      cleanedUpdate.opsNavLabels = cleanOpsNavLabels(cleanedUpdate.opsNavLabels);
    }
    if (cleanedUpdate.adRoiVisitFormId) {
      const hit = await this.dbService.db.execute(sql`
        SELECT 1 FROM ops_forms
        WHERE id = ${cleanedUpdate.adRoiVisitFormId}
          AND organization_id = ${organizationId}
          AND deleted_at IS NULL
      `);
      if (!(((hit as any)?.rows ?? hit) as unknown[]).length) {
        throw new BadRequestException('Visit form not found');
      }
    }
    if (cleanedUpdate.timezone !== undefined) {
      const tz = normalizeTimeZone(cleanedUpdate.timezone);
      if (!tz) throw new BadRequestException('Invalid timezone');
      cleanedUpdate.timezone = tz;
      clearOrgTimezoneCache(organizationId);
    }
    if (cleanedUpdate.escalationAutoPool && typeof cleanedUpdate.escalationAutoPool === 'object') {
      cleanedUpdate.escalationAutoPool = resolveEscalationAutoPool({
        ...(currentSettings as Record<string, unknown>),
        escalationAutoPool: {
          ...((currentSettings as any).escalationAutoPool || {}),
          ...cleanedUpdate.escalationAutoPool,
        },
      });
    }
    if (cleanedUpdate.productSharing && typeof cleanedUpdate.productSharing === 'object') {
      cleanedUpdate.productSharing = resolveProductSharingSettings({
        ...((currentSettings as any).productSharing || {}),
        ...definedOnly(cleanedUpdate.productSharing),
      });
    }
    if (cleanedUpdate.productDiscovery && typeof cleanedUpdate.productDiscovery === 'object') {
      cleanedUpdate.productDiscovery = resolveProductDiscoverySettings({
        ...((currentSettings as any).productDiscovery || {}),
        ...definedOnly(cleanedUpdate.productDiscovery),
      });
    }
    // Photo settings merge onto the current ones; a given kinds list replaces the old list whole.
    if (cleanedUpdate.productMedia && typeof cleanedUpdate.productMedia === 'object') {
      const current = resolveProductMediaSettings((currentSettings as any).productMedia);
      const patch = definedOnly(cleanedUpdate.productMedia as Record<string, any>) as Record<string, any>;
      cleanedUpdate.productMedia = resolveProductMediaSettings({
        ...current,
        ...patch,
        // Watermark fields merge too, so one change keeps the others.
        watermark: { ...current.watermark, ...(patch.watermark && typeof patch.watermark === 'object' ? definedOnly(patch.watermark) : {}) },
      });
    }
    // Product fields are saved whole (default + per-category lists), so a category can go back to the default.
    if (cleanedUpdate.productFields && typeof cleanedUpdate.productFields === 'object') {
      // F4: a save without `units` (the field lists screen) keeps the saved units.
      const incoming = cleanedUpdate.productFields as Record<string, unknown>;
      cleanedUpdate.productFields = resolveProductFieldSettings(
        incoming.units === undefined
          ? { ...incoming, units: (currentSettings as any)?.productFields?.units }
          : incoming,
      );
    }
    // Keys are write-only on the web: a blank / masked key keeps the saved one.
    Object.assign(cleanedUpdate, keepOrgSettingsSecrets(cleanedUpdate, currentSettings as Record<string, any>));
    // Deep-merge externalIntegrations so productApi / blockBot updates don't wipe each other
    if (
      cleanedUpdate.externalIntegrations &&
      typeof cleanedUpdate.externalIntegrations === 'object'
    ) {
      cleanedUpdate.externalIntegrations = {
        ...((currentSettings as any).externalIntegrations || {}),
        ...cleanedUpdate.externalIntegrations,
      };
    }

    // App build policy is platform-wide now (super admin console); an org
    // save must not write a private copy that nothing reads.
    delete cleanedUpdate.mobileAppPolicy;

    if (cleanedUpdate.businessProfile) {
      cleanedUpdate.businessProfile = {
        ...(currentSettings.businessProfile || {}),
        ...cleanedUpdate.businessProfile,
      };
    }
    const rawCompanyName = updateDto.businessProfile?.companyName;
    const companyName = rawCompanyName !== undefined ? normalizeBusinessName(rawCompanyName) : undefined;
    // The legacy settings API accepts the name, but stores it only in the profile.
    if (cleanedUpdate.businessProfile) delete cleanedUpdate.businessProfile.companyName;

    const newSettings = {
      ...currentSettings,
      ...cleanedUpdate,
    };

    const updateFields: any = { settings: newSettings, updatedAt: new Date() };

    const previousDiscovery = resolveProductDiscoverySettings((currentSettings as any).productDiscovery);
    const discoveryChanged =
      cleanedUpdate.productDiscovery !== undefined &&
      JSON.stringify(previousDiscovery) !== JSON.stringify(cleanedUpdate.productDiscovery);

    await this.dbService.db.transaction(async (tx) => {
      await tx.update(organizations).set(updateFields)
        .where(eq(organizations.id, organizationId));
      if (companyName) {
        await saveBusinessProfile(tx, organizationId, { companyName });
      }
      if (discoveryChanged) {
        await tx.insert(productDiscoveryVersions).values({
          organizationId,
          settings: cleanedUpdate.productDiscovery,
          previous: previousDiscovery as unknown as Record<string, unknown>,
          source: (discoveryVersion.source || 'web').slice(0, 24),
          note: discoveryVersion.note?.slice(0, 500) ?? null,
          changedBy: discoveryVersion.userId ?? null,
          replay: discoveryVersion.replay ?? null,
        });
      }
    });

    return this.getSettings(organizationId);
  }

  async getMembers(organizationId: string, requester?: RequestScope) {
    const members = await this.dbService.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        profile: users.profile,
        role: organizationMemberships.role,
        isDefaultEscalationAgent:
          organizationMemberships.isDefaultEscalationAgent,
        isSourcingAgent: organizationMemberships.isSourcingAgent,
        allowedNavSections: organizationMemberships.allowedNavSections,
        reportsToUserId: organizationMemberships.reportsToUserId,
        canSeeUnassigned: organizationMemberships.canSeeUnassigned,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
        permissions: organizationMemberships.permissions,
        settings: organizationMemberships.settings,
        storedCallSync: users.callSyncEnabled,
        blockedAt: organizationMemberships.blockedAt,
        blockReason: organizationMemberships.blockReason,
        blockedById: organizationMemberships.blockedById,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
        ),
      )
      .orderBy(asc(sql`lower(trim(${users.name}))`), asc(users.id));

    const mapped = members.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      whatsappNumber: m.profile?.whatsappNumber || '',
      extraWhatsappNumbers: cleanExtraWhatsappNumbers(m.profile?.extraWhatsappNumbers),
      role: m.role,
      isDefaultEscalationAgent: m.isDefaultEscalationAgent,
      isSourcingAgent: m.isSourcingAgent,
      allowedNavSections: m.allowedNavSections ?? null,
      reportsToUserId: m.reportsToUserId ?? null,
      canSeeUnassigned: m.canSeeUnassigned === true,
      skipDeviceHealthGate: m.skipDeviceHealthGate === true,
      /** Upload rights the owner/admin switched on (managers and agents only). */
      grantedPermissions:
        m.role === 'manager' || m.role === 'agent'
          ? normalizeGrantedPermissions(m.permissions)
          : [],
      /** What the mobile app does for them (member-app-config). */
      appConfig: resolveAppConfig({
        role: m.role,
        allowedNavSections: m.allowedNavSections,
        skipDeviceHealthGate: m.skipDeviceHealthGate,
        settings: parseMembershipSettings(m.settings),
        storedCallSync: m.storedCallSync,
      }),
      /** Job title in this org (e.g. "Sales executive"); shown under the name. */
      designation: parseMembershipSettings(m.settings).designation ?? null,
      /** Member template they follow, and keys changed by hand. */
      configTemplate: parseMembershipSettings(m.settings).configTemplate ?? null,
      /** Blocked: no access in this org, data kept (blockMember). */
      blocked: m.blockedAt
        ? {
            at: m.blockedAt,
            reason: m.blockReason ?? null,
            byId: m.blockedById ?? null,
          }
        : null,
    }));

    // Agents need a name directory for form assignee fields. Never expose
    // emails, nav ACL, or reporting lines — and do not apply team-tree
    // filter so they can pick any worker on the floor.
    if (requester?.role === 'agent') {
      return mapped.map((m) => ({
        id: m.id,
        name: m.name,
        role: m.role,
      }));
    }

    if (!requester) return mapped;
    const teamScope = await resolveTeamDataScope(
      this.dbService.db,
      organizationId,
      requester,
    );
    return filterMembersByTeamScope(mapped, teamScope);
  }

  /**
   * Lightweight list of agents that a lead/escalation can be handed to.
   * Accessible to any org member (used by escalation pool members to
   * reassign leads), so it deliberately exposes only id + name.
   */
  async getAssignableAgents(organizationId: string, requester?: RequestScope) {
    const agents = await this.dbService.db
      .select({
        id: users.id,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.role, 'agent'),
          isNull(users.deletedAt),
          isNull(organizationMemberships.blockedAt),
        ),
      );

    // Escalation-pool agents still need the full agent list to distribute
    // org-wide. Owners/admins/managers are limited to their team tree.
    if (!requester || requester.role === 'agent') return agents;

    const teamScope = await resolveTeamDataScope(
      this.dbService.db,
      organizationId,
      requester,
    );
    return filterMembersByTeamScope(agents, teamScope);
  }

  private async getManagedMemberOrThrow(
    organizationId: string,
    targetUserId: string,
  ) {
    const [target] = await this.dbService.db
      .select({
        userId: users.id,
        email: users.email,
        name: users.name,
        profile: users.profile,
        role: organizationMemberships.role,
        allowedNavSections: organizationMemberships.allowedNavSections,
        deletedAt: users.deletedAt,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
        ),
      )
      .limit(1);

    if (!target) {
      throw new NotFoundException('User not found in organization');
    }

    return target;
  }

  /**
   * Live orgs other than `organizationId` that this person belongs to. Their
   * login (password, email, name, WhatsApp number, active state) is shared by
   * all of them, so one org's admin must not change it.
   */
  private async countOtherMemberships(
    organizationId: string,
    targetUserId: string,
  ): Promise<number> {
    const [row] = await this.dbService.db
      .select({ n: sql<number>`count(*)::int` })
      .from(organizationMemberships)
      .innerJoin(
        organizations,
        eq(organizations.id, organizationMemberships.organizationId),
      )
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          ne(organizationMemberships.organizationId, organizationId),
          isNull(organizations.deletedAt),
        ),
      );
    return Number(row?.n) || 0;
  }

  private async assertAccountOwnedByThisOrg(
    organizationId: string,
    targetUserId: string,
    requesterIsSuperAdmin: boolean,
    action: string,
  ) {
    if (requesterIsSuperAdmin) return;
    if ((await this.countOtherMemberships(organizationId, targetUserId)) > 0) {
      throw new ForbiddenException(
        `Cannot ${action}: this person also belongs to another organization. ` +
          'Only they (or Leadhood support) can change their login.',
      );
    }
  }

  private assertCanManageTarget(requesterRole: string, targetRole: string) {
    const requesterIsOwner =
      requesterRole === 'owner' || requesterRole === 'super_admin';

    if (targetRole === 'owner' && !requesterIsOwner) {
      throw new ForbiddenException(
        'Only the organization owner can manage an owner account',
      );
    }

    return { requesterIsOwner };
  }

  private async getMembershipRow(
    organizationId: string,
    userId: string,
  ): Promise<{
    userId: string;
    role: string;
    reportsToUserId: string | null;
    canSeeUnassigned: boolean;
  } | null> {
    const [row] = await this.dbService.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        reportsToUserId: organizationMemberships.reportsToUserId,
        canSeeUnassigned: organizationMemberships.canSeeUnassigned,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Agent → manager, manager → admin. One parent only. Admins cannot steal
   * another admin's managers; they may only place agents under their own managers.
   */
  private async assertValidReportsTo(
    organizationId: string,
    requesterRole: string,
    requesterUserId: string,
    targetUserId: string,
    targetRole: string,
    reportsToUserId: string | null,
  ) {
    if (reportsToUserId === null) {
      // Admins, like owners, may create/leave agents without a manager
      // (orphans are still visible to owner/admin org-wide). Managers still
      // need an admin parent.
      if (requesterRole === 'admin' && targetRole === 'manager') {
        throw new BadRequestException('Managers must report to an admin');
      }
      if (
        requesterRole === 'admin' ||
        requesterRole === 'owner' ||
        requesterRole === 'super_admin'
      ) {
        return;
      }
      throw new ForbiddenException('You cannot change team hierarchy');
    }

    if (reportsToUserId === targetUserId) {
      throw new BadRequestException('A member cannot report to themselves');
    }

    const parent = await this.getMembershipRow(organizationId, reportsToUserId);
    if (!parent) {
      throw new BadRequestException('Reports-to user is not in this organization');
    }

    if (targetRole === 'agent') {
      if (parent.role !== 'manager') {
        throw new BadRequestException('An agent must report to a manager');
      }
    } else if (targetRole === 'manager') {
      if (parent.role !== 'admin') {
        throw new BadRequestException('A manager must report to an admin');
      }
    } else {
      throw new BadRequestException(
        'Only agents and managers can have a team parent',
      );
    }

    const requesterIsOwner =
      requesterRole === 'owner' || requesterRole === 'super_admin';

    if (requesterIsOwner) return;

    if (requesterRole !== 'admin') {
      throw new ForbiddenException('You cannot change team hierarchy');
    }

    if (targetRole === 'manager') {
      if (parent.userId !== requesterUserId) {
        throw new ForbiddenException(
          'You can only assign managers under yourself',
        );
      }
      return;
    }

    if (targetRole !== 'agent') {
      throw new ForbiddenException(
        'Only the organization owner can assign managers to an admin',
      );
    }
    if (parent.reportsToUserId !== requesterUserId) {
      throw new ForbiddenException(
        'You can only place agents under your own managers',
      );
    }
  }

  private async clearDirectReports(
    organizationId: string,
    parentUserId: string,
  ) {
    await this.dbService.db
      .update(organizationMemberships)
      .set({ reportsToUserId: null, updatedAt: new Date() })
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.reportsToUserId, parentUserId),
        ),
      );
  }

  private async assertNotLastOwner(
    organizationId: string,
    targetRole: string,
  ) {
    if (targetRole !== 'owner') return;

    const owners = await this.dbService.db
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.role, 'owner'),
          isNull(users.deletedAt),
        ),
      );

    if (owners.length <= 1) {
      throw new BadRequestException(
        'Cannot remove or delete the last remaining owner',
      );
    }
  }

  private async revokeAllRefreshTokens(userId: string) {
    await this.dbService.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)),
      );
  }

  async updateMember(
    organizationId: string,
    requesterRole: string,
    requesterUserId: string,
    userId: string,
    updateDto: {
      name?: string;
      email?: string;
      whatsappNumber?: string;
      extraWhatsappNumbers?: string[];
      isDefaultEscalationAgent?: boolean;
      isSourcingAgent?: boolean;
      allowedNavSections?: string[] | null;
      reportsToUserId?: string | null;
      canSeeUnassigned?: boolean;
      skipDeviceHealthGate?: boolean;
      grantedPermissions?: string[];
      app?: Record<string, unknown>;
      workLanguage?: string | null;
      designation?: string | null;
    },
    requesterIsSuperAdmin = false,
    /** A template applying itself: its keys are not "changed by hand". */
    opts: { viaTemplate?: boolean; replaceMaps?: boolean } = {},
  ) {
    const target = await this.getManagedMemberOrThrow(organizationId, userId);
    this.assertCanManageTarget(requesterRole, target.role);

    let appPatch =
      updateDto.app !== undefined ? this.parseAppPatch(updateDto.app) : null;
    // Pages decide what the member may open: whoever may set their sections may set them.
    const pagesTouched = PAGE_SETTING_KEYS.some((k) => appPatch && k in appPatch);
    const layoutTouched = LAYOUT_SETTING_KEYS.some((k) => appPatch && k in appPatch);
    if (layoutTouched && (!requesterUserId || requesterUserId === userId)) {
      throw new ForbiddenException('You cannot change your own pages');
    }
    // Layout (pages, landing, Tasks page) follows the sections rule above;
    // call capture, daily target, tour, Inbox card and language are owner/admin only.
    const appSwitches =
      appPatch &&
      Object.keys(appPatch).some((k) => !(LAYOUT_SETTING_KEYS as readonly string[]).includes(k));
    // Sections set directly (older clients, MCP): the menu and tabs follow them again.
    if (updateDto.allowedNavSections !== undefined && !pagesTouched) {
      appPatch = { ...(appPatch ?? {}), drawer: null, tabs: null };
    }
    if (appSwitches || updateDto.workLanguage !== undefined) {
      const requesterCanSet =
        requesterRole === 'owner' ||
        requesterRole === 'admin' ||
        requesterRole === 'super_admin';
      // Managers: only the AI Agent schedule / quiet overrides of their own team (addendum B2).
      const managerScoped =
        !requesterCanSet &&
        requesterRole === 'manager' &&
        updateDto.workLanguage === undefined &&
        managerKeysOnly(Object.keys(appPatch ?? {}));
      if (managerScoped) {
        await this.assertMemberConfigAccess(
          organizationId,
          { userId: requesterUserId, role: requesterRole },
          userId,
          Object.keys(appPatch ?? {}),
        );
      } else if (!requesterCanSet) {
        throw new ForbiddenException(
          'Only the owner or an admin can change what the app does for a member',
        );
      }
      if (
        updateDto.workLanguage !== undefined &&
        updateDto.workLanguage !== null &&
        !isTaskEngineLanguage(updateDto.workLanguage)
      ) {
        throw new BadRequestException('Unknown work language');
      }
    }

    if (updateDto.allowedNavSections !== undefined) {
      if (!requesterUserId || requesterUserId === userId) {
        throw new ForbiddenException(
          'You cannot change your own visible sections',
        );
      }
    }

    if (updateDto.grantedPermissions !== undefined) {
      const requesterCanGrant =
        requesterRole === 'owner' ||
        requesterRole === 'admin' ||
        requesterRole === 'super_admin';
      if (!requesterCanGrant) {
        throw new ForbiddenException(
          'Only the owner or an admin can give product or marketing upload access',
        );
      }
      if (!requesterUserId || requesterUserId === userId) {
        throw new ForbiddenException('You cannot change your own upload access');
      }
      if (target.role !== 'manager' && target.role !== 'agent') {
        throw new BadRequestException(
          'Owners and admins always have upload access; grants apply to managers and agents',
        );
      }
    }

    const name = updateDto.name?.trim();
    const email = updateDto.email?.trim().toLowerCase();

    if (name !== undefined && !name) {
      throw new BadRequestException('Name cannot be empty');
    }

    const identityChanged =
      (name !== undefined && name !== target.name) ||
      (email !== undefined && email !== target.email.toLowerCase()) ||
      (updateDto.whatsappNumber !== undefined &&
        updateDto.whatsappNumber !==
          ((target.profile as Record<string, any> | null)?.whatsappNumber ??
            '')) ||
      updateDto.extraWhatsappNumbers !== undefined;
    if (identityChanged && requesterUserId !== userId) {
      await this.assertAccountOwnedByThisOrg(
        organizationId,
        userId,
        requesterIsSuperAdmin,
        'change name, email or WhatsApp number',
      );
    }

    if (email !== undefined && email !== target.email.toLowerCase()) {
      const [existing] = await this.dbService.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, userId)))
        .limit(1);
      if (existing) {
        throw new BadRequestException('Email is already in use');
      }
    }

    /** Member numbers this save adds: their existing chats and leads get hidden after it. */
    let addedPhoneKeys: string[] = [];
    /** Member numbers this save removes: what they hid comes back after it. */
    let removedPhoneKeys: string[] = [];
    await this.dbService.db.transaction(async (tx) => {
      const userPatch: {
        name?: string;
        email?: string;
        profile?: Record<string, any>;
        updatedAt: Date;
      } = { updatedAt: new Date() };

      if (name !== undefined) {
        userPatch.name = name;
      }
      if (email !== undefined) {
        userPatch.email = email;
      }

      if (
        updateDto.whatsappNumber !== undefined ||
        updateDto.extraWhatsappNumbers !== undefined
      ) {
        const [user] = await tx
          .select({ profile: users.profile })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);
        const profile: Record<string, any> = { ...(user?.profile || {}) };
        if (updateDto.whatsappNumber !== undefined)
          profile.whatsappNumber = updateDto.whatsappNumber;
        // Re-cleaned on every save so a new main number never stays listed as an extra.
        profile.extraWhatsappNumbers = cleanExtraWhatsappNumbers(
          updateDto.extraWhatsappNumbers ?? profile.extraWhatsappNumbers,
          profile.whatsappNumber,
        );
        userPatch.profile = profile;
        addedPhoneKeys = newMemberPhoneKeys(user?.profile, profile);
        removedPhoneKeys = removedMemberPhoneKeys(user?.profile, profile);
      }

      if (
        userPatch.name !== undefined ||
        userPatch.email !== undefined ||
        userPatch.profile !== undefined
      ) {
        await tx.update(users).set(userPatch).where(eq(users.id, userId));
      }

      if (updateDto.isDefaultEscalationAgent !== undefined) {
        await tx
          .update(organizationMemberships)
          .set({ isDefaultEscalationAgent: updateDto.isDefaultEscalationAgent })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (updateDto.isSourcingAgent !== undefined) {
        await tx
          .update(organizationMemberships)
          .set({
            isSourcingAgent: updateDto.isSourcingAgent,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (updateDto.allowedNavSections !== undefined) {
        await tx
          .update(organizationMemberships)
          .set({
            allowedNavSections: normalizeAllowedNavSections(
              updateDto.allowedNavSections,
            ),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (updateDto.reportsToUserId !== undefined) {
        await this.assertValidReportsTo(
          organizationId,
          requesterRole,
          requesterUserId,
          userId,
          target.role,
          updateDto.reportsToUserId,
        );
        await tx
          .update(organizationMemberships)
          .set({
            reportsToUserId: updateDto.reportsToUserId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (updateDto.skipDeviceHealthGate !== undefined) {
        if (requesterRole !== 'owner' && requesterRole !== 'super_admin') {
          throw new ForbiddenException(
            'Only the organization owner can let a phone past the health gate',
          );
        }
        await tx
          .update(organizationMemberships)
          .set({
            skipDeviceHealthGate: updateDto.skipDeviceHealthGate,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (updateDto.grantedPermissions !== undefined) {
        await tx
          .update(organizationMemberships)
          .set({
            permissions: normalizeGrantedPermissions(
              updateDto.grantedPermissions,
            ),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (updateDto.canSeeUnassigned !== undefined) {
        const requesterIsOwner =
          requesterRole === 'owner' || requesterRole === 'super_admin';
        if (!requesterIsOwner) {
          throw new ForbiddenException(
            'Only the organization owner can change unassigned-lead visibility',
          );
        }
        if (target.role !== 'admin' && updateDto.canSeeUnassigned) {
          throw new BadRequestException(
            'Unassigned-lead visibility can only be enabled for admins',
          );
        }
        await tx
          .update(organizationMemberships)
          .set({
            canSeeUnassigned:
              target.role === 'admin' ? updateDto.canSeeUnassigned : false,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          );
      }

      if (appPatch || updateDto.workLanguage !== undefined || updateDto.designation !== undefined) {
        const settingsPatch: Record<string, unknown> = {};
        if (appPatch) {
          const [row] = await tx
            .select({ settings: organizationMemberships.settings })
            .from(organizationMemberships)
            .where(
              and(
                eq(organizationMemberships.organizationId, organizationId),
                eq(organizationMemberships.userId, userId),
              ),
            )
            .limit(1);
          const prevApp = parseAppSettings(parseMembershipSettings(row?.settings).app) as Record<string, unknown>;
          const next: Record<string, unknown> = { ...prevApp };
          for (const [key, value] of Object.entries(appPatch)) {
            if (value === null) delete next[key];
            else if (key === 'tasksCard') {
              // A template sets the whole card; anyone else changes only the kinds sent.
              const change = value as Record<string, string[] | null>;
              const merged = mergeTasksCard(
                opts.viaTemplate ? undefined : (next.tasksCard as Record<string, string[]> | undefined),
                change,
              );
              if (merged) next[key] = merged;
              else delete next[key];
            } else if ((AI_AGENT_MAP_KEYS as readonly string[]).includes(key)) {
              // A template sets the whole map; anyone else changes only the entries sent.
              const merged = mergeAgentMap(
                opts.viaTemplate || opts.replaceMaps ? undefined : (next[key] as Record<string, unknown> | undefined),
                value as Record<string, Record<string, unknown> | null>,
              );
              if (merged) next[key] = merged;
              else delete next[key];
            } else if (key === 'aiAgentBrief') {
              // The member's own order of their brief (`mine`) is theirs: an owner / template save keeps it.
              const mine = (prevApp.aiAgentBrief as MemberBrief | undefined)?.mine;
              const { mine: _sent, ...rest } = value as MemberBrief;
              next[key] = mine?.length ? { ...rest, mine } : rest;
            } else next[key] = value;
          }
          // AI Agent keys: provenance on the member (aiAgentMeta) + History events (addendum B2).
          const agentKeys = requesterUserId ? aiAgentChangedKeys(prevApp, next) : [];
          if (agentKeys.length) {
            const at = new Date().toISOString();
            next.aiAgentMeta = memberMetaAfter(prevApp.aiAgentMeta, agentKeys, requesterUserId, at);
            await tx.insert(assistantBrainEvents).values(
              agentKeys.map((key) => ({
                organizationId,
                userId,
                kind: memberEventKind(key),
                byUserId: requesterUserId,
                ref: { scope: 'member', key },
                before: (prevApp[key] ?? null) as unknown,
                after: (next[key] ?? null) as unknown,
              })),
            );
          }
          settingsPatch.app = Object.keys(next).length ? next : null;
        }
        if (updateDto.workLanguage !== undefined) {
          settingsPatch.taskEngineLanguage = updateDto.workLanguage;
        }
        if (updateDto.designation !== undefined) {
          settingsPatch.designation = cleanDesignation(updateDto.designation);
        }
        await patchMembershipSettings(tx, userId, organizationId, settingsPatch);

        // The pages they were given decide what they may open (owners: everything).
        const app = parseAppSettings(settingsPatch.app ?? {});
        if (
          appPatch &&
          PAGE_SETTING_KEYS.some((k) => k in appPatch) &&
          updateDto.allowedNavSections === undefined &&
          target.role !== 'owner'
        ) {
          const pages = resolvePages({
            role: target.role,
            allowedNavSections: target.allowedNavSections as string[] | null,
            app,
          });
          await tx
            .update(organizationMemberships)
            .set({
              allowedNavSections: normalizeAllowedNavSections(
                sectionsForPages({
                  drawer: pages.drawer,
                  tabs: pages.tabs,
                  tasksKinds: pages.tasks.kinds,
                  tasksScope: pages.tasks.scope,
                }),
              ),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(organizationMemberships.organizationId, organizationId),
                eq(organizationMemberships.userId, userId),
              ),
            );
        }
      }

      // A member following a template: keys set by hand stop following it.
      const touched = opts.viaTemplate ? [] : configKeysIn(updateDto);
      if (touched.length) {
        const [row] = await tx
          .select({ settings: organizationMemberships.settings })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          )
          .limit(1);
        const link = parseMembershipSettings(row?.settings).configTemplate;
        if (link?.id) {
          await patchMembershipSettings(tx, userId, organizationId, {
            configTemplate: {
              id: link.id,
              customized: [...new Set([...(link.customized ?? []), ...touched])],
            },
          });
        }
      }
    });

    // A member's number is the org's own: hide that number's existing chats, leads and tasks.
    const hiddenForNewNumbers = addedPhoneKeys.length
      ? await hideOrgPhoneContactsSafe(this.dbService.db, organizationId, addedPhoneKeys, {
          performedById: requesterUserId || null,
          realtime: this.realtime,
          logger: this.logger,
          source: 'member number',
        })
      : undefined;
    // A removed or corrected number: its hidden chats, leads and tasks come back.
    const restoredForOldNumbers = removedPhoneKeys.length
      ? await restoreOrgPhoneContactsSafe(this.dbService.db, organizationId, removedPhoneKeys, {
          realtime: this.realtime,
          logger: this.logger,
          source: 'member number',
        })
      : undefined;

    // The member's phone reloads its profile: sections, gate, call capture.
    this.realtime?.emitToUser(organizationId, userId, 'member:config_updated', {
      organizationId,
      userId,
    });
    return {
      success: true,
      userId,
      ...(hiddenForNewNumbers ? { hidden: hiddenForNewNumbers } : {}),
      ...(restoredForOldNumbers ? { restored: restoredForOldNumbers } : {}),
    };
  }

  /**
   * Block a member's access to this org while management decides who gets
   * their leads and chats: no login, API or live updates here, no new leads.
   * Nothing they own moves. Owner (any non-owner) or admin (managers and
   * agents); never yourself.
   */
  async blockMember(
    organizationId: string,
    requesterRole: string,
    requesterUserId: string,
    userId: string,
    reason?: string | null,
  ) {
    const target = await this.getManagedMemberOrThrow(organizationId, userId);
    this.assertCanBlock(requesterRole, requesterUserId, userId, target.role);
    await this.dbService.db
      .update(organizationMemberships)
      .set({
        blockedAt: new Date(),
        blockedById: requesterUserId,
        blockReason: reason?.trim().slice(0, 500) || null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      );
    // Sign them out everywhere now; a new login skips this org (or is refused).
    await this.revokeAllRefreshTokens(userId);
    this.realtime?.disconnectUser(organizationId, userId);
    return { success: true, userId, blocked: true };
  }

  async unblockMember(
    organizationId: string,
    requesterRole: string,
    requesterUserId: string,
    userId: string,
  ) {
    const target = await this.getManagedMemberOrThrow(organizationId, userId);
    this.assertCanBlock(requesterRole, requesterUserId, userId, target.role);
    await this.dbService.db
      .update(organizationMemberships)
      .set({
        blockedAt: null,
        blockedById: null,
        blockReason: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      );
    return { success: true, userId, blocked: false };
  }

  private assertCanBlock(
    requesterRole: string,
    requesterUserId: string,
    userId: string,
    targetRole: string,
  ) {
    if (requesterUserId === userId) {
      throw new ForbiddenException('You cannot block yourself');
    }
    if (targetRole === 'owner') {
      throw new ForbiddenException('An owner cannot be blocked');
    }
    const isOwner = requesterRole === 'owner' || requesterRole === 'super_admin';
    const isAdmin = requesterRole === 'admin';
    if (!isOwner && !(isAdmin && (targetRole === 'manager' || targetRole === 'agent'))) {
      throw new ForbiddenException(
        'Only the owner, or an admin for managers and agents, can block a member',
      );
    }
  }

  /**
   * Manager scope for member config (addendum B2): a manager may set MANAGER_APP_KEYS only, and
   * only for members of their own set (reports to them, or in a team they lead). Owner / admin /
   * super admin pass; everyone else is refused.
   */
  async assertMemberConfigAccess(
    organizationId: string,
    viewer: { userId: string; role: string },
    targetUserId: string,
    keys: readonly string[],
  ): Promise<void> {
    const role = (viewer.role || '').toLowerCase();
    if (role === 'owner' || role === 'admin' || role === 'super_admin') return;
    if (role !== 'manager' || !managerKeysOnly(keys)) {
      throw new ForbiddenException('Only the owner or an admin can change this for a member');
    }
    const [target] = await this.dbService.db
      .select({ userId: organizationMemberships.userId, reportsToUserId: organizationMemberships.reportsToUserId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, targetUserId),
        ),
      )
      .limit(1);
    if (!target) throw new NotFoundException('User not found in organization');
    const teams = await this.dbService.db
      .select({ leadUserId: workTeams.leadUserId, memberUserIds: workTeams.memberUserIds })
      .from(workTeams)
      .where(eq(workTeams.organizationId, organizationId));
    const ok = inManagerSet(
      viewer.userId,
      { userId: target.userId, reportsToUserId: target.reportsToUserId ?? null },
      teams.map((t) => ({
        leadUserId: t.leadUserId ?? null,
        memberUserIds: Array.isArray(t.memberUserIds) ? t.memberUserIds.map(String) : [],
      })),
    );
    if (!ok) throw new ForbiddenException('You can change this only for members of your own team');
  }

  /**
   * PATCH /organizations/members/:userId by a member without settings access: a manager may send
   * `{ app }` with MANAGER_APP_KEYS for their own team; anything else is refused.
   */
  async updateMemberAsManager(
    organizationId: string,
    requester: { userId: string; role: string },
    userId: string,
    updateDto: { app?: Record<string, unknown> } & Record<string, unknown>,
  ) {
    const other = Object.keys(updateDto || {}).filter((k) => k !== 'app' && updateDto[k] !== undefined);
    const keys = Object.keys(updateDto?.app ?? {});
    if (other.length || !managerKeysOnly(keys)) {
      throw new ForbiddenException('Only the owner or an admin can change this for a member');
    }
    await this.assertMemberConfigAccess(organizationId, requester, userId, keys);
    return this.updateMember(organizationId, requester.role, requester.userId, userId, { app: updateDto.app });
  }

  /**
   * PATCH /organizations/members/me: any member changes their own Sounds, Animations, Voice,
   * 7-day "Fewer like this" quiet and "Skip prep today" (SELF_APP_KEYS). Returns the resolved
   * app config.
   */
  async updateMyAppSettings(organizationId: string, userId: string, role: string, app: unknown) {
    const problem = selfPatchProblem(app);
    if (problem) throw new BadRequestException(problem);
    const patch = this.parseAppPatch(app as Record<string, unknown>);
    if (!patch) throw new BadRequestException('Nothing to change');
    // Own membership only; the role checks of updateMember are for other people's setup.
    await this.updateMember(organizationId, 'owner', userId, userId, { app: patch }, false);
    const [row] = await this.dbService.db
      .select({
        settings: organizationMemberships.settings,
        allowedNavSections: organizationMemberships.allowedNavSections,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
      })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    return resolveAppConfig({
      role,
      allowedNavSections: (row?.allowedNavSections as string[] | null) ?? null,
      skipDeviceHealthGate: row?.skipDeviceHealthGate ?? null,
      settings: parseMembershipSettings(row?.settings),
    });
  }

  /** `app` from the request: known keys only; null = back to the default. */
  private parseAppPatch(raw: Record<string, unknown>) {
    const patch: Record<string, unknown> = {};
    for (const key of APP_SETTING_KEYS) {
      if (!(key in raw)) continue;
      const value = raw[key];
      if (value === null) {
        patch[key] = null;
        continue;
      }
      if (key === 'tasksCard') {
        // Per kind: only the kinds sent change ({ kind: null } = back to all parts).
        const change = parseTasksCardPatch(value);
        if (!change) throw new BadRequestException('Invalid value for app.tasksCard');
        patch[key] = change;
        continue;
      }
      if ((AI_AGENT_MAP_KEYS as readonly string[]).includes(key)) {
        // AI Agent maps merge by entry ({ entry: null } removes it).
        const change = parseAgentMapPatch(key as (typeof AI_AGENT_MAP_KEYS)[number], value);
        if (!change) throw new BadRequestException(`Invalid value for app.${key}`);
        patch[key] = change;
        continue;
      }
      const parsed = parseAppSettings({ [key]: value });
      if (!(key in parsed)) {
        throw new BadRequestException(`Invalid value for app.${key}`);
      }
      patch[key] = parsed[key];
    }
    const unknown = Object.keys(raw).filter(
      (k) => !(APP_SETTING_KEYS as readonly string[]).includes(k),
    );
    if (unknown.length) {
      throw new BadRequestException(`Unknown app settings: ${unknown.join(', ')}`);
    }
    return Object.keys(patch).length ? patch : null;
  }

  /**
   * Soft-delete: deactivate account (deletedAt + suspended), revoke sessions,
   * remove org membership. Email is renamed so it can be re-invited later.
   * Hard-delete: permanently remove the user row (cascades memberships/tokens).
   */
  async deleteMember(
    organizationId: string,
    requesterRole: string,
    requesterUserId: string,
    targetUserId: string,
    mode: DeleteMemberMode,
  ) {
    if (requesterUserId === targetUserId) {
      throw new BadRequestException('You cannot delete your own account');
    }

    const target = await this.getManagedMemberOrThrow(
      organizationId,
      targetUserId,
    );
    this.assertCanManageTarget(requesterRole, target.role);
    await this.assertNotLastOwner(organizationId, target.role);

    // Someone who also works in another org keeps their login there: removing
    // them here only ends this membership, whatever the mode.
    if ((await this.countOtherMemberships(organizationId, targetUserId)) > 0) {
      await this.dbService.db
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, targetUserId),
          ),
        );
      await this.clearDirectReports(organizationId, targetUserId);
      return {
        success: true,
        userId: targetUserId,
        mode: 'membership' as const,
      };
    }

    if (mode === 'hard') {
      await this.dbService.db.delete(users).where(eq(users.id, targetUserId));
      return { success: true, userId: targetUserId, mode: 'hard' as const };
    }

    await this.dbService.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          status: 'suspended',
          deletedAt: new Date(),
          updatedAt: new Date(),
          // Free the email for future re-invites while keeping uniqueness.
          email: `deleted+${targetUserId}+${target.email}`,
        })
        .where(eq(users.id, targetUserId));

      await tx
        .delete(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.userId, targetUserId),
          ),
        );

      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(refreshTokens.userId, targetUserId),
            isNull(refreshTokens.revokedAt),
          ),
        );
    });

    return { success: true, userId: targetUserId, mode: 'soft' as const };
  }

  /**
   * Resets a team member's password. Used by owners/admins to help members
   * (typically agents) who are locked out. An owner's password can only be
   * reset by another owner (or platform super admin) to prevent takeover.
   */
  async resetMemberPassword(
    organizationId: string,
    requesterRole: string,
    targetUserId: string,
    newPassword: string,
    requesterIsSuperAdmin = false,
  ) {
    const target = await this.getManagedMemberOrThrow(
      organizationId,
      targetUserId,
    );
    this.assertCanManageTarget(requesterRole, target.role);
    await this.assertAccountOwnedByThisOrg(
      organizationId,
      targetUserId,
      requesterIsSuperAdmin,
      'reset the password',
    );

    const passwordHash = await bcrypt.hash(newPassword, 10);

    const [updated] = await this.dbService.db
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, targetUserId))
      .returning({ id: users.id });

    if (!updated) {
      throw new NotFoundException('User not found');
    }

    await this.revokeAllRefreshTokens(targetUserId);

    return { success: true, userId: updated.id };
  }

  /**
   * Changes a member's organization role (e.g. promote an agent to manager).
   * Guarded by MANAGE_SETTINGS at the API. Additional protections here:
   *  - Only an owner (or platform super admin) may grant the `owner` role or
   *    change an existing owner's role — admins cannot escalate to/above owner.
   *  - The last remaining owner cannot be demoted (org must keep an owner).
   */
  async changeMemberRole(
    organizationId: string,
    requesterRole: string,
    _requesterUserId: string,
    targetUserId: string,
    newRole: 'owner' | 'admin' | 'manager' | 'agent',
  ) {
    const validRoles = ['owner', 'admin', 'manager', 'agent'];
    if (!validRoles.includes(newRole)) {
      throw new BadRequestException('Invalid role');
    }

    const target = await this.getManagedMemberOrThrow(
      organizationId,
      targetUserId,
    );

    const requesterIsOwner =
      requesterRole === 'owner' || requesterRole === 'super_admin';

    if ((newRole === 'owner' || target.role === 'owner') && !requesterIsOwner) {
      throw new ForbiddenException(
        'Only the organization owner can assign or change the owner role',
      );
    }

    if (target.role === newRole) {
      return { success: true, userId: targetUserId, role: newRole };
    }

    if (target.role === 'owner' && newRole !== 'owner') {
      await this.assertNotLastOwner(organizationId, target.role);
    }

    const membershipPatch: {
      role: typeof newRole;
      updatedAt: Date;
      reportsToUserId?: string | null;
      canSeeUnassigned?: boolean;
      permissions?: string[];
    } = { role: newRole, updatedAt: new Date() };

    if (newRole === 'owner' || newRole === 'admin') {
      membershipPatch.reportsToUserId = null;
      // Their role covers uploads; drop old grants so a later demotion starts clean.
      membershipPatch.permissions = [];
    } else if (newRole === 'manager' && target.role === 'agent') {
      // Previous parent was a manager; managers must report to an admin.
      membershipPatch.reportsToUserId = null;
    } else if (newRole === 'agent' && target.role !== 'agent') {
      membershipPatch.reportsToUserId = null;
    }

    if (newRole !== 'admin') {
      membershipPatch.canSeeUnassigned = false;
    }

    await this.dbService.db
      .update(organizationMemberships)
      .set(membershipPatch)
      .where(
        and(
          eq(organizationMemberships.userId, targetUserId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      );

    if (target.role === 'manager' && newRole !== 'manager') {
      await this.clearDirectReports(organizationId, targetUserId);
    }
    if (target.role === 'admin' && newRole !== 'admin') {
      await this.clearDirectReports(organizationId, targetUserId);
    }

    return { success: true, userId: targetUserId, role: newRole };
  }

  /**
   * "Existing user" tab in Add member: finds a Leadhood login by its exact
   * email (no partial matches, so it can't be used to browse other orgs'
   * people) and says whether it is already in this organization.
   */
  async findUserByEmail(organizationId: string, rawEmail: string) {
    const email = (rawEmail || '').trim().toLowerCase();
    if (!email.includes('@')) return { user: null };
    const [user] = await this.dbService.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);
    if (!user) return { user: null };
    const [membership] = await this.dbService.db
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.userId, user.id),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);
    return { user: { ...user, alreadyMember: Boolean(membership) } };
  }

  async addMember(
    organizationId: string,
    dto: {
      name: string;
      email: string;
      password?: string;
      whatsappNumber?: string;
      role: any;
      reportsToUserId?: string | null;
    },
    requester?: { userId: string; role: string },
  ) {
    await this.planLimits?.assertCanAddMember(organizationId);
    const result = await this.dbService.db.transaction(async (tx) => {
      const email = dto.email.trim().toLowerCase();

      let [user] = await tx
        .select()
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)))
        .limit(1);

      const existingAccount = Boolean(user);
      if (!user) {
        if (!dto.password) {
          throw new BadRequestException('Password is required for new users');
        }
        const hashedPassword = await bcrypt.hash(dto.password, 10);
        const [newUser] = await tx
          .insert(users)
          .values({
            email,
            name: dto.name.trim(),
            passwordHash: hashedPassword,
            profile: dto.whatsappNumber
              ? { whatsappNumber: dto.whatsappNumber }
              : {},
          })
          .returning();
        user = newUser;
      } else {
        const [existingMembership] = await tx
          .select()
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.userId, user.id),
              eq(organizationMemberships.organizationId, organizationId),
            ),
          )
          .limit(1);

        if (existingMembership) {
          throw new BadRequestException(
            'User is already part of the organization',
          );
        }

        // An existing login (e.g. already in another org) joins as it is:
        // its name, password and WhatsApp number are not changed here.
      }

      let reportsToUserId = dto.reportsToUserId ?? null;
      if (requester?.role === 'admin' && dto.role === 'manager') {
        reportsToUserId = requester.userId;
      }
      if (reportsToUserId !== null || requester) {
        await this.assertValidReportsTo(
          organizationId,
          requester?.role || 'owner',
          requester?.userId || '',
          user.id,
          dto.role,
          reportsToUserId,
        );
      }

      await tx.insert(organizationMemberships).values({
        userId: user.id,
        organizationId,
        role: dto.role,
        reportsToUserId,
      });

      return { success: true, userId: user.id, existingAccount, profile: user.profile };
    });
    // The new member's numbers are now the org's own: hide their existing chats and leads.
    const phones = newMemberPhoneKeys({}, result.profile);
    const hidden = phones.length
      ? await hideOrgPhoneContactsSafe(this.dbService.db, organizationId, phones, {
          performedById: requester?.userId ?? null,
          realtime: this.realtime,
          logger: this.logger,
          source: 'new member',
        })
      : undefined;
    return {
      success: result.success,
      userId: result.userId,
      existingAccount: result.existingAccount,
      ...(hidden ? { hidden } : {}),
    };
  }

  /**
   * Team & Roles → Quick add: many people at once from name + phone number (designation and
   * manager optional). New people get a phone login (number + the one password given); someone
   * who already has a login with this number joins as they are. Each row is added on its own,
   * so one bad row does not stop the rest.
   */
  async bulkAddMembers(
    organizationId: string,
    dto: {
      role?: string;
      password?: string;
      members: {
        name?: string;
        phone?: string;
        designation?: string | null;
        reportsToUserId?: string | null;
      }[];
    },
    requester?: { userId: string; role: string },
  ) {
    const role = dto.role || 'agent';
    if (!['agent', 'manager', 'admin'].includes(role)) {
      throw new BadRequestException('Role must be agent, manager or admin');
    }
    const rows = Array.isArray(dto.members) ? dto.members : [];
    if (!rows.length) throw new BadRequestException('Add at least one person');
    if (rows.length > BULK_ADD_MAX) {
      throw new BadRequestException(`At most ${BULK_ADD_MAX} people at a time`);
    }
    const password = String(dto.password ?? '');
    if (password.length < 6) {
      throw new BadRequestException('The password must be at least 6 characters');
    }

    const added: { name: string; phone: string; userId: string; existingAccount: boolean }[] = [];
    const failed: { name: string; phone: string; error: string }[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const name = String(row?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 255);
      const rawPhone = String(row?.phone ?? '').trim();
      const phone = normalizeSignupPhone(rawPhone);
      const label = { name, phone: phone ?? rawPhone };
      if (!name) {
        failed.push({ ...label, error: 'Name is missing' });
        continue;
      }
      if (!phone) {
        failed.push({ ...label, error: 'Enter a valid phone number with country code (10 digits for India)' });
        continue;
      }
      if (seen.has(phone)) {
        failed.push({ ...label, error: 'This number is twice in the list' });
        continue;
      }
      seen.add(phone);
      try {
        const existing = await findUserByPhone(this.dbService.db, phone);
        const res = await this.addMember(
          organizationId,
          existing
            ? { name: existing.name, email: existing.email, role, reportsToUserId: row.reportsToUserId || null }
            : {
                name,
                email: phoneLoginEmail(phone),
                password,
                whatsappNumber: phone,
                role,
                reportsToUserId: row.reportsToUserId || null,
              },
          requester,
        );
        const designation = cleanDesignation(row.designation);
        if (designation && res.userId) {
          await patchMembershipSettings(this.dbService.db, res.userId, organizationId, { designation });
        }
        added.push({ ...label, userId: res.userId, existingAccount: res.existingAccount });
      } catch (e: any) {
        failed.push({ ...label, error: e?.message || 'Could not add' });
      }
    }
    return { added, failed };
  }

  /**
   * Send-via allowlist for a sales agent. Does not change instance ownership.
   */
  private async assertCanManageAgentAllowlist(
    organizationId: string,
    requester: RequestScope,
    targetUserId: string,
  ) {
    if (requester.role === 'agent') {
      throw new ForbiddenException(
        'Only managers and admins can assign WhatsApp numbers',
      );
    }

    const target = await this.getManagedMemberOrThrow(
      organizationId,
      targetUserId,
    );
    if (target.role !== 'agent') {
      throw new BadRequestException(
        'WhatsApp Send-via numbers can only be assigned to sales agents',
      );
    }

    if (!canSeeOrgWide(requester.role)) {
      const teamScope = await resolveTeamDataScope(
        this.dbService.db,
        organizationId,
        requester,
      );
      if (!teamScope.assignedUserIds.includes(targetUserId)) {
        throw new ForbiddenException(
          'You can only assign WhatsApp numbers to agents on your team',
        );
      }
    }

    return target;
  }

  async getMemberWhatsappInstances(
    organizationId: string,
    requester: RequestScope,
    targetUserId: string,
  ) {
    await this.assertCanManageAgentAllowlist(
      organizationId,
      requester,
      targetUserId,
    );

    const rows = await this.dbService.db
      .select({
        instanceId: whatsappInstanceAllowedUsers.whatsappInstanceId,
      })
      .from(whatsappInstanceAllowedUsers)
      .where(
        and(
          eq(whatsappInstanceAllowedUsers.organizationId, organizationId),
          eq(whatsappInstanceAllowedUsers.userId, targetUserId),
        ),
      );

    return { instanceIds: rows.map((r) => r.instanceId) };
  }

  async setMemberWhatsappInstances(
    organizationId: string,
    requester: RequestScope,
    targetUserId: string,
    instanceIds: string[],
  ) {
    await this.assertCanManageAgentAllowlist(
      organizationId,
      requester,
      targetUserId,
    );

    const uniqueIds = [
      ...new Set(
        (instanceIds || [])
          .map((id) => String(id || '').trim())
          .filter(Boolean),
      ),
    ];

    if (uniqueIds.length > 0) {
      const found = await this.dbService.db
        .select({ id: whatsappInstances.id })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.organizationId, organizationId),
            inArray(whatsappInstances.id, uniqueIds),
          ),
        );
      if (found.length !== uniqueIds.length) {
        throw new BadRequestException(
          'One or more WhatsApp instances were not found in this organization',
        );
      }
    }

    await this.dbService.db.transaction(async (tx) => {
      await tx
        .delete(whatsappInstanceAllowedUsers)
        .where(
          and(
            eq(whatsappInstanceAllowedUsers.organizationId, organizationId),
            eq(whatsappInstanceAllowedUsers.userId, targetUserId),
          ),
        );

      if (uniqueIds.length === 0) return;

      await tx.insert(whatsappInstanceAllowedUsers).values(
        uniqueIds.map((whatsappInstanceId) => ({
          organizationId,
          userId: targetUserId,
          whatsappInstanceId,
        })),
      );
    });

    return { instanceIds: uniqueIds };
  }
}

/** Operations menu entries the owner may rename (frontend components/operations/opsNav.tsx). */
const OPS_NAV_IDS = new Set([
  'section', 'sec-work', 'sec-watch', 'sec-setup', 'ops-planning', 'ops-kaam-do', 'ops-follow-up',
  'ops-forms', 'ops-ek-nazar', 'ops-stock', 'ops-records', 'ops-workflows', 'ops-masters', 'ops-buttons', 'ops-people',
  'ops-settings',
]);

/** Known ids only, non-empty text, at most 40 characters each. */
function cleanOpsNavLabels(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!OPS_NAV_IDS.has(k) || typeof v !== 'string') continue;
    const text = v.trim().slice(0, 40);
    if (text) out[k] = text;
  }
  return out;
}
