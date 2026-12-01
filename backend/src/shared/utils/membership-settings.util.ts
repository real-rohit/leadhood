import { and, eq, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import type { MemberAppSettings } from '../policies/member-app-config.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';

type DbExecutor = Pick<DatabaseService['db'], 'update'>;

/**
 * Per-org preferences of one person, stored on organization_memberships.settings.
 * They used to live on users / users.profile and leaked across a user's orgs.
 */
export interface MembershipSettings {
  callSyncEnabled?: boolean;
  onboarding?: Record<string, any>;
  taskEngineLanguage?: string;
  quickReplies?: string[];
  preferredLabels?: string[];
  /** The owner's app switches for this member (member-app-config.ts). */
  app?: MemberAppSettings;
  /**
   * Member configuration template this member follows; `customized` lists
   * the keys changed by hand on this member, which a template edit skips.
   */
  configTemplate?: { id: string; customized: string[] };
  /** Desktop mode: dashboard desks the owner / admin gave this member (dashboard-desks.service.ts). */
  desktopDesks?: { ids?: string[] };
  /** Desktop mode preferences of this member (modules/desktop-prefs/desktop-prefs.util.ts). */
  desktopPrefs?: Record<string, unknown>;
  /** Job title in this org ("Sales executive"), set by the owner / admin. */
  designation?: string;
}

/** Trimmed job title, at most 80 characters; empty → null (removes it). */
export function cleanDesignation(raw: unknown): string | null {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  return text || null;
}

export function parseMembershipSettings(raw: unknown): MembershipSettings {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

/**
 * Merge `patch` into one membership's settings atomically, so concurrent
 * writers of other keys survive. A null value removes that key.
 */
export async function patchMembershipSettings(
  db: DbExecutor,
  userId: string,
  organizationId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const removals = Object.keys(patch).filter((k) => patch[k] === null);
  const updates: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== null && v !== undefined) updates[k] = v;
  }
  let expr = sql`COALESCE(${organizationMemberships.settings}, '{}'::jsonb) || ${JSON.stringify(updates)}::jsonb`;
  for (const key of removals) {
    expr = sql`(${expr}) - ${key}::text`;
  }
  await db
    .update(organizationMemberships)
    .set({ settings: expr, updatedAt: new Date() })
    .where(
      and(
        eq(organizationMemberships.userId, userId),
        eq(organizationMemberships.organizationId, organizationId),
      ),
    );
}
