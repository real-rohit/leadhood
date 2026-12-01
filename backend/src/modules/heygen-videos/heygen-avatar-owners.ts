import { heygenOrgAvatars } from '../../core/database/schema/heygen_org_avatars.js';
import { inArray } from 'drizzle-orm';
import { organizations } from '../../core/database/schema/organizations.js';
import { sisterOrgIds } from '../connected-apps/sister-orgs.util.js';

/**
 * organizations.settings key: the HeyGen avatar group ids (or look ids) this org shares with its
 * sister orgs (same owner). Only these show in the sisters; every other avatar stays its own
 * (owner, 2026-11-20: only Ankit's avatar goes from Stone eXpert to Leadhood).
 */
export const SHARED_AVATARS_SETTING = 'heygenSharedAvatarGroups';

/** The ids a sister org shares (from its settings), as a set. */
export function sharedAvatarIds(settings: unknown): Set<string> {
  const v = settings && typeof settings === 'object' ? (settings as Record<string, unknown>)[SHARED_AVATARS_SETTING] : null;
  return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []);
}

/**
 * Which organization an avatar of the HeyGen account belongs to. A HeyGen account can be shared by
 * many orgs (platform-shared connection), and `list_avatar_looks` returns every private avatar of
 * that account. A private look is shown to an org only when it is registered to that org; one that
 * nobody registered is shown only to the org that owns the HeyGen connection itself.
 */
export interface AvatarOwnerSets {
  mine: { looks: Set<string>; groups: Set<string> };
  others: { looks: Set<string>; groups: Set<string> };
}

/** The HeyGen group a look belongs to, when the look says so. */
export function lookGroupId(look: any): string | null {
  const g = look?.group_id ?? look?.avatar_group_id ?? look?.groupId ?? look?.avatarGroupId;
  return g ? String(g) : null;
}

export function lookIdOf(look: any): string {
  return String(look?.id ?? look?.look_id ?? look?.avatar_id ?? '');
}

/**
 * True when the org uses another org's connection (platform-shared, or a sister org's): only
 * avatars registered to it (or shared with it) show, and it never claims the account's avatars.
 */
export function isSharedConnection(
  conn: { organizationId?: string | null; sister?: boolean } | null | undefined,
  orgId: string,
): boolean {
  return !!conn?.organizationId && conn.organizationId !== orgId;
}

/**
 * True when the org uses another org's account that Leadhood pays for (the platform-shared one),
 * so its clips are charged in credits. A sister org's connection (same owner) is paid by that
 * org's own HeyGen plan: no credits.
 */
export function isPaidSharedConnection(
  conn: { organizationId?: string | null; sister?: boolean } | null | undefined,
  orgId: string,
): boolean {
  return isSharedConnection(conn, orgId) && conn?.sister !== true;
}

/** May this org see this private look? */
export function isOwnLookVisible(look: any, sets: AvatarOwnerSets, shared: boolean): boolean {
  const id = lookIdOf(look);
  const group = lookGroupId(look);
  if (sets.mine.looks.has(id) || (group && sets.mine.groups.has(group))) return true;
  if (sets.others.looks.has(id) || (group && sets.others.groups.has(group))) return false;
  return !shared;
}

export function filterOwnLooks<T>(looks: T[], sets: AvatarOwnerSets, shared: boolean): T[] {
  return looks.filter((l) => isOwnLookVisible(l, sets, shared));
}

/**
 * All registrations, split into this org's and everyone else's. An avatar of a sister org (same
 * owner) counts as this org's only when that org shares it (SHARED_AVATARS_SETTING).
 */
