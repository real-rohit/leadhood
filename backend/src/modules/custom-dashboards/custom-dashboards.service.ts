import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  customDashboardData,
  customDashboards,
  customDashboardVersions,
  organizationMemberships,
  users,
} from '../../core/database/schema/index.js';
import {
  Permission,
  RolePermissions,
} from '../../core/auth/rbac/permissions.js';
import {
  CUSTOM_DASHBOARD_MAX_HTML,
  type CreateCustomDashboardDto,
  type RenameDashboardGroupDto,
  type SetDashboardDataDto,
  type UpdateCustomDashboardDto,
} from './dto/custom-dashboards.dto.js';
import { applyDashboardTheme } from './dashboard-theme.util.js';
import {
  dashboardDisplay,
  isDashboardIcon,
  stripLeadingEmoji,
} from './dashboard-icons.js';

/** Old HTML versions kept per dashboard. */
const MAX_VERSIONS = 50;
const MAX_DATA_DOC_BYTES = 256 * 1024;
const KEY_RE = /^[A-Za-z0-9_.:-]{1,200}$/;

/** Group names are trimmed, single-spaced and max 60 chars; empty = ungrouped. */
export function cleanGroupName(name: string | null | undefined): string | null {
  const v = (name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return v || null;
}

export type DashboardViewer = {
  organizationId: string;
  userId: string;
  role: string;
};

/** Members who can add, edit and delete dashboards (and write their shared data). */
export function canManageDashboards(role: string): boolean {
  if (role === 'owner' || role === 'super_admin') return true;
  return (RolePermissions[role] || []).includes(Permission.MANAGE_WORKFLOWS);
}

/** Owner/admin see all. Otherwise a matching role OR being a chosen member is enough; both lists empty = everyone. */
export function canViewDashboard(
  viewer: { role: string; userId: string },
  row: {
    visibleToRoles: string[] | null | undefined;
    visibleToUserIds?: string[] | null | undefined;
  },
) {
  const { role } = viewer;
  if (role === 'owner' || role === 'admin' || role === 'super_admin')
    return true;
  const roles = row.visibleToRoles || [];
  const userIds = row.visibleToUserIds || [];
  if (roles.length === 0 && userIds.length === 0) return true;
  return roles.includes(role) || userIds.includes(viewer.userId);
}

@Injectable()
export class CustomDashboardsService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  private assertManage(viewer: DashboardViewer) {
    if (!canManageDashboards(viewer.role)) {
      throw new ForbiddenException('Your role cannot add or edit dashboards');
    }
  }

  /** Chosen members must belong to this organization; duplicates are dropped. */
  private async cleanUserIds(
    viewer: DashboardViewer,
    ids: string[] | undefined,
  ): Promise<string[] | undefined> {
    if (ids === undefined) return undefined;
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const found = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, viewer.organizationId),
          inArray(organizationMemberships.userId, unique),
        ),
      );
    const ok = new Set(found.map((r) => r.userId));
    const missing = unique.filter((id) => !ok.has(id));
    if (missing.length) {
      throw new BadRequestException(
        `Not members of this organization: ${missing.join(', ')}`,
      );
    }
    return unique;
  }

  /** MCP calls skip the DTO check, so the icon is checked here too. */
  private assertIcon(icon: string | null | undefined) {
    if (icon && !isDashboardIcon(icon)) {
      throw new BadRequestException(`Unknown dashboard icon: ${icon}`);
    }
  }

  private assertHtml(html: string) {
    if (!html.trim()) throw new BadRequestException('Dashboard HTML is empty');
    if (Buffer.byteLength(html, 'utf8') > CUSTOM_DASHBOARD_MAX_HTML) {
      throw new BadRequestException('Dashboard HTML is larger than 3 MB');
    }
  }

  /** app: only the ones also shown in the mobile app. */
  async list(viewer: DashboardViewer, opts: { app?: boolean } = {}) {
    const rows = await this.db
      .select({
        id: customDashboards.id,
        name: customDashboards.name,
        description: customDashboards.description,
        icon: customDashboards.icon,
        source: customDashboards.source,
        visibleToRoles: customDashboards.visibleToRoles,
        visibleToUserIds: customDashboards.visibleToUserIds,
        pinned: customDashboards.pinned,
        showInApp: customDashboards.showInApp,
        groupName: customDashboards.groupName,
        version: customDashboards.version,
        sizeBytes: sql<number>`octet_length(${customDashboards.html})`,
        createdAt: customDashboards.createdAt,
        updatedAt: customDashboards.updatedAt,
        updatedByName: users.name,
      })
      .from(customDashboards)
      .leftJoin(users, eq(users.id, customDashboards.updatedByUserId))
      .where(
        and(
          eq(customDashboards.organizationId, viewer.organizationId),
          isNull(customDashboards.deletedAt),
        ),
      )
      .orderBy(desc(customDashboards.pinned), asc(customDashboards.name));
    const canManage = canManageDashboards(viewer.role);
    return {
      canManage,
      dashboards: rows
        .filter(
          (r) => canViewDashboard(viewer, r) && (!opts.app || r.showInApp),
        )
        // Groups are the owner's own filing: other members get a plain list.
        .map((r) => ({
          ...r,
          groupName: canManage ? r.groupName : null,
          ...dashboardDisplay(r),
        })),
    };
  }

  private async findRow(viewer: DashboardViewer, id: string) {
    const [row] = await this.db
      .select()
      .from(customDashboards)
      .where(
        and(
          eq(customDashboards.id, id),
          eq(customDashboards.organizationId, viewer.organizationId),
          isNull(customDashboards.deletedAt),
        ),
      )
      .limit(1);
    if (!row || !canViewDashboard(viewer, row)) {
      throw new NotFoundException('Dashboard not found');
    }
    return row;
  }

  /** Throws unless the viewer may open this dashboard (used by the data bridge). */
  async assertCanView(viewer: DashboardViewer, id: string) {
    const row = await this.findRow(viewer, id);
    return { id: row.id, name: row.name };
  }

  async get(viewer: DashboardViewer, id: string, opts: { app?: boolean } = {}) {
    const row = await this.findRow(viewer, id);
    if (opts.app && !row.showInApp) {
      throw new NotFoundException('This dashboard is on the web only');
    }
    return {
      ...row,
      ...dashboardDisplay(row),
      canManage: canManageDashboards(viewer.role),
    };
  }

  async create(viewer: DashboardViewer, dto: CreateCustomDashboardDto) {
    this.assertManage(viewer);
    this.assertHtml(dto.html);
    this.assertIcon(dto.icon);
    // Stored HTML is what the team sees: its colors move onto the Leadhood palette here.
    const html = applyDashboardTheme(dto.html);
    const visibleToUserIds =
      (await this.cleanUserIds(viewer, dto.visibleToUserIds)) || [];
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(customDashboards)
        .values({
          organizationId: viewer.organizationId,
          // A chosen icon replaces the emoji the name started with.
          name: dto.icon ? stripLeadingEmoji(dto.name) : dto.name.trim(),
          description: dto.description?.trim() || null,
          icon: dto.icon || null,
          html,
          source: dto.source || 'other',
          visibleToRoles: dto.visibleToRoles || [],
          visibleToUserIds,
          pinned: dto.pinned ?? false,
          showInApp: dto.showInApp ?? false,
          groupName: cleanGroupName(dto.groupName),
          version: 1,
          createdByUserId: viewer.userId,
          updatedByUserId: viewer.userId,
        })
        .returning();
      await tx.insert(customDashboardVersions).values({
        dashboardId: row.id,
        version: 1,
        html,
        note: 'Created',
        createdByUserId: viewer.userId,
      });
      return row;
    });
  }

  async update(
    viewer: DashboardViewer,
    id: string,
    dto: UpdateCustomDashboardDto,
    /** Restoring an old version brings it back exactly as it was saved. */
    opts: { keepColors?: boolean } = {},
  ) {
    this.assertManage(viewer);
    const current = await this.findRow(viewer, id);
    const patch: Partial<typeof customDashboards.$inferInsert> = {
      updatedAt: new Date(),
      updatedByUserId: viewer.userId,
    };
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.icon !== undefined) {
      this.assertIcon(dto.icon);
      patch.icon = dto.icon || null;
      // A chosen icon replaces the emoji the name started with.
      if (dto.icon) patch.name = stripLeadingEmoji(patch.name ?? current.name);
    }
    if (dto.description !== undefined)
      patch.description = dto.description.trim() || null;
    if (dto.source !== undefined) patch.source = dto.source;
    if (dto.visibleToRoles !== undefined)
      patch.visibleToRoles = dto.visibleToRoles;
    if (dto.visibleToUserIds !== undefined)
      patch.visibleToUserIds = await this.cleanUserIds(
        viewer,
        dto.visibleToUserIds,
      );
    if (dto.pinned !== undefined) patch.pinned = dto.pinned;
    if (dto.showInApp !== undefined) patch.showInApp = dto.showInApp;
    if (dto.groupName !== undefined)
      patch.groupName = cleanGroupName(dto.groupName);
    // Filing it into a group alone is not an edit of the dashboard.
    const keys = Object.keys(dto).filter(
      (k) => (dto as Record<string, unknown>)[k] !== undefined,
    );
    if (keys.length === 1 && keys[0] === 'groupName') {
      delete patch.updatedAt;
      delete patch.updatedByUserId;
    }

    if (dto.html !== undefined) this.assertHtml(dto.html);
    const html =
      dto.html === undefined || opts.keepColors
        ? dto.html
        : applyDashboardTheme(dto.html);
    const htmlChanged = html !== undefined && html !== current.html;

    return this.db.transaction(async (tx) => {
      if (htmlChanged) {
        const next = current.version + 1;
        patch.html = html;
        patch.version = next;
        await tx.insert(customDashboardVersions).values({
          dashboardId: id,
          version: next,
          html,
          note: dto.note?.trim() || null,
          createdByUserId: viewer.userId,
        });
        await tx
          .delete(customDashboardVersions)
          .where(
            and(
              eq(customDashboardVersions.dashboardId, id),
              lt(customDashboardVersions.version, next - MAX_VERSIONS + 1),
            ),
          );
      }
      const [row] = await tx
        .update(customDashboards)
        .set(patch)
        .where(eq(customDashboards.id, id))
        .returning();
      return row;
    });
  }

  /** Rename a group on every dashboard in it; an empty new name removes the group. */
  async renameGroup(viewer: DashboardViewer, dto: RenameDashboardGroupDto) {
    this.assertManage(viewer);
    const from = cleanGroupName(dto.from);
    if (!from) throw new BadRequestException('Group name is required');
    const to = cleanGroupName(dto.to);
    const rows = await this.db
      .update(customDashboards)
      .set({ groupName: to })
      .where(
        and(
          eq(customDashboards.organizationId, viewer.organizationId),
          eq(customDashboards.groupName, from),
          isNull(customDashboards.deletedAt),
        ),
      )
      .returning({ id: customDashboards.id });
    return { ok: true, moved: rows.length, group: to };
  }

  async remove(viewer: DashboardViewer, id: string) {
    this.assertManage(viewer);
    await this.findRow(viewer, id);
    await this.db
      .update(customDashboards)
      .set({ deletedAt: new Date(), updatedByUserId: viewer.userId })
      .where(eq(customDashboards.id, id));
    return { ok: true };
  }

  async listVersions(viewer: DashboardViewer, id: string) {
    await this.findRow(viewer, id);
    return this.db
      .select({
        id: customDashboardVersions.id,
        version: customDashboardVersions.version,
        note: customDashboardVersions.note,
        sizeBytes: sql<number>`octet_length(${customDashboardVersions.html})`,
        createdAt: customDashboardVersions.createdAt,
        createdByName: users.name,
      })
      .from(customDashboardVersions)
      .leftJoin(users, eq(users.id, customDashboardVersions.createdByUserId))
      .where(eq(customDashboardVersions.dashboardId, id))
      .orderBy(desc(customDashboardVersions.version));
  }

  /** Brings an old version back as a new version (history is never rewritten). */
  async restoreVersion(viewer: DashboardViewer, id: string, version: number) {
    this.assertManage(viewer);
    await this.findRow(viewer, id);
    const [old] = await this.db
      .select({ html: customDashboardVersions.html })
      .from(customDashboardVersions)
      .where(
        and(
          eq(customDashboardVersions.dashboardId, id),
          eq(customDashboardVersions.version, version),
        ),
      )
      .limit(1);
    if (!old) throw new NotFoundException('Version not found');
    return this.update(
      viewer,
      id,
      { html: old.html, note: `Restored v${version}` },
      { keepColors: true },
    );
  }

  // ---------- per-dashboard key-value store ----------

  private assertKeys(collection: string, docId?: string) {
    if (
      !KEY_RE.test(collection) ||
      (docId !== undefined && !KEY_RE.test(docId))
    ) {
      throw new BadRequestException('Invalid collection or document id');
    }
  }

  async getDoc(
    viewer: DashboardViewer,
    id: string,
    collection: string,
    docId: string,
  ) {
    this.assertKeys(collection, docId);
    await this.findRow(viewer, id);
    const [row] = await this.db
      .select({
        data: customDashboardData.data,
        updatedAt: customDashboardData.updatedAt,
      })
      .from(customDashboardData)
      .where(
        and(
          eq(customDashboardData.dashboardId, id),
          eq(customDashboardData.collection, collection),
          eq(customDashboardData.docId, docId),
        ),
      )
      .limit(1);
    return row
      ? { exists: true, id: docId, data: row.data, updatedAt: row.updatedAt }
      : { exists: false, id: docId, data: null, updatedAt: null };
  }

  async listDocs(viewer: DashboardViewer, id: string, collection: string) {
    this.assertKeys(collection);
    await this.findRow(viewer, id);
    const rows = await this.db
      .select({
        id: customDashboardData.docId,
        data: customDashboardData.data,
        updatedAt: customDashboardData.updatedAt,
      })
      .from(customDashboardData)
      .where(
        and(
          eq(customDashboardData.dashboardId, id),
          eq(customDashboardData.collection, collection),
        ),
      )
      .orderBy(asc(customDashboardData.docId))
      .limit(1000);
    return { docs: rows };
  }

  async setDoc(
    viewer: DashboardViewer,
    id: string,
    collection: string,
    docId: string,
    dto: SetDashboardDataDto,
  ) {
    this.assertKeys(collection, docId);
    if (!canManageDashboards(viewer.role)) {
      throw new ForbiddenException(
        'Your role can only view this dashboard data',
      );
    }
    await this.findRow(viewer, id);
    let data = dto.data || {};
    if (dto.merge) {
      const existing = await this.getDoc(viewer, id, collection, docId);
      data = { ...(existing.data || {}), ...data };
    }
    if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_DATA_DOC_BYTES) {
      throw new BadRequestException('Document is larger than 256 KB');
    }
    const now = new Date();
    await this.db
      .insert(customDashboardData)
      .values({
        dashboardId: id,
        collection,
        docId,
        data,
        updatedByUserId: viewer.userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          customDashboardData.dashboardId,
          customDashboardData.collection,
          customDashboardData.docId,
        ],
        set: { data, updatedByUserId: viewer.userId, updatedAt: now },
      });
    return { exists: true, id: docId, data, updatedAt: now };
  }

  async deleteDoc(
    viewer: DashboardViewer,
    id: string,
    collection: string,
    docId: string,
  ) {
    this.assertKeys(collection, docId);
    if (!canManageDashboards(viewer.role)) {
      throw new ForbiddenException(
        'Your role can only view this dashboard data',
      );
    }
    await this.findRow(viewer, id);
    await this.db
      .delete(customDashboardData)
      .where(
        and(
          eq(customDashboardData.dashboardId, id),
          eq(customDashboardData.collection, collection),
          eq(customDashboardData.docId, docId),
        ),
      );
    return { ok: true };
  }
}

export function dashboardViewerFromReq(req: any): DashboardViewer {
  return {
    organizationId: req.organizationId ?? req.user?.organizationId,
    userId: req.user?.userId ?? req.user?.id,
    role: req.membership?.role ?? req.user?.role ?? 'agent',
  };
}
