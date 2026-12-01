/**
 * Who may change a member's AI Agent keys, and the provenance written when they do
 * (addendum B2: owner/admin any key; manager MANAGER_APP_KEYS for their own set; any member
 * SELF_APP_KEYS on their own membership via PATCH /organizations/members/me).
 */
import {
  AI_AGENT_APP_KEYS,
  MANAGER_APP_KEYS,
  SELF_APP_KEYS,
  selfQuietProblem,
} from '../../shared/policies/member-app-config.js';

export type TeamLike = { leadUserId: string | null; memberUserIds: string[] };

/** A manager's set: members who report to them, or members of a team they lead. */
export function inManagerSet(
  managerUserId: string,
  target: { userId: string; reportsToUserId: string | null },
  teams: readonly TeamLike[],
): boolean {
  if (!managerUserId || target.userId === managerUserId) return false;
  if (target.reportsToUserId === managerUserId) return true;
  return teams.some((t) => t.leadUserId === managerUserId && t.memberUserIds.includes(target.userId));
}

/** True when every key is one a manager may set for their team. */
export function managerKeysOnly(keys: readonly string[]): boolean {
  return keys.length > 0 && keys.every((k) => (MANAGER_APP_KEYS as readonly string[]).includes(k));
}

/** Why a self patch is not allowed (null = fine): only SELF_APP_KEYS, quiet ≤ 7 days ahead. */
export function selfPatchProblem(app: unknown, now = Date.now()): string | null {
  if (!app || typeof app !== 'object' || Array.isArray(app)) return 'app must be an object';
  const keys = Object.keys(app as object);
  if (!keys.length) return 'Nothing to change';
  const bad = keys.filter((k) => !(SELF_APP_KEYS as readonly string[]).includes(k));
  if (bad.length) return `You cannot change these yourself: ${bad.join(', ')}`;
  if ('aiAgentQuiet' in (app as object)) return selfQuietProblem((app as Record<string, unknown>).aiAgentQuiet, now);
  return null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** AI Agent keys whose stored value changed between two parsed app objects. */
export function aiAgentChangedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return (AI_AGENT_APP_KEYS as readonly string[]).filter((k) => !same(before[k], after[k]));
}

/** `appConfig.aiAgentMeta` after a change: last writer per key. */
export function memberMetaAfter(
  meta: unknown,
  keys: readonly string[],
  byUserId: string,
  at: string,
): Record<string, { byUserId: string; at: string }> {
  const prev = meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {};
  const out: Record<string, { byUserId: string; at: string }> = {};
  for (const [k, v] of Object.entries(prev)) {
    const e = v as { byUserId?: unknown; at?: unknown } | null;
    if (e && typeof e.byUserId === 'string' && typeof e.at === 'string') out[k] = { byUserId: e.byUserId, at: e.at };
  }
  for (const k of keys) out[k] = { byUserId, at };
  return out;
}

/** Brain History event kind for a member key change. */
export function memberEventKind(key: string): 'schedule_toggled' | 'setting_changed' {
  return key === 'aiAgentSchedules' ? 'schedule_toggled' : 'setting_changed';
}