export async function loadAvatarOwners(db: any, orgId: string): Promise<AvatarOwnerSets> {
  const sets: AvatarOwnerSets = {
    mine: { looks: new Set(), groups: new Set() },
    others: { looks: new Set(), groups: new Set() },
  };
  let rows: Array<{ organizationId: string; groupId: string | null; lookId: string | null }> = [];
  try {
    rows = await db
      .select({
        organizationId: heygenOrgAvatars.organizationId,
        groupId: heygenOrgAvatars.groupId,
        lookId: heygenOrgAvatars.lookId,
      })
      .from(heygenOrgAvatars);
  } catch {
    // The table is missing (migration not applied yet): behave as before, nothing registered.
    return sets;
  }
  const sisters = await sisterOrgIds(db, orgId);
  const sharedBy = new Map<string, Set<string>>();
  if (sisters.length) {
    try {
      const orgs = await db
        .select({ id: organizations.id, settings: organizations.settings })
        .from(organizations)
        .where(inArray(organizations.id, sisters));
      for (const o of orgs as Array<{ id: string; settings: unknown }>) sharedBy.set(o.id, sharedAvatarIds(o.settings));
    } catch {
      // No settings read: nothing is shared.
    }
  }
  for (const r of rows) {
    const shared = sharedBy.get(r.organizationId);
    const isMine =
      r.organizationId === orgId ||
      (!!shared && ((!!r.groupId && shared.has(r.groupId)) || (!!r.lookId && shared.has(r.lookId))));
    const bucket = isMine ? sets.mine : sets.others;
    if (r.groupId) bucket.groups.add(r.groupId);
    if (r.lookId) bucket.looks.add(r.lookId);
  }
  return sets;
}

/** Records that an avatar made from Leadhood belongs to the org. Safe to call twice. */
export async function registerHeygenAvatar(
  db: any,
  input: { orgId: string; groupId: string | null; lookId?: string | null; name: string; userId: string | null },
): Promise<void> {
  if (!input.groupId && !input.lookId) return;
  await db
    .insert(heygenOrgAvatars)
    .values({
      organizationId: input.orgId,
      groupId: input.groupId,
      lookId: input.lookId ?? null,
      name: input.name.slice(0, 120),
      createdBy: input.userId,
    })
    .onConflictDoNothing();
}

/**
 * May this org make a clip with this look id? `privateLooks` = the account's private looks.
 * A look registered to another org: never. A private look: the same rule as the list
 * (isOwnLookVisible). Anything else is a HeyGen public (stock) look: allowed.
 */
export function isLookUsable(
  lookId: string,
  privateLooks: any[],
  sets: AvatarOwnerSets,
  shared: boolean,
): boolean {
  const id = String(lookId || '');
  if (!id) return false;
  if (sets.others.looks.has(id)) return false;
  const own = privateLooks.find((l) => lookIdOf(l) === id);
  if (own) return isOwnLookVisible(own, sets, shared);
  // A private look of the account that the list did not return (paging): only when it is ours.
  return true;
}

/**
 * The rows that register the connection owner's unregistered private looks to it, so a later
 * share of the account can never show them to another org: one row per avatar group, and one per
 * look without a group. Looks already registered (to anyone) are left alone.
 */
export function ownerRegistrations(
  looks: any[],
  sets: AvatarOwnerSets,
): Array<{ groupId: string | null; lookId: string | null; name: string }> {
  const out: Array<{ groupId: string | null; lookId: string | null; name: string }> = [];
  const seenGroups = new Set<string>();
  for (const look of looks) {
    const id = lookIdOf(look);
    if (!id) continue;
    const group = lookGroupId(look);
    const known =
      sets.mine.looks.has(id) ||
      sets.others.looks.has(id) ||
      (!!group && (sets.mine.groups.has(group) || sets.others.groups.has(group)));
    if (known) continue;
    const name = String(look?.name ?? look?.avatar_name ?? look?.look_name ?? 'HeyGen avatar').slice(0, 120) || 'HeyGen avatar';
    if (group) {
      if (seenGroups.has(group)) continue;
      seenGroups.add(group);
      out.push({ groupId: group, lookId: id, name });
    } else {
      out.push({ groupId: null, lookId: id, name });
    }
  }
  return out;
}

/**
 * Best effort: the org that owns the HeyGen connection (not a shared user) lists its private looks →
 * register the unregistered ones to it. Never throws; the sets are updated in place.
 */
export async function claimOwnerLooks(
  db: any,
  orgId: string,
  looks: any[],
  sets: AvatarOwnerSets,
): Promise<number> {
  const rows = ownerRegistrations(looks, sets);
  let done = 0;
  for (const r of rows) {
    try {
      await registerHeygenAvatar(db, { orgId, groupId: r.groupId, lookId: r.lookId, name: r.name, userId: null });
      if (r.groupId) sets.mine.groups.add(r.groupId);
      if (r.lookId) sets.mine.looks.add(r.lookId);
      done++;
    } catch {
      // Missing table or a race with another org: leave it, the list still works.
    }
  }
  return done;
}
