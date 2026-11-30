import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { parseMembershipSettings } from '../../shared/utils/membership-settings.util.js';
import {
  applyPatch,
  type DesktopPrefs,
  effectivePrefs,
  forOrgDefault,
  MAX_PREFS_BYTES,
  ORG_DEFAULT_SECTIONS,
  parseDesktopPrefs,
} from './desktop-prefs.util.js';

export interface PrefsViewer {
  organizationId: string;
  userId: string;
  role: string;
}

/** Socket event the member's open Desktops listen to (they refetch). */
export const PREFS_EVENT = 'desktop:prefs';

export const canManageOrgDesktop = (role: string) => role === 'owner' || role === 'admin';

/**
 * Desktop mode preferences (desktop-prefs.util.ts has the shape). A member reads and changes
 * their own; the owner / an admin also changes a member's and the org default. Every change is
 * pushed to the member's open tabs over the socket so a second device (or an AI change) shows at once.
 */
@Injectable()
export class DesktopPrefsService {
  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  /** The member's own choices, the org default and what they add up to. */
  async get(viewer: PrefsViewer, userId = viewer.userId) {
    this.assertTarget(viewer, userId);
    const [member, orgDefault] = await Promise.all([
      this.memberPrefs(viewer.organizationId, userId),
      this.orgDefault(viewer.organizationId),
    ]);
    return {
      userId,
      prefs: member.prefs,
      orgDefault,
      effective: effectivePrefs(orgDefault, member.prefs),
      updatedAt: member.updatedAt,
      canManageOrg: canManageOrgDesktop(viewer.role),
    };
  }

  /**
   * Merges `patch` (sections; null removes one) into the member's prefs. `baseUpdatedAt` from the
   * last read: when another device saved in between, only the sections in this patch are written
   * (the other device's sections survive), which is the same as without it — it is returned so the
   * client can refetch.
   */
  async update(viewer: PrefsViewer, patch: unknown, userId = viewer.userId) {
    this.assertTarget(viewer, userId);
    const current = await this.memberPrefs(viewer.organizationId, userId);
    const { next, changed, removed } = applyPatch(current.prefs, patch);
    if (!changed.length && !removed.length) return { ...(await this.get(viewer, userId)), changed: [] };
    if (Buffer.byteLength(JSON.stringify(next)) > MAX_PREFS_BYTES)
      throw new BadRequestException('Desktop preferences are too large');
    const set: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    for (const key of changed) set[key] = (next as Record<string, unknown>)[key];
    // Section-level, atomic: other sections (another tab) stay as stored.
    await this.db.db
      .update(organizationMemberships)
      .set({
        settings: sql`jsonb_set(
          COALESCE(${organizationMemberships.settings}, '{}'::jsonb),
          '{desktopPrefs}',
          (COALESCE(${organizationMemberships.settings}->'desktopPrefs', '{}'::jsonb) || ${JSON.stringify(set)}::jsonb) - ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(removed)}::jsonb)),
          true
        )`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizationMemberships.organizationId, viewer.organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      );
    this.notify(viewer.organizationId, userId, [...changed, ...removed]);
    return { ...(await this.get(viewer, userId)), changed: [...changed, ...removed] };
  }

  /** Back to the org default (all sections, or only `sections`). */
  async reset(viewer: PrefsViewer, sections?: string[], userId = viewer.userId) {
    const current = await this.memberPrefs(viewer.organizationId, userId);
    const keys = (sections?.length ? sections : Object.keys(current.prefs)).filter((k) => k !== 'onboarding' || sections?.includes(k));
    const patch = Object.fromEntries(keys.map((k) => [k, null]));
    return this.update(viewer, patch, userId);
  }

  async getOrgDefault(viewer: PrefsViewer) {
    return { orgDefault: await this.orgDefault(viewer.organizationId), canManageOrg: canManageOrgDesktop(viewer.role) };
  }

  /**
   * Owner / admin: the org default (sections merge like a member patch; null removes). `apply`
   * = 'everyone' also clears those sections from every member, so all see the new default now;
   * 'new' (default) leaves members' own choices alone.
   */
  async setOrgDefault(viewer: PrefsViewer, patch: unknown, apply: 'new' | 'everyone' = 'new') {
    this.assertManage(viewer.role);
    const current = await this.orgDefault(viewer.organizationId);
    const { next } = applyPatch(current, patch);
    const value = forOrgDefault(next);
    if (Buffer.byteLength(JSON.stringify(value)) > MAX_PREFS_BYTES)
      throw new BadRequestException('Desktop default is too large');
    await this.db.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ desktopDefaults: value })}::jsonb`,
      })
      .where(eq(organizations.id, viewer.organizationId));
    let cleared = 0;
    if (apply === 'everyone') {
      const sections = Object.keys(value).filter((k) => ORG_DEFAULT_SECTIONS.includes(k as never));
      if (sections.length) {
        const rows = await this.db.db
          .update(organizationMemberships)
          .set({
            settings: sql`jsonb_set(${organizationMemberships.settings}, '{desktopPrefs}', (${organizationMemberships.settings}->'desktopPrefs') - ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(sections)}::jsonb)), true)`,
          })
          .where(
            and(
              eq(organizationMemberships.organizationId, viewer.organizationId),
              isNull(organizationMemberships.blockedAt),
              sql`${organizationMemberships.settings} ? 'desktopPrefs'`,
            ),
          )
          .returning({ userId: organizationMemberships.userId });
        cleared = rows.length;
        for (const r of rows) this.notify(viewer.organizationId, r.userId, sections);
      }
    }
    this.notify(viewer.organizationId, viewer.userId, ['orgDefault']);
    return { orgDefault: value, applied: apply, membersReset: cleared };
  }

  // ------------------------------------------------------------- internals

  private assertManage(role: string) {
    if (!canManageOrgDesktop(role))
      throw new ForbiddenException('Only the owner or an admin can change the team desktop');
  }

  /** A member may only touch their own desktop; owner / admin may set anyone's in the org. */
  private assertTarget(viewer: PrefsViewer, userId: string) {
    if (!userId) throw new BadRequestException('userId is required');
    if (userId !== viewer.userId) this.assertManage(viewer.role);
  }

  private async memberPrefs(organizationId: string, userId: string) {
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
    if (!row) throw new NotFoundException('User not found in organization');
    const raw = parseMembershipSettings(row.settings).desktopPrefs;
    return {
      prefs: parseDesktopPrefs(raw),
      updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : null,
    };
  }

  private async orgDefault(organizationId: string): Promise<DesktopPrefs> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return forOrgDefault(parseDesktopPrefs((org?.settings as Record<string, unknown> | undefined)?.desktopDefaults));
  }

  private notify(organizationId: string, userId: string, sections: string[]) {
    try {
      this.realtime?.emitToUser(organizationId, userId, PREFS_EVENT, { sections, at: Date.now() });
    } catch {
      /* realtime down: the Desktop refetches on focus */
    }
  }
}
