import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { memberConfigTemplates } from '../../core/database/schema/member_config_templates.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import { buildAppPreview } from '../../shared/mobile/mobile-app-preview.js';
import {
  APP_SETTING_KEYS,
  PAGE_SETTING_KEYS,
  parseAppSettings,
  resolveAppConfig,
  resolvePages,
} from '../../shared/policies/member-app-config.js';
import { pageCatalogue, sectionsForPages } from '../../shared/policies/member-pages.js';
import {
  NO_SHARED_DASHBOARDS,
  sharedDashboardsFor,
} from '../../shared/utils/shared-dashboards.util.js';
import {
  parseMembershipSettings,
  patchMembershipSettings,
} from '../../shared/utils/membership-settings.util.js';
import {
  changedKeys,
  CONFIG_KEYS,
  configToUpdate,
  type MemberConfig,
  memberConfigOf,
  parseMemberConfig,
  pickConfig,
  withoutTemplateSkips,
} from './member-config.util.js';
import { OrganizationsService } from './organizations.service.js';

export interface Actor {
  organizationId: string;
  userId: string;
  role: string;
  isSuperAdmin: boolean;
}

type MemberRow = {
  userId: string;
  /** Empty on a template preview. */
  organizationId: string;
  name: string;
  role: string;
  allowedNavSections: unknown;
  permissions: unknown;
  skipDeviceHealthGate: boolean | null;
  settings: unknown;
  storedCallSync: boolean | null;
};

/**
 * One member's whole setup (sections, upload access, what the mobile app
 * does), reusable templates, and the preview of the member's app. Every write
 * goes through OrganizationsService.updateMember so its guards stay the only
 * rules.
 */
@Injectable()
export class MemberConfigService {
  constructor(
    private readonly db: DatabaseService,
    private readonly organizations: OrganizationsService,
  ) {}

  // ---------------------------------------------------------------- members

  async getMemberConfig(organizationId: string, userId: string) {
    const row = await this.memberRow(organizationId, userId);
    const settings = parseMembershipSettings(row.settings);
    const link = settings.configTemplate;
    const template = link?.id
      ? await this.findTemplate(organizationId, link.id).catch(() => null)
      : null;
    return {
      userId,
      role: row.role,
      config: memberConfigOf(row),
      // Read-only provenance of the AI Agent keys (server-written; never part of config).
      aiAgentMeta: parseAppSettings(settings.app).aiAgentMeta ?? {},
      // Desktop mode desks given to this member (assign_dashboard_desk writes it).
      dashboardDeskIds: settings.desktopDesks?.ids ?? [],
      template: template
        ? { id: template.id, name: template.name, customized: link!.customized ?? [] }
        : null,
      ...(await this.previewOf(row, {})),
    };
  }

  /** Saves only the keys that differ from the member's current setup. */
  async saveMemberConfig(actor: Actor, userId: string, raw: unknown) {
    const wanted = parseMemberConfig(raw);
    const row = await this.memberRow(actor.organizationId, userId);
    const keys = changedKeys(memberConfigOf(row), wanted);
    if (keys.length) {
      await this.organizations.updateMember(
        actor.organizationId,
        actor.role,
        actor.userId,
        userId,
        configToUpdate(pickConfig(wanted, keys)),
        actor.isSuperAdmin,
        // The member page sends whole AI Agent maps (quiet, schedules): they replace.
        { replaceMaps: true },
      );
    }
    return this.getMemberConfig(actor.organizationId, userId);
  }

  /** The member's app as it would be with `draft` saved. */
  async previewMember(organizationId: string, userId: string, raw: unknown) {
    const draft = raw ? parseMemberConfig(raw) : {};
    return this.previewOf(await this.memberRow(organizationId, userId), draft);
  }

  /** A template's app for a typical member of `role` (default agent). */
  previewTemplate(raw: unknown, role = 'agent') {
    const empty: MemberRow = {
      userId: '',
      organizationId: '',
      name: '',
      role,
      allowedNavSections: null,
      permissions: [],
      skipDeviceHealthGate: false,
      settings: {},
      storedCallSync: null,
    };
    return this.previewOf(empty, raw ? parseMemberConfig(raw) : {});
  }

  /** Stop following the template (the member keeps their current setup). */
  async detach(actor: Actor, userId: string) {
    await this.memberRow(actor.organizationId, userId);
    await patchMembershipSettings(this.db.db, userId, actor.organizationId, {
      configTemplate: null,
    });
    return this.getMemberConfig(actor.organizationId, userId);
  }

