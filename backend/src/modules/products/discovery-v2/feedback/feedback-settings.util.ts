/**
 * Settings of "teach product search" (package D5): organizations.settings.discoveryFeedback.
 * Works only while engine v2 is on (organizations.settings.discoveryV2.enabled).
 */
export const FEEDBACK_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
export type FeedbackRole = (typeof FEEDBACK_ROLES)[number];
export const WHO_MAY_GIVE = ['everyone', 'managers', 'owner_admin'] as const;
export type WhoMayGive = (typeof WHO_MAY_GIVE)[number];

export interface DiscoveryFeedbackSettings {
  /** Feedback buttons, recording and the correction step. Default on (still needs engine v2 on). */
  enabled: boolean;
  /** Who sees the buttons: everyone | managers (owner, admin, manager) | owner_admin. */
  whoMayGive: WhoMayGive;
  /** Feedback from these roles applies at once; from others it waits in the corrections queue. */
  autoApplyRoles: FeedbackRole[];
  /** Approved request ↔ lot pairs change search results (the correction step). */
  useCorrections: boolean;
  /** Propose corrections from what happens in the chat (staff sent another product, the customer said no, outcomes). */
  autoSignals: boolean;
  /** How long the giver can undo a tap. */
  undoSeconds: number;
}

export const FEEDBACK_DEFAULTS: DiscoveryFeedbackSettings = {
  enabled: true,
  whoMayGive: 'everyone',
  autoApplyRoles: ['owner', 'admin'],
  useCorrections: true,
  autoSignals: true,
  undoSeconds: 120,
};

export const UNDO_MIN = 10;
export const UNDO_MAX = 3600;

export function resolveFeedbackSettings(
  raw: unknown,
): DiscoveryFeedbackSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const bool = (k: keyof DiscoveryFeedbackSettings) =>
    typeof o[k] === 'boolean' ? o[k] : (FEEDBACK_DEFAULTS[k] as boolean);
  const undo = Number(o.undoSeconds);
  return {
    enabled: bool('enabled'),
    whoMayGive: (WHO_MAY_GIVE as readonly string[]).includes(
      String(o.whoMayGive),
    )
      ? (o.whoMayGive as WhoMayGive)
      : FEEDBACK_DEFAULTS.whoMayGive,
    autoApplyRoles: Array.isArray(o.autoApplyRoles)
      ? [
          ...new Set(
            o.autoApplyRoles.filter((r): r is FeedbackRole =>
              (FEEDBACK_ROLES as readonly string[]).includes(String(r)),
            ),
          ),
        ]
      : [...FEEDBACK_DEFAULTS.autoApplyRoles],
    useCorrections: bool('useCorrections'),
    autoSignals: bool('autoSignals'),
    undoSeconds: Number.isFinite(undo)
      ? Math.min(UNDO_MAX, Math.max(UNDO_MIN, Math.round(undo)))
      : FEEDBACK_DEFAULTS.undoSeconds,
  };
}

/** Partial update: only the fields sent change (never spread unset fields over saved ones). */
export function mergeFeedbackSettings(
  saved: unknown,
  patch: Record<string, unknown>,
): DiscoveryFeedbackSettings {
  const current = resolveFeedbackSettings(saved);
  const defined = Object.fromEntries(
    Object.entries(patch || {}).filter(([, v]) => v !== undefined),
  );
  return resolveFeedbackSettings({ ...current, ...defined });
}

const roleOf = (role: string) => (role === 'super_admin' ? 'owner' : role);

export function canGiveFeedback(
  s: DiscoveryFeedbackSettings,
  role: string,
): boolean {
  const r = roleOf(role);
  if (!(FEEDBACK_ROLES as readonly string[]).includes(r)) return false;
  if (s.whoMayGive === 'everyone') return true;
  if (s.whoMayGive === 'managers') return r !== 'agent';
  return r === 'owner' || r === 'admin';
}

/** Feedback from this role changes search at once (no approval). */
export function appliesWithoutApproval(
  s: DiscoveryFeedbackSettings,
  role: string,
): boolean {
  return (s.autoApplyRoles as string[]).includes(roleOf(role));
}

/** Who decides proposals in the corrections queue: owner and admins. */
export function canDecide(role: string): boolean {
  const r = roleOf(role);
  return r === 'owner' || r === 'admin';
}

/** Who may read the corrections queue: owner, admin, manager. */
export function canReadQueue(role: string): boolean {
  return canDecide(role) || roleOf(role) === 'manager';
}
