import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  parseMembershipSettings,
  patchMembershipSettings,
} from '../../shared/utils/membership-settings.util.js';
import {
  CustomDashboardsService,
  type DashboardViewer,
} from './custom-dashboards.service.js';
import {
  DESK_ROLES,
  DESK_WIDGET_KINDS,
  DESK_WIDGET_SIZES,
  type DashboardDesk,
  type DeskWidget,
  presetDesks,
} from './dashboard-desks.util.js';

export type { DashboardDesk } from './dashboard-desks.util.js';

const MAX_DESKS = 20;
const MAX_DASHBOARDS = 8;
const MAX_WIDGETS = 16;
const UUID_RE = /^[0-9a-f-]{36}$/i;

/** Who may create, edit, delete and hand out desks: the owner and admins. */
export function canManageDesks(role: string): boolean {
  return role === 'owner' || role === 'admin' || role === 'super_admin';
}

/** Owner / admin see every desk; others see a desk for their role, or one given to them. */
export function canSeeDesk(
  viewer: { role: string; userId: string },
  desk: Pick<DashboardDesk, 'id' | 'roles' | 'userIds'>,
  assigned: readonly string[],
): boolean {
  if (canManageDesks(viewer.role)) return true;
  return (
    desk.roles.includes(viewer.role) ||
    desk.userIds.includes(viewer.userId) ||
    assigned.includes(desk.id)
  );
}

type StoredDesks = { desks?: unknown };

/**
 * Dashboard desks for Desktop mode: a named set of custom dashboards + desktop widgets for one
 * job (Factory, Calling, Owner). Definitions live on organizations.settings.dashboardDesks
 * (owner / admin edit); which desks a member was given lives on their membership settings
 * (`desktopDesks.ids`, part of the member config). Until the org saves its own, the three presets
 * are offered, matched to the org's dashboards by name.
 */
@Injectable()
export class DashboardDesksService {
  constructor(
    private readonly db: DatabaseService,
    private readonly dashboards: CustomDashboardsService,
  ) {}

  /** The desks this member sees, each with only the dashboards they can already open. */
  async listMine(viewer: DashboardViewer) {
    const [{ desks, saved }, assigned, visible] = await Promise.all([
      this.orgDesks(viewer),
      this.assignedIds(viewer.organizationId, viewer.userId),
      this.dashboards.list(viewer),
    ]);
    const byId = new Map(
      visible.dashboards.map((d: any) => [String(d.id), d] as const),
    );
    return {
      canManage: canManageDesks(viewer.role),
      saved,
      assigned,
      desks: desks
        .filter((d) => canSeeDesk(viewer, d, assigned))
        .map((d) => ({
          ...d,
          dashboards: d.dashboardIds
            .map((id) => byId.get(id))
            .filter(Boolean)
            .map((x: any) => ({
              id: x.id,
              name: x.displayName ?? x.name,
              icon: x.displayIcon ?? x.icon ?? null,
            })),
        })),
    };
  }

