import { create } from 'zustand';
import api, { ACTIVE_ORG_REJECTED_EVENT } from '@/utils/api';
import { connectSocket, disconnectSocket } from '@/utils/socket';
import { isNotMemberError, setActiveOrgId } from '@/utils/active-org';
import { ELEVATION_HEADER, getElevationToken, setElevation } from '@/utils/super-admin-elevation';
import { getQueryClient } from '@/utils/query-client';
import type {
  OnboardingSummary,
  OrgSubscription,
} from '@/services/onboarding.service';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: string;
  organizationName?: string;
  organizationId?: string;
  /** IANA timezone of the org (reports, business days). */
  organizationTimezone?: string;
  isSuperAdmin?: boolean;
  /** Super Admin inside an org they are not a member of ("Open as this org"): banner + Leadhood access log. */
  viaSuperAdmin?: boolean;
  /** Set when Super Admin rights come from this tab's PIN / OTP gate session (plan 9.3). */
  superAdminElevation?: { id: string; expiresAt: string; method: string } | null;
  isDefaultEscalationAgent?: boolean;
  isSourcingAgent?: boolean;
  allowedNavSections?: string[] | null;
  /** Workspace type and the module keys switched off for the org (Super Admin → Modules). */
  orgModules?: { workspaceType: 'business' | 'colony'; colony?: boolean; off: string[]; offLabels?: string[] };
  /** Upload rights granted on the Team page (managers and agents only). */
  grantedPermissions?: string[];
  subscription?: OrgSubscription;
  onboardingSummary?: OnboardingSummary;
  /** Phone call logs + recordings go to the CRM (agents: always). */
  callSyncEnabled?: boolean;
  canToggleCallSync?: boolean;
  /** How many organizations this user belongs to (the switcher shows when > 1). */
  organizationsCount?: number;
  /** The org pinned for this user's phone calls and recordings. */
  callSync?: {
    organizationId: string | null;
    organizationName?: string;
    enabled: boolean;
  };
  /** What the owner set up for this member (backend member-app-config). */
  appConfig?: {
    drawer?: string[];
    tabs?: string[];
    tasks?: {
      kinds: string[];
      scope: 'own' | 'team';
      startTab: string | null;
      startSegment: string | null;
      /** How the team's Task Engine lists are grouped for this member (null / unset = default). */
      groupBy?: string | null;
      filters: string[];
      tools: string[];
    };
    /** Inbox card parts shown besides the name (unset from older servers = all). */
    inboxCard?: string[];
    /** Tasks card parts per task kind. */
    tasksCard?: Record<string, string[]>;
    /** AI Agent (staff assistant) is on for this member: it is the first screen. */
    aiAgent?: boolean;
    /** AI Agent animations: full (default), less (no big moves or loops) or off. */
    aiAgentMotion?: 'full' | 'less' | 'off';
    /** Soft sound on the member's own tap (Send, Save outcome, Confirm, Done). Never for alerts. */
    aiAgentSounds?: boolean;
  };
}

export type OrganizationRole = 'owner' | 'admin' | 'manager' | 'agent';

/** One membership of the signed-in user (GET /auth/organizations). */
export interface OrganizationSummary {
  id: string;
  name: string;
  slug?: string;
  role: OrganizationRole | string;
  lastActiveAt?: string | null;
  isDefault?: boolean;
  subscription?: { status?: string; [key: string]: unknown } | null;
  unreadNotifications?: number;
}

interface AuthState {
  isAuthenticated: boolean;
  authLoading: boolean;
  userProfile: UserProfile | null;
  /** The user's memberships; loaded on demand (only useful when organizationsCount > 1). */
  organizations: OrganizationSummary[];
  organizationsLoading: boolean;
  checkAuth: (options?: { platformMode?: boolean; organizationId?: string }) => Promise<void>;
  refreshProfile: () => Promise<void>;
  loadOrganizations: () => Promise<OrganizationSummary[]>;
  switchOrganization: (organizationId: string) => Promise<UserProfile>;
  logout: () => void;
  setAuthLoading: (loading: boolean) => void;
}

function syncOrganizationContext(profile: UserProfile) {
  if (typeof window === 'undefined') return;
  if (profile.isSuperAdmin && !profile.organizationId) {
    setActiveOrgId(null);
  } else if (profile.organizationId) {
    setActiveOrgId(profile.organizationId);
  }
}

/**
 * Drop everything that belongs to the previous org: cached queries and the
 * socket (its handshake carries the org, so it must reconnect).
 */
