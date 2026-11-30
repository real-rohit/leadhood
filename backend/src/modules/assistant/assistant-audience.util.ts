/**
 * Who a directive reaches (CONTRACT §2 audience). Pure functions — the services load the
 * members and teams, these decide. An empty audience reaches nobody.
 */
import type { DirectiveAudience } from './assistant.types.js';

export const DIRECTIVE_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;

export type AudienceMember = { userId: string; role: string };
export type AudienceTeam = { id: string; memberUserIds: string[]; leadUserId?: string | null };

const strList = (raw: unknown, max = 200): string[] =>
  Array.isArray(raw)
    ? [...new Set(raw.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()))].slice(0, max)
    : [];

/** Keeps known keys with the right types (request bodies, MCP args, stored rows). */
export function normalizeAudience(raw: unknown): DirectiveAudience {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: DirectiveAudience = {};
  if (r.all === true) out.all = true;
  const userIds = strList(r.userIds);
  if (userIds.length) out.userIds = userIds;
  const teamIds = strList(r.teamIds);
  if (teamIds.length) out.teamIds = teamIds;
  const roles = strList(r.roles).map((x) => x.toLowerCase()).filter((x) => (DIRECTIVE_ROLES as readonly string[]).includes(x));
  if (roles.length) out.roles = roles;
  return out;
}

export function audienceIsEmpty(a: DirectiveAudience): boolean {
  return !a.all && !a.userIds?.length && !a.teamIds?.length && !a.roles?.length;
}

/** Team ids a user belongs to (member or team lead). */
export function teamIdsOf(userId: string, teams: AudienceTeam[]): string[] {
  return teams
    .filter((t) => t.leadUserId === userId || (t.memberUserIds || []).includes(userId))
    .map((t) => t.id);
}

/** Does this directive reach this member? */
export function audienceIncludes(
  audience: DirectiveAudience,
  member: AudienceMember,
  memberTeamIds: string[],
): boolean {
  const a = normalizeAudience(audience);
  if (a.all) return true;
  if (a.userIds?.includes(member.userId)) return true;
  if (a.roles?.includes((member.role || '').toLowerCase())) return true;
  if (a.teamIds?.some((id) => memberTeamIds.includes(id))) return true;
  return false;
}

/** Every member a directive reaches (user ids, member order kept). */
export function resolveAudienceUserIds(
  audience: DirectiveAudience,
  members: AudienceMember[],
  teams: AudienceTeam[],
): string[] {
  return members
    .filter((m) => audienceIncludes(audience, m, teamIdsOf(m.userId, teams)))
    .map((m) => m.userId);
}

/**
 * Names the model wrote ("Ankit", "UAE team") → ids. Exact (case-insensitive) match first,
 * else a unique "starts with" / "contains" match. Unknown or ambiguous names are returned.
 */
export function matchNames<T extends { id: string; name: string }>(
  names: string[],
  rows: T[],
): { ids: string[]; unknown: string[] } {
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const raw of names) {
    const n = (raw || '').trim().toLowerCase();
    if (!n) continue;
    const exact = rows.filter((r) => r.name.trim().toLowerCase() === n);
    const starts = rows.filter((r) => r.name.trim().toLowerCase().startsWith(n));
    const contains = rows.filter((r) => r.name.trim().toLowerCase().includes(n));
    const hit = exact.length === 1 ? exact : starts.length === 1 ? starts : contains.length === 1 ? contains : [];
    if (hit.length === 1) ids.push(hit[0].id);
    else unknown.push(raw);
  }
  return { ids: [...new Set(ids)], unknown };
}