  /** Put customised keys (default: all) back to the template's values. */
  async resetToTemplate(actor: Actor, userId: string, keys?: string[]) {
    const row = await this.memberRow(actor.organizationId, userId);
    const link = parseMembershipSettings(row.settings).configTemplate;
    if (!link?.id) throw new NotFoundException('This member follows no template');
    const template = await this.findTemplate(actor.organizationId, link.id);
    const reset = (keys?.length ? keys : link.customized ?? []).filter((k) =>
      (CONFIG_KEYS as readonly string[]).includes(k),
    );
    const wanted = pickConfig(withoutTemplateSkips(parseMemberConfig(template.config)), reset);
    await this.writeViaTemplate(actor, row, wanted);
    await patchMembershipSettings(this.db.db, userId, actor.organizationId, {
      configTemplate: {
        id: link.id,
        customized: (link.customized ?? []).filter((k) => !reset.includes(k)),
      },
    });
    return this.getMemberConfig(actor.organizationId, userId);
  }

  // -------------------------------------------------------------- templates

  async listTemplates(organizationId: string) {
    const rows = await this.db.db
      .select()
      .from(memberConfigTemplates)
      .where(
        and(
          eq(memberConfigTemplates.organizationId, organizationId),
          isNull(memberConfigTemplates.deletedAt),
        ),
      )
      .orderBy(asc(memberConfigTemplates.name));
    const linked = await this.linkedMembers(organizationId);
    return rows.map((t) => {
      const members = linked.filter((m) => m.templateId === t.id);
      return {
        id: t.id,
        name: t.name,
        description: t.description,
        config: t.config,
        updatedAt: t.updatedAt,
        members: members.map((m) => ({ id: m.userId, name: m.name })),
      };
    });
  }