export function resetOrgScopedClientState() {
  if (typeof window === 'undefined') return;
  getQueryClient().clear();
  disconnectSocket();
  connectSocket();
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isAuthenticated: false,
  authLoading: true,
  userProfile: null,
  organizations: [],
  organizationsLoading: false,

  setAuthLoading: (loading: boolean) => set({ authLoading: loading }),

  checkAuth: async (options?: { platformMode?: boolean; organizationId?: string }) => {
    // Keep the console mounted while View tenant verifies the target context.
    set({ authLoading: options?.organizationId ? !get().isAuthenticated : true });

    if (typeof window !== 'undefined' && options?.platformMode) {
      setActiveOrgId(null);
    }

    // Generous fallback timeout (15s) so slow hydration / network compilation never prematurely bounces to login
    const strictTimeout = setTimeout(() => {
      set((state) => (state.authLoading ? { authLoading: false } : state));
    }, 15000);

    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('accessToken')
        : null;
    if (!token) {
      set({ isAuthenticated: false, authLoading: false, userProfile: null });
      clearTimeout(strictTimeout);
      return;
    }

    const fetchProfile = () =>
      api.get<UserProfile>('/auth/me', undefined, {
        headers: options?.organizationId && !options.platformMode
          ? { 'x-organization-id': options.organizationId }
          : undefined,
      });

    try {
      let profile: UserProfile;
      try {
        profile = await fetchProfile();
      } catch (err) {
        // The tab's org no longer has this user (e.g. membership removed):
        // forget it and let the server pick the default org.
        if (!options?.organizationId && isNotMemberError(err)) {
          setActiveOrgId(null);
          profile = await fetchProfile();
        } else {
          throw err;
        }
      }
      set({ userProfile: profile, isAuthenticated: true });
      syncOrganizationContext(profile);

      connectSocket();
    } catch (err: any) {
      console.error('Auth verification failed:', err);
      // ONLY invalidate credentials if the server explicitly rejected the token with 401/403
      // Never wipe tokens on network errors, proxy timeouts, or temporary glitches!
      const status = err?.status || err?.response?.status;
      if (isNotMemberError(err)) {
        // An org-level refusal (e.g. View tenant of an org that is gone), not a bad token.
        console.warn('Organization access refused; keeping the session');
      } else if (status === 401 || status === 403) {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        setActiveOrgId(null);
        set({ isAuthenticated: false, userProfile: null, organizations: [] });
      } else {
        console.warn('Non-auth error during session verification; retaining credentials for retry');
      }
    } finally {
      clearTimeout(strictTimeout);
      set({ authLoading: false });
    }
  },

  refreshProfile: async () => {
    const token =
      typeof window !== 'undefined'
        ? localStorage.getItem('accessToken')
        : null;
    if (!token) return;
    try {
      const profile = await api.get<UserProfile>('/auth/me');
      set({ userProfile: profile, isAuthenticated: true });
      syncOrganizationContext(profile);
    } catch {
      // Keep existing session; next checkAuth will handle expiry.
    }
  },

  loadOrganizations: async () => {
    set({ organizationsLoading: true });
    try {
      const res = await api.get<{ organizations?: OrganizationSummary[] }>(
        '/auth/organizations',
      );
      const organizations = Array.isArray(res?.organizations) ? res.organizations : [];
      set({ organizations });
      return organizations;
    } catch {
      return get().organizations;
    } finally {
      set({ organizationsLoading: false });
    }
  },

  switchOrganization: async (organizationId: string) => {
    // Name the target org on this call only; the tab's org changes once the server agrees.
    const profile = await api.post<UserProfile>(
      '/auth/switch-organization',
      { organizationId },
      { headers: { 'x-organization-id': organizationId } },
    );
    setActiveOrgId(profile?.organizationId || organizationId);
    resetOrgScopedClientState();
    set({ userProfile: profile, isAuthenticated: true });
    // Refresh counts / last-active order in the background.
    void get().loadOrganizations();
    return profile;
  },

  logout: () => {
    // End this tab's Super Admin gate session on the server too (best effort).
    const elevationToken = getElevationToken();
    const accessToken = localStorage.getItem('accessToken');
    if (elevationToken && accessToken) {
      void api
        .post('/super-admin-gate/exit', {}, {
          headers: { Authorization: `Bearer ${accessToken}`, [ELEVATION_HEADER]: elevationToken },
        })
        .catch(() => undefined);
    }
    if (elevationToken) setElevation(null);
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    setActiveOrgId(null);
    disconnectSocket();
    getQueryClient().clear();
    set({ isAuthenticated: false, userProfile: null, organizations: [], authLoading: false });
  },
}));

// The API saw "not a member" for this tab's org (the interceptor already cleared it).
// Re-resolve the profile on the default org and drop the old org's data.
if (typeof window !== 'undefined') {
  let pending = false;
  window.addEventListener(ACTIVE_ORG_REJECTED_EVENT, () => {
    if (pending) return;
    pending = true;
    resetOrgScopedClientState();
    void useAuthStore
      .getState()
      .checkAuth()
      .then(() => useAuthStore.getState().loadOrganizations())
      .finally(() => {
        pending = false;
      });
  });
}