  /** Every desk with who it is for (owner / admin), plus each member's given desks. */
  async listAll(viewer: DashboardViewer) {
    this.assertManage(viewer.role);
    const { desks, saved } = await this.orgDesks(viewer);
    const rows = await this.db.db
      .select({
        userId: organizationMemberships.userId,
        settings: organizationMemberships.settings,
      })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.organizationId, viewer.organizationId));
    const members = rows
      .map((r) => ({
        userId: r.userId,
        deskIds: idsOf(parseMembershipSettings(r.settings).desktopDesks),
      }))
      .filter((m) => m.deskIds.length > 0);
    return {
      saved,
      desks: desks.map((d) => ({
        ...d,
        givenTo: members
          .filter((m) => m.deskIds.includes(d.id))
          .map((m) => m.userId),
      })),
    };
  }

  /** Create (no id) or replace one desk. The first save keeps the presets beside it. */
  async save(viewer: DashboardViewer, raw: unknown) {
    this.assertManage(viewer.role);
    const input = parseDesk(raw);
    const { desks } = await this.orgDesks(viewer);
    const next = [...desks];
    const at = input.id ? next.findIndex((d) => d.id === input.id) : -1;
    if (input.id && at < 0) throw new NotFoundException('Desk not found');
    const desk: DashboardDesk = {
      ...(at >= 0 ? next[at] : {}),
      ...input,
      id: input.id || randomUUID(),
      order: input.order ?? (at >= 0 ? next[at].order : next.length),
    } as DashboardDesk;
    if (at >= 0) next[at] = desk;
    else {
      if (next.length >= MAX_DESKS)
        throw new BadRequestException('A workspace can have up to 20 desks');
      next.push(desk);
    }
    await this.writeDesks(viewer.organizationId, next);
    return desk;
  }

  async remove(viewer: DashboardViewer, id: string) {
    this.assertManage(viewer.role);
    const { desks } = await this.orgDesks(viewer);
    if (!desks.some((d) => d.id === id))
      throw new NotFoundException('Desk not found');
    await this.writeDesks(
      viewer.organizationId,
      desks.filter((d) => d.id !== id),
    );
    return { ok: true };
  }

  /** Give a desk to one member (or take it back). Owner / admin. */
  async assign(
    viewer: DashboardViewer,
    deskId: string,
    userId: string,
    give = true,
  ) {
    this.assertManage(viewer.role);
    const { desks, saved } = await this.orgDesks(viewer);
    if (!desks.some((d) => d.id === deskId))
      throw new NotFoundException('Desk not found');
    // A preset handed out is kept, so the member's desk survives later edits.
    if (!saved) await this.writeDesks(viewer.organizationId, desks);
    const [row] = await this.db.db
      .select({ settings: organizationMemberships.settings })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, viewer.organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('User not found in organization');
    const ids = idsOf(parseMembershipSettings(row.settings).desktopDesks);
    const nextIds = give
      ? Array.from(new Set([...ids, deskId]))
      : ids.filter((i) => i !== deskId);
    await patchMembershipSettings(
      this.db.db,
      userId,
      viewer.organizationId,
      { desktopDesks: { ids: nextIds } },
    );
    return { userId, deskIds: nextIds };
  }

  // ------------------------------------------------------------- internals

  private assertManage(role: string) {
    if (!canManageDesks(role))
      throw new ForbiddenException('Only the owner or an admin can change desks');
  }

  private async assignedIds(organizationId: string, userId: string) {
    const [row] = await this.db.db
      .select({ settings: organizationMemberships.settings })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    return idsOf(parseMembershipSettings(row?.settings).desktopDesks);
  }

  /** The org's saved desks, or the presets matched to its dashboards when none are saved. */
  private async orgDesks(
    viewer: DashboardViewer,
  ): Promise<{ desks: DashboardDesk[]; saved: boolean }> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, viewer.organizationId))
      .limit(1);
    const stored = ((org?.settings as any)?.dashboardDesks ?? null) as StoredDesks | null;
    if (stored && Array.isArray(stored.desks)) {
      const desks = stored.desks
        .map((d) => {
          try {
            return parseDesk(d, true) as DashboardDesk;
          } catch {
            return null;
          }
        })
        .filter((d): d is DashboardDesk => !!d && !!d.id)
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      return { desks, saved: true };
    }
    // Presets read every dashboard of the org (as the owner would) so the match does not
    // depend on who asks; listMine still trims each desk to what the viewer may open.
    const all = await this.dashboards.list({ ...viewer, role: 'owner' });
    return { desks: presetDesks(all.dashboards as any[]), saved: false };
  }

  private async writeDesks(organizationId: string, desks: DashboardDesk[]) {
    const value = { dashboardDesks: { desks } };
    await this.db.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify(value)}::jsonb`,
      })
      .where(eq(organizations.id, organizationId));
  }
}

function idsOf(raw: unknown): string[] {
  const ids = (raw as { ids?: unknown } | undefined)?.ids;
  return Array.isArray(ids)
    ? ids.filter((x): x is string => typeof x === 'string').slice(0, MAX_DESKS)
    : [];
}

/** Validates one desk; `stored` = already saved (an id is required, nothing thrown on extras). */
export function parseDesk(raw: unknown, stored = false): Partial<DashboardDesk> & { name: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new BadRequestException('desk must be an object');
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 60) : '';
  if (!name) throw new BadRequestException('Desk name is required');
  const strList = (v: unknown, max: number) =>
    Array.isArray(v)
      ? Array.from(
          new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim())),
        ).slice(0, max)
      : [];
  const roles = strList(r.roles, 4).filter((x) =>
    (DESK_ROLES as readonly string[]).includes(x),
  );
  const widgets: DeskWidget[] = Array.isArray(r.widgets)
    ? (r.widgets as unknown[])
        .map((w) => w as Record<string, unknown>)
        .filter(
          (w) =>
            w &&
            (DESK_WIDGET_KINDS as readonly string[]).includes(String(w.kind)) &&
            // A custom widget needs its id (from list_custom_widgets).
            (w.kind !== 'custom' ||
              (typeof w.widgetId === 'string' && UUID_RE.test(w.widgetId))),
        )
        .map((w) => ({
          kind: String(w.kind) as DeskWidget['kind'],
          size: (DESK_WIDGET_SIZES as readonly string[]).includes(String(w.size))
            ? (String(w.size) as DeskWidget['size'])
            : 'small',
          ...(w.kind === 'custom' ? { widgetId: String(w.widgetId) } : {}),
        }))
        .slice(0, MAX_WIDGETS)
    : [];
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 64) : undefined;
  if (stored && !id) throw new BadRequestException('Desk id is required');
  return {
    id,
    name,
    icon: typeof r.icon === 'string' ? r.icon.slice(0, 40) : null,
    preset:
      r.preset === 'factory' || r.preset === 'calling' || r.preset === 'owner'
        ? (r.preset as DashboardDesk['preset'])
        : null,
    dashboardIds: strList(r.dashboardIds, MAX_DASHBOARDS),
    widgets,
    roles,
    userIds: strList(r.userIds, 200),
    order: typeof r.order === 'number' && Number.isFinite(r.order) ? r.order : undefined,
  };
}