  async getTemplate(organizationId: string, id: string) {
    const t = await this.findTemplate(organizationId, id);
    const members = (await this.linkedMembers(organizationId)).filter(
      (m) => m.templateId === id,
    );
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      config: t.config,
      updatedAt: t.updatedAt,
      members: members.map((m) => ({
        id: m.userId,
        name: m.name,
        customized: m.customized,
      })),
      ...(await this.previewTemplate(t.config)),
    };
  }

  /** fromUserId: start from that member's current setup (config on top). */
  async createTemplate(
    actor: Actor,
    body: {
      name?: string;
      description?: string | null;
      config?: unknown;
      fromUserId?: string;
    },
  ) {
    const name = (body.name ?? '').trim();
    if (!name) throw new BadRequestException('Template name is required');
    const base: MemberConfig = body.fromUserId
      ? memberConfigOf(await this.memberRow(actor.organizationId, body.fromUserId))
      : {};
    const [t] = await this.db.db
      .insert(memberConfigTemplates)
      .values({
        organizationId: actor.organizationId,
        name: name.slice(0, 120),
        description: body.description?.trim() || null,
        config: withoutTemplateSkips({
          ...base,
          ...parseMemberConfig(body.config ?? {}),
        }) as Record<string, unknown>,
        createdById: actor.userId,
      })
      .returning();
    return this.getTemplate(actor.organizationId, t.id);
  }

  /** Saves the template, then updates every member following it. */
  async updateTemplate(
    actor: Actor,
    id: string,
    body: { name?: string; description?: string | null; config?: unknown },
  ) {
    await this.findTemplate(actor.organizationId, id);
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) {
      const name = body.name.trim();
      if (!name) throw new BadRequestException('Template name is required');
      patch.name = name.slice(0, 120);
    }
    if (body.description !== undefined) {
      patch.description = body.description?.trim() || null;
    }
    if (body.config !== undefined) patch.config = withoutTemplateSkips(parseMemberConfig(body.config));
    await this.db.db
      .update(memberConfigTemplates)
      .set(patch)
      .where(eq(memberConfigTemplates.id, id));
    const sync =
      body.config !== undefined ? await this.syncTemplate(actor, id) : null;
    return { ...(await this.getTemplate(actor.organizationId, id)), sync };
  }

  async deleteTemplate(actor: Actor, id: string) {
    await this.findTemplate(actor.organizationId, id);
    await this.db.db
      .update(memberConfigTemplates)
      .set({ deletedAt: new Date() })
      .where(eq(memberConfigTemplates.id, id));
    // Members keep their setup; they just stop following it.
    for (const m of await this.linkedMembers(actor.organizationId)) {
      if (m.templateId !== id) continue;
      await patchMembershipSettings(this.db.db, m.userId, actor.organizationId, {
        configTemplate: null,
      });
    }
    return { deleted: true };
  }

  /** Members start following the template and take all its values. */
  async applyTemplate(actor: Actor, id: string, userIds: string[]) {
    const template = await this.findTemplate(actor.organizationId, id);
    const config = withoutTemplateSkips(parseMemberConfig(template.config));
    const applied: { id: string; name: string }[] = [];
    const failed: { id: string; name: string; error: string }[] = [];
    for (const userId of [...new Set(userIds)]) {
      let name = '';
      try {
        const row = await this.memberRow(actor.organizationId, userId);
        name = row.name;
        await this.writeViaTemplate(actor, row, config);
        await patchMembershipSettings(this.db.db, userId, actor.organizationId, {
          configTemplate: { id, customized: [] },
        });
        applied.push({ id: userId, name });
      } catch (e) {
        failed.push({ id: userId, name, error: (e as Error).message });
      }
    }
    return { applied, failed };
  }

  /** Re-applies the template to its members, skipping their customised keys. */
  private async syncTemplate(actor: Actor, id: string) {
    const template = await this.findTemplate(actor.organizationId, id);
    const config = withoutTemplateSkips(parseMemberConfig(template.config));
    const updated: { id: string; name: string }[] = [];
    const failed: { id: string; name: string; error: string }[] = [];
    for (const m of await this.linkedMembers(actor.organizationId)) {
      if (m.templateId !== id) continue;
      const keys = Object.keys(config).filter((k) => !m.customized.includes(k));
      try {
        const row = await this.memberRow(actor.organizationId, m.userId);
        await this.writeViaTemplate(actor, row, pickConfig(config, keys));
        updated.push({ id: m.userId, name: m.name });
      } catch (e) {
        failed.push({ id: m.userId, name: m.name, error: (e as Error).message });
      }
    }
    return { updated, failed };
  }

  // ---------------------------------------------------------------- helpers

  private async writeViaTemplate(actor: Actor, row: MemberRow, wanted: MemberConfig) {
    const keys = changedKeys(memberConfigOf(row), wanted);
    if (!keys.length) return;
    await this.organizations.updateMember(
      actor.organizationId,
      actor.role,
      actor.userId,
      row.userId,
      configToUpdate(pickConfig(wanted, keys)),
      actor.isSuperAdmin,
      { viaTemplate: true },
    );
  }

  private async previewOf(row: MemberRow, draft: MemberConfig) {
    const current = memberConfigOf(row);
    const next = { ...current, ...draft };
    const settings = parseMembershipSettings(row.settings);
    const app: Record<string, unknown> = {};
    for (const key of APP_SETTING_KEYS) {
      if (next[key] !== null && next[key] !== undefined) app[key] = next[key];
    }
    // With pages in the draft, access follows them (as saving would do).
    const pagesDrafted = PAGE_SETTING_KEYS.some((k) => draft[k] !== undefined);
    const nav = (next.allowedNavSections ?? null) as string[] | null;
    const parsed = parseAppSettings(app);
    let sections =
      pagesDrafted && row.role !== 'owner'
        ? (() => {
            const pages = resolvePages({ role: row.role, allowedNavSections: nav, app: parsed });
            return sectionsForPages({
              drawer: pages.drawer,
              tabs: pages.tabs,
              tasksKinds: pages.tasks.kinds,
              tasksScope: pages.tasks.scope,
            });
          })()
        : nav;
    // Dashboards given to them show up whatever the pages (as on their phone).
    const shared = row.userId
      ? await sharedDashboardsFor(this.db.db, row.organizationId, row.userId, row.role)
      : NO_SHARED_DASHBOARDS;
    if (shared.any && sections && !sections.includes('custom-dashboards')) {
      sections = [...sections, 'custom-dashboards'];
    }
    const resolved = resolveAppConfig({
      role: row.role,
      allowedNavSections: sections,
      sharedDashboards: shared,
      skipDeviceHealthGate: next.healthGate === false,
      settings: {
        ...settings,
        app,
        taskEngineLanguage: next.workLanguage ?? undefined,
      },
      storedCallSync: row.storedCallSync,
    });
    return {
      resolved,
      catalogue: pageCatalogue(),
      /** What the member may open with this setup (null = everything). */
      access: sections,
      preview: buildAppPreview({
        role: row.role,
        grantedPermissions: next.grantedPermissions ?? [],
        app: resolved,
      }),
    };
  }

  private async memberRow(organizationId: string, userId: string): Promise<MemberRow> {
    const [row] = await this.db.db
      .select({
        userId: users.id,
        organizationId: organizationMemberships.organizationId,
        name: users.name,
        role: organizationMemberships.role,
        allowedNavSections: organizationMemberships.allowedNavSections,
        permissions: organizationMemberships.permissions,
        skipDeviceHealthGate: organizationMemberships.skipDeviceHealthGate,
        settings: organizationMemberships.settings,
        storedCallSync: users.callSyncEnabled,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
          isNull(users.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('User not found in organization');
    return row;
  }

  private async findTemplate(organizationId: string, id: string) {
    const [t] = await this.db.db
      .select()
      .from(memberConfigTemplates)
      .where(
        and(
          eq(memberConfigTemplates.id, id),
          eq(memberConfigTemplates.organizationId, organizationId),
          isNull(memberConfigTemplates.deletedAt),
        ),
      )
      .limit(1);
    if (!t) throw new NotFoundException('Template not found');
    return t;
  }

  private async linkedMembers(organizationId: string) {
    const rows = await this.db.db
      .select({
        userId: users.id,
        name: users.name,
        settings: organizationMemberships.settings,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
          sql`${organizationMemberships.settings} ? 'configTemplate'`,
        ),
      );
    return rows.map((r) => {
      const link = parseMembershipSettings(r.settings).configTemplate;
      return {
        userId: r.userId,
        name: r.name,
        templateId: link?.id ?? null,
        customized: link?.customized ?? [],
      };
    });
  }
}
