import type { OpsFormAudience } from '../../../core/database/schema/operations.js';
import type { ProcessEntryPoint } from '../../../core/database/schema/task_engine.js';

const ROLES = ['agent', 'manager'] as const;
const MAX_ENTRY_POINTS = 20;

function cleanAudience(raw: unknown): OpsFormAudience | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;
  if (a.mode === 'all') return { mode: 'all' };
  if (a.mode === 'roles') {
    const roles = Array.isArray(a.roles)
      ? ROLES.filter((r) => (a.roles as unknown[]).includes(r))
      : [];
    return { mode: 'roles', roles: [...roles] };
  }
  if (a.mode === 'users') {
    const userIds = Array.isArray(a.userIds)
      ? [
          ...new Set(
            (a.userIds as unknown[]).filter(
              (v): v is string => typeof v === 'string' && v.length > 0,
            ),
          ),
        ]
      : [];
    return { mode: 'users', userIds };
  }
  return null;
}

/**
 * Owner-sent entry points, cleaned: one row per form (a later row for the same form
 * replaces the earlier one), unknown keys dropped, defaults filled. Forms are checked
 * against the organization by the caller.
 */
export function cleanEntryPoints(raw: unknown): ProcessEntryPoint[] {
  if (!Array.isArray(raw)) return [];
  const byForm = new Map<string, ProcessEntryPoint>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Record<string, unknown>;
    const formId = typeof e.formId === 'string' ? e.formId.trim() : '';
    if (!formId) continue;
    const label = typeof e.label === 'string' ? e.label.trim().slice(0, 64) : '';
    byForm.set(formId, {
      formId,
      label: label || null,
      canStart: e.canStart === undefined ? true : Boolean(e.canStart),
      audience: cleanAudience(e.audience),
      entriesScope: e.entriesScope === 'all' ? 'all' : 'own',
      showMine: e.showMine === undefined ? true : Boolean(e.showMine),
    });
  }
  return [...byForm.values()].slice(0, MAX_ENTRY_POINTS);
}

/**
 * Does this entry point let the person fix every entry of its form? Only when the
 * entry point says `all`, the person is covered by its audience (or, with none, the
 * form's own), and the form's own audience lets them in: audience stays the one place
 * that says who may touch a form.
 */
export function entryPointGrantsAll(
  entry: ProcessEntryPoint,
  formAudience: OpsFormAudience | null | undefined,
  role: string | null,
  userId: string,
): boolean {
  if (entry.entriesScope !== 'all') return false;
  return (
    audienceCovers(formAudience, role, userId) &&
    audienceCovers(entry.audience ?? formAudience, role, userId)
  );
}

export function audienceCovers(
  audience: OpsFormAudience | null | undefined,
  role: string | null,
  userId: string,
): boolean {
  const mode = audience?.mode ?? 'all';
  if (mode === 'all') return true;
  if (mode === 'roles')
    return !!role && (audience?.roles ?? []).includes(role as 'agent' | 'manager');
  if (mode === 'users') return (audience?.userIds ?? []).includes(userId);
  return false;
}

export interface EntryPointView {
  formId: string;
  formName: string;
  /** Button name: the owner's label, else the form's name. */
  label: string;
  canStart: boolean;
  showMine: boolean;
  /** `all` = may list, open and fix every entry of the form. */
  scope: 'own' | 'all';
  chainIds: string[];
}

const MANAGER_ROLES = new Set(['owner', 'admin', 'manager', 'super_admin']);

/**
 * The buttons one person gets: every active chain's entry points that cover them, merged
 * per form. Rights add up (any entry point that says yes wins); none ever takes one away.
 * Unpublished or removed forms give no button.
 */
export function buildEntryPointViews(
  chains: { id: string; entryPoints: ProcessEntryPoint[] }[],
  forms: {
    id: string;
    name: string;
    status: string;
    audience: OpsFormAudience | null;
  }[],
  role: string | null,
  userId: string,
): EntryPointView[] {
  const formById = new Map(forms.map((f) => [f.id, f]));
  const admin = !!role && MANAGER_ROLES.has(role);
  const out = new Map<string, EntryPointView>();
  for (const chain of chains) {
    for (const ep of chain.entryPoints ?? []) {
      const form = formById.get(ep.formId);
      if (!form || form.status !== 'published') continue;
      const covered =
        admin ||
        (audienceCovers(form.audience, role, userId) &&
          audienceCovers(ep.audience ?? form.audience, role, userId));
      if (!covered) continue;
      const grants = admin || entryPointGrantsAll(ep, form.audience, role, userId);
      const seen = out.get(ep.formId);
      if (!seen) {
        out.set(ep.formId, {
          formId: form.id,
          formName: form.name,
          label: ep.label || form.name,
          canStart: ep.canStart,
          showMine: ep.showMine,
          scope: grants ? 'all' : 'own',
          chainIds: [chain.id],
        });
        continue;
      }
      if (seen.label === form.name && ep.label) seen.label = ep.label;
      seen.canStart ||= ep.canStart;
      seen.showMine ||= ep.showMine;
      if (grants) seen.scope = 'all';
      seen.chainIds.push(chain.id);
    }
  }
  return [...out.values()];
}

/**
 * Who an entry point is meant for but the form's own audience keeps out (so the button
 * would not show for them). Only people / roles can be named; `all` on either side is fine.
 */
export function outsideFormAudience(
  entry: ProcessEntryPoint,
  formAudience: OpsFormAudience | null | undefined,
  members: { id: string; role: string }[],
): { roles: ('agent' | 'manager')[]; userIds: string[] } {
  const mine = entry.audience;
  const none = { roles: [], userIds: [] };
  if (!mine || !formAudience || mine.mode === 'all' || formAudience.mode === 'all')
    return none;
  if (mine.mode === 'roles') {
    return {
      roles: (mine.roles ?? []).filter(
        (r) => formAudience.mode !== 'roles' || !(formAudience.roles ?? []).includes(r),
      ),
      userIds: [],
    };
  }
  const covered = (id: string) => {
    if (formAudience.mode === 'users') return (formAudience.userIds ?? []).includes(id);
    const role = members.find((m) => m.id === id)?.role;
    return (
      !!role &&
      (MANAGER_ROLES.has(role) || (formAudience.roles ?? []).includes(role as 'agent' | 'manager'))
    );
  };
  return { roles: [], userIds: (mine.userIds ?? []).filter((id) => !covered(id)) };
}

/** The form audience with the missing people / roles added, or null when it cannot hold them. */
export function audienceWith(
  formAudience: OpsFormAudience,
  missing: { roles: ('agent' | 'manager')[]; userIds: string[] },
): OpsFormAudience | null {
  if (missing.userIds.length && formAudience.mode === 'users')
    return {
      mode: 'users',
      userIds: [...new Set([...(formAudience.userIds ?? []), ...missing.userIds])],
    };
  if (missing.roles.length && !missing.userIds.length && formAudience.mode === 'roles')
    return {
      mode: 'roles',
      roles: [...new Set([...(formAudience.roles ?? []), ...missing.roles])],
    };
  return null;
}
